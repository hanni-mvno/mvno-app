// 화면용 순수 계산(브라우저·Node 공용). 화면(DOM)과 저장소를 모른다 — tests/view.test.mjs가 검사한다.
// PC판(A5) 서버의 /match 계산과 app.js의 월별 보기를 옮겨 왔다.
import { parseWon, clean } from '../lib/interpret/text.mjs';
import { matchPlan } from '../lib/match.mjs';
import { buildSchedule, windowDeadline } from '../lib/schedule.mjs';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 행사 기록(JSON) → matchPlan 입력 */
export function toMatchEvent(record) {
  return {
    plans: record.plans.map((p) => ({ name: p.name, priceWon: parseWon(p.priceRaw) })),
    benefits: record.benefits.map((b) => ({ name: b.name, payout: b.payout, amount: b.amount, count: b.count, total: b.total, targets: b.targets, kind: b.kind })),
  };
}

/**
 * 요금제 하나에 대한 혜택 판정 + 회차 + 사용량 기한.
 * @param {object} record 행사 기록
 * @param {number} planIndex
 * @param {{activationDate?: string|null, today?: string|null, decisions?: Record<string, boolean>}} [opt]
 */
export function computeMatch(record, planIndex, { activationDate = null, today = null, decisions = {} } = {}) {
  const act = activationDate && DATE_RE.test(activationDate) ? activationDate : null;
  const m = matchPlan(toMatchEvent(record), planIndex);
  const rows = m.rows.map((r) => {
    let schedule = null;
    try { schedule = buildSchedule(r.benefit, { activationDate: act }); } catch (e) { schedule = { rounds: [], open: false, warnings: [String(e.message || e)] }; }
    const saved = Object.prototype.hasOwnProperty.call(decisions, r.index) ? Boolean(decisions[r.index]) : null;
    return {
      index: r.index, name: r.name, result: r.result, basis: r.basis, notes: r.notes, warnings: r.warnings,
      autoChecked: r.checked, checked: saved === null ? r.checked : saved, decided: saved !== null,
      amount: { raw: r.benefit.amount.raw, value: r.benefit.amount.value, unit: r.benefit.amount.unit, medium: r.benefit.amount.medium, total: r.benefit.amount.totalValue },
      kindRaw: record.benefits[r.index]?.kind || '',
      payoutRaw: r.benefit.payout.raw, countRaw: r.benefit.count.raw, variable: r.benefit.variable,
      schedule,
    };
  });
  const deadlines = [];
  if (act) {
    for (const c of record.conditions || []) {
      if (c.type === 'usage' && c.spec?.window_days) deadlines.push({ raw: c.raw, ...windowDeadline(act, c.spec.window_days, { today }) });
    }
  }
  return { plan: m.plan, summary: m.summary, rows, deadlines };
}

const nextMonth = (ym) => { const [y, mo] = ym.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const relNum = (k) => (/^M\+(\d+)$/.test(k) ? Number(k.slice(2)) : Number.NaN);

/**
 * 체크한 혜택 → 월별 예정. 같은 단위끼리만 더한다(원·P·개를 섞지 않음).
 * '매월(종료 미정)'은 다른 혜택의 마지막 회차 월까지 이어서 보여 준다(개수를 확정하는 것은 아님).
 * @returns {{key: string, entries: string[], totals: Record<string, number>}[]}
 */
export function buildMonths(rows) {
  const picked = rows.filter((r) => r.checked && r.schedule?.rounds?.length);
  const months = new Map();
  const add = (key, text, amount, unit) => {
    if (!months.has(key)) months.set(key, { key, entries: [], totals: {} });
    const m = months.get(key);
    m.entries.push(`${text}${amount !== null && amount !== undefined ? ` ${amount.toLocaleString('ko-KR')}${unit ?? ''}` : ''}`);
    if (amount !== null && amount !== undefined && unit) m.totals[unit] = (m.totals[unit] ?? 0) + amount;
  };
  const lastClosed = picked.filter((r) => !r.schedule.open).flatMap((r) => r.schedule.rounds.map((rd) => rd.month)).filter(Boolean).sort().at(-1);
  for (const r of picked) {
    for (const rd of r.schedule.rounds) {
      add(rd.month ?? rd.rel ?? '미상', `${r.name} — ${rd.text}`, rd.amount, rd.unit);
      if (r.schedule.open && rd.month && lastClosed) {
        for (let mo = nextMonth(rd.month); mo <= lastClosed; mo = nextMonth(mo)) add(mo, `${r.name} — 매월 계속(종료 미정)`, rd.amount, rd.unit);
      }
    }
  }
  return [...months.values()].sort((a, b) => (Number.isNaN(relNum(a.key)) || Number.isNaN(relNum(b.key)) ? a.key.localeCompare(b.key) : relNum(a.key) - relNum(b.key)));
}

// ── 받기 위한 조건 ──
const OTHER_LABEL = { exclusive: '중복 불가', signup_deadline: '가입·개통 기한', expiry: '유효기간', medium_exception: '지급수단 예외', channel: '개통 경로', apply: '응모', choose_gift: '사은품 선택' };

/** 마케팅 동의 문장인지(동의 후보 중 사은품 지급과 직결되는 것) */
export const isMarketingConsent = (c) => c.type === 'consent' && /마케팅|광고\s*수신|혜택\s*정보/.test(clean(c.raw || ''));

/** 펼쳐 둘 핵심 조건: 사용량 발생·마케팅 동의·회선 유지(+코드·인원 조건) */
export const isMainCondition = (c) => c.type === 'usage' || isMarketingConsent(c) || ['retention', 'code', 'group_threshold'].includes(c.type);

export function conditionTitle(c) {
  if (c.type === 'usage') {
    const s = c.spec || {};
    const items = (s.any_of || s.all_of || s.unknown || []).map((i) => (i.metric === 'voice' ? `음성 ${i.min}분` : `데이터 ${i.min}${i.unit}`));
    const join = s.any_of ? ' 또는 ' : s.all_of ? ' 그리고 ' : ' ? ';
    return `사용량 발생: ${items.join(join)}${s.from_round ? ` (M+${s.from_round}회차부터)` : ''}${s.window_days ? `, ${s.window_days}일 이내` : ''}`;
  }
  if (isMarketingConsent(c)) return '마케팅 수신 동의';
  if (c.type === 'consent') return '동의';
  if (c.type === 'retention') return '회선 유지';
  if (c.type === 'code') return c.spec?.code ? `코드 입력: ${c.spec.code}` : '코드 입력';
  if (c.type === 'group_threshold') return `인원 조건: ${Number(c.spec?.min_people).toLocaleString('ko-KR')}명`;
  if (c.type === 'other') return OTHER_LABEL[c.spec?.kind] ?? '기타';
  return c.type;
}

/** 목록 검색: 제목·통신사·코드에 모든 단어가 들어 있는지 */
export function filterIndex(events, { q = '', slug = '', onlyKeys = null } = {}) {
  const words = clean(q).toLowerCase().split(/\s+/).filter(Boolean);
  return events.filter((e) => {
    if (slug && e.slug !== slug) return false;
    if (onlyKeys && !onlyKeys.has(e.key)) return false;
    const hay = clean(`${e.title} ${e.carrier} ${(e.codes || []).join(' ')}`).toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
