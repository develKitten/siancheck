// 검색·링크 미리보기용 서버 렌더링: KO/EN <head>, JSON-LD, 사이트맵, 소유권 인증 메타
// 한국어 메타는 public/*.html에 있고, 영어와 비공개 검수룸은 같은 태그의 값을 여기 문구로 바꾼다
'use strict';

const DEFAULT_ORIGIN = 'https://siancheck.onrender.com';

const LANDING_EN = {
  title: 'SIANCHECK — Design Feedback & Client Sign-off',
  description: 'Stop chasing design feedback in chat. One link for pinned client comments, live revision compare, Figma import, and a final sign-off PDF. No login to try.',
  keywords: 'SIANCHECK, design feedback tool, client feedback, design approval software, design sign-off, design version compare, website feedback tool, agency review tool, Figma comments alternative',
  imageAlt: 'SIANCHECK: numbered feedback pins on a homepage design with a final sign-off badge'
};
const DEMO_EN = {
  title: 'SIANCHECK Live Sandbox — Try Design Feedback Without Login',
  description: 'Drop pins on a sample design, compare V1 and V2 with a live slider, and export a final sign-off sheet. Runs in your browser with no login or card.',
  imageAlt: LANDING_EN.imageAlt
};
const ROOM = {
  ko: { title: '시안체크 · 시안 검수 · 최종 승인', description: '가입 없이 시안을 확인하고 핀으로 의견을 남길 수 있는 비공개 검수 링크입니다.' },
  en: { title: 'SIANCHECK · Design review · Final sign-off', description: 'A private review link. Open the design and leave pinned feedback with no sign-up.' }
};

const APP_TEXT = {
  ko: {
    name: '시안체크 (SIANCHECK)', brand: '시안체크', alternateName: 'SIANCHECK', currency: 'KRW',
    description: '클라이언트 좌표 핀 피드백, 시안 버전 비교, 최종 승인서까지 링크 하나로 처리하는 디자인 시안 검수 웹 서비스입니다.',
    features: ['비회원 좌표 핀 피드백', 'V1~V6 슬라이더·나란히 비교', '실시간 클라우드 공유룸', '화면 캡처', '피그마 프레임 가져오기', '모바일 검수', '최종 승인서 PDF·수정 내역 CSV'],
    offers: [['스타터(무료)', 0], ['솔로', 14000], ['스튜디오 팀', 29000], ['에이전시 프로', 59000]]
  },
  en: {
    name: 'SIANCHECK', brand: 'SIANCHECK', currency: 'USD',
    description: 'A web app for design review: pinned client feedback, revision compare, and a final sign-off record in one link.',
    features: ['Pinned client feedback with no login', 'Slider and side-by-side compare for V1 to V6', 'Live cloud review rooms', 'Screen capture', 'Figma frame import', 'Mobile review', 'Final sign-off PDF and revision log CSV'],
    offers: [['Free', 0], ['Solo', 12], ['Studio Team', 24], ['Agency Pro', 49]]
  }
};

