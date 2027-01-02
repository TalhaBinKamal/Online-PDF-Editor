import * as pdfjsLib from 'pdfjs-dist';
import {
  LineCapStyle,
  PDFBool,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFObjectCopier,
  PDFPage,
  PDFRef,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
} from 'pdf-lib';
import type {
  HiddenTextRef,
  PdfAnnotation,
  PdfFontFamily,
} from '../types/pdf';
import { hasBangla, splitScriptRuns } from './bangla';
import { BanglaWriter } from './banglaWriter';
import { hideTextRunsOnPage } from './contentStreamEditor';
import { parsedPdf, readSourceFace } from './parsedPdf';
import {
  getEffectivePageDimensions,
  getSharedPdfWorker,
  hexToRgbNormalized,
  type ExportOptions,
} from './pdfEngine';
import { coversText, originalFontName } from './sourceFonts';

/** Copies pages into one document, sharing fonts and images between pages from the same file. */
class PageImporter {
  private readonly copiers = new Map<PDFDocument, PDFObjectCopier>();
  private readonly target: PDFDocument;

  constructor(target: PDFDocument) {
    this.target = target;
  }

  copy(source: PDFDocument, pageIndex: number, hide: HiddenTextRef[] = []) {
    let copier = this.copiers.get(source);
    if (!copier) {
      copier = PDFObjectCopier.for(source.context, this.target.context);
      this.copiers.set(source, copier);
    }
    const { node } = source.getPage(pageIndex);
    const original = node.get(PDFName.Contents);
    // The source is shared, so swap in the edited content only while copying.
    const matched = hideTextRunsOnPage(source, pageIndex, hide);
    try {
      const copied = copier.copy(node);
      const page = PDFPage.of(copied, this.target.context.register(copied), this.target);
      return { page, matched };
    } finally {
      const edited = node.get(PDFName.Contents);
      if (original && edited !== original) {
        node.set(PDFName.Contents, original);
        if (edited instanceof PDFRef) source.context.delete(edited);
      }
    }
  }
}

