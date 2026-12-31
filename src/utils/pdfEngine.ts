import { coversText, originalFontName, sourceFace } from './sourceFonts';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import type {
  DetectedTextSpan,
  DocumentMetadata,
  HeaderFooterConfig,
  HiddenTextRef,
  ManagedPage,
  PdfAnnotation,
  PdfFontFamily,
  WatermarkConfig,
} from '../types/pdf';
import { hideTextRunsOnPage } from './contentStreamEditor';

pdfjsLib.GlobalWorkerOptions.workerSrc = `${import.meta.env.BASE_URL}pdf.worker.min.mjs`;

let sharedPdfWorker: pdfjsLib.PDFWorker | null = null;
function getSharedPdfWorker(): pdfjsLib.PDFWorker {
  if (!sharedPdfWorker || sharedPdfWorker.destroyed) {
    sharedPdfWorker = new pdfjsLib.PDFWorker();
  }
  return sharedPdfWorker;
}

if (typeof window !== 'undefined') {
  try {
    getSharedPdfWorker();
  } catch {
    // Ignore worker pre-warm errors in non-browser contexts
  }
}

export interface LoadedPdfSource {
  sourceId: string;
  bytes: Uint8Array;
  proxy: PDFDocumentProxy;
}

interface HiddenTextVariantEntry {
  proxy: PDFDocumentProxy;
  loadingTask: ReturnType<typeof pdfjsLib.getDocument>;
  unmatched: number[];
}

const hiddenVariantCache = new Map<string, Promise<HiddenTextVariantEntry>>();
const MAX_VARIANT_CACHE = 40;

async function getHiddenTextVariant(
  source: LoadedPdfSource,
  pageIndex: number,
  refs: HiddenTextRef[]
): Promise<HiddenTextVariantEntry> {
  const cacheKey = `${source.sourceId}:${pageIndex}:${JSON.stringify(refs)}`;
  const existing = hiddenVariantCache.get(cacheKey);
  if (existing) {
    hiddenVariantCache.delete(cacheKey);
    hiddenVariantCache.set(cacheKey, existing);
    return existing;
  }

  const promise = (async (): Promise<HiddenTextVariantEntry> => {
    const doc = await PDFDocument.load(source.bytes, { ignoreEncryption: true });
    const matched = hideTextRunsOnPage(doc, pageIndex, refs);
    const unmatched: number[] = [];
    for (let i = 0; i < refs.length; i++) {
      if (!matched.has(i)) unmatched.push(i);
    }

    const singleDoc = await PDFDocument.create();
    const [copiedPage] = await singleDoc.copyPages(doc, [pageIndex]);
    singleDoc.addPage(copiedPage);
    const variantBytes = await singleDoc.save();

    const loadingTask = pdfjsLib.getDocument({
      data: variantBytes.slice(),
      worker: getSharedPdfWorker(),
      disableWorkerRendering: true,
    });
    const proxy = await loadingTask.promise;
    return { proxy, loadingTask, unmatched };
  })();

  hiddenVariantCache.set(cacheKey, promise);
  promise.catch(() => {
    hiddenVariantCache.delete(cacheKey);
  });

  if (hiddenVariantCache.size > MAX_VARIANT_CACHE) {
    const oldestKey = hiddenVariantCache.keys().next().value;
    if (oldestKey !== undefined) {
      const evicted = hiddenVariantCache.get(oldestKey);
      hiddenVariantCache.delete(oldestKey);
      evicted
        ?.then((entry) => entry.loadingTask.destroy())
        .catch(() => {
          // Ignore cleanup errors
        });
    }
  }

  return promise;
}

