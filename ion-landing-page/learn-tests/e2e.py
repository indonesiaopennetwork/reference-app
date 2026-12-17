# Browser tests. Needs: pip install playwright && playwright install chromium; Node 20+.
import subprocess,time,json,re,sys,os
from playwright.sync_api import sync_playwright
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
srv=subprocess.Popen([sys.executable,'-m','http.server','8765','--bind','127.0.0.1'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1); B='http://127.0.0.1:8765/'
res=[]; errs=[]
def check(n,c): res.append((n,bool(c)))
try:
  with sync_playwright() as p:
    br=p.chromium.launch(); cx=br.new_context(viewport={'width':1360,'height':900}); pg=cx.new_page()
    pg.on('console',lambda m: errs.append((pg.url,m.text)) if m.type=='error' else None); pg.on('pageerror',lambda e: errs.append((pg.url,str(e))))
    pg.route(re.compile(r'fonts\.(googleapis|gstatic)'),lambda r:r.abort())
    def go(h): pg.goto(B+'learn/'+h); pg.wait_for_selector('#main h1'); pg.wait_for_timeout(60)
    lessons=None
    go('#/topics'); ids=sorted({a.get_attribute('href').split('/')[-1] for a in pg.query_selector_all('#main .rows a')})
    check('19 lessons listed under topics',len(ids)==19)
    for h in ['#/','#/learn','#/build/buyer','#/build/seller','#/topics','#/repo','#/overview','#/troubleshooting','#/resources','#/skill','#/glossary','#/progress','#/reference','#/lab/payload','#/lab/code','#/lab/spec','#/lab/transaction']+[f'#/lesson/{i}' for i in ids]:
        go(h); txt=pg.inner_text('#main')
        check('renders '+h, len(txt)>(100 if h in ('#/','#/topics') else 150) and 'undefined' not in txt.replace('targets undefined','') and '[object' not in txt and '{ION}' not in txt and '{REC}' not in txt)
    # lesson exercise + check -> states
    go('#/build/buyer')
    go('#/lesson/network')
    for i,v in enumerate([0,1,2,0]): pg.check(f'input[name=m{i}][value="{v}"]')
    pg.click('[data-ex] button'); check('exercise marks practised', pg.inner_text('[data-badge]').lower()=='practised')
    for i,v in enumerate([0,0,0]): pg.check(f'input[name=q{i}][value="{v}"]')
    pg.click('[data-check] button'); check('wrong answers explained, not demonstrated', 'Not yet' in pg.inner_text('[data-check]') and pg.inner_text('[data-badge]').lower()=='practised')
    for i,v in enumerate([1,1,0]): pg.check(f'input[name=q{i}][value="{v}"]')
    pg.click('[data-check] button'); check('knowledge check demonstrates', pg.inner_text('[data-badge]').lower()=='demonstrated')
    pg.reload(); pg.wait_for_selector('[data-badge]'); check('progress persists across reload', pg.inner_text('[data-badge]').lower()=='demonstrated')
    # order exercise
    go('#/build/buyer'); go('#/lesson/onix')
    want=['validateSign','addRoute','validateSchema','signAck']
    for pos,w in enumerate(want):
        while True:
            items=[x.inner_text() for x in pg.query_selector_all('.order li span')]; j=items.index(w)
            if j==pos: break
            pg.query_selector_all('.order [data-up]')[j].click()
    pg.click('[data-ex] > button.btn'); check('ordering exercise solvable', 'Correct' in pg.inner_text('[data-exfb]'))
    # widgets
    go('#/lesson/network'); pg.click('[data-part=reg]'); check('architecture diagram', 'public keys' in pg.inner_text('[data-widget=architecture]'))
    go('#/lesson/async'); pg.click('[data-a=send]'); pg.click('[data-a=ontime]'); pg.click('[data-a=dup]')
    check('async demo', pg.inner_text('[data-order]')=='Confirmed' and 'Same callback again' in pg.inner_text('.log'))
    go('#/lesson/registry'); pg.select_option('[data-widget=registry] select',label='ghost.example|k1|ed25519 (not registered)'); pg.click('[data-widget=registry] button'); check('registry unknown participant','Unknown participant' in pg.inner_text('[data-widget=registry]'))
    go('#/lesson/signatures'); pg.wait_for_selector('[data-a=sign]'); pg.click('[data-a=sign]'); pg.wait_for_selector('[data-out] pre'); pg.click('[data-a=verify]'); pg.wait_for_selector('.feedback'); a=pg.inner_text('[data-out]')
    pg.fill('[data-widget=signing] textarea','{"amount":1}'); pg.click('[data-a=verify]'); pg.wait_for_timeout(200)
    check('signature verify then fail on edit','Verified' in a and 'Verification failed' in pg.inner_text('[data-out]'))
    go('#/lesson/jsonld'); pg.click('[data-f=performanceMode]'); t=pg.inner_text('[data-info]'); check('field explorer', 'ion:' in t and 'https://' in t and 'attributes.yaml' in t)
    # first screen and navigation
    go('#/progress'); pg.click('[data-reset]'); pg.click('[data-reset]')
    go('#/'); check('first screen offers five choices', len(pg.query_selector_all('#main a.pick'))==5 and not pg.is_visible('#side'))
    pg.click('text=A buyer app'); pg.wait_for_selector('#main details.step'); check('journey opens one step', len(pg.query_selector_all('#main details.step[open]'))==1)
    check('prerequisites shown', 'Before you start' in pg.inner_text('#main'))
    pg.click('[data-start=existing]'); pg.wait_for_selector('[data-guide] table'); check('existing app guidance', 'contract.id' in pg.inner_text('[data-guide]'))
    pg.click('[data-start=new]'); check('new app guidance', 'reference buyer' in pg.inner_text('[data-guide]'))
    pg.click('#main a.btn.green'); pg.wait_for_selector('#side .side-title'); check('side shows only journey steps', len(pg.query_selector_all('#side > a'))==6 and pg.is_visible('[data-ex]'))
    go('#/learn'); pg.click('#main a.btn.green'); pg.wait_for_selector('[data-practise]'); check('learner is not made to practise', not pg.is_visible('[data-ex]'))
    go('#/topics'); pg.fill('[data-q]','signature'); check('topic search', 'Digital signatures' in pg.inner_text('[data-out] .rows li:first-child'))
    go('#/repo'); check('repository guide', len(pg.query_selector_all('#main .folders li'))==11)
    pg.click('text=Follow a normal order'); pg.wait_for_selector('[data-detail] .panel'); check('repository task opens file', 'pattern.yaml' in pg.inner_text('[data-detail]'))
    go('#/build/buyer'); check('reading time on path', 'min reading, plus exercises' in pg.inner_text('[data-time]'))
    check('build refresher has five topics', len(pg.query_selector_all('[data-refresh]'))==5 and not pg.is_visible('#r-keys'))
    pg.click('[data-refresh=keys]'); check('refresher opens in place', pg.is_visible('#r-keys') and 'developer.mozilla.org' in pg.get_attribute('#r-keys a','href'))
    pg.click('[data-refresh=json]'); check('one topic open at a time', pg.is_visible('#r-json') and not pg.is_visible('#r-keys'))
    pg.click('[data-refresh=json]'); check('refresher closes', not pg.is_visible('#r-json'))
    go('#/learn'); check('learn refresher has no docker', len(pg.query_selector_all('[data-refresh]'))==4)
    # transaction lab
    go('#/lab/transaction/order/0'); n=int(re.search(r'of (\d+)',pg.inner_text('#main')).group(1))
    for i in range(1,n):
        pg.click('[data-nav=next]'); pg.wait_for_function(f"document.querySelector('#main').innerText.includes('Step {i+1} of')")
    check('steps through whole order', pg.inner_text('[data-detail] h2')=='on_reconcile')
    pg.click('[data-nav=reset]'); pg.wait_for_function("document.querySelector('#main').innerText.includes('Step 1 of')")
    pg.click('[data-nav=play]'); pg.wait_for_timeout(3500); check('play advances','Step 2 of' in pg.inner_text('#main')); pg.click('[data-nav=play]'); pg.wait_for_timeout(3500); check('pause holds','Step 2 of' in pg.inner_text('#main'))
    go('#/lab/transaction/order/6'); pg.wait_for_function("document.querySelector('[data-sig]').innerText.includes('Verified')")
    pg.select_option('[data-view]','BAP'); check('buyer view','you receive' in pg.inner_text('.seq'))
    pg.click('text=Learn this concept'); pg.wait_for_selector('text=Back to your transaction step'); pg.click('text=Back to your transaction step'); pg.wait_for_selector('[data-detail] h2')
    check('returns to same step', pg.url.endswith('#/lab/transaction/order/6') and pg.inner_text('[data-detail] h2')=='on_confirm')
    pg.click('[data-fail=signature]'); pg.check('input[name=fail][value="2"]'); pg.click('[data-failout] button'); check('failure injection feedback','Correct' in pg.inner_text('[data-failout]'))
    for f in ['cancel','cancel-preview','cancel-partial','cancel-rejected','cancel-seller','update','grievance','reconciliation']:
        go(f'#/lab/transaction/{f}/0'); check('flow '+f, pg.inner_text('[data-detail] h2'))
    # payload tasks
    ex=json.load(open('learn/data/examples.json'))
    fixes={'missing-field':('storefront/init',None),'bad-enum':('storefront/on_init',None),'wrong-total':('storefront/on_select',None)}
    for t,(e,_) in fixes.items():
        go(f'#/lab/payload/task/{t}'); pg.click('[data-validate]'); a=pg.inner_text('[data-result]')
        pg.fill('#pl',json.dumps(ex[e]['data'])); pg.click('[data-validate]'); b=pg.inner_text('[data-result]')
        check(f'payload task {t}: broken fails, fix passes','Not passed' in a and 'Task passed' in b)
        if 'Task passed' not in b: print(t,b[:900])
    pg.fill('#pl','{"a":'); pg.click('[data-validate]'); check('invalid JSON reported','Not valid JSON' in pg.inner_text('[data-result]'))
    # coding labs in the worker
    import subprocess as sp
    sols=json.loads(sp.check_output(['node','--input-type=module','-e',"import L from './learn/content/codelabs.js';console.log(JSON.stringify(L.map(l=>[l.id,l.solution])))"]))
    for i,sol in sols:
        go(f'#/lab/code/{i}'); pg.click('[data-run]'); pg.wait_for_selector('[data-out] .feedback',timeout=15000); a=pg.inner_text('[data-out]')
        pg.fill('#src',sol); pg.click('[data-run]'); pg.wait_for_function("document.querySelector('[data-out] .feedback.ok')!==null",timeout=15000) if True else None
        m=re.search(r'(\d+) of (\d+)',a); b=re.search(r'(\d+) of (\d+)',pg.inner_text('[data-out]'))
        check(f'code lab {i}', m.group(1)!=m.group(2) and b.group(1)==b.group(2))
    go('#/lab/code/receive'); pg.fill('#src','function receive(){ while(true){} }'); pg.click('[data-run]'); pg.wait_for_selector('text=Stopped after 5 seconds',timeout=15000); check('endless loop stopped',True)
    # spec lab
    go('#/lab/spec')
    paths=json.loads(sp.check_output(['node','--input-type=module','-e',"import {SPEC_FIND} from './learn/content/tasks.js';console.log(JSON.stringify(SPEC_FIND.map(f=>f.a[0])))"]))
    files={f['p'] for f in json.load(open('learn/data/files.json'))}
    check('spec task paths exist', all(x in files for x in paths))
    for i,x in enumerate(paths): pg.fill(f'input[data-i="{i}"]',x)
    pg.click('[data-find] button')
    pg.click('[data-worked]'); a=pg.inner_text('[data-wout]'); pg.click('[data-solve]'); pg.click('[data-worked]'); b=pg.inner_text('[data-wout]')
    check('spec worked change', 'of 8 checks' in a and '8 of 8' not in a and '8 of 8' in b)
    if '8 of 8' not in b: print(b)
    for v in [1,2,4]: pg.check(f'input[name=brk][value="{v}"]')
    pg.click('[data-break] button'); pg.wait_for_timeout(100)
        # reference search
    for q,exp in [('confirm','patterns/storefront/v1/confirm.json'),('IONPayment','Payment'),('leaveAtDoor','attributes.yaml'),('ion-beckn','ion-beckn.yaml')]:
        go('#/reference'); pg.fill('[data-q]',q); top=pg.inner_text('[data-list]')[:700]; check(f'search {q}', exp in top)
        if exp not in top: print(q,top)
    pg.query_selector('[data-list] button').click(); check('file detail with GitHub link', pg.query_selector('[data-detail] a[href*="github.com/indonesiaopennetwork/ion-specs/blob/"]'))
    go('#/glossary'); pg.fill('[data-q]','nack'); check('glossary search', pg.inner_text('[data-list]').startswith('NACK'))
    go('#/progress'); pg.click('[data-reset]'); pg.click('[data-reset]'); check('progress reset','No lab tasks passed yet' in pg.inner_text('#main') and 'Demonstrated' not in pg.inner_text('#main'))
    # keyboard
    pg.goto('about:blank'); go('#/'); pg.keyboard.press('Tab'); check('first tab is skip link', pg.evaluate('document.activeElement.className')=='skip')
    # demo page
    pg.goto(B); pg.wait_for_load_state()
    check('nav link', pg.is_visible('.learn-nav')); check('12 learn-this links', len(pg.query_selector_all('.learnit'))==12)
    hrefs=[a.get_attribute('href') for a in pg.query_selector_all('.learnit')]
    pg.click('.lang button[data-l=id]'); check('Indonesian labels', pg.inner_text('.learn-nav')=='Pelajari ION' and 'Pelajari ini' in pg.inner_text('#flow')); pg.click('.lang button[data-l=en]')
    for h in hrefs:
        pg.goto(B+h); pg.wait_for_selector('#main h1'); check('demo deep link '+h, pg.inner_text('#main h1') not in ('What do you want to do?','Lesson not found'))
    pg.goto(B+'learn/#/lesson/catalog?from=flow-crawl'); pg.wait_for_selector('text=Back to the demo flow'); pg.click('text=Back to the demo flow'); pg.wait_for_load_state(); check('back to demo flow', pg.url.endswith('#flow-crawl'))
    # layout
    for w in [360,390,768,1024,1180,1360]:
        pg.set_viewport_size({'width':w,'height':800})
        for h in ['','learn/','learn/#/lesson/network','learn/#/lab/transaction/order/6','learn/#/lab/payload','learn/#/lab/code/receive','learn/#/reference','learn/#/lab/spec','learn/#/build/buyer','learn/#/repo','learn/#/topics']:
            pg.goto(B+h); pg.wait_for_selector('h1'); pg.wait_for_timeout(120)
            o=pg.evaluate('document.documentElement.scrollWidth-window.innerWidth');
            if o>1: check(f'no horizontal overflow {w} {h or "demo"} (+{o})',False)
    pg.set_viewport_size({'width':390,'height':800}); go('#/build/buyer'); go('#/lesson/async'); pg.click('.side-toggle'); check('mobile lesson list opens', pg.is_visible('#side a'))
    br.close()
finally:
  srv.terminate()
print(f'{sum(c for _,c in res)}/{len(res)} passed')
for n,c in res:
    if not c: print('FAIL',n)
# Expected locally: fonts are blocked by this test, and env-config.js only exists in the container.
bad=[e for e in errs if 'ERR_FAILED' not in e[1] and not ('404' in e[1] and '/learn/' not in e[0])]
for e in bad[:15]: print('ERR',e)
sys.exit(1 if bad or not all(c for _,c in res) else 0)
