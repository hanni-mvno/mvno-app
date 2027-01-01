// 혜택 분류 — 2027-01-02 하니 님이 진행 중인 행사의 혜택 22종을 하나씩 고른 표.
//   넣기(include): 월 이득에 더함 — 네이버페이·현금·상품권과, 그것으로 바꿀 수 있는 것(통신사 마켓 포인트·쿠폰팩·네이버페이 쿠폰·쿠팡캐시)
//   따로(conditional): 월 이득에 더하지 않고 옆에 보여 줌 — 정해진 곳에서 바로 쓰는 것, 그 자체로 쓸 수 있는 것(구독권·요구르트·데이터)
//   빼기(exclude): 계산하지 않음 — 얼마 이상 사야 쓰는 쿠폰·00% 할인권, 휴대폰 구매·반납, 인터넷 결합, 후기
// 행사마다 혜택을 하나씩 켜고 끌 수 있음(b.pick — 고른 것이 가장 먼저).
// 규칙에 걸리지 않는 처음 보는 종류는 '분류 필요' — 숫자에서 빼고 하니 님께 한 번 묻는다(폰에서 고르면 다음부터 자동).

export const CLASS_LABEL = { include: '넣기', conditional: '따로', exclude: '빼기', unknown: '분류 필요' };

const CASH = ['네이버페이', '현금', '상품권'];
/** [규칙 id, 보여 줄 이름, 맞는지, 분류] — 순서가 중요 */
export const BENEFIT_RULES = [
  ['expired', '기간이 지난 혜택', (b) => Boolean(b.expired), 'exclude'],
  // ── 빼기: 더 사거나 바꿔야 받는 것 ──
  ['phone', '휴대폰·워치 구매·반납 조건', (b, n) => b.condition === 'phone' || /공시\s*지원금|유폰\s*캐시|쓰던\s*폰|폰\s*반납/.test(n), 'exclude'],
  ['after-review', '이용후기를 써야 받는 혜택', (b, n) => /후기/.test(n), 'exclude'],
  ['card', '제휴카드 할인', (b, n) => /제휴\s*카드|카드\s*(청구\s*)?할인/.test(n), 'conditional'],
  ['internet', '인터넷 가입·결합 혜택', (b) => b.condition === 'bundle' && b.medium !== '현물', 'exclude'],
  // ── 정해진 곳에서 바로 쓰는 것(할인 규칙보다 먼저: '교통비 20% 환급') ──
  ['traffic', '교통비(티머니·K-패스)', (b, n) => /티머니|K\s*-?\s*패스|교통비/i.test(n), 'conditional'],
  // ── 빼기: 얼마 이상 사야 쓰는 것, 00% 할인권 ──
  ['discount-pack', '할인쿠폰팩·응시권', (b, n) => /토스미|오픽미|할인\s*쿠폰\s*팩/.test(n), 'exclude'],
  ['store-coupon', '얼마 이상 사야 쓰는 쿠폰·할인권', (b, n) => b.medium !== '요금할인' && /할인\s*(쿠폰|권)|프레딧|\d+\s*%\s*(?:할인|적립)|이상\s*(?:구매|살|결제)/.test(n), 'exclude'],
  ['bunjang', '번개포인트(번개장터 전용)', (b, n) => /번개\s*포인트/.test(n), 'exclude'],
  // ── 넣기: 네이버페이 등으로 바꿀 수 있는 것 ──
  ['coupon-pack', '쿠폰팩(매월 택1, 네이버페이 가능)', (b, n) => b.medium === '쿠폰팩' || /쿠폰\s*팩/.test(n), 'include'],
  ['mall-point', '통신사 마켓 포인트(네이버페이로 교환)', (b, n) => b.medium === '포인트' && /m\s*마켓|라이프\s*케어/i.test(n), 'include'],
  ['pay-coupon', '네이버페이 쿠폰·쿠팡캐시', (b, n) => ['쿠폰', '포인트'].includes(b.medium) && (b.condition ?? 'none') === 'none' && /PAY\s*쿠폰|네이버\s*페이|N\s*페이|N\s*pay|쿠팡/i.test(n), 'include'],
  // ── 따로: 그 가게에서 바로 쓰는 것 ──
  ['hmall', '현대홈쇼핑 적립금', (b, n) => /h\s*mall|hamll|현대\s*홈쇼핑\s*적립/i.test(n), 'conditional'],
  ['emart24', '이마트24 쿠폰', (b, n) => b.medium !== '네이버페이' && /이마트\s*24/.test(n), 'conditional'],
  ['store-point', '올리브영·다이소·엘포인트 적립', (b, n) => !CASH.includes(b.medium) && /올리브영|다이소|엘\s*포인트|L\.?\s*POINT/i.test(n), 'conditional'],
  // ── 따로: 그 자체로 쓸 수 있는 것 ──
  ['hy-exchange', '요구르트 교환권(야쿠르트·윌·XO)', (b, n) => /야쿠르트|(^|[^가-힣])윌(\s|$|[^가-힣])|XO/.test(n), 'conditional'],
  ['subscription', '구독 무료 이용', (b, n) => !CASH.includes(b.medium) && /구독|밀리|\bsam\b|웨이브|지니|멜론|FLO|모아진|스트리밍|이용권|듣기/i.test(n), 'conditional'],
  ['data', '데이터 추가', (b, n) => !CASH.includes(b.medium) && /데이터|\d+\s*GB/i.test(n), 'conditional'],
  ['free-sim', '유심·eSIM·배송비 무료, 요금할인', (b, n) => b.medium === '요금할인' || (!CASH.includes(b.medium) && /배송|유심.*무[상료]|eSIM.*면제/i.test(n)), 'conditional'],
  ['in-kind', '그 밖의 현물', (b) => b.medium === '현물', 'conditional'],
  // ── 나머지 ──
  ['friend', '친구추천으로 가입한 사람 혜택', (b, n) => (b.friend || b.condition === 'friend' || /친구\s*(추천|초대)|피추천/.test(n)) && CASH.includes(b.medium), 'include'],
  ['other-cond', '부가서비스 가입 등 별도 조건', (b) => Boolean(b.condition) && b.condition !== 'none', 'conditional'],
  ['npay', '네이버페이·현금', (b) => ['네이버페이', '현금'].includes(b.medium), 'include'],
  ['giftcard', '범용 상품권', (b) => b.medium === '상품권', 'include'],
];
/** 금액이 없어도 목록에 '+ 이름'으로 보여 줄 만한 것(데이터·배송비는 너무 흔해 뺌) */
export const SHOW_EXTRA = ['hy-exchange', 'subscription'];

