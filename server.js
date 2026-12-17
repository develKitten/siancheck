// 시안체크 공개 런칭 서버: 랜딩(/), 체험 샌드박스(/demo), 사전신청과 방문 계측 API
// 실행: node server.js (PORT 기본 4173, HOST 기본 0.0.0.0, DATA_DIR 기본 ./data, ADMIN_TOKEN을 설정해야 관리 API가 열린다)
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createStore } = require('./db.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml'
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  // Pretendard 웹폰트만 외부(jsDelivr)에서 받는다
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net; img-src 'self' blob: data:; connect-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'"
};
const BODY_LIMIT = 16 * 1024;
const WINDOW_MS = 60 * 1000;
const WAITLIST_PER_MINUTE = 10;
const TRACK_PER_MINUTE = 120;
const PLANS = ['free', 'solo', 'studio', 'pro'];
const EVENTS = ['pageview', 'demo_open', 'pricing_view'];
const EMAIL = /^[^\s@<>"(),:;\\[\]]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const BOT = /bot\b|crawl|spider|slurp|scrap|preview|headless|lighthouse|monitor|uptime|facebookexternalhit|curl|wget|python|axios|node|okhttp|go-http|java\//i;

class HttpError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

// 공개 파일을 기동할 때 한 번 읽어 둔다. 목록에 없는 경로는 열 수 없다
function loadPublic() {
  const files = new Map();
  const walk = (dir, url) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name), type = TYPES[path.extname(entry.name)];
      if (entry.isDirectory()) { walk(full, url + entry.name + '/'); continue; }
      if (!entry.isFile() || !type) continue;
      const body = fs.readFileSync(full);
      const file = { type, body, gzip: /^text|svg/.test(type) ? zlib.gzipSync(body) : null, etag: '"' + crypto.createHash('sha256').update(body).digest('hex').slice(0, 24) + '"' };
      if (entry.name !== 'index.html') { files.set(url + entry.name, file); continue; }
      files.set(url, file);
      if (url !== '/') files.set(url.slice(0, -1), file);
    }
  };
  walk(PUBLIC_DIR, '/');
  return files;
}

// 키별로 최근 1분의 요청 수를 제한한다
function rateLimiter(max) {
  const hits = new Map();
  return key => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, list] of hits) if (now - list[list.length - 1] >= WINDOW_MS) hits.delete(k);
    const recent = (hits.get(key) || []).filter(t => now - t < WINDOW_MS);
    if (recent.length >= max) throw new HttpError(429, 'RATE_LIMITED', { retryAfter: Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000)) });
    recent.push(now);
    hits.set(key, recent);
  };
}

