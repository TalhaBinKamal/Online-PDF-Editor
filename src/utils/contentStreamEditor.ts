import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFStream,
  decodePDFRawStream,
} from 'pdf-lib';
import type { HiddenTextRef } from '../types/pdf';

type Mat2D = [number, number, number, number, number, number];

interface FontMetrics {
  isTwoByte: boolean;
  hasExplicitWidths: boolean;
  widths: Map<number, number>;
  defaultWidth: number;
  unitScale: number;
  isMonospace: boolean;
  isSerif: boolean;
  /** Character code to text, parsed only when reading glyphs */
  unicode?: Map<number, string>;
  winAnsi?: boolean;
}

export interface PageGlyph {
  /** Glyph midpoint on the baseline, in PDF user space */
  x: number;
  y: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  /** Undefined when the font gives no way to tell which letter this is */
  text: string | undefined;
  /** Set when the file states the real text for a group of glyphs */
  actual?: { text: string };
}

interface GraphicsState {
  ctm: Mat2D;
  fontName: string;
  fontSize: number;
  charSpace: number;
  wordSpace: number;
  horizScale: number; // fraction (1 = 100%)
  leading: number;
  rise: number;
  renderMode: number;
}

type Token =
  | { kind: 'number'; value: number; start: number; end: number }
  | { kind: 'string'; bytes: Uint8Array; start: number; end: number }
  | { kind: 'name'; value: string; start: number; end: number }
  | { kind: 'array'; items: Token[]; start: number; end: number }
  | { kind: 'dict'; items: Token[]; start: number; end: number }
  | { kind: 'lit'; value: string; start: number; end: number }
  | { kind: 'op'; name: string; start: number; end: number };

interface StreamReplacement {
  start: number;
  end: number;
  text: string;
}

const IDENTITY_MAT: Mat2D = [1, 0, 0, 1, 0, 0];

