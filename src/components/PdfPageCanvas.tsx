import { lineBounds, transformAnnotation } from '../utils/annotationGeometry';
import { hasBangla } from '../utils/bangla';
import { coversText, originalFontName, sourceFace } from '../utils/sourceFonts';
import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, MessageSquare, RotateCcw, ShieldAlert, Trash2, X } from 'lucide-react';
import type {
  CropRect,
  DetectedTextSpan,
  EditorTool,
  HeaderFooterConfig,
  HiddenTextRef,
  ManagedPage,
  NormalizedPoint,
  PdfAnnotation,
  PdfFontFamily,
  SearchMatch,
  WatermarkConfig,
} from '../types/pdf';
import {
  extractPageTextSpans,
  generateId,
  getEffectivePageDimensions,
  prepareTextEditing,
  renderManagedPageToCanvas,
  type LoadedPdfSource,
} from '../utils/pdfEngine';

interface PdfPageCanvasProps {
  page: ManagedPage;
  pageNumber: number;
  totalPages: number;
  isCurrentPage: boolean;
  zoom: number;
  sources: Record<string, LoadedPdfSource>;
  activeTool: EditorTool;
  annotations: PdfAnnotation[];
  selectedAnnotationId: string | null;
  searchMatches: SearchMatch[];
  activeSearchMatchId: string | null;
  watermark: WatermarkConfig;
  headerFooter: HeaderFooterConfig;
  defaultStyle: {
    color: string;
    fillColor: string;
    fontSize: number;
    fontFamily: PdfFontFamily;
    fontWeight: 'normal' | 'bold';
    fontStyle: 'normal' | 'italic';
    textDecoration: 'none' | 'underline';
    textAlign: 'left' | 'center' | 'right';
    strokeWidth: number;
    opacity: number;
    stampLabel: string;
  };
  onActivatePage: (pageIndex: number) => void;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (ann: PdfAnnotation, switchToSelect?: boolean) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>, commitHistory?: boolean) => void;
  onDuplicateAnnotation: (id: string) => void;
  onDeleteAnnotation: (id: string) => void;
  onApplyCrop: (pageId: string, crop: CropRect) => void;
}

type ResizeDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

function formatTokenPreview(tpl: string, pageNum: number, total: number): string {
  if (!tpl.trim()) return '';
  const today = new Date().toISOString().slice(0, 10);
  return tpl
    .replace(/\{\{\s*page\s*\}\}/gi, String(pageNum))
    .replace(/\{\{\s*total\s*\}\}/gi, String(total))
    .replace(/\{\{\s*date\s*\}\}/gi, today);
}

const NEW_TEXT = 'Type text here';

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

function sampleSpanColorsFromCanvas(
  canvas: HTMLCanvasElement | null,
  span: DetectedTextSpan
): { textColor: string; bgColor: string } {
  const fallback = { textColor: '#141414', bgColor: '#ffffff' };
  if (!canvas || canvas.width < 4 || canvas.height < 4) return fallback;

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback;

    const cw = canvas.width;
    const ch = canvas.height;
    const ix0 = Math.max(0, Math.min(cw - 2, Math.floor(span.x * cw)));
    const iy0 = Math.max(0, Math.min(ch - 2, Math.floor(span.y * ch)));
    const ix1 = Math.max(ix0 + 2, Math.min(cw, Math.ceil((span.x + span.width) * cw)));
    const iy1 = Math.max(iy0 + 2, Math.min(ch, Math.ceil((span.y + span.height) * ch)));

    const pad = 3;
    const ox0 = Math.max(0, ix0 - pad);
    const oy0 = Math.max(0, iy0 - pad);
    const ox1 = Math.min(cw, ix1 + pad);
    const oy1 = Math.min(ch, iy1 + pad);
    const bw = ox1 - ox0;
    const bh = oy1 - oy0;
    if (bw < 2 || bh < 2) return fallback;

    const data = ctx.getImageData(ox0, oy0, bw, bh).data;

    // 1. Dominant background color from perimeter ring around the text span
    const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
    for (let y = 0; y < bh; y++) {
      const absY = oy0 + y;
      for (let x = 0; x < bw; x++) {
        const absX = ox0 + x;
        const isBorder =
          absX < ix0 || absX >= ix1 || absY < iy0 || absY >= iy1 || y === 0 || y === bh - 1;
        if (!isBorder) continue;
        const off = (y * bw + x) * 4;
        const r = data[off];
        const g = data[off + 1];
        const b = data[off + 2];
        const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        const cur = buckets.get(key);
        if (cur) {
          cur.count++;
          cur.r += r;
          cur.g += g;
          cur.b += b;
        } else {
          buckets.set(key, { count: 1, r, g, b });
        }
      }
    }

    let bgR = 255;
    let bgG = 255;
    let bgB = 255;
    let bestCount = 0;
    for (const entry of buckets.values()) {
      if (entry.count > bestCount) {
        bestCount = entry.count;
        bgR = entry.r / entry.count;
        bgG = entry.g / entry.count;
        bgB = entry.b / entry.count;
      }
    }

    // 2. Core glyph ink color from highest-contrast interior pixels (rejecting anti-aliased fringe)
    let maxDistSq = 0;
    for (let absY = iy0; absY < iy1; absY++) {
      const y = absY - oy0;
      for (let absX = ix0; absX < ix1; absX++) {
        const x = absX - ox0;
        const off = (y * bw + x) * 4;
        const dr = data[off] - bgR;
        const dg = data[off + 1] - bgG;
        const db = data[off + 2] - bgB;
        const dSq = dr * dr + dg * dg + db * db;
        if (dSq > maxDistSq) maxDistSq = dSq;
      }
    }

    const bgColor = rgbToHex(bgR, bgG, bgB);
    if (maxDistSq < 350) {
      const lum = bgR * 0.299 + bgG * 0.587 + bgB * 0.114;
      return { textColor: lum > 128 ? '#141414' : '#ffffff', bgColor };
    }

    const thresholdSq = maxDistSq * 0.68;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let inkCount = 0;
    for (let absY = iy0; absY < iy1; absY++) {
      const y = absY - oy0;
      for (let absX = ix0; absX < ix1; absX++) {
        const x = absX - ox0;
        const off = (y * bw + x) * 4;
        const r = data[off];
        const g = data[off + 1];
        const b = data[off + 2];
        const dr = r - bgR;
        const dg = g - bgG;
        const db = b - bgB;
        if (dr * dr + dg * dg + db * db >= thresholdSq) {
          sumR += r;
          sumG += g;
          sumB += b;
          inkCount++;
        }
      }
    }

    if (inkCount === 0) return { textColor: '#141414', bgColor };
    return {
      textColor: rgbToHex(sumR / inkCount, sumG / inkCount, sumB / inkCount),
      bgColor,
    };
  } catch {
    return fallback;
  }
}

