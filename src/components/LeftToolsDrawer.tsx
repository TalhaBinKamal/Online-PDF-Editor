import React from 'react';
import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckSquare,
  Circle,
  Crop,
  Eraser,
  FileEdit,
  FileSignature,
  Files,
  FormInput,
  Hand,
  Hash,
  Highlighter,
  Image as ImageIcon,
  LayoutGrid,
  ListFilter,
  MessageSquare,
  Minus,
  MousePointer,
  PenTool,
  ShieldAlert,
  Square,
  Stamp,
  Strikethrough,
  Type,
  Underline,
  X as XIcon,
} from 'lucide-react';
import type { EditorTool } from '../types/pdf';

interface LeftToolsDrawerProps {
  isOpen: boolean;
  activeTool: EditorTool;
  activeStampLabel: string;
  onSelectTool: (tool: EditorTool) => void;
  onSelectStampLabel: (label: string) => void;
  onCloseDrawer: () => void;
  onOpenSignatureModal: () => void;
  onTriggerImageUpload: () => void;
  onOpenOrganizeModal: () => void;
  onOpenWatermarkModal: () => void;
  onOpenHeaderFooterModal: () => void;
  onOpenMergeModal: () => void;
}

const STAMP_PRESETS = [
  'APPROVED',
  'CONFIDENTIAL',
  'DRAFT',
  'FINAL',
  'SIGN HERE',
  'REVIEWED',
  'VOID',
];

