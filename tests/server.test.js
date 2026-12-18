// 서버 API, 보안, 기동 시험. 실행: node --test tests/server.test.js (데이터는 os.tmpdir()에만 만든다)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server.js');
const { Store, csvCell } = require('../db.js');

const APP = path.resolve(__dirname, '..');
const TOKEN = 'test-only-token';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
const VALID = { company: '시험 스튜디오', email: 'Studio@Example.com', plan: 'solo', memo: '메모', consent: true, lang: 'ko', utm_source: 'Disquiet', utm_medium: 'community', utm_campaign: 'launch' };
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'siancheck-launch-'));
const removeDir = dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

async function boot(t, options) {
  const dataDir = tempDir(), logs = [];
  const app = createServer({ host: '127.0.0.1', port: 0, dataDir, log: line => logs.push(line), ...options });
  const { port } = await app.start();
  t.after(async () => { await app.stop(); removeDir(dataDir); });
  const base = 'http://127.0.0.1:' + port;
  const post = (url, body, headers) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const signup = async (name = 'Test Lead', email = `lead-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`, password = 'password123') => {
    const r = await post('/api/auth/signup', { name, email, password });
    assert.equal(r.status, 201);
    const cookie = String(r.headers.get('set-cookie') || '').split(';')[0];
    return { cookie, data: await r.json(), email, password };
  };
  return { app, post, logs, signup, get: (url, headers) => fetch(base + url, { headers }) };
}

for (const adminToken of ['', TOKEN]) {
  test(`HOST=0.0.0.0, PORT=0, ADMIN_TOKEN ${adminToken ? '설정' : '미설정'} 상태로 실제 프로세스 기동`, async t => {
    const dataDir = tempDir();
    const env = { ...process.env, HOST: '0.0.0.0', PORT: '0', DATA_DIR: dataDir };
    delete env.ADMIN_TOKEN;
    if (adminToken) env.ADMIN_TOKEN = adminToken;
    const child = spawn(process.execPath, ['server.js'], { cwd: APP, env });
    const exited = new Promise(r => child.once('exit', r));
    t.after(async () => { child.kill(); await exited; removeDir(dataDir); });
    const port = await new Promise((resolve, reject) => {
      let out = '';
      child.stdout.on('data', d => { const m = /port=(\d+)/.exec(out += d); if (m) resolve(m[1]); });
      child.once('exit', code => reject(new Error('종료 ' + code)));
    });
    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, status: 'healthy' });
    const admin = await fetch(`http://127.0.0.1:${port}/api/admin/summary`, { headers: { Authorization: 'Bearer ' + TOKEN } });
    assert.equal(admin.status, adminToken ? 200 : 404);
  });
}

test('사전신청: 빈 값, 잘못된 이메일, 미동의, 허용하지 않은 값을 거부하고 저장하지 않음', async t => {
  const s = await boot(t);
  const fields = async body => { const r = await s.post('/api/waitlist', body); assert.equal(r.status, 400); return (await r.json()).fields; };
  assert.deepEqual(await fields({}), { company: 'REQUIRED', email: 'REQUIRED', consent: 'REQUIRED' });
  for (const email of ['a', 'a@b', 'a b@example.com', 'a@example..com', '@example.com', 'a@-x.com']) assert.deepEqual(await fields({ ...VALID, email }), { email: 'INVALID' }, email);
  assert.equal((await s.post('/api/waitlist', { ...VALID, email: 'a' })).status, 400);
  assert.equal((await s.app.store.summary()).totals.signups, 0);
});

test('사전신청: 동의값, 플랜, 메모 길이를 검증', async t => {
  const s = await boot(t);
  const fields = async body => { const r = await s.post('/api/waitlist', body); assert.equal(r.status, 400); return (await r.json()).fields; };
  assert.deepEqual(await fields({ ...VALID, consent: 'true' }), { consent: 'REQUIRED' });
  assert.deepEqual(await fields({ ...VALID, plan: 'gold', memo: 'a'.repeat(301) }), { plan: 'INVALID', memo: 'TOO_LONG' });
  assert.equal((await s.app.store.summary()).totals.signups, 0);
});

test('사전신청: JSON이 아니거나 지나치게 큰 요청을 거부', async t => {
  const s = await boot(t);
  assert.equal((await s.post('/api/waitlist', '{')).status, 400);
  assert.equal((await s.post('/api/waitlist', '[]')).status, 400);
  assert.equal((await s.post('/api/waitlist', 'company=a', { 'Content-Type': 'application/x-www-form-urlencoded' })).status, 415);
  assert.equal((await s.post('/api/waitlist', { ...VALID, memo: 'a'.repeat(20000) })).status, 413);
});

test('사전신청: 201 저장, 중복 이메일은 기존 신청을 유지하고 안내, 로그에 이메일 없음', async t => {
  const s = await boot(t);
  const first = await s.post('/api/waitlist', VALID);
  assert.equal(first.status, 201);
  assert.deepEqual(await first.json(), { ok: true, alreadyRegistered: false });
  const again = await s.post('/api/waitlist', { ...VALID, email: 'studio@example.COM', company: '다른 이름' });
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { ok: true, alreadyRegistered: true });
  const csv = await s.app.store.waitlistCsv();
  assert.match(csv, /시험 스튜디오,studio@example\.com,solo,메모,ko,disquiet,community,launch/);
  assert.doesNotMatch(csv, /다른 이름/);
  assert.deepEqual(s.logs, ['WAITLIST_NEW plan=solo source=disquiet lang=ko']);
});

test('사전신청: 같은 IP의 11번째 요청은 429, 위조한 X-Forwarded-For로 우회 불가', async t => {
  const s = await boot(t);
  for (let i = 0; i < 10; i++) assert.equal((await s.post('/api/waitlist', { ...VALID, email: `a${i}@example.com` }, { 'X-Forwarded-For': '203.0.113.' + i })).status, 201);
  const blocked = await s.post('/api/waitlist', { ...VALID, email: 'b@example.com' }, { 'X-Forwarded-For': '203.0.113.99' });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  assert.equal((await s.app.store.summary()).totals.signups, 10);
});

test('Render 환경: 프록시가 전달한 방문자 IP별로 제한하고 구분', async t => {
  const s = await boot(t, { onRender: true });
  for (let i = 0; i < 12; i++) assert.equal((await s.post('/api/waitlist', { ...VALID, email: `a${i}@example.com` }, { 'CF-Connecting-IP': '203.0.113.' + i })).status, 201);
  for (const ip of ['203.0.113.1', '203.0.113.2', '203.0.113.2']) await s.post('/api/track', { event: 'pageview' }, { 'X-Forwarded-For': ip + ', 10.0.0.1' });
  assert.equal((await s.app.store.summary()).totals.uniqueVisitors, 2);
});

