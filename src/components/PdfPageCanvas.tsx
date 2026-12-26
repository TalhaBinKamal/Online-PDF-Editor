import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, MessageSquare, ShieldAlert, Trash2, X } from 'lucide-react';
import type {
  CropRect,
  DetectedTextSpan,
  EditorTool,
  HeaderFooterConfig,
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
  onActivatePage: () => void;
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

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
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

  const [detectedSpans, setDetectedSpans] = useState<DetectedTextSpan[]>([]);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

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
    mode: 'move' | 'resize';
    annId: string;
    dir?: ResizeDir;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    moved: boolean;
  } | null>(null);

  const dims = getEffectivePageDimensions(page);
  const displayWidth = Math.round(dims.width * zoom);
  const displayHeight = Math.round(dims.height * zoom);

  // Render PDF Canvas whenever page, rotation, crop, or zoom changes
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderManagedPageToCanvas(page, sources, canvas, zoom).catch(() => {
      if (!cancelled) {
        // Ignore superseded render cancellation
      }
    });
    return () => {
      cancelled = true;
    };
  }, [page, sources, zoom]);

  // Extract native PDF text spans when Edit Text mode is active
  useEffect(() => {
    let cancelled = false;
    if (activeTool !== 'editText') {
      return;
    }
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
  }, [activeTool, page, sources]);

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

      if (state.mode === 'move') {
        const nx = Math.max(0, Math.min(1 - state.origW, state.origX + dx));
        const ny = Math.max(0, Math.min(1 - state.origH, state.origY + dy));
        onUpdateAnnotation(state.annId, { x: nx, y: ny }, false);
      } else if (state.mode === 'resize' && state.dir) {
        let nx = state.origX;
        let ny = state.origY;
        let nw = state.origW;
        let nh = state.origH;
        const minSize = 0.018;

        if (state.dir.includes('e')) {
          nw = Math.max(minSize, Math.min(1 - nx, state.origW + dx));
        }
        if (state.dir.includes('s')) {
          nh = Math.max(minSize, Math.min(1 - ny, state.origH + dy));
        }
        if (state.dir.includes('w')) {
          const maxShift = state.origW - minSize;
          const shift = Math.max(-state.origX, Math.min(maxShift, dx));
          nx = state.origX + shift;
          nw = state.origW - shift;
        }
        if (state.dir.includes('n')) {
          const maxShift = state.origH - minSize;
          const shift = Math.max(-state.origY, Math.min(maxShift, dy));
          ny = state.origY + shift;
          nh = state.origH - shift;
        }
        onUpdateAnnotation(state.annId, { x: nx, y: ny, width: nw, height: nh }, false);
      }
    };

    const onWinUp = () => {
      const state = interactionRef.current;
      if (state && state.moved) {
        // Commit final position to undo stack
        onUpdateAnnotation(state.annId, {}, true);
      }
      interactionRef.current = null;
    };

    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    return () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
    };
  }, [onUpdateAnnotation]);

  const handleEditDetectedSpan = (span: DetectedTextSpan) => {
    const id = generateId('ann');
    const newAnn: PdfAnnotation = {
      id,
      pageId: page.id,
      kind: 'text',
      x: span.x,
      y: span.y,
      width: Math.max(span.width + 0.03, 0.14),
      height: Math.max(span.height + 0.008, 0.03),
      color: '#141414',
      fillColor: '#ffffff',
      opacity: 1,
      text: span.str,
      fontSize: span.fontSize,
      fontFamily: span.fontFamily,
      fontWeight: 'normal',
      fontStyle: 'normal',
      textDecoration: 'none',
      textAlign: 'left',
      isExistingEdit: true,
      replacedSpanId: span.id,
    };
    onAddAnnotation(newAnn, false);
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
    onActivatePage();
    if (activeTool === 'pan') return;

    // Deselect if clicking empty page surface in select mode
    if (activeTool === 'select') {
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
    if (activeTool === 'addText' || activeTool === 'editText') {
      const id = generateId('ann');
      const newText: PdfAnnotation = {
        id,
        pageId: page.id,
        kind: 'text',
        x: Math.min(0.82, pt.x),
        y: Math.min(0.92, pt.y),
        width: 0.28,
        height: 0.055,
        color: defaultStyle.color,
        fillColor: 'transparent',
        opacity: 1,
        text: 'Type text here',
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
      onAddAnnotation(
        {
          id,
          pageId: page.id,
          kind: 'sticky',
          x: Math.min(0.93, pt.x),
          y: Math.min(0.93, pt.y),
          width: 0.042,
          height: 0.034,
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
      onAddAnnotation(
        {
          id: generateId('ann'),
          pageId: page.id,
          kind: 'stamp',
          x: Math.min(0.75, Math.max(0.02, pt.x - 0.11)),
          y: Math.min(0.92, Math.max(0.02, pt.y - 0.025)),
          width: 0.22,
          height: 0.055,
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
      onAddAnnotation(
        {
          id: generateId('ann'),
          pageId: page.id,
          kind: 'text',
          x: Math.min(0.86, pt.x - 0.01),
          y: Math.min(0.94, pt.y - 0.012),
          width: isDate ? 0.18 : 0.04,
          height: 0.032,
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
          x: Math.min(0.8, pt.x),
          y: Math.min(0.94, pt.y),
          width: isCheck ? 0.032 : 0.24,
          height: isCheck ? 0.025 : 0.036,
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
            width: Math.max(0.015, maxX - minX),
            height: Math.max(0.015, maxY - minY),
            points: draftPoints,
            color: defaultStyle.color,
            strokeWidth: defaultStyle.strokeWidth,
            opacity: defaultStyle.opacity,
          },
          false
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

      if (w < 0.01 && h < 0.01) return;

      if (activeTool === 'crop') {
        setPendingCrop({
          x: minX,
          y: minY,
          width: Math.max(0.08, w),
          height: Math.max(0.08, h),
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
            width: Math.max(0.03, w),
            height: Math.max(0.016, h),
            color: activeTool === 'highlight' ? '#ffdf2b' : defaultStyle.color,
            opacity: activeTool === 'highlight' ? 0.38 : 0.92,
            strokeWidth: 2,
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
            width: Math.max(0.04, w),
            height: Math.max(0.02, h),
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
            width: Math.max(0.015, w),
            height: Math.max(0.015, h),
            startPoint,
            endPoint,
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

  const startMove = (e: React.PointerEvent, ann: PdfAnnotation) => {
    if (activeTool === 'pan') return;
    e.stopPropagation();
    onActivatePage();

    if (activeTool === 'eraser') {
      onDeleteAnnotation(ann.id);
      return;
    }

    onSelectAnnotation(ann.id);
    if (editingTextId === ann.id) return;

    interactionRef.current = {
      mode: 'move',
      annId: ann.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: ann.x,
      origY: ann.y,
      origW: ann.width,
      origH: ann.height,
      moved: false,
    };
  };

  const startResize = (e: React.PointerEvent, ann: PdfAnnotation, dir: ResizeDir) => {
    e.stopPropagation();
    interactionRef.current = {
      mode: 'resize',
      annId: ann.id,
      dir,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: ann.x,
      origY: ann.y,
      origW: ann.width,
      origH: ann.height,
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
      onClick={onActivatePage}
    >
      <div className="page-number-ribbon">
        <span>
          Page {pageNumber} of {totalPages}
        </span>
        {page.crop && <span style={{ color: 'var(--spectrum-blue)' }}>• Cropped</span>}
      </div>

      {/* Layer 1: Rendered PDF Canvas */}
      <canvas ref={canvasRef} className="pdf-render-canvas" />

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

      {/* Layer 4: SVG Vector Freehand Ink & Line/Arrow Shapes */}
      <svg
        className="page-svg-layer"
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
              <path
                key={ann.id}
                d={pathD}
                fill="none"
                stroke={ann.color}
                strokeWidth={(ann.strokeWidth || 2.4) * zoom}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={ann.opacity ?? 1}
                style={{ pointerEvents: 'stroke', cursor: activeTool === 'eraser' ? 'pointer' : 'move' }}
                onPointerDown={(e) => startMove(e, ann)}
              />
            );
          }

          if (
            ann.kind === 'shape' &&
            (ann.shapeKind === 'line' || ann.shapeKind === 'arrow')
          ) {
            const s = ann.startPoint || { x: ann.x, y: ann.y + ann.height };
            const end = ann.endPoint || { x: ann.x + ann.width, y: ann.y };
            return (
              <line
                key={ann.id}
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
                style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                onPointerDown={(e) => startMove(e, ann)}
              />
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

      {/* Layer 5: Interactive DOM Annotations, Detected PDF Text Spans & Creation Surface */}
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
      >
        {/* Native PDF Detected Text Spans (Acrobat Edit Text Mode) */}
        {activeTool === 'editText' &&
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
          // Freehand ink & line/arrow are rendered in SVG layer (except selection delete bar)
          if (
            ann.kind === 'draw' ||
            (ann.kind === 'shape' && (ann.shapeKind === 'line' || ann.shapeKind === 'arrow'))
          ) {
            if (selectedAnnotationId !== ann.id) return null;
            return (
              <div
                key={ann.id}
                className="ann-box selected"
                style={{
                  left: `${ann.x * 100}%`,
                  top: `${ann.y * 100}%`,
                  width: `${ann.width * 100}%`,
                  height: `${ann.height * 100}%`,
                  pointerEvents: 'none',
                }}
              >
                <div
                  className="ann-mini-toolbar"
                  style={{ pointerEvents: 'auto' }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="ann-mini-btn danger"
                    title="Delete"
                    onClick={() => onDeleteAnnotation(ann.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          }

          const isSelected = selectedAnnotationId === ann.id;
          const isEditingThisText = editingTextId === ann.id;

          const cssFontFamily =
            ann.fontFamily === 'Times'
              ? 'var(--font-serif)'
              : ann.fontFamily === 'Courier'
                ? 'var(--font-mono)'
                : 'var(--font-sans)';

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
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {ann.kind === 'redact' && !ann.redactionApplied && (
                    <button
                      type="button"
                      className="ann-mini-btn"
                      style={{ width: 'auto', padding: '0 6px', fontSize: 11, gap: 4 }}
                      title="Permanently burn redaction"
                      onClick={() =>
                        onUpdateAnnotation(ann.id, { redactionApplied: true }, true)
                      }
                    >
                      <ShieldAlert size={12} /> Burn Redaction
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

              {/* 8 Resize Handles when Selected */}
              {isSelected &&
                ann.kind !== 'sticky' &&
                resizeDirs.map((dir) => (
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
                      onChange={(e) =>
                        onUpdateAnnotation(ann.id, { text: e.target.value }, false)
                      }
                      onBlur={() => {
                        setEditingTextId(null);
                        onUpdateAnnotation(ann.id, {}, true);
                      }}
                      style={{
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
                        padding: '2px 4px',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        overflow: 'hidden',
                        lineHeight: 1.26,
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
                    borderRadius: 2,
                  }}
                />
              )}
              {ann.kind === 'underline' && (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    borderBottom: `${Math.max(2, 2 * zoom)}px solid ${ann.color}`,
                  }}
                />
              )}
              {ann.kind === 'strikethrough' && (
                <div
                  style={{
                    width: '100%',
                    height: '52%',
                    borderBottom: `${Math.max(2, 2 * zoom)}px solid ${ann.color}`,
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
                      border: `${(ann.strokeWidth || 2) * zoom}px solid ${ann.color}`,
                      background:
                        ann.fillColor && ann.fillColor !== 'transparent'
                          ? ann.fillColor
                          : 'transparent',
                      borderRadius: ann.shapeKind === 'ellipse' ? '50%' : 2,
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
                    <MessageSquare size={14} color="#3b2f00" />
                  </div>

                  {ann.isOpen && (
                    <div
                      className="sticky-popover"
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
                    fontSize: Math.max(9, 13 * zoom),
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
                      style={{ width: '80%', height: '80%', cursor: 'pointer' }}
                    />
                  ) : ann.fieldType === 'dropdown' ? (
                    <select
                      value={ann.fieldValue || ''}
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
                <div className={`redaction-box ${ann.redactionApplied ? 'applied' : ''}`}>
                  {ann.redactionLabel || 'REDACTED'}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
