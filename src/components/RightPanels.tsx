import React from 'react';
import {
  Copy,
  Download,
  FilePlus2,
  FileText,
  Image as ImageIcon,
  Info,
  Layers,
  MessageSquare,
  RotateCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DocumentMetadata,
  ManagedPage,
  PdfAnnotation,
  RightPanelTab,
  SearchMatch,
} from '../types/pdf';
import { getEffectivePageDimensions } from '../utils/pdfEngine';

interface RightPanelsProps {
  activeTab: RightPanelTab;
  onSelectTab: (tab: RightPanelTab) => void;
  pages: ManagedPage[];
  currentPageIndex: number;
  annotations: PdfAnnotation[];
  selectedAnnotationId: string | null;
  searchQuery: string;
  searchMatches: SearchMatch[];
  activeMatchIndex: number;
  metadata: DocumentMetadata;
  fileName: string;
  onJumpToPage: (pageIndex: number) => void;
  onRotatePage: (pageId: string) => void;
  onDuplicatePage: (pageId: string) => void;
  onDeletePage: (pageId: string) => void;
  onInsertBlankAfter: (pageIndex: number) => void;
  onSelectAnnotation: (ann: PdfAnnotation, pageIndex: number) => void;
  onUpdateAnnotationText: (id: string, text: string) => void;
  onDeleteAnnotation: (id: string) => void;
  onSearchQueryChange: (q: string) => void;
  onJumpToSearchMatch: (matchIdx: number) => void;
  onOpenMetadataModal: () => void;
  onExportCurrentPagePng: () => void;
  onExportPlainText: () => void;
  onDownloadPdf: () => void;
}

function describeAnnotation(ann: PdfAnnotation): string {
  switch (ann.kind) {
    case 'text':
      return ann.isExistingEdit ? 'Edited PDF Text' : 'Text Box';
    case 'highlight':
      return 'Highlight';
    case 'underline':
      return 'Underline';
    case 'strikethrough':
      return 'Strikethrough';
    case 'draw':
      return 'Freehand Ink';
    case 'shape':
      return `Shape (${ann.shapeKind || 'rect'})`;
    case 'sticky':
      return 'Sticky Note';
    case 'stamp':
      return `Stamp (${ann.text || 'APPROVED'})`;
    case 'signature':
      return 'E-Signature';
    case 'image':
      return 'Embedded Image';
    case 'formField':
      return `Form Field (${ann.fieldType || 'text'})`;
    case 'redact':
      return ann.redactionApplied ? 'Applied Redaction' : 'Redaction Mark';
    default:
      return 'Annotation';
  }
}