test('계측: 봇 제외, 같은 날 같은 방문자 중복 제거, 소스별 집계', async t => {
  const s = await boot(t);
  const track = async (body, ua) => { const r = await s.post('/api/track', body, { 'User-Agent': ua || UA }); return [r.status, (await r.json()).counted]; };
  const dq = { utm_source: 'disquiet', utm_medium: 'community', utm_campaign: 'launch' };
  assert.deepEqual(await track({ event: 'pageview', ...dq }), [202, true]);
  assert.deepEqual(await track({ event: 'pageview', ...dq }), [202, false]);
  assert.deepEqual(await track({ event: 'demo_open', ...dq }), [202, true]);
  assert.deepEqual(await track({ event: 'pricing_view', ...dq }), [202, true]);
  assert.deepEqual(await track({ event: 'pageview', ...dq }, UA + ' Edg/140.0'), [202, true]);
  assert.deepEqual(await track({ event: 'pageview', utm_source: 'producthunt', lang: 'en' }), [202, true]);
  for (const bot of ['Mozilla/5.0 (compatible; Googlebot/2.1)', 'facebookexternalhit/1.1; kakaotalk-scrap/1.0', 'curl/8.0', 'HeadlessChrome/140']) assert.deepEqual(await track({ event: 'pageview', ...dq }, bot), [202, false], bot);
  assert.equal((await s.post('/api/track', { event: 'purchase' })).status, 400);
  await s.post('/api/waitlist', VALID);
  const sum = await s.app.store.summary();
  assert.deepEqual(sum.totals, { uniqueVisitors: 2, demoOpens: 1, pricingViews: 1, signups: 1 });
  assert.deepEqual(sum.bySource, [
    { source: 'disquiet', medium: 'community', campaign: 'launch', uniqueVisitors: 2, demoOpens: 1, pricingViews: 1, signups: 1 },
    { source: 'producthunt', medium: '', campaign: '', uniqueVisitors: 1, demoOpens: 0, pricingViews: 0, signups: 0 }
  ]);
});

test('계측: 원시 IP와 User-Agent를 저장하지 않고 서울 날짜가 바뀌면 해시와 난수도 바뀜', async t => {
  const dir = tempDir(), store = new Store(dir);
  t.after(() => removeDir(dir));
  const visit = at => store.addEvent({ event: 'pageview', ip: '203.0.113.77', userAgent: UA, lang: 'ko', utm: { source: 'direct', medium: '', campaign: '' }, at: new Date(at) });
  assert.equal(await visit('2026-12-17T14:00:00Z'), true);
  assert.equal(await visit('2026-12-17T14:59:59Z'), false);
  assert.equal(await visit('2026-12-17T15:00:00Z'), true);
  await store.close();
  const db = new DatabaseSync(path.join(dir, 'siancheck-launch.db'));
  const rows = db.prepare('SELECT day, visitor FROM events ORDER BY day').all();
  assert.deepEqual(rows.map(r => r.day), ['2026-12-17', '2026-12-18']);
  assert.match(rows[0].visitor, /^[0-9a-f]{64}$/);
  assert.notEqual(rows[0].visitor, rows[1].visitor);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM daily_salt').get().n, 1);
  db.close();
  const raw = fs.readFileSync(path.join(dir, 'siancheck-launch.db')).toString('latin1');
  assert.ok(!raw.includes('203.0.113.77') && !raw.includes('AppleWebKit'));
});

test('재기동 후에도 사전신청 유지', async () => {
  const dataDir = tempDir();
  try {
    for (const expected of [true, false]) {
      const store = new Store(dataDir);
      assert.equal(await store.addWaitlist({ ...VALID, utm: { source: 'direct', medium: '', campaign: '' } }), expected);
      await store.close();
    }
  } finally { removeDir(dataDir); }
});

test('관리 API: 토큰 미설정, 누락, 불일치는 없는 주소와 같은 404', async t => {
  const off = await boot(t), on = await boot(t, { adminToken: TOKEN });
  const missing = await (await on.get('/api/none')).text();
  for (const url of ['/api/admin/summary', '/api/admin/waitlist.csv']) {
    for (const r of [await off.get(url), await off.get(url + '?token='), await off.get(url, { Authorization: 'Bearer ' }), await on.get(url), await on.get(url + '?token=wrong'), await on.get(url, { Authorization: 'Bearer ' + TOKEN + 'x' })]) {
      assert.equal(r.status, 404);
      assert.equal(await r.text(), missing);
    }
  }
});

