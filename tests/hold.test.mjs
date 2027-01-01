// 유지 기간·월 평균 계산(F-4) 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payoutOffset, holdPlan, holdAll } from '../lib/interpret/hold.mjs';

const np = (perMonth, months, when, extra = {}) => ({ name: `N${perMonth}x${months}`, medium: '네이버페이', perMonth, months, total: perMonth * months, friend: false, when, plans: 'all', ...extra });

test('지급 시작 달 읽기: M+n, 연·월, 다음 달, 가입월, 모름', () => {
  assert.equal(payoutOffset('가입월 기준 M+2개월 후부터 매월 20일경', '2026-12').offset, 2);
  assert.equal(payoutOffset('27년 1월부터 매월', '2026-12').offset, 1);
  assert.equal(payoutOffset('2027.03월 지급', '2026-12').offset, 3);
  assert.equal(payoutOffset('가입 다음 달부터 매월', '2026-12').offset, 1);
  assert.equal(payoutOffset('N페이 혜택은 가입 익월부터 매달 20일경', '2026-12').offset, 1);
  assert.equal(payoutOffset('개통 후 7일 이내 발송', '2026-12').offset, 0);
  assert.equal(payoutOffset(null, '2026-12').offset, null);
});

test('하니 님 예: 12개월 2만 + 2~6개월 2만 추가, 요금 1.5만 → 6개월째까지 유지, 7개월째 이동', () => {
  const h = holdPlan({ fee: 15000, joinDate: '2026-12-01', benefits: [np(20000, 12, 'M+1'), np(20000, 5, 'M+2')] });
  assert.equal(h.ok, true);
  assert.equal(h.frac0, 1);
  assert.equal(h.recommend.untilYm, '2027-06');
  assert.equal(h.recommend.moveYm, '2027-07');
  assert.equal(h.recommend.cum, 115000);
  assert.equal(h.recommend.avg, Math.round(115000 / 7));
  assert.equal(h.rows.find((r) => r.ym === '2027-07').gain, 5000);
  // 기준을 4,000원으로 낮추면 그달 이득 5,000원 달도 남는 게 있어 끝까지 유지
  assert.equal(holdPlan({ fee: 15000, joinDate: '2026-12-01', threshold: 4000, benefits: [np(20000, 12, 'M+1'), np(20000, 5, 'M+2')] }).recommend.untilYm, '2027-12');
});

test('헬로 9151 실제 값: 가입 12/3 일할, 1~6월 3.5만, 요금제별 월 평균과 기준 충족 여부', () => {
  const result = {
    plans: [{ name: '10GB', fee: 18500, feeNote: '월 통신비 18,500원' }, { name: '300MB', fee: 14900, feeNote: null }],
    benefits: [np(35000, 6, '27년 1월부터 매월'), { name: '친구추천', medium: '네이버페이', perMonth: 10000, months: 1, total: 10000, friend: true, plans: 'all', when: null }],
  };
  // 친구추천까지 세면(기본, 2027-01-02) 첫 달에 1만원이 더해짐
  assert.ok(holdAll(result, { joinDate: '2026-12-03' }).plans[0].recommend.avg > 11779);
  const a = holdAll({ ...result, benefits: result.benefits.map((b) => (b.friend ? { ...b, pick: false } : b)) }, { joinDate: '2026-12-03', threshold: 15000 }); // 친구추천을 끔
  const p10 = a.plans[0];
  assert.equal(p10.rows[0].fee, Math.round(18500 * 29 / 31)); // 가입월 일할
  assert.equal(p10.recommend.untilYm, '2027-06');
  assert.equal(p10.recommend.meets, false); // 그달 이득 16,500원이지만 가입월 손해 때문에 평균 11,779원
  assert.equal(p10.recommend.avg, 11779);
  assert.equal(a.best.name, '300MB');
  assert.equal(a.best.recommend.avg, 15379);
  assert.equal(a.best.recommend.meets, true);
  assert.deepEqual(p10.warnings, []); // 끈 혜택은 조용히 뺌
});

test('모르는 값: 요금 모름·금액 모름·지급 시작 모름·도중 요금 변경 표기', () => {
  assert.equal(holdPlan({ fee: null, joinDate: '2026-12-03', benefits: [np(1, 1, 'M+1')] }).reason, '월 요금을 모름');
  const h = holdPlan({ fee: 10000, joinDate: '2026-12-03', benefits: [np(30000, 3, null), { name: '?', medium: '상품권', perMonth: null, months: 2, total: null, friend: false }] });
  assert.ok(h.warnings.some((w) => /지급 시작 달을 모름/.test(w)));
  assert.ok(h.extras.length >= 1, '금액 모르는 포함 혜택은 기타 혜택(12-19)');
  assert.equal(h.rows[1].gift, 30000);
  const a = holdAll({ plans: [{ name: 'x', fee: 10000, feeNote: '7개월 후 25,300원' }], benefits: [np(30000, 3, 'M+1')] }, { joinDate: '2026-12-03' });
  assert.ok(a.plans[0].warnings.some((w) => /도중에 바뀔/.test(w)));
  assert.throws(() => holdPlan({ fee: 1, joinDate: '12/3', benefits: [] }), /가입일/);
  assert.equal(holdPlan({ fee: 1000, joinDate: '2026-12-03', benefits: [{ name: '데이터', medium: '현물', perMonth: null, months: null, total: null, friend: false }] }).ok, false);
});

