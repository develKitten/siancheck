// 실제 Chrome E2E (headless + DevTools Protocol, 외부 패키지 없음)
// 실행: node tests/e2e.cdp.js (EVID_DIR로 결과 폴더, CHROME_PATH로 Chrome 경로 지정)
// 랜딩에 쓰는 제품 화면 다시 만들기: node tests/e2e.cdp.js --assets
// 링크 미리보기 카드와 PNG 아이콘 다시 만들기: node tests/e2e.cdp.js --og
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server.js');

const APP = path.resolve(__dirname, '..');
const OG = process.argv.includes('--og');
const ASSETS = OG || process.argv.includes('--assets');
const EVID = path.resolve(process.env.EVID_DIR || path.join(APP, '..', 'evidence'));
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'siancheck-e2e-'));
const DL = path.join(TMP, 'download');
const WIDTHS = [1440, 1280, 1024, 768, 430, 390, 360];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
function check(id, name, pass, observed) {
  results.push({ id, name, pass: !!pass, observed });
  console.log((pass ? 'PASS' : 'FAIL') + ' [' + id + '] ' + name + (pass || observed === undefined ? '' : ' :: ' + JSON.stringify(observed)));
}
async function until(fn, label, ms) {
  const end = Date.now() + (ms || 6000);
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('시간 초과: ' + label);
    await sleep(40);
  }
}

class Page {
  constructor(cdp, sessionId) { Object.assign(this, { cdp, sessionId, errors: [], requests: [] }); }
  send(method, params) { return this.cdp.send(method, params, this.sessionId); }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval: ' + ((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text) + ' :: ' + expression.slice(0, 140));
    return r.result.value;
  }
  wait(expr, label, ms) { return until(() => this.eval('!!(' + expr + ')').catch(() => false), label || expr, ms); }
  async viewport(w) {
    const mobile = w <= 760;
    await this.send('Emulation.setDeviceMetricsOverride', { width: w, height: mobile ? 844 : 900, deviceScaleFactor: 1, mobile });
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: 1 });
    await sleep(120);
  }
  async goto(url) { await this.send('Page.navigate', { url }); await sleep(120); await this.ready(); }
  async reload() { await this.send('Page.reload'); await sleep(200); await this.ready(); }
  async ready() {
    await this.wait(`document.readyState==='complete' && (!document.querySelector('#stage') || (window.__siancheck && Object.values(window.__siancheck.images).every(i=>i.status!=='loading')))`, '화면 준비', 15000);
    await this.eval('document.fonts.ready.then(()=>true)');
    await sleep(80);
  }
  async click(sel) {
    const [x, y] = await this.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)throw new Error('요소 없음');e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect();if(!r.width)throw new Error('보이지 않음');return [r.x+r.width/2,r.y+r.height/2]})()`);
    await this.clickAt(x, y);
  }
  mouse(type, x, y, buttons) { return this.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons: buttons || 0, clickCount: type === 'mouseMoved' ? 0 : 1 }); }
  async clickAt(x, y) { await this.mouse('mouseMoved', x, y); await this.mouse('mousePressed', x, y, 1); await this.mouse('mouseReleased', x, y); await sleep(80); }
  async type(sel, text) { await this.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.focus();e.select&&e.select()})()`); await this.send('Input.insertText', { text }); await sleep(30); }
  async shot(dir, file, options) {
    const { full, clip, webp } = options || {};
    await sleep(250);
    let area = clip;
    if (full) {
      // 지연 로딩 이미지를 모두 불러온 뒤 맨 위에서 찍는다
      await this.eval(`(async()=>{for(const i of document.images){i.loading='eager';await i.decode().catch(()=>{})}window.scrollTo(0,0)})()`);
      const [w, h] = await this.eval('[document.documentElement.clientWidth, Math.ceil(document.documentElement.scrollHeight)]');
      area = { x: 0, y: 0, width: w, height: h, scale: 1 };
    }
    const r = await this.send('Page.captureScreenshot', { format: webp ? 'webp' : 'png', quality: webp ? 86 : undefined, captureBeyondViewport: !!full, clip: area });
    fs.writeFileSync(path.join(dir, file), Buffer.from(r.data, 'base64'));
  }
  // 가로 넘침, 화면 이탈, 글자 잘림, 요소 겹침
  layout() {
    return this.eval(`(()=>{
      const W=document.documentElement.clientWidth,out=[];
      if(document.documentElement.scrollWidth>W)out.push('가로 넘침 '+document.documentElement.scrollWidth+'>'+W);
      const modal=document.querySelector('.backdrop:not([hidden]) .modal'),demo=!!document.querySelector('#stage');
      const sel=modal?'h2,h3,p,li,button,a,input:not([type=file]):not([type=radio]),select':demo?'.demo-text,.demo-bar a,.demo-bar button,.topbar button,.topbar select,.wordmark,.approved-badge,.canvas-meta button,#metaInfo,.canvas-title,.m-hint,.toolbar button,.panel-title,.panel-head button,.kpi-btn,.filters-row button:not(.search-clear),.filters-row input,.card-foot>*:not(.card-actions),.card-actions>*,.panel-foot>span':'h1,h2,h3,p,li,a,button,input,select,img,label,figcaption,.foot span,.foot strong';
      const els=[...(modal||document).querySelectorAll(sel)].filter(e=>{const r=e.getBoundingClientRect();return e.offsetParent!==null&&r.width>1&&r.height>1&&getComputedStyle(e).visibility!=='hidden'&&!e.classList.contains('skip')&&!e.closest('.menu')&&!e.classList.contains('sr-only')});
      const name=e=>(e.id?'#'+e.id:e.className?'.'+e.className:e.tagName)+' '+(e.textContent||'').trim().slice(0,18),rs=els.map(e=>[e,e.getBoundingClientRect()]);
      const zone=e=>e.closest('.top')?'top':e.closest('.panel-body')?'list':e.closest('.topbar')?'topbar':'';
      for(const [e,r] of rs){if(r.left<-.5||r.right>W+.5)out.push('화면 이탈 '+name(e));if(/^(BUTTON|A)$/.test(e.tagName)&&e.scrollWidth>e.clientWidth+1&&e.clientWidth)out.push('글자 잘림 '+name(e))}
      for(let i=0;i<rs.length;i++)for(let j=i+1;j<rs.length;j++){const [a,p]=rs[i],[b,q]=rs[j];if(a.contains(b)||b.contains(a)||zone(a)!==zone(b))continue;
        const x=Math.min(p.right,q.right)-Math.max(p.left,q.left),y=Math.min(p.bottom,q.bottom)-Math.max(p.top,q.top);if(x>1&&y>1)out.push('겹침 '+name(a)+' / '+name(b))}
      return out})()`);
  }
  // 영어 화면에 남은 한글. 언어 전환 버튼의 aria-label("한국어")만 제외한다
  hangul() {
    return this.eval(`(()=>{const out=new Set(),han=/[가-힣]/,w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
      const add=s=>{s=String(s||'').replace(/#6 홍길동 · 수정|홍길동/g,'').trim();if(han.test(s)&&s!=='한국어')out.add(s.slice(0,80))};
      while(w.nextNode())if(!/SCRIPT|STYLE/.test(w.currentNode.parentElement.tagName)&&!w.currentNode.parentElement.closest('#card-PIN-06 .body'))add(w.currentNode.data);
      for(const e of document.querySelectorAll('*'))for(const n of ['aria-label','title','placeholder','alt'])if(e.hasAttribute(n))add(e.getAttribute(n));
      for(const e of document.querySelectorAll('input[type=text],textarea'))add(e.value);
      add(document.title);return [...out]})()`);
  }
}

