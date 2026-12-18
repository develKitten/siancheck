// 시안체크 공개 런칭 서버: SSR 다국어 랜딩(/), 로컬 체험(/demo), 실시간 클라우드 공유룸(/r/:id + SSE), 피그마 연동, 사전신청·계측 API
// 실행: node server.js (PORT 기본 4173, HOST 기본 0.0.0.0, DATA_DIR 기본 ./data, DATABASE_URL, ADMIN_TOKEN, PUBLIC_ORIGIN, GOOGLE/NAVER/BING_SITE_VERIFICATION)
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createStore } = require('./db.js');
const Core = require('./public/demo/core.js');
const Seo = require('./seo.js');
const { escapeAttr, unescapeHtml } = Seo;

const PUBLIC_DIR = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8'
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), display-capture=(self)',
  // Pretendard 웹폰트만 외부(jsDelivr)에서 받는다
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net; img-src 'self' blob: data:; media-src blob:; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'"
};
const BODY_LIMIT = 16 * 1024;
const MUTATE_BODY_LIMIT = 64 * 1024;
const ASSET_BODY_LIMIT = 8 * 1024 * 1024;
const ROOM_CREATE_BODY_LIMIT = 18 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const WINDOW_MS = 60 * 1000;
const WAITLIST_PER_MINUTE = 10;
const TRACK_PER_MINUTE = 120;
const ROOM_CREATE_PER_MINUTE = 12;
const ROOM_MUTATE_PER_MINUTE = 90;
const FIGMA_PER_MINUTE = 20;
const PLANS = ['free', 'solo', 'studio', 'pro'];
const EVENTS = ['pageview', 'demo_open', 'pricing_view'];
const EMAIL = /^[^\s@<>"(),:;\\[\]]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const BOT = /bot\b|crawl|spider|slurp|scrap|preview|headless|lighthouse|monitor|uptime|facebookexternalhit|curl|wget|python|axios|node|okhttp|go-http|java\//i;
const ROOM_ID_RE = /^[A-Za-z0-9_-]{8,24}$/;
const ROOM_PAGE_RE = /^\/r\/[A-Za-z0-9_-]{8,24}\/?$/;
const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/;

class HttpError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

// 서버 측 영어 랜딩 SSR: ?lang=en 또는 비한국어 요청 시 JS 실행 전에도 100% 영문 HTML 반환
function renderLandingEn(koHtml, origin = Seo.DEFAULT_ORIGIN) {
  let html = Seo.landingHeadEn(koHtml, origin)
    .replace(/(<button[^>]*id="trialSubmit"[^>]*>)[^<]*(<\/button>)/, '$1Join the free trial$2');

  // data-en-src / data-en-alt / data-en-aria-label 속성 치환 (data-ko-* 보존)
  for (const attr of ['src', 'alt', 'aria-label']) {
    const tagRe = new RegExp(`<([a-z0-9]+)\\b([^>]*\\bdata-en-${attr}="([^"]*)"[^>]*)>`, 'gi');
    html = html.replace(tagRe, (full, tag, attrs, enVal) => {
      const origRe = new RegExp(`\\b${attr}="([^"]*)"`, 'i');
      const m = origRe.exec(attrs);
      if (!m) return full;
      const koVal = m[1];
      const nextAttrs = attrs.replace(origRe, `${attr}="${enVal}" data-ko-${attr}="${koVal}"`);
      return `<${tag}${nextAttrs}>`;
    });
  }
  // data-en 텍스트 치환 (data-ko 보존)
  html = html.replace(/<([a-z0-9]+)\b([^>]*\bdata-en="([^"]*)"[^>]*)>([^<]*)<\/\1>/gi, (full, tag, attrs, enVal, koVal) => {
    const koEsc = escapeAttr(unescapeHtml(koVal));
    return `<${tag}${attrs} data-ko="${koEsc}">${enVal}</${tag}>`;
  });
  // data-keep-lang 링크에 ?lang=en 부여
  html = html.replace(/<a\b([^>]*\bdata-keep-lang\b[^>]*)>/gi, (full, attrs) => {
    return '<a' + attrs.replace(/\bhref="([^"?#]*)(?:\?[^"#]*)?(#[^"]*)?"/i, 'href="$1?lang=en$2"') + '>';
  });
  // KO/EN 버튼 aria-pressed 초기값
  html = html.replace(/(<button[^>]*data-lang="en"[^>]*)(>)/i, '$1 aria-pressed="true"$2');
  html = html.replace(/(<button[^>]*data-lang="ko"[^>]*)(>)/i, '$1 aria-pressed="false"$2');
  return html;
}

