// 쌀먹 계산 숫자(F-1): 파서가 표·요약·사은품 줄을 읽고, 해석기가 월 평균(쌀먹/친구초대 제외)·네이버페이를 계산한다.
// 실제 쌀먹 페이지 보관본(29건·175행)으로 하는 검사는 비공개 저장소 tests/profit-real.test.mjs에 있다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEventPage } from '../lib/parse-ssalmuk.mjs';
import { interpretSummary, indexSummary, parseSigned, parseHold, readGiftLines, isNaverPay, mediumOfLine } from '../lib/interpret/profit.mjs';
import { buildRecord, buildIndex } from '../collector/record.mjs';
import { applyListView, ssBadges, ssOf, planNumbers, bestPlanIndex, signed, DEFAULT_THRESHOLD } from '../js/view.mjs';

const URL = 'https://ssalmuk.life/events/hellomobile/9999/2026-11-01';
const tr = (cls, name, nums) => `<tr${cls ? ` class="${cls}"` : ''}><td class="plan-name" title="${name}">${name}</td>${nums.map((n) => `<td class="num"><span class="plan-metric">${n}</span></td>`).join('')}</tr>`;

/** 쌀먹 상세 페이지 모양(요약 칸·요금제 표·내장 계산 자료)을 줄인 가짜 페이지 */
function page({ rows, sumHold = '8', giftTotal = '300,000원', lines, profit = '+100,000원 · 쌀먹', monthly = '+12,500원', options = null, catalog = '' }) {
  return `<!doctype html><html><head><title>쌀먹 테스트</title></head><body>
  <article class="event"><div class="event-top"><strong>테스트 행사</strong><span class="badge">헬로모바일 · 만료</span></div>
  <div class="meta">2026-11-01 ~ 2026-11-16</div></article>
  <table class="catalog"><tbody>${catalog}</tbody></table>
  <div class="summary" id="summary"><div>유지</div><div><strong id="sum-hold">${sumHold}</strong>개월</div>
    <div class="num" id="sum-fee">200,000원</div>
    <div class="num" id="sum-gift">${giftTotal}<div class="gift-note">${lines.map((l) => `<div>${l}</div>`).join('')}</div></div>
    <div class="profit verdict-ssalmeok" id="sum-profit">${profit}</div>
    <div class="num profit" id="sum-monthly">${monthly}</div></div>
  <table class="plan-peak" id="plan-peak-table"><thead><tr><th class="plan-name">요금제</th><th class="num">월요금</th><th class="num">유지</th><th class="num">총요금</th><th class="num">총사은품</th><th class="num">순이익</th></tr></thead><tbody>${rows.join('\n')}</tbody></table>
  ${options ? `<script>\n(function () {\n const optionsByPlan = ${JSON.stringify(options)};\n const x = 1;\n})();\n</script>` : ''}
  </body></html>`;
}
const cat = (name, kind, amount = '10,000', count = '6') => `<tr><td>${name}</td><td>M+1</td><td>${amount}</td><td>${count}</td><td>—</td><td>공통</td><td>${kind}</td></tr>`;

const LINES_A = ['공통 가입 사은품 (1회) 10,000원 x 2개월', '요금제 타임딜 프로모션코드 사은품 #3 45,000원 x 6개월', '요금제 친구추천 피추천인 사은품 (1회) 10,000원 x 1개월'];
const FULL = page({
  rows: [
    tr('plan-best', 'A 요금제', ['25,000', '8개월', '200,000', '300,000', '+100,000']),
    tr('', 'B 요금제', ['30,000', '6개월', '180,000', '210,000', '+30,000']),
  ],
  lines: LINES_A,
  options: {
    'A 요금제': { 8: { gift_monthly_lines: LINES_A, monthly_profit: 12500, profit: 100000 } },
    'B 요금제': { 6: { gift_monthly_lines: ['공통 가입 사은품 (1회) 10,000원 x 2개월', '요금제 친구추천 피추천인 사은품 (1회) 10,000원 x 1개월'], monthly_profit: 5000, profit: 30000 } },
  },
  catalog: cat('가입 사은품 (1회)', '상품권') + cat('타임딜 프로모션코드 사은품 #3', '네이버페이', '45,000') + cat('친구추천 피추천인 사은품 (1회)', '상품권'),
});