/** 나이가 정해진 요금제(만 4~12세 키즈·만 65세 이상 시니어) — 하니 님: 빼기(목록에서 숨김) */
export const AGE_PLAN = /키즈|시니어|주니어|실버|어린이|효도/;
export const isAgePlan = (name) => AGE_PLAN.test(String(name ?? ''));

/** 한 행사 안에서 혜택 한 줄을 가리키는 글(켜고 끈 것 저장용) */
export const benefitId = (b) => `${b.name}|${b.medium}|${b.perMonth ?? b.total ?? ''}`;
/** 행사별로 켜고 끈 것({혜택 글: true|false})을 판독 결과에 붙인 사본 */
export function withPicks(result, picks) {
  if (!result?.benefits || !picks || !Object.keys(picks).length) return result;
  return { ...result, benefits: result.benefits.map((b) => { const v = picks[benefitId(b)]; return v === true || v === false ? { ...b, pick: v } : b; }) };
}

/** 쌀먹 기준: 돈처럼 쓰는 혜택만 세어 한 달 이득이 이 금액 이상(2027-01-02 하니 님) */
export const SSALMEOK_THRESHOLD = 10000;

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
  if (b?.pick === true || b?.pick === false) return { cls: b.pick ? 'include' : 'exclude', rule: 'pick', label: b.pick ? '내가 켬' : '내가 끔', kind };
  if (overrides?.[kind]) return { cls: overrides[kind], rule: 'mine', label: '내가 고른 분류', kind };
  const n = String(b?.name ?? '');
  for (const [rule, label, test, cls] of BENEFIT_RULES) if (test(b ?? {}, n)) return { cls, rule, label, kind };
  return { cls: 'unknown', rule: null, label: '처음 보는 종류', kind };
}
