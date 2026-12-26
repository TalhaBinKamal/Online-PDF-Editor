import React, { useState } from 'react';
import {
  FileEdit,
  FilePlus2,
  FileSignature,
  Files,
  Highlighter,
  Image as ImageIcon,
  LayoutGrid,
  Scissors,
  ShieldAlert,
  Sparkles,
  Stamp,
  Trash2,
  Upload,
  FormInput,
  Hash,
} from 'lucide-react';
import type { EditorTool, RecentDocumentRecord } from '../types/pdf';

interface HomeHubProps {
  recentDocs: RecentDocumentRecord[];
  hasActiveDoc: boolean;
  onUploadPdfFiles: (files: File[], initialTool?: EditorTool) => void;
  onOpenSamplePdf: (initialTool?: EditorTool) => void;
  onCreateBlankPdf: () => void;
  onOpenRecentDoc: (doc: RecentDocumentRecord) => void;
  onDeleteRecentDoc: (id: string) => void;
  onLaunchMergeModal: () => void;
  onLaunchImagesToPdf: () => void;
  onQuickActionSelect: (action: {
    tool?: EditorTool;
    modal?: 'organize' | 'watermark' | 'headerFooter' | 'merge' | 'signature';
  }) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const HomeHub: React.FC<HomeHubProps> = ({
  recentDocs,
  hasActiveDoc,
  onUploadPdfFiles,
  onOpenSamplePdf,
  onCreateBlankPdf,
  onOpenRecentDoc,
  onDeleteRecentDoc,
  onLaunchMergeModal,
  onLaunchImagesToPdf,
  onQuickActionSelect,
}) => {
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      onUploadPdfFiles(dropped);
    }
  };

  const quickTools = [
    {
      id: 'quick-tool-edit-pdf',
      title: 'Edit a PDF',
      desc: 'Modify existing PDF text inline, add paragraphs, shapes, and images.',
      cat: 'cat-edit',
      icon: <FileEdit size={18} />,
      onClick: () => onQuickActionSelect({ tool: 'editText' }),
    },
    {
      id: 'quick-tool-fill-sign',
      title: 'Fill & Sign',
      desc: 'Draw, type, or upload your signature, initials, checkmarks, and dates.',
      cat: 'cat-sign',
      icon: <FileSignature size={18} />,
      onClick: () => onQuickActionSelect({ modal: 'signature' }),
    },
    {
      id: 'quick-tool-merge-pdf',
      title: 'Combine / Merge PDFs',
      desc: 'Merge multiple PDF files into a single organized document.',
      cat: 'cat-organize',
      icon: <Files size={18} />,
      onClick: onLaunchMergeModal,
    },
    {
      id: 'quick-tool-organize-pages',
      title: 'Organize Pages',
      desc: 'Reorder, rotate 90°, duplicate, insert blank pages, or delete pages.',
      cat: 'cat-organize',
      icon: <LayoutGrid size={18} />,
      onClick: () => onQuickActionSelect({ modal: 'organize' }),
    },
    {
      id: 'quick-tool-split-pdf',
      title: 'Split & Extract Pages',
      desc: 'Extract selected page ranges into separate standalone PDF files.',
      cat: 'cat-organize',
      icon: <Scissors size={18} />,
      onClick: () => onQuickActionSelect({ modal: 'organize' }),
    },
    {
      id: 'quick-tool-highlight-comment',
      title: 'Highlight & Comment',
      desc: 'Markup passages with highlights, underlines, sticky notes, and pen.',
      cat: 'cat-edit',
      icon: <Highlighter size={18} />,
      onClick: () => onQuickActionSelect({ tool: 'highlight' }),
    },
    {
      id: 'quick-tool-prepare-form',
      title: 'Prepare Form Fields',
      desc: 'Add interactive fillable PDF text boxes, checkboxes, and dropdowns.',
      cat: 'cat-sign',
      icon: <FormInput size={18} />,
      onClick: () => onQuickActionSelect({ tool: 'formText' }),
    },
    {
      id: 'quick-tool-redact-pdf',
      title: 'Redact a PDF',
      desc: 'Permanently black out confidential clauses, numbers, and PII.',
      cat: 'cat-protect',
      icon: <ShieldAlert size={18} />,
      onClick: () => onQuickActionSelect({ tool: 'redact' }),
    },
    {
      id: 'quick-tool-watermark',
      title: 'Add Watermark & Stamps',
      desc: 'Apply diagonal CONFIDENTIAL / DRAFT watermarks or official stamps.',
      cat: 'cat-protect',
      icon: <Stamp size={18} />,
      onClick: () => onQuickActionSelect({ modal: 'watermark' }),
    },
    {
      id: 'quick-tool-page-numbers',
      title: 'Headers & Page Numbers',
      desc: 'Insert dynamic headers, footers, dates, and Page X of Y numbering.',
      cat: 'cat-edit',
      icon: <Hash size={18} />,
      onClick: () => onQuickActionSelect({ modal: 'headerFooter' }),
    },
    {
      id: 'quick-tool-images-to-pdf',
      title: 'JPG / PNG to PDF',
      desc: 'Convert one or multiple images into a high-resolution PDF document.',
      cat: 'cat-organize',
      icon: <ImageIcon size={18} />,
      onClick: onLaunchImagesToPdf,
    },
    {
      id: 'quick-tool-blank-pdf',
      title: 'Create Blank PDF',
      desc: 'Start from a clean US Letter canvas to author a fresh PDF.',
      cat: 'cat-sign',
      icon: <FilePlus2 size={18} />,
      onClick: onCreateBlankPdf,
    },
  ];

  return (
    <main className="home-hub" id="acrobat-home-hub">
      <div className="home-container">
        {/* Drag-and-Drop Hero Upload Zone */}
        <section
          id="pdf-hero-dropzone"
          className={`hero-dropzone ${isDragging ? 'dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
        >
          <div className="hero-copy">
            <div className="hero-eyebrow">
              <Sparkles size={14} />
              Adobe Acrobat Web Workspace • 100% Client-Side Privacy
            </div>
            <h1>Edit, sign, annotate, and organize PDFs right in your browser</h1>
            <p>
              Drag and drop any PDF or image here to edit existing text inline, place legally styled
              e-signatures, build interactive fillable forms, merge or split pages, and export
              lossless PDFs—all processed locally without uploading your files to external servers.
            </p>
          </div>

          <div className="hero-actions">
            <label
              htmlFor="home-pdf-file-input"
              id="btn-home-select-pdf"
              className="btn btn-primary hero-btn-lg"
              style={{ cursor: 'pointer' }}
            >
              <Upload size={16} />
              Select a PDF file
            </label>
            <input
              id="home-pdf-file-input"
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const list = Array.from(e.target.files || []);
                if (list.length > 0) onUploadPdfFiles(list);
                e.currentTarget.value = '';
              }}
            />

            <button
              id="btn-open-sample-pdf"
              type="button"
              className="btn btn-crimson hero-btn-lg"
              onClick={() => onOpenSamplePdf()}
            >
              <FileEdit size={16} />
              Try Sample Agreement PDF
            </button>

            <button
              id="btn-create-blank-pdf"
              type="button"
              className="btn btn-secondary hero-btn-lg"
              onClick={onCreateBlankPdf}
            >
              <FilePlus2 size={16} />
              Blank PDF
            </button>
          </div>
        </section>

        {/* All Acrobat Quick Tools */}
        <section aria-labelledby="all-tools-heading">
          <div className="section-header-row">
            <h2 id="all-tools-heading">Acrobat All Tools</h2>
            <span>
              {hasActiveDoc
                ? 'Click any tool to jump directly into your active document'
                : 'Click any tool to start with a file or sample document'}
            </span>
          </div>

          <div className="quick-tools-grid">
            {quickTools.map((tool) => (
              <button
                key={tool.id}
                id={tool.id}
                type="button"
                className="quick-tool-card"
                onClick={tool.onClick}
              >
                <span className={`tool-card-icon ${tool.cat}`}>{tool.icon}</span>
                <div className="tool-card-body">
                  <h3>{tool.title}</h3>
                  <p>{tool.desc}</p>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Recent Documents persisted via IndexedDB */}
        <section aria-labelledby="recent-docs-heading">
          <div className="section-header-row">
            <h2 id="recent-docs-heading">Recent Documents</h2>
            <span>Stored privately in your browser&apos;s IndexedDB</span>
          </div>

          <div className="recent-panel">
            {recentDocs.length === 0 ? (
              <div
                style={{
                  padding: '28px 20px',
                  textAlign: 'center',
                  color: 'var(--text-muted)',
                }}
              >
                No recent documents yet. Upload a PDF or click{' '}
                <strong
                  style={{ color: 'var(--spectrum-blue)', cursor: 'pointer' }}
                  onClick={() => onOpenSamplePdf()}
                >
                  Try Sample Agreement PDF
                </strong>{' '}
                to test every Acrobat tool immediately.
              </div>
            ) : (
              <table className="recent-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Pages</th>
                    <th>File Size</th>
                    <th>Last Opened</th>
                    <th style={{ width: 56 }} />
                  </tr>
                </thead>
                <tbody>
                  {recentDocs.map((doc) => (
                    <tr
                      key={doc.id}
                      id={`recent-doc-${doc.id}`}
                      onClick={() => onOpenRecentDoc(doc)}
                    >
                      <td>
                        <div className="recent-name-cell">
                          <span className="pdf-mini-glyph">PDF</span>
                          <span>{doc.name}</span>
                        </div>
                      </td>
                      <td>{doc.pageCount}</td>
                      <td>{formatBytes(doc.sizeBytes)}</td>
                      <td>{new Date(doc.updatedAt).toLocaleString()}</td>
                      <td
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteRecentDoc(doc.id);
                        }}
                      >
                        <button
                          type="button"
                          className="icon-btn"
                          title="Remove from Recent"
                          aria-label={`Remove ${doc.name} from recent list`}
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </main>
  );
};
