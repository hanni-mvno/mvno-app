// 혜택 분류(12-19 하니 님 결정): 계산에 넣을 것(포함) / 조건을 채우면 넣을 것(조건부) / 넣지 않을 것(미포함).
// 규칙에 걸리지 않는 처음 보는 종류는 '분류 필요' — 숫자에서 빼고 하니 님께 한 번 묻는다(폰에서 고르면 다음부터 자동).
// 판독(Gemini·무료 규칙)이 붙인 종류(medium)·조건(condition)과 이름 글자로 가른다. 위에서부터 처음 맞는 규칙.

export const CLASS_LABEL = { include: '포함', conditional: '조건부', exclude: '미포함', unknown: '분류 필요' };

/** [규칙 id, 보여 줄 이름, 맞는지, 분류] — 순서가 중요(친구추천·휴대폰 조건이 종류보다 먼저) */
export const BENEFIT_RULES = [
  ['friend', '친구추천·피추천인 혜택', (b, n) => b.friend || b.condition === 'friend' || /친구\s*(추천|초대)|피추천|추천인/.test(n), 'exclude'],
  ['card', '제휴카드 할인', (b, n) => /제휴\s*카드|카드\s*(청구\s*)?할인/.test(n), 'exclude'],
  ['phone', '휴대폰 구매·교체·반납 조건', (b, n) => b.condition === 'phone' || /공시\s*지원금|유폰\s*캐시|쓰던\s*폰\s*반납/.test(n), 'exclude'],
  ['bundle', '결합 혜택', (b) => b.condition === 'bundle', 'conditional'],
  // 야쿠르트·윌 교환권은 포함. '프레딧 할인쿠폰 & 야쿠르트 교환쿠폰'처럼 묶인 줄은 금액이 할인쿠폰 몫이라 아래 할인쿠폰 규칙으로
  ['hy-exchange', '야쿠르트·윌 교환권', (b, n) => /야쿠르트|(^|[^가-힣])윌(\s|$|[^가-힣])/.test(n) && !/할인\s*쿠폰|프레딧/.test(n), 'include'],
  ['tosmi', '토스미·오픽미 할인쿠폰팩·응시권', (b, n) => /토스미|오픽미/.test(n), 'exclude'],
  // 이름에 토스미가 없어도 '할인쿠폰팩'은 물건 살 때 깎아 주는 쿠폰 묶음이라 돈으로 안 셈(01-02: 헬로 6691 '최대 15만원 할인쿠폰팩'이 첫 달 15만원으로 잡혔음)
  ['discount-pack', '할인쿠폰팩', (b, n) => /할인\s*쿠폰\s*팩/.test(n), 'exclude'],
  ['hmall', 'Hmall 적립금·할인쿠폰', (b, n) => /h\s*mall|hamll|현대\s*홈쇼핑\s*적립/i.test(n), 'exclude'],
  // 현물·요금할인·배송비는 조건이 붙어도 미포함(돈으로 안 들어옴). 쿠폰팩은 판독이 '쿠폰'으로 적어도 이름으로(토스미 할인쿠폰팩은 위에서 이미 뺌)
  ['in-kind', '데이터 등 현물', (b) => b.medium === '현물', 'exclude'],
  ['fee-discount', '요금할인·가입비 면제', (b) => b.medium === '요금할인', 'exclude'],
  ['delivery', '배송비 무료', (b, n) => /배송/.test(n) && ['기타', '현물'].includes(b.medium), 'exclude'],
  ['coupon-pack', '쿠폰팩(매월 택1)', (b, n) => b.medium === '쿠폰팩' || /쿠폰\s*팩/.test(n), 'include'],
  ['other-cond', '그 밖의 조건이 붙은 현금성 혜택', (b) => Boolean(b.condition) && b.condition !== 'none', 'conditional'],
  ['store-coupon', '가게 전용 할인쿠폰·할인권', (b, n) => /할인\s*(쿠폰|권)|프레딧/.test(n), 'exclude'],
  ['npay', '네이버페이·현금', (b) => ['네이버페이', '현금'].includes(b.medium), 'include'],
  ['giftcard', '범용 상품권', (b) => b.medium === '상품권', 'include'],
  ['mall-point', 'M마켓·라이프케어몰 포인트', (b, n) => b.medium === '포인트' && /m\s*마켓|라이프\s*케어/i.test(n), 'include'],
];

/** 같은 종류 묶음 키(금액·횟수 숫자를 지운 이름 + 종류 + 조건) — 폰에서 고른 분류를 다음부터 알아보는 데 씀 */
export function benefitKind(b) {
  const name = String(b?.name ?? '').replace(/\(.*?\)/g, ' ')
    .replace(/[\d,.]+\s*(만|천)?\s*(원|p|gb|개월|회|%|분|개|매|장)?/gi, ' ').replace(/[xX×*&+]/g, ' ').replace(/\s+/g, ' ').trim();
  return `${b?.medium ?? '?'}|${b?.condition ?? (b?.friend ? 'friend' : 'none')}|${name}`;
}

/**
 * @param {object} b 판독 혜택 한 줄
 * @param {Record<string,'include'|'conditional'|'exclude'>} [overrides] 폰에서 하니 님이 고른 분류(종류 키 → 분류)
 * @returns {{cls: 'include'|'conditional'|'exclude'|'unknown', rule: string|null, label: string, kind: string}}
 */
export function classifyBenefit(b, overrides = {}) {
  const kind = benefitKind(b);
  if (overrides?.[kind]) return { cls: overrides[kind], rule: 'mine', label: '내가 고른 분류', kind };
  const n = String(b?.name ?? '');
  for (const [rule, label, test, cls] of BENEFIT_RULES) if (test(b ?? {}, n)) return { cls, rule, label, kind };
  return { cls: 'unknown', rule: null, label: '처음 보는 종류', kind };
}
