// 판독 정확도 채점: 정답지(사람이 원문과 맞춰 본 판독 결과)와 AI 판독 결과를 항목별로 비교한다.
// 정답지·판독 결과 모두 reading.mjs의 판독 형식(read-1: plans/benefits)을 쓴다.
// 화면(DOM)을 모르는 순수 모듈 — tests/read-eval.test.mjs.
import { planTotals } from './reading.mjs';

/** 요금제 이름 비교용: 공백·괄호·기호를 빼고 소문자로 */
export const normPlan = (s) => String(s ?? '').toLowerCase().replace(/[\s()[\]{}·,+/_-]/g, '');
/** 이름 안의 숫자 단위 묶음(15gb, 300분, 1mbps …) — 이름 표기가 달라도 같은 요금제인지 보조 판단 */
const units = (s) => (String(s ?? '').toLowerCase().replace(/\s/g, '').match(/\d+(?:\.\d+)?(?:gb|mb|분|mbps|kbps|건)/g) ?? []).sort().join('|');

/** 판독 요금제 중 정답 요금제와 같은 것 찾기(이름 같음 → 한쪽이 다른 쪽을 포함 → 숫자 단위 묶음이 같음) */
export function matchPlan(goldName, readPlans, used = new Set(), goldFee = null) {
  const g = normPlan(goldName);
  const gu = units(goldName);
  const free = readPlans.map((p, i) => ({ p, i })).filter((x) => !used.has(x.i));
  const hit = free.find((x) => normPlan(x.p.name) === g)
    ?? free.find((x) => { const r = normPlan(x.p.name); return r.length >= 3 && g.length >= 3 && (r.includes(g) || g.includes(r)); })
    // 숫자 단위 묶음(7GB 등)만 같은 건 다른 요금제일 수 있음 → 하나뿐이고 요금이 어긋나지 않을 때만
    ?? (gu ? (() => { const c = free.filter((x) => units(x.p.name) === gu); return c.length === 1 && (goldFee === null || goldFee === undefined || c[0].p.fee === null || c[0].p.fee === undefined || c[0].p.fee === goldFee) ? c[0] : null; })() : null);
  if (hit) return hit;
  // 이름 표기가 전혀 다를 때(이미지 홍보 이름 vs 공식 이름): 남은 것 중 요금이 같은 요금제가 딱 하나면 같은 것으로 봄
  if (goldFee !== null && goldFee !== undefined) {
    const same = free.filter((x) => x.p.fee === goldFee);
    if (same.length === 1) return { ...same[0], byFee: true };
  }
  return null;
}

/**
 * 채점. 숫자는 정확히 같아야 맞음(요금 1원 차이도 틀림).
 * @returns {{plans: object[], score: object, extraPlans: string[]}}
 */
export function compareRead(gold, read) {
  const used = new Set();
  const gTot = planTotals(gold);
  const rTot = planTotals(read);
  // 1차: 이름으로만 맞추고, 2차: 못 맞춘 것을 요금으로(이름으로 맞출 수 있는 것을 요금이 먼저 가로채지 않게)
  const pre = gold.plans.map((gp) => { const h = matchPlan(gp.name, read.plans ?? [], used, gp.fee); if (h && !h.byFee) { used.add(h.i); return h; } return null; });
  const plans = gold.plans.map((gp, gi) => {
    const hit = pre[gi] ?? matchPlan(gp.name, read.plans ?? [], used, gp.fee);
    if (hit) used.add(hit.i);
    const rt = hit ? rTot[hit.i] : null;
    const gt = gTot[gi];
    return {
      gold: gp.name, read: hit?.p.name ?? null, byFee: Boolean(hit?.byFee),
      fee: { gold: gp.fee, read: hit?.p.fee ?? null, ok: Boolean(hit) && gp.fee === (hit.p.fee ?? null) },
      // '매월(횟수 미정)'처럼 정답도 총액을 모르는 줄은 합계에서 빠짐 → 판독의 모르는 줄이 정답보다 많으면 틀림
      cashTotal: { gold: gt.total, read: rt?.total ?? null, ok: Boolean(rt) && gt.total === rt.total && rt.unknown <= gt.unknown },
      naverPay: { gold: gt.naverPay, read: rt?.naverPay ?? null, ok: Boolean(rt) && gt.naverPay === rt.naverPay },
      maxMonths: { gold: gt.maxMonths, read: rt?.maxMonths ?? null, ok: Boolean(rt) && gt.maxMonths === rt.maxMonths },
    };
  });
  const extraPlans = (read.plans ?? []).filter((_, i) => !used.has(i)).map((p) => p.name);
  const n = plans.length || 1;
  const count = (k) => plans.filter((p) => p[k].ok).length;
  const found = plans.filter((p) => p.read).length;
  const score = {
    plansFound: `${found}/${plans.length}`,
    fee: `${count('fee')}/${plans.length}`,
    cashTotal: `${count('cashTotal')}/${plans.length}`,
    naverPay: `${count('naverPay')}/${plans.length}`,
    maxMonths: `${count('maxMonths')}/${plans.length}`,
    extraPlans: extraPlans.length,
    // 한 행사를 '바로 써도 됨'으로 볼 기준: 요금제를 다 찾고 요금·현금성 합계가 모두 맞음
    allCorrect: found === plans.length && count('fee') === plans.length && count('cashTotal') === plans.length,
    rate: Math.round((100 * (found + count('fee') + count('cashTotal') + count('maxMonths'))) / (4 * n)),
  };
  return { plans, score, extraPlans };
}

const intOf = (raw) => { const n = Number(String(raw ?? '').replace(/[^\d-]/g, '')); return String(raw ?? '').match(/\d/) && Number.isFinite(n) ? n : null; };

/**
 * 쌀먹 행사의 요금제별 요금·사은품 합계와 서버 AI 판독을 나란히 놓는다(앱 '공식 페이지' 칸의 대조표).
 * 쌀먹 사은품 합계는 쌀먹 표 그대로(PAY쿠폰처럼 요금제 자체 혜택을 넣기도 함) — 다르면 '확인 필요'일 뿐 어느 쪽이 틀렸다고 단정하지 않는다.
 */
export function crossCheck(record, ai) {
  if (!ai?.plans?.length) return null;
  const rows = record?.summary?.rows ?? [];
  const tot = planTotals(ai);
  const used = new Set();
  const out = rows.map((r) => {
    const hit = matchPlan(r.name, ai.plans, used) ?? matchPlan(r.name, ai.plans, used, intOf(r.feeRaw));
    if (hit) used.add(hit.i);
    const t = hit ? tot[hit.i] : null;
    const ssFee = intOf(r.feeRaw);
    const ssGift = intOf(r.giftTotalRaw);
    return { plan: r.name, aiPlan: hit?.p.name ?? null, ssFee, aiFee: hit?.p.fee ?? null, feeOk: hit ? ssFee === (hit.p.fee ?? null) : null, ssGift, aiGift: t?.total ?? null, aiUnknown: t?.unknown ?? 0, giftOk: t ? ssGift === t.total : null };
  });
  const onlyAi = ai.plans.filter((_, i) => !used.has(i)).map((p) => p.name);
  const agree = out.filter((x) => x.feeOk && x.giftOk).length;
  return { rows: out, onlyAi, agree, total: out.length };
}
