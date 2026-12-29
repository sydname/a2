/* 던전별 오드·보상 (한 판 기준). 숫자를 고치면 캐릭터 관리의 "계획" 탭에 바로 반영됨 (html 의 ?v= 도 올릴 것)
   type  l = 초월 중 에라쿠스·서리바람 (둘이 합쳐 캐릭터마다 주 LIMIT 회)
         t = 초월 중 노이란·신전 (판수 제한 없음)      e = 원정 (판수 제한 없음)
   short 고르는 칸에 보이는 이름      stage 컨텐츠 탭에 적는 초월 단수 (l 만)
   키나 규칙: 이번 시즌 던전(에라쿠스·서리바람·우루구구·아르카니스) = 전부 키나, 지난 시즌(노이란·데바·데우스) = 키나·각인 반반, 지지난 시즌(신전) = 전부 각인
   cp    입장 전투력 (천 단위)        ode   한 판에 쓰는 오드
   kina  비각인 키나                  eng   각인 키나
   sil   실렌티움 개수                cry   기타 결정 (키나로 환산)
   stone 강화석                       tune  영웅 조율
   min   [가장 빠른, 가장 느린] 한 판 시간(분). 모르면 뺌
   clear 700K 정령성 클리어 시간(초)   hp    [1·2넴 체력, 3넴 체력] (만) */
window.DUNGEONS = {
  LIMIT: 5,
  FREE: { t: 15, e: 64 },                    // 계정 합계로 이 판수를 넘으면 키나도 전부 각인키나 (매주). t = 초월 네 곳을 모두 합쳐 셈
  RAID_CP: 800,                              // 계획 탭: 전투력이 이 값(천 단위) 이상이면 원정 먼저, 미만이면 노이란·신전 먼저
  ODE_PACK: 40,                              // 구매·제작 1개 = 오드 40
  PRICE: { buy: 100000, craft: 85000, sil: 5000 },   // 제작 = 수수료 5,000 + 오드 25개 10,000 + 순도 5개 20,000 + 순수 1개 50,000
  PASS: { ode: 1760, cost: 40000000 },       // 데바패스: 1,000 큐나 = 4천만 키나로 환산
  list: [
    { id: "l3", type: "l", stage: 3, short: "에라3·서리2", name: "에라 3단 · 서리 2단", cp: 1200, ode: 160, kina: 11600000, eng: 0, sil: 60, cry: 0, stone: 16000, tune: 32 },
    { id: "l2", type: "l", stage: 2, short: "에라2·서리1", name: "에라 2단 · 서리 1단", cp: 1000, ode: 160, kina: 10600000, eng: 0, sil: 60, cry: 0, stone: 15000, tune: 32 },
    { id: "l1", type: "l", stage: 1, short: "에라1", name: "에라쿠스 1단", cp: 800, ode: 160, kina: 9600000, eng: 0, sil: 60, cry: 0, stone: 14000, tune: 32 },
    { id: "t3", type: "t", short: "노이란 3단", name: "노이란 3단", cp: 600, ode: 160, kina: 2800000, eng: 2800000, sil: 48, cry: 320000, stone: 12000, tune: 32 },
    { id: "t2", type: "t", short: "노이란 2단", name: "노이란 2단", cp: 500, ode: 160, kina: 2400000, eng: 2400000, sil: 48, cry: 210000, stone: 12000, tune: 22, clear: 345, hp: [4600, 6900] },
    { id: "t1", type: "t", short: "노이란 1단", name: "노이란 1단", cp: 400, ode: 160, kina: 2000000, eng: 2000000, sil: 48, cry: 110000, stone: 12000, tune: 8, min: [4, 8], clear: 180, hp: [2000, 3000], note: "결정 값은 2·3단 차이로 추정" },
    { id: "s4", type: "t", short: "신전 4단", name: "신전 4단", cp: 350, ode: 120, kina: 0, eng: 2400000, sil: 20, cry: 0, stone: 10500, tune: 6 },
    { id: "s3", type: "t", short: "신전 3단", name: "신전 3단", cp: 280, ode: 120, kina: 0, eng: 1800000, sil: 20, cry: 0, stone: 9000, tune: 6 },
    { id: "ah", type: "e", short: "알카 어려움", name: "아르카니스 어려움", cp: 1150, ode: 120, kina: 5400000, eng: 0, sil: 30, cry: 0, stone: 10500, tune: 24 },
    { id: "uh", type: "e", short: "우루 어려움", name: "우루구구 어려움", cp: 1000, ode: 120, kina: 4800000, eng: 0, sil: 30, cry: 0, stone: 10500, tune: 24 },
    { id: "an", type: "e", short: "알카 보통", name: "아르카니스 보통", cp: 950, ode: 120, kina: 4800000, eng: 0, sil: 30, cry: 0, stone: 10500, tune: 6 },
    { id: "un", type: "e", short: "우루 보통", name: "우루구구 보통", cp: 800, ode: 120, kina: 4200000, eng: 0, sil: 30, cry: 0, stone: 10500, tune: 6, min: [5, 8] },
    { id: "dh", type: "e", short: "데바 어려움", name: "데바·데우스 어려움", cp: 600, ode: 120, kina: 1800000, eng: 1800000, sil: 30, cry: 0, stone: 9000, tune: 24, clear: 270, hp: [4100, 6300] },
    { id: "dn", type: "e", short: "데바 보통", name: "데바·데우스 보통", cp: 400, ode: 120, kina: 1500000, eng: 1500000, sil: 30, cry: 0, stone: 9000, tune: 6, min: [5, 5], clear: 150, hp: [1800, 3000] },
  ],
};
