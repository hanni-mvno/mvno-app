// 회선 맞추기(2027-01-02 하니 님 확정 그림): 누가 옮길 때인가 → 어디로 → 지금보다 얼마나 더.
// 화면(DOM)을 모르는 순수 모듈. 이동 시점 계산은 lib/lines.mjs의 switchPlan을 그대로 쓴다.
import { switchPlan, moveReady, feeAt, MONEY_UNITS } from './lines.mjs';
import { moveCheck } from './moves.mjs';

const NEED = { '개통일 모름': '개통일', '월 요금 모름': '월 요금' };

/** 지급 시기 글자 → 그달 며칠쯤부터 받는지('23일' 23, '셋째 주' 15, '말경·매월 말' 25). 모르면 null */
export function payDay(whenRaw) {
  const t = String(whenRaw ?? '');
  const d = /(\d{1,2})\s*일/.exec(t);
  if (d) return Math.min(31, Math.max(1, Number(d[1])));
  const w = /(첫|둘|셋|넷)째\s*주/.exec(t);
  if (w) return { 첫: 1, 둘: 8, 셋: 15, 넷: 22 }[w[1]];
  return /월\s*말|말\s*(경|일|쯤)/.test(t) || /^\d{4}-\d{2}\s*말/.test(t) ? 25 : null;
}

/**
 * 회선의 지금 형편.
 *  state now 지금 옮길 때 / next 이번 달 혜택을 받고 / free 받을 혜택이 없어 언제든(0원 요금제로 쉬는 회선) / later 나중 / need 적을 것이 있음 / none 진행 중 가입 없음
 *  gain 이번 달 이득(혜택 − 요금) · stay 옮길 달에 그대로 두면 생기는 이득(비교 기준: 이번 달 혜택까지 받고 옮길 회선은 다음 달 것. 나중에 옮길 회선은 비교하지 않음)
 *  lose 지금 옮기면 못 받는 돈(이번 달부터 아직 안 받은 것)
 *  payBy 옮기기 전 마지막 혜택이 나오는 날(며칠쯤, 모르면 null)
 * @returns {{id, sub, carrier, network, state, need: string|null, gain: number|null, stay: number|null, lose: number, untilYm: string|null, moveYm: string|null}}
 */
export function lineNow(line, subs, payouts, { threshold, today }) {
  const sub = subs.filter((s) => s.lineId === line.id && s.status !== 'ended').sort((a, b) => String(b.activationDate ?? '').localeCompare(String(a.activationDate ?? '')))[0] ?? null;
  const out = { id: line.id, sub, carrier: sub?.carrier || line.carrier || '', network: line.network || '', state: 'none', need: null, gain: null, stay: null, lose: 0, untilYm: null, moveYm: null, payBy: null, feeUp: null };
  if (!sub) return out;
  const nowYm = today.slice(0, 7);
  const mine = payouts.filter((p) => p.subId === sub.id && p.status !== 'skip');
  out.lose = mine.filter((p) => p.ym && p.ym >= nowYm && p.status !== 'done' && MONEY_UNITS.includes(p.unit)).reduce((a, p) => a + Math.max(0, (Number(p.amount) || 0) - (Number(p.received) || 0)), 0);
  const r = switchPlan(sub, payouts, { threshold, today });
  if (!r.ok) {
    if (NEED[r.reason]) return { ...out, state: 'need', need: NEED[r.reason] };
    if (mine.length) return { ...out, state: 'need', need: '혜택 금액·지급 달' };
    return { ...out, state: 'free', gain: 0 - Number(sub.fee), stay: 0 - Number(sub.fee) };
  }
  const gainAt = (ym) => r.rows.find((x) => x.ym === ym)?.gain ?? 0 - feeAt(sub, ym);
  out.gain = sub.activationDate.slice(0, 7) > nowYm ? null : gainAt(nowYm);
  if (r.parked) {
    // 쉬는 회선: 언제든 옮길 수 있고, 할인이 끝나는 달이면 지금 옮길 때(그달 받을 돈이 남았으면 받고)
    const left = mine.some((p) => p.ym === nowYm && p.status === 'pending' && MONEY_UNITS.includes(p.unit));
    const state = r.status === 'later' ? 'free' : r.status === 'next' && left ? 'next' : 'now';
    const rest = r.rows.filter((x) => x.ym > nowYm && x.ym <= r.untilYm);
    const stay = state !== 'free' ? gainAt(r.moveYm > nowYm ? r.moveYm : nowYm) : rest.length ? Math.round(rest.reduce((a, x) => a + x.gain, 0) / rest.length) : gainAt(nowYm);
    return { ...out, state, stay, untilYm: r.untilYm, moveYm: state === 'free' ? null : r.moveYm, feeUp: r.feeUp };
  }
  const ready = r.status === 'next' && moveReady(sub, payouts, { threshold, today })?.ready;
  const days = mine.filter((p) => p.ym === r.untilYm && p.status === 'pending' && MONEY_UNITS.includes(p.unit)).map((p) => payDay(p.whenRaw)).filter(Boolean);
  const state = r.status === 'done' || ready ? 'now' : r.status;
  return { ...out, state, stay: state === 'later' ? null : gainAt(r.moveYm > nowYm ? r.moveYm : nowYm), untilYm: r.untilYm, moveYm: r.moveYm, payBy: days.length ? Math.max(...days) : null };
}

