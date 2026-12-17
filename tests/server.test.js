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
  return { app, post, logs, get: (url, headers) => fetch(base + url, { headers }) };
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
  const createRes = await s.post('/api/rooms', { state: sampleState, images: { v1: png1x1 } });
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
