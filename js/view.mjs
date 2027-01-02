// 화면용 순수 계산(브라우저·Node 공용). 화면(DOM)과 저장소를 모른다 — tests/view.test.mjs가 검사한다.
// PC판(A5) 서버의 /match 계산과 app.js의 월별 보기를 옮겨 왔다.
import { LOW_VALUE } from '../lib/interpret/reading.mjs';
import { parseWon, clean } from '../lib/interpret/text.mjs';
import { matchPlan } from '../lib/match.mjs';
import { buildSchedule, windowDeadline } from '../lib/schedule.mjs';
import { suggestKind } from '../lib/official/read.mjs';
import { indexSummary, interpretSummary, isNaverPay } from '../lib/interpret/profit.mjs';
import { SSALMEOK_THRESHOLD } from '../lib/interpret/benefit-class.mjs';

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
/** 종류 이름(하니 님이 고친 값 포함) → 금액 단위. 모르면 null */
export function unitFromKindLabel(label) {
  const t = String(label ?? '');
  if (/포인트|마켓/.test(t)) return 'P';
  if (/네이버\s*페이|N\s*pay|페이|상품권|현금|쿠폰|캐시/i.test(t)) return '원';
  return null;
}

export function computeMatch(record, planIndex, { activationDate = null, today = null, decisions = {}, usageDays = null, kinds = null } = {}) {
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
      kind: kinds ? kinds[r.index] ?? null : null,
      payoutRaw: r.benefit.payout.raw, countRaw: r.benefit.count.raw, variable: r.benefit.variable,
      inKind: Boolean(r.benefit.amount.inKind) || ['GB', 'MB'].includes(r.benefit.amount.unit),
      schedule,
    };
  });
  // 쌀먹 종류가 '기타'라 단위를 몰랐던 금액: 종류(고친 값·자동 제안)로 단위를 정해 합계에 넣는다
  for (const row of rows) {
    if (row.amount.unit || row.amount.value === null || row.amount.value === undefined) continue;
    const u = unitFromKindLabel(row.kind);
    if (!u) continue;
    row.amount.unit = u;
    row.amount.unitFrom = 'kind-label';
    for (const rd of row.schedule?.rounds ?? []) if (rd.unit === null && rd.amount !== null && rd.amount !== undefined) rd.unit = u;
  }
  const deadlines = [];
  if (act) {
    const days = Number(usageDays);
    if (Number.isInteger(days) && days > 0) deadlines.push({ raw: `사용량 기간 ${days}일`, days, ...windowDeadline(act, days, { today }) });
    else for (const c of record.conditions || []) {
      if (c.type === 'usage' && c.spec?.window_days) deadlines.push({ raw: c.raw, days: c.spec.window_days, ...windowDeadline(act, c.spec.window_days, { today }) });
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
    if (amount !== null && amount !== undefined) { const u = unit || '(단위 미상)'; m.totals[u] = (m.totals[u] ?? 0) + amount; }
  };
  // '매월(종료 미정)'은 현금성 혜택(데이터 같은 현물 제외)의 마지막 달까지만 이어 붙인다
  const closed = picked.filter((r) => !r.schedule.open);
  const cashClosed = closed.filter((r) => !r.inKind);
  const lastClosed = (cashClosed.length ? cashClosed : closed).flatMap((r) => r.schedule.rounds.map((rd) => rd.month)).filter(Boolean).sort().at(-1);
  for (const r of picked) {
    for (const rd of r.schedule.rounds) {
      add(rd.month ?? rd.rel ?? '미상', `${r.kind ? `${r.kind} · ` : ''}${r.name} — ${rd.text}`, rd.amount, rd.unit);
      if (r.schedule.open && rd.month && lastClosed) {
        for (let mo = nextMonth(rd.month); mo <= lastClosed; mo = nextMonth(mo)) add(mo, `${r.kind ? `${r.kind} · ` : ''}${r.name} — 매월 계속(종료 미정)`, rd.amount, rd.unit);
      }
    }
  }
  const out = [...months.values()];
  out.lastCash = lastClosed ?? null;
  return out.sort((a, b) => (Number.isNaN(relNum(a.key)) || Number.isNaN(relNum(b.key)) ? a.key.localeCompare(b.key) : relNum(a.key) - relNum(b.key)));
}