test('파서: 요금제별 표 전체 행·1위 표시·요약 칸·사은품 줄을 원문 글자로 읽음', () => {
  const p = parseEventPage(FULL, URL);
  assert.equal(p.parserVersion, 'ssalmuk-2');
  assert.deepEqual(p.warnings.filter((w) => !/유의사항/.test(w)), []); // 가짜 페이지에는 유의사항이 없어 그 경고만 남음
  assert.equal(p.summary.rows.length, 2);
  assert.equal(p.summary.rows[0].best, true);
  assert.equal(p.summary.rows[1].best, false);
  assert.equal(p.summary.rows[0].profitRaw, '+100,000');
  assert.equal(p.summary.holdRaw, '8');
  assert.equal(p.summary.giftTotalRaw, '300,000원');
  assert.equal(p.summary.monthlyRaw, '+12,500원');
  assert.deepEqual(p.summary.giftLines, LINES_A);
  // 1위는 화면의 사은품 줄, 다른 요금제는 내장 계산 자료의 줄
  assert.deepEqual(p.summary.rows[0].giftLines, LINES_A);
  assert.equal(p.summary.rows[1].giftLines.length, 2);
});

test('해석: 쌀먹 월 평균 12,500 / 친구초대 제외 11,250 / 네이버페이는 종류 칸으로 알아봄(이름에는 없음)', () => {
  const p = parseEventPage(FULL, URL);
  const r = interpretSummary(p.summary, p.benefits);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.best.name, 'A 요금제');
  assert.equal(r.best.hold, 8);
  assert.equal(r.best.monthlyFull, 12500);
  assert.equal(r.best.friend, 10000);
  assert.equal(r.best.monthly, 11250); // (100,000 − 10,000) ÷ 8
  assert.equal(r.best.naverPay, 270000); // 45,000 × 6 — '타임딜 프로모션코드 사은품 #3'은 종류 칸이 네이버페이
  const b = r.rows[1];
  assert.equal(b.monthlyFull, 5000);
  assert.equal(b.monthly, 3333); // (30,000 − 10,000) ÷ 6 = 3,333.3
  assert.equal(b.naverPay, 0);
});

test('기록·목록: record.summary에 원문 글자, index.ss에 작은 숫자', () => {
  const p = parseEventPage(FULL, URL);
  const rec = buildRecord(p, { fetchedAt: '2026-12-03T00:00:00Z', lastmod: null, contentSha: 'x' });
  assert.equal(rec.source.parserVersion, 'ssalmuk-2');
  assert.equal(rec.summary.rows.length, 2);
  assert.equal(rec.summary.rows[0].giftLines.length, 3);
  const idx = buildIndex([rec]);
  assert.deepEqual(idx.events[0].ss, { plan: 'A 요금제', hold: 8, profit: 100000, monthlyFull: 12500, monthly: 11250, friend: 10000, naverPay: 270000, warn: 0 });
  // 개인정보·원문 전체는 기록에 없음(숫자 글자와 사은품 줄뿐)
  assert.equal(JSON.stringify(rec).includes('<table'), false);
});

test('쌀먹 표시 월 평균과 우리 나눗셈이 다르면 쌀먹 표시값을 쓰고 경고', () => {
  const p = parseEventPage(page({ rows: [tr('plan-best', 'A 요금제', ['25,000', '8개월', '200,000', '300,000', '+100,000'])], lines: LINES_A, monthly: '+12,400원' }), URL);
  const r = interpretSummary(p.summary, p.benefits);
  assert.equal(r.best.monthlyFull, 12400);
  assert.ok(r.warnings.some((w) => /쌀먹 표시 월 평균/.test(w)));
});

test('사은품 줄 합계가 총사은품과 다르면 값은 그대로 두고 경고(KT 1828 사례: 10,000원 차이)', () => {
  const p = parseEventPage(page({ rows: [tr('plan-best', 'A 요금제', ['25,000', '8개월', '200,000', '310,000', '+110,000'])], lines: LINES_A, giftTotal: '310,000원', profit: '+110,000원 · 쌀먹', monthly: '+13,750원' }), URL);
  const r = interpretSummary(p.summary, p.benefits);
  assert.equal(r.best.monthlyFull, 13750);
  assert.equal(r.best.monthly, 12500); // (110,000 − 10,000) ÷ 8
  assert.ok(r.warnings.some((w) => /10,000원 다름/.test(w)));
});