export const LeftToolsDrawer: React.FC<LeftToolsDrawerProps> = ({
  isOpen,
  activeTool,
  activeStampLabel,
  onSelectTool,
  onSelectStampLabel,
  onCloseDrawer,
  onOpenSignatureModal,
  onTriggerImageUpload,
  onOpenOrganizeModal,
  onOpenWatermarkModal,
  onOpenHeaderFooterModal,
  onOpenMergeModal,
}) => {
  return (
    <>
      {isOpen && (
        <aside id="left-all-tools-drawer" className="left-tools-drawer">
          <div className="drawer-header">
            <span>All tools</span>
            <button
              id="btn-collapse-left-drawer"
              type="button"
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              onClick={onCloseDrawer}
              title="Collapse All tools panel"
            >
              <XIcon size={15} />
            </button>
          </div>

          <div className="drawer-scroll">
            {/* Category 1: Edit a PDF */}
            <div className="tool-category-block">
              <div className="tool-category-title">Edit a PDF</div>
              <div className="tool-list-grid">
                <button
                  id="tool-btn-editText"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'editText' ? 'active' : ''}`}
                  onClick={() => onSelectTool('editText')}
                >
                  <span className="tool-row-icon">
                    <FileEdit size={15} />
                  </span>
                  Edit existing PDF text
                </button>
                <button
                  id="tool-btn-addText"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'addText' ? 'active' : ''}`}
                  onClick={() => onSelectTool('addText')}
                >
                  <span className="tool-row-icon">
                    <Type size={15} />
                  </span>
                  Add text box
                </button>
                <button
                  id="tool-btn-addImage"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'image' ? 'active' : ''}`}
                  onClick={onTriggerImageUpload}
                >
                  <span className="tool-row-icon">
                    <ImageIcon size={15} />
                  </span>
                  Add image
                </button>
                <button
                  id="tool-btn-crop"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'crop' ? 'active' : ''}`}
                  onClick={() => onSelectTool('crop')}
                >
                  <span className="tool-row-icon">
                    <Crop size={15} />
                  </span>
                  Crop page
                </button>
                <button
                  id="tool-btn-watermark"
                  type="button"
                  className="tool-row-btn"
                  onClick={onOpenWatermarkModal}
                >
                  <span className="tool-row-icon">
                    <Stamp size={15} />
                  </span>
                  Watermark
                </button>
                <button
                  id="tool-btn-headerFooter"
                  type="button"
                  className="tool-row-btn"
                  onClick={onOpenHeaderFooterModal}
                >
                  <span className="tool-row-icon">
                    <Hash size={15} />
                  </span>
                  Header, footer &amp; page #
                </button>
              </div>
            </div>

            {/* Category 2: Comment & Markup */}
            <div className="tool-category-block">
              <div className="tool-category-title">Comment &amp; Markup</div>
              <div className="tool-list-grid">
                <button
                  id="tool-btn-highlight"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'highlight' ? 'active' : ''}`}
                  onClick={() => onSelectTool('highlight')}
                >
                  <span className="tool-row-icon">
                    <Highlighter size={15} />
                  </span>
                  Highlight area
                </button>
                <button
                  id="tool-btn-underline"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'underline' ? 'active' : ''}`}
                  onClick={() => onSelectTool('underline')}
                >
                  <span className="tool-row-icon">
                    <Underline size={15} />
                  </span>
                  Underline
                </button>
                <button
                  id="tool-btn-strikethrough"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'strikethrough' ? 'active' : ''}`}
                  onClick={() => onSelectTool('strikethrough')}
                >
                  <span className="tool-row-icon">
                    <Strikethrough size={15} />
                  </span>
                  Strikethrough
                </button>
                <button
                  id="tool-btn-sticky"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'sticky' ? 'active' : ''}`}
                  onClick={() => onSelectTool('sticky')}
                >
                  <span className="tool-row-icon">
                    <MessageSquare size={15} />
                  </span>
                  Sticky note comment
                </button>
                <button
                  id="tool-btn-draw"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'draw' ? 'active' : ''}`}
                  onClick={() => onSelectTool('draw')}
                >
                  <span className="tool-row-icon">
                    <PenTool size={15} />
                  </span>
                  Draw freehand ink
                </button>
                <button
                  id="tool-btn-eraser"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'eraser' ? 'active' : ''}`}
                  onClick={() => onSelectTool('eraser')}
                >
                  <span className="tool-row-icon">
                    <Eraser size={15} />
                  </span>
                  Eraser
                </button>
                <button
                  id="tool-btn-rect"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'rect' ? 'active' : ''}`}
                  onClick={() => onSelectTool('rect')}
                >
                  <span className="tool-row-icon">
                    <Square size={15} />
                  </span>
                  Rectangle
                </button>
                <button
                  id="tool-btn-ellipse"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'ellipse' ? 'active' : ''}`}
                  onClick={() => onSelectTool('ellipse')}
                >
                  <span className="tool-row-icon">
                    <Circle size={15} />
                  </span>
                  Circle / Ellipse
                </button>
                <button
                  id="tool-btn-arrow"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'arrow' ? 'active' : ''}`}
                  onClick={() => onSelectTool('arrow')}
                >
                  <span className="tool-row-icon">
                    <ArrowUpRight size={15} />
                  </span>
                  Arrow callout
                </button>
                <button
                  id="tool-btn-line"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'line' ? 'active' : ''}`}
                  onClick={() => onSelectTool('line')}
                >
                  <span className="tool-row-icon">
                    <Minus size={15} />
                  </span>
                  Line
                </button>
                <button
                  id="tool-btn-stamp"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'stamp' ? 'active' : ''}`}
                  onClick={() => onSelectTool('stamp')}
                >
                  <span className="tool-row-icon">
                    <Stamp size={15} />
                  </span>
                  Add official stamp
                </button>
                {activeTool === 'stamp' && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 4,
                      padding: '4px 8px 6px 28px',
                    }}
                  >
                    {STAMP_PRESETS.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => onSelectStampLabel(st)}
                        style={{
                          padding: '2px 6px',
                          fontSize: 10,
                          fontWeight: 700,
                          borderRadius: 4,
                          border:
                            activeStampLabel === st
                              ? '1.5px solid var(--spectrum-blue)'
                              : '1px solid var(--border-default)',
                          background:
                            activeStampLabel === st
                              ? 'var(--spectrum-blue-subtle)'
                              : 'var(--bg-panel-elevated)',
                        }}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Category 3: Fill & Sign */}
            <div className="tool-category-block">
              <div className="tool-category-title">Fill &amp; Sign</div>
              <div className="tool-list-grid">
                <button
                  id="tool-btn-signature"
                  type="button"
                  className="tool-row-btn"
                  onClick={onOpenSignatureModal}
                >
                  <span className="tool-row-icon">
                    <FileSignature size={15} />
                  </span>
                  Add signature or initials
                </button>
                <button
                  id="tool-btn-check"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'check' ? 'active' : ''}`}
                  onClick={() => onSelectTool('check')}
                >
                  <span className="tool-row-icon">
                    <Check size={15} />
                  </span>
                  Place checkmark (✓)
                </button>
                <button
                  id="tool-btn-cross"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'cross' ? 'active' : ''}`}
                  onClick={() => onSelectTool('cross')}
                >
                  <span className="tool-row-icon">
                    <XIcon size={15} />
                  </span>
                  Place crossmark (✕)
                </button>
                <button
                  id="tool-btn-date"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'date' ? 'active' : ''}`}
                  onClick={() => onSelectTool('date')}
                >
                  <span className="tool-row-icon">
                    <Calendar size={15} />
                  </span>
                  Place today&apos;s date
                </button>
              </div>
            </div>

            {/* Category 4: Prepare Form */}
            <div className="tool-category-block">
              <div className="tool-category-title">Prepare Form (AcroForm)</div>
              <div className="tool-list-grid">
                <button
                  id="tool-btn-formText"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'formText' ? 'active' : ''}`}
                  onClick={() => onSelectTool('formText')}
                >
                  <span className="tool-row-icon">
                    <FormInput size={15} />
                  </span>
                  Text input field
                </button>
                <button
                  id="tool-btn-formCheckbox"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'formCheckbox' ? 'active' : ''}`}
                  onClick={() => onSelectTool('formCheckbox')}
                >
                  <span className="tool-row-icon">
                    <CheckSquare size={15} />
                  </span>
                  Checkbox field
                </button>
                <button
                  id="tool-btn-formDropdown"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'formDropdown' ? 'active' : ''}`}
                  onClick={() => onSelectTool('formDropdown')}
                >
                  <span className="tool-row-icon">
                    <ListFilter size={15} />
                  </span>
                  Dropdown select field
                </button>
              </div>
            </div>

            {/* Category 5: Organize & Protect */}
            <div className="tool-category-block">
              <div className="tool-category-title">Organize &amp; Protect</div>
              <div className="tool-list-grid">
                <button
                  id="tool-btn-redact"
                  type="button"
                  className={`tool-row-btn ${activeTool === 'redact' ? 'active' : ''}`}
                  onClick={() => onSelectTool('redact')}
                >
                  <span className="tool-row-icon">
                    <ShieldAlert size={15} />
                  </span>
                  Mark for redaction
                </button>
                <button
                  id="tool-btn-organize"
                  type="button"
                  className="tool-row-btn"
                  onClick={onOpenOrganizeModal}
                >
                  <span className="tool-row-icon">
                    <LayoutGrid size={15} />
                  </span>
                  Organize / Split pages
                </button>
                <button
                  id="tool-btn-merge"
                  type="button"
                  className="tool-row-btn"
                  onClick={onOpenMergeModal}
                >
                  <span className="tool-row-icon">
                    <Files size={15} />
                  </span>
                  Combine / Merge files
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Floating Quick-Action Tool Pill when All Tools drawer is collapsed */}
      {!isOpen && (
        <div id="floating-quick-tool-pill" className="floating-quick-pill">
          <button
            id="pill-tool-select"
            type="button"
            className={`icon-btn ${activeTool === 'select' ? 'active' : ''}`}
            title="Select & Move (V)"
            onClick={() => onSelectTool('select')}
          >
            <MousePointer size={16} />
          </button>
          <button
            id="pill-tool-pan"
            type="button"
            className={`icon-btn ${activeTool === 'pan' ? 'active' : ''}`}
            title="Pan / Hand Tool (H)"
            onClick={() => onSelectTool('pan')}
          >
            <Hand size={16} />
          </button>
          <div className="pill-divider" />
          <button
            id="pill-tool-editText"
            type="button"
            className={`icon-btn ${activeTool === 'editText' ? 'active' : ''}`}
            title="Edit Existing PDF Text"
            onClick={() => onSelectTool('editText')}
          >
            <FileEdit size={16} />
          </button>
          <button
            id="pill-tool-addText"
            type="button"
            className={`icon-btn ${activeTool === 'addText' ? 'active' : ''}`}
            title="Add Text Box (T)"
            onClick={() => onSelectTool('addText')}
          >
            <Type size={16} />
          </button>
          <button
            id="pill-tool-highlight"
            type="button"
            className={`icon-btn ${activeTool === 'highlight' ? 'active' : ''}`}
            title="Highlight Area"
            onClick={() => onSelectTool('highlight')}
          >
            <Highlighter size={16} />
          </button>
          <button
            id="pill-tool-sticky"
            type="button"
            className={`icon-btn ${activeTool === 'sticky' ? 'active' : ''}`}
            title="Add Sticky Note Comment"
            onClick={() => onSelectTool('sticky')}
          >
            <MessageSquare size={16} />
          </button>
          <button
            id="pill-tool-draw"
            type="button"
            className={`icon-btn ${activeTool === 'draw' ? 'active' : ''}`}
            title="Freehand Pen"
            onClick={() => onSelectTool('draw')}
          >
            <PenTool size={16} />
          </button>
          <button
            id="pill-tool-signature"
            type="button"
            className="icon-btn"
            title="Fill & Sign (Add E-Signature)"
            onClick={onOpenSignatureModal}
          >
            <FileSignature size={16} />
          </button>
          <button
            id="pill-tool-redact"
            type="button"
            className={`icon-btn ${activeTool === 'redact' ? 'active' : ''}`}
            title="Redact Sensitive Area"
            onClick={() => onSelectTool('redact')}
          >
            <ShieldAlert size={16} />
          </button>
          <button
            id="pill-tool-eraser"
            type="button"
            className={`icon-btn ${activeTool === 'eraser' ? 'active' : ''}`}
            title="Eraser"
            onClick={() => onSelectTool('eraser')}
          >
            <Eraser size={16} />
          </button>
        </div>
      )}
    </>
  );
};
