// 혜택 '대상' 칸 해석 (설계 §4.4(a), v0.4).
// 한 줄 = 요금제명 / 공통 / 가격 조건 / 해석 불가.
// 결합 규칙: 요금제명·공통은 OR, 가격 조건끼리는 AND(구간), 두 묶음 사이는 OR.
import { clean, planKey, parseWon } from './text.mjs';

const ALL_RE = /^(공통|전체|전체\s*요금제|모든\s*요금제|전\s*요금제)$/;
const PRICE_RE = /^([\d,]+)\s*원\s*(이상|이하|초과|미만)$/;
const OPS = { 이상: 'gte', 초과: 'gt', 미만: 'lt', 이하: 'lte' };

/** 대상 한 줄 → 규칙 조각들. '5,000원 이상~10,000원 미만'처럼 한 줄 구간은 두 조각으로 나눈다. */
export function parseTargetLine(raw) {
  const t = clean(raw);
  if (!t) return [];
  if (ALL_RE.test(t)) return [{ raw, type: 'all' }];
  const parts = t.split(/\s*~\s*/);
  if (parts.length === 2 && parts.every((p) => PRICE_RE.test(p))) return parts.flatMap((p) => parseTargetLine(p).map((x) => ({ ...x, raw })));
  const m = t.match(PRICE_RE);
  if (m) {
    const amountWon = parseWon(m[1]);
    if (amountWon !== null) return [{ raw, type: 'price', op: OPS[m[2]], amountWon }];
  }
  if (/원\s*(이상|이하|초과|미만)/.test(t)) return [{ raw, type: 'unknown' }]; // 가격처럼 보이나 형식이 다름
  return [{ raw, type: 'plan', planKey: planKey(t) }];
}

/** 가격 조각들 → 구간 {min:{amount,inclusive}|null, max:{...}|null} 또는 오류 */
export function buildRange(priceParts) {
  const lows = priceParts.filter((p) => p.op === 'gte' || p.op === 'gt');
  const highs = priceParts.filter((p) => p.op === 'lt' || p.op === 'lte');
  const errors = [];
  if (lows.length > 1) errors.push('하한 가격 조건이 둘 이상');
  if (highs.length > 1) errors.push('상한 가격 조건이 둘 이상');
  if (errors.length) return { range: null, errors };
  const min = lows[0] ? { amount: lows[0].amountWon, inclusive: lows[0].op === 'gte' } : null;
  const max = highs[0] ? { amount: highs[0].amountWon, inclusive: highs[0].op === 'lte' } : null;
  if (min && max && (min.amount > max.amount || (min.amount === max.amount && !(min.inclusive && max.inclusive)))) {
    return { range: null, errors: ['비어 있는 가격 구간'] };
  }
  return { range: { min, max }, errors: [] };
}

/** 대상 칸 전체(여러 줄) → 대상 규칙 */
export function buildTargetRule(lines) {
  const parts = (Array.isArray(lines) ? lines : [lines]).flatMap(parseTargetLine);
  const plans = [...new Set(parts.filter((p) => p.type === 'plan').map((p) => p.planKey))];
  const all = parts.some((p) => p.type === 'all');
  const unknown = parts.filter((p) => p.type === 'unknown').map((p) => p.raw);
  const priceParts = parts.filter((p) => p.type === 'price');
  const { range, errors } = priceParts.length ? buildRange(priceParts) : { range: null, errors: [] };
  if (!parts.length) errors.push('대상 칸 비어 있음');
  return { parts, plans, all, price: range, unknown, valid: errors.length === 0 && unknown.length === 0, errors };
}

/** 금액이 구간 안인지. 구간 없으면 null(판정 대상 아님) */
export function priceInRange(range, priceWon) {
  if (!range) return null;
  if (priceWon === null || priceWon === undefined) return null;
  const { min, max } = range;
  if (min && (min.inclusive ? priceWon < min.amount : priceWon <= min.amount)) return false;
  if (max && (max.inclusive ? priceWon > max.amount : priceWon >= max.amount)) return false;
  return true;
}

/** 혜택 이름·종류 칸에 들어 있는 가격 표기 추출: '(5,000원 이상)', '· 5,000원 이상~10,000원 미만' */
export function priceHints(text) {
  const t = clean(text);
  const out = [];
  for (const m of t.matchAll(/([\d,]+\s*원\s*(?:이상|이하|초과|미만)(?:\s*~\s*[\d,]+\s*원\s*(?:이상|이하|초과|미만))?)/g)) {
    const r = buildTargetRule([m[1]]);
    if (r.price) out.push(r.price);
  }
  return out;
}

const sameBound = (a, b) => (a === null && b === null) || (a && b && a.amount === b.amount && a.inclusive === b.inclusive);
export const sameRange = (a, b) => !!a && !!b && sameBound(a.min, b.min) && sameBound(a.max, b.max);

/** 이름·종류의 가격 표기와 대상 규칙이 어긋나면 경고 목록 */
export function crossCheckHints(rule, ...texts) {
  const hints = texts.flatMap(priceHints);
  if (!hints.length) return [];
  if (!rule.price) return ['이름·종류에 가격 표기가 있으나 대상 칸에는 가격 조건 없음'];
  return hints.every((h) => sameRange(h, rule.price)) ? [] : ['이름·종류의 가격 표기와 대상 칸 가격 조건이 다름'];
}