test('친구초대로 보이는 줄을 읽지 못하면 제외 계산을 하지 않음(monthly=null), 쌀먹 값은 유지', () => {
  const p = parseEventPage(page({ rows: [tr('plan-best', 'A 요금제', ['25,000', '8개월', '200,000', '300,000', '+100,000'])], lines: [...LINES_A.slice(0, 2), '요금제 친구초대 피추천인 사은품 (월 최대 만원)'] }), URL);
  const r = interpretSummary(p.summary, p.benefits);
  assert.equal(r.best.monthlyFull, 12500);
  assert.equal(r.best.monthly, null);
  assert.ok(r.warnings.some((w) => /제외 계산을 못 함/.test(w)));
  const b = ssBadges(indexSummary({ summary: p.summary, benefits: p.benefits }));
  assert.equal(b[0].cls, 'warnb');
});

test('요금제 표·요약이 없으면 summary=null + 경고(없는 숫자를 지어내지 않음)', () => {
  const p = parseEventPage('<html><body><article class="event"><div class="event-top"><strong>제목</strong></div></article></body></html>', URL);
  assert.equal(p.summary, null);
  assert.ok(p.warnings.some((w) => /쌀먹 계산 숫자를 읽지 못함/.test(w)));
  assert.equal(interpretSummary(null).ok, false);
  assert.equal(indexSummary({ summary: null, benefits: [] }), null);
});

test('내장 계산 자료가 깨졌거나 모양이 다르면: 1위 요금제만 계산, 나머지는 제외 계산 불가', () => {
  const html = FULL.replace(/const optionsByPlan = [\s\S]*?\};\n/, 'const optionsByPlan = {깨짐;\n');
  const p = parseEventPage(html, URL);
  assert.ok(p.warnings.some((w) => /내장 계산 자료/.test(w)));
  const r = interpretSummary(p.summary, p.benefits);
  assert.equal(r.best.monthly, 11250);
  assert.equal(r.rows[1].giftLines === null || r.rows[1].monthly === null, true);
  assert.equal(r.rows[1].monthly, null);
});

test('숫자·줄 해석 도구', () => {
  assert.equal(parseSigned('+91,500원 · 쌀먹'), 91500);
  assert.equal(parseSigned('-13,500'), -13500);
  assert.equal(parseSigned('−5,000'), -5000);
  assert.equal(parseSigned('—'), null);
  assert.equal(parseHold('11개월'), 11);
  assert.equal(parseHold('0개월'), null);
  const g = readGiftLines(['공통 가입 사은품 (1회) 10,000원 x 2개월', '요금제 친구초대 피추천인 M마켓 포인트 5,000원 x 6개월', '요금제 이상한 줄']);
  assert.equal(g.sum, 50000);
  assert.equal(g.friend, 30000);
  assert.deepEqual(g.unparsed, ['요금제 이상한 줄']);
  assert.equal(g.friendUnknown, false);
});

test('네이버페이 판별: 이름(Npay·N페이 포함)과 종류 칸, KT PAY쿠폰 이름만으로는 아님', () => {
  assert.equal(isNaverPay('웰컴 리워드 Npay 포인트 #2 (1회)'), true);
  assert.equal(isNaverPay('혜택 N페이 (7GB+)'), true);
  assert.equal(isNaverPay('블랙프라이데이 네이버페이 (1회)'), true);
  assert.equal(isNaverPay('PAY쿠폰 5000P'), false);
  assert.equal(isNaverPay('Hmall 적립금'), false);
  const benefits = [{ name: '타임딜 프로모션코드 사은품 #3', kind: '네이버페이' }, { name: '같은 이름', kind: '쿠폰' }, { name: '같은 이름', kind: '네이버페이' }];
  assert.equal(mediumOfLine('타임딜 프로모션코드 사은품 #3', benefits), '네이버페이');
  assert.equal(mediumOfLine('같은 이름', benefits), null); // 종류가 갈리면 단정하지 않음
  assert.equal(mediumOfLine('없는 이름', benefits), null);
});

test('친구초대 네이버페이는 네이버페이 합계에서도 뺌', () => {
  const g = readGiftLines(['요금제 친구추천 피추천인 네이버페이 #2 10,000원 x 6개월', '요금제 네이버페이 #1 20,000원 x 6개월']);
  assert.equal(g.naverPay, 120000);
  assert.equal(g.friend, 60000);
});