function multiplyMat(a: Mat2D, b: Mat2D): Mat2D {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

function transformPoint(x: number, y: number, m: Mat2D): [number, number] {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
}

function cloneState(s: GraphicsState): GraphicsState {
  return {
    ...s,
    ctm: [...s.ctm] as Mat2D,
  };
}

function isWhitespace(b: number): boolean {
  return b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20;
}

function isDelimiter(b: number): boolean {
  return (
    b === 0x28 || // (
    b === 0x29 || // )
    b === 0x3c || // <
    b === 0x3e || // >
    b === 0x5b || // [
    b === 0x5d || // ]
    b === 0x7b || // {
    b === 0x7d || // }
    b === 0x2f || // /
    b === 0x25 // %
  );
}

function hexVal(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x41 && b <= 0x46) return b - 0x41 + 10;
  if (b >= 0x61 && b <= 0x66) return b - 0x61 + 10;
  return -1;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function formatPdfNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 10000) / 10000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function tokenizeContentStream(buf: Uint8Array): Token[] {
  const len = buf.length;
  let pos = 0;

  const skipWsAndComments = () => {
    while (pos < len) {
      const b = buf[pos];
      if (isWhitespace(b)) {
        pos++;
      } else if (b === 0x25) {
        // % comment until CR/LF
        pos++;
        while (pos < len && buf[pos] !== 0x0a && buf[pos] !== 0x0d) {
          pos++;
        }
      } else {
        break;
      }
    }
  };

  const readLiteralString = (): Token => {
    const start = pos;
    pos++; // skip '('
    let depth = 1;
    const out: number[] = [];

    while (pos < len && depth > 0) {
      const b = buf[pos++];
      if (b === 0x28) {
        depth++;
        out.push(b);
      } else if (b === 0x29) {
        depth--;
        if (depth > 0) out.push(b);
      } else if (b === 0x5c) {
        // Backslash escape
        if (pos >= len) break;
        const next = buf[pos++];
        if (next === 0x6e) out.push(0x0a); // \n
        else if (next === 0x72) out.push(0x0d); // \r
        else if (next === 0x74) out.push(0x09); // \t
        else if (next === 0x62) out.push(0x08); // \b
        else if (next === 0x66) out.push(0x0c); // \f
        else if (next === 0x28 || next === 0x29 || next === 0x5c) out.push(next);
        else if (next === 0x0d) {
          // Line continuation \CR or \CRLF
          if (pos < len && buf[pos] === 0x0a) pos++;
        } else if (next === 0x0a) {
          // Line continuation \LF
        } else if (next >= 0x30 && next <= 0x37) {
          let oct = next - 0x30;
          if (pos < len && buf[pos] >= 0x30 && buf[pos] <= 0x37) {
            oct = oct * 8 + (buf[pos++] - 0x30);
            if (pos < len && buf[pos] >= 0x30 && buf[pos] <= 0x37) {
              oct = oct * 8 + (buf[pos++] - 0x30);
            }
          }
          out.push(oct & 0xff);
        } else {
          out.push(next);
        }
      } else if (b === 0x0d) {
        if (pos < len && buf[pos] === 0x0a) pos++;
        out.push(0x0a);
      } else {
        out.push(b);
      }
    }

    return { kind: 'string', bytes: new Uint8Array(out), start, end: pos };
  };

  const readHexString = (): Token => {
    const start = pos;
    pos++; // skip '<'
    const nibbles: number[] = [];
    while (pos < len) {
      const b = buf[pos++];
      if (b === 0x3e) break; // '>'
      if (isWhitespace(b)) continue;
      const hv = hexVal(b);
      if (hv >= 0) nibbles.push(hv);
    }
    if (nibbles.length % 2 === 1) nibbles.push(0);
    const bytes = new Uint8Array(nibbles.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = (nibbles[i * 2] << 4) | nibbles[i * 2 + 1];
    }
    return { kind: 'string', bytes, start, end: pos };
  };

  const readName = (): Token => {
    const start = pos;
    pos++; // skip '/'
    let name = '';
    while (pos < len && !isWhitespace(buf[pos]) && !isDelimiter(buf[pos])) {
      if (buf[pos] === 0x23 && pos + 2 < len) {
        const h1 = hexVal(buf[pos + 1]);
        const h2 = hexVal(buf[pos + 2]);
        if (h1 >= 0 && h2 >= 0) {
          name += String.fromCharCode((h1 << 4) | h2);
          pos += 3;
          continue;
        }
      }
      name += String.fromCharCode(buf[pos++]);
    }
    return { kind: 'name', value: name, start, end: pos };
  };

  const skipInlineImage = (biStart: number): Token => {
    // Advance until 'ID' operator, then scan past binary payload until 'EI'
    while (pos < len) {
      skipWsAndComments();
      if (pos >= len) break;
      const b = buf[pos];
      if (b === 0x2f) {
        readName();
      } else if (b === 0x28) {
        readLiteralString();
      } else if (b === 0x3c) {
        if (pos + 1 < len && buf[pos + 1] === 0x3c) {
          readNextToken();
        } else {
          readHexString();
        }
      } else if (b === 0x5b) {
        readNextToken();
      } else {
        const wStart = pos;
        while (pos < len && !isWhitespace(buf[pos]) && !isDelimiter(buf[pos])) pos++;
        const word = String.fromCharCode(...buf.subarray(wStart, pos));
        if (word === 'ID') {
          if (pos < len && (isWhitespace(buf[pos]) || buf[pos] === 0x0d)) {
            if (buf[pos] === 0x0d && pos + 1 < len && buf[pos + 1] === 0x0a) pos += 2;
            else pos++;
          }
          // Find whitespace + 'EI' + (whitespace | delimiter | EOF)
          while (pos + 1 < len) {
            if (
              buf[pos] === 0x45 &&
              buf[pos + 1] === 0x49 &&
              pos > 0 &&
              isWhitespace(buf[pos - 1]) &&
              (pos + 2 >= len || isWhitespace(buf[pos + 2]) || isDelimiter(buf[pos + 2]))
            ) {
              pos += 2;
              break;
            }
            pos++;
          }
          break;
        }
      }
    }
    return { kind: 'op', name: 'EI', start: biStart, end: pos };
  };

  const readNextToken = (): Token | null => {
    skipWsAndComments();
    if (pos >= len) return null;

    const start = pos;
    const b = buf[pos];

    if (b === 0x28) return readLiteralString();
    if (b === 0x2f) return readName();

    if (b === 0x3c) {
      if (pos + 1 < len && buf[pos + 1] === 0x3c) {
        pos += 2;
        const items: Token[] = [];
        while (pos < len) {
          skipWsAndComments();
          if (pos + 1 < len && buf[pos] === 0x3e && buf[pos + 1] === 0x3e) {
            pos += 2;
            break;
          }
          const item = readNextToken();
          if (!item) break;
          items.push(item);
        }
        return { kind: 'dict', items, start, end: pos };
      }
      return readHexString();
    }

    if (b === 0x5b) {
      pos++;
      const items: Token[] = [];
      while (pos < len) {
        skipWsAndComments();
        if (pos < len && buf[pos] === 0x5d) {
          pos++;
          break;
        }
        const item = readNextToken();
        if (!item) break;
        items.push(item);
      }
      return { kind: 'array', items, start, end: pos };
    }

    if (b === 0x5d || b === 0x3e || b === 0x29 || b === 0x7b || b === 0x7d) {
      pos++;
      return { kind: 'lit', value: String.fromCharCode(b), start, end: pos };
    }

    while (pos < len && !isWhitespace(buf[pos]) && !isDelimiter(buf[pos])) {
      pos++;
    }
    const word = String.fromCharCode(...buf.subarray(start, pos));

    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      return { kind: 'number', value: Number(word), start, end: pos };
    }
    if (word === 'true' || word === 'false' || word === 'null') {
      return { kind: 'lit', value: word, start, end: pos };
    }
    if (word === 'BI') {
      return skipInlineImage(start);
    }
    return { kind: 'op', name: word, start, end: pos };
  };

  const tokens: Token[] = [];
  while (pos < len) {
    const tok = readNextToken();
    if (!tok) break;
    tokens.push(tok);
  }
  return tokens;
}

