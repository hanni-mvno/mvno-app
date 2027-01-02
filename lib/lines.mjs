// 회선·가입 기록·월별 지급(B-1). 자료는 폰 저장소에만 둔다(공개 저장소·수집기로 보내지 않음).
//   회선(line)  : {id, number(숫자만), alias, owner, network, carrier, memo, createdAt}
//   가입(sub)   : {id, lineId, source('ssalmuk'|'official'|'manual'), eventKey, carrier, title, plan, fee, code,
//                  activationDate, holdUntilYm, status('active'|'ended'), endedAt, memo, createdAt}
//   지급(payout): {id, subId, ym(YYYY-MM|null), rel('M+2' 등|null), label, kind, amount, unit, whenRaw,
//                  received, receivedDate, status('pending'|'partial'|'done'|'skip'), manual}
// 원·P·개는 합치지 않는다. 날짜를 모르면 지어내지 않는다(ym null, rel·원문 보존).
// 화면(DOM)을 모르는 순수 모듈 — tests/lines.test.mjs.
import { payoutOffset } from './interpret/hold.mjs';
import { mediumOf } from './interpret/reading.mjs';
import { classifyBenefit, SSALMEOK_THRESHOLD } from './interpret/benefit-class.mjs';

export const NETWORKS = ['SKT', 'KT', 'LG U+', 'SKT 알뜰폰', 'KT 알뜰폰', 'U+ 알뜰폰'];
/** 망별 알뜰폰 통신사(자주 쓰는 것만 — 목록에 없으면 직접 입력) */
export const MVNO_BY_NETWORK = {
  'SKT 알뜰폰': ['SK 7모바일', '헬로모바일', '유모바일', '우리WON모바일', 'KT M모바일'],
  'KT 알뜰폰': ['KT M모바일', '헬로모바일', 'SK 7모바일', '유모바일', '우리WON모바일'],
  'U+ 알뜰폰': ['유모바일', '헬로모바일', 'KT M모바일', '우리WON모바일'],
};

