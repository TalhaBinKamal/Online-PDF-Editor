import React, { useState } from 'react';
import { ArrowDown, ArrowUp, FileText, Files, Hash, Info, Stamp, Trash2, Upload, X } from 'lucide-react';
import type { DocumentMetadata, HeaderFooterConfig, WatermarkConfig } from '../types/pdf';

interface WatermarkModalProps {
  isOpen: boolean;
  config: WatermarkConfig;
  onClose: () => void;
  onSave: (next: WatermarkConfig) => void;
}

export const WatermarkModal: React.FC<WatermarkModalProps> = (props) => {
  if (!props.isOpen) return null;
  return <WatermarkModalInner {...props} />;
};

const WatermarkModalInner: React.FC<WatermarkModalProps> = ({
  config,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<WatermarkConfig>(config);

  const presets = ['CONFIDENTIAL', 'DRAFT', 'DO NOT COPY', 'SAMPLE', 'APPROVED'];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div id="watermark-modal" className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Stamp size={18} style={{ color: 'var(--acrobat-red)' }} />
            Document Watermark
          </h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                className="btn btn-secondary"
                style={{ height: 28, fontSize: 11.5 }}
                onClick={() => setDraft((d) => ({ ...d, text: p, enabled: true }))}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="field-group">
            <label htmlFor="wm-text-input">Watermark Text</label>
            <input
              id="wm-text-input"
              type="text"
              className="spectrum-input"
              value={draft.text}
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            />
          </div>

          <div className="form-grid-2">
            <div className="field-group">
              <label htmlFor="wm-size-input">Font Size ({draft.fontSize} pt)</label>
              <input
                id="wm-size-input"
                type="range"
                min={6}
                max={144}
                value={draft.fontSize}
                onChange={(e) => setDraft({ ...draft, fontSize: Number(e.target.value) })}
              />
            </div>

            <div className="field-group">
              <label htmlFor="wm-opacity-input">
                Opacity ({Math.round(draft.opacity * 100)}%)
              </label>
              <input
                id="wm-opacity-input"
                type="range"
                min={5}
                max={100}
                value={Math.round(draft.opacity * 100)}
                onChange={(e) => setDraft({ ...draft, opacity: Number(e.target.value) / 100 })}
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field-group">
              <label htmlFor="wm-rotation-select">Rotation Angle ({draft.rotation}°)</label>
              <input
                id="wm-rotation-select"
                type="range"
                min={-90}
                max={90}
                step={5}
                value={draft.rotation}
                onChange={(e) => setDraft({ ...draft, rotation: Number(e.target.value) })}
              />
            </div>

            <div className="field-group">
              <label htmlFor="wm-color-input">Color</label>
              <input
                id="wm-color-input"
                type="color"
                className="spectrum-input"
                style={{ padding: 3 }}
                value={draft.color}
                onChange={(e) => setDraft({ ...draft, color: e.target.value })}
              />
            </div>
          </div>
        </div>

        <div className="modal-footer">
          {config.enabled && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ marginRight: 'auto', color: 'var(--acrobat-red)' }}
              onClick={() => {
                onSave({ ...draft, enabled: false });
                onClose();
              }}
            >
              Remove Watermark
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            id="btn-apply-watermark"
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onSave({ ...draft, enabled: Boolean(draft.text.trim()) });
              onClose();
            }}
          >
            Apply Watermark
          </button>
        </div>
      </div>
    </div>
  );
};

interface HeaderFooterModalProps {
  isOpen: boolean;
  config: HeaderFooterConfig;
  onClose: () => void;
  onSave: (next: HeaderFooterConfig) => void;
}

export const HeaderFooterModal: React.FC<HeaderFooterModalProps> = (props) => {
  if (!props.isOpen) return null;
  return <HeaderFooterModalInner {...props} />;
};

