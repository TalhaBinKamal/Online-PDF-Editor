import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames as Ops,
  PDFNumber,
  type PDFFont,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib';
import * as hb from 'harfbuzzjs';
import sansRegular from '../assets/fonts/noto-sans-bengali-400.ttf?url';
import sansBold from '../assets/fonts/noto-sans-bengali-700.ttf?url';
import serifRegular from '../assets/fonts/noto-serif-bengali-400.ttf?url';
import serifBold from '../assets/fonts/noto-serif-bengali-700.ttf?url';
import type { PdfFontFamily } from '../types/pdf';
import type { ScriptRun } from './bangla';

interface ShapedGlyph {
  id: number;
  /** Text this glyph stands for. The first glyph of a cluster carries all of it. */
  text: string;
  advance: number;
  dx: number;
  dy: number;
}

interface LoadedFont {
  bytes: Uint8Array;
  font: hb.Font;
  face: hb.Face;
}

const URLS = { sansRegular, sansBold, serifRegular, serifBold };
type FontKey = keyof typeof URLS;
const loaded = new Map<FontKey, Promise<LoadedFont>>();

function loadFont(key: FontKey): Promise<LoadedFont> {
  let pending = loaded.get(key);
  if (!pending) {
    pending = (async () => {
      const res = await fetch(URLS[key]);
      if (!res.ok) throw new Error('Could not load the Bangla font');
      const buffer = await res.arrayBuffer();
      const face = new hb.Face(new hb.Blob(buffer));
      return { bytes: new Uint8Array(buffer), face, font: new hb.Font(face) };
    })();
    loaded.set(key, pending);
    pending.catch(() => loaded.delete(key));
  }
  return pending;
}

const num = (n: number) => PDFNumber.of(Math.round(n * 1000) / 1000);
const hex4 = (n: number) => n.toString(16).padStart(4, '0');
const utf16Hex = (text: string) =>
  Array.from({ length: text.length }, (_, i) => hex4(text.charCodeAt(i))).join('');

/** One Bangla font in one output document. Text stays selectable, searchable and editable. */
class BanglaFont {
  readonly ref: PDFRef;
  private readonly doc: PDFDocument;
  private readonly source: LoadedFont;
  private readonly key: FontKey;
  private readonly shaped = new Map<string, ShapedGlyph[]>();
  // A code per (glyph, text) pair lets every conjunct map back to its exact letters.
  private readonly codes = new Map<string, number>();
  private readonly used: ShapedGlyph[] = [];

  constructor(doc: PDFDocument, source: LoadedFont, key: FontKey) {
    this.doc = doc;
    this.source = source;
    this.key = key;
    this.ref = doc.context.nextRef();
  }

  shape(text: string): ShapedGlyph[] {
    const hit = this.shaped.get(text);
    if (hit) return hit;
    const buffer = new hb.Buffer();
    buffer.addText(text);
    buffer.guessSegmentProperties();
    hb.shape(this.source.font, buffer);
    const infos = buffer.getGlyphInfos();
    const positions = buffer.getGlyphPositions();
    const starts = [...new Set(infos.map(g => g.cluster))].sort((a, b) => a - b);
    const glyphs = infos.map((info, i): ShapedGlyph => {
      const first = i === 0 || infos[i - 1].cluster !== info.cluster;
      const next = starts[starts.indexOf(info.cluster) + 1] ?? text.length;
      const pos = positions[i];
      return {
        id: info.codepoint,
        // Readers treat an empty mapping as unknown, so mark the rest as zero width.
        text: first ? text.slice(info.cluster, next) : '\u200b',
        advance: pos.xAdvance,
        dx: pos.xOffset,
        dy: pos.yOffset,
      };
    });
    this.shaped.set(text, glyphs);
    return glyphs;
  }

  width(text: string, size: number): number {
    return this.shape(text).reduce((sum, g) => sum + g.advance, 0) * size / 1000;
  }

  private code(glyph: ShapedGlyph): string {
    const key = `${glyph.id}:${glyph.text}`;
    let code = this.codes.get(key);
    if (code === undefined) {
      this.used.push(glyph);
      code = this.used.length;
      this.codes.set(key, code);
    }
    return hex4(code);
  }

