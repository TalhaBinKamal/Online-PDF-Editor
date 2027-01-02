import { transformAnnotation } from './utils/annotationGeometry';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FilePlus2,
  FolderOpen,
  Italic,
  LayoutGrid,
  Maximize2,
  Minus,
  Moon,
  MousePointer,
  PanelLeft,
  Plus,
  Printer,
  Redo2,
  RotateCcw,
  Search,
  ShieldAlert,
  Sun,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from 'lucide-react';
import { BrandLogo } from './components/BrandLogo';
import {
  HeaderFooterModal,
  MergeFilesModal,
  MetadataModal,
  WatermarkModal,
} from './components/DecorationsModal';
import { HomeHub } from './components/HomeHub';
import { LeftToolsDrawer } from './components/LeftToolsDrawer';
import { OrganizePagesModal } from './components/OrganizePagesModal';
import { PdfPageCanvas } from './components/PdfPageCanvas';
import { RightPanels } from './components/RightPanels';
import { SignatureModal } from './components/SignatureModal';
import { searchKey } from './utils/bangla';
import type {
  CropRect,
  DocumentMetadata,
  EditorSnapshot,
  EditorTool,
  HeaderFooterConfig,
  ManagedPage,
  PdfAnnotation,
  PdfFontFamily,
  RecentDocumentRecord,
  RightPanelTab,
  SavedSignature,
  SearchMatch,
  WatermarkConfig,
} from './types/pdf';
import {
  convertImagesToPdfBytes,
  exportEditedPdfBytes,
  extractPageTextSpans,
  generateId,
  getEffectivePageDimensions,
  loadPdfSource,
  renderEditedPage,
  triggerBlobDownload,
  type LoadedPdfSource,
} from './utils/pdfEngine';
import {
  deleteRecentDocument,
  loadPreferredTheme,
  loadRecentDocuments,
  loadSavedSignatures,
  persistPreferredTheme,
  persistSavedSignatures,
  saveRecentDocument,
} from './utils/storage';

interface ToastItem {
  id: string;
  text: string;
  kind: 'success' | 'info' | 'error';
}

const NO_ANNOTATIONS: PdfAnnotation[] = [];
const NO_MATCHES: SearchMatch[] = [];

const SWATCH_COLORS = [
  '#141414',
  '#eb1000',
  '#0265dc',
  '#12805c',
  '#d87607',
  '#ffdf2b',
];

const TOOL_LABELS: Record<EditorTool, string> = {
  select: 'Select & Move',
  pan: 'Pan Hand',
  editText: 'Edit PDF Text',
  addText: 'Add Text Box',
  highlight: 'Highlight',
  underline: 'Underline',
  strikethrough: 'Strikethrough',
  draw: 'Freehand Pen',
  eraser: 'Eraser',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  arrow: 'Arrow',
  sticky: 'Sticky Note',
  stamp: 'Official Stamp',
  signature: 'E-Signature',
  image: 'Image',
  check: 'Checkmark (✓)',
  cross: 'Crossmark (✕)',
  dot: 'Dot',
  date: 'Date Stamp',
  formText: 'Form Text Field',
  formCheckbox: 'Form Checkbox',
  formDropdown: 'Form Dropdown',
  redact: 'Redact Area',
  crop: 'Crop Page',
};

