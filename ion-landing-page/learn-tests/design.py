# Accessibility (axe-core), code copying, keyboard use, search and the skill download.
# Usage: python3 learn-tests/design.py <path to axe.min.js>
import subprocess, sys, time, zipfile, re, io, posixpath, os
from playwright.sync_api import sync_playwright
ROOT = os.path.join(os.path.dirname(__file__), '..')
AXE = sys.argv[1]
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766', '--directory', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
BASE = 'http://localhost:8766/learn/'
results = []
def check(name, ok, detail=''):
    results.append(ok)
    if not ok: print('FAIL', name, detail)
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(permissions=['clipboard-read', 'clipboard-write'], accept_downloads=True)
        pg = ctx.new_page(); errors = []
        pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('console', lambda m: m.type == 'error' and not m.location.get('url', '').endswith(('/env-config.js', '/favicon.ico')) and errors.append(m.text + ' ' + m.location.get('url', '')))  # both come from the server in production
        def go(h):
            pg.goto(BASE + h); pg.wait_for_selector('#main h1'); pg.wait_for_timeout(150)
        pages = ['#/', '#/learn', '#/build/buyer', '#/build/seller', '#/topics', '#/search?q=signature', '#/repo', '#/overview', '#/troubleshooting', '#/resources', '#/skill', '#/glossary', '#/progress', '#/reference', '#/lesson/async', '#/lesson/signatures', '#/lab/transaction', '#/lab/payload/task/bad-enum', '#/lab/code/receive', '#/lab/spec']
        for width in (1280, 390):
            pg.set_viewport_size({'width': width, 'height': 800})
            for h in pages:
                go(h)
                pg.add_script_tag(path=AXE)
                v = pg.evaluate("axe.run({exclude:['.nav .pill.green']},{preload:false,runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']}).then(r=>r.violations.map(x=>x.id+' '+x.nodes.length+' '+x.nodes[0].target.join(' ')))")
                check(f'axe {width} {h}', not v, v)
                check(f'no sideways scroll {width} {h}', pg.evaluate('document.documentElement.scrollWidth<=innerWidth'))
                check(f'every code block has Copy {width} {h}', pg.evaluate("[...document.querySelectorAll('#main pre')].every(p=>p.parentElement.classList.contains('code'))"))
        pg.set_viewport_size({'width': 1280, 'height': 800})
        go('#/lesson/network'); want = pg.inner_text('#example pre code') if False else pg.evaluate("document.querySelector('#example pre').textContent")
        pg.click('#example .copy'); pg.wait_for_timeout(200)
        check('copy puts the exact code on the clipboard', pg.evaluate('navigator.clipboard.readText()') == want)
        check('copy button confirms', pg.inner_text('#example .copy') == 'Copied')
        check('lesson lists sidebar, prerequisites and pager', pg.is_visible('#side .sub') and 'Before this' in pg.inner_text('#main') and pg.is_visible('.pager'))
        pg.click('[data-jump=practise]'); check('jump opens practice', pg.is_visible('[data-ex]'))
        pg.click('.pager .next'); pg.wait_for_timeout(200); check('next lesson works', pg.url.endswith('#/lesson/async'))
        check('previous lesson offered', pg.is_visible('.pager a[href="#/lesson/network"]'))
        pg.keyboard.press('/');
        check('slash focuses search', pg.evaluate("document.activeElement.name") == 'q')
        pg.keyboard.type('signature'); pg.keyboard.press('Enter'); pg.wait_for_selector('[data-out] h2')
        check('header search finds the lesson', 'Digital signatures' in pg.inner_text('[data-out]'))
        go('#/overview'); check('diagram separates ACK from business response', len(pg.query_selector_all('.flow.two .ack')) == 2 and 'Business response' in pg.inner_text('.flow.two'))
        check('order flow drawn from the spec', '/on_confirm' in pg.inner_text('#main'))
        go('#/'); pg.reload(); pg.wait_for_selector('#main h1'); pg.keyboard.press('Tab'); check('skip link first', pg.evaluate("document.activeElement.className") == 'skip')
        # keyboard only: tab to "New to ION?" and open it
        for _ in range(30):
            pg.keyboard.press('Tab')
            if 'New to ION' in pg.evaluate('document.activeElement.textContent'): break
        pg.keyboard.press('Enter'); pg.wait_for_timeout(200); check('keyboard reaches the start', pg.url.endswith('#/learn'))
        pg.set_viewport_size({'width': 390, 'height': 800})
        go('#/lesson/async'); check('mobile menu and lesson list closed', not pg.is_visible('#mm') and not pg.is_visible('#side'))
        pg.click('.side-toggle'); check('Lessons button opens the list', pg.is_visible('#side a'))
        pg.keyboard.press('Escape'); check('Escape closes the list', not pg.is_visible('#side'))
        pg.click('.menu-toggle'); check('Menu opens the site links', pg.is_visible('#mm'))
        pg.keyboard.press('Escape'); check('Escape closes menu', not pg.is_visible('#mm'))
        pg.click('.navlinks >> text=Troubleshooting'); pg.wait_for_timeout(200); check('mobile navigation works', pg.url.endswith('#/troubleshooting'))
        # header and footer stay in step with the demo page, in both languages
        def chrome(url, lang):
            pg.goto(url + '?lang=' + lang); pg.wait_for_timeout(600)
            return pg.evaluate("""()=>({nav:[...document.querySelectorAll('#mm a,#mm button')].map(e=>e.textContent),
                foot:document.querySelector('footer.foot').innerText, brand:document.querySelector('.brand').innerText})""")
        pg.set_viewport_size({'width': 1280, 'height': 800})
        for lang in ('en', 'id'):
            demo, learn = chrome(BASE.replace('learn/', ''), lang), chrome(BASE, lang)
            check(f'header and footer match the demo ({lang})', demo == learn, (demo, learn))
        pg.click('.lang [data-l=en]'); check('language switches back', pg.inner_text('#mm a >> nth=0') == 'About ION')
        for width in (360, 781, 940, 1100, 1180, 1181, 1280):
            pg.set_viewport_size({'width': width, 'height': 800})
            for url in (BASE, BASE.replace('learn/', '')):
                pg.goto(url); pg.wait_for_timeout(400)
                check(f'header fits {width} {url}', pg.evaluate("document.documentElement.scrollWidth<=innerWidth && document.querySelector('nav.nav').offsetHeight<=73"))
        # download
        pg.set_viewport_size({'width': 1280, 'height': 800}); go('#/skill')
        with pg.expect_download() as d: pg.click('[data-download]')
        data = open(d.value.path(), 'rb').read()
        z = zipfile.ZipFile(io.BytesIO(data)); names = set(z.namelist())
        check('download name', d.value.suggested_filename == 'ion-developer-skill.zip')
        check('archive is intact', z.testzip() is None)
        for must in ('SKILL.md', 'VERSION.md', 'links.md', 'learning-path.md', 'known-issues.md', 'IMPORT.md'):
            check('contains ' + must, 'ion-developer/' + must in names)
        check('19 guides', sum(n.startswith('ion-developer/guides/') for n in names) == 19)
        head = z.read('ion-developer/SKILL.md').decode()
        check('SKILL.md front matter', re.match(r'---\nname: ion-developer\ndescription: .{40,1000}\n---\n', head) is not None)
        missing, secrets, html = [], [], []
        for n in names:
            text = z.read(n).decode()
            if re.search(r'BEGIN [A-Z ]*PRIVATE KEY|/\.env\b|AIza[0-9A-Za-z_-]{30}|ghp_[0-9A-Za-z]{30}', text): secrets.append(n)
            if not n.endswith('.md'): continue
            prose = re.sub(r'```.*?```|`[^`\n]*`', '', text, flags=re.S)
            if re.search(r'</?(p|ul|li|table|tr|td|div|b|code)\b|\[object|\bundefined\b\]|\{(ION|BKN|GEN|REC|ILL)\}', prose): html.append(n)
            for link in re.findall(r'\]\((?!https?:|mailto:|#)([^)]+)\)', prose) + re.findall(r'Full file: (\S+)', text):
                if posixpath.normpath(posixpath.join(posixpath.dirname(n), link)) not in names: missing.append((n, link))
        check('every relative link points to a file in the archive', not missing, missing[:5])
        check('no keys or env files', not secrets and not any('.env' in n for n in names), secrets)
        check('no leftover HTML in Markdown', not html, html)
        check('no page errors', not errors, errors[:5])
        b.close()
finally:
    srv.terminate()
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