test('관리 API: 유효한 토큰으로 JSON 집계와 UTF-8 BOM, 수식 방어 CSV 반환', async t => {
  const s = await boot(t, { adminToken: TOKEN });
  await s.post('/api/waitlist', { ...VALID, company: '=HYPERLINK("http://x")', memo: '첫 줄\n"둘째", 줄' });
  const sum = await (await s.get('/api/admin/summary', { Authorization: 'Bearer ' + TOKEN })).json();
  assert.equal(sum.totals.signups, 1);
  assert.deepEqual(sum.signupsByPlan, { solo: 1 });
  const r = await s.get('/api/admin/waitlist.csv?token=' + TOKEN);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv; charset=utf-8/);
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
  const csv = bytes.toString('utf8');
  assert.ok(csv.includes('"\'=HYPERLINK(""http://x"")"') && csv.includes('"첫 줄\n""둘째"", 줄"'));
  for (const v of ['+1', '-1', '@a', ' =1', '\t=1']) assert.equal(csvCell(v).replace(/^"/, '')[0], "'", v);
});

test('정적 화면: 보안 헤더, /demo 직접 열기, 경로 이탈과 서버 파일 차단', async t => {
  const s = await boot(t);
  for (const url of ['/', '/demo', '/demo/', '/?lang=en', '/demo?lang=en']) {
    const r = await s.get(url);
    assert.equal(r.status, 200, url);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  }
  for (const url of ['/server.js', '/db.js', '/package.json', '/data/siancheck-launch.db', '/..%2fserver.js', '/%2e%2e/server.js']) assert.equal((await s.get(url)).status, 404, url);
  const first = await s.get('/demo/app.js');
  assert.equal((await s.get('/demo/app.js', { 'If-None-Match': first.headers.get('etag') })).status, 304);
  assert.equal((await s.post('/', {})).status, 405);
});

test('사전신청 자가 삭제: 즉시 파기되고 존재 여부를 노출하지 않음', async t => {
  const s = await boot(t, { adminToken: 'del-secret' });
  const r1 = await s.post('/api/waitlist', { company: '삭제팀', email: 'del@studio.example', plan: 'studio', memo: '', consent: true, lang: 'ko' });
  assert.equal(r1.status, 201);
  assert.equal((await s.post('/api/waitlist/delete', { email: 'bad-email' })).status, 400);
  const d1 = await s.post('/api/waitlist/delete', { email: 'del@studio.example' });
  assert.equal(d1.status, 200);
  const d2 = await s.post('/api/waitlist/delete', { email: 'never@studio.example' });
  assert.equal(d2.status, 200);
  const sum = await (await s.get('/api/admin/summary', { Authorization: 'Bearer del-secret' })).json();
  assert.equal(sum.totals.signups, 0);
});

test('배포 파일: Render Free Postgres 설정, pg 드라이버, 납품 폴더에 기본 data/ 없음', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies && pkg.dependencies.pg);
  assert.equal(pkg.engines.node, '>=22.0.0');
  const yaml = fs.readFileSync(path.join(APP, 'render.yaml'), 'utf8');
  for (const line of ['databases:', 'name: siancheck-db', 'type: web', 'runtime: node', 'plan: free', 'buildCommand: npm install', 'startCommand: node server.js', 'healthCheckPath: /api/health', 'value: 22.18.0', 'DATABASE_URL']) assert.ok(yaml.includes(line), line);
  assert.ok(!fs.existsSync(path.join(APP, 'data')));
});

test('SSR 영어 현지화: ?lang=en 및 영문 Accept-Language 요청 시 원본 HTML 자체가 영문으로 응답', async t => {
  const s = await boot(t);
  const enQuery = await (await s.get('/?lang=en')).text();
  assert.match(enQuery, /<html lang="en">/);
  assert.match(enQuery, /<title>SIANCHECK — Design Feedback &amp; Client Sign-off<\/title>/);
  assert.match(enQuery, />Stop chasing design feedback in chat\. Get client sign-off with one link\.<\/h1>/);
  const visibleEnText = enQuery.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(visibleEnText, /[가-힣]/);
  const enHeader = await (await s.get('/', { 'Accept-Language': 'en-US,en;q=0.9' })).text();
  assert.match(enHeader, /<html lang="en">/);
  const koHeader = await (await s.get('/', { 'Accept-Language': 'ko-KR,ko;q=0.9' })).text();
  assert.match(koHeader, /<html lang="ko">/);
  assert.match(koHeader, /카톡 시안 피드백 지옥/);
});

// ---------- 검색 노출과 링크 미리보기 ----------
const ORIGIN = 'https://siancheck.onrender.com';
const HANGUL = /[가-힣]/;
const ROOM_NOINDEX = 'noindex, nofollow, noarchive';
const decode = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function readHead(html) {
  const head = html.slice(0, html.indexOf('</head>')), meta = {}, hreflang = {};
  for (const [, key, value] of head.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)">/g)) {
    assert.ok(!(key in meta), '중복 메타 ' + key);
    meta[key] = decode(value);
  }
  for (const [, lang, href] of head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)) hreflang[lang] = href;
  return { head, meta, hreflang, title: decode(/<title>([^<]*)<\/title>/.exec(head)[1]), canonical: (/<link rel="canonical" href="([^"]+)">/.exec(head) || [])[1] };
}
const readLd = html => {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]['@context'], 'https://schema.org');
  return Object.fromEntries(blocks[0]['@graph'].map(node => [node['@type'], node]));
};

test('SEO 파일: robots.txt, sitemap.xml, llms.txt, site.webmanifest', async t => {
  const s = await boot(t);
  const read = async (url, type) => { const r = await s.get(url); assert.equal(r.status, 200, url); assert.equal(r.headers.get('content-type'), type); return r.text(); };
  const robots = (await read('/robots.txt', 'text/plain; charset=utf-8')).split(/\r?\n/);
  for (const line of ['User-agent: *', 'Allow: /', 'Allow: /demo', 'Disallow: /api/', 'Disallow: /r/', `Sitemap: ${ORIGIN}/sitemap.xml`]) assert.ok(robots.includes(line), line);

  const xml = await read('/sitemap.xml', 'application/xml; charset=utf-8');
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset [^>]*xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml">/);
  assert.doesNotMatch(xml, /&(?!amp;)/);
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(m => m[1]);
  assert.deepEqual(entries.map(e => [/<loc>(.*?)<\/loc>/.exec(e)[1], /<priority>(.*?)<\/priority>/.exec(e)[1]]), [[ORIGIN + '/', '1.0'], [ORIGIN + '/?lang=en', '0.9'], [ORIGIN + '/demo', '0.8'], [ORIGIN + '/demo?lang=en', '0.8']]);
  for (const [i, e] of entries.entries()) {
    const day = /<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/.exec(e)[1];
    assert.ok(new Date(day) <= new Date(), day);
    assert.match(e, /<changefreq>weekly<\/changefreq>/);
    const base = ORIGIN + (i < 2 ? '/' : '/demo');
    assert.deepEqual([...e.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g)].map(m => [m[1], m[2]]), [['ko', base], ['en', base + '?lang=en'], ['x-default', base]]);
  }

  const llms = await read('/llms.txt', 'text/plain; charset=utf-8');
  for (const part of ['# SIANCHECK (시안체크)', `${ORIGIN}/)`, `${ORIGIN}/?lang=en`, `${ORIGIN}/demo)`, '0원 | $0', '14,000원 | $12', '29,000원 | $24', '59,000원 | $49', 'V1 to V6', 'Figma', 'CSV']) assert.ok(llms.includes(part), part);

  const manifest = JSON.parse(await read('/site.webmanifest', 'application/manifest+json; charset=utf-8'));
  assert.deepEqual([manifest.start_url, manifest.display, manifest.theme_color, manifest.background_color], ['/', 'standalone', '#0F172A', '#FFFFFF']);
  assert.ok(manifest.name && manifest.short_name && manifest.description);
  for (const icon of manifest.icons) {
    const r = await s.get(icon.src);
    assert.equal(r.status, 200, icon.src);
    assert.equal(r.headers.get('content-type'), icon.type);
  }
  assert.match((await s.get('/')).headers.get('content-security-policy'), /manifest-src 'self'/);
});