// ── 화면: 거르기·정렬·표시 ──
const ev = (key, startDate, ss) => ({ key, startDate, ...(ss ? { ss } : {}) });
const ss = (monthly, monthlyFull = monthly, naverPay = 0, extra = {}) => ({ plan: 'p', hold: 8, profit: 0, monthlyFull, monthly, friend: monthlyFull - monthly, naverPay, warn: 0, ...extra });
const EVS = [
  ev('a', '2026-11-01', ss(20000, 25000, 100000)),
  ev('b', '2026-11-05', ss(14999, 20000)),
  ev('c', '2026-11-09', ss(15000)),
  ev('d', '2026-11-12'), // 숫자 없음
  ev('e', '2026-11-15', ss(null, 16000, 0)), // 친구초대 제외 계산 못 함 — 쌀먹 표시값이 기준 이상
  ev('f', '2026-11-20', ss(30000, 30000, 50000)),
];

test('거르기: 기준은 친구초대 제외 월 평균 이상(경계 15,000 포함), 숫자 없는 행사는 판단 불가라 숨기지 않고 개수를 알림', () => {
  const v = applyListView(EVS, { minOnly: true, threshold: 15000 });
  assert.deepEqual(v.events.map((e) => e.key), ['a', 'c', 'd', 'e', 'f']);
  assert.equal(v.hiddenLow, 1);
  assert.equal(v.noNumber, 1);
  assert.equal(applyListView(EVS, { minOnly: true, threshold: 20000 }).events.map((e) => e.key).join(''), 'adf');
  assert.equal(applyListView(EVS, {}).events.length, 6);
});

test('거르기: 내가 검토·확정한 행사는 기준과 관계없이 항상 보임', () => {
  const v = applyListView(EVS, { minOnly: true, npayOnly: true, keep: new Set(['b', 'd']) });
  assert.deepEqual(v.events.map((e) => e.key), ['a', 'b', 'd', 'f']);
  assert.equal(applyListView(EVS, { minOnly: true, keep: new Set(['b']) }).events.some((e) => e.key === 'b'), true);
});

test('거르기: 네이버페이만', () => {
  assert.deepEqual(applyListView(EVS, { npayOnly: true }).events.map((e) => e.key), ['a', 'f']);
});

test('정렬: 월 평균 높은 순(친구초대 제외), 숫자 없는 행사는 맨 뒤', () => {
  const keys = applyListView(EVS, { sort: 'avg' }).events.map((e) => e.key);
  assert.deepEqual(keys, ['f', 'a', 'e', 'c', 'b', 'd']);
  assert.deepEqual(applyListView(EVS, { sort: 'date' }).events.map((e) => e.key), ['a', 'b', 'c', 'd', 'e', 'f']);
});

test('표시: 기준 이상이면 초록, 쌀먹 값과 다르면 쌀먹 값도, 네이버페이·경고 표시', () => {
  const b = ssBadges(ss(20000, 25000, 100000, { warn: 1 }), DEFAULT_THRESHOLD);
  assert.equal(b[0].text, '월 +20,000원');
  assert.equal(b[0].cls, 'okb');
  assert.equal(b[1].text, '쌀먹 +25,000 · 8개월');
  assert.equal(b[2].text, '네이버페이 100,000원');
  assert.equal(b[3].text, '⚠ 숫자 확인');
  assert.equal(ssBadges(ss(9000, 9000), DEFAULT_THRESHOLD)[0].cls, 'gray');
  assert.equal(ssBadges(ss(9000, 9000), 8000)[0].cls, 'okb');
  assert.equal(ssBadges(ss(-1830, 11770))[0].text, '월 −1,830원');
  assert.deepEqual(ssBadges(null), []);
  assert.equal(signed(0), '0');
  assert.equal(signed(null), '');
});

test('ssOf: 목록의 ss 우선, 없으면 행사 기록에서 계산(붙여넣기·확정본)', () => {
  const p = parseEventPage(FULL, URL);
  const rec = buildRecord(p, { fetchedAt: 'x', lastmod: null, contentSha: 'x' });
  assert.equal(ssOf({ ss: { monthly: 1 } }, rec).monthly, 1);
  assert.equal(ssOf({}, rec).monthly, 11250);
  assert.equal(ssOf({}, null), null);
  const nums = planNumbers(rec);
  assert.equal(nums.rows.length, 2);
  assert.equal(planNumbers({ summary: null }), null);
});

