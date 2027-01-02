# Potro — Browser PDF Editor

**Potro** (পত্র, Bangla for "letter" or "document") is a PDF editor, signer, form builder and page organizer for **Bangla and English**. It runs entirely in the browser: every document is rendered, edited and exported on your device, and files are never uploaded. Built with **React 19**, **TypeScript**, **Vanilla CSS**, **Mozilla PDF.js (`pdfjs-dist`)**, **`pdf-lib`** and **HarfBuzz**.

---

## Key Capabilities

### 1. Edit a PDF
- **Edit Existing PDF Text Inline**: Automatically detects text blocks and font metrics on any PDF page so you can click existing headings, clauses, dates, or figures to edit and replace them directly on the canvas.
- **Add Rich Text Boxes**: Insert new multi-line text boxes with `Helvetica`, `Times Roman`, or `Courier` font families, font sizes (`7–72 pt`), **Bold**, *Italic*, Underline, Left/Center/Right alignment, text colors, and optional whiteout background masks.
- **Bangla Text**: Existing Bangla lines open as whole, correctly ordered text. Edits, text boxes, watermarks, headers, footers and form values export as real Bangla text that stays searchable, selectable and editable. Edited Bangla lines use Noto Sans Bengali or Noto Serif Bengali. Files that use older non-Unicode fonts such as SutonnyMJ are not converted to Unicode.
- **Insert Images**: Embed PNG, JPEG, or WebP graphics anywhere on a page with drag-and-drop positioning and 8-handle resizing.
- **Crop Pages**: Marquee-crop any page interactively and restore original page bounds at any time.
- **Watermarks & Headers/Footers**: Apply diagonal or horizontal watermarks (`CONFIDENTIAL`, `DRAFT`, `APPROVED`, or custom text) and dynamic headers, footers, and page numbering (`{{page}}`, `{{total}}`, `{{date}}`).

### 2. Fill & Sign
- **3 Signature Creation Modes**:
  - **Draw**: Smooth quadratic-Bezier signature pad in Jet Black, Fountain Navy, or Crimson Ink.
  - **Type**: Instant calligraphic signatures across 4 script typefaces (`Caveat`, `Dancing Script`, `Great Vibes`, `Source Serif 4 Italic`).
  - **Upload Image**: Upload a photographed signature with automatic white-background removal for transparent ink scans.
- **Reusable Signatures & Initials**: Persist signatures locally for one-click placement across documents, alongside quick Checkmarks (`✓`), Crossmarks (`✕`), and Date stamps.

### 3. Comment, Markup & Redact
- **Text & Area Markup**: Highlight, Underline, and Strikethrough overlays.
- **Sticky Note Comments**: Collapsible sticky-note pins with reviewer timestamps and a synchronized **Comments & Edits** right-hand panel.
- **Vector Drawing & Callouts**: Freehand ink pen, Eraser, Rectangles, Ellipses, Lines, and Vector Arrows.
- **Official Stamps**: One-click `APPROVED`, `CONFIDENTIAL`, `DRAFT`, `FINAL`, `SIGN HERE`, `REVIEWED`, and `VOID` badges.
- **Redaction**: PDF and PNG exports flatten pages containing any redaction mark into images, including marks awaiting confirmation. Text and forms on those pages lose interactivity. Plain text export skips those pages. The editable original and document metadata remain unchanged. Review the exported copy before sharing.

### 4. Prepare Interactive Forms (AcroForm)
- Place real interactive PDF form widgets (**Text Input**, **Checkbox**, and **Dropdown Select**) compiled directly into the exported PDF's `AcroForm` dictionary via `pdf-lib`.

### 5. Organize, Merge, Split & Convert
- **Organize Pages Studio**: Visual thumbnail grid to reorder pages, rotate ±90°, duplicate pages, delete pages, or insert blank US Letter pages.
- **Combine / Merge Files**: Merge multiple PDFs and images (`PNG`, `JPG`, `WebP`) in custom order into one unified PDF.
- **Split & Extract**: Extract selected pages or custom page-range expressions (e.g., `1-2, 4`) into standalone PDF files.
- **Multi-Format Export**: Download lossless edited `.pdf`, export high-DPI page `.png` snapshots, export extracted `.txt`, or print directly.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl / Cmd + Z` | Undo (`50`-step snapshot history) |
| `Ctrl / Cmd + Y` or `Ctrl + Shift + Z` | Redo |
| `Ctrl / Cmd + S` | Compile & Download Edited PDF |
| `Ctrl / Cmd + F` | Full-Text Search across all PDF pages |
| `V` | Select & Move Tool |
| `H` | Pan / Hand Tool |
| `T` | Add Text Box Tool |
| `Delete` / `Backspace` | Delete selected annotation |
| `Escape` | Deselect active item & return to Select tool |

---

## Getting Started Locally

```bash
# 1. Install dependencies (automatically syncs the PDF.js Web Worker to public/)
npm install

# 2. Launch the development server
npm run dev

# 3. Run static analysis & production bundle build
npm run lint
npm run build
```

---

## Project Structure

```text
src/
├── components/
│   ├── BrandLogo.tsx            # Brand mark
│   ├── DecorationsModal.tsx     # Watermark, Header/Footer, Metadata & Merge modals
│   ├── HomeHub.tsx              # Drag-and-drop hero, 12 Quick Tools & Recent files
│   ├── LeftToolsDrawer.tsx      # Categorized "All tools" drawer & floating quick-tool rail
│   ├── OrganizePagesModal.tsx   # Multi-page grid organizer, rotator & range splitter
│   ├── PdfPageCanvas.tsx        # HiDPI PDF.js canvas, inline text span editor & SVG/DOM layers
│   ├── RightPanels.tsx          # Page Thumbnails, Comments list, Full-text Search & Export rail
│   └── SignatureModal.tsx       # Draw / Type / Upload transparent-scan e-signature studio
├── types/
│   └── pdf.ts                   # Strongly typed document, page, annotation & history schema
├── utils/
│   ├── pdfEngine.ts             # PDF.js rendering, text span extraction & thumbnails
│   ├── pdfExport.ts             # pdf-lib export, loaded on first use
│   ├── bangla.ts                # Bangla text order, search keys & script runs
│   ├── banglaWriter.ts          # HarfBuzz shaping & Bangla font embedding for export
│   ├── samplePdf.ts             # Built-in 2-page Sample Enterprise Agreement & Blank PDF generator
│   └── storage.ts               # IndexedDB recent documents & localStorage signature persistence
├── App.tsx                      # Application controller, menubar, formatting ribbon & shortcuts
└── index.css                    # Light & Dark CSS design system
```

### Browser smoke test

With Python Playwright and Chromium installed, run `npm run dev` on port 5173 and `python tests/editor_smoke.py` in a second terminal. The test generates a 24-page PDF locally. Run `python tests/bangla_smoke.py` the same way to check Bangla reading, typing, search and export.