export const RightPanels: React.FC<RightPanelsProps> = ({
  activeTab,
  onSelectTab,
  pages,
  currentPageIndex,
  annotations,
  selectedAnnotationId,
  searchQuery,
  searchMatches,
  activeMatchIndex,
  metadata,
  fileName,
  onJumpToPage,
  onRotatePage,
  onDuplicatePage,
  onDeletePage,
  onInsertBlankAfter,
  onSelectAnnotation,
  onUpdateAnnotationText,
  onDeleteAnnotation,
  onSearchQueryChange,
  onJumpToSearchMatch,
  onOpenMetadataModal,
  onExportCurrentPagePng,
  onExportPlainText,
  onDownloadPdf,
}) => {
  const toggleTab = (tab: Exclude<RightPanelTab, null>) => {
    onSelectTab(activeTab === tab ? null : tab);
  };

  const currentPage = pages[currentPageIndex];
  const currentDims = currentPage ? getEffectivePageDimensions(currentPage) : { width: 612, height: 792 };

  return (
    <>
      {activeTab && (
        <aside id="right-dockable-panel" className="right-dock-panel">
          <div className="drawer-header">
            <span>
              {activeTab === 'thumbnails' && `Page Thumbnails (${pages.length})`}
              {activeTab === 'comments' && `Comments & Edits (${annotations.length})`}
              {activeTab === 'search' && 'Search Document'}
              {activeTab === 'properties' && 'Document & Export'}
            </span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              onClick={() => onSelectTab(null)}
              aria-label="Close right panel"
            >
              <X size={15} />
            </button>
          </div>

          <div className="right-panel-body">
            {/* TAB 1: PAGE THUMBNAILS */}
            {activeTab === 'thumbnails' && (
              <>
                <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                  <button
                    id="btn-thumb-insert-blank"
                    type="button"
                    className="btn btn-secondary"
                    style={{ width: '100%', height: 30, fontSize: 12 }}
                    onClick={() => onInsertBlankAfter(currentPageIndex)}
                  >
                    <FilePlus2 size={14} /> Insert Blank Page
                  </button>
                </div>

                <div className="thumbnails-stack">
                  {pages.map((p, idx) => {
                    const isCurrent = idx === currentPageIndex;
                    return (
                      <div
                        key={p.id}
                        id={`right-thumb-page-${idx + 1}`}
                        className={`thumb-card ${isCurrent ? 'active' : ''}`}
                        onClick={() => onJumpToPage(idx)}
                      >
                        <div className="thumb-preview-frame">
                          {p.thumbnailUrl ? (
                            <img src={p.thumbnailUrl} alt={`Page ${idx + 1} thumbnail`} />
                          ) : (
                            <div
                              style={{
                                width: 120,
                                height: 155,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#888',
                                fontSize: 11,
                              }}
                            >
                              Page {idx + 1}
                            </div>
                          )}
                        </div>

                        <div className="thumb-card-footer">
                          <span>Page {idx + 1}</span>
                          <div
                            className="thumb-quick-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              title="Rotate 90°"
                              onClick={() => onRotatePage(p.id)}
                            >
                              <RotateCw size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              title="Duplicate page"
                              onClick={() => onDuplicatePage(p.id)}
                            >
                              <Copy size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              disabled={pages.length <= 1}
                              title="Delete page"
                              onClick={() => onDeletePage(p.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* TAB 2: COMMENTS & EDITS */}
            {activeTab === 'comments' && (
              <div>
                {annotations.length === 0 ? (
                  <div
                    style={{
                      textAlign: 'center',
                      color: 'var(--text-muted)',
                      padding: '28px 10px',
                      fontSize: 12.5,
                    }}
                  >
                    No comments, markups, or edits yet. Use Highlight, Sticky Note, Edit Text, or
                    Fill &amp; Sign to annotate the document.
                  </div>
                ) : (
                  annotations.map((ann) => {
                    const pageIdx = pages.findIndex((p) => p.id === ann.pageId);
                    return (
                      <div
                        key={ann.id}
                        className={`comment-card-item ${
                          selectedAnnotationId === ann.id ? 'selected' : ''
                        }`}
                        onClick={() => {
                          if (pageIdx >= 0) onSelectAnnotation(ann, pageIdx);
                        }}
                      >
                        <div className="comment-card-meta">
                          <span className="comment-card-type">
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: '50%',
                                background: ann.color || 'var(--spectrum-blue)',
                                display: 'inline-block',
                              }}
                            />
                            {describeAnnotation(ann)}
                          </span>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span>P.{pageIdx + 1}</span>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 22, height: 22 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteAnnotation(ann.id);
                              }}
                              title="Delete item"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>

                        {(ann.kind === 'sticky' || ann.kind === 'text') && (
                          <textarea
                            value={ann.text || ''}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => onUpdateAnnotationText(ann.id, e.target.value)}
                            placeholder="Enter comment or text..."
                            style={{
                              width: '100%',
                              minHeight: 46,
                              marginTop: 4,
                              padding: '5px 7px',
                              fontSize: 12,
                              borderRadius: 4,
                              border: '1px solid var(--border-subtle)',
                              background: 'var(--bg-input)',
                              resize: 'vertical',
                            }}
                          />
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* TAB 3: FULL-TEXT SEARCH */}
            {activeTab === 'search' && (
              <div>
                <div className="field-group">
                  <label htmlFor="panel-search-input">Find text across all pages</label>
                  <input
                    id="panel-search-input"
                    type="text"
                    className="spectrum-input"
                    value={searchQuery}
                    onChange={(e) => onSearchQueryChange(e.target.value)}
                    placeholder="Search words, numbers, clauses..."
                  />
                </div>

                {searchQuery.trim() && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'var(--text-muted)',
                      marginBottom: 10,
                    }}
                  >
                    {searchMatches.length} match{searchMatches.length === 1 ? '' : 'es'} found
                  </div>
                )}

                {searchMatches.map((m, idx) => (
                  <div
                    key={m.id}
                    className={`comment-card-item ${idx === activeMatchIndex ? 'selected' : ''}`}
                    onClick={() => onJumpToSearchMatch(idx)}
                  >
                    <div className="comment-card-meta">
                      <span className="comment-card-type">Page {m.pageNumber}</span>
                      <span>Match #{idx + 1}</span>
                    </div>
                    <div className="comment-card-text">{m.snippet}</div>
                  </div>
                ))}
              </div>
            )}

            {/* TAB 4: DOCUMENT PROPERTIES & EXPORT FORMATS */}
            {activeTab === 'properties' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    background: 'var(--bg-panel-elevated)',
                    border: '1px solid var(--border-default)',
                    fontSize: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{fileName}</div>
                  <div>
                    <strong>Pages:</strong> {pages.length}
                  </div>
                  <div>
                    <strong>Current Page Size:</strong>{' '}
                    {(currentDims.width / 72).toFixed(2)} × {(currentDims.height / 72).toFixed(2)}{' '}
                    in ({Math.round(currentDims.width)} × {Math.round(currentDims.height)} pt)
                  </div>
                  <div>
                    <strong>Title:</strong> {metadata.title || '—'}
                  </div>
                  <div>
                    <strong>Author:</strong> {metadata.author || '—'}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ marginTop: 6 }}
                    onClick={onOpenMetadataModal}
                  >
                    Edit PDF Metadata
                  </button>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      color: 'var(--text-muted)',
                    }}
                  >
                    Export &amp; Convert
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={onDownloadPdf}
                  >
                    <Download size={15} /> Download Edited PDF (.pdf)
                  </button>

                  <button
                    id="btn-export-page-png"
                    type="button"
                    className="btn btn-secondary"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={onExportCurrentPagePng}
                  >
                    <ImageIcon size={15} /> Export Current Page as PNG
                  </button>

                  <button
                    id="btn-export-plain-text"
                    type="button"
                    className="btn btn-secondary"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={onExportPlainText}
                  >
                    <FileText size={15} /> Export Document Text (.txt)
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Slim Right Icon Rail (Acrobat Spectrum Workspace Rail) */}
      <nav id="right-icon-rail" className="right-icon-rail" aria-label="Workspace panels">
        <button
          id="rail-btn-thumbnails"
          type="button"
          className={`icon-btn ${activeTab === 'thumbnails' ? 'active' : ''}`}
          title="Page Thumbnails"
          onClick={() => toggleTab('thumbnails')}
        >
          <Layers size={17} />
        </button>

        <div className="rail-badge-wrap">
          <button
            id="rail-btn-comments"
            type="button"
            className={`icon-btn ${activeTab === 'comments' ? 'active' : ''}`}
            title="Comments & Markup List"
            onClick={() => toggleTab('comments')}
          >
            <MessageSquare size={17} />
          </button>
          {annotations.length > 0 && (
            <span className="rail-count-dot">{annotations.length}</span>
          )}
        </div>

        <button
          id="rail-btn-search"
          type="button"
          className={`icon-btn ${activeTab === 'search' ? 'active' : ''}`}
          title="Search in PDF (Ctrl+F)"
          onClick={() => toggleTab('search')}
        >
          <Search size={17} />
        </button>

        <button
          id="rail-btn-properties"
          type="button"
          className={`icon-btn ${activeTab === 'properties' ? 'active' : ''}`}
          title="Document Properties & Export"
          onClick={() => toggleTab('properties')}
        >
          <Info size={17} />
        </button>
      </nav>
    </>
  );
};
