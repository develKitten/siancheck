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
    '아틀리에 오로 (가상 클라이언트)': 'Atelier Oro (fictional client)',
    '스튜디오 모노라인 (가상 에이전시)': 'Studio Monoline (fictional agency)',
    '가상 합성 프로젝트 (실제 고객사·실거래 데이터가 아닌 시연용 예시)': 'Fictional demo project (not a real client or transaction)',
    '1차 홈페이지 레이아웃 시안 (영문 달러 표기 · 톤다운 버튼)': 'First homepage layout (USD prices, muted buttons)',
    '히어로·예약 버튼 대비 강화, 제품 3종 KRW 원화 반영, 쇼룸 운영시간 추가': 'Stronger button contrast, KRW prices for 3 products, showroom hours added',
    '김서연 팀장': 'Seoyeon Kim', '박지훈 디자이너': 'Jihoon Park', '이도현 대표': 'Dohyun Lee',
    '히어로 Explore Collection 버튼 명도가 배경과 비슷해 잘 보이지 않습니다. 짙은 차콜(#141414) 배경에 흰 글자로 대비를 높여 주세요.': 'The Explore Collection button in the hero blends into the background. Please use white text on dark charcoal (#141414) for more contrast.',
    'V2 시안에서 #141414 단색 배경과 순백 텍스트로 대비를 보강했습니다. V1↔V2 슬라이더 비교로 확인해 주세요.': 'V2 now uses a solid #141414 background with white text. You can check it with the V1↔V2 slider.',
    '국내 한남 쇼룸 공식 사이트라 제품 3종 가격을 달러($) 대신 KRW 원화 표기로 통일해 주세요.': 'This is the official site for our Seoul showroom, so please show all three product prices in KRW instead of USD.',
    'Lume Lamp KRW 620,000 / Sora Chair KRW 1,620,000 / Mono Table KRW 1,150,000으로 반영 완료했습니다.': 'Done: Lume Lamp KRW 620,000 / Sora Chair KRW 1,620,000 / Mono Table KRW 1,150,000.',
    '하단 쇼룸 안내에 운영시간(Tue — Sun, 11:00–19:00)을 추가하고 Book a Visit 버튼 시인성을 높였습니다. 영업시간 표기가 맞는지 확인 부탁드립니다.': 'I added opening hours (Tue to Sun, 11:00 to 19:00) to the showroom section and made the Book a Visit button easier to spot. Could you confirm the hours are correct?',
    '영문 메인 카피(Quiet Forms for Living) 아래에 1줄 국문 보조 설명을 넣을지, 영문 단독으로 유지할지 최종 승인 전 확인이 필요합니다.': 'Before final approval, we need to decide whether to add a one-line Korean description under the main copy (Quiet Forms for Living) or keep it in English only.'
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
    '시안체크 · 시안 검수 · 최종 승인': 'SIANCHECK · Design review · Final sign-off',
    '시안 캔버스로 이동': 'Skip to design canvas', '피드백으로 이동': 'Skip to feedback', '시안체크': '',
    '프로젝트 정보 편집 및 전환': 'Edit or switch project', '예시 시안': 'Sample', '가상 예시 시안': 'Fictional sample', '내 시안': 'Your design', '시안 미등록': 'no design yet',
    '버전 및 비교 보기': 'Versions and compare views', '버전 선택': 'Select version', '슬라이더 비교': 'Slider', '나란히 비교': 'Side by side',
    '내 시안 올리기': 'Upload design', '시안 올리기': 'Upload', '클라이언트 보기': 'Client view', '고객 보기': 'Client view', '클라이언트 모드 · 나가기': 'Exit client view', '고객 모드 종료': 'Exit client',
    '요금 안내': 'Pricing', '최종 시안 승인': 'Final approval', '승인서 인쇄/PDF': 'Print/PDF', '읽기 전용': 'Read-only', '승인 완료': 'Approved', '승인 잠금 해제': 'Unlock approval',
    '승인 완료 상태에서는 시안을 교체할 수 없습니다. 승인 잠금을 해제해 주세요.': 'Designs can’t be replaced after approval. Unlock the approval first.',
    '시안 캔버스': 'Design canvas', 'Enter 키로 핀 위치를 선택할 수 있습니다.': 'Press Enter to place a pin.', '비교 버전': 'Compare',
    '비교 왼쪽(기준) 버전': 'Left (base) version', '비교 오른쪽(수정) 버전': 'Right (revised) version', '두 시안의 비율이 다릅니다.': 'These designs have different aspect ratios.', 'V1·V2 시안 비교 위치': 'V1 and V2 compare position',
    '캔버스 도구': 'Canvas tools', '캔버스 조작 모드': 'Canvas mode', '핀': 'Pin', '이동': 'Pan', '핀 찍기 모드 (P)': 'Pin mode (P)', '화면 이동 모드 (H 또는 Space+드래그)': 'Pan mode (H or Space+drag)',
    '시안 축소 (−)': 'Zoom out (−)', '시안 확대 (+)': 'Zoom in (+)', '시안 가로 폭에 맞춤': 'Fit design to width', '너비 맞춤': 'Fit width', '한 화면에 전체 맞춤 (0)': 'Fit whole design (0)', '전체 맞춤': 'Fit all', '맞춤': 'Fit', '원본 크기 (1)': 'Actual size (1)',
    '핀 숨기기': 'Hide pins', '핀 보기': 'Show pins', '초기화': 'Reset', '시안을 탭해 수정 핀을 남기세요': 'Tap the design to drop a pin', '클릭해 핀 등록': 'Click to pin', 'Space+드래그 이동': 'Space+drag to pan',
    '드래그해 시안을 이동하세요 (P 핀 모드)': 'Drag to pan (P for pin mode)', '화살표로 위치를 옮기고 Enter로 작성합니다.': 'Move with arrow keys, then press Enter.',
    'ATELIER ORO 가을 컬렉션 홈페이지 {v}': 'ATELIER ORO fall collection homepage, {v}', '이 버전에 시안이 없습니다.': 'This version has no design.', '시안 이미지를 열 수 없습니다. 파일을 확인해 주세요.': 'This design can’t be opened. Please check the file.',
    '올린 시안을 다시 열 수 없습니다. 이미지가 포함된 JSON을 불러오거나 시안을 다시 올려 주세요.': 'Your uploaded design can’t be reopened. Import a JSON backup with images or upload it again.',
    '아직 {v} 시안이 올라오지 않았습니다. 시안을 올려 검수를 시작하세요.': 'No {v} design yet. Upload one to start the review.',
    '배율 {n}%': 'Zoom {n}%', '{v} 슬라이더 비교': '{v} slider compare',

    '피드백': 'Feedback', '피드백 목록': 'Feedback list', '요약 복사': 'Copy', '카톡·이메일용 검수 요약 복사': 'Copy review summary for chat or email', '수정 내역 CSV 다운로드': 'Download revision log as CSV',
    'JSON 백업': 'JSON', '현재 프로젝트 내보내기': 'Export this project', '전체 워크스페이스 내보내기': 'Export all projects', 'JSON 불러오기': 'Import JSON',
    '상태별 요약 필터': 'Filter by status summary', '상태 필터': 'Status filter', '전체': 'All', '필수 수정 미해결': 'Required', '검토 제안': 'Suggestion', '반영 완료': 'Resolved', '미해결': 'Open', '필수 수정': 'Required fix',
    '핀 검색…': 'Search pins…', '피드백 내용·작성자·번호 검색': 'Search feedback by text, author or number', '검색어 지우기': 'Clear search', '이전 버전 미해결 핀': 'open pin from an earlier version', '이전 버전 미해결 핀 {n}건 함께 보기': 'Show {n} open pins from earlier versions',
    '최종 승인되어 잠긴 문서입니다. 열람과 내보내기만 가능합니다.': 'Approved and locked. You can view and export only.',
    '이 브라우저에 저장됨': 'Saved in this browser', '저장 중…': 'Saving…', '브라우저에 저장하지 못했습니다. 새로고침 전에 JSON으로 백업해 주세요.': 'Couldn’t save in this browser. Export a JSON backup before refreshing.',
    '체험판 (결제·시안 외부 전송 없음)': 'Demo (no payment, no design upload)', '올린 이미지가 이 탭에만 저장됩니다. 이미지까지 보관하려면 JSON으로 백업해 주세요.': 'Your images are kept in this tab only. Export a JSON backup to keep them.',
    '핀 {n}': 'Pin {n}', '핀 {n} 시안에서 보기': 'Show pin {n} on the design', '핀 {n} 수정': 'Edit pin {n}', '핀 {n} 다시 열기': 'Reopen pin {n}', '핀 {n} 반영 완료': 'Resolve pin {n}', '핀 {n} 삭제': 'Delete pin {n}', '핀 {n} 요청 내용 수정': 'Edit request for pin {n}', '핀 {n} 답글 내용': 'Reply to pin {n}',
    '새 수정 핀': 'New pin', '작성자 이름': 'Your name', '역할': 'Role', '유형': 'Type', '클라이언트': 'Client', '디자이너': 'Designer', '요청 내용': 'Request', 'Ctrl+Enter로 빠른 등록': 'Post with Ctrl+Enter',
    '취소': 'Cancel', '등록': 'Post', '저장': 'Save', '수정': 'Edit', '삭제': 'Delete', '닫기': 'Close', '열기': 'Open', '다시 열기': 'Reopen', '잠금됨': 'Locked', '(수정됨)': '(edited)', '핀 삭제': 'Delete pin',
    '유형 {v}': 'Type: {v}', '답글 {n}': 'Replies {n}', '답글 작성자': 'Reply author', '작성자 {name}': 'Replying as {name}', '작성자 변경': 'Change', '답글을 남기세요 (Ctrl+Enter 등록)': 'Write a reply (Ctrl+Enter to post)', '답글 등록': 'Reply',
    '핀 위치 조정': 'Adjust position', '위치 조정 중': 'Adjusting', 'Enter 저장': 'Enter to save', '화살표 1%p, Shift+화살표 5%p 이동 · Esc 취소': 'Arrows move 1%, Shift+arrows 5% · Esc to cancel',
    '핀 {n}를 등록했습니다.': 'Pin {n} added.', '핀 {n} 위치를 옮겼습니다.': 'Pin {n} moved.', '핀 {n} 내용을 수정했습니다.': 'Pin {n} updated.', '핀 {n} 삭제를 완료했습니다.': 'Pin {n} deleted.',
    '답글을 등록했습니다.': 'Reply posted.', '반영 완료로 표시했습니다.': 'Marked as resolved.', '핀을 다시 열었습니다.': 'Pin reopened.', '이 핀의 요청과 답글이 함께 삭제됩니다.': 'This deletes the request and all of its replies.',
    '등록된 피드백이 없습니다.': 'No feedback yet.', '시안을 탭해 첫 핀을 남기세요.': 'Tap the design to drop the first pin.', '시안을 클릭해 첫 핀을 남기세요.': 'Click the design to drop the first pin.', '"{q}"에 일치하는 피드백이 없습니다.': 'No feedback matches “{q}”.',
    '미해결 필수 수정이 없습니다.': 'No open required fixes.', '미해결 검토 제안이 없습니다.': 'No open suggestions.', '미해결 피드백이 없습니다.': 'No open feedback.', '반영 완료된 피드백이 없습니다.': 'No resolved feedback.', '전체 보기': 'Show all',
    '작성자 이름을 입력해 주세요.': 'Enter your name.', '요청 내용을 입력해 주세요.': 'Enter your request.', '답글 내용을 입력해 주세요.': 'Enter your reply.', '답글 작성자 이름을 입력해 주세요.': 'Enter the reply author’s name.', '승인자 이름을 입력해 주세요.': 'Enter the approver’s name.', '프로젝트 이름을 입력해 주세요.': 'Enter a project name.',
    '활성 프로젝트는 최대 15건까지 만들 수 있습니다.': 'You can have up to 15 active projects.', '시안 버전은 프로젝트당 최대 6개(V6)까지 추가할 수 있습니다.': 'Each project can have up to 6 versions (V6).',
    'PNG, JPG, WebP 이미지 파일을 선택해 주세요.': 'Choose a PNG, JPG or WebP image.', '파일이 15MB를 넘습니다. 용량을 줄인 뒤 다시 올려 주세요.': 'This file is over 15 MB. Reduce its size and try again.',
    '시안체크에서 내보낸 JSON 백업을 선택해 주세요.': 'Choose a JSON backup exported from SIANCHECK.', '백업 내용을 읽을 수 없습니다. 현재 작업을 유지했습니다.': 'This backup can’t be read. Your current work is unchanged.',

    '이 브라우저에 시안을 저장해 검수합니다. 파일은 외부로 전송되지 않습니다.': 'Designs stay in this browser for review. Files are never sent anywhere.', '프로젝트 이름': 'Project name', '(선택 · 비워두면 기존 이름 유지)': '(optional · blank keeps the current name)', '(선택)': '(optional)', '(필수)': '(required)',
    '예: OO브랜드 2026 홈페이지 리뉴얼': 'e.g. Northwind homepage redesign', 'PNG, JPG, WebP · 파일당 최대 15MB': 'PNG, JPG, WebP · up to 15 MB each', '+ 새 버전 추가': '+ Add version', '+ 새 버전 추가 ({v})': '+ Add version ({v})', '최대 6버전 (V6)': 'Limit reached (V6)',
    '기존 핀 처리': 'Existing pins', '기존 핀 모두 비우고 새 시안으로 시작': 'Clear all pins and start fresh', '기존 핀 유지 (같은 시안의 수정본 교체)': 'Keep existing pins (revision of the same design)', '기존 핀 {n}건 모두 비우고 새 시안으로 시작': 'Clear {n} existing pins and start fresh', '기존 핀 {n}건 유지 (같은 시안의 수정본 교체)': 'Keep {n} existing pins (revision of the same design)',
    '같은 비율 좌표에 핀이 유지됩니다. 시안 비율이 달라졌다면 교체 후 위치를 확인해 주세요.': 'Pins stay at the same relative position. If the aspect ratio changed, check them after replacing.', '시안 교체': 'Apply designs',
    '{v} 파일 선택': 'Choose file for {v}', '교체 예정': 'Ready', '현재': 'Current', '등록된 시안 없음': 'none', '{file} (가상 예시 시안)': '{file} (fictional sample)', '파일을 여기에 놓거나 선택하세요.': 'Drop a file here or choose one.', '파일 선택': 'Choose file',
    '{v} 슬롯을 추가했습니다. 시안 파일을 올려 주세요.': '{v} slot added. Upload a design file.', '한 번에 시안 한 장을 선택해 주세요.': 'Choose one file at a time.', '이미지를 읽을 수 없습니다. 다른 파일을 선택해 주세요.': 'This image can’t be read. Choose another file.',
    '{v} 시안을 적용했습니다. 기존 핀을 비웠습니다.': '{v} applied. Existing pins cleared.', '{v} 시안을 적용했습니다.': '{v} applied.',

    '프로젝트 관리': 'Projects', '실무 프로젝트 정보를 편집하거나 최대 15건의 프로젝트를 전환합니다.': 'Edit project details or switch between up to 15 projects.', '프로젝트 관리 닫기': 'Close projects', '프로젝트 관리 탭': 'Project tabs', '현재 프로젝트 정보': 'Project details', '프로젝트 목록': 'All projects',
    '최종 승인되어 잠긴 프로젝트입니다. 정보를 수정하려면 승인 잠금을 해제해 주세요.': 'This project is approved and locked. Unlock the approval to edit its details.', '정보를 저장하면 가상 예시 표기가 제거되고 실무 프로젝트로 전환됩니다.': 'Saving removes the sample label and turns this into your own project.',
    '클라이언트명': 'Client name', '에이전시/팀명': 'Agency/Team name', '예: 한빛바이오': 'e.g. Northwind', '예: 모노웹 스튜디오': 'e.g. Monoweb Studio', '예: 한빛바이오 공식몰 메인 시안': 'e.g. Northwind store homepage', 'V1 버전 표시명': 'V1 label', 'V2 버전 표시명': 'V2 label',
    '프로젝트 ID': 'Project ID', '최근 수정 {at}': 'Updated {at}', '정보 저장': 'Save details', '활성 프로젝트 {n}': 'Active projects {n}', '+ 새 프로젝트': '+ New project', '새 실무 프로젝트 만들기': 'Create a project', '생성 후 열기': 'Create and open', '활성 프로젝트 목록': 'Active projects',
    '예시': 'Sample', '검수 중': 'In review', '핀 {n}건': 'Pins: {n}', '필수 미해결 {n}건': 'Required open: {n}', '현재 작업 중': 'Current', '프로젝트 삭제': 'Delete project', '프로젝트를 삭제했습니다.': 'Project deleted.', '프로젝트 정보를 저장했습니다.': 'Project details saved.',
    '"{name}" 프로젝트로 전환했습니다.': 'Switched to “{name}”.', '"{name}" 프로젝트를 만들었습니다. 내 시안을 올려 검수를 시작하세요.': 'Created “{name}”. Upload your design to start the review.',
    '"{name}" 프로젝트를 삭제하고 기본 예시 시안으로 초기화합니다.': 'This deletes “{name}” and brings back the sample project.', '"{name}" 프로젝트와 저장된 시안·핀을 모두 삭제합니다.': 'This deletes “{name}” with all of its designs and pins.',

    '승인할 버전과 승인자 정보를 확인해 주세요.': 'Check the version and approver details.', '승인 버전': 'Approved version', '승인자 이름': 'Approver name', '소속/직함': 'Company/Title', '승인 메모': 'Approval note', '최종 승인 확정': 'Confirm final approval', '승인 기록 중…': 'Recording approval…',
    '미해결 필수 수정 {n}건이 남아 있습니다. 확인 후 승인해 주세요.': 'Required fixes still open: {n}. Please review before approving.', '승인할 시안 이미지를 먼저 열어 주세요.': 'Open a design before approving.', '승인을 기록하지 못했습니다. 다시 시도해 주세요.': 'Couldn’t record the approval. Please try again.',
    '최종 승인 완료 ({v})': 'Approved ({v})', '승인 잠금을 해제할까요?': 'Unlock this approval?', '현재 승인이 해제됩니다. 시안을 수정한 뒤 다시 승인해 주세요.': 'This revokes the current approval. Revise the design and approve it again.', '잠금 해제': 'Unlock', '승인 잠금을 해제했습니다.': 'Approval unlocked.',
    '최종 시안 승인서': 'Final Design Sign-off Sheet', '시안체크 · 체험판 (결제·시안 외부 전송 없음)': 'SIANCHECK · Demo (no payment, no design upload)', '에이전시': 'Agency', '승인자': 'Approver', '승인 시각': 'Approved at', '미해결 필수': 'Open required', '승인 당시 {n}건': '{n} at approval', '승인 ID': 'Approval ID', '핀 {n}건 위치 표시': 'Pins shown: {n}',
    '수정 내역 ({n}건)': 'Revision log ({n})', '핀 번호': 'Pin', '버전': 'Version', '상태': 'Status', '좌표 (%)': 'Position (%)', '답글': 'Replies', '수정 내역이 없습니다.': 'No revisions recorded.', '승인 시안 이미지를 열 수 없습니다.': 'The approved design can’t be opened.',
    '본 최종 시안 승인서에 기재된 버전과 수정 내역을 기준으로 디자인을 확정합니다. 승인 확정 이후 발생하는 신규 요청·범위 변경은 별도 일정 및 비용 협의로 진행됩니다.': 'The design is final as of the version and revision log recorded in this sign-off sheet. New requests or scope changes after approval are subject to a separate schedule and fee.',
    '승인자 확인: {name}': 'Confirmed by: {name}', '승인 시각: {at}': 'Approved at: {at}', '승인 ID: {id}': 'Approval ID: {id}', '승인 시안 이미지를 열 수 없습니다. 이미지가 포함된 JSON 백업을 불러와 주세요.': 'The approved design can’t be opened. Import a JSON backup with images.', '인쇄 대화상자에서 PDF로 저장할 수 있습니다.': 'You can save it as a PDF in the print dialog.',

    '카톡·이메일용 검수 요약을 복사했습니다.': 'Review summary copied.', '클라이언트 검토 모드로 전환했습니다. (기본 역할: 클라이언트)': 'Switched to client view. (Default role: Client)', '에이전시 모드로 돌아왔습니다.': 'Back to agency view.',
    '수정 내역 CSV를 내려받았습니다.': 'Revision log downloaded as CSV.', '수정 내역 0건을 내려받았습니다.': 'Downloaded an empty revision log.', 'CSV를 만들지 못했습니다. 다시 시도해 주세요.': 'Couldn’t create the CSV. Please try again.',
    '현재 프로젝트 JSON 백업을 내보냈습니다.': 'Project backup exported.', '전체 워크스페이스({n}건) 백업을 내보냈습니다.': 'Backup of all projects exported ({n}).', '전체 워크스페이스({n}건)를 복원했습니다.': 'All projects restored ({n}).', '전체 워크스페이스 ({n}건)': 'All projects ({n})',
    'JSON 백업 불러오기': 'Import JSON backup', '시안체크 JSON 백업을 새 프로젝트로 추가하거나 현재 작업에 덮어씁니다.': 'Add a SIANCHECK JSON backup as a new project or replace the current one.', '불러오기 방식': 'Import as', '새 프로젝트로 추가 (현재 프로젝트 보호)': 'New project (keeps the current one)', '현재 열려 있는 프로젝트 덮어쓰기': 'Replace the open project', '백업 파일 선택': 'Choose backup file', '불러오기': 'Import',
    '승인 잠금을 해제한 뒤 현재 프로젝트에 덮어쓸 수 있습니다.': 'Unlock the approval before replacing this project.', 'JSON 백업을 새 프로젝트로 추가했습니다.': 'Backup added as a new project.', 'JSON 백업을 불러왔습니다.': 'Backup imported.',
    '예시 데이터로 초기화': 'Reset to sample data', '현재 프로젝트의 시안과 수정 내역이 예시 데이터로 바뀝니다. 필요한 경우 먼저 JSON으로 백업해 주세요.': 'This replaces the current design and revision log with sample data. Export a JSON backup first if you need it.', '예시 데이터로 초기화했습니다.': 'Reset to sample data.'
  };
  const HANGUL = /[가-힣]/;
  const literalLength = k => k.replace(/\{\w+\}/g, '').length;
  const TEMPLATES = Object.keys(EN).filter(k => /\{\w+\}/.test(k)).sort((a, b) => literalLength(b) - literalLength(a)).map(k => ({
    re: new RegExp('^' + k.split(/\{\w+\}/).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([\\s\\S]+?)') + '$'), en: EN[k]
  }));
  function phrase(s) {
    if (Object.hasOwn(EN, s)) return EN[s];
    for (const t of TEMPLATES) {
      const m = t.re.exec(s);
      // 이어 붙인 글 전체가 한 틀에 걸리지 않도록 구분 기호가 든 값은 나눠서 옮긴다
      if (m && !(HANGUL.test(m[1]) && / · /.test(m[1]))) return t.en.replace(/\{\w+\}/, () => m[1]);
    }
    return null;
  }
  function translate(source) {
    const [, head, body, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(labelEn(source));
    if (!HANGUL.test(body)) return head + body + tail;
    const whole = phrase(body);
    if (whole !== null) return head + whole + tail;
    // 여러 문구를 이어 붙인 글은 구분 기호로 나눠 옮긴다
    return head + body.split(/( · |, |\. )/).map(part => HANGUL.test(part) ? phrase(part) ?? phrase(part + '.') ?? part : part).join('') + tail;
  }

  // ---------- 화면에 적용 ----------
  const ATTRS = ['aria-label', 'title', 'placeholder', 'alt'];
  const USER_TEXT = '#headerProject, #metaProject, .card .body, .reply .body, .pin-tip, .pitem-name, .pitem-meta, .ps-sub, #pricingModal, .demo-bar';
  function setText(node) {
    const el = node.parentElement;
    // 작성자 이름은 .who 바로 아래의 글이다. 역할과 수정 표시는 안쪽 요소라서 옮긴다
    if (!HANGUL.test(node.data) || !el || el.classList.contains('who') || el.closest(USER_TEXT)) return;
    // 같은 '반영 완료'라도 버튼에서는 상태가 아니라 동작을 뜻한다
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

  if (EN_MODE) {
    document.title = translate(document.title);
    Object.assign(C.LABEL.role, { client: 'Client', designer: 'Designer' });
    Object.assign(C.LABEL.priority, { required: 'Required fix', suggestion: 'Suggestion' });
    Object.assign(C.LABEL.status, { open: 'Open', resolved: 'Resolved' });
    C.CSV_HEADER.splice(0, C.CSV_HEADER.length, 'Pin', 'Version', 'Status', 'Type', 'Author', 'Role', 'X (%)', 'Y (%)', 'Request', 'Replies', 'Created at');
    C.formatShareSummary = (state, view, includePrevOpen) => {
      const name = v => labelEn(state.versions[v].label);
      const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
      const pins = C.pinsInScope(state.pins, view || 'v2', !!includePrevOpen, state), c = C.counts(pins), a = state.approval;
      const lines = ['[SIANCHECK review summary] ' + state.project.name];
      if (state.project.client) lines.push('- Client: ' + state.project.client);
      if (state.project.agency) lines.push('- Agency: ' + state.project.agency);
      lines.push('- Scope: ' + (C.isVersionId(view) ? name(view) + (includePrevOpen ? ' (+ open pins from earlier versions)' : '') : C.versionKeys(state).map(name).join(' · ')) + ' | ' + c.total + ' total (' + c.openRequired + ' required open · ' + c.openSuggestion + ' suggestions · ' + c.resolved + ' resolved)');
      lines.push(C.isLocked(state) ? '- Status: Approved (' + [name(a.version), a.approverName + (a.approverOrg ? ' ' + a.approverOrg : ''), a.approvedAtKst, 'ID ' + a.id].join(' · ') + ')' : '- Status: In review (' + C.openRequiredCount(state) + ' required fixes open)');
      lines.push('', pins.length ? '[Requests]' : 'No requests yet.');
      for (const p of C.sortPins(pins)) {
        lines.push('#' + p.number + ' [' + [name(p.version), C.LABEL.priority[p.priority], C.LABEL.status[p.status]].join(' · ') + '] ' + p.author + ' (' + C.LABEL.role[p.role] + '): ' + oneLine(p.body));
        const last = p.replies && p.replies[p.replies.length - 1];
        if (last) lines.push('  └ ' + last.author + ' (' + C.LABEL.role[last.role] + '): ' + oneLine(last.body) + (p.replies.length > 1 ? ' (+' + (p.replies.length - 1) + ' more)' : ''));
      }
      return lines.join('\n');
    };
    apply(document.body);
    // 변경 알림은 화면을 그리기 전에 처리되므로 한국어가 잠깐 보이지 않는다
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
    fileName: s => EN_MODE ? s.replace('시안체크-', 'siancheck-').replace('수정내역', 'revisions').replace('전체워크스페이스-백업', 'all-projects-backup').replace('백업', 'backup') : s
  };

  // ---------- 상단 안내 바와 계측 ----------
  for (const el of document.querySelectorAll('[data-demo-en]')) if (EN_MODE) el.textContent = el.dataset.demoEn;
  for (const a of document.querySelectorAll('[data-trial]')) a.setAttribute('href', '/?lang=' + Launch.lang + '#trial');
  for (const b of document.querySelectorAll('.demo-bar [data-lang]')) {
    b.setAttribute('aria-pressed', String(b.dataset.lang === Launch.lang));
    // 작업 내용은 브라우저에 저장되어 있으므로 다시 열어 언어를 적용한다
    b.addEventListener('click', () => { if (b.dataset.lang !== Launch.lang) { Launch.setLang(b.dataset.lang); location.reload(); } });
  }
  document.querySelector('#pricingBtn').addEventListener('click', () => Launch.track('pricing_view'));
  Launch.track('pageview');
  Launch.track('demo_open');
})();
