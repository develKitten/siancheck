// 합성 예시 데이터 (jobs/J0004/sample_review_synthetic.json 원문을 file:// 실행용으로 내장)
window.SIANCHECK_SAMPLE = {
  "isSynthetic": true,
  "syntheticNotice": "가상 합성 프로젝트 (실제 고객사·실거래 데이터가 아닌 시연용 예시)",
  "project": {
    "id": "PRJ-SYN-2026-01",
    "name": "ATELIER ORO 2026 가을 컬렉션 홈페이지 시안",
    "client": "아틀리에 오로 (가상 클라이언트)",
    "agency": "스튜디오 모노라인 (가상 에이전시)",
    "updatedAtKst": "2026-12-15 13:15 KST",
    "activeVersion": "v2",
    "approval": {
      "status": "pending",
      "approvedVersion": null,
      "approverName": "",
      "approverOrg": "",
      "note": "",
      "approvedAtKst": null
    }
  },
  "versions": {
    "v1": {
      "id": "v1",
      "label": "V1 초안",
      "fileName": "sample-v1.jpg",
      "uploadedAtKst": "2026-12-14 16:20 KST",
      "summary": "1차 홈페이지 레이아웃 시안 (영문 달러 표기 · 톤다운 버튼)"
    },
    "v2": {
      "id": "v2",
      "label": "V2 수정본",
      "fileName": "sample-v2.jpg",
      "uploadedAtKst": "2026-12-15 11:40 KST",
      "summary": "히어로·예약 버튼 대비 강화, 제품 3종 KRW 원화 반영, 쇼룸 운영시간 추가"
    }
  },
  "pins": [
    {
      "id": "PIN-01",
      "number": 1,
      "x": 13.2,
      "y": 32.1,
      "version": "v2",
      "author": "김서연 팀장",
      "role": "client",
      "priority": "required",
      "status": "resolved",
      "body": "히어로 Explore Collection 버튼 명도가 배경과 비슷해 잘 보이지 않습니다. 짙은 차콜(#141414) 배경에 흰 글자로 대비를 높여 주세요.",
      "createdAtKst": "2026-12-14 17:05 KST",
      "replies": [
        {
          "id": "REP-01",
          "author": "박지훈 디자이너",
          "role": "designer",
          "body": "V2 시안에서 #141414 단색 배경과 순백 텍스트로 대비를 보강했습니다. V1↔V2 슬라이더 비교로 확인해 주세요.",
          "createdAtKst": "2026-12-15 11:42 KST"
        }
      ]
    },
    {
      "id": "PIN-02",
      "number": 2,
      "x": 41.8,
      "y": 72.7,
      "version": "v2",
      "author": "김서연 팀장",
      "role": "client",
      "priority": "required",
      "status": "resolved",
      "body": "국내 한남 쇼룸 공식 사이트라 제품 3종 가격을 달러($) 대신 KRW 원화 표기로 통일해 주세요.",
      "createdAtKst": "2026-12-14 17:12 KST",
      "replies": [
        {
          "id": "REP-02",
          "author": "박지훈 디자이너",
          "role": "designer",
          "body": "Lume Lamp KRW 620,000 / Sora Chair KRW 1,620,000 / Mono Table KRW 1,150,000으로 반영 완료했습니다.",
          "createdAtKst": "2026-12-15 11:44 KST"
        }
      ]
    },
    {
      "id": "PIN-03",
      "number": 3,
      "x": 61.1,
      "y": 93.4,
      "version": "v2",
      "author": "박지훈 디자이너",
      "role": "designer",
      "priority": "suggestion",
      "status": "open",
      "body": "하단 쇼룸 안내에 운영시간(Tue — Sun, 11:00–19:00)을 추가하고 Book a Visit 버튼 시인성을 높였습니다. 영업시간 표기가 맞는지 확인 부탁드립니다.",
      "createdAtKst": "2026-12-15 11:46 KST",
      "replies": []
    },
    {
      "id": "PIN-04",
      "number": 4,
      "x": 18.5,
      "y": 23.6,
      "version": "v2",
      "author": "이도현 대표",
      "role": "client",
      "priority": "required",
      "status": "open",
      "body": "영문 메인 카피(Quiet Forms for Living) 아래에 1줄 국문 보조 설명을 넣을지, 영문 단독으로 유지할지 최종 승인 전 확인이 필요합니다.",
      "createdAtKst": "2026-12-15 12:10 KST",
      "replies": []
    }
  ]
};