test('하니 님 분류(12-19): 휴대폰 구매 조건·할인쿠폰팩은 빼고, 이어지는 지급(after)은 앞 지급이 끝난 다음 달부터', async () => {
  const { holdAll } = await import('../lib/interpret/hold.mjs');
  // 헬로 2018 500MB(월 1,900원): 예전엔 휴대폰 지원금 10만 + 토스미 할인쿠폰팩 15만을 더해 월 +17만원
  const hello = { plans: [{ name: '500MB', fee: 1900 }], benefits: [
    { name: '휴대폰 지원금 쿠폰 10만원 (네이버페이)', medium: '네이버페이', perMonth: 100000, months: 1, total: 100000, plans: 'all', condition: 'phone', when: '휴대폰 개통 완료 익월' },
    { name: '토스미, 오픽미 최대 15만원 할인쿠폰팩', medium: '쿠폰팩', perMonth: null, months: 1, total: 150000, plans: 'all', condition: 'none' },
    { name: '프레딧 할인쿠폰 2만원', medium: '쿠폰', perMonth: 5000, months: 4, total: 20000, plans: 'all', condition: 'none' },
  ] };
  const h = holdAll(hello, { joinDate: '2026-12-19', threshold: 15000 });
  assert.equal(h.best, null, '셀 사은품이 없음');
  assert.equal(h.plans[0].reason, '계산할 사은품이 없음');
  // 유모바일 12711 LTE 스페셜(월 32,990원): 3만원×3 → 2만원×21
  const u = { plans: [{ name: 'LTE 스페셜 [혜택형]', fee: 32990 }], benefits: [
    { name: 'N페이 3만원 X 3개월', medium: '네이버페이', perMonth: 30000, months: 3, total: 90000, plans: ['LTE 스페셜 [혜택형]'], condition: 'none', when: '가입 익월부터' },
    { name: 'N페이 2만원 X 21개월', medium: '네이버페이', perMonth: 20000, months: 21, total: 420000, plans: ['LTE 스페셜 [혜택형]'], condition: 'none', after: 'N페이 3만원 X 3개월' },
  ] };
  const p = holdAll(u, { joinDate: '2026-12-18', threshold: 10000 }).plans[0];
  assert.deepEqual(p.rows.slice(1, 6).map((r) => r.gift), [30000, 30000, 30000, 20000, 20000]);
  assert.ok(p.recommend.avg < 0, '손해 행사');
  assert.equal(p.recommend.meets, false);
});

test('검토 필요(12-19): 총액만 있고 1회 금액·횟수를 모르는 혜택은 첫 달에 몰아 세지 않고 빼서 알림 — 헬로 7711', async () => {
  const { holdAll } = await import('../lib/interpret/hold.mjs');
  const r = { plans: [{ name: '쿠폰팩 15GB', fee: 31220 }], benefits: [
    { name: '네이버페이 12만원', medium: '네이버페이', perMonth: 20000, months: 6, total: 120000, plans: 'all', condition: 'none', when: '27년 2월 23일 이후 매월 23일 발송' },
    { name: '기본 가입혜택', medium: '상품권', perMonth: null, months: null, total: 100000, plans: 'all', condition: 'none' },
    { name: '쿠폰팩 요금제 혜택', medium: '쿠폰팩', perMonth: null, months: null, total: 120000, plans: 'all', condition: 'none' },
  ] };
  const p = holdAll(r, { joinDate: '2026-12-19', threshold: 15000 }).plans[0];
  assert.equal(p.review.length, 2, '기본 가입혜택과 쿠폰팩 — 둘 다 횟수를 모름');
  assert.ok(Math.max(...p.rows.map((x) => x.gift)) <= 20000, '한 달에 22만원 몰아 세지 않음');
  assert.equal(p.recommend.meets, false);
});

test('기타 혜택(12-19): 금액 없는 포함 혜택(야쿠르트 교환권)은 월 이득에 넣지 않고 extras로 따로', async () => {
  const { holdAll } = await import('../lib/interpret/hold.mjs');
  const r = { plans: [{ name: 'A', fee: 10000 }], benefits: [
    { name: '네이버페이', medium: '네이버페이', perMonth: 30000, months: 6, total: 180000, plans: 'all', condition: 'none', when: '익월' },
    { name: '야쿠르트 X.0 2개 무료교환쿠폰', medium: '쿠폰', perMonth: null, months: 1, total: null, plans: 'all', condition: 'none' },
  ] };
  const p = holdAll(r, { joinDate: '2026-12-01', threshold: 15000 }).plans[0];
  assert.deepEqual(p.extras.map((x) => x.name), ['야쿠르트 X.0 2개 무료교환쿠폰']);
  assert.ok(!p.warnings.some((w) => w.includes('야쿠르트')), '경고가 아니라 기타 혜택');
  assert.equal(p.rows[1].gift, 30000);
});

