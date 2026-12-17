# SIANCHECK | 시안체크

Design feedback and client sign-off with one link.
링크 하나로 받는 시안 피드백과 최종 승인.

## English

This repository contains the SIANCHECK launch site.

- `/`: landing page in Korean and English, with pricing and a 14-day free trial sign-up form
- `/demo`: live sandbox that works without an account. Images you upload stay in your browser.

There is no payment feature. All sample projects, people and companies in the sandbox are fictional.

### Run locally

Tested with Node.js 22.18. There are no npm dependencies.

```sh
node server.js
```

Open http://localhost:4173.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4173` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `./data` | SQLite directory |
| `ADMIN_TOKEN` | not set | Enables the admin API. Without it, admin routes return 404. |
| `PUBLIC_ORIGIN` | `https://siancheck.onrender.com` | Public origin, including `https://`, used in canonical, Open Graph, sitemap and robots URLs |
| `GOOGLE_SITE_VERIFICATION` | not set | Google Search Console code (the `content` value only) |
| `NAVER_SITE_VERIFICATION` | not set | Naver Search Advisor code (the `content` value only) |
| `BING_SITE_VERIFICATION` | not set | Bing Webmaster Tools code (the `content` value only) |

### Search and link previews

Korean meta tags live in `public/index.html` and `public/demo/index.html`. `seo.js` holds the English text, JSON-LD and sitemap. After changing the preview card text in `tests/e2e.cdp.js`, run `node tests/e2e.cdp.js --og` to rebuild the Open Graph images and PNG icons.

### Admin API

Send `Authorization: Bearer <ADMIN_TOKEN>`.

- `GET /api/admin/summary`: visits, sandbox opens, pricing views and sign-ups by UTM source
- `GET /api/admin/waitlist.csv`: sign-ups as CSV

### Data storage

Sign-ups and visit counts are stored in SQLite under `DATA_DIR`. Use persistent storage in production. On a host with an ephemeral file system, this data is lost when the service restarts or redeploys.

Raw IP addresses and user agents are not stored. Unique visits are counted with a salted one-way hash that changes every day.

### Test

```sh
npm test
node tests/e2e.cdp.js
```

The end-to-end test needs Google Chrome. Set `CHROME_PATH` if it is not in the default Windows location.

## 한국어

시안체크 런칭 사이트 저장소입니다.

- `/`: 한국어와 영어 소개, 요금, 14일 무료 체험 사전신청
- `/demo`: 로그인 없이 쓰는 체험 샌드박스. 올린 이미지는 브라우저 안에서만 처리합니다.

결제 기능은 없으며, 샌드박스의 프로젝트와 인물, 업체는 모두 가상입니다.

### 로컬 실행

Node.js 22.18에서 시험했으며 npm 패키지는 사용하지 않습니다.

```sh
node server.js
```

브라우저에서 http://localhost:4173 을 엽니다. 환경 변수와 관리 API는 위 영문 설명과 같습니다.

### 데이터 보관

사전신청과 방문 집계는 `DATA_DIR`의 SQLite에 저장합니다. 운영 환경에서는 영구 저장소를 사용해야 합니다. 파일 시스템이 임시인 호스팅에서는 재시작하거나 재배포할 때 데이터가 사라집니다.
