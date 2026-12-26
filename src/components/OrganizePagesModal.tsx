import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  Copy,
  Download,
  FilePlus2,
  Files,
  LayoutGrid,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import type { ManagedPage } from '../types/pdf';
import { parsePageRangeExpression } from '../utils/pdfEngine';

interface OrganizePagesModalProps {
  isOpen: boolean;
  pages: ManagedPage[];
  onClose: () => void;
  onRotatePages: (pageIds: string[], delta: 90 | -90) => void;
  onMovePage: (pageId: string, direction: -1 | 1) => void;
  onDuplicatePages: (pageIds: string[]) => void;
  onDeletePages: (pageIds: string[]) => void;
  onInsertBlankPage: (afterIndex: number) => void;
  onAppendPdfFiles: (files: File[]) => void;
  onExtractPagesAsPdf: (pageIds: string[], label: string) => void;
}

export const OrganizePagesModal: React.FC<OrganizePagesModalProps> = ({
  isOpen,
  pages,
  onClose,
  onRotatePages,
  onMovePage,
  onDuplicatePages,
  onDeletePages,
  onInsertBlankPage,
  onAppendPdfFiles,
  onExtractPagesAsPdf,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [rangeInput, setRangeInput] = useState('1');

  if (!isOpen) return null;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAll = () => {
    if (selectedIds.length === pages.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(pages.map((p) => p.id));
    }
  };

  const handleSplitRange = () => {
    const indices = parsePageRangeExpression(rangeInput, pages.length);
    if (indices.length === 0) return;
    const ids = indices.map((i) => pages[i].id).filter(Boolean);
    onExtractPagesAsPdf(ids, `extracted-pages-${rangeInput.replace(/\s+/g, '')}.pdf`);
  };

  const activeTargets = selectedIds.length > 0 ? selectedIds : pages[0] ? [pages[0].id] : [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        id="organize-pages-modal"
        className="modal-window modal-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>
            <LayoutGrid size={18} style={{ color: '#12805c' }} />
            Organize, Rotate, Merge &amp; Split Pages ({pages.length} pages)
          </h2>
          <button
            id="btn-close-organize-modal"
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close Organize Pages"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Batch Toolbar */}
          <div className="organize-toolbar">
            <button
              id="btn-org-select-all"
              type="button"
              className="btn btn-secondary"
              onClick={selectAll}
            >
              <CheckSquare size={14} />
              {selectedIds.length === pages.length ? 'Clear Selection' : 'Select All'}
            </button>

            <button
              id="btn-org-rotate-left"
              type="button"
              className="btn btn-secondary"
              disabled={activeTargets.length === 0}
              onClick={() => onRotatePages(activeTargets, -90)}
            >
              <RotateCcw size={14} /> Rotate Left
            </button>

            <button
              id="btn-org-rotate-right"
              type="button"
              className="btn btn-secondary"
              disabled={activeTargets.length === 0}
              onClick={() => onRotatePages(activeTargets, 90)}
            >
              <RotateCw size={14} /> Rotate Right
            </button>

            <button
              id="btn-org-duplicate"
              type="button"
              className="btn btn-secondary"
              disabled={activeTargets.length === 0}
              onClick={() => onDuplicatePages(activeTargets)}
            >
              <Copy size={14} /> Duplicate
            </button>

            <button
              id="btn-org-insert-blank"
              type="button"
              className="btn btn-secondary"
              onClick={() => onInsertBlankPage(pages.length - 1)}
            >
              <FilePlus2 size={14} /> Insert Blank Page
            </button>

            <label
              htmlFor="org-append-pdf-input"
              className="btn btn-secondary"
              style={{ cursor: 'pointer' }}
            >
              <Files size={14} /> Insert / Merge PDF
            </label>
            <input
              id="org-append-pdf-input"
              type="file"
              accept="application/pdf"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                if (files.length > 0) onAppendPdfFiles(files);
                e.currentTarget.value = '';
              }}
            />

            <button
              id="btn-org-extract-selected"
              type="button"
              className="btn btn-primary"
              disabled={selectedIds.length === 0}
              onClick={() =>
                onExtractPagesAsPdf(selectedIds, `extracted-${selectedIds.length}-pages.pdf`)
              }
            >
              <Download size={14} /> Extract Selected ({selectedIds.length})
            </button>

            <button
              id="btn-org-delete-selected"
              type="button"
              className="btn btn-crimson"
              disabled={selectedIds.length === 0 || selectedIds.length >= pages.length}
              onClick={() => {
                onDeletePages(selectedIds);
                setSelectedIds([]);
              }}
            >
              <Trash2 size={14} /> Delete
            </button>
          </div>

          {/* Split by Page Range Bar */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 10,
              padding: '10px 14px',
              background: 'var(--bg-subbar)',
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              marginBottom: 18,
            }}
          >
            <Scissors size={16} style={{ color: 'var(--acrobat-red)' }} />
            <span style={{ fontWeight: 600, fontSize: 12.5 }}>Split / Extract by Range:</span>
            <input
              id="org-split-range-input"
              type="text"
              className="spectrum-input"
              style={{ width: 150, height: 30 }}
              value={rangeInput}
              onChange={(e) => setRangeInput(e.target.value)}
              placeholder="e.g. 1-2, 4"
            />
            <button
              id="btn-org-split-download"
              type="button"
              className="btn btn-secondary"
              onClick={handleSplitRange}
            >
              Download Range as PDF
            </button>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              Enter comma-separated pages or ranges (1 to {pages.length}).
            </span>
          </div>

          {/* Thumbnail Grid */}
          <div className="organize-pages-grid">
            {pages.map((page, index) => {
              const isSelected = selectedIds.includes(page.id);
              return (
                <div
                  key={page.id}
                  id={`org-tile-${index + 1}`}
                  className={`organize-page-tile ${isSelected ? 'selected' : ''}`}
                  onClick={() => toggleSelect(page.id)}
                >
                  <div
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    <span>Page {index + 1}</span>
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(page.id)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </div>

                  <div className="organize-thumb-box">
                    {page.thumbnailUrl ? (
                      <img src={page.thumbnailUrl} alt={`Page ${index + 1}`} />
                    ) : (
                      <span style={{ color: '#888', fontSize: 11 }}>Page {index + 1}</span>
                    )}
                  </div>

                  <div
                    className="organize-tile-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      disabled={index === 0}
                      onClick={() => onMovePage(page.id, -1)}
                      title="Move page earlier"
                    >
                      <ArrowLeft size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      onClick={() => onRotatePages([page.id], -90)}
                      title="Rotate counter-clockwise"
                    >
                      <RotateCcw size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      onClick={() => onRotatePages([page.id], 90)}
                      title="Rotate clockwise"
                    >
                      <RotateCw size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      disabled={pages.length <= 1}
                      onClick={() => onDeletePages([page.id])}
                      title="Delete page"
                    >
                      <Trash2 size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      disabled={index === pages.length - 1}
                      onClick={() => onMovePage(page.id, 1)}
                      title="Move page later"
                    >
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="modal-footer">
          <button
            id="btn-done-organize"
            type="button"
            className="btn btn-primary"
            onClick={onClose}
          >
            Done Organizing
          </button>
        </div>
      </div>
    </div>
  );
};
