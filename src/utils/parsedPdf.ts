import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import type { SourceFace } from './sourceFonts';

const documents = new WeakMap<Uint8Array, Promise<PDFDocument>>();
const faces = new WeakMap<PDFRawStream, Promise<SourceFace>>();

/**
 * Parsing a large file is slow, so every edit and export shares one parsed copy.
 * Treat it as read-only: undo any temporary change before yielding.
 */
export function parsedPdf(bytes: Uint8Array): Promise<PDFDocument> {
  let pending = documents.get(bytes);
  if (!pending) {
    pending = PDFDocument.load(bytes, { ignoreEncryption: true });
    documents.set(bytes, pending);
    pending.catch(() => documents.delete(bytes));
  }
  return pending;
}

export async function readSourceFace(bytes: Uint8Array, index: number, name: string) {
  try {
    const doc = await parsedPdf(bytes);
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
