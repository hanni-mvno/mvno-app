// 개통일 → 회차 미리보기 (설계 §7). 미리보기는 저장하지 않는다(실제 회차는 B단계에서 회선별로 생성).
// 원칙: 원문 정밀도 그대로 표시('셋째 주 중', '20일경'), 날짜를 지어내지 않음, 열린 회차는 개수를 만들지 않음.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEK_NAME = ['', '첫째', '둘째', '셋째', '넷째', '다섯째'];
const PART_NAME = { early: '초순', mid: '중순', late: '하순', end: '말경' };

export function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);

function checkDate(activationDate) {
  if (activationDate === null || activationDate === undefined || activationDate === '') return null;
  if (!DATE_RE.test(activationDate) || Number.isNaN(Date.parse(`${activationDate}T00:00:00Z`)) || addDays(activationDate, 0) !== activationDate) {
    throw new Error(`개통일 형식 오류 '${activationDate}' (YYYY-MM-DD)`);
  }
  return activationDate;
}

/** 지급 해석 결과의 세부 표기(일·주·순) → 표시 문구. 첫 회차에만 명시 날짜를 붙인다. */
function detailText(p) {
  if (p.day === 'last') return '말일';
  if (typeof p.day === 'number') return `${p.day}일${p.dayExact ? '' : '경'}`;
  if (p.week) return `${WEEK_NAME[p.week] ?? `${p.week}번째`} 주 중`;
  if (p.by === 'month_end') return '말일까지';
  if (p.part) return PART_NAME[p.part] ?? '';
  return '';
}

/**
 * @param {ReturnType<import('./interpret/benefit.mjs').interpretBenefit>} ib 해석된 혜택
 * @param {{activationDate?: string|null}} opt
 * @returns {{rounds: {round, rel, month, date, text, precision, amount, unit}[], open: boolean, warnings: string[]}}
 */
export function buildSchedule(ib, { activationDate = null } = {}) {
  const act = checkDate(activationDate);
  const p = ib.payout;
  const amount = ib.amount?.value ?? null;
  const unit = ib.amount?.unit ?? null;
  const warnings = [];
  const rounds = [];
  const open = !!ib.count?.open;
  const n = ib.count?.n ?? null;

  if (p.anchor === 'explicit_list') {
    p.items.forEach((it, i) => rounds.push({
      round: i + 1, rel: null, month: it.month, date: null,
      text: `${it.month}${it.part ? ' ' + PART_NAME[it.part] : ''}`, precision: it.part ? 'approximate' : 'month',
      amount: it.amountWon ?? amount, unit: it.amountWon !== null && it.amountWon !== undefined ? '원' : unit,
    }));
    return { rounds, open: false, warnings };
  }
  if (p.anchor === null) {
    warnings.push('지급 기준 시점을 해석하지 못해 회차를 만들 수 없음');
    return { rounds, open, warnings };
  }
  if (n === null && !open) {
    warnings.push('횟수를 몰라 회차를 만들 수 없음');
    return { rounds, open, warnings };
  }

  const M = act ? act.slice(0, 7) : null;
  let first = { month: null, date: null };
  if (p.anchor === 'activation_month') {
    first.month = M ? addMonths(M, p.offset) : null;
  } else if (p.anchor === 'activation_day') {
    first.date = act ? addDays(act, p.offset) : null;
    first.month = first.date ? first.date.slice(0, 7) : null;
  }
  // 명시 날짜·월이 있으면 개통일로 계산한 월과 대조(설계 §4.4(b))
  const statedMonth = p.date ? p.date.slice(0, 7) : p.month;
  if (statedMonth && first.month && statedMonth !== first.month) {
    warnings.push(`충돌: 원문은 ${statedMonth}, 개통일로 계산하면 ${first.month} — 원문 표기를 확인할 것`);
  }

  const detail = detailText(p);
  const total = open ? 1 : n;
  for (let i = 0; i < total; i++) {
    const rel = p.anchor === 'activation_month' ? `M+${p.offset + i}` : (i === 0 ? `개통일+${p.offset}일` : `개통 후 ${i + 1}회차`);
    const month = first.month ? addMonths(first.month, i) : null;
    let date = null;
    let precision = p.precision;
    let text;
    if (i === 0 && p.date && !warnings.some((w) => w.startsWith('충돌'))) { date = p.date; text = p.date; }
    else if (i === 0 && first.date) { date = first.date; text = first.date; }
    else if (i > 0 && (p.date || p.anchor === 'activation_day')) {
      // 첫 회차 날짜만 명시된 경우: 이후 회차는 월만 표시(날짜를 지어내지 않음)
      precision = 'month'; text = month ?? rel;
    } else text = [month ?? rel, detail].filter(Boolean).join(' ');
    rounds.push({ round: i + 1, rel, month, date, text, precision, amount, unit });
  }
  if (open) rounds[0].text += ' (이후 매월, 종료 미정)';
  if (!act) warnings.push('개통일 없음 — 상대 회차(M+n)만 표시');
  return { rounds, open, warnings };
}

/**
 * 사용 조건 기한(SK세븐 등): 개통일 포함 N일째 날짜와 오늘 기준 남은 일수.
 * @param {string} activationDate @param {number} days @param {{includesStart?: boolean, today?: string}} opt
 */
export function windowDeadline(activationDate, days, { includesStart = true, today } = {}) {
  const act = checkDate(activationDate);
  if (!act) return { deadline: null, remaining: null };
  const deadline = addDays(act, includesStart ? days - 1 : days);
  return { deadline, remaining: today ? daysBetween(today, deadline) : null };
}

/**
 * 여러 혜택 회차를 월별로 모은다. 같은 단위끼리만 더하고(원+원, P+P), 단위가 다르면 따로 둔다.
 * 단위 미상(null)은 합계에 넣지 않는다.
 * 열린 회차(매월, 종료 미정)는 throughMonth까지 매달 '계속' 항목으로 보여 준다(개수를 확정하지 않음, open 표시).
 * @param {{name: string, schedule: ReturnType<typeof buildSchedule>}[]} items
 * @param {{throughMonth?: string}} [opt] 보기 끝 월(YYYY-MM). 없으면 닫힌 회차의 마지막 월까지.
 */
export function monthView(items, { throughMonth } = {}) {
  const months = new Map();
  const add = (key, entry) => {
    if (!months.has(key)) months.set(key, { month: key, entries: [], totals: {} });
    const m = months.get(key);
    m.entries.push(entry);
    if (entry.amount !== null && entry.unit) m.totals[entry.unit] = (m.totals[entry.unit] ?? 0) + entry.amount;
  };
  const closedMonths = items.flatMap(({ schedule }) => (schedule.open ? [] : schedule.rounds.map((r) => r.month).filter(Boolean)));
  const end = throughMonth ?? closedMonths.sort().at(-1) ?? null;
  for (const { name, schedule } of items) {
    for (const r of schedule.rounds) {
      add(r.month ?? r.rel ?? '미상', { name, text: r.text, amount: r.amount, unit: r.unit, open: schedule.open });
      if (schedule.open && r.month && end) {
        for (let mo = addMonths(r.month, 1); mo <= end; mo = addMonths(mo, 1)) {
          add(mo, { name, text: `${mo} (매월 계속, 종료 미정)`, amount: r.amount, unit: r.unit, open: true });
        }
      }
    }
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}