export function App() {
  // Theme & Navigation view
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadPreferredTheme());
  const [viewMode, setViewMode] = useState<'home' | 'editor'>('home');
  const [openMenu, setOpenMenu] = useState<'file' | 'edit' | 'view' | 'pages' | null>(null);

  // Loaded PDF Sources & Managed Pages
  const [sources, setSources] = useState<Record<string, LoadedPdfSource>>({});
  const [pages, setPages] = useState<ManagedPage[]>([]);
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [fileName, setFileName] = useState('Untitled.pdf');
  const [isModified, setIsModified] = useState(false);
  const [metadata, setMetadata] = useState<DocumentMetadata>({
    title: '',
    author: '',
    subject: '',
    keywords: '',
  });

  // Watermark & Headers/Footers
  const [watermark, setWatermark] = useState<WatermarkConfig>({
    enabled: false,
    text: 'CONFIDENTIAL',
    fontSize: 54,
    color: '#d71000',
    opacity: 0.18,
    rotation: 45,
  });
  const [headerFooter, setHeaderFooter] = useState<HeaderFooterConfig>({
    enabled: false,
    headerLeft: '',
    headerCenter: '',
    headerRight: '',
    footerLeft: '',
    footerCenter: 'Page {{page}} of {{total}}',
    footerRight: '',
    fontSize: 9.5,
    color: '#555555',
  });

  // Undo / Redo Stacks
  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);

  // Workspace UI State
  const [activeTool, setActiveTool] = useState<EditorTool>('select');
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightPanelTab>('thumbnails');

  // Default Formatting State
  const [strokeColor, setStrokeColor] = useState('#141414');
  const [fillColor, setFillColor] = useState('transparent');
  const [fontSize, setFontSize] = useState(13);
  const [fontFamily, setFontFamily] = useState<PdfFontFamily>('Helvetica');
  const [fontWeight, setFontWeight] = useState<'normal' | 'bold'>('normal');
  const [fontStyle, setFontStyle] = useState<'normal' | 'italic'>('normal');
  const [textDecoration, setTextDecoration] = useState<'none' | 'underline'>('none');
  const [textAlign, setTextAlign] = useState<'left' | 'center' | 'right'>('left');
  const [strokeWidth, setStrokeWidth] = useState(2.4);
  const [opacity, setOpacity] = useState(1);
  const [stampLabel, setStampLabel] = useState('APPROVED');

  // Search State
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);

  // Modals State
  const [sigModalOpen, setSigModalOpen] = useState(false);
  const [organizeModalOpen, setOrganizeModalOpen] = useState(false);
  const [watermarkModalOpen, setWatermarkModalOpen] = useState(false);
  const [headerFooterModalOpen, setHeaderFooterModalOpen] = useState(false);
  const [metadataModalOpen, setMetadataModalOpen] = useState(false);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  // Recent Documents & Saved Signatures
  const [recentDocs, setRecentDocs] = useState<RecentDocumentRecord[]>([]);
  const [savedSignatures, setSavedSignatures] = useState<SavedSignature[]>(() =>
    loadSavedSignatures()
  );
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isExporting, setIsExporting] = useState(false);

  const stageViewportRef = useRef<HTMLDivElement | null>(null);
  const openPdfInputRef = useRef<HTMLInputElement | null>(null);
  const addImageInputRef = useRef<HTMLInputElement | null>(null);
  const imagesToPdfInputRef = useRef<HTMLInputElement | null>(null);
  const panStateRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  const pushToast = useCallback(
    (text: string, kind: 'success' | 'info' | 'error' = 'info') => {
      const id = generateId('toast');
      setToasts((prev) => [...prev, { id, text, kind }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3400);
    },
    []
  );

  // Apply theme attribute to root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    persistPreferredTheme(theme);
  }, [theme]);

  // Load recent docs on startup
  useEffect(() => {
    loadRecentDocuments().then(setRecentDocs);
  }, []);

  // Close top menus on outside click
  useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [openMenu]);

  // Handlers read the latest document from here, so they stay the same between key presses
  // and pages that did not change can skip rendering.
  const latest = useRef<EditorSnapshot>({ pages, annotations, watermark, headerFooter });
  useLayoutEffect(() => {
    latest.current = { pages, annotations, watermark, headerFooter };
  }, [pages, annotations, watermark, headerFooter]);

  // State updates are immutable, so a snapshot shares unchanged pages and annotations.
  const captureSnapshot = useCallback((): EditorSnapshot => latest.current, []);

  const liveEdit = useRef<string | null>(null);
  const recordHistoryBeforeChange = useCallback(() => {
    liveEdit.current = null;
    const snap = captureSnapshot();
    setUndoStack((prev) => [...prev.slice(-49), snap]);
    setRedoStack([]);
    setIsModified(true);
  }, [captureSnapshot]);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    liveEdit.current = null;
    setIsModified(true);
    const previous = undoStack[undoStack.length - 1];
    const current = captureSnapshot();
    setRedoStack((r) => [...r, current]);
    setUndoStack((u) => u.slice(0, -1));
    setCurrentPageIndex(i => Math.min(i, previous.pages.length - 1));
    setPages(previous.pages);
    setAnnotations(previous.annotations);
    setWatermark(previous.watermark);
    setHeaderFooter(previous.headerFooter);
    setSelectedAnnotationId(null);
  }, [undoStack, captureSnapshot]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    liveEdit.current = null;
    setIsModified(true);
    const next = redoStack[redoStack.length - 1];
    const current = captureSnapshot();
    setUndoStack((u) => [...u, current]);
    setRedoStack((r) => r.slice(0, -1));
    setCurrentPageIndex(i => Math.min(i, next.pages.length - 1));
    setPages(next.pages);
    setAnnotations(next.annotations);
    setWatermark(next.watermark);
    setHeaderFooter(next.headerFooter);
    setSelectedAnnotationId(null);
  }, [redoStack, captureSnapshot]);

  const annotationsByPage = useMemo(() => {
    const byPage = new Map<string, PdfAnnotation[]>();
    for (const ann of annotations) {
      const list = byPage.get(ann.pageId);
      if (list) list.push(ann);
      else byPage.set(ann.pageId, [ann]);
    }
    return byPage;
  }, [annotations]);

  // Full-text search across all pages when searchQuery changes
  useEffect(() => {
    const q = searchKey(searchQuery.trim());
    if (!q || pages.length === 0) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const spansByPage = await Promise.all(
        pages.map(p => extractPageTextSpans(p, sources, false).catch(() => []))
      );
      if (cancelled) return;
      const hits: SearchMatch[] = [];
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        const spans = spansByPage[i];
        const pageAnns = annotationsByPage.get(p.id) ?? [];
        const replaced = new Set(pageAnns.map(a => a.replacedSpanId));
        for (const sp of spans) {
          if (!replaced.has(sp.id) && searchKey(sp.str).includes(q)) {
            hits.push({
              id: generateId('hit'),
              pageId: p.id,
              pageNumber: i + 1,
              snippet: sp.str,
              x: sp.x,
              y: sp.y,
              width: sp.width,
              height: sp.height,
            });
          }
        }
        // Also search user-added text annotations
        for (const ann of pageAnns) {
          if (searchKey(ann.text || '').includes(q)) {
            hits.push({
              id: generateId('hit'),
              pageId: p.id,
              pageNumber: i + 1,
              snippet: ann.text || '',
              x: ann.x,
              y: ann.y,
              width: ann.width,
              height: ann.height,
            });
          }
        }
      }
      if (!cancelled) {
        setSearchMatches(hits);
        setActiveMatchIndex(0);
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      cancelled = true;
    };
  }, [searchQuery, pages, sources, annotationsByPage]);

  const visibleSearchMatches = useMemo(
    () => (searchQuery.trim() ? searchMatches : []),
    [searchQuery, searchMatches]
  );

  const matchesByPage = useMemo(() => {
    const byPage = new Map<string, SearchMatch[]>();
    for (const match of visibleSearchMatches) {
      const list = byPage.get(match.pageId);
      if (list) list.push(match);
      else byPage.set(match.pageId, [match]);
    }
    return byPage;
  }, [visibleSearchMatches]);

  const defaultStyle = useMemo(() => ({
    color: strokeColor, fillColor, fontSize, fontFamily, fontWeight, fontStyle,
    textDecoration, textAlign, strokeWidth, opacity, stampLabel,
  }), [
    strokeColor, fillColor, fontSize, fontFamily, fontWeight, fontStyle,
    textDecoration, textAlign, strokeWidth, opacity, stampLabel,
  ]);

  const jumpToPage = useCallback((pageIdx: number) => {
    const clamped = Math.max(0, Math.min(pages.length - 1, pageIdx));
    setCurrentPageIndex(clamped);
    const el = document.getElementById(`pdf-page-container-${clamped + 1}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [pages.length]);

  const openDocumentFromBytes = useCallback(
    async (
      rawBytes: Uint8Array,
      docName: string,
      options?: { initialTool?: EditorTool; saveToRecent?: boolean }
    ) => {
      try {
        const loaded = await loadPdfSource(rawBytes);
        setSources({ [loaded.source.sourceId]: loaded.source });
        setPages(loaded.pages);
        setAnnotations([]);
        setUndoStack([]);
        setRedoStack([]);
        setMetadata({
          title: loaded.metadata.title || docName.replace(/\.pdf$/i, ''),
          author: loaded.metadata.author || '',
          subject: loaded.metadata.subject || '',
          keywords: loaded.metadata.keywords || '',
        });
        setFileName(docName.endsWith('.pdf') ? docName : `${docName}.pdf`);
        setCurrentPageIndex(0);
        setSelectedAnnotationId(null);
        setIsModified(false);
        setActiveTool(options?.initialTool || 'select');
        setViewMode('editor');

        if (options?.saveToRecent !== false) {
          const rec: RecentDocumentRecord = {
            id: docName.toLowerCase().replace(/[^a-z0-9]/g, '_'),
            name: docName.endsWith('.pdf') ? docName : `${docName}.pdf`,
            pageCount: loaded.pages.length,
            sizeBytes: rawBytes.byteLength,
            updatedAt: new Date().toISOString(),
            pdfBytes: loaded.source.bytes,
          };
          await saveRecentDocument(rec);
          const list = await loadRecentDocuments();
          setRecentDocs(list);
        }
      } catch (err) {
        pushToast(
          err instanceof Error ? `Failed to open PDF: ${err.message}` : 'Failed to open PDF file',
          'error'
        );
      }
    },
    [pushToast]
  );

  const handleUploadFiles = useCallback(
    async (files: File[], initialTool?: EditorTool) => {
      if (files.length === 0) return;
      try {
        const pdfFiles = files.filter(
          (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
        );
        const imgFiles = files.filter((f) => f.type.startsWith('image/'));

        if (pdfFiles.length === 1 && imgFiles.length === 0) {
          const buf = await pdfFiles[0].arrayBuffer();
          await openDocumentFromBytes(new Uint8Array(buf), pdfFiles[0].name, { initialTool });
          pushToast(`Opened "${pdfFiles[0].name}"`, 'success');
          return;
        }

        // Multiple files or image files: combine them seamlessly!
        const nextSources: Record<string, LoadedPdfSource> = {};
        const combinedPages: ManagedPage[] = [];

        for (const f of files) {
          if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
            const buf = await f.arrayBuffer();
            const loaded = await loadPdfSource(new Uint8Array(buf));
            nextSources[loaded.source.sourceId] = loaded.source;
            combinedPages.push(...loaded.pages);
          } else if (f.type.startsWith('image/')) {
            const imgPdfBytes = await convertImagesToPdfBytes([f]);
            const loaded = await loadPdfSource(imgPdfBytes);
            nextSources[loaded.source.sourceId] = loaded.source;
            combinedPages.push(...loaded.pages);
          }
        }

        if (combinedPages.length > 0) {
          setSources(nextSources);
          setPages(combinedPages);
          setAnnotations([]);
          setUndoStack([]);
          setRedoStack([]);
          const mergedName =
            files.length === 1
              ? `${files[0].name.replace(/\.[^.]+$/, '')}.pdf`
              : `Combined-${files.length}-Files.pdf`;
          setFileName(mergedName);
          setMetadata({ title: mergedName.replace(/\.pdf$/i, ''), author: '', subject: '', keywords: '' });
          setCurrentPageIndex(0);
          setActiveTool(initialTool || 'select');
          setViewMode('editor');
          pushToast(`Combined ${files.length} file(s) (${combinedPages.length} pages)`, 'success');
        }
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Unable to process uploaded files',
          'error'
        );
      }
    },
    [openDocumentFromBytes, pushToast]
  );

  const handleOpenSamplePdf = useCallback(
    async (initialTool?: EditorTool) => {
      const { createSampleAgreementPdfBytes } = await import('./utils/samplePdf');
      const bytes = await createSampleAgreementPdfBytes();
      await openDocumentFromBytes(bytes, 'Master-Services-Agreement-2026.pdf', {
        initialTool: initialTool || 'select',
      });
      pushToast('Loaded interactive 2-page Sample Agreement PDF', 'info');
    },
    [openDocumentFromBytes, pushToast]
  );

  const handleCreateBlankPdf = useCallback(async () => {
    const { createBlankPdfBytes } = await import('./utils/samplePdf');
    const bytes = await createBlankPdfBytes(1);
    await openDocumentFromBytes(bytes, 'Untitled-Document.pdf', {
      initialTool: 'addText',
      saveToRecent: false,
    });
    pushToast('Created blank US Letter PDF', 'info');
  }, [openDocumentFromBytes, pushToast]);

  // Append / merge additional PDFs into currently open document
  const handleAppendPdfFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      recordHistoryBeforeChange();
      const addedSources: Record<string, LoadedPdfSource> = {};
      const addedPages: ManagedPage[] = [];
      for (const f of files) {
        const buf = await f.arrayBuffer();
        const loaded = await loadPdfSource(new Uint8Array(buf));
        addedSources[loaded.source.sourceId] = loaded.source;
        addedPages.push(...loaded.pages);
      }
      setSources((prev) => ({ ...prev, ...addedSources }));
      setPages((prev) => [...prev, ...addedPages]);
      pushToast(`Merged ${addedPages.length} page(s) into document`, 'success');
    },
    [recordHistoryBeforeChange, pushToast]
  );

  // Selected annotation object
  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedAnnotationId) || null,
    [annotations, selectedAnnotationId]
  );

  // Add, update, duplicate, delete annotations
  const handleAddAnnotation = useCallback(
    (ann: PdfAnnotation, switchToSelect = true) => {
      recordHistoryBeforeChange();
      if (ann.isExistingEdit) liveEdit.current = ann.id;
      setAnnotations((prev) => [...prev, ann]);
      setSelectedAnnotationId(ann.id);
      if (switchToSelect) {
        setActiveTool('select');
      }
    },
    [recordHistoryBeforeChange]
  );

  const handleUpdateAnnotation = useCallback(
    (id: string, patch: Partial<PdfAnnotation>, commitHistory = false) => {
      // Capture the state before a gesture's first change, never on blur or pointer-up.
      if (!Object.keys(patch).length) {
        if (liveEdit.current === id) liveEdit.current = null;
        return;
      }
      if (commitHistory || liveEdit.current !== id) recordHistoryBeforeChange();
      liveEdit.current = commitHistory ? null : id;
      setAnnotations(prev => prev.map(a => a.id === id ? { ...a, ...patch } : a));
    },
    [recordHistoryBeforeChange]
  );

  const handleDuplicateAnnotation = useCallback(
    (id: string) => {
      const target = latest.current.annotations.find((a) => a.id === id);
      if (!target) return;
      recordHistoryBeforeChange();
      const copy: PdfAnnotation = {
        ...target,
        id: generateId('ann'),
        ...transformAnnotation(target, {
          x: Math.max(0, Math.min(1 - target.width, target.x + 0.025)),
          y: Math.max(0, Math.min(1 - target.height, target.y + 0.025)),
          width: target.width,
          height: target.height,
        }),
        isExistingEdit: undefined,
        replacedSpanId: undefined,
        sourceText: undefined,
        baselineX: undefined,
        baselineY: undefined,
        maskColor: undefined,
      };
      setAnnotations((prev) => [...prev, copy]);
      setSelectedAnnotationId(copy.id);
    },
    [recordHistoryBeforeChange]
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      recordHistoryBeforeChange();
      setAnnotations((prev) => prev.filter((a) => a.id !== id));
      setSelectedAnnotationId((selected) => (selected === id ? null : selected));
    },
    [recordHistoryBeforeChange]
  );

  const handleApplyAllRedactions = useCallback(() => {
    const unapplied = annotations.filter((a) => a.kind === 'redact' && !a.redactionApplied);
    if (unapplied.length === 0) return;
    recordHistoryBeforeChange();
    setAnnotations((prev) =>
      prev.map((a) => (a.kind === 'redact' ? { ...a, redactionApplied: true } : a))
    );
    pushToast(`Marked ${unapplied.length} redaction(s). Export will flatten affected pages.`, 'success');
  }, [annotations, recordHistoryBeforeChange, pushToast]);

  // Page manipulation actions
  const handleRotatePages = useCallback(
    (pageIds: string[], delta: 90 | -90) => {
      recordHistoryBeforeChange();
      setPages((prev) =>
        prev.map((p) =>
          pageIds.includes(p.id)
            ? {
                ...p,
                rotationDelta: (((p.rotationDelta + delta) % 360) + 360) % 360,
              }
            : p
        )
      );
    },
    [recordHistoryBeforeChange]
  );

  const handleRotatePage = useCallback((id: string) => handleRotatePages([id], 90), [handleRotatePages]);

  const handleMovePage = useCallback(
    (pageId: string, direction: -1 | 1) => {
      const idx = pages.findIndex((p) => p.id === pageId);
      const target = idx + direction;
      if (idx < 0 || target < 0 || target >= pages.length) return;
      recordHistoryBeforeChange();
      setPages((prev) => {
        const next = [...prev];
        const [moved] = next.splice(idx, 1);
        next.splice(target, 0, moved);
        return next;
      });
    },
    [pages, recordHistoryBeforeChange]
  );

  const handleDuplicatePages = useCallback(
    (pageIds: string[]) => {
      const { pages, annotations } = latest.current;
      recordHistoryBeforeChange();
      const newAnnotations: PdfAnnotation[] = [];
      const result: ManagedPage[] = [];
      for (const page of pages) {
        result.push(page);
        if (!pageIds.includes(page.id)) continue;
        const pageId = generateId('page');
        result.push({ ...page, id: pageId });
        for (const ann of annotations) {
          if (ann.pageId !== page.id) continue;
          const replacedSpanId = ann.replacedSpanId?.replace(page.id + '_span_', pageId + '_span_');
          newAnnotations.push({ ...ann, id: generateId('ann'), pageId, replacedSpanId });
        }
      }
      setPages(result);
      if (newAnnotations.length > 0) {
        setAnnotations((prev) => [...prev, ...newAnnotations]);
      }
      pushToast(`Duplicated ${pageIds.length} page(s)`, 'info');
    },
    [recordHistoryBeforeChange, pushToast]
  );

  const handleDeletePages = useCallback(
    (pageIds: string[]) => {
      if (pageIds.length >= pages.length) {
        pushToast('Document must retain at least one page', 'error');
        return;
      }
      recordHistoryBeforeChange();
      setPages((prev) => prev.filter((p) => !pageIds.includes(p.id)));
      setAnnotations((prev) => prev.filter((a) => !pageIds.includes(a.pageId)));
      setCurrentPageIndex((idx) => Math.max(0, Math.min(idx, pages.length - pageIds.length - 1)));
      pushToast(`Deleted ${pageIds.length} page(s)`, 'info');
    },
    [pages.length, recordHistoryBeforeChange, pushToast]
  );

  const handleDuplicatePage = useCallback((id: string) => handleDuplicatePages([id]), [handleDuplicatePages]);
  const handleDeletePage = useCallback((id: string) => handleDeletePages([id]), [handleDeletePages]);

  const handleInsertBlankPage = useCallback(
    (afterIndex: number) => {
      recordHistoryBeforeChange();
      const blankPage: ManagedPage = {
        id: generateId('page'),
        sourceId: 'blank',
        sourcePageIndex: 0,
        baseWidth: 612,
        baseHeight: 792,
        nativeRotation: 0,
        rotationDelta: 0,
      };
      setPages((prev) => {
        const next = [...prev];
        next.splice(Math.max(0, afterIndex + 1), 0, blankPage);
        return next;
      });
      pushToast('Inserted blank page', 'info');
    },
    [recordHistoryBeforeChange, pushToast]
  );

  const handleApplyCrop = useCallback(
    (pageId: string, crop: CropRect) => {
      recordHistoryBeforeChange();
      setPages((prev) =>
        prev.map((p) => (p.id === pageId ? { ...p, crop } : p))
      );
      setActiveTool('select');
      pushToast('Cropped page', 'success');
    },
    [recordHistoryBeforeChange, pushToast]
  );

  const handleResetCrop = useCallback(() => {
    const cur = pages[currentPageIndex];
    if (!cur?.crop) return;
    recordHistoryBeforeChange();
    setPages((prev) =>
      prev.map((p) => (p.id === cur.id ? { ...p, crop: undefined } : p))
    );
    pushToast('Restored full page dimensions', 'info');
  }, [pages, currentPageIndex, recordHistoryBeforeChange, pushToast]);

  // Place Signature or Uploaded Image on Current Page
  const handlePlaceSignature = useCallback(
    (dataUrl: string, saveRecord?: SavedSignature) => {
      if (saveRecord) {
        setSavedSignatures((prev) => {
          const next = [saveRecord, ...prev.slice(0, 9)];
          persistSavedSignatures(next);
          return next;
        });
      }
      const targetPage = pages[currentPageIndex] || pages[0];
      if (!targetPage) return;

      handleAddAnnotation(
        {
          id: generateId('ann'),
          pageId: targetPage.id,
          kind: 'signature',
          x: 0.54,
          y: 0.62,
          width: 0.28,
          height: 0.085,
          color: '#000000',
          opacity: 1,
          dataUrl,
        },
        true
      );
      setSigModalOpen(false);
      pushToast('Placed signature — drag or resize to position', 'success');
    },
    [pages, currentPageIndex, handleAddAnnotation, pushToast]
  );

  const handleAddImageFile = useCallback(
    (file: File) => {
      const targetPage = pages[currentPageIndex] || pages[0];
      if (!targetPage) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        handleAddAnnotation(
          {
            id: generateId('ann'),
            pageId: targetPage.id,
            kind: 'image',
            x: 0.25,
            y: 0.25,
            width: 0.34,
            height: 0.24,
            color: '#000000',
            opacity: 1,
            dataUrl,
          },
          true
        );
        pushToast(`Inserted image "${file.name}"`, 'success');
      };
      reader.readAsDataURL(file);
    },
    [pages, currentPageIndex, handleAddAnnotation, pushToast]
  );

  // Export & Download Full or Extracted PDF
  const handleDownloadPdf = useCallback(
    async (onlyPageIds?: string[], customName?: string) => {
      if (pages.length === 0) return;
      setIsExporting(true);
      try {
        const bytes = await exportEditedPdfBytes({
          pages,
          sources,
          annotations,
          watermark,
          headerFooter,
          metadata,
          onlyPageIds,
        });
        const outName =
          customName ||
          (fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`);
        triggerBlobDownload(bytes, outName);
        if (!onlyPageIds) {
          setIsModified(false);
        }
        pushToast(`Saved "${outName}" (${(bytes.byteLength / 1024).toFixed(1)} KB)`, 'success');
      } catch (err) {
        pushToast(
          err instanceof Error ? `Export failed: ${err.message}` : 'PDF export failed',
          'error'
        );
      } finally {
        setIsExporting(false);
      }
    },
    [pages, sources, annotations, watermark, headerFooter, metadata, fileName, pushToast]
  );

  // Print Compiled PDF
  const handlePrintPdf = useCallback(async () => {
    if (pages.length === 0) return;
    try {
      const bytes = await exportEditedPdfBytes({
        pages,
        sources,
        annotations,
        watermark,
        headerFooter,
        metadata,
      });
      const copy = new Uint8Array(bytes.length);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const printWin = window.open(url, '_blank');
      if (!printWin) {
        triggerBlobDownload(bytes, 'print.pdf');
        pushToast('Print window blocked. Open the downloaded PDF to print.', 'info');
      }
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      pushToast('Could not prepare the PDF for printing', 'error');
    }
  }, [pages, sources, annotations, watermark, headerFooter, metadata, pushToast]);

  // Export Current Page as High-Res PNG
  const handleExportCurrentPagePng = useCallback(async () => {
    const cur = pages[currentPageIndex];
    if (!cur) return;
    try {
      const canvas = await renderEditedPage(
        { pages, sources, annotations, watermark, headerFooter, metadata }, currentPageIndex
      );
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG encoding failed');
      triggerBlobDownload(new Uint8Array(await blob.arrayBuffer()),
        `${fileName.replace(/\.pdf$/i, '')}-page-${currentPageIndex + 1}.png`, 'image/png');
      pushToast(`Exported Page ${currentPageIndex + 1} as PNG`, 'success');
    } catch {
      pushToast('Could not export this page as PNG', 'error');
    }
  }, [pages, currentPageIndex, sources, annotations, watermark, headerFooter, metadata, fileName, pushToast]);

  // Export Document Plain Text (.txt)
  const handleExportPlainText = useCallback(async () => {
    const replacedIds = new Set(
      annotations.map((a) => a.replacedSpanId).filter((v): v is string => Boolean(v))
    );
    const chunks: string[] = [];
    for (let i = 0; i < pages.length; i++) {
      if (annotations.some(a => a.pageId === pages[i].id && a.kind === 'redact')) {
        chunks.push(`--- Page ${i + 1} omitted due to redactions ---`);
        continue;
      }
      const spans = await extractPageTextSpans(pages[i], sources, false);
      const pageText = spans
        .filter((s) => !replacedIds.has(s.id))
        .map((s) => s.str)
        .join(' ');
      const addedText = annotations
        .filter((a) => a.pageId === pages[i].id && a.text)
        .map((a) => a.text)
        .join('\n');
      chunks.push(`--- Page ${i + 1} ---\n${pageText}\n${addedText}`.trim());
    }
    const encoded = new TextEncoder().encode(chunks.join('\n\n'));
    triggerBlobDownload(
      encoded,
      `${fileName.replace(/\.pdf$/i, '')}-extracted.txt`,
      'text/plain;charset=utf-8'
    );
    pushToast('Exported document text (.txt)', 'success');
  }, [pages, sources, annotations, fileName, pushToast]);

  // Fit Page Width Helper
  const handleFitWidth = useCallback(() => {
    const vp = stageViewportRef.current;
    const cur = pages[currentPageIndex] || pages[0];
    if (!vp || !cur) return;
    const dims = getEffectivePageDimensions(cur);
    const available = Math.max(200, vp.clientWidth - 96);
    const targetZoom = Math.max(0.25, Math.min(4, Math.round((available / dims.width) * 100) / 100));
    setZoom(targetZoom);
  }, [pages, currentPageIndex]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (isInput) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (isInput) return;
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (viewMode === 'editor' && pages.length > 0) {
          e.preventDefault();
          handleDownloadPdf();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (viewMode === 'editor' && pages.length > 0) {
          e.preventDefault();
          setSearchOpen(true);
          setRightTab('search');
        }
        return;
      }

      if (isInput) return;

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnotationId) {
        e.preventDefault();
        handleDeleteAnnotation(selectedAnnotationId);
      } else if (e.key === 'Escape') {
        setSelectedAnnotationId(null);
        setActiveTool('select');
      } else if (e.key.toLowerCase() === 'v') {
        setActiveTool('select');
      } else if (e.key.toLowerCase() === 'h') {
        setActiveTool('pan');
      } else if (e.key.toLowerCase() === 't') {
        setActiveTool('addText');
      } else if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey) {
        setZoom((z) => Math.min(4, Math.round((z + 0.15) * 100) / 100));
      } else if (e.key === '-' && !e.ctrlKey && !e.metaKey) {
        setZoom((z) => Math.max(0.25, Math.round((z - 0.15) * 100) / 100));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    handleDownloadPdf,
    handleDeleteAnnotation,
    selectedAnnotationId,
    viewMode,
    pages.length,
  ]);

  // Helper to apply formatting changes both to default style AND currently selected annotation
  const applyStyleChange = (patch: Partial<PdfAnnotation>) => {
    if (patch.color !== undefined) setStrokeColor(patch.color);
    if (patch.fillColor !== undefined) setFillColor(patch.fillColor);
    if (patch.fontSize !== undefined) setFontSize(patch.fontSize);
    if (patch.fontFamily !== undefined) setFontFamily(patch.fontFamily);
    if (patch.fontWeight !== undefined) setFontWeight(patch.fontWeight);
    if (patch.fontStyle !== undefined) setFontStyle(patch.fontStyle);
    if (patch.textDecoration !== undefined) setTextDecoration(patch.textDecoration);
    if (patch.textAlign !== undefined) setTextAlign(patch.textAlign);
    if (patch.strokeWidth !== undefined) setStrokeWidth(patch.strokeWidth);
    if (patch.opacity !== undefined) setOpacity(patch.opacity);

    if (selectedAnnotation) {
      const cleanPatch =
        selectedAnnotation.isExistingEdit && patch.fillColor !== undefined
          ? { ...patch, fillColor: 'transparent' }
          : patch;
      handleUpdateAnnotation(selectedAnnotation.id, cleanPatch, true);
    }
  };

  const effectiveColor = selectedAnnotation?.color || strokeColor;
  const effectiveFill = selectedAnnotation?.fillColor || fillColor;
  const effectiveFontSize = selectedAnnotation?.fontSize || fontSize;
  const effectiveFontFamily = selectedAnnotation?.fontFamily || fontFamily;
  const effectiveBold = (selectedAnnotation?.fontWeight || fontWeight) === 'bold';
  const effectiveItalic = (selectedAnnotation?.fontStyle || fontStyle) === 'italic';
  const effectiveUnderline = (selectedAnnotation?.textDecoration || textDecoration) === 'underline';
  const effectiveAlign = selectedAnnotation?.textAlign || textAlign;
  const effectiveStrokeW = selectedAnnotation?.strokeWidth || strokeWidth;
  const effectiveOpacity = selectedAnnotation?.opacity ?? opacity;

  const showTextControls =
    activeTool === 'editText' ||
    activeTool === 'addText' ||
    selectedAnnotation?.kind === 'text';

  const hasUnappliedRedactions = annotations.some(
    (a) => a.kind === 'redact' && !a.redactionApplied
  );

  const activeSearchMatch = visibleSearchMatches[activeMatchIndex] || null;

  return (
    <div className="app-shell">
      {/* Hidden Global File Inputs */}
      <input
        ref={openPdfInputRef}
        type="file"
        accept="application/pdf,image/png,image/jpeg,image/webp"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const list = Array.from(e.target.files || []);
          if (list.length > 0) handleUploadFiles(list);
          e.currentTarget.value = '';
        }}
      />
      <input
        ref={addImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleAddImageFile(f);
          e.currentTarget.value = '';
        }}
      />
      <input
        ref={imagesToPdfInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const list = Array.from(e.target.files || []);
          if (list.length > 0) handleUploadFiles(list);
          e.currentTarget.value = '';
        }}
      />

      {/* =======================================================
          GLOBAL TOP HEADER (APP BAR)
         ======================================================= */}
      <header className="global-topbar">
        <div className="topbar-left">
          <button
            id="btn-brand-home"
            type="button"
            className="brand-lockup"
            onClick={() => setViewMode('home')}
          >
            <BrandLogo />
            <span className="brand-name">Potro</span>
            <span className="brand-sub">PDF Editor</span>
          </button>

          <nav className="nav-tabs" aria-label="Main sections">
            <button
              id="nav-tab-home"
              type="button"
              className={`nav-tab ${viewMode === 'home' ? 'active' : ''}`}
              onClick={() => setViewMode('home')}
            >
              Home
            </button>
            {pages.length > 0 && (
              <button
                id="nav-tab-document"
                type="button"
                className={`nav-tab ${viewMode === 'editor' ? 'active' : ''}`}
                onClick={() => setViewMode('editor')}
              >
                Document
              </button>
            )}
          </nav>

          {/* Desktop/Web Menubar */}
          <div className="menubar-group" onClick={(e) => e.stopPropagation()}>
            {/* FILE MENU */}
            <div className="menu-anchor">
              <button
                id="menu-btn-file"
                type="button"
                className={`menu-trigger ${openMenu === 'file' ? 'open' : ''}`}
                onClick={() => setOpenMenu(openMenu === 'file' ? null : 'file')}
              >
                File <ChevronDown size={12} />
              </button>
              {openMenu === 'file' && (
                <div className="dropdown-popover">
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      openPdfInputRef.current?.click();
                    }}
                  >
                    <span className="dropdown-item-left">
                      <FolderOpen size={14} /> Open PDF or Image...
                    </span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      handleCreateBlankPdf();
                    }}
                  >
                    <span className="dropdown-item-left">
                      <FilePlus2 size={14} /> Create Blank PDF
                    </span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      handleOpenSamplePdf();
                    }}
                  >
                    <span className="dropdown-item-left">Open Sample Agreement</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setMergeModalOpen(true);
                    }}
                  >
                    <span className="dropdown-item-left">Combine / Merge Files...</span>
                  </button>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      setMetadataModalOpen(true);
                    }}
                  >
                    <span className="dropdown-item-left">Document Properties...</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      handlePrintPdf();
                    }}
                  >
                    <span className="dropdown-item-left">
                      <Printer size={14} /> Print...
                    </span>
                    <span className="dropdown-shortcut">Ctrl+P</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      handleDownloadPdf();
                    }}
                  >
                    <span className="dropdown-item-left">
                      <Download size={14} /> Download Edited PDF
                    </span>
                    <span className="dropdown-shortcut">Ctrl+S</span>
                  </button>
                </div>
              )}
            </div>

            {/* EDIT MENU */}
            <div className="menu-anchor">
              <button
                id="menu-btn-edit"
                type="button"
                className={`menu-trigger ${openMenu === 'edit' ? 'open' : ''}`}
                onClick={() => setOpenMenu(openMenu === 'edit' ? null : 'edit')}
              >
                Edit <ChevronDown size={12} />
              </button>
              {openMenu === 'edit' && (
                <div className="dropdown-popover">
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={undoStack.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      handleUndo();
                    }}
                  >
                    <span className="dropdown-item-left">
                      <Undo2 size={14} /> Undo
                    </span>
                    <span className="dropdown-shortcut">Ctrl+Z</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={redoStack.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      handleRedo();
                    }}
                  >
                    <span className="dropdown-item-left">
                      <Redo2 size={14} /> Redo
                    </span>
                    <span className="dropdown-shortcut">Ctrl+Y</span>
                  </button>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      setViewMode('editor');
                      setActiveTool('editText');
                    }}
                  >
                    <span className="dropdown-item-left">Edit Existing PDF Text</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      setViewMode('editor');
                      setSigModalOpen(true);
                    }}
                  >
                    <span className="dropdown-item-left">Add E-Signature / Initials...</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={!selectedAnnotationId}
                    onClick={() => {
                      setOpenMenu(null);
                      if (selectedAnnotationId) handleDeleteAnnotation(selectedAnnotationId);
                    }}
                  >
                    <span className="dropdown-item-left">Delete Selected Element</span>
                    <span className="dropdown-shortcut">Del</span>
                  </button>
                </div>
              )}
            </div>

            {/* VIEW MENU */}
            <div className="menu-anchor">
              <button
                id="menu-btn-view"
                type="button"
                className={`menu-trigger ${openMenu === 'view' ? 'open' : ''}`}
                onClick={() => setOpenMenu(openMenu === 'view' ? null : 'view')}
              >
                View <ChevronDown size={12} />
              </button>
              {openMenu === 'view' && (
                <div className="dropdown-popover">
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setLeftDrawerOpen((v) => !v);
                    }}
                  >
                    <span className="dropdown-item-left">
                      {leftDrawerOpen ? 'Hide' : 'Show'} All Tools Panel
                    </span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setRightTab(rightTab === 'thumbnails' ? null : 'thumbnails');
                    }}
                  >
                    <span className="dropdown-item-left">Toggle Page Thumbnails</span>
                  </button>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setZoom((z) => Math.min(4, Math.round((z + 0.25) * 100) / 100));
                    }}
                  >
                    <span className="dropdown-item-left">Zoom In</span>
                    <span className="dropdown-shortcut">+</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setZoom((z) => Math.max(0.25, Math.round((z - 0.25) * 100) / 100));
                    }}
                  >
                    <span className="dropdown-item-left">Zoom Out</span>
                    <span className="dropdown-shortcut">-</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      handleFitWidth();
                    }}
                  >
                    <span className="dropdown-item-left">Fit to Width</span>
                  </button>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setTheme((t) => (t === 'light' ? 'dark' : 'light'));
                    }}
                  >
                    <span className="dropdown-item-left">
                      Switch to {theme === 'light' ? 'Dark' : 'Light'} Theme
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* PAGES MENU */}
            <div className="menu-anchor">
              <button
                id="menu-btn-pages"
                type="button"
                className={`menu-trigger ${openMenu === 'pages' ? 'open' : ''}`}
                onClick={() => setOpenMenu(openMenu === 'pages' ? null : 'pages')}
              >
                Pages <ChevronDown size={12} />
              </button>
              {openMenu === 'pages' && (
                <div className="dropdown-popover">
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      setOrganizeModalOpen(true);
                    }}
                  >
                    <span className="dropdown-item-left">Organize &amp; Split Pages...</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      if (pages[currentPageIndex]) {
                        handleRotatePages([pages[currentPageIndex].id], 90);
                      }
                    }}
                  >
                    <span className="dropdown-item-left">Rotate Current Page 90°</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      handleInsertBlankPage(currentPageIndex);
                    }}
                  >
                    <span className="dropdown-item-left">Insert Blank Page</span>
                  </button>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      setWatermarkModalOpen(true);
                    }}
                  >
                    <span className="dropdown-item-left">Watermark...</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    disabled={pages.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      setHeaderFooterModalOpen(true);
                    }}
                  >
                    <span className="dropdown-item-left">Headers, Footers &amp; Page #...</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Center Document Title when a PDF is loaded */}
        {pages.length > 0 && (
          <div className="topbar-center">
            <div className="doc-title-pill" title="Click to rename PDF">
              <span
                className={`doc-saved-dot ${isModified ? 'unsaved' : ''}`}
                title={isModified ? 'Unsaved edits' : 'Ready'}
              />
              <input
                id="doc-filename-input"
                type="text"
                className="doc-title-input"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                aria-label="Document filename"
              />
            </div>
          </div>
        )}

        {/* Right Actions: Search, Undo/Redo, Print, Theme, Download PDF */}
        <div className="topbar-right">
          {viewMode === 'editor' && pages.length > 0 && (
            <>
              {searchOpen ? (
                <div className="search-bar-inline">
                  <Search size={13} style={{ color: 'var(--text-muted)' }} />
                  <input
                    id="topbar-search-input"
                    autoFocus
                    type="text"
                    placeholder="Find in PDF..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  {searchQuery && (
                    <span className="search-count-tag">
                      {visibleSearchMatches.length > 0
                        ? `${activeMatchIndex + 1}/${visibleSearchMatches.length}`
                        : '0/0'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    disabled={visibleSearchMatches.length === 0}
                    onClick={() => {
                      const prevIdx =
                        (activeMatchIndex - 1 + visibleSearchMatches.length) %
                        visibleSearchMatches.length;
                      setActiveMatchIndex(prevIdx);
                      jumpToPage(visibleSearchMatches[prevIdx].pageNumber - 1);
                    }}
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    disabled={visibleSearchMatches.length === 0}
                    onClick={() => {
                      const nextIdx = (activeMatchIndex + 1) % visibleSearchMatches.length;
                      setActiveMatchIndex(nextIdx);
                      jumpToPage(visibleSearchMatches[nextIdx].pageNumber - 1);
                    }}
                  >
                    <ChevronDown size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={() => {
                      setSearchOpen(false);
                      setSearchQuery('');
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              ) : (
                <button
                  id="btn-topbar-search"
                  type="button"
                  className="icon-btn"
                  title="Search in PDF (Ctrl+F)"
                  onClick={() => setSearchOpen(true)}
                >
                  <Search size={16} />
                </button>
              )}

              <button
                id="btn-topbar-undo"
                type="button"
                className="icon-btn"
                disabled={undoStack.length === 0}
                title="Undo (Ctrl+Z)"
                onClick={handleUndo}
              >
                <Undo2 size={16} />
              </button>
              <button
                id="btn-topbar-redo"
                type="button"
                className="icon-btn"
                disabled={redoStack.length === 0}
                title="Redo (Ctrl+Y)"
                onClick={handleRedo}
              >
                <Redo2 size={16} />
              </button>

              <button
                id="btn-topbar-print"
                type="button"
                className="icon-btn"
                title="Print PDF (Ctrl+P)"
                onClick={handlePrintPdf}
              >
                <Printer size={16} />
              </button>

              <div className="topbar-divider" />
            </>
          )}

          <button
            id="btn-toggle-theme"
            type="button"
            className="icon-btn"
            title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
          </button>

          {pages.length > 0 ? (
            <button
              id="btn-download-pdf"
              type="button"
              className="btn btn-primary"
              disabled={isExporting}
              onClick={() => handleDownloadPdf()}
            >
              <Download size={15} />
              {isExporting ? 'Saving...' : 'Download PDF'}
            </button>
          ) : (
            <button
              id="btn-topbar-open-pdf"
              type="button"
              className="btn btn-primary"
              onClick={() => openPdfInputRef.current?.click()}
            >
              <FolderOpen size={15} />
              Open PDF
            </button>
          )}
        </div>
      </header>

      {/* =======================================================
          VIEW 1: HOME HUB
         ======================================================= */}
      {viewMode === 'home' && (
        <HomeHub
          recentDocs={recentDocs}
          hasActiveDoc={pages.length > 0}
          onUploadPdfFiles={handleUploadFiles}
          onOpenSamplePdf={handleOpenSamplePdf}
          onCreateBlankPdf={handleCreateBlankPdf}
          onOpenRecentDoc={(doc) =>
            openDocumentFromBytes(doc.pdfBytes, doc.name, { saveToRecent: false })
          }
          onDeleteRecentDoc={async (id) => {
            await deleteRecentDocument(id);
            setRecentDocs(await loadRecentDocuments());
          }}
          onLaunchMergeModal={() => setMergeModalOpen(true)}
          onLaunchImagesToPdf={() => imagesToPdfInputRef.current?.click()}
          onQuickActionSelect={async (action) => {
            if (pages.length === 0) {
              await handleOpenSamplePdf(action.tool);
            } else {
              setViewMode('editor');
              if (action.tool) setActiveTool(action.tool);
            }
            if (action.modal === 'organize') setOrganizeModalOpen(true);
            if (action.modal === 'watermark') setWatermarkModalOpen(true);
            if (action.modal === 'headerFooter') setHeaderFooterModalOpen(true);
            if (action.modal === 'signature') setSigModalOpen(true);
          }}
        />
      )}

      {/* =======================================================
          VIEW 2: DOCUMENT EDITOR WORKSPACE
         ======================================================= */}
      {viewMode === 'editor' && pages.length > 0 && (
        <>
          {/* Contextual Properties & Formatting Ribbon */}
          <div className="contextual-subbar">
            <div className="subbar-group">
              <button
                id="btn-toggle-all-tools"
                type="button"
                className={`btn ${leftDrawerOpen ? 'btn-secondary' : 'btn-ghost'}`}
                style={{ height: 28, padding: '0 10px' }}
                onClick={() => setLeftDrawerOpen((v) => !v)}
              >
                <PanelLeft size={14} /> All tools
              </button>

              <button
                type="button"
                id="btn-select-move"
                className={`btn ${activeTool === 'select' ? 'btn-primary' : 'btn-secondary'}`}
                aria-pressed={activeTool === 'select'}
                title="Select and move annotations (V)"
                onClick={() => setActiveTool('select')}
              >
                <MousePointer size={14} /> Select &amp; Move
              </button>
              {activeTool !== 'select' && (
                <span className="tool-active-badge">{TOOL_LABELS[activeTool]}</span>
              )}

              {activeTool === 'editText' && (
                <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Click dashed text to edit
                </span>
              )}
              {activeTool === 'crop' && (
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Drag a rectangle on any page to crop it
                </span>
              )}
            </div>

            {/* Dynamic Formatting Controls */}
            <div className="subbar-group">
              {showTextControls && (
                <>
                  <select
                    id="fmt-font-family"
                    className="spectrum-select"
                    value={effectiveFontFamily}
                    onChange={(e) =>
                      applyStyleChange({ fontFamily: e.target.value as PdfFontFamily })
                    }
                    aria-label="Font family"
                  >
                    <option value="Helvetica">Helvetica (Sans)</option>
                    <option value="Times">Times Roman (Serif)</option>
                    <option value="Courier">Courier (Mono)</option>
                  </select>

                  <input
                    id="fmt-font-size"
                    type="number"
                    min={3}
                    max={144}
                    step={0.5}
                    className="spectrum-number"
                    style={{ width: 60 }}
                    value={effectiveFontSize}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      if (!Number.isNaN(raw) && raw > 0) {
                        applyStyleChange({ fontSize: Math.max(1, Math.min(144, raw)) });
                      }
                    }}
                    onBlur={(e) => {
                      const raw = Number(e.target.value);
                      if (Number.isNaN(raw) || raw < 3) {
                        applyStyleChange({ fontSize: 3 });
                      }
                    }}
                    aria-label="Font size"
                  />

                  <button
                    id="fmt-btn-bold"
                    type="button"
                    className={`icon-btn ${effectiveBold ? 'active' : ''}`}
                    style={{ width: 28, height: 28 }}
                    title="Bold"
                    onClick={() =>
                      applyStyleChange({ fontWeight: effectiveBold ? 'normal' : 'bold' })
                    }
                  >
                    <Bold size={14} />
                  </button>
                  <button
                    id="fmt-btn-italic"
                    type="button"
                    className={`icon-btn ${effectiveItalic ? 'active' : ''}`}
                    style={{ width: 28, height: 28 }}
                    title="Italic"
                    onClick={() =>
                      applyStyleChange({ fontStyle: effectiveItalic ? 'normal' : 'italic' })
                    }
                  >
                    <Italic size={14} />
                  </button>
                  <button
                    id="fmt-btn-underline"
                    type="button"
                    className={`icon-btn ${effectiveUnderline ? 'active' : ''}`}
                    style={{ width: 28, height: 28 }}
                    title="Underline"
                    onClick={() =>
                      applyStyleChange({
                        textDecoration: effectiveUnderline ? 'none' : 'underline',
                      })
                    }
                  >
                    <UnderlineIcon size={14} />
                  </button>

                  <button
                    type="button"
                    className={`icon-btn ${effectiveAlign === 'left' ? 'active' : ''}`}
                    style={{ width: 28, height: 28 }}
                    onClick={() => applyStyleChange({ textAlign: 'left' })}
                    title="Align Left"
                  >
                    <AlignLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className={`icon-btn ${effectiveAlign === 'center' ? 'active' : ''}`}
                    style={{ width: 28, height: 28 }}
                    onClick={() => applyStyleChange({ textAlign: 'center' })}
                    title="Align Center"
                  >
                    <AlignCenter size={14} />
                  </button>
                  <button
                    type="button"
                    className={`icon-btn ${effectiveAlign === 'right' ? 'active' : ''}`}
                    style={{ width: 28, height: 28 }}
                    onClick={() => applyStyleChange({ textAlign: 'right' })}
                    title="Align Right"
                  >
                    <AlignRight size={14} />
                  </button>

                  {!selectedAnnotation?.isExistingEdit && activeTool !== 'editText' && (
                    <select
                      className="spectrum-select"
                      value={effectiveFill === '#ffffff' ? '#ffffff' : 'transparent'}
                      onChange={(e) => applyStyleChange({ fillColor: e.target.value })}
                      title="Text box background"
                    >
                      <option value="transparent">Transparent BG</option>
                      <option value="#ffffff">Whiteout Mask BG</option>
                    </select>
                  )}

                  <div className="topbar-divider" />
                </>
              )}

              {selectedAnnotation?.kind === 'draw' && (
                <button type="button" className="btn btn-secondary" onClick={() => {
                  setSelectedAnnotationId(null);
                  setActiveTool('draw');
                }}>
                  Draw again
                </button>
              )}
              {selectedAnnotation?.kind === 'shape' && (
                <>
                  <select className="spectrum-select" aria-label="Shape type"
                    value={selectedAnnotation.shapeKind}
                    onChange={e => {
                      const shapeKind = e.target.value as PdfAnnotation['shapeKind'];
                      const { x, y, width, height, startPoint, endPoint } = selectedAnnotation;
                      const wasLine =
                        selectedAnnotation.shapeKind === 'line' ||
                        selectedAnnotation.shapeKind === 'arrow';
                      const line = shapeKind === 'line' || shapeKind === 'arrow';
                      applyStyleChange({
                        shapeKind,
                        width: !line && wasLine && width < 0.0005 ? Math.min(0.025, 1 - x) : width,
                        height: !line && wasLine && height < 0.0005 ? Math.min(0.025, 1 - y) : height,
                        startPoint: line ? startPoint ?? { x, y } : undefined,
                        endPoint: line ? endPoint ?? { x: x + width, y: y + height } : undefined,
                      });
                    }}>
                    <option value="rect">Rectangle</option>
                    <option value="ellipse">Ellipse</option>
                    <option value="line">Line</option>
                    <option value="arrow">Arrow</option>
                  </select>
                  {(selectedAnnotation.shapeKind === 'rect' || selectedAnnotation.shapeKind === 'ellipse') && (
                    <>
                      <label className="range-inline">Fill
                        <input type="color" className="color-picker-native"
                          value={effectiveFill.startsWith('#') ? effectiveFill : '#ffffff'}
                          onChange={e => applyStyleChange({ fillColor: e.target.value })} />
                      </label>
                      <button type="button" className="btn btn-ghost"
                        onClick={() => applyStyleChange({ fillColor: 'transparent' })}>No fill</button>
                    </>
                  )}
                </>
              )}

              {/* Color Swatches */}
              <span className="subbar-label">Color:</span>
              <div className="color-swatch-row">
                {SWATCH_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`color-dot ${effectiveColor.toLowerCase() === c ? 'selected' : ''}`}
                    style={{ background: c }}
                    onClick={() => applyStyleChange({ color: c })}
                    aria-label={`Color ${c}`}
                  />
                ))}
                <input
                  type="color"
                  className="color-picker-native"
                  value={effectiveColor.startsWith('#') ? effectiveColor : '#141414'}
                  onChange={(e) => applyStyleChange({ color: e.target.value })}
                  title="Custom color"
                />
              </div>

              {/* Stroke width & Opacity for pen/shapes/markup lines */}
              {(activeTool === 'draw' ||
                activeTool === 'rect' ||
                activeTool === 'ellipse' ||
                activeTool === 'line' ||
                activeTool === 'arrow' ||
                activeTool === 'underline' ||
                activeTool === 'strikethrough' ||
                selectedAnnotation?.kind === 'draw' ||
                selectedAnnotation?.kind === 'shape' ||
                selectedAnnotation?.kind === 'underline' ||
                selectedAnnotation?.kind === 'strikethrough') && (
                <>
                  <div className="topbar-divider" />
                  <label className="range-inline">
                    Stroke
                    <input
                      type="range"
                      min={0.5}
                      max={24}
                      step={0.5}
                      value={effectiveStrokeW}
                      onChange={(e) =>
                        applyStyleChange({ strokeWidth: Number(e.target.value) })
                      }
                    />
                  </label>
                </>
              )}

              <label className="range-inline">
                Opacity
                <input
                  type="range"
                  min={5}
                  max={100}
                  value={Math.round(effectiveOpacity * 100)}
                  onChange={(e) =>
                    applyStyleChange({ opacity: Number(e.target.value) / 100 })
                  }
                />
              </label>

              {hasUnappliedRedactions && (
                <button
                  id="btn-apply-all-redactions"
                  type="button"
                  className="btn btn-crimson"
                  style={{ height: 28, fontSize: 12 }}
                  onClick={handleApplyAllRedactions}
                >
                  <ShieldAlert size={13} /> Apply Redactions
                </button>
              )}

              {pages[currentPageIndex]?.crop && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 28, fontSize: 12 }}
                  onClick={handleResetCrop}
                >
                  <RotateCcw size={13} /> Reset Crop
                </button>
              )}

              {selectedAnnotation && (
                <button
                  id="btn-subbar-delete-selected"
                  type="button"
                  className="btn btn-ghost"
                  style={{ height: 28, color: 'var(--danger)' }}
                  onClick={() => handleDeleteAnnotation(selectedAnnotation.id)}
                >
                  <Trash2 size={14} /> Delete
                </button>
              )}
            </div>
          </div>

          {/* 4-Zone Main Workspace */}
          <div className="editor-workspace">
            {/* Left "All Tools" Drawer + Floating Quick Pill */}
            <LeftToolsDrawer
              isOpen={leftDrawerOpen}
              activeTool={activeTool}
              activeStampLabel={stampLabel}
              onSelectTool={(t) => {
                setActiveTool(t);
                if (t !== 'select') setSelectedAnnotationId(null);
              }}
              onSelectStampLabel={setStampLabel}
              onCloseDrawer={() => setLeftDrawerOpen(false)}
              onOpenSignatureModal={() => setSigModalOpen(true)}
              onTriggerImageUpload={() => addImageInputRef.current?.click()}
              onOpenOrganizeModal={() => setOrganizeModalOpen(true)}
              onOpenWatermarkModal={() => setWatermarkModalOpen(true)}
              onOpenHeaderFooterModal={() => setHeaderFooterModalOpen(true)}
              onOpenMergeModal={() => setMergeModalOpen(true)}
            />

            {/* Center Multi-Page PDF Stage */}
            <div
              id="pdf-stage-viewport"
              ref={stageViewportRef}
              className={`pdf-stage-viewport ${
                activeTool === 'pan'
                  ? isPanning
                    ? 'cursor-grabbing'
                    : 'cursor-grab'
                  : ''
              }`}
              onPointerDown={(e) => {
                if (activeTool !== 'pan' || !stageViewportRef.current) return;
                setIsPanning(true);
                panStateRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  scrollLeft: stageViewportRef.current.scrollLeft,
                  scrollTop: stageViewportRef.current.scrollTop,
                };
              }}
              onPointerMove={(e) => {
                const pan = panStateRef.current;
                const vp = stageViewportRef.current;
                if (!pan || !vp) return;
                vp.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
                vp.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
              }}
              onPointerUp={() => {
                setIsPanning(false);
                panStateRef.current = null;
              }}
            >
              {pages.map((page, idx) => (
                <PdfPageCanvas
                  key={page.id}
                  page={page}
                  pageNumber={idx + 1}
                  totalPages={pages.length}
                  isCurrentPage={idx === currentPageIndex}
                  zoom={zoom}
                  sources={sources}
                  activeTool={activeTool}
                  annotations={annotationsByPage.get(page.id) ?? NO_ANNOTATIONS}
                  selectedAnnotationId={
                    selectedAnnotation?.pageId === page.id ? selectedAnnotationId : null
                  }
                  searchMatches={matchesByPage.get(page.id) ?? NO_MATCHES}
                  activeSearchMatchId={
                    activeSearchMatch?.pageId === page.id ? activeSearchMatch.id : null
                  }
                  watermark={watermark}
                  headerFooter={headerFooter}
                  defaultStyle={defaultStyle}
                  onActivatePage={setCurrentPageIndex}
                  onSelectAnnotation={setSelectedAnnotationId}
                  onAddAnnotation={handleAddAnnotation}
                  onUpdateAnnotation={handleUpdateAnnotation}
                  onDuplicateAnnotation={handleDuplicateAnnotation}
                  onDeleteAnnotation={handleDeleteAnnotation}
                  onApplyCrop={handleApplyCrop}
                />
              ))}
            </div>

            {/* Floating Bottom-Center Zoom & Page Navigation HUD */}
            <div id="floating-zoom-hud" className="floating-zoom-hud">
              <button
                id="hud-prev-page"
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                disabled={currentPageIndex <= 0}
                onClick={() => jumpToPage(currentPageIndex - 1)}
                title="Previous Page"
              >
                <ChevronLeft size={15} />
              </button>

              <span style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <input
                  id="hud-page-input"
                  type="number"
                  min={1}
                  max={pages.length}
                  className="page-jump-input"
                  value={currentPageIndex + 1}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    if (!Number.isNaN(n)) jumpToPage(n - 1);
                  }}
                  aria-label="Current page number"
                />
                <span style={{ color: 'var(--text-muted)' }}>/ {pages.length}</span>
              </span>

              <button
                id="hud-next-page"
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                disabled={currentPageIndex >= pages.length - 1}
                onClick={() => jumpToPage(currentPageIndex + 1)}
                title="Next Page"
              >
                <ChevronRight size={15} />
              </button>

              <div className="topbar-divider" />

              <button
                id="hud-zoom-out"
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.15) * 100) / 100))}
                title="Zoom Out"
              >
                <Minus size={14} />
              </button>

              <select
                id="hud-zoom-select"
                className="zoom-select"
                value={String(Math.round(zoom * 100))}
                onChange={(e) => setZoom(Number(e.target.value) / 100)}
                aria-label="Zoom percentage"
              >
                {![25, 50, 75, 100, 115, 125, 150, 200, 300, 400].includes(
                  Math.round(zoom * 100)
                ) && (
                  <option value={String(Math.round(zoom * 100))}>
                    {Math.round(zoom * 100)}%
                  </option>
                )}
                <option value="25">25%</option>
                <option value="50">50%</option>
                <option value="75">75%</option>
                <option value="100">100%</option>
                <option value="115">115%</option>
                <option value="125">125%</option>
                <option value="150">150%</option>
                <option value="200">200%</option>
                <option value="300">300%</option>
                <option value="400">400%</option>
              </select>

              <button
                id="hud-zoom-in"
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.15) * 100) / 100))}
                title="Zoom In"
              >
                <Plus size={14} />
              </button>

              <button
                id="hud-fit-width"
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                onClick={handleFitWidth}
                title="Fit Page to Width"
              >
                <Maximize2 size={14} />
              </button>

              <div className="topbar-divider" />

              <button
                id="hud-organize-pages"
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                onClick={() => setOrganizeModalOpen(true)}
                title="Organize Pages"
              >
                <LayoutGrid size={14} />
              </button>
            </div>

            {/* Right Dockable Panel + Icon Rail */}
            <RightPanels
              activeTab={rightTab}
              onSelectTab={setRightTab}
              pages={pages}
              sources={sources}
              currentPageIndex={currentPageIndex}
              annotations={annotations}
              selectedAnnotationId={selectedAnnotationId}
              searchQuery={searchQuery}
              searchMatches={visibleSearchMatches}
              activeMatchIndex={activeMatchIndex}
              metadata={metadata}
              fileName={fileName}
              onJumpToPage={jumpToPage}
              onRotatePage={handleRotatePage}
              onDuplicatePage={handleDuplicatePage}
              onDeletePage={handleDeletePage}
              onInsertBlankAfter={handleInsertBlankPage}
              onSelectAnnotation={(ann, pageIdx) => {
                jumpToPage(pageIdx);
                setSelectedAnnotationId(ann.id);
              }}
              onUpdateAnnotationText={(id, text) => handleUpdateAnnotation(id, { text }, false)}
              onDeleteAnnotation={handleDeleteAnnotation}
              onSearchQueryChange={setSearchQuery}
              onJumpToSearchMatch={(matchIdx) => {
                setActiveMatchIndex(matchIdx);
                const hit = visibleSearchMatches[matchIdx];
                if (hit) jumpToPage(hit.pageNumber - 1);
              }}
              onOpenMetadataModal={() => setMetadataModalOpen(true)}
              onExportCurrentPagePng={handleExportCurrentPagePng}
              onExportPlainText={handleExportPlainText}
              onDownloadPdf={() => handleDownloadPdf()}
            />
          </div>
        </>
      )}

      {/* =======================================================
          MODALS (FILL & SIGN, ORGANIZE, WATERMARK, MERGE, INFO)
         ======================================================= */}
      <SignatureModal
        isOpen={sigModalOpen}
        savedSignatures={savedSignatures}
        onClose={() => setSigModalOpen(false)}
        onPlaceSignature={handlePlaceSignature}
        onDeleteSavedSignature={(id) => {
          setSavedSignatures((prev) => {
            const next = prev.filter((s) => s.id !== id);
            persistSavedSignatures(next);
            return next;
          });
        }}
      />

      <OrganizePagesModal
        isOpen={organizeModalOpen}
        pages={pages}
        sources={sources}
        onClose={() => setOrganizeModalOpen(false)}
        onRotatePages={handleRotatePages}
        onMovePage={handleMovePage}
        onDuplicatePages={handleDuplicatePages}
        onDeletePages={handleDeletePages}
        onInsertBlankPage={handleInsertBlankPage}
        onAppendPdfFiles={handleAppendPdfFiles}
        onExtractPagesAsPdf={(pageIds, label) => handleDownloadPdf(pageIds, label)}
      />

      <WatermarkModal
        isOpen={watermarkModalOpen}
        config={watermark}
        onClose={() => setWatermarkModalOpen(false)}
        onSave={(next) => {
          recordHistoryBeforeChange();
          setWatermark(next);
          pushToast(next.enabled ? `Applied "${next.text}" watermark` : 'Removed watermark', 'info');
        }}
      />

      <HeaderFooterModal
        isOpen={headerFooterModalOpen}
        config={headerFooter}
        onClose={() => setHeaderFooterModalOpen(false)}
        onSave={(next) => {
          recordHistoryBeforeChange();
          setHeaderFooter(next);
          pushToast(
            next.enabled ? 'Applied headers, footers & page numbers' : 'Removed headers & footers',
            'info'
          );
        }}
      />

      <MetadataModal
        isOpen={metadataModalOpen}
        metadata={metadata}
        onClose={() => setMetadataModalOpen(false)}
        onSave={(next) => {
          setMetadata(next);
          setIsModified(true);
          pushToast('Updated PDF metadata', 'success');
        }}
      />

      <MergeFilesModal
        isOpen={mergeModalOpen}
        onClose={() => setMergeModalOpen(false)}
        onCombineFiles={(files) => handleUploadFiles(files)}
      />

      {/* Toast Notifications */}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-banner ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
