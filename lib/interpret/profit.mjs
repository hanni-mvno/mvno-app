// 쌀먹 계산 숫자 해석 (F-1). 파서(lib/parse-ssalmuk.mjs)가 돌려준 summary(원문 문자열) → 숫자.
//   월 평균(쌀먹) = 순이익 ÷ 유지 개월(반올림) — 쌀먹이 화면에 보이는 '월별 순이익'과 같은 값(보관본 29건·175행 전부 일치).
//   월 평균(친구초대 제외) = (순이익 − 친구초대·추천 혜택 합계) ÷ 유지 개월. 변동 혜택 판별은 variable.mjs(detectVariable)를 쓴다.
// 우리가 쌀먹 계산을 흉내 내지 않는다: 쌀먹이 낸 순이익·유지 개월에서 '친구초대 줄'만 빼므로, 쌀먹과 다른 값이 나올 구멍이 작다.
// 줄 합계가 쌀먹 '총사은품'과 다르면 값은 그대로 두되 warnings로 알린다.
import { clean, planKey } from './text.mjs';
import { parseKind } from './amount.mjs';
import { detectVariable } from './variable.mjs';

/** '공통|요금제 이름 30,000원 x 6개월' (쌀먹 사은품 줄) */
export const GIFT_LINE_RE = /^(공통|요금제)\s+(.+?)\s+([\d,]+)\s*원\s*[x×]\s*(\d+)\s*개월$/;

/** 이름에 네이버페이가 드러나는지. 'Npay'·'N페이' 표기도 포함, 'KT PAY쿠폰' 같은 다른 PAY는 제외 */
export const isNaverPay = (name) => /네이버\s*(페이|pay)|(?<![A-Za-z])n\s*(pay|페이)/i.test(clean(name));

/**
 * 사은품 줄 이름 → 혜택 표(catalog)의 종류 칸 첫 항목. 같은 이름이 둘 이상이고 종류가 서로 다르면 null.
 * 줄 이름은 혜택 표의 이름과 같다(예: '타임딜 프로모션코드 사은품 #3' → 네이버페이). 이름만으로는 지급수단을 모르는 경우가 많다.
 */
export function mediumOfLine(name, benefits = []) {
  const key = planKey(name);
  const media = new Set(benefits.filter((b) => planKey(b.name) === key).map((b) => parseKind(b.kind).medium ?? ''));
  return media.size === 1 ? [...media][0] || null : null;
}

/** '+91,500원 · 쌀먹' / '-13,500' / '18,500' → 정수, 못 읽으면 null */
export function parseSigned(raw) {
  const m = clean(raw).match(/^([+\-−])?\s*([\d,]+)/);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ''));
  if (!Number.isSafeInteger(n)) return null;
  return m[1] === '-' || m[1] === '−' ? -n : n;
}