// 랜딩에 싣는 제품 화면. 승인서는 인쇄용 문서를 화면에 펼쳐 찍는다
async function makeAssets(page, base) {
  const dir = path.join(APP, 'public', 'assets');
  for (const lang of ['ko', 'en']) {
    await page.viewport(1440);
    await page.goto(base + '/demo?lang=' + lang);
    await page.eval(`(()=>{localStorage.removeItem('siancheck.workspace.v1')})()`);
    await page.reload();
    await page.shot(dir, `pins-${lang}.webp`, { webp: true, clip: { x: 0, y: 36, width: 1440, height: 864, scale: 1 } });
    await page.viewport(784);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await sleep(300);
    await page.shot(dir, `feedback-${lang}.webp`, { webp: true, clip: { x: 1048, y: 92, width: 392, height: 320, scale: 1 } });
    await page.click('[data-view="slider"]');
    await page.ready();
    const [x, y] = await page.eval(`(()=>{const r=document.querySelector('.frame .imgbox').getBoundingClientRect();return [r.x+r.width/2,r.y]})()`);
    await page.shot(dir, `compare-${lang}.webp`, { webp: true, clip: { x: Math.round(x - 294), y: Math.round(y), width: 588, height: 480, scale: 2 / 3 } });
    await page.click('[data-view="v2"]');
    await approve(page, lang === 'ko' ? '이도현 대표' : 'Dohyun Lee');
    await page.eval(`(()=>{const s=document.querySelector('#printSheet');document.querySelector('#app').style.display='none';document.querySelector('.demo-bar').style.display='none';s.style.cssText='display:block;width:760px;padding:28px 32px;background:#fff';document.documentElement.style.overflow='auto';document.body.style.height='auto'})()`);
    await sleep(200);
    await page.shot(dir, `signoff-${lang}.webp`, { webp: true, clip: { x: 0, y: 0, width: 760, height: 620, scale: 1 } });
    await page.eval(`localStorage.removeItem('siancheck.workspace.v1')`);
  }
}
// 링크 미리보기(OG) 카드 1200×630과 PNG 아이콘. 서비스 화면의 웹폰트와 예시 시안을 그대로 쓴다
const OG_TEXT = {
  ko: { word: '시안체크', head: '카톡 시안 피드백 지옥,<br>링크 하나로<br>끝내세요.', sub: '좌표 핀 피드백 · 버전 비교 · 최종 승인서', cta: '로그인 없이 바로 체험', type: '필수 수정', note: '버튼 대비를 높여 주세요', done: 'V2 최종 승인 완료' },
  en: { word: '', head: 'Stop chasing<br>design feedback<br>in chat.', sub: 'Pinned feedback · Live compare · Sign-off', cta: 'Try it with no login', type: 'Required fix', note: 'Increase the button contrast', done: 'V2 approved' }
};
const OG_CSS = `*{box-sizing:border-box;margin:0}html,body{width:1200px;height:630px;overflow:hidden}
body{position:relative;background:#0F172A;color:#fff;word-break:keep-all;font-family:"Pretendard Variable",Pretendard,sans-serif;-webkit-font-smoothing:antialiased}
.l{position:absolute;left:68px;top:60px;bottom:60px;width:600px;display:flex;flex-direction:column}
.b{display:flex;align-items:center;gap:14px;font-size:30px;font-weight:800;letter-spacing:.02em}.b i{width:40px;height:40px;border-radius:9px;background:#fff;display:grid;place-items:center}.b i::after{content:"";width:19px;height:19px;border:4px solid #0F172A;border-radius:50%}.b span{font-size:25px;font-weight:500;letter-spacing:0;color:#CBD5E1}
h1{margin:auto 0 0;font-size:58px;line-height:1.22;font-weight:800;letter-spacing:-.03em}
p{margin:26px 0 auto;font-size:27px;font-weight:500;color:#CBD5E1;letter-spacing:-.01em}
.c{align-self:flex-start;padding:15px 26px;border-radius:10px;background:#fff;color:#0F172A;font-size:25px;font-weight:700}
.d{position:absolute;left:728px;top:56px;width:404px;height:574px;border-radius:12px 12px 0 0;overflow:hidden;background:#fff}.d img{width:404px;display:block}
.p{position:absolute;width:50px;height:50px;border-radius:50%;border:4px solid #fff;display:grid;place-items:center;font-size:23px;font-weight:800;box-shadow:0 4px 12px rgba(15,23,42,.35)}
.k{position:absolute;border-radius:12px;background:#fff;color:#0F172A;box-shadow:0 12px 32px rgba(15,23,42,.35);white-space:nowrap}
.k b{display:block;font-size:19px;color:#B91C1C}.k em{display:block;margin-top:4px;font-style:normal;font-size:23px;font-weight:600}`;
async function makeOg(page, base) {
  const dir = path.join(APP, 'public', 'assets');
  const size = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const render = async (css, body) => {
    await page.eval(`(async()=>{document.querySelectorAll('link[href="/landing.css"]').forEach(e=>e.remove());const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.append(s);document.body.innerHTML=${JSON.stringify(body)};await Promise.all([...document.images].map(i=>i.decode()));await document.fonts.ready})()`);
    await sleep(600);
  };
  await page.send('Page.setBypassCSP', { enabled: true });
  for (const lang of ['ko', 'en']) {
    const t = OG_TEXT[lang];
    await size(1200, 630);
    await page.goto(base + '/?lang=' + lang);
    await render(OG_CSS, `<div class="l"><div class="b"><i></i>SIANCHECK<span>${t.word}</span></div><h1>${t.head}</h1><p>${t.sub}</p><div class="c">${t.cta}</div></div>
      <div class="d"><img src="/demo/assets/sample-v2.jpg"></div>
      <div class="p" style="left:762px;top:208px;background:#B91C1C">1</div><div class="p" style="left:908px;top:410px;background:#2563EB">2</div>
      <div class="k" style="left:826px;top:192px;padding:14px 20px"><b>${t.type}</b><em>${t.note}</em></div>
      <div class="k" style="right:40px;bottom:44px;padding:16px 24px;background:#047857;color:#fff;font-size:25px;font-weight:700">✓ ${t.done}</div>`);
    await page.shot(dir, `og-${lang}.png`, { clip: { x: 0, y: 0, width: 1200, height: 630, scale: 1 } });
  }
  // apple-touch-icon은 투명한 모서리가 검게 보이므로 배경을 채운다
  await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [file, px, fill] of [['icon-192.png', 192, 'transparent'], ['icon-512.png', 512, 'transparent'], ['apple-touch-icon.png', 180, '#111827']]) {
    await size(px, px);
    await page.goto(base + '/?lang=ko');
    await render(`html,body{margin:0;background:${fill}}img{display:block;width:${px}px;height:${px}px}`, '<img src="/assets/icon.svg">');
    await page.shot(dir, file, { clip: { x: 0, y: 0, width: px, height: px, scale: 1 } });
  }
}
async function approve(page, name) {
  await page.click('#approveBtn');
  await page.type('#apName', name);
  await page.click('#apAgree');
  await page.click('#approveConfirm');
  await page.wait(`window.__siancheck.state.approval.status==='approved'`, '승인');
  await sleep(400);
}