const ORDER = { now: 0, next: 1, free: 2, later: 3, need: 4, none: 5 };
/** 옮길 때가 가까운 회선 먼저. 같으면 옮길 달 → 이번 달 이득이 적은 순 */
export const byMove = (a, b) => ORDER[a.state] - ORDER[b.state] || String(a.moveYm ?? '').localeCompare(String(b.moveYm ?? '')) || (a.gain ?? 0) - (b.gain ?? 0);

/** 그대로 둘 때보다 월 얼마 더. 한쪽을 모르거나 아직 옮길 때가 아니면 null */
export const moreThanStay = (gain, now) => (gain === null || gain === undefined || now?.stay === null || now?.stay === undefined ? null : gain - now.stay);

/** 행사가 이 회선이 옮길 수 있는 때까지 가는가: 'over' 마지막 혜택을 받기 전에 끝남 / 'tight' 마지막 혜택을 받는 달 안에 끝남(받자마자 옮겨야 함) / 'ok' / null 끝나는 날 모름 */
export function endsBefore(now, end) {
  if (!['next', 'later'].includes(now?.state)) return 'ok';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end ?? '')) return null;
  const ym = end.slice(0, 7);
  if (ym < now.untilYm || (ym === now.untilYm && now.payBy && Number(end.slice(8, 10)) < now.payBy)) return 'over';
  return ym < now.moveYm ? 'tight' : 'ok';
}

/**
 * 이 행사로 이 회선을 옮길 만한가.
 *  kind no 못 감(같은 통신사·같은 망) / check 같은 통신사인데 망을 모름 / unknown 회선 기록이 모자람 / wait 아직 아님 / worse 그대로 두는 것이 나음 / good 지금 가기 좋음 / open 갈 수 있음(금액 비교는 못 함)
 * @param {{carrier, net, gain: number|null, end: string}} m
 */
export function eventFit(m, now) {
  const move = moveCheck(m, now);
  const more = moreThanStay(m.gain, now);
  const o = { id: now.id, more, lose: now.lose, ends: endsBefore(now, m.end) };
  if (move === 'no') return { ...o, kind: 'no' };
  if (move === 'check') return { ...o, kind: 'check' };
  if (now.state === 'need') return { ...o, kind: 'unknown' };
  if (now.state === 'next' || now.state === 'later') return { ...o, kind: 'wait' };
  if (more === null) return { ...o, kind: 'open' };
  return { ...o, kind: more > 0 ? 'good' : 'worse' };
}
const FIT = { good: 0, open: 1, wait: 2, worse: 3, check: 4, unknown: 5, no: 6 };
export const byFit = (a, b) => FIT[a.kind] - FIT[b.kind] || (b.more ?? -Infinity) - (a.more ?? -Infinity) || 0;

/** 새 가입을 만들 때 끝난 것으로 할 예전 가입: 같은 회선의 진행 중 가입 중 새 개통일보다 먼저 개통한 것(지난 가입을 뒤늦게 적을 때는 지금 가입을 건드리지 않음) */
export function oldSubs(subs, lineId, date) {
  return subs.filter((s) => s.lineId === lineId && s.status === 'active' && (!s.activationDate || s.activationDate < date));
}
/** 번호이동으로 끝냄. 끝난 날 = 새 개통일 */
export const endByMove = (sub, date) => Object.assign(sub, { status: 'ended', endReason: 'port', endedAt: date });
