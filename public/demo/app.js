// 시안체크 화면 동작. 외부 전송 없이 브라우저 안에서만 동작한다.
(function () {
  'use strict';
  const C = window.SiancheckCore;
  const SAMPLE = window.SIANCHECK_SAMPLE;
  const STORE_KEY = 'siancheck.workspace.v1';
  const AUTHOR_KEY = 'siancheck.author.v1';
  const CSID_KEY = 'siancheck.csid.v1';
  const IDB_NAME = 'siancheck.assets.v1';
  const IDB_STORE = 'images';
  const DEMO_LANG = (window.SiancheckDemo && window.SiancheckDemo.lang) || (document.documentElement.lang === 'en' ? 'en' : 'ko');
  const ROOM_MATCH = /^\/r\/([A-Za-z0-9_-]{8,24})\/?$/.exec(location.pathname);
  const URL_PARAMS = (function () { try { return new URLSearchParams(location.search); } catch (e) { return new URLSearchParams(); } })();
  const clientSid = (function () {
    try {
      let id = localStorage.getItem(CSID_KEY);
      if (!id) { id = 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); localStorage.setItem(CSID_KEY, id); }
      return id;
    } catch (e) { return 'c-' + Math.random().toString(36).slice(2, 10); }
  })();
  const room = {
    id: ROOM_MATCH ? ROOM_MATCH[1] : null,
    editKey: ROOM_MATCH ? (URL_PARAMS.get('k') || '') : '',
    canEdit: false,
    revision: 0,
    viewers: 1,
    es: null,
    pollTimer: null
  };
  const auth = { user: null, rooms: [], loaded: false };
  let authMode = 'signup';
  let pendingAfterAuth = null;
  const isChatEnter = e => !e.isComposing && e.keyCode !== 229 && e.key === 'Enter' && !e.shiftKey && !e.altKey;
  const COMPARE_BAR_H = 40;                           // 비교 헤더 바 30px + 여백 10px
  const MIN_SCALE = 0.2, MAX_SCALE = 4;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const mqMobile = window.matchMedia('(max-width: 760px)');
  const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fmtTime = (kstStr, isoStr, withSec, useLocalUi) => C.formatTime(kstStr, isoStr, DEMO_LANG, !!withSec, !!useLocalUi);
  function fmtShortTime(kstStr, isoStr) {
    if (DEMO_LANG === 'en') return fmtTime(kstStr, isoStr, false, true);
    const s = kstStr || (isoStr ? C.kst(isoStr, false) : '');
    const m = /^\d{4}-(\d{2})-(\d{2})\s+(\d{2}:\d{2})/.exec(s);
    return m ? (m[1] + '.' + m[2] + ' ' + m[3]) : s.replace(/\s*KST$/, '');
  }
  const eulReul = n => [0, 1, 3, 6, 7, 8].includes(Math.abs(Number(n) || 0) % 10) ? '을' : '를';
  let booted = false;

  function loadAuthor() {
    try {
      const raw = JSON.parse(localStorage.getItem(AUTHOR_KEY) || 'null');
      if (raw && typeof raw.author === 'string' && raw.author.trim()) {
        return { author: raw.author.trim().slice(0, 40), role: raw.role === 'client' ? 'client' : 'designer' };
      }
    } catch (e) { /* 무시 */ }
    return null;
  }
  function saveAuthor(me) {
    try {
      if (me && me.author) localStorage.setItem(AUTHOR_KEY, JSON.stringify({ author: me.author, role: me.role }));
      else localStorage.removeItem(AUTHOR_KEY);
    } catch (e) { /* 무시 */ }
  }
  async function computeSha256(src) {
    try {
      if (!src || !window.crypto || !crypto.subtle) return '';
      let bytes;
      if (src.startsWith('data:')) {
        const b64 = src.split(',')[1] || '';
        const bin = atob(b64);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } else {
        const res = await fetch(src);
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (e) { return ''; }
  }
  async function computeTextSha256(str) {
    try {
      if (!str || !window.crypto || !crypto.subtle) return '';
      const bytes = new TextEncoder().encode(String(str));
      const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (e) { return ''; }
  }
  function validateImageDataUrl(dataUrl, fileName) {
    try {
      const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ''));
      if (!m) return '손상되었거나 지원하지 않는 이미지 파일입니다. (PNG, JPG, WebP 원본 파일만 지원)';
      const mime = m[1].toLowerCase();
      const bin = atob(m[2].replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return C.validateImageBytes(bytes, fileName || '', mime);
    } catch (e) {
      return '손상되었거나 지원하지 않는 이미지 파일입니다. (PNG, JPG, WebP 원본 파일만 지원)';
    }
  }
  function viewCtxKey() {
    return 'siancheck.ctx.' + (room.id ? ('r:' + room.id) : ('p:' + (state && state.project ? state.project.id : 'default')));
  }
  function saveViewContext() {
    try {
      sessionStorage.setItem(viewCtxKey(), JSON.stringify({
        view: ui.view, cmpA: ui.cmpA, cmpB: ui.cmpB, selected: ui.selected,
        filter: ui.filter, sort: ui.sort, search: ui.search, mTab: ui.mTab
      }));
    } catch (e) {}
  }
  function loadViewContext() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(viewCtxKey()) || 'null');
      return raw && typeof raw === 'object' ? raw : null;
    } catch (e) { return null; }
  }
  function renderLinkified(text) {
    const str = String(text || '');
    const re = /(https?:\/\/[^\s<>"']+)/g;
    const parts = [];
    let last = 0, m;
    while ((m = re.exec(str))) {
      if (m.index > last) parts.push(str.slice(last, m.index));
      const url = m[1].replace(/[.,!?;:)\]]+$/, '');
      const trail = m[1].slice(url.length);
      parts.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', onclick: e => e.stopPropagation() }, url));
      if (trail) parts.push(trail);
      last = m.index + m[0].length;
    }
    if (last < str.length) parts.push(str.slice(last));
    return parts.length ? parts : [str];
  }

  let workspace;
  let state;
  const uploadCache = Object.create(null);            // { [projectId]: { v1: dataURL|null, v2: dataURL|null } }
  const idbSaved = Object.create(null);               // { [projectId:v]: true }
  const clientOwnedPins = new Set();
  const clientOwnedReplies = new Set();
  let idbFallback = false;
  const URL_CLIENT_MODE = (function () {
    try { return new URLSearchParams(location.search).get('mode') === 'client'; } catch (e) { return false; }
  })();
  const isUrlGuest = () => URL_CLIENT_MODE || (!!room.id && !room.canEdit);
  const images = { v1: null, v2: null };              // 화면용 이미지 정보 {status, src, w, h}
  const ui = freshUi();

  const ALL_VER_KEYS = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'];
  function freshUi() {
    const savedMe = loadAuthor();
    const guest = URL_CLIENT_MODE || (!!room.id && !room.canEdit);
    return {
      view: 'v2', cmpA: 'v1', cmpB: 'v2', filter: 'all', sort: 'priority', search: '', selected: null, scale: null, scaleMode: 'auto', tool: 'pin', spacePan: false,
      showPins: true, showPrevOpen: false, clientMode: guest, split: 50, mTab: 'canvas',
      draft: null, editingPin: null, editDrafts: {}, editingReply: null, deletedDraft: null, approveSnap: null, uploadPinModeTouched: false, composer: { author: savedMe ? savedMe.author : '', role: guest ? 'client' : (savedMe ? savedMe.role : 'designer'), priority: 'required', body: '' }, composerErr: {},
      me: savedMe ? (guest ? { author: savedMe.author, role: 'client' } : savedMe) : null, replyDraft: {}, replyErr: {}, replyMe: {}, replyOpen: null, editComposerAuthor: false, adjusting: null, drag: null, suppressClick: false,
      unreadPins: new Set(), expandedBodies: new Set(), busy: {}, saveState: 'saved', frameFocused: false, missingWarned: false
    };
  }
  const canEditPin = p => {
    if (locked()) return false;
    if (room.id) return room.canEdit || (!!p.clientSid && p.clientSid === clientSid);
    return !ui.clientMode || clientOwnedPins.has(p.id);
  };
  const canEditReply = r => {
    if (locked() || !r || !r.id) return false;
    if (room.id) return room.canEdit || (!!r.clientSid && r.clientSid === clientSid);
    return !ui.clientMode || clientOwnedReplies.has(r.id);
  };
  const hasAnyValidImage = () => allVersions().some(v => images[v] && images[v].status === 'ok');
  function setMobileTab(tab) {
    ui.mTab = tab === 'feedback' ? 'feedback' : 'canvas';
    document.body.classList.toggle('m-tab-feedback', ui.mTab === 'feedback');
    if ($('#mTabCanvas')) $('#mTabCanvas').setAttribute('aria-pressed', String(ui.mTab === 'canvas'));
    if ($('#mTabFeedback')) $('#mTabFeedback').setAttribute('aria-pressed', String(ui.mTab === 'feedback'));
    if (booted) saveViewContext();
    if (ui.mTab === 'canvas' && isMobile()) requestAnimationFrame(() => renderCanvas());
  }
  async function compressDataUrlIfNeeded(dataUrl, maxBytes) {
    const limit = maxBytes || 3.6 * 1024 * 1024;
    if (!dataUrl || dataUrl.length * 0.75 <= limit) return dataUrl;
    return new Promise(resolve => {
      const im = new Image();
      im.onload = () => {
        const scale = Math.min(1, 2400 / Math.max(im.naturalWidth, 1));
        const c = document.createElement('canvas');
        c.width = Math.round(im.naturalWidth * scale);
        c.height = Math.round(im.naturalHeight * scale);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        const out = c.toDataURL('image/webp', 0.86);
        resolve(out.startsWith('data:image/webp') ? out : c.toDataURL('image/jpeg', 0.86));
      };
      im.onerror = () => resolve(dataUrl);
      im.src = dataUrl;
    });
  }
  let isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  function updateLiveBadge() {
    const badge = $('#liveBadge'), txt = $('#liveBadgeText'), barTxt = $('#demoBarText');
    if (!badge || !txt) return;
    if (!room.id) { badge.hidden = true; badge.classList.remove('in-chrome', 'is-offline'); return; }
    badge.hidden = false;
    badge.classList.add('in-chrome');
    badge.classList.toggle('is-offline', isOffline);
    const n = Math.max(1, room.viewers);
    if (isOffline) {
      txt.textContent = DEMO_LANG === 'en' ? 'Offline' : '오프라인 · 연결 끊김';
    } else {
      txt.textContent = DEMO_LANG === 'en' ? ('Live · ' + n + (isMobile() ? '' : ' viewing')) : ('실시간 · ' + n + '명');
    }
    if (barTxt) barTxt.textContent = DEMO_LANG === 'en' ? 'Live cloud room' : '실시간 클라우드 룸';
  }
  window.addEventListener('offline', () => { isOffline = true; updateLiveBadge(); renderSave(); });
  window.addEventListener('online', () => { isOffline = false; updateLiveBadge(); renderSave(); if (room.id) fetchRoomSnapshot(false); });
  function jumpToPin(pinId) {
    const p = C.findPin(state, pinId);
    if (!p) return;
    if (C.isVersionId(ui.view) && ui.view !== p.version) {
      ui.view = p.version;
      ui.scaleMode = 'auto';
      ui.scale = null;
    }
    if (ui.filter === 'resolved' && p.status !== 'resolved') ui.filter = 'all';
    if (ui.filter === 'open' && p.status === 'resolved') ui.filter = 'all';
    ui.unreadPins.delete(p.id);
    selectPin(p.id, 'canvas');
  }
  function diffRemoteUpdate(prev, next) {
    if (!prev || !next) return null;
    const prevPins = new Map((prev.pins || []).map(p => [p.id, p]));
    for (const p of (next.pins || [])) {
      const old = prevPins.get(p.id);
      if (!old) {
        if (p.clientSid && p.clientSid === clientSid) continue;
        ui.unreadPins.add(p.id);
        const ver = (next.versions[p.version] && next.versions[p.version].label) || C.LABEL.version[p.version] || p.version.toUpperCase();
        return {
          pinId: p.id,
          msg: DEMO_LANG === 'en'
            ? (p.author + ' added Pin #' + p.number + ' (' + ver + ')')
            : (p.author + '님이 핀 #' + p.number + '(' + ver + ')' + eulReul(p.number) + ' 등록했습니다.')
        };
      }
      if ((p.replies || []).length > (old.replies || []).length) {
        const rep = p.replies[p.replies.length - 1];
        if (ui.me && rep.author === ui.me.author) continue;
        ui.unreadPins.add(p.id);
        return {
          pinId: p.id,
          msg: DEMO_LANG === 'en'
            ? (rep.author + ' replied on Pin #' + p.number)
            : (rep.author + '님이 핀 #' + p.number + '에 답글을 남겼습니다.')
        };
      }
      if (p.status !== old.status) {
        ui.unreadPins.add(p.id);
        return {
          pinId: p.id,
          msg: DEMO_LANG === 'en'
            ? ('Pin #' + p.number + (p.status === 'resolved' ? ' marked resolved' : ' reopened'))
            : ('핀 #' + p.number + (p.status === 'resolved' ? '이 반영 완료되었습니다.' : '이 다시 열렸습니다.'))
        };
      }
    }
    if (prev.approval && next.approval && prev.approval.status !== next.approval.status) {
      return {
        pinId: null,
        msg: next.approval.status === 'approved'
          ? (DEMO_LANG === 'en' ? 'Final approval confirmed.' : '최종 승인이 확정되었습니다.')
          : (DEMO_LANG === 'en' ? 'Approval unlocked.' : '승인 잠금이 해제되었습니다.')
      };
    }
    return null;
  }
  function deletedDraftKey() { return 'siancheck.delDraft.' + (room.id || (state && state.project && state.project.id) || 'local'); }
  function saveDeletedDraft(d) {
    try {
      if (d && d.body) sessionStorage.setItem(deletedDraftKey(), JSON.stringify(d));
      else sessionStorage.removeItem(deletedDraftKey());
    } catch (e) {}
  }
  function loadDeletedDraft() {
    try {
      const raw = sessionStorage.getItem(deletedDraftKey());
      if (!raw) return null;
      const d = JSON.parse(raw);
      return (d && typeof d.body === 'string' && d.body.trim()) ? d : null;
    } catch (e) { return null; }
  }
  function applyRemoteState(nextState, nextRev, notify) {
    if (nextRev && nextRev <= room.revision) return;
    const prevState = booted ? state : null;
    room.revision = nextRev || (room.revision + 1);
    state = nextState;
    workspace.projects = [state];
    workspace.activeId = state.project.id;
    const keys = allVersions();
    for (const k of Object.keys(images)) if (!keys.includes(k)) delete images[k];
    if (C.isVersionId(ui.view) && !keys.includes(ui.view)) ui.view = keys[keys.length - 1];
    ensureComparePair();
    if (!booted) return;
    let deletedDraftJustCreated = false;
    if (ui.editingPin && !C.findPin(state, ui.editingPin.id)) {
      const oldPin = prevState ? C.findPin(prevState, ui.editingPin.id) : null;
      ui.deletedDraft = { pinId: ui.editingPin.id, number: oldPin ? oldPin.number : '', body: ui.editingPin.body };
      saveDeletedDraft(ui.deletedDraft);
      delete ui.editDrafts[ui.editingPin.id];
      ui.editingPin = null;
      deletedDraftJustCreated = true;
    }
    const diff = notify ? diffRemoteUpdate(prevState, nextState) : null;
    loadImages().then(() => {
      render();
      if (deletedDraftJustCreated) focusKey('deleted-draft-copy');
      if ($('#approveModal') && !$('#approveModal').hidden) {
        const checkedRadio = document.querySelector('input[name="apVersion"]:checked');
        const apVer = checkedRadio ? checkedRadio.value : 'v2';
        const curSig = C.approvalPinSignature(state, apVer);
        if (ui.approveSnap && (ui.approveSnap.revision !== room.revision || ui.approveSnap.pinSig !== curSig)) {
          updateApproveThumb(true);
          if ($('#apFormErr')) $('#apFormErr').textContent = '승인 창을 열어 둔 사이 시안 또는 수정 요청이 변경되었습니다. 변경된 내역을 확인한 뒤 다시 동의해 주세요.';
        }
      }
      if (notify) {
        if (diff && diff.pinId) announce(diff.msg, false, () => jumpToPin(diff.pinId), DEMO_LANG === 'en' ? 'View' : '보기');
        else if (diff) announce(diff.msg);
        else announce('다른 참여자의 변경 사항을 실시간 반영했습니다.');
      }
    });
  }
  async function roomMutate(action, payload) {
    if (!room.id) return null;
    ui.saveState = 'saving'; renderSave();
    try {
      const res = await fetch('/api/rooms/' + encodeURIComponent(room.id) + '/mutate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payload, editKey: room.editKey || undefined, clientSid })
      });
      const body = await res.json();
      if (res.status === 409 && body && typeof body.error === 'string' && body.error.startsWith('CONFLICT_')) {
        if (body.state) {
          room.revision = body.revision || room.revision;
          state = body.state;
          workspace.projects = [state];
          workspace.activeId = state.project.id;
        }
        ui.saveState = 'saved'; renderSave();
        return { conflict: body.error, body };
      }
      if (!res.ok) {
        ui.saveState = 'failed'; renderSave();
        announce('동기화에 실패했습니다. 다시 시도해 주세요.', true);
        return null;
      }
      room.revision = body.revision;
      state = body.state;
      workspace.projects = [state];
      workspace.activeId = state.project.id;
      ui.saveState = 'saved';
      renderSave();
      return body;
    } catch (e) {
      ui.saveState = 'failed'; renderSave();
      announce('동기화에 실패했습니다. 다시 시도해 주세요.', true);
      return null;
    }
  }
  function connectRoomStream() {
    if (!room.id) return;
    if (room.es) { try { room.es.close(); } catch (e) {} room.es = null; }
    clearInterval(room.pollTimer);
    updateLiveBadge();
    if (typeof EventSource !== 'undefined') {
      const es = new EventSource('/api/rooms/' + encodeURIComponent(room.id) + '/events?sid=' + encodeURIComponent(clientSid));
      room.es = es;
      es.addEventListener('hello', e => {
        try {
          const d = JSON.parse(e.data);
          room.viewers = d.viewers || 1;
          updateLiveBadge();
          if (d.revision > room.revision) fetchRoomSnapshot(false);
        } catch (err) {}
      });
      es.addEventListener('presence', e => {
        try { room.viewers = JSON.parse(e.data).viewers || 1; updateLiveBadge(); } catch (err) {}
      });
      es.addEventListener('update', e => {
        try {
          const d = JSON.parse(e.data);
          if (d.viewers) { room.viewers = d.viewers; updateLiveBadge(); }
          if (d.state && d.revision > room.revision) applyRemoteState(d.state, d.revision, d.actorSid !== clientSid);
        } catch (err) {}
      });
    }
    // 프록시 유휴 끊김 대비 경량 폴백 폴링(8초)
    room.pollTimer = setInterval(() => {
      if (!document.hidden && room.id) fetchRoomSnapshot(true);
    }, 8000);
  }
  async function fetchRoomSnapshot(notify) {
    if (!room.id) return false;
    try {
      const q = room.editKey ? '?k=' + encodeURIComponent(room.editKey) : '';
      const res = await fetch('/api/rooms/' + encodeURIComponent(room.id) + q, { cache: 'no-store' });
      if (!res.ok) return false;
      const d = await res.json();
      room.canEdit = !!d.canEdit;
      room.viewers = d.viewers || 1;
      updateLiveBadge();
      if (d.revision > room.revision) applyRemoteState(d.state, d.revision, notify);
      return true;
    } catch (e) { return false; }
  }
  const defaultRole = () => ui.clientMode ? 'client' : 'designer';
  const isPanActive = () => ui.tool === 'pan' || ui.spacePan;
  const isTypingTarget = el => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  const allVersions = () => C.versionKeys(state);
  const vLabel = v => C.versionDisplayLabel(state, v);
  const projectIds = () => (workspace && workspace.projects ? workspace.projects.map(p => p.project.id) : []);
  function cacheFor(pid) {
    if (!uploadCache[pid]) uploadCache[pid] = {};
    return uploadCache[pid];
  }
  function ensureComparePair() {
    const keys = allVersions();
    if (!keys.includes(ui.cmpA)) ui.cmpA = keys[0];
    if (!keys.includes(ui.cmpB) || ui.cmpB === ui.cmpA) ui.cmpB = keys[keys.length - 1] === ui.cmpA ? keys[0] : keys[keys.length - 1];
  }
  // E2E 시험용 읽기 창구
  window.__siancheck = { get workspace() { return workspace; }, get state() { return state; }, ui, images, room, auth };

  // ---------- IndexedDB 로컬 이미지 저장소 (외부 전송 없음) ----------
  const assetStore = (function () {
    let dbPromise = null;
    function open() {
      if (dbPromise) return dbPromise;
      if (typeof indexedDB === 'undefined') { idbFallback = true; return Promise.resolve(null); }
      dbPromise = new Promise(resolve => {
        try {
          const req = indexedDB.open(IDB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => { idbFallback = true; resolve(null); };
          req.onblocked = () => { idbFallback = true; resolve(null); };
        } catch (e) {
          idbFallback = true; resolve(null);
        }
      });
      return dbPromise;
    }
    const keyOf = (pid, v) => pid + ':' + v;
    function get(pid, v) {
      return open().then(db => {
        if (!db) return null;
        return new Promise(resolve => {
          try {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const req = tx.objectStore(IDB_STORE).get(keyOf(pid, v));
            req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
            req.onerror = () => resolve(null);
          } catch (e) { resolve(null); }
        });
      });
    }
    function set(pid, v, dataUrl) {
      return open().then(db => {
        if (!db) { idbFallback = true; return false; }
        return new Promise(resolve => {
          try {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).put(dataUrl, keyOf(pid, v));
            tx.oncomplete = () => { idbSaved[keyOf(pid, v)] = true; resolve(true); };
            tx.onerror = () => { idbFallback = true; resolve(false); };
            tx.onabort = () => { idbFallback = true; resolve(false); };
          } catch (e) { idbFallback = true; resolve(false); }
        });
      });
    }
    function remove(pid, v) {
      delete idbSaved[keyOf(pid, v)];
      return open().then(db => {
        if (!db) return;
        return new Promise(resolve => {
          try {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).delete(keyOf(pid, v));
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch (e) { resolve(); }
        });
      });
    }
    function removeProject(pid) {
      return Promise.all(ALL_VER_KEYS.map(v => remove(pid, v)));
    }
    function migrateProjectId(oldId, newId) {
      if (!oldId || !newId || oldId === newId) return Promise.resolve();
      const oldC = cacheFor(oldId), newC = cacheFor(newId);
      const tasks = [];
      for (const v of ALL_VER_KEYS) {
        if (oldC[v]) { newC[v] = oldC[v]; oldC[v] = null; }
        tasks.push(get(oldId, v).then(val => {
          const data = newC[v] || val;
          if (!data) return;
          newC[v] = data;
          return set(newId, v, data).then(() => remove(oldId, v));
        }));
      }
      return Promise.all(tasks);
    }
    return { get, set, remove, removeProject, migrateProjectId };
  })();

  // ---------- 유틸 ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  // 확정 버튼이 사라진 직후 이어지는 중복 클릭이 아래 화면을 조작하거나 초점을 옮기지 않도록 잠시 흡수한다
  let clickGuardUntil = 0;
  const guardClicks = ms => { clickGuardUntil = performance.now() + ms; };
  for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
    document.addEventListener(type, e => {
      if (performance.now() < clickGuardUntil && e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
  }
  const locked = () => C.isLocked(state);
  const isMobile = () => mqMobile.matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  let toastTimer, toastFrame, toastHasUndo = false;
  function announce(msg, isError, undoFn, actionLabel) {
    const t = $('#toast');
    if (toastHasUndo && !isError && typeof undoFn !== 'function' && t.classList.contains('show')) return;
    toastHasUndo = typeof undoFn === 'function' && (!actionLabel || actionLabel === '되돌리기');
    t.textContent = '';
    t.classList.toggle('err', !!isError);
    cancelAnimationFrame(toastFrame);
    toastFrame = requestAnimationFrame(() => {
      t.textContent = '';
      t.append(document.createTextNode(msg));
      if (typeof undoFn === 'function') {
        t.append(h('button', {
          type: 'button', class: 'toast-undo',
          onclick: () => { clearToast(); undoFn(); }
        }, actionLabel || '되돌리기'));
      }
      t.classList.add('show');
    });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastHasUndo = false; t.classList.remove('show'); }, typeof undoFn === 'function' ? 5200 : 2800);
  }
  // 모달이 열리면 표시 중이거나 표시 대기 중인 토스트를 모두 없앤다
  function clearToast() {
    toastHasUndo = false;
    cancelAnimationFrame(toastFrame); clearTimeout(toastTimer);
    $('#toast').classList.remove('show'); $('#toast').textContent = '';
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name, style: { display: 'none' } });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  const versionIsSample = v => state.versions[v].source === 'sample';
  const versionIsEmpty = v => state.versions[v].source === 'upload' && !state.versions[v].fileName;
  const imgAlt = v => (state.project.isSynthetic && versionIsSample(v))
    ? 'ATELIER ORO 가을 컬렉션 홈페이지 ' + vLabel(v)
    : state.project.name + ' · ' + vLabel(v) + (state.versions[v].fileName ? ' · ' + state.versions[v].fileName : '');

  // ---------- 저장 ----------
  function loadStoredWorkspace() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return C.migrateWorkspace(JSON.parse(raw), SAMPLE);
    } catch (e) { /* 손상된 저장본은 무시하고 예시로 시작 */ }
    return C.initialWorkspace(SAMPLE);
  }
  function syncActiveState() {
    state = workspace.projects.find(p => p.project.id === workspace.activeId) || workspace.projects[0];
    workspace.activeId = state.project.id;
  }
  function persistNow() {
    if (room.id) { ui.saveState = 'saved'; renderSave(); return true; }
    try {
      state.project.updatedAtKst = C.kst(new Date(), false);
      localStorage.setItem(STORE_KEY, JSON.stringify(workspace));
      ui.saveState = 'saved';
    } catch (e) { ui.saveState = 'failed'; }
    renderSave();
    return ui.saveState === 'saved';
  }
  let saveTimer;
  function save() {
    if (room.id) return;
    ui.saveState = 'saving'; renderSave();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 150);
  }
  function hasUnpersistedUpload() {
    if (room.id) return false;
    const pid = state.project.id;
    return allVersions().some(v => state.versions[v].source === 'upload' && !!state.versions[v].fileName && (idbFallback || !idbSaved[pid + ':' + v]));
  }
  function renderSave() {
    const el = $('#saveStatus');
    el.className = 'save' + (ui.saveState === 'saving' ? ' saving' : ui.saveState === 'failed' ? ' failed' : '');
    if (room.id) {
      if (isOffline) {
        el.className = 'save failed';
        el.textContent = '오프라인 · 연결 복구 후 다시 전송해 주세요.';
      } else {
        el.textContent = ui.saveState === 'saving' ? '동기화 중…' : ui.saveState === 'failed' ? '동기화에 실패했습니다. 다시 시도해 주세요.' : '클라우드 실시간 동기화됨';
      }
      const ln = document.querySelector('.local-note');
      if (ln) ln.textContent = '클라우드 룸 · 링크 보유자 실시간 공유';
    } else {
      el.textContent = ui.saveState === 'saving' ? '저장 중…' : ui.saveState === 'failed' ? '브라우저에 저장하지 못했습니다. 새로고침 전에 JSON으로 백업해 주세요.' : '이 브라우저에 저장됨';
    }
    $('#sessionNote').hidden = !hasUnpersistedUpload();
  }

  // ---------- 이미지 ----------
  function loadImage(v) {
    const pid = state.project.id;
    const ver = state.versions[v];
    const w = ver.width || 864, hh = ver.height || 1152;
    if (ver.source === 'upload' && !ver.fileName) {
      images[v] = { status: 'empty', src: null, w, h: hh };
      return Promise.resolve();
    }
    const resolveSrc = () => {
      if (ver.source === 'sample') return Promise.resolve(ver.src || 'assets/' + ver.fileName);
      if (ver.source === 'remote') return Promise.resolve(ver.src || null);
      const cached = cacheFor(pid)[v];
      if (cached) return Promise.resolve(cached);
      return assetStore.get(pid, v).then(val => {
        if (val) { cacheFor(pid)[v] = val; idbSaved[pid + ':' + v] = true; }
        return val;
      });
    };
    return resolveSrc().then(src => {
      if (state.project.id !== pid) return;
      if (!src) { images[v] = { status: 'missing', src: null, w, h: hh }; return; }
      images[v] = { status: 'loading', src, w, h: hh };
      return new Promise(res => {
        const im = new Image();
        im.onload = () => {
          if (state.project.id === pid) images[v] = { status: 'ok', src, w: im.naturalWidth, h: im.naturalHeight };
          res();
        };
        im.onerror = () => {
          if (state.project.id === pid) images[v] = { status: 'error', src, w, h: hh };
          res();
        };
        im.src = src;
      });
    });
  }
  function loadImages() {
    const pid = state.project.id;
    const keys = allVersions();
    return Promise.all(keys.map(loadImage)).then(() => {
      if (state.project.id !== pid) return;
      render();
      const missing = keys.some(v => images[v] && images[v].status === 'missing');
      if (missing && !ui.missingWarned) { ui.missingWarned = true; announce('올린 시안을 다시 열 수 없습니다. 이미지가 포함된 JSON을 불러오거나 시안을 다시 올려 주세요.', true); }
    });
  }

  // ---------- 배율 및 패닝 ----------
  function frameDims() {
    if (C.isVersionId(ui.view) && images[ui.view] && images[ui.view].w) return { w: images[ui.view].w, h: images[ui.view].h };
    ensureComparePair();
    const im = images[ui.cmpB] || images.v2 || images.v1;
    if (im && im.w && im.h) return { w: im.w, h: im.h };
    const ver = state && state.versions && (state.versions[ui.view] || state.versions[ui.cmpB] || state.versions.v2 || state.versions.v1);
    return { w: (ver && ver.width) || 864, h: (ver && ver.height) || 1152 };
  }
  function availBox() {
    const sc = $('#canvasScroll'); const cs = getComputedStyle(sc);
    const availW = Math.max(120, sc.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    const availH = Math.max(120, sc.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
    const side = ui.view === 'side';
    const gap = side ? (isMobile() ? 6 : 12) : 0;
    const w = Math.max(80, (availW - gap) / (side ? 2 : 1));
    const h = Math.max(80, availH - (side ? 22 : ui.view === 'slider' ? COMPARE_BAR_H : 0));
    return { w, h };
  }
  function fitWidthScale() {
    const d = frameDims();
    const { w } = availBox();
    const raw = w / d.w;
    return Math.max(0.05, isMobile() ? raw : Math.min(1, raw));
  }
  function fitPageScale() {
    const d = frameDims();
    const { w, h } = availBox();
    const s = isMobile() ? (w / d.w) : Math.min(w / d.w, h / d.h);
    return Math.max(0.05, s);
  }
  function effectiveScaleMode() {
    if (ui.scaleMode && ui.scaleMode !== 'auto') return ui.scaleMode;
    if (isMobile()) return 'fit-width';
    const d = frameDims();
    return (d.h / Math.max(1, d.w) >= 1.6) ? 'fit-width' : 'fit-page';
  }
  function minScale() {
    return Math.max(0.05, Math.min(MIN_SCALE, fitPageScale()));
  }
  function currentScale() {
    const m = effectiveScaleMode();
    if (m === 'fit-width') return fitWidthScale();
    if (m === 'fit-page') return fitPageScale();
    return ui.scale == null ? fitPageScale() : clamp(ui.scale, minScale(), MAX_SCALE);
  }
  function syncSplitHandleY() {
    const frame = document.querySelector('.frame[data-mode="slider"]');
    if (!frame || !frame._handle) return;
    const sc = $('#canvasScroll');
    const fr = frame.getBoundingClientRect();
    const sr = sc.getBoundingClientRect();
    const visTop = Math.max(fr.top, sr.top);
    const visBot = Math.min(fr.bottom, sr.bottom);
    let y = fr.height / 2;
    if (visBot > visTop && fr.height > 80) {
      y = clamp((visTop + visBot) / 2 - fr.top, 28, fr.height - 28);
    }
    frame._handle.style.top = Math.round(y) + 'px';
  }
  function setScale(next, mode, anchor) {
    const sc = $('#canvasScroll');
    const sr = sc.getBoundingClientRect();
    const ax = anchor ? (anchor.clientX - sr.left) : sc.clientWidth / 2;
    const ay = anchor ? (anchor.clientY - sr.top) : sc.clientHeight / 2;
    const rx = (sc.scrollLeft + ax) / Math.max(1, sc.scrollWidth);
    const ry = (sc.scrollTop + ay) / Math.max(1, sc.scrollHeight);
    if (mode) {
      ui.scaleMode = mode;
      ui.scale = mode === 'custom' ? clamp(next, minScale(), MAX_SCALE) : null;
    } else if (next == null) {
      ui.scaleMode = 'auto';
      ui.scale = null;
    } else {
      ui.scaleMode = 'custom';
      ui.scale = clamp(next, minScale(), MAX_SCALE);
    }
    render();
    if (mode === 'fit-width' || (mode === 'auto' && effectiveScaleMode() === 'fit-width')) {
      sc.scrollTop = 0;
      sc.scrollLeft = Math.max(0, (sc.scrollWidth - sc.clientWidth) / 2);
    } else {
      sc.scrollLeft = Math.max(0, rx * sc.scrollWidth - ax);
      sc.scrollTop = Math.max(0, ry * sc.scrollHeight - ay);
    }
    syncSplitHandleY();
    $('#zoomReadout').textContent = '배율 ' + Math.round(currentScale() * 100) + '%';
  }
  function updatePanClasses() {
    const col = $('#canvasRegion');
    col.classList.toggle('pan-mode', isPanActive());
    if (!isPanActive()) col.classList.remove('is-panning');
    $('#modePin').setAttribute('aria-pressed', String(!isPanActive()));
    $('#modePan').setAttribute('aria-pressed', String(isPanActive()));
  }

  // ---------- 캔버스 ----------
  function boxFor(v, fw, fh) {
    const im = images[v] || { w: (state.versions[v] && state.versions[v].width) || 864, h: (state.versions[v] && state.versions[v].height) || 1152 };
    const s = Math.min(fw / im.w, fh / im.h);
    const bw = im.w * s, bh = im.h * s;
    return { l: (fw - bw) / 2 / fw * 100, t: 0, w: bw / fw * 100, h: bh / fh * 100 };
  }
  const pinFrameX = (p, box) => box.l + p.x * box.w / 100;
  const pinFrameY = (p, box) => box.t + p.y * box.h / 100;
  function pinCls(p) { return p.status === 'resolved' ? 'res' : (p.priority === 'required' ? 'req' : 'sug'); }
  function pinLabel(p) { return '핀 ' + p.number + ', ' + C.LABEL.version[p.version] + ', ' + C.LABEL.priority[p.priority] + ', ' + C.LABEL.status[p.status]; }
  function scopedPins() {
    if (ui.view === 'slider' || ui.view === 'side') {
      ensureComparePair();
      return state.pins.filter(p => p.version === ui.cmpA || p.version === ui.cmpB);
    }
    return C.pinsInScope(state.pins, ui.view, C.isVersionId(ui.view) && ui.showPrevOpen, state);
  }
  function visiblePins() {
    return C.byNumber(C.filterPins(scopedPins(), ui.filter, ui.search));
  }

  function frameMessage(v) {
    const st = (images[v] && images[v].status) || 'loading';
    if (st === 'loading') return null;
    const msg = st === 'empty'
      ? '아직 ' + vLabel(v) + ' 시안이 올라오지 않았습니다. 시안을 올려 검수를 시작하세요.'
      : st === 'missing'
        ? (state.versions[v].source === 'upload' ? '올린 시안을 다시 열 수 없습니다. 이미지가 포함된 JSON을 불러오거나 시안을 다시 올려 주세요.' : '이 버전에 시안이 없습니다.')
        : '시안 이미지를 열 수 없습니다. 파일을 확인해 주세요.';
    return h('div', { class: 'frame-msg' }, h('p', null, msg),
      locked() ? null : h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: e => openUpload(e.currentTarget) }, '시안 올리기'));
  }

  function buildFrame(versions, W, H, d, mode) {
    const editable = !locked();
    ensureComparePair();
    const leftVer = ui.cmpA, rightVer = ui.cmpB;
    const label = mode === 'slider' ? vLabel(leftVer) + '·' + vLabel(rightVer) + ' 슬라이더 비교' : vLabel(mode);
    const frame = h('div', {
      class: 'frame' + (editable ? ' editable' : ''), tabindex: '0', role: 'group', 'data-key': 'frame-' + mode, 'data-mode': mode,
      'aria-label': '시안 캔버스, ' + label + (editable ? '. Enter 키로 핀 위치를 선택할 수 있습니다.' : '. 승인 완료 · 읽기 전용'),
      style: { width: W + 'px', height: H + 'px' }
    });
    frame._boxes = {};
    frame._leftVer = leftVer;
    frame._rightVer = rightVer;
    for (const v of versions) {
      const box = boxFor(v, d.w, d.h); frame._boxes[v] = box;
      const ok = images[v] && (images[v].status === 'ok' || images[v].status === 'loading');
      const ib = h('div', { class: 'imgbox', style: { left: box.l + '%', top: box.t + '%', width: box.w + '%', height: box.h + '%' } },
        ok ? h('img', { src: images[v].src, alt: imgAlt(v), draggable: 'false' }) : null);
      const layer = h('div', { class: 'layer layer-' + v + (mode === 'slider' && v === leftVer ? ' slider-top' : '') }, ib, ok ? null : frameMessage(v));
      if (mode === 'slider' && v === leftVer) { layer.style.clipPath = 'inset(0 ' + (100 - ui.split) + '% 0 0)'; frame._v1 = layer; }
      frame.append(layer);
    }
    if (mode === 'slider') {
      const sliderHasImg = versions.some(v => images[v] && (images[v].status === 'ok' || images[v].status === 'loading'));
      frame._ratio = h('span', { class: 'cmp-ratio num', id: 'compareRatio' });
      if (sliderHasImg) {
        const line = h('div', { class: 'split-line' });
        const hit = h('div', { class: 'split-hit' });
        const handle = h('div', {
          class: 'split-handle', role: 'slider', tabindex: '0', 'data-key': 'handle', 'aria-label': 'V1·V2 시안 비교 위치',
          'aria-valuemin': '0', 'aria-valuemax': '100'
        }, h('span', { 'aria-hidden': 'true' }, '◄ ►'));
        frame._line = line; frame._handle = handle; frame._hit = hit;
        frame.append(line, hit, handle);
        bindSplit(frame, handle); bindSplit(frame, hit);
        handle.addEventListener('keydown', e => {
          const step = e.shiftKey ? 10 : 1;
          let v = null;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v = ui.split - step;
          else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v = ui.split + step;
          else if (e.key === 'Home') v = 0; else if (e.key === 'End') v = 100;
          if (v != null) { e.preventDefault(); setSplit(frame, v); }
        });
      }
    }
    // 핀
    const pinsEl = h('div', { class: 'pins' });
    if (ui.showPins) {
      const keys = allVersions();
      const modeIdx = keys.indexOf(mode);
      for (const p of visiblePins()) {
        const isCarry = C.isVersionId(mode) && modeIdx > 0 && ui.showPrevOpen && keys.indexOf(p.version) < modeIdx && p.status !== 'resolved';
        if (!versions.includes(p.version) && !isCarry) continue;
        const boxVer = isCarry ? mode : p.version;
        if (!images[boxVer] || (images[boxVer].status !== 'ok' && images[boxVer].status !== 'loading')) continue;
        const box = frame._boxes[boxVer];
        const pos = ui.adjusting && ui.adjusting.id === p.id ? ui.adjusting : p;
        const fx = pinFrameX(pos, box), fy = pinFrameY(pos, box);
        const edgeCls = (fx < 22 ? ' edge-l' : (fx > 78 ? ' edge-r' : '')) + (fy < 14 ? ' edge-t' : '');
        const tipText = '#' + p.number + ' ' + p.author + ' · ' + String(p.body || '').replace(/\s+/g, ' ').trim();
        const el = h('button', {
          type: 'button', class: 'pin ' + pinCls(p) + (isCarry ? ' prev-ver' : '') + (ui.selected === p.id ? ' sel' : '') + edgeCls, 'data-key': 'pin-' + p.id, 'data-pin': p.id,
          'data-ver-badge': isCarry ? C.LABEL.version[p.version] : null,
          'aria-label': pinLabel(p) + (isCarry ? ', 이전 버전 미해결 핀' : ''), 'aria-pressed': String(ui.selected === p.id),
          style: { left: fx + '%', top: fy + '%' }
        }, h('span', { 'aria-hidden': 'true' }, String(p.number)), h('em', { class: 'pin-tip', 'aria-hidden': 'true' }, tipText));
        el._pin = p;
        bindPin(el, frame, p, isCarry);
        pinsEl.append(el);
      }
    }
    if (ui.draft && versions.includes(ui.draft.version) && (mode !== 'slider' || true)) {
      const box = frame._boxes[ui.draft.version];
      pinsEl.append(h('span', { class: 'draft-pin', 'aria-hidden': 'true', style: { left: pinFrameX(ui.draft, box) + '%', top: pinFrameY(ui.draft, box) + '%' } }));
    }
    frame.append(pinsEl);
    frame._pins = pinsEl;
    if (mode === 'slider') applySplit(frame);

    frame.addEventListener('click', e => onFrameClick(e, frame, mode));
    frame.addEventListener('keydown', e => onFrameKey(e, frame, mode));
    frame.addEventListener('focus', () => { ui.frameFocused = true; renderToolbar(); });
    frame.addEventListener('blur', () => { ui.frameFocused = false; renderToolbar(); });
    return frame;
  }

  function applySplit(frame) {
    if (!frame._line || !frame._handle || !frame._hit) {
      if (frame._ratio) frame._ratio.textContent = '—';
      return;
    }
    const s = ui.split;
    const lv = frame._leftVer || 'v1', rv = frame._rightVer || 'v2';
    frame._v1.style.clipPath = 'inset(0 ' + (100 - s) + '% 0 0)';
    frame._line.style.left = s + '%';
    frame._hit.style.left = s + '%';
    frame._handle.style.left = s + '%';
    frame._handle.setAttribute('aria-valuenow', String(Math.round(s)));
    const ratioFull = vLabel(lv) + ' ' + Math.round(s) + '% · ' + vLabel(rv) + ' ' + (100 - Math.round(s)) + '%';
    frame._handle.setAttribute('aria-valuetext', ratioFull);
    frame._ratio.textContent = Math.round(s) + '% : ' + (100 - Math.round(s)) + '%';
    for (const el of frame._pins.querySelectorAll('.pin')) {
      const p = el._pin; const fx = pinFrameX(p, frame._boxes[p.version]);
      const visible = p.version === lv ? fx < s : fx >= s;
      el.classList.toggle('hidden-by-split', !visible);
    }
    const dp = frame._pins.querySelector('.draft-pin');
    if (dp && ui.draft) {
      const fx = pinFrameX(ui.draft, frame._boxes[ui.draft.version]);
      dp.hidden = ui.draft.version === lv ? fx >= s : fx < s;
    }
  }
  function setSplit(frame, v) { ui.split = clamp(Math.round(v * 10) / 10, 0, 100); applySplit(frame); }
  function bindSplit(frame, el) {
    let active = null;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      active = e.pointerId; el.setPointerCapture(e.pointerId);
      frame._handle.focus({ preventScroll: true });
    });
    el.addEventListener('pointermove', e => {
      if (active !== e.pointerId) return;
      const r = frame.getBoundingClientRect();
      setSplit(frame, (e.clientX - r.left) / r.width * 100);
    });
    const end = e => { if (active === e.pointerId) { active = null; ui.suppressClick = true; setTimeout(() => { ui.suppressClick = false; }, 0); } };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }

  function framePoint(frame, e) {
    const r = frame.getBoundingClientRect();
    return { fx: (e.clientX - r.left) / r.width * 100, fy: (e.clientY - r.top) / r.height * 100 };
  }
  function onFrameClick(e, frame, mode) {
    if (ui.suppressClick) { ui.suppressClick = false; return; }
    if (isPanActive()) return;
    if (e.target.closest('.pin, .split-handle, .split-hit, .frame-msg')) return;
    if (locked()) return;
    const { fx, fy } = framePoint(frame, e);
    const v = mode === 'slider' ? (fx < ui.split ? (frame._leftVer || 'v1') : (frame._rightVer || 'v2')) : mode;
    if (!images[v] || images[v].status !== 'ok') return;
    const b = frame._boxes[v];
    if (fx < b.l || fx > b.l + b.w || fy < b.t || fy > b.t + b.h) return;   // 이미지 바깥 여백은 무시
    const nx = (fx - b.l) / b.w * 100, ny = (fy - b.t) / b.h * 100;
    if (ui.adjusting) {
      ui.adjusting.x = C.clampPct(nx);
      ui.adjusting.y = C.clampPct(ny);
      commitAdjust();
      return;
    }
    startDraft(v, nx, ny, false);
  }
  function onFrameKey(e, frame, mode) {
    if (e.target !== frame) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (locked()) return;
      if (ui.draft && ui.draft.placing) { ui.draft.placing = false; render(); focusKey('c-author'); return; }
      const v = mode === 'slider' ? (frame._rightVer || 'v2') : mode;
      if (!images[v] || images[v].status !== 'ok') return;
      startDraft(v, 50, 50, true);
      focusKey('frame-' + mode);
    } else if (ui.draft && ui.draft.placing && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 5 : 1;
      if (e.key === 'ArrowLeft') ui.draft.x = C.clampPct(ui.draft.x - step);
      if (e.key === 'ArrowRight') ui.draft.x = C.clampPct(ui.draft.x + step);
      if (e.key === 'ArrowUp') ui.draft.y = C.clampPct(ui.draft.y - step);
      if (e.key === 'ArrowDown') ui.draft.y = C.clampPct(ui.draft.y + step);
      render(); focusKey('frame-' + mode);
    }
  }

  function bindPin(el, frame, p, isCarry) {
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      if (isCarry || !canEditPin(p) || !frame._boxes[p.version]) {
        const sx = e.clientX, sy = e.clientY;
        let dragged = false;
        const onMove = ev => { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 5) dragged = true; };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onUp, true);
          window.removeEventListener('pointercancel', onUp, true);
          if (dragged) {
            ui.suppressClick = true;
            setTimeout(() => { ui.suppressClick = false; }, 0);
            if (!locked()) announce(isCarry ? '이전 버전 이월 핀은 해당 버전에서 이동할 수 있습니다.' : '다른 참여자가 작성한 핀은 이동할 수 없습니다.');
          }
        };
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onUp, true);
        return;
      }
      ui.drag = { id: p.id, el, frame, sx: e.clientX, sy: e.clientY, x: p.x, y: p.y, moved: false, pointerId: e.pointerId };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      const d = ui.drag;
      if (!d || d.el !== el || d.pointerId !== e.pointerId) return;
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) <= 5) return;
      const box = frame._boxes[p.version];
      if (!box) return;
      d.moved = true; el.classList.add('dragging');
      const { fx, fy } = framePoint(frame, e);
      d.x = C.clampPct((fx - box.l) / box.w * 100); d.y = C.clampPct((fy - box.t) / box.h * 100);
      el.style.left = pinFrameX(d, box) + '%'; el.style.top = pinFrameY(d, box) + '%';
    });
    el.addEventListener('pointerup', e => {
      const d = ui.drag;
      if (!d || d.el !== el) return;
      ui.drag = null;
      if (d.moved) {
        ui.suppressClick = true;
        if (Math.abs(d.x - p.x) > 1e-4 || Math.abs(d.y - p.y) > 1e-4) {
          C.movePin(state, p.id, d.x, d.y);
          ui.selected = p.id;
          if (room.id) roomMutate('movePin', { pinId: p.id, x: d.x, y: d.y }).then(() => { render(); focusKey('pin-' + p.id); });
          else { save(); render(); focusKey('pin-' + p.id); }
          announce('핀 ' + p.number + ' 위치를 옮겼습니다.');
        } else {
          el.classList.remove('dragging');
          render();
        }
      }
    });
    el.addEventListener('pointercancel', () => { if (ui.drag && ui.drag.el === el) cancelDrag(); });
    el.addEventListener('click', e => {
      e.stopPropagation();
      if (ui.suppressClick) { ui.suppressClick = false; return; }
      selectPin(p.id, 'canvas');
    });
  }
  function cancelDrag() {
    const d = ui.drag; if (!d) return;
    ui.drag = null; ui.suppressClick = d.moved;
    try { d.el.releasePointerCapture(d.pointerId); } catch (e) { /* 이미 해제됨 */ }
    render();
  }

  function renderCanvas() {
    const stage = $('#stage');
    stage.textContent = '';
    ensureComparePair();
    const lv = ui.cmpA, rv = ui.cmpB;
    const d = frameDims();
    const s = currentScale();
    const W = Math.round(d.w * s), H = Math.round(d.h * s);
    if (ui.view === 'side') {
      for (const v of [lv, rv]) stage.append(h('div', { class: 'viewer' }, h('div', { class: 'viewer-title' }, vLabel(v)), buildFrame([v], W, H, d, v)));
    } else if (ui.view === 'slider') {
      // 버전 라벨과 분할 비율은 시안을 가리지 않도록 이미지 프레임 바깥 위쪽 바에 둔다
      const frame = buildFrame([rv, lv], W, H, d, 'slider');
      stage.append(h('div', { class: 'viewer viewer-slider' },
        h('div', { class: 'compare-bar', id: 'compareBar' }, h('span', { class: 'v-label' }, vLabel(lv)), frame._ratio, h('span', { class: 'v-label' }, vLabel(rv))), frame));
    }
    else stage.append(buildFrame([ui.view], W, H, d, ui.view));
    const compare = ui.view === 'slider' || ui.view === 'side';
    const imL = images[lv] || { w: 864, h: 1152 }, imR = images[rv] || { w: 864, h: 1152 };
    const r1 = imL.w / Math.max(1, imL.h), r2 = imR.w / Math.max(1, imR.h);
    const ratioDiff = compare && Math.abs(r1 - r2) > 0.005;
    $('#ratioNote').hidden = !ratioDiff;
    if ($('#ratioSwitchSide')) $('#ratioSwitchSide').hidden = ui.view !== 'slider';
    // 배율 버튼 및 실시간 배율 표기
    const mode = effectiveScaleMode();
    $('#zoomPct').textContent = Math.round(s * 100) + '%';
    $('#zoomOut').disabled = s <= minScale() + 1e-4;
    $('#zoomIn').disabled = s >= MAX_SCALE - 1e-4;
    $('#zoomFitW').setAttribute('aria-pressed', String(mode === 'fit-width'));
    $('#zoomFit').setAttribute('aria-pressed', String(mode === 'fit-page'));
    $('#zoom100').setAttribute('aria-pressed', String(mode === 'custom' && Math.abs(s - 1) < 0.005));
    updatePanClasses();
    syncSplitHandleY();
  }

  // ---------- 선택 ----------
  function revealPinOnCanvas(id, pulse, scrollPage) {
    const el = document.querySelector('.pin[data-pin="' + id + '"]');
    if (!el) return;
    const sc = $('#canvasScroll');
    const er = el.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    if (er.left < sr.left || er.right > sr.right) sc.scrollLeft += (er.left + er.width / 2) - (sr.left + sr.width / 2);
    if (er.top < sr.top || er.bottom > sr.bottom) sc.scrollTop += (er.top + er.height / 2) - (sr.top + sr.height / 2);
    if (scrollPage) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: mqReduce.matches ? 'auto' : 'smooth' });
    if (pulse) { el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); setTimeout(() => el.classList.remove('pulse'), 1200); }
  }
  function ensureCardVisible(card) {
    if (!card) return;
    if (isMobile()) {
      const tb = $('#topbar');
      const offset = (tb ? tb.getBoundingClientRect().height : 96) + 8;
      const top = window.scrollY + card.getBoundingClientRect().top - offset;
      window.scrollTo({ top: Math.max(0, top), behavior: mqReduce.matches ? 'auto' : 'smooth' });
      return;
    }
    const pb = $('#panelBody');
    if (!pb) return;
    const pr = pb.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    if (cr.top < pr.top + 4) pb.scrollTop += cr.top - pr.top - 8;
    else if (cr.bottom > pr.bottom - 8) pb.scrollTop += cr.bottom - pr.bottom + 14;
  }
  function buildPinHash(p) {
    if (!p) return '';
    if (room.id) return '#v=' + encodeURIComponent(p.version) + '&pin=' + encodeURIComponent(p.id);
    return '#p=' + encodeURIComponent(state.project.id) + '&v=' + encodeURIComponent(p.version) + '&pin=' + encodeURIComponent(p.id);
  }
  function buildPinShareUrl(p) {
    const sp = new URLSearchParams(location.search);
    sp.delete('k');
    const q = sp.toString();
    return location.origin + location.pathname + (q ? '?' + q : '') + buildPinHash(p);
  }
  function syncPinHash(p) {
    try {
      const next = p ? (location.pathname + location.search + buildPinHash(p)) : (location.pathname + location.search);
      history.replaceState(null, '', next);
    } catch (e) {}
  }
  function parsePinHash() {
    const raw = (location.hash || '').replace(/^#/, '');
    if (!raw) return null;
    if (/^pin=[A-Za-z0-9_-]+$/.test(raw)) return { projectId: null, version: null, pinId: decodeURIComponent(raw.slice(4)) };
    const sp = new URLSearchParams(raw);
    const pinId = sp.get('pin');
    if (!pinId) return null;
    return { projectId: sp.get('p') || null, version: sp.get('v') || null, pinId };
  }
  function selectPin(id, from) {
    const p = C.findPin(state, id); if (!p) return;
    ui.selected = id;
    ui.unreadPins.delete(id);
    if (from === 'badge' && !ui.showPins) ui.showPins = true;
    if (ui.adjusting && ui.adjusting.id !== id) ui.adjusting = null;
    saveViewContext();
    syncPinHash(p);
    if (ui.view === 'slider') {
      const fr = document.querySelector('.frame[data-mode="slider"]');
      if (fr && fr._boxes[p.version]) {
        const fx = pinFrameX(p, fr._boxes[p.version]);
        if (p.version === (fr._leftVer || 'v1') && fx >= ui.split) ui.split = clamp(fx + 6, 0, 100);
        if (p.version === (fr._rightVer || 'v2') && fx < ui.split) ui.split = clamp(fx - 6, 0, 100);
      }
    }
    render();
    if (from === 'canvas') {
      if (isMobile()) setMobileTab('feedback');
      focusKey('pin-' + id);
      const card = document.getElementById('card-' + id);
      if (card) requestAnimationFrame(() => ensureCardVisible(card));
    } else {
      if (from === 'badge' && isMobile()) setMobileTab('canvas');
      focusKey((from === 'badge' ? 'badge-' : 'open-') + id);
      if (ui.showPins) revealPinOnCanvas(id, true, from === 'badge' && isMobile());
      if (from === 'card') { const card = document.getElementById('card-' + id); if (card) requestAnimationFrame(() => ensureCardVisible(card)); }
    }
  }

  // ---------- 새 핀 ----------
  function startDraft(version, x, y, placing) {
    ui.selected = null;
    ui.editComposerAuthor = false;
    ui.draft = { version, x: C.clampPct(x), y: C.clampPct(y), placing };
    ui.composerErr = {};
    if (ui.me && !ui.composer.author) { ui.composer.author = ui.me.author; ui.composer.role = ui.me.role; }
    else if (!ui.me && !ui.composer.author) { ui.composer.role = defaultRole(); }
    render();
    if (!placing) {
      const targetKey = (ui.me || (ui.composer.author && ui.composer.author.trim())) ? 'c-body' : 'c-author';
      if (isMobile()) {
        setMobileTab('feedback');
        requestAnimationFrame(() => {
          const host = $('#composerHost');
          const tb = $('#topbar');
          if (host) {
            const offset = (tb ? tb.getBoundingClientRect().height : 96) + 8;
            const yPos = window.scrollY + host.getBoundingClientRect().top - offset;
            window.scrollTo({ top: Math.max(0, yPos), behavior: 'instant' });
          }
          const inp = document.querySelector('[data-key="' + targetKey + '"]');
          if (inp) inp.focus({ preventScroll: true });
        });
      } else {
        focusKey(targetKey);
      }
    }
  }
  function cancelDraft() {
    if (!ui.draft) return;
    const mode = ui.view;
    ui.draft = null; ui.composer.body = ''; ui.composerErr = {};
    render();
    focusKey('frame-' + (mode === 'side' ? 'v2' : mode));
  }
  async function submitComposer(e) {
    e.preventDefault();
    if (ui.busy.pin || !ui.draft || locked()) return;
    const input = Object.assign({}, ui.composer, { x: ui.draft.x, y: ui.draft.y, version: ui.draft.version });
    const errors = C.validatePinInput(input);
    if (Object.keys(errors).length) {
      ui.composerErr = errors; render();
      focusKey(errors.author ? 'c-author' : 'c-body');
      return;
    }
    ui.busy.pin = true;
    if (ui.clientMode) input.role = 'client';
    let pin;
    if (room.id) {
      const m = await roomMutate('addPin', input);
      if (!m) { ui.busy.pin = false; return; }
      pin = state.pins[state.pins.length - 1];
    } else {
      pin = C.addPin(state, input).pin;
    }
    if (ui.clientMode && pin) clientOwnedPins.add(pin.id);
    if (pin && ui.unreadPins) ui.unreadPins.delete(pin.id);
    ui.me = { author: pin.author, role: pin.role };
    saveAuthor(ui.me);
    ui.composer = { author: pin.author, role: pin.role, priority: ui.composer.priority, body: '' };
    ui.draft = null; ui.composerErr = {}; ui.selected = pin.id; ui.replyOpen = null; ui.editComposerAuthor = false;
    let clearedFilter = false;
    if (ui.filter === 'resolved' || !C.filterPins([pin], ui.filter, ui.search).length) {
      clearedFilter = !!(ui.search && ui.search.trim()) || ui.filter !== 'all';
      ui.filter = 'all';
      ui.search = '';
    }
    saveViewContext();
    syncPinHash(pin);
    save(); render();
    const newCard = document.getElementById('card-' + pin.id);
    if (newCard) requestAnimationFrame(() => ensureCardVisible(newCard));
    focusKey('open-' + pin.id);
    announce('핀 ' + pin.number + eulReul(pin.number) + ' 등록했습니다.' + (clearedFilter ? ' (검색·필터를 해제해 새 핀을 표시했습니다)' : ''));
    ui.busy.pin = false;
  }
  function composerEl() {
    const d = ui.draft; if (!d || d.placing) return null;
    const err = ui.composerErr;
    const set = k => e => {
      ui.composer[k] = e.target.value;
      if (k === 'author' && ui.composerErr.author && !C.isBlank(e.target.value)) {
        delete ui.composerErr.author;
        e.target.removeAttribute('aria-invalid');
        const errEl = document.getElementById('cAuthorErr');
        if (errEl) errEl.textContent = '';
      }
    };
    const radio = (name, value, label, key, dis) => h('label', { class: 'radio' },
      h('input', { type: 'radio', name, value, checked: ui.composer[key] === value, disabled: !!dis, onchange: () => { ui.composer[key] = value; } }), label);
    const compactAuthor = !!ui.me && !ui.editComposerAuthor && !err.author;
    const form = h('form', { class: 'composer', 'aria-labelledby': 'composerTitle', novalidate: true, onsubmit: submitComposer },
      h('h3', { id: 'composerTitle' }, '새 수정 핀'),
      h('p', { class: 'meta num' }, vLabel(d.version)),
      compactAuthor
        ? h('div', { class: 'composer-id-bar' },
            h('span', null, (DEMO_LANG === 'en' ? 'Posting as ' : '작성자 ') + ui.me.author + ' · ' + C.LABEL.role[ui.clientMode ? 'client' : ui.me.role]),
            h('button', { type: 'button', class: 'lnk lnk-pill', onclick: () => { ui.editComposerAuthor = true; render(); focusKey('c-author'); } }, '변경'))
        : h('div', { class: 'cf' },
            h('label', { class: 'label', for: 'cAuthor' }, '작성자 이름'),
            h('input', {
              id: 'cAuthor', type: 'text', 'data-key': 'c-author', value: ui.composer.author, placeholder: '예: 홍길동 팀장', maxlength: '40', autocomplete: 'off', oninput: set('author'),
              onkeydown: e => { if (isChatEnter(e) && !C.isBlank(ui.composer.author)) { e.preventDefault(); focusKey('c-body'); } },
              'aria-invalid': err.author ? 'true' : null, 'aria-describedby': err.author ? 'cAuthorErr' : null
            }),
            h('p', { class: 'field-error', id: 'cAuthorErr' }, err.author || '')),
      (ui.clientMode || compactAuthor) ? null : h('fieldset', { class: 'cf' }, h('legend', { class: 'label' }, '역할'),
        h('div', { class: 'radio-row' }, radio('cRole', 'client', '클라이언트', 'role'), radio('cRole', 'designer', '디자이너', 'role'))),
      h('fieldset', { class: 'cf' }, h('legend', { class: 'label' }, '유형'),
        h('div', { class: 'radio-row' }, radio('cPri', 'required', '필수 수정', 'priority'), radio('cPri', 'suggestion', '검토 제안', 'priority'))),
      h('div', { class: 'cf' },
        h('label', { class: 'label', for: 'cBody' }, '요청 내용'),
        h('textarea', {
          id: 'cBody', rows: '3', 'data-key': 'c-body', placeholder: isMobile() ? '수정 요청 내용을 입력하세요' : '의견 입력 후 Enter로 바로 등록 (Shift+Enter 줄바꿈)', value: ui.composer.body,
          oninput: e => {
            ui.composer.body = e.target.value;
            const cnt = C.countGraphemes(ui.composer.body.trim());
            if (ui.composerErr.body && !C.isBlank(ui.composer.body) && cnt <= C.MAX_BODY_LEN) {
              delete ui.composerErr.body;
              e.target.removeAttribute('aria-invalid');
              const errEl = document.getElementById('cBodyErr');
              if (errEl) errEl.textContent = '';
            }
            const cc = document.getElementById('cBodyCount');
            if (cc) { cc.hidden = cnt < 1800; cc.classList.toggle('over', cnt > C.MAX_BODY_LEN); cc.textContent = cnt.toLocaleString() + ' / ' + C.MAX_BODY_LEN.toLocaleString() + (cnt > C.MAX_BODY_LEN ? ' (+' + (cnt - C.MAX_BODY_LEN).toLocaleString() + ')' : ''); }
          },
          onkeydown: e => { if (isChatEnter(e)) { e.preventDefault(); form.requestSubmit(); } },
          'aria-invalid': err.body ? 'true' : null, 'aria-describedby': err.body ? 'cBodyErr' : null
        }),
        (function () {
          const cnt = C.countGraphemes((ui.composer.body || '').trim());
          return h('p', { class: 'char-count' + (cnt > C.MAX_BODY_LEN ? ' over' : ''), id: 'cBodyCount', hidden: cnt < 1800 }, cnt.toLocaleString() + ' / ' + C.MAX_BODY_LEN.toLocaleString() + (cnt > C.MAX_BODY_LEN ? ' (+' + (cnt - C.MAX_BODY_LEN).toLocaleString() + ')' : ''));
        })(),
        h('p', { class: 'field-error', id: 'cBodyErr' }, err.body || '')),
      h('div', { class: 'composer-actions' },
        h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: cancelDraft }, '취소'),
        h('button', { type: 'submit', class: 'btn btn-ink btn-sm', id: 'composerSubmit', 'data-key': 'c-submit', title: 'Enter로 바로 등록' }, '등록')));
    form.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelDraft(); } });
    return form;
  }

  // ---------- 카드 ----------
  async function submitReply(e, p) {
    e.preventDefault();
    if (locked() || ui.busy['reply-' + p.id]) return;
    const author = ui.me ? ui.me.author : (ui.replyMe.author || '');
    const role = ui.clientMode ? 'client' : (ui.me ? ui.me.role : (ui.replyMe.role || defaultRole()));
    const bodyText = ui.replyDraft[p.id] || '';
    const errors = {};
    if (C.isBlank(author)) errors.author = C.MSG.replyAuthorEmpty;
    if (C.isBlank(bodyText)) errors.body = C.MSG.replyEmpty;
    else if (C.countGraphemes(bodyText.trim()) > C.MAX_BODY_LEN) errors.body = C.MSG.bodyTooLong;
    if (Object.keys(errors).length) {
      ui.replyErr[p.id] = errors; render();
      focusKey(errors.author && !ui.me ? 'r-author-' + p.id : 'reply-' + p.id);
      return;
    }
    ui.busy['reply-' + p.id] = true;
    ui.me = { author: author.trim(), role };
    saveAuthor(ui.me);
    if (room.id) {
      const m = await roomMutate('addReply', { pinId: p.id, author, role, body: bodyText });
      if (!m) { ui.busy['reply-' + p.id] = false; return; }
    } else {
      const rRes = C.addReply(state, p.id, { author, role, body: bodyText });
      if (ui.clientMode && rRes && rRes.reply && rRes.reply.id) clientOwnedReplies.add(rRes.reply.id);
    }
    if (ui.unreadPins) ui.unreadPins.delete(p.id);
    ui.replyDraft[p.id] = ''; ui.replyErr[p.id] = {};
    save(); render(); focusKey('reply-' + p.id);
    announce('답글을 등록했습니다.');
    setTimeout(() => { ui.busy['reply-' + p.id] = false; }, 400);
  }
  async function toggleStatus(p) {
    if (!canEditPin(p)) return;
    const to = p.status === 'resolved' ? 'open' : 'resolved';
    const before = listOrder();
    if (room.id) {
      const m = await roomMutate('setStatus', { pinId: p.id, status: to });
      if (!m) return;
    } else {
      C.setStatus(state, p.id, to);
      save();
    }
    const after = listOrder();
    let focusTarget = 'toggle-' + p.id;
    if (!after.includes(p.id)) {
      const i = before.indexOf(p.id);
      const next = before.slice(i + 1).find(id => after.includes(id)) || before.slice(0, i).reverse().find(id => after.includes(id));
      if (ui.selected === p.id) ui.selected = next || null;
      focusTarget = next ? 'open-' + next : 'filter-' + ui.filter;
    }
    render(); focusKey(focusTarget);
    announce(to === 'resolved' ? '반영 완료로 표시했습니다.' : '핀을 다시 열었습니다.');
  }
  function askDelete(p, opener) {
    if (!canEditPin(p)) return;
    openConfirm({
      title: '핀 ' + p.number + ' 삭제', desc: '이 핀의 요청과 답글이 함께 삭제됩니다.', ok: '삭제', opener,
      onOk: () => {
        const before = listOrder(); const i = before.indexOf(p.id);
        const snapPin = C.clone(p);
        const origIdx = state.pins.findIndex(x => x.id === p.id);
        const finish = () => {
          if (ui.selected === p.id) { ui.selected = null; syncPinHash(null); }
          render();
          const next = before[i + 1] || before[i - 1];
          focusKey(next ? 'open-' + next : 'filter-' + ui.filter);
          announce('핀 ' + p.number + ' 삭제를 완료했습니다.', false, () => {
            if (room.id) {
              roomMutate('restorePin', { pin: snapPin, index: origIdx }).then(m => {
                if (m) { ui.selected = snapPin.id; render(); announce('핀 ' + snapPin.number + eulReul(snapPin.number) + ' 복구했습니다.'); }
              });
            } else if (C.restorePin(state, snapPin, origIdx)) {
              ui.selected = snapPin.id;
              save(); render();
              announce('핀 ' + snapPin.number + eulReul(snapPin.number) + ' 복구했습니다.');
            }
          });
        };
        if (room.id) roomMutate('deletePin', { pinId: p.id }).then(m => { if (m) finish(); });
        else { C.deletePin(state, p.id); save(); finish(); }
        return false; // 초점은 위에서 지정
      }
    });
  }
  function listOrder() { return C.filterPins(C.sortPinsBy(scopedPins(), ui.sort), ui.filter, ui.search).map(p => p.id); }
  function startEditPin(p) {
    if (!canEditPin(p)) return;
    if (ui.editingPin && ui.editingPin.id !== p.id) {
      ui.editDrafts[ui.editingPin.id] = { body: ui.editingPin.body, priority: ui.editingPin.priority };
    }
    const saved = ui.editDrafts[p.id];
    ui.selected = p.id;
    ui.editingPin = {
      id: p.id, body: saved ? saved.body : p.body, priority: saved ? saved.priority : p.priority,
      baseBody: p.body, basePriority: p.priority, baseRev: p.rev || 0, conflict: null, err: ''
    };
    render();
    focusKey('edit-body-' + p.id);
  }
  async function submitEditPin(e, p, mode) {
    if (e) e.preventDefault();
    if (!canEditPin(p) || !ui.editingPin || ui.editingPin.id !== p.id) return;
    const isOverwrite = mode === 'overwrite';
    if (ui.editingPin.conflict && !isOverwrite) {
      focusKey('edit-conflict-load-' + p.id);
      return;
    }
    if (C.isBlank(ui.editingPin.body)) {
      ui.editingPin.err = C.MSG.bodyEmpty; render(); focusKey('edit-body-' + p.id); return;
    }
    if (C.countGraphemes(ui.editingPin.body.trim()) > C.MAX_BODY_LEN) {
      ui.editingPin.err = C.MSG.bodyTooLong; render(); focusKey('edit-body-' + p.id); return;
    }
    const c = ui.editingPin.conflict;
    const payload = {
      pinId: p.id, body: ui.editingPin.body, priority: ui.editingPin.priority,
      baseBody: (isOverwrite && c) ? c.latestBody : ui.editingPin.baseBody,
      basePriority: (isOverwrite && c) ? c.latestPriority : ui.editingPin.basePriority,
      baseRev: (isOverwrite && c) ? c.latestRev : ui.editingPin.baseRev,
      force: false
    };
    if (room.id) {
      const m = await roomMutate('updatePin', payload);
      if (!m) return;
      if (m.conflict === 'CONFLICT_PIN_EDIT' && m.body && m.body.pin) {
        const latest = m.body.pin;
        ui.editingPin.conflict = { latestBody: latest.body, latestPriority: latest.priority, latestRev: latest.rev || 0 };
        ui.editingPin.err = '';
        render();
        focusKey('edit-conflict-load-' + p.id);
        return;
      }
      if (m.conflict === 'CONFLICT_PIN_DELETED') {
        ui.deletedDraft = { pinId: p.id, number: p.number, body: ui.editingPin.body };
        saveDeletedDraft(ui.deletedDraft);
        delete ui.editDrafts[p.id];
        ui.editingPin = null;
        render();
        focusKey('deleted-draft-copy');
        return;
      }
    } else {
      C.updatePin(state, p.id, payload);
      save();
    }
    delete ui.editDrafts[p.id];
    ui.editingPin = null;
    render();
    focusKey('open-' + p.id);
    announce('핀 ' + p.number + ' 내용을 수정했습니다.');
  }
  function startEditReply(p, r) {
    if (!canEditReply(r)) return;
    ui.selected = p.id;
    ui.editingReply = { pinId: p.id, replyId: r.id, body: r.body, err: '' };
    render();
    focusKey('edit-reply-' + r.id);
  }
  async function submitEditReply(e, p, r) {
    e.preventDefault();
    if (!canEditReply(r) || !ui.editingReply || ui.editingReply.replyId !== r.id) return;
    if (C.isBlank(ui.editingReply.body)) {
      ui.editingReply.err = C.MSG.replyEmpty; render(); focusKey('edit-reply-' + r.id); return;
    }
    if (C.countGraphemes(ui.editingReply.body.trim()) > C.MAX_BODY_LEN) {
      ui.editingReply.err = C.MSG.bodyTooLong; render(); focusKey('edit-reply-' + r.id); return;
    }
    if (room.id) {
      const m = await roomMutate('updateReply', { pinId: p.id, replyId: r.id, body: ui.editingReply.body });
      if (!m) return;
    } else {
      C.updateReply(state, p.id, r.id, ui.editingReply.body);
      save();
    }
    ui.editingReply = null;
    render();
    focusKey('open-' + p.id);
    announce('답글을 수정했습니다.');
  }
  function askDeleteReply(p, r, opener) {
    if (!canEditReply(r)) return;
    openConfirm({
      title: '답글 삭제', desc: '이 답글을 삭제할까요?', ok: '삭제', opener,
      onOk: () => {
        const finish = () => {
          if (ui.editingReply && ui.editingReply.replyId === r.id) ui.editingReply = null;
          render();
          focusKey('open-' + p.id);
          announce('답글을 삭제했습니다.');
        };
        if (room.id) roomMutate('deleteReply', { pinId: p.id, replyId: r.id }).then(m => { if (m) finish(); });
        else { C.deleteReply(state, p.id, r.id); save(); finish(); }
        return false;
      }
    });
  }

  function startAdjust(p) {
    if (!canEditPin(p)) return;
    if (ui.adjusting && ui.adjusting.id === p.id) { commitAdjust(); return; }
    ui.adjusting = { id: p.id, x: p.x, y: p.y };
    if (isMobile()) {
      setMobileTab('canvas');
      render();
      revealPinOnCanvas(p.id, true, false);
      return;
    }
    render(); focusKey('adjust-' + p.id);
  }
  function commitAdjust() {
    const a = ui.adjusting; if (!a) return;
    const p = C.findPin(state, a.id);
    ui.adjusting = null;
    if (room.id) {
      roomMutate('movePin', { pinId: a.id, x: a.x, y: a.y }).then(m => {
        if (m) { render(); focusKey('adjust-' + a.id); if (p) announce('핀 ' + p.number + ' 위치를 옮겼습니다.'); }
      });
      return;
    }
    const moved = C.movePin(state, a.id, a.x, a.y);
    save(); render(); focusKey('adjust-' + a.id);
    if (moved) announce('핀 ' + moved.number + ' 위치를 옮겼습니다.');
  }
  function adjustKey(e, p) {
    const a = ui.adjusting;
    if (!a || a.id !== p.id) return;
    const step = e.shiftKey ? 5 : 1;
    const map = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (map[e.key]) {
      e.preventDefault();
      a.x = C.clampPct(a.x + map[e.key][0]); a.y = C.clampPct(a.y + map[e.key][1]);
      renderCanvas(); renderPanel(); focusKey('adjust-' + p.id);
    } else if (e.key === 'Enter') { e.preventDefault(); commitAdjust(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ui.adjusting = null; render(); focusKey('adjust-' + p.id); }
  }

  function cardEl(p) {
    const open = ui.selected === p.id;
    const cls = pinCls(p);
    const ro = locked();
    const editable = canEditPin(p);
    const compare = ui.view === 'slider' || ui.view === 'side' || (ui.view === 'v2' && ui.showPrevOpen && p.version === 'v1');
    const adj = ui.adjusting && ui.adjusting.id === p.id ? ui.adjusting : null;
    const isUnread = ui.unreadPins && ui.unreadPins.has(p.id);
    const isLongBody = (p.body || '').length > 360 || (p.body || '').split('\n').length > 7;
    const bodyExpanded = ui.expandedBodies && ui.expandedBodies.has(p.id);
    const li = h('li', { class: 'card' + (open ? ' open' : '') + (isUnread ? ' is-unread' : ''), id: 'card-' + p.id, 'data-pin': p.id },
      h('div', { class: 'card-top' },
        h('button', { type: 'button', class: 'badge ' + cls, 'data-key': 'badge-' + p.id, 'aria-label': '핀 ' + p.number + ' 시안에서 보기', onclick: () => selectPin(p.id, 'badge') }, String(p.number)),
        h('div', { style: { minWidth: '0' } },
          h('button', { type: 'button', class: 'card-open', 'data-key': 'open-' + p.id, 'aria-expanded': String(open), 'aria-controls': 'thread-' + p.id, onclick: () => selectPin(p.id, 'card') },
            h('span', { class: 'who' }, p.author, h('span', { class: 'role' }, C.LABEL.role[p.role]), p.editedAtKst ? h('span', { class: 'edited-tag' }, '(수정됨)') : null, isUnread ? h('span', { class: 'new-chip' }, '새 글') : null),
            h('span', { class: 'body' + (isLongBody && !bodyExpanded ? ' is-clamped' : ''), style: { display: isLongBody && !bodyExpanded ? '-webkit-box' : 'block' } }, ...renderLinkified(p.body))),
          isLongBody ? h('button', {
            type: 'button', class: 'clamp-btn',
            onclick: e => { e.stopPropagation(); if (bodyExpanded) ui.expandedBodies.delete(p.id); else ui.expandedBodies.add(p.id); renderPanel(); }
          }, bodyExpanded ? '접기' : '더 보기') : null),
        h('span', { class: 'card-time num' }, adj ? C.fmtXY(adj) : fmtShortTime(p.createdAtKst, p.createdAtIso))),
      h('div', { class: 'card-foot' },
        h('span', { class: 'chip ' + cls }, p.status === 'resolved' ? '반영 완료' : C.LABEL.priority[p.priority]),
        compare ? h('span', { class: 'chip-sub num' }, C.LABEL.version[p.version]) : null,
        h('span', { class: 'card-actions' },
          h('span', { class: 'chip-sub num lnk-like' }, '답글 ' + p.replies.length),
          open ? h('button', {
            type: 'button', class: 'lnk', 'data-key': 'copy-link-' + p.id, 'aria-label': '핀 ' + p.number + ' 링크 복사',
            onclick: () => copyText(buildPinShareUrl(p)).then(() => announce('핀 #' + p.number + ' 링크를 복사했습니다.'))
          }, '링크') : null,
          editable ? h('button', { type: 'button', class: 'lnk', 'data-key': 'edit-' + p.id, 'aria-label': '핀 ' + p.number + ' 수정', onclick: () => startEditPin(p) }, '수정') : null,
          editable ? h('button', { type: 'button', class: 'lnk', 'data-key': 'toggle-' + p.id, 'aria-label': '핀 ' + p.number + (p.status === 'resolved' ? ' 다시 열기' : ' 반영 완료'), onclick: () => toggleStatus(p) }, p.status === 'resolved' ? '다시 열기' : '반영 완료') : null,
          editable ? h('button', { type: 'button', class: 'ico-del', 'data-key': 'del-' + p.id, 'aria-label': '핀 ' + p.number + ' 삭제', title: '핀 삭제', onclick: e => askDelete(p, e.currentTarget) }) : null,
          ro ? h('span', { class: 'lock-chip' }, '잠금됨') : null)));
    if (open) {
      const thread = h('div', { class: 'thread', id: 'thread-' + p.id });
      const ep = editable && ui.editingPin && ui.editingPin.id === p.id ? ui.editingPin : null;
      if (ep) {
        const ef = h('form', { class: 'edit-pin-form', novalidate: true, onsubmit: e => submitEditPin(e, p, false) },
          ep.conflict ? h('div', { class: 'conflict-box', role: 'alert' },
            h('strong', null, '다른 참여자가 먼저 이 핀을 수정했습니다. 아래에서 처리 방식을 선택해 주세요.'),
            h('div', null, '최신 저장 내용:'),
            h('div', { class: 'conflict-preview' }, ep.conflict.latestBody),
            h('div', { class: 'composer-actions' },
              h('button', { type: 'button', class: 'btn btn-outline btn-sm', 'data-key': 'edit-conflict-load-' + p.id, onclick: () => { ep.body = ep.conflict.latestBody; ep.priority = ep.conflict.latestPriority; ep.baseBody = ep.conflict.latestBody; ep.basePriority = ep.conflict.latestPriority; ep.baseRev = ep.conflict.latestRev; ep.conflict = null; ui.editDrafts[p.id] = { body: ep.body, priority: ep.priority }; render(); focusKey('edit-body-' + p.id); } }, '최신 내용 불러오기'),
              h('button', { type: 'button', class: 'btn btn-ink btn-sm', 'data-key': 'edit-conflict-overwrite-' + p.id, onclick: () => submitEditPin(null, p, 'overwrite') }, '내 초안으로 덮어쓰기'))) : null,
          h('div', { class: 'radio-row' },
            h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'epPri-' + p.id, value: 'required', checked: ep.priority === 'required', onchange: () => { ep.priority = 'required'; ui.editDrafts[p.id] = { body: ep.body, priority: ep.priority }; } }), '필수 수정'),
            h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'epPri-' + p.id, value: 'suggestion', checked: ep.priority === 'suggestion', onchange: () => { ep.priority = 'suggestion'; ui.editDrafts[p.id] = { body: ep.body, priority: ep.priority }; } }), '검토 제안')),
          h('textarea', {
            rows: '3', 'data-key': 'edit-body-' + p.id, value: ep.body,
            oninput: e => {
              ep.body = e.target.value; ui.editDrafts[p.id] = { body: ep.body, priority: ep.priority };
              const cnt = C.countGraphemes(ep.body.trim());
              if (ep.err && !C.isBlank(ep.body) && cnt <= C.MAX_BODY_LEN) {
                ep.err = '';
                e.target.removeAttribute('aria-invalid');
                const errEl = e.target.parentElement && e.target.parentElement.querySelector('.field-error');
                if (errEl) errEl.textContent = '';
              }
              const cc = document.getElementById('epCount-' + p.id);
              if (cc) { cc.hidden = cnt < 1800; cc.classList.toggle('over', cnt > C.MAX_BODY_LEN); cc.textContent = cnt.toLocaleString() + ' / ' + C.MAX_BODY_LEN.toLocaleString() + (cnt > C.MAX_BODY_LEN ? ' (+' + (cnt - C.MAX_BODY_LEN).toLocaleString() + ')' : ''); }
            },
            onkeydown: e => {
              if (isChatEnter(e)) { e.preventDefault(); if (!ep.conflict) ef.requestSubmit(); }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); delete ui.editDrafts[p.id]; ui.editingPin = null; render(); focusKey('edit-' + p.id); }
            },
            'aria-label': '핀 ' + p.number + ' 요청 내용 수정', 'aria-invalid': ep.err ? 'true' : null
          }),
          (function () {
            const cnt = C.countGraphemes((ep.body || '').trim());
            return h('p', { class: 'char-count' + (cnt > C.MAX_BODY_LEN ? ' over' : ''), id: 'epCount-' + p.id, hidden: cnt < 1800 }, cnt.toLocaleString() + ' / ' + C.MAX_BODY_LEN.toLocaleString() + (cnt > C.MAX_BODY_LEN ? ' (+' + (cnt - C.MAX_BODY_LEN).toLocaleString() + ')' : ''));
          })(),
          h('p', { class: 'field-error' }, ep.err || ''),
          h('div', { class: 'composer-actions' },
            h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: () => { delete ui.editDrafts[p.id]; ui.editingPin = null; render(); focusKey('edit-' + p.id); } }, '취소'),
            h('button', { type: 'submit', class: 'btn btn-ink btn-sm', 'data-key': 'edit-save-' + p.id, disabled: !!ep.conflict }, '저장')));
        thread.append(ef);
      }
      for (const r of p.replies) {
        const repEditable = canEditReply(r);
        const er = repEditable && ui.editingReply && ui.editingReply.pinId === p.id && ui.editingReply.replyId === r.id ? ui.editingReply : null;
        let repBodyEl;
        if (er) {
          const rf = h('form', { class: 'edit-reply-form', novalidate: true, onsubmit: e => submitEditReply(e, p, r) },
            h('textarea', {
              rows: '2', 'data-key': 'edit-reply-' + r.id, value: er.body,
              oninput: e => {
                er.body = e.target.value;
                if (er.err && !C.isBlank(er.body) && C.countGraphemes(er.body.trim()) <= C.MAX_BODY_LEN) {
                  er.err = '';
                  e.target.removeAttribute('aria-invalid');
                  const errEl = e.target.parentElement && e.target.parentElement.querySelector('.field-error');
                  if (errEl) errEl.textContent = '';
                }
              },
              onkeydown: e => {
                if (isChatEnter(e)) { e.preventDefault(); rf.requestSubmit(); }
                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ui.editingReply = null; render(); focusKey('open-' + p.id); }
              },
              'aria-label': '답글 수정', 'aria-invalid': er.err ? 'true' : null
            }),
            h('p', { class: 'field-error' }, er.err || ''),
            h('div', { class: 'composer-actions' },
              h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: () => { ui.editingReply = null; render(); focusKey('open-' + p.id); } }, '취소'),
              h('button', { type: 'submit', class: 'btn btn-ink btn-sm', 'data-key': 'edit-reply-save-' + r.id }, '저장')));
          repBodyEl = rf;
        } else {
          repBodyEl = h('div', { class: 'body' }, ...renderLinkified(r.body));
        }
        thread.append(h('div', { class: 'reply', 'data-reply': r.id || null },
          h('div', { class: 'reply-head' },
            h('div', { class: 'who' }, r.author, h('span', { class: 'role' }, C.LABEL.role[r.role]), r.editedAtKst ? h('span', { class: 'edited-tag' }, '(수정됨)') : null, h('span', { class: 'time num' }, fmtTime(r.createdAtKst, r.createdAtIso, false, true))),
            repEditable && !er ? h('span', { class: 'reply-actions' },
              h('button', { type: 'button', class: 'lnk', 'data-key': 'edit-rep-' + r.id, onclick: () => startEditReply(p, r) }, '수정'),
              h('button', { type: 'button', class: 'lnk', 'data-key': 'del-rep-' + r.id, onclick: e => askDeleteReply(p, r, e.currentTarget) }, '삭제')) : null),
          repBodyEl));
      }
      if (!ro) {
        const showReplyForm = p.replies.length > 0 || ui.replyOpen === p.id || !!(ui.replyDraft[p.id] && ui.replyDraft[p.id].trim());
        if (showReplyForm) {
          const err = ui.replyErr[p.id] || {};
          const form = h('form', { class: 'reply-form', novalidate: true, onsubmit: e => submitReply(e, p) });
          if (!ui.me) {
            const curRole = ui.clientMode ? 'client' : (ui.replyMe.role || defaultRole());
            form.append(h('div', { class: 'reply-row' },
              h('input', {
                type: 'text', 'data-key': 'r-author-' + p.id, id: 'rAuthor-' + p.id, placeholder: '답글 작성자', 'aria-label': '답글 작성자', maxlength: '40', value: ui.replyMe.author || '',
                oninput: e => {
                  ui.replyMe.author = e.target.value;
                  if (ui.replyErr[p.id] && ui.replyErr[p.id].author && !C.isBlank(e.target.value)) {
                    delete ui.replyErr[p.id].author;
                    e.target.removeAttribute('aria-invalid');
                    const errEl = document.getElementById('rAuthorErr-' + p.id);
                    if (errEl) errEl.textContent = '';
                  }
                },
                'aria-invalid': err.author ? 'true' : null, 'aria-describedby': err.author ? 'rAuthorErr-' + p.id : null
              }),
              ui.clientMode ? null : h('select', { 'aria-label': '역할', class: 'role-select', onchange: e => { ui.replyMe.role = e.target.value; } },
                h('option', { value: 'designer', selected: curRole === 'designer' }, '디자이너'),
                h('option', { value: 'client', selected: curRole === 'client' }, '클라이언트'))),
              h('p', { class: 'field-error', id: 'rAuthorErr-' + p.id }, err.author || ''));
          } else {
            form.append(h('p', { class: 'chip-sub' }, '작성자 ' + ui.me.author + ' · ' + C.LABEL.role[ui.clientMode ? 'client' : ui.me.role] + ' ',
              h('button', { type: 'button', class: 'lnk lnk-pill', onclick: () => { ui.replyMe = { author: ui.me.author, role: ui.me.role }; ui.me = null; saveAuthor(null); render(); focusKey('r-author-' + p.id); } }, '작성자 변경')));
          }
          form.append(h('div', { class: 'reply-row' },
            h('textarea', {
              rows: '1', 'data-key': 'reply-' + p.id, placeholder: isMobile() ? '답글을 남기세요' : '답글 입력 후 Enter로 바로 등록 (Shift+Enter 줄바꿈)', 'aria-label': '핀 ' + p.number + ' 답글 내용',
              value: ui.replyDraft[p.id] || '',
              oninput: e => {
                ui.replyDraft[p.id] = e.target.value;
                if (ui.replyErr[p.id] && ui.replyErr[p.id].body && !C.isBlank(e.target.value) && C.countGraphemes(e.target.value.trim()) <= C.MAX_BODY_LEN) {
                  delete ui.replyErr[p.id].body;
                  e.target.removeAttribute('aria-invalid');
                  const errEl = document.getElementById('rErr-' + p.id);
                  if (errEl) errEl.textContent = '';
                }
              },
              onkeydown: e => { if (isChatEnter(e)) { e.preventDefault(); form.requestSubmit(); } },
              'aria-invalid': err.body ? 'true' : null, 'aria-describedby': err.body ? 'rErr-' + p.id : null
            }),
            h('button', { type: 'submit', class: 'btn btn-outline btn-sm', 'data-key': 'reply-submit-' + p.id }, '답글 등록')),
            h('p', { class: 'field-error', id: 'rErr-' + p.id }, err.body || ''));
          thread.append(form);
          if (editable) {
            const adjBtn = h('button', { type: 'button', class: 'lnk adjust', 'data-key': 'adjust-' + p.id, onclick: () => startAdjust(p), 'aria-describedby': 'adjHelp-' + p.id }, adj ? (isMobile() ? '위치 조정 중' : '위치 조정 중 · Enter 저장') : '핀 위치 조정');
            adjBtn.addEventListener('keydown', e => adjustKey(e, p));
            thread.append(h('div', null, adjBtn, h('span', { class: 'chip-sub', id: 'adjHelp-' + p.id }, adj ? (isMobile() ? ' 시안에서 이동할 위치를 탭하세요' : ' 클릭 또는 화살표 1%p, Shift+화살표 5%p · Esc 취소') : '')));
          }
        } else {
          const inlineBar = h('div', { class: 'thread-inline-bar' },
            h('button', { type: 'button', class: 'lnk lnk-pill', 'data-key': 'open-reply-' + p.id, onclick: () => { ui.replyOpen = p.id; render(); focusKey(ui.me ? 'reply-' + p.id : 'r-author-' + p.id); } }, '답글 달기'));
          if (editable) {
            const adjBtn = h('button', { type: 'button', class: 'lnk', 'data-key': 'adjust-' + p.id, onclick: () => startAdjust(p), 'aria-describedby': 'adjHelp-' + p.id }, adj ? (isMobile() ? '위치 조정 중' : '위치 조정 중 · Enter 저장') : '핀 위치 조정');
            adjBtn.addEventListener('keydown', e => adjustKey(e, p));
            inlineBar.append(adjBtn, h('span', { class: 'chip-sub', id: 'adjHelp-' + p.id }, adj ? (isMobile() ? ' 시안에서 이동할 위치를 탭하세요' : ' 클릭 또는 화살표 1%p, Shift+화살표 5%p · Esc 취소') : ''));
          }
          thread.append(inlineBar);
        }
      }
      li.append(thread);
    }
    return li;
  }

  function renderPanel() {
    const scope = scopedPins();
    const c = C.counts(scope);
    $('#cTotal').textContent = c.total; $('#cReq').textContent = c.openRequired; $('#cSug').textContent = c.openSuggestion; $('#cRes').textContent = c.resolved;
    if ($('#mTabCount')) $('#mTabCount').textContent = c.total;
    const prevOpen = C.isVersionId(ui.view) ? C.openPinsBeforeVersion(state.pins, ui.view, state) : [];
    $('#prevOpenBar').hidden = prevOpen.length === 0;
    $('#showPrevOpen').checked = !!ui.showPrevOpen;
    if (prevOpen.length) {
      $('#prevOpenText').textContent = '이전 버전 미해결 핀 ' + prevOpen.length + '건 함께 보기';
    }
    for (const b of $$('#summary .kpi-btn')) {
      b.setAttribute('aria-pressed', String(b.dataset.kpi === ui.filter));
    }
    for (const b of $$('#filterGroup .ft')) {
      const on = b.dataset.filter === ui.filter || (b.dataset.filter === 'open' && (ui.filter === 'required' || ui.filter === 'suggestion'));
      b.setAttribute('aria-pressed', String(on)); b.tabIndex = on ? 0 : -1; b.dataset.key = 'filter-' + b.dataset.filter;
    }
    if ($('#pinSearch').value !== ui.search) $('#pinSearch').value = ui.search;
    if ($('#pinSort') && $('#pinSort').value !== ui.sort) $('#pinSort').value = ui.sort;
    $('#pinSearchClear').hidden = !ui.search;
    const ch = $('#composerHost'); ch.textContent = '';
    if (ui.deletedDraft) {
      const restoredPin = ui.deletedDraft.pinId ? C.findPin(state, ui.deletedDraft.pinId) : null;
      ch.append(h('div', { class: 'deleted-draft-box', role: 'alert' },
        h('strong', null, '다른 참여자가 편집 중이던 핀을 삭제했습니다. 작성하던 초안을 복사해 보존할 수 있습니다.'),
        h('div', { class: 'conflict-preview' }, ui.deletedDraft.body),
        h('div', { class: 'composer-actions' },
          restoredPin && canEditPin(restoredPin) ? h('button', {
            type: 'button', class: 'btn btn-outline btn-sm', 'data-key': 'deleted-draft-restore',
            onclick: () => {
              const savedText = ui.deletedDraft.body;
              ui.editDrafts[restoredPin.id] = { body: savedText, priority: restoredPin.priority };
              ui.deletedDraft = null;
              saveDeletedDraft(null);
              if (C.isVersionId(ui.view) && ui.view !== restoredPin.version) ui.view = restoredPin.version;
              startEditPin(restoredPin);
              announce('작성 중이던 초안을 복구된 핀 편집창에 불러왔습니다.');
            }
          }, '복구된 핀에 초안 불러오기') : null,
          h('button', { type: 'button', class: 'btn btn-outline btn-sm', 'data-key': 'deleted-draft-copy', onclick: () => copyText(ui.deletedDraft.body).then(() => announce('작성 중이던 초안을 복사했습니다.')) }, '초안 복사'),
          h('button', { type: 'button', class: 'btn btn-ink btn-sm', onclick: () => { ui.deletedDraft = null; saveDeletedDraft(null); renderPanel(); } }, '닫기'))));
    }
    const comp = composerEl(); if (comp) ch.append(comp);
    const list = $('#pinList'); list.textContent = '';
    const items = C.filterPins(C.sortPinsBy(scope, ui.sort), ui.filter, ui.search);
    for (const p of items) list.append(cardEl(p));
    const empty = $('#emptyState'); empty.textContent = '';
    if (!items.length) {
      empty.hidden = false;
      if (!scope.length) {
        empty.append(h('p', null, '등록된 피드백이 없습니다.'));
        const curHasImg = C.isVersionId(ui.view) ? (images[ui.view] && images[ui.view].status === 'ok') : hasAnyValidImage();
        if (!locked()) empty.append(h('p', null, !curHasImg ? '먼저 시안을 올리면 핀 피드백을 남길 수 있습니다.' : (isMobile() ? '시안을 탭해 첫 핀을 남기세요.' : '시안을 클릭해 첫 핀을 남기세요.')));
      } else {
        const msg = ui.search.trim()
          ? '"' + ui.search.trim() + '"에 일치하는 피드백이 없습니다.'
          : ui.filter === 'required' ? '미해결 필수 수정이 없습니다.'
            : ui.filter === 'suggestion' ? '미해결 검토 제안이 없습니다.'
              : ui.filter === 'open' ? '미해결 피드백이 없습니다.' : '반영 완료된 피드백이 없습니다.';
        empty.append(h('p', null, msg),
          h('button', { type: 'button', class: 'btn btn-outline btn-sm', 'data-key': 'show-all', onclick: () => { ui.filter = 'all'; ui.search = ''; render(); focusKey('filter-all'); } }, '전체 보기'));
      }
    } else empty.hidden = true;
    renderSave();
  }

  // ---------- 헤더·도구 ----------
  function renderHeader() {
    const lk = locked();
    const a = state.approval;
    $('#headerProject').textContent = state.project.name;
    $('#headerProject').title = state.project.name;
    $('#metaProject').textContent = state.project.name;
    const allSample = state.project.isSynthetic && versionIsSample('v1') && versionIsSample('v2');
    $('#sampleTag').hidden = !allSample;
    const keys = allVersions();
    ensureComparePair();
    const multi = keys.length >= 3;
    const vg = $('#versionGroup');
    vg.classList.toggle('multi-ver', multi);
    const vSel = $('#versionSelect');
    vSel.hidden = !multi;
    if (multi) {
      vSel.textContent = '';
      for (const k of keys) vSel.append(h('option', { value: k, selected: (C.isVersionId(ui.view) ? ui.view : ui.cmpB) === k }, vLabel(k)));
      vSel.classList.toggle('active', C.isVersionId(ui.view));
    }
    const v1Seg = $('#versionGroup .seg[data-view="v1"]');
    const v2Seg = $('#versionGroup .seg[data-view="v2"]');
    if (v1Seg) { v1Seg.hidden = multi; v1Seg.textContent = vLabel('v1'); }
    if (v2Seg) { v2Seg.hidden = multi; v2Seg.textContent = vLabel('v2'); }
    for (const b of $$('#versionGroup .seg')) {
      const on = b.dataset.view === ui.view;
      b.setAttribute('aria-pressed', String(on)); b.tabIndex = on ? 0 : -1; b.dataset.key = 'seg-' + b.dataset.view;
    }
    const isCmp = ui.view === 'slider' || ui.view === 'side';
    const pairBar = $('#comparePairBar');
    pairBar.hidden = !(multi && isCmp);
    if (multi && isCmp) {
      const fill = (sel, cur) => {
        sel.textContent = '';
        for (const k of keys) sel.append(h('option', { value: k, selected: k === cur }, vLabel(k)));
      };
      fill($('#cmpLeft'), ui.cmpA);
      fill($('#cmpRight'), ui.cmpB);
    }
    const canApprove = allVersions().some(v => images[v] && images[v].status === 'ok' && (state.project.isSynthetic || state.versions[v].source !== 'sample'));
    $('#approveBtn').hidden = lk;
    $('#approveBtn').disabled = !canApprove;
    $('#approveBtn').title = canApprove ? '' : '먼저 시안을 올려야 승인할 수 있습니다.';
    $('#printBtn').hidden = !lk;
    if (lk) $('#printBtn').textContent = isMobile() ? (C.LABEL.version[a.version] + ' 승인서 PDF') : '승인서 인쇄/PDF';
    $('#approvedBadge').hidden = !lk;
    $('#approvedBadge').textContent = lk ? '최종 승인 완료 (' + vLabel(a.version) + ')' : '';
    $('#unlockBtn').hidden = !lk;
    $('#lockNote').hidden = !lk;
    if (lk) $('#lockNote').textContent = '최종 승인 완료 (' + vLabel(a.version) + ') · 잠긴 문서입니다. 열람과 내보내기만 가능합니다.';
    if ($('#mobileAdjustBar')) {
      const showMobAdj = isMobile() && !!ui.adjusting;
      $('#mobileAdjustBar').hidden = !showMobAdj;
      if (showMobAdj) {
        const adjPin = C.findPin(state, ui.adjusting.id);
        $('#mobileAdjustText').textContent = '핀 #' + (adjPin ? adjPin.number : '') + ' 이동할 위치를 시안에서 탭하세요.';
      }
    }
    placeHeader();
    $('#uploadBtn').disabled = lk;
    $('#resetBtn').disabled = lk;
    $('#lockedReason').textContent = lk ? '승인 완료 상태에서는 시안을 교체할 수 없습니다. 승인 잠금을 해제해 주세요.' : '';
    const metaFor = v => {
      if (!images[v] || images[v].status === 'empty') return '시안 미등록';
      if (ui.clientMode) return vLabel(v);
      return (versionIsSample(v) ? (state.project.isSynthetic ? '가상 예시 시안' : '예시 시안') : '내 시안') + ' · ' + images[v].w + ' × ' + images[v].h + ' px';
    };
    let info;
    if (C.isVersionId(ui.view)) {
      const m = metaFor(ui.view);
      info = m === '시안 미등록' ? (vLabel(ui.view) + ' · ' + m) : m;
    } else if (ui.clientMode) info = vLabel(ui.cmpA) + ' / ' + vLabel(ui.cmpB);
    else {
      const mA = metaFor(ui.cmpA), mB = metaFor(ui.cmpB);
      info = (mA === mB && mA !== '시안 미등록') ? mB : (vLabel(ui.cmpA) + ' · ' + mA + ' / ' + vLabel(ui.cmpB) + ' · ' + mB);
    }
    $('#metaInfo').textContent = info;
    $('#metaHint').textContent = lk ? '최종 승인 완료 (' + vLabel(a.version) + ') · 읽기 전용'
      : ((allSample && !ui.clientMode) ? '가상 예시 시안 · ' : '') + '시안을 탭해 수정 핀을 남기세요';
    const isLive = !!room.id;
    const isGuestRoom = isLive && !room.canEdit;
    document.body.classList.toggle('is-locked', lk);
    document.body.classList.toggle('is-live-room', isLive);
    document.body.classList.toggle('room-guest', isGuestRoom);
    document.body.classList.toggle('client-mode', !!ui.clientMode);
    document.body.classList.toggle('url-client-mode', isUrlGuest());
    if ($('#clientFixedBadge')) $('#clientFixedBadge').hidden = !(isUrlGuest() && ui.clientMode);
    if ($('#guestLang')) $('#guestLang').hidden = !isLive;
    if ($('#jsonLiveNote')) $('#jsonLiveNote').hidden = !isLive;
    updateLiveBadge();
    const cmBtn = $('#clientModeBtn');
    if (cmBtn) {
      cmBtn.setAttribute('aria-pressed', String(!!ui.clientMode));
      cmBtn.querySelector('.lg').textContent = ui.clientMode ? '클라이언트 모드 · 나가기' : '클라이언트 보기';
      cmBtn.querySelector('.sm').textContent = ui.clientMode ? '고객 모드 종료' : '고객 보기';
    }
  }
  function renderToolbar() {
    const t = $('#toolHint');
    let msg;
    if (locked()) msg = '승인 완료 · 읽기 전용';
    else if (ui.adjusting) msg = '이동할 위치를 클릭하거나 방향키로 조정하세요 (Enter 저장 · Esc 취소)';
    else if (isPanActive()) msg = '드래그해 시안을 이동하세요 (P 핀 모드)';
    else if (ui.draft && ui.draft.placing) msg = '화살표로 위치를 옮기고 Enter로 작성합니다.';
    else if (ui.frameFocused) msg = 'Enter 키로 핀 위치를 선택할 수 있습니다.';
    else if (ui.view === 'slider') msg = '가운데 핸들을 좌우로 드래그해 비교 · 시안 클릭으로 핀 등록';
    else msg = isMobile() ? '시안을 탭해 수정 핀을 남기세요' : '클릭해 핀 등록 · 핀 드래그 이동 · Space+드래그 이동';
    t.textContent = msg;
    t.classList.toggle('locked', locked());
    $('#togglePins').textContent = ui.showPins ? '핀 숨기기' : '핀 보기';
    $('#togglePins').setAttribute('aria-pressed', String(!ui.showPins));
    if ($('#modePin')) $('#modePin').disabled = locked();
    updatePanClasses();
  }

  // ---------- 렌더와 초점 ----------
  function focusKey(key) {
    if (!key) return;
    const el = document.querySelector('[data-key="' + key + '"]');
    if (el) el.focus({ preventScroll: !isMobile() && !el.closest('.panel') ? true : false });
  }
  function render() {
    const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    renderHeader(); renderCanvas(); renderPanel(); renderToolbar(); renderPrintSheet();
    if (active && !document.querySelector('.backdrop:not([hidden])')) {
      const el = document.querySelector('[data-key="' + active + '"]');
      if (el && el !== document.activeElement) el.focus({ preventScroll: true });
    }
  }

  function setView(v) {
    if (ui.view === v) return;
    const prevView = ui.view;
    const sc = $('#canvasScroll');
    const keepRatio = (prevView === 'slider' && v === 'side') || (prevView === 'side' && v === 'slider');
    const prevMaxY = sc ? Math.max(0, sc.scrollHeight - sc.clientHeight) : 0;
    const scrollRatioY = keepRatio && prevMaxY > 0 ? (sc.scrollTop / prevMaxY) : null;
    ui.view = v; ui.scaleMode = 'auto'; ui.scale = null; ui.adjusting = null;
    const scope = C.pinsInScope(state.pins, v).map(p => p.id);
    if (ui.selected && !scope.includes(ui.selected)) { ui.selected = null; syncPinHash(null); }
    if (ui.draft && v !== 'slider' && v !== 'side' && ui.draft.version !== v) ui.draft = null;
    saveViewContext();
    render();
    if (scrollRatioY != null && sc) {
      const nextMaxY = Math.max(0, sc.scrollHeight - sc.clientHeight);
      if (nextMaxY > 0) sc.scrollTop = Math.round(scrollRatioY * nextMaxY);
      syncSplitHandleY();
    }
  }
  function rovingGroup(groupSel, itemSel) {
    $(groupSel).addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
      const items = $$(groupSel + ' ' + itemSel).filter(el => !el.hidden);
      const i = items.indexOf(document.activeElement); if (i < 0) return;
      e.preventDefault();
      let n = e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowRight' ? i + 1 : e.key === 'Home' ? 0 : items.length - 1;
      n = (n + items.length) % items.length;
      items.forEach((b, j) => { b.tabIndex = j === n ? 0 : -1; });
      items[n].focus();
    });
  }

  // ---------- 모달 ----------
  const modalStack = [];
  function focusables(root) {
    return Array.from(root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      .filter(el => !el.disabled && !el.hidden && el.offsetParent !== null);
  }
  function openModal(id, opener, focusSel) {
    const m = document.getElementById(id);
    clearToast();
    m.hidden = false;
    modalStack.push({ id, opener });
    $('#app').inert = true;
    const target = (focusSel && m.querySelector(focusSel)) || focusables(m)[0];
    if (target) target.focus();
  }
  function closeModal(id, restore) {
    const m = document.getElementById(id);
    if (m.hidden) return;
    if (id === 'uploadModal' && !uploadApplied && uploadAddedVersions.length) {
      const toRemove = uploadAddedVersions.slice().reverse();
      uploadAddedVersions = [];
      let removedAny = false;
      for (const vid of toRemove) {
        if (state.versions[vid] && versionIsEmpty(vid) && !state.pins.some(p => p.version === vid)) {
          if (room.id) { roomMutate('removeVersion', { versionId: vid }); removedAny = true; }
          else if (C.removeVersion(state, vid)) { delete images[vid]; removedAny = true; }
        }
      }
      if (removedAny) {
        if (C.isVersionId(ui.view) && !state.versions[ui.view]) ui.view = allVersions()[allVersions().length - 1];
        ensureComparePair();
        if (!room.id) persistNow();
        render();
      }
    }
    m.hidden = true;
    const idx = modalStack.findIndex(x => x.id === id);
    const entry = idx >= 0 ? modalStack.splice(idx, 1)[0] : null;
    if (!modalStack.length) $('#app').inert = false;
    if (restore !== false && entry && entry.opener && document.contains(entry.opener) && entry.opener.offsetParent !== null && !entry.opener.disabled) entry.opener.focus();
    else if (restore !== false && entry && entry.opener && entry.opener.dataset && entry.opener.dataset.key) focusKey(entry.opener.dataset.key);
  }
  document.addEventListener('keydown', e => {
    const top = modalStack[modalStack.length - 1];
    if (top) {
      const m = document.getElementById(top.id);
      if (e.key === 'Escape') { e.preventDefault(); closeModal(top.id); return; }
      if (e.key === 'Tab') {
        const f = focusables(m); if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      return;
    }
    if (e.key === 'Escape') {
      if (ui.drag) { e.preventDefault(); cancelDrag(); return; }
      if (!$('#jsonMenu').hidden) { closeMenu(true); return; }
      if (ui.draft) { e.preventDefault(); cancelDraft(); }
    }
  });
  for (const b of $$('[data-close]')) b.addEventListener('click', () => closeModal(b.closest('.backdrop').id));

  let confirmCfg = null;
  function openConfirm(cfg) {
    confirmCfg = cfg;
    $('#confirmTitle').textContent = cfg.title;
    $('#confirmDesc').textContent = cfg.desc;
    $('#confirmOk').textContent = cfg.ok;
    const rw = $('#confirmReasonWrap'), ri = $('#confirmReason'), ra = $('#confirmActor'), re = $('#confirmReasonErr'), rae = $('#confirmActorErr');
    if (rw && ri) {
      rw.hidden = !cfg.withReason;
      ri.value = '';
      if (ra) ra.value = (ui.me && ui.me.author) ? ui.me.author : '';
      if (re) setFieldError(ri, re, '');
      if (ra && rae) setFieldError(ra, rae, '');
    }
    openModal('confirmModal', cfg.opener, cfg.withReason ? '#confirmReason' : '#confirmCancel');
  }
  if ($('#confirmActor') && $('#confirmActorErr')) {
    $('#confirmActor').addEventListener('input', () => {
      if (!C.isBlank($('#confirmActor').value)) setFieldError($('#confirmActor'), $('#confirmActorErr'), '');
    });
  }
  if ($('#confirmReason') && $('#confirmReasonErr')) {
    $('#confirmReason').addEventListener('input', () => {
      if (!C.isBlank($('#confirmReason').value)) setFieldError($('#confirmReason'), $('#confirmReasonErr'), '');
    });
  }
  $('#confirmOk').addEventListener('click', () => {
    const cfg = confirmCfg; if (!cfg) return;
    const reason = $('#confirmReason') ? $('#confirmReason').value : '';
    const actor = $('#confirmActor') ? $('#confirmActor').value.trim() : '';
    if (cfg.requireActor && C.isBlank(actor)) {
      if ($('#confirmActor') && $('#confirmActorErr')) {
        setFieldError($('#confirmActor'), $('#confirmActorErr'), '잠금 해제자 이름을 입력해 주세요.');
        $('#confirmActor').focus();
      }
      return;
    }
    if (cfg.requireReason && C.isBlank(reason)) {
      if ($('#confirmReason') && $('#confirmReasonErr')) {
        setFieldError($('#confirmReason'), $('#confirmReasonErr'), '잠금 해제 사유를 입력해 주세요.');
        $('#confirmReason').focus();
      }
      return;
    }
    confirmCfg = null;
    closeModal('confirmModal', false);
    const r = cfg.onOk(reason, actor);
    if (r !== false && cfg.opener && document.contains(cfg.opener) && cfg.opener.offsetParent !== null && !cfg.opener.disabled) cfg.opener.focus();
  });

  // ---------- 요금 · 계정 로그인(1회 무료 체험) · 실시간 클라우드 공유 · 단축키 ----------
  function renderAuthButton() {
    const btn = $('#authBtn');
    if (!btn) return;
    if (!auth.user) {
      btn.textContent = DEMO_LANG === 'en' ? 'Log in' : '로그인';
      return;
    }
    const rem = auth.user.plan === 'trial' ? Math.max(0, (auth.user.trialRoomsLimit || 1) - (auth.user.trialRoomsUsed || 0)) : 99;
    if (isMobile()) btn.textContent = auth.user.name;
    else if (DEMO_LANG === 'en') btn.textContent = auth.user.name + (rem > 0 ? ' · 1 free trial' : ' · Trial used');
    else btn.textContent = auth.user.name + (rem > 0 ? ' · 무료 1회 남음' : ' · 체험 완료');
  }
  function syncAuthAuthor() {
    if (!auth.user || ui.clientMode) return;
    ui.me = { author: auth.user.name, role: 'designer' };
    ui.composer.author = auth.user.name;
    ui.composer.role = 'designer';
    saveAuthor(ui.me);
  }
  async function fetchAuthState() {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      auth.user = data.user || null;
      auth.rooms = Array.isArray(data.rooms) ? data.rooms : [];
      auth.loaded = true;
      syncAuthAuthor();
      renderAuthButton();
    } catch (e) {}
  }
  function renderRoomListItems(ulEl) {
    if (!ulEl) return;
    ulEl.textContent = '';
    for (const r of auth.rooms) {
      const href = '/r/' + encodeURIComponent(r.roomId) + '?lang=' + DEMO_LANG + '&k=' + encodeURIComponent(r.editKey);
      ulEl.append(h('li', { class: 'auth-room-item' },
        h('span', { title: r.projectName || r.roomId }, r.projectName || r.roomId),
        h('a', { class: 'btn btn-outline btn-sm', href }, '열기')));
    }
  }
  function setAuthMode(mode) {
    authMode = mode === 'login' ? 'login' : 'signup';
    if ($('#tabAuthSignup')) $('#tabAuthSignup').setAttribute('aria-selected', String(authMode === 'signup'));
    if ($('#tabAuthLogin')) $('#tabAuthLogin').setAttribute('aria-selected', String(authMode === 'login'));
    if ($('#authNameWrap')) $('#authNameWrap').hidden = authMode !== 'signup';
    if ($('#authSubmitBtn')) $('#authSubmitBtn').textContent = authMode === 'signup' ? '무료 체험 시작' : '로그인';
    if ($('#authErr')) $('#authErr').textContent = '';
  }
  function openAuthModal(opener, mode) {
    const loggedIn = !!auth.user;
    if ($('#authGuestPane')) $('#authGuestPane').hidden = loggedIn;
    if ($('#authAccountPane')) $('#authAccountPane').hidden = !loggedIn;
    if (loggedIn) {
      const rem = auth.user.plan === 'trial' ? Math.max(0, (auth.user.trialRoomsLimit || 1) - (auth.user.trialRoomsUsed || 0)) : 99;
      if ($('#authProfileName')) $('#authProfileName').textContent = auth.user.name + ' (' + auth.user.email + ')';
      if ($('#authProfileMeta')) $('#authProfileMeta').textContent = rem > 0 ? '무료 실전 클라우드 룸 1회 사용 가능' : '무료 실전 체험 1회 사용 완료 · 유료 플랜 전환 가능';
      if ($('#authRoomsWrap')) $('#authRoomsWrap').hidden = auth.rooms.length === 0;
      renderRoomListItems($('#authRoomList'));
      openModal('authModal', opener);
      return;
    }
    setAuthMode(mode || 'signup');
    if ($('#authAutoCreateNote')) $('#authAutoCreateNote').hidden = pendingAfterAuth !== 'createLiveRoom';
    if ($('#authName') && !$('#authName').value && ui.me && ui.me.author) $('#authName').value = ui.me.author;
    if ($('#authPassword')) $('#authPassword').value = '';
    openModal('authModal', opener, authMode === 'signup' ? '#authName' : '#authEmail');
  }
  function openPaywallModal(opener) {
    if ($('#paywallRoomsWrap')) $('#paywallRoomsWrap').hidden = auth.rooms.length === 0;
    renderRoomListItems($('#paywallRoomList'));
    if ($('#paywallUpgradeLink')) $('#paywallUpgradeLink').href = '/?lang=' + DEMO_LANG + '&plan=studio#trial';
    openModal('paywallModal', opener);
  }
  if ($('#authBtn')) $('#authBtn').addEventListener('click', e => { pendingAfterAuth = null; openAuthModal(e.currentTarget, 'login'); });
  if ($('#tabAuthSignup')) $('#tabAuthSignup').addEventListener('click', () => { setAuthMode('signup'); if ($('#authName')) $('#authName').focus(); });
  if ($('#tabAuthLogin')) $('#tabAuthLogin').addEventListener('click', () => { setAuthMode('login'); if ($('#authEmail')) $('#authEmail').focus(); });
  if ($('#paywallPricingBtn')) {
    $('#paywallPricingBtn').addEventListener('click', () => {
      closeModal('paywallModal', false);
      openModal('pricingModal', $('#pricingBtn'));
    });
  }
  if ($('#authLogoutBtn')) {
    $('#authLogoutBtn').addEventListener('click', async () => {
      try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (e) {}
      auth.user = null; auth.rooms = [];
      ui.me = null;
      ui.composer.author = '';
      ui.composer.role = defaultRole();
      ui.replyMe = {};
      ui.editComposerAuthor = false;
      saveAuthor(null);
      renderAuthButton();
      closeModal('authModal');
      render();
      announce('로그아웃했습니다.');
    });
  }
  if ($('#authForm')) {
    $('#authForm').addEventListener('submit', async e => {
      e.preventDefault();
      const errEl = $('#authErr');
      const btn = $('#authSubmitBtn');
      const name = $('#authName') ? $('#authName').value.trim() : '';
      const email = $('#authEmail') ? $('#authEmail').value.trim() : '';
      const password = $('#authPassword') ? $('#authPassword').value : '';
      errEl.textContent = '';
      if (authMode === 'signup' && !name) { errEl.textContent = '표시 이름을 입력해 주세요.'; $('#authName').focus(); return; }
      if (!C.isValidEmail(email)) { errEl.textContent = '올바른 이메일 형식을 입력해 주세요.'; $('#authEmail').focus(); return; }
      if (password.length < 6) { errEl.textContent = '비밀번호는 6자 이상 입력해 주세요.'; $('#authPassword').focus(); return; }
      btn.disabled = true;
      try {
        const res = await fetch(authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(authMode === 'signup' ? { name, email, password } : { email, password })
        });
        const data = await res.json();
        if (!res.ok) {
          if (data.error === 'EMAIL_EXISTS') errEl.textContent = '이미 가입된 이메일입니다. 로그인 탭을 이용해 주세요.';
          else if (data.error === 'INVALID_CREDENTIALS') errEl.textContent = '이메일 또는 비밀번호가 올바르지 않습니다.';
          else if (res.status === 429) errEl.textContent = '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
          else errEl.textContent = '계정 처리에 실패했습니다. 입력 정보를 확인해 주세요.';
          return;
        }
        auth.user = data.user;
        auth.rooms = Array.isArray(data.rooms) ? data.rooms : [];
        syncAuthAuthor();
        renderAuthButton();
        const nextAct = pendingAfterAuth;
        pendingAfterAuth = null;
        closeModal('authModal', false);
        render();
        announce(authMode === 'signup' ? '가입이 완료되었습니다. 무료 체험 1회로 바로 시작할 수 있습니다.' : '로그인했습니다.');
        if (nextAct === 'createLiveRoom') {
          renderShareModal();
          openModal('shareModal', $('#shareBtn'));
          createLiveRoomFlow();
        }
      } catch (err) {
        errEl.textContent = '네트워크 오류로 처리하지 못했습니다. 다시 시도해 주세요.';
      } finally {
        btn.disabled = false;
      }
    });
  }
  $('#pricingBtn').addEventListener('click', e => openModal('pricingModal', e.currentTarget));
  function renderShareModal() {
    const isLive = !!room.id;
    if ($('#shareDesc')) {
      $('#shareDesc').textContent = isLive
        ? '실시간 클라우드 룸이 활성화되어 있습니다. 아래 클라이언트 링크를 카톡·이메일로 전달하면 가입 없이 바로 검수할 수 있습니다.'
        : '실시간 클라우드 링크를 만들면 여러 노트북과 스마트폰(카톡)에서 가입 없이 동시에 접속해 핀·답글·화면 캡처·승인을 라이브로 동기화할 수 있습니다.';
    }
    if ($('#shareTrialNote') && !isLive) {
      if (!auth.user) {
        $('#shareTrialNote').textContent = '에이전시 계정 로그인 후 실전 클라우드 룸 1회를 무료로 생성할 수 있습니다. 클라이언트 링크는 가입 없이 14일간 유지되며, 타인 핀 수정·삭제와 잠금 해제가 자동 차단됩니다.';
      } else {
        const rem = auth.user.plan === 'trial' ? Math.max(0, (auth.user.trialRoomsLimit || 1) - (auth.user.trialRoomsUsed || 0)) : 99;
        $('#shareTrialNote').textContent = rem > 0
          ? '무료 실전 체험 1회를 사용해 실시간 클라우드 룸을 생성합니다. 클라이언트 링크는 가입 없이 14일간 유지됩니다.'
          : '무료 실전 체험 1회를 모두 사용했습니다. 기존 체험 룸을 이어서 쓰거나 유료 플랜을 신청해 주세요.';
      }
    }
    if ($('#shareCreatePane')) $('#shareCreatePane').hidden = isLive;
    if ($('#shareLivePane')) $('#shareLivePane').hidden = !isLive;
    if ($('#shareCreateErr')) $('#shareCreateErr').textContent = '';
    if (isLive) {
      const base = location.origin + '/r/' + room.id + '?lang=' + DEMO_LANG;
      if ($('#shareClientUrl')) $('#shareClientUrl').value = base;
      if ($('#shareEditorWrap')) {
        $('#shareEditorWrap').hidden = !room.canEdit;
        $('#shareEditorWrap').open = false;
      }
      if ($('#shareEditorUrl')) $('#shareEditorUrl').value = room.canEdit ? (base + '&k=' + room.editKey) : '';
    }
  }
  if ($('#shareBtn')) {
    $('#shareBtn').addEventListener('click', e => {
      renderShareModal();
      openModal('shareModal', e.currentTarget, room.id ? '#shareCopyClientBtn' : '#shareCreateLiveBtn');
    });
  }
  async function createLiveRoomFlow() {
    const btn = $('#shareCreateLiveBtn');
    const errEl = $('#shareCreateErr');
    if (!btn || btn.disabled) return;
    if (!auth.loaded) await fetchAuthState();
    if (!auth.user) {
      closeModal('shareModal', false);
      pendingAfterAuth = 'createLiveRoom';
      openAuthModal($('#shareBtn'), 'signup');
      return;
    }
    if (auth.user.plan === 'trial' && (auth.user.trialRoomsUsed || 0) >= (auth.user.trialRoomsLimit || 1)) {
      closeModal('shareModal', false);
      openPaywallModal($('#shareBtn'));
      return;
    }
    btn.disabled = true; btn.textContent = '클라우드 룸 생성 중…';
    if (errEl) errEl.textContent = '';
    try {
      const imgs = {};
      for (const v of allVersions()) {
        if (state.versions[v].source === 'upload' && state.versions[v].fileName) {
          const raw = cacheFor(state.project.id)[v] || await assetStore.get(state.project.id, v);
          if (raw) imgs[v] = await compressDataUrlIfNeeded(raw);
        }
      }
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, images: imgs })
      });
      const data = await res.json();
      if (res.status === 401 && data.error === 'AUTH_REQUIRED') {
        auth.user = null; renderAuthButton();
        closeModal('shareModal', false);
        pendingAfterAuth = 'createLiveRoom';
        openAuthModal($('#shareBtn'), 'signup');
        return;
      }
      if (res.status === 402 && data.error === 'TRIAL_LIMIT_REACHED') {
        if (data.user) auth.user = data.user;
        if (Array.isArray(data.rooms)) auth.rooms = data.rooms;
        renderAuthButton();
        closeModal('shareModal', false);
        openPaywallModal($('#shareBtn'));
        return;
      }
      if (!res.ok) throw new Error(data.error || 'ROOM_FAILED');
      if (data.user) auth.user = data.user;
      if (Array.isArray(data.rooms)) auth.rooms = data.rooms;
      renderAuthButton();
      room.id = data.roomId;
      room.editKey = data.editKey;
      room.canEdit = true;
      room.revision = data.revision;
      room.viewers = 1;
      state = data.state;
      workspace.projects = [state];
      workspace.activeId = state.project.id;
      try {
        history.replaceState(null, '', '/r/' + room.id + '?lang=' + DEMO_LANG + '&k=' + encodeURIComponent(room.editKey));
      } catch (e) {}
      connectRoomStream();
      await loadImages();
      render();
      renderShareModal();
      announce('실시간 클라우드 링크를 만들었습니다.');
    } catch (e) {
      if (errEl) errEl.textContent = '동기화에 실패했습니다. 다시 시도해 주세요.';
    } finally {
      btn.disabled = false; btn.textContent = '실시간 클라우드 링크 만들기';
    }
  }
  if ($('#shareCreateLiveBtn')) {
    $('#shareCreateLiveBtn').addEventListener('click', createLiveRoomFlow);
  }
  if ($('#shareCopyClientBtn')) {
    $('#shareCopyClientBtn').addEventListener('click', () => {
      const url = $('#shareClientUrl') ? $('#shareClientUrl').value : '';
      if (url) copyText(url).then(() => announce('클라이언트 공유 링크를 복사했습니다.'));
    });
  }
  if ($('#shareCopyInviteBtn')) {
    $('#shareCopyInviteBtn').addEventListener('click', () => {
      const url = $('#shareClientUrl') ? $('#shareClientUrl').value : '';
      if (!url) return;
      const msg = DEMO_LANG === 'en'
        ? (`[${state.project.name}] Please review the latest design and drop comments directly on the page (no login required):\n${url}`)
        : (`[${state.project.name}] 최신 시안 공유드립니다. 회원가입 없이 링크에서 바로 핀으로 수정 요청 및 최종 승인해 주세요:\n${url}`);
      copyText(msg).then(() => announce('클라이언트 안내 문구와 링크를 복사했습니다.'));
    });
  }
  if ($('#shareCopyEditorBtn')) {
    $('#shareCopyEditorBtn').addEventListener('click', () => {
      const url = $('#shareEditorUrl') ? $('#shareEditorUrl').value : '';
      if (url) copyText(url).then(() => announce('에이전시 편집 링크를 복사했습니다.'));
    });
  }
  if ($('#shareOpenClientBtn')) {
    $('#shareOpenClientBtn').addEventListener('click', () => {
      closeModal('shareModal');
      if (!ui.clientMode) $('#clientModeBtn').click();
    });
  }
  if ($('#shortcutsBtn')) {
    $('#shortcutsBtn').addEventListener('click', e => openModal('shortcutsModal', e.currentTarget));
  }
  if ($('#ratioSwitchSide')) {
    $('#ratioSwitchSide').addEventListener('click', () => setView('side'));
  }
  if ($('#mobileAdjustCancel')) {
    $('#mobileAdjustCancel').addEventListener('click', () => { ui.adjusting = null; render(); });
  }
  if ($('#mTabCanvas')) $('#mTabCanvas').addEventListener('click', () => setMobileTab('canvas'));
  if ($('#mTabFeedback')) $('#mTabFeedback').addEventListener('click', () => setMobileTab('feedback'));

  // ---------- 프로젝트 관리 및 정보 편집 ----------
  let projectTab = 'info';
  function switchProject(projectId) {
    if (room.id) return Promise.resolve();
    if (!workspace.projects.some(p => p.project.id === projectId)) return Promise.resolve();
    workspace.activeId = projectId;
    syncActiveState();
    const keep = { me: ui.me };
    Object.assign(ui, freshUi(), keep);
    ui.selected = null;
    syncPinHash(null);
    if (locked()) ui.view = state.approval.version;
    else {
      const keys = allVersions();
      const nonEmpty = keys.filter(v => !versionIsEmpty(v));
      ui.view = nonEmpty.length ? nonEmpty[nonEmpty.length - 1] : keys[0];
    }
    ensureComparePair();
    for (const v of allVersions()) {
      const ver = state.versions[v];
      if (ver.source === 'upload' && !ver.fileName) images[v] = { status: 'empty', src: null, w: ver.width || 864, h: ver.height || 1152 };
      else images[v] = { status: 'loading', src: ver.source === 'sample' ? ver.src : cacheFor(state.project.id)[v], w: ver.width || 864, h: ver.height || 1152 };
    }
    persistNow();
    render();
    return loadImages();
  }
  function setProjectTab(tab) {
    projectTab = (!room.id && tab === 'list') ? 'list' : 'info';
    $('#tabProjectInfo').setAttribute('aria-selected', String(projectTab === 'info'));
    $('#tabProjectList').setAttribute('aria-selected', String(projectTab === 'list'));
    $('#projectInfoPane').hidden = projectTab !== 'info';
    $('#projectListPane').hidden = projectTab !== 'list';
    if (projectTab === 'list') renderProjectList();
  }
  function renderProjectInfoForm() {
    const lk = locked();
    $('#pjLockWarn').hidden = !lk;
    $('#pjSynNote').hidden = lk || !state.project.isSynthetic;
    $('#pjName').value = state.project.name || '';
    $('#pjClient').value = state.project.client || '';
    $('#pjAgency').value = state.project.agency || '';
    $('#pjV1Label').value = (state.versions.v1 && state.versions.v1.label) || '';
    $('#pjV2Label').value = (state.versions.v2 && state.versions.v2.label) || '';
    $('#pjMetaId').textContent = '프로젝트 ID · ' + state.project.id + (state.project.updatedAtKst ? ' · 최근 수정 ' + fmtTime(state.project.updatedAtKst, state.project.updatedAtIso, false) : '');
    setFieldError($('#pjName'), $('#pjNameErr'), '');
    for (const el of [$('#pjName'), $('#pjClient'), $('#pjAgency'), $('#pjV1Label'), $('#pjV2Label'), $('#projectInfoSave')]) {
      el.disabled = lk;
    }
  }
  function renderProjectList() {
    const total = workspace.projects.length;
    $('#projectTabCount').textContent = '(' + total + '/' + C.MAX_PROJECTS + ')';
    $('#projectCount').textContent = '활성 프로젝트 ' + total + ' / ' + C.MAX_PROJECTS;
    $('#newProjectToggle').disabled = total >= C.MAX_PROJECTS;
    $('#projectListErr').textContent = total >= C.MAX_PROJECTS ? C.MSG.projectLimit : '';
    const ul = $('#projectList');
    ul.textContent = '';
    for (const p of workspace.projects) {
      const isCur = p.project.id === state.project.id;
      const isApv = C.isLocked(p);
      const openReq = C.openRequiredCount(p);
      const metaParts = [p.project.client, p.project.agency].filter(Boolean);
      const item = h('li', { class: 'pitem' + (isCur ? ' active' : ''), 'data-project-id': p.project.id },
        h('div', { class: 'pitem-main' },
          h('div', { class: 'pitem-title-row' },
            h('span', { class: 'pitem-name', title: p.project.name }, p.project.name),
            isApv ? h('span', { class: 'pchip approved' }, '승인 완료')
              : (p.project.isSynthetic ? h('span', { class: 'pchip' }, '예시') : h('span', { class: 'pchip' }, '검수 중'))),
          metaParts.length ? h('div', { class: 'pitem-meta' }, metaParts.join(' · ')) : null,
          h('div', { class: 'pitem-stats num' },
            h('span', null, '핀 ' + p.pins.length + '건'),
            openReq ? h('span', { class: 'c-red' }, '필수 미해결 ' + openReq + '건') : null,
            p.project.updatedAtKst ? h('span', null, fmtTime(p.project.updatedAtKst, p.project.updatedAtIso, false)) : null)),
        h('div', { class: 'pitem-actions' },
          isCur
            ? h('span', { class: 'pchip current' }, '현재 작업 중')
            : h('button', {
                type: 'button', class: 'btn btn-outline btn-sm', 'data-open-project': p.project.id,
                onclick: () => {
                  const targetName = p.project.name;
                  closeModal('projectModal');
                  switchProject(p.project.id).then(() => announce('"' + targetName + '" 프로젝트로 전환했습니다.'));
                }
              }, '열기'),
          h('button', {
            type: 'button', class: 'btn btn-outline btn-sm', 'data-del-project': p.project.id,
            disabled: isApv, title: isApv ? '승인 잠금 해제 후 삭제할 수 있습니다.' : null,
            onclick: e => {
              if (isApv) return;
              const targetId = p.project.id;
              const targetName = p.project.name;
              const onlyOne = workspace.projects.length === 1;
              openConfirm({
                title: '프로젝트 삭제',
                desc: onlyOne
                  ? '"' + targetName + '" 프로젝트를 삭제하고 기본 예시 시안으로 초기화합니다.'
                  : '"' + targetName + '" 프로젝트와 저장된 시안·핀을 모두 삭제합니다.',
                ok: '삭제',
                opener: e.currentTarget,
                onOk: () => {
                  const wasCur = targetId === state.project.id;
                  C.removeProjectFromWorkspace(workspace, targetId, SAMPLE);
                  delete uploadCache[targetId];
                  assetStore.removeProject(targetId);
                  syncActiveState();
                  persistNow();
                  renderProjectInfoForm();
                  renderProjectList();
                  if (wasCur) {
                    switchProject(state.project.id).then(() => announce('프로젝트를 삭제했습니다.'));
                  } else {
                    render();
                    announce('프로젝트를 삭제했습니다.');
                  }
                  const nextFocus = $('#projectList [data-del-project]') || $('#newProjectToggle') || $('#tabProjectList');
                  if (nextFocus && !nextFocus.disabled) nextFocus.focus();
                  return false;
                }
              });
            }
          }, '삭제')));
      ul.append(item);
    }
  }
  function openProjectModal(opener, tab) {
    $('#newProjectForm').hidden = true;
    $('#newPjName').value = ''; $('#newPjClient').value = '';
    $('#newPjAgency').value = (!state.project.isSynthetic && state.project.agency) ? state.project.agency : '';
    setFieldError($('#newPjName'), $('#newPjErr'), '');
    renderProjectInfoForm();
    if (!room.id) renderProjectList();
    const initialTab = room.id ? 'info' : (tab || (workspace.projects.length >= 2 || locked() ? 'list' : 'info'));
    setProjectTab(initialTab);
    openModal('projectModal', opener, initialTab === 'list' ? '#tabProjectList' : '#pjName');
  }
  $('#projectBtn').addEventListener('click', e => openProjectModal(e.currentTarget));
  $('#metaProjectBtn').addEventListener('click', e => openProjectModal(e.currentTarget));
  $('#tabProjectInfo').addEventListener('click', () => setProjectTab('info'));
  $('#tabProjectList').addEventListener('click', () => setProjectTab('list'));
  $('#pjName').addEventListener('input', () => { if (!C.isBlank($('#pjName').value)) setFieldError($('#pjName'), $('#pjNameErr'), ''); });
  $('#newPjName').addEventListener('input', () => { if (!C.isBlank($('#newPjName').value)) setFieldError($('#newPjName'), $('#newPjErr'), ''); });
  $('#projectInfoPane').addEventListener('submit', async e => {
    e.preventDefault();
    if (locked()) return;
    const payload = {
      name: $('#pjName').value,
      client: $('#pjClient').value,
      agency: $('#pjAgency').value,
      v1Label: $('#pjV1Label').value,
      v2Label: $('#pjV2Label').value
    };
    if (C.isBlank(payload.name)) {
      setFieldError($('#pjName'), $('#pjNameErr'), C.MSG.projectNameEmpty);
      $('#pjName').focus();
      return;
    }
    if (room.id) {
      const m = await roomMutate('updateProject', payload);
      if (!m) return;
    } else {
      const res = C.updateProjectMeta(state, payload, new Date(), projectIds());
      if (res.errors) { setFieldError($('#pjName'), $('#pjNameErr'), res.errors.name); $('#pjName').focus(); return; }
      workspace.activeId = res.newId;
      assetStore.migrateProjectId(res.oldId, res.newId);
      persistNow();
      syncPinHash(ui.selected ? C.findPin(state, ui.selected) : null);
    }
    closeModal('projectModal');
    render();
    announce('프로젝트 정보를 저장했습니다.');
  });
  $('#newProjectToggle').addEventListener('click', () => {
    if (workspace.projects.length >= C.MAX_PROJECTS) return;
    const f = $('#newProjectForm');
    f.hidden = !f.hidden;
    if (!f.hidden) {
      setFieldError($('#newPjName'), $('#newPjErr'), '');
      $('#newPjName').focus();
    }
  });
  $('#newProjectCancel').addEventListener('click', () => {
    $('#newProjectForm').hidden = true;
    $('#newProjectToggle').focus();
  });
  $('#newProjectForm').addEventListener('submit', e => {
    e.preventDefault();
    if (room.id) return;
    if (workspace.projects.length >= C.MAX_PROJECTS) { $('#projectListErr').textContent = C.MSG.projectLimit; return; }
    const created = C.createBlankProject({
      name: $('#newPjName').value,
      client: $('#newPjClient').value,
      agency: $('#newPjAgency').value
    }, new Date(), projectIds());
    if (created.errors) {
      setFieldError($('#newPjName'), $('#newPjErr'), created.errors.name);
      $('#newPjName').focus();
      return;
    }
    const added = C.addProjectToWorkspace(workspace, created.state);
    if (added.error) { $('#projectListErr').textContent = added.error; return; }
    closeModal('projectModal');
    switchProject(created.state.project.id).then(() => announce('"' + created.state.project.name + '" 프로젝트를 만들었습니다. 내 시안을 올려 검수를 시작하세요.'));
  });

  // ---------- 업로드 (동적 다중 버전 V1~V6 지원) ----------
  const pending = {};
  const slotErrors = {};
  let uploadAddedVersions = [];
  let uploadApplied = false;
  function updateUploadPinNote() {
    const n = state.pins.length;
    if (!n) {
      $('#uploadPinModeGroup').hidden = true;
      $('#uploadPinNote').hidden = true;
      $('#uploadPinNote').textContent = '';
      return;
    }
    const repCount = state.pins.reduce((sum, p) => sum + ((p.replies && p.replies.length) || 0), 0);
    const modeEl = document.querySelector('input[name="upPinMode"]:checked');
    const mode = modeEl ? modeEl.value : 'keep';
    $('#uploadPinModeGroup').hidden = false;
    $('#upPinClearLabel').textContent = '기존 핀 ' + n + '건 모두 비우고 새 시안으로 시작';
    $('#upPinKeepLabel').textContent = '기존 핀 ' + n + '건 유지 (같은 시안의 수정본 교체)';
    $('#uploadPinNote').hidden = false;
    $('#uploadPinNote').classList.toggle('notice-danger', mode === 'clear');
    const verBreakdown = allVersions()
      .map(v => ({ v, cnt: state.pins.filter(p => p.version === v).length }))
      .filter(x => x.cnt > 0)
      .map(x => DEMO_LANG === 'en' ? (vLabel(x.v) + ': ' + x.cnt) : (vLabel(x.v) + ' ' + x.cnt + '건'))
      .join(' · ');
    $('#uploadPinNote').textContent = mode === 'keep'
      ? (verBreakdown ? '같은 비율 좌표에 핀이 유지됩니다 (' + verBreakdown + '). 시안 비율이 달라졌다면 교체 후 위치를 확인해 주세요.' : '같은 비율 좌표에 핀이 유지됩니다. 시안 비율이 달라졌다면 교체 후 위치를 확인해 주세요.')
      : '주의: 시안을 교체하면 기존 핀 ' + n + '건과 답글 ' + repCount + '건이 모두 삭제됩니다.';
  }
  for (const r of $$('input[name="upPinMode"]')) r.addEventListener('change', () => { ui.uploadPinModeTouched = true; updateUploadPinNote(); });
  function openUpload(opener) {
    if (locked()) return;
    for (const k of Object.keys(pending)) delete pending[k];
    for (const k of Object.keys(slotErrors)) delete slotErrors[k];
    uploadAddedVersions = [];
    uploadApplied = false;
    ui.uploadPinModeTouched = false;
    $('#upProjectName').value = state.project.isSynthetic ? '' : (state.project.name || '');
    const defaultPinMode = (room.id || !state.project.isSynthetic) ? 'keep' : 'clear';
    const radio = document.querySelector('input[name="upPinMode"][value="' + defaultPinMode + '"]');
    if (radio) radio.checked = true;
    renderUploadSlots();
    updateUploadPinNote();
    openModal('uploadModal', opener);
  }
  function setSlotError(v, msg) {
    slotErrors[v] = msg || '';
    const el = $('#slotErr-' + v);
    if (el) el.textContent = slotErrors[v];
  }
  function renderUploadSlots() {
    const host = $('#uploadSlots');
    host.textContent = '';
    const keys = allVersions();
    for (const v of keys) {
      const inp = h('input', {
        type: 'file', class: 'sr-file', 'data-input': v,
        accept: '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp',
        'aria-label': vLabel(v) + ' 파일 선택', 'aria-describedby': 'slotErr-' + v + ' slotCond',
        onchange: e => { handleFiles(v, e.target.files); e.target.value = ''; }
      });
      const fileText = pending[v]
        ? '교체 예정 · ' + pending[v].name
        : versionIsEmpty(v)
          ? '현재 · 등록된 시안 없음'
          : '현재 · ' + state.versions[v].fileName + (state.project.isSynthetic && versionIsSample(v) ? ' (가상 예시 시안)' : '');
      const previewSrc = pending[v] ? pending[v].url : (images[v] && images[v].status === 'ok' ? images[v].src : null);
      const canRemove = v !== 'v1' && v !== 'v2' && !pending[v] && versionIsEmpty(v) && !state.pins.some(p => p.version === v);
      const drop = h('div', { class: 'drop', 'data-drop': v },
        previewSrc ? h('img', { class: 'drop-preview', src: previewSrc, alt: '' }) : null,
        h('p', { class: pending[v] ? 'slot-file pending' : 'slot-file', 'data-file': v }, fileText),
        h('p', { class: 'drop-guide' }, '파일을 여기에 놓거나 선택하세요.'),
        h('label', { class: 'btn btn-outline btn-sm file-btn' }, '파일 선택', inp));
      drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); handleFiles(v, e.dataTransfer.files); });
      host.append(h('div', { class: 'slot', 'data-slot': v },
        h('div', { class: 'slot-head' },
          h('p', { class: 'slot-label', id: 'slotLabel-' + v }, vLabel(v)),
          canRemove ? h('button', {
            type: 'button', class: 'slot-rm', title: '슬롯 제거',
            onclick: () => {
              const lbl = vLabel(v);
              const finishRemove = () => {
                delete images[v];
                uploadAddedVersions = uploadAddedVersions.filter(x => x !== v);
                if (ui.view === v) {
                  const remKeys = allVersions();
                  const nonEmpty = remKeys.filter(k => !versionIsEmpty(k));
                  ui.view = nonEmpty.length ? nonEmpty[nonEmpty.length - 1] : remKeys[remKeys.length - 1];
                }
                ensureComparePair();
                if (!room.id) persistNow();
                renderUploadSlots(); render();
                announce(lbl + ' 빈 슬롯을 제거했습니다.');
              };
              if (room.id) roomMutate('removeVersion', { versionId: v }).then(m => { if (m) finishRemove(); });
              else if (C.removeVersion(state, v)) finishRemove();
            }
          }, '×') : null),
        drop,
        h('p', { class: 'field-error', id: 'slotErr-' + v, role: 'alert' }, slotErrors[v] || '')));
    }
    const canAdd = keys.length < C.MAX_VERSIONS;
    const nextNum = keys.length + 1;
    $('#addVersionBtn').disabled = !canAdd;
    $('#addVersionBtn').textContent = canAdd ? '+ 새 버전 추가 (V' + nextNum + ')' : '최대 6버전 (V6)';
    const targetSel = $('#importTargetVer');
    if (targetSel) {
      const prevVal = targetSel.value;
      targetSel.textContent = '';
      for (const k of keys) targetSel.append(h('option', { value: k }, vLabel(k)));
      const defTarget = keys.includes(prevVal) ? prevVal : (keys.find(k => versionIsEmpty(k)) || keys[keys.length - 1]);
      targetSel.value = defTarget;
    }
    const readyKeys = keys.filter(v => !!pending[v]);
    const errKeys = keys.filter(v => !!slotErrors[v]);
    const sumNote = $('#uploadSummaryNote');
    if (sumNote) {
      if (readyKeys.length && errKeys.length) {
        sumNote.hidden = false;
        sumNote.className = 'notice notice-danger';
        sumNote.textContent = '부분 적용 안내: ' + readyKeys.map(v => vLabel(v) + '(' + pending[v].name + ')').join(', ') + '만 반영됩니다. 오류 슬롯(' + errKeys.map(vLabel).join(', ') + ')은 제외됩니다.';
      } else {
        sumNote.hidden = true;
        sumNote.textContent = '';
      }
    }
    const hasPending = readyKeys.length > 0;
    $('#uploadApply').disabled = !hasPending || !!ui.busy.upload;
  }
  function loadDataUrlIntoSlot(v, name, url) {
    return new Promise(resolve => {
      const im = new Image();
      im.onload = () => {
        if (!im.naturalWidth || !im.naturalHeight) { setSlotError(v, '이미지를 읽을 수 없습니다. 다른 파일을 선택해 주세요.'); resolve(false); return; }
        pending[v] = { name, url, w: im.naturalWidth, h: im.naturalHeight };
        renderUploadSlots();
        resolve(true);
      };
      im.onerror = () => { setSlotError(v, '이미지를 읽을 수 없습니다. 다른 파일을 선택해 주세요.'); resolve(false); };
      im.src = url;
    });
  }
  if ($('#captureScreenBtn')) {
    $('#captureScreenBtn').addEventListener('click', async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        announce('이 브라우저에서는 화면 캡처를 지원하지 않습니다. 스크린샷 후 Ctrl+V로 붙여넣으세요.', true);
        return;
      }
      const target = ($('#importTargetVer') && $('#importTargetVer').value) || allVersions()[allVersions().length - 1];
      let stream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: 'never' }, audio: false });
        const video = document.createElement('video');
        video.srcObject = stream;
        video.muted = true;
        await video.play();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const c = document.createElement('canvas');
        c.width = video.videoWidth || 1280;
        c.height = video.videoHeight || 720;
        c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
        stream.getTracks().forEach(t => t.stop());
        const rawUrl = c.toDataURL('image/png');
        const finalUrl = await compressDataUrlIfNeeded(rawUrl);
        const ok = await loadDataUrlIntoSlot(target, 'screen-capture-' + Date.now().toString(36) + '.png', finalUrl);
        if (ok) announce('화면 캡처 이미지를 ' + vLabel(target) + ' 슬롯에 넣었습니다.');
      } catch (e) {
        if (stream) stream.getTracks().forEach(t => t.stop());
        announce('화면 캡처가 취소되었습니다.');
      }
    });
  }
  if ($('#figmaToggleBtn')) {
    $('#figmaToggleBtn').addEventListener('click', () => {
      const box = $('#figmaBox');
      const open = box.hidden;
      box.hidden = !open;
      $('#figmaToggleBtn').setAttribute('aria-expanded', String(open));
      if (open) {
        try { const saved = sessionStorage.getItem('siancheck.figma.token'); if (saved && !$('#figmaToken').value) $('#figmaToken').value = saved; } catch (e) {}
        $('#figmaUrl').focus();
      }
    });
  }
  if ($('#figmaClearTokenBtn')) {
    $('#figmaClearTokenBtn').addEventListener('click', () => {
      try { sessionStorage.removeItem('siancheck.figma.token'); } catch (e) {}
      if ($('#figmaToken')) $('#figmaToken').value = '';
      if ($('#figmaErr')) $('#figmaErr').textContent = '';
      announce('이 탭에 임시 보관된 피그마 토큰을 지웠습니다.');
    });
  }
  if ($('#figmaFetchBtn')) {
    $('#figmaFetchBtn').addEventListener('click', async () => {
      const urlVal = ($('#figmaUrl').value || '').trim();
      const tokenVal = ($('#figmaToken').value || '').trim();
      const errEl = $('#figmaErr');
      const btn = $('#figmaFetchBtn');
      errEl.textContent = '';
      if (!urlVal || !tokenVal) { errEl.textContent = '피그마 프레임 URL과 개인 토큰을 입력해 주세요.'; return; }
      try { sessionStorage.setItem('siancheck.figma.token', tokenVal); } catch (e) {}
      const target = ($('#importTargetVer') && $('#importTargetVer').value) || allVersions()[allVersions().length - 1];
      btn.disabled = true; btn.textContent = '피그마에서 가져오는 중…';
      try {
        const res = await fetch('/api/figma/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: urlVal, token: tokenVal })
        });
        const data = await res.json();
        if (!res.ok) {
          const code = (data && data.error) || '';
          if (res.status === 401 || code === 'FIGMA_AUTH_401' || code === 'FIGMA_AUTH_FAILED') {
            errEl.textContent = '피그마 토큰 인증에 실패했습니다(401). 개인 토큰이 유효한지 확인해 주세요.';
          } else if (res.status === 403 || code === 'FIGMA_FORBIDDEN_403') {
            errEl.textContent = '이 피그마 파일에 대한 읽기 권한이 없습니다(403). 토큰 권한(File content: Read)을 확인해 주세요.';
          } else if (res.status === 404 || code === 'FIGMA_FILE_NOT_FOUND' || code === 'FIGMA_NODE_NOT_FOUND') {
            errEl.textContent = '피그마 파일 또는 지정한 프레임(node-id)을 찾을 수 없습니다(404).';
          } else if (res.status === 429 || code === 'FIGMA_RATE_429') {
            errEl.textContent = '피그마 API 요청 한도를 초과했습니다(429). 잠시 후 다시 시도해 주세요.';
          } else if (code === 'INVALID_FIGMA_URL') {
            errEl.textContent = '올바른 피그마 프레임 URL(node-id 포함)을 입력해 주세요.';
          } else {
            errEl.textContent = '피그마 프레임을 가져오지 못했습니다. 프레임 URL(node-id 포함)과 토큰 권한을 확인해 주세요.';
          }
          return;
        }
        const finalUrl = await compressDataUrlIfNeeded(data.dataUrl);
        const ok = await loadDataUrlIntoSlot(target, data.fileName || 'figma-frame.png', finalUrl);
        if (ok) {
          $('#figmaBox').hidden = true;
          $('#figmaToggleBtn').setAttribute('aria-expanded', 'false');
          announce('피그마 프레임을 ' + vLabel(target) + ' 슬롯에 가져왔습니다.');
        }
      } catch (e) {
        errEl.textContent = '피그마 프레임을 가져오지 못했습니다. 네트워크 연결을 확인해 주세요.';
      } finally {
        btn.disabled = false; btn.textContent = '피그마 프레임 가져오기';
      }
    });
  }
  $('#addVersionBtn').addEventListener('click', async () => {
    if (locked()) return;
    let label = '', addedVid = '';
    if (room.id) {
      const m = await roomMutate('addVersion', {});
      if (!m) return;
      const keys = allVersions();
      addedVid = keys[keys.length - 1];
      label = vLabel(addedVid);
      images[addedVid] = { status: 'empty', src: null, w: 864, h: 1152 };
      ui.cmpB = addedVid;
    } else {
      const res = C.addVersion(state, '', new Date());
      if (res.error) { announce(res.error, true); return; }
      addedVid = res.version.id;
      label = res.version.label;
      images[addedVid] = { status: 'empty', src: null, w: 864, h: 1152 };
      ui.cmpB = addedVid;
      persistNow();
    }
    if (addedVid) uploadAddedVersions.push(addedVid);
    updateUploadPinNote();
    renderUploadSlots();
    renderHeader();
    announce(label + ' 슬롯을 추가했습니다. 시안 파일을 올려 주세요.');
  });
  document.addEventListener('paste', e => {
    if ($('#uploadModal').hidden || locked()) return;
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const item of items) {
      if (item.kind === 'file' && /^image\/(png|jpeg|webp)$/i.test(item.type)) {
        const blob = item.getAsFile();
        if (!blob) continue;
        e.preventDefault();
        const ext = item.type.includes('png') ? 'png' : item.type.includes('webp') ? 'webp' : 'jpg';
        const file = new File([blob], 'pasted-design.' + ext, { type: item.type });
        const keys = allVersions();
        const selVal = $('#importTargetVer') && $('#importTargetVer').value;
        const target = (selVal && keys.includes(selVal)) ? selVal : (keys.find(v => !pending[v] && versionIsEmpty(v)) || keys[keys.length - 1]);
        handleFiles(target, [file], () => announce('클립보드 이미지를 ' + vLabel(target) + ' 슬롯에 넣었습니다.'));
        return;
      }
    }
  });
  function handleFiles(v, files, onSuccess) {
    setSlotError(v, '');
    if (!files || !files.length) return;
    const failSlot = msg => { delete pending[v]; setSlotError(v, msg); renderUploadSlots(); };
    if (files.length > 1) { failSlot('한 번에 시안 한 장을 선택해 주세요.'); return; }
    const file = files[0];
    const metaErr = C.validateUploadMeta(file);
    if (metaErr) { failSlot(metaErr); return; }
    const reader = new FileReader();
    reader.onerror = () => failSlot('이미지를 읽을 수 없습니다. 다른 파일을 선택해 주세요.');
    reader.onload = () => {
      let url = String(reader.result || '');
      const ext = file.name.toLowerCase().split('.').pop();
      const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      if (!/^data:image\/(png|jpeg|webp);base64,/.test(url)) url = url.replace(/^data:[^;,]*;base64,/, 'data:' + mime + ';base64,');
      const structErr = validateImageDataUrl(url, file.name);
      if (structErr) { failSlot(structErr); return; }
      const im = new Image();
      im.onload = () => {
        if (!im.naturalWidth || !im.naturalHeight) { failSlot('이미지를 읽을 수 없습니다. 다른 파일을 선택해 주세요.'); return; }
        pending[v] = { name: file.name.split(/[\\/]/).pop(), url, w: im.naturalWidth, h: im.naturalHeight };
        renderUploadSlots();
        if (typeof onSuccess === 'function') onSuccess();
      };
      im.onerror = () => failSlot('이미지를 읽을 수 없습니다. 다른 파일을 선택해 주세요.');
      im.src = url;
    };
    reader.readAsDataURL(file);
  }
  $('#uploadApply').addEventListener('click', async () => {
    if (ui.busy.upload || locked()) return;
    const keys = allVersions();
    const pendingKeys = keys.filter(v => !!pending[v]);
    if (!pendingKeys.length) return;
    const done = [];
    ui.busy.upload = true;
    $('#uploadApply').disabled = true;
    const wasSynthetic = state.project.isSynthetic;
    const customName = ($('#upProjectName').value || '').trim().slice(0, 80);
    const pinModeEl = document.querySelector('input[name="upPinMode"]:checked');
    const shouldClearPins = state.pins.length > 0 && pinModeEl && pinModeEl.value === 'clear';
    const lastPending = pending[pendingKeys[pendingKeys.length - 1]];
    const firstFile = lastPending.name.replace(/\.[^.]+$/, '');

    if (room.id) {
      try {
        for (let i = 0; i < pendingKeys.length; i++) {
          const v = pendingKeys[i];
          const p = pending[v];
          const compressed = await compressDataUrlIfNeeded(p.url);
          const res = await fetch('/api/rooms/' + encodeURIComponent(room.id) + '/assets/' + v, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              editKey: room.editKey,
              dataUrl: compressed,
              fileName: p.name,
              width: p.w,
              height: p.h,
              clearPins: i === 0 && shouldClearPins,
              projectName: i === 0 ? (customName || (wasSynthetic ? (firstFile || '내 시안 프로젝트') : '')) : ''
            })
          });
          const body = await res.json();
          if (!res.ok) throw new Error(body.error || 'UPLOAD_FAILED');
          room.revision = body.revision;
          state = body.state;
          workspace.projects = [state];
          workspace.activeId = state.project.id;
          done.push(v);
          delete pending[v];
        }
        if (shouldClearPins) { ui.selected = null; ui.draft = null; ui.adjusting = null; }
        ui.view = done[done.length - 1];
        ui.cmpB = done[done.length - 1];
        if (ui.selected && !C.pinsInScope(state.pins, ui.view).some(x => x.id === ui.selected)) ui.selected = null;
        ensureComparePair();
        syncPinHash(ui.selected ? C.findPin(state, ui.selected) : null);
        saveViewContext();
        ui.scaleMode = 'auto'; ui.scale = null;
        uploadApplied = true;
        uploadAddedVersions = [];
        closeModal('uploadModal');
        await loadImages();
        render();
        announce(done.map(vLabel).join('·') + ' 시안을 적용했습니다.' + (shouldClearPins ? ' 기존 핀을 비웠습니다.' : ''));
      } catch (e) {
        announce('동기화에 실패했습니다. 다시 시도해 주세요.', true);
      } finally {
        ui.busy.upload = false;
        $('#uploadApply').disabled = false;
      }
      return;
    }

    const promo = C.promoteSyntheticProject(state, new Date(), projectIds());
    if (customName) state.project.name = customName;
    else if (wasSynthetic) state.project.name = firstFile || '내 시안 프로젝트';
    workspace.activeId = promo.newId;
    const pid = state.project.id;
    const idbTasks = [assetStore.migrateProjectId(promo.oldId, promo.newId)];

    if (shouldClearPins) {
      C.clearPins(state);
      ui.selected = null;
      ui.draft = null;
      ui.adjusting = null;
    }

    if (wasSynthetic) {
      for (const v of allVersions()) {
        const hasKeptPins = !shouldClearPins && state.pins.some(p => p.version === v);
        if (!pendingKeys.includes(v) && !hasKeptPins && state.versions[v] && state.versions[v].source === 'sample') {
          state.versions[v] = Object.assign({}, state.versions[v], { source: 'upload', fileName: '', src: null, summary: '', uploadedAtKst: '', uploadedAtIso: '' });
          images[v] = { status: 'empty', src: null, w: 864, h: 1152 };
        }
      }
    }
    for (const v of pendingKeys) {
      const p = pending[v];
      cacheFor(pid)[v] = p.url;
      state.versions[v] = Object.assign({}, state.versions[v], { source: 'upload', fileName: p.name, src: null, width: p.w, height: p.h, uploadedAtKst: C.kst(new Date(), false), uploadedAtIso: new Date().toISOString() });
      images[v] = { status: 'ok', src: p.url, w: p.w, h: p.h };
      idbTasks.push(assetStore.set(pid, v, p.url));
      done.push(v);
      delete pending[v];
    }
    if (done.length === 1) {
      ui.view = done[0];
    } else if (done.length > 1) {
      ui.view = done[done.length - 1];
    }
    ui.cmpB = done[done.length - 1];
    if (ui.selected && !C.pinsInScope(state.pins, ui.view).some(x => x.id === ui.selected)) ui.selected = null;
    ensureComparePair();
    ui.busy.upload = false;
    ui.scaleMode = 'auto';
    ui.scale = null;
    persistNow();
    syncPinHash(ui.selected ? C.findPin(state, ui.selected) : null);
    saveViewContext();
    uploadApplied = true;
    uploadAddedVersions = [];
    closeModal('uploadModal');
    render();
    Promise.all(idbTasks).then(() => renderSave());
    announce(done.map(vLabel).join('·') + ' 시안을 적용했습니다.' + (shouldClearPins ? ' 기존 핀을 비웠습니다.' : ''));
  });
  $('#uploadBtn').addEventListener('click', e => openUpload(e.currentTarget));

  // ---------- 승인 ----------
  const isApprovableVersion = v => !!(images[v] && images[v].status === 'ok' && state.versions[v] && (state.project.isSynthetic || state.versions[v].source !== 'sample'));
  function updateApproveThumb(resetAgree) {
    const checked = document.querySelector('input[name="apVersion"]:checked');
    const v = checked ? checked.value : 'v2';
    const im = images[v];
    const hasImg = !!(im && im.status === 'ok' && im.src);
    $('#apThumb').hidden = !hasImg;
    if (hasImg) { $('#apThumb').src = im.src; $('#apThumb').alt = imgAlt(v); }
    else { $('#apThumb').removeAttribute('src'); $('#apThumb').alt = ''; }
    if ($('#apThumbEmpty')) $('#apThumbEmpty').hidden = hasImg;
    $('#apThumbLabel').textContent = ui.clientMode
      ? vLabel(v)
      : (vLabel(v) + (state.versions[v] && state.versions[v].fileName ? ' · ' + state.versions[v].fileName : ' · 시안 미등록'));
    if (resetAgree === true) {
      if ($('#apAgree')) $('#apAgree').checked = false;
      if ($('#apAgreeErr')) $('#apAgreeErr').textContent = '';
    }
    const verOpenReq = C.openRequiredCountInVersion(state, v);
    const totalOpenReq = C.openRequiredCount(state);
    if ($('#approveWarn')) {
      $('#approveWarn').hidden = !totalOpenReq;
      if (totalOpenReq) {
        if (verOpenReq === totalOpenReq) {
          $('#approveWarn').textContent = totalOpenReq === 1
            ? ('선택 버전(' + vLabel(v) + ') 미해결 필수 수정 1건이 남아 있습니다. 확인 후 승인해 주세요.')
            : ('선택 버전(' + vLabel(v) + ') 미해결 필수 수정 ' + totalOpenReq + '건이 남아 있습니다. 확인 후 승인해 주세요.');
        } else {
          $('#approveWarn').textContent = (verOpenReq === 1 ? '선택 버전(' + vLabel(v) + ') 미해결 필수 수정 1건' : '선택 버전(' + vLabel(v) + ') 미해결 필수 수정 ' + verOpenReq + '건') +
            ' · 프로젝트 전체 ' + totalOpenReq + '건이 남아 있습니다. 확인 후 승인해 주세요.';
        }
      } else {
        $('#approveWarn').textContent = '';
      }
    }
    if ($('#apAgreeLabel')) {
      if (!totalOpenReq) {
        $('#apAgreeLabel').textContent = '선택한 버전(' + vLabel(v) + ')을 최종 시안으로 확정하며, 이후 신규 요청·범위 변경은 별도 일정 및 비용 협의로 진행됨을 확인합니다.';
      } else if (totalOpenReq === 1) {
        $('#apAgreeLabel').textContent = '미해결 필수 수정 1건(선택 버전 ' + verOpenReq + '건)을 인지한 상태로 선택한 버전(' + vLabel(v) + ')을 최종 확정하며, 승인 후 변경은 별도 협의로 진행됨을 확인합니다.';
      } else {
        $('#apAgreeLabel').textContent = '미해결 필수 수정 ' + totalOpenReq + '건(선택 버전 ' + verOpenReq + '건)을 인지한 상태로 선택한 버전(' + vLabel(v) + ')을 최종 확정하며, 승인 후 변경은 별도 협의로 진행됨을 확인합니다.';
      }
    }
    ui.approveSnap = { revision: room.revision, version: v, openRequired: totalOpenReq, pinSig: C.approvalPinSignature(state, v) };
  }
  function setFieldError(input, errEl, msg) {
    errEl.textContent = msg || '';
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }
  $('#approveBtn').addEventListener('click', e => {
    if (locked()) return;
    const keys = allVersions();
    const okKeys = keys.filter(isApprovableVersion);
    if (!okKeys.length) { announce('먼저 시안을 올려야 승인할 수 있습니다.', true); return; }
    const defVer = (C.isVersionId(ui.view) && okKeys.includes(ui.view)) ? ui.view : okKeys[okKeys.length - 1];
    const radioBox = $('#apVersionRadios');
    radioBox.textContent = '';
    for (const v of keys.slice().reverse()) {
      const ok = isApprovableVersion(v);
      radioBox.append(h('label', { class: 'radio' },
        h('input', { type: 'radio', name: 'apVersion', value: v, checked: v === defVer, disabled: !ok, onchange: () => updateApproveThumb(true) }),
        h('span', { id: 'apRadioLabel-' + v }, vLabel(v))));
    }
    $('#apName').value = (ui.me && ui.me.author) ? ui.me.author : '';
    if ($('#apEmail')) $('#apEmail').value = '';
    $('#apOrg').value = ''; $('#apNote').value = '';
    if ($('#apOptionalDetails')) $('#apOptionalDetails').open = !isMobile();
    if ($('#apAgree')) $('#apAgree').checked = false;
    setFieldError($('#apName'), $('#apNameErr'), '');
    if ($('#apEmail') && $('#apEmailErr')) setFieldError($('#apEmail'), $('#apEmailErr'), '');
    if ($('#apAgreeErr')) $('#apAgreeErr').textContent = '';
    $('#apFormErr').textContent = '';
    $('#approveConfirm').disabled = false; $('#approveConfirm').textContent = '최종 승인 확정';
    updateApproveThumb(false);
    openModal('approveModal', e.currentTarget, '#apName');
  });
  for (const r of $$('input[name="apVersion"]')) r.addEventListener('change', () => updateApproveThumb(true));
  $('#apName').addEventListener('input', () => { if (!C.isBlank($('#apName').value)) setFieldError($('#apName'), $('#apNameErr'), ''); });
  if ($('#apEmail') && $('#apEmailErr')) {
    $('#apEmail').addEventListener('input', () => {
      const val = $('#apEmail').value;
      if (C.isBlank(val) || C.isValidEmail(val)) setFieldError($('#apEmail'), $('#apEmailErr'), '');
    });
  }
  if ($('#apAgree')) $('#apAgree').addEventListener('change', () => { if ($('#apAgree').checked && $('#apAgreeErr')) $('#apAgreeErr').textContent = ''; });
  $('#approveModal form, #approveModal .modal').addEventListener('submit', async e => {
    e.preventDefault();
    if (ui.busy.approve || locked()) return;
    const checkedRadio = document.querySelector('input[name="apVersion"]:checked');
    const version = checkedRadio ? checkedRadio.value : 'v2';
    $('#apFormErr').textContent = '';
    if (!images[version] || images[version].status !== 'ok') { $('#apFormErr').textContent = '승인할 시안 이미지를 먼저 올려 주세요.'; return; }
    const input = { version, name: $('#apName').value, org: $('#apOrg').value, email: $('#apEmail') ? $('#apEmail').value : '', note: $('#apNote').value };
    if (C.isBlank(input.name)) { setFieldError($('#apName'), $('#apNameErr'), C.MSG.approverEmpty); $('#apName').focus(); return; }
    setFieldError($('#apName'), $('#apNameErr'), '');
    if ($('#apEmail') && $('#apEmailErr')) {
      if (!C.isBlank(input.email) && !C.isValidEmail(input.email)) {
        if ($('#apOptionalDetails')) $('#apOptionalDetails').open = true;
        setFieldError($('#apEmail'), $('#apEmailErr'), '올바른 이메일 형식을 입력해 주세요.');
        $('#apEmail').focus();
        return;
      }
      setFieldError($('#apEmail'), $('#apEmailErr'), '');
    }
    if ($('#apAgree') && !$('#apAgree').checked) {
      if ($('#apAgreeErr')) $('#apAgreeErr').textContent = '최종 확정 동의 체크박스를 선택해 주세요.';
      $('#apAgree').focus();
      return;
    }
    if ($('#apAgreeErr')) $('#apAgreeErr').textContent = '';
    ui.busy.approve = true;
    const btn = $('#approveConfirm'); btn.disabled = true; btn.textContent = '승인 기록 중…';
    const sha256 = await computeSha256(images[version].src);
    const fullInput = Object.assign({}, input, {
      sha256,
      expectedRevision: ui.approveSnap ? ui.approveSnap.revision : room.revision,
      expectedPinSig: ui.approveSnap ? ui.approveSnap.pinSig : C.approvalPinSignature(state, version)
    });
    let apObj;
    if (room.id) {
      const m = await roomMutate('approve', fullInput);
      if (m && m.conflict === 'CONFLICT_APPROVAL_STALE') {
        btn.disabled = false; btn.textContent = '최종 승인 확정'; ui.busy.approve = false;
        await loadImages();
        render();
        updateApproveThumb(true);
        $('#apFormErr').textContent = '승인 창을 열어 둔 사이 시안 또는 수정 요청이 변경되었습니다. 변경된 내역을 확인한 뒤 다시 동의해 주세요.';
        return;
      }
      if (!m) {
        btn.disabled = false; btn.textContent = '최종 승인 확정'; ui.busy.approve = false;
        $('#apFormErr').textContent = '승인을 기록하지 못했습니다. 다시 시도해 주세요.';
        return;
      }
      apObj = state.approval;
    } else {
      const prev = state.approval;
      const res = C.approve(state, fullInput, new Date());
      clearTimeout(saveTimer);
      if (res.errors) {
        state.approval = prev;
        btn.disabled = false; btn.textContent = '최종 승인 확정'; ui.busy.approve = false;
        $('#apFormErr').textContent = res.errors.version || '승인을 기록하지 못했습니다. 다시 시도해 주세요.';
        return;
      }
      const recHash = await computeTextSha256(C.approvalCanonicalPayload(state));
      if (recHash) state.approval.recordSha256 = recHash;
      if (!persistNow()) {
        state.approval = prev;
        btn.disabled = false; btn.textContent = '최종 승인 확정'; ui.busy.approve = false;
        $('#apFormErr').textContent = '승인을 기록하지 못했습니다. 다시 시도해 주세요.';
        return;
      }
      apObj = state.approval;
    }
    ui.view = apObj.version; ui.scaleMode = 'auto'; ui.scale = null; ui.draft = null; ui.adjusting = null;
    guardClicks(400);
    closeModal('approveModal', false);
    render();
    $('#printBtn').focus();
    announce('최종 승인 완료 (' + vLabel(version) + ') · ' + fmtTime(apObj.approvedAtKst, apObj.approvedAtIso, true));
    ui.busy.approve = false;
  });
  $('#unlockBtn').addEventListener('click', e => {
    openConfirm({
      title: '승인 잠금을 해제할까요?',
      desc: '현재 승인이 해제되며, 해제자와 사유는 승인 감사 이력에 영구 기록됩니다.',
      ok: '잠금 해제', withReason: true, requireActor: true, requireReason: true, opener: e.currentTarget,
      onOk: (reason, actor) => {
        const by = actor.trim();
        if (room.id) {
          roomMutate('unlock', { reason, by }).then(m => { if (m) { render(); $('#approveBtn').focus(); announce('승인 잠금을 해제했습니다.'); } });
          return false;
        }
        C.unlock(state, reason, new Date(), by); save(); render(); $('#approveBtn').focus(); announce('승인 잠금을 해제했습니다.'); return false;
      }
    });
  });

  // ---------- 승인서 ----------
  function renderPrintSheet() {
    const sheet = $('#printSheet');
    sheet.textContent = '';
    const a = state.approval;
    const ok = locked() && images[a.version] && images[a.version].status === 'ok';
    document.body.classList.toggle('has-approval', !!ok);
    if (!locked()) return;
    const dash = s => (s && String(s).trim()) ? s : '—';
    const synthetic = state.project.isSynthetic && a.asset && a.asset.source === 'sample';
    const apTime = fmtTime(a.approvedAtKst, a.approvedAtIso, true);
    const rows = a.snapshot.map(p => h('tr', null,
      h('td', { class: 'num' }, String(p.number)), h('td', null, C.LABEL.version[p.version]), h('td', null, C.LABEL.priority[p.priority]),
      h('td', null, C.LABEL.status[p.status]), h('td', { class: 'num' }, C.fmtPct(p.x) + ', ' + C.fmtPct(p.y)),
      h('td', null, p.author + ' (' + C.LABEL.role[p.role] + ') · ' + fmtTime(p.createdAtKst, p.createdAtIso, false) + '\n' + p.body),
      h('td', null, p.replies.length ? p.replies.map(r => r.author + ' (' + C.LABEL.role[r.role] + '): ' + r.body).join('\n') : '—')));
    const overlayPins = a.snapshot.filter(p => p.version === a.version);
    const thumbContent = ok
      ? h('div', { class: 'ps-thumb-frame' },
          h('img', { src: images[a.version].src, alt: imgAlt(a.version) }),
          overlayPins.map(p => h('span', {
            class: 'ps-pin ' + pinCls(p),
            style: { left: p.x + '%', top: p.y + '%' }
          }, String(p.number))))
      : h('p', null, '승인 시안 이미지를 열 수 없습니다.');
    const apProj = a.project || state.project;
    const dlItems = [
      h('dt', null, '클라이언트'), h('dd', null, dash(apProj.client)),
      h('dt', null, '에이전시'), h('dd', null, dash(apProj.agency)),
      h('dt', null, '승인 버전'), h('dd', null, (a.versionLabel || vLabel(a.version)) + ' (' + a.asset.fileName + ', ' + a.asset.width + ' × ' + a.asset.height + ' px)'),
      h('dt', null, '승인자'), h('dd', null, a.approverName + (a.approverOrg ? ' · ' + a.approverOrg : '') + (a.approverEmail ? ' <' + a.approverEmail + '>' : '')),
      h('dt', null, '승인 시각'), h('dd', null, apTime),
      h('dt', null, '승인 메모'), h('dd', null, dash(a.note)),
      h('dt', null, '미해결 필수'), h('dd', null, '승인 당시 ' + a.openRequiredAtApproval + '건'),
      h('dt', null, '승인 ID'), h('dd', null, a.id + (a.asset && a.asset.sha256 ? ' · SHA-256 ' + a.asset.sha256.slice(0, 16) : ''))
    ];
    const hist = Array.isArray(state.approvalHistory) ? state.approvalHistory : [];
    const auditEl = hist.length > 1
      ? h('div', { class: 'ps-audit' },
          h('strong', null, '승인·잠금해제 이력 (' + hist.length + '건)'),
          h('ul', null, hist.map(ev => h('li', { class: 'num' },
            (ev.type === 'unlocked' ? '[UNLOCK] ' + ev.previousId : '[APPROVED] ' + ev.id) + ' · ' + fmtTime(ev.atKst, ev.atIso, true) + (ev.by ? ' · ' + ev.by : '') + (ev.reason ? ' · ' + ev.reason : '')))))
      : null;
    const repeatHead = a.snapshot.length > 8
      ? h('tr', { class: 'ps-repeat-head' }, h('th', { colspan: '7' }, apProj.name + ' · ' + a.id + (a.asset && a.asset.sha256 ? ' · SHA-256 ' + a.asset.sha256.slice(0, 16) : '')))
      : null;
    sheet.append(...[
      h('h1', null, '최종 시안 승인서'),
      h('p', { class: 'ps-sub' }, apProj.name),
      h('p', { class: 'ps-tags' }, synthetic ? h('span', { class: 'ps-syn' }, '가상 예시 시안') : null, h('span', { class: 'ps-note' }, room.id ? '시안체크 · 실시간 클라우드 검수 룸' : '시안체크 · 브라우저 로컬 검수')),
      h('div', { class: 'ps-grid' },
        h('dl', null, ...dlItems),
        h('div', { class: 'ps-thumb' }, thumbContent, h('p', null, (a.versionLabel || vLabel(a.version)) + (overlayPins.length ? ' · 핀 ' + overlayPins.length + '건 위치 표시' : '')))),
      h('h2', null, '수정 내역 (' + a.snapshot.length + '건)'),
      a.snapshot.length
        ? h('table', null, h('thead', null, repeatHead, h('tr', null, ['핀 번호', '버전', '유형', '상태', '좌표 (%)', '요청 내용', '답글'].map(t => h('th', null, t)))), h('tbody', null, rows))
        : h('p', null, '수정 내역이 없습니다.'),
      auditEl,
      h('div', { class: 'ps-footer' },
        h('p', null, '본 최종 시안 승인서에 기재된 버전과 수정 내역을 기준으로 디자인을 확정합니다. 승인 확정 이후 발생하는 신규 요청·범위 변경은 별도 일정 및 비용 협의로 진행됩니다.'),
        h('p', { class: 'ps-sign num' },
          '승인자 확인: ' + a.approverName + (a.approverOrg ? ' (' + a.approverOrg + ')' : '') + ' · ',
          h('span', { class: 'nowrap' }, '승인 시각: ' + apTime), ' · ',
          h('span', { class: 'nowrap' }, '승인 ID: ' + a.id)))
    ].filter(Boolean));
  }
  $('#printBtn').addEventListener('click', () => {
    const a = state.approval;
    if (!locked()) return;
    if (!images[a.version] || images[a.version].status !== 'ok') { announce('승인 시안 이미지를 열 수 없습니다. 이미지가 포함된 JSON 백업을 불러와 주세요.', true); return; }
    renderPrintSheet();
    window.SiancheckDemo.apply($('#printSheet'));      // 인쇄 창은 화면 변경 알림보다 먼저 열린다
    announce('인쇄 대화상자에서 PDF로 저장할 수 있습니다.');
    window.print();
  });

  // ---------- 요약 복사 · 클라이언트 모드 · 이전 버전 미해결 핀 ----------
  function copyText(text) {
    window.__siancheck.lastCopiedSummary = text;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    const ta = h('textarea', { readonly: true, style: { position: 'fixed', left: '-9999px', top: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* 무시 */ }
    ta.remove();
  }
  $('#copySummaryBtn').addEventListener('click', () => {
    const text = C.formatShareSummary(state, ui.view, ui.view === 'v2' && ui.showPrevOpen);
    copyText(text).then(() => announce('카톡·이메일용 검수 요약을 복사했습니다.'));
  });
  $('#clientModeBtn').addEventListener('click', () => {
    ui.clientMode = !ui.clientMode;
    if (ui.clientMode && !ui.me) {
      ui.composer.role = 'client';
      ui.replyMe.role = 'client';
    } else if (!ui.clientMode && !ui.me) {
      ui.composer.role = 'designer';
      ui.replyMe.role = 'designer';
    }
    render();
    announce(ui.clientMode ? '클라이언트 검토 모드로 전환했습니다. (기본 역할: 클라이언트)' : '에이전시 모드로 돌아왔습니다.');
  });
  $('#showPrevOpen').addEventListener('change', e => {
    ui.showPrevOpen = !!e.target.checked;
    render();
  });

  // ---------- CSV / JSON ----------
  $('#csvBtn').addEventListener('click', () => {
    try {
      const csv = C.toCSV(state.pins, state, DEMO_LANG);
      download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), window.SiancheckDemo.fileName('시안체크-' + state.project.id + '-수정내역.csv'));
      announce(state.pins.length ? '수정 내역 CSV를 내려받았습니다.' : '수정 내역 0건을 내려받았습니다.');
    } catch (e) { announce('CSV를 만들지 못했습니다. 다시 시도해 주세요.', true); }
  });
  function closeMenu(focusBtn) {
    $('#jsonMenu').hidden = true; $('#jsonBtn').setAttribute('aria-expanded', 'false');
    if (focusBtn) $('#jsonBtn').focus();
  }
  $('#jsonBtn').addEventListener('click', () => {
    const open = $('#jsonMenu').hidden;
    $('#jsonMenu').hidden = !open; $('#jsonBtn').setAttribute('aria-expanded', String(open));
    if (open) $('#jsonExport').focus();
  });
  $('#jsonMenu').addEventListener('keydown', e => {
    const items = [$('#jsonExport'), $('#jsonExportAll'), $('#jsonImport')].filter(el => el && !el.hidden && el.offsetParent !== null);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
    else if (e.key === 'Tab') closeMenu(false);
  });
  document.addEventListener('click', e => { if (!$('#jsonMenu').hidden && !e.target.closest('.menu-wrap')) closeMenu(false); });
  $('#jsonExport').addEventListener('click', () => {
    closeMenu(true);
    const now = new Date();
    const backup = C.makeBackup(state, cacheFor(state.project.id), now);
    const stamp = C.kst(now, false).replace(/[-: ]|KST/g, '').slice(0, 12);
    download(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }), window.SiancheckDemo.fileName('시안체크-' + state.project.id + '-백업-' + stamp + '.json'));
    announce('현재 프로젝트 JSON 백업을 내보냈습니다.');
  });
  $('#jsonExportAll').addEventListener('click', async () => {
    if (room.id) return;
    closeMenu(true);
    const now = new Date();
    const imgMap = {};
    for (const p of workspace.projects) {
      const pid = p.project.id;
      imgMap[pid] = {};
      for (const v of C.versionKeys(p)) {
        if (p.versions[v].source === 'upload' && p.versions[v].fileName) {
          imgMap[pid][v] = cacheFor(pid)[v] || await assetStore.get(pid, v);
        }
      }
    }
    const backup = C.makeWorkspaceBackup(workspace, imgMap, now);
    const stamp = C.kst(now, false).replace(/[-: ]|KST/g, '').slice(0, 12);
    download(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }), window.SiancheckDemo.fileName('시안체크-전체워크스페이스-백업-' + stamp + '.json'));
    announce('전체 워크스페이스(' + workspace.projects.length + '건) 백업을 내보냈습니다.');
  });
  let pendingImport = null;
  function decodeImageOk(src) {
    return new Promise(resolve => {
      const im = new Image();
      im.onload = () => resolve(im.naturalWidth > 0 && im.naturalHeight > 0);
      im.onerror = () => resolve(false);
      im.src = src;
    });
  }
  async function verifyBackupIntegrity(res) {
    const items = res.kind === 'workspace' ? res.projects : [{ state: res.state, images: res.images }];
    for (const item of items) {
      const s = item.state;
      const imgs = item.images || {};
      for (const v of C.versionKeys(s)) {
        if (imgs[v]) {
          const structErr = validateImageDataUrl(imgs[v], s.versions[v] && s.versions[v].fileName);
          if (structErr) return '백업에 포함된 이미지 데이터가 손상되어 불러올 수 없습니다.';
          const ok = await decodeImageOk(imgs[v]);
          if (!ok) return '백업에 포함된 이미지 데이터가 손상되어 불러올 수 없습니다.';
        }
      }
      if (C.isLocked(s)) {
        const a = s.approval;
        const ver = s.versions[a.version];
        if (!ver) return '백업의 승인 무결성 검증에 실패해 불러올 수 없습니다.';
        const src = ver.source === 'upload' ? imgs[a.version] : (ver.source === 'sample' ? (ver.src || ('assets/' + ver.fileName)) : ver.src);
        if (ver.source === 'upload' && !src) return '승인된 시안 이미지가 누락되어 백업을 불러올 수 없습니다.';
        if (a.asset && a.asset.sha256 && src) {
          const actual = await computeSha256(src);
          if (actual && actual !== a.asset.sha256) {
            return '백업의 승인 파일 해시(SHA-256)가 일치하지 않아 불러올 수 없습니다.';
          }
        }
        if (a.recordSha256) {
          const actualRec = await computeTextSha256(C.approvalCanonicalPayload(s));
          if (actualRec && actualRec !== a.recordSha256) {
            return '백업의 승인 기록 무결성(당사자·프로젝트·내역)이 변경되어 불러올 수 없습니다.';
          }
        }
      }
    }
    return null;
  }
  function validateImportMode() {
    if (!pendingImport) {
      $('#importApply').disabled = true;
      if ($('#importWarn')) $('#importWarn').hidden = true;
      if ($('#importWsConfirmWrap')) $('#importWsConfirmWrap').hidden = true;
      return;
    }
    $('#importErr').textContent = '';
    if (pendingImport.kind === 'workspace') {
      $('#importModeGroup').hidden = true;
      if ($('#importWsModeGroup')) $('#importWsModeGroup').hidden = false;
      $('#importFile').textContent = $('#importFile').dataset.fname + ' · 전체 워크스페이스 (' + pendingImport.projects.length + '건)';
      const canMerge = (workspace.projects.length + pendingImport.projects.length) <= C.MAX_PROJECTS;
      const mergeRadio = document.querySelector('input[name="importWsMode"][value="merge"]');
      const overRadio = document.querySelector('input[name="importWsMode"][value="overwrite"]');
      if (mergeRadio && overRadio) {
        mergeRadio.disabled = !canMerge;
        if (!canMerge && mergeRadio.checked) overRadio.checked = true;
      }
      const wsMode = (document.querySelector('input[name="importWsMode"]:checked') || {}).value || (canMerge ? 'merge' : 'overwrite');
      if (wsMode === 'overwrite') {
        const exCount = workspace.projects.length;
        const apCount = workspace.projects.filter(C.isLocked).length;
        if ($('#importWarn')) {
          $('#importWarn').hidden = false;
          $('#importWarn').textContent = '주의: 기존 프로젝트 ' + exCount + '건' + (apCount ? '(승인 완료 ' + apCount + '건 포함)' : '') + '이 모두 삭제되고 백업으로 대체됩니다.';
        }
        if ($('#importWsConfirmWrap')) $('#importWsConfirmWrap').hidden = false;
        $('#importApply').disabled = !($('#importWsConfirm') && $('#importWsConfirm').checked);
      } else {
        if ($('#importWarn')) $('#importWarn').hidden = true;
        if ($('#importWsConfirmWrap')) $('#importWsConfirmWrap').hidden = true;
        $('#importApply').disabled = false;
      }
      return;
    }
    $('#importModeGroup').hidden = false;
    if ($('#importWsModeGroup')) $('#importWsModeGroup').hidden = true;
    if ($('#importWarn')) $('#importWarn').hidden = true;
    if ($('#importWsConfirmWrap')) $('#importWsConfirmWrap').hidden = true;
    const mode = (document.querySelector('input[name="importMode"]:checked') || {}).value || 'add';
    if (mode === 'add' && workspace.projects.length >= C.MAX_PROJECTS) {
      $('#importErr').textContent = C.MSG.projectLimit;
      $('#importApply').disabled = true;
      return;
    }
    if (mode === 'replace' && locked()) {
      const sa = pendingImport.state.approval;
      if (!(sa.status === 'approved' && sa.id === state.approval.id)) {
        $('#importErr').textContent = '승인 잠금을 해제한 뒤 현재 프로젝트에 덮어쓸 수 있습니다.';
        $('#importApply').disabled = true;
        return;
      }
    }
    $('#importApply').disabled = false;
  }
  for (const r of $$('input[name="importMode"]')) r.addEventListener('change', validateImportMode);
  for (const r of $$('input[name="importWsMode"]')) r.addEventListener('change', () => {
    if ($('#importWsConfirm')) $('#importWsConfirm').checked = false;
    validateImportMode();
  });
  if ($('#importWsConfirm')) $('#importWsConfirm').addEventListener('change', validateImportMode);
  $('#jsonImport').addEventListener('click', () => {
    if (room.id) return;
    closeMenu(false);
    pendingImport = null;
    $('#importModeGroup').hidden = false;
    if ($('#importWsModeGroup')) $('#importWsModeGroup').hidden = true;
    if ($('#importWarn')) $('#importWarn').hidden = true;
    if ($('#importWsConfirmWrap')) $('#importWsConfirmWrap').hidden = true;
    if ($('#importWsConfirm')) $('#importWsConfirm').checked = false;
    const mergeRadio = document.querySelector('input[name="importWsMode"][value="merge"]');
    if (mergeRadio) mergeRadio.checked = true;
    const canAdd = workspace.projects.length < C.MAX_PROJECTS;
    const addRadio = document.querySelector('input[name="importMode"][value="add"]');
    const repRadio = document.querySelector('input[name="importMode"][value="replace"]');
    if (addRadio && repRadio) {
      addRadio.disabled = !canAdd;
      if (canAdd) addRadio.checked = true; else repRadio.checked = true;
    }
    $('#importErr').textContent = ''; $('#importFile').textContent = ''; $('#importFile').dataset.fname = ''; $('#importApply').disabled = true;
    openModal('importModal', $('#jsonBtn'));
  });
  $('#importInput').addEventListener('change', () => {
    const f = $('#importInput').files[0];
    $('#importInput').value = '';
    pendingImport = null; $('#importApply').disabled = true; $('#importErr').textContent = '';
    if ($('#importWarn')) $('#importWarn').hidden = true;
    if ($('#importWsConfirmWrap')) $('#importWsConfirmWrap').hidden = true;
    if ($('#importWsConfirm')) $('#importWsConfirm').checked = false;
    if (!f) return;
    $('#importFile').dataset.fname = f.name;
    $('#importFile').textContent = f.name;
    const reader = new FileReader();
    reader.onerror = () => { $('#importErr').textContent = C.MSG.backupBroken; };
    reader.onload = async () => {
      const res = C.parseBackup(String(reader.result || ''));
      if (res.error) { $('#importErr').textContent = res.error; return; }
      const integrityErr = await verifyBackupIntegrity(res);
      if (integrityErr) { $('#importErr').textContent = integrityErr; return; }
      pendingImport = res;
      validateImportMode();
    };
    reader.readAsText(f);
  });
  $('#importApply').addEventListener('click', () => {
    if (room.id || !pendingImport) return;
    const res = pendingImport; pendingImport = null;
    const idbTasks = [];
    if (res.kind === 'workspace') {
      const wsMode = (document.querySelector('input[name="importWsMode"]:checked') || {}).value || 'merge';
      if (wsMode === 'merge') {
        if ((workspace.projects.length + res.projects.length) > C.MAX_PROJECTS) {
          pendingImport = res;
          $('#importErr').textContent = C.MSG.projectLimit;
          return;
        }
        let firstAddedId = null;
        for (const item of res.projects) {
          const imported = item.state;
          if (projectIds().includes(imported.project.id)) imported.project.id = C.makeProjectId(new Date(), projectIds());
          workspace.projects.push(imported);
          const pid = imported.project.id;
          if (!firstAddedId) firstAddedId = pid;
          for (const v of C.versionKeys(imported)) {
            if (item.images[v]) {
              cacheFor(pid)[v] = item.images[v];
              idbTasks.push(assetStore.set(pid, v, item.images[v]));
            }
          }
        }
        if (firstAddedId) workspace.activeId = firstAddedId;
        syncActiveState();
        const keys = allVersions();
        Object.assign(ui, { selected: null, draft: null, adjusting: null, scaleMode: 'auto', scale: null, view: locked() ? state.approval.version : keys[keys.length - 1], filter: 'all', search: '', missingWarned: false });
        ensureComparePair();
        syncPinHash(null);
        persistNow();
        closeModal('importModal');
        Promise.all(idbTasks).then(() => loadImages()).then(() => announce('워크스페이스 백업 ' + res.projects.length + '건을 병합 추가했습니다.'));
        return;
      }
      if (!($('#importWsConfirm') && $('#importWsConfirm').checked)) {
        pendingImport = res;
        validateImportMode();
        return;
      }
      for (const oldP of workspace.projects) {
        delete uploadCache[oldP.project.id];
        idbTasks.push(assetStore.removeProject(oldP.project.id));
      }
      workspace = {
        schema: C.WORKSPACE_SCHEMA,
        activeId: res.activeId,
        projects: res.projects.map(item => item.state)
      };
      for (const item of res.projects) {
        const pid = item.state.project.id;
        for (const v of C.versionKeys(item.state)) {
          if (item.images[v]) {
            cacheFor(pid)[v] = item.images[v];
            idbTasks.push(assetStore.set(pid, v, item.images[v]));
          }
        }
      }
      syncActiveState();
      const keys = allVersions();
      Object.assign(ui, { selected: null, draft: null, adjusting: null, scaleMode: 'auto', scale: null, view: locked() ? state.approval.version : keys[keys.length - 1], filter: 'all', search: '', missingWarned: false });
      ensureComparePair();
      syncPinHash(null);
      persistNow();
      closeModal('importModal');
      Promise.all(idbTasks).then(() => loadImages()).then(() => announce('전체 워크스페이스(' + workspace.projects.length + '건)를 복원했습니다.'));
      return;
    }
    const mode = (document.querySelector('input[name="importMode"]:checked') || {}).value || 'add';
    const imported = res.state;
    if (mode === 'add') {
      if (projectIds().includes(imported.project.id)) imported.project.id = C.makeProjectId(new Date(), projectIds());
      const added = C.addProjectToWorkspace(workspace, imported);
      if (added.error) { $('#importErr').textContent = added.error; return; }
      syncActiveState();
    } else {
      const idx = workspace.projects.findIndex(p => p.project.id === state.project.id);
      const oldId = state.project.id;
      const otherIds = workspace.projects.filter((_, i) => i !== idx).map(p => p.project.id);
      if (otherIds.includes(imported.project.id)) imported.project.id = C.makeProjectId(new Date(), otherIds);
      if (idx >= 0) workspace.projects[idx] = imported;
      else workspace.projects.unshift(imported);
      workspace.activeId = imported.project.id;
      syncActiveState();
      delete uploadCache[oldId];
      idbTasks.push(assetStore.removeProject(oldId));
    }
    const pid = state.project.id;
    for (const v of C.versionKeys(state)) {
      cacheFor(pid)[v] = res.images[v] || null;
      if (res.images[v]) idbTasks.push(assetStore.set(pid, v, res.images[v]));
    }
    const keys = allVersions();
    Object.assign(ui, { selected: null, draft: null, adjusting: null, scaleMode: 'auto', scale: null, view: locked() ? state.approval.version : keys[keys.length - 1], filter: 'all', search: '', missingWarned: false });
    ensureComparePair();
    syncPinHash(null);
    persistNow();
    closeModal('importModal');
    Promise.all(idbTasks).then(() => loadImages()).then(() => announce(mode === 'add' ? 'JSON 백업을 새 프로젝트로 추가했습니다.' : 'JSON 백업을 불러왔습니다.'));
  });

  // ---------- 도구 · 휠 줌 · 패닝 · 단축키 ----------
  function setTool(next) {
    if (next === 'pin' && locked()) return;
    ui.tool = next === 'pan' ? 'pan' : 'pin';
    renderToolbar();
  }
  const blurPtr = e => { if (e && e.detail > 0 && e.currentTarget) e.currentTarget.blur(); };
  $('#modePin').addEventListener('click', e => { setTool('pin'); blurPtr(e); });
  $('#modePan').addEventListener('click', e => { setTool('pan'); blurPtr(e); });
  $('#zoomIn').addEventListener('click', e => { setScale(currentScale() * 1.25, 'custom'); blurPtr(e); });
  $('#zoomOut').addEventListener('click', e => { setScale(currentScale() / 1.25, 'custom'); blurPtr(e); });
  $('#zoomFitW').addEventListener('click', e => { setScale(null, 'fit-width'); blurPtr(e); });
  $('#zoomFit').addEventListener('click', e => { setScale(null, isMobile() ? 'fit-width' : 'fit-page'); blurPtr(e); });
  $('#zoom100').addEventListener('click', e => { setScale(1, 'custom'); blurPtr(e); });
  $('#togglePins').addEventListener('click', e => { ui.showPins = !ui.showPins; render(); blurPtr(e); });

  const canvasScroll = $('#canvasScroll');
  canvasScroll.addEventListener('scroll', syncSplitHandleY, { passive: true });
  canvasScroll.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setScale(currentScale() * factor, 'custom', { clientX: e.clientX, clientY: e.clientY });
  }, { passive: false });

  let panState = null;
  canvasScroll.addEventListener('pointerdown', e => {
    const usePan = (e.button === 1) || (e.button === 0 && isPanActive());
    if (!usePan) return;
    if (e.target.closest('.split-handle, .split-hit, .frame-msg button')) return;
    e.preventDefault();
    panState = { id: e.pointerId, sx: e.clientX, sy: e.clientY, sl: canvasScroll.scrollLeft, st: canvasScroll.scrollTop, moved: false };
    canvasScroll.setPointerCapture(e.pointerId);
    $('#canvasRegion').classList.add('is-panning');
  });
  canvasScroll.addEventListener('pointermove', e => {
    if (!panState || panState.id !== e.pointerId) return;
    const dx = e.clientX - panState.sx, dy = e.clientY - panState.sy;
    if (!panState.moved && Math.hypot(dx, dy) > 3) panState.moved = true;
    canvasScroll.scrollLeft = panState.sl - dx;
    canvasScroll.scrollTop = panState.st - dy;
  });
  function endPan(e) {
    if (!panState || (e && panState.id !== e.pointerId)) return;
    const wasMoved = panState.moved;
    panState = null;
    $('#canvasRegion').classList.remove('is-panning');
    if (wasMoved || isPanActive()) {
      ui.suppressClick = true;
      setTimeout(() => { ui.suppressClick = false; }, 0);
    }
  }
  canvasScroll.addEventListener('pointerup', endPan);
  canvasScroll.addEventListener('pointercancel', endPan);

  document.addEventListener('keydown', e => {
    if (modalStack.length || isTypingTarget(e.target)) return;
    if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.target && e.target.closest('button, a, [role="slider"]')) return;
      e.preventDefault();
      if (!ui.spacePan) { ui.spacePan = true; renderToolbar(); }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'h') { e.preventDefault(); setTool(ui.tool === 'pan' ? 'pin' : 'pan'); }
    else if (k === 'p') { e.preventDefault(); setTool('pin'); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); setScale(currentScale() * 1.25, 'custom'); }
    else if (e.key === '-') { e.preventDefault(); setScale(currentScale() / 1.25, 'custom'); }
    else if (e.key === '0') { e.preventDefault(); setScale(null, 'auto'); }
    else if (e.key === '1') { e.preventDefault(); setScale(1, 'custom'); }
    else if (e.key === '?') { e.preventDefault(); if ($('#shortcutsModal')) openModal('shortcutsModal', $('#shortcutsBtn')); }
  });
  document.addEventListener('keyup', e => {
    if (e.code === 'Space' && ui.spacePan) { ui.spacePan = false; renderToolbar(); }
  });
  window.addEventListener('blur', () => {
    if (ui.spacePan) { ui.spacePan = false; renderToolbar(); }
  });
  $('#resetBtn').addEventListener('click', e => {
    if (locked()) return;
    openConfirm({
      title: '예시 데이터로 초기화', desc: '현재 프로젝트의 시안과 수정 내역이 예시 데이터로 바뀝니다. 필요한 경우 먼저 JSON으로 백업해 주세요.', ok: '초기화', opener: e.currentTarget,
      onOk: () => {
        const idx = workspace.projects.findIndex(p => p.project.id === state.project.id);
        const oldId = state.project.id;
        const fresh = C.initialState(SAMPLE);
        const otherIds = workspace.projects.filter((_, i) => i !== idx).map(p => p.project.id);
        if (otherIds.includes(fresh.project.id)) fresh.project.id = C.makeProjectId(new Date(), otherIds);
        if (idx >= 0) workspace.projects[idx] = fresh;
        else workspace.projects.unshift(fresh);
        workspace.activeId = fresh.project.id;
        syncActiveState();
        delete uploadCache[oldId];
        const keep = { me: ui.me };
        Object.assign(ui, freshUi(), keep);
        syncPinHash(null);
        persistNow();
        assetStore.removeProject(oldId).then(() => loadImages()).then(() => { $('#resetBtn').focus(); announce('예시 데이터로 초기화했습니다.'); });
        return false;
      }
    });
  });

  // 건너뛰기 링크: 영역 안의 첫 조작 요소로 초점을 옮긴다 (영역 컨테이너는 클릭으로 초점을 가져가지 않도록 tabindex를 두지 않음)
  for (const a of $$('.skip')) a.addEventListener('click', e => {
    e.preventDefault();
    const target = a.getAttribute('href') === '#canvasRegion' ? document.querySelector('.frame') : $('#csvBtn');
    if (target) { target.focus(); target.scrollIntoView({ block: 'nearest' }); }
  });

  // ---------- 그룹 · 다중 버전 선택 · KPI 필터 · 검색 ----------
  for (const b of $$('#versionGroup .seg')) b.addEventListener('click', () => setView(b.dataset.view));
  $('#versionSelect').addEventListener('change', e => setView(e.target.value));
  $('#versionSelect').addEventListener('click', e => { if (!C.isVersionId(ui.view)) setView(e.target.value); });
  $('#cmpLeft').addEventListener('change', e => { ui.cmpA = e.target.value; if (ui.cmpA === ui.cmpB) { const alt = allVersions().find(k => k !== ui.cmpA); if (alt) ui.cmpB = alt; } saveViewContext(); render(); });
  $('#cmpRight').addEventListener('change', e => { ui.cmpB = e.target.value; if (ui.cmpA === ui.cmpB) { const alt = allVersions().find(k => k !== ui.cmpB); if (alt) ui.cmpA = alt; } saveViewContext(); render(); });
  for (const b of $$('#filterGroup .ft')) b.addEventListener('click', () => { ui.filter = b.dataset.filter; saveViewContext(); render(); });
  for (const b of $$('#summary .kpi-btn')) b.addEventListener('click', () => { ui.filter = b.dataset.kpi; saveViewContext(); render(); });
  if ($('#pinSort')) $('#pinSort').addEventListener('change', e => { ui.sort = e.target.value; saveViewContext(); renderPanel(); });
  $('#pinSearch').addEventListener('input', e => { ui.search = e.target.value; saveViewContext(); renderCanvas(); renderPanel(); });
  $('#pinSearchClear').addEventListener('click', () => { ui.search = ''; saveViewContext(); renderCanvas(); renderPanel(); $('#pinSearch').focus(); });
  rovingGroup('#versionGroup', '.seg');
  rovingGroup('#filterGroup', '.ft');

  // DOM 순서를 화면 순서와 맞춘다.
  // 모바일: 1줄 워드마크·승인, 2줄 버전 세그먼트, 업로드·요금은 캔버스 메타 줄
  // 데스크톱 승인 잠금: 쓸 수 없는 업로드 버튼을 헤더에서 빼 '승인 잠금 해제' 옆에 둔다
  function placeHeader() {
    const bar = $('#topbar'), versions = $('#versionGroup'), actions = $('#secondaryActions'), approve = $('#approveGroup');
    const meta = $('#metaRight'), unlock = $('#unlockBtn'), upload = $('#uploadBtn');
    const liveBadge = $('#liveBadge'), demoBar = $('.demo-bar'), guestLang = $('#guestLang');
    // 이미 제자리면 옮기지 않아 초점을 유지한다
    const put = (parent, el, before) => { if (parent && el && (el.parentNode !== parent || el.nextElementSibling !== before)) parent.insertBefore(el, before); };
    if (isMobile()) { put(bar, versions, null); put(bar, approve, versions); put(meta, actions, unlock); }
    else { put(bar, approve, null); put(bar, actions, approve); put(bar, versions, actions); }
    if (locked() && !isMobile()) put(meta, upload, unlock);
    else put(actions, upload, $('#shareBtn') || $('#clientModeBtn'));
    // 라이브 룸에서는 .demo-bar가 숨겨지므로 실시간 배지를 캔버스 좌상단(데스크톱) 또는 메타 바(모바일)에 통합해 헤더 여유를 확보한다
    const isLiveRoom = !!room.id;
    const metaLeft = $('.meta-left');
    if (isLiveRoom && liveBadge) {
      if (isMobile()) put(meta, liveBadge, actions);
      else put(metaLeft, liveBadge, null);
    } else if (demoBar && liveBadge) {
      put(demoBar, liveBadge, demoBar.querySelector('[data-trial]'));
    }
  }
  mqMobile.addEventListener('change', () => { if (booted) render(); });
  let rz;
  window.addEventListener('resize', () => { if (!booted) return; cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { if (ui.scaleMode !== 'custom') renderCanvas(); else syncSplitHandleY(); updateLiveBadge(); }); });

  // ---------- 시작 ----------
  workspace = loadStoredWorkspace();
  syncActiveState();
  function finishBoot() {
    const hashInfo = parsePinHash();
    let missingHashProject = false;
    if (!room.id && hashInfo && hashInfo.projectId && hashInfo.projectId !== state.project.id) {
      if (workspace.projects.some(p => p.project.id === hashInfo.projectId)) {
        workspace.activeId = hashInfo.projectId;
        syncActiveState();
        persistNow();
      } else {
        missingHashProject = true;
        syncPinHash(null);
      }
    }
    const initKeys = allVersions();
    const savedCtx = loadViewContext();
    let restoreMTab = 'canvas';
    if (savedCtx) {
      if (savedCtx.cmpA && initKeys.includes(savedCtx.cmpA)) ui.cmpA = savedCtx.cmpA;
      if (savedCtx.cmpB && initKeys.includes(savedCtx.cmpB) && savedCtx.cmpB !== ui.cmpA) ui.cmpB = savedCtx.cmpB;
      if (savedCtx.view === 'slider' || savedCtx.view === 'side' || (C.isVersionId(savedCtx.view) && initKeys.includes(savedCtx.view))) {
        ui.view = savedCtx.view;
      }
      if (savedCtx.selected && C.findPin(state, savedCtx.selected)) ui.selected = savedCtx.selected;
      if (['all', 'open', 'required', 'suggestion', 'resolved'].includes(savedCtx.filter)) ui.filter = savedCtx.filter;
      if (['priority', 'number', 'newest'].includes(savedCtx.sort)) ui.sort = savedCtx.sort;
      if (typeof savedCtx.search === 'string') ui.search = savedCtx.search;
      if (savedCtx.mTab === 'feedback') restoreMTab = 'feedback';
    } else if (locked()) {
      ui.view = state.approval.version;
    } else {
      const userVers = initKeys.filter(v => state.versions[v].source !== 'sample' && !versionIsEmpty(v));
      const nonEmpty = userVers.length ? userVers : initKeys.filter(v => !versionIsEmpty(v));
      ui.view = nonEmpty.length ? nonEmpty[nonEmpty.length - 1] : initKeys[0];
    }
    if (!missingHashProject && hashInfo && hashInfo.pinId) {
      const hpPin = C.findPin(state, hashInfo.pinId);
      if (hpPin) {
        ui.selected = hpPin.id;
        if (C.isVersionId(ui.view) && ui.view !== hpPin.version) ui.view = hpPin.version;
      } else {
        syncPinHash(null);
      }
    }
    if (missingHashProject) ui.selected = null;
    if (!C.findPin(state, ui.selected)) ui.selected = null;
    ui.deletedDraft = loadDeletedDraft();
    ensureComparePair();
    for (const v of initKeys) {
      const ver = state.versions[v];
      if (ver.source === 'upload' && !ver.fileName) images[v] = { status: 'empty', src: null, w: ver.width || 864, h: ver.height || 1152 };
      else images[v] = { status: 'loading', src: (ver.source === 'sample' || ver.source === 'remote') ? ver.src : null, w: ver.width || 864, h: ver.height || 1152 };
    }
    setMobileTab(restoreMTab);
    booted = true;
    render();
    if (missingHashProject) announce('링크에 지정된 프로젝트를 찾을 수 없습니다.', true);
    loadImages();
    fetchAuthState();
  }
  window.addEventListener('hashchange', () => {
    if (!booted) return;
    const hashInfo = parsePinHash();
    if (!hashInfo) return;
    if (!room.id && hashInfo.projectId && hashInfo.projectId !== state.project.id) {
      if (workspace.projects.some(p => p.project.id === hashInfo.projectId)) {
        switchProject(hashInfo.projectId).then(() => {
          const hp = C.findPin(state, hashInfo.pinId);
          if (hp) {
            if (C.isVersionId(ui.view) && ui.view !== hp.version) ui.view = hp.version;
            selectPin(hp.id, 'card');
          } else {
            syncPinHash(null);
          }
        });
      } else {
        ui.selected = null;
        syncPinHash(null);
        render();
        announce('링크에 지정된 프로젝트를 찾을 수 없습니다.', true);
      }
      return;
    }
    const hp = C.findPin(state, hashInfo.pinId);
    if (hp) {
      if (C.isVersionId(ui.view) && ui.view !== hp.version) ui.view = hp.version;
      selectPin(hp.id, 'card');
    } else {
      syncPinHash(null);
    }
  });
  function showRoomNotFound() {
    const appEl = $('#app'), nf = $('#roomNotFound');
    if (appEl) appEl.hidden = true;
    if (nf) nf.hidden = false;
    const link = $('#roomOpenDemoLink');
    if (link) link.href = '/demo?lang=' + DEMO_LANG;
    const retry = $('#roomRetryBtn');
    if (retry) retry.onclick = () => location.reload();
  }
  if (room.id) {
    fetchRoomSnapshot(false).then(ok => {
      if (!ok) {
        showRoomNotFound();
        return;
      }
      ui.clientMode = !room.canEdit;
      if (ui.clientMode) { ui.composer.role = 'client'; if (ui.me) ui.me.role = 'client'; }
      connectRoomStream();
      finishBoot();
    });
  } else {
    finishBoot();
  }
})();