function packFile(type, buf) {
  return {
    type,
    body: buf,
    gzip: /^text|svg|xml|json/.test(type) ? zlib.gzipSync(buf) : null,
    etag: '"' + crypto.createHash('sha256').update(buf).digest('hex').slice(0, 24) + '"'
  };
}

// 공개 파일을 기동할 때 한 번 읽어 둔다. 목록에 없는 경로는 열 수 없다
// 언어별로 내용이 다른 화면(랜딩, 샌드박스, 검수룸)은 pages에 따로 둔다
function loadPublic(origin, siteVerification) {
  const files = new Map(), html = {};
  const withOrigin = buf => origin === Seo.DEFAULT_ORIGIN ? buf : Buffer.from(buf.toString('utf8').replaceAll(Seo.DEFAULT_ORIGIN, origin), 'utf8');
  const walk = (dir, url) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name), ext = path.extname(entry.name), type = TYPES[ext];
      if (entry.isDirectory()) { walk(full, url + entry.name + '/'); continue; }
      if (!entry.isFile() || !type) continue;
      const raw = fs.readFileSync(full);
      const body = ext === '.html' || ext === '.txt' ? withOrigin(raw) : raw;
      if (entry.name === 'index.html') html[url] = { text: body.toString('utf8'), lastmod: fs.statSync(full).mtime };
      else files.set(url + entry.name, packFile(type, body));
    }
  };
  walk(PUBLIC_DIR, '/');
  const landing = html['/'], demo = html['/demo/'];
  files.set('/sitemap.xml', packFile(TYPES['.xml'], Buffer.from(Seo.sitemap([
    { path: '/', lastmod: landing.lastmod, changefreq: 'weekly', priority: ['1.0', '0.9'] },
    { path: '/demo', lastmod: demo.lastmod, changefreq: 'weekly', priority: ['0.8', '0.8'] }
  ], origin), 'utf8')));

  const pack = text => packFile(TYPES['.html'], Buffer.from(text, 'utf8'));
  const verification = Seo.verificationMeta(siteVerification);
  const landingPage = (text, lang) => pack(Seo.appendHead(text, verification + Seo.jsonLd(landing.text, lang, origin)));
  const demoEn = Seo.renderDemoEn(demo.text, origin);
  const pages = {
    landing: { ko: landingPage(landing.text, 'ko'), en: landingPage(renderLandingEn(landing.text, origin), 'en') },
    demo: { ko: pack(demo.text), en: pack(demoEn) },
    room: { ko: pack(Seo.renderRoom(demo.text, 'ko')), en: pack(Seo.renderRoom(demoEn, 'en')) }
  };
  return { files, pages };
}