  /** Operators for a run, starting at the current text position. */
  operators(text: string, size: number, name: PDFName): PDFOperator[] {
    const { context } = this.doc;
    const ops = [
      PDFOperator.of(Ops.BeginMarkedContentSequence, [
        // pdf-lib writes any PDF object here, but its types leave out dictionaries.
        PDFName.of('Span'), context.obj({ ActualText: PDFHexString.fromText(text) }) as unknown as PDFName,
      ]),
      PDFOperator.of(Ops.SetFontAndSize, [name, num(size)]),
    ];
    let items = context.obj([]);
    let rise = 0;
    const flush = () => {
      if (items.size()) ops.push(PDFOperator.of(Ops.ShowTextAdjusted, [items]));
      items = context.obj([]);
    };
    for (const glyph of this.shape(text)) {
      if (glyph.dy !== rise) {
        flush();
        rise = glyph.dy;
        ops.push(PDFOperator.of(Ops.SetTextRise, [num(rise * size / 1000)]));
      }
      const natural = this.source.font.glyphHAdvance(glyph.id);
      if (glyph.dx) items.push(num(-glyph.dx));
      items.push(PDFHexString.of(this.code(glyph)));
      const after = natural + glyph.dx - glyph.advance;
      if (after) items.push(num(after));
    }
    flush();
    if (rise) ops.push(PDFOperator.of(Ops.SetTextRise, [num(0)]));
    ops.push(PDFOperator.of(Ops.EndMarkedContent));
    return ops;
  }

  finish() {
    const { context } = this.doc;
    const { source } = this;
    const extents = source.font.hExtents();
    const baseFont = this.key.startsWith('sans') ? 'NotoSansBengali' : 'NotoSerifBengali';
    const fontName = `${baseFont}-${this.key.endsWith('Bold') ? 'Bold' : 'Regular'}`;

    const gids = new Uint8Array((this.used.length + 1) * 2);
    this.used.forEach((g, i) => {
      gids[(i + 1) * 2] = g.id >> 8;
      gids[(i + 1) * 2 + 1] = g.id & 255;
    });
    const mappings = this.used.map((g, i) => `<${hex4(i + 1)}> <${utf16Hex(g.text)}>`);
    const chunks: string[] = [];
    for (let i = 0; i < mappings.length; i += 100) {
      const part = mappings.slice(i, i + 100);
      chunks.push(`${part.length} beginbfchar\n${part.join('\n')}\nendbfchar`);
    }
    const cmap = [
      '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /Adobe-Identity-UCS def', '/CMapType 2 def',
      '1 begincodespacerange', '<0000> <ffff>', 'endcodespacerange',
      ...chunks, 'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end',
    ].join('\n');

    const descriptor = context.register(context.obj({
      Type: 'FontDescriptor',
      FontName: fontName,
      Flags: this.key.startsWith('serif') ? 6 : 4,
      FontBBox: [-700, extents.descender, 1500, extents.ascender],
      ItalicAngle: 0,
      Ascent: extents.ascender,
      Descent: extents.descender,
      CapHeight: 700,
      StemV: this.key.endsWith('Bold') ? 140 : 80,
      FontFile2: context.register(context.flateStream(source.bytes, { Length1: source.bytes.length })),
    }));
    const descendant = context.register(context.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: fontName,
      CIDSystemInfo: {
        Registry: PDFHexString.of('41646f6265'),
        Ordering: PDFHexString.of('4964656e74697479'),
        Supplement: 0,
      },
      FontDescriptor: descriptor,
      DW: 0,
      W: [1, this.used.map(g => source.font.glyphHAdvance(g.id))],
      CIDToGIDMap: context.register(context.flateStream(gids)),
    }));
    context.assign(this.ref, context.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: fontName,
      Encoding: 'Identity-H',
      DescendantFonts: [descendant],
      ToUnicode: context.register(context.flateStream(cmap)),
    }));
  }
}