test('SEO 이미지: OG 카드와 아이콘은 선언한 크기의 PNG', async t => {
  const s = await boot(t);
  for (const [url, w, h] of [['/assets/og-ko.png', 1200, 630], ['/assets/og-en.png', 1200, 630], ['/assets/icon-192.png', 192, 192], ['/assets/icon-512.png', 512, 512], ['/assets/apple-touch-icon.png', 180, 180]]) {
    const r = await s.get(url);
    assert.equal(r.status, 200, url);
    assert.equal(r.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await r.arrayBuffer());
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [w, h], url);
    assert.ok(png.length < 1024 * 1024, url);
  }
});

test('SEO 메타: KO/EN 랜딩과 샌드박스의 canonical, hreflang, OG, Twitter 태그', async t => {
  const s = await boot(t);
  for (const route of ['/', '/demo']) for (const lang of ['ko', 'en']) {
    const en = lang === 'en', name = route + ' ' + lang;
    const r = await s.get(route + (en ? '?lang=en' : ''));
    assert.equal(r.headers.get('vary'), 'Accept-Language, Accept-Encoding');
    assert.equal(r.headers.get('x-robots-tag'), null);
    const html = await r.text(), h = readHead(html);
    const ko = ORIGIN + route, self = en ? ko + '?lang=en' : ko;
    assert.match(html, new RegExp(`<html lang="${lang}">`));
    assert.equal(h.canonical, self, name);
    assert.deepEqual(h.hreflang, { ko, en: ko + '?lang=en', 'x-default': ko });
    assert.equal(h.meta.robots, 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');
    assert.equal(h.meta['theme-color'], '#0F172A');
    const expected = {
      'og:type': 'website', 'og:site_name': en ? 'SIANCHECK' : '시안체크 | SIANCHECK', 'og:locale': en ? 'en_US' : 'ko_KR', 'og:locale:alternate': en ? 'ko_KR' : 'en_US',
      'og:url': self, 'og:title': h.title, 'og:description': h.meta.description, 'og:image': `${ORIGIN}/assets/og-${lang}.png`, 'og:image:width': '1200', 'og:image:height': '630',
      'twitter:card': 'summary_large_image', 'twitter:title': h.title, 'twitter:description': h.meta.description, 'twitter:image': `${ORIGIN}/assets/og-${lang}.png`, 'twitter:image:alt': h.meta['og:image:alt']
    };
    for (const [key, value] of Object.entries(expected)) assert.equal(h.meta[key], value, name + ' ' + key);
    for (const value of [h.title, h.meta.description, h.meta['og:image:alt'], ...(route === '/' ? [h.meta.keywords] : [])]) assert.equal(HANGUL.test(value), !en, name + ' ' + value);
    if (en) assert.doesNotMatch(h.head, HANGUL);
    assert.match(h.head, /<link rel="manifest" href="\/site\.webmanifest">/);
  }
});

test('SEO 언어 협상: 언어를 밝히지 않는 로봇은 한국어, 304 응답에도 Vary 유지', async t => {
  const s = await boot(t);
  // fetch는 Accept-Language를 자동으로 넣으므로 '*'로 언어 무관 요청을 보낸다
  const bot = await s.get('/', { 'Accept-Language': '*', 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' });
  assert.equal(readHead(await bot.text()).canonical, ORIGIN + '/');
  const cached = await s.get('/', { 'Accept-Language': '*', 'If-None-Match': bot.headers.get('etag') });
  assert.equal(cached.status, 304);
  assert.equal(cached.headers.get('vary'), 'Accept-Language, Accept-Encoding');
});

test('SEO 구조화 데이터: 요금과 FAQ가 화면 문구와 일치하고 EN에는 한글 없음', async t => {
  const s = await boot(t);
  const source = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
  const faq = [...source.matchAll(/<summary data-en="([^"]*)">([^<]*)<\/summary>\s*<p data-en="([^"]*)">([^<]*)<\/p>/g)];
  const plans = [...source.matchAll(/<p class="price"><strong data-en="([^"]*)">([^<]*)<\/strong>/g)];
  assert.equal(faq.length, 3);
  for (const [lang, currency, prices] of [['ko', 'KRW', ['0', '14000', '29000', '59000']], ['en', 'USD', ['0', '12', '24', '49']]]) {
    const ld = readLd(await (await s.get(lang === 'en' ? '/?lang=en' : '/')).text());
    assert.deepEqual(Object.keys(ld).sort(), ['FAQPage', 'Organization', 'SoftwareApplication', 'WebSite']);
    const offers = ld.SoftwareApplication.offers;
    assert.deepEqual(offers.map(o => o.price), prices);
    assert.deepEqual(plans.map(m => m[lang === 'en' ? 1 : 2].replace(/\D/g, '')), prices);
    assert.ok(offers.every(o => o.priceCurrency === currency));
    assert.deepEqual(ld.FAQPage.mainEntity.map(q => [q.name, q.acceptedAnswer.text]), faq.map(m => (lang === 'en' ? [m[1], m[3]] : [m[2], m[4]]).map(decode)));
    assert.equal(HANGUL.test(JSON.stringify(ld)), lang === 'ko');
  }
});

test('SEO 비공개 범위: /r/:id와 /api/*는 정상·오류 응답 모두 색인 금지', async t => {
  const s = await boot(t);
  for (const url of ['/r/AbCdEf123456', '/r/AbCdEf123456?lang=en', '/r/x', '/api/health', '/api/none', '/api/rooms/AbCdEf123456']) assert.equal((await s.get(url)).headers.get('x-robots-tag'), ROOM_NOINDEX, url);
  for (const lang of ['ko', 'en']) {
    const r = await s.get('/r/AbCdEf123456?lang=' + lang);
    assert.equal(r.status, 200);
    const h = readHead(await r.text());
    assert.equal(h.meta.robots, ROOM_NOINDEX);
    assert.equal(h.canonical, undefined);
    assert.deepEqual(h.hreflang, {});
    assert.equal(h.meta['og:url'], undefined);
    assert.equal(HANGUL.test(h.title + h.meta['og:description']), lang === 'ko');
  }
});

test('SEO 환경 변수: PUBLIC_ORIGIN과 검색엔진 소유권 인증 메타', async t => {
  const dataDir = tempDir();
  const env = { ...process.env, HOST: '127.0.0.1', PORT: '0', DATA_DIR: dataDir, PUBLIC_ORIGIN: 'https://www.example.com/', GOOGLE_SITE_VERIFICATION: 'g-code_1', NAVER_SITE_VERIFICATION: 'naver"><script>', BING_SITE_VERIFICATION: 'BING123' };
  const child = spawn(process.execPath, ['server.js'], { cwd: APP, env });
  const exited = new Promise(r => child.once('exit', r));
  t.after(async () => { child.kill(); await exited; removeDir(dataDir); });
  const port = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', d => { const m = /port=(\d+)/.exec(out += d); if (m) resolve(m[1]); });
    child.once('exit', code => reject(new Error('종료 ' + code)));
  });
  const read = async url => (await fetch(`http://127.0.0.1:${port}${url}`)).text();
  for (const url of ['/?lang=ko', '/?lang=en']) {
    const html = await read(url), { meta } = readHead(html);
    assert.equal(meta['google-site-verification'], 'g-code_1');
    assert.equal(meta['naver-site-verification'], 'naver"><script>');
    assert.ok(html.includes('content="naver&quot;&gt;&lt;script&gt;"'));
    assert.equal(meta['msvalidate.01'], 'BING123');
  }
  for (const url of ['/?lang=ko', '/?lang=en', '/demo', '/demo?lang=en', '/robots.txt', '/sitemap.xml', '/llms.txt']) {
    const body = await read(url);
    assert.ok(body.includes('https://www.example.com/') && !body.includes(ORIGIN), url);
  }

  const s = await boot(t, { publicOrigin: 'example.com' });
  const fallback = readHead(await (await s.get('/?lang=ko')).text());
  assert.equal(fallback.canonical, ORIGIN + '/');
  for (const key of ['google-site-verification', 'naver-site-verification', 'msvalidate.01']) assert.ok(!(key in fallback.meta), key);
});

test('실시간 클라우드 룸: 생성, 자산 조회, 게스트 권한 격리, SSE 실시간 브로드캐스트', async t => {
  const s = await boot(t);
  const Core = require('../public/demo/core.js');
  const sampleState = {
    schema: 'siancheck/1',
    project: { id: 'PRJ-TEST-1', name: 'Live Room Test', client: 'ACME', agency: 'Studio', isSynthetic: false, syntheticNotice: '', updatedAtKst: '' },
    versions: {
      v1: { id: 'v1', label: 'V1 Draft', fileName: 'a.png', summary: '', uploadedAtKst: '', source: 'upload', src: null, width: 100, height: 100 },
      v2: { id: 'v2', label: 'V2 Revision', fileName: 'sample-v2.jpg', summary: '', uploadedAtKst: '', source: 'sample', src: 'assets/sample-v2.jpg', width: 864, height: 1152 }
    },
    pins: [{ id: 'PIN-01', number: 1, x: 20, y: 30, version: 'v2', author: 'Designer', role: 'designer', priority: 'required', status: 'open', body: 'Initial pin', createdAtKst: '', replies: [] }],
    nextNumber: 2,
    approval: { status: 'pending' },
    approvalHistory: []
  };
  const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const auth = await s.signup();
  const createRes = await s.post('/api/rooms', { state: sampleState, images: { v1: png1x1 } }, { Cookie: auth.cookie });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.ok(created.roomId && created.editKey);
  assert.equal(created.state.versions.v1.source, 'remote');

  // 자산 바이너리 조회
  const assetRes = await s.get(`/api/rooms/${created.roomId}/assets/v1`);
  assert.equal(assetRes.status, 200);
  assert.equal(assetRes.headers.get('content-type'), 'image/png');

  // /r/:roomId 페이지 응답 확인
  const pageRes = await s.get(`/r/${created.roomId}`);
  assert.equal(pageRes.status, 200);
  assert.match(pageRes.headers.get('content-type'), /text\/html/);

  // 게스트 조회(canEdit=false) vs 에디터 조회(canEdit=true)
  const guestView = await (await s.get(`/api/rooms/${created.roomId}`)).json();
  assert.equal(guestView.canEdit, false);
  const editorView = await (await s.get(`/api/rooms/${created.roomId}?k=${created.editKey}`)).json();
  assert.equal(editorView.canEdit, true);

  // 게스트는 디자이너 핀 삭제 불가(403), 잠금 해제 불가(403)
  const badDel = await s.post(`/api/rooms/${created.roomId}/mutate`, { action: 'deletePin', payload: { pinId: 'PIN-01' }, clientSid: 'guest-1' });
  assert.equal(badDel.status, 403);
  const badUnlock = await s.post(`/api/rooms/${created.roomId}/mutate`, { action: 'unlock', payload: { reason: 'nope' }, clientSid: 'guest-1' });
  assert.equal(badUnlock.status, 403);

  // SSE 연결 후 게스트가 새 핀 등록 -> SSE로 실시간 update 수신
  const ac = new AbortController();
  const sseRes = await fetch((await s.get(`/api/rooms/${created.roomId}`)).url.replace(/\?.*$/, '') + '/events', { signal: ac.signal });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const readUntil = async needle => {
    for (let i = 0; i < 20; i++) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      if (buf.includes(needle)) return buf;
    }
    return buf;
  };
  await readUntil('event: hello');

  const addRes = await s.post(`/api/rooms/${created.roomId}/mutate`, {
    action: 'addPin',
    clientSid: 'guest-1',
    payload: { x: 50, y: 50, version: 'v2', author: 'Guest Lee', role: 'designer', priority: 'required', body: 'Hello live!' }
  });
  assert.equal(addRes.status, 200);
  const added = await addRes.json();
  // 게스트가 role='designer'를 보내도 서버가 강제로 'client'로 고정
  assert.equal(added.state.pins[1].role, 'client');
  const sseOut = await readUntil('Hello live!');
  assert.match(sseOut, /event: update/);
  assert.match(sseOut, /Hello live!/);
  ac.abort();
});