/** '11개월' / '11' → 11 */
export function parseHold(raw) {
  const m = clean(raw).match(/^(\d+)\s*(?:개월)?$/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * 사은품 줄 목록 → 항목. 줄 하나의 합계 = 1회 금액 × 개월(쌀먹이 '(1회) … x 2개월'을 두 번 세는 방식과 같음).
 * @param {string[]|null} lines
 * @param {{name: string, kind: string}[]} [benefits] 혜택 표(지급수단 확인용)
 */
export function readGiftLines(lines, benefits = []) {
  const items = [];
  const unparsed = [];
  for (const raw of lines ?? []) {
    const m = clean(raw).match(GIFT_LINE_RE);
    if (!m) { unparsed.push(clean(raw)); continue; }
    const amount = Number(m[3].replace(/,/g, ''));
    const months = Number(m[4]);
    const medium = mediumOfLine(m[2], benefits);
    items.push({ scope: m[1], name: m[2], amount, months, total: amount * months, variable: detectVariable(m[2]), medium, naverPay: medium === '네이버페이' || isNaverPay(m[2]) });
  }
  const sum = items.reduce((a, i) => a + i.total, 0);
  const friend = items.filter((i) => i.variable).reduce((a, i) => a + i.total, 0);
  // 친구초대 혜택은 계산에서 빼므로 네이버페이 합계에서도 뺀다
  const naverPay = items.filter((i) => i.naverPay && !i.variable).reduce((a, i) => a + i.total, 0);
  // 읽지 못한 줄이 친구초대 글자를 담고 있으면 금액을 모르므로 제외 계산을 하지 않는다
  const friendUnknown = unparsed.some((l) => detectVariable(l));
  return { items, unparsed, sum, friend, naverPay, friendUnknown };
}

// 쌀먹은 0.5를 짝수 쪽으로 반올림(2357.5→2358, 262.5→262, 19356.5→19356 — 12-09 KT M 1764에서 1원 차이로 수집 전 점검 실패)
const roundHalfEven = (x) => { const f = Math.floor(x); const d = x - f; if (Math.abs(d - 0.5) > 1e-9) return Math.round(x); return f % 2 === 0 ? f : f + 1; };
const avg = (profit, hold) => (profit === null || !hold ? null : roundHalfEven(profit / hold));

/**
 * @param {object|null} summary parseEventPage().summary (record.summary)
 * @param {{name: string, kind: string}[]} [benefits] record.benefits
 * @returns {{ok: boolean, reason?: string, rows: object[], best: object|null, warnings: string[]}}
 */
export function interpretSummary(summary, benefits = []) {
  if (!summary || !Array.isArray(summary.rows) || !summary.rows.length) return { ok: false, reason: '쌀먹 계산 숫자 없음', rows: [], best: null, warnings: [] };
  const rows = summary.rows.map((r, index) => {
    const hold = parseHold(r.holdRaw);
    const profit = parseSigned(r.profitRaw);
    const gifts = r.giftLines ? readGiftLines(r.giftLines, benefits) : null;
    const canExclude = gifts && !gifts.friendUnknown;
    return {
      index, name: r.name, best: Boolean(r.best),
      fee: parseSigned(r.feeRaw), hold, feeTotal: parseSigned(r.feeTotalRaw), giftTotal: parseSigned(r.giftTotalRaw), profit,
      monthlyFull: avg(profit, hold),
      friend: canExclude ? gifts.friend : null,
      naverPay: gifts ? gifts.naverPay : null,
      monthly: canExclude ? avg(profit === null ? null : profit - gifts.friend, hold) : null,
      gifts,
    };
  });
  const best = rows.find((r) => r.best) ?? null;
  const warnings = [];
  if (!best) return { ok: true, rows, best: null, warnings: ['1위 요금제 행을 찾지 못함'] };

  // 쌀먹이 요약 칸에 보이는 월별 순이익이 있으면 그 값을 기준으로 삼고, 우리 나눗셈과 다르면 알린다
  const shown = parseSigned(summary.monthlyRaw);
  if (shown !== null && best.monthlyFull !== null && shown !== best.monthlyFull) {
    warnings.push(`쌀먹 표시 월 평균(${shown.toLocaleString('ko-KR')})과 순이익÷유지(${best.monthlyFull.toLocaleString('ko-KR')})가 다름 — 쌀먹 표시값을 씀`);
  }
  if (shown !== null) best.monthlyFull = shown;
  const holdShown = parseHold(summary.holdRaw);
  const profitShown = parseSigned(summary.profitRaw);
  if (holdShown !== null && best.hold !== null && holdShown !== best.hold) {
    // 12-11 우리WON EVT0015406: 표(요금제별 요약)는 순이익 최대 개월(24개월), 요약 카드는 월별 순이익 최대 개월(5개월)을 보여 줌.
    // 월 평균·사은품 줄은 요약 카드 것이므로 1위 행을 요약 카드 개월로 맞춰 섞이지 않게 한다(예전: '24개월 · 월 15,035'처럼 섞여 보임).
    warnings.push(`쌀먹 표의 유지(${best.hold}개월, 순이익 최대)와 요약 카드의 유지(${holdShown}개월, 월 평균 최대)가 다름 — 요약 카드 기준으로 표시`);
    best.tableHold = best.hold;
    best.tableProfit = best.profit;
    best.hold = holdShown;
    if (profitShown !== null) best.profit = profitShown;
    const ft = parseSigned(summary.feeTotalRaw);
    if (ft !== null) best.feeTotal = Math.abs(ft);
    const gt = parseSigned(summary.giftTotalRaw);
    if (gt !== null) best.giftTotal = gt;
    best.monthly = best.gifts && !best.gifts.friendUnknown ? avg(best.profit === null ? null : best.profit - best.gifts.friend, best.hold) : null;
  } else if (profitShown !== null && best.profit !== null && profitShown !== best.profit) warnings.push(`표의 순이익(${best.profit.toLocaleString('ko-KR')})과 요약의 순이익(${profitShown.toLocaleString('ko-KR')})이 다름`);
  if (best.gifts) {
    if (best.gifts.unparsed.length) warnings.push(`읽지 못한 사은품 줄 ${best.gifts.unparsed.length}개`);
    if (best.giftTotal !== null && best.gifts.sum !== best.giftTotal) {
      warnings.push(`사은품 줄 합계(${best.gifts.sum.toLocaleString('ko-KR')})가 총사은품(${best.giftTotal.toLocaleString('ko-KR')})과 ${Math.abs(best.giftTotal - best.gifts.sum).toLocaleString('ko-KR')}원 다름 — 쌀먹이 줄로 보여 주지 않는 항목이 있음`);
    }
    if (best.gifts.friendUnknown) warnings.push('친구초대로 보이는 줄의 금액을 읽지 못해 제외 계산을 못 함');
  } else warnings.push('1위 요금제 사은품 줄이 없어 친구초대 제외 계산을 못 함');
  return { ok: true, rows, best, warnings };
}

/** 목록(index.json)에 넣을 작은 요약(행사 기록 → 1위 요금제 숫자). 없으면 null */
export function indexSummary(record) {
  const r = interpretSummary(record?.summary, record?.benefits ?? []);
  if (!r.ok || !r.best) return null;
  const b = r.best;
  return { plan: b.name, hold: b.hold, profit: b.profit, monthlyFull: b.monthlyFull, monthly: b.monthly, friend: b.friend, naverPay: b.naverPay, warn: r.warnings.length };
}
