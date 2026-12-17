// 랜딩 화면 동작: 언어 전환과 14일 무료 체험 사전신청
// 한국어는 HTML 본문에, 영어는 같은 요소의 data-en 속성에 둔다.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const TEXT = {
    ko: {
      title: '시안체크 (SIANCHECK) — 카톡 시안 피드백·버전 비교·최종 승인서 1링크 툴',
      'company.REQUIRED': '회사 또는 팀 이름을 입력해 주세요.', 'company.TOO_LONG': '80자 이내로 입력해 주세요.',
      'email.REQUIRED': '업무용 이메일을 입력해 주세요.', 'email.INVALID': '이메일 주소를 정확히 입력해 주세요. 예: name@company.com',
      'plan.INVALID': '플랜을 다시 선택해 주세요.', 'memo.TOO_LONG': '메모는 300자 이내로 입력해 주세요.',
      'consent.REQUIRED': '개인정보 수집·보관에 동의해야 신청할 수 있습니다.',
      rate: '신청 요청이 너무 많습니다. 1분 뒤에 다시 시도해 주세요.', failed: '신청을 접수하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.',
      submit: '무료 체험 신청하기', sending: '접수 중…',
      newTitle: '사전신청이 접수되었습니다', newText: '주간 단위로 순차 온보딩 안내 메일을 발송합니다. 결제는 진행되지 않았습니다.',
      dupTitle: '이미 신청된 이메일입니다', dupText: '기존 신청이 그대로 유지되므로 다시 신청하지 않으셔도 됩니다. 체험 준비가 되는 대로 이메일로 안내드리겠습니다.',
      delInvalid: '올바른 이메일 주소를 입력해 주세요.', delOk: '등록된 이메일이 있는 경우 즉시 삭제 처리되었습니다.',
      delFail: '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.', delNet: '네트워크 오류가 발생했습니다. 다시 시도해 주세요.',
      planLabel: { free: '스타터(무료) · 월 0원', solo: '솔로 · 월 14,000원', studio: '스튜디오 팀 · 월 29,000원', pro: '에이전시 프로 · 월 59,000원' }
    },
    en: {
      title: 'SIANCHECK — Design Feedback & Client Sign-off',
      'company.REQUIRED': 'Enter your studio or team name.', 'company.TOO_LONG': 'Use 80 characters or fewer.',
      'email.REQUIRED': 'Enter your work email.', 'email.INVALID': 'Enter a valid email address, such as name@company.com.',
      'plan.INVALID': 'Choose a plan again.', 'memo.TOO_LONG': 'Keep your note to 300 characters or fewer.',
      'consent.REQUIRED': 'You need to agree before signing up.',
      rate: 'Too many attempts. Please try again in a minute.', failed: 'We couldn’t submit your sign-up. Check your connection and try again.',
      submit: 'Join the free trial', sending: 'Submitting…',
      newTitle: 'You’re on the list', newText: 'We invite studios in weekly batches. Watch your inbox — no payment has been made.',
      dupTitle: 'This email is already signed up', dupText: 'Your earlier sign-up is still in place, so there’s nothing more to do. We’ll email you in our next weekly onboarding batch.',
      delInvalid: 'Enter a valid email address.', delOk: 'If that email was registered, it has been deleted immediately.',
      delFail: 'Could not process the request. Please try again shortly.', delNet: 'Network error. Please try again.',
      planLabel: { free: 'Free · $0/mo', solo: 'Solo · $12/mo', studio: 'Studio Team · $24/mo', pro: 'Agency Pro · $49/mo' }
    }
  };
  const t = key => TEXT[Launch.lang][key];

  // ---------- 언어 ----------
  const texts = $$('[data-en]').map(el => ({ el, ko: el.dataset.ko !== undefined ? el.dataset.ko : el.textContent, en: el.dataset.en }));
  const attrs = ['aria-label', 'alt', 'src'].flatMap(name => $$(`[data-en-${name}]`).map(el => ({
    el, name,
    ko: el.hasAttribute('data-ko-' + name) ? el.getAttribute('data-ko-' + name) : el.getAttribute(name),
    en: el.getAttribute('data-en-' + name)
  })));
  const errors = {};                                  // { 항목: 오류 코드 }. 언어를 바꾸면 같은 오류를 다시 쓴다
  let formError = null, done = null, sending = false, lastSubmitted = null, deleteMsgKey = null;

  function renderForm() {
    for (const name of ['company', 'email', 'plan', 'memo', 'consent']) {
      $('#' + name).setAttribute('aria-invalid', String(!!errors[name]));
      $('#' + name + 'Err').textContent = errors[name] ? t(name + '.' + errors[name]) : '';
    }
    $('#formErr').textContent = formError ? t(formError) : '';
    $('#trialSubmit').disabled = sending;
    $('#trialSubmit').textContent = t(sending ? 'sending' : 'submit');
    $('#trialForm').hidden = !!done;
    $('#trialDone').hidden = !done;
    if ($('#trialSandboxNote')) $('#trialSandboxNote').hidden = !!done;
    if ($('#trialSandboxLink')) $('#trialSandboxLink').hidden = !!done;
    if (done) {
      $('#doneTitle').textContent = t(done + 'Title');
      $('#doneText').textContent = t(done + 'Text');
      const sumEl = $('#doneSummary');
      if (sumEl) {
        if (lastSubmitted) {
          sumEl.hidden = false;
          sumEl.textContent = [lastSubmitted.company, lastSubmitted.email, t('planLabel')[lastSubmitted.plan] || lastSubmitted.plan].join(' · ');
        } else sumEl.hidden = true;
      }
    }
  }
  function renderLang() {
    const lang = Launch.lang;
    document.title = t('title');
    for (const i of texts) i.el.textContent = i[lang];
    // 큰 제목에서 sign-off가 붙임표 뒤에서 줄바꿈되지 않게 묶는다
    for (const el of $$('h1, h2')) {
      const node = el.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) continue;
      const at = node.data.indexOf('sign-off');
      if (at < 0) continue;
      const word = node.splitText(at), span = document.createElement('span');
      word.splitText('sign-off'.length);
      span.className = 'keep';
      word.replaceWith(span);
      span.append(word);
    }
    for (const i of attrs) i.el.setAttribute(i.name, i[lang]);
    for (const a of $$('[data-keep-lang]')) a.setAttribute('href', a.getAttribute('href').split('?')[0] + '?lang=' + lang);
    for (const b of $$('.lang [data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
    if ($('#deleteMsg')) $('#deleteMsg').textContent = deleteMsgKey ? t(deleteMsgKey) : '';
    renderForm();
  }
  for (const b of $$('.lang [data-lang]')) b.addEventListener('click', () => { Launch.setLang(b.dataset.lang); renderLang(); });

  // ---------- 사전신청 ----------
  for (const a of $$('[data-pick]')) a.addEventListener('click', () => {
    $('#plan').value = a.dataset.pick;
    if (!done) setTimeout(() => { if ($('#company')) $('#company').focus({ preventScroll: true }); }, 150);
  });
  function validate(v) {
    const found = {};
    if (!v.company) found.company = 'REQUIRED';
    if (!v.email) found.email = 'REQUIRED'; else if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(v.email)) found.email = 'INVALID';
    if (!v.consent) found.consent = 'REQUIRED';
    return found;
  }
  function showErrors(found) {
    for (const k of Object.keys(errors)) delete errors[k];
    Object.assign(errors, found);
    renderForm();
    const first = ['company', 'email', 'plan', 'memo', 'consent'].find(k => errors[k]);
    if (first) $('#' + first).focus();
  }
  for (const name of ['company', 'email', 'plan', 'memo', 'consent']) $('#' + name).addEventListener('input', () => {
    if (errors[name]) { delete errors[name]; renderForm(); }
  });
  $('#trialForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (sending) return;
    const v = { company: $('#company').value.trim(), email: $('#email').value.trim(), plan: $('#plan').value, memo: $('#memo').value.trim(), consent: $('#consent').checked };
    formError = null;
    const found = validate(v);
    if (Object.keys(found).length) { showErrors(found); return; }
    sending = true;
    showErrors({});
    try {
      const res = await fetch('/api/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...v, lang: Launch.lang, ...Launch.utm }) });
      const body = await res.json();
      sending = false;
      if (res.ok) {
        lastSubmitted = { company: v.company, email: v.email, plan: v.plan };
        done = body.alreadyRegistered ? 'dup' : 'new';
        renderForm();
        $('#trialDone').focus();
      } else if (body.fields) showErrors(body.fields);
      else { formError = res.status === 429 ? 'rate' : 'failed'; renderForm(); }
    } catch (err) {
      sending = false; formError = 'failed'; renderForm();
    }
  });

  // ---------- 자가 삭제 창구 ----------
  $('#deleteForm').addEventListener('submit', async e => {
    e.preventDefault();
    const email = $('#deleteEmail').value.trim();
    const msg = $('#deleteMsg');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      deleteMsgKey = 'delInvalid';
      msg.textContent = t(deleteMsgKey);
      return;
    }
    try {
      const res = await fetch('/api/waitlist/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      deleteMsgKey = res.ok ? 'delOk' : 'delFail';
      msg.textContent = t(deleteMsgKey);
      if (res.ok) {
        $('#deleteEmail').value = '';
        $('#company').value = '';
        $('#email').value = '';
        $('#memo').value = '';
        $('#consent').checked = false;
        for (const k of Object.keys(errors)) delete errors[k];
        if (done && (!lastSubmitted || lastSubmitted.email.toLowerCase() === email.toLowerCase())) {
          done = null;
          lastSubmitted = null;
        }
        renderForm();
      }
    } catch (err) {
      deleteMsgKey = 'delNet';
      msg.textContent = t(deleteMsgKey);
    }
  });

  // ---------- 시작과 계측 ----------
  renderLang();
  Launch.track('pageview');
  new IntersectionObserver((entries, observer) => {
    if (!entries.some(e => e.isIntersecting)) return;
    observer.disconnect();
    Launch.track('pricing_view');
  }, { threshold: 0.5 }).observe($('.plans .best'));
})();