// ── 받기 위한 조건 ──
const OTHER_LABEL = { exclusive: '중복 불가', signup_deadline: '가입·개통 기한', expiry: '유효기간', medium_exception: '지급수단 예외', channel: '개통 경로', apply: '응모', choose_gift: '사은품 선택' };

/** 마케팅 동의 문장인지(동의 후보 중 사은품 지급과 직결되는 것) */
export const isMarketingConsent = (c) => c.type === 'consent' && (c.spec?.kind === 'marketing' || /마케팅|광고\s*수신|혜택\s*정보/.test(clean(c.raw || '')));

/** 펼쳐 둘 핵심 조건: 사용량 발생·마케팅 동의·회선 유지(+코드·인원 조건) */
export const isMainCondition = (c) => c.type === 'usage' || isMarketingConsent(c) || ['retention', 'code', 'group_threshold'].includes(c.type);

export function conditionTitle(c) {
  if (c.type === 'usage') {
    const s = c.spec || {};
    const items = (s.any_of || s.all_of || s.unknown || []).map((i) => (i.metric === 'voice' ? `음성 ${i.min}분` : `데이터 ${i.min}${i.unit}`));
    const join = s.any_of ? ' 또는 ' : s.all_of ? ' 그리고 ' : ' ? ';
    return `사용량 발생: ${items.join(join)}${s.from_round ? ` (M+${s.from_round}회차부터)` : ''}${s.window_days ? `, ${s.window_days}일 이내` : ''}${s.includes_suspension ? '(정지 기간 포함)' : ''}`;
  }
  if (isMarketingConsent(c)) return '마케팅 수신 동의';
  if (c.type === 'consent') return '동의';
  if (c.type === 'retention') {
    const ev = c.spec?.events?.length ? `: ${c.spec.events.join('·')} 시 제외` : '';
    return `회선 유지${ev}${c.spec?.suspension_once_excluded ? '(정지 1회도 제외)' : ''}`;
  }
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

// ── 쌀먹 + 공식 조건 합치기(W4) ──
/** 같은 종류끼리 짝짓는 열쇠. 짝이 없으면 null */
export function conditionCategory(c) {
  if (c.type === 'usage') return 'usage';
  if (isMarketingConsent(c)) return 'marketing';
  if (c.type === 'retention') return 'retention';
  if (c.type === 'code' && c.spec?.code) return `code:${clean(c.spec.code).replace(/\s+/g, '')}`;
  return null;
}

/** 공식 읽기 결과가 쓸 만한지: 'ok'(같은 기간) | 'other'(다른 회차) | null */
export function officialState(record) {
  const o = record.officialRead;
  if (!o || o.status !== 'ok' || !Array.isArray(o.conditions)) return null;
  return o.periodMatch === 'different' ? 'other' : 'ok';
}

/**
 * 받기 위한 조건 목록: 쌀먹 조건과 공식 조건을 같은 종류끼리 합친다.
 * key: 쌀먹은 기존과 같은 순번('0','1'…, 저장된 체크 유지), 공식만 있는 것은 'o0','o1'…
 * 공식이 다른 회차(기간이 안 겹침)면 합치지 않고 '공식(다른 회차)'로 따로 보여 준다.
 * @returns {{key: string, cond: object, source: '쌀먹'|'공식'|'둘 다', otherEdition: boolean, main: boolean, raws: {from: string, raw: string, heading: string}[]}[]}
 */
export function mergeConditions(record) {
  const items = (record.conditions || []).map((c, i) => ({ key: String(i), cond: c, source: '쌀먹', otherEdition: false, raws: [{ from: '쌀먹', raw: c.raw, heading: c.heading || '' }] }));
  const st = officialState(record);
  if (st) {
    (record.officialRead.conditions || []).forEach((c, j) => {
      const cat = conditionCategory(c);
      const raws = [{ from: '공식', raw: c.raw, heading: c.heading || '' }, ...(c.related || []).map((r) => ({ from: '공식', raw: r.raw, heading: r.heading || '' }))];
      const mate = st === 'ok' && cat ? items.find((it) => it.source === '쌀먹' && conditionCategory(it.cond) === cat) : null;
      if (mate) {
        mate.source = '둘 다';
        mate.raws.push(...raws);
        if (cat === 'usage') mate.daysFrom = mate.cond.spec?.window_days ? '쌀먹' : c.spec?.window_days ? '공식' : null;
        if (cat === 'usage') mate.cond = { ...mate.cond, spec: { ...c.spec, ...mate.cond.spec, ...(mate.cond.spec?.window_days ? {} : c.spec?.window_days ? { window_days: c.spec.window_days } : {}), ...(c.spec?.includes_suspension ? { includes_suspension: true } : {}) } };
        if (cat === 'retention') mate.cond = { ...mate.cond, spec: { ...mate.cond.spec, ...c.spec } };
        if (cat === 'marketing') mate.cond = { ...mate.cond, spec: { ...mate.cond.spec, kind: 'marketing', required: true } };
      } else {
        items.push({ key: `o${j}`, cond: c, source: '공식', otherEdition: st === 'other', raws });
      }
    });
  }
  return items.map((it) => ({ ...it, main: isMainCondition(it.cond) }));
}

/** 사용량 기간(일) 기본값: 쌀먹 → 같은 회차 공식 순. 다른 회차 공식 값은 hint로만 */
export function usageDaysDefault(items) {
  const u = items.filter((it) => it.cond.type === 'usage');
  const own = u.find((it) => !it.otherEdition && it.cond.spec?.window_days);
  const other = u.find((it) => it.otherEdition && it.cond.spec?.window_days);
  return {
    days: own ? own.cond.spec.window_days : null,
    from: own ? own.daysFrom ?? (own.source === '공식' ? '공식' : '쌀먹') : null,
    hint: !own && other ? `다른 회차 공식 글자: ${other.cond.spec.window_days}일` : null,
    hasUsage: u.length > 0,
  };
}

/** 혜택 종류: 하니 님이 고친 값 > 자동 제안(공식 글자는 같은 회차일 때만 씀) */
export function benefitKind(record, index, edited = {}) {
  const b = record.benefits[index];
  if (!b) return { label: '기타', source: '기본', candidates: [], officialOther: [], edited: false };
  const st = officialState(record);
  const sug = suggestKind(b, st === 'ok' ? record.officialRead : null);
  const own = edited && Object.prototype.hasOwnProperty.call(edited, index) ? String(edited[index] || '').trim() : '';
  return own ? { ...sug, label: own, source: '직접 수정', edited: true, suggested: sug.label } : { ...sug, edited: false, suggested: sug.label };
}

/** 공식 출처 표시 한 줄 */
export function officialBadge(record, fmtTime = (x) => x) {
  const o = record.officialRead;
  if (!o) return { text: '공식: 아직 안 읽음', cls: 'gray' };
  if (o.status === 'none') return { text: '공식: 웹 페이지 없음(모듈 없음)', cls: 'gray' };
  if (o.status === 'pending') return { text: '공식: 아직 안 읽음', cls: 'gray' };
  if (o.status !== 'ok') return { text: `공식: ${o.status === 'read_fail' ? '읽기 실패' : '접속 실패'}${o.lastError ? ` — ${o.lastError}` : ''}`, cls: 'warnb' };
  const fail = o.lastStatus && o.lastStatus !== 'ok' ? ` · 최근 재시도 실패(${o.lastError || o.lastStatus})` : '';
  const md = (d) => (d ? d.slice(5) : '?');
  if (o.periodMatch === 'different') return { text: `공식 페이지는 같은 주소에 지금 ${md(o.start)}~${md(o.end)} 회차를 보여 줌(지난 내용은 덮어써짐) — 이 행사(${md(record.startDate)}~${md(record.endDate)})와 기간이 달라 참고만${fail}`, cls: 'warnb' };
  const newer = o.currentStart && o.currentStart !== o.start ? ` · 공식에 새 회차 ${md(o.currentStart)}~${md(o.currentEnd)} 있음` : '';
  return { text: `공식 ✔ 이 회차 ${fmtTime(o.readAt)} 읽음${newer}${fail}`, cls: fail ? 'warnb' : 'okb' };
}

// ── 쌀먹 숫자(F-1): 월 평균 표시·거르기·정렬 ──
/** 하니 님 기준(2027-01-02): 월 평균 10,000원 이상이 쌀먹. 설정에서 바꿈 */
export const DEFAULT_THRESHOLD = SSALMEOK_THRESHOLD;
export const signed = (n) => (n === null || n === undefined ? '' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ko-KR')}`);

/** 목록 항목의 쌀먹 숫자: 목록(index.json)의 ss 우선, 없으면 행사 기록(summary)에서 계산 */
export const ssOf = (item, record = null) => item?.ss ?? (record ? indexSummary(record) : null);

/** 목록 한 줄에 붙일 표시. 기준 비교는 '친구초대 제외' 월 평균으로 한다 */
export function ssBadges(ss, threshold = DEFAULT_THRESHOLD) {
  if (!ss) return [];
  const out = [];
  if (ss.monthly !== null && ss.monthly !== undefined) {
    out.push({ text: `${ss.mine ? '내 요금제 ' : ''}월 ${signed(ss.monthly)}원`, cls: ss.monthly >= threshold ? 'okb' : 'gray', title: `친구초대·추천 혜택을 뺀 월 평균(${ss.mine ? `내가 고른 요금제 ${ss.plan}` : '쌀먹 1위 요금제'} 기준)` });
    out.push({ text: ss.friend > 0 ? `쌀먹 ${signed(ss.monthlyFull)} · ${ss.hold}개월` : `${ss.hold}개월`, cls: 'gray', title: ss.friend > 0 ? `쌀먹이 보여 주는 월 평균(친구초대 ${ss.friend.toLocaleString('ko-KR')}원 포함)` : '쌀먹 유지 개월' });
  } else {
    out.push({ text: `월 ${signed(ss.monthlyFull)}원(쌀먹)`, cls: 'warnb', title: '친구초대 제외 계산을 못 함 — 쌀먹 표시값' });
  }
  if (ss.naverPay > 0) out.push({ text: `네이버페이 ${ss.naverPay.toLocaleString('ko-KR')}원`, cls: 'okb', title: '그 요금제에서 네이버페이로 받는 합계(친구초대 제외)' });
  if (ss.warn > 0) out.push({ text: '⚠ 숫자 확인', cls: 'warnb', title: '쌀먹 숫자 검산에서 걸린 것이 있음 — 행사 상세에서 확인' });
  return out;
}

/**
 * 목록 거르기·정렬.
 * - minOnly: 친구초대 제외 월 평균이 기준 미만인 행사를 숨긴다. 숫자가 없는 행사는 판단할 수 없으므로 숨기지 않고
 *   그대로 보여 주며(쌀먹 페이지 모양이 바뀌어 읽기 실패해도 좋은 행사를 놓치지 않게), 개수(noNumber)를 알려 준다.
 *   친구초대 제외를 계산하지 못한 행사(monthly 없음)는 쌀먹 표시값으로 비교한다.
 * - npayOnly: 네이버페이를 주는 행사만.
 * - keep: 내가 검토·확정한 행사는 거르기에서 빼고 항상 보여 준다.
 * - sort 'avg': 친구초대 제외 월 평균 높은 순(숫자 없는 행사는 맨 뒤), 'date': 받은 순서 그대로.
 */
export function applyListView(events, { minOnly = false, npayOnly = false, activeOnly = false, today = null, sort = 'date', threshold = DEFAULT_THRESHOLD, keep = new Set() } = {}) {
  let noNumber = 0;
  let hiddenEnded = 0;
  let hiddenLow = 0;
  let hiddenNpay = 0;
  let out = events.filter((e) => {
    if (keep.has(e.key)) return true;
    const ss = e.ss ?? null;
    // 종료일이 오늘보다 앞이면 끝난 행사. 종료일을 모르면 숨기지 않는다
    if (activeOnly && today && e.endDate && e.endDate < today) { hiddenEnded++; return false; }
    if (minOnly) {
      if (!ss) noNumber++;
      else {
        const v = ss.monthly ?? ss.monthlyFull;
        if (v === null || v === undefined || v < threshold) { hiddenLow++; return false; }
      }
    }
    if (npayOnly && !(ss?.naverPay > 0)) { hiddenNpay++; return false; }
    return true;
  });
  if (sort === 'avg') {
    const val = (e) => e.ss?.monthly ?? e.ss?.monthlyFull ?? Number.NEGATIVE_INFINITY;
    out = [...out].sort((a, b) => val(b) - val(a) || b.startDate.localeCompare(a.startDate));
  }
  return { events: out, noNumber, hiddenLow, hiddenNpay, hiddenEnded };
}

/**
 * 공식 목록에서 찾은 '쌀먹에 없는 새 행사'(data/discovered.json) 화면용 정리.
 * 끝난 것은 뺀다. 마감 임박(남은 날 적은 순) 먼저 → 같으면 최근 시작 순. 제목에 네이버페이 말이 있으면 표시(제목 글자 기준 — 금액 확인 아님).
 */
export function discoveredView(data, { today, slug = '', q = '' } = {}) {
  const needle = String(q ?? '').trim().toLowerCase();
  const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
  const items = (data?.items ?? [])
    .filter((e) => (!slug || e.slug === slug) // 끝난 행사도 넘김 — 종료 칸(mergeRows)이 종료 뒤 7일까지 보여 줌(12-19)
      && (!needle || `${e.carrier} ${e.title} ${e.extId}`.toLowerCase().includes(needle)))
    .map((e) => ({ ...e, daysLeft: e.endDate && today ? days(today, e.endDate) : null, npayTitle: isNaverPay(e.title) }));
  items.sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || (b.startDate ?? '').localeCompare(a.startDate ?? ''));
  return { items, sources: (data?.sources ?? []).filter((s) => !knownUnreachable(s)), checkedAt: data?.checkedAt ?? null };
}

/**
 * 공식 새 행사 거르기(목록 화면). rows: { item, calc } — calc는 app.js newCalc 결과({ rd, calc, unknownKinds, upper, review }).
 * - 판독 전·실패(rd 없음)는 쌀먹인지 '모르는' 것이지 '아닌' 것이 아니므로 숨기지 않는다(01-02 하니 님. 12-19에는 제목에 네이버페이가 없으면 숨겼음).
 *   단 제목이 가전·로밍·단말 등 유심 가입과 무관하면(LOW_VALUE) 빼고 개수를 따로 알린다.
 * - 판독했는데 셀 사은품이 없으면(휴대폰 구매 조건·할인쿠폰뿐 등) 숨김.
 * - 분류 필요·검토 필요는 숫자가 일부 빠진 값이라 기준 미만이어도 남김(12-20 하니 님). 분류 필요는 모두 포함으로 쳐서 기준을 넘을 수 있을 때만.
 */
export function filterFresh(rows, { minOnly = false, npayOnly = false, threshold = DEFAULT_THRESHOLD } = {}) {
  const n = { pending: 0, unread: 0, low: 0, noGift: 0, offTopic: 0, noNpay: 0, npayUnknown: 0 };
  const out = rows.filter(({ item, calc }) => {
    if ((calc.unknownKinds.length > 0 && calc.upper !== null && calc.upper >= threshold) || calc.review.length > 0) { n.pending++; return true; }
    if (minOnly && calc.calc && calc.calc.recommend.avg < threshold) { n.low++; return false; }
    if (minOnly && calc.rd && !calc.calc) { n.noGift++; return false; }
    // 후기 이벤트는 제목에 네이버페이가 있어도 추첨·소액(01-02 원문 확인: KT M 908, SK세븐 b0a5)
    if (minOnly && !calc.rd && (item.official?.ai?.none || (LOW_VALUE.test(item.title ?? '') && (!item.npayTitle || /후기/.test(item.title ?? ''))))) { n.offTopic++; return false; }
    const npay = item.npayTitle || (calc.rd?.result?.benefits ?? []).some((b) => b.medium === '네이버페이');
    if (npayOnly && !npay) { if (calc.rd) n.noNpay++; else n.npayUnknown++; return false; }
    if (!calc.rd) n.unread++;
    return true;
  });
  return { rows: out, n };
}

/** 쌀먹 1위 요금제가 record.plans 중 몇 번째인지(이름 일치). 없으면 null */
export function bestPlanIndex(record) {
  const nums = planNumbers(record);
  const i = nums?.best ? (record.plans ?? []).findIndex((p) => p.name === nums.best.name) : -1;
  return i >= 0 ? i : null;
}

/** 행사 상세의 '요금제별 쌀먹 숫자' 표 자료. 숫자가 없으면 null */
/** 고른 요금제의 쌀먹 숫자(목록 배지용, ss와 같은 모양 + mine). 못 찾으면 null */
export function planSS(record, planIndex) {
  const nums = planNumbers(record);
  const name = record?.plans?.[planIndex]?.name;
  const x = nums && name ? nums.rows.find((r) => r.name === name) : null;
  return x ? { plan: x.name, hold: x.hold, monthlyFull: x.monthlyFull, monthly: x.monthly, friend: x.friend, naverPay: x.naverPay, warn: 0, mine: true } : null;
}

export function planNumbers(record) {
  const r = interpretSummary(record?.summary, record?.benefits ?? []);
  return r.ok && r.rows.length ? r : null;
}

// ── 진행·종료 판정과 한 줄 목록(12-19 하니 님: 쌀먹·쌀먹에 없음 섹션 나누지 말고 최신 순 한 목록, 종료는 아래 칸에 도장) ──
import { dayDiff, eventStatus, ssEventStatus, newEventStatus, statusLabel, knownUnreachable } from '../lib/analyze/status.mjs';

export { eventStatus, ssEventStatus, newEventStatus, statusLabel };

/**
 * 쌀먹 목록과 공식 새 행사를 한 목록으로: 진행(최신 시작일 순 또는 월 평균 순) + 종료(종료일 최근 순).
 * rows: { kind: 'ss'|'new', item, st, start, avg }. 공식 새 행사는 종료 뒤 graceDays일까지만 종료 칸에 남긴다.
 * splitEnded=false면 종료 행사도 진행 목록에 섞음(도장은 그대로).
 */
export function mergeRows({ ss = [], fresh = [], today, sort = 'date', splitEnded = true, graceDays = 7 }) {
  const rows = [
    ...ss.map((item) => ({ kind: 'ss', item, st: ssEventStatus(item, today), start: item.startDate ?? '', avg: item.ss?.monthly ?? item.ss?.monthlyFull ?? null })),
    ...fresh.map((x) => ({ kind: 'new', item: x.item ?? x, st: newEventStatus(x.item ?? x, today), start: (x.item ?? x).startDate ?? '', avg: x.avg ?? null })),
  ].filter((r) => !(r.kind === 'new' && r.st.state === 'ended' && today && r.st.end && dayDiff(r.st.end, today) > graceDays));
  // 같은 날 시작이면 월 이득을 아는 행사 먼저(01-02: 판독 전 행사가 그 사이에 끼지 않게)
  const byDate = (a, b) => b.start.localeCompare(a.start) || (a.avg === null) - (b.avg === null);
  const byAvg = (a, b) => (b.avg ?? Number.NEGATIVE_INFINITY) - (a.avg ?? Number.NEGATIVE_INFINITY) || byDate(a, b);
  const live = rows.filter((r) => !splitEnded || r.st.state !== 'ended').sort(sort === 'avg' ? byAvg : byDate);
  const ended = splitEnded ? rows.filter((r) => r.st.state === 'ended').sort((a, b) => (b.st.end ?? '').localeCompare(a.st.end ?? '') || byDate(a, b)) : [];
  return { live, ended };
}

/**
 * 수집 알림을 어디에 보일지(2027-01-02 하니 님: 정상이면 행사 탭에 안 떠야 함).
 *  events 행사 탭 위 — 행사 목록·금액이 틀릴 수 있는 진짜 고장만 / log 설정 탭 — 진행 안내, 금액이 원래 없는 안내 글 / none 안 보임 — 그만둔 알뜰폰허브 수집
 */
export function healthPlace(w) {
  const t = String(w?.text ?? '');
  if (/^대기 요금제/.test(t)) return 'none';
  if (/^우리WON모바일 공식 목록 확인 실패\(시간 초과/.test(t)) return 'log'; // 01-02 수집 자료에 이미 경고로 적힌 것(다음 수집부터는 info)
  if (w?.level !== 'warn' || /^판독 불완전/.test(t)) return 'log';
  return 'events';
}
