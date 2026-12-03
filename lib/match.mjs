// 요금제 → 혜택 판정 (설계 §4.5). 결과는 '제안'이며 저장 전 하니 님이 체크박스로 확정한다.
// 판정 순서: 대상 규칙 각 묶음을 판정 → 적용이 하나라도 있으면 적용 > 판단 불가 > 미적용.
import { planKey, planBaseKey, clean } from './interpret/text.mjs';
import { priceInRange } from './interpret/target.mjs';
import { interpretBenefit } from './interpret/benefit.mjs';

export const PRICE_LABEL = '가격 기준 판정 · 비교 금액: 쌀먹 표시 요금 · 공식 미확인';
const ORDER = { 적용: 0, '판단 불가': 1, 미적용: 2 };

/**
 * 혜택 하나 판정.
 * @param {{name: string, priceWon: number|null}} plan 행사 표의 요금제(선택한 것)
 * @param {ReturnType<typeof interpretBenefit>} ib 해석된 혜택
 * @param {Set<string>} eventPlanKeys 같은 행사 요금제 표의 키 전체
 */
export function judgeBenefit(plan, ib, eventPlanKeys) {
  const rule = ib.target;
  const key = planKey(plan.name);
  const votes = []; // [결과, 근거]

  if (rule.all) votes.push(['적용', '공통']);
  if (rule.plans.length) {
    if (rule.plans.includes(key)) votes.push(['적용', '요금제명']);
    else if (rule.plans.every((k) => eventPlanKeys.has(k))) votes.push(['미적용', '다른 요금제 대상']);
    else votes.push(['판단 불가', '요금제 표에 없는 대상 이름']);
  }
  if (rule.price) {
    const inRange = priceInRange(rule.price, plan.priceWon);
    if (inRange === null) votes.push(['판단 불가', '선택 요금제의 표시 요금 미상']);
    else votes.push([inRange ? '적용' : '미적용', inRange ? '가격 기준' : '가격 구간 밖']);
  }
  if (rule.unknown.length) votes.push(['판단 불가', `해석 불가 대상: ${rule.unknown.join(', ')}`]);
  if (rule.errors.length) votes.push(['판단 불가', rule.errors.join(', ')]);

  // 이름·종류의 가격 표기와 대상이 어긋나면 가격 기준 적용을 믿지 않는다(설계 §4.4(a) 교차 점검)
  const hintClash = ib.warnings.filter((w) => /가격 표기/.test(w));
  let [result, basis] = votes.sort((a, b) => ORDER[a[0]] - ORDER[b[0]])[0] ?? ['판단 불가', '대상 정보 없음'];
  if (hintClash.length && basis === '가격 기준') [result, basis] = ['판단 불가', hintClash.join(', ')];

  const variable = ib.variable;
  // 기본 체크(D-A1): 적용은 체크(가격 기준 포함, 라벨 표시). 판단 불가·미적용은 해제.
  // 변동 혜택 후보(추천·초대)는 참여 여부를 모르므로 적용이어도 해제해 두고 사유를 남긴다(D-A8).
  let checked = result === '적용';
  const notes = [];
  if (basis === '가격 기준') notes.push(PRICE_LABEL);
  if (variable && result === '적용') { checked = false; notes.push('변동 혜택 후보 — 참여 여부 확인 후 체크'); }
  return { result, basis, checked, notes, votes, warnings: ib.warnings };
}

/**
 * 행사 하나에서 선택 요금제의 혜택을 정렬해 돌려준다.
 * @param {{plans: {name: string, priceWon: number|null}[], benefits: object[]}} event benefits는 interpretBenefit 입력 행 또는 해석 결과
 * @param {number} planIndex 선택한 요금제 위치
 */
export function matchPlan(event, planIndex) {
  const plan = event.plans[planIndex];
  if (!plan) throw new Error(`요금제 위치 ${planIndex} 없음`);
  const keys = new Set(event.plans.map((p) => planKey(p.name)));
  const rows = event.benefits.map((b, i) => {
    const ib = b.target && b.payout ? b : interpretBenefit(b);
    return { index: i, name: ib.name, benefit: ib, ...judgeBenefit(plan, ib, keys) };
  });
  const sorted = [...rows].sort((a, b) => ORDER[a.result] - ORDER[b.result] || a.index - b.index);
  const summary = { 적용: 0, '판단 불가': 0, 미적용: 0, 가격기준: 0 };
  for (const r of rows) { summary[r.result]++; if (r.result === '적용' && r.basis === '가격 기준') summary.가격기준++; }
  return { plan, rows: sorted, summary };
}

