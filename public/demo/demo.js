// 공개 체험판 연결부: 언어(KO/EN), 상단 안내 바, 방문 계측. core.js와 sample.js 다음, app.js 앞에서 실행한다.
// 작업 화면(app.js)은 한국어로 그리고, 영어에서는 화면에 추가되는 글을 사전으로 바꾼다. 사용자가 입력한 글은 바꾸지 않는다.
(function () {
  'use strict';
  const C = window.SiancheckCore;
  const EN_MODE = Launch.lang === 'en';
  const STORE_KEY = 'siancheck.workspace.v1';

  // ---------- 가상 예시 데이터의 영어 원고 ----------
  const SAMPLE_EN = {
    'ATELIER ORO 2026 가을 컬렉션 홈페이지 시안': 'ATELIER ORO Fall 2026 homepage design',
    '아틀리에 오로 (가상 클라이언트)': 'Atelier Oro (sample client)',
    '스튜디오 모노라인 (가상 에이전시)': 'Studio Monoline (sample agency)',
    '가상 합성 프로젝트 (실제 고객사·실거래 데이터가 아닌 시연용 예시)': 'Sample demo project (synthetic data)',
    '1차 홈페이지 레이아웃 시안 (톤다운 버튼 · 기본 쇼룸 블록)': 'First homepage layout (muted CTA buttons, base showroom block)',
    '히어로·예약 버튼 대비 강화, 제품 3종 가격 표기 정리, 쇼룸 운영시간 추가': 'Higher CTA contrast, updated product pricing format, showroom hours added',
    '김서연 팀장': 'Maya Chen', '박지훈 디자이너': 'Liam Carter', '이도현 대표': 'Daniel Brooks',
    '히어로 Explore Collection 버튼 명도가 배경과 비슷해 잘 보이지 않습니다. 짙은 차콜(#141414) 배경에 흰 글자로 대비를 높여 주세요.': 'The Explore Collection button in the hero blends into the background. Please switch to white text on dark charcoal (#141414) for stronger contrast.',
    'V2 시안에서 #141414 단색 배경과 순백 텍스트로 대비를 보강했습니다. V1↔V2 슬라이더 비교로 확인해 주세요.': 'Updated in V2 with a solid #141414 fill and pure white text. Check the before/after with the V1↔V2 slider.',
    '국내 한남 쇼룸 공식 사이트라 제품 3종 가격을 달러($) 대신 KRW 원화 표기로 통일해 주세요.': 'Please standardize the price labels across all three featured products so the typography and spacing match the catalog spec.',
    'Lume Lamp KRW 620,000 / Sora Chair KRW 1,620,000 / Mono Table KRW 1,150,000으로 반영 완료했습니다.': 'Standardized all three product price rows in V2 with consistent tabular alignment.',
    '하단 쇼룸 안내에 운영시간(Tue — Sun, 11:00–19:00)을 추가하고 Book a Visit 버튼 시인성을 높였습니다. 영업시간 표기가 맞는지 확인 부탁드립니다.': 'Added flagship opening hours (Tue — Sun, 11:00–19:00) and boosted contrast on the Book a Visit CTA. Could you confirm the hours?',
    '영문 메인 카피(Quiet Forms for Living) 아래에 1줄 국문 보조 설명을 넣을지, 영문 단독으로 유지할지 최종 승인 전 확인이 필요합니다.': 'Before final sign-off, please confirm whether we should add a one-line subheading under “Quiet Forms for Living” or keep the hero headline standalone.',
    'V1 초안 룩북 섹션 여백이 살짝 좁아 보입니다. V2 반영 시 모바일 세로 여백도 함께 점검해 주세요.': 'The V1 lookbook section feels slightly tight vertically. Let’s review mobile vertical padding when preparing V2.'
  };
  const SAMPLE_KO = Object.fromEntries(Object.entries(SAMPLE_EN).map(([ko, en]) => [en, ko]));
  const labelEn = s => s.replace(/V(\d) 초안/g, 'V$1 Draft').replace(/V(\d) 수정본/g, 'V$1 Revision');
  function convert(value, key) {
    if (typeof value === 'string') {
      const map = EN_MODE ? SAMPLE_EN : SAMPLE_KO;
      if (Object.hasOwn(map, value)) return map[value];
      if (key !== 'label') return value;
      return EN_MODE ? value.replace(/^V(\d) 초안$/, 'V$1 Draft').replace(/^V(\d) 수정본$/, 'V$1 Revision') : value.replace(/^V(\d) Draft$/, 'V$1 초안').replace(/^V(\d) Revision$/, 'V$1 수정본');
    }
    if (Array.isArray(value)) return value.map(v => convert(v));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(v, k)]));
    return value;
  }
  // 예시 원고와 기본 버전 이름만 현재 언어로 맞춘다. 사용자가 쓴 글은 사전에 없으므로 그대로 남는다
  if (EN_MODE) window.SIANCHECK_SAMPLE = convert(window.SIANCHECK_SAMPLE);
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved) localStorage.setItem(STORE_KEY, JSON.stringify(convert(JSON.parse(saved))));
  } catch (e) { /* 손상된 저장본은 app.js가 예시로 되돌린다 */ }

  // ---------- 화면 문구의 영어 사전 ----------
  const EN = {
    '시안 캔버스로 이동': 'Skip to design canvas', '피드백으로 이동': 'Skip to feedback', '시안체크': '',
    '프로젝트 정보 편집 및 전환': 'Edit or switch project', '예시 시안': 'Sample', '가상 예시 시안': 'Sample design', '내 시안': 'Your design', '시안 미등록': 'no design yet',
    '버전 및 비교 보기': 'Versions and compare views', '버전 선택': 'Select version', '슬라이더 비교': 'Slider', '나란히 비교': 'Side by side',
    '내 시안 올리기': 'Upload design', '시안 올리기': 'Upload', '라이브 공유': 'Live share', '링크 공유': 'Share', '공유': 'Share',
    '실시간 · {n}명': 'Live · {n} viewing', '실시간 클라우드 룸 · 여러 기기에서 동시 동기화': 'Live cloud room · Synced across devices',
    '모바일 화면 전환': 'Mobile view switch', '시안 보기': 'Design', '피드백': 'Feedback',
    '화면 캡처': 'Capture screen', '피그마 가져오기': 'Import Figma', '가져올 대상 버전': 'Target version', '적용 버전': 'Target version',
    '시안 이미지 업로드, 라이브 화면 캡처, 클립보드 붙여넣기(Ctrl+V), 피그마 프레임 가져오기를 지원합니다.': 'Upload images, capture your screen live, paste (Ctrl+V), or import a Figma frame.',
    '피그마 프레임 링크 + 개인 토큰으로 바로 가져오거나, 피그마에서 Copy as PNG(Ctrl+Shift+C) 후 Ctrl+V로 붙여넣으세요. 토큰은 서버에 저장되지 않습니다.': 'Paste a Figma frame URL + personal access token (never stored on server), or press Copy as PNG in Figma and Ctrl+V here.',
    '피그마 프레임 URL': 'Figma frame URL', '피그마 개인 토큰': 'Figma Personal Access Token', '피그마 프레임 가져오기': 'Fetch Figma frame',
    '발급 경로: Figma Settings → Security → Personal access tokens (File content: Read)': 'Create at Figma Settings → Security → Personal access tokens (File content: Read).',
    '피그마에서 가져오는 중…': 'Fetching from Figma…', '피그마 프레임을 {v} 슬롯에 가져왔습니다.': 'Imported Figma frame into {v}.',
    '피그마 프레임 URL과 개인 토큰을 입력해 주세요.': 'Enter both the Figma frame URL and your personal access token.',
    '피그마 프레임을 가져오지 못했습니다. 프레임 URL(node-id 포함)과 토큰 권한을 확인해 주세요.': 'Could not fetch the Figma frame. Check the URL (including node-id) and token permissions.',
    '피그마 토큰 인증에 실패했습니다(401). 개인 토큰이 유효한지 확인해 주세요.': 'Figma authentication failed (401). Check that your personal access token is valid.',
    '이 피그마 파일에 대한 읽기 권한이 없습니다(403). 토큰 권한(File content: Read)을 확인해 주세요.': 'No read permission for this Figma file (403). Check token scope (File content: Read).',
    '피그마 파일 또는 지정한 프레임(node-id)을 찾을 수 없습니다(404).': 'Figma file or target frame (node-id) was not found (404).',
    '피그마 API 요청 한도를 초과했습니다(429). 잠시 후 다시 시도해 주세요.': 'Figma API rate limit exceeded (429). Try again shortly.',
    '올바른 피그마 프레임 URL(node-id 포함)을 입력해 주세요.': 'Enter a valid Figma frame URL (including node-id).',
    '피그마 프레임을 가져오지 못했습니다. 네트워크 연결을 확인해 주세요.': 'Could not fetch the Figma frame. Check your network connection.',
    '저장된 토큰 지우기': 'Clear saved token', '이 탭에 임시 보관된 피그마 토큰을 지웠습니다.': 'Cleared saved Figma token from this tab.',
    '화면 캡처 이미지를 {v} 슬롯에 넣었습니다.': 'Captured screen into {v}.',
    '이 브라우저에서는 화면 캡처를 지원하지 않습니다. 스크린샷 후 Ctrl+V로 붙여넣으세요.': 'Screen capture is not supported in this browser. Take a screenshot and paste with Ctrl+V.',
    '화면 캡처가 취소되었습니다.': 'Screen capture cancelled.',
    '실시간 클라우드 공유': 'Live cloud sharing',
    '실시간 클라우드 링크를 만들면 여러 노트북과 스마트폰(카톡)에서 가입 없이 동시에 접속해 핀·답글·화면 캡처·승인을 라이브로 동기화할 수 있습니다.': 'Create a live cloud link so laptops and phones can join with zero login and sync pins, replies, screen captures, and sign-off in real time.',
    '실시간 클라우드 룸이 활성화되어 있습니다. 아래 클라이언트 링크를 카톡·이메일로 전달하면 가입 없이 바로 검수할 수 있습니다.': 'This live cloud room is active. Share the client guest link below so reviewers can join with zero login.',
    '링크는 14일간 유지되며, 클라이언트 링크에서는 디자이너 핀 수정·삭제와 잠금 해제가 자동 차단됩니다.': 'Links stay active for 14 days. Guest links automatically block deleting designer pins or unlocking approvals.',
    '에이전시 계정 로그인 후 실전 클라우드 룸 1회를 무료로 생성할 수 있습니다. 클라이언트 링크는 가입 없이 14일간 유지되며, 타인 핀 수정·삭제와 잠금 해제가 자동 차단됩니다.': 'Sign in to create 1 free live cloud room. Client links need no login, stay active for 14 days, and block editing/deleting others’ pins.',
    '무료 실전 체험 1회를 사용해 실시간 클라우드 룸을 생성합니다. 클라이언트 링크는 가입 없이 14일간 유지됩니다.': 'Uses your 1 free live cloud room trial. Client links require no login and stay active for 14 days.',
    '무료 실전 체험 1회를 모두 사용했습니다. 기존 체험 룸을 이어서 쓰거나 유료 플랜을 신청해 주세요.': 'You have used your 1 free live room trial. Reopen your trial room or upgrade to a paid plan.',
    '시안체크 로그인 · 무료 체험 1회': 'Sign in · 1 free live trial',
    '가입 시 설정한 이름이 자동 고정되어 채팅처럼 Enter로 바로 핀 피드백을 남기고, 실시간 클라우드 룸 1회를 무료로 생성할 수 있습니다.': 'Your display name stays saved so you can drop pins and press Enter like chat, plus create 1 free live cloud room.',
    '계정 방식': 'Account mode', '무료 가입 (1회 체험)': 'Sign up (1 free trial)', '로그인': 'Log in', '로그아웃': 'Log out',
    '표시 이름': 'Display name', '(필수 · 핀 작성자로 자동 고정)': '(required · auto-saved as pin author)',
    '업무용 이메일': 'Work email', '비밀번호': 'Password', '(6자 이상)': '(6+ characters)', '6자 이상 입력': 'At least 6 characters',
    '무료 체험 시작': 'Start free trial', '내 실시간 클라우드 룸': 'My live cloud rooms',
    '무료 실전 클라우드 룸 1회 사용 가능': '1 free live cloud room available',
    '무료 실전 체험 1회 사용 완료 · 유료 플랜 전환 가능': '1 free trial used · Ready to upgrade',
    '표시 이름을 입력해 주세요.': 'Enter your display name.',
    '비밀번호는 6자 이상 입력해 주세요.': 'Password must be at least 6 characters.',
    '이미 가입된 이메일입니다. 로그인 탭을 이용해 주세요.': 'This email is already registered. Switch to Log in.',
    '이메일 또는 비밀번호가 올바르지 않습니다.': 'Invalid email or password.',
    '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.': 'Too many attempts. Try again shortly.',
    '계정 처리에 실패했습니다. 입력 정보를 확인해 주세요.': 'Could not sign in. Please check your details.',
    '네트워크 오류로 처리하지 못했습니다. 다시 시도해 주세요.': 'Network error. Please try again.',
    '가입이 완료되었습니다. 무료 체험 1회로 바로 시작할 수 있습니다.': 'Account created! Your 1 free live room trial is ready.',
    '로그인했습니다.': 'Signed in.', '로그아웃했습니다.': 'Signed out.',
    '무료 실전 체험 1회를 모두 사용했습니다': 'You’ve used your 1 free live trial',
    '2건째 실시간 클라우드 프로젝트부터는 Solo(월 14,000원) 또는 Studio Team(월 29,000원 · 팀원 무제한) 플랜으로 이용하실 수 있습니다.': 'To create a 2nd live cloud room, upgrade to Solo ($12/mo) or Studio Team ($24/mo · unlimited seats).',
    '진행 중인 무료 체험 룸 다시 열기': 'Reopen your active trial room',
    '현재 결제 없이 14일 유료 플랜 전환 신청만 접수 중이며, 신청 즉시 추가 체험 슬롯을 안내해 드립니다.': 'No payment is collected yet — submit an upgrade request and we’ll unlock additional rooms for your 14-day trial.',
    '요금 비교': 'View pricing', '유료 플랜 시작하기 →': 'Upgrade plan →', '업그레이드 요청하기 →': 'Request upgrade →',
    '가입 또는 로그인을 완료하면 현재 시안으로 무료 실전 클라우드 룸 1회가 즉시 생성됩니다.': 'Once you sign up or log in, your 1 free live cloud room will be created immediately with this design.',
    '클라이언트 화면 미리보기': 'Preview client view', '실시간 클라우드 링크 만들기': 'Create live cloud link', '클라우드 룸 생성 중…': 'Creating live room…',
    '클라이언트 공유 링크': 'Client guest link', '(비회원·카톡 모바일 전달용 · 타인 핀 삭제 불가)': '(no login · mobile-ready · cannot delete others’ pins)',
    '안내 문구 복사': 'Copy invite', '클라이언트 안내 문구와 링크를 복사했습니다.': 'Client invite message and link copied.',
    '에이전시 편집 링크 열기': 'Agency editor link', '팀 내부 전용 · 고객 공유 금지': 'Team only · Do not share with clients',
    '에이전시 편집 링크': 'Agency editor link', '(팀원·내 다른 노트북용 · 시안 업로드/잠금해제 가능)': '(for your team / other laptops · can upload & unlock)',
    '편집 링크 복사': 'Copy editor link',
    '복사': 'Copy', '보기': 'View', '새 글': 'NEW', '실시간 클라우드 링크를 만들었습니다.': 'Live cloud room created.',
    '클라이언트 공유 링크를 복사했습니다.': 'Client link copied.', '에이전시 편집 링크를 복사했습니다.': 'Editor link copied.',
    '다른 참여자의 변경 사항을 실시간 반영했습니다.': 'Synced live update from another participant.',
    '클라우드 연결을 불러오지 못했습니다.': 'Could not load cloud room.', '동기화에 실패했습니다. 다시 시도해 주세요.': 'Sync failed. Please try again.',
    '클라우드 실시간 동기화됨': 'Synced to cloud', '동기화 중…': 'Syncing…',
    '클라우드 룸 · 링크 보유자 실시간 공유': 'Live cloud room · Real-time sync',
    '클라이언트 보기': 'Client view', '고객 보기': 'Client', '클라이언트 모드 · 나가기': 'Exit client view', '고객 모드 종료': 'Exit client', '클라이언트 검토 모드': 'Client review',
    '요금 안내': 'Pricing', '최종 시안 승인': 'Final approval', '승인서 인쇄/PDF': 'Print/PDF', '{v} 승인서 PDF': '{v} PDF', '읽기 전용': 'Read-only', '승인 완료': 'Approved', '승인 잠금 해제': 'Unlock approval',
    '먼저 시안을 올려야 승인할 수 있습니다.': 'Upload a design before approving.',
    '승인 완료 상태에서는 시안을 교체할 수 없습니다. 승인 잠금을 해제해 주세요.': 'Designs can’t be replaced after approval. Unlock the approval first.',
    '시안 캔버스': 'Design canvas', 'Enter 키로 핀 위치를 선택할 수 있습니다.': 'Press Enter to place a pin.', '비교 버전': 'Compare',
    '비교 왼쪽(기준) 버전': 'Left (base) version', '비교 오른쪽(수정) 버전': 'Right (revised) version',
    '두 시안의 비율이 다릅니다.': 'These designs have different aspect ratios.', '나란히 비교로 전환': 'Switch to Side by side', 'V1·V2 시안 비교 위치': 'V1 and V2 compare position',
    '캔버스 도구': 'Canvas tools', '캔버스 조작 모드': 'Canvas mode', '핀': 'Pin', '이동': 'Pan', '핀 찍기 모드 (P)': 'Pin mode (P)', '화면 이동 모드 (H 또는 Space+드래그)': 'Pan mode (H or Space+drag)',
    '시안 축소 (−)': 'Zoom out (−)', '시안 확대 (+)': 'Zoom in (+)', '시안 가로 폭에 맞춤': 'Fit design to width', '너비 맞춤': 'Fit width', '한 화면에 전체 맞춤 (0)': 'Fit whole design (0)', '전체 맞춤': 'Fit all', '맞춤': 'Fit', '원본 크기 (1)': 'Actual size (1)',
    '핀 숨기기': 'Hide pins', '핀 보기': 'Show pins', '예시 초기화': 'Reset demo', '초기화': 'Reset', '단축키 안내 (?)': 'Keyboard shortcuts (?)',
    '시안을 탭해 수정 핀을 남기세요': 'Tap the design to drop a pin', '클릭해 핀 등록': 'Click to pin', '핀 드래그 이동': 'Drag pin to move', 'Space+드래그 이동': 'Space+drag to pan',
    '가운데 핸들을 좌우로 드래그해 비교 · 시안 클릭으로 핀 등록': 'Drag handle to compare · Click design to drop a pin',
    '이동할 위치를 클릭하거나 방향키로 조정하세요 (Enter 저장 · Esc 취소)': 'Click a new spot or use arrow keys (Enter to save · Esc to cancel)',
    '드래그해 시안을 이동하세요 (P 핀 모드)': 'Drag to pan (P for pin mode)', '화살표로 위치를 옮기고 Enter로 작성합니다.': 'Move with arrow keys, then press Enter.',
    'ATELIER ORO 가을 컬렉션 홈페이지 {v}': 'ATELIER ORO fall collection homepage, {v}', '이 버전에 시안이 없습니다.': 'This version has no design.', '시안 이미지를 열 수 없습니다. 파일을 확인해 주세요.': 'This design can’t be opened. Please check the file.',
    '올린 시안을 다시 열 수 없습니다. 이미지가 포함된 JSON을 불러오거나 시안을 다시 올려 주세요.': 'Your uploaded design can’t be reopened. Import a JSON backup with images or upload it again.',
    '아직 {v} 시안이 올라오지 않았습니다. 시안을 올려 검수를 시작하세요.': 'No {v} design yet. Upload one to start the review.',
    '배율 {n}%': 'Zoom {n}%', '{v} 슬라이더 비교': '{v} slider compare',

    '피드백': 'Feedback', '피드백 목록': 'Feedback list', '요약 복사': 'Copy summary', '카톡·이메일용 검수 요약 복사': 'Copy review summary for Slack or email', '수정 내역 CSV 다운로드': 'Download revision log as CSV',
    'JSON 백업': 'JSON', '현재 프로젝트 내보내기': 'Export this project', '전체 워크스페이스 내보내기': 'Export all projects', 'JSON 불러오기': 'Import JSON',
    '실시간 룸에서는 이 프로젝트만 내보낼 수 있습니다.': 'Only this project can be exported in a live room.',
    '오프라인 · 연결 복구 후 다시 전송해 주세요.': 'Offline · Reconnect to sync changes.',
    '더 보기': 'Show more', '접기': 'Show less',
    '상태별 요약 필터': 'Filter by status summary', '상태 필터': 'Status filter', '정렬 기준': 'Sort order', '우선순위순': 'Priority', '번호순': 'Pin #', '최신순': 'Newest',
    '전체': 'All', '필수 수정 미해결': 'Required', '검토 제안': 'Suggestion', '반영 완료': 'Resolved', '미해결': 'Open', '필수 수정': 'Required fix',
    '핀 검색…': 'Search pins…', '피드백 내용·작성자·번호 검색': 'Search feedback by text, author or number', '검색어 지우기': 'Clear search', '이전 버전 미해결 핀': 'open pin from an earlier version',
    '이전 버전 미해결 핀 1건 함께 보기': 'Show 1 open pin from earlier versions',
    '이전 버전 미해결 핀 {n}건 함께 보기': 'Show {n} open pins from earlier versions',
    '최종 승인되어 잠긴 문서입니다. 열람과 내보내기만 가능합니다.': 'Approved and locked. View and export only.',
    '최종 승인 완료 ({v}) · 잠긴 문서입니다. 열람과 내보내기만 가능합니다.': 'Approved ({v}) · Locked document (view and export only).',
    '실시간 검수 룸을 찾을 수 없습니다': 'Live review room not found',
    '링크 주소가 잘못되었거나 14일 보관 기간이 만료되었습니다. 공유해 준 담당자에게 새 링크를 요청해 주세요.': 'This link may be invalid or expired (14-day retention). Ask the sender for a fresh link.',
    '다시 시도': 'Retry', '무료 체험 샌드박스 열기': 'Open free sandbox',
    '핀 #{n} 이동할 위치를 시안에서 탭하세요.': 'Tap the design to move Pin #{n}.',
    '시안을 탭해 핀 위치를 옮기세요.': 'Tap the design to reposition the pin.',
    '다른 참여자가 작성한 핀은 이동할 수 없습니다.': 'Pins created by other participants cannot be moved.',
    '이전 버전 이월 핀은 해당 버전에서 이동할 수 있습니다.': 'Switch to the pin’s original version to move it.',
    '다른 참여자가 먼저 이 핀을 수정했습니다.': 'Another participant updated this pin first.',
    '다른 참여자가 먼저 이 핀을 수정했습니다. 아래에서 처리 방식을 선택해 주세요.': 'Another participant updated this pin first. Choose how to proceed below.',
    '최신 저장 내용:': 'Latest saved version:', '최신 내용 불러오기': 'Load latest', '내 초안으로 덮어쓰기': 'Overwrite with my draft',
    '다른 참여자가 편집 중이던 핀을 삭제했습니다. 작성하던 초안을 복사해 보존할 수 있습니다.': 'Another participant deleted this pin while you were editing. You can copy your draft below.',
    '복구된 핀에 초안 불러오기': 'Restore draft into pin', '작성 중이던 초안을 복구된 핀 편집창에 불러왔습니다.': 'Loaded your saved draft into the restored pin.',
    '초안 복사': 'Copy draft', '작성 중이던 초안을 복사했습니다.': 'Draft copied.',
    '링크': 'Link', '핀 {n} 링크 복사': 'Copy link to pin {n}', '핀 #{n} 링크를 복사했습니다.': 'Copied link to Pin #{n}.',
    '링크에 지정된 프로젝트를 찾을 수 없습니다.': 'The project in this link was not found in this browser.',
    '2,000자 이하로 입력해 주세요.': 'Please keep it within 2,000 characters.',
    '이 브라우저에 저장됨': 'Saved in this browser', '저장 중…': 'Saving…', '브라우저에 저장하지 못했습니다. 새로고침 전에 JSON으로 백업해 주세요.': 'Couldn’t save in this browser. Export a JSON backup before refreshing.',
    '로컬 저장 중 · 라이브 공유 시 실시간 클라우드 동기화': 'Saved locally · Use Live share for cloud sync',
    '로컬 브라우저 체험 · 시안 외부 전송 없음': 'Local browser sandbox · Files stay on your device',
    '체험판 (결제·시안 외부 전송 없음)': 'Local browser sandbox · Files stay on your device',
    '올린 이미지가 이 탭에만 저장됩니다. 이미지까지 보관하려면 JSON으로 백업해 주세요.': 'Your images are kept in this tab only. Export a JSON backup to keep them.',
    '핀 {n}': 'Pin {n}', '핀 {n} 시안에서 보기': 'Show pin {n} on the design', '핀 {n} 수정': 'Edit pin {n}', '핀 {n} 다시 열기': 'Reopen pin {n}', '핀 {n} 반영 완료': 'Resolve pin {n}', '핀 {n} 삭제': 'Delete pin {n}', '핀 {n} 요청 내용 수정': 'Edit request for pin {n}', '핀 {n} 답글 내용': 'Reply to pin {n}',
    '새 수정 핀': 'New pin', '작성자 이름': 'Your name', '예: 홍길동 팀장': 'e.g. Alex Rivera', '역할': 'Role', '유형': 'Type', '클라이언트': 'Client', '디자이너': 'Designer', '요청 내용': 'Request',
    '수정 요청 내용을 입력하세요 (Ctrl+Enter 등록)': 'Describe the requested change (Ctrl+Enter to post)', '의견 입력 후 Enter로 바로 등록 (Shift+Enter 줄바꿈)': 'Type feedback and press Enter to post (Shift+Enter for new line)', '수정 요청 내용을 입력하세요': 'Describe the requested change', 'Ctrl+Enter로 빠른 등록': 'Post with Ctrl+Enter', 'Enter로 바로 등록': 'Press Enter to post',
    '취소': 'Cancel', '등록': 'Post', '저장': 'Save', '수정': 'Edit', '삭제': 'Delete', '되돌리기': 'Undo', '닫기': 'Close', '열기': 'Open', '다시 열기': 'Reopen', '잠금됨': 'Locked', '(수정됨)': '(edited)', '핀 삭제': 'Delete pin',
    '유형 {v}': 'Type: {v}', '답글 {n}': 'Replies {n}', '답글 달기': 'Write a reply', '변경': 'Change', '답글 작성자': 'Reply author', '작성자 {name}': 'Replying as {name}', '작성자 변경': 'Change', '답글을 남기세요 (Ctrl+Enter 등록)': 'Write a reply (Ctrl+Enter to post)', '답글 입력 후 Enter로 바로 등록 (Shift+Enter 줄바꿈)': 'Write a reply and press Enter to post (Shift+Enter for new line)', '답글을 남기세요': 'Write a reply', '답글 등록': 'Reply',
    '핀 위치 조정': 'Adjust position', '위치 조정 중': 'Adjusting', 'Enter 저장': 'Enter to save', '클릭 또는 화살표 1%p, Shift+화살표 5%p · Esc 취소': 'Click canvas or use arrows (Shift 5%) · Esc to cancel', '시안에서 이동할 위치를 탭하세요': 'Tap the design to move this pin',
    '핀 {n}을 등록했습니다.': 'Pin {n} added.', '핀 {n}를 등록했습니다.': 'Pin {n} added.',
    '핀 {n}을 등록했습니다. (검색·필터를 해제해 새 핀을 표시했습니다)': 'Pin {n} added (search/filter cleared so you can see it).',
    '핀 {n}를 등록했습니다. (검색·필터를 해제해 새 핀을 표시했습니다)': 'Pin {n} added (search/filter cleared so you can see it).', '핀 {n} 위치를 옮겼습니다.': 'Pin {n} moved.', '핀 {n} 내용을 수정했습니다.': 'Pin {n} updated.', '핀 {n} 삭제를 완료했습니다.': 'Pin {n} deleted.', '핀 {n}을 복구했습니다.': 'Pin {n} restored.', '핀 {n}를 복구했습니다.': 'Pin {n} restored.',
    '답글을 등록했습니다.': 'Reply posted.', '답글을 수정했습니다.': 'Reply updated.', '답글을 삭제했습니다.': 'Reply deleted.', '답글 수정': 'Edit reply', '답글 삭제': 'Delete reply', '이 답글을 삭제할까요?': 'Delete this reply?',
    '반영 완료로 표시했습니다.': 'Marked as resolved.', '핀을 다시 열었습니다.': 'Pin reopened.', '이 핀의 요청과 답글이 함께 삭제됩니다.': 'This deletes the request and all of its replies.',
    '등록된 피드백이 없습니다.': 'No feedback yet.', '먼저 시안을 올리면 핀 피드백을 남길 수 있습니다.': 'Upload a design first to drop pins.',
    '시안을 탭해 첫 핀을 남기세요.': 'Tap the design to drop the first pin.', '시안을 클릭해 첫 핀을 남기세요.': 'Click the design to drop the first pin.', '"{q}"에 일치하는 피드백이 없습니다.': 'No feedback matches “{q}”.',
    '미해결 필수 수정이 없습니다.': 'No open required fixes.', '미해결 검토 제안이 없습니다.': 'No open suggestions.', '미해결 피드백이 없습니다.': 'No open feedback.', '반영 완료된 피드백이 없습니다.': 'No resolved feedback.', '전체 보기': 'Show all',
    '작성자 이름을 입력해 주세요.': 'Enter your name.', '요청 내용을 입력해 주세요.': 'Enter your request.', '답글 내용을 입력해 주세요.': 'Enter your reply.', '답글 작성자 이름을 입력해 주세요.': 'Enter the reply author’s name.', '승인자 이름을 입력해 주세요.': 'Enter the approver’s name.', '프로젝트 이름을 입력해 주세요.': 'Enter a project name.',
    '최종 확정 동의 체크박스를 선택해 주세요.': 'Check the scope-freeze confirmation box before approving.',
    '올바른 이메일 형식을 입력해 주세요.': 'Enter a valid email address.',
    '활성 프로젝트는 최대 15건까지 만들 수 있습니다.': 'You can have up to 15 active projects.', '시안 버전은 프로젝트당 최대 6개(V6)까지 추가할 수 있습니다.': 'Each project can have up to 6 versions (V6).',
    'PNG, JPG, WebP 이미지 파일을 선택해 주세요.': 'Choose a PNG, JPG or WebP image.', '파일이 15MB를 넘습니다. 용량을 줄인 뒤 다시 올려 주세요.': 'This file is over 15 MB. Reduce its size and try again.',
    '손상되었거나 지원하지 않는 이미지 파일입니다. (PNG, JPG, WebP 원본 파일만 지원)': 'Corrupted or unsupported image file. Use a valid PNG, JPG, or WebP.',
    '손상되거나 잘린 PNG 이미지입니다. 완전한 원본 이미지를 선택해 주세요.': 'This PNG file is truncated or corrupted. Choose a complete original image.',
    '손상되거나 잘린 JPG 이미지입니다. 완전한 원본 이미지를 선택해 주세요.': 'This JPG file is truncated or corrupted. Choose a complete original image.',
    '손상되거나 잘린 WebP 이미지입니다. 완전한 원본 이미지를 선택해 주세요.': 'This WebP file is truncated or corrupted. Choose a complete original image.',
    '파일 확장자와 실제 이미지 형식이 일치하지 않습니다.': 'File extension does not match the actual image format.',
    '시안체크에서 내보낸 JSON 백업을 선택해 주세요.': 'Choose a JSON backup exported from SIANCHECK.', '백업 내용을 읽을 수 없습니다. 현재 작업을 유지했습니다.': 'This backup can’t be read. Your current work is unchanged.',

    '이 브라우저에 시안을 저장해 검수합니다. 파일은 외부로 전송되지 않습니다.': 'Designs stay in this browser for review. Files are never sent anywhere.',
    '이 브라우저에 시안을 저장해 검수합니다. 파일은 외부로 전송되지 않습니다. 클립보드 이미지 붙여넣기(Ctrl/Cmd+V)도 지원합니다.': 'Designs stay in this browser (never uploaded to a server). You can also paste images with Ctrl/Cmd+V.',
    '클립보드 이미지 붙여넣기(Ctrl/Cmd+V)도 지원합니다.': 'You can also paste images from your clipboard (Ctrl/Cmd+V).',
    '프로젝트 이름': 'Project name', '(선택 · 비워두면 기존 이름 유지)': '(optional · blank keeps the current name)', '(선택)': '(optional)', '(필수)': '(required)',
    '예: OO브랜드 2026 홈페이지 리뉴얼': 'e.g. Northwind homepage redesign', 'PNG, JPG, WebP · 파일당 최대 15MB': 'PNG, JPG, WebP · up to 15 MB each', '+ 새 버전 추가': '+ Add version', '+ 새 버전 추가 ({v})': '+ Add version ({v})', '최대 6버전 (V6)': 'Limit reached (V6)', '슬롯 제거': 'Remove slot',
    '기존 핀 처리': 'Existing pins', '기존 핀 모두 비우고 새 시안으로 시작': 'Clear all pins and start fresh', '기존 핀 유지 (같은 시안의 수정본 교체)': 'Keep existing pins (revision of the same design)', '기존 핀 {n}건 모두 비우고 새 시안으로 시작': 'Clear {n} existing pins and start fresh', '기존 핀 {n}건 유지 (같은 시안의 수정본 교체)': 'Keep {n} existing pins (revision of the same design)',
    '같은 비율 좌표에 핀이 유지됩니다. 시안 비율이 달라졌다면 교체 후 위치를 확인해 주세요.': 'Pins stay at the same relative position. If the aspect ratio changed, check them after replacing.',
    '같은 비율 좌표에 핀이 유지됩니다 ({v}). 시안 비율이 달라졌다면 교체 후 위치를 확인해 주세요.': 'Pins stay at the same relative position ({v}). If the aspect ratio changed, check them after replacing.',
    '{v} {n}건': '{v}: {n}',
    '주의: 시안을 교체하면 기존 핀 {n}건과 답글이 모두 삭제됩니다.': 'Warning: replacing designs will permanently remove {n} existing pins and their replies.',
    '주의: 시안을 교체하면 기존 핀 {n}건과 답글 {r}건이 모두 삭제됩니다.': 'Warning: replacing designs will permanently remove {n} existing pins and {r} replies.',
    '시안 교체': 'Apply designs',
    '{v} 파일 선택': 'Choose file for {v}', '교체 예정': 'Ready', '현재': 'Current', '등록된 시안 없음': 'none', '{file} (가상 예시 시안)': '{file} (sample design)', '파일을 여기에 놓거나 선택하세요.': 'Drop a file here, paste (Ctrl+V), or choose one.', '파일 선택': 'Choose file',
    '{v} 슬롯을 추가했습니다. 시안 파일을 올려 주세요.': '{v} slot added. Upload a design file.', '{v} 빈 슬롯을 제거했습니다.': 'Removed empty {v} slot.',
    '클립보드 이미지를 {v} 슬롯에 넣었습니다.': 'Pasted clipboard image into {v}.',
    '한 번에 시안 한 장을 선택해 주세요.': 'Choose one file at a time.', '이미지를 읽을 수 없습니다. 다른 파일을 선택해 주세요.': 'This image can’t be read. Choose another file.',
    '{v} 시안을 적용했습니다. 기존 핀을 비웠습니다.': '{v} applied. Existing pins cleared.', '{v} 시안을 적용했습니다.': '{v} applied.',

    '프로젝트 관리': 'Projects', '실무 프로젝트 정보를 편집하거나 최대 15건의 프로젝트를 전환합니다.': 'Edit project details or switch between up to 15 projects.', '프로젝트 관리 닫기': 'Close projects', '프로젝트 관리 탭': 'Project tabs', '현재 프로젝트 정보': 'Project details', '프로젝트 목록': 'All projects',
    '최종 승인되어 잠긴 프로젝트입니다. 정보를 수정하려면 승인 잠금을 해제해 주세요.': 'This project is approved and locked. Unlock the approval to edit its details.', '정보를 저장하면 가상 예시 표기가 제거되고 실무 프로젝트로 전환됩니다.': 'Saving removes the sample label and turns this into your own project.',
    '클라이언트명': 'Client name', '에이전시/팀명': 'Agency/Team name', '예: 한빛바이오': 'e.g. Northwind', '예: 모노웹 스튜디오': 'e.g. Monoweb Studio', '예: 한빛바이오 공식몰 메인 시안': 'e.g. Northwind store homepage', 'V1 버전 표시명': 'V1 label', 'V2 버전 표시명': 'V2 label',
    '프로젝트 ID': 'Project ID', '최근 수정 {at}': 'Updated {at}', '정보 저장': 'Save details', '활성 프로젝트 {n}': 'Active projects {n}', '+ 새 프로젝트': '+ New project', '새 실무 프로젝트 만들기': 'Create a project', '생성 후 열기': 'Create and open', '활성 프로젝트 목록': 'Active projects',
    '예시': 'Sample', '검수 중': 'In review', '핀 {n}건': 'Pins: {n}', '필수 미해결 {n}건': 'Required open: {n}', '현재 작업 중': 'Current', '프로젝트 삭제': 'Delete project', '프로젝트를 삭제했습니다.': 'Project deleted.', '프로젝트 정보를 저장했습니다.': 'Project details saved.',
    '"{name}" 프로젝트로 전환했습니다.': 'Switched to “{name}”.', '"{name}" 프로젝트를 만들었습니다. 내 시안을 올려 검수를 시작하세요.': 'Created “{name}”. Upload your design to start the review.',
    '"{name}" 프로젝트를 삭제하고 기본 예시 시안으로 초기화합니다.': 'This deletes “{name}” and brings back the sample project.', '"{name}" 프로젝트와 저장된 시안·핀을 모두 삭제합니다.': 'This deletes “{name}” with all of its designs and pins.',

    '승인할 버전과 승인자 정보를 확인해 주세요.': 'Review the version, approver details, and scope confirmation.', '승인 버전': 'Approved version', '승인자 이름': 'Approver name', '승인자 이메일': 'Approver work email', '소속/직함': 'Company/Title', '승인 메모': 'Approval note', '최종 승인 확정': 'Confirm final approval', '승인 기록 중…': 'Recording approval…',
    '추가 정보 입력 (이메일 · 소속 · 메모 · 선택)': 'Optional details (email, company, note)',
    '확정 즉시 이 검수 룸이 잠기며, 인쇄·PDF용 최종 승인서(승인 일시·원본 확인 코드 포함)가 발급됩니다.': 'Confirming locks this review room immediately and generates a downloadable PDF sign-off record with timestamp and verification code.',
    '미해결 필수 수정 1건이 남아 있습니다. 확인 후 승인해 주세요.': '1 required fix is still open. Please review before approving.',
    '미해결 필수 수정 {n}건이 남아 있습니다. 확인 후 승인해 주세요.': '{n} required fixes are still open. Please review before approving.',
    '선택 버전({v}) 미해결 필수 수정 1건이 남아 있습니다. 확인 후 승인해 주세요.': '1 required fix is still open on {v}. Please review before approving.',
    '선택 버전({v}) 미해결 필수 수정 {n}건이 남아 있습니다. 확인 후 승인해 주세요.': '{n} required fixes are still open on {v}. Please review before approving.',
    '선택 버전({v}) 미해결 필수 수정 1건 · 프로젝트 전체 {b}건이 남아 있습니다. 확인 후 승인해 주세요.': '1 required fix open on {v} ({b} project total). Please review before approving.',
    '선택 버전({v}) 미해결 필수 수정 {a}건 · 프로젝트 전체 {b}건이 남아 있습니다. 확인 후 승인해 주세요.': '{a} required fixes open on {v} ({b} project total). Please review before approving.',
    '미해결 필수 수정 1건(선택 버전 {a}건)을 인지한 상태로 선택한 버전({v})을 최종 확정하며, 승인 후 변경은 별도 협의로 진행됨을 확인합니다.': 'I acknowledge 1 open required fix ({a} on {v}) and confirm {v} as final; post-approval changes require a separate scope agreement.',
    '미해결 필수 수정 {b}건(선택 버전 {a}건)을 인지한 상태로 선택한 버전({v})을 최종 확정하며, 승인 후 변경은 별도 협의로 진행됨을 확인합니다.': 'I acknowledge {b} open required fixes ({a} on {v}) and confirm {v} as final; post-approval changes require a separate scope agreement.',
    '예시 시안은 실무 프로젝트의 승인 대상이 될 수 없습니다.': 'Sample designs cannot be approved for a real project.',
    '부분 적용 안내: {a}만 반영됩니다. 오류 슬롯({b})은 제외됩니다.': 'Partial apply: only {a} will be applied. Errored slot(s) ({b}) will be skipped.',
    '승인 창을 열어 둔 사이 시안 또는 수정 요청이 변경되었습니다. 변경된 내역을 확인한 뒤 다시 동의해 주세요.': 'The design or feedback changed while this modal was open. Review the updates and re-confirm before approving.',
    '선택한 버전을 최종 시안으로 확정하며, 이후 신규 요청·범위 변경은 별도 일정 및 비용 협의로 진행됨을 확인합니다.': 'I confirm the selected version as final; new requests or scope changes afterward require a separate schedule and fee.',
    '선택한 버전({v})을 최종 시안으로 확정하며, 이후 신규 요청·범위 변경은 별도 일정 및 비용 협의로 진행됨을 확인합니다.': 'I confirm {v} as the final approved design; new requests or scope changes afterward require a separate schedule and fee.',
    '미해결 필수 수정 1건을 인지한 상태로 선택한 버전({v})을 최종 확정하며, 승인 후 변경은 별도 협의로 진행됨을 확인합니다.': 'I acknowledge 1 open required fix and confirm {v} as final; post-approval changes require a separate scope agreement.',
    '미해결 필수 수정 {n}건을 인지한 상태로 선택한 버전({v})을 최종 확정하며, 승인 후 변경은 별도 협의로 진행됨을 확인합니다.': 'I acknowledge {n} open required fixes and confirm {v} as final; post-approval changes require a separate scope agreement.',
    '미해결 필수 수정 1건을 인지한 상태로 현 버전을 최종 확정하며, 승인 후 변경은 별도 협의로 진행됨을 확인합니다.': 'I acknowledge 1 open required fix and confirm this version as final; post-approval changes require a separate scope agreement.',
    '미해결 필수 수정 {n}건을 인지한 상태로 현 버전을 최종 확정하며, 승인 후 변경은 별도 협의로 진행됨을 확인합니다.': 'I acknowledge {n} open required fixes and confirm this version as final; post-approval changes require a separate scope agreement.',
    '승인할 시안 이미지를 먼저 올려 주세요.': 'Upload a design image before approving.', '승인할 시안 이미지를 먼저 열어 주세요.': 'Upload a design image before approving.',
    '승인을 기록하지 못했습니다. 다시 시도해 주세요.': 'Couldn’t record the approval. Please try again.',
    '최종 승인 완료 ({v})': 'Approved ({v})', '승인 잠금을 해제할까요?': 'Unlock this approval?', '현재 승인이 해제되며, 해제 사유는 승인 감사 이력에 영구 기록됩니다.': 'This revokes the current approval and logs your unlock reason in the project audit trail.',
    '현재 승인이 해제되며, 해제자와 사유는 승인 감사 이력에 영구 기록됩니다.': 'This revokes the current approval and logs your name and reason in the audit trail.',
    '잠금 해제자 이름': 'Unlocked by', '(감사 이력에 기록)': '(logged in audit trail)',
    '잠금 해제자 이름을 입력해 주세요.': 'Enter the name of the person unlocking.',
    '백업의 승인 기록 무결성(당사자·프로젝트·내역)이 변경되어 불러올 수 없습니다.': 'Approval record integrity mismatch (project/party/log altered); import blocked.',
    '잠금 해제 사유': 'Unlock reason', '(필수 · 감사 이력에 기록)': '(required · logged in audit trail)',
    '잠금 해제 사유를 입력해 주세요.': 'Enter a reason for unlocking.',
    '승인 잠금 해제 후 삭제할 수 있습니다.': 'Unlock the approval before deleting this project.',
    '예: 박지훈 디자이너': 'e.g. Liam Carter',
    '잠금 해제 사유 (선택 · 감사 이력에 기록)': 'Unlock reason (optional · logged in audit trail)', '예: 클라이언트 추가 문구 수정 요청': 'e.g. Client requested extra headline revision',
    '잠금 해제': 'Unlock', '승인 잠금을 해제했습니다.': 'Approval unlocked.',
    '최종 시안 승인서': 'Final Design Sign-off Sheet', '시안체크 · 실시간 클라우드 검수 룸': 'SIANCHECK · Live cloud review room', '시안체크 · 브라우저 로컬 검수': 'SIANCHECK · Browser-local review', '시안체크 · 로컬 브라우저 체험 (시안 외부 전송 없음)': 'SIANCHECK · Browser-local sandbox (files stay on device)',
    '에이전시': 'Agency', '승인자': 'Approver', '승인자 이메일(선택)': 'Approver email', '승인 시각': 'Approved at', '미해결 필수': 'Open required', '승인 당시 {n}건': '{n} at approval', '승인 ID': 'Approval ID', '파일 SHA-256': 'File SHA-256', '핀 {n}건 위치 표시': 'Pins shown: {n}',
    '수정 내역 ({n}건)': 'Revision log ({n})', '승인·잠금해제 이력 ({n}건)': 'Approval audit trail ({n})',
    '핀 번호': 'Pin', '버전': 'Version', '상태': 'Status', '좌표 (%)': 'Position (%)', '답글': 'Replies', '수정 내역이 없습니다.': 'No revisions recorded.', '승인 시안 이미지를 열 수 없습니다.': 'The approved design can’t be opened.',
    '본 최종 시안 승인서에 기재된 버전과 수정 내역을 기준으로 디자인을 확정합니다. 승인 확정 이후 발생하는 신규 요청·범위 변경은 별도 일정 및 비용 협의로 진행됩니다.': 'The design is final as of the version and revision log recorded in this sign-off sheet. New requests or scope changes after approval are subject to a separate schedule and fee.',
    '승인자 확인: {name}': 'Confirmed by: {name}', '승인 시각: {at}': 'Approved at: {at}', '승인 ID: {id}': 'Approval ID: {id}', '승인 시안 이미지를 열 수 없습니다. 이미지가 포함된 JSON 백업을 불러와 주세요.': 'The approved design can’t be opened. Import a JSON backup with images.', '인쇄 대화상자에서 PDF로 저장할 수 있습니다.': 'You can save it as a PDF in the print dialog.',

    '클라이언트 링크 공유': 'Share client review link',
    '현재 체험판은 시안이 브라우저 로컬에만 저장되므로, 아래 링크로 클라이언트 전용 화면을 미리 보거나 14일 무료 체험에서 실제 비회원 클라우드 링크를 발급받을 수 있습니다.': 'This sandbox keeps designs locally in your browser. Copy the preview link below to inspect Client View, or join the 14-day free trial for live hosted client links (with password & expiry).',
    '클라이언트 미리보기 링크 복사': 'Copy client preview link', '클라이언트 보기 바로 열기': 'Open Client view now', '클라이언트 미리보기 링크를 복사했습니다.': 'Client preview link copied.',
    '키보드 단축키': 'Keyboard shortcuts', '핀 찍기 모드': 'Pin mode', '화면 이동(패닝) 모드': 'Pan mode', '임시 패닝': 'Hold to pan', '전체 맞춤': 'Fit design', '원본 크기 (100%)': 'Actual size (100%)', '확대 / 축소': 'Zoom in / out', '빠른 핀·답글 등록': 'Quick submit pin / reply', '빠른 핀·답글 등록 (Shift+Enter 줄바꿈)': 'Instant post pin / reply (Shift+Enter for new line)', '모달·작성 취소': 'Close modal / cancel',

    '카톡·이메일용 검수 요약을 복사했습니다.': 'Review summary copied.', '클라이언트 검토 모드로 전환했습니다. (기본 역할: 클라이언트)': 'Switched to client view. (Role locked to Client)', '에이전시 모드로 돌아왔습니다.': 'Back to agency view.',
    '수정 내역 CSV를 내려받았습니다.': 'Revision log downloaded as CSV.', '수정 내역 0건을 내려받았습니다.': 'Downloaded an empty revision log.', 'CSV를 만들지 못했습니다. 다시 시도해 주세요.': 'Couldn’t create the CSV. Please try again.',
    '현재 프로젝트 JSON 백업을 내보냈습니다.': 'Project backup exported.', '전체 워크스페이스({n}건) 백업을 내보냈습니다.': 'Backup of all projects exported ({n}).', '전체 워크스페이스({n}건)를 복원했습니다.': 'All projects restored ({n}).', '전체 워크스페이스 ({n}건)': 'All projects ({n})',
    'JSON 백업 불러오기': 'Import JSON backup', '시안체크 JSON 백업을 새 프로젝트로 추가하거나 현재 작업에 덮어씁니다.': 'Add a SIANCHECK JSON backup as a new project or replace the current one.', '불러오기 방식': 'Import as', '새 프로젝트로 추가 (현재 프로젝트 보호)': 'New project (keeps the current one)', '현재 열려 있는 프로젝트 덮어쓰기': 'Replace the open project', '백업 파일 선택': 'Choose backup file', '불러오기': 'Import',
    '전체 워크스페이스 복원 방식': 'Workspace import mode', '기존 프로젝트에 병합 추가 (기존 데이터 보호)': 'Merge with existing projects (keeps current work)', '기존 워크스페이스 전체 덮어쓰기': 'Overwrite entire workspace',
    '기존 프로젝트와 승인 기록이 모두 삭제되고 백업으로 대체됨을 확인했습니다.': 'I confirm all existing projects and approvals will be permanently replaced by this backup.',
    '주의: 기존 프로젝트 {n}건이 모두 삭제되고 백업으로 대체됩니다.': 'Warning: all {n} existing project(s) will be deleted and replaced by this backup.',
    '주의: 기존 프로젝트 {n}건(승인 완료 {a}건 포함)이 모두 삭제되고 백업으로 대체됩니다.': 'Warning: all {n} existing project(s) (including {a} approved) will be deleted and replaced by this backup.',
    '워크스페이스 백업 {n}건을 병합 추가했습니다.': 'Merged {n} project(s) from workspace backup.',
    '백업에 포함된 이미지 데이터가 손상되어 불러올 수 없습니다.': 'This backup contains corrupted image data and cannot be imported.',
    '백업의 승인 무결성 검증에 실패해 불러올 수 없습니다.': 'This backup failed approval integrity validation and cannot be imported.',
    '승인된 시안 이미지가 누락되어 백업을 불러올 수 없습니다.': 'The approved design image is missing from this backup.',
    '백업의 승인 파일 해시(SHA-256)가 일치하지 않아 불러올 수 없습니다.': 'The approved file SHA-256 hash does not match; import blocked.',
    '승인 잠금을 해제한 뒤 현재 프로젝트에 덮어쓸 수 있습니다.': 'Unlock the approval before replacing this project.', 'JSON 백업을 새 프로젝트로 추가했습니다.': 'Backup added as a new project.', 'JSON 백업을 불러왔습니다.': 'Backup imported.',
    '예시 데이터로 초기화': 'Reset demo data', '현재 프로젝트의 시안과 수정 내역이 예시 데이터로 바뀝니다. 필요한 경우 먼저 JSON으로 백업해 주세요.': 'This replaces the current design and revision log with sample data. Export a JSON backup first if you need it.', '예시 데이터로 초기화했습니다.': 'Reset to sample data.'
  };
  const HANGUL = /[가-힣]/;
  const literalLength = k => k.replace(/\{\w+\}/g, '').length;
  const TEMPLATES = Object.keys(EN).filter(k => /\{\w+\}/.test(k)).sort((a, b) => literalLength(b) - literalLength(a)).map(k => {
    const keys = [];
    const re = new RegExp('^' + k.replace(/\{\w+\}|[.*+?^${}()|[\]\\]/g, tok => {
      if (tok[0] === '{') { keys.push(tok.slice(1, -1)); return '([\\s\\S]+?)'; }
      return '\\' + tok;
    }) + '$');
    return { re, keys, en: EN[k] };
  });
  function phrase(s) {
    if (Object.hasOwn(EN, s)) return EN[s];
    for (const t of TEMPLATES) {
      const m = t.re.exec(s);
      if (m && !m.slice(1).some(v => HANGUL.test(v) && / · /.test(v))) {
        const vals = Object.fromEntries(t.keys.map((k, i) => [k, m[i + 1]]));
        return t.en.replace(/\{(\w+)\}/g, (_, k) => (k in vals ? vals[k] : '{' + k + '}'));
      }
    }
    return null;
  }
  function replaceInlineTokens(str) {
    return str
      .replace(/가상 예시 시안/g, 'Sample design')
      .replace(/예시 시안/g, 'Sample')
      .replace(/내 시안/g, 'Your design')
      .replace(/시안 미등록/g, 'no design yet');
  }
  function translate(source) {
    const [, head, body, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(labelEn(source));
    if (!HANGUL.test(body)) return head + body + tail;
    const whole = phrase(body);
    if (whole !== null) return head + whole + tail;
    const mapped = body.split(/( · | \/ |, |\. )/).map(part => {
      if (!HANGUL.test(part)) return part;
      const p = phrase(part) ?? phrase(part + '.');
      return p !== null ? p : replaceInlineTokens(part);
    }).join('');
    return head + mapped + tail;
  }

  // ---------- 화면에 적용 ----------
  const ATTRS = ['aria-label', 'title', 'placeholder', 'alt'];
  const USER_TEXT = '#headerProject, #metaProject, .card .body, .reply .body, .pin-tip, .pitem-name, .pitem-meta, .ps-sub, #pricingModal, .demo-bar, #authProfileName, .auth-room-item span';
  function setText(node) {
    const el = node.parentElement;
    if (!HANGUL.test(node.data) || !el || el.classList.contains('who') || el.closest(USER_TEXT)) return;
    const next = node.data === '반영 완료' && el.matches('[data-key^="toggle-"]') ? 'Resolve' : translate(node.data);
    if (next !== node.data) node.data = next;
  }
  function setAttrs(el) {
    if (el.closest(USER_TEXT)) return;
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (!value || !HANGUL.test(value)) continue;
      const next = translate(value);
      if (next !== value) el.setAttribute(name, next);
    }
  }
  function apply(root) {
    if (!EN_MODE) return;
    if (root.nodeType === Node.TEXT_NODE) { setText(root); return; }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    setAttrs(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) if (walker.currentNode.nodeType === Node.TEXT_NODE) setText(walker.currentNode); else setAttrs(walker.currentNode);
  }

  // 서버가 보낸 제목(샌드박스, 검수룸)을 지난 선택 언어에 맞춘다. 문구는 seo.js, demo/index.html과 같다
  const TITLES = [
    { ko: '시안체크 체험 샌드박스 — 로그인 없이 시안 피드백·버전 비교', en: 'SIANCHECK Live Sandbox — Try Design Feedback Without Login' },
    { ko: '시안체크 · 시안 검수 · 최종 승인', en: 'SIANCHECK · Design review · Final sign-off' }
  ];
  const title = TITLES.find(t => Object.values(t).includes(document.title));
  if (title) document.title = title[Launch.lang];

  if (EN_MODE) {
    Object.assign(C.LABEL.role, { client: 'Client', designer: 'Designer' });
    Object.assign(C.LABEL.priority, { required: 'Required fix', suggestion: 'Suggestion' });
    Object.assign(C.LABEL.status, { open: 'Open', resolved: 'Resolved' });
    C.CSV_HEADER.splice(0, C.CSV_HEADER.length, 'Pin', 'Version', 'Status', 'Type', 'Author', 'Role', 'X (%)', 'Y (%)', 'Request', 'Replies', 'Created at', 'Project', 'Approval ID', 'Approver', 'Approved at', 'File SHA-256');
    C.formatShareSummary = (state, view, includePrevOpen) => {
      const name = v => labelEn(C.versionDisplayLabel(state, v));
      const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
      const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
      const pins = C.pinsInScope(state.pins, view || 'v2', !!includePrevOpen, state), c = C.counts(pins), a = state.approval;
      const lines = ['[SIANCHECK review summary] ' + state.project.name];
      if (state.project.client) lines.push('- Client: ' + state.project.client);
      if (state.project.agency) lines.push('- Agency: ' + state.project.agency);
      lines.push('- Scope: ' + (C.isVersionId(view) ? name(view) + (includePrevOpen ? ' (+ open pins from earlier versions)' : '') : C.versionKeys(state).map(name).join(' · ')) + ' | ' + c.total + ' total (' + c.openRequired + ' required open · ' + plural(c.openSuggestion, 'suggestion', 'suggestions') + ' · ' + c.resolved + ' resolved)');
      if (C.isLocked(state)) {
        const apTime = C.formatTime(a.approvedAtKst, a.approvedAtIso, 'en', true);
        const openAll = Number(a.openRequiredAtApproval) || 0;
        const parts = [name(a.version), a.approverName + (a.approverOrg ? ' (' + a.approverOrg + ')' : ''), apTime, 'ID ' + a.id];
        if (a.asset && a.asset.sha256) parts.push('SHA-256 ' + a.asset.sha256.slice(0, 16));
        if (openAll > 0) parts.push(plural(openAll, 'required fix', 'required fixes') + ' open across project at approval');
        lines.push('- Status: Approved (' + parts.join(' · ') + ')');
        if (a.note) lines.push('- Approval note: ' + oneLine(a.note));
      } else {
        const reqN = C.openRequiredCount(state);
        lines.push('- Status: In review (' + plural(reqN, 'required fix', 'required fixes') + ' open)' + (C.isVersionId(view) && reqN !== c.openRequired ? ' · project total across all versions' : ''));
      }
      lines.push('', pins.length ? '[Requests]' : (C.isVersionId(view) && state.pins.length > 0 ? 'No requests on this version.' : 'No requests yet.'));
      for (const p of C.sortPins(pins)) {
        lines.push('#' + p.number + ' [' + [name(p.version), C.LABEL.priority[p.priority], C.LABEL.status[p.status]].join(' · ') + '] ' + p.author + ' (' + C.LABEL.role[p.role] + '): ' + oneLine(p.body));
        const last = p.replies && p.replies[p.replies.length - 1];
        if (last) lines.push('  └ ' + last.author + ' (' + C.LABEL.role[last.role] + '): ' + oneLine(last.body) + (p.replies.length > 1 ? ' (+' + (p.replies.length - 1) + ' more)' : ''));
      }
      return lines.join('\n');
    };
    apply(document.body);
    new MutationObserver(records => {
      for (const r of records) {
        if (r.type === 'attributes') setAttrs(r.target);
        else if (r.type === 'characterData') setText(r.target);
        else for (const node of r.addedNodes) apply(node);
      }
    }).observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ATTRS });
  }

  window.SiancheckDemo = {
    apply,
    lang: Launch.lang,
    fileName: s => EN_MODE ? s.replace('시안체크-', 'siancheck-').replace('수정내역', 'revisions').replace('전체워크스페이스-백업', 'all-projects-backup').replace('백업', 'backup') : s
  };

  // ---------- 상단 안내 바와 계측 ----------
  for (const el of document.querySelectorAll('[data-demo-en]')) if (EN_MODE) el.textContent = el.dataset.demoEn;
  for (const a of document.querySelectorAll('[data-trial]')) a.setAttribute('href', '/?lang=' + Launch.lang + '#trial');
  for (const b of document.querySelectorAll('.demo-bar [data-lang], #guestLang [data-lang]')) {
    b.setAttribute('aria-pressed', String(b.dataset.lang === Launch.lang));
    b.addEventListener('click', () => { if (b.dataset.lang !== Launch.lang) { Launch.setLang(b.dataset.lang); location.reload(); } });
  }
  document.querySelector('#pricingBtn').addEventListener('click', () => Launch.track('pricing_view'));
  Launch.track('pageview');
  Launch.track('demo_open');
})();
