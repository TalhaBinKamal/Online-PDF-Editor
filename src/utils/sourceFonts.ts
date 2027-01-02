import type { Font } from '@pdf-lib/fontkit';
import type { PdfAnnotation } from '../types/pdf';

export interface SourceFace {
  bytes: Uint8Array<ArrayBuffer>;
  font: Font;
}

export function originalFontName(ann: PdfAnnotation) {
  const src = ann.sourceFont;
  return src && src.family === ann.fontFamily && src.weight === ann.fontWeight &&
    src.style === ann.fontStyle ? src.name : undefined;
}

export async function sourceFace(bytes: Uint8Array, index: number, name: string) {
  const { readSourceFace } = await import('./parsedPdf');
  return readSourceFace(bytes, index, name);
}

export function coversText(face: SourceFace, text: string) {
  return Array.from(text).every(c => face.font.hasGlyphForCodePoint(c.codePointAt(0)!));
}
