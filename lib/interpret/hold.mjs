// 유지 기간·월 평균 계산(F-4). 판독 결과(요금제·사은품)와 가입일로 '달마다 이득'을 펼치고,
// 하니 님 기준(12-03): 그달 이득(그달 받는 사은품 − 그달 요금)이 기준(기본 10,000원, 2027-01-02) 이상이면 계속 유지,
// 기준 밑으로 떨어지면 다른 행사로 갈아타는 게 낫다 → 추천 유지 기간 = '기준 대비 남는 돈'이 가장 큰 달까지.
//   남는 돈(K) = 누적 이득(K) − 기준 × 유지 개월(K)   (갈아타면 기준만큼 번다고 보는 비교)
//   달마다 이득이 줄어드는 보통 행사에서는 "그달 이득이 처음 기준 밑으로 떨어지기 직전 달"과 같다.
// 가입월 요금은 가입일 기준 일할(하니 님 12-03). 사은품은 '지급되는 달'에 셈(지급일에 회선이 있어야 받음).
// 셀 혜택은 하니 님 분류(benefit-class.mjs, 12-19): 포함만(조건부는 선택). 쌀먹식(월 평균 최대 개월)도 비교용으로 함께 낸다.
// 화면(DOM)을 모르는 순수 모듈 — tests/hold.test.mjs.

import { classifyBenefit, isAgePlan, SHOW_EXTRA, SSALMEOK_THRESHOLD } from './benefit-class.mjs';

export const HOLD_VERSION = 'hold-3';
const MAX_MONTHS = 36;

const ym = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
function addMonths(ymStr, n) {
  const [y, m] = ymStr.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return ym(Math.floor(t / 12), (t % 12) + 1);
}
const monthDiff = (a, b) => { const [ay, am] = a.split('-').map(Number); const [by, bm] = b.split('-').map(Number); return (by - ay) * 12 + (bm - am); };
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * 지급 시기 글자 → 가입월로부터 몇 달 뒤 첫 지급인지.
 * @returns {{offset: number|null, how: string}}
 */
export function payoutOffset(when, joinYm) {
  const t = String(when ?? '').replace(/\s+/g, ' ');
  let m = /M\s*\+\s*(\d{1,2})/i.exec(t);
  if (m) return { offset: Number(m[1]), how: `M+${m[1]}` };
  m = /(\d{2,4})\s*[년.]\s*(\d{1,2})\s*월/.exec(t);
  if (m && joinYm) {
    const y = m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
    const d = monthDiff(joinYm, ym(y, Number(m[2])));
    if (d >= 0 && d <= 24) return { offset: d, how: `${y}년 ${Number(m[2])}월 시작` };
  }
  if (/익월|다음\s*달|가입\s*후\s*1\s*개월|한\s*달\s*뒤/.test(t)) return { offset: 1, how: '다음 달부터' };
  if (/(\d)\s*개월\s*(?:후|뒤)/.test(t)) { const n = Number(/(\d)\s*개월\s*(?:후|뒤)/.exec(t)[1]); return { offset: n, how: `${n}개월 뒤부터` }; }
  if (/당월|가입\s*(?:당)?\s*월|개통\s*월|즉시|개통\s*후\s*\d+\s*일/.test(t)) return { offset: 0, how: '가입월' };
  return { offset: null, how: '' };
}

/**
 * 한 요금제의 달별 이득과 추천 유지 기간.
 * @param {{fee: number|null, benefits: object[], joinDate: string, threshold?: number, defaultOffset?: number}} p
 *   benefits: reading.mjs parseReadResponse 의 benefits 중 이 요금제에 해당하는 것
 */
