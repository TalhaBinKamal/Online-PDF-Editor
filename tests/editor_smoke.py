"""Run with Python Playwright and Chromium while the Vite dev server is running."""
import base64
import shutil
import subprocess

from playwright.sync_api import sync_playwright

fixture = subprocess.check_output(["node", "--input-type=module", "-e", """
    import { PDFDocument } from 'pdf-lib';
    const doc = await PDFDocument.create();
    for (let i = 1; i <= 24; i++) {
      doc.addPage([600, 800]).drawText('Private' + i, { x: 40, y: 700, size: 20 });
    }
    process.stdout.write(await doc.save());
"""])

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.goto("http://localhost:5173")
    page.set_default_timeout(10000)
    page.evaluate("""async data => {
      const engine = await import('/src/utils/pdfEngine.ts');
      const { source, pages, metadata } = await engine.loadPdfSource(Uint8Array.fromBase64(data));
      const options = {
        pages: pages.slice(0, 2), sources: { [source.sourceId]: source }, metadata,
        watermark: {}, headerFooter: {},
        annotations: [{
          id: 'r', pageId: pages[0].id, kind: 'redact', x: 0, y: .08, width: .5, height: .1,
        }],
      };
      const canvas = await engine.renderEditedPage(options, 0);
      const pixel = canvas.getContext('2d').getImageData(100, 180, 1, 1).data;
      if (pixel.join() !== '0,0,0,255') throw Error('Mask missing');
      const output = await engine.loadPdfSource(await engine.exportEditedPdfBytes(options));
      const texts = [];
      for (const page of output.pages) {
        const spans = await engine.extractPageTextSpans(page, { [output.source.sourceId]: output.source });
        texts.push(spans.map(span => span.str).join(''));
      }
      if (texts.join('/') !== '/Private2') throw Error('Unexpected exported text: ' + texts);
    }""", base64.b64encode(fixture).decode())
    page.locator('input[type=file]').first.set_input_files({
        "name": "sample.pdf", "mimeType": "application/pdf", "buffer": fixture,
    })
    page.locator('#tool-btn-editText:visible,#pill-tool-editText:visible').first.click()
    page.locator('#pdf-page-container-1 .pdf-detected-span').click()
    page.locator('.existing-text-input').fill('Updated')
    page.keyboard.press('Enter')
    page.keyboard.press('Control+z')
    page.locator('#pdf-page-container-1 .pdf-detected-span').wait_for()
    page.keyboard.press('Control+y')
    assert page.locator('.existing-text-span').inner_text() == 'Updated'
    print('Undo/redo passed')
    page.locator('#btn-topbar-search').click()
    page.locator('#topbar-search-input').fill('Private')
    page.wait_for_function("document.querySelector('.search-count-tag')?.textContent==='1/23'")
    print('Search passed')
    page.locator('#pdf-page-container-24').scroll_into_view_if_needed()
    page.locator('#pdf-page-container-24 .pdf-detected-span').wait_for()
    print('Mounted canvases:', page.locator('.pdf-render-canvas').count())
    assert page.locator('.pdf-render-canvas').count() < 6
    if not page.locator('#right-thumb-page-1').count():
        page.locator('#rail-btn-thumbnails').click()
    page.locator('#right-thumb-page-1').hover()
    page.locator('#right-thumb-page-1 [title="Duplicate page"]').click()
    assert page.locator('#pdf-page-container-2 .existing-text-span').inner_text() == 'Updated'
    print('Duplicate passed')
    page.evaluate("window.open = () => null")
    with page.expect_download() as download:
        page.locator("#btn-topbar-print").click()
    assert download.value.path().read_bytes().startswith(b"%PDF-")
    assert not errors, errors
    browser.close()
