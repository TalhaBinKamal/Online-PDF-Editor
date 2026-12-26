import React, { useEffect, useRef, useState } from 'react';
import { Eraser, PenTool, Trash2, Type, Upload, X } from 'lucide-react';
import type { SavedSignature } from '../types/pdf';
import { generateId } from '../utils/pdfEngine';

interface SignatureModalProps {
  isOpen: boolean;
  savedSignatures: SavedSignature[];
  onClose: () => void;
  onPlaceSignature: (dataUrl: string, saveRecord?: SavedSignature) => void;
  onDeleteSavedSignature: (id: string) => void;
}

const SIGNATURE_FONTS = [
  { name: 'Caveat', css: '"Caveat", cursive' },
  { name: 'Dancing Script', css: '"Dancing Script", cursive' },
  { name: 'Great Vibes', css: '"Great Vibes", cursive' },
  { name: 'Classic Italic', css: 'italic 600 "Source Serif 4", Georgia, serif' },
];

const INK_COLORS = [
  { label: 'Jet Black', value: '#111111' },
  { label: 'Fountain Navy', value: '#0a2e7a' },
  { label: 'Crimson Ink', value: '#b80f00' },
];

export const SignatureModal: React.FC<SignatureModalProps> = ({
  isOpen,
  savedSignatures,
  onClose,
  onPlaceSignature,
  onDeleteSavedSignature,
}) => {
  const [recordKind, setRecordKind] = useState<'signature' | 'initials'>('signature');
  const [tab, setTab] = useState<'draw' | 'type' | 'upload'>('draw');
  const [inkColor, setInkColor] = useState('#0a2e7a');
  const [typedText, setTypedText] = useState('Horizon Global');
  const [selectedFontIdx, setSelectedFontIdx] = useState(0);
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [removeWhiteBg, setRemoveWhiteBg] = useState(true);
  const [saveForReuse, setSaveForReuse] = useState(true);
  const [hasStrokes, setHasStrokes] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!isOpen || tab !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(400, Math.floor(rect.width * dpr));
    canvas.height = Math.max(160, Math.floor(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    }
    setHasStrokes(false);
  }, [isOpen, tab]);

  if (!isOpen) return null;

  const getLocalCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getLocalCoords(e);
    lastPtRef.current = pt;
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
      ctx.stroke();
      setHasStrokes(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx || !lastPtRef.current) return;
    const pt = getLocalCoords(e);
    const midX = (lastPtRef.current.x + pt.x) / 2;
    const midY = (lastPtRef.current.y + pt.y) / 2;
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.quadraticCurveTo(lastPtRef.current.x, lastPtRef.current.y, midX, midY);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    setHasStrokes(false);
  };

  const handleImageFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const srcUrl = reader.result as string;
      if (!removeWhiteBg) {
        setUploadedUrl(srcUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        if (!ctx) {
          setUploadedUrl(srcUrl);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, c.width, c.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] > 232 && d[i + 1] > 232 && d[i + 2] > 232) {
            d[i + 3] = 0;
          }
        }
        ctx.putImageData(imgData, 0, 0);
        setUploadedUrl(c.toDataURL('image/png'));
      };
      img.src = srcUrl;
    };
    reader.readAsDataURL(file);
  };

  const buildTypedSignaturePng = (): string => {
    const text = typedText.trim() || 'Authorized Signer';
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 190;
    const ctx = c.getContext('2d')!;
    const fontChoice = SIGNATURE_FONTS[selectedFontIdx];
    const fontSpec = fontChoice.css.includes('italic')
      ? `italic 600 68px "Source Serif 4", Georgia, serif`
      : `600 74px ${fontChoice.css}`;
    ctx.font = fontSpec;
    ctx.fillStyle = inkColor;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(text, c.width / 2, c.height / 2);
    return c.toDataURL('image/png');
  };

  const handleApply = () => {
    let finalDataUrl: string | null = null;
    if (tab === 'draw') {
      if (!hasStrokes || !canvasRef.current) return;
      finalDataUrl = canvasRef.current.toDataURL('image/png');
    } else if (tab === 'type') {
      if (!typedText.trim()) return;
      finalDataUrl = buildTypedSignaturePng();
    } else if (tab === 'upload') {
      if (!uploadedUrl) return;
      finalDataUrl = uploadedUrl;
    }

    if (!finalDataUrl) return;

    const record: SavedSignature | undefined = saveForReuse
      ? {
          id: generateId('sig'),
          label:
            tab === 'type'
              ? typedText.trim()
              : recordKind === 'initials'
                ? 'Saved Initials'
                : 'Saved Signature',
          kind: recordKind,
          dataUrl: finalDataUrl,
          createdAt: new Date().toISOString(),
        }
      : undefined;

    onPlaceSignature(finalDataUrl, record);
  };

  const canApply =
    (tab === 'draw' && hasStrokes) ||
    (tab === 'type' && Boolean(typedText.trim())) ||
    (tab === 'upload' && Boolean(uploadedUrl));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        id="acrobat-sign-modal"
        className="modal-window"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>
            <PenTool size={18} style={{ color: 'var(--spectrum-blue)' }} />
            Adobe Acrobat Fill &amp; Sign
          </h2>
          <button
            id="btn-close-sig-modal"
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close signature dialog"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Saved Signatures Quick Shelf */}
          {savedSignatures.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: 'var(--text-muted)',
                  marginBottom: 6,
                }}
              >
                SAVED SIGNATURES &amp; INITIALS (CLICK TO PLACE)
              </div>
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                {savedSignatures.map((sig) => (
                  <div
                    key={sig.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 10px',
                      border: '1px solid var(--border-default)',
                      borderRadius: 8,
                      background: '#ffffff',
                      flexShrink: 0,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onPlaceSignature(sig.dataUrl)}
                      style={{ padding: 0, display: 'flex', alignItems: 'center' }}
                      title={`Place ${sig.label}`}
                    >
                      <img
                        src={sig.dataUrl}
                        alt={sig.label}
                        style={{ height: 34, maxWidth: 120, objectFit: 'contain' }}
                      />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 24, height: 24, color: '#666' }}
                      onClick={() => onDeleteSavedSignature(sig.id)}
                      title="Delete saved signature"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Signature vs Initials Switch + Mode Tabs */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}
            className="sig-tabs"
          >
            <div style={{ display: 'inline-flex', gap: 6 }}>
              <button
                id="sig-tab-draw"
                type="button"
                className={`btn ${tab === 'draw' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setTab('draw')}
              >
                <PenTool size={14} /> Draw
              </button>
              <button
                id="sig-tab-type"
                type="button"
                className={`btn ${tab === 'type' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setTab('type')}
              >
                <Type size={14} /> Type
              </button>
              <button
                id="sig-tab-upload"
                type="button"
                className={`btn ${tab === 'upload' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setTab('upload')}
              >
                <Upload size={14} /> Image
              </button>
            </div>

            <div style={{ display: 'inline-flex', gap: 4 }}>
              <button
                type="button"
                className={`btn ${recordKind === 'signature' ? 'btn-secondary' : 'btn-ghost'}`}
                onClick={() => setRecordKind('signature')}
              >
                Signature
              </button>
              <button
                type="button"
                className={`btn ${recordKind === 'initials' ? 'btn-secondary' : 'btn-ghost'}`}
                onClick={() => setRecordKind('initials')}
              >
                Initials
              </button>
            </div>
          </div>

          {/* Ink Color Bar */}
          {tab !== 'upload' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 10,
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Ink Color:
                </span>
                <div className="color-swatch-row">
                  {INK_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      title={c.label}
                      className={`color-dot ${inkColor === c.value ? 'selected' : ''}`}
                      style={{ background: c.value }}
                      onClick={() => setInkColor(c.value)}
                    />
                  ))}
                </div>
              </div>

              {tab === 'draw' && (
                <button
                  id="btn-clear-sig-pad"
                  type="button"
                  className="btn btn-ghost"
                  onClick={clearCanvas}
                >
                  <Eraser size={14} /> Clear Pad
                </button>
              )}
            </div>
          )}

          {/* Tab 1: Draw */}
          {tab === 'draw' && (
            <div className="sig-draw-pad-wrap">
              <span className="sig-x-mark">✕</span>
              <div className="sig-baseline" />
              <canvas
                id="signature-draw-canvas"
                ref={canvasRef}
                className="sig-canvas"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
              />
            </div>
          )}

          {/* Tab 2: Type */}
          {tab === 'type' && (
            <div>
              <div className="field-group">
                <label htmlFor="sig-typed-input">
                  {recordKind === 'initials' ? 'Type your initials' : 'Type your full name'}
                </label>
                <input
                  id="sig-typed-input"
                  type="text"
                  className="spectrum-input"
                  value={typedText}
                  onChange={(e) => setTypedText(e.target.value)}
                  placeholder="Enter your name..."
                />
              </div>

              <div className="sig-font-grid">
                {SIGNATURE_FONTS.map((f, idx) => (
                  <button
                    key={f.name}
                    id={`sig-font-choice-${idx}`}
                    type="button"
                    className={`sig-font-option ${selectedFontIdx === idx ? 'selected' : ''}`}
                    style={{
                      fontFamily: f.css.includes('Source Serif')
                        ? '"Source Serif 4", Georgia, serif'
                        : f.css,
                      fontStyle: f.css.includes('italic') ? 'italic' : 'normal',
                      color: inkColor,
                    }}
                    onClick={() => setSelectedFontIdx(idx)}
                  >
                    {typedText || 'Signature'}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tab 3: Upload Image */}
          {tab === 'upload' && (
            <div>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 10,
                  fontSize: 12.5,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={removeWhiteBg}
                  onChange={(e) => setRemoveWhiteBg(e.target.checked)}
                />
                Automatically remove white paper background (transparent ink scan)
              </label>

              <label
                htmlFor="sig-upload-input"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  height: 150,
                  border: '1.5px dashed var(--border-strong)',
                  borderRadius: 8,
                  background: '#ffffff',
                  color: '#333333',
                  cursor: 'pointer',
                }}
              >
                {uploadedUrl ? (
                  <img
                    src={uploadedUrl}
                    alt="Uploaded signature preview"
                    style={{ maxHeight: 120, maxWidth: '88%', objectFit: 'contain' }}
                  />
                ) : (
                  <>
                    <Upload size={22} />
                    <span style={{ fontWeight: 600 }}>Click to upload PNG or JPG signature</span>
                  </>
                )}
              </label>
              <input
                id="sig-upload-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImageFile(f);
                }}
              />
            </div>
          )}

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              marginTop: 14,
              fontSize: 12.5,
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={saveForReuse}
              onChange={(e) => setSaveForReuse(e.target.checked)}
            />
            Save {recordKind} in browser for one-click reuse
          </label>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            id="btn-apply-signature"
            type="button"
            className="btn btn-primary"
            disabled={!canApply}
            onClick={handleApply}
          >
            Apply &amp; Place on Page
          </button>
        </div>
      </div>
    </div>
  );
};