/**
 * 하니 님이 입력한 요금제(이름·요금) → 행사 요금제 표의 후보. 자동 확정하지 않는다.
 * 순서: 정확히 같은 이름 → 확인된 동의어 → 기본 이름(괄호 제외)이 같고 요금이 같은 것 → 요금만 같은 것(참고).
 * @param {{name: string, priceWon?: number|null}} input
 * @param {{name: string, priceWon: number|null}[]} eventPlans
 * @param {{aliasKey: string, canonicalKey: string}[]} [aliases] 하니 님이 확인한 동의어
 */
export function resolvePlan(input, eventPlans, aliases = []) {
  const key = planKey(input.name ?? '');
  const base = planBaseKey(input.name ?? '');
  const price = input.priceWon ?? null;
  const withIdx = eventPlans.map((p, index) => ({ index, ...p }));

  const exact = withIdx.filter((p) => planKey(p.name) === key);
  if (exact.length === 1) return { status: 'exact', candidates: exact, reason: '이름 일치' };

  const aliasKeys = new Set(aliases.filter((a) => a.canonicalKey === key).map((a) => a.aliasKey).concat(aliases.filter((a) => a.aliasKey === key).map((a) => a.canonicalKey)));
  const byAlias = withIdx.filter((p) => aliasKeys.has(planKey(p.name)));
  if (byAlias.length) return { status: 'alias', candidates: byAlias, reason: '확인된 동의어' };

  const byBase = withIdx.filter((p) => planBaseKey(p.name) === base);
  if (byBase.length) {
    const byPrice = price === null ? byBase : byBase.filter((p) => p.priceWon === price);
    if (byPrice.length) return { status: 'candidates', candidates: byPrice, reason: price === null ? '기본 이름 일치(요금 미입력)' : '기본 이름·요금 일치 — 확인 필요' };
    return { status: 'candidates', candidates: byBase, reason: '기본 이름 일치, 요금 다름 — 확인 필요' };
  }
  const priceOnly = price === null ? [] : withIdx.filter((p) => p.priceWon === price);
  return { status: 'none', candidates: priceOnly, reason: priceOnly.length ? '이름 불일치 — 요금만 같은 요금제(참고용)' : '일치하는 요금제 없음' };
}

/**
 * 통신사·개통일·이벤트 코드·요금으로 행사 후보 찾기(D-A9). 후보와 근거만 돌려주고 선택은 하니 님이 한다.
 * @param {{slug: string, extId: string, startDate: string, endDate: string|null, codes: string[], plans?: {name, priceWon}[]}[]} events
 * @param {{slug: string, activationDate: string, code?: string, planName?: string, priceWon?: number}} q
 */
export function findEvents(events, q) {
  const code = q.code ? clean(q.code) : null;
  const out = [];
  for (const ev of events) {
    if (ev.slug !== q.slug) continue;
    const reasons = [];
    if (ev.startDate > q.activationDate) continue;
    if (ev.endDate === null || ev.endDate === undefined) reasons.push('종료일 미상 — 기간 확인 필요');
    else if (ev.endDate < q.activationDate) continue;
    else reasons.push('개통일이 행사 기간 안');
    if (code) {
      if (!ev.codes?.some((c) => clean(c) === code)) continue;
      reasons.push(`코드 '${code}' 일치`);
    }
    if (q.planName && ev.plans) {
      const r = resolvePlan({ name: q.planName, priceWon: q.priceWon ?? null }, ev.plans);
      if (r.status === 'none' && !r.candidates.length) reasons.push('요금제 이름·요금 일치 없음');
      else reasons.push(`요금제: ${r.reason}`);
    }
    out.push({ key: `${ev.slug}/${ev.extId}/${ev.startDate}`, event: ev, reasons });
  }
  return out;
}