export function holdPlan({ fee, benefits, joinDate, threshold = SSALMEOK_THRESHOLD, defaultOffset = 1, overrides = {}, withConditional = false }) {
  const warnings = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(joinDate ?? '')) throw new Error('가입일 형식이 아님');
  if (fee === null || fee === undefined) return { ok: false, reason: '월 요금을 모름', warnings };
  const [jy, jm, jd] = joinDate.split('-').map(Number);
  const joinYm = ym(jy, jm);
  const dim = daysIn(jy, jm);
  const frac0 = (dim - jd + 1) / dim;
  const pay = new Map(); // 달 번호 → 사은품 합
  // 하니 님 분류(12-19, benefit-class.mjs): '포함'만 셈. 조건부는 withConditional일 때만, 미포함·분류 필요는 빼고 따로 알림
  const classes = benefits.map((b) => ({ b, c: classifyBenefit(b, overrides) }));
  const used = classes.filter(({ c }) => c.cls === 'include' || (withConditional && c.cls === 'conditional')).map(({ b }) => b);
  const conditional = classes.filter(({ c }) => c.cls === 'conditional').map(({ b }) => b);
  const unknownKinds = classes.filter(({ c }) => c.cls === 'unknown').map(({ b, c }) => ({ name: b.name, kind: c.kind, total: b.total ?? null }));
  const review = []; // 검토 필요(사람이 봐야 하는 것)
  // 기타 혜택(금액 없음): 구독권·요구르트처럼 그 자체로 쓸 수 있는 '따로' 혜택은 이름만 보여 줌(2027-01-02)
  const extras = classes.filter(({ b, c }) => c.cls === 'conditional' && SHOW_EXTRA.includes(c.rule) && b.total == null && b.perMonth == null).map(({ b }) => ({ name: b.name, months: b.months ?? null, when: b.when ?? null }));
  // 같은 종류의 매월 지급이 2줄 이상 같은 달부터 겹치면(순서 표시 after 없음) 이어지는 지급을 따로 읽었을 수 있음 → 검토 필요(12-20 유모바일 12738: 2만×24·2만×12·첫 3개월 3만 → 한 달 7만으로 셈)
  {
    const monthly = used.filter((b) => !b.after && (b.months ?? 1) > 1 && (b.perMonth ?? 0) > 0);
    const byMedium = new Map();
    // 이벤트 코드 혜택과 친구초대 혜택은 원래 함께 받는 것이라 겹침으로 보지 않음(2027-01-02 KT M)
    const groupOf = (b) => `${b.medium}${b.friend || b.condition === 'friend' ? ' 친구초대' : ''}`;
    for (const b of monthly) byMedium.set(groupOf(b), [...(byMedium.get(groupOf(b)) ?? []), b]);
    for (const [m, list] of byMedium) {
      const starts = new Set(list.map((b) => payoutOffset(b.when, joinYm).offset ?? defaultOffset));
      if (list.length >= 2 && starts.size < list.length) review.push(`${m} 매월 지급 ${list.length}줄(${list.map((b) => b.name).join(' · ')})이 같은 달부터 겹쳐 셈 — 이어서 주는 지급이면 실제보다 크게 계산됨`);
    }
  }
  const startOf = new Map(); // 혜택 이름 → [시작 달, 횟수] — 'after'(앞 지급이 끝난 다음 달부터) 계산용
  for (const b of [...used].sort((x, y) => Number(Boolean(x.after)) - Number(Boolean(y.after)))) {
    // 금액으로 환산되지 않는 포함 혜택(야쿠르트·윌 교환권 등)은 월 이득에 넣지 않고 '기타 혜택'으로 따로(12-19 하니 님)
    if (b.perMonth == null && b.total == null) { if (!extras.some((x) => x.name === b.name)) extras.push({ name: b.name, months: b.months ?? null, when: b.when ?? null }); continue; }
    // 총액만 있고 1회 금액·횟수를 모르면 한 번에 받는지 나눠 받는지 알 수 없음 → 첫 달에 몰아 세면 월 평균이 부풀려짐(12-19 헬로 7711 +12만원).
    // 숫자에서 빼고 '검토 필요'로 알림(하니 님: 가끔 수기 검토 요청은 괜찮음)
    if (b.perMonth === null && (b.months === null || b.months === undefined)) { review.push(`${b.name}: 총액 ${b.total.toLocaleString('ko-KR')}원만 있고 몇 번에 나눠 주는지 모름 — 계산에서 뺌`); continue; }
    const times = b.months ?? 1;
    const each = b.perMonth ?? Math.round(b.total / times);
    let { offset } = payoutOffset(b.when, joinYm);
    const prev = b.after ? startOf.get(b.after) : null;
    if (prev) offset = prev[0] + prev[1]; // '3만원 × 3개월 + 2만원 × 21개월'의 뒤쪽: 앞 지급이 끝난 다음 달부터(12-19 유모바일 12711)
    else if (offset === null) { offset = defaultOffset; warnings.push(`${b.name}: 지급 시작 달을 모름 — ${defaultOffset}개월 뒤(다음 달)부터로 가정`); }
    startOf.set(b.name, [offset, times]);
    if (b.months === null) warnings.push(`${b.name}: 지급 횟수 모름 — 1회로 계산`);
    for (let i = 0; i < times && offset + i <= MAX_MONTHS; i++) pay.set(offset + i, (pay.get(offset + i) ?? 0) + each);
  }
  if (!pay.size) return { ok: false, reason: extras.length ? '금액으로 셀 사은품이 없음(기타 혜택만)' : '계산할 사은품이 없음', warnings, conditional, unknownKinds, review, extras };
  const last = Math.max(...pay.keys());
  const rows = [];
  let cum = 0;
  for (let k = 0; k <= last; k++) {
    const f = k === 0 ? Math.round(fee * frac0) : fee;
    const gift = pay.get(k) ?? 0;
    cum += gift - f;
    const held = Math.round((frac0 + k) * 100) / 100;
    rows.push({ k, ym: addMonths(joinYm, k), fee: f, gift, gain: gift - f, cum, held, avg: Math.round(cum / (frac0 + k)), surplus: Math.round(cum - threshold * (frac0 + k)) });
  }
  const firstPay = Math.min(...pay.keys());
  const cands = rows.filter((r) => r.k >= firstPay);
  const pick = (score) => cands.reduce((a, b) => (score(b) > score(a) ? b : a));
  const ss = pick((r) => r.avg);
  // 기준을 한 번도 못 넘는 요금제는 '덜 손해인 첫 달'이 뽑혀 2개월 −1만원처럼 엉뚱하게 보였음 → 월 평균이 가장 좋은 달로(2027-01-02)
  const over = pick((r) => r.surplus);
  const rec = over.surplus >= 0 ? over : ss;
  const out = (r) => ({ k: r.k, untilYm: r.ym, moveYm: addMonths(r.ym, 1), held: r.held, months: r.k + 1, cum: r.cum, avg: r.avg });
  return {
    ok: true, version: HOLD_VERSION, joinDate, threshold, frac0: Math.round(frac0 * 1000) / 1000, rows,
    recommend: { ...out(rec), meets: rec.avg >= threshold },
    ssalmukStyle: out(ss),
    warnings, conditional, unknownKinds, review, extras,
  };
}