const VERIFICATION_META = { google: 'google-site-verification', naver: 'naver-site-verification', bing: 'msvalidate.01' };

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function unescapeHtml(s) {
  return String(s).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

// PUBLIC_ORIGIN이 잘못되어도 서비스는 떠야 하므로 경고를 남기고 기본 도메인을 쓴다
function resolveOrigin(value) {
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_ORIGIN;
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch (e) { /* 아래에서 함께 경고한다 */ }
  console.warn('PUBLIC_ORIGIN_INVALID fallback=' + DEFAULT_ORIGIN);
  return DEFAULT_ORIGIN;
}

// 태그가 없으면 다른 언어의 메타가 조용히 남으므로 기동 단계에서 실패시킨다
function replaceOne(html, re, next) {
  if (!re.test(html)) throw new Error('SEO_TAG_MISSING ' + re);
  return html.replace(re, next);
}
function setMeta(html, key, value) {
  return replaceOne(html, new RegExp(`(<meta (?:name|property)="${key}" content=")[^"]*(">)`), (full, head, tail) => head + escapeAttr(value) + tail);
}
function setText(html, text) {
  html = replaceOne(html, /<title>[^<]*<\/title>/, () => `<title>${escapeAttr(text.title)}</title>`);
  for (const key of ['og:title', 'twitter:title']) html = setMeta(html, key, text.title);
  for (const key of ['description', 'og:description', 'twitter:description']) html = setMeta(html, key, text.description);
  return html;
}

function localizeHeadEn(koHtml, text, url, origin) {
  let html = setText(replaceOne(koHtml, /<html lang="ko">/, () => '<html lang="en">'), text);
  html = replaceOne(html, /(<link rel="canonical" href=")[^"]*(">)/, (full, head, tail) => head + escapeAttr(url) + tail);
  const image = origin + '/assets/og-en.png';
  const metas = {
    'og:site_name': 'SIANCHECK', 'og:locale': 'en_US', 'og:locale:alternate': 'ko_KR', 'og:url': url,
    'og:image': image, 'og:image:alt': text.imageAlt, 'twitter:image': image, 'twitter:image:alt': text.imageAlt,
    ...(text.keywords && { keywords: text.keywords })
  };
  for (const [key, value] of Object.entries(metas)) html = setMeta(html, key, value);
  return html;
}
const landingHeadEn = (html, origin) => localizeHeadEn(html, LANDING_EN, origin + '/?lang=en', origin);
const renderDemoEn = (html, origin) => localizeHeadEn(html, DEMO_EN, origin + '/demo?lang=en', origin);

// 비공개 검수룸: 색인을 막고, 공유 미리보기가 /demo로 합쳐지지 않게 대표 주소 태그를 뺀다
function renderRoom(demoHtml, lang) {
  const html = setMeta(setText(demoHtml, ROOM[lang]), 'robots', 'noindex, nofollow, noarchive');
  return html.replace(/<(?:link rel="(?:canonical|alternate)"|meta property="og:url")[^>]*>\r?\n?/g, '');
}

// FAQ는 화면 문구에서 직접 읽어 구조화 데이터와 본문이 어긋나지 않게 한다
function readFaq(koHtml, lang) {
  const re = /<summary data-en="([^"]*)">([^<]*)<\/summary>\s*<p data-en="([^"]*)">([^<]*)<\/p>/g;
  return [...koHtml.matchAll(re)].map(([, qEn, qKo, aEn, aKo]) => (lang === 'en' ? [qEn, aEn] : [qKo, aKo]).map(unescapeHtml));
}

function jsonLd(koHtml, lang, origin) {
  const t = APP_TEXT[lang];
  const url = origin + (lang === 'en' ? '/?lang=en' : '/');
  const organization = { '@id': origin + '/#organization' };
  const names = { name: t.brand, ...(t.alternateName && { alternateName: t.alternateName }) };
  const graph = [
    { '@type': 'Organization', ...organization, ...names, url: origin + '/', logo: origin + '/assets/icon-512.png' },
    { '@type': 'WebSite', '@id': origin + '/#website', ...names, url: origin + '/', inLanguage: ['ko', 'en'], publisher: organization },
    {
      '@type': 'SoftwareApplication', '@id': url + '#software', name: t.name, description: t.description, url, inLanguage: lang,
      applicationCategory: 'DesignApplication', operatingSystem: 'Web', image: `${origin}/assets/og-${lang}.png`, featureList: t.features, publisher: organization,
      offers: t.offers.map(([name, price]) => ({
        '@type': 'Offer', name, price: String(price), priceCurrency: t.currency, url: url + '#pricing',
        priceSpecification: {
          '@type': 'UnitPriceSpecification', price: String(price), priceCurrency: t.currency, unitCode: 'MON',
          ...(lang === 'ko' && price > 0 && { valueAddedTaxIncluded: false })
        }
      }))
    },
    {
      '@type': 'FAQPage', '@id': url + '#faq', inLanguage: lang,
      mainEntity: readFaq(koHtml, lang).map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } }))
    }
  ];
  const body = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${body}</script>\n`;
}

function verificationMeta(codes) {
  return Object.entries(VERIFICATION_META).map(([key, name]) => {
    const code = String((codes && codes[key]) || '').trim();
    return code ? `<meta name="${name}" content="${escapeAttr(code)}">\n` : '';
  }).join('');
}
const appendHead = (html, extra) => replaceOne(html, /<\/head>/, () => extra + '</head>');

// pages: [{ path, lastmod(Date), changefreq, priority: [한국어, 영어] }]
function sitemap(pages, origin) {
  const entries = pages.flatMap(page => {
    const ko = origin + page.path, en = ko + '?lang=en';
    const links = [['ko', ko], ['en', en], ['x-default', ko]]
      .map(([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${escapeAttr(href)}"/>\n`).join('');
    return [ko, en].map((loc, i) => `  <url>\n    <loc>${escapeAttr(loc)}</loc>\n    <lastmod>${page.lastmod.toISOString().slice(0, 10)}</lastmod>\n    <changefreq>${page.changefreq}</changefreq>\n    <priority>${page.priority[i]}</priority>\n${links}  </url>\n`);
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' + entries.join('') + '</urlset>\n';
}

module.exports = { DEFAULT_ORIGIN, escapeAttr, unescapeHtml, resolveOrigin, landingHeadEn, renderDemoEn, renderRoom, jsonLd, verificationMeta, appendHead, sitemap };
