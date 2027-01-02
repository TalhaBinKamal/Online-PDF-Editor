"""Bangla editing checks. Run with Python Playwright and Chromium while the Vite dev server is running."""
import base64
import pathlib
import shutil
import sys

from playwright.sync_api import sync_playwright

LINES = [
    'আমার সোনার বাংলা, আমি তোমায় ভালোবাসি।',
    'ক্ষুদ্র প্রতিষ্ঠানের কর্তৃপক্ষ স্বাক্ষর করেছেন',
    'কি কে কৈ কো কৌ র্ক ক্র ত্র জ্ঞ ঙ্গ',
    'Invoice নম্বর ১২৩৪',
]
FONT = pathlib.Path(__file__).parent.parent / 'src/assets/fonts/noto-sans-bengali-400.ttf'

SPANS = """async data => {
  const engine = await import('/src/utils/pdfEngine.ts');
  const { source, pages } = await engine.loadPdfSource(Uint8Array.fromBase64(data));
  const spans = await engine.extractPageTextSpans(pages[0], { [source.sourceId]: source });
  return spans.map(span => span.str.normalize('NFC'));
}"""

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium') or None)

    # A PDF printed by a browser, which splits Bangla into many positioned glyphs.
    writer = browser.new_page()
    font = base64.b64encode(FONT.read_bytes()).decode()
    writer.set_content(
        f'<style>@font-face{{font-family:B;src:url(data:font/ttf;base64,{font})}}'
        'p{font:16px Arial,B}</style>' + ''.join(f'<p>{line}</p>' for line in LINES))
    writer.evaluate('document.fonts.ready')
    fixture = writer.pdf()

    page = browser.new_page(viewport={'width': 1500, 'height': 950})
    errors = []
    page.on('pageerror', lambda error: errors.append(error))
    page.set_default_timeout(10000)
    page.goto('http://localhost:5173')
    page.evaluate("import('/src/utils/bangla.ts').then(m => { window.bangla = m })")

    expected = page.evaluate("lines => lines.map(line => line.normalize('NFC'))", LINES)
    found = page.evaluate(SPANS, base64.b64encode(fixture).decode())
    assert found == expected, found
    print('Reading whole Bangla lines passed')

    # Painted order, as stored by files that carry no replacement text.
    for glyphs, text in [
        (['ি', 'ক'], 'কি'),
        (['ে', 'ক', 'া'], 'কো'),
        (['ক', 'র্', 'ম'], 'র্কম'),
        (['ি', 'ন্ত্র', 'ণ'], 'ন্ত্রিণ'),
    ]:
        got = page.evaluate(
            'glyphs => bangla.glyphsToLogicalText(glyphs.map(text => ({ text, logical: false })))', glyphs)
        assert got == text, (glyphs, got)
    print('Vowel order passed')

    page.locator('input[type=file]').first.set_input_files(
        {'name': 'bangla.pdf', 'mimeType': 'application/pdf', 'buffer': fixture})
    page.locator('#tool-btn-editText:visible,#pill-tool-editText:visible').first.click()
    page.locator('.pdf-detected-span').nth(1).click()
    editor = page.locator('.existing-text-input')
    editor.fill('শক্তি ও দৃষ্টিভঙ্গি')
    # Enter while an input method is composing finishes the word, not the edit.
    editor.evaluate("el => el.dispatchEvent(new KeyboardEvent('keydown', "
                    "{ key: 'Enter', bubbles: true, isComposing: true }))")
    assert editor.count() == 1
    editor.press('Enter')
    page.keyboard.press('Escape')
    page.keyboard.press('t')
    page.locator('#pdf-page-container-1').click(position={'x': 60, 'y': 400})
    page.keyboard.type('উজ্জ্বল “Hello” স্ত্রী\nদ্বিতীয় লাইন\nতৃতীয় লাইন\nচতুর্থ')
    page.keyboard.press('Control+f')
    page.locator('#topbar-search-input').fill('দৃষ্টি')
    page.wait_for_function("document.querySelector('.search-count-tag')?.textContent === '1/1'")
    print('Typing and search passed')

    with page.expect_download() as download:
        page.keyboard.press('Control+s')
    output = download.value.path().read_bytes()
    if len(sys.argv) > 1:
        pathlib.Path(sys.argv[1]).write_bytes(output)
    assert b'/Subtype /Image' not in output
    found = page.evaluate(SPANS, base64.b64encode(output).decode())
    wanted = [expected[0], *expected[2:], *page.evaluate(
        "lines => lines.map(line => line.normalize('NFC'))",
        ['শক্তি ও দৃষ্টিভঙ্গি', 'উজ্জ্বল “Hello” স্ত্রী', 'দ্বিতীয় লাইন', 'তৃতীয় লাইন', 'চতুর্থ'])]
    assert sorted(found) == sorted(wanted), found
    print('Exported Bangla can be read and edited again')
    assert not errors, errors
    browser.close()
