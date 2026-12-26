import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import type { Font } from '@pdf-lib/fontkit';
import type { PdfAnnotation } from '../types/pdf';

export function originalFontName(ann: PdfAnnotation) {
  const src = ann.sourceFont;
  return src && src.family === ann.fontFamily && src.weight === ann.fontWeight &&
    src.style === ann.fontStyle ? src.name : undefined;
}

interface SourceFace {
  bytes: Uint8Array<ArrayBuffer>;
  font: Font;
}

const documents = new WeakMap<Uint8Array, Promise<PDFDocument>>();
const faces = new WeakMap<PDFRawStream, Promise<SourceFace>>();

export async function sourceFace(bytes: Uint8Array, index: number, name: string) {
  try {
    if (!documents.has(bytes)) documents.set(bytes, PDFDocument.load(bytes, { ignoreEncryption: true }));
    const doc = await documents.get(bytes)!;
    const fonts = doc.getPage(index).node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
    if (!fonts) return;
    for (const key of fonts.keys()) {
      const dict = fonts.lookupMaybe(key, PDFDict);
      if (dict?.lookupMaybe(PDFName.of('BaseFont'), PDFName)?.decodeText() !== name) continue;
      const descendant = dict.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray)?.lookup(0, PDFDict);
      const descriptor = (descendant ?? dict).lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
      const stream = descriptor?.lookup(PDFName.of('FontFile2'))
        ?? descriptor?.lookup(PDFName.of('FontFile3'));
      if (!(stream instanceof PDFRawStream)) continue;
      if (!faces.has(stream)) {
        faces.set(stream, (async () => {
          const data = new Uint8Array(decodePDFRawStream(stream).decode());
          const { default: fontkit } = await import('@pdf-lib/fontkit');
          const font = fontkit.create(data);
          // Subsets without a Unicode cmap cannot reliably encode replacement text.
          if (!font.characterSet.length) throw new Error('Missing character map');
          return { font, bytes: data };
        })());
      }
      return await faces.get(stream);
    }
  } catch {
    // Unsupported or damaged embedded fonts use the standard family fallback.
    return;
  }
}

export function coversText(face: SourceFace, text: string) {
  return Array.from(text).every(c => face.font.hasGlyphForCodePoint(c.codePointAt(0)!));
}
