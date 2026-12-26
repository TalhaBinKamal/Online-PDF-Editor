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
    # Use pointer gestures on the actual page so a layer blocking hit testing fails the test.
    page.set_viewport_size({"width": 1600, "height": 1050})
    if not page.locator('#tool-btn-draw').is_visible():
        page.locator('#btn-toggle-all-tools').click()
    first = page.locator('#pdf-page-container-1')
    first.scroll_into_view_if_needed()
    first.locator('canvas').wait_for()
    page.keyboard.press('Escape')
    page.locator('#tool-btn-draw').click()
    box = first.bounding_box()
    x, y = box['x'], box['y']

    def drag(left, top, dx, dy):
        page.mouse.move(left, top)
        page.mouse.down()
        page.mouse.move(left + dx, top + dy, steps=8)
        page.mouse.up()

    def drag_handle(selector, dx, dy):
        handle = first.locator(selector).bounding_box()
        drag(handle['x'] + handle['width']/2, handle['y'] + handle['height']/2, dx, dy)

    drag(x + 100, y + 220, 120, 60)
    assert page.locator('#btn-select-move').get_attribute('aria-pressed') == 'true'
    assert first.locator('.ann-box.selected .resize-handle').count() == 8
    ink = first.locator('path.vector-hit')
    original = ink.bounding_box()
    drag(x + 160, y + 250, 50, 30)
    assert ink.count() == 1
    assert abs(ink.bounding_box()['x'] - original['x'] - 50) < 2
    drag_handle('.resize-handle.se', 50, 30)
    assert abs(ink.evaluate("el => el.getBBox().width") - 170) < 2
    page.keyboard.press('Control+z')
    assert abs(ink.evaluate("el => el.getBBox().width") - 120) < 2
    page.keyboard.press('Control+y')
    page.mouse.click(x + 235, y + 295)
    assert first.locator('.ann-box.selected .resize-handle').count() == 8
    page.get_by_text('Draw again', exact=True).click()
    page.locator('#btn-select-move').click()
    page.locator('#tool-btn-line').click()
    drag(x + 100, y + 410, 150, 0)
    assert first.locator('.endpoint').count() == 2
    drag(x + 175, y + 410, 40, 30)
    line = first.locator('line.vector-hit')
    assert abs(float(line.get_attribute('x1')) - 140) < 2
    drag_handle('[title="Move end"]', 50, 60)
    assert abs(float(line.get_attribute('y2')) - 500) < 2
    shape = page.get_by_label('Shape type')
    shape.select_option('arrow')
    assert first.locator('line[marker-end]').count() == 1
    page.locator('#tool-btn-rect').click()
    drag(x + 360, y + 240, 110, 80)
    assert first.locator('.ann-box.selected .resize-handle').count() == 8
    drag(x + 400, y + 280, 25, 25)
    drag_handle('.resize-handle.se', 30, 20)
    shape.select_option('ellipse')
    selected = first.locator('.ann-box.selected')
    assert abs(selected.bounding_box()['width'] - 140) < 2
    assert abs(selected.bounding_box()['x'] - x - 385) < 2
    assert selected.locator('[style*="border-radius: 50%"]').count() == 1
    print('Ink, line, arrow, rectangle and ellipse edits passed')
    page.evaluate("window.open = () => null")
    with page.expect_download() as download:
        page.locator("#btn-topbar-print").click()
    assert download.value.path().read_bytes().startswith(b"%PDF-")
    page.evaluate("""async data => {
      const engine = await import('/src/utils/pdfEngine.ts');
      const { source, pages } = await engine.loadPdfSource(Uint8Array.fromBase64(data));
      const canvas = document.createElement('canvas');
      await engine.renderManagedPageToCanvas(pages[0], { [source.sourceId]: source }, canvas, 1);
      const ctx = canvas.getContext('2d');
      function hasStroke(x, y) {
        const pixels = ctx.getImageData(x - 3, y - 3, 7, 7).data;
        return pixels.some((value, i) => i % 4 === 0 && value < 160);
      }
      if (!hasStroke(235, 295) || !hasStroke(240, 470) || !hasStroke(455, 265)) {
        throw Error('Missing transformed ink, arrow or ellipse in exported PDF');
      }
      if (hasStroke(110, 225) || hasStroke(175, 410)) {
        throw Error('Old drawing still present in exported PDF');
      }
    }""", base64.b64encode(download.value.path().read_bytes()).decode())
    print('Exported geometry passed')
    assert not errors, errors
    browser.close()