/**
 * 판독 결과 전체 → 요금제별 계산 + 가장 좋은 요금제(추천 유지 기준 월 평균 최대).
 * @param {object} result reading.mjs parseReadResponse 결과
 */
export function holdAll(result, { joinDate, threshold = SSALMEOK_THRESHOLD, overrides = {}, withConditional = false } = {}) {
  const plans = result?.plans?.length ? result.plans : [{ name: '(요금제 구분 없음)', fee: null, feeNote: null }];
  // 키즈·시니어 요금제는 나이가 맞아야 가입할 수 있어 숨김(2027-01-02 하니 님). hidden = 숨긴 개수
  const shown = plans.filter((p) => !isAgePlan(p.name));
  const list = shown.map((p) => {
    const mine = (result?.benefits ?? []).filter((b) => b.plans === 'all' || !result.plans.length || b.plans.includes(p.name));
    const h = holdPlan({ fee: p.fee, benefits: mine, joinDate, threshold, overrides, withConditional });
    if (p.feeNote && /(\d+)\s*개월\s*(?:후|뒤|이후|부터)|이후|프로모션\s*종료/.test(p.feeNote)) h.warnings.push(`요금이 도중에 바뀔 수 있음: ${p.feeNote} — 계산은 처음 요금으로만`);
    return { name: p.name, fee: p.fee, ...h };
  });
  const ok = list.filter((x) => x.ok);
  const best = ok.length ? ok.reduce((a, b) => (b.recommend.avg > a.recommend.avg ? b : a)) : null;
  return { plans: list, best, hidden: plans.length - shown.length };
}