async function run(base, app, newPage) {
  const P = await newPage('ko-KR');
  const shot = (page, file, options) => page.shot(EVID, file, options);

  // ---------- 랜딩 ----------
  await P.goto(base + '/?utm_source=disquiet&utm_medium=community&utm_campaign=launch');
  check('lang-auto-ko', '한국어 브라우저는 한국어로 시작', await P.eval(`document.documentElement.lang==='ko'&&/카톡 시안 피드백 지옥, 링크 하나로 끝내세요\\./.test(document.querySelector('h1').textContent)`));
  const E = await newPage('en-US');
  await E.goto(base + '/');
  check('lang-auto-en', '영어 브라우저는 영어로 시작', await E.eval(`document.documentElement.lang==='en'&&document.querySelector('h1').textContent==='Stop chasing design feedback in chat. Get client sign-off with one link.'`));
  const J = await newPage('ja-JP');
  await J.goto(base + '/');
  check('lang-auto-other', '한국어가 아닌 브라우저는 영어로 시작', await J.eval(`document.documentElement.lang==='en'`));
  await P.click('.lang [data-lang="en"]');
  const switched = await P.eval(`[document.documentElement.lang,new URLSearchParams(location.search).get('lang'),document.querySelector('#heroDemo').getAttribute('href'),document.querySelector('#heroDemo').textContent,new URLSearchParams(location.search).get('utm_source')]`);
  check('lang-toggle', 'EN을 누르면 화면, 주소, 체험 링크가 함께 바뀌고 UTM은 유지', switched.join() === 'en,en,/demo?lang=en,Try Live Sandbox,disquiet', switched);
  await P.click('.lang [data-lang="ko"]');
  check('lang-toggle-back', 'KO로 되돌리면 원문과 화면 이미지 복원', await P.eval(`document.querySelector('#heroDemo').textContent==='로그인 없이 바로 체험하기'&&document.querySelector('#heroTrial').textContent==='14일 무료 체험 신청'&&/pins-ko/.test(document.querySelector('.shot img').src)`));

  const PRICES = { ko: ['월 0원', '월 14,000원', '월 29,000원', '월 59,000원'], en: ['$0/mo', '$12/mo', '$24/mo', '$49/mo'] };
  for (const lang of ['ko', 'en']) {
    await P.goto(base + '/?lang=' + lang);
    const price = await P.eval(`({p:[...document.querySelectorAll('.plan .price')].map(e=>e.textContent.trim()),best:document.querySelector('.plan.best').dataset.plan,text:document.querySelector('#pricing').textContent})`);
    const detail = lang === 'ko' ? ['9,900원', 'VAT 별도', '31,900원', '추천', '14일 무료 체험 · 첫 결제 후 7일 전액 환불 · 약정 없음', '현재 결제 없이'] : ['$9/mo', 'Popular', 'Unlimited seats', '15 active projects', '14-day free trial', 'No payment is collected'];
    check('pricing-' + lang, `${lang.toUpperCase()} 4단 요금과 조건 표기`, price.p.join() === PRICES[lang].join() && price.best === 'studio' && detail.every(d => price.text.includes(d)), price.p);
    const pay = await P.eval(`[...document.querySelectorAll('input,iframe')].filter(e=>e.tagName==='IFRAME'||/card|cc-|cvc|payment/i.test(e.name+e.id+e.autocomplete)).length`);
    check('no-payment-' + lang, `${lang.toUpperCase()} 결제·카드 입력란 0개`, pay === 0, pay);
    const bad = {};
    for (const w of WIDTHS) { await P.viewport(w); const l = await P.layout(); if (l.length) bad[w] = l; }
    check('landing-layout-' + lang, `${lang.toUpperCase()} 랜딩 ${WIDTHS.join('/')}px 넘침·겹침·잘림 0건`, !Object.keys(bad).length, bad);
    for (const w of [1440, 390]) { await P.viewport(w); await shot(P, `${w}-landing-${lang}.png`, { full: true }); }
    check('landing-images-' + lang, `${lang.toUpperCase()} 제품 화면 4장 로드`, await P.eval(`[...document.images].length===4&&[...document.images].every(i=>i.naturalWidth>0&&i.src.includes('-${lang}.'))`));
    await P.viewport(1440);
  }
  check('landing-en-hangul', 'EN 랜딩에 브랜드명 외 한글 0건', !(await P.hangul()).length, await P.hangul());
  await P.click('#heroTrial');
  await sleep(1100);
  check('trial-anchor', '보조 CTA가 사전신청 폼으로 이동', await P.eval(`(()=>{const r=document.querySelector('#trialForm').getBoundingClientRect();return r.top>=0&&r.top<innerHeight})()`));
  await P.eval(`document.querySelector('#company').focus()`);
  const beforePick = await P.eval(`document.querySelector('#plan').value`);
  await P.click('[data-pick="pro"]');
  const afterPick = await P.eval(`document.querySelector('#plan').value`);
  check('plan-default', '희망 플랜 기본값은 Studio Team이고 요금표에서 고른 플랜이 폼에 반영', beforePick === 'studio' && afterPick === 'pro', { beforePick, afterPick });

  // ---------- 사전신청 ----------
  const errorsOf = () => P.eval(`Object.fromEntries(['company','email','consent'].map(k=>[k,[document.querySelector('#'+k).getAttribute('aria-invalid'),document.querySelector('#'+k+'Err').textContent]]))`);
  const signups = async () => (await app.store.summary()).totals.signups;
  for (const lang of ['ko', 'en']) {
    const before = await signups();
    await P.goto(base + '/?lang=' + lang);
    await P.click('#trialSubmit');
    const empty = await errorsOf();
    check('form-empty-' + lang, `${lang.toUpperCase()} 빈 제출은 항목별 오류와 aria-invalid를 표시하고 첫 항목에 초점`, Object.values(empty).every(([a, t]) => a === 'true' && t && /[가-힣]/.test(t) === (lang === 'ko')) && await P.eval(`document.activeElement.id==='company'`), empty);
    await P.viewport(390);
    check('form-error-layout-' + lang, `${lang.toUpperCase()} 오류 표시 상태 390px 넘침·겹침 0건`, !(await P.layout()).length, await P.layout());
    await P.eval(`document.querySelector('#trialForm').scrollIntoView({behavior:'instant'})`);
    await shot(P, `390-trial-errors-${lang}.png`);
    await P.viewport(1440);
    await P.type('#company', lang === 'ko' ? '시험 스튜디오' : 'Test Studio');
    await P.type('#email', 'wrong@');
    await P.click('#trialSubmit');
    const wrong = await errorsOf();
    check('form-email-consent-' + lang, `${lang.toUpperCase()} 잘못된 이메일과 미동의만 오류로 남음`, wrong.company[0] === 'false' && wrong.email[0] === 'true' && wrong.consent[0] === 'true' && (await signups()) === before, wrong);
    await P.type('#email', `e2e-${lang}@example.com`);
    await P.click('#trialSubmit');
    const noConsent = await errorsOf();
    check('form-consent-' + lang, `${lang.toUpperCase()} 동의하지 않으면 접수하지 않음`, noConsent.email[0] === 'false' && noConsent.consent[0] === 'true' && (await signups()) === before, noConsent);
    await P.click('#consent');
    P.requests.length = 0;
    await P.eval(`(()=>{const b=document.querySelector('#trialSubmit');b.click();b.click();document.querySelector('#trialForm').requestSubmit()})()`);
    await P.wait(`!document.querySelector('#trialDone').hidden`, '신청 완료');
    const posts = P.requests.filter(r => r.method === 'POST' && r.url.endsWith('/api/waitlist')).length;
    const done = await P.eval(`document.querySelector('#doneTitle').textContent`);
    check('form-success-' + lang, `${lang.toUpperCase()} 연속 클릭해도 요청 1회, 저장 1건, 완료 안내`, posts === 1 && (await signups()) === before + 1 && done === (lang === 'ko' ? '사전신청이 접수되었습니다' : 'You’re on the list'), { posts, done });
    for (const w of [1440, 390]) {
      await P.viewport(w);
      await P.eval(`document.querySelector('#trial').scrollIntoView({behavior:'instant'})`);
      check(`form-done-layout-${lang}-${w}`, `${lang.toUpperCase()} 완료 화면 ${w}px 넘침·겹침 0건`, !(await P.layout()).length, await P.layout());
      await shot(P, `${w}-trial-done-${lang}.png`);
    }
    await P.viewport(1440);
    await P.reload();
    await P.type('#company', 'Again'); await P.type('#email', `E2E-${lang}@example.com`); await P.click('#consent'); await P.click('#trialSubmit');
    await P.wait(`!document.querySelector('#trialDone').hidden`, '중복 안내');
    const dup = await P.eval(`document.querySelector('#doneTitle').textContent`);
    check('form-duplicate-' + lang, `${lang.toUpperCase()} 새로고침 뒤에도 DB에 남아 같은 이메일은 기존 신청으로 안내`, (await signups()) === before + 1 && dup === (lang === 'ko' ? '이미 신청된 이메일입니다' : 'This email is already signed up'), dup);
  }
  const utmSum = await app.store.summary();
  check('form-utm', '처음 유입된 UTM이 신청에 기록', utmSum.bySource.some(r => r.source === 'disquiet' && r.campaign === 'launch' && r.signups === 2), utmSum.bySource);
  const N = await newPage('ko-KR');
  await N.goto(base + '/?lang=ko');
  await N.type('#company', '시험'); await N.type('#email', 'offline@example.com'); await N.click('#consent');
  await N.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await N.click('#trialSubmit');
  await N.wait(`document.querySelector('#formErr').textContent`, '연결 오류');
  check('form-offline', '연결이 끊기면 오류를 안내하고 입력을 유지한 채 다시 제출 가능', await N.eval(`/접수하지 못했습니다/.test(document.querySelector('#formErr').textContent)&&document.querySelector('#email').value==='offline@example.com'&&!document.querySelector('#trialSubmit').disabled`));

  // ---------- 샌드박스 ----------
  await P.goto(base + '/?lang=ko');
  await P.click('#headerDemo');
  await P.wait(`location.pathname==='/demo'&&window.__siancheck`, '샌드박스 이동');
  await P.ready();
  const opened = await P.eval(`(()=>{const i=[...document.querySelectorAll('#stage img')].find(i=>/sample-v2/.test(i.src));return {url:location.pathname+location.search,w:i&&i.naturalWidth,pins:document.querySelectorAll('#stage .pin').length,tag:document.body.textContent.includes('가상 예시 시안'),bar:document.querySelector('.demo-bar').textContent.replace(/\\s+/g,' ')}})()`);
  check('demo-open', '바로 체험을 누르면 로그인 없이 sample-v2와 핀 4개 표시', opened.url === '/demo?lang=ko' && opened.w > 0 && opened.pins === 4 && opened.tag && opened.bar.includes('무료 체험 샌드박스') && opened.bar.includes('14일 무료 체험 신청 →'), opened);

  const residue = {}, layouts = {};
  const inspect = async (name, lang, widths) => {
    if (lang === 'en') { const r = await P.hangul(); if (r.length) residue[name] = r; }
    for (const w of widths || [1440, 390]) { await P.viewport(w); const l = await P.layout(); if (l.length) layouts[`${lang}-${name}-${w}`] = l; }
    await P.viewport(1440);
  };
  for (const lang of ['ko', 'en']) {
    await P.goto(base + '/demo?lang=' + lang);
    await inspect('workspace', lang, WIDTHS);
    const bars = [];
    for (const w of WIDTHS) { await P.viewport(w); bars.push(await P.eval(`(()=>{const b=document.querySelector('.demo-bar').getBoundingClientRect(),t=document.querySelector('.topbar').getBoundingClientRect();return b.height===36&&t.top>=b.bottom})()`)); }
    check('demo-bar-' + lang, `${lang.toUpperCase()} 체험 안내 바 36px, 작업 화면과 겹침 0px`, bars.every(Boolean), bars);
    for (const w of [1440, 390]) { await P.viewport(w); await P.eval('window.scrollTo(0,0)'); await shot(P, `${w}-demo-${lang}.png`); }
    await P.viewport(1440);

    await P.click('[data-view="slider"]');
    await P.ready();
    const handle = await P.eval(`(()=>{const r=document.querySelector('.split-handle').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,window.__siancheck.ui.split]})()`);
    await P.mouse('mouseMoved', handle[0], handle[1]); await P.mouse('mousePressed', handle[0], handle[1], 1);
    for (let i = 1; i <= 6; i++) await P.mouse('mouseMoved', handle[0] - i * 20, handle[1], 1);
    await P.mouse('mouseReleased', handle[0] - 120, handle[1]); await sleep(150);
    const slider = await P.eval(`({split:window.__siancheck.ui.split,imgs:[...document.querySelectorAll('#stage img')].map(i=>[i.src.split('/').pop(),i.naturalWidth>0])})`);
    check('demo-slider-' + lang, `${lang.toUpperCase()} V1↔V2 슬라이더를 끌면 비교 위치 이동`, slider.split < handle[2] - 5 && slider.imgs.length >= 2 && slider.imgs.every(i => i[1]), slider);
    await inspect('slider', lang);
    if (lang === 'ko') await shot(P, '1440-demo-slider-ko.png');
    await P.click('[data-view="v2"]');

    await P.click('#pricingBtn');
    const modal = await P.eval(`({p:[...document.querySelectorAll('.tier .price')].map(e=>e.textContent),text:document.querySelector('#pricingModal').textContent,all:document.documentElement.outerHTML.includes('79,000')})`);
    check('demo-pricing-' + lang, `${lang.toUpperCase()} 샌드박스 요금 모달 4단, 이전 요금 79,000원 없음`, modal.p.join() === PRICES[lang].join() && !modal.all && modal.text.includes(lang === 'ko' ? '현재 결제 없이 사전신청만 접수' : 'No payment is collected'), modal.p);
    await inspect('pricing', lang, WIDTHS);
    for (const w of [1440, 390]) { await P.viewport(w); await shot(P, `${w}-demo-pricing-${lang}.png`); }
    await P.viewport(1440);
    await P.click('#pricingModal [data-close]');

    for (const [name, open, close] of [['upload', '#uploadBtn', '#uploadModal [data-close]'], ['share', '#shareBtn', '#shareModal [data-close]'], ['project', '#projectBtn', '#projectModal [data-close]'], ['reset', '#resetBtn', '#confirmCancel'], ['approve', '#approveBtn', '#approveModal [data-close]']]) {
      await P.click(open); await inspect(name, lang);
      if (name === 'project') { await P.click('#tabProjectList'); await inspect('project-list', lang); }
      if (name === 'approve') { await P.click('#approveConfirm'); await inspect('approve-error', lang); }
      await P.click(close);
    }
    await P.click('#jsonBtn'); await inspect('json-menu', lang, [1440]); await P.click('#jsonImport'); await inspect('import', lang); await P.click('#importModal [data-close]');
    for (const f of ['open', 'resolved', 'all']) { await P.click(`[data-filter="${f}"]`); await inspect('filter-' + f, lang, [1440]); }
    await P.eval(`(()=>{const i=document.querySelector('#pinSearch');i.value='zzzz';i.dispatchEvent(new Event('input',{bubbles:true}))})()`); await inspect('search-empty', lang, [1440]); await P.click('#pinSearchClear');
    await P.click('#clientModeBtn'); await inspect('client-mode', lang); await P.click('#clientModeBtn');
  }

  // 영어 화면에서 핀 등록, 사용자 글 보존, 삭제 Undo, 위치조정 클릭 이동, 승인, 내보내기
  const frame = await P.eval(`(()=>{const r=document.querySelector('.frame .imgbox').getBoundingClientRect();return [r.x+r.width*.7,Math.max(r.y,0)+120]})()`);
  await P.clickAt(...frame);
  await P.wait(`document.querySelector('#cBody')`, '핀 작성');
  await P.click('#composerSubmit'); await inspect('composer-error', 'en');
  await P.type('#cAuthor', '홍길동'); await P.type('#cBody', '수정'); await P.click('#composerSubmit');
  await P.wait(`window.__siancheck.state.pins.length===6`, '핀 등록');
  const mine = await P.eval(`(()=>{const c=document.querySelector('.card.open');return [c.querySelector('.who').firstChild.data,c.querySelector('.body').textContent,document.querySelector('#toast').textContent,document.querySelector('[data-key="pin-PIN-06"] .pin-tip').textContent]})()`);
  check('demo-user-text', 'EN에서도 사용자가 쓴 한글 이름과 본문은 그대로 두고 안내만 영어로 표시', mine[0] === '홍길동' && mine[1] === '수정' && mine[2] === 'Pin 6 added.' && mine[3] === '#6 홍길동 · 수정', mine);
  // Adjust position 캔버스 클릭 이동 확인 (새 핀이 열리지 않고 핀 6이 이동)
  const beforePos = await P.eval(`(()=>{const p=window.__siancheck.state.pins.find(x=>x.id==='PIN-06');return [p.x,p.y]})()`);
  await P.click('[data-key="adjust-PIN-06"]');
  await P.clickAt(frame[0] - 80, frame[1] + 40);
  const afterAdjust = await P.eval(`(()=>{const p=window.__siancheck.state.pins.find(x=>x.id==='PIN-06');return {moved:p.x!==${beforePos[0]}||p.y!==${beforePos[1]},noComposer:!document.querySelector('#cBody')}})()`);
  check('demo-adjust-click', '핀 위치 조정 모드에서 캔버스 클릭 시 새 핀 대신 해당 핀이 즉시 이동', afterAdjust.moved && afterAdjust.noComposer, afterAdjust);
  // 삭제 후 Undo 복원 확인 후 다시 삭제
  await P.click('[data-key="del-PIN-06"]'); await inspect('delete', 'en'); await P.click('#confirmOk');
  await P.wait(`window.__siancheck.state.pins.length===5`, '핀 삭제');
  await P.wait(`!!document.querySelector('.toast-undo')`, 'Undo 버튼');
  await P.click('.toast-undo');
  await P.wait(`window.__siancheck.state.pins.length===6`, 'Undo 복원');
  check('demo-delete-undo', '핀 삭제 토스트의 Undo 버튼으로 즉시 복원 가능', true);
  await P.click('[data-key="del-PIN-06"]'); await P.click('#confirmOk');
  await P.wait(`window.__siancheck.state.pins.length===5`, '핀 재삭제'); await sleep(500);
  await P.eval(`document.querySelector('[data-key="open-PIN-01"]').click()`); await inspect('card-open', 'en');
  const noKstEn = await P.eval(`!/\\bKST\\b/.test(document.querySelector('#card-PIN-01').textContent)`);
  check('demo-en-no-kst', 'EN 답글 타임스탬프에 KST 하드코딩 없음', noKstEn);
  await P.click('[data-key="edit-PIN-01"]'); await inspect('card-edit', 'en', [1440]);
  await P.reload();
  const savedAuthor = await P.eval(`window.__siancheck.ui.me && window.__siancheck.ui.me.author`);
  check('demo-author-persist', '새로고침 후에도 작성자 이름(localStorage) 유지', savedAuthor === '홍길동', savedAuthor);
  await P.click('#csvBtn');
  const csvFile = await until(() => fs.readdirSync(DL).find(f => f.endsWith('.csv')), 'CSV 저장');
  const csv = fs.readFileSync(path.join(DL, csvFile));
  check('demo-csv-en', 'EN CSV는 파일명, 머리글, 예시 내용이 영어이고 UTF-8 BOM 포함', csv[0] === 0xEF && !/[가-힣]/.test(csvFile + csv) && /Pin,Version,Status/.test(csv) && /File SHA-256/.test(csv), csvFile);
  await P.click('#copySummaryBtn');
  const summary = await P.eval('window.__siancheck.lastCopiedSummary');
  check('demo-summary-en', 'EN 검수 요약에 한글 0건 및 단복수(1 suggestion) 정확', !/[가-힣]/.test(summary) && /In review \(1 required fix open\)/.test(summary) && /1 suggestion /.test(summary), summary);
  await approve(P, 'Test Approver');
  await P.eval(`window.print=()=>{window.__printed=document.querySelector('#printSheet').textContent}`);
  await P.click('#printBtn');
  const printed = await P.eval('window.__printed');
  check('demo-print-en', 'EN 승인서는 인쇄 시점에 영어이며 SHA-256 포함·KST 없음', /Final Design Sign-off Sheet/.test(printed) && /SHA-256 [0-9a-f]{16}/.test(printed) && !/\bKST\b/.test(printed) && !/[가-힣]/.test(printed), (printed.match(/[^\n]{0,20}[가-힣][^\n]{0,20}/g) || []).slice(0, 5));
  await inspect('approved', 'en', WIDTHS);
  const pdf = await P.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
  fs.writeFileSync(path.join(EVID, 'approval-sheet-en.pdf'), Buffer.from(pdf.data, 'base64'));
  const pdfPages = (Buffer.from(pdf.data, 'base64').toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  check('demo-pdf-en', 'EN 예시 승인서 PDF는 1쪽', pdfPages === 1, pdfPages);
  await P.click('#unlockBtn'); await inspect('unlock', 'en', [1440]);
  await P.type('#confirmReason', 'Client requested copy tweak');
  await P.click('#confirmOk');
  await P.wait(`window.__siancheck.state.approval.status!=='approved'`, '잠금 해제');
  const auditLen = await P.eval(`(window.__siancheck.state.approvalHistory||[]).length`);
  check('demo-unlock-audit', '잠금 해제 시 해제 사유가 감사 이력(approvalHistory)에 보존', auditLen === 2, auditLen);
  await sleep(300);
  check('demo-en-hangul', 'EN 샌드박스 전 화면과 모달에 UI 한글 0건', !Object.keys(residue).length, residue);
  check('demo-layout', 'KO/EN 샌드박스 전 화면과 모달 넘침·겹침·잘림 0건', !Object.keys(layouts).length, layouts);

  // 사용자 이미지는 브라우저 안에서만 처리하고 언어를 바꿔도 유지
  const png = await P.eval(`(()=>{const c=document.createElement('canvas');c.width=800;c.height=1000;const g=c.getContext('2d');g.fillStyle='#dfe3e6';g.fillRect(0,0,800,1000);g.fillStyle='#111';g.font='48px sans-serif';g.fillText('My upload',80,120);return c.toDataURL('image/png').split(',')[1]})()`);
  const file = path.join(TMP, 'my-design.png');
  fs.writeFileSync(file, Buffer.from(png, 'base64'));
  P.requests.length = 0;
  await P.click('#uploadBtn');
  const { root } = await P.send('DOM.getDocument', { depth: 0 });
  const inputs = await P.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '#uploadSlots input[type=file]' });
  await P.send('DOM.setFileInputFiles', { nodeId: inputs.nodeIds[1], files: [file] });
  await P.wait(`!document.querySelector('#uploadApply').disabled`, '업로드 준비');
  await inspect('upload-ready', 'en');
  await P.click('#uploadApply');
  await P.wait(`window.__siancheck.state.versions.v2.fileName==='my-design.png'&&window.__siancheck.images.v2.w===800`, '업로드 적용');
  await sleep(500);
  const sentOut = P.requests.filter(r => r.method !== 'GET' || !r.url.startsWith(base) && /^https?:/.test(r.url));
  await P.click('.demo-lang [data-lang="ko"]'); await sleep(300); await P.ready();
  const kept = await P.eval(`({lang:document.documentElement.lang,w:window.__siancheck.images.v2.w,label:window.__siancheck.state.versions.v2.label,pin:(window.__siancheck.state.pins[0]||{body:''}).body})`);
  check('demo-upload', '올린 이미지는 서버로 전송되지 않고 언어를 바꿔도 유지', !sentOut.length && kept.lang === 'ko' && kept.w === 800 && kept.label === 'V2 수정본', { sentOut, kept });

  // 모바일(390px) 하단 탭 전환(시안 보기 <-> 피드백) 확인
  await P.viewport(390);
  await P.click('#mTabFeedback');
  const mobFb = await P.eval(`document.body.classList.contains('m-tab-feedback')&&document.querySelector('#feedbackRegion').offsetParent!==null&&document.querySelector('#canvasRegion').offsetParent===null`);
  await P.click('#mTabCanvas');
  const mobCv = await P.eval(`!document.body.classList.contains('m-tab-feedback')&&document.querySelector('#canvasRegion').offsetParent!==null`);
  check('demo-mobile-tabs', '모바일 390px 하단 탭(시안 보기↔피드백) 전환 정상 동작', mobFb && mobCv, { mobFb, mobCv });
  await P.viewport(1440);

  await P.click('.demo-bar [data-trial]');
  await P.wait(`location.pathname==='/'&&location.hash==='#trial'`, '사전신청 복귀');
  await P.ready(); await sleep(700);
  check('demo-back', '체험 안내 바의 링크가 같은 언어의 사전신청 폼으로 복귀', await P.eval(`(()=>{const r=document.querySelector('#trialForm').getBoundingClientRect();return document.documentElement.lang==='ko'&&r.top>=0&&r.top<innerHeight})()`));

  // 멀티 브라우저 실시간 클라우드 룸 동기화(SSE) + 로그인 게이트 + 채팅형 Enter 즉시 등록 + 2회차 Paywall 검증
  await P.goto(base + '/demo?lang=en');
  await P.click('#shareBtn');
  await P.click('#shareCreateLiveBtn');
  await P.wait(`!document.querySelector('#authModal').hidden`, '비로그인 시 가입/로그인 모달 자동 오픈');
  await inspect('auth-modal', 'en');
  await P.type('#authName', 'Studio Lead');
  await P.type('#authEmail', 'lead@studio.example');
  await P.type('#authPassword', 'secret123');
  await P.click('#authSubmitBtn');
  await P.wait(`!document.querySelector('#shareLivePane').hidden && document.querySelector('#shareClientUrl').value.includes('/r/')`, '가입 후 무료 1회 클라우드 룸 자동 생성');
  const liveClientUrl = await P.eval(`document.querySelector('#shareClientUrl').value`);
  await P.click('#shareLivePane [data-close]');
  // 로그인 후 이름 자동 고정 + Enter 키 즉시 핀 등록 확인
  const pFrame = await P.eval(`(()=>{const r=document.querySelector('.frame .imgbox').getBoundingClientRect();return [r.x+r.width*.4,Math.max(r.y,0)+180]})()`);
  await P.clickAt(...pFrame);
  await P.wait(`document.querySelector('#cBody')`, '로그인 사용자 핀 작성창');
  const noAuthorInput = await P.eval(`!document.querySelector('#cAuthor') && document.activeElement && document.activeElement.id === 'cBody'`);
  await P.type('#cBody', 'Chat enter instant pin');
  await P.eval(`document.querySelector('#cBody').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  await P.wait(`window.__siancheck.state.pins.some(p=>p.body==='Chat enter instant pin' && p.author==='Studio Lead')`, 'Enter 즉시 핀 등록');
  check('demo-chat-enter', '로그인 후 이름 입력 없이 핀 클릭 즉시 본문 포커스 + Enter 바로 등록', noAuthorInput);
  // 편집 화면(&k=...)에서 핀 링크 복사 시 편집 키(k)가 제거되어 고객 권한으로만 열리는지 실제 브라우저 검증
  const targetPinId = await P.eval(`window.__siancheck.state.pins.find(p=>p.body==='Chat enter instant pin').id`);
  const editorHasKey = await P.eval(`location.search.includes('k=') && !!window.__siancheck.room.editKey`);
  await P.click(`[data-key="copy-link-${targetPinId}"]`);
  await sleep(100);
  const copiedPinUrl = await P.eval(`window.__siancheck.lastCopiedSummary`);
  const pinUrlSafe = editorHasKey && typeof copiedPinUrl === 'string' && !copiedPinUrl.includes('k=') && copiedPinUrl.includes('#v=') && copiedPinUrl.includes('pin=' + targetPinId);
  const G2 = await newPage('en-US');
  await G2.goto(copiedPinUrl);
  await G2.wait(`window.__siancheck && window.__siancheck.room && window.__siancheck.room.id`, '복사한 핀 링크 게스트 로드');
  const g2Perm = await G2.eval(`({canEdit:window.__siancheck.room.canEdit,clientMode:window.__siancheck.ui.clientMode,selected:window.__siancheck.ui.selected,noUpload:document.querySelector('#uploadBtn').offsetParent===null,noEditBtn:!document.querySelector('[data-key="del-${targetPinId}"]')})`);
  check('demo-pin-link-no-editkey', '편집 화면에서 복사한 핀 링크에 편집 키(k)가 빠지고, 새 브라우저에서 고객 권한 격리+해당 핀 선택 상태로 열림', pinUrlSafe && g2Perm.canEdit === false && g2Perm.clientMode === true && g2Perm.selected === targetPinId && g2Perm.noUpload && g2Perm.noEditBtn, { copiedPinUrl, g2Perm });
  const G = await newPage('en-US');
  await G.goto(liveClientUrl);
  await G.wait(`window.__siancheck && window.__siancheck.room && window.__siancheck.room.id`, '게스트 룸 로드');
  const gInfo = await G.eval(`({guest:window.__siancheck.ui.clientMode,noExit:document.querySelector('#clientModeBtn').offsetParent===null,live:document.querySelector('#liveBadge').hidden===false})`);
  const gFrame = await G.eval(`(()=>{const r=document.querySelector('.frame .imgbox').getBoundingClientRect();return [r.x+r.width*.65,Math.max(r.y,0)+160]})()`);
  await G.clickAt(...gFrame);
  await G.wait(`document.querySelector('#cBody')`, '게스트 핀 작성창');
  await G.type('#cAuthor', 'Remote Client');
  await G.type('#cBody', 'Live sync from another laptop');
  await G.click('#composerSubmit');
  await P.wait(`window.__siancheck.state.pins.some(p=>p.body==='Live sync from another laptop')`, 'SSE 실시간 동기화 수신', 10000);
  check('demo-live-sync', '서로 다른 브라우저(노트북 A↔B) 간 실시간 클라우드 공유·SSE 동기화 및 게스트 권한 격리 정상', gInfo.guest && gInfo.noExit && gInfo.live, gInfo);
  // 2회차 라이브 룸 생성 시도 시 무료 체험 완료 업그레이드 모달(#paywallModal) 노출 확인
  await P.goto(base + '/demo?lang=en');
  await P.wait(`window.__siancheck && window.__siancheck.auth && window.__siancheck.auth.user`, '세션 유지 확인');
  await P.click('#shareBtn');
  await P.click('#shareCreateLiveBtn');
  await P.wait(`!document.querySelector('#paywallModal').hidden`, '2회차 업그레이드 모달 오픈');
  await inspect('paywall-modal', 'en');
  check('demo-trial-paywall', '무료 체험 1회 소진 후 2회차 클라우드 룸 생성 시 업그레이드 벽 노출', await P.eval(`!document.querySelector('#paywallModal').hidden && document.querySelectorAll('#paywallRoomList .auth-room-item').length === 1`));
  await P.click('#paywallModal [data-close]');

  // 3rd-pass P1 회귀 검증: 로그아웃 시 이전 계정 작성자 초기화 + 로그인 버튼 기본 탭 + 프로젝트 범위 해시(#p=...) + 빈 버전 요약 문구
  await P.click('#authBtn');
  await P.wait(`!document.querySelector('#authAccountPane').hidden`, '계정 패널 열림');
  await P.click('#authLogoutBtn');
  await P.wait(`!window.__siancheck.auth.user`, '로그아웃 완료');
  const logoutCleared = await P.eval(`window.__siancheck.ui.me === null && !localStorage.getItem('siancheck.author.v1') && window.__siancheck.ui.composer.author === ''`);
  await P.click('#authBtn');
  const loginTabDefault = await P.eval(`document.querySelector('#tabAuthLogin').getAttribute('aria-selected') === 'true'`);
  await P.click('#authModal [data-close]');
  check('demo-logout-clear', '로그아웃 시 이전 작성자 이름 초기화 및 로그인 버튼 기본 탭=로그인', logoutCleared && loginTabDefault, { logoutCleared, loginTabDefault });

  await P.goto(base + '/demo?lang=en#p=PRJ-DOES-NOT-EXIST&v=v1&pin=PIN-01');
  await sleep(150);
  const hashBlocked = await P.eval(`window.__siancheck.ui.selected === null && location.hash === ''`);
  check('demo-hash-scope', '다른 프로젝트 ID가 지정된 핀 URL 해시는 현재 프로젝트 핀을 열지 않고 정리', hashBlocked);

  // 샘플에서 핀 선택(#p=PRJ-SYN-2026-01...) 후 V1만 Keep 업로드 → 해시 갱신 및 새로고침 시 '프로젝트 없음' 오경고 없음 + V2 예시 이미지 유지·승인 차단 검증
  const K = await newPage('en-US');
  await K.goto(base + '/demo?lang=en');
  const emptyVerSummary = await K.eval(`(() => { const st = window.SiancheckCore.clone(window.__siancheck.state); st.pins = st.pins.filter(p => p.version === 'v2'); return window.SiancheckCore.formatShareSummary(st, 'v1', false); })()`);
  check('demo-empty-ver-summary', '특정 버전에만 핀이 없을 때 요약 문구가 프로젝트 전체가 아닌 해당 버전 부재를 명시', emptyVerSummary.includes('No requests on this version.'), emptyVerSummary);
  await K.click('.card-open');
  await K.wait(`location.hash.includes('PRJ-SYN-2026-01')`, '예시 핀 선택 해시 기록');
  await K.click('#uploadBtn');
  const kRoot = (await K.send('DOM.getDocument', { depth: 0 })).root;
  const kInputs = await K.send('DOM.querySelectorAll', { nodeId: kRoot.nodeId, selector: '#uploadSlots input[type=file]' });
  await K.send('DOM.setFileInputFiles', { nodeId: kInputs.nodeIds[0], files: [file] });
  await K.click('input[name="upPinMode"][value="keep"]');
  await K.wait(`!document.querySelector('#uploadApply').disabled`, 'Keep V1 업로드 준비');
  await K.click('#uploadApply');
  await K.wait(`window.__siancheck.state.versions.v1.fileName==='my-design.png'`, 'Keep V1 업로드 적용');
  const hashAfterPromo = await K.eval(`location.hash`);
  const keepCheck = await K.eval(`({v1Ok:window.__siancheck.images.v1.status==='ok',v2Ok:window.__siancheck.images.v2.status==='ok',v2Src:window.__siancheck.state.versions.v2.source,pins:window.__siancheck.state.pins.length})`);
  await K.click('#approveBtn');
  const v2Disabled = await K.eval(`document.querySelector('input[name="apVersion"][value="v2"]').disabled === true && document.querySelector('input[name="apVersion"][value="v1"]').disabled === false`);
  check('demo-keep-v1-no-orphan', '샘플에서 V1만 Keep 업로드 시 V2 핀 고아화 방지 및 V2 예시 시안 승인 차단 유지', keepCheck.v1Ok && keepCheck.v2Ok && keepCheck.v2Src === 'sample' && keepCheck.pins > 0 && v2Disabled, { keepCheck, v2Disabled });
  await K.click('#approveModal [data-close]');
  await K.send('Page.reload');
  await K.wait(`window.__siancheck && window.__siancheck.state && window.__siancheck.state.versions.v1.fileName==='my-design.png'`, '승격 후 새로고침 복원');
  await sleep(300);
  const reloadState = await K.eval(`({hash:location.hash,toast:document.querySelector('#toast')?document.querySelector('#toast').textContent:'',errToast:document.querySelector('#toast')?document.querySelector('#toast').classList.contains('err'):false,pins:window.__siancheck.state.pins.length})`);
  check('demo-promote-reload-no-warn', '샘플→실무 승격 직후 새로고침 시 이전 PRJ-SYN 해시로 인한 프로젝트 없음 오경고 미발생', !hashAfterPromo.includes('PRJ-SYN-2026-01') && !reloadState.errToast && !/not found|찾을 수 없/i.test(reloadState.toast) && reloadState.pins > 0, { hashAfterPromo, reloadState });

  // ---------- 계측과 콘솔 ----------
  const sum = await app.store.summary();
  check('track', '방문, 데모 열람, 요금 열람이 유입 경로별로 집계', sum.bySource.some(r => r.source === 'disquiet' && r.uniqueVisitors === 1 && r.demoOpens === 1 && r.pricingViews === 1), sum.bySource);
  const external = new Set([P, E, J, N].flatMap(p => p.allHosts ? [...p.allHosts] : []));
  external.delete(new URL(base).host);
  check('external-hosts', '외부 요청은 웹폰트(cdn.jsdelivr.net)뿐', [...external].every(h => h === 'cdn.jsdelivr.net'), [...external]);
  check('console', '콘솔 오류 0건 (의도한 연결 차단 시험 제외)', ![P, E, J].some(p => p.errors.length), [...P.errors, ...E.errors, ...J.errors]);
  check('data-dir', '납품 폴더에 기본 data/ 없음', !fs.existsSync(path.join(APP, 'data')));
}

async function main() {
  for (const d of [EVID, DL]) fs.mkdirSync(d, { recursive: true });
  const app = createServer({ host: '127.0.0.1', port: 0, dataDir: path.join(TMP, 'data'), log: () => {} });
  const base = 'http://127.0.0.1:' + (await app.start()).port;
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + path.join(TMP, 'profile'), '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let ws;
  try {
    const portFile = path.join(TMP, 'profile', 'DevToolsActivePort');
    await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').includes('\n/'), 'Chrome 기동', 20000);
    const [port, wsPath] = fs.readFileSync(portFile, 'utf8').split('\n');
    ws = new WebSocket('ws://127.0.0.1:' + port + wsPath.trim());
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 0;
    const waiting = new Map(), pages = new Map();
    const cdp = { send: (method, params, sessionId) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, { res, rej }); setTimeout(() => { if (waiting.delete(id)) rej(new Error('응답 없음: ' + method)); }, 30000).unref(); ws.send(JSON.stringify({ id, method, params: params || {}, sessionId })); }) };
    ws.onmessage = m => {
      const d = JSON.parse(m.data);
      if (d.id) { const w = waiting.get(d.id); if (!w) return; waiting.delete(d.id); if (d.error) w.rej(new Error(d.error.message)); else w.res(d.result); return; }
      const page = pages.get(d.sessionId);
      if (!page) return;
      if (d.method === 'Runtime.exceptionThrown') page.errors.push('예외: ' + ((d.params.exceptionDetails.exception || {}).description || d.params.exceptionDetails.text));
      if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) page.errors.push('console: ' + d.params.args.map(a => a.value).join(' '));
      if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') page.errors.push('log: ' + d.params.entry.text + ' ' + (d.params.entry.url || ''));
      if (d.method === 'Network.requestWillBeSent' && /^https?:/.test(d.params.request.url)) { page.requests.push({ method: d.params.request.method, url: d.params.request.url }); page.allHosts.add(new URL(d.params.request.url).host); }
    };
    const UA = (await cdp.send('Browser.getVersion')).userAgent.replace('HeadlessChrome', 'Chrome');
    // 방문자마다 저장소가 분리된 브라우저 컨텍스트를 쓴다
    const newPage = async language => {
      const { browserContextId } = await cdp.send('Target.createBrowserContext');
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, browserContextId });
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const page = new Page(cdp, sessionId);
      page.allHosts = new Set();
      pages.set(sessionId, page);
      for (const domain of ['Page', 'Runtime', 'Log', 'DOM', 'Network']) await page.send(domain + '.enable');
      await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await page.send('Emulation.setUserAgentOverride', { userAgent: UA + (language === 'ko-KR' ? '' : ' ' + language), acceptLanguage: language });
      await page.viewport(1440);
      return page;
    };
    if (OG) await makeOg(await newPage('ko-KR'), base); else if (ASSETS) await makeAssets(await newPage('ko-KR'), base); else await run(base, app, newPage);
  } finally {
    if (ws) ws.close();
    const gone = new Promise(r => chrome.on('exit', r));
    chrome.kill();
    await Promise.race([gone, sleep(5000)]);
    await app.stop();
    await sleep(400);
    fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
}

main().catch(e => { console.error(e); check('run', '시험 실행 완료', false, e.message); }).finally(() => {
  if (ASSETS) { process.exitCode = results.length ? 1 : 0; return; }
  const failed = results.filter(r => !r.pass).length;
  fs.writeFileSync(path.join(EVID, 'e2e-results.json'), JSON.stringify({ total: results.length, passed: results.length - failed, failed, results }, null, 2));
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 통과');
  process.exitCode = failed ? 1 : 0;
});