function decodeStreamBytes(doc: PDFDocument, obj: PDFObject | undefined): Uint8Array | null {
  if (!obj) return null;
  const resolved = doc.context.lookup(obj);
  if (resolved instanceof PDFRawStream) {
    return decodePDFRawStream(resolved).decode();
  }
  if (resolved instanceof PDFContentStream) {
    return resolved.getUnencodedContents();
  }
  return null;
}

/** Reasonable Standard-14 ASCII width fallback (in 1/1000 em) when /Widths is omitted */
function estimateStandardGlyphWidth(code: number, font: FontMetrics): number {
  if (font.isMonospace) return 600;
  if (code === 0x20 || code === 0xa0) return font.isSerif ? 250 : 278;
  const ch = String.fromCharCode(code);
  if ("'iIl1|!.,:;`".includes(ch)) return font.isSerif ? 278 : 260;
  if ('()[]{}ftj/"-'.includes(ch)) return 333;
  if ('rsvxyzceao'.includes(ch)) return 500;
  if ('mwMW@%'.includes(ch)) return 833;
  if (ch >= 'A' && ch <= 'Z') return 667;
  if (ch >= '0' && ch <= '9') return 556;
  return 530;
}

const windows1252 = new TextDecoder('windows-1252');

function utf16(bytes: Uint8Array): string {
  return new TextDecoder('utf-16be', { ignoreBOM: false }).decode(bytes);
}

function decodeTextString(bytes: Uint8Array): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16(bytes);
  return new TextDecoder(bytes[0] === 0xef && bytes[1] === 0xbb ? 'utf-8' : 'latin1').decode(bytes);
}

function parseToUnicode(bytes: Uint8Array): Map<number, string> {
  const map = new Map<number, string>();
  const code = (b: Uint8Array) => b.reduce((n, v) => n * 256 + v, 0);
  // Fonts map unknown glyphs to NUL. Treat those as missing text.
  const put = (c: number, text: string) => map.set(c, text.replaceAll('\0', ''));
  let args: Token[] = [];
  for (const tok of tokenizeContentStream(bytes)) {
    if (tok.kind !== 'op') {
      args.push(tok);
      continue;
    }
    if (tok.name === 'endbfchar') {
      for (let i = 0; i + 1 < args.length; i += 2) {
        const [from, to] = [args[i], args[i + 1]];
        if (from.kind === 'string' && to.kind === 'string') put(code(from.bytes), utf16(to.bytes));
      }
    } else if (tok.name === 'endbfrange') {
      for (let i = 0; i + 2 < args.length; i += 3) {
        const [lo, hi, to] = [args[i], args[i + 1], args[i + 2]];
        if (lo.kind !== 'string' || hi.kind !== 'string') continue;
        const first = code(lo.bytes);
        const count = Math.min(code(hi.bytes) - first, 0xffff);
        for (let n = 0; n <= count; n++) {
          if (to.kind === 'array') {
            const item = to.items[n];
            if (item?.kind === 'string') put(first + n, utf16(item.bytes));
          } else if (to.kind === 'string') {
            const text = utf16(to.bytes);
            put(first + n, text.slice(0, -1) + String.fromCharCode(text.charCodeAt(text.length - 1) + n));
          }
        }
      }
    }
    args = [];
  }
  return map;
}