// 주소의 lang, 브라우저 언어 순으로 정한다. 언어를 밝히지 않는 검색 로봇에는 대표 주소인 한국어로 응답한다
function negotiateLang(req, url) {
  const query = (url.searchParams.get('lang') || '').toLowerCase();
  if (query) return query === 'en' ? 'en' : 'ko';
  const accept = String(req.headers['accept-language'] || '').trim();
  return !accept || /^(?:ko\b|\*)/i.test(accept) ? 'ko' : 'en';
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

async function readJson(req, limit) {
  const maxBytes = limit || BODY_LIMIT;
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'JSON_REQUIRED');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
    else if (size > maxBytes * 4) break;
  }
  if (size > maxBytes) throw new HttpError(413, 'TOO_LARGE');
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { throw new HttpError(400, 'INVALID_JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'INVALID_JSON');
  return value;
}

const text = v => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim() : '';
const slug = v => text(v).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
const readUtm = b => ({ source: slug(b.utm_source) || 'direct', medium: slug(b.utm_medium), campaign: slug(b.utm_campaign) });
const readLang = b => b.lang === 'en' ? 'en' : 'ko';

function parseDataUrl(dataUrl, fileName) {
  if (typeof dataUrl !== 'string') throw new HttpError(400, 'INVALID_IMAGE');
  const m = DATA_URL_RE.exec(dataUrl);
  if (!m) throw new HttpError(400, 'INVALID_IMAGE');
  const mime = m[1].toLowerCase();
  const b64 = m[2].replace(/\s+/g, '');
  const raw = Buffer.from(b64, 'base64');
  if (!raw.length || raw.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'IMAGE_TOO_LARGE');
  const structErr = Core.validateImageBytes(raw, fileName || '', mime);
  if (structErr) throw new HttpError(400, 'INVALID_IMAGE_STRUCTURE', { message: structErr });
  return { mime, b64, bytes: raw.length };
}

function parseFigmaUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch (e) { return null; }
  if (!/^https?:$/i.test(u.protocol) || !/(^|\.)figma\.com$/i.test(u.hostname)) return null;
  const m = /\/(?:file|design|proto|board)\/([A-Za-z0-9]{10,64})(?:\/|$)/i.exec(u.pathname);
  if (!m) return null;
  const rawNode = (u.searchParams.get('node-id') || '').trim();
  const nodeId = rawNode.replace(/-/g, ':');
  if (!/^[0-9]+:[0-9]+$/.test(nodeId)) return null;
  return { fileKey: m[1], nodeId };
}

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
  const opt = Object.assign({ port: 4173, host: '0.0.0.0', dataDir: './data', databaseUrl: '', adminToken: '', onRender: false, publicOrigin: '', siteVerification: {}, log: console.log, fetchFn: globalThis.fetch }, options);
  const { files, pages } = loadPublic(Seo.resolveOrigin(opt.publicOrigin), opt.siteVerification);
  const store = createStore({ dataDir: path.resolve(opt.dataDir), databaseUrl: opt.databaseUrl });
  const limitWaitlist = rateLimiter(WAITLIST_PER_MINUTE), limitTrack = rateLimiter(TRACK_PER_MINUTE);
  const limitRoomCreate = rateLimiter(ROOM_CREATE_PER_MINUTE), limitRoomMutate = rateLimiter(ROOM_MUTATE_PER_MINUTE);
  const limitFigma = rateLimiter(FIGMA_PER_MINUTE), limitAuth = rateLimiter(15);
  const digest = v => crypto.createHash('sha256').update(String(v)).digest();
  const shaHex = v => crypto.createHash('sha256').update(String(v)).digest('hex');
  const SESSION_COOKIE = 'siancheck_sid';
  const SESSION_TTL_SEC = 30 * 24 * 3600;
  function hashPassword(pw) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(pw), salt, 64).toString('hex');
    return 'scrypt:' + salt + ':' + derived;
  }
  function verifyPassword(pw, stored) {
    const parts = String(stored || '').split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const derived = crypto.scryptSync(String(pw), parts[1], 64);
    const expected = Buffer.from(parts[2], 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }
  function readCookie(req, name) {
    const raw = String(req.headers.cookie || '');
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
    }
    return '';
  }
  function sessionCookieHeader(req, token, maxAge) {
    const isSecure = opt.onRender || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
    return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${isSecure ? '; Secure' : ''}`;
  }
  async function getSessionUser(req) {
    const tok = readCookie(req, SESSION_COOKIE);
    if (!tok || tok.length < 16) return null;
    return store.getSessionUser(shaHex(tok));
  }

  // 실시간 SSE 스트림 관리 (roomId -> Set<{res, sid}>)
  const roomStreams = new Map();
  const viewerCount = id => {
    const set = roomStreams.get(id);
    if (!set || !set.size) return 0;
    const sids = new Set();
    let anon = 0;
    for (const entry of set) {
      if (entry.sid) sids.add(entry.sid);
      else anon++;
    }
    return sids.size + anon;
  };
  function broadcastRoom(id, eventName, payload) {
    const set = roomStreams.get(id);
    if (!set || !set.size) return;
    const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const entry of set) {
      const res = entry.res;
      try { if (!res.destroyed && !res.writableEnded) res.write(msg); } catch (e) { set.delete(entry); }
    }
  }
  function checkEditKey(room, key) {
    if (!key || typeof key !== 'string') return false;
    const a = Buffer.from(shaHex(key), 'utf8');
    const b = Buffer.from(room.editKeyHash, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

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

  async function handleAuthApi(req, res, url) {
    if (req.method === 'GET' && url.pathname === '/api/auth/me') {
      const user = await getSessionUser(req);
      const rooms = user ? await store.listUserRooms(user.id) : [];
      return json(req, res, 200, { ok: true, user, rooms });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/signup') {
      limitAuth(clientIp(req));
      const body = await readJson(req, BODY_LIMIT);
      const email = text(body.email).toLowerCase();
      const name = text(body.name).slice(0, 40);
      const password = typeof body.password === 'string' ? body.password : '';
      const fields = {};
      if (!name) fields.name = 'REQUIRED';
      if (!email || email.length > 254 || !EMAIL.test(email)) fields.email = 'INVALID';
      if (password.length < 6 || password.length > 128) fields.password = 'TOO_SHORT';
      if (Object.keys(fields).length) throw new HttpError(400, 'INVALID_INPUT', { fields });
      const user = await store.createUser({
        id: 'USR-' + crypto.randomBytes(6).toString('hex').toUpperCase(),
        email, name, pwHash: hashPassword(password)
      });
      if (!user) throw new HttpError(409, 'EMAIL_EXISTS');
      const token = crypto.randomBytes(24).toString('base64url');
      await store.createSession(shaHex(token), user.id, new Date(Date.now() + SESSION_TTL_SEC * 1000).toISOString());
      opt.log(`USER_SIGNUP id=${user.id}`);
      return json(req, res, 201, { ok: true, user, rooms: [] }, { 'Set-Cookie': sessionCookieHeader(req, token, SESSION_TTL_SEC) });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/login') {
      limitAuth(clientIp(req));
      const body = await readJson(req, BODY_LIMIT);
      const email = text(body.email).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!email || !password) throw new HttpError(400, 'INVALID_INPUT');
      const found = await store.getUserByEmail(email);
      if (!found || !verifyPassword(password, found.pwHash)) throw new HttpError(401, 'INVALID_CREDENTIALS');
      const token = crypto.randomBytes(24).toString('base64url');
      await store.createSession(shaHex(token), found.id, new Date(Date.now() + SESSION_TTL_SEC * 1000).toISOString());
      const user = { id: found.id, email: found.email, name: found.name, plan: found.plan, trialRoomsUsed: found.trialRoomsUsed, trialRoomsLimit: 1, createdAtIso: found.createdAtIso };
      const rooms = await store.listUserRooms(found.id);
      return json(req, res, 200, { ok: true, user, rooms }, { 'Set-Cookie': sessionCookieHeader(req, token, SESSION_TTL_SEC) });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      const tok = readCookie(req, SESSION_COOKIE);
      if (tok) await store.deleteSession(shaHex(tok));
      return json(req, res, 200, { ok: true }, { 'Set-Cookie': sessionCookieHeader(req, '', 0) });
    }
    throw new HttpError(404, 'NOT_FOUND');
  }

  async function handleRoomsApi(req, res, url) {
    // POST /api/rooms — 새 실시간 클라우드 검수룸 생성 (에이전시 로그인 필수 · 무료 체험 계정당 1회)
    if (req.method === 'POST' && url.pathname === '/api/rooms') {
      limitRoomCreate(clientIp(req));
      const user = await getSessionUser(req);
      if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
      const body = await readJson(req, ROOM_CREATE_BODY_LIMIT);
      if (!Core.validateState(body.state)) throw new HttpError(400, 'INVALID_STATE');
      const state = Core.clone(body.state);
      if (state.pins.length > 100) throw new HttpError(400, 'TOO_MANY_PINS');
      const roomId = crypto.randomBytes(9).toString('base64url');
      const editKey = crypto.randomBytes(16).toString('base64url');
      const assets = {};
      const imgs = (body.images && typeof body.images === 'object') ? body.images : {};
      for (const vid of Core.versionKeys(state)) {
        const ver = state.versions[vid];
        if (ver.source === 'upload' && imgs[vid]) {
          assets[vid] = parseDataUrl(imgs[vid], ver.fileName);
          ver.source = 'remote';
          ver.src = `/api/rooms/${roomId}/assets/${vid}?r=1`;
        } else if (ver.source === 'upload') {
          ver.fileName = '';
          ver.src = null;
        }
      }
      const consumed = await store.consumeTrialRoom(user.id);
      if (!consumed) {
        const curUser = await store.getUserById(user.id);
        const rooms = await store.listUserRooms(user.id);
        return json(req, res, 402, { ok: false, error: 'TRIAL_LIMIT_REACHED', user: curUser, rooms });
      }
      const created = await store.createRoom({ id: roomId, editKeyHash: shaHex(editKey), state, assets });
      await store.recordUserRoom({ roomId, userId: user.id, editKey, projectName: state.project.name });
      const updatedUser = await store.getUserById(user.id);
      const rooms = await store.listUserRooms(user.id);
      opt.log(`ROOM_NEW id=${roomId} user=${user.id} versions=${Core.versionKeys(state).length} assets=${Object.keys(assets).length}`);
      return json(req, res, 201, { ok: true, roomId, editKey, revision: created.revision, state: created.state, user: updatedUser, rooms });
    }

    // /api/rooms/:id/...
    const m = /^\/api\/rooms\/([A-Za-z0-9_-]{8,24})(?:\/(events|mutate|assets\/(v[1-6])))?$/.exec(url.pathname);
    if (!m) throw new HttpError(404, 'NOT_FOUND');
    const [, roomId, sub, assetVid] = m;
    if (!ROOM_ID_RE.test(roomId)) throw new HttpError(404, 'NOT_FOUND');

    // GET /api/rooms/:id/assets/:v
    if (req.method === 'GET' && assetVid) {
      const asset = await store.getRoomAsset(roomId, assetVid);
      if (!asset) throw new HttpError(404, 'NOT_FOUND');
      const etag = '"' + crypto.createHash('sha256').update(asset.body).digest('hex').slice(0, 20) + '"';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ...SECURITY_HEADERS, ETag: etag }); res.end(); return; }
      return send(req, res, 200, { 'Content-Type': asset.mime, 'Cache-Control': 'public, max-age=3600', ETag: etag }, asset.body);
    }

    // GET /api/rooms/:id/events (SSE 실시간 스트림)
    if (req.method === 'GET' && sub === 'events') {
      const room = await store.getRoom(roomId);
      if (!room) throw new HttpError(404, 'NOT_FOUND');
      req.setTimeout(0); res.setTimeout(0);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      if (!roomStreams.has(roomId)) roomStreams.set(roomId, new Set());
      const set = roomStreams.get(roomId);
      const sid = text(url.searchParams.get('sid')).slice(0, 40);
      if (sid) {
        for (const prev of Array.from(set)) {
          if (prev.sid === sid) {
            set.delete(prev);
            try { if (!prev.res.destroyed && !prev.res.writableEnded) prev.res.end(); } catch (e) {}
          }
        }
      }
      const entry = { res, sid };
      set.add(entry);
      const vCount = viewerCount(roomId);
      res.write(`event: hello\ndata: ${JSON.stringify({ revision: room.revision, viewers: vCount })}\n\n`);
      broadcastRoom(roomId, 'presence', { viewers: vCount });
      const hb = setInterval(() => {
        try { if (!res.destroyed && !res.writableEnded) res.write(': ping\n\n'); } catch (e) { clearInterval(hb); }
      }, 25000);
      hb.unref();
      req.on('close', () => {
        clearInterval(hb);
        set.delete(entry);
        if (!set.size) roomStreams.delete(roomId);
        else broadcastRoom(roomId, 'presence', { viewers: viewerCount(roomId) });
      });
      return;
    }

    // GET /api/rooms/:id
    if (req.method === 'GET' && !sub) {
      const room = await store.getRoom(roomId);
      if (!room) throw new HttpError(404, 'NOT_FOUND');
      const key = url.searchParams.get('k') || req.headers['x-edit-key'] || '';
      return json(req, res, 200, {
        ok: true, roomId: room.id, revision: room.revision,
        canEdit: checkEditKey(room, key), viewers: Math.max(1, viewerCount(roomId)),
        state: room.state
      });
    }

    // POST /api/rooms/:id/assets/:v (에디터 전용: 시안 이미지 업로드/화면 캡처/피그마 반영)
    if (req.method === 'POST' && assetVid) {
      limitRoomMutate(clientIp(req));
      const room = await store.getRoom(roomId);
      if (!room) throw new HttpError(404, 'NOT_FOUND');
      const body = await readJson(req, ASSET_BODY_LIMIT);
      if (!checkEditKey(room, body.editKey || req.headers['x-edit-key'])) throw new HttpError(403, 'FORBIDDEN');
      if (Core.isLocked(room.state)) throw new HttpError(409, 'LOCKED');
      if (!room.state.versions[assetVid]) throw new HttpError(400, 'UNKNOWN_VERSION');
      const fileName = text(body.fileName).slice(0, 120) || (assetVid + '.png');
      const parsed = parseDataUrl(body.dataUrl, fileName);
      await store.putRoomAsset(roomId, assetVid, parsed.mime, parsed.b64);
      const nextRev = room.revision + 1;
      const w = Number(body.width) > 0 && Number(body.width) <= 20000 ? Math.round(Number(body.width)) : 864;
      const h = Number(body.height) > 0 && Number(body.height) <= 40000 ? Math.round(Number(body.height)) : 1152;
      const now = new Date();
      room.state.versions[assetVid] = Object.assign({}, room.state.versions[assetVid], {
        source: 'remote', fileName, width: w, height: h,
        src: `/api/rooms/${roomId}/assets/${assetVid}?r=${nextRev}`,
        uploadedAtKst: Core.kst(now, false), uploadedAtIso: now.toISOString()
      });
      if (body.clearPins === true) Core.clearPins(room.state);
      if (body.projectName && text(body.projectName)) {
        room.state.project.name = text(body.projectName).slice(0, 80);
        room.state.project.isSynthetic = false;
      }
      const updated = await store.updateRoomState(roomId, room.state);
      broadcastRoom(roomId, 'update', { revision: updated.revision, state: updated.state, viewers: viewerCount(roomId) });
      return json(req, res, 200, { ok: true, revision: updated.revision, state: updated.state });
    }

    // POST /api/rooms/:id/mutate (핀·답글·승인·잠금해제·프로젝트 메타 원자적 변경 + 실시간 브로드캐스트)
    if (req.method === 'POST' && sub === 'mutate') {
      limitRoomMutate(clientIp(req));
      const room = await store.getRoom(roomId);
      if (!room) throw new HttpError(404, 'NOT_FOUND');
      const body = await readJson(req, MUTATE_BODY_LIMIT);
      const canEdit = checkEditKey(room, body.editKey || req.headers['x-edit-key']);
      const clientSid = text(body.clientSid).slice(0, 40);
      const act = text(body.action);
      const p = (body.payload && typeof body.payload === 'object') ? body.payload : {};
      const st = room.state;

      const requireOwnOrEditor = pinId => {
        const pin = Core.findPin(st, pinId);
        if (!pin) throw new HttpError(404, 'PIN_NOT_FOUND');
        if (!canEdit && (!clientSid || pin.clientSid !== clientSid)) throw new HttpError(403, 'FORBIDDEN');
        return pin;
      };

      try {
        if (act === 'addPin') {
          if (st.pins.length >= 100) throw new HttpError(400, 'TOO_MANY_PINS');
          const resPin = Core.addPin(st, { ...p, role: canEdit ? p.role : 'client' }, new Date());
          if (resPin.errors) throw new HttpError(400, 'INVALID_INPUT', { fields: resPin.errors });
          if (!canEdit && clientSid) resPin.pin.clientSid = clientSid;
        } else if (act === 'addReply') {
          const resRep = Core.addReply(st, p.pinId, { ...p, role: canEdit ? p.role : 'client' }, new Date());
          if (resRep.errors) throw new HttpError(400, 'INVALID_INPUT', { fields: resRep.errors });
          if (clientSid) resRep.reply.clientSid = clientSid;
        } else if (act === 'updateReply') {
          const pin = Core.findPin(st, p.pinId);
          if (!pin) throw new HttpError(404, 'PIN_NOT_FOUND');
          const rep = (pin.replies || []).find(r => r.id === p.replyId);
          if (!rep) throw new HttpError(404, 'REPLY_NOT_FOUND');
          if (!canEdit && (!clientSid || rep.clientSid !== clientSid)) throw new HttpError(403, 'FORBIDDEN');
          const resUR = Core.updateReply(st, p.pinId, p.replyId, p.body, new Date());
          if (resUR.errors) throw new HttpError(400, 'INVALID_INPUT', { fields: resUR.errors });
        } else if (act === 'deleteReply') {
          const pin = Core.findPin(st, p.pinId);
          if (!pin) throw new HttpError(404, 'PIN_NOT_FOUND');
          const rep = (pin.replies || []).find(r => r.id === p.replyId);
          if (!rep) throw new HttpError(404, 'REPLY_NOT_FOUND');
          if (!canEdit && (!clientSid || rep.clientSid !== clientSid)) throw new HttpError(403, 'FORBIDDEN');
          Core.deleteReply(st, p.pinId, p.replyId);
        } else if (act === 'updatePin') {
          const existing = Core.findPin(st, p.pinId);
          if (!existing) return json(req, res, 409, { ok: false, error: 'CONFLICT_PIN_DELETED', revision: room.revision, state: st });
          if (!canEdit && (!clientSid || existing.clientSid !== clientSid)) throw new HttpError(403, 'FORBIDDEN');
          if (!p.force) {
            const bodyDiff = p.baseBody !== undefined && existing.body !== p.baseBody;
            const priDiff = p.basePriority !== undefined && existing.priority !== p.basePriority;
            const revDiff = p.baseRev !== undefined && (existing.rev || 0) !== Number(p.baseRev);
            if (bodyDiff || priDiff || revDiff) {
              return json(req, res, 409, { ok: false, error: 'CONFLICT_PIN_EDIT', pin: existing, revision: room.revision, state: st });
            }
          }
          const resUp = Core.updatePin(st, p.pinId, p, new Date());
          if (resUp.errors) throw new HttpError(400, 'INVALID_INPUT', { fields: resUp.errors });
        } else if (act === 'setStatus') {
          requireOwnOrEditor(p.pinId);
          Core.setStatus(st, p.pinId, p.status);
        } else if (act === 'movePin') {
          requireOwnOrEditor(p.pinId);
          Core.movePin(st, p.pinId, p.x, p.y);
        } else if (act === 'deletePin') {
          requireOwnOrEditor(p.pinId);
          Core.deletePin(st, p.pinId);
        } else if (act === 'restorePin') {
          if (!canEdit && (!clientSid || !p.pin || p.pin.clientSid !== clientSid)) throw new HttpError(403, 'FORBIDDEN');
          if (p.pin) Core.restorePin(st, p.pin, p.index);
        } else if (act === 'approve') {
          const targetVer = (Core.isVersionId(p.version) && st.versions[p.version]) ? p.version : 'v2';
          const staleRev = p.expectedRevision != null && Number(p.expectedRevision) !== room.revision;
          const staleSig = typeof p.expectedPinSig === 'string' && p.expectedPinSig !== Core.approvalPinSignature(st, targetVer);
          if (staleRev || staleSig) {
            return json(req, res, 409, { ok: false, error: 'CONFLICT_APPROVAL_STALE', revision: room.revision, state: st });
          }
          const resAp = Core.approve(st, p, new Date());
          if (resAp.errors) throw new HttpError(400, 'INVALID_INPUT', { fields: resAp.errors });
          st.approval.recordSha256 = shaHex(Core.approvalCanonicalPayload(st));
        } else if (act === 'unlock') {
          if (!canEdit) throw new HttpError(403, 'FORBIDDEN');
          Core.unlock(st, p.reason, new Date(), p.by);
        } else if (act === 'updateProject') {
          if (!canEdit) throw new HttpError(403, 'FORBIDDEN');
          const resPj = Core.updateProjectMeta(st, p, new Date(), []);
          if (resPj.errors) throw new HttpError(400, 'INVALID_INPUT', { fields: resPj.errors });
        } else if (act === 'addVersion') {
          if (!canEdit) throw new HttpError(403, 'FORBIDDEN');
          const resV = Core.addVersion(st, p.label, new Date());
          if (resV.error) throw new HttpError(400, 'VERSION_LIMIT', { message: resV.error });
        } else if (act === 'removeVersion') {
          if (!canEdit) throw new HttpError(403, 'FORBIDDEN');
          if (Core.removeVersion(st, p.versionId)) await store.deleteRoomAsset(roomId, p.versionId);
        } else if (act === 'clearPins') {
          if (!canEdit) throw new HttpError(403, 'FORBIDDEN');
          Core.clearPins(st);
        } else {
          throw new HttpError(400, 'UNKNOWN_ACTION');
        }
      } catch (err) {
        if (err instanceof HttpError) throw err;
        if (err.message === 'locked') throw new HttpError(409, 'LOCKED');
        throw new HttpError(400, 'MUTATION_FAILED');
      }

      const updated = await store.updateRoomState(roomId, st);
      broadcastRoom(roomId, 'update', { revision: updated.revision, state: updated.state, viewers: viewerCount(roomId), actorSid: clientSid || '' });
      return json(req, res, 200, { ok: true, revision: updated.revision, state: updated.state });
    }

    throw new HttpError(404, 'NOT_FOUND');
  }

  async function handleFigmaImport(req, res) {
    limitFigma(clientIp(req));
    const body = await readJson(req, BODY_LIMIT);
    const parsed = parseFigmaUrl(body.url);
    if (!parsed) throw new HttpError(400, 'INVALID_FIGMA_URL');
    const token = text(body.token);
    if (!token || token.length > 200) throw new HttpError(400, 'FIGMA_TOKEN_REQUIRED');
    const scale = body.scale === 1 ? 1 : 2;
    const apiUrl = `https://api.figma.com/v1/images/${parsed.fileKey}?ids=${encodeURIComponent(parsed.nodeId)}&format=png&scale=${scale}`;
    let apiRes;
    try {
      apiRes = await opt.fetchFn(apiUrl, { headers: { 'X-Figma-Token': token }, signal: AbortSignal.timeout(12000) });
    } catch (e) {
      throw new HttpError(502, 'FIGMA_UNREACHABLE');
    }
    if (apiRes.status === 401) throw new HttpError(401, 'FIGMA_AUTH_401');
    if (apiRes.status === 403) throw new HttpError(403, 'FIGMA_FORBIDDEN_403');
    if (apiRes.status === 404) throw new HttpError(404, 'FIGMA_FILE_NOT_FOUND');
    if (apiRes.status === 429) throw new HttpError(429, 'FIGMA_RATE_429');
    if (!apiRes.ok) throw new HttpError(502, 'FIGMA_API_ERROR');
    const data = await apiRes.json();
    const imgUrl = data && data.images && data.images[parsed.nodeId];
    if (!imgUrl) throw new HttpError(404, 'FIGMA_NODE_NOT_FOUND');
    let parsedImg;
    try { parsedImg = new URL(imgUrl); } catch (e) { throw new HttpError(502, 'FIGMA_BAD_IMAGE_URL'); }
    if (parsedImg.protocol !== 'https:' || !/\.amazonaws\.com$/i.test(parsedImg.hostname)) throw new HttpError(502, 'FIGMA_UNTRUSTED_HOST');
    let imgRes;
    try {
      imgRes = await opt.fetchFn(imgUrl, { signal: AbortSignal.timeout(15000) });
    } catch (e) {
      throw new HttpError(502, 'FIGMA_IMAGE_FETCH_FAILED');
    }
    if (!imgRes.ok) throw new HttpError(502, 'FIGMA_IMAGE_FETCH_FAILED');
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'IMAGE_TOO_LARGE');
    return json(req, res, 200, {
      ok: true,
      fileName: 'figma-' + parsed.nodeId.replace(/:/g, '-') + '.png',
      dataUrl: 'data:image/png;base64,' + buf.toString('base64')
    });
  }

  async function handleApi(req, res, url) {
    const route = req.method + ' ' + url.pathname;
    if (route === 'GET /api/health' || route === 'HEAD /api/health') return json(req, res, 200, { ok: true, status: 'healthy' });
    if (url.pathname.startsWith('/api/auth/')) return handleAuthApi(req, res, url);
    if (url.pathname === '/api/rooms' || url.pathname.startsWith('/api/rooms/')) return handleRoomsApi(req, res, url);
    if (route === 'POST /api/figma/import') return handleFigmaImport(req, res);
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
    const variants = url.pathname === '/' ? pages.landing : /^\/demo\/?$/.test(url.pathname) ? pages.demo : ROOM_PAGE_RE.test(url.pathname) ? pages.room : null;
    const file = variants ? variants[negotiateLang(req, url)] : files.get(url.pathname);
    if (!file) throw new HttpError(404, 'NOT_FOUND');
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
    const vary = variants ? 'Accept-Language, Accept-Encoding' : 'Accept-Encoding';
    const headers = { 'Content-Type': file.type, 'Cache-Control': 'no-cache', ETag: file.etag, Vary: vary };
    if (req.headers['if-none-match'] === file.etag) { res.writeHead(304, { ...SECURITY_HEADERS, ETag: file.etag, Vary: vary }); res.end(); return; }
    const gzip = file.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gzip) headers['Content-Encoding'] = 'gzip';
    send(req, res, 200, headers, gzip ? file.gzip : file.body);
  }

  const server = http.createServer(async (req, res) => {
    try {
      let url;
      try { url = new URL(req.url, 'http://localhost'); } catch (e) { throw new HttpError(400, 'INVALID_URL'); }
      // 비공개 검수룸과 API는 오류, SSE, 이미지 응답까지 모두 색인하지 않게 한다
      if (/^\/(?:api|r)\//.test(url.pathname)) res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url); else handleStatic(req, res, url);
    } catch (e) {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      const known = e instanceof HttpError;
      if (!known) console.error('REQUEST_FAILED', req.method, e.code || e.name);
      const { retryAfter, ...extra } = (known && e.extra) || {};
      json(req, res, known ? e.status : 500, { ok: false, error: known ? e.code : 'SERVER_ERROR', ...extra }, retryAfter ? { 'Retry-After': String(retryAfter) } : {});
    }
  });
  server.requestTimeout = 30000;

  return {
    store,
    start: async () => {
      await store.init();
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(opt.port, opt.host, () => resolve({ port: server.address().port }));
      });
    },
    stop: () => new Promise(resolve => {
      for (const set of roomStreams.values()) for (const res of set) { try { res.end(); } catch (e) {} }
      roomStreams.clear();
      server.close(async () => { await store.close(); resolve(); });
      server.closeAllConnections();
    })
  };
}

if (require.main === module) {
  const app = createServer({
    port: Number(process.env.PORT || 4173), host: process.env.HOST || '0.0.0.0', dataDir: process.env.DATA_DIR || './data',
    databaseUrl: process.env.DATABASE_URL || '', adminToken: process.env.ADMIN_TOKEN || '', onRender: process.env.RENDER === 'true',
    publicOrigin: process.env.PUBLIC_ORIGIN,
    siteVerification: { google: process.env.GOOGLE_SITE_VERIFICATION, naver: process.env.NAVER_SITE_VERIFICATION, bing: process.env.BING_SITE_VERIFICATION }
  });
  app.start().then(({ port }) => console.log('SERVER_READY port=' + port), e => { console.error('SERVER_START_FAILED', e.code || e.message); process.exit(1); });
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.stop().then(() => process.exit(0)));
}

module.exports = { createServer, renderLandingEn, parseFigmaUrl };
