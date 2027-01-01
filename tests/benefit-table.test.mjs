// 하니 님이 진행 중 행사의 혜택 22종을 하나씩 고른 표(2027-01-02) — 이 표가 바뀌면 여쭙고 고친다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyBenefit, CLASS_LABEL, withPicks, benefitId, isAgePlan } from '../lib/interpret/benefit-class.mjs';
import { holdAll } from '../lib/interpret/hold.mjs';
import { payoutsFromRead } from '../lib/lines.mjs';

const T = [
  // 넣기
  ['프로모션 코드 [셀프개통] 네이버페이 12만원', '네이버페이', 'none', '넣기'],
  ['친구추천 가입 네이버페이 9만원 또는 CU 상품권 9만원 (택1)', '네이버페이', 'friend', '넣기'],
  ['쿠폰팩 매월 택1(네이버페이/신세계이마트/배달의민족/올리브영/CU)', '쿠폰팩', 'none', '넣기'],
  ['이벤트코드 [쯔양] M마켓 포인트 25,000원×8', '포인트', 'none', '넣기'],
  ['친구초대 ID M마켓 포인트 5,000원×6', '포인트', 'friend', '넣기'],
  ['요금제 혜택: PAY쿠폰 5000P', '쿠폰', 'none', '넣기'],
  ['요금제 혜택: 쿠팡캐시 5000원', '쿠폰', 'none', '넣기'],
  ['쿠팡 매월 5천 포인트 적립', '쿠폰', 'none', '넣기'],
  // 따로
  ['올리브영 매월 5천 포인트 증정', '쿠폰', 'none', '따로'],
  ['엘포인트 매월 2천 포인트 적립', '포인트', 'none', '따로'],
  ['이마트24 5,000원 X 24개월', '쿠폰', 'none', '따로'],
  ['모바일티머니 적립 쿠폰', '쿠폰', 'none', '따로'],
  ['매월 이즐 K-패스 교통비 20% 환급 쿠폰', '쿠폰', 'other', '따로'],
  ['Hmall 적립금 : 5,000원', '포인트', 'none', '따로'],
  ['추가보상(N페이 3만원)', '네이버페이', 'other', '따로'],
  ['요금제 혜택: 밀리의 서재 FREE', '현물', 'none', '따로'],
  ['교보문고 sam 무제한 구독권(9,900원 상당)', '현물', 'none', '따로'],
  ['hy 야쿠르트 무료 교환쿠폰(윌, XO)', '쿠폰', 'none', '따로'],
  ['데이터 매월 10GB 추가', '현물', 'none', '따로'],
  ['아무나 SOLO 결합 5GB', '현물', 'bundle', '따로'],
  ['일반유심 무상 제공 및 무료 배송', '현물', 'none', '따로'],
  ['제휴카드 청구할인', '요금할인', 'bundle', '따로'],
  // 빼기
  ['hmall 할인쿠폰 : 5,000원(5만원 이상 구매시, 일부상품 제외)', '쿠폰', 'none', '빼기'],
  ['교보문고 e교환권(1만원 이상 살 때)', '쿠폰', 'none', '빼기'],
  ['요금제 혜택: CU 20%할인', '현물', 'none', '빼기'],
  ['hy 프레딧 할인쿠폰', '쿠폰', 'none', '빼기'],
  ['번개포인트 5,000P', '쿠폰', 'none', '빼기'],
  ['신세계 상품권 15만원 (1만원 X 15개월)', '상품권', 'phone', '빼기'],
  ['쓰던 폰 반납 시 N페이 10만원 추가 보상', '네이버페이', 'other', '빼기'],
  ['신세계 모바일 상품권 12만원', '상품권', 'bundle', '빼기'],
  ['KT인터넷 초대 M마켓P', '포인트', 'bundle', '빼기'],
  ['이용후기 작성 네이버페이 5천원', '네이버페이', 'none', '빼기'],
  // 처음 보는 것
  ['50캔디(5,000원 상당) 쿠폰', '쿠폰', 'none', '분류 필요'],
];
test('혜택 22종 표: 넣기·따로·빼기', () => {
  for (const [name, medium, condition, want] of T) assert.equal(CLASS_LABEL[classifyBenefit({ name, medium, condition, friend: condition === 'friend' }).cls], want, name);
});

const B = (name, medium, perMonth, months, extra = {}) => ({ name, medium, perMonth, months, total: perMonth === null ? null : perMonth * months, plans: 'all', condition: 'none', friend: false, when: 'M+1', ...extra });
const R = { plans: [{ name: '유심 7GB', fee: 5000 }], benefits: [B('네이버페이 2만원', '네이버페이', 20000, 6), B('이마트24 5,000원', '쿠폰', 5000, 6), B('밀리의 서재 정기구독 0원', '현물', null, null)] };

test('따로: 이득에는 안 더하고, 켜면 더해지고, 넣기를 끄면 빠짐', () => {
  const base = holdAll(R, { joinDate: '2027-01-02' }).best;
  const [npay, emart] = R.benefits;
  const on = holdAll(withPicks(R, { [benefitId(emart)]: true }), { joinDate: '2027-01-02' }).best;
  assert.equal(on.recommend.cum - base.recommend.cum, 30000);
  assert.deepEqual(base.extras.map((x) => x.name), ['밀리의 서재 정기구독 0원']);
  assert.equal(holdAll(withPicks(R, { [benefitId(npay)]: false }), { joinDate: '2027-01-02' }).best, null);
  assert.equal(R.benefits[1].pick, undefined, '원본은 그대로');
});

test('키즈·시니어 요금제는 숨김, 회선 기록에는 넣기와 켠 것만', () => {
  assert.ok(isAgePlan('키즈 안심 2GB+') && isAgePlan('시니어 안심 7GB+') && !isAgePlan('모두다 맘껏 7GB+'));
  const h = holdAll({ ...R, plans: [...R.plans, { name: '키즈 안심 2GB+', fee: 0 }] }, { joinDate: '2027-01-02' });
  assert.deepEqual([h.best.name, h.hidden, h.plans.length], ['유심 7GB', 1, 1]);
  assert.deepEqual([...new Set(payoutsFromRead(R, '유심 7GB', '2027-01-02').map((p) => p.label))], ['네이버페이 2만원']);
  const on = withPicks(R, { [benefitId(R.benefits[1])]: true });
  assert.deepEqual([...new Set(payoutsFromRead(on, '유심 7GB', '2027-01-02').map((p) => p.label))], ['네이버페이 2만원', '이마트24 5,000원']);
});
