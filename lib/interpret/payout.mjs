// 지급 시점 해석 (설계 §4.4(b)). 원문은 항상 그대로 두고, 해석 결과를 따로 돌려준다.
// 날짜를 지어내지 않는다: '셋째 주', '20일경', '말경'은 정밀도 표시와 함께 그대로 남긴다.
import { clean, parseWon } from './text.mjs';

const WEEK = { 첫: 1, 둘: 2, 셋: 3, 넷: 4, 다섯: 5 };
const PART = { 초순: 'early', 중순: 'mid', 하순: 'late' };
const pad = (n) => String(n).padStart(2, '0');
const ym = (y, m) => `${y}-${pad(m)}`;
const validYm = (y, m) => m >= 1 && m <= 12 && y >= 2000 && y <= 2100;

// '10,000원 (2027-03 중순)' / '(2027년 3월 중순)' / '(27.3월 중순)' / '(27년 4월)'(12-22 KT M 피날레 바로유심)
// / '(26년 11월 23일) … (12월 23일)'(연도 생략은 앞 줄 연도, 달이 줄면 다음 해 — 헬로 8791) / '(2027-03)'
const ITEM_RE = /([\d,]+)\s*원\s*\(\s*(?:(\d{4})-(\d{1,2})|(\d{4})\s*년\s*(\d{1,2})\s*월|(\d{2})\.\s*(\d{1,2})\s*월|(?:(\d{2})\s*년\s*)?(\d{1,2})\s*월(?:\s*(\d{1,2})\s*일)?)\s*(초순|중순|하순)?\s*\)/g;

function parseItems(s) {
  const items = [];
  const warnings = [];
  let prevY = null; let prevMo = null;
  for (const m of s.matchAll(ITEM_RE)) {
    const yy = m[6] ?? m[8];
    let y = Number(m[2] ?? m[4] ?? (yy !== undefined ? 2000 + Number(yy) : NaN));
    const mo = Number(m[3] ?? m[5] ?? m[7] ?? m[9]);
    // '(12월 23일)'처럼 연도를 생략하면 앞 줄의 연도(달이 줄어들면 다음 해). 앞 줄이 없으면 해석하지 않음(지어내지 않음)
    if (m[9] !== undefined && m[8] === undefined) y = prevY === null ? NaN : (mo < prevMo ? prevY + 1 : prevY);
    if (!validYm(y, mo)) { warnings.push(`월 해석 불가 '${m[0]}'`); continue; }
    prevY = y; prevMo = mo;
    items.push({ amountWon: parseWon(m[1]), month: ym(y, mo), part: m[11] ? PART[m[11]] : null, ...(m[10] ? { day: Number(m[10]) } : {}), raw: m[0] });
  }
  return { items, rest: s.replace(ITEM_RE, ' ').trim(), warnings };
}