async function readJson(req) {
  // JSON만 받으면 다른 사이트의 폼이 사전신청을 대신 보낼 수 없다
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'JSON_REQUIRED');
  const chunks = [];
  let size = 0;
  // 한도를 넘어도 연결을 끊지 않고 나머지를 버려야 클라이언트가 413 응답을 받는다
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= BODY_LIMIT) chunks.push(chunk);
    else if (size > BODY_LIMIT * 64) break;
  }
  if (size > BODY_LIMIT) throw new HttpError(413, 'TOO_LARGE');
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { throw new HttpError(400, 'INVALID_JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'INVALID_JSON');
  return value;
}

const text = v => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim() : '';
const slug = v => text(v).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
const readUtm = b => ({ source: slug(b.utm_source) || 'direct', medium: slug(b.utm_medium), campaign: slug(b.utm_campaign) });
const readLang = b => b.lang === 'en' ? 'en' : 'ko';

function readApplication(body) {
  const v = { company: text(body.company), email: text(body.email).toLowerCase(), plan: text(body.plan) || 'studio', memo: text(body.memo), lang: readLang(body), utm: readUtm(body) };
  const fields = {};
  if (!v.company) fields.company = 'REQUIRED'; else if (v.company.length > 80) fields.company = 'TOO_LONG';
  if (!v.email) fields.email = 'REQUIRED'; else if (v.email.length > 254 || !EMAIL.test(v.email)) fields.email = 'INVALID';
  if (!PLANS.includes(v.plan)) fields.plan = 'INVALID';
  if (v.memo.length > 300) fields.memo = 'TOO_LONG';
  if (body.consent !== true) fields.consent = 'REQUIRED';
  if (Object.keys(fields).length) throw new HttpError(400, 'INVALID_INPUT', { fields });
  return v;
}

function createServer(options) {
  const opt = Object.assign({ port: 4173, host: '0.0.0.0', dataDir: './data', databaseUrl: '', adminToken: '', onRender: false, log: console.log }, options);
  const files = loadPublic();
  const store = createStore({ dataDir: path.resolve(opt.dataDir), databaseUrl: opt.databaseUrl });
  const limitWaitlist = rateLimiter(WAITLIST_PER_MINUTE), limitTrack = rateLimiter(TRACK_PER_MINUTE);
  const digest = v => crypto.createHash('sha256').update(v).digest();

  // Render에서는 모든 요청이 프록시를 거친다. 그 밖의 환경에서는 위조할 수 있는 전달 헤더를 믿지 않는다
  const clientIp = req => {
    const h = req.headers;
    const forwarded = opt.onRender && (h['cf-connecting-ip'] || h['true-client-ip'] || String(h['x-forwarded-for'] || '').split(',')[0]);
    return String(forwarded || req.socket.remoteAddress || '').trim();
  };
  const isAdmin = (req, url) => {
    if (!opt.adminToken) return false;
    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
    return crypto.timingSafeEqual(digest(bearer ? bearer[1] : url.searchParams.get('token') || ''), digest(opt.adminToken));
  };

  function send(req, res, status, headers, body) {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Length': Buffer.byteLength(body), ...headers });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  const json = (req, res, status, value, headers) => send(req, res, status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }, JSON.stringify(value));

  async function handleApi(req, res, url) {
    const route = req.method + ' ' + url.pathname;
    if (route === 'GET /api/health' || route === 'HEAD /api/health') return json(req, res, 200, { ok: true, status: 'healthy' });
    if (route === 'POST /api/waitlist') {
      limitWaitlist(clientIp(req));
      const application = readApplication(await readJson(req));
      if (!(await store.addWaitlist(application))) return json(req, res, 200, { ok: true, alreadyRegistered: true });
      opt.log(`WAITLIST_NEW plan=${application.plan} source=${application.utm.source} lang=${application.lang}`);
      return json(req, res, 201, { ok: true, alreadyRegistered: false });
    }
    if (route === 'POST /api/waitlist/delete') {
      limitWaitlist(clientIp(req));
      const body = await readJson(req);
      const email = text(body.email).toLowerCase();
      if (!email || email.length > 254 || !EMAIL.test(email)) throw new HttpError(400, 'INVALID_INPUT', { fields: { email: 'INVALID' } });
      await store.deleteWaitlist(email);
      return json(req, res, 200, { ok: true });
    }
    if (route === 'POST /api/track') {
      const ip = clientIp(req), userAgent = String(req.headers['user-agent'] || '');
      limitTrack(ip);
      const body = await readJson(req);
      if (!EVENTS.includes(body.event)) throw new HttpError(400, 'INVALID_EVENT');
      if (!userAgent || BOT.test(userAgent)) return json(req, res, 202, { ok: true, counted: false });
      return json(req, res, 202, { ok: true, counted: await store.addEvent({ event: body.event, ip, userAgent, lang: readLang(body), utm: readUtm(body) }) });
    }
    if (route === 'GET /api/admin/summary' && isAdmin(req, url)) return json(req, res, 200, await store.summary());
    if (route === 'GET /api/admin/waitlist.csv' && isAdmin(req, url)) {
      return send(req, res, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="siancheck-waitlist.csv"', 'Cache-Control': 'no-store' }, await store.waitlistCsv());
    }
    throw new HttpError(404, 'NOT_FOUND');
  }

  function handleStatic(req, res, url) {
    const file = files.get(url.pathname);
    if (!file) throw new HttpError(404, 'NOT_FOUND');
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
    const headers = { 'Content-Type': file.type, 'Cache-Control': 'no-cache', ETag: file.etag, Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === file.etag) { res.writeHead(304, { ...SECURITY_HEADERS, ETag: file.etag }); res.end(); return; }
    const gzip = file.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gzip) headers['Content-Encoding'] = 'gzip';
    send(req, res, 200, headers, gzip ? file.gzip : file.body);
  }

  const server = http.createServer(async (req, res) => {
    try {
      let url;
      try { url = new URL(req.url, 'http://localhost'); } catch (e) { throw new HttpError(400, 'INVALID_URL'); }
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url); else handleStatic(req, res, url);
    } catch (e) {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      const known = e instanceof HttpError;
      if (!known) console.error('REQUEST_FAILED', req.method, e.code || e.name);
      const { retryAfter, ...extra } = (known && e.extra) || {};
      json(req, res, known ? e.status : 500, { ok: false, error: known ? e.code : 'SERVER_ERROR', ...extra }, retryAfter ? { 'Retry-After': String(retryAfter) } : {});
    }
  });
  server.requestTimeout = 15000;

  return {
    store,
    start: async () => {
      await store.init();
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(opt.port, opt.host, () => resolve({ port: server.address().port }));
      });
    },
    stop: () => new Promise(resolve => { server.close(async () => { await store.close(); resolve(); }); server.closeAllConnections(); })
  };
}

if (require.main === module) {
  const app = createServer({
    port: Number(process.env.PORT || 4173), host: process.env.HOST || '0.0.0.0', dataDir: process.env.DATA_DIR || './data',
    databaseUrl: process.env.DATABASE_URL || '', adminToken: process.env.ADMIN_TOKEN || '', onRender: process.env.RENDER === 'true'
  });
  app.start().then(({ port }) => console.log('SERVER_READY port=' + port), e => { console.error('SERVER_START_FAILED', e.code || e.message); process.exit(1); });
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.stop().then(() => process.exit(0)));
}

module.exports = { createServer };