export const newId = (prefix) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** 입력 중 전화번호에 하이픈(3-4-4, 3-3-4, 서울 02 국번) */
export function formatPhone(input) {
  const d = String(input ?? '').replace(/\D/g, '').slice(0, 11);
  if (d.startsWith('02')) {
    if (d.length <= 2) return d;
    if (d.length <= 5) return `${d.slice(0, 2)}-${d.slice(2)}`;
    if (d.length <= 9) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
    return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}`;
  }
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (d.length <= 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}

/** 회선 입력 검사 → 정리된 회선 또는 Error */
export function makeLine(input, { now = new Date(), id = newId('ln') } = {}) {
  const number = String(input.number ?? '').replace(/\D/g, '');
  if (number.length < 10 || number.length > 11) throw new Error('전화번호는 숫자 10~11자리로 넣어 주세요');
  const network = String(input.network ?? '').trim();
  if (network && !NETWORKS.includes(network)) throw new Error('통신망을 목록에서 골라 주세요');
  const t = (v, n) => String(v ?? '').trim().slice(0, n);
  return { id, number, alias: t(input.alias, 30), owner: t(input.owner, 20), network, carrier: t(input.carrier, 30), memo: t(input.memo, 300), createdAt: input.createdAt ?? now.toISOString() };
}

/** 저장된 회선에서 명의자 이름 목록(중복 없음, 가나다순) */
export const ownersOf = (lines) => [...new Set(lines.map((l) => l.owner).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));

const ymOf = (date) => (/^\d{4}-\d{2}/.test(date ?? '') ? date.slice(0, 7) : null);
function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/**
 * 쌀먹 행사 검토 결과(view.mjs computeMatch의 rows) → 지급 건. 체크한 혜택의 회차만.
 * '매월(종료 미정)' 혜택은 첫 회차만 만들고 원문에 그 사실을 남긴다(개수를 지어내지 않음).
 */
export function payoutsFromMatch(rows) {
  const out = [];
  const picked = (rows ?? []).filter((r) => r.checked && r.schedule?.rounds?.length);
  // '매월(종료 미정)' 혜택은 같은 가입의 현금성 혜택(현물 제외)이 끝나는 달까지 달마다 만든다(그 뒤는 지어내지 않음)
  const closedCash = picked.filter((r) => !r.schedule.open && !r.inKind);
  const until = closedCash.flatMap((r) => r.schedule.rounds.map((rd) => rd.month)).filter(Boolean).sort().at(-1) ?? null;
  for (const r of picked) {
    if (r.schedule.open) {
      const rd = r.schedule.rounds[0];
      const base = { label: r.name, kind: r.kind ?? '', amount: rd.amount ?? null, unit: rd.unit ?? null };
      if (!rd.month || !until || rd.month > until) { out.push({ ...base, ym: rd.month ?? null, rel: rd.rel ?? null, whenRaw: `${rd.text ?? ''} · 매월 계속(종료 미정)`.trim() }); continue; }
      const relN = Number(/M\+(\d+)/.exec(rd.rel ?? '')?.[1]);
      for (let ym = rd.month, i = 0; ym <= until; ym = addMonths(ym, 1), i++) {
        out.push({ ...base, ym, rel: Number.isFinite(relN) ? `M+${relN + i}` : null, whenRaw: ym === until ? '매월(종료 미정) — 이후 달은 받으면 직접 추가' : '매월(종료 미정)' });
      }
      continue;
    }
    for (const rd of r.schedule.rounds) {
      out.push({ ym: rd.month ?? null, rel: rd.rel ?? null, label: r.name, kind: r.kind ?? '', amount: rd.amount ?? null, unit: rd.unit ?? null, whenRaw: `${rd.text ?? ''}`.trim() });
    }
  }
  return out;
}

/**
 * 지급 다시 만들기: 새로 계산한 지급 건으로 바꾸되, 같은 혜택·같은 달의 수령 표시는 옮기고, 직접 넣은 줄은 그대로 둔다.
 * @returns {{payouts: object[], kept: number, removedWithReceipt: object[]}} payouts = 이 가입의 새 지급 건 전체
 */
export function regenPayouts(subId, oldPays, fresh) {
  const key = (p) => `${p.label}|${p.ym ?? p.rel ?? ''}`;
  const old = new Map(oldPays.filter((p) => !p.manual).map((p) => [key(p), p]));
  let kept = 0;
  const next = toPayouts(subId, fresh).map((p) => {
    const o = old.get(key(p));
    if (!o) return p;
    old.delete(key(p));
    if (o.status !== 'pending' || o.received) kept++;
    return { ...p, id: o.id, status: o.status, received: o.received, receivedDate: o.receivedDate };
  });
  const removedWithReceipt = [...old.values()].filter((p) => p.status !== 'pending' || p.received);
  return { payouts: [...next, ...oldPays.filter((p) => p.manual)], kept, removedWithReceipt };
}

/**
 * 판독 결과(reading.mjs)의 한 요금제 → 지급 건. 친구초대·현물·요금할인은 뺀다(F-4와 같은 기준).
 * 지급 시작 달을 모르면 rel만 남기고 ym은 비운다.
 */
export function payoutsFromRead(result, planName, activationDate, overrides = {}) {
  const joinYm = ymOf(activationDate);
  const out = [];
  const startOf = new Map();
  // 하니 님 분류(12-19)에서 '빼기'는 뺌 — 분류 필요는 혜택 줄로 남겨 실제 받는지 체크하게
  //   '따로'는 그 행사에서 켠 것만(켜면 include) 기록. 요구르트 교환권은 챙길 것이라 남김(2027-01-02)
  const counts = (b) => { const c = classifyBenefit(b, overrides); return c.cls !== 'exclude' && !(c.cls === 'conditional' && c.rule !== 'hy-exchange'); };
  const mine = (result?.benefits ?? []).filter((b) => counts(b) && (b.plans === 'all' || !result.plans?.length || b.plans.includes(planName)));
  for (const b of [...mine].sort((x, y) => Number(Boolean(x.after)) - Number(Boolean(y.after)))) {
    const times = b.months ?? 1;
    const each = b.perMonth ?? (b.total !== null && b.total !== undefined ? Math.round(b.total / times) : null);
    let { offset } = payoutOffset(b.when, joinYm);
    const prev = b.after ? startOf.get(b.after) : null;
    if (prev && prev[0] !== null) offset = prev[0] + prev[1];
    startOf.set(b.name, [offset, times]);
    for (let i = 0; i < times; i++) {
      const rel = offset === null ? null : `M+${offset + i}`;
      out.push({ ym: joinYm && offset !== null ? addMonths(joinYm, offset + i) : null, rel: rel ?? `${i + 1}회차`, label: b.name, kind: mediumOf(b), amount: each, unit: '원', whenRaw: b.when ?? '' });
    }
  }
  return out;
}

/** 지급 건에 id·상태를 붙여 저장 모양으로 */
export const toPayouts = (subId, list) => list.map((p) => ({ id: newId('po'), subId, received: 0, receivedDate: null, status: 'pending', manual: false, ...p }));

/** 수령 표시: full → 전액, amount → 부분(전액 이상이면 완료), 0/null → 되돌림 */
export function markReceived(p, { amount = null, date = null, full = false } = {}) {
  if (full) return { ...p, status: 'done', received: p.amount ?? p.received ?? 0, receivedDate: date ?? p.receivedDate ?? null };
  const a = Number(amount);
  if (!amount || !Number.isFinite(a) || a <= 0) return { ...p, status: 'pending', received: 0, receivedDate: null };
  const done = p.amount !== null && p.amount !== undefined && a >= p.amount;
  return { ...p, status: done ? 'done' : 'partial', received: Math.round(a), receivedDate: date ?? null };
}

/** 같은 단위끼리만 합계: {예정: {원: n, P: n}, 받음: {...}} */
export function sumByUnit(payouts) {
  const plan = {};
  const got = {};
  for (const p of payouts) {
    if (p.status === 'skip') continue;
    const u = p.unit || '단위 미상';
    if (p.amount !== null && p.amount !== undefined) plan[u] = (plan[u] ?? 0) + p.amount;
    if (p.received) got[u] = (got[u] ?? 0) + p.received;
  }
  return { plan, got };
}

/**
 * 회선 상태: 진행 중 가입, 다음 받을 지급, 종료 임박(유지 끝 달 또는 마지막 지급 달이 이번 달·다음 달).
 * @returns {{active: object|null, next: object|null, tag: 'none'|'active'|'ending'|'ended', overdue: number}}
 */
export function lineStatus(line, subs, payouts, today) {
  const mine = subs.filter((s) => s.lineId === line.id);
  const active = mine.filter((s) => s.status === 'active').sort((a, b) => (b.activationDate ?? '').localeCompare(a.activationDate ?? ''))[0] ?? null;
  if (!mine.length) return { active: null, next: null, tag: 'none', overdue: 0 };
  if (!active) return { active: null, next: null, tag: 'ended', overdue: 0 };
  const nowYm = today.slice(0, 7);
  const ps = payouts.filter((p) => p.subId === active.id && p.status !== 'skip');
  const pending = ps.filter((p) => p.status !== 'done').sort((a, b) => (a.ym ?? '9999').localeCompare(b.ym ?? '9999'));
  const overdue = pending.filter((p) => p.ym && p.ym < nowYm).length;
  const lastYm = [active.holdUntilYm, ...ps.map((p) => p.ym)].filter(Boolean).sort().at(-1) ?? null;
  const ending = Boolean(lastYm) && lastYm <= addMonths(nowYm, 1);
  // '다음'은 이번 달 이후 첫 건(지난달 미수령은 overdue로 따로 셈)
  const next = pending.find((p) => p.ym && p.ym >= nowYm) ?? pending.find((p) => !p.ym) ?? null;
  return { active, next, tag: ending ? 'ending' : 'active', overdue };
}

/** 가입 하나의 지급 건을 달별로 묶기(달 모르는 건은 끝에, rel 순) */
export function groupByMonth(payouts) {
  const m = new Map();
  for (const p of payouts) {
    const k = p.ym ?? `(달 모름) ${p.rel ?? ''}`.trim();
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(p);
  }
  return [...m.entries()].sort((a, b) => (a[0].startsWith('(') ? 1 : 0) - (b[0].startsWith('(') ? 1 : 0) || a[0].localeCompare(b[0])).map(([key, items]) => ({ key, items }));
}

// ── 조회(월별·명의자별) ──
/** 'YYYY-MM' 한 달 앞뒤 */
export const shiftYm = (ym, n) => addMonths(ym, n);

/**
 * 한 달 조회: 명의자·회선으로 거른 지급 건을 회선 → 가입 → 혜택 순으로 묶고, 같은 단위끼리 합계.
 * 받지 않기로 한 건(skip)은 목록에는 보이되 합계에서 뺀다. 달을 모르는 지급 건은 개수만 알린다.
 * @returns {{groups: {line, sub, items}[], plan: object, got: object, left: object, byKind: object, byOwner: object, count: number, doneCount: number, noMonth: number}}
 */
export function monthView(lines, subs, payouts, { ym, owner = '', lineId = '' } = {}) {
  const lineOk = (l) => (!owner || (owner === '(미입력)' ? !l.owner : l.owner === owner)) && (!lineId || l.id === lineId);
  const lineMap = new Map(lines.filter(lineOk).map((l) => [l.id, l]));
  const subMap = new Map(subs.filter((s) => lineMap.has(s.lineId)).map((s) => [s.id, s]));
  // 끝난 가입은 끝난 달 뒤에 받을 예정이던 혜택을 세지 않음(번호이동하면 못 받음 — 받음 체크한 것은 그대로)
  const gone = (p) => { const x = subMap.get(p.subId); return x.status === 'ended' && x.endedAt && p.status !== 'done' && p.status !== 'partial' && (!p.ym || p.ym > x.endedAt.slice(0, 7)); };
  const mine = payouts.filter((p) => subMap.has(p.subId) && !gone(p));
  const inMonth = mine.filter((p) => p.ym === ym);
  const groups = [];
  const key = new Map();
  for (const p of inMonth) {
    const sub = subMap.get(p.subId);
    if (!key.has(sub.id)) { const g = { line: lineMap.get(sub.lineId), sub, items: [] }; key.set(sub.id, g); groups.push(g); }
    key.get(sub.id).items.push(p);
  }
  groups.sort((a, b) => (a.line.owner || '').localeCompare(b.line.owner || '', 'ko') || a.line.number.localeCompare(b.line.number) || (a.sub.activationDate ?? '').localeCompare(b.sub.activationDate ?? ''));
  const add = (o, u, v) => { o[u] = (o[u] ?? 0) + v; };
  const plan = {}; const got = {}; const left = {}; const byKind = {}; const byOwner = {};
  for (const p of inMonth) {
    if (p.status === 'skip') continue;
    const u = p.unit || '단위 미상';
    const sub = subMap.get(p.subId);
    const ow = lineMap.get(sub.lineId).owner || '(미입력)';
    if (p.amount !== null && p.amount !== undefined) {
      add(plan, u, p.amount);
      const kn = p.kind || p.label || '기타'; byKind[kn] ??= {}; add(byKind[kn], u, p.amount);
      byOwner[ow] ??= {}; add(byOwner[ow], u, p.amount);
      if (p.status !== 'done') add(left, u, Math.max(0, p.amount - (p.received || 0)));
    }
    if (p.received) add(got, u, p.received);
  }
  return {
    groups, plan, got, left, byKind, byOwner,
    count: inMonth.filter((p) => p.status !== 'skip').length,
    doneCount: inMonth.filter((p) => p.status === 'done').length,
    noMonth: mine.filter((p) => !p.ym && p.status !== 'done' && p.status !== 'skip').length,
  };
}

/**
 * 가져오기 '합치기': 지금 폰에 있는 회선은 그대로 두고, 들어온 것 중 새 번호의 회선과 그 가입·지급만 더한다.
 * 같은 번호가 이미 있으면 들어온 회선(과 그 가입·지급)은 건너뛴다(폰에서 넣은 쪽 우선).
 * @returns {{lines, subs, payouts, added: {lines, subs, payouts}, skippedNumbers: string[]}}
 */
export function mergeLines(cur, inc) {
  const have = new Set((cur.lines ?? []).map((l) => l.number));
  const ids = new Set([...(cur.lines ?? []), ...(cur.subs ?? []), ...(cur.payouts ?? [])].map((x) => x.id));
  const skippedNumbers = [];
  const okLines = [];
  for (const l of inc.lines ?? []) {
    if (have.has(l.number)) { skippedNumbers.push(l.number); continue; }
    if (ids.has(l.id)) continue;
    have.add(l.number); ids.add(l.id); okLines.push(l);
  }
  const lineIds = new Set(okLines.map((l) => l.id));
  const okSubs = (inc.subs ?? []).filter((s) => lineIds.has(s.lineId) && !ids.has(s.id));
  okSubs.forEach((s) => ids.add(s.id));
  const subIds = new Set(okSubs.map((s) => s.id));
  const okPays = (inc.payouts ?? []).filter((p) => subIds.has(p.subId) && !ids.has(p.id));
  return {
    lines: [...(cur.lines ?? []), ...okLines], subs: [...(cur.subs ?? []), ...okSubs], payouts: [...(cur.payouts ?? []), ...okPays],
    added: { lines: okLines.length, subs: okSubs.length, payouts: okPays.length }, skippedNumbers,
  };
}

// ── 갈아탈 시점(회선별) ──
// 하니 님 기준(12-03 F-4와 같음): 그달 이득(그달 받는 혜택 − 그달 요금)이 기준(기본 10,000원) 이상이면 유지,
// 기준 밑이면 다른 행사로 갈아타는 게 낫다 → 유지할 마지막 달 = '누적 이득 − 기준 × 유지 개월'이 가장 큰 달.
// 늦게 큰 금액이 들어오는 행사(3개월 차 0원, 4개월 차 6만원)는 그 달까지 기다리는 게 맞게 나옴.
// 금액: 원·P(포인트 1P=1원)만. 개·단위 모름·지급 달 모름 줄은 빼고 알림. '안 받음' 줄은 뺌, 받은 줄은 받은 금액.
// 가입월 요금은 개통일 기준 일할. 혜택은 지급되는 달에 셈(지급일에 회선이 있어야 받음).
export const MONEY_UNITS = ['원', 'P'];
const ymDiff = (a, b) => { const [ay, am] = a.split('-').map(Number); const [by, bm] = b.split('-').map(Number); return (by - ay) * 12 + (bm - am); };

/**
 * @param {object} sub 가입 기록(activationDate, fee)
 * @param {object[]} payouts 모든 혜택 줄(이 가입 것만 골라 씀)
 * @returns {{ok: true, rows: object[], untilYm: string, moveYm: string, best: object, lostAfter: number, status: 'now'|'next'|'later'|'done', warnings: string[]} | {ok: false, reason: string}}
 */
/** 골라 둔 요금제(sub.kept)의 할인 요금 마지막 달. 가입 달이 1개월차 */
export function keptEnd(sub) {
  return sub?.kept?.months && /^\d{4}-\d{2}/.test(sub.activationDate ?? '') ? addMonths(sub.activationDate.slice(0, 7), sub.kept.months - 1) : null;
}
/** 그달 요금: 할인이 끝난 뒤에는 이후 요금 */
export function feeAt(sub, ym) {
  const end = keptEnd(sub);
  return end && ym > end && Number.isFinite(sub.kept.after) ? sub.kept.after : Number(sub.fee);
}
/** 골라 둔 요금제(0원 요금제 등)는 쌀먹 행사가 나올 때까지 쉬는 곳이라 기준 금액과 상관없이 할인이 끝날 때까지 쓰는 것으로 본다(parked) */
export function switchPlan(sub, payouts, { threshold = SSALMEOK_THRESHOLD, today }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sub?.activationDate ?? '')) return { ok: false, reason: '개통일 모름' };
  if (sub.fee === null || sub.fee === undefined || sub.fee === '') return { ok: false, reason: '월 요금 모름' };
  const end = keptEnd(sub);
  const warnings = [];
  const pay = new Map();
  let noMonth = 0;
  let otherUnit = 0;
  let noAmount = 0;
  for (const p of payouts.filter((x) => x.subId === sub.id && x.status !== 'skip')) {
    if (!p.ym) { noMonth++; continue; }
    const amount = (p.status === 'done' || p.status === 'partial') && p.received !== null && p.received !== undefined ? p.received : p.amount;
    if (amount === null || amount === undefined) { noAmount++; continue; }
    if (!MONEY_UNITS.includes(p.unit)) { otherUnit++; continue; }
    pay.set(p.ym, (pay.get(p.ym) ?? 0) + Number(amount));
  }
  if (noMonth) warnings.push(`지급 달 모르는 혜택 ${noMonth}줄은 계산에서 뺌`);
  if (noAmount) warnings.push(`금액 모르는 혜택 ${noAmount}줄은 계산에서 뺌`);
  if (otherUnit) warnings.push(`원·P가 아닌 혜택(개·단위 모름) ${otherUnit}줄은 계산에서 뺌`);
  if (!pay.size && !end) return { ok: false, reason: '금액·지급 달이 있는 혜택 줄이 없음', warnings };
  const [jy, jm, jd] = sub.activationDate.split('-').map(Number);
  const joinYm = `${jy}-${String(jm).padStart(2, '0')}`;
  const dim = new Date(Date.UTC(jy, jm, 0)).getUTCDate();
  const frac0 = (dim - jd + 1) / dim;
  const months = [...pay.keys()].sort();
  const firstPay = !months.length || months[0] < joinYm ? joinYm : months[0];
  const last = [joinYm, months.at(-1), end].filter(Boolean).sort().at(-1);
  const rows = [];
  let cum = 0;
  for (let k = 0, ym = joinYm; ym <= last; k++, ym = addMonths(ym, 1)) {
    const f = k === 0 ? Math.round(feeAt(sub, ym) * frac0) : feeAt(sub, ym);
    const gift = (pay.get(ym) ?? 0) + (k === 0 ? months.filter((m) => m < joinYm).reduce((s, m) => s + pay.get(m), 0) : 0);
    cum += gift - f;
    const held = frac0 + k;
    rows.push({ k, ym, fee: f, gift, gain: gift - f, cum, surplus: Math.round(cum - threshold * held) });
  }
  const cands = rows.filter((r) => r.ym >= firstPay);
  const parked = Boolean(sub.kept);
  const best = parked ? rows.find((x) => x.ym === end) ?? rows.at(-1) : cands.reduce((a, b) => (b.surplus > a.surplus ? b : a));
  const untilYm = best.ym;
  const moveYm = addMonths(untilYm, 1);
  const lostAfter = rows.filter((r) => r.ym > untilYm).reduce((s, r) => s + r.gift, 0);
  const nowYm = String(today ?? '').slice(0, 7);
  const status = last < nowYm ? 'done' : moveYm <= nowYm ? 'now' : moveYm === addMonths(nowYm, 1) ? 'next' : 'later';
  return { ok: true, rows, untilYm, moveYm, best, lostAfter, status, monthsHeld: ymDiff(joinYm, untilYm) + 1, warnings, parked, feeUp: end && Number.isFinite(sub.kept.after) ? { ym: addMonths(end, 1), fee: sub.kept.after } : null };
}

/**
 * 옮길 준비: 기준 이상인 마지막 달(untilYm)의 혜택을 모두 받았는가.
 * 그 달 혜택 줄('안 받음' 제외)이 전부 받음·일부 받음이면 ready — 받음 체크 직후 "지금 옮길 곳 찾기" 알림에 씀.
 * @returns {null | {ready: boolean, untilYm: string, moveYm: string, lostAfter: number, due: number}}
 */
export function moveReady(sub, payouts, { threshold = SSALMEOK_THRESHOLD, today } = {}) {
  if (!sub || sub.status === 'ended') return null;
  const r = switchPlan(sub, payouts, { threshold, today });
  if (!r.ok || !r.untilYm) return null;
  const due = payouts.filter((p) => p.subId === sub.id && p.ym === r.untilYm && p.status !== 'skip');
  const ready = due.length > 0 && due.every((p) => p.status === 'done' || p.status === 'partial');
  return { ready, untilYm: r.untilYm, moveYm: r.moveYm, lostAfter: r.lostAfter, due: due.length };
}

/**
 * 할 일 모아보기(지난달까지 + 이번 달 + 다음 달). 회선·가입·지급 건만으로 계산(외부 자료 없음).
 * kind: overdue(지난달까지 받음 확인 안 됨) | pack(쿠폰팩 고르기 — 문자 받고 30일 안) | due(이번 달 받을 것) | move(번호이동) | soon(다음 달 받을 것)
 * @returns {{kind: string, ym: string|null, lineId: string, subId: string, text: string, payoutId?: string}[]}
 */
const ymK = (ym) => `${ym.slice(2, 4)}년 ${Number(ym.slice(5, 7))}월`;
export function todoItems(lines, subs, payouts, { today, threshold = SSALMEOK_THRESHOLD } = {}) {
  const nowYm = today.slice(0, 7);
  const nextYm = addMonths(nowYm, 1);
  const out = [];
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  for (const sub of subs) {
    if (sub.status === 'ended' || !lineOf.has(sub.lineId)) continue;
    for (const p of payouts.filter((x) => x.subId === sub.id && x.status !== 'skip' && x.status !== 'done' && x.ym)) {
      const what = `${p.kind && p.kind !== p.label ? `${p.kind} · ` : ''}${p.label}`;
      const isPack = p.kind === '쿠폰팩' || /쿠폰\s*팩/.test(p.label ?? '');
      if (p.ym < nowYm) out.push({ kind: 'overdue', ym: p.ym, lineId: sub.lineId, subId: sub.id, payoutId: p.id, text: `${what} — 받음 확인 안 됨` });
      else if (p.ym === nowYm) out.push({ kind: isPack ? 'pack' : 'due', ym: p.ym, lineId: sub.lineId, subId: sub.id, payoutId: p.id, text: isPack ? `${what} — 문자 받으면 30일 안에 고르기(안 고르면 그달 몫 사라짐)` : what });
      else if (p.ym === nextYm) out.push({ kind: 'soon', ym: p.ym, lineId: sub.lineId, subId: sub.id, payoutId: p.id, text: what });
    }
    const r = switchPlan(sub, payouts, { threshold, today });
    if (r.ok && (r.status === 'now' || r.status === 'next' || r.status === 'done')) {
      const m = moveReady(sub, payouts, { threshold, today });
      // 이동 시점 = 기준 이상 마지막 달 혜택을 받은 뒤(그 달 안에 옮겨도 됨)
      out.push({ kind: 'move', ym: r.status === 'done' ? nowYm : (r.untilYm < nowYm ? nowYm : r.untilYm), lineId: sub.lineId, subId: sub.id,
        text: r.feeUp ? `${ymK(r.feeUp.ym)}부터 요금 ${r.feeUp.fee.toLocaleString('ko-KR')}원 — 그 전에 옮기기` : r.status === 'done' ? '혜택이 모두 끝남 — 번호이동 대상' : m?.ready ? `기준 이상 마지막 혜택(${ymK(r.untilYm)}) 받음 — 지금 옮길 곳 찾기` : `${ymK(r.untilYm)} 혜택 수령 후 번호이동` });
    }
  }
  const order = { overdue: 0, move: 1, pack: 2, due: 3, soon: 4 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || String(a.ym).localeCompare(String(b.ym)));
}