test('피그마 연동 프록시: URL/토큰/SSRF 검증 및 정상 프레임 반환', async t => {
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const mockFetch = async url => {
    if (String(url).startsWith('https://api.figma.com/v1/images/')) {
      return new Response(JSON.stringify({ images: { '1:2': 'https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/test.png' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).startsWith('https://figma-alpha-api.s3.us-west-2.amazonaws.com/')) {
      return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    return new Response('nope', { status: 404 });
  };
  const s = await boot(t, { fetchFn: mockFetch });
  assert.equal((await s.post('/api/figma/import', { url: 'http://127.0.0.1/secret', token: 'figd_test' })).status, 400);
  assert.equal((await s.post('/api/figma/import', { url: 'https://www.figma.com/design/AbCdEf123456/File', token: 'figd_test' })).status, 400);
  const ok = await s.post('/api/figma/import', { url: 'https://www.figma.com/design/AbCdEf123456/Hero?node-id=1-2', token: 'figd_test' });
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.fileName, 'figma-1-2.png');
  assert.match(data.dataUrl, /^data:image\/png;base64,/);
});

test('코어 회귀 검증: 최신순 시각 정렬, EN 샘플 메타 정리, 이메일 검사, 승인 백업 변조 차단, 답글 수정·삭제', async t => {
  const Core = require('../public/demo/core.js');
  // 1) 이메일 형식 검사
  assert.equal(Core.isValidEmail('name@company.com'), true);
  assert.equal(Core.isValidEmail('bad-email'), false);
  assert.equal(Core.isValidEmail(''), false);

  // 2) 최신순 정렬: 핀 번호보다 실제 작성 시각 우선
  const sorted = Core.sortPinsBy([
    { id: 'P1', number: 1, priority: 'required', status: 'open', createdAtIso: '2026-12-17T10:00:00Z' },
    { id: 'P2', number: 2, priority: 'required', status: 'open', createdAtIso: '2026-12-17T08:00:00Z' },
    { id: 'P3', number: 3, priority: 'required', status: 'open', createdAtIso: '2026-12-17T09:00:00Z' }
  ], 'newest');
  assert.deepEqual(sorted.map(p => p.id), ['P1', 'P3', 'P2']);

  // 3) EN 샘플 프로젝트 승격 시 (sample client)/(sample agency) 제거
  const st = Core.createBlankProject({ name: 'Demo', client: 'Atelier Oro (sample client)', agency: 'Studio Monoline (sample agency)' }).state;
  st.project.isSynthetic = true;
  st.project.id = 'PRJ-SYN-2026-01';
  Core.promoteSyntheticProject(st, new Date(), []);
  assert.equal(st.project.client, '');
  assert.equal(st.project.agency, '');
  assert.equal(st.project.isSynthetic, false);

  // 4) 승인 백업 변조 차단 (snapshot 불일치 / approvalHistory 메모 불일치)
  const p = Core.addPin(st, { x: 10, y: 20, version: 'v2', author: 'Kim', role: 'client', priority: 'required', body: 'Original' }).pin;
  Core.approve(st, { version: 'v2', name: 'Approver', note: 'Clean sign-off', sha256: 'abc123' }, new Date('2026-12-17T05:00:00Z'));
  const cleanBackup = JSON.stringify(Core.makeBackup(st, {}));
  assert.ok(!Core.parseBackup(cleanBackup).error);
  const tamperedSnap = JSON.parse(cleanBackup);
  tamperedSnap.state.pins[0].body = 'Tampered after sign-off';
  assert.ok(Core.parseBackup(JSON.stringify(tamperedSnap)).error);
  const tamperedNote = JSON.parse(cleanBackup);
  tamperedNote.state.approval.note = 'Forged note';
  assert.ok(Core.parseBackup(JSON.stringify(tamperedNote)).error);

  // 5) 라이브 룸 답글 수정·삭제 및 게스트 권한 격리
  const s = await boot(t);
  Core.unlock(st, 'reopen');
  const auth = await s.signup();
  const createRes = await s.post('/api/rooms', { state: st, images: {} }, { Cookie: auth.cookie });
  assert.equal(createRes.status, 201);
  const { roomId, editKey } = await createRes.json();
  const r1 = await (await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'addReply', clientSid: 'guest-a', payload: { pinId: p.id, author: 'Guest A', role: 'client', body: 'First reply' }
  })).json();
  const repId = r1.state.pins[0].replies[0].id;
  // 다른 게스트는 수정/삭제 불가 (403)
  assert.equal((await s.post(`/api/rooms/${roomId}/mutate`, { action: 'updateReply', clientSid: 'guest-b', payload: { pinId: p.id, replyId: repId, body: 'Hijack' } })).status, 403);
  assert.equal((await s.post(`/api/rooms/${roomId}/mutate`, { action: 'deleteReply', clientSid: 'guest-b', payload: { pinId: p.id, replyId: repId } })).status, 403);
  // 작성자 본인 게스트는 수정 가능
  const upd = await s.post(`/api/rooms/${roomId}/mutate`, { action: 'updateReply', clientSid: 'guest-a', payload: { pinId: p.id, replyId: repId, body: 'Edited reply' } });
  assert.equal(upd.status, 200);
  assert.equal((await upd.json()).state.pins[0].replies[0].body, 'Edited reply');
  // 에디터는 삭제 가능
  const del = await s.post(`/api/rooms/${roomId}/mutate`, { action: 'deleteReply', editKey, clientSid: 'editor-1', payload: { pinId: p.id, replyId: repId } });
  assert.equal(del.status, 200);
  assert.equal((await del.json()).state.pins[0].replies.length, 0);
});

test('P0/P1 통합 회귀: 손상 PNG·위장 GIF 차단, 동시 승인/편집 409 충돌, 그래핌 한도, SSE 중복 제거', async t => {
  const Core = require('../public/demo/core.js');
  // 1) 정상 1x1 PNG vs IEND 잘린 PNG vs .png 위장 42B GIF
  const validPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const validPngBuf = Buffer.from(validPngB64, 'base64');
  assert.equal(Core.validateImageBytes(validPngBuf, 'ok.png', 'image/png'), null);
  const truncPngBuf = validPngBuf.subarray(0, validPngBuf.length - 16);
  assert.ok(Core.validateImageBytes(truncPngBuf, 'trunc.png', 'image/png'));
  const gifBuf = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  assert.ok(Core.validateImageBytes(gifBuf, 'disguised.png', 'image/png'));

  // 2) 그래핌 안전 2,000자 제한 & 복합 이모지 보존
  const longText = '가'.repeat(2000) + '👩🏽‍💻끝';
  assert.equal(Core.countGraphemes(longText), 2002);
  assert.ok(Core.validatePinInput({ author: 'Kim', body: longText }).body);
  const sliced = Core.safeSlice('가'.repeat(1999) + '👩🏽‍💻끝', 2000);
  assert.ok(sliced.endsWith('👩🏽‍💻'));

  // 3) 라이브 룸 서버: 손상 PNG 업로드 400 차단, 동시 편집 409 충돌, 동일 버전 승인 409 충돌, SSE sid 중복 제거
  const s = await boot(t);
  const st = Core.createBlankProject({ name: 'Concurrency Audit' }).state;
  const p1 = Core.addPin(st, { x: 20, y: 20, version: 'v2', author: 'Kim', role: 'designer', priority: 'required', body: 'Initial text' }).pin;
  const auth = await s.signup();
  const createRes = await s.post('/api/rooms', { state: st, images: {} }, { Cookie: auth.cookie });
  assert.equal(createRes.status, 201);
  const { roomId, editKey, revision: initRev } = await createRes.json();

  // 손상된 PNG 업로드는 HTTP 400으로 거부
  const badAsset = await s.post(`/api/rooms/${roomId}/assets/v2`, {
    editKey, fileName: 'trunc.png', dataUrl: 'data:image/png;base64,' + truncPngBuf.toString('base64'), width: 1, height: 1
  });
  assert.equal(badAsset.status, 400);
  // 정상 PNG 업로드는 HTTP 200
  const okAsset = await s.post(`/api/rooms/${roomId}/assets/v2`, {
    editKey, fileName: 'ok.png', dataUrl: 'data:image/png;base64,' + validPngB64, width: 1, height: 1
  });
  assert.equal(okAsset.status, 200);
  const afterAsset = await okAsset.json();

  // 동시 편집 충돌: A가 먼저 저장 → B가 옛 baseBody로 저장 시 409 CONFLICT_PIN_EDIT
  const editA = await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'updatePin', editKey, clientSid: 'pc-1',
    payload: { pinId: p1.id, body: '32px 유지', priority: 'required', baseBody: 'Initial text', basePriority: 'required', baseRev: 0 }
  });
  assert.equal(editA.status, 200);
  const editB = await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'updatePin', editKey, clientSid: 'mob-1',
    payload: { pinId: p1.id, body: '28px 변경', priority: 'required', baseBody: 'Initial text', basePriority: 'required', baseRev: 0 }
  });
  assert.equal(editB.status, 409);
  const editBBody = await editB.json();
  assert.equal(editBBody.error, 'CONFLICT_PIN_EDIT');
  assert.equal(editBBody.pin.body, '32px 유지');

  // 동일 버전 승인 경합: 승인창 스냅샷 후 새 필수 핀 추가 → 구 스냅샷으로 승인 제출 시 409 CONFLICT_APPROVAL_STALE
  const snapState = editBBody.state;
  const snapRev = editBBody.revision;
  const snapSig = Core.approvalPinSignature(snapState, 'v2');
  const addNew = await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'addPin', editKey, clientSid: 'pc-1',
    payload: { x: 40, y: 40, version: 'v2', author: 'Lee', role: 'designer', priority: 'required', body: 'Late urgent fix' }
  });
  assert.equal(addNew.status, 200);
  const staleApprove = await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'approve', clientSid: 'mob-1',
    payload: { version: 'v2', name: 'Client', expectedRevision: snapRev, expectedPinSig: snapSig }
  });
  assert.equal(staleApprove.status, 409);
  const staleBody = await staleApprove.json();
  assert.equal(staleBody.error, 'CONFLICT_APPROVAL_STALE');
  assert.equal(staleBody.state.approval.status, 'pending');

  // 최신 스냅샷으로 재동의 제출 시 200 승인 성공
  const freshApprove = await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'approve', clientSid: 'mob-1',
    payload: { version: 'v2', name: 'Client', expectedRevision: staleBody.revision, expectedPinSig: Core.approvalPinSignature(staleBody.state, 'v2') }
  });
  assert.equal(freshApprove.status, 200);
  assert.equal((await freshApprove.json()).state.approval.status, 'approved');

  // 잠금 해제 시 해제자(by)와 사유가 감사 이력에 기록됨
  const unl = await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'unlock', editKey, clientSid: 'pc-1',
    payload: { reason: 'Client requested headline tweak', by: 'Park Designer' }
  });
  assert.equal(unl.status, 200);
  const unlState = (await unl.json()).state;
  assert.equal(unlState.approvalHistory[unlState.approvalHistory.length - 1].by, 'Park Designer');

  // SSE 동일 sid 재연결 시 접속자 수 중복 집계 없음 (viewers === 1)
  const roomUrl = (await s.get(`/api/rooms/${roomId}`)).url.replace(/\?.*$/, '');
  const ac1 = new AbortController(), ac2 = new AbortController();
  const sse1 = await fetch(roomUrl + '/events?sid=same-sid-1', { signal: ac1.signal });
  assert.equal(sse1.status, 200);
  const sse2 = await fetch(roomUrl + '/events?sid=same-sid-1', { signal: ac2.signal });
  assert.equal(sse2.status, 200);
  const reader2 = sse2.body.getReader();
  const chunk = new TextDecoder().decode((await reader2.read()).value);
  assert.match(chunk, /"viewers":1/);
  ac1.abort(); ac2.abort();
});