test('겹치는 지급 검토(12-20 유모바일 12738): 같은 종류 매월 지급 여러 줄이 같은 달부터 겹치면 review', async () => {
  const { holdAll } = await import('../lib/interpret/hold.mjs');
  const r = { plans: [{ name: 'LTE 스페셜', fee: 32990 }], benefits: [
    { name: '네이버페이 매월 2만원 × 24개월', medium: '네이버페이', perMonth: 20000, months: 24, total: 480000, plans: 'all', condition: 'none' },
    { name: '첫 3개월 N페이 3만원', medium: '네이버페이', perMonth: 30000, months: 3, total: 90000, plans: 'all', condition: 'none' },
  ] };
  const p = holdAll(r, { joinDate: '2026-12-20', threshold: 15000 }).plans[0];
  assert.ok(p.review.some((x) => x.includes('겹쳐')));
  // after가 있으면 겹침 아님
  r.benefits[0] = { ...r.benefits[0], months: 21, after: '첫 3개월 N페이 3만원' };
  assert.ok(!holdAll(r, { joinDate: '2026-12-20', threshold: 15000 }).plans[0].review.some((x) => x.includes('겹쳐')));
});

test('③ 분석(12-20): analyzeNew — 판 최신 여부·월 이득·점검, analysisChecks는 끝난 행사 제외', async () => {
  const { analyzeNew, analysisChecks } = await import('../lib/analyze/event.mjs');
  const ai = { model: 'free-rules-1', plans: [{ name: 'A', fee: 1000 }], benefits: [{ name: 'N페이', medium: '네이버페이', perMonth: 200000, months: 6, total: 1200000, plans: 'all', condition: 'none', when: '익월' }] };
  const res = { latest: '2026-12-10', editions: { '2026-12-01': { extracted: { start: '2026-12-01', end: '2026-12-31' } }, '2026-12-10': { extracted: { start: '2026-12-10', end: '2026-12-31' }, ai: {} } } };
  const item = { slug: 'x', extId: '1', title: 't', startDate: '2026-12-10', endDate: '2026-12-31', official: { start: '2026-12-10', end: '2026-12-31', ai } };
  const a = analyzeNew(item, res, { today: '2026-12-20' });
  assert.equal(a.edition.isLatest, true);
  assert.equal(a.status.state, 'active');
  assert.ok(a.best.avg > 100000);
  assert.ok(a.flags.includes('huge-avg'));
  const ended = { ...item, extId: '2', analysis: { ...a, status: { state: 'ended' } } };
  const c = analysisChecks([{ ...item, analysis: a }, ended]);
  assert.equal(c.live, 1);
  assert.equal(c.flags['huge-avg'].length, 1);
});

test('할인쿠폰팩(01-02): 이름에 토스미가 없어도 미포함 — 헬로 6691이 첫 달 15만원으로 잡히던 것, 진짜 쿠폰팩(매월 택1)은 넣기이고 끄면 빠짐(2027-01-02)', async () => {
  const { holdAll } = await import('../lib/interpret/hold.mjs');
  const { classifyBenefit } = await import('../lib/interpret/benefit-class.mjs');
  const pack = { name: '최대 15만원 할인쿠폰팩 증정', medium: '쿠폰', perMonth: null, months: 1, total: 150000, plans: 'all', condition: 'none', note: '토스미 및 오픽미 멤버십·모의고사 할인쿠폰팩' };
  assert.equal(classifyBenefit(pack).cls, 'exclude');
  assert.equal(classifyBenefit({ ...pack, medium: '쿠폰팩', name: '할인 쿠폰 팩' }).cls, 'exclude');
  for (const name of ['매월 5천원 쿠폰팩 증정', '쿠폰팩', '쿠폰팩 요금제 혜택']) {
    assert.deepEqual([classifyBenefit({ name, medium: '쿠폰', condition: 'none' }).cls, classifyBenefit({ name, medium: '쿠폰', condition: 'none' }).rule], ['include', 'coupon-pack'], name);
    assert.equal(classifyBenefit({ name, medium: '쿠폰', condition: 'none', pick: false }).cls, 'exclude', name);
  }
  const np = { name: '네이버페이 2만원', medium: '네이버페이', perMonth: 20000, months: 1, total: 20000, plans: 'all', condition: 'none', when: 'M+1' };
  const withPack = holdAll({ plans: [{ name: 'x', fee: 10000 }], benefits: [np, pack] }, { joinDate: '2026-12-19', threshold: 15000 }).best;
  const without = holdAll({ plans: [{ name: 'x', fee: 10000 }], benefits: [np] }, { joinDate: '2026-12-19', threshold: 15000 }).best;
  assert.equal(withPack.recommend.avg, without.recommend.avg);
});