export function generateId(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

export function hexToRgbNormalized(hex: string): { r: number; g: number; b: number } {
  const cleaned = hex.replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 0, g: 0, b: 0 };
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

export function getEffectivePageDimensions(page: ManagedPage): { width: number; height: number } {
  const totalRotation = (((page.nativeRotation + page.rotationDelta) % 360) + 360) % 360;
  const swapped = totalRotation === 90 || totalRotation === 270;
  let w = swapped ? page.baseHeight : page.baseWidth;
  let h = swapped ? page.baseWidth : page.baseHeight;
  if (page.crop) {
    w = w * page.crop.width;
    h = h * page.crop.height;
  }
  return { width: Math.max(12, w), height: Math.max(12, h) };
}

export async function loadPdfSource(
  rawBytes: Uint8Array,
  existingSourceId?: string
): Promise<{
  source: LoadedPdfSource;
  pages: ManagedPage[];
  metadata: DocumentMetadata;
}> {
  const safeCopy = new Uint8Array(rawBytes.length);
  safeCopy.set(rawBytes);

  // Always pass a separate copy to pdf.js worker so safeCopy never detaches
  const workerCopy = safeCopy.slice();
  const loadingTask = pdfjsLib.getDocument({
    data: workerCopy,
    fontExtraProperties: true,
    worker: getSharedPdfWorker(),
    disableWorkerRendering: true,
  });
  const proxy = await loadingTask.promise;
  const sourceId = existingSourceId || generateId('src');

  const pages: ManagedPage[] = [];
  for (let i = 1; i <= proxy.numPages; i++) {
    const pdfPage = await proxy.getPage(i);
    const nativeRotation = pdfPage.rotate || 0;
    const unrotatedViewport = pdfPage.getViewport({ scale: 1, rotation: 0 });
    pages.push({
      id: generateId('page'),
      sourceId,
      sourcePageIndex: i - 1,
      baseWidth: unrotatedViewport.width,
      baseHeight: unrotatedViewport.height,
      nativeRotation,
      rotationDelta: 0,
    });
  }

  let metadata: DocumentMetadata = {
    title: '',
    author: '',
    subject: '',
    keywords: '',
  };
  try {
    const metaResult = await proxy.getMetadata();
    const info = (metaResult?.info || {}) as Record<string, unknown>;
    metadata = {
      title: typeof info.Title === 'string' ? info.Title : '',
      author: typeof info.Author === 'string' ? info.Author : '',
      subject: typeof info.Subject === 'string' ? info.Subject : '',
      keywords: typeof info.Keywords === 'string' ? info.Keywords : '',
    };
  } catch {
    // Metadata optional
  }

  return {
    source: { sourceId, bytes: safeCopy, proxy },
    pages,
    metadata,
  };
}

export async function renderManagedPageToCanvas(
  page: ManagedPage,
  sources: Record<string, LoadedPdfSource>,
  canvas: HTMLCanvasElement,
  scale: number,
  hiddenRefs?: HiddenTextRef[],
  isCancelled?: () => boolean
): Promise<{ unmatched: number[] }> {
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const dims = getEffectivePageDimensions(page);

  if (page.sourceId === 'blank' || !sources[page.sourceId]) {
    if (isCancelled?.()) return { unmatched: [] };
    canvas.width = Math.floor(dims.width * scale * dpr);
    canvas.height = Math.floor(dims.height * scale * dpr);
    canvas.style.width = `${dims.width * scale}px`;
    canvas.style.height = `${dims.height * scale}px`;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    return { unmatched: [] };
  }

  const src = sources[page.sourceId];
  let pdfPage;
  let unmatched: number[] = [];

  if (hiddenRefs && hiddenRefs.length > 0) {
    try {
      const variant = await getHiddenTextVariant(src, page.sourcePageIndex, hiddenRefs);
      if (isCancelled?.()) return { unmatched: variant.unmatched };
      pdfPage = await variant.proxy.getPage(1);
      unmatched = variant.unmatched;
    } catch {
      pdfPage = await src.proxy.getPage(page.sourcePageIndex + 1);
      unmatched = hiddenRefs.map((_, idx) => idx);
    }
  } else {
    pdfPage = await src.proxy.getPage(page.sourcePageIndex + 1);
  }

  if (isCancelled?.()) return { unmatched };

  const totalRotation = (((page.nativeRotation + page.rotationDelta) % 360) + 360) % 360;
  const fullViewport = pdfPage.getViewport({ scale: scale * dpr, rotation: totalRotation });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.max(1, Math.floor(fullViewport.width));
  offscreen.height = Math.max(1, Math.floor(fullViewport.height));
  await pdfPage.render({ canvas: offscreen, viewport: fullViewport }).promise;

  if (isCancelled?.()) return { unmatched };

  if (page.crop) {
    const cropX = page.crop.x * fullViewport.width;
    const cropY = page.crop.y * fullViewport.height;
    const cropW = Math.max(4, Math.floor(page.crop.width * fullViewport.width));
    const cropH = Math.max(4, Math.floor(page.crop.height * fullViewport.height));

    canvas.width = cropW;
    canvas.height = cropH;
    canvas.style.width = `${dims.width * scale}px`;
    canvas.style.height = `${dims.height * scale}px`;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cropW, cropH);
      ctx.drawImage(offscreen, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    }
    return { unmatched };
  }

  canvas.width = offscreen.width;
  canvas.height = offscreen.height;
  canvas.style.width = `${dims.width * scale}px`;
  canvas.style.height = `${dims.height * scale}px`;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(offscreen, 0, 0);
  }

  return { unmatched };
}

export async function generatePageThumbnail(
  page: ManagedPage,
  sources: Record<string, LoadedPdfSource>
): Promise<string> {
  const offscreen = document.createElement('canvas');
  const dims = getEffectivePageDimensions(page);
  const targetScale = Math.min(180 / dims.width, 230 / dims.height);
  await renderManagedPageToCanvas(page, sources, offscreen, targetScale);
  return offscreen.toDataURL('image/jpeg', 0.84);
}

// Search and inline editing share extraction work. Thumbnail updates do not
// affect text geometry. Bound the cache for long documents and release it on close.
const textCache = new WeakMap<PDFDocumentProxy, Map<string, Promise<DetectedTextSpan[]>>>();

export function extractPageTextSpans(
  page: ManagedPage,
  sources: Record<string, LoadedPdfSource>
): Promise<DetectedTextSpan[]> {
  const proxy = sources[page.sourceId]?.proxy;
  if (!proxy) return Promise.resolve([]);
  let cache = textCache.get(proxy);
  if (!cache) {
    cache = new Map();
    textCache.set(proxy, cache);
  }
  const key = JSON.stringify([page.id, page.sourcePageIndex, page.rotationDelta, page.crop]);
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = readPageTextSpans(page, sources);
  cache.set(key, pending);
  if (cache.size > 128) cache.delete(cache.keys().next().value!);
  pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key);
  });
  return pending;
}