const HeaderFooterModalInner: React.FC<HeaderFooterModalProps> = ({
  config,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<HeaderFooterConfig>(config);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div id="header-footer-modal" className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Hash size={18} style={{ color: 'var(--spectrum-blue)' }} />
            Headers, Footers &amp; Page Numbers
          </h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 6,
              background: 'var(--bg-subbar)',
              border: '1px solid var(--border-subtle)',
              fontSize: 12,
              marginBottom: 14,
            }}
          >
            Dynamic tokens: <code>{'{{page}}'}</code> current page, <code>{'{{total}}'}</code> total
            pages, <code>{'{{date}}'}</code> today&apos;s date.
            <div style={{ marginTop: 6, display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 26, fontSize: 11 }}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    footerCenter: 'Page {{page}} of {{total}}',
                    enabled: true,
                  }))
                }
              >
                Preset: Bottom Center Page X of Y
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 26, fontSize: 11 }}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    headerRight: '{{date}}',
                    footerRight: '{{page}} / {{total}}',
                    enabled: true,
                  }))
                }
              >
                Preset: Date + Right Page #
              </button>
            </div>
          </div>

          <div className="form-grid-3">
            <div className="field-group">
              <label>Left Header</label>
              <input
                type="text"
                className="spectrum-input"
                value={draft.headerLeft}
                onChange={(e) => setDraft({ ...draft, headerLeft: e.target.value })}
                placeholder="Company / Title"
              />
            </div>
            <div className="field-group">
              <label>Center Header</label>
              <input
                type="text"
                className="spectrum-input"
                value={draft.headerCenter}
                onChange={(e) => setDraft({ ...draft, headerCenter: e.target.value })}
              />
            </div>
            <div className="field-group">
              <label>Right Header</label>
              <input
                type="text"
                className="spectrum-input"
                value={draft.headerRight}
                onChange={(e) => setDraft({ ...draft, headerRight: e.target.value })}
                placeholder="{{date}}"
              />
            </div>
          </div>

          <div className="form-grid-3">
            <div className="field-group">
              <label>Left Footer</label>
              <input
                type="text"
                className="spectrum-input"
                value={draft.footerLeft}
                onChange={(e) => setDraft({ ...draft, footerLeft: e.target.value })}
                placeholder="Confidential"
              />
            </div>
            <div className="field-group">
              <label>Center Footer</label>
              <input
                id="hf-footer-center-input"
                type="text"
                className="spectrum-input"
                value={draft.footerCenter}
                onChange={(e) => setDraft({ ...draft, footerCenter: e.target.value })}
                placeholder="Page {{page}} of {{total}}"
              />
            </div>
            <div className="field-group">
              <label>Right Footer</label>
              <input
                type="text"
                className="spectrum-input"
                value={draft.footerRight}
                onChange={(e) => setDraft({ ...draft, footerRight: e.target.value })}
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field-group">
              <label>Font Size (pt)</label>
              <input
                type="number"
                min={4}
                max={36}
                step={0.5}
                className="spectrum-input"
                value={draft.fontSize}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isNaN(val) && val > 0) {
                    setDraft({ ...draft, fontSize: Math.min(36, val) });
                  }
                }}
              />
            </div>
            <div className="field-group">
              <label>Text Color</label>
              <input
                type="color"
                className="spectrum-input"
                style={{ padding: 3 }}
                value={draft.color}
                onChange={(e) => setDraft({ ...draft, color: e.target.value })}
              />
            </div>
          </div>
        </div>

        <div className="modal-footer">
          {config.enabled && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ marginRight: 'auto', color: 'var(--acrobat-red)' }}
              onClick={() => {
                onSave({ ...draft, enabled: false });
                onClose();
              }}
            >
              Remove Headers &amp; Footers
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            id="btn-apply-header-footer"
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onSave({ ...draft, enabled: true });
              onClose();
            }}
          >
            Apply to All Pages
          </button>
        </div>
      </div>
    </div>
  );
};

interface MetadataModalProps {
  isOpen: boolean;
  metadata: DocumentMetadata;
  onClose: () => void;
  onSave: (next: DocumentMetadata) => void;
}

export const MetadataModal: React.FC<MetadataModalProps> = (props) => {
  if (!props.isOpen) return null;
  return <MetadataModalInner {...props} />;
};

const MetadataModalInner: React.FC<MetadataModalProps> = ({
  metadata,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<DocumentMetadata>(metadata);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div id="metadata-modal" className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Info size={18} style={{ color: 'var(--spectrum-blue)' }} />
            Document Properties &amp; PDF Metadata
          </h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="field-group">
            <label>Title</label>
            <input
              type="text"
              className="spectrum-input"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label>Author</label>
            <input
              type="text"
              className="spectrum-input"
              value={draft.author}
              onChange={(e) => setDraft({ ...draft, author: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label>Subject</label>
            <input
              type="text"
              className="spectrum-input"
              value={draft.subject}
              onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label>Keywords (comma-separated)</label>
            <input
              type="text"
              className="spectrum-input"
              value={draft.keywords}
              onChange={(e) => setDraft({ ...draft, keywords: e.target.value })}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            Save Properties
          </button>
        </div>
      </div>
    </div>
  );
};

interface MergeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCombineFiles: (files: File[]) => void;
}

export const MergeFilesModal: React.FC<MergeModalProps> = ({
  isOpen,
  onClose,
  onCombineFiles,
}) => {
  const [queue, setQueue] = useState<File[]>([]);

  if (!isOpen) return null;

  const moveItem = (idx: number, delta: -1 | 1) => {
    setQueue((prev) => {
      const next = [...prev];
      const target = idx + delta;
      if (target < 0 || target >= next.length) return prev;
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div id="merge-files-modal" className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Files size={18} style={{ color: '#12805c' }} />
            Combine / Merge Multiple Files into One PDF
          </h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <label
            htmlFor="merge-modal-file-picker"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              padding: '22px 16px',
              border: '1.5px dashed var(--border-strong)',
              borderRadius: 8,
              cursor: 'pointer',
              marginBottom: 14,
              background: 'var(--bg-subbar)',
            }}
          >
            <Upload size={20} style={{ color: 'var(--spectrum-blue)' }} />
            <span style={{ fontWeight: 600 }}>Add PDFs or Images (PNG / JPG) to Combine</span>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              Arrange their exact order below before combining
            </span>
          </label>
          <input
            id="merge-modal-file-picker"
            type="file"
            accept="application/pdf,image/png,image/jpeg,image/webp"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              const incoming = Array.from(e.target.files || []);
              if (incoming.length > 0) setQueue((q) => [...q, ...incoming]);
              e.currentTarget.value = '';
            }}
          />

          {queue.length === 0 ? (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '12px 0' }}>
              No files queued yet. Select two or more files above.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {queue.map((f, idx) => (
                <div
                  key={`${f.name}_${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 10px',
                    borderRadius: 6,
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-panel)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <FileText size={15} style={{ color: 'var(--acrobat-red)', flexShrink: 0 }} />
                    <span
                      style={{
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {idx + 1}. {f.name}
                    </span>
                  </div>
                  <div style={{ display: 'inline-flex', gap: 2 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      disabled={idx === queue.length - 1}
                      onClick={() => moveItem(idx, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      onClick={() => setQueue((q) => q.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            id="btn-confirm-merge-files"
            type="button"
            className="btn btn-primary"
            disabled={queue.length === 0}
            onClick={() => {
              onCombineFiles(queue);
              setQueue([]);
              onClose();
            }}
          >
            Combine &amp; Open in Editor ({queue.length})
          </button>
        </div>
      </div>
    </div>
  );
};