function getPdfMetricFontStack(family?: PdfFontFamily): string {
  if (family === 'Times') {
    return '"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", Georgia, "Potro Bangla Serif", serif';
  }
  if (family === 'Courier') {
    return '"Courier New", Courier, "Liberation Mono", "Nimbus Mono PS", "Potro Bangla", monospace';
  }
  return 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", "Potro Bangla", sans-serif';
}

function getFontAscentRatio(family?: PdfFontFamily): number {
  if (family === 'Times') return 0.838;
  if (family === 'Courier') return 0.766;
  return 0.847;
}

const sameItems = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((item, i) => item === b[i]);

/** Typing on one page must not redraw the others. */
function samePageProps(prev: PdfPageCanvasProps, next: PdfPageCanvasProps): boolean {
  return (Object.keys(next) as Array<keyof PdfPageCanvasProps>).every(key => {
    if (key === 'annotations') return sameItems(prev.annotations, next.annotations);
    if (key === 'searchMatches') return sameItems(prev.searchMatches, next.searchMatches);
    return Object.is(prev[key], next[key]);
  });
}

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = React.memo(({
  page,
  pageNumber,
  totalPages,
  isCurrentPage,
  zoom,
  sources,
  activeTool,
  annotations,
  selectedAnnotationId,
  searchMatches,
  activeSearchMatchId,
  watermark,
  headerFooter,
  defaultStyle,
  onActivatePage,
  onSelectAnnotation,
  onAddAnnotation,
  onUpdateAnnotation,
  onDuplicateAnnotation,
  onDeleteAnnotation,
  onApplyCrop,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  const [detectedSpans, setDetectedSpans] = useState<DetectedTextSpan[]>([]);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [unmatchedEditIds, setUnmatchedEditIds] = useState<string[]>([]);

  useEffect(() => {
    if (!editingTextId) return;
    const raf = requestAnimationFrame(() => {
      const el = editInputRef.current;
      if (el && document.activeElement !== el) {
        el.focus();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [editingTextId]);

  // Live rubber-band / freehand creation state
  const [draftPoints, setDraftPoints] = useState<NormalizedPoint[] | null>(null);
  const [draftBox, setDraftBox] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [pendingCrop, setPendingCrop] = useState<CropRect | null>(null);

  // Drag / Resize state
  const interactionRef = useRef<{
    mode: 'move' | 'resize' | 'startPoint' | 'endPoint';
    original: PdfAnnotation;
    dir?: ResizeDir;
    startClientX: number;
    startClientY: number;
    moved: boolean;
  } | null>(null);

  const dims = getEffectivePageDimensions(page);
  const displayWidth = Math.round(dims.width * zoom);
  const displayHeight = Math.round(dims.height * zoom);

  const hiddenEntriesKey = JSON.stringify(
    annotations
      .filter((a) => a.kind === 'text' && a.isExistingEdit && a.sourceText)
      .map((a) => ({ id: a.id, ref: a.sourceText! }))
  );

  // Keep the page shell for scrolling, but release distant canvas backing stores.
  const [nearby, setNearby] = useState(false);
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), {
      root: shell.closest('#pdf-stage-viewport'),
      rootMargin: '900px 0px',
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const [renderedKey, setRenderedKey] = useState<string | null>(null);
  const renderKey = JSON.stringify([page.id, page.rotationDelta, page.crop, zoom, hiddenEntriesKey]);

  // Render PDF Canvas whenever page, rotation, crop, zoom, or hidden native text refs change
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas || !nearby) {
      setRenderedKey(null);
      return;
    }
    const entries = JSON.parse(hiddenEntriesKey) as Array<{ id: string; ref: HiddenTextRef }>;
    const refs = entries.map((e) => e.ref);

    renderManagedPageToCanvas(page, sources, canvas, zoom, refs, () => cancelled)
      .then(({ unmatched }) => {
        if (cancelled) return;
        setRenderedKey(renderKey);
        const nextIds = unmatched
          .map((idx) => entries[idx]?.id)
          .filter((v): v is string => Boolean(v));
        setUnmatchedEditIds((prev) =>
          prev.length === nextIds.length && prev.every((id, i) => id === nextIds[i])
            ? prev
            : nextIds
        );
      })
      .catch(() => {
        if (!cancelled) {
          // Ignore superseded render cancellation
        }
      });
    return () => {
      cancelled = true;
    };
  }, [page, sources, zoom, hiddenEntriesKey, nearby, renderKey]);

  // Keep font bytes out of annotation history and reload faces after restoring a project.
  const sourceBytes = sources[page.sourceId]?.bytes;
  const fontNames = JSON.stringify([...new Set(annotations.map(originalFontName).filter(Boolean))]);
  const [previewFonts, setPreviewFonts] = useState(new Map<string, {
    family: string;
    face: NonNullable<Awaited<ReturnType<typeof sourceFace>>>;
  }>());

  useEffect(() => {
    if (!sourceBytes || fontNames === '[]') return;
    let cancelled = false;
    const registered: FontFace[] = [];
    const names: string[] = JSON.parse(fontNames);
    for (const name of names) {
      void sourceFace(sourceBytes, page.sourcePageIndex, name).then(async face => {
        if (!face || cancelled) return;
        const family = generateId('embedded');
        const native = await new FontFace(family, face.bytes).load();
        if (cancelled) return;
        document.fonts.add(native);
        registered.push(native);
        setPreviewFonts(prev => new Map(prev).set(name, { family, face }));
      }).catch(() => { /* Browser rejected this font. Keep the metric fallback. */ });
    }
    return () => {
      cancelled = true;
      registered.forEach(font => document.fonts.delete(font));
      setPreviewFonts(new Map());
    };
  }, [sourceBytes, page.sourcePageIndex, fontNames]);

  // Extract native PDF text spans when Edit Text mode is active
  useEffect(() => {
    let cancelled = false;
    if (!nearby || activeTool !== 'editText') {
      return;
    }
    const source = sources[page.sourceId];
    if (source) void prepareTextEditing(source);
    extractPageTextSpans(page, sources)
      .then((spans) => {
        if (!cancelled) setDetectedSpans(spans);
      })
      .catch(() => {
        if (!cancelled) setDetectedSpans([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTool, page, sources, nearby]);

  const getNormalizedCoords = (clientX: number, clientY: number): NormalizedPoint => {
    const el = shellRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  // Global window listeners for moving/resizing annotations smoothly
  useEffect(() => {
    const minW = Math.min(0.02, 1.5 / Math.max(72, dims.width));
    const minH = Math.min(0.02, 1.5 / Math.max(72, dims.height));

    const onWinMove = (e: PointerEvent) => {
      const state = interactionRef.current;
      const el = shellRef.current;
      if (!state || !el) return;
      const rect = el.getBoundingClientRect();
      const dx = (e.clientX - state.startClientX) / Math.max(1, rect.width);
      const dy = (e.clientY - state.startClientY) / Math.max(1, rect.height);
      if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
        state.moved = true;
      }

      if (!state.moved) return;
      const ann = state.original;
      if (state.mode === 'startPoint' || state.mode === 'endPoint') {
        const pt = ann[state.mode]!;
        const moved = {
          x: Math.max(0, Math.min(1, pt.x + dx)),
          y: Math.max(0, Math.min(1, pt.y + dy)),
        };
        const start = state.mode === 'startPoint' ? moved : ann.startPoint!;
        const end = state.mode === 'endPoint' ? moved : ann.endPoint!;
        if (Math.hypot((start.x - end.x) * dims.width, (start.y - end.y) * dims.height) >= 1.5) {
          onUpdateAnnotation(ann.id, lineBounds(start, end), false);
        }
      } else if (state.mode === 'move') {
        const nx = Math.max(0, Math.min(1 - ann.width, ann.x + dx));
        const ny = Math.max(0, Math.min(1 - ann.height, ann.y + dy));
        onUpdateAnnotation(ann.id, transformAnnotation(ann, {
          x: nx, y: ny, width: ann.width, height: ann.height,
        }), false);
      } else if (state.mode === 'resize' && state.dir) {
        let nx = ann.x;
        let ny = ann.y;
        let nw = ann.width;
        let nh = ann.height;

        if (state.dir.includes('e')) {
          nw = Math.max(minW, Math.min(1 - nx, ann.width + dx));
        }
        if (state.dir.includes('s')) {
          nh = Math.max(minH, Math.min(1 - ny, ann.height + dy));
        }
        if (state.dir.includes('w')) {
          const maxShift = ann.width - minW;
          const shift = Math.max(-ann.x, Math.min(maxShift, dx));
          nx = ann.x + shift;
          nw = ann.width - shift;
        }
        if (state.dir.includes('n')) {
          const maxShift = ann.height - minH;
          const shift = Math.max(-ann.y, Math.min(maxShift, dy));
          ny = ann.y + shift;
          nh = ann.height - shift;
        }
        onUpdateAnnotation(ann.id, transformAnnotation(ann, {
          x: nx, y: ny, width: nw, height: nh,
        }), false);
      }
    };

    const onWinUp = () => {
      const state = interactionRef.current;
      if (state && state.moved) {
        // Commit final position to undo stack
        onUpdateAnnotation(state.original.id, {}, true);
      }
      interactionRef.current = null;
    };

    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinUp);
    return () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinUp);
    };
  }, [onUpdateAnnotation, dims.width, dims.height]);

  const handleEditDetectedSpan = (span: DetectedTextSpan) => {
    const { textColor, bgColor } = sampleSpanColorsFromCanvas(canvasRef.current, span);
    const id = generateId('ann');
    const newAnn: PdfAnnotation = {
      id,
      pageId: page.id,
      kind: 'text',
      x: span.x,
      y: span.y,
      width: span.width,
      height: span.height,
      baselineX: span.baselineX,
      baselineY: span.baselineY,
      color: textColor,
      fillColor: 'transparent',
      maskColor: bgColor,
      opacity: 1,
      text: span.str,
      fontSize: span.fontSize,
      sourceFont: span.sourceFont,
      fontFamily: span.fontFamily,
      fontWeight: span.fontWeight,
      fontStyle: span.fontStyle,
      textDecoration: 'none',
      textAlign: 'left',
      isExistingEdit: true,
      replacedSpanId: span.id,
      sourceText: {
        transform: span.sourceTransform,
        width: span.sourceWidth,
        fontHeight: span.sourceFontHeight,
      },
    };
    onAddAnnotation(newAnn, false);
    onSelectAnnotation(id);
    setEditingTextId(id);
  };

  const isAreaDragTool =
    activeTool === 'highlight' ||
    activeTool === 'underline' ||
    activeTool === 'strikethrough' ||
    activeTool === 'rect' ||
    activeTool === 'ellipse' ||
    activeTool === 'line' ||
    activeTool === 'arrow' ||
    activeTool === 'redact' ||
    activeTool === 'crop';

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onActivatePage(pageNumber - 1);
    if (activeTool === 'pan') return;

    // Deselect / finish inline text edit if clicking empty page surface in Select or Edit PDF Text mode
    if (activeTool === 'select' || activeTool === 'editText') {
      onSelectAnnotation(null);
      setEditingTextId(null);
      return;
    }

    const pt = getNormalizedCoords(e.clientX, e.clientY);

    if (activeTool === 'draw') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftPoints([pt]);
      return;
    }

    if (isAreaDragTool) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftBox({ startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y });
      return;
    }

    // Point-and-click placement tools
    if (activeTool === 'addText') {
      // Otherwise the click takes focus back from the new text box.
      e.preventDefault();
      const id = generateId('ann');
      const placeX = Math.max(0, Math.min(0.96, pt.x));
      const placeY = Math.max(0, Math.min(0.97, pt.y));
      const newText: PdfAnnotation = {
        id,
        pageId: page.id,
        kind: 'text',
        x: placeX,
        y: placeY,
        width: Math.max(0.04, Math.min(0.28, 1 - placeX)),
        height: Math.max(0.025, Math.min(0.055, 1 - placeY)),
        color: defaultStyle.color,
        fillColor: 'transparent',
        opacity: 1,
        text: NEW_TEXT,
        fontFamily: defaultStyle.fontFamily,
        fontSize: defaultStyle.fontSize,
        fontWeight: defaultStyle.fontWeight,
        fontStyle: defaultStyle.fontStyle,
        textDecoration: defaultStyle.textDecoration,
        textAlign: defaultStyle.textAlign,
      };
      onAddAnnotation(newText, true);
      setEditingTextId(id);
      return;
    }

    if (activeTool === 'sticky') {
      const id = generateId('ann');
      const pinW = 0.042;
      const pinH = 0.034;
      onAddAnnotation(
        {
          id,
          pageId: page.id,
          kind: 'sticky',
          x: Math.max(0, Math.min(1 - pinW, pt.x)),
          y: Math.max(0, Math.min(1 - pinH, pt.y)),
          width: pinW,
          height: pinH,
          color: '#ffd43b',
          opacity: 1,
          text: '',
          author: 'Reviewer',
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          isOpen: true,
        },
        true
      );
      return;
    }

    if (activeTool === 'stamp') {
      const stampColors: Record<string, string> = {
        APPROVED: '#12805c',
        CONFIDENTIAL: '#d71000',
        DRAFT: '#0265dc',
        FINAL: '#1f1f1f',
        'SIGN HERE': '#c46600',
        REVIEWED: '#0a4d8c',
        VOID: '#b80f00',
      };
      const stampW = 0.22;
      const stampH = 0.055;
      onAddAnnotation(
        {
          id: generateId('ann'),
          pageId: page.id,
          kind: 'stamp',
          x: Math.max(0, Math.min(1 - stampW, pt.x - stampW / 2)),
          y: Math.max(0, Math.min(1 - stampH, pt.y - stampH / 2)),
          width: stampW,
          height: stampH,
          color: stampColors[defaultStyle.stampLabel] || defaultStyle.color,
          opacity: 0.95,
          text: defaultStyle.stampLabel,
        },
        true
      );
      return;
    }

    if (activeTool === 'check' || activeTool === 'cross' || activeTool === 'date') {
      const isDate = activeTool === 'date';
      const symbolText =
        activeTool === 'check'
          ? '✓'
          : activeTool === 'cross'
            ? '✕'
            : new Date().toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              });
      const symW = isDate ? 0.18 : 0.04;
      const symH = 0.032;
      onAddAnnotation(
        {
          id: generateId('ann'),
          pageId: page.id,
          kind: 'text',
          x: Math.max(0, Math.min(1 - symW, pt.x - (isDate ? 0.01 : symW * 0.3))),
          y: Math.max(0, Math.min(1 - symH, pt.y - symH * 0.35)),
          width: symW,
          height: symH,
          color: defaultStyle.color,
          fillColor: 'transparent',
          opacity: 1,
          text: symbolText,
          fontFamily: 'Helvetica',
          fontSize: isDate ? 11 : 16,
          fontWeight: 'bold',
        },
        true
      );
      return;
    }

    if (
      activeTool === 'formText' ||
      activeTool === 'formCheckbox' ||
      activeTool === 'formDropdown'
    ) {
      const isCheck = activeTool === 'formCheckbox';
      const fieldW = isCheck ? 0.032 : 0.24;
      const fieldH = isCheck ? 0.025 : 0.036;
      onAddAnnotation(
        {
          id: generateId('ann'),
          pageId: page.id,
          kind: 'formField',
          fieldType: isCheck
            ? 'checkbox'
            : activeTool === 'formDropdown'
              ? 'dropdown'
              : 'text',
          fieldName: `field_${annotations.length + 1}`,
          fieldValue: activeTool === 'formDropdown' ? 'Approved' : '',
          checked: false,
          options:
            activeTool === 'formDropdown'
              ? ['Approved', 'Pending Review', 'Requires Revision']
              : undefined,
          x: Math.max(0, Math.min(1 - fieldW, pt.x)),
          y: Math.max(0, Math.min(1 - fieldH, pt.y)),
          width: fieldW,
          height: fieldH,
          color: '#0265dc',
          opacity: 1,
        },
        true
      );
    }
  };

  const handleSurfacePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draftPoints) {
      const pt = getNormalizedCoords(e.clientX, e.clientY);
      setDraftPoints((prev) => (prev ? [...prev, pt] : [pt]));
    } else if (draftBox) {
      const pt = getNormalizedCoords(e.clientX, e.clientY);
      setDraftBox((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null));
    }
  };

  const handleSurfacePointerUp = () => {
    const minW = Math.min(0.02, 1.5 / Math.max(72, dims.width));
    const minH = Math.min(0.02, 1.5 / Math.max(72, dims.height));

    if (draftPoints) {
      if (draftPoints.length > 1) {
        const xs = draftPoints.map((p) => p.x);
        const ys = draftPoints.map((p) => p.y);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        onAddAnnotation(
          {
            id: generateId('ann'),
            pageId: page.id,
            kind: 'draw',
            x: minX,
            y: minY,
            width: Math.max(minW, maxX - minX),
            height: Math.max(minH, maxY - minY),
            points: draftPoints,
            color: defaultStyle.color,
            strokeWidth: defaultStyle.strokeWidth,
            opacity: defaultStyle.opacity,
          },
          true
        );
      }
      setDraftPoints(null);
      return;
    }

    if (draftBox) {
      const minX = Math.min(draftBox.startX, draftBox.curX);
      const minY = Math.min(draftBox.startY, draftBox.curY);
      const w = Math.abs(draftBox.curX - draftBox.startX);
      const h = Math.abs(draftBox.curY - draftBox.startY);
      const startPoint = { x: draftBox.startX, y: draftBox.startY };
      const endPoint = { x: draftBox.curX, y: draftBox.curY };
      setDraftBox(null);

      if (Math.hypot(w * dims.width, h * dims.height) < 2) return;

      if (activeTool === 'crop') {
        const minCropW = Math.min(0.08, 12 / Math.max(72, dims.width));
        const minCropH = Math.min(0.08, 12 / Math.max(72, dims.height));
        setPendingCrop({
          x: minX,
          y: minY,
          width: Math.min(1 - minX, Math.max(minCropW, w)),
          height: Math.min(1 - minY, Math.max(minCropH, h)),
        });
        return;
      }

      if (
        activeTool === 'highlight' ||
        activeTool === 'underline' ||
        activeTool === 'strikethrough'
      ) {
        onAddAnnotation(
          {
            id: generateId('ann'),
            pageId: page.id,
            kind: activeTool,
            x: minX,
            y: minY,
            width: Math.max(minW, w),
            height: Math.max(minH, h),
            color: activeTool === 'highlight' ? '#ffdf2b' : defaultStyle.color,
            opacity: activeTool === 'highlight' ? 0.38 : 0.92,
            strokeWidth: defaultStyle.strokeWidth || 2,
          },
          false
        );
        return;
      }

      if (activeTool === 'redact') {
        onAddAnnotation(
          {
            id: generateId('ann'),
            pageId: page.id,
            kind: 'redact',
            x: minX,
            y: minY,
            width: Math.max(minW, w),
            height: Math.max(minH, h),
            color: '#000000',
            opacity: 1,
            redactionApplied: false,
            redactionLabel: 'REDACTED',
          },
          true
        );
        return;
      }

      if (
        activeTool === 'rect' ||
        activeTool === 'ellipse' ||
        activeTool === 'line' ||
        activeTool === 'arrow'
      ) {
        onAddAnnotation(
          {
            id: generateId('ann'),
            pageId: page.id,
            kind: 'shape',
            shapeKind: activeTool,
            x: minX,
            y: minY,
            width: Math.max(minW, w),
            height: Math.max(minH, h),
            ...(activeTool === 'line' || activeTool === 'arrow'
              ? lineBounds(startPoint, endPoint) : {}),
            color: defaultStyle.color,
            fillColor: defaultStyle.fillColor,
            strokeWidth: defaultStyle.strokeWidth,
            opacity: defaultStyle.opacity,
          },
          true
        );
      }
    }
  };

  const replacedSpanIds = new Set(
    annotations.map((a) => a.replacedSpanId).filter((v): v is string => Boolean(v))
  );
  const unmatchedEditSet = new Set(unmatchedEditIds);

  const startMove = (e: React.PointerEvent, ann: PdfAnnotation) => {
    if (activeTool === 'pan') return;
    e.stopPropagation();
    onActivatePage(pageNumber - 1);

    if (activeTool === 'eraser') {
      onDeleteAnnotation(ann.id);
      return;
    }

    onSelectAnnotation(ann.id);
    if (editingTextId === ann.id) return;

    interactionRef.current = {
      mode: 'move',
      original: ann,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
    };
  };

  const startResize = (e: React.PointerEvent, ann: PdfAnnotation, dir: ResizeDir | 'startPoint' | 'endPoint') => {
    e.stopPropagation();
    interactionRef.current = {
      original: ann,
      ...(dir === 'startPoint' || dir === 'endPoint'
        ? { mode: dir } : { mode: 'resize' as const, dir }),
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
    };
  };

  const resizeDirs: ResizeDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  return (
    <div
      id={`pdf-page-container-${pageNumber}`}
      ref={shellRef}
      className={`pdf-page-shell ${isCurrentPage ? 'active-page' : ''}`}
      style={{ width: displayWidth, height: displayHeight }}
      onClick={() => onActivatePage(pageNumber - 1)}
    >
      <div className="page-number-ribbon">
        <span>
          Page {pageNumber} of {totalPages}
        </span>
        {page.crop && <span style={{ color: 'var(--spectrum-blue)' }}>• Cropped</span>}
      </div>

      {/* Layer 1: Rendered PDF Canvas */}
      {nearby && <canvas ref={canvasRef} className="pdf-render-canvas" />}

      {/* Layer 2: Watermark & Header/Footer Live Preview */}
      <div className="page-decorations-layer">
        {watermark.enabled && watermark.text.trim() && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <span
              style={{
                fontSize: watermark.fontSize * zoom,
                fontWeight: 800,
                color: watermark.color,
                opacity: watermark.opacity,
                transform: `rotate(${-watermark.rotation}deg)`,
                whiteSpace: 'nowrap',
                letterSpacing: '0.06em',
              }}
            >
              {watermark.text}
            </span>
          </div>
        )}

        {headerFooter.enabled && (
          <>
            <div
              style={{
                position: 'absolute',
                top: 10 * zoom,
                left: 36 * zoom,
                right: 36 * zoom,
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: (headerFooter.fontSize || 9.5) * zoom,
                color: headerFooter.color,
              }}
            >
              <span>{formatTokenPreview(headerFooter.headerLeft, pageNumber, totalPages)}</span>
              <span>{formatTokenPreview(headerFooter.headerCenter, pageNumber, totalPages)}</span>
              <span>{formatTokenPreview(headerFooter.headerRight, pageNumber, totalPages)}</span>
            </div>
            <div
              style={{
                position: 'absolute',
                bottom: 12 * zoom,
                left: 36 * zoom,
                right: 36 * zoom,
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: (headerFooter.fontSize || 9.5) * zoom,
                color: headerFooter.color,
              }}
            >
              <span>{formatTokenPreview(headerFooter.footerLeft, pageNumber, totalPages)}</span>
              <span>{formatTokenPreview(headerFooter.footerCenter, pageNumber, totalPages)}</span>
              <span>{formatTokenPreview(headerFooter.footerRight, pageNumber, totalPages)}</span>
            </div>
          </>
        )}
      </div>

      {/* Layer 3: Search Match Highlights */}
      {searchMatches.map((m) => (
        <div
          key={m.id}
          className={`search-match-highlight ${m.id === activeSearchMatchId ? 'current' : ''}`}
          style={{
            left: `${m.x * 100}%`,
            top: `${m.y * 100}%`,
            width: `${m.width * 100}%`,
            height: `${m.height * 100}%`,
          }}
        />
      ))}

      {/* Layer 4: Interactive DOM Annotations, Detected PDF Text Spans & Creation Surface */}
      <div
        className={`page-annotations-layer ${
          isAreaDragTool || activeTool === 'draw'
            ? 'tool-crosshair'
            : activeTool === 'addText'
              ? 'tool-text'
              : ''
        }`}
        onPointerDown={handleSurfacePointerDown}
        onPointerMove={handleSurfacePointerMove}
        onPointerUp={handleSurfacePointerUp}
        onPointerCancel={() => {
          setDraftPoints(null);
          setDraftBox(null);
        }}
      >
        {/* Layer 4: SVG Vector Freehand Ink & Line/Arrow Shapes */}
        <svg
          className={`page-svg-layer ${activeTool === 'select' || activeTool === 'eraser' ? 'interactive' : ''}`}
          viewBox={`0 0 ${displayWidth} ${displayHeight}`}
          width={displayWidth}
          height={displayHeight}
        >
          <defs>
            <marker
              id={`arrowhead-${page.id}`}
              markerWidth="10"
              markerHeight="7"
              refX="9"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 10 3.5, 0 7" fill="context-stroke" />
            </marker>
          </defs>

          {annotations.map((ann) => {
            if (ann.kind === 'draw' && ann.points && ann.points.length > 1) {
              const pathD = ann.points
                .map(
                  (pt, i) =>
                    `${i === 0 ? 'M' : 'L'} ${(pt.x * displayWidth).toFixed(1)} ${(
                      pt.y * displayHeight
                    ).toFixed(1)}`
                )
                .join(' ');
              return (
                <g key={ann.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={ann.color}
                    strokeWidth={(ann.strokeWidth || 2.4) * zoom}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={ann.opacity ?? 1}
                  />
                  <path d={pathD} fill="none" className="vector-hit"
                    strokeWidth={Math.max(14, (ann.strokeWidth || 2.4) * zoom)}
                    onPointerDown={(e) => startMove(e, ann)}
                  />
                </g>
              );
            }

            if (
              ann.kind === 'shape' &&
              (ann.shapeKind === 'line' || ann.shapeKind === 'arrow')
            ) {
              const s = ann.startPoint || { x: ann.x, y: ann.y + ann.height };
              const end = ann.endPoint || { x: ann.x + ann.width, y: ann.y };
              return (
                <g key={ann.id}>
                  <line
                    x1={s.x * displayWidth}
                    y1={s.y * displayHeight}
                    x2={end.x * displayWidth}
                    y2={end.y * displayHeight}
                    stroke={ann.color}
                    strokeWidth={(ann.strokeWidth || 2.2) * zoom}
                    strokeLinecap="round"
                    opacity={ann.opacity ?? 1}
                    markerEnd={
                      ann.shapeKind === 'arrow' ? `url(#arrowhead-${page.id})` : undefined
                    }
                  />
                  <line className="vector-hit"
                    x1={s.x * displayWidth} y1={s.y * displayHeight}
                    x2={end.x * displayWidth} y2={end.y * displayHeight}
                    strokeWidth={Math.max(14, (ann.strokeWidth || 2.2) * zoom)}
                    onPointerDown={(e) => startMove(e, ann)}
                  />
                </g>
              );
            }
            return null;
          })}

          {/* Live freehand stroke preview */}
          {draftPoints && draftPoints.length > 1 && (
            <path
              d={draftPoints
                .map(
                  (pt, i) =>
                    `${i === 0 ? 'M' : 'L'} ${(pt.x * displayWidth).toFixed(1)} ${(
                      pt.y * displayHeight
                    ).toFixed(1)}`
                )
                .join(' ')}
              fill="none"
              stroke={defaultStyle.color}
              strokeWidth={defaultStyle.strokeWidth * zoom}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={defaultStyle.opacity}
            />
          )}

          {/* Live rubber-band line/arrow preview */}
          {draftBox && (activeTool === 'line' || activeTool === 'arrow') && (
            <line
              x1={draftBox.startX * displayWidth}
              y1={draftBox.startY * displayHeight}
              x2={draftBox.curX * displayWidth}
              y2={draftBox.curY * displayHeight}
              stroke={defaultStyle.color}
              strokeWidth={defaultStyle.strokeWidth * zoom}
              strokeDasharray="4 3"
            />
          )}
        </svg>

        {/* Native PDF Detected Text Spans (Edit Text Mode) */}
        {nearby && renderedKey === renderKey && activeTool === 'editText' &&
          detectedSpans
            .filter((sp) => !replacedSpanIds.has(sp.id))
            .map((span) => (
              <div
                key={span.id}
                className="pdf-detected-span"
                title={`Click to edit: "${span.str}"`}
                style={{
                  left: `${span.x * 100}%`,
                  top: `${span.y * 100}%`,
                  width: `${span.width * 100}%`,
                  height: `${span.height * 100}%`,
                }}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleEditDetectedSpan(span);
                }}
              />
            ))}

        {/* Rubber-band rectangle preview while dragging */}
        {draftBox && activeTool !== 'line' && activeTool !== 'arrow' && (
          <div
            style={{
              position: 'absolute',
              left: `${Math.min(draftBox.startX, draftBox.curX) * 100}%`,
              top: `${Math.min(draftBox.startY, draftBox.curY) * 100}%`,
              width: `${Math.abs(draftBox.curX - draftBox.startX) * 100}%`,
              height: `${Math.abs(draftBox.curY - draftBox.startY) * 100}%`,
              border: '1.5px dashed var(--spectrum-blue)',
              background:
                activeTool === 'highlight'
                  ? 'rgba(255, 223, 43, 0.35)'
                  : 'rgba(2, 101, 220, 0.12)',
              borderRadius: activeTool === 'ellipse' ? '50%' : 2,
              pointerEvents: 'none',
            }}
          />
        )}

        {/* Pending Crop Confirmation Overlay */}
        {pendingCrop && (
          <div
            className="crop-marquee"
            style={{
              left: `${pendingCrop.x * 100}%`,
              top: `${pendingCrop.y * 100}%`,
              width: `${pendingCrop.width * 100}%`,
              height: `${pendingCrop.height * 100}%`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div
              style={{
                position: 'absolute',
                bottom: -38,
                right: 0,
                display: 'flex',
                gap: 6,
              }}
            >
              <button
                id="btn-confirm-crop"
                type="button"
                className="btn btn-primary"
                style={{ height: 28, fontSize: 11.5 }}
                onClick={() => {
                  onApplyCrop(page.id, pendingCrop);
                  setPendingCrop(null);
                }}
              >
                <Check size={13} /> Apply Crop
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 28, fontSize: 11.5 }}
                onClick={() => setPendingCrop(null)}
              >
                <X size={13} /> Cancel
              </button>
            </div>
          </div>
        )}

        {/* Render each Annotation Box */}
        {annotations.map((ann) => {
          const isSelected = selectedAnnotationId === ann.id;
          const isLine = ann.kind === 'shape' && (ann.shapeKind === 'line' || ann.shapeKind === 'arrow');
          // Unselected vectors only respond on their strokes, not the empty space around them.
          if ((ann.kind === 'draw' || isLine) && (!isSelected || activeTool !== 'select')) return null;
          const isEditingThisText = editingTextId === ann.id;

          if (ann.kind === 'text' && ann.isExistingEdit) {
            const fsPx = (ann.fontSize || 12) * zoom;
            const preview = previewFonts.get(originalFontName(ann) ?? '');
            const useOriginal = preview && !hasBangla(ann.text) && coversText(preview.face, ann.text ?? '');
            const pdfFontStack = useOriginal ? preview.family : getPdfMetricFontStack(ann.fontFamily);
            const ascRatio = getFontAscentRatio(ann.fontFamily);
            // The embedded face already includes weight and slant.
            const weight = useOriginal ? 'normal' : ann.fontWeight || 'normal';
            const style = useOriginal ? 'normal' : ann.fontStyle || 'normal';
            const baseLeftPct = (ann.baselineX ?? ann.x) * 100;
            const baseTopPct = (ann.baselineY ?? ann.y + ann.height * 0.78) * 100;
            const needsFallbackMask = !ann.sourceText || unmatchedEditSet.has(ann.id);

            return (
              <React.Fragment key={ann.id}>
                {needsFallbackMask && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${ann.x * 100}%`,
                      top: `${ann.y * 100}%`,
                      width: `${ann.width * 100}%`,
                      height: `${ann.height * 100}%`,
                      background: ann.maskColor || '#ffffff',
                      pointerEvents: 'none',
                    }}
                  />
                )}
                <div
                  id={`annotation-${ann.id}`}
                  className={`existing-text-edit ${isSelected ? 'selected' : ''} ${
                    isEditingThisText ? 'editing' : ''
                  } ${activeTool === 'editText' ? 'edit-mode' : ''}`}
                  style={{
                    left: `${baseLeftPct}%`,
                    top: `calc(${baseTopPct}% - ${(ascRatio * fsPx).toFixed(2)}px)`,
                  }}
                  onPointerDown={(e) => {
                    if (activeTool === 'pan') return;
                    e.stopPropagation();
                    onActivatePage(pageNumber - 1);
                    if (activeTool === 'eraser') {
                      onDeleteAnnotation(ann.id);
                      return;
                    }
                    onSelectAnnotation(ann.id);
                    if (activeTool === 'editText' && !isEditingThisText) {
                      e.preventDefault();
                      setEditingTextId(ann.id);
                    }
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onSelectAnnotation(ann.id);
                    setEditingTextId(ann.id);
                  }}
                >
                  {isSelected && !isEditingThisText && (
                    <div
                      className="ann-mini-toolbar"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="ann-mini-btn danger"
                        style={{ width: 'auto', padding: '0 7px', fontSize: 11, gap: 4 }}
                        title="Revert to original PDF text"
                        onClick={() => onDeleteAnnotation(ann.id)}
                      >
                        <RotateCcw size={12} /> Revert
                      </button>
                    </div>
                  )}

                  {isEditingThisText && (
                    // Sizes the input to its text without measuring on every key press.
                    <span
                      aria-hidden="true"
                      className="existing-text-sizer"
                      style={{ fontFamily: pdfFontStack, fontSize: `${fsPx}px`, fontWeight: weight, fontStyle: style }}
                    >
                      {ann.text || ' '}
                    </span>
                  )}
                  {isEditingThisText ? (
                    <input
                      ref={editInputRef}
                      size={1}
                      type="text"
                      autoFocus
                      className="existing-text-input"
                      value={ann.text ?? ''}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) =>
                        onUpdateAnnotation(ann.id, { text: e.target.value }, false)
                      }
                      onKeyDown={(e) => {
                        // Bangla input methods use Enter and Escape to finish a word.
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === 'Enter' || e.key === 'Escape') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={() => {
                        setEditingTextId(null);
                        onUpdateAnnotation(ann.id, {}, true);
                      }}
                      style={{
                        fontFamily: pdfFontStack,
                        fontSize: `${fsPx}px`,
                        fontWeight: weight,
                        fontStyle: style,
                        textDecoration: ann.textDecoration || 'none',
                        color: ann.color,
                        opacity: ann.opacity ?? 1,
                      }}
                    />
                  ) : (
                    <span
                      className="existing-text-span"
                      style={{
                        minWidth: `${Math.max(8, Math.ceil(fsPx * 0.45))}px`,
                        minHeight: `${Math.ceil(fsPx)}px`,
                        fontFamily: pdfFontStack,
                        fontSize: `${fsPx}px`,
                        fontWeight: weight,
                        fontStyle: style,
                        textDecoration: ann.textDecoration || 'none',
                        color: ann.color,
                        opacity: ann.opacity ?? 1,
                      }}
                    >
                      {ann.text || '\u00A0'}
                    </span>
                  )}
                </div>
              </React.Fragment>
            );
          }

          const cssFontFamily =
            ann.fontFamily === 'Times'
              ? 'var(--font-serif)'
              : ann.fontFamily === 'Courier'
                ? 'var(--font-mono)'
                : 'var(--font-sans)';

          const annPxW = ann.width * displayWidth;
          const annPxH = ann.height * displayHeight;
          const visibleResizeDirs = resizeDirs.filter((dir) => {
            if ((dir === 'e' || dir === 'w') && annPxH < 14) return false;
            if ((dir === 'n' || dir === 's') && annPxW < 14) return false;
            return true;
          });
          const flipToolbarBelow = ann.y * displayHeight < 36;
          const flipPopoverLeft = ann.x > 0.62;

          return (
            <div
              key={ann.id}
              id={`annotation-${ann.id}`}
              className={`ann-box ${isSelected ? 'selected' : ''}`}
              style={{
                left: `${ann.x * 100}%`,
                top: `${ann.y * 100}%`,
                width: `${ann.width * 100}%`,
                height: `${ann.height * 100}%`,
              }}
              onPointerDown={(e) => startMove(e, ann)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (ann.kind === 'text') setEditingTextId(ann.id);
                if (ann.kind === 'sticky') {
                  onUpdateAnnotation(ann.id, { isOpen: !ann.isOpen }, false);
                }
              }}
            >
              {/* Floating Mini Action Toolbar when Selected */}
              {isSelected && (
                <div
                  className="ann-mini-toolbar"
                  style={
                    flipToolbarBelow
                      ? { bottom: 'auto', top: 'calc(100% + 10px)' }
                      : undefined
                  }
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {ann.kind === 'redact' && !ann.redactionApplied && (
                    <button
                      type="button"
                      className="ann-mini-btn"
                      style={{ width: 'auto', padding: '0 6px', fontSize: 11, gap: 4 }}
                      title="Flatten this page on export"
                      onClick={() =>
                        onUpdateAnnotation(ann.id, { redactionApplied: true }, true)
                      }
                    >
                      <ShieldAlert size={12} /> Apply Redaction
                    </button>
                  )}
                  <button
                    type="button"
                    className="ann-mini-btn"
                    title="Duplicate"
                    onClick={() => onDuplicateAnnotation(ann.id)}
                  >
                    <Copy size={13} />
                  </button>
                  <button
                    type="button"
                    className="ann-mini-btn danger"
                    title="Delete (Del)"
                    onClick={() => onDeleteAnnotation(ann.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}

              {/* Resize Handles when Selected (auto-decluttered on ultra-thin shapes) */}
              {isSelected && isLine && (['startPoint', 'endPoint'] as const).map(key => {
                const pt = ann[key];
                return pt && (
                  <span key={key} className="resize-handle endpoint" title={key === 'startPoint' ? 'Move start' : 'Move end'}
                    style={{ left: (pt.x - ann.x) * displayWidth, top: (pt.y - ann.y) * displayHeight }}
                    onPointerDown={e => startResize(e, ann, key)}
                  />
                );
              })}
              {isSelected && !isLine &&
                visibleResizeDirs.map((dir) => (
                  <span
                    key={dir}
                    className={`resize-handle ${dir}`}
                    onPointerDown={(e) => startResize(e, ann, dir)}
                  />
                ))}

              {/* TEXT ANNOTATION */}
              {ann.kind === 'text' && (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    background:
                      ann.fillColor && ann.fillColor !== 'transparent'
                        ? ann.fillColor
                        : 'transparent',
                    opacity: ann.opacity ?? 1,
                  }}
                >
                  {isEditingThisText ? (
                    <textarea
                      autoFocus
                      className="ann-textarea"
                      value={ann.text || ''}
                      onPointerDown={(e) => e.stopPropagation()}
                      onFocus={(e) => {
                        if (ann.text === NEW_TEXT) e.currentTarget.select();
                      }}
                      onChange={(e) => {
                        const el = e.currentTarget;
                        const overflows = el.scrollHeight > el.clientHeight + 1;
                        onUpdateAnnotation(ann.id, {
                          text: el.value,
                          ...(overflows ? {
                            height: Math.min(1 - ann.y, (el.scrollHeight + 2) / displayHeight),
                          } : {}),
                        }, false);
                      }}
                      onBlur={() => {
                        setEditingTextId(null);
                        onUpdateAnnotation(ann.id, {}, true);
                      }}
                      style={{
                        padding: annPxH < 16 || annPxW < 20 ? '0 1px' : '2px 4px',
                        fontFamily: cssFontFamily,
                        fontSize: (ann.fontSize || 12) * zoom,
                        fontWeight: ann.fontWeight || 'normal',
                        fontStyle: ann.fontStyle || 'normal',
                        textDecoration: ann.textDecoration || 'none',
                        textAlign: ann.textAlign || 'left',
                        color: ann.color,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        padding: annPxH < 16 || annPxW < 20 ? '0 1px' : '2px 4px',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        overflow: 'hidden',
                        lineHeight: annPxH < (ann.fontSize || 12) * zoom * 1.25 ? 1 : 1.26,
                        fontFamily: cssFontFamily,
                        fontSize: (ann.fontSize || 12) * zoom,
                        fontWeight: ann.fontWeight || 'normal',
                        fontStyle: ann.fontStyle || 'normal',
                        textDecoration: ann.textDecoration || 'none',
                        textAlign: ann.textAlign || 'left',
                        color: ann.color,
                      }}
                    >
                      {ann.text}
                    </div>
                  )}
                </div>
              )}

              {/* HIGHLIGHT / UNDERLINE / STRIKETHROUGH */}
              {ann.kind === 'highlight' && (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    background: ann.color,
                    opacity: ann.opacity ?? 0.38,
                    mixBlendMode: 'multiply',
                    borderRadius: Math.min(2, annPxH / 2),
                  }}
                />
              )}
              {ann.kind === 'underline' && (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    borderBottom: `${Math.max(0.75, Math.min(annPxH, (ann.strokeWidth || 1.8) * zoom))}px solid ${ann.color}`,
                    opacity: ann.opacity ?? 0.92,
                  }}
                />
              )}
              {ann.kind === 'strikethrough' && (
                <div
                  style={{
                    width: '100%',
                    height: `${Math.max(50, Math.min(100, 52))}%`,
                    borderBottom: `${Math.max(0.75, Math.min(annPxH, (ann.strokeWidth || 1.8) * zoom))}px solid ${ann.color}`,
                    opacity: ann.opacity ?? 0.92,
                  }}
                />
              )}

              {/* RECTANGLE / ELLIPSE SHAPE */}
              {ann.kind === 'shape' &&
                (ann.shapeKind === 'rect' || ann.shapeKind === 'ellipse') && (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      border: `${Math.min(
                        (ann.strokeWidth || 2) * zoom,
                        Math.max(0.5, Math.min(annPxW, annPxH) / 2)
                      )}px solid ${ann.color}`,
                      background:
                        ann.fillColor && ann.fillColor !== 'transparent'
                          ? ann.fillColor
                          : 'transparent',
                      borderRadius: ann.shapeKind === 'ellipse' ? '50%' : Math.min(2, Math.min(annPxW, annPxH) / 2),
                      opacity: ann.opacity ?? 1,
                    }}
                  />
                )}

              {/* STICKY NOTE */}
              {ann.kind === 'sticky' && (
                <>
                  <div
                    className="sticky-note-pin"
                    style={{ background: ann.color || '#ffd43b' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectAnnotation(ann.id);
                      onUpdateAnnotation(ann.id, { isOpen: !ann.isOpen }, false);
                    }}
                  >
                    <MessageSquare
                      size={Math.max(8, Math.min(18, Math.round(Math.min(annPxW, annPxH) * 0.6)))}
                      color="#3b2f00"
                    />
                  </div>

                  {ann.isOpen && (
                    <div
                      className="sticky-popover"
                      style={
                        flipPopoverLeft
                          ? { left: 'auto', right: 'calc(100% + 8px)' }
                          : undefined
                      }
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div className="sticky-popover-header">
                        <span>
                          {ann.author || 'Comment'} • {ann.createdAt || 'Now'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateAnnotation(ann.id, { isOpen: false }, false)
                          }
                          style={{ color: '#7c6200', padding: 2 }}
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <textarea
                        autoFocus
                        placeholder="Add review note..."
                        value={ann.text || ''}
                        onChange={(e) =>
                          onUpdateAnnotation(ann.id, { text: e.target.value }, false)
                        }
                        onBlur={() => onUpdateAnnotation(ann.id, {}, true)}
                      />
                    </div>
                  )}
                </>
              )}

              {/* STAMP BADGE */}
              {ann.kind === 'stamp' && (
                <div
                  className="stamp-badge"
                  style={{
                    color: ann.color,
                    borderWidth: `${Math.max(1, Math.min(2.5 * zoom, Math.min(annPxW, annPxH) * 0.12))}px`,
                    padding: annPxH < 18 ? '0 2px' : '2px 6px',
                    fontSize: Math.max(
                      4,
                      Math.min(
                        18 * zoom,
                        annPxH * 0.52,
                        (annPxW * 1.45) / Math.max(3, (ann.text || 'APPROVED').length)
                      )
                    ),
                    opacity: ann.opacity ?? 0.94,
                  }}
                >
                  {ann.text || 'APPROVED'}
                </div>
              )}

              {/* IMAGE OR SIGNATURE */}
              {(ann.kind === 'image' || ann.kind === 'signature') && ann.dataUrl && (
                <img
                  src={ann.dataUrl}
                  alt={ann.kind}
                  draggable={false}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    opacity: ann.opacity ?? 1,
                    pointerEvents: 'none',
                  }}
                />
              )}

              {/* INTERACTIVE ACROFORM WIDGET */}
              {ann.kind === 'formField' && (
                <div
                  className="form-widget-preview"
                  style={{
                    padding: ann.fieldType === 'checkbox' || annPxH < 16 ? 0 : '1px 5px',
                    fontSize: Math.max(7, Math.min(12 * zoom, annPxH * 0.68)),
                  }}
                  onPointerDown={(e) => {
                    if (isSelected) e.stopPropagation();
                  }}
                >
                  {ann.fieldType === 'checkbox' ? (
                    <input
                      type="checkbox"
                      checked={Boolean(ann.checked)}
                      onChange={(e) =>
                        onUpdateAnnotation(ann.id, { checked: e.target.checked }, true)
                      }
                      style={{ width: '80%', height: '80%', margin: 'auto', cursor: 'pointer' }}
                    />
                  ) : ann.fieldType === 'dropdown' ? (
                    <select
                      value={ann.fieldValue || ''}
                      style={{ fontSize: 'inherit' }}
                      onChange={(e) =>
                        onUpdateAnnotation(ann.id, { fieldValue: e.target.value }, true)
                      }
                    >
                      {(ann.options || ['Option 1', 'Option 2']).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={ann.fieldValue || ''}
                      style={{ fontSize: 'inherit' }}
                      placeholder={ann.fieldName || 'Fillable field...'}
                      onChange={(e) =>
                        onUpdateAnnotation(ann.id, { fieldValue: e.target.value }, false)
                      }
                      onBlur={() => onUpdateAnnotation(ann.id, {}, true)}
                    />
                  )}
                </div>
              )}

              {/* REDACTION AREA */}
              {ann.kind === 'redact' && (
                <div
                  className={`redaction-box ${ann.redactionApplied ? 'applied' : ''}`}
                  style={{
                    borderWidth: `${Math.min(1.5, Math.max(0.5, Math.min(annPxW, annPxH) / 3))}px`,
                    fontSize: Math.max(6, Math.min(10 * zoom, annPxH * 0.55)),
                  }}
                >
                  {annPxH >= 10 && annPxW >= 34 ? ann.redactionLabel || 'REDACTED' : ''}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}, samePageProps);