export async function singlePageWithoutText(
  bytes: Uint8Array,
  pageIndex: number,
  refs: HiddenTextRef[]
): Promise<{ bytes: Uint8Array; unmatched: number[] }> {
  const source = await parsedPdf(bytes);
  const doc = await PDFDocument.create();
  const { page, matched } = new PageImporter(doc).copy(source, pageIndex, refs);
  doc.addPage(page);
  return {
    bytes: await doc.save({ useObjectStreams: false }),
    unmatched: refs.map((_, i) => i).filter(i => !matched.has(i)),
  };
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

// Windows-1252 letters and punctuation that the standard PDF fonts can draw.
const WIN_ANSI_EXTRAS = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

function isWinAnsiSafe(text: string): boolean {
  for (const c of text) {
    const code = c.codePointAt(0)!;
    if (code === 9 || code === 10 || code === 13) continue;
    if (code >= 32 && code <= 126) continue;
    if (code >= 160 && code <= 255) continue;
    if (WIN_ANSI_EXTRAS.has(c)) continue;
    return false;
  }
  return true;
}

/** True when every part of the text has a real font, so it need not become an image. */
function isDrawable(text: string): boolean {
  return splitScriptRuns(text).every(run => run.bangla || isWinAnsiSafe(run.text));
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
      ? 'Georgia, "Times New Roman", "Potro Bangla Serif", serif'
      : fontFamily === 'Courier'
        ? '"Courier New", "Potro Bangla", monospace'
        : 'Inter, Helvetica, Arial, "Potro Bangla", sans-serif';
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

function wrapTextLines(text: string, widthOf: (text: string) => number, maxWidth: number): string[] {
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
      if (widthOf(candidate) <= maxWidth || !current) {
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

// Regular, bold, italic, bold italic
const STANDARD_FONTS: Record<PdfFontFamily, StandardFonts[]> = {
  Helvetica: [
    StandardFonts.Helvetica, StandardFonts.HelveticaBold,
    StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique,
  ],
  Times: [
    StandardFonts.TimesRoman, StandardFonts.TimesRomanBold,
    StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic,
  ],
  Courier: [
    StandardFonts.Courier, StandardFonts.CourierBold,
    StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique,
  ],
};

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
  outDoc.setProducer('Potro (pdf-lib)');
  outDoc.setModificationDate(new Date());

  const importer = new PageImporter(outDoc);
  const bangla = new BanglaWriter(outDoc);

  // Embed each standard font only when something uses it.
  const standardFonts = new Map<StandardFonts, Promise<PDFFont>>();
  const selectFont = (
    family: PdfFontFamily = 'Helvetica',
    weight: 'normal' | 'bold' = 'normal',
    style: 'normal' | 'italic' = 'normal'
  ): Promise<PDFFont> => {
    const name = (STANDARD_FONTS[family] ?? STANDARD_FONTS.Helvetica)[
      (weight === 'bold' ? 1 : 0) + (style === 'italic' ? 2 : 0)
    ];
    let font = standardFonts.get(name);
    if (!font) standardFonts.set(name, font = outDoc.embedFont(name));
    return font;
  };

  /** One line style that can mix Bangla with other text. */
  const textStyle = async (
    sample: string,
    size: number,
    family?: PdfFontFamily,
    weight?: 'normal' | 'bold',
    style?: 'normal' | 'italic',
    override?: PDFFont
  ) => {
    const latin = override ?? await selectFont(family, weight, style);
    const banglaFont = hasBangla(sample) || /[\u0964\u0965\u200c\u200d]/.test(sample)
      ? await bangla.font(family, weight) : undefined;
    const runWidth = (run: { text: string; bangla: boolean }) =>
      run.bangla && banglaFont && !override
        ? banglaFont.width(run.text, size) : latin.widthOfTextAtSize(run.text, size);
    const runsOf = (text: string) =>
      override ? [{ text, bangla: false }] : splitScriptRuns(text);
    return {
      width: (text: string) => runsOf(text).reduce((sum, run) => sum + runWidth(run), 0),
      draw: (
        page: PDFPage,
        text: string,
        o: { x: number; y: number; color: { r: number; g: number; b: number }; opacity?: number; rotation?: number }
      ) => {
        const rotation = o.rotation ?? 0;
        const rad = rotation * Math.PI / 180;
        let offset = 0;
        for (const run of runsOf(text)) {
          const x = o.x + offset * Math.cos(rad);
          const y = o.y + offset * Math.sin(rad);
          if (run.bangla && banglaFont) {
            bangla.draw(page, banglaFont, run.text, {
              x, y, size, color: o.color, opacity: o.opacity ?? 1, italic: style === 'italic', rotation,
            });
          } else {
            page.drawText(run.text, {
              x, y, size, font: latin,
              color: rgb(o.color.r, o.color.g, o.color.b),
              opacity: o.opacity, rotate: degrees(rotation),
            });
          }
          offset += runWidth(run);
        }
      },
    };
  };

  // The same signature or logo is often placed on many pages.
  const images = new Map<string, Promise<PDFImage>>();
  const embedImage = (dataUrl: string) => {
    let image = images.get(dataUrl);
    if (!image) {
      image = /^data:image\/jpe?g/.test(dataUrl)
        ? outDoc.embedJpg(dataUrl) : outDoc.embedPng(dataUrl);
      images.set(dataUrl, image);
    }
    return image;
  };

  const annotationsByPage = new Map<string, PdfAnnotation[]>();
  for (const ann of annotations) {
    const list = annotationsByPage.get(ann.pageId);
    if (list) list.push(ann);
    else annotationsByPage.set(ann.pageId, [ann]);
  }

  const wanted = onlyPageIds && new Set(onlyPageIds);
  const targetPages = wanted ? pages.filter((p) => wanted.has(p.id)) : pages;

  const embedded = new Map<Uint8Array, PDFFont>();
  const form = outDoc.getForm();
  let fieldCounter = 1;

  for (let pageIdx = 0; pageIdx < targetPages.length; pageIdx++) {
    const managed = targetPages[pageIdx];
    const pageAnnotations = annotationsByPage.get(managed.id) ?? [];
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
      const srcDoc = await parsedPdf(sources[managed.sourceId].bytes);
      const { page: copiedPage, matched } = importer.copy(
        srcDoc, managed.sourcePageIndex, existingEditEntries.map((e) => e.ref)
      );
      existingEditEntries.forEach((entry, idx) => {
        if (!matched.has(idx)) unmatchedEditIds.add(entry.annId);
      });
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
        const path = ann.points
          .map((pt, i) => `${i ? 'L' : 'M'} ${(pt.x * pageW).toFixed(2)} ${(pt.y * pageH).toFixed(2)}`)
          .join(' ');
        pdfPage.drawSvgPath(path, {
          x: 0,
          y: pageH,
          borderColor: rgb(col.r, col.g, col.b),
          borderWidth: ann.strokeWidth || 2.2,
          borderOpacity: ann.opacity ?? 1,
          borderLineCap: LineCapStyle.Round,
        });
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
          const face = name && source && !hasBangla(content) && await readSourceFace(source.bytes, managed.sourcePageIndex, name);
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
          if (!original && !isDrawable(content)) {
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
            const text = await textStyle(content, fontSize, ann.fontFamily, weight, style, original);
            const rawLines = content.replace(/\r\n/g, '\n').split('\n');
            rawLines.forEach((line, idx) => {
              if (!line) return;
              const textY = baseY - idx * fontSize * 1.2;
              const lineWidth = text.width(line);
              text.draw(pdfPage, line, { x: baseX, y: textY, color: col, opacity: ann.opacity ?? 1 });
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
          } else if (!isDrawable(content)) {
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
            const text = await textStyle(content, fontSize, ann.fontFamily, weight, style);
            const padX = boxW < 14 ? 0.5 : 2;
            const padY = boxH < 12 ? 0 : 1;
            const lines = wrapTextLines(content, text.width, Math.max(3, boxW - padX * 2));
            const lineHeight = fontSize * 1.26;
            lines.forEach((line, idx) => {
              const lineWidth = text.width(line);
              let textX = boxX + padX;
              if (align === 'center') textX = boxX + Math.max(0, (boxW - lineWidth) / 2);
              if (align === 'right') textX = boxX + Math.max(0, boxW - lineWidth - padX);
              const textY = boxY + boxH - fontSize - idx * lineHeight - padY;
              if (textY >= boxY - fontSize * 0.6) {
                text.draw(pdfPage, line, { x: textX, y: textY, color: col, opacity: ann.opacity ?? 1 });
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
        const stampFont = await selectFont('Helvetica', 'bold');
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
          const embeddedImg = await embedImage(ann.dataUrl);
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
          tf.addToPage(pdfPage, { x: boxX, y: boxY, width: boxW, height: boxH });
          if (ann.fieldValue) {
            if (isWinAnsiSafe(ann.fieldValue)) {
              tf.setText(ann.fieldValue);
            } else {
              tf.acroField.setValue(PDFHexString.fromText(ann.fieldValue));
              if (isDrawable(ann.fieldValue)) {
                // pdf-lib cannot draw this value, so supply the field's appearance.
                const size = Math.max(4, Math.min(12, boxH * 0.55));
                const latin = await selectFont();
                const font = await bangla.font();
                const ref = bangla.fieldAppearance(
                  splitScriptRuns(ann.fieldValue), font, latin, size, boxW, boxH
                );
                tf.acroField.getWidgets().forEach(widget => widget.setNormalAppearance(ref));
              } else {
                form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True);
              }
            }
          }
        }
      }
    }

    // Draw Document Watermark if enabled
    if (watermark.enabled && watermark.text.trim() && isDrawable(watermark.text)) {
      const text = await textStyle(watermark.text, watermark.fontSize, 'Helvetica', 'bold');
      const textWidth = text.width(watermark.text);
      const rad = (watermark.rotation * Math.PI) / 180;
      text.draw(pdfPage, watermark.text, {
        x: pageW / 2 - (textWidth / 2) * Math.cos(rad),
        y: pageH / 2 - (textWidth / 2) * Math.sin(rad),
        color: hexToRgbNormalized(watermark.color),
        opacity: watermark.opacity,
        rotation: watermark.rotation,
      });
    }

    // Draw Header & Footer / Page Numbers if enabled
    if (headerFooter.enabled) {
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
        if (!formatted || !isDrawable(formatted)) continue;
        const text = await textStyle(formatted, sz);
        const w = text.width(formatted);
        let x = margin;
        if (slot.xAlign === 'center') x = (pageW - w) / 2;
        if (slot.xAlign === 'right') x = pageW - margin - w;
        text.draw(pdfPage, formatted, { x, y: slot.y, color: hfCol });
      }
    }
  }

  bangla.finish();
  return outDoc.save();
}
