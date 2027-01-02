import { glyphsToLogicalText, hasBangla } from './bangla';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api';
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
import type { PageGlyph } from './contentStreamEditor';

pdfjsLib.GlobalWorkerOptions.workerSrc = `${import.meta.env.BASE_URL}pdf.worker.min.mjs`;

let sharedPdfWorker: pdfjsLib.PDFWorker | null = null;
export function getSharedPdfWorker(): pdfjsLib.PDFWorker {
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
    const { singlePageWithoutText } = await import('./pdfExport');
    const { bytes, unmatched } = await singlePageWithoutText(source.bytes, pageIndex, refs);
    const loadingTask = pdfjsLib.getDocument({
      data: bytes,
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

/** Load the editing code and parse the file early, so the first edit feels immediate. */
export async function prepareTextEditing(source: LoadedPdfSource): Promise<void> {
  try {
    const [{ parsedPdf }] = await Promise.all([import('./parsedPdf'), import('./pdfExport')]);
    await parsedPdf(source.bytes);
  } catch {
    // The edit itself reports any problem with the file.
  }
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
  // pdf.js detaches the buffer it receives, so give it a copy and keep the original.
  const loadingTask = pdfjsLib.getDocument({
    data: rawBytes.slice(),
    fontExtraProperties: true,
    worker: getSharedPdfWorker(),
    disableWorkerRendering: true,
  });
  const proxy = await loadingTask.promise;
  const sourceId = existingSourceId || generateId('src');

  const readPage = async (pageNumber: number): Promise<ManagedPage> => {
    const pdfPage = await proxy.getPage(pageNumber);
    const viewport = pdfPage.getViewport({ scale: 1, rotation: 0 });
    return {
      id: generateId('page'),
      sourceId,
      sourcePageIndex: pageNumber - 1,
      baseWidth: viewport.width,
      baseHeight: viewport.height,
      nativeRotation: pdfPage.rotate || 0,
      rotationDelta: 0,
    };
  };
  const pages = await Promise.all(
    Array.from({ length: proxy.numPages }, (_, i) => readPage(i + 1))
  );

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
    source: { sourceId, bytes: rawBytes, proxy },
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

const thumbnailCache = new Map<string, Promise<string>>();
const MAX_THUMBNAILS = 600;

export function pageThumbnail(
  page: ManagedPage,
  sources: Record<string, LoadedPdfSource>
): Promise<string> {
  const key = JSON.stringify([
    page.sourceId, page.sourcePageIndex, page.rotationDelta, page.crop, page.baseWidth, page.baseHeight,
  ]);
  const hit = thumbnailCache.get(key);
  if (hit) return hit;
  const pending = (async () => {
    const canvas = document.createElement('canvas');
    const dims = getEffectivePageDimensions(page);
    await renderManagedPageToCanvas(page, sources, canvas, Math.min(180 / dims.width, 230 / dims.height));
    return canvas.toDataURL('image/jpeg', 0.84);
  })();
  thumbnailCache.set(key, pending);
  if (thumbnailCache.size > MAX_THUMBNAILS) thumbnailCache.delete(thumbnailCache.keys().next().value!);
  pending.catch(() => thumbnailCache.delete(key));
  return pending;
}

// Search and inline editing share extraction work. Bound the cache for long
// documents and release it on close.
const textCache = new WeakMap<PDFDocumentProxy, Map<string, Promise<DetectedTextSpan[]>>>();

export function extractPageTextSpans(
  page: ManagedPage,
  sources: Record<string, LoadedPdfSource>,
  /** Exact font styles need extra parsing. Search and text export can skip it. */
  withStyles = true
): Promise<DetectedTextSpan[]> {
  const proxy = sources[page.sourceId]?.proxy;
  if (!proxy) return Promise.resolve([]);
  let cache = textCache.get(proxy);
  if (!cache) {
    cache = new Map();
    textCache.set(proxy, cache);
  }
  const key = JSON.stringify([page.id, page.sourcePageIndex, page.rotationDelta, page.crop, withStyles]);
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = readPageTextSpans(page, sources, withStyles);
  cache.set(key, pending);
  if (cache.size > 4000) cache.delete(cache.keys().next().value!);
  pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key);
  });
  return pending;
}

interface TextLine {
  first: TextItem;
  /** Index of the first item, used for a stable span id */
  index: number;
  str: string;
  width: number;
}

/** pdf.js splits a line at every small jump. Join the pieces so a line is edited as one. */
function joinTextItems(items: Array<TextItem | TextMarkedContent>, glyphs: PageGlyph[]): TextLine[] {
  const pageHasBangla = glyphs.length > 0;
  const lines: TextLine[] = [];
  let line: TextLine | undefined;
  items.forEach((item, index) => {
    if (!('str' in item) || (!item.str && !item.width)) return;
    const size = Math.hypot(item.transform[2], item.transform[3]) || 1;
    // On Bangla pages pdf.js reports skipped glyphs as wide spaces. Glyph positions show the real gaps.
    if (line && pageHasBangla && !item.str.trim() && item.width >= size) return;
    if (line) {
      const a = line.first.transform;
      const b = item.transform;
      const scale = Math.hypot(a[0], a[1]) || 1;
      const [ux, uy] = [a[0] / scale, a[1] / scale];
      const along = (b[4] - a[4]) * ux + (b[5] - a[5]) * uy;
      const across = Math.abs((b[5] - a[5]) * ux - (b[4] - a[4]) * uy);
      const gap = along - line.width;
      const sameShape = [0, 1, 2, 3].every(i => Math.abs(a[i] - b[i]) < 0.02 * size);
      const blank = !item.str.trim();
      if (
        sameShape &&
        // Bangla marks sit off the baseline and Latin digits come from another font.
        across < (pageHasBangla ? 0.35 : 0.02) * size &&
        (pageHasBangla || blank || item.fontName === line.first.fontName) &&
        (pageHasBangla ? along > -0.3 * size : gap > -0.3 * size) && gap < 0.5 * size &&
        (!blank || item.width < size)
      ) {
        if (gap > 0.15 * size && !/\s$/.test(line.str) && !blank) line.str += ' ';
        line.str += item.str;
        line.width = Math.max(line.width, along + item.width);
        coverGlyphs(line, glyphs);
        return;
      }
    }
    if (!item.str.trim()) {
      line = undefined;
      return;
    }
    line = { first: item, index, str: item.str, width: item.width };
    coverGlyphs(line, glyphs);
    lines.push(line);
  });
  return lines;
}

/** Glyph positions measured along and across the direction of a line. */
function* glyphsOnLine(line: TextLine, glyphs: PageGlyph[]) {
  const t = line.first.transform;
  const scale = Math.hypot(t[0], t[1]) || 1;
  const size = Math.hypot(t[2], t[3]) || scale;
  const [ux, uy] = [t[0] / scale, t[1] / scale];
  const along = (x: number, y: number) => (x - t[4]) * ux + (y - t[5]) * uy;
  for (const glyph of glyphs) {
    const across = Math.abs((glyph.y - t[5]) * ux - (glyph.x - t[4]) * uy);
    if (across > 0.42 * size) continue;
    yield {
      glyph,
      size,
      start: along(glyph.startX, glyph.startY),
      mid: along(glyph.x, glyph.y),
      end: along(glyph.endX, glyph.endY),
    };
  }
}

/** pdf.js leaves unnamed glyphs out of a line's width. Extend it over any that touch its end. */
function coverGlyphs(line: TextLine, glyphs: PageGlyph[]) {
  for (const { start, end, size } of glyphsOnLine(line, glyphs)) {
    if (start > -0.1 * size && start < line.width + 0.05 * size && end > line.width) line.width = end;
  }
}

/** Rebuild a Bangla line from its glyphs, because pdf.js drops conjuncts and vowel order. */
function readBanglaLine(line: TextLine, glyphs: PageGlyph[]): string {
  const parts: Array<{ text: string; logical: boolean }> = [];
  const used = new Set<object>();
  let last: number | undefined;
  for (const { glyph, size, start, mid, end } of glyphsOnLine(line, glyphs)) {
    if (mid < -0.08 * size || mid > line.width + 0.08 * size) continue;
    const text = glyph.actual ? (used.has(glyph.actual) ? '' : glyph.actual.text) : glyph.text;
    if (text === undefined) return '';
    if (glyph.actual) used.add(glyph.actual);
    if (last !== undefined && start - last > 0.2 * size && text.trim() && !/\s$/.test(parts.at(-1)?.text ?? '')) {
      parts.push({ text: ' ', logical: true });
    }
    if (text) parts.push({ text, logical: Boolean(glyph.actual) });
    last = Math.max(last ?? -Infinity, end);
  }
  return glyphsToLogicalText(parts);
}

async function readPageTextSpans(
  page: ManagedPage,
  sources: Record<string, LoadedPdfSource>,
  withStyles: boolean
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
  const needsFontLoad = withStyles && textContent.items.some(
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
  let glyphs: PageGlyph[] = [];
  if (textContent.items.some(item => 'str' in item && hasBangla(item.str))) {
    try {
      const [{ parsedPdf }, { readPageGlyphs }] = await Promise.all([
        import('./parsedPdf'), import('./contentStreamEditor'),
      ]);
      glyphs = readPageGlyphs(await parsedPdf(sources[page.sourceId].bytes), page.sourcePageIndex);
    } catch {
      // Keep the text pdf.js found if the page cannot be read directly.
    }
  }
  joinTextItems(textContent.items, glyphs).forEach((line) => {
    const rawItem = { ...line.first, width: line.width };
    const idx = line.index;
    const needsRepair = glyphs.length > 0 && (hasBangla(line.str) || line.str.includes('\0'));
    const str = ((needsRepair && readBanglaLine(line, glyphs)) || line.str)
      .replace(/[\0\u200b]/g, '').trimEnd();
    if (!str.trim()) return;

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

export interface ExportOptions {
  pages: ManagedPage[];
  sources: Record<string, LoadedPdfSource>;
  annotations: PdfAnnotation[];
  watermark: WatermarkConfig;
  headerFooter: HeaderFooterConfig;
  metadata: DocumentMetadata;
  onlyPageIds?: string[];
  numbering?: { page: number; total: number };
}

// The PDF writer is large, so it loads on first use instead of at startup.
export async function renderEditedPage(options: ExportOptions, index: number) {
  return (await import('./pdfExport')).renderEditedPage(options, index);
}

export async function exportEditedPdfBytes(options: ExportOptions): Promise<Uint8Array> {
  return (await import('./pdfExport')).exportEditedPdfBytes(options);
}

export async function convertImagesToPdfBytes(files: File[]): Promise<Uint8Array> {
  return (await import('./pdfExport')).convertImagesToPdfBytes(files);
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
