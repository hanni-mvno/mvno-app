// 홈 화면 계산: 회선 달력(앞으로 몇 달 받고 언제 옮기는지), 달별 합계, 이번 달 챙길 혜택.
// 화면(DOM)을 모르는 순수 모듈. 이동 시점은 lib/lines.mjs switchPlan, 회선 형편은 lib/fit.mjs lineNow를 그대로 쓴다.
import { switchPlan, monthView, todoItems, shiftYm, MONEY_UNITS } from './lines.mjs';
import { lineNow, byMove, payDay } from './fit.mjs';

const won = (o) => MONEY_UNITS.reduce((a, u) => a + (o[u] ?? 0), 0);

/**
 * 회선 달력. 회선마다 이번 달부터 months칸:
 *  earn 혜택을 받으며 유지(level 1~3: 기준 미만·기준 이상·기준 두 배 이상) / rest 0원 요금제로 쉬는 달 / move 옮길 달 / off 옮긴 뒤·모르는 달
 * @returns {{now: object, cells: {ym, kind, level, gift}[]}[]} 옮길 때가 가까운 순
 */
export function lineBoard(lines, subs, payouts, { today, threshold, months = 6 }) {
  const nowYm = today.slice(0, 7);
  return lines.map((line) => {
    const now = lineNow(line, subs, payouts, { threshold, today });
    const r = now.sub ? switchPlan(now.sub, payouts, { threshold, today }) : null;
    const moveAt = now.state === 'now' ? nowYm : r?.ok ? (r.moveYm < nowYm ? nowYm : r.moveYm) : null;
    const cells = Array.from({ length: months }, (_, i) => {
      const ym = shiftYm(nowYm, i);
      const row = r?.ok ? r.rows.find((x) => x.ym === ym) : null;
      if (moveAt === ym) return { ym, kind: 'move', level: 0, gift: 0 };
      if (!row || (moveAt && ym > moveAt)) return { ym, kind: 'off', level: 0, gift: 0 };
      if (r.parked && !row.gift) return { ym, kind: 'rest', level: 0, gift: 0 };
      return { ym, kind: 'earn', level: row.gain >= threshold * 2 ? 3 : row.gain >= threshold ? 2 : 1, gift: row.gift };
    });
    return { line, now, cells };
  }).sort((a, b) => byMove(a.now, b.now));
}

/** 달마다 받을 돈(원·포인트)과 받은 돈 */
export function monthSums(lines, subs, payouts, { from, count, owner = '', lineId = '' }) {
  return Array.from({ length: count }, (_, i) => {
    const ym = shiftYm(from, i);
    const v = monthView(lines, subs, payouts, { ym, owner, lineId });
    return { ym, plan: won(v.plan), got: won(v.got), count: v.count };
  });
}

/** 이번 달 형편: 받을 돈·받은 돈·건수, 요금까지 뺀 이득(요금이나 혜택을 모르는 회선은 빼고 몇 개인지 알림) */
export function monthNow(lines, subs, payouts, { today, threshold }) {
  const ym = today.slice(0, 7);
  const v = monthView(lines, subs, payouts, { ym });
  const nows = lines.map((l) => lineNow(l, subs, payouts, { threshold, today })).filter((n) => n.sub);
  const known = nows.filter((n) => n.gain !== null);
  return { ym, plan: won(v.plan), got: won(v.got), count: v.count, done: v.doneCount, other: Object.entries(v.plan).filter(([u]) => !MONEY_UNITS.includes(u)),
    net: known.length ? known.reduce((a, n) => a + n.gain, 0) : null, unknown: nows.length - known.length, items: v.groups.flatMap((g) => g.items) };
}

/** 챙길 혜택: late 지난달까지 받음 확인이 안 된 것 / pack 이번 달에 골라야 하는 쿠폰팩 / due 이번 달 받을 것(받는 날 순, 날을 모르면 뒤) */
export function paysToDo(lines, subs, payouts, { today, threshold }) {
  const by = new Map(payouts.map((p) => [p.id, p]));
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  const list = todoItems(lines, subs, payouts, { today, threshold }).filter((x) => x.payoutId).map((x) => ({ kind: x.kind, p: by.get(x.payoutId), line: lineOf.get(x.lineId), subId: x.subId, day: payDay(by.get(x.payoutId).whenRaw) }));
  const of = (k) => list.filter((x) => x.kind === k).sort((a, b) => String(a.p.ym).localeCompare(String(b.p.ym)) || (a.day ?? 99) - (b.day ?? 99) || (b.p.amount ?? 0) - (a.p.amount ?? 0));
  return { late: of('overdue'), pack: of('pack'), due: of('due') };
}