function extractPageFontTable(doc: PDFDocument, resDict: PDFDict | undefined, withUnicode = false): Map<string, FontMetrics> {
  const table = new Map<string, FontMetrics>();
  if (!resDict) return table;

  const fontDictMap = resDict.lookupMaybe(PDFName.Font, PDFDict);
  if (!fontDictMap) return table;

  for (const [keyName, fontRefOrObj] of fontDictMap.entries()) {
    const key = keyName.decodeText();
    const fontDict = doc.context.lookupMaybe(fontRefOrObj, PDFDict);
    if (!fontDict) continue;

    const subtype = fontDict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText() || 'Type1';
    const baseFont = (
      fontDict.lookupMaybe(PDFName.of('BaseFont'), PDFName)?.decodeText() || ''
    ).toLowerCase();

    const isMonospace = baseFont.includes('courier') || baseFont.includes('mono');
    const isSerif =
      baseFont.includes('times') || baseFont.includes('serif') || baseFont.includes('roman');

    const metrics: FontMetrics = {
      isTwoByte: false,
      hasExplicitWidths: false,
      widths: new Map<number, number>(),
      defaultWidth: isMonospace ? 600 : 530,
      unitScale: 0.001,
      isMonospace,
      isSerif,
    };

    if (subtype === 'Type0') {
      metrics.isTwoByte = true;
      const encObj = fontDict.get(PDFName.of('Encoding'));
      const encResolved = doc.context.lookup(encObj);
      if (encResolved instanceof PDFName) {
        const encName = encResolved.decodeText();
        if (encName && !encName.includes('Identity') && !encName.includes('UCS') && !encName.includes('UTF')) {
          metrics.isTwoByte = true;
        }
      } else if (encResolved instanceof PDFStream) {
        const cmapBytes = decodeStreamBytes(doc, encObj);
        if (cmapBytes) {
          const cmapText = new TextDecoder('latin1').decode(cmapBytes);
          const rangeMatch = cmapText.match(/begincodespacerange\s*<([0-9a-fA-F]+)>/);
          if (rangeMatch && rangeMatch[1].length <= 2) {
            metrics.isTwoByte = false;
          }
        }
      }

      const descArr = fontDict.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
      const cidFont = descArr && descArr.size() > 0 ? descArr.lookupMaybe(0, PDFDict) : undefined;
      if (cidFont) {
        const dw = cidFont.lookupMaybe(PDFName.of('DW'), PDFNumber)?.asNumber();
        if (dw !== undefined) metrics.defaultWidth = dw;
        const wArr = cidFont.lookupMaybe(PDFName.of('W'), PDFArray);
        if (wArr) {
          metrics.hasExplicitWidths = true;
          let idx = 0;
          while (idx < wArr.size()) {
            const firstNum = wArr.lookupMaybe(idx, PDFNumber)?.asNumber();
            if (firstNum === undefined || idx + 1 >= wArr.size()) break;
            const secondObj = doc.context.lookup(wArr.get(idx + 1));
            if (secondObj instanceof PDFArray) {
              for (let j = 0; j < secondObj.size(); j++) {
                const wVal = secondObj.lookupMaybe(j, PDFNumber)?.asNumber();
                if (wVal !== undefined) metrics.widths.set(firstNum + j, wVal);
              }
              idx += 2;
            } else if (secondObj instanceof PDFNumber && idx + 2 < wArr.size()) {
              const lastNum = secondObj.asNumber();
              const wVal = wArr.lookupMaybe(idx + 2, PDFNumber)?.asNumber();
              if (wVal !== undefined) {
                for (let c = firstNum; c <= lastNum; c++) {
                  metrics.widths.set(c, wVal);
                }
              }
              idx += 3;
            } else {
              idx++;
            }
          }
        }
      }
    } else {
      if (subtype === 'Type3') {
        const fm = fontDict.lookupMaybe(PDFName.of('FontMatrix'), PDFArray);
        const a = fm?.lookupMaybe(0, PDFNumber)?.asNumber();
        if (a && Math.abs(a) > 0) {
          metrics.unitScale = Math.abs(a);
        }
      }

      const firstChar = fontDict.lookupMaybe(PDFName.of('FirstChar'), PDFNumber)?.asNumber();
      const widthsArr = fontDict.lookupMaybe(PDFName.of('Widths'), PDFArray);
      const descriptor = fontDict.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
      const missingW = descriptor?.lookupMaybe(PDFName.of('MissingWidth'), PDFNumber)?.asNumber();
      if (missingW !== undefined && missingW > 0) {
        metrics.defaultWidth = missingW;
      }

      if (firstChar !== undefined && widthsArr) {
        metrics.hasExplicitWidths = true;
        for (let i = 0; i < widthsArr.size(); i++) {
          const wVal = widthsArr.lookupMaybe(i, PDFNumber)?.asNumber();
          if (wVal !== undefined) {
            metrics.widths.set(firstChar + i, wVal);
          }
        }
      }
    }

    if (withUnicode) {
      const cmap = decodeStreamBytes(doc, fontDict.get(PDFName.of('ToUnicode')));
      if (cmap) metrics.unicode = parseToUnicode(cmap);
      const encoding = doc.context.lookup(fontDict.get(PDFName.of('Encoding')));
      metrics.winAnsi = encoding === PDFName.of('WinAnsiEncoding');
    }
    table.set(key, metrics);
  }

  return table;
}