// 세부 규칙: 위에서부터 먼저 맞는 것을 떼어 낸다.
const RULES = [
  [/(\d{4})-(\d{1,2})-(\d{1,2})/, (m) => ({ date: `${m[1]}-${pad(m[2])}-${pad(m[3])}` })],
  [/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/, (m) => ({ date: `${m[1]}-${pad(m[2])}-${pad(m[3])}` })],
  [/(\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/, (m) => ({ date: `20${m[1]}-${pad(m[2])}-${pad(m[3])}` })],
  [/(\d{4})-(\d{1,2})(?![\d-])/, (m) => ({ month: ym(m[1], Number(m[2])) })],
  [/(\d{4})\s*년\s*(\d{1,2})\s*월/, (m) => ({ month: ym(m[1], Number(m[2])) })],
  [/(첫|둘|셋|넷|다섯)\s*째\s*주(\s*중)?/, (m) => ({ week: WEEK[m[1]] })],
  [/(\d)\s*주\s*차/, (m) => ({ week: Number(m[1]) })],
  [/말일\s*이내/, () => ({ by: 'month_end' })],
  [/말일/, () => ({ day: 'last', dayExact: true })],
  [/말\s*경?/, () => ({ part: 'end' })],
  [/(초순|중순|하순)/, (m) => ({ part: PART[m[1]] })],
  [/(\d{1,2})\s*일\s*경/, (m) => ({ day: Number(m[1]), dayExact: false })],
  [/(\d{1,2})\s*일/, (m) => ({ day: Number(m[1]), dayExact: true })],
];

function precisionOf(p) {
  if (p.anchor === 'explicit_list') return p.items.every((i) => i.part) ? 'approximate' : 'month';
  if (p.date) return 'exact';
  if (p.anchor === 'activation_day') return 'exact';
  if (p.day !== null && p.dayExact) return 'exact_day';
  if (p.day !== null || p.part) return 'approximate';
  if (p.week !== null) return 'week';
  if (p.by) return 'range';
  if (p.anchor) return 'month';
  return 'unknown';
}

/**
 * @param {string} raw 지급 칸 원문(시작 칸과 세부 칸을 공백으로 이어 붙인 것도 가능)
 * @returns {{raw, anchor, offset, date, month, day, dayExact, week, part, by, items, precision, warnings}}
 */
export function parsePayout(raw) {
  const out = { raw, anchor: null, offset: null, date: null, month: null, day: null, dayExact: null, week: null, part: null, by: null, items: [], precision: 'unknown', warnings: [] };
  let s = clean(raw);
  if (!s) { out.warnings.push('지급 칸 비어 있음'); return out; }

  if (ITEM_RE.test(s)) {
    ITEM_RE.lastIndex = 0;
    const r = parseItems(s);
    out.anchor = 'explicit_list';
    out.items = r.items;
    out.warnings.push(...r.warnings);
    s = r.rest;
  } else {
    let m;
    if ((m = s.match(/^M\s*\+\s*(\d+)/))) { out.anchor = 'activation_month'; out.offset = Number(m[1]); }
    else if ((m = s.match(/^(가입월|개통월)/))) { out.anchor = 'activation_month'; out.offset = 0; }
    else if ((m = s.match(/^익월/))) { out.anchor = 'activation_month'; out.offset = 1; }
    else if ((m = s.match(/^개통일\s*익일/))) { out.anchor = 'activation_day'; out.offset = 1; }
    else if ((m = s.match(/^개통일/))) { out.anchor = 'activation_day'; out.offset = 0; }
    if (m) s = s.slice(m[0].length).trim();
    else out.warnings.push('기준 시점(M+n·가입월 등) 없음');

    for (let guard = 0; s && guard < 10; guard++) {
      const hit = RULES.find(([re]) => re.test(s));
      if (!hit) break;
      const mm = s.match(hit[0]);
      const d = hit[1](mm);
      const clash = Object.entries(d).filter(([k]) => out[k] !== null && out[k] !== undefined);
      if (clash.length) {
        // 이미 같은 종류 값이 있으면 덮어쓰지 않고 경고 1건만 남긴다
        const same = clash.every(([k, v]) => out[k] === v);
        out.warnings.push(same ? `중복 표기 '${mm[0]}'` : `서로 다른 표기 '${mm[0]}'`);
      } else Object.assign(out, d);
      s = (s.slice(0, mm.index) + ' ' + s.slice(mm.index + mm[0].length)).trim();
    }
  }
  if (out.day !== null && typeof out.day === 'number' && (out.day < 1 || out.day > 31)) { out.warnings.push(`날짜 범위 밖 '${out.day}일'`); out.day = null; }
  if (out.date) {
    const [y, mo, d] = out.date.split('-').map(Number);
    const real = new Date(Date.UTC(y, mo - 1, d));
    if (!validYm(y, mo) || real.getUTCDate() !== d) { out.warnings.push(`날짜 해석 불가 '${out.date}'`); out.date = null; }
  }
  if (out.month && !validYm(Number(out.month.slice(0, 4)), Number(out.month.slice(5, 7)))) { out.warnings.push(`월 해석 불가 '${out.month}'`); out.month = null; }
  if (s) out.warnings.push(`해석 못 한 표기 '${s}'`);
  out.precision = precisionOf(out);
  return out;
}