export interface BanglaRunOptions {
  /** Start of the baseline */
  x: number;
  y: number;
  size: number;
  color: { r: number; g: number; b: number };
  opacity: number;
  italic: boolean;
  /** Degrees, counterclockwise */
  rotation: number;
}

export class BanglaWriter {
  private readonly fonts = new Map<FontKey, BanglaFont>();
  private readonly names = new WeakMap<PDFPage, Map<BanglaFont, PDFName>>();
  private readonly doc: PDFDocument;

  constructor(doc: PDFDocument) {
    this.doc = doc;
  }

  async font(family: PdfFontFamily = 'Helvetica', weight: 'normal' | 'bold' = 'normal') {
    const key: FontKey = family === 'Times'
      ? (weight === 'bold' ? 'serifBold' : 'serifRegular')
      : (weight === 'bold' ? 'sansBold' : 'sansRegular');
    let font = this.fonts.get(key);
    if (!font) {
      const source = await loadFont(key);
      font = this.fonts.get(key) ?? new BanglaFont(this.doc, source, key);
      this.fonts.set(key, font);
    }
    return font;
  }

  draw(page: PDFPage, font: BanglaFont, text: string, o: BanglaRunOptions) {
    let names = this.names.get(page);
    if (!names) this.names.set(page, names = new Map());
    let name = names.get(font);
    if (!name) names.set(font, name = page.node.newFontDictionary('Bangla', font.ref));
    const gs = o.opacity < 1
      ? page.node.newExtGState('GS', this.doc.context.obj({ Type: 'ExtGState', ca: o.opacity }))
      : undefined;
    const cos = Math.cos(o.rotation * Math.PI / 180);
    const sin = Math.sin(o.rotation * Math.PI / 180);
    const slant = o.italic ? 0.25 : 0;
    page.pushOperators(
      PDFOperator.of(Ops.PushGraphicsState),
      ...(gs ? [PDFOperator.of(Ops.SetGraphicsStateParams, [gs])] : []),
      PDFOperator.of(Ops.BeginText),
      PDFOperator.of(Ops.NonStrokingColorRgb, [num(o.color.r), num(o.color.g), num(o.color.b)]),
      PDFOperator.of(Ops.SetTextMatrix, [
        num(cos), num(sin), num(slant * cos - sin), num(slant * sin + cos), num(o.x), num(o.y),
      ]),
      ...font.operators(text, o.size, name),
      PDFOperator.of(Ops.EndText),
      PDFOperator.of(Ops.PopGraphicsState),
    );
  }

  /** Appearance of a fillable text field whose value mixes Bangla with other text. */
  fieldAppearance(
    runs: ScriptRun[], font: BanglaFont, latin: PDFFont, size: number, width: number, height: number
  ): PDFRef {
    const { context } = this.doc;
    const [banglaName, latinName] = [PDFName.of('Bangla'), PDFName.of('Latin')];
    const ops = [
      PDFOperator.of(Ops.BeginMarkedContent, [PDFName.of('Tx')]),
      PDFOperator.of(Ops.PushGraphicsState),
      PDFOperator.of(Ops.NonStrokingColorRgb, [num(0), num(0), num(0)]),
      PDFOperator.of(Ops.BeginText),
      PDFOperator.of(Ops.MoveText, [num(3), num((height - size * 0.7) / 2)]),
      ...runs.flatMap(run => run.bangla ? font.operators(run.text, size, banglaName) : [
        PDFOperator.of(Ops.SetFontAndSize, [latinName, num(size)]),
        PDFOperator.of(Ops.ShowText, [latin.encodeText(run.text)]),
      ]),
      PDFOperator.of(Ops.EndText),
      PDFOperator.of(Ops.PopGraphicsState),
      PDFOperator.of(Ops.EndMarkedContent),
    ];
    return context.register(context.formXObject(ops, {
      BBox: [0, 0, width, height],
      Resources: { Font: { Bangla: font.ref, Latin: latin.ref } },
    }));
  }

  finish() {
    for (const font of this.fonts.values()) font.finish();
  }
}

export type { BanglaFont };