test('진행 중만: 종료일이 오늘보다 앞이면 숨기고, 종료일 모르거나 확정·검토한 행사는 남김', () => {
  const evs = [
    { ...ev('x', '2026-11-01', ss(20000)), endDate: '2026-11-30' },
    { ...ev('y', '2026-11-10', ss(20000)), endDate: '2026-12-03' },
    { ...ev('z', '2026-11-20', ss(20000)), endDate: null },
    { ...ev('w', '2026-12-01', ss(20000)), endDate: '2026-12-10' },
  ];
  const v = applyListView(evs, { activeOnly: true, today: '2026-12-03', keep: new Set() });
  assert.deepEqual(v.events.map((e) => e.key).sort(), ['w', 'y', 'z']);
  assert.equal(v.hiddenEnded, 1);
  assert.equal(applyListView(evs, { activeOnly: true, today: '2026-12-03', keep: new Set(['x']) }).events.length, 4);
  assert.equal(applyListView(evs, { activeOnly: false, today: '2026-12-03' }).events.length, 4);
});

test('bestPlanIndex: 쌀먹 1위 요금제가 plans 중 몇 번째인지, 숫자 없으면 null', () => {
  assert.equal(bestPlanIndex({ plans: [{ name: 'A' }], summary: null, benefits: [] }), null);
  assert.equal(bestPlanIndex(null), null);
});

test('discoveredView: 끝난 행사도 넘김(종료 칸은 mergeRows가 거름, 12-19), 마감 임박 순, 제목 네이버페이 표시, 통신사·검색 거르기', async () => {
  const { discoveredView } = await import('../js/view.mjs');
  const data = { checkedAt: 'T', sources: [{ slug: 'hellomobile', ok: false, carrier: '헬로모바일', error: 'x' }], items: [
    { slug: 'hellomobile', carrier: '헬로모바일', extId: '1', title: '12월 프로모션', startDate: '2026-12-02', endDate: '2026-12-10' },
    { slug: 'hellomobile', carrier: '헬로모바일', extId: '2', title: '타임딜 Npay 매월 3.5만원', startDate: '2026-12-03', endDate: '2026-12-04' },
    { slug: 'umobile', carrier: '유모바일', extId: '3', title: '끝난 행사', startDate: '2026-11-01', endDate: '2026-12-02' },
    { slug: 'umobile', carrier: '유모바일', extId: '4', title: 'N페이 받는 요금제', startDate: '2026-12-01', endDate: null },
  ] };
  const v = discoveredView(data, { today: '2026-12-03' });
  assert.deepEqual(v.items.map((e) => e.extId), ['3', '2', '1', '4']);
  assert.deepEqual(v.items.map((e) => e.daysLeft), [-1, 1, 7, null]);
  assert.deepEqual(v.items.map((e) => e.npayTitle), [false, true, false, true]);
  assert.deepEqual(discoveredView(data, { today: '2026-12-03', slug: 'umobile' }).items.map((e) => e.extId), ['3', '4']);
  assert.deepEqual(discoveredView(data, { today: '2026-12-03', q: '타임딜' }).items.map((e) => e.extId), ['2']);
  assert.equal(discoveredView(null, { today: '2026-12-03' }).items.length, 0);
});

test('planSS: 고른 요금제의 쌀먹 숫자(내 요금제 배지), 없으면 null', async () => {
  const { planSS, ssBadges } = await import('../js/view.mjs');
  const { readFileSync, readdirSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'events', 'sk7mobile');
  const sub = readdirSync(dir).find((d) => d.startsWith('a88d'));
  if (!sub) return; // 공개 자료가 바뀌었으면 건너뜀
  const r = JSON.parse(readFileSync(join(dir, sub, '2026-11-06.json'), 'utf8'));
  const i = r.plans.findIndex((p) => p.name === 'LTE 유심 (10GB/100분)');
  const s = planSS(r, i);
  assert.deepEqual([s.monthly, s.monthlyFull, s.hold, s.mine], [15514, 16943, 7, true]);
  assert.match(ssBadges(s)[0].text, /^내 요금제 월 \+15,514원$/);
  assert.equal(planSS(r, 99), null);
});

