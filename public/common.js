// 랜딩과 샌드박스가 함께 쓰는 언어 결정, UTM 보관, 방문 계측
(function () {
  'use strict';
  const LANG_KEY = 'siancheck.lang', UTM_KEY = 'siancheck.utm';
  const UTM_NAMES = ['utm_source', 'utm_medium', 'utm_campaign'];
  // 저장소를 막은 브라우저에서도 화면은 동작해야 하므로 실패하면 저장하지 않은 상태로 둔다
  const read = (storage, key) => { try { return window[storage].getItem(key); } catch (e) { return null; } };
  const write = (storage, key, value) => { try { window[storage].setItem(key, value); } catch (e) { /* 위 설명 참고 */ } };
  const params = new URLSearchParams(location.search);
  const valid = v => v === 'ko' || v === 'en' ? v : null;

  // 주소의 언어, 지난 선택, 서버가 Accept-Language로 정한 문서 언어 순으로 정한다.
  // navigator.language를 쓰면 검색 로봇이 한국어 대표 주소를 영어로 렌더링해 canonical과 어긋난다
  let lang = valid(params.get('lang')) || valid(read('localStorage', LANG_KEY)) || valid(document.documentElement.lang) || 'ko';
  if (valid(params.get('lang'))) write('localStorage', LANG_KEY, lang);
  document.documentElement.lang = lang;

  // 랜딩에서 샌드박스를 거쳐 돌아와 신청해도 처음 유입된 경로를 유지한다
  let utm = {};
  if (UTM_NAMES.some(n => params.get(n))) {
    for (const n of UTM_NAMES) utm[n] = (params.get(n) || '').slice(0, 100);
    write('sessionStorage', UTM_KEY, JSON.stringify(utm));
  } else {
    try { utm = JSON.parse(read('sessionStorage', UTM_KEY)) || {}; } catch (e) { utm = {}; }
  }

  const sent = new Set();
  window.Launch = {
    get lang() { return lang; },
    get utm() { return { ...utm }; },
    setLang(next) {
      lang = next;
      write('localStorage', LANG_KEY, next);
      document.documentElement.lang = next;
      const url = new URL(location.href);
      url.searchParams.set('lang', next);
      history.replaceState(null, '', url);
    },
    track(event) {
      if (sent.has(event)) return;
      sent.add(event);
      // 계측이 실패해도 방문자의 화면에는 영향을 주지 않는다
      fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, lang, ...utm }), keepalive: true }).catch(() => {});
    }
  };
})();
