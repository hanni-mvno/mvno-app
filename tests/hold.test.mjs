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
  const a = holdAll(result, { joinDate: '2026-12-03' });
  const p10 = a.plans[0];
  assert.equal(p10.rows[0].fee, Math.round(18500 * 29 / 31)); // 가입월 일할
  assert.equal(p10.recommend.untilYm, '2027-06');
  assert.equal(p10.recommend.meets, false); // 그달 이득 16,500원이지만 가입월 손해 때문에 평균 11,779원
  assert.equal(p10.recommend.avg, 11779);
  assert.equal(a.best.name, '300MB');
  assert.equal(a.best.recommend.avg, 15379);
  assert.equal(a.best.recommend.meets, true);
  assert.deepEqual(p10.warnings, []); // 친구초대는 조용히 뺌
});

test('모르는 값: 요금 모름·금액 모름·지급 시작 모름·도중 요금 변경 표기', () => {
  assert.equal(holdPlan({ fee: null, joinDate: '2026-12-03', benefits: [np(1, 1, 'M+1')] }).reason, '월 요금을 모름');
  const h = holdPlan({ fee: 10000, joinDate: '2026-12-03', benefits: [np(30000, 3, null), { name: '?', medium: '상품권', perMonth: null, months: 2, total: null, friend: false }] });
  assert.ok(h.warnings.some((w) => /지급 시작 달을 모름/.test(w)));
  assert.ok(h.warnings.some((w) => /금액 모름/.test(w)));
  assert.equal(h.rows[1].gift, 30000);
  const a = holdAll({ plans: [{ name: 'x', fee: 10000, feeNote: '7개월 후 25,300원' }], benefits: [np(30000, 3, 'M+1')] }, { joinDate: '2026-12-03' });
  assert.ok(a.plans[0].warnings.some((w) => /도중에 바뀔/.test(w)));
  assert.throws(() => holdPlan({ fee: 1, joinDate: '12/3', benefits: [] }), /가입일/);
  assert.equal(holdPlan({ fee: 1000, joinDate: '2026-12-03', benefits: [{ name: '데이터', medium: '현물', perMonth: null, months: null, total: null, friend: false }] }).ok, false);
});