test('KT 블프: 종류 기타 금액은 단위 미상으로 합계에 표시, 종류를 M마켓 포인트로 고치면 P, 현물만 남은 달은 lastCash 뒤', async () => {
  const { computeMatch, buildMonths, unitFromKindLabel } = await import('../js/view.mjs');
  const { readFileSync, readdirSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  assert.equal(unitFromKindLabel('M마켓 포인트'), 'P');
  assert.equal(unitFromKindLabel('네이버페이'), '원');
  assert.equal(unitFromKindLabel('기타'), null);
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'events', 'ktmmobile', '1764');
  let files; try { files = readdirSync(dir); } catch { return; }
  if (!files.includes('2026-11-17.json')) return;
  const r = JSON.parse(readFileSync(join(dir, '2026-11-17.json'), 'utf8'));
  const pi = r.plans.findIndex((p) => p.name.startsWith('모두다 맘껏 7GB+'));
  const i3 = r.benefits.findIndex((b) => b.name === '블프 이벤트코드 사은품 #3');
  const kinds = r.benefits.map(() => null);
  let m = computeMatch(r, pi, { activationDate: '2026-11-15', today: '2026-12-05', kinds });
  let months = buildMonths(m.rows);
  assert.equal(months.find((x) => x.key === '2027-01').totals['(단위 미상)'], 40000);
  assert.equal(months.lastCash, '2027-06'); // 데이터 24회(현물) 때문에 2028-10까지 늘이지 않음
  kinds[i3] = 'M마켓 포인트';
  m = computeMatch(r, pi, { activationDate: '2026-11-15', today: '2026-12-05', kinds });
  months = buildMonths(m.rows);
  assert.deepEqual(months.find((x) => x.key === '2027-01').totals, { P: 40000, 원: 5000, GB: 10 });
});

test('종료 판정(12-19): 목록 종료일, 같은 회차 공식 종료일이 더 이르면 조기 종료, 다른 회차 공식 기간은 무시', async () => {
  const { eventStatus, ssEventStatus, newEventStatus, statusLabel } = await import('../js/view.mjs');
  const T = '2026-12-19';
  assert.equal(eventStatus({ startDate: '2026-12-01', endDate: '2026-12-18' }, T).state, 'ended');
  assert.equal(eventStatus({ startDate: '2026-12-01', endDate: '2026-12-19' }, T).state, 'ending');
  assert.equal(statusLabel(eventStatus({ startDate: '2026-12-01', endDate: '2026-12-19' }, T)), '오늘 마감');
  assert.equal(eventStatus({ startDate: '2026-12-01', endDate: '2026-12-31' }, T).state, 'active');
  assert.equal(eventStatus({ startDate: '2026-12-01', endDate: null }, T).state, 'active');
  const early = eventStatus({ startDate: '2026-12-09', endDate: '2026-12-22', officialStart: '2026-12-09', officialEnd: '2026-12-16' }, T);
  assert.deepEqual([early.state, early.end, early.early], ['ended', '2026-12-16', true]);
  assert.equal(statusLabel(early), '종료 12/16(조기)');
  // 공식 기간이 다른 회차(지난 판)면 쓰지 않음 — 유모바일 10314: 목록 12-17~12-31, 공식(옛 판) 12-09~12-17
  assert.equal(newEventStatus({ startDate: '2026-12-17', endDate: '2026-12-31', official: { start: '2026-12-09', end: '2026-12-17' } }, T).state, 'active');
  assert.equal(ssEventStatus({ startDate: '2026-12-09', endDate: '2026-12-22', officialCurrent: '2026-12-09~2026-12-16' }, T).state, 'ended');
  assert.equal(ssEventStatus({ startDate: '2026-12-09', endDate: '2026-12-22', officialCurrent: '2026-12-17~2026-12-31' }, T).state, 'active');
});