async function readPageTextSpans(
  page: ManagedPage,
  sources: Record<string, LoadedPdfSource>
): Promise<DetectedTextSpan[]> {
  if (page.sourceId === 'blank' || !sources[page.sourceId]) {
    return [];
  }
  const proxy = sources[page.sourceId].proxy;
  const pdfPage = await proxy.getPage(page.sourcePageIndex + 1);
  const totalRotation = (((page.nativeRotation + page.rotationDelta) % 360) + 360) % 360;
  const viewport = pdfPage.getViewport({ scale: 1, rotation: totalRotation });
  const textContent = await pdfPage.getTextContent();
  const styles = textContent.styles || {};

  // Ensure commonObjs has resolved font descriptors so bold/italic/family are accurate
  const needsFontLoad = textContent.items.some(
    (item) => 'fontName' in item && item.fontName && !pdfPage.commonObjs.has(item.fontName)
  );
  if (needsFontLoad) {
    try {
      await pdfPage.getOperatorList();
    } catch {
      // Fallback to textContent.styles if operator list unavailable
    }
  }

  const spans: DetectedTextSpan[] = [];
  textContent.items.forEach((rawItem, idx) => {
    if (!('str' in rawItem)) return;
    const str = rawItem.str;
    if (!str || !str.trim()) return;

    const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
    const fontHeight = Math.max(3, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]));
    const left = tx[4];
    const top = tx[5] - fontHeight * 0.85;
    const width = Math.max(fontHeight * 0.25, rawItem.width || str.length * fontHeight * 0.52);
    const height = fontHeight * 1.18;

    let normX = left / viewport.width;
    let normY = top / viewport.height;
    let normW = width / viewport.width;
    let normH = height / viewport.height;
    let baselineX = tx[4] / viewport.width;
    let baselineY = tx[5] / viewport.height;

    if (page.crop) {
      normX = (normX - page.crop.x) / page.crop.width;
      normY = (normY - page.crop.y) / page.crop.height;
      normW = normW / page.crop.width;
      normH = normH / page.crop.height;
      baselineX = (baselineX - page.crop.x) / page.crop.width;
      baselineY = (baselineY - page.crop.y) / page.crop.height;
      if (normX + normW < 0 || normY + normH < 0 || normX > 1 || normY > 1) {
        return;
      }
    }

    let fontObj: Record<string, unknown> | null = null;
    if (rawItem.fontName && pdfPage.commonObjs.has(rawItem.fontName)) {
      try {
        fontObj = pdfPage.commonObjs.get(rawItem.fontName) as Record<string, unknown>;
      } catch {
        fontObj = null;
      }
    }

    const rawPdfFontName =
      typeof fontObj?.name === 'string' ? fontObj.name.replace(/^[A-Z]{6}\+/, '') : '';
    const styleObj = styles[rawItem.fontName];
    const nameLower = rawPdfFontName.toLowerCase();
    const familyHint = styleObj?.fontFamily || '';
    const mono = /courier|mono|consolas|menlo|fira\s*code|jetbrains|typewriter|inconsolata/i;
    const serif = /times|georgia|garamond|cambria|palatino|baskerville|minion|bookman/i;
    let fontFamily: PdfFontFamily = 'Helvetica';
    if (fontObj?.isMonospace || mono.test(rawPdfFontName + ' ' + familyHint)) {
      fontFamily = 'Courier';
    } else if (
      serif.test(nameLower) ||
      (!nameLower.includes('sans') &&
        (fontObj?.isSerifFont || familyHint === 'serif' || /serif|roman/.test(nameLower)))
    ) {
      fontFamily = 'Times';
    }

    const isBold = fontObj?.bold || fontObj?.black || /bold|black|heavy|demi|[-,](bd|bi)(mt)?$/.test(nameLower);
    const fontWeight = isBold ? 'bold' : 'normal';
    const fontStyle = fontObj?.italic || /italic|oblique|slanted|inclined|[-,](it|bi)(mt)?$/.test(nameLower) ? 'italic' : 'normal';

    const sourceFontHeight =
      Math.hypot(rawItem.transform[2], rawItem.transform[3]) ||
      Math.hypot(rawItem.transform[0], rawItem.transform[1]) ||
      fontHeight;
    const sourceWidth =
      rawItem.width && rawItem.width > 0 ? rawItem.width : str.length * sourceFontHeight * 0.5;

    spans.push({
      id: `${page.id}_span_${idx}`,
      str,
      x: Math.max(0, Math.min(0.99, normX)),
      y: Math.max(0, Math.min(0.99, normY)),
      width: Math.min(1 - Math.max(0, normX), normW),
      height: Math.min(1 - Math.max(0, normY), normH),
      baselineX,
      baselineY,
      sourceTransform: Array.from(rawItem.transform),
      sourceWidth,
      sourceFontHeight,
      fontSize: fontHeight,
      fontFamily,
      fontWeight,
      fontStyle,
      sourceFont: typeof fontObj?.name === 'string' && !fontObj.missingFile ? {
        name: fontObj.name, family: fontFamily, weight: fontWeight, style: fontStyle,
      } : undefined,
    });
  });

  return spans;
}

export async function convertImagesToPdfBytes(files: File[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const file of files) {
    const arrayBuf = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    let embedded;
    if (file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')) {
      embedded = await doc.embedPng(bytes);
    } else if (
      file.type === 'image/jpeg' ||
      file.type === 'image/jpg' ||
      /\.(jpe?g)$/i.test(file.name)
    ) {
      embedded = await doc.embedJpg(bytes);
    } else {
      // Convert WebP/GIF/BMP via canvas to PNG
      const dataUrl = await rasterizeFileToPngDataUrl(file);
      embedded = await doc.embedPng(dataUrl);
    }
    const { width, height } = embedded.scale(1);
    const maxDim = 792;
    const ratio = Math.min(1, maxDim / Math.max(width, height));
    const pageW = Math.max(200, width * ratio);
    const pageH = Math.max(200, height * ratio);
    const p = doc.addPage([pageW, pageH]);
    p.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
  }
  return doc.save();
}

function rasterizeFileToPngDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || 600;
      c.height = img.naturalHeight || 800;
      const ctx = c.getContext('2d');
      if (ctx) ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Unable to decode image ${file.name}`));
    };
    img.src = url;
  });
}

function isWinAnsiSafe(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) continue;
    if (code >= 32 && code <= 126) continue;
    if (code >= 160 && code <= 255) continue;
    return false;
  }
  return true;
}

function rasterizeUnicodeTextToPng(
  text: string,
  widthPt: number,
  heightPt: number,
  fontSizePt: number,
  fontFamily: PdfFontFamily,
  fontWeight: 'normal' | 'bold',
  fontStyle: 'normal' | 'italic',
  color: string,
  align: 'left' | 'center' | 'right'
): string {
  const scale = 3;
  const c = document.createElement('canvas');
  c.width = Math.max(24, Math.ceil(widthPt * scale));
  c.height = Math.max(24, Math.ceil(heightPt * scale));
  const ctx = c.getContext('2d');
  if (!ctx) return c.toDataURL('image/png');

  const cssFamily =
    fontFamily === 'Times'
      ? 'Georgia, "Times New Roman", serif'
      : fontFamily === 'Courier'
        ? '"Courier New", monospace'
        : 'Inter, Helvetica, Arial, sans-serif';
  ctx.font = `${fontStyle} ${fontWeight} ${fontSizePt * scale}px ${cssFamily}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';

  const lines = text.split('\n');
  const lineH = fontSizePt * scale * 1.28;
  lines.forEach((line, idx) => {
    const measured = ctx.measureText(line).width;
    let drawX = 2 * scale;
    if (align === 'center') drawX = Math.max(0, (c.width - measured) / 2);
    if (align === 'right') drawX = Math.max(0, c.width - measured - 2 * scale);
    ctx.fillText(line, drawX, idx * lineH + 2 * scale);
  });

  return c.toDataURL('image/png');
}

