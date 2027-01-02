// 0원 요금제로 가입 기록(고른 요금제 보존)
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepPlan, perkCash, planPayouts } from '../lib/waitplans.mjs';
import { keptEnd, feeAt, switchPlan, todoItems } from '../lib/lines.mjs';
import { lineNow, moreThanStay } from '../lib/fit.mjs';

const X = { id: 'a:1', brand: '가나모바일', name: '가나 7GB', net: 'KT', data: '7GB+1Mbps', call: '무제한', fee: 110, months: 7, hold: 7, after: 26400, monthly: -4890, perks: ['Npay 매월 5,000원 평생 제공'], places: [{ site: '곳', url: 'https://example.com', monthly: 1 }] };
const mk = (x, o = {}) => ({ id: 's', lineId: 'l', status: 'active', carrier: '가나모바일', plan: x.name, fee: x.fee, activationDate: '2027-01-10', kept: keepPlan(x, '가나모바일'), ...o });
const line = { id: 'l', network: 'KT 알뜰폰', carrier: '가나모바일' };
const pay = (s) => planPayouts(s.kept, s.activationDate).map((p, i) => ({ id: `p${i}`, subId: 's', status: 'pending', received: 0, ...p }));

test('보존: 목록의 요금제가 나중에 바뀌어도 기록은 그대로', () => {
  const x = structuredClone(X); const s = mk(x);
  x.fee = 9900; x.perks[0] = '없어짐'; x.places[0].url = 'https://example.com/other';
  assert.deepEqual([s.kept.fee, s.kept.after, s.kept.perks[0], s.kept.places[0].url, s.kept.data], [110, 26400, 'Npay 매월 5,000원 평생 제공', 'https://example.com', '7GB+1Mbps']);
  assert.deepEqual(JSON.parse(JSON.stringify(s)).kept, s.kept, '백업 파일로 오가도 같음');
});
test('혜택 글: 네이버페이·페이백만 돈으로, 매월 말이 없으면 한 번', () => {
  assert.deepEqual(perkCash('Npay 매월 5,000원 평생 제공'), { label: '네이버페이', amount: 5000, times: null });
  assert.deepEqual(perkCash('페이백 매달 17,000원 × 6개월'), { label: '페이백', amount: 17000, times: 6 });
  assert.deepEqual(perkCash('네이버페이 1.5만 지급'), { label: '네이버페이', amount: 15000, times: 1 });
  for (const t of ['신세계 1.5만 지급', '마이알뜰폰 최대 2만원 상품권 증정', '매월 밀리의서재 이용권 지급', '친구 추천 네이버페이 1만원', null]) assert.equal(perkCash(t), null);
});
test('혜택 줄: 개통 다음 달부터, 계속 주는 것은 할인이 끝나는 달까지', () => {
  const ps = planPayouts(keepPlan(X, ''), '2027-01-10');
  assert.deepEqual([ps.length, ps[0].ym, ps.at(-1).ym, ps[0].amount], [6, '2027-02', '2027-07', 5000]);
  assert.deepEqual(planPayouts(keepPlan(X, ''), ''), []);
});
test('요금: 할인 마지막 달까지 할인 요금, 그 뒤는 이후 요금(개통일을 고치면 따라감)', () => {
  const s = mk(X);
  assert.equal(keptEnd(s), '2027-07');
  assert.deepEqual([feeAt(s, '2027-07'), feeAt(s, '2027-08')], [110, 26400]);
  assert.equal(keptEnd({ ...s, activationDate: '2027-02-01' }), '2027-08');
  assert.equal(feeAt({ fee: 5000, activationDate: '2027-01-10' }, '2030-01'), 5000, '보통 가입은 전과 같음');
});
test('이동 시점: 혜택이 없어도 할인이 끝나는 달까지 쓰고, 오르기 전에 알림', () => {
  const s = mk({ ...X, perks: [] });
  const r = switchPlan(s, [], { today: '2027-02-01' });
  assert.deepEqual([r.ok, r.status, r.untilYm, r.feeUp], [true, 'later', '2027-07', { ym: '2027-08', fee: 26400 }]);
  assert.deepEqual(todoItems([line], [s], [], { today: '2027-02-01' }), []);
  assert.equal(todoItems([line], [s], [], { today: '2027-07-03' })[0].text, '27년 8월부터 요금 26,400원 — 그 전에 옮기기');
});
test('회선 형편: 쉬는 동안 언제든, 마지막 달에는 지금 옮길 때(그대로 두면 이후 요금)', () => {
  const s = mk({ ...X, perks: [] });
  const a = lineNow(line, [s], [], { threshold: 10000, today: '2027-02-01' });
  assert.deepEqual([a.state, a.gain, a.stay, a.feeUp.fee], ['free', -110, -110, 26400]);
  assert.equal(moreThanStay(15000, a), 15110);
  const b = lineNow(line, [s], [], { threshold: 10000, today: '2027-07-03' });
  assert.deepEqual([b.state, b.stay], ['now', -26400]);
  const c = lineNow(line, [s], [], { threshold: 10000, today: '2027-09-03' });
  assert.deepEqual([c.state, c.gain], ['now', -26400]);
});
test('회선 형편: 매달 네이버페이를 주는 요금제는 그것까지 셈', () => {
  const s = mk(X); const ps = pay(s);
  const a = lineNow(line, [s], ps, { threshold: 10000, today: '2027-02-01' });
  assert.deepEqual([a.state, a.gain, a.stay, a.lose], ['free', 4890, 4890, 30000]);
  assert.equal(lineNow(line, [s], ps, { threshold: 10000, today: '2027-07-03' }).state, 'next', '마지막 달 혜택을 받고');
});
test('0원 요금과 평생 요금제', () => {
  const z = mk({ ...X, fee: 0, perks: [] });
  assert.equal(lineNow(line, [z], [], { threshold: 10000, today: '2027-02-01' }).state, 'free');
  const life = mk({ ...X, months: null, after: null, perks: [] });
  const n = lineNow(line, [life], [], { threshold: 10000, today: '2028-02-01' });
  assert.deepEqual([n.state, n.gain, n.feeUp], ['free', -110, null]);
});
