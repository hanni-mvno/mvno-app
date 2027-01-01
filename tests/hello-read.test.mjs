import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePeriod, feeTest, readHello, fillCommon } from '../lib/interpret/hello-read.mjs';
import { holdAll } from '../lib/interpret/hold.mjs';

const today = '2027-01-02';
const PLANS = [
  { code: 'A', name: '현대홈쇼핑 유심 7GB', fee: 20100, step: null, gifts: [] },
  { code: 'B', name: '슬림 유심 500MB 50분', fee: 1900, step: null, gifts: [] },
  { code: 'C', name: '[혜택형] DATA 걱정없는 유심 일5GB', fee: 38990, step: null, gifts: [] },
];
const CODE = (period) => ({ heading: '프로모션 코드 [셀프개통] 입력 사은품 안내', lines: [
  '1. 사은품', '①15,900원 이상 요금제 가입 시 : 네이버페이 12만원(2만원*6개월 증정)', '2. 대상자', `① ${period} 기간 내 15,900원 이상 요금제로 개통`,
  '*아래 [혜택형] 요금제 1종은 지급에서 제외됩니다.', '[혜택형] DATA 걱정없는 유심 일5GB', '② 가입 시 가입신청서 내 프로모션 코드 ´셀프개통´ 입력', '③ 가입 후 셀프개통 진행',
  '- 지급시기', '27년 2월 23일 이후 매월 23일 발송'] });
const FRIEND = { heading: '친구추천 유심/휴대폰기기 추천 사은품 안내', lines: [
  '-피추천인 사은품 대상 기간: 26년 12월 11일 ~ 27년 1월 4일 내 친구추천 링크를 통해 유심 요금제를 개통한 고객님', '[유심] 신세계상품권 1만원 (추천 1명당 1만원)',
  '3. 피추천인 사은품 지급 안내', '<5,000원 이상 요금제로 친추 가입 시>', '① 네이버페이 9만원 또는 ② CU 상품권 9만원 (택1)', '※ 1.5만원*6개월', '- 지급시점', '27년2월 부터 매월 23일',
  '<5,000원 미만 요금제로 친추 가입 시>', '① 네이버페이 1.2만원 또는 ② CU 상품권 1.2만원 (택1)', '※ 2천원씩 6개월간 지급', '- 지급시점', '27년 2월 부터 매월 23일',
  '*아래 유심 요금제 1종은 지급대상에서 제외됩니다.', '[혜택형] DATA 걱정없는 유심 일5GB'] };
const HS = { heading: '현대홈쇼핑 요금제 가입 시 5만원 추가증정 안내사항', lines: [
  '1. 혜택 : 네이버페이 5만원 (일시 증정)', '2. 이벤트 기간 및 대상자 : 12/11 ~ 27/1/4 내 아래 대상요금제로 개통한 고객', '- 현대홈쇼핑 유심 7GB', '4. 혜택 발송 : ´27년 3월 23일경 (일시증정)'] };
const PHONE = { heading: '휴대폰 교체 지원금 쿠폰 안내', lines: ['1. 사은품 : 휴대폰 지원금 쿠폰 10만원 (네이버페이)', '2. 기간 : 12/1 ~ 12/31'] };
const ev = (sections, codes = ['A', 'B', 'C']) => ({ title: '행사', start: '2026-12-11', end: '2027-01-04', sections, cards: codes.map((code) => ({ code })) });

test('헬로 날짜·요금 조건 읽기', () => {
  assert.deepEqual(parsePeriod('12/11 ~ 27/1/4 내', '2026-12-11'), { from: '2026-12-11', to: '2027-01-04' });
  assert.deepEqual(parsePeriod('26년 10월 16일 ~ 10월 31일', '2026-10-16'), { from: '2026-10-16', to: '2026-10-31' });
  assert.equal(parsePeriod('기간 없음', today), null);
  const f = feeTest('15,900원 미만, 28,820원 이상 요금제');
  assert.deepEqual([1900, 20000, 28820].map(f), [true, false, true]);
});

test('헬로 혜택 나눠 읽기: 금액·횟수·대상 요금제·조건, 기간 지난 혜택은 빠짐', () => {
  const r = readHello(ev([HS, CODE('12/11 ~ 27년 1/4'), FRIEND, PHONE]), { plans: PLANS, today });
  assert.equal(r.status, 'accept');
  const by = (re) => r.read.benefits.filter((b) => re.test(b.name));
  const code = by(/^프로모션 코드/)[0];
  assert.deepEqual([code.perMonth, code.months, code.total, code.plans, code.need], [20000, 6, 120000, ['현대홈쇼핑 유심 7GB'], ['code', 'selfopen']]);
  assert.deepEqual(by(/^친구추천/).map((b) => [b.total, b.plans]), [[90000, ['현대홈쇼핑 유심 7GB']], [12000, ['슬림 유심 500MB 50분']]]);
  assert.deepEqual([by(/추가/)[0].perMonth, by(/추가/)[0].months], [50000, 1]);
  assert.equal(by(/휴대폰/)[0].expired, true);
  const best = holdAll(r.read, { joinDate: today }).best;
  assert.deepEqual([best.name, best.recommend.avg, best.recommend.cum, best.recommend.meets], ['현대홈쇼핑 유심 7GB', 17215, 119948, true]);
});

test('헬로: 모르는 구역에 금액이 있으면 알리고, 카드가 없으면 넘김', () => {
  const r = readHello(ev([{ heading: '깜짝 추첨', lines: ['네이버페이 3만원'] }]), { plans: PLANS, today });
  assert.ok(r.warnings.some((w) => /처음 보는 혜택 구역: '깜짝 추첨'/.test(w)));
  assert.equal(readHello(ev([HS], []), { plans: PLANS, today }).status, 'defer');
});

test('헬로 공통 혜택: 지난달 글이 남은 행사는 지금 글이 있는 다른 행사 것으로 바꾸고 출처를 적음', () => {
  const a = ev([CODE('12/11 ~ 27년 1/4')]); const b = ev([CODE('11/1 ~ 11/30')]);
  const m = new Map([['586', { ex: a, res: readHello(a, { plans: PLANS, today }) }], ['2193', { ex: b, res: readHello(b, { plans: PLANS, today }) }]]);
  assert.equal(m.get('2193').res.read.benefits[0].expired, true);
  fillCommon(m, { plans: PLANS, today });
  const got = m.get('2193').res.read.benefits.filter((x) => x.need.includes('code'));
  assert.deepEqual(got.map((x) => [x.from, Boolean(x.expired), x.total]), [['586', false, 120000]]);
});
