// 사전신청, 방문 계측, 실시간 클라우드 검수룸 저장 계층 (로컬: node:sqlite, Render 운영: PostgreSQL DATABASE_URL).
// 원시 IP와 User-Agent는 저장하지 않는다.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS daily_salt (day TEXT PRIMARY KEY, salt TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS waitlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  company TEXT NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('free','solo','studio','pro')),
  memo TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL CHECK (lang IN ('ko','en')),
  utm_source TEXT NOT NULL,
  utm_medium TEXT NOT NULL,
  utm_campaign TEXT NOT NULL,
  consented_at_kst TEXT NOT NULL,
  created_at_kst TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS events (
  day TEXT NOT NULL,
  visitor TEXT NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('pageview','demo_open','pricing_view')),
  utm_source TEXT NOT NULL,
  utm_medium TEXT NOT NULL,
  utm_campaign TEXT NOT NULL,
  lang TEXT NOT NULL,
  PRIMARY KEY (day, visitor, event, utm_source, utm_medium, utm_campaign)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  edit_key_hash TEXT NOT NULL,
  state_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at_iso TEXT NOT NULL,
  updated_at_iso TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS room_assets (
  room_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  data_b64 TEXT NOT NULL,
  updated_at_iso TEXT NOT NULL,
  PRIMARY KEY (room_id, version_id)
) STRICT;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'trial',
  trial_rooms_used INTEGER NOT NULL DEFAULT 0,
  created_at_iso TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at_iso TEXT NOT NULL,
  created_at_iso TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS user_rooms (
  room_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  edit_key TEXT NOT NULL,
  project_name TEXT NOT NULL,
  created_at_iso TEXT NOT NULL
) STRICT;
`;

const PG_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS daily_salt (day TEXT PRIMARY KEY, salt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS waitlist (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  company TEXT NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('free','solo','studio','pro')),
  memo TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL CHECK (lang IN ('ko','en')),
  utm_source TEXT NOT NULL,
  utm_medium TEXT NOT NULL,
  utm_campaign TEXT NOT NULL,
  consented_at_kst TEXT NOT NULL,
  created_at_kst TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  day TEXT NOT NULL,
  visitor TEXT NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('pageview','demo_open','pricing_view')),
  utm_source TEXT NOT NULL,
  utm_medium TEXT NOT NULL,
  utm_campaign TEXT NOT NULL,
  lang TEXT NOT NULL,
  PRIMARY KEY (day, visitor, event, utm_source, utm_medium, utm_campaign)
);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  edit_key_hash TEXT NOT NULL,
  state_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at_iso TEXT NOT NULL,
  updated_at_iso TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS room_assets (
  room_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  data_b64 TEXT NOT NULL,
  updated_at_iso TEXT NOT NULL,
  PRIMARY KEY (room_id, version_id)
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'trial',
  trial_rooms_used INTEGER NOT NULL DEFAULT 0,
  created_at_iso TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at_iso TEXT NOT NULL,
  created_at_iso TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_rooms (
  room_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  edit_key TEXT NOT NULL,
  project_name TEXT NOT NULL,
  created_at_iso TEXT NOT NULL
);
`;

const ROOM_TTL_MS = 14 * 24 * 3600 * 1000;