interface PreparedRef {
  idx: number;
  ox: number;
  oy: number;
  ux: number;
  uy: number;
  width: number;
  fh: number;
}

/**
 * Hides matching text glyphs in a PDF page's content stream by switching their text
 * rendering mode to invisible (`3 Tr ... <prevTr> Tr`) inside `TJ` operators so all
 * surrounding text advances and graphics stay bit-exact.
 *
 * Returns the set of `refs` indices that matched at least one glyph.
 */
export function hideTextRunsOnPage(
  doc: PDFDocument,
  pageIndex: number,
  refs: HiddenTextRef[]
): Set<number> {
  return refs.length ? walkPageText(doc, pageIndex, refs) : new Set();
}

/** Read each glyph with its position, including any replacement text the file declares. */
export function readPageGlyphs(doc: PDFDocument, pageIndex: number): PageGlyph[] {
  const glyphs: PageGlyph[] = [];
  walkPageText(doc, pageIndex, [], glyph => glyphs.push(glyph));
  return glyphs;
}

function walkPageText(
  doc: PDFDocument,
  pageIndex: number,
  refs: HiddenTextRef[],
  onGlyph?: (glyph: PageGlyph) => void
): Set<number> {
  const matched = new Set<number>();

  try {
    const pages = doc.getPages();
    const page = pages[pageIndex];
    if (!page) return matched;

    const contentsObj = page.node.Contents();
    if (!contentsObj) return matched;

    const chunks: Uint8Array[] = [];
    if (contentsObj instanceof PDFArray) {
      for (let i = 0; i < contentsObj.size(); i++) {
        const bytes = decodeStreamBytes(doc, contentsObj.get(i));
        if (bytes && bytes.length > 0) chunks.push(bytes);
      }
    } else {
      const bytes = decodeStreamBytes(doc, contentsObj);
      if (bytes && bytes.length > 0) chunks.push(bytes);
    }
    if (chunks.length === 0) return matched;

    let totalLen = chunks.reduce((acc, c) => acc + c.length, 0) + (chunks.length - 1);
    const combined = new Uint8Array(totalLen);
    let writeOffset = 0;
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) combined[writeOffset++] = 0x0a;
      combined.set(chunks[i], writeOffset);
      writeOffset += chunks[i].length;
    }
    totalLen = writeOffset;

    const resDict =
      page.node.Resources() ??
      doc.context.lookupMaybe(page.node.getInheritableAttribute(PDFName.Resources), PDFDict);
    const fonts = extractPageFontTable(doc, resDict, Boolean(onGlyph));

    const preparedRefs: PreparedRef[] = refs.map((r, idx) => {
      const t = r.transform;
      const elen = Math.hypot(t[0] || 0, t[1] || 0);
      const ux = elen > 1e-6 ? t[0] / elen : 1;
      const uy = elen > 1e-6 ? t[1] / elen : 0;
      const fh = Math.max(2, r.fontHeight || Math.hypot(t[2] || 0, t[3] || 0) || elen || 10);
      return {
        idx,
        ox: t[4] || 0,
        oy: t[5] || 0,
        ux,
        uy,
        width: Math.max(1, r.width || fh * 0.4),
        fh,
      };
    });

    const tokens = tokenizeContentStream(combined);

    let state: GraphicsState = {
      ctm: [...IDENTITY_MAT] as Mat2D,
      fontName: '',
      fontSize: 12,
      charSpace: 0,
      wordSpace: 0,
      horizScale: 1,
      leading: 0,
      rise: 0,
      renderMode: 0,
    };
    const stateStack: GraphicsState[] = [];
    const markedContent: Array<{ text: string } | undefined> = [];

    let tm: Mat2D = [...IDENTITY_MAT] as Mat2D;
    let tlm: Mat2D = [...IDENTITY_MAT] as Mat2D;

    let operands: Token[] = [];
    const replacements: StreamReplacement[] = [];

    const moveNextLine = (tx: number, ty: number) => {
      tlm = multiplyMat([1, 0, 0, 1, tx, ty], tlm);
      tm = [...tlm] as Mat2D;
    };

    const getNum = (idx: number, fallback = 0): number => {
      const t = operands[idx];
      return t && t.kind === 'number' ? t.value : fallback;
    };

    type TjPiece =
      | { kind: 'glyph'; rawBytes: Uint8Array; hidden: boolean; tjAdjust: number }
      | { kind: 'kern'; value: number };

    const processTextShowOp = (
      opToken: Token & { kind: 'op' },
      rawElements: Array<{ kind: 'bytes'; bytes: Uint8Array } | { kind: 'kern'; value: number }>,
      prefixOps: string
    ) => {
      if (operands.length === 0) return;
      const replaceStart = operands[0].start;
      const replaceEnd = opToken.end;

      const font: FontMetrics = fonts.get(state.fontName) || {
        isTwoByte: false,
        hasExplicitWidths: false,
        widths: new Map(),
        defaultWidth: 530,
        unitScale: 0.001,
        isMonospace: false,
        isSerif: false,
      };

      const trmBase = multiplyMat(tm, state.ctm);
      const [opOriginX, opOriginY] = transformPoint(0, state.rise, trmBase);

      // Check whole-op origin match for single-span Tj in fonts without explicit /Widths (Standard 14)
      let wholeOpRefIdx = -1;
      if (!font.hasExplicitWidths && rawElements.length === 1 && rawElements[0].kind === 'bytes') {
        const rawBytes = rawElements[0].bytes;
        let estAdvance = 0;
        for (let i = 0; i < rawBytes.length; i++) {
          const code = rawBytes[i];
          const w0 = estimateStandardGlyphWidth(code, font) * font.unitScale;
          estAdvance +=
            (w0 * state.fontSize + state.charSpace + (code === 0x20 ? state.wordSpace : 0)) *
            state.horizScale;
        }
        const [opEndX, opEndY] = transformPoint(estAdvance, state.rise, trmBase);
        const estUserWidth = Math.hypot(opEndX - opOriginX, opEndY - opOriginY);

        for (const pref of preparedRefs) {
          const dx = opOriginX - pref.ox;
          const dy = opOriginY - pref.oy;
          const along = dx * pref.ux + dy * pref.uy;
          const perp = Math.abs(-dx * pref.uy + dy * pref.ux);
          if (
            perp <= 0.42 * pref.fh &&
            Math.abs(along) <= 0.3 * pref.fh &&
            estUserWidth <= pref.width * 1.28 + pref.fh * 0.4
          ) {
            wholeOpRefIdx = pref.idx;
            break;
          }
        }
      }

      const pieces: TjPiece[] = [];
      let anyHidden = false;

      for (const el of rawElements) {
        if (el.kind === 'kern') {
          const tx = (-el.value / 1000) * state.fontSize * state.horizScale;
          tm = multiplyMat([1, 0, 0, 1, tx, 0], tm);
          pieces.push({ kind: 'kern', value: el.value });
          continue;
        }

        const b = el.bytes;
        const step = font.isTwoByte ? 2 : 1;
        for (let i = 0; i < b.length; i += step) {
          let code: number;
          let glyphBytes: Uint8Array;
          if (font.isTwoByte && i + 1 < b.length) {
            code = (b[i] << 8) | b[i + 1];
            glyphBytes = b.subarray(i, i + 2);
          } else {
            code = b[i];
            glyphBytes = b.subarray(i, i + 1);
          }

          const rawW = font.widths.has(code)
            ? font.widths.get(code)!
            : font.hasExplicitWidths
              ? font.defaultWidth
              : estimateStandardGlyphWidth(code, font);

          const w0 = rawW * font.unitScale;
          const isSpaceByte = glyphBytes.length === 1 && glyphBytes[0] === 0x20;
          const extraSpace = state.charSpace + (isSpaceByte ? state.wordSpace : 0);
          const tx = (w0 * state.fontSize + extraSpace) * state.horizScale;
          const tjAdjust =
            Math.abs(state.fontSize) > 1e-6 ? -1000 * (w0 + extraSpace / state.fontSize) : 0;

          const beforeMat = multiplyMat(tm, state.ctm);
          const [gx0, gy0] = transformPoint(0, state.rise, beforeMat);
          tm = multiplyMat([1, 0, 0, 1, tx, 0], tm);
          const afterMat = multiplyMat(tm, state.ctm);
          const [gx1, gy1] = transformPoint(0, state.rise, afterMat);

          const mx = 0.5 * (gx0 + gx1);
          const my = 0.5 * (gy0 + gy1);
          onGlyph?.({
            x: mx, y: my, startX: gx0, startY: gy0, endX: gx1, endY: gy1,
            text: font.unicode ? font.unicode.get(code) ?? ''
              : font.winAnsi ? windows1252.decode(glyphBytes) : undefined,
            actual: markedContent[markedContent.length - 1],
          });

          let glyphHidden = false;
          if (wholeOpRefIdx >= 0) {
            glyphHidden = true;
            matched.add(wholeOpRefIdx);
          } else {
            for (const pref of preparedRefs) {
              const dx = mx - pref.ox;
              const dy = my - pref.oy;
              const along = dx * pref.ux + dy * pref.uy;
              const perp = Math.abs(-dx * pref.uy + dy * pref.ux);
              if (
                perp <= 0.42 * pref.fh &&
                along >= -0.08 * pref.fh &&
                along <= pref.width + 0.08 * pref.fh
              ) {
                glyphHidden = true;
                matched.add(pref.idx);
              }
            }
          }

          if (glyphHidden) anyHidden = true;
          pieces.push({ kind: 'glyph', rawBytes: glyphBytes, hidden: glyphHidden, tjAdjust });
        }
      }

      if (!anyHidden) return;

      // Replace hidden glyphs with exact TJ numeric advances so glyphs vanish from both
      // visual rendering and text extraction while preserving bit-exact layout of remaining text
      const tjTokens: string[] = [];
      let currentHex = '';
      let pendingAdjust = 0;

      const flushVisibleHex = () => {
        if (currentHex.length > 0) {
          tjTokens.push(`<${currentHex}>`);
          currentHex = '';
        }
      };

      const flushPendingAdjust = () => {
        if (Math.abs(pendingAdjust) > 0.001) {
          tjTokens.push(formatPdfNumber(pendingAdjust));
          pendingAdjust = 0;
        }
      };

      for (const p of pieces) {
        if (p.kind === 'kern') {
          flushVisibleHex();
          pendingAdjust += p.value;
        } else if (p.hidden) {
          flushVisibleHex();
          pendingAdjust += p.tjAdjust;
        } else {
          flushPendingAdjust();
          currentHex += bytesToHex(p.rawBytes);
        }
      }
      flushVisibleHex();
      flushPendingAdjust();

      const outOps: string[] = [];
      if (prefixOps) outOps.push(prefixOps);
      outOps.push(`[${tjTokens.join(' ')}] TJ`);

      replacements.push({
        start: replaceStart,
        end: replaceEnd,
        text: ` ${outOps.join(' ')} `,
      });
    };

    for (const tok of tokens) {
      if (tok.kind !== 'op') {
        operands.push(tok);
        continue;
      }

      const op = tok.name;
      switch (op) {
        case 'q':
          stateStack.push(cloneState(state));
          break;
        case 'Q': {
          const popped = stateStack.pop();
          if (popped) state = popped;
          break;
        }
        case 'cm':
          if (operands.length >= 6) {
            const m: Mat2D = [
              getNum(0, 1),
              getNum(1, 0),
              getNum(2, 0),
              getNum(3, 1),
              getNum(4, 0),
              getNum(5, 0),
            ];
            state.ctm = multiplyMat(m, state.ctm);
          }
          break;
        case 'BMC':
          markedContent.push(markedContent[markedContent.length - 1]);
          break;
        case 'BDC': {
          const props = operands[1];
          const items = props?.kind === 'dict' ? props.items : [];
          const at = items.findIndex(t => t.kind === 'name' && t.value === 'ActualText');
          const value = at >= 0 ? items[at + 1] : undefined;
          markedContent.push(value?.kind === 'string'
            ? { text: decodeTextString(value.bytes) }
            : markedContent[markedContent.length - 1]);
          break;
        }
        case 'EMC':
          markedContent.pop();
          break;
        case 'BT':
          tm = [...IDENTITY_MAT] as Mat2D;
          tlm = [...IDENTITY_MAT] as Mat2D;
          break;
        case 'ET':
          break;
        case 'Tf':
          if (operands.length >= 2) {
            const nameTok = operands[0];
            if (nameTok.kind === 'name') state.fontName = nameTok.value;
            state.fontSize = getNum(1, 12);
          }
          break;
        case 'Tc':
          state.charSpace = getNum(0, 0);
          break;
        case 'Tw':
          state.wordSpace = getNum(0, 0);
          break;
        case 'Tz':
          state.horizScale = getNum(0, 100) / 100;
          break;
        case 'TL':
          state.leading = getNum(0, 0);
          break;
        case 'Ts':
          state.rise = getNum(0, 0);
          break;
        case 'Tr':
          state.renderMode = Math.round(getNum(0, 0));
          break;
        case 'Tm':
          if (operands.length >= 6) {
            tm = [
              getNum(0, 1),
              getNum(1, 0),
              getNum(2, 0),
              getNum(3, 1),
              getNum(4, 0),
              getNum(5, 0),
            ];
            tlm = [...tm] as Mat2D;
          }
          break;
        case 'Td':
          if (operands.length >= 2) {
            moveNextLine(getNum(0, 0), getNum(1, 0));
          }
          break;
        case 'TD':
          if (operands.length >= 2) {
            const tx = getNum(0, 0);
            const ty = getNum(1, 0);
            state.leading = -ty;
            moveNextLine(tx, ty);
          }
          break;
        case 'T*':
          moveNextLine(0, -state.leading);
          break;
        case 'Tj': {
          const strTok = operands[0];
          if (strTok && strTok.kind === 'string') {
            processTextShowOp(tok, [{ kind: 'bytes', bytes: strTok.bytes }], '');
          }
          break;
        }
        case "'": {
          moveNextLine(0, -state.leading);
          const strTok = operands[0];
          if (strTok && strTok.kind === 'string') {
            processTextShowOp(tok, [{ kind: 'bytes', bytes: strTok.bytes }], 'T*');
          }
          break;
        }
        case '"': {
          if (operands.length >= 3) {
            const aw = getNum(0, 0);
            const ac = getNum(1, 0);
            state.wordSpace = aw;
            state.charSpace = ac;
            moveNextLine(0, -state.leading);
            const strTok = operands[2];
            if (strTok && strTok.kind === 'string') {
              processTextShowOp(
                tok,
                [{ kind: 'bytes', bytes: strTok.bytes }],
                `${formatPdfNumber(aw)} Tw ${formatPdfNumber(ac)} Tc T*`
              );
            }
          }
          break;
        }
        case 'TJ': {
          const arrTok = operands[0];
          if (arrTok && arrTok.kind === 'array') {
            const elems: Array<
              { kind: 'bytes'; bytes: Uint8Array } | { kind: 'kern'; value: number }
            > = [];
            for (const item of arrTok.items) {
              if (item.kind === 'string') {
                elems.push({ kind: 'bytes', bytes: item.bytes });
              } else if (item.kind === 'number') {
                elems.push({ kind: 'kern', value: item.value });
              }
            }
            processTextShowOp(tok, elems, '');
          }
          break;
        }
        default:
          break;
      }

      operands = [];
    }

    if (replacements.length === 0) return matched;

    // Splice byte replacements in order into a new content stream buffer
    const encoder = new TextEncoder();
    const encodedPatches = replacements.map((r) => ({
      start: r.start,
      end: r.end,
      bytes: encoder.encode(r.text),
    }));

    let outLen = totalLen;
    for (const p of encodedPatches) {
      outLen += p.bytes.length - (p.end - p.start);
    }

    const outBuf = new Uint8Array(outLen);
    let srcCursor = 0;
    let dstCursor = 0;
    for (const p of encodedPatches) {
      if (p.start > srcCursor) {
        const slice = combined.subarray(srcCursor, p.start);
        outBuf.set(slice, dstCursor);
        dstCursor += slice.length;
      }
      outBuf.set(p.bytes, dstCursor);
      dstCursor += p.bytes.length;
      srcCursor = p.end;
    }
    if (srcCursor < totalLen) {
      const tail = combined.subarray(srcCursor, totalLen);
      outBuf.set(tail, dstCursor);
    }

    const newStream = doc.context.flateStream(outBuf);
    const newStreamRef = doc.context.register(newStream);
    page.node.set(PDFName.Contents, newStreamRef);

    return matched;
  } catch {
    return new Set<number>();
  }
}
