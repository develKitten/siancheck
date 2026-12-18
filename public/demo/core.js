// 시안체크 핵심 로직 (상태 모델, 집계, 정렬, 검증, 승인 기록, 감사 이력, CSV, 백업 검증)
// 브라우저(window.SiancheckCore)와 Node(require) 양쪽에서 사용한다. DOM에 의존하지 않는다.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.SiancheckCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCHEMA = 'siancheck/1';
  const WORKSPACE_SCHEMA = 'siancheck-workspace/2';
  const BACKUP_FORMAT = 'siancheck-backup';
  const WORKSPACE_BACKUP_FORMAT = 'siancheck-workspace-backup';
  const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
  const MAX_PROJECTS = 15;
  const MAX_VERSIONS = 6;
  const MAX_BODY_LEN = 2000;
  const LABEL = {
    role: { client: '클라이언트', designer: '디자이너' },
    priority: { required: '필수 수정', suggestion: '검토 제안' },
    status: { open: '미해결', resolved: '반영 완료' },
    version: { v1: 'V1', v2: 'V2', v3: 'V3', v4: 'V4', v5: 'V5', v6: 'V6' }
  };
  const MSG = {
    authorEmpty: '작성자 이름을 입력해 주세요.',
    bodyEmpty: '요청 내용을 입력해 주세요.',
    bodyTooLong: '2,000자 이하로 입력해 주세요.',
    replyEmpty: '답글 내용을 입력해 주세요.',
    replyAuthorEmpty: '답글 작성자 이름을 입력해 주세요.',
    approverEmpty: '승인자 이름을 입력해 주세요.',
    projectNameEmpty: '프로젝트 이름을 입력해 주세요.',
    projectLimit: '활성 프로젝트는 최대 15건까지 만들 수 있습니다.',
    versionLimit: '시안 버전은 프로젝트당 최대 6개(V6)까지 추가할 수 있습니다.',
    uploadType: 'PNG, JPG, WebP 이미지 파일을 선택해 주세요.',
    uploadSize: '파일이 15MB를 넘습니다. 용량을 줄인 뒤 다시 올려 주세요.',
    backupFormat: '시안체크에서 내보낸 JSON 백업을 선택해 주세요.',
    backupBroken: '백업 내용을 읽을 수 없습니다. 현재 작업을 유지했습니다.'
  };

  const pad = n => String(n).padStart(2, '0');
  // 서울 시간(UTC+9, 일광절약제 없음) 표기
  function kst(date, withSeconds) {
    const d = new Date((date instanceof Date ? date : new Date(date)).getTime() + 9 * 3600 * 1000);
    const base = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
    return base + (withSeconds ? ':' + pad(d.getUTCSeconds()) : '') + ' KST';
  }
  function utc(date, withSeconds) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    const base = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
    return base + (withSeconds ? ':' + pad(d.getUTCSeconds()) : '') + ' UTC';
  }
  function parseKstToDate(str) {
    if (!str || typeof str !== 'string') return null;
    if (/^\d{4}-\d{2}-\d{2}T/.test(str)) { const d = new Date(str); return Number.isNaN(d.getTime()) ? null : d; }
    const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s*KST$/i.exec(str.trim());
    if (!m) return null;
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}+09:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  function formatTime(kstStr, isoStr, lang, withSeconds, useLocalUi) {
    if (lang !== 'en') return kstStr || (isoStr ? kst(isoStr, withSeconds) : '');
    const d = (isoStr ? new Date(isoStr) : null) || parseKstToDate(kstStr);
    if (!d || Number.isNaN(d.getTime())) return String(kstStr || '').replace(/\s*KST\b/g, ' UTC');
    if (useLocalUi) {
      try {
        return new Intl.DateTimeFormat('en-US', {
          month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
          ...(withSeconds ? { second: '2-digit' } : {})
        }).format(d);
      } catch (e) { /* Intl 미지원 시 UTC 폴백 */ }
    }
    return utc(d, withSeconds);
  }
  function clampPct(v) {
    let n = Number(v);
    if (!Number.isFinite(n)) n = 0;
    n = Math.min(100, Math.max(0, n));
    return Math.round(n * 100) / 100;
  }
  const fmtPct = v => Number(v).toFixed(1);
  const fmtXY = p => fmtPct(p.x) + '%, ' + fmtPct(p.y) + '%';
  const clone = o => JSON.parse(JSON.stringify(o));
  const isBlank = s => typeof s !== 'string' || s.trim() === '';
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const isValidEmail = s => {
    const v = String(s || '').trim();
    return v.length <= 254 && EMAIL_RE.test(v);
  };
  const SAMPLE_CLIENT_RE = /\((가상 클라이언트|sample client)\)/i;
  const SAMPLE_AGENCY_RE = /\((가상 에이전시|sample agency)\)/i;
  const _graphemeSeg = (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function')
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
  function countGraphemes(str) {
    const s = String(str || '');
    if (!s) return 0;
    if (_graphemeSeg) {
      let n = 0;
      for (const _ of _graphemeSeg.segment(s)) n++;
      return n;
    }
    return Array.from(s).length;
  }
  function safeSlice(str, max) {
    const s = String(str || '');
    if (countGraphemes(s) <= max) return s;
    if (_graphemeSeg) {
      let out = '', n = 0;
      for (const seg of _graphemeSeg.segment(s)) {
        if (n >= max) break;
        out += seg.segment;
        n++;
      }
      return out;
    }
    return Array.from(s).slice(0, max).join('');
  }

  function initialState(sample) {
    const s = clone(sample);
    const pins = s.pins.map(p => Object.assign({}, p, { replies: p.replies || [] }));
    const mk = (id, v) => ({
      id, label: v.label, fileName: v.fileName, summary: v.summary || '',
      uploadedAtKst: v.uploadedAtKst || '', uploadedAtIso: v.uploadedAtIso || '',
      source: 'sample', src: 'assets/' + v.fileName, width: 864, height: 1152
    });
    return {
      schema: SCHEMA,
      project: {
        id: s.project.id, name: s.project.name, client: s.project.client, agency: s.project.agency,
        isSynthetic: !!s.isSynthetic, syntheticNotice: s.syntheticNotice || '',
        updatedAtKst: s.project.updatedAtKst || '', updatedAtIso: s.project.updatedAtIso || ''
      },
      versions: { v1: mk('v1', s.versions.v1), v2: mk('v2', s.versions.v2) },
      pins,
      nextNumber: pins.reduce((m, p) => Math.max(m, p.number), 0) + 1,
      approval: { status: 'pending' },
      approvalHistory: []
    };
  }

  let idSeq = 0;
  function makeProjectId(now, existingIds) {
    const at = now instanceof Date ? now : new Date(now || Date.now());
    const d = new Date(at.getTime() + 9 * 3600 * 1000);
    const ymd = d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate());
    const used = new Set(existingIds || []);
    for (let i = 0; i < 1000; i++) {
      idSeq = (idSeq + 1) % 46656;
      const tail = ((at.getTime() + idSeq + i * 37) % 1679616).toString(36).toUpperCase().padStart(4, '0').slice(-4);
      const id = 'PRJ-' + ymd + '-' + tail;
      if (!used.has(id) && id !== 'PRJ-SYN-2026-01') return id;
    }
    return 'PRJ-' + ymd + '-' + Date.now().toString(36).toUpperCase().slice(-4);
  }
  function createBlankProject(input, now, existingIds) {
    const errors = {};
    if (!input || isBlank(input.name)) errors.name = MSG.projectNameEmpty;
    if (Object.keys(errors).length) return { errors };
    const at = now || new Date();
    const id = makeProjectId(at, existingIds);
    const v1Label = (input.v1Label || '').trim().slice(0, 24) || 'V1 초안';
    const v2Label = (input.v2Label || '').trim().slice(0, 24) || 'V2 수정본';
    const mkEmpty = (vid, label) => ({
      id: vid, label, fileName: '', summary: '', uploadedAtKst: '', uploadedAtIso: '',
      source: 'upload', src: null, width: 864, height: 1152
    });
    return {
      state: {
        schema: SCHEMA,
        project: {
          id,
          name: input.name.trim().slice(0, 80),
          client: (input.client || '').trim().slice(0, 60),
          agency: (input.agency || '').trim().slice(0, 60),
          isSynthetic: false,
          syntheticNotice: '',
          updatedAtKst: kst(at, false),
          updatedAtIso: at.toISOString()
        },
        versions: { v1: mkEmpty('v1', v1Label), v2: mkEmpty('v2', v2Label) },
        pins: [],
        nextNumber: 1,
        approval: { status: 'pending' },
        approvalHistory: []
      }
    };
  }
  function promoteSyntheticProject(state, now, existingIds) {
    const oldId = state.project.id;
    const at = now || new Date();
    if (state.project.isSynthetic) {
      state.project.isSynthetic = false;
      state.project.syntheticNotice = '';
      if (state.project.id === 'PRJ-SYN-2026-01') {
        state.project.id = makeProjectId(at, existingIds);
      }
      if (SAMPLE_CLIENT_RE.test(state.project.client || '')) state.project.client = '';
      if (SAMPLE_AGENCY_RE.test(state.project.agency || '')) state.project.agency = '';
    }
    state.project.updatedAtKst = kst(at, false);
    state.project.updatedAtIso = at.toISOString();
    return { oldId, newId: state.project.id };
  }
  function updateProjectMeta(state, input, now, existingIds) {
    if (isLocked(state)) throw new Error('locked');
    const errors = {};
    if (!input || isBlank(input.name)) errors.name = MSG.projectNameEmpty;
    if (Object.keys(errors).length) return { errors };
    const oldId = state.project.id;
    const at = now || new Date();
    state.project.name = input.name.trim().slice(0, 80);
    if (input.client !== undefined) state.project.client = String(input.client || '').trim().slice(0, 60);
    if (input.agency !== undefined) state.project.agency = String(input.agency || '').trim().slice(0, 60);
    if (input.v1Label !== undefined) state.versions.v1.label = String(input.v1Label || '').trim().slice(0, 24) || 'V1 초안';
    if (input.v2Label !== undefined) state.versions.v2.label = String(input.v2Label || '').trim().slice(0, 24) || 'V2 수정본';
    if (state.project.isSynthetic) {
      state.project.isSynthetic = false;
      state.project.syntheticNotice = '';
      if (state.project.id === 'PRJ-SYN-2026-01') state.project.id = makeProjectId(at, existingIds);
      if (SAMPLE_CLIENT_RE.test(state.project.client || '')) state.project.client = '';
      if (SAMPLE_AGENCY_RE.test(state.project.agency || '')) state.project.agency = '';
    }
    state.project.updatedAtKst = kst(at, false);
    state.project.updatedAtIso = at.toISOString();
    return { project: state.project, oldId, newId: state.project.id };
  }
  function clearPins(state) {
    if (isLocked(state)) throw new Error('locked');
    state.pins = [];
    state.nextNumber = 1;
    return state;
  }
  function initialWorkspace(sample) {
    const s = initialState(sample);
    return { schema: WORKSPACE_SCHEMA, activeId: s.project.id, projects: [s] };
  }
  function migrateWorkspace(raw, sample) {
    if (raw && raw.schema === WORKSPACE_SCHEMA && Array.isArray(raw.projects) && raw.projects.length) {
      const valid = raw.projects.filter(validateState).slice(0, MAX_PROJECTS);
      if (valid.length) {
        const seen = new Set();
        const unique = valid.filter(p => {
          if (seen.has(p.project.id)) return false;
          seen.add(p.project.id);
          if (!Array.isArray(p.approvalHistory)) p.approvalHistory = [];
          return true;
        });
        const activeId = unique.some(p => p.project.id === raw.activeId) ? raw.activeId : unique[0].project.id;
        return { schema: WORKSPACE_SCHEMA, activeId, projects: unique };
      }
    }
    if (validateState(raw)) {
      if (!Array.isArray(raw.approvalHistory)) raw.approvalHistory = [];
      return { schema: WORKSPACE_SCHEMA, activeId: raw.project.id, projects: [raw] };
    }
    return initialWorkspace(sample);
  }
  function addProjectToWorkspace(ws, projectState) {
    if (!validateState(projectState)) return { error: MSG.backupBroken };
    if (ws.projects.length >= MAX_PROJECTS) return { error: MSG.projectLimit };
    ws.projects.unshift(projectState);
    ws.activeId = projectState.project.id;
    return { project: projectState };
  }
  function removeProjectFromWorkspace(ws, projectId, sample) {
    const idx = ws.projects.findIndex(p => p.project.id === projectId);
    if (idx < 0) return { removed: false };
    ws.projects.splice(idx, 1);
    if (!ws.projects.length) {
      const fresh = initialState(sample);
      ws.projects.push(fresh);
      ws.activeId = fresh.project.id;
    } else if (ws.activeId === projectId) {
      ws.activeId = ws.projects[Math.min(idx, ws.projects.length - 1)].project.id;
    }
    return { removed: true, activeId: ws.activeId };
  }

  const isVersionId = v => typeof v === 'string' && /^v[1-6]$/.test(v);
  function versionKeys(state) {
    const keys = Object.keys((state && state.versions) || {}).filter(isVersionId);
    keys.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    return keys.length ? keys : ['v1', 'v2'];
  }
  function addVersion(state, label, now) {
    if (isLocked(state)) throw new Error('locked');
    const keys = versionKeys(state);
    if (keys.length >= MAX_VERSIONS) return { error: MSG.versionLimit };
    const nextNum = Math.max(...keys.map(k => Number(k.slice(1)))) + 1;
    if (nextNum > MAX_VERSIONS) return { error: MSG.versionLimit };
    const id = 'v' + nextNum;
    const at = now || new Date();
    const verLabel = (label || '').trim().slice(0, 24) || ('V' + nextNum + ' 수정본');
    state.versions[id] = {
      id, label: verLabel, fileName: '', summary: '', uploadedAtKst: '', uploadedAtIso: '',
      source: 'upload', src: null, width: 864, height: 1152
    };
    state.project.updatedAtKst = kst(at, false);
    state.project.updatedAtIso = at.toISOString();
    return { version: state.versions[id] };
  }
  function removeVersion(state, vid) {
    if (isLocked(state)) throw new Error('locked');
    if (!isVersionId(vid) || vid === 'v1' || vid === 'v2' || !state.versions[vid]) return false;
    if (state.pins.some(p => p.version === vid)) return false;
    delete state.versions[vid];
    return true;
  }
  const pinsInScope = (pins, view, includePrevOpen, state) => {
    if (isVersionId(view)) {
      if (includePrevOpen) {
        const keys = state ? versionKeys(state) : ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'];
        const idx = keys.indexOf(view);
        const earlier = idx > 0 ? keys.slice(0, idx) : [];
        return pins.filter(p => p.version === view || (earlier.includes(p.version) && p.status !== 'resolved'));
      }
      return pins.filter(p => p.version === view);
    }
    return pins.slice();
  };
  const openPinsInVersion = (pins, version) => pins.filter(p => p.version === version && p.status !== 'resolved');
  function openPinsBeforeVersion(pins, view, state) {
    if (!isVersionId(view)) return [];
    const keys = state ? versionKeys(state) : ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'];
    const idx = keys.indexOf(view);
    if (idx <= 0) return [];
    const earlier = new Set(keys.slice(0, idx));
    return pins.filter(p => earlier.has(p.version) && p.status !== 'resolved');
  }
  function counts(pins) {
    const c = { total: pins.length, openRequired: 0, openSuggestion: 0, resolved: 0 };
    for (const p of pins) {
      if (p.status === 'resolved') c.resolved++;
      else if (p.priority === 'required') c.openRequired++;
      else c.openSuggestion++;
    }
    return c;
  }
  const groupRank = p => p.status === 'resolved' ? 2 : (p.priority === 'required' ? 0 : 1);
  const sortPins = pins => pins.slice().sort((a, b) => groupRank(a) - groupRank(b) || a.number - b.number);
  const byNumber = pins => pins.slice().sort((a, b) => a.number - b.number);
  function pinTimestamp(p) {
    if (!p) return 0;
    const d = (p.createdAtIso ? new Date(p.createdAtIso) : null) || parseKstToDate(p.createdAtKst);
    return (d && !Number.isNaN(d.getTime())) ? d.getTime() : 0;
  }
  function sortPinsBy(pins, mode) {
    if (mode === 'number') return byNumber(pins);
    if (mode === 'newest') return pins.slice().sort((a, b) => pinTimestamp(b) - pinTimestamp(a) || b.number - a.number);
    return sortPins(pins);
  }
  function filterPins(pins, filter, query) {
    let list;
    if (filter === 'open') list = pins.filter(p => p.status !== 'resolved');
    else if (filter === 'resolved') list = pins.filter(p => p.status === 'resolved');
    else if (filter === 'required') list = pins.filter(p => p.status !== 'resolved' && p.priority === 'required');
    else if (filter === 'suggestion') list = pins.filter(p => p.status !== 'resolved' && p.priority === 'suggestion');
    else list = pins.slice();
    const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
    if (!q) return list;
    return list.filter(p => {
      if (String(p.number) === q || ('#' + p.number) === q) return true;
      if ((p.author || '').toLowerCase().includes(q)) return true;
      if ((p.body || '').toLowerCase().includes(q)) return true;
      return (p.replies || []).some(r => (r.author || '').toLowerCase().includes(q) || (r.body || '').toLowerCase().includes(q));
    });
  }
  const findPin = (state, id) => state.pins.find(p => p.id === id) || null;
  const openRequiredCount = state => state.pins.filter(p => p.status !== 'resolved' && p.priority === 'required').length;
  const openRequiredCountInVersion = (state, v) => state.pins.filter(p => p.version === v && p.status !== 'resolved' && p.priority === 'required').length;
  function approvalPinSignature(state, version) {
    const v = state && state.versions && state.versions[version];
    const vPart = v ? [version, v.fileName || '', v.width || 0, v.height || 0, v.uploadedAtIso || v.uploadedAtKst || ''].join('|') : String(version || '');
    const pinParts = byNumber((state && state.pins) || []).map(p => [p.id, p.version, p.status, p.priority, p.body, p.editedAtIso || '', (p.replies || []).length].join('\x1f'));
    return vPart + '##' + pinParts.join('\x1e');
  }
  const isLocked = state => !!state.approval && state.approval.status === 'approved';

  function validatePinInput(input) {
    const e = {};
    if (isBlank(input.author)) e.author = MSG.authorEmpty;
    if (isBlank(input.body)) e.body = MSG.bodyEmpty;
    else if (countGraphemes(input.body.trim()) > MAX_BODY_LEN) e.body = MSG.bodyTooLong;
    return e;
  }
  function addPin(state, input, now) {
    if (isLocked(state)) throw new Error('locked');
    const errors = validatePinInput(input);
    if (Object.keys(errors).length) return { errors };
    const n = state.nextNumber;
    const at = now || new Date();
    const pin = {
      id: 'PIN-' + pad(n), number: n, x: clampPct(input.x), y: clampPct(input.y),
      version: (isVersionId(input.version) && state.versions[input.version]) ? input.version : 'v2',
      author: input.author.trim(), role: input.role === 'client' ? 'client' : 'designer',
      priority: input.priority === 'suggestion' ? 'suggestion' : 'required', status: 'open',
      body: input.body.trim(), createdAtKst: kst(at, false), createdAtIso: at.toISOString(), replies: []
    };
    state.pins.push(pin);
    state.nextNumber = n + 1;
    return { pin };
  }
  function addReply(state, pinId, input, now) {
    if (isLocked(state)) throw new Error('locked');
    const pin = findPin(state, pinId);
    if (!pin) throw new Error('no pin');
    const errors = {};
    if (isBlank(input.author)) errors.author = MSG.replyAuthorEmpty;
    if (isBlank(input.body)) errors.body = MSG.replyEmpty;
    else if (countGraphemes(input.body.trim()) > MAX_BODY_LEN) errors.body = MSG.bodyTooLong;
    if (Object.keys(errors).length) return { errors };
    const at = now || new Date();
    const reply = {
      id: 'REP-' + at.getTime().toString(36).toUpperCase() + '-' + pin.replies.length, author: input.author.trim(),
      role: input.role === 'client' ? 'client' : 'designer', body: input.body.trim(),
      createdAtKst: kst(at, false), createdAtIso: at.toISOString()
    };
    pin.replies.push(reply);
    return { reply };
  }
  function updateReply(state, pinId, replyId, body, now) {
    if (isLocked(state)) throw new Error('locked');
    const pin = findPin(state, pinId);
    if (!pin) throw new Error('no pin');
    const rep = (pin.replies || []).find(r => r.id === replyId);
    if (!rep) throw new Error('no reply');
    if (isBlank(body)) return { errors: { body: MSG.replyEmpty } };
    if (countGraphemes(body.trim()) > MAX_BODY_LEN) return { errors: { body: MSG.bodyTooLong } };
    const at = now || new Date();
    rep.body = body.trim();
    rep.editedAtKst = kst(at, false);
    rep.editedAtIso = at.toISOString();
    return { reply: rep };
  }
  function deleteReply(state, pinId, replyId) {
    if (isLocked(state)) throw new Error('locked');
    const pin = findPin(state, pinId);
    if (!pin || !Array.isArray(pin.replies)) return false;
    const idx = pin.replies.findIndex(r => r.id === replyId);
    if (idx < 0) return false;
    return { removed: pin.replies.splice(idx, 1)[0], index: idx };
  }
  function updatePin(state, pinId, input, now) {
    if (isLocked(state)) throw new Error('locked');
    const pin = findPin(state, pinId);
    if (!pin) throw new Error('no pin');
    const errors = {};
    if (!input || isBlank(input.body)) errors.body = MSG.bodyEmpty;
    else if (countGraphemes(input.body.trim()) > MAX_BODY_LEN) errors.body = MSG.bodyTooLong;
    if (Object.keys(errors).length) return { errors };
    const at = now || new Date();
    pin.body = input.body.trim();
    if (input.priority === 'required' || input.priority === 'suggestion') pin.priority = input.priority;
    pin.editedAtKst = kst(at, false);
    pin.editedAtIso = at.toISOString();
    pin.rev = (pin.rev || 0) + 1;
    return { pin };
  }
  function setStatus(state, pinId, status) {
    if (isLocked(state)) throw new Error('locked');
    const pin = findPin(state, pinId);
    if (pin) pin.status = status === 'resolved' ? 'resolved' : 'open';
    return pin;
  }
  function deletePin(state, pinId) {
    if (isLocked(state)) throw new Error('locked');
    const i = state.pins.findIndex(p => p.id === pinId);
    if (i >= 0) {
      const removed = state.pins.splice(i, 1)[0];
      return { removed, index: i };
    }
    return false;
  }
  function restorePin(state, pin, index) {
    if (isLocked(state) || !pin) return false;
    if (findPin(state, pin.id)) return false;
    const at = Math.min(Math.max(0, Number(index) || 0), state.pins.length);
    state.pins.splice(at, 0, pin);
    if (pin.number >= state.nextNumber) state.nextNumber = pin.number + 1;
    return true;
  }
  function movePin(state, pinId, x, y) {
    if (isLocked(state)) throw new Error('locked');
    const pin = findPin(state, pinId);
    if (pin) { pin.x = clampPct(x); pin.y = clampPct(y); }
    return pin;
  }

  function versionDisplayLabel(state, k) {
    const code = LABEL.version[k] || String(k || '').toUpperCase();
    const raw = (state && state.versions && state.versions[k] && state.versions[k].label || '').trim();
    if (!raw) return code;
    if (new RegExp('^' + code + '(?:\\b|\\s|·|-|_|:)', 'i').test(raw)) return raw;
    return code + ' · ' + raw;
  }
  function approvalCanonicalPayload(state) {
    const a = state && state.approval;
    if (!a || a.status !== 'approved') return '';
    return JSON.stringify({
      id: a.id,
      version: a.version,
      project: a.project || {
        id: state.project ? state.project.id : '',
        name: state.project ? state.project.name : '',
        client: state.project ? (state.project.client || '') : '',
        agency: state.project ? (state.project.agency || '') : ''
      },
      approverName: a.approverName,
      approverOrg: a.approverOrg || '',
      approverEmail: a.approverEmail || '',
      note: a.note || '',
      approvedAtIso: a.approvedAtIso || '',
      openRequiredAtApproval: a.openRequiredAtApproval || 0,
      asset: a.asset || null,
      snapshot: byNumber(a.snapshot || []).map(p => ({
        id: p.id, number: p.number, version: p.version, priority: p.priority, status: p.status,
        x: p.x, y: p.y, author: p.author, role: p.role, body: p.body,
        replies: (p.replies || []).map(r => ({ author: r.author, role: r.role, body: r.body }))
      }))
    });
  }

  function approve(state, input, now) {
    if (isLocked(state)) return { errors: { already: true } };
    const errors = {};
    if (isBlank(input.name)) errors.name = MSG.approverEmpty;
    const version = (isVersionId(input.version) && state.versions[input.version]) ? input.version : 'v2';
    const v = state.versions[version];
    if (!state.project.isSynthetic && v && v.source === 'sample') {
      errors.version = '예시 시안은 실무 프로젝트의 승인 대상이 될 수 없습니다.';
    }
    if (Object.keys(errors).length) return { errors };
    const at = now || new Date();
    const projSnap = {
      id: state.project.id,
      name: state.project.name,
      client: state.project.client || '',
      agency: state.project.agency || ''
    };
    const approval = {
      status: 'approved',
      id: 'APV-' + at.getTime().toString(36).toUpperCase(),
      version,
      versionLabel: versionDisplayLabel(state, version),
      project: projSnap,
      approverName: input.name.trim(),
      approverOrg: (input.org || '').trim(),
      approverEmail: (input.email || '').trim().slice(0, 254),
      note: (input.note || '').trim(),
      approvedAtKst: kst(at, true),
      approvedAtIso: at.toISOString(),
      openRequiredAtApproval: openRequiredCount(state),
      openRequiredInVersionAtApproval: openRequiredCountInVersion(state, version),
      asset: { source: v.source, fileName: v.fileName, width: v.width, height: v.height, sha256: (input.sha256 || '').trim() },
      snapshot: clone(byNumber(state.pins))
    };
    state.approval = approval;
    if (!Array.isArray(state.approvalHistory)) state.approvalHistory = [];
    state.approvalHistory.push({
      type: 'approved', id: approval.id, version, project: clone(projSnap), approverName: approval.approverName,
      approverOrg: approval.approverOrg, approverEmail: approval.approverEmail,
      atKst: approval.approvedAtKst, atIso: approval.approvedAtIso, note: approval.note
    });
    return { approval: state.approval };
  }
  function unlock(state, reason, now, by) {
    const prev = state.approval;
    const at = now || new Date();
    if (!Array.isArray(state.approvalHistory)) state.approvalHistory = [];
    if (prev && prev.status === 'approved') {
      state.approvalHistory.push({
        type: 'unlocked', previousId: prev.id, version: prev.version,
        by: String(by || '').trim().slice(0, 60),
        reason: String(reason || '').trim().slice(0, 300),
        atKst: kst(at, true), atIso: at.toISOString()
      });
    }
    state.approval = { status: 'pending' };
  }

  // CSV: RFC4180 인용, CRLF, UTF-8 BOM, 자유 텍스트의 수식 해석 방지
  function csvCell(value, freeText) {
    let s = value == null ? '' : String(value);
    if (freeText && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const CSV_HEADER = ['핀번호', '버전', '상태', '유형', '작성자', '역할', 'X좌표(%)', 'Y좌표(%)', '요청내용', '답글요약', '작성시각', '프로젝트', '승인ID', '승인자', '승인시각', '파일SHA256'];
  function toCSV(pins, state, lang) {
    const rows = [CSV_HEADER.join(',')];
    const a = state && isLocked(state) ? state.approval : null;
    const projName = state && state.project ? `${state.project.id} · ${state.project.name}` : '';
    const apId = a ? a.id : '';
    const apWho = a ? a.approverName + (a.approverOrg ? ' (' + a.approverOrg + ')' : '') : '';
    const apAt = a ? formatTime(a.approvedAtKst, a.approvedAtIso, lang, true) : '';
    const apHash = a && a.asset && a.asset.sha256 ? a.asset.sha256.slice(0, 16) : '';
    for (const p of byNumber(pins)) {
      const replies = p.replies.map(r => r.author + ' (' + LABEL.role[r.role] + '): ' + r.body).join('\n');
      rows.push([
        csvCell(p.number), csvCell(LABEL.version[p.version]), csvCell(LABEL.status[p.status]), csvCell(LABEL.priority[p.priority]),
        csvCell(p.author, true), csvCell(LABEL.role[p.role]), csvCell(fmtPct(p.x)), csvCell(fmtPct(p.y)),
        csvCell(p.body, true), csvCell(replies, true), csvCell(formatTime(p.createdAtKst, p.createdAtIso, lang, false)),
        csvCell(projName, true), csvCell(apId), csvCell(apWho, true), csvCell(apAt), csvCell(apHash)
      ].join(','));
    }
    return '\uFEFF' + rows.join('\r\n') + '\r\n';
  }

  function formatShareSummary(state, view, includePrevOpen) {
    const vLbl = k => versionDisplayLabel(state, k);
    const scope = pinsInScope(state.pins, view || 'v2', !!includePrevOpen, state);
    const c = counts(scope);
    const scopeTitle = isVersionId(view)
      ? (includePrevOpen ? vLbl(view) + ' (+ 이전 버전 미해결)' : vLbl(view))
      : versionKeys(state).map(vLbl).join(' · ') + ' 전체';
    const lines = ['[시안체크 검수 요약] ' + state.project.name];
    const meta = [];
    if (state.project.client) meta.push('클라이언트: ' + state.project.client);
    if (state.project.agency) meta.push('에이전시: ' + state.project.agency);
    if (meta.length) lines.push('- ' + meta.join(' / '));
    lines.push('- 기준: ' + scopeTitle + ' | 전체 ' + c.total + '건 (필수 미해결 ' + c.openRequired + ' · 검토 제안 ' + c.openSuggestion + ' · 반영 완료 ' + c.resolved + ')');
    if (isLocked(state)) {
      const a = state.approval;
      const openAll = Number(a.openRequiredAtApproval) || 0;
      lines.push('- 승인 상태: 최종 승인 완료 (' + vLbl(a.version) + ' · ' + a.approverName + (a.approverOrg ? ' (' + a.approverOrg + ')' : '') + ' · ' + a.approvedAtKst + ' · ID ' + a.id + (a.asset && a.asset.sha256 ? ' · SHA-256 ' + a.asset.sha256.slice(0, 16) : '') + (openAll ? ' · 승인 당시 프로젝트 전체 미해결 필수 ' + openAll + '건' : '') + ')');
      if (a.note) lines.push('- 승인 메모: ' + String(a.note).replace(/\s+/g, ' ').trim());
    } else {
      lines.push('- 승인 상태: 검수 진행 중 (프로젝트 전체 미해결 필수 수정 ' + openRequiredCount(state) + '건)');
    }
    const ordered = sortPins(scope);
    if (!ordered.length) {
      lines.push('', (isVersionId(view) && state.pins.length > 0) ? '이 버전에는 등록된 수정 요청이 없습니다.' : '등록된 수정 요청이 없습니다.');
    } else {
      lines.push('', '[수정 요청 내역]');
      for (const p of ordered) {
        const bodyOne = String(p.body || '').replace(/\s+/g, ' ').trim();
        lines.push('#' + p.number + ' [' + vLbl(p.version) + ' · ' + LABEL.priority[p.priority] + ' · ' + LABEL.status[p.status] + '] ' + p.author + '(' + LABEL.role[p.role] + '): ' + bodyOne);
        if (p.replies && p.replies.length) {
          const last = p.replies[p.replies.length - 1];
          const rBody = String(last.body || '').replace(/\s+/g, ' ').trim();
          lines.push('  └ ' + last.author + '(' + LABEL.role[last.role] + '): ' + rBody + (p.replies.length > 1 ? ' (외 답글 ' + (p.replies.length - 1) + '건)' : ''));
        }
      }
    }
    return lines.join('\n');
  }

  function validateUploadMeta(file) {
    const name = String(file.name || '').toLowerCase();
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
    const okExt = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
    const okType = !file.type || ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
    if (!okExt || !okType) return MSG.uploadType;
    if (file.size > MAX_UPLOAD_BYTES) return MSG.uploadSize;
    return null;
  }
  function validateImageBytes(bytes, fileName, declaredType) {
    if (!bytes || bytes.length < 12) return '손상되었거나 지원하지 않는 이미지 파일입니다. (PNG, JPG, WebP 원본 파일만 지원)';
    let realFmt = null;
    // PNG: 8-byte signature + valid chunk sequence ending with IEND
    if (bytes.length >= 33 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47 &&
        bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A) {
      let off = 8, sawIHDR = false, sawIDAT = false, sawIEND = false;
      while (off + 12 <= bytes.length) {
        const len = ((bytes[off] << 24) >>> 0) + (bytes[off + 1] << 16) + (bytes[off + 2] << 8) + bytes[off + 3];
        const t0 = bytes[off + 4], t1 = bytes[off + 5], t2 = bytes[off + 6], t3 = bytes[off + 7];
        const nextOff = off + 12 + len;
        if (nextOff > bytes.length || nextOff <= off) break;
        if (t0 === 0x49 && t1 === 0x48 && t2 === 0x44 && t3 === 0x52) sawIHDR = true;
        else if (t0 === 0x49 && t1 === 0x44 && t2 === 0x41 && t3 === 0x54) sawIDAT = true;
        else if (t0 === 0x49 && t1 === 0x45 && t2 === 0x4E && t3 === 0x44) { sawIEND = true; break; }
        off = nextOff;
      }
      if (!sawIHDR || !sawIDAT || !sawIEND) return '손상되거나 잘린 PNG 이미지입니다. 완전한 원본 이미지를 선택해 주세요.';
      realFmt = 'png';
    } else if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
      // JPEG: SOI + trailing EOI (FF D9)
      let hasEoi = false;
      const startScan = Math.max(2, bytes.length - 32);
      for (let i = bytes.length - 2; i >= startScan; i--) {
        if (bytes[i] === 0xFF && bytes[i + 1] === 0xD9) { hasEoi = true; break; }
      }
      if (!hasEoi) return '손상되거나 잘린 JPG 이미지입니다. 완전한 원본 이미지를 선택해 주세요.';
      realFmt = 'jpeg';
    } else if (bytes.length >= 16 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      // WebP: RIFF + valid LE length + WEBP
      const riffLen = ((bytes[4]) | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
      if (riffLen + 8 > bytes.length) return '손상되거나 잘린 WebP 이미지입니다. 완전한 원본 이미지를 선택해 주세요.';
      realFmt = 'webp';
    }
    if (!realFmt) return '손상되었거나 지원하지 않는 이미지 파일입니다. (PNG, JPG, WebP 원본 파일만 지원)';
    if (fileName) {
      const lower = String(fileName).toLowerCase();
      const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
      const extFmt = ext === 'png' ? 'png' : (ext === 'jpg' || ext === 'jpeg') ? 'jpeg' : ext === 'webp' ? 'webp' : '';
      if (extFmt && extFmt !== realFmt) return '파일 확장자와 실제 이미지 형식이 일치하지 않습니다.';
    }
    if (declaredType) {
      const dt = String(declaredType).toLowerCase();
      const typeFmt = dt === 'image/png' ? 'png' : dt === 'image/jpeg' ? 'jpeg' : dt === 'image/webp' ? 'webp' : '';
      if (typeFmt && typeFmt !== realFmt) return '파일 확장자와 실제 이미지 형식이 일치하지 않습니다.';
    }
    return null;
  }

  function validPin(p) {
    return !!p && typeof p.id === 'string' && Number.isInteger(p.number) && p.number > 0 &&
      Number.isFinite(p.x) && Number.isFinite(p.y) && isVersionId(p.version) &&
      typeof p.author === 'string' && (p.role === 'client' || p.role === 'designer') &&
      (p.priority === 'required' || p.priority === 'suggestion') && (p.status === 'open' || p.status === 'resolved') &&
      typeof p.body === 'string' && Array.isArray(p.replies) &&
      p.replies.every(r => r && typeof r.author === 'string' && typeof r.body === 'string' && (r.role === 'client' || r.role === 'designer'));
  }
  function validateState(s) {
    if (!s || s.schema !== SCHEMA || !s.project || typeof s.project.name !== 'string') return false;
    if (!s.versions || !s.versions.v1 || !s.versions.v2) return false;
    const keys = versionKeys(s);
    if (keys.length < 2 || keys.length > MAX_VERSIONS) return false;
    for (const k of keys) {
      const v = s.versions[k];
      if (!v || !['sample', 'upload', 'remote'].includes(v.source) || typeof v.fileName !== 'string') return false;
    }
    if (!Array.isArray(s.pins) || !s.pins.every(p => validPin(p) && !!s.versions[p.version])) return false;
    if (new Set(s.pins.map(p => p.id)).size !== s.pins.length) return false;
    if (!Number.isInteger(s.nextNumber) || s.pins.some(p => p.number >= s.nextNumber)) return false;
    if (!s.approval || !['pending', 'approved'].includes(s.approval.status)) return false;
    if (s.approval.status === 'approved' && (typeof s.approval.approverName !== 'string' || !Array.isArray(s.approval.snapshot) || !isVersionId(s.approval.version) || !s.versions[s.approval.version])) return false;
    return true;
  }
  function makeBackup(state, images, now) {
    const at = now || new Date();
    const imgs = {};
    for (const k of versionKeys(state)) imgs[k] = state.versions[k].source === 'upload' && images && images[k] ? images[k] : null;
    return { format: BACKUP_FORMAT, formatVersion: 1, exportedAtIso: at.toISOString(), exportedAtKst: kst(at, true), state: clone(state), images: imgs };
  }
  function makeWorkspaceBackup(ws, imagesByProject, now) {
    const at = now || new Date();
    const projects = ws.projects.map(p => {
      const imgs = {};
      const map = (imagesByProject && imagesByProject[p.project.id]) || {};
      for (const k of versionKeys(p)) imgs[k] = p.versions[k].source === 'upload' && map[k] ? map[k] : null;
      return { state: clone(p), images: imgs };
    });
    return { format: WORKSPACE_BACKUP_FORMAT, formatVersion: 1, exportedAtIso: at.toISOString(), exportedAtKst: kst(at, true), activeId: ws.activeId, projects };
  }
  function checkApprovalConsistency(s) {
    if (!s || !s.approval || s.approval.status !== 'approved') return true;
    const a = s.approval;
    if (a.project) {
      if (a.project.name !== s.project.name ||
          (a.project.client || '') !== (s.project.client || '') ||
          (a.project.agency || '') !== (s.project.agency || '')) return false;
    }
    const snap = Array.isArray(a.snapshot) ? a.snapshot : [];
    const cur = byNumber(s.pins || []);
    if (snap.length !== cur.length) return false;
    for (let i = 0; i < cur.length; i++) {
      if (snap[i].id !== cur[i].id || snap[i].body !== cur[i].body || snap[i].status !== cur[i].status || snap[i].priority !== cur[i].priority || snap[i].version !== cur[i].version) return false;
    }
    const hist = Array.isArray(s.approvalHistory) ? s.approvalHistory : [];
    if (hist.length) {
      const last = hist[hist.length - 1];
      if (!last || last.type !== 'approved' || last.id !== a.id || last.version !== a.version || last.approverName !== a.approverName || (last.note || '') !== (a.note || '')) return false;
      if (last.project && (last.project.name !== s.project.name || (last.project.client || '') !== (s.project.client || '') || (last.project.agency || '') !== (s.project.agency || ''))) return false;
    }
    return true;
  }
  function parseBackup(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (e) { return { error: MSG.backupFormat }; }
    if (!obj || (obj.format !== BACKUP_FORMAT && obj.format !== WORKSPACE_BACKUP_FORMAT)) return { error: MSG.backupFormat };
    if (obj.format === WORKSPACE_BACKUP_FORMAT) {
      if (!Array.isArray(obj.projects) || !obj.projects.length || obj.projects.length > MAX_PROJECTS) return { error: MSG.backupBroken };
      const out = [];
      for (const item of obj.projects) {
        if (!item || !validateState(item.state) || !checkApprovalConsistency(item.state)) return { error: MSG.backupBroken };
        const imgs = item.images || {};
        const cleanImgs = {};
        for (const k of versionKeys(item.state)) {
          if (item.state.versions[k].source === 'upload' && item.state.versions[k].fileName !== '') {
            if (!(typeof imgs[k] === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(imgs[k]))) return { error: MSG.backupBroken };
            cleanImgs[k] = imgs[k];
          } else cleanImgs[k] = null;
        }
        out.push({ state: item.state, images: cleanImgs });
      }
      return { kind: 'workspace', activeId: obj.activeId || out[0].state.project.id, projects: out };
    }
    if (!validateState(obj.state) || !checkApprovalConsistency(obj.state)) return { error: MSG.backupBroken };
    const images = obj.images || {};
    const cleanImgs = {};
    for (const k of versionKeys(obj.state)) {
      if (obj.state.versions[k].source === 'upload' && obj.state.versions[k].fileName !== '' && !(typeof images[k] === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(images[k]))) return { error: MSG.backupBroken };
      cleanImgs[k] = images[k] || null;
    }
    return { kind: 'single', state: obj.state, images: cleanImgs };
  }

  return {
    SCHEMA, WORKSPACE_SCHEMA, BACKUP_FORMAT, WORKSPACE_BACKUP_FORMAT, MAX_UPLOAD_BYTES, MAX_PROJECTS, MAX_VERSIONS, MAX_BODY_LEN, LABEL, MSG, CSV_HEADER,
    kst, utc, formatTime, clampPct, fmtPct, fmtXY, clone, isBlank, isValidEmail, countGraphemes, safeSlice, isVersionId, versionKeys, addVersion, removeVersion, initialState, makeProjectId, createBlankProject,
    promoteSyntheticProject, updateProjectMeta, clearPins, initialWorkspace, migrateWorkspace,
    addProjectToWorkspace, removeProjectFromWorkspace,
    pinsInScope, openPinsInVersion, openPinsBeforeVersion, counts, sortPins, byNumber, sortPinsBy, filterPins,
    findPin, openRequiredCount, openRequiredCountInVersion, approvalPinSignature, versionDisplayLabel, approvalCanonicalPayload, isLocked, validatePinInput, addPin, updatePin, addReply, updateReply, deleteReply, setStatus, deletePin, restorePin, movePin,
    approve, unlock, csvCell, toCSV, formatShareSummary, validateUploadMeta, validateImageBytes, validateState, checkApprovalConsistency, makeBackup, makeWorkspaceBackup, parseBackup
  };
});