test('2차 감사 P0/P1 회귀: 승인 당사자 변조 차단, 샘플 오승인 차단, 동일 버전명 식별, 승인 요약 전체 미해결, 3자 편집 충돌', async t => {
  const Core = require('../public/demo/core.js');
  const crypto = require('node:crypto');

  // 1) 동일 사용자 지정 버전명('검토 대상')이어도 V1/V2 고유 번호 유지
  const st = Core.createBlankProject({ name: 'Studio QA', client: '', agency: '' }).state;
  st.versions.v1.label = '검토 대상';
  st.versions.v2.label = '검토 대상';
  assert.equal(Core.versionDisplayLabel(st, 'v1'), 'V1 · 검토 대상');
  assert.equal(Core.versionDisplayLabel(st, 'v2'), 'V2 · 검토 대상');

  // 2) 실무 프로젝트(isSynthetic=false)에서는 sample 버전 승인 거부
  st.versions.v2.source = 'sample';
  st.versions.v2.fileName = 'sample-v2.jpg';
  const badSampleAp = Core.approve(st, { version: 'v2', name: 'Approver' }, new Date('2026-12-18T01:00:00Z'));
  assert.ok(badSampleAp.errors && badSampleAp.errors.version);

  // 3) 정상 업로드 버전 승인 → 프로젝트/고객/에이전시 변조 백업 차단 + V2 요약에 V1 미해결 1건 병기
  st.versions.v1.source = 'upload'; st.versions.v1.fileName = 'v1.png';
  st.versions.v2.source = 'upload'; st.versions.v2.fileName = 'v2.png';
  Core.addPin(st, { x: 10, y: 10, version: 'v1', author: 'Kim', role: 'client', priority: 'required', body: 'V1 required fix' });
  const okAp = Core.approve(st, { version: 'v2', name: 'Approver', sha256: '9748c3154864d4cf0000111122223333' }, new Date('2026-12-18T01:05:00Z'));
  assert.ok(okAp.approval && okAp.approval.project.name === 'Studio QA');
  const sumV2 = Core.formatShareSummary(st, 'v2', false);
  assert.match(sumV2, /승인 당시 프로젝트 전체 미해결 필수 1건/);
  assert.match(sumV2, /SHA-256 9748c3154864d4cf/);

  const validPngB64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const backup = Core.makeBackup(st, { v1: validPngB64, v2: validPngB64 });
  assert.ok(!Core.parseBackup(JSON.stringify(backup)).error);
  const forged = Core.clone(backup);
  forged.state.project.name = 'RENAMED DEMO';
  forged.state.project.client = 'Changed Customer';
  forged.state.project.agency = 'New agency';
  assert.ok(Core.parseBackup(JSON.stringify(forged)).error);

  // 4) 라이브 룸: 서버 승인 recordSha256 발급 + 3자 편집 충돌 차단
  const s = await boot(t);
  Core.unlock(st, 'reopen for live test', new Date(), 'Lead');
  const auth = await s.signup();
  const createRes = await s.post('/api/rooms', { state: st, images: { v1: validPngB64, v2: validPngB64 } }, { Cookie: auth.cookie });
  assert.equal(createRes.status, 201);
  const { roomId, editKey, state: liveSt } = await createRes.json();
  const pinId = liveSt.pins[0].id;
  // PC가 1차 수정 (rev 0 -> 1)
  assert.equal((await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'updatePin', editKey, clientSid: 'pc',
    payload: { pinId, body: '32px 유지', priority: 'required', baseBody: 'V1 required fix', basePriority: 'required', baseRev: 0 }
  })).status, 200);
  // 모바일이 옛 baseRev=0으로 1차 시도 → 409, 같은 옛 baseRev=0으로 재시도해도 계속 409!
  assert.equal((await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'updatePin', editKey, clientSid: 'mob',
    payload: { pinId, body: '28px 변경', priority: 'required', baseBody: 'V1 required fix', basePriority: 'required', baseRev: 0 }
  })).status, 409);
  assert.equal((await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'updatePin', editKey, clientSid: 'mob',
    payload: { pinId, body: '28px 변경', priority: 'required', baseBody: 'V1 required fix', basePriority: 'required', baseRev: 0 }
  })).status, 409);
  // 그 사이 3차 수정(rev 1 -> 2)이 끼어들면 모바일이 rev=1 기준으로 덮어쓰기 눌러도 다시 409!
  assert.equal((await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'updatePin', editKey, clientSid: 'pc',
    payload: { pinId, body: '36px 최종', priority: 'required', baseBody: '32px 유지', basePriority: 'required', baseRev: 1 }
  })).status, 200);
  assert.equal((await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'updatePin', editKey, clientSid: 'mob',
    payload: { pinId, body: '28px 변경', priority: 'required', baseBody: '32px 유지', basePriority: 'required', baseRev: 1 }
  })).status, 409);
  // 최신 rev=2 확인 후 승인하면 recordSha256이 정확히 찍힘
  const latest = await (await s.get(`/api/rooms/${roomId}`)).json();
  const apRes = await s.post(`/api/rooms/${roomId}/mutate`, {
    action: 'approve', clientSid: 'mob',
    payload: { version: 'v2', name: 'Final Client', expectedRevision: latest.revision, expectedPinSig: Core.approvalPinSignature(latest.state, 'v2') }
  });
  assert.equal(apRes.status, 200);
  const apState = (await apRes.json()).state;
  const expectedHash = crypto.createHash('sha256').update(Core.approvalCanonicalPayload(apState)).digest('hex');
  assert.equal(apState.approval.recordSha256, expectedHash);
});