function formatHeaderFooterToken(template: string, pageNum: number, totalPages: number): string {
  if (!template.trim()) return '';
  const today = new Date().toISOString().slice(0, 10);
  return template
    .replace(/\{\{\s*page\s*\}\}/gi, String(pageNum))
    .replace(/\{\{\s*total\s*\}\}/gi, String(totalPages))
    .replace(/\{\{\s*date\s*\}\}/gi, today);
}

function wrapTextLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  const result: string[] = [];
  for (const rawLine of rawLines) {
    if (!rawLine) {
      result.push('');
      continue;
    }
    const words = rawLine.split(' ');
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth || !current) {
        current = candidate;
      } else {
        result.push(current);
        current = word;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

interface ExportOptions {
  pages: ManagedPage[];
  sources: Record<string, LoadedPdfSource>;
  annotations: PdfAnnotation[];
  watermark: WatermarkConfig;
  headerFooter: HeaderFooterConfig;
  metadata: DocumentMetadata;
  onlyPageIds?: string[];
  numbering?: { page: number; total: number };
}

// Compile a single edited page without masks, then paint them last. Only the
// resulting pixels may enter the destination PDF for a redacted page.
export async function renderEditedPage(options: ExportOptions, index: number) {
  const page = options.pages[index];
  const annotations = options.annotations.filter(a => a.pageId === page.id);
  const bytes = await exportEditedPdfBytes({
    ...options,
    onlyPageIds: [page.id],
    numbering: { page: index + 1, total: options.pages.length },
    annotations: annotations.filter(a => a.kind !== 'redact'),
  });
  const task = pdfjsLib.getDocument({ data: bytes, worker: getSharedPdfWorker() });
  try {
    const pdf = await task.promise;
    const target = await pdf.getPage(1);
    const { width, height } = target.getViewport({ scale: 1 });
    const scale = Math.min(2, 8192 / Math.max(width, height), Math.sqrt(16e6 / (width * height)));
    const viewport = target.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await target.render({ canvas, viewport }).promise;
    const ctx = canvas.getContext('2d')!;
    for (const mask of annotations) {
      if (mask.kind !== 'redact') continue;
      const x = Math.floor(mask.x * viewport.width);
      const y = Math.floor(mask.y * viewport.height);
      const w = Math.ceil((mask.x + mask.width) * viewport.width) - x;
      const h = Math.ceil((mask.y + mask.height) * viewport.height) - y;
      ctx.fillStyle = 'black';
      ctx.fillRect(x, y, w, h);
      if (mask.redactionLabel) {
        ctx.font = `bold ${Math.min(10 * scale, h * 0.55)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'white';
        if (ctx.measureText(mask.redactionLabel).width < w - 4) {
          ctx.fillText(mask.redactionLabel, x + w / 2, y + h / 2);
        }
      }
    }
    return canvas;
  } finally {
    await task.destroy();
  }
}

export async function exportEditedPdfBytes(params: ExportOptions): Promise<Uint8Array> {
  const { pages, sources, annotations, watermark, headerFooter, metadata, onlyPageIds } = params;
  const outDoc = await PDFDocument.create();

  if (metadata.title) outDoc.setTitle(metadata.title);
  if (metadata.author) outDoc.setAuthor(metadata.author);
  if (metadata.subject) outDoc.setSubject(metadata.subject);
  if (metadata.keywords) {
    outDoc.setKeywords(
      metadata.keywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)
    );
  }
  outDoc.setProducer('Adobe Acrobat Online PDF Editor (pdf-lib)');
  outDoc.setModificationDate(new Date());

  // Cache parsed source PDFDocuments
  const loadedSourceDocs: Record<string, PDFDocument> = {};

  // Embed standard font family matrix
  const fonts = {
    Helvetica: {
      normal: await outDoc.embedFont(StandardFonts.Helvetica),
      bold: await outDoc.embedFont(StandardFonts.HelveticaBold),
      italic: await outDoc.embedFont(StandardFonts.HelveticaOblique),
      boldItalic: await outDoc.embedFont(StandardFonts.HelveticaBoldOblique),
    },
    Times: {
      normal: await outDoc.embedFont(StandardFonts.TimesRoman),
      bold: await outDoc.embedFont(StandardFonts.TimesRomanBold),
      italic: await outDoc.embedFont(StandardFonts.TimesRomanItalic),
      boldItalic: await outDoc.embedFont(StandardFonts.TimesRomanBoldItalic),
    },
    Courier: {
      normal: await outDoc.embedFont(StandardFonts.Courier),
      bold: await outDoc.embedFont(StandardFonts.CourierBold),
      italic: await outDoc.embedFont(StandardFonts.CourierOblique),
      boldItalic: await outDoc.embedFont(StandardFonts.CourierBoldOblique),
    },
  };

  const selectFont = (
    family: PdfFontFamily = 'Helvetica',
    weight: 'normal' | 'bold' = 'normal',
    style: 'normal' | 'italic' = 'normal'
  ): PDFFont => {
    const group = fonts[family] || fonts.Helvetica;
    if (weight === 'bold' && style === 'italic') return group.boldItalic;
    if (weight === 'bold') return group.bold;
    if (style === 'italic') return group.italic;
    return group.normal;
  };

  const targetPages = onlyPageIds
    ? pages.filter((p) => onlyPageIds.includes(p.id))
    : pages;

  const embedded = new Map<Uint8Array, PDFFont>();
  const form = outDoc.getForm();
  let fieldCounter = 1;

  for (let pageIdx = 0; pageIdx < targetPages.length; pageIdx++) {
    const managed = targetPages[pageIdx];
    const pageAnnotations = annotations.filter((a) => a.pageId === managed.id);
    if (pageAnnotations.some(a => a.kind === 'redact')) {
      const canvas = await renderEditedPage({ ...params, pages: targetPages }, pageIdx);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Could not flatten redacted page');
      const image = await outDoc.embedPng(await blob.arrayBuffer());
      const { width, height } = getEffectivePageDimensions(managed);
      outDoc.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
      continue;
    }
    const existingEditEntries = pageAnnotations
      .filter((a) => a.kind === 'text' && a.isExistingEdit && a.sourceText)
      .map((a) => ({ annId: a.id, ref: a.sourceText! }));
    const unmatchedEditIds = new Set<string>();

    let pdfPage: PDFPage;

    if (managed.sourceId === 'blank' || !sources[managed.sourceId]) {
      const dims = getEffectivePageDimensions(managed);
      pdfPage = outDoc.addPage([dims.width, dims.height]);
    } else {
      let srcDoc: PDFDocument;
      if (existingEditEntries.length > 0 && sources[managed.sourceId]) {
        srcDoc = await PDFDocument.load(sources[managed.sourceId].bytes, {
          ignoreEncryption: true,
        });
        const matchedSet = hideTextRunsOnPage(
          srcDoc,
          managed.sourcePageIndex,
          existingEditEntries.map((e) => e.ref)
        );
        existingEditEntries.forEach((entry, idx) => {
          if (!matchedSet.has(idx)) {
            unmatchedEditIds.add(entry.annId);
          }
        });
      } else {
        srcDoc = loadedSourceDocs[managed.sourceId] ??= await PDFDocument.load(
          sources[managed.sourceId].bytes, { ignoreEncryption: true }
        );
      }

      // Embed source page as form XObject so annotations always use upright top-left visual coordinates
      const [copiedPage] = await outDoc.copyPages(srcDoc, [managed.sourcePageIndex]);
      const totalRotation = (((managed.nativeRotation + managed.rotationDelta) % 360) + 360) % 360;

      // If unrotated and uncropped, add copied page directly; otherwise normalize onto upright page canvas
      if (totalRotation === 0 && !managed.crop) {
        pdfPage = outDoc.addPage(copiedPage);
      } else {
        const dims = getEffectivePageDimensions(managed);
        pdfPage = outDoc.addPage([dims.width, dims.height]);
        const embeddedPage = await outDoc.embedPage(copiedPage);
        const origW = managed.baseWidth;
        const origH = managed.baseHeight;

        const fullW = totalRotation === 90 || totalRotation === 270 ? origH : origW;
        const fullH = totalRotation === 90 || totalRotation === 270 ? origW : origH;
        const offsetX = managed.crop ? -managed.crop.x * fullW : 0;
        const offsetY = managed.crop
          ? -(1 - managed.crop.y - managed.crop.height) * fullH
          : 0;

        if (totalRotation === 0) {
          pdfPage.drawPage(embeddedPage, { x: offsetX, y: offsetY, width: origW, height: origH });
        } else if (totalRotation === 90) {
          pdfPage.drawPage(embeddedPage, {
            x: offsetX,
            y: fullH + offsetY,
            width: origW,
            height: origH,
            rotate: degrees(-90),
          });
        } else if (totalRotation === 180) {
          pdfPage.drawPage(embeddedPage, {
            x: fullW + offsetX,
            y: fullH + offsetY,
            width: origW,
            height: origH,
            rotate: degrees(-180),
          });
        } else if (totalRotation === 270) {
          pdfPage.drawPage(embeddedPage, {
            x: fullW + offsetX,
            y: offsetY,
            width: origW,
            height: origH,
            rotate: degrees(-270),
          });
        }
      }
    }

    const { width: pageW, height: pageH } = pdfPage.getSize();

    // Draw each annotation on this page
    for (const ann of pageAnnotations) {
      const boxX = ann.x * pageW;
      const boxW = Math.max(1, ann.width * pageW);
      const boxH = Math.max(1, ann.height * pageH);
      const boxY = pageH - ann.y * pageH - boxH;
      const col = hexToRgbNormalized(ann.color || '#000000');

      if (ann.kind === 'highlight') {
        pdfPage.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          color: rgb(col.r, col.g, col.b),
          opacity: ann.opacity ?? 0.36,
        });
      } else if (ann.kind === 'underline') {
        const lineY = boxY + Math.min(1, boxH * 0.2);
        pdfPage.drawLine({
          start: { x: boxX, y: lineY },
          end: { x: boxX + boxW, y: lineY },
          thickness: Math.min(Math.max(1, boxH), ann.strokeWidth || 1.8),
          color: rgb(col.r, col.g, col.b),
          opacity: ann.opacity ?? 0.9,
        });
      } else if (ann.kind === 'strikethrough') {
        pdfPage.drawLine({
          start: { x: boxX, y: boxY + boxH * 0.5 },
          end: { x: boxX + boxW, y: boxY + boxH * 0.5 },
          thickness: Math.min(Math.max(1, boxH), ann.strokeWidth || 1.8),
          color: rgb(col.r, col.g, col.b),
          opacity: ann.opacity ?? 0.9,
        });
      } else if (ann.kind === 'draw' && ann.points && ann.points.length > 1) {
        const thickness = ann.strokeWidth || 2.2;
        for (let i = 1; i < ann.points.length; i++) {
          const p0 = ann.points[i - 1];
          const p1 = ann.points[i];
          pdfPage.drawLine({
            start: { x: p0.x * pageW, y: pageH - p0.y * pageH },
            end: { x: p1.x * pageW, y: pageH - p1.y * pageH },
            thickness,
            color: rgb(col.r, col.g, col.b),
            opacity: ann.opacity ?? 1,
          });
        }
      } else if (ann.kind === 'shape') {
        const strokeW = ann.strokeWidth ?? 2;
        const clampedBorderW = Math.min(strokeW, Math.max(0.5, Math.min(boxW, boxH) / 2));
        const hasFill = Boolean(ann.fillColor && ann.fillColor !== 'transparent');
        const fillRgb = ann.fillColor ? hexToRgbNormalized(ann.fillColor) : null;

        if (ann.shapeKind === 'rect') {
          pdfPage.drawRectangle({
            x: boxX,
            y: boxY,
            width: boxW,
            height: boxH,
            borderColor: rgb(col.r, col.g, col.b),
            borderWidth: clampedBorderW,
            color: hasFill && fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
            opacity: hasFill ? (ann.opacity ?? 0.25) : undefined,
            borderOpacity: ann.opacity ?? 1,
          });
        } else if (ann.shapeKind === 'ellipse') {
          pdfPage.drawEllipse({
            x: boxX + boxW / 2,
            y: boxY + boxH / 2,
            xScale: boxW / 2,
            yScale: boxH / 2,
            borderColor: rgb(col.r, col.g, col.b),
            borderWidth: clampedBorderW,
            color: hasFill && fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
            opacity: hasFill ? (ann.opacity ?? 0.25) : undefined,
            borderOpacity: ann.opacity ?? 1,
          });
        } else if (ann.shapeKind === 'line' || ann.shapeKind === 'arrow') {
          const sPt = ann.startPoint || { x: ann.x, y: ann.y + ann.height };
          const ePt = ann.endPoint || { x: ann.x + ann.width, y: ann.y };
          const sx = sPt.x * pageW;
          const sy = pageH - sPt.y * pageH;
          const ex = ePt.x * pageW;
          const ey = pageH - ePt.y * pageH;

          pdfPage.drawLine({
            start: { x: sx, y: sy },
            end: { x: ex, y: ey },
            thickness: strokeW,
            color: rgb(col.r, col.g, col.b),
            opacity: ann.opacity ?? 1,
          });

          if (ann.shapeKind === 'arrow') {
            const segLen = Math.hypot(ex - sx, ey - sy);
            const angle = Math.atan2(ey - sy, ex - sx);
            const headLen = Math.min(Math.max(2, segLen * 0.65), Math.max(6, strokeW * 4));
            const a1 = angle - Math.PI / 6;
            const a2 = angle + Math.PI / 6;
            pdfPage.drawLine({
              start: { x: ex, y: ey },
              end: { x: ex - headLen * Math.cos(a1), y: ey - headLen * Math.sin(a1) },
              thickness: strokeW,
              color: rgb(col.r, col.g, col.b),
              opacity: ann.opacity ?? 1,
            });
            pdfPage.drawLine({
              start: { x: ex, y: ey },
              end: { x: ex - headLen * Math.cos(a2), y: ey - headLen * Math.sin(a2) },
              thickness: strokeW,
              color: rgb(col.r, col.g, col.b),
              opacity: ann.opacity ?? 1,
            });
          }
        }
      } else if (ann.kind === 'text' && ann.isExistingEdit) {
        // Only paint a sampled-background mask if content-stream glyph hiding could not match
        if (!ann.sourceText || unmatchedEditIds.has(ann.id)) {
          const bg = hexToRgbNormalized(ann.maskColor || '#ffffff');
          pdfPage.drawRectangle({
            x: boxX,
            y: boxY,
            width: boxW,
            height: boxH,
            color: rgb(bg.r, bg.g, bg.b),
            opacity: 1,
          });
        }

        const content = ann.text ?? '';
        if (content.trim()) {
          const fontSize = ann.fontSize || 12;
          const weight = ann.fontWeight || 'normal';
          const style = ann.fontStyle || 'normal';
          const baseX = (ann.baselineX ?? ann.x) * pageW;
          const baseY = pageH - (ann.baselineY ?? ann.y + ann.height * 0.78) * pageH;

          const name = originalFontName(ann);
          const source = sources[managed.sourceId];
          const face = name && source && await sourceFace(source.bytes, managed.sourcePageIndex, name);
          let original: PDFFont | undefined;
          if (face && coversText(face, content)) {
            original = embedded.get(face.bytes);
            if (!original) {
              const { default: fontkit } = await import('@pdf-lib/fontkit');
              outDoc.registerFontkit(fontkit);
              try {
                original = await outDoc.embedFont(face.bytes);
                embedded.set(face.bytes, original);
              } catch {
                // A readable font may still be unsupported by pdf-lib's embedder.
              }
            }
          }
          if (!original && !isWinAnsiSafe(content)) {
            const estW = Math.max(boxW, content.length * fontSize * 0.65 + 8);
            const estH = Math.max(boxH, fontSize * 1.35);
            const pngUrl = rasterizeUnicodeTextToPng(
              content,
              estW,
              estH,
              fontSize,
              ann.fontFamily || 'Helvetica',
              weight,
              style,
              ann.color || '#000000',
              'left'
            );
            const pngImg = await outDoc.embedPng(pngUrl);
            pdfPage.drawImage(pngImg, {
              x: baseX - 2,
              y: baseY - fontSize * 0.3,
              width: estW,
              height: estH,
              opacity: ann.opacity ?? 1,
            });
          } else {
            const pdfFont = original ?? selectFont(ann.fontFamily, weight, style);
            const rawLines = content.replace(/\r\n/g, '\n').split('\n');
            rawLines.forEach((line, idx) => {
              if (!line) return;
              const textY = baseY - idx * fontSize * 1.2;
              const lineWidth = pdfFont.widthOfTextAtSize(line, fontSize);
              pdfPage.drawText(line, {
                x: baseX,
                y: textY,
                size: fontSize,
                font: pdfFont,
                color: rgb(col.r, col.g, col.b),
                opacity: ann.opacity ?? 1,
              });
              if (ann.textDecoration === 'underline' && lineWidth > 0) {
                pdfPage.drawLine({
                  start: { x: baseX, y: textY - 1.5 },
                  end: { x: baseX + lineWidth, y: textY - 1.5 },
                  thickness: Math.max(0.8, fontSize * 0.07),
                  color: rgb(col.r, col.g, col.b),
                  opacity: ann.opacity ?? 1,
                });
              }
            });
          }
        }
      } else if (ann.kind === 'text') {
        if (ann.fillColor && ann.fillColor !== 'transparent') {
          const bg = hexToRgbNormalized(ann.fillColor);
          pdfPage.drawRectangle({
            x: boxX,
            y: boxY,
            width: boxW,
            height: boxH,
            color: rgb(bg.r, bg.g, bg.b),
            opacity: 1,
          });
        }

        const content = ann.text || '';
        if (content.trim()) {
          const fontSize = ann.fontSize || 12;
          const weight = ann.fontWeight || 'normal';
          const style = ann.fontStyle || 'normal';
          const align = ann.textAlign || 'left';

          // Vector checkmark / cross shortcut
          if (content.trim() === '✓') {
            const minDim = Math.min(boxW, boxH);
            const s = minDim * 0.72;
            const pad = Math.min(3, minDim * 0.14);
            const cx = boxX + pad;
            const cy = boxY + boxH * 0.45;
            const thick = Math.max(0.8, Math.min(2.2, minDim * 0.16));
            pdfPage.drawLine({
              start: { x: cx, y: cy },
              end: { x: cx + s * 0.35, y: cy - s * 0.32 },
              thickness: thick,
              color: rgb(col.r, col.g, col.b),
            });
            pdfPage.drawLine({
              start: { x: cx + s * 0.35, y: cy - s * 0.32 },
              end: { x: cx + s, y: cy + s * 0.48 },
              thickness: thick,
              color: rgb(col.r, col.g, col.b),
            });
          } else if (content.trim() === '✕') {
            const minDim = Math.min(boxW, boxH);
            const s = minDim * 0.68;
            const pad = Math.min(3, minDim * 0.16);
            const cx = boxX + pad;
            const cy = boxY + pad;
            const thick = Math.max(0.8, Math.min(2.1, minDim * 0.16));
            pdfPage.drawLine({
              start: { x: cx, y: cy },
              end: { x: cx + s, y: cy + s },
              thickness: thick,
              color: rgb(col.r, col.g, col.b),
            });
            pdfPage.drawLine({
              start: { x: cx, y: cy + s },
              end: { x: cx + s, y: cy },
              thickness: thick,
              color: rgb(col.r, col.g, col.b),
            });
          } else if (!isWinAnsiSafe(content)) {
            const pngUrl = rasterizeUnicodeTextToPng(
              content,
              boxW,
              boxH,
              fontSize,
              ann.fontFamily || 'Helvetica',
              weight,
              style,
              ann.color || '#000000',
              align
            );
            const pngImg = await outDoc.embedPng(pngUrl);
            pdfPage.drawImage(pngImg, {
              x: boxX,
              y: boxY,
              width: boxW,
              height: boxH,
              opacity: ann.opacity ?? 1,
            });
          } else {
            const pdfFont = selectFont(ann.fontFamily, weight, style);
            const padX = boxW < 14 ? 0.5 : 2;
            const padY = boxH < 12 ? 0 : 1;
            const lines = wrapTextLines(content, pdfFont, fontSize, Math.max(3, boxW - padX * 2));
            const lineHeight = fontSize * 1.26;
            lines.forEach((line, idx) => {
              const lineWidth = pdfFont.widthOfTextAtSize(line, fontSize);
              let textX = boxX + padX;
              if (align === 'center') textX = boxX + Math.max(0, (boxW - lineWidth) / 2);
              if (align === 'right') textX = boxX + Math.max(0, boxW - lineWidth - padX);
              const textY = boxY + boxH - fontSize - idx * lineHeight - padY;
              if (textY >= boxY - fontSize * 0.6) {
                pdfPage.drawText(line, {
                  x: textX,
                  y: textY,
                  size: fontSize,
                  font: pdfFont,
                  color: rgb(col.r, col.g, col.b),
                  opacity: ann.opacity ?? 1,
                });
                if (ann.textDecoration === 'underline' && lineWidth > 0) {
                  pdfPage.drawLine({
                    start: { x: textX, y: textY - 1.5 },
                    end: { x: textX + lineWidth, y: textY - 1.5 },
                    thickness: Math.max(0.8, fontSize * 0.07),
                    color: rgb(col.r, col.g, col.b),
                    opacity: ann.opacity ?? 1,
                  });
                }
              }
            });
          }
        }
      } else if (ann.kind === 'stamp') {
        const label = (ann.text || 'APPROVED').toUpperCase();
        pdfPage.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          borderColor: rgb(col.r, col.g, col.b),
          borderWidth: Math.max(0.8, Math.min(2.2, Math.min(boxW, boxH) * 0.12)),
          color: rgb(1, 1, 1),
          opacity: 0.78,
          borderOpacity: ann.opacity ?? 0.92,
        });
        const stampFont = fonts.Helvetica.bold;
        let sz = Math.max(2.5, Math.min(18, boxH * 0.52));
        const maxLabelW = Math.max(2, boxW - Math.min(10, boxW * 0.18));
        while (sz > 2.5 && stampFont.widthOfTextAtSize(label, sz) > maxLabelW) {
          sz -= 0.5;
        }
        const tw = stampFont.widthOfTextAtSize(label, sz);
        pdfPage.drawText(label, {
          x: boxX + Math.max(1, (boxW - tw) / 2),
          y: boxY + Math.max(0.5, (boxH - sz) / 2 + sz * 0.08),
          size: sz,
          font: stampFont,
          color: rgb(col.r, col.g, col.b),
          opacity: ann.opacity ?? 0.95,
        });
      } else if (ann.kind === 'sticky') {
        // Draw crisp sticky note icon badge + optional callout note summary
        pdfPage.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          color: rgb(col.r, col.g, col.b),
          borderColor: rgb(0.55, 0.42, 0.02),
          borderWidth: Math.min(0.9, Math.min(boxW, boxH) * 0.12),
          opacity: 0.95,
        });
        if (boxW >= 6 && boxH >= 6) {
          const insetX = Math.min(4, boxW * 0.2);
          const insetRight2 = Math.min(7, boxW * 0.35);
          const lineThick = Math.max(0.5, Math.min(1.2, boxH * 0.08));
          pdfPage.drawLine({
            start: { x: boxX + insetX, y: boxY + boxH * 0.65 },
            end: { x: boxX + boxW - insetX, y: boxY + boxH * 0.65 },
            thickness: lineThick,
            color: rgb(0.25, 0.2, 0.02),
          });
          pdfPage.drawLine({
            start: { x: boxX + insetX, y: boxY + boxH * 0.4 },
            end: { x: boxX + Math.max(insetX + 1, boxW - insetRight2), y: boxY + boxH * 0.4 },
            thickness: lineThick,
            color: rgb(0.25, 0.2, 0.02),
          });
        }
      } else if ((ann.kind === 'image' || ann.kind === 'signature') && ann.dataUrl) {
        try {
          const isJpeg =
            ann.dataUrl.startsWith('data:image/jpeg') || ann.dataUrl.startsWith('data:image/jpg');
          const embeddedImg = isJpeg
            ? await outDoc.embedJpg(ann.dataUrl)
            : await outDoc.embedPng(ann.dataUrl);
          pdfPage.drawImage(embeddedImg, {
            x: boxX,
            y: boxY,
            width: boxW,
            height: boxH,
            opacity: ann.opacity ?? 1,
          });
        } catch {
          // Skip invalid image dataUrl
        }
      } else if (ann.kind === 'formField') {
        const uniqueName = `${ann.fieldName || 'field'}_${fieldCounter++}`;
        if (ann.fieldType === 'checkbox') {
          const cb = form.createCheckBox(uniqueName);
          cb.addToPage(pdfPage, { x: boxX, y: boxY, width: boxW, height: boxH });
          if (ann.checked) cb.check();
        } else if (ann.fieldType === 'dropdown') {
          const dd = form.createDropdown(uniqueName);
          const opts = ann.options && ann.options.length > 0 ? ann.options : ['Option 1', 'Option 2'];
          dd.setOptions(opts);
          if (ann.fieldValue && opts.includes(ann.fieldValue)) {
            dd.select(ann.fieldValue);
          }
          dd.addToPage(pdfPage, { x: boxX, y: boxY, width: boxW, height: boxH });
        } else {
          const tf = form.createTextField(uniqueName);
          if (ann.fieldValue && isWinAnsiSafe(ann.fieldValue)) {
            tf.setText(ann.fieldValue);
          }
          tf.addToPage(pdfPage, { x: boxX, y: boxY, width: boxW, height: boxH });
        }
      }
    }

    // Draw Document Watermark if enabled
    if (watermark.enabled && watermark.text.trim() && isWinAnsiSafe(watermark.text)) {
      const wmFont = fonts.Helvetica.bold;
      const wmColor = hexToRgbNormalized(watermark.color);
      const textWidth = wmFont.widthOfTextAtSize(watermark.text, watermark.fontSize);
      const rad = (watermark.rotation * Math.PI) / 180;
      const drawX = pageW / 2 - (textWidth / 2) * Math.cos(rad);
      const drawY = pageH / 2 - (textWidth / 2) * Math.sin(rad);

      pdfPage.drawText(watermark.text, {
        x: drawX,
        y: drawY,
        size: watermark.fontSize,
        font: wmFont,
        color: rgb(wmColor.r, wmColor.g, wmColor.b),
        opacity: watermark.opacity,
        rotate: degrees(watermark.rotation),
      });
    }

    // Draw Header & Footer / Page Numbers if enabled
    if (headerFooter.enabled) {
      const hfFont = fonts.Helvetica.normal;
      const hfCol = hexToRgbNormalized(headerFooter.color);
      const sz = headerFooter.fontSize || 9.5;
      const margin = 36;
      const pageNum = params.numbering?.page ?? pageIdx + 1;
      const total = params.numbering?.total ?? targetPages.length;

      const slots: Array<{ tpl: string; xAlign: 'left' | 'center' | 'right'; y: number }> = [
        { tpl: headerFooter.headerLeft, xAlign: 'left', y: pageH - 24 },
        { tpl: headerFooter.headerCenter, xAlign: 'center', y: pageH - 24 },
        { tpl: headerFooter.headerRight, xAlign: 'right', y: pageH - 24 },
        { tpl: headerFooter.footerLeft, xAlign: 'left', y: 18 },
        { tpl: headerFooter.footerCenter, xAlign: 'center', y: 18 },
        { tpl: headerFooter.footerRight, xAlign: 'right', y: 18 },
      ];

      for (const slot of slots) {
        const formatted = formatHeaderFooterToken(slot.tpl, pageNum, total);
        if (!formatted || !isWinAnsiSafe(formatted)) continue;
        const w = hfFont.widthOfTextAtSize(formatted, sz);
        let x = margin;
        if (slot.xAlign === 'center') x = (pageW - w) / 2;
        if (slot.xAlign === 'right') x = pageW - margin - w;
        pdfPage.drawText(formatted, {
          x,
          y: slot.y,
          size: sz,
          font: hfFont,
          color: rgb(hfCol.r, hfCol.g, hfCol.b),
        });
      }
    }
  }

  return outDoc.save();
}

export function triggerBlobDownload(bytes: Uint8Array, filename: string, mime = 'application/pdf'): void {
  const safeBuf = new Uint8Array(bytes.length);
  safeBuf.set(bytes);
  const blob = new Blob([safeBuf.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function parsePageRangeExpression(expr: string, totalPages: number): number[] {
  const indices = new Set<number>();
  const parts = expr
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-').map((s) => s.trim());
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);
      if (!Number.isNaN(start) && !Number.isNaN(end)) {
        const lo = Math.max(1, Math.min(start, end));
        const hi = Math.min(totalPages, Math.max(start, end));
        for (let p = lo; p <= hi; p++) indices.add(p - 1);
      }
    } else {
      const p = parseInt(part, 10);
      if (!Number.isNaN(p) && p >= 1 && p <= totalPages) {
        indices.add(p - 1);
      }
    }
  }
  return Array.from(indices).sort((a, b) => a - b);
}