function kst(at) {
  return new Date((at || new Date()).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' KST';
}
const kstDay = at => kst(at).slice(0, 10);

function csvCell(value) {
  let s = String(value);
  if (/^\s*[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const WAITLIST_COLS = ['id', 'created_at_kst', 'company', 'email', 'plan', 'memo', 'lang', 'utm_source', 'utm_medium', 'utm_campaign', 'consented_at_kst'];
function toCsv(rows) {
  return '\uFEFF' + [WAITLIST_COLS, ...rows.map(r => WAITLIST_COLS.map(c => r[c]))].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

class SqliteStore {
  constructor(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'siancheck-launch.db'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON;');
    this.db.exec(SQLITE_SCHEMA);
    this.db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('created_at_kst', ?)").run(kst());
    this.insertWaitlist = this.db.prepare(`INSERT INTO waitlist (email, company, plan, memo, lang, utm_source, utm_medium, utm_campaign, consented_at_kst, created_at_kst)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (email) DO NOTHING`);
    this.insertEvent = this.db.prepare('INSERT OR IGNORE INTO events (day, visitor, event, utm_source, utm_medium, utm_campaign, lang) VALUES (?, ?, ?, ?, ?, ?, ?)');
  }
  async init() {}
  async addWaitlist(v) {
    const now = kst();
    return this.insertWaitlist.run(v.email, v.company, v.plan, v.memo, v.lang, v.utm.source, v.utm.medium, v.utm.campaign, now, now).changes === 1;
  }
  async deleteWaitlist(email) {
    return this.db.prepare('DELETE FROM waitlist WHERE email = ?').run(email).changes > 0;
  }
  visitorHash(ip, userAgent, at) {
    const day = kstDay(at);
    if (!this.salt || this.salt.day !== day) {
      this.db.prepare('DELETE FROM daily_salt WHERE day <> ?').run(day);
      this.db.prepare('INSERT OR IGNORE INTO daily_salt (day, salt) VALUES (?, ?)').run(day, crypto.randomBytes(32).toString('hex'));
      this.salt = { day, value: this.db.prepare('SELECT salt FROM daily_salt WHERE day = ?').get(day).salt };
    }
    return crypto.createHash('sha256').update([this.salt.value, day, ip, userAgent].join('\n')).digest('hex');
  }
  async addEvent(v) {
    return this.insertEvent.run(kstDay(v.at), this.visitorHash(v.ip, v.userAgent, v.at), v.event, v.utm.source, v.utm.medium, v.utm.campaign, v.lang).changes === 1;
  }
  async pruneExpiredRooms() {
    const cutoff = new Date(Date.now() - ROOM_TTL_MS).toISOString();
    this.db.prepare('DELETE FROM room_assets WHERE room_id IN (SELECT id FROM rooms WHERE updated_at_iso < ?)').run(cutoff);
    this.db.prepare('DELETE FROM rooms WHERE updated_at_iso < ?').run(cutoff);
  }
  async createRoom(room) {
    await this.pruneExpiredRooms();
    const now = new Date().toISOString();
    this.db.prepare('INSERT INTO rooms (id, edit_key_hash, state_json, revision, created_at_iso, updated_at_iso) VALUES (?, ?, ?, 1, ?, ?)')
      .run(room.id, room.editKeyHash, JSON.stringify(room.state), now, now);
    if (room.assets) {
      const ins = this.db.prepare('INSERT OR REPLACE INTO room_assets (room_id, version_id, mime, data_b64, updated_at_iso) VALUES (?, ?, ?, ?, ?)');
      for (const [vid, asset] of Object.entries(room.assets)) {
        if (asset && asset.mime && asset.b64) ins.run(room.id, vid, asset.mime, asset.b64, now);
      }
    }
    return { id: room.id, revision: 1, state: room.state };
  }
  async getRoom(id) {
    const row = this.db.prepare('SELECT id, edit_key_hash, state_json, revision, created_at_iso, updated_at_iso FROM rooms WHERE id = ?').get(id);
    if (!row) return null;
    return { id: row.id, editKeyHash: row.edit_key_hash, state: JSON.parse(row.state_json), revision: row.revision, createdAtIso: row.created_at_iso, updatedAtIso: row.updated_at_iso };
  }
  async updateRoomState(id, state) {
    const now = new Date().toISOString();
    const res = this.db.prepare('UPDATE rooms SET state_json = ?, revision = revision + 1, updated_at_iso = ? WHERE id = ?').run(JSON.stringify(state), now, id);
    if (res.changes !== 1) return null;
    const row = this.db.prepare('SELECT revision FROM rooms WHERE id = ?').get(id);
    return { revision: row.revision, state };
  }
  async putRoomAsset(roomId, versionId, mime, b64) {
    const now = new Date().toISOString();
    this.db.prepare('INSERT OR REPLACE INTO room_assets (room_id, version_id, mime, data_b64, updated_at_iso) VALUES (?, ?, ?, ?, ?)').run(roomId, versionId, mime, b64, now);
  }
  async getRoomAsset(roomId, versionId) {
    const row = this.db.prepare('SELECT mime, data_b64, updated_at_iso FROM room_assets WHERE room_id = ? AND version_id = ?').get(roomId, versionId);
    if (!row) return null;
    return { mime: row.mime, body: Buffer.from(row.data_b64, 'base64'), updatedAtIso: row.updated_at_iso };
  }
  async deleteRoomAsset(roomId, versionId) {
    this.db.prepare('DELETE FROM room_assets WHERE room_id = ? AND version_id = ?').run(roomId, versionId);
  }
  async createUser({ id, email, name, pwHash }) {
    const now = new Date().toISOString();
    const res = this.db.prepare('INSERT INTO users (id, email, name, pw_hash, plan, trial_rooms_used, created_at_iso) VALUES (?, ?, ?, ?, ?, 0, ?) ON CONFLICT (email) DO NOTHING')
      .run(id, email, name, pwHash, 'trial', now);
    if (res.changes !== 1) return null;
    return { id, email, name, plan: 'trial', trialRoomsUsed: 0, trialRoomsLimit: 1, createdAtIso: now };
  }
  async getUserByEmail(email) {
    const row = this.db.prepare('SELECT id, email, name, pw_hash, plan, trial_rooms_used, created_at_iso FROM users WHERE email = ?').get(email);
    if (!row) return null;
    return { id: row.id, email: row.email, name: row.name, pwHash: row.pw_hash, plan: row.plan, trialRoomsUsed: row.trial_rooms_used, trialRoomsLimit: 1, createdAtIso: row.created_at_iso };
  }
  async getUserById(id) {
    const row = this.db.prepare('SELECT id, email, name, plan, trial_rooms_used, created_at_iso FROM users WHERE id = ?').get(id);
    if (!row) return null;
    return { id: row.id, email: row.email, name: row.name, plan: row.plan, trialRoomsUsed: row.trial_rooms_used, trialRoomsLimit: 1, createdAtIso: row.created_at_iso };
  }
  async createSession(tokenHash, userId, expiresAtIso) {
    const now = new Date().toISOString();
    this.db.prepare('DELETE FROM sessions WHERE expires_at_iso < ?').run(now);
    this.db.prepare('INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at_iso, created_at_iso) VALUES (?, ?, ?, ?)').run(tokenHash, userId, expiresAtIso, now);
  }
  async getSessionUser(tokenHash) {
    const now = new Date().toISOString();
    const row = this.db.prepare(`SELECT u.id, u.email, u.name, u.plan, u.trial_rooms_used, u.created_at_iso
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at_iso > ?`).get(tokenHash, now);
    if (!row) return null;
    return { id: row.id, email: row.email, name: row.name, plan: row.plan, trialRoomsUsed: row.trial_rooms_used, trialRoomsLimit: 1, createdAtIso: row.created_at_iso };
  }
  async deleteSession(tokenHash) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }
  async consumeTrialRoom(userId) {
    const u = await this.getUserById(userId);
    if (!u) return false;
    if (u.plan !== 'trial') return true;
    const res = this.db.prepare("UPDATE users SET trial_rooms_used = trial_rooms_used + 1 WHERE id = ? AND plan = 'trial' AND trial_rooms_used < 1").run(userId);
    return res.changes === 1;
  }
  async recordUserRoom({ roomId, userId, editKey, projectName }) {
    const now = new Date().toISOString();
    this.db.prepare('INSERT OR REPLACE INTO user_rooms (room_id, user_id, edit_key, project_name, created_at_iso) VALUES (?, ?, ?, ?, ?)').run(roomId, userId, editKey, projectName || '', now);
  }
  async listUserRooms(userId) {
    return this.db.prepare(`SELECT ur.room_id AS roomId, ur.edit_key AS editKey, ur.project_name AS projectName, ur.created_at_iso AS createdAtIso
      FROM user_rooms ur JOIN rooms r ON r.id = ur.room_id WHERE ur.user_id = ? ORDER BY ur.created_at_iso DESC LIMIT 10`).all(userId);
  }
  async summary() {
    const uniques = `COUNT(DISTINCT CASE WHEN event = 'pageview' THEN day || visitor END) AS uniqueVisitors,
      COUNT(DISTINCT CASE WHEN event = 'demo_open' THEN day || visitor END) AS demoOpens,
      COUNT(DISTINCT CASE WHEN event = 'pricing_view' THEN day || visitor END) AS pricingViews`;
    const totals = { ...this.db.prepare(`SELECT ${uniques} FROM events`).get(), signups: this.db.prepare('SELECT COUNT(*) AS n FROM waitlist').get().n };
    const registeredUsers = this.db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    const rows = new Map();
    const row = r => {
      const key = JSON.stringify([r.source, r.medium, r.campaign]);
      if (!rows.has(key)) rows.set(key, { source: r.source, medium: r.medium, campaign: r.campaign, uniqueVisitors: 0, demoOpens: 0, pricingViews: 0, signups: 0 });
      return rows.get(key);
    };
    for (const r of this.db.prepare(`SELECT utm_source AS source, utm_medium AS medium, utm_campaign AS campaign, ${uniques} FROM events GROUP BY 1, 2, 3`).all()) Object.assign(row(r), r);
    for (const r of this.db.prepare('SELECT utm_source AS source, utm_medium AS medium, utm_campaign AS campaign, COUNT(*) AS signups FROM waitlist GROUP BY 1, 2, 3').all()) row(r).signups = r.signups;
    const group = column => Object.fromEntries(this.db.prepare(`SELECT ${column} AS k, COUNT(*) AS n FROM waitlist GROUP BY 1 ORDER BY 1`).all().map(r => [r.k, r.n]));
    return {
      generatedAtKst: kst(),
      storageEngine: 'sqlite',
      storageCreatedAtKst: this.db.prepare("SELECT value FROM meta WHERE key = 'created_at_kst'").get().value,
      totals,
      registeredUsers,
      bySource: [...rows.values()].sort((a, b) => b.uniqueVisitors - a.uniqueVisitors || b.signups - a.signups || a.source.localeCompare(b.source)),
      signupsByPlan: group('plan'),
      signupsByLang: group('lang')
    };
  }
  async waitlistCsv() {
    return toCsv(this.db.prepare(`SELECT ${WAITLIST_COLS.join(', ')} FROM waitlist ORDER BY id`).all());
  }
  async close() { this.db.close(); }
}

class PgStore {
  constructor(databaseUrl) {
    const { Pool } = require('pg');
    const local = /localhost|127\.0\.0\.1/.test(databaseUrl);
    this.pool = new Pool({ connectionString: databaseUrl, ssl: local ? false : { rejectUnauthorized: false } });
  }
  async init() {
    await this.pool.query(PG_SCHEMA);
    await this.pool.query("INSERT INTO meta (key, value) VALUES ('created_at_kst', $1) ON CONFLICT (key) DO NOTHING", [kst()]);
  }
  async addWaitlist(v) {
    const now = kst();
    const res = await this.pool.query(
      `INSERT INTO waitlist (email, company, plan, memo, lang, utm_source, utm_medium, utm_campaign, consented_at_kst, created_at_kst)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (email) DO NOTHING`,
      [v.email, v.company, v.plan, v.memo, v.lang, v.utm.source, v.utm.medium, v.utm.campaign, now, now]
    );
    return res.rowCount === 1;
  }
  async deleteWaitlist(email) {
    const res = await this.pool.query('DELETE FROM waitlist WHERE email = $1', [email]);
    return res.rowCount > 0;
  }
  async visitorHash(ip, userAgent, at) {
    const day = kstDay(at);
    if (!this.salt || this.salt.day !== day) {
      await this.pool.query('DELETE FROM daily_salt WHERE day <> $1', [day]);
      await this.pool.query('INSERT INTO daily_salt (day, salt) VALUES ($1, $2) ON CONFLICT (day) DO NOTHING', [day, crypto.randomBytes(32).toString('hex')]);
      const { rows } = await this.pool.query('SELECT salt FROM daily_salt WHERE day = $1', [day]);
      this.salt = { day, value: rows[0].salt };
    }
    return crypto.createHash('sha256').update([this.salt.value, day, ip, userAgent].join('\n')).digest('hex');
  }
  async addEvent(v) {
    const hash = await this.visitorHash(v.ip, v.userAgent, v.at);
    const res = await this.pool.query(
      'INSERT INTO events (day, visitor, event, utm_source, utm_medium, utm_campaign, lang) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
      [kstDay(v.at), hash, v.event, v.utm.source, v.utm.medium, v.utm.campaign, v.lang]
    );
    return res.rowCount === 1;
  }
  async pruneExpiredRooms() {
    const cutoff = new Date(Date.now() - ROOM_TTL_MS).toISOString();
    await this.pool.query('DELETE FROM room_assets WHERE room_id IN (SELECT id FROM rooms WHERE updated_at_iso < $1)', [cutoff]);
    await this.pool.query('DELETE FROM rooms WHERE updated_at_iso < $1', [cutoff]);
  }
  async createRoom(room) {
    await this.pruneExpiredRooms();
    const now = new Date().toISOString();
    await this.pool.query('INSERT INTO rooms (id, edit_key_hash, state_json, revision, created_at_iso, updated_at_iso) VALUES ($1,$2,$3,1,$4,$5)',
      [room.id, room.editKeyHash, JSON.stringify(room.state), now, now]);
    if (room.assets) {
      for (const [vid, asset] of Object.entries(room.assets)) {
        if (asset && asset.mime && asset.b64) {
          await this.pool.query(
            `INSERT INTO room_assets (room_id, version_id, mime, data_b64, updated_at_iso) VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (room_id, version_id) DO UPDATE SET mime=EXCLUDED.mime, data_b64=EXCLUDED.data_b64, updated_at_iso=EXCLUDED.updated_at_iso`,
            [room.id, vid, asset.mime, asset.b64, now]
          );
        }
      }
    }
    return { id: room.id, revision: 1, state: room.state };
  }
  async getRoom(id) {
    const { rows } = await this.pool.query('SELECT id, edit_key_hash, state_json, revision, created_at_iso, updated_at_iso FROM rooms WHERE id = $1', [id]);
    if (!rows.length) return null;
    const row = rows[0];
    return { id: row.id, editKeyHash: row.edit_key_hash, state: JSON.parse(row.state_json), revision: row.revision, createdAtIso: row.created_at_iso, updatedAtIso: row.updated_at_iso };
  }
  async updateRoomState(id, state) {
    const now = new Date().toISOString();
    const { rows } = await this.pool.query('UPDATE rooms SET state_json = $1, revision = revision + 1, updated_at_iso = $2 WHERE id = $3 RETURNING revision', [JSON.stringify(state), now, id]);
    if (!rows.length) return null;
    return { revision: rows[0].revision, state };
  }
  async putRoomAsset(roomId, versionId, mime, b64) {
    const now = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO room_assets (room_id, version_id, mime, data_b64, updated_at_iso) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (room_id, version_id) DO UPDATE SET mime=EXCLUDED.mime, data_b64=EXCLUDED.data_b64, updated_at_iso=EXCLUDED.updated_at_iso`,
      [roomId, versionId, mime, b64, now]
    );
  }
  async getRoomAsset(roomId, versionId) {
    const { rows } = await this.pool.query('SELECT mime, data_b64, updated_at_iso FROM room_assets WHERE room_id = $1 AND version_id = $2', [roomId, versionId]);
    if (!rows.length) return null;
    return { mime: rows[0].mime, body: Buffer.from(rows[0].data_b64, 'base64'), updatedAtIso: rows[0].updated_at_iso };
  }
  async deleteRoomAsset(roomId, versionId) {
    await this.pool.query('DELETE FROM room_assets WHERE room_id = $1 AND version_id = $2', [roomId, versionId]);
  }
  async createUser({ id, email, name, pwHash }) {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      'INSERT INTO users (id, email, name, pw_hash, plan, trial_rooms_used, created_at_iso) VALUES ($1,$2,$3,$4,$5,0,$6) ON CONFLICT (email) DO NOTHING',
      [id, email, name, pwHash, 'trial', now]
    );
    if (res.rowCount !== 1) return null;
    return { id, email, name, plan: 'trial', trialRoomsUsed: 0, trialRoomsLimit: 1, createdAtIso: now };
  }
  async getUserByEmail(email) {
    const { rows } = await this.pool.query('SELECT id, email, name, pw_hash, plan, trial_rooms_used, created_at_iso FROM users WHERE email = $1', [email]);
    if (!rows.length) return null;
    const row = rows[0];
    return { id: row.id, email: row.email, name: row.name, pwHash: row.pw_hash, plan: row.plan, trialRoomsUsed: row.trial_rooms_used, trialRoomsLimit: 1, createdAtIso: row.created_at_iso };
  }
  async getUserById(id) {
    const { rows } = await this.pool.query('SELECT id, email, name, plan, trial_rooms_used, created_at_iso FROM users WHERE id = $1', [id]);
    if (!rows.length) return null;
    const row = rows[0];
    return { id: row.id, email: row.email, name: row.name, plan: row.plan, trialRoomsUsed: row.trial_rooms_used, trialRoomsLimit: 1, createdAtIso: row.created_at_iso };
  }
  async createSession(tokenHash, userId, expiresAtIso) {
    const now = new Date().toISOString();
    await this.pool.query('DELETE FROM sessions WHERE expires_at_iso < $1', [now]);
    await this.pool.query(
      'INSERT INTO sessions (token_hash, user_id, expires_at_iso, created_at_iso) VALUES ($1,$2,$3,$4) ON CONFLICT (token_hash) DO UPDATE SET user_id=EXCLUDED.user_id, expires_at_iso=EXCLUDED.expires_at_iso',
      [tokenHash, userId, expiresAtIso, now]
    );
  }
  async getSessionUser(tokenHash) {
    const now = new Date().toISOString();
    const { rows } = await this.pool.query(
      `SELECT u.id, u.email, u.name, u.plan, u.trial_rooms_used, u.created_at_iso
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at_iso > $2`,
      [tokenHash, now]
    );
    if (!rows.length) return null;
    const row = rows[0];
    return { id: row.id, email: row.email, name: row.name, plan: row.plan, trialRoomsUsed: row.trial_rooms_used, trialRoomsLimit: 1, createdAtIso: row.created_at_iso };
  }
  async deleteSession(tokenHash) {
    await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  }
  async consumeTrialRoom(userId) {
    const u = await this.getUserById(userId);
    if (!u) return false;
    if (u.plan !== 'trial') return true;
    const res = await this.pool.query("UPDATE users SET trial_rooms_used = trial_rooms_used + 1 WHERE id = $1 AND plan = 'trial' AND trial_rooms_used < 1", [userId]);
    return res.rowCount === 1;
  }
  async recordUserRoom({ roomId, userId, editKey, projectName }) {
    const now = new Date().toISOString();
    await this.pool.query(
      'INSERT INTO user_rooms (room_id, user_id, edit_key, project_name, created_at_iso) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (room_id) DO UPDATE SET project_name=EXCLUDED.project_name',
      [roomId, userId, editKey, projectName || '', now]
    );
  }
  async listUserRooms(userId) {
    const { rows } = await this.pool.query(
      `SELECT ur.room_id AS "roomId", ur.edit_key AS "editKey", ur.project_name AS "projectName", ur.created_at_iso AS "createdAtIso"
       FROM user_rooms ur JOIN rooms r ON r.id = ur.room_id WHERE ur.user_id = $1 ORDER BY ur.created_at_iso DESC LIMIT 10`,
      [userId]
    );
    return rows;
  }
  async summary() {
    const uniques = `COUNT(DISTINCT CASE WHEN event = 'pageview' THEN day || visitor END)::int AS "uniqueVisitors",
      COUNT(DISTINCT CASE WHEN event = 'demo_open' THEN day || visitor END)::int AS "demoOpens",
      COUNT(DISTINCT CASE WHEN event = 'pricing_view' THEN day || visitor END)::int AS "pricingViews"`;
    const evTot = (await this.pool.query(`SELECT ${uniques} FROM events`)).rows[0];
    const wlTot = (await this.pool.query('SELECT COUNT(*)::int AS n FROM waitlist')).rows[0].n;
    const uTot = (await this.pool.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n;
    const rows = new Map();
    const row = r => {
      const key = JSON.stringify([r.source, r.medium, r.campaign]);
      if (!rows.has(key)) rows.set(key, { source: r.source, medium: r.medium, campaign: r.campaign, uniqueVisitors: 0, demoOpens: 0, pricingViews: 0, signups: 0 });
      return rows.get(key);
    };
    for (const r of (await this.pool.query(`SELECT utm_source AS source, utm_medium AS medium, utm_campaign AS campaign, ${uniques} FROM events GROUP BY 1, 2, 3`)).rows) Object.assign(row(r), r);
    for (const r of (await this.pool.query('SELECT utm_source AS source, utm_medium AS medium, utm_campaign AS campaign, COUNT(*)::int AS signups FROM waitlist GROUP BY 1, 2, 3')).rows) row(r).signups = r.signups;
    const group = async col => Object.fromEntries((await this.pool.query(`SELECT ${col} AS k, COUNT(*)::int AS n FROM waitlist GROUP BY 1 ORDER BY 1`)).rows.map(r => [r.k, r.n]));
    const created = (await this.pool.query("SELECT value FROM meta WHERE key = 'created_at_kst'")).rows[0].value;
    return {
      generatedAtKst: kst(),
      storageEngine: 'postgres',
      storageCreatedAtKst: created,
      totals: { ...evTot, signups: wlTot },
      registeredUsers: uTot,
      bySource: [...rows.values()].sort((a, b) => b.uniqueVisitors - a.uniqueVisitors || b.signups - a.signups || a.source.localeCompare(b.source)),
      signupsByPlan: await group('plan'),
      signupsByLang: await group('lang')
    };
  }
  async waitlistCsv() {
    return toCsv((await this.pool.query(`SELECT ${WAITLIST_COLS.join(', ')} FROM waitlist ORDER BY id`)).rows);
  }
  async close() { await this.pool.end(); }
}

function createStore(opts) {
  if (typeof opts === 'string') return new SqliteStore(opts);
  if (opts && opts.databaseUrl) return new PgStore(opts.databaseUrl);
  return new SqliteStore((opts && opts.dataDir) || './data');
}

module.exports = { Store: SqliteStore, PgStore, createStore, csvCell };