test('계정 로그인 필수 + 1회 무료 실전 룸 체험 + 2회차 402 업그레이드 벽', async t => {
  const s = await boot(t);
  const Core = require('../public/demo/core.js');
  const st = Core.createBlankProject({ name: 'Trial Gate Test' }).state;

  // 비로그인 룸 생성은 401 AUTH_REQUIRED
  const unauth = await s.post('/api/rooms', { state: st, images: {} });
  assert.equal(unauth.status, 401);
  assert.equal((await unauth.json()).error, 'AUTH_REQUIRED');

  // 가입 → 세션 유지 + trialRoomsUsed=0
  const { cookie, email, password } = await s.signup('박지훈 디자이너', 'park@studio.kr', 'secret123');
  const me1 = await (await s.get('/api/auth/me', { Cookie: cookie })).json();
  assert.equal(me1.user.name, '박지훈 디자이너');
  assert.equal(me1.user.trialRoomsUsed, 0);

  // 1회차 룸 생성 성공 (201) + trialRoomsUsed=1
  const r1 = await s.post('/api/rooms', { state: st, images: {} }, { Cookie: cookie });
  assert.equal(r1.status, 201);
  const d1 = await r1.json();
  assert.equal(d1.user.trialRoomsUsed, 1);
  assert.equal(d1.rooms.length, 1);

  // 2회차 룸 생성은 402 TRIAL_LIMIT_REACHED 차단
  const r2 = await s.post('/api/rooms', { state: st, images: {} }, { Cookie: cookie });
  assert.equal(r2.status, 402);
  assert.equal((await r2.json()).error, 'TRIAL_LIMIT_REACHED');

  // 로그아웃 → 세션 만료 → 재로그인 복구
  assert.equal((await s.post('/api/auth/logout', {}, { Cookie: cookie })).status, 200);
  assert.equal((await (await s.get('/api/auth/me', { Cookie: cookie })).json()).user, null);
  const loginRes = await s.post('/api/auth/login', { email, password });
  assert.equal(loginRes.status, 200);
  const loginCookie = String(loginRes.headers.get('set-cookie') || '').split(';')[0];
  const me2 = await (await s.get('/api/auth/me', { Cookie: loginCookie })).json();
  assert.equal(me2.user.trialRoomsUsed, 1);
  assert.equal(me2.rooms.length, 1);
});
