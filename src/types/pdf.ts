export type EditorTool =
  | 'select'
  | 'pan'
  | 'editText'
  | 'addText'
  | 'highlight'
  | 'underline'
  | 'strikethrough'
  | 'draw'
  | 'eraser'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'sticky'
  | 'stamp'
  | 'signature'
  | 'image'
  | 'check'
  | 'cross'
  | 'dot'
  | 'date'
  | 'formText'
  | 'formCheckbox'
  | 'formDropdown'
  | 'redact'
  | 'crop';

export type PdfFontFamily = 'Helvetica' | 'Times' | 'Courier';

export type AnnotationKind =
  | 'text'
  | 'highlight'
  | 'underline'
  | 'strikethrough'
  | 'draw'
  | 'shape'
  | 'sticky'
  | 'stamp'
  | 'image'
  | 'signature'
  | 'formField'
  | 'redact';

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow';
export type FormFieldKind = 'text' | 'checkbox' | 'dropdown';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface HiddenTextRef {
  /** 6-element PDF user-space text matrix [a, b, c, d, e, f] from pdf.js TextItem */
  transform: number[];
  /** Text run width in PDF user-space units */
  width: number;
  /** Font height in PDF user-space units */
  fontHeight: number;
}

export interface PdfAnnotation {
  id: string;
  pageId: string;
  kind: AnnotationKind;
  /** Normalized [0..1] top-left X relative to displayed page width */
  x: number;
  /** Normalized [0..1] top-left Y relative to displayed page height */
  y: number;
  /** Normalized [0..1] width relative to displayed page width */
  width: number;
  /** Normalized [0..1] height relative to displayed page height */
  height: number;
  color: string;
  fillColor?: string;
  opacity: number;
  strokeWidth?: number;

  /* Text / Symbol / Stamp properties */
  text?: string;
  fontFamily?: PdfFontFamily;
  /** Font size in PDF points (at 100% scale) */
  fontSize?: number;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  textDecoration?: 'none' | 'underline';
  textAlign?: 'left' | 'center' | 'right';
  isExistingEdit?: boolean;
  replacedSpanId?: string;
  sourceFont?: { name: string; family: PdfFontFamily; weight: 'normal' | 'bold'; style: 'normal' | 'italic' };
  /** Sampled background color used only as fallback mask if stream hiding cannot match */
  maskColor?: string;
  /** Normalized [0..1] baseline origin X relative to displayed page width */
  baselineX?: number;
  /** Normalized [0..1] baseline origin Y relative to displayed page height */
  baselineY?: number;
  /** Original PDF user-space text run reference for content-stream hiding */
  sourceText?: HiddenTextRef;

  /* Freehand / Vector Line properties */
  points?: NormalizedPoint[];
  shapeKind?: ShapeKind;
  startPoint?: NormalizedPoint;
  endPoint?: NormalizedPoint;

  /* Sticky note / Comment metadata */
  author?: string;
  createdAt?: string;
  isOpen?: boolean;

  /* Embedded Image / Signature */
  dataUrl?: string;

  /* AcroForm Interactive Field */
  fieldType?: FormFieldKind;
  fieldName?: string;
  fieldValue?: string;
  checked?: boolean;
  options?: string[];

  /* Redaction */
  redactionApplied?: boolean;
  redactionLabel?: string;
}

export interface DetectedTextSpan {
  id: string;
  str: string;
  /** Normalized [0..1] coordinates */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Normalized [0..1] baseline origin */
  baselineX: number;
  baselineY: number;
  /** Raw pdf.js user-space transform [a, b, c, d, e, f] */
  sourceTransform: number[];
  /** Raw pdf.js user-space advance width */
  sourceWidth: number;
  /** Raw pdf.js user-space font height */
  sourceFontHeight: number;
  sourceFont?: PdfAnnotation["sourceFont"];
  /** Font size in PDF points */
  fontSize: number;
  fontFamily: PdfFontFamily;
  fontWeight: 'normal' | 'bold';
  fontStyle: 'normal' | 'italic';
}

export interface SearchMatch {
  id: string;
  pageId: string;
  pageNumber: number;
  snippet: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OutlineItem {
  title: string;
  pageIndex: number;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ManagedPage {
  id: string;
  /** ID into PdfSourceMap, or 'blank' for newly inserted blank pages */
  sourceId: string;
  /** 0-based page index inside the source PDF */
  sourcePageIndex: number;
  /** Base unrotated width in PDF points */
  baseWidth: number;
  /** Base unrotated height in PDF points */
  baseHeight: number;
  /** Native rotation of the source page (0, 90, 180, 270) */
  nativeRotation: number;
  /** Additional user rotation delta (0, 90, 180, 270) */
  rotationDelta: number;
  /** Optional normalized crop rectangle */
  crop?: CropRect;
  /** Cached data-URL thumbnail */
  thumbnailUrl?: string;
}

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  fontSize: number;
  color: string;
  opacity: number;
  rotation: number;
}

export interface HeaderFooterConfig {
  enabled: boolean;
  headerLeft: string;
  headerCenter: string;
  headerRight: string;
  footerLeft: string;
  footerCenter: string;
  footerRight: string;
  fontSize: number;
  color: string;
}

export interface DocumentMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
}

export interface EditorSnapshot {
  pages: ManagedPage[];
  annotations: PdfAnnotation[];
  watermark: WatermarkConfig;
  headerFooter: HeaderFooterConfig;
}

export interface SavedSignature {
  id: string;
  label: string;
  kind: 'signature' | 'initials';
  dataUrl: string;
  createdAt: string;
}

export interface RecentDocumentRecord {
  id: string;
  name: string;
  pageCount: number;
  sizeBytes: number;
  updatedAt: string;
  pdfBytes: Uint8Array;
}

export type RightPanelTab = 'thumbnails' | 'comments' | 'search' | 'properties' | null;