test('한 목록(12-19): 쌀먹·쌀먹에 없음 섞어 최신 시작일 순, 종료는 아래 칸(종료일 최근 순), 공식 새 행사는 종료 7일 뒤 빠짐', async () => {
  const { mergeRows } = await import('../js/view.mjs');
  const T = '2026-12-19';
  const ss = [
    { key: 'a', startDate: '2026-12-18', endDate: '2026-12-31', ss: { monthly: 20000 } },
    { key: 'b', startDate: '2026-12-09', endDate: '2026-12-15', ss: { monthly: 30000 } },
    { key: 'c', startDate: '2026-12-02', endDate: '2026-12-11', ss: { monthly: 5000 } },
  ];
  const fresh = [
    { item: { extId: 'n1', startDate: '2026-12-14', endDate: '2026-12-22' }, avg: -19000 },
    { item: { extId: 'n2', startDate: '2026-12-01', endDate: '2026-12-13' } },
    { item: { extId: 'n3', startDate: '2026-11-20', endDate: '2026-12-05' } },
  ];
  const id = (r) => r.item.key ?? r.item.extId;
  const v = mergeRows({ ss, fresh, today: T });
  assert.deepEqual(v.live.map(id), ['a', 'n1']);
  assert.deepEqual(v.ended.map(id), ['b', 'n2', 'c']);
  assert.deepEqual(mergeRows({ ss, fresh, today: T, sort: 'avg' }).live.map(id), ['a', 'n1']);
  const all = mergeRows({ ss, fresh, today: T, splitEnded: false });
  assert.deepEqual(all.live.map(id), ['a', 'n1', 'b', 'c', 'n2']);
  assert.equal(all.ended.length, 0);
  assert.equal(all.live.find((r) => id(r) === 'b').st.state, 'ended');
});

test('filterFresh(01-02): 판독 전·실패는 숨기지 않고, 무관한 제목·판독했는데 셀 사은품 없음·기준 미만만 숨김', async () => {
  const { filterFresh } = await import('../js/view.mjs');
  const calc = (o = {}) => ({ rd: null, calc: null, unknownKinds: [], upper: null, review: [], ...o });
  const read = (benefits = []) => ({ result: { plans: [], benefits } });
  const avg = (n) => ({ recommend: { avg: n } });
  const row = (title, c, npayTitle = false) => ({ item: { title, npayTitle }, calc: calc(c) });
  const rows = [
    row('[롱타임] 대용량 요금제 4종, 48만원 대용량 혜택!'),
    row('LG전자 가전구독 정수기 무료!'),
    row('통신비 줄이고 Npay 받는 단말 안내', {}, true),
    row('후기 작성하고 최대 Npay 5만원', {}, true), // 후기는 추첨·소액이라 제목에 네이버페이가 있어도 뺌(01-02 원문 확인)
    row('편의점에서 유심 사기', {}, false),
    row('판독함 셀 것 없음', { rd: read() }),
    row('기준 미만', { rd: read(), calc: avg(14999) }),
    row('기준 이상', { rd: read([{ medium: '네이버페이' }]), calc: avg(15000) }),
    row('분류 필요', { rd: read(), calc: avg(-5000), unknownKinds: ['?'], upper: 20000 }),
    row('분류해도 미만', { rd: read(), calc: avg(-5000), unknownKinds: ['?'], upper: 100 }),
  ];
  rows[4].item.official = { ai: { none: true } }; // 혜택 없는 안내 글
  const titles = (v) => v.rows.map((x) => x.item.title);
  const v = filterFresh(rows, { minOnly: true, threshold: 15000 });
  assert.deepEqual(titles(v), [rows[0], rows[2], rows[7], rows[8]].map((x) => x.item.title));
  assert.deepEqual(v.n, { pending: 1, unread: 2, low: 2, noGift: 1, offTopic: 3, noNpay: 0, npayUnknown: 0 });
  // 기준 거르기를 끄면 모두 보임
  assert.equal(filterFresh(rows, { threshold: 15000 }).rows.length, rows.length);
  // 네이버페이만: 판독 전은 '없음'이 아니라 '모름'으로 셈
  const np = filterFresh(rows, { minOnly: true, npayOnly: true, threshold: 15000 });
  assert.deepEqual([np.n.noNpay, np.n.npayUnknown], [0, 1]);
});

test('한 목록(01-02): 같은 날 시작한 행사는 월 이득을 아는 것이 판독 전보다 먼저', async () => {
  const { mergeRows } = await import('../js/view.mjs');
  const fresh = [{ item: { extId: 'u', startDate: '2027-01-01', endDate: '2027-01-15' }, avg: null }, { item: { extId: 'k', startDate: '2027-01-01', endDate: '2027-01-15' }, avg: 16000 }, { item: { extId: 'n', startDate: '2027-01-02', endDate: '2027-01-15' }, avg: null }];
  assert.deepEqual(mergeRows({ fresh, today: '2027-01-02' }).live.map((r) => r.item.extId), ['n', 'k', 'u']);
});
