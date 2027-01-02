// '옮길 곳' 화면: 위쪽 거르기(알약 한 줄 → 아래에서 올라오는 고르기 창)와 한 목록(쌀먹 행사 + 0원대 요금제). 거르는 계산은 lib/moves.mjs.
// 화면 글자는 textContent로만 넣는다(el 도우미).
import { $, el, icon, sheet } from './shell.mjs';
import { NO_FILTER, filterMoves, sortMoves, carrierCounts, cleanFilter } from '../lib/moves.mjs';
import { discountUntil } from '../lib/waitplans.mjs';
import { moreThanStay, endsBefore } from '../lib/fit.mjs';
import { linesForWait, preferLine, moveLabel, ymLabel, startSubFromPlan } from './lines-ui.mjs';

const PAGE = 30;
const SORTS = [['gain', '이득 큰 순'], ['gb', '데이터 많은 순'], ['months', '오래 쓰는 순'], ['date', '최신 행사 순']];
/** f 거르기, n 보여 줄 개수, search 찾기 칸을 펼쳤는가, count 지금 조건에 맞는 곳 */
const M = { f: { ...NO_FILTER }, sort: 'gain', lineId: '', search: false, n: PAGE, count: 0, open: new Set(), items: [], picking: false, pickKind: 'all', threshold: 10000, onChange: () => {}, onSave: () => {} };
const KINDS = [['all', '전체'], ['event', '쌀먹 행사'], ['zero', '0원 요금제']];
const won = (v) => (v === null || v === undefined ? '?' : Number(v).toLocaleString('ko-KR'));
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${won(Math.abs(v))}`;
const line = () => (M.lineId ? linesForWait().find((l) => l.id === M.lineId) ?? null : null);

export const moveFilter = () => M.f;
/** 지금 '보기'에서 고른 것(회선에 넣을 곳을 고르는 중에는 따로) */
export const moveKind = (picking) => (picking ? M.pickKind : M.f.kind);
export function initMoves({ saved, threshold, onChange, onSave }) {
  Object.assign(M, { f: cleanFilter(saved?.f), sort: SORTS.some(([v]) => v === saved?.sort) ? saved.sort : 'gain', threshold, onChange, onSave });
}
export function setMoveThreshold(v) { M.threshold = v; }
/** 회선 화면·홈의 '옮길 곳 찾기'에서 넘어올 때 */
export function setMoveLine(id) { M.lineId = id ?? ''; if (id) preferLine(id); M.n = PAGE; }
/** 위쪽 돋보기 */
export function toggleMoveSearch() {
  M.search = !M.search;
  if (!M.search && M.f.q) change({ q: '' }); else renderMoveFilter();
  if (M.search) $('mvq')?.focus();
  return M.search;
}

function change(o, { redraw = true } = {}) {
  Object.assign(M.f, o); M.n = PAGE;
  M.onSave({ f: { ...M.f, q: '' }, sort: M.sort });
  if (redraw) renderMoveFilter();
  M.onChange();
}

// ── 고르기 창 ──
const man = (n) => (n % 1000 ? `${won(n)}원` : n >= 10000 ? `${n / 10000}만 원` : `${n / 1000}천 원`);
const MIN = () => [[null, '전체'], [0, '손해 없음'], ...[...new Set([5000, 10000, 15000, 20000, M.threshold])].filter((n) => n > 0).sort((a, b) => a - b).map((n) => [n, `${man(n)} 이상`])];
const GB = [[0, '전체'], [7, '7GB 이상'], [15, '15GB 이상'], [71, '71GB 이상'], [100, '100GB 이상']];
const MORE = [
  ['kbps', '데이터를 다 쓴 뒤 속도', [[0, '전체'], [1000, '1Mbps 이상'], [3000, '3Mbps 이상'], [5000, '5Mbps 이상']]],
  ['call', '통화', [[0, '전체'], [100, '100분 이상'], [300, '300분 이상'], [Infinity, '무제한']]],
  ['months', '유지 기간', [[0, '전체'], [6, '6개월 이상'], [7, '7개월 이상'], [12, '12개월 이상']]],
  ['net', '통신망', [['', '전체'], ['SKT', 'SKT'], ['KT', 'KT'], ['LG U+', 'LG U+']]],
  ['gen', '세대', [['', '전체'], ['5G', '5G'], ['LTE', 'LTE']]]];
const FLAGS = [['npay', '네이버페이를 주는 곳'], ['fresh', '새로 나왔거나 바뀐 것'], ['mine', '내가 확정한 행사']];
const opt = (text, sub, on, fn) => el('button', { type: 'button', 'aria-pressed': String(on), onclick: fn }, el('span', { class: 'x' }, text, sub ? el('small', { text: sub }) : null), el('b', { class: 'tick', text: '✓' }));
const showBtn = () => `${won(M.count)}곳 보기`;
/** 하나 고르고 바로 닫는 창 */
const pickOne = (title, field, options) => sheet(title, (close) => [el('div', { class: 'opts' }, ...options.map(([v, t]) => opt(t, '', M.f[field] === v, () => { change({ [field]: v }); close(); })))]);
function pickLine() {
  sheet('어느 회선을 옮길까요?', (close) => {
    const set = (id) => () => { setMoveLine(id); renderMoveFilter(); M.onChange(); close(); };
    return [el('div', { class: 'opts' }, opt('정하지 않음', '모든 곳을 보여 줍니다', !M.lineId, set('')),
      ...linesForWait().map((l) => opt(l.short, [l.carrier, moveLabel(l)].filter(Boolean).join(' · '), l.id === M.lineId, set(l.id))))];
  });
}
function pickCarriers() {
  sheet('통신사', (close, redraw) => {
    const on = new Set(M.f.carriers);
    const set = (v) => () => { change({ carriers: v }); redraw(); };
    return [el('div', { class: 'opts' }, opt('전체', '', !on.size, set([])),
      ...carrierCounts(M.items).map((c) => opt(c.name, `${c.count}곳`, on.has(c.name), set(on.has(c.name) ? M.f.carriers.filter((x) => x !== c.name) : [...M.f.carriers, c.name]))))];
  }, showBtn);
}
function pickMore() {
  sheet('더 고르기', (close, redraw) => {
    const chip = (t, on, o) => el('button', { type: 'button', class: `chip${on ? ' on' : ''}`, 'aria-pressed': String(on), text: t, onclick: () => { change(o); redraw(); } });
    return [...MORE.map(([k, t, os]) => el('div', { class: 'fgrp' }, el('h4', { text: t }), el('div', { class: 'chips' }, ...os.map(([v, n]) => chip(n, M.f[k] === v, { [k]: v }))))),
      el('div', { class: 'fgrp' }, el('h4', { text: '이것만 보기' }), el('div', { class: 'chips' }, ...FLAGS.map(([k, t]) => chip(t, M.f[k], { [k]: !M.f[k] }))))];
  }, showBtn);
}

const moreCount = () => [...MORE.map(([k]) => k), ...FLAGS.map(([k]) => k)].filter((k) => M.f[k] !== NO_FILTER[k]).length;
export function renderMoveFilter() {
  const box = $('moveFilter');
  const f = M.f;
  const old = box.querySelector('.chips')?.scrollLeft ?? 0;
  const kind = M.picking ? M.pickKind : f.kind;
  const setKind = (v) => () => { if (M.picking) { M.pickKind = v; M.n = PAGE; renderMoveFilter(); M.onChange(); } else change({ kind: v }); };
  const pill = (text, on, fn) => el('button', { type: 'button', class: `chip${on ? ' on' : ''}`, 'aria-haspopup': 'dialog', onclick: fn }, text, icon('down'));
  const label = (opts, v) => opts.find(([x]) => x === v)?.[1];
  const ln = line();
  const lines = M.picking ? 0 : linesForWait().length;
  const more = moreCount();
  const any = more || f.min !== null || f.gb || f.carriers.length || f.q;
  const car = f.carriers.length ? `${f.carriers[0]}${f.carriers.length > 1 ? ` 외 ${f.carriers.length - 1}` : ''}` : '통신사';
  const search = M.search || f.q ? el('input', { type: 'search', id: 'mvq', placeholder: '통신사, 행사, 요금제 이름', autocomplete: 'off', 'aria-label': '이름 찾기', value: f.q, oninput: (ev) => change({ q: ev.target.value }, { redraw: false }) }) : null;
  box.replaceChildren(...[
    search,
    el('div', { class: 'seg', role: 'group', 'aria-label': '보기' }, ...KINDS.map(([v, t]) => el('button', { type: 'button', 'aria-pressed': String(kind === v), text: t, onclick: setKind(v) }))),
    el('div', { class: 'chips one', role: 'group', 'aria-label': '거르기' },
      lines ? pill(ln ? ln.short : '옮길 회선', Boolean(ln), pickLine) : null,
      M.picking ? null : pill(f.min === null ? '월 이득' : label(MIN(), f.min), f.min !== null, () => pickOne('월 이득', 'min', MIN())),
      M.picking ? null : pill(f.gb ? label(GB, f.gb) : '데이터', Boolean(f.gb), () => pickOne('데이터', 'gb', GB)),
      pill(car, f.carriers.length > 0, pickCarriers),
      M.picking ? null : pill(more ? `더 고름 ${more}` : '더 고르기', more > 0, pickMore),
      any && !M.picking ? el('button', { type: 'button', class: 'linkbtn nowrap', text: '모두 지우기', onclick: () => change({ ...NO_FILTER, kind: f.kind, carriers: [] }) }) : null),
    el('p', { id: 'mvLine', class: 'mvline', hidden: true }),
  ].filter(Boolean));
  box.querySelector('.chips').scrollLeft = old;
}
/** 고른 회선의 지금 형편 한 줄 */
function lineNote(n) {
  const stay = n.stay === null ? '' : `그대로 두면 월 ${signed(n.stay)}원`;
  if (n.state === 'later') return `${moveLabel(n)} 좋은 회선입니다. 지금 옮기면 ${won(n.lose)}원을 못 받습니다`;
  if (n.state === 'next') return [`${ymLabel(n.untilYm)} 혜택을 받고 옮기기`, `그 뒤 ${stay}`].join(' · ');
  if (n.state === 'need') return `회선 탭에서 ${n.need}을(를) 적으면 얼마나 더 이득인지 나옵니다`;
  if (n.state === 'none') return '가입 기록이 없어 금액 비교는 못 합니다';
  return [moveLabel(n), stay].filter(Boolean).join(' · ');
}

function renderSort() {
  const sel = $('sortSel');
  if (!sel.childElementCount) {
    sel.append(...SORTS.map(([v, t]) => el('option', { value: v, text: t })));
    sel.addEventListener('change', () => { M.sort = sel.value; change({}, { redraw: false }); });
  }
  sel.value = M.sort;
  sel.hidden = M.picking;
}

// ── 목록 ──
const badge = (text, cls = '') => el('span', { class: `badge ${cls}`, text });
const keepText = (p) => (p?.months === Infinity ? '계속' : p?.months ? `${p.months}개월` : '');
/** 크게 보이는 금액: 이득이면 '월 +n원', 아니면 내는 돈 */
function money(p) {
  const keep = keepText(p) ? el('span', { class: 'keep', text: keepText(p) }) : null;
  if (!p || p.gain === null) return el('div', { class: 'mvgain low' }, el('b', { text: '금액 모름' }), keep);
  if (p.gain <= 0 && p.gain >= -1000) return el('div', { class: 'mvgain low' }, el('b', { text: `월 ${won(-p.gain)}원` }), el('span', { text: '냄' }), keep);
  return el('div', { class: `mvgain${p.gain >= M.threshold ? ' pos' : p.gain > 0 ? ' pos low' : ' low'}` }, el('b', { text: `${signed(p.gain)}원` }), el('span', { text: '월 이득' }), keep);
}
/** 고른 회선이 있으면 금액 아래에: 그대로 둘 때보다 얼마 더 */
function diff(p, ln) {
  const d = ln && p ? moreThanStay(p.gain, ln) : null;
  return d === null ? null : el('div', { class: `mvdiff${d > 0 ? ' pos' : ''}`, text: d > 0 ? `그대로 둘 때보다 월 ${won(d)}원 더 이득` : d < 0 ? `그대로 두는 편이 월 ${won(-d)}원 나음` : '그대로 둘 때와 같음' });
}

function eventRow({ m, pick: p, move }, ln) {
  const x = (p?.post ?? m).src; // 묶은 행사는 보여 주는 요금제가 든 글로
  const posts = m.posts ?? [];
  const others = posts.filter((q) => q.src !== x);
  const best = (q) => Math.max(...m.plans.filter((a) => q.plans.some((b) => b.name === a.name && b.fee === a.fee)).map((a) => a.gain));
  const over = endsBefore(ln, m.end) === 'over';
  return el('li', { class: x.ended ? 'ended' : '' },
    el('button', { type: 'button', class: 'mvb', 'aria-current': String(x.current), onclick: x.open },
      el('div', { class: 'mvtop' }, el('span', { class: 'mvcar', text: m.carrier }), el('span', { class: 'cd', text: m.code && m.posts ? m.code : m.plain ? '코드 없음' : '' }), ...x.badges.map((b) => badge(b.text, b.cls)),
        move === 'check' || (M.f.net && !m.net) ? badge('망 확인', 'warnb') : null),
      money(p), diff(p, ln),
      p ? el('div', { class: 's2 nm one', text: p.name }) : el('div', { class: 's2 nm one', text: m.title }),
      el('div', { class: 's2 one', text: [p && p.fee !== null && p.fee !== undefined ? `요금 ${won(p.fee)}원` : '', x.period, p?.npay ? '네이버페이' : '', m.plans.length > 1 ? `요금제 ${m.plans.length}개` : '', over ? (ln.state === 'next' ? '혜택 받기 전에 끝남' : '옮길 때엔 끝남') : ''].filter(Boolean).join(' · ') })),
    others.length ? el('details', { class: 'mvposts', open: M.open.has(m.key), ontoggle: (ev) => { if (ev.target.open) M.open.add(m.key); else M.open.delete(m.key); } },
      el('summary', { text: m.plain ? `행사 글 ${others.length}개 더` : `같은 행사 글 ${others.length}개 더` }),
      ...others.map((q) => el('button', { type: 'button', 'aria-current': String(q.src.current), onclick: q.src.open }, el('span', { class: 'one', text: q.title }), el('b', { text: `${signed(best(q))}원` })))) : null,
    x.ended ? el('span', { class: 'stamp', text: '끝난 행사' }) : null);
}
function planRow({ m, pick: p }, from, ln) {
  const x = m.src;
  const until = discountUntil(from, x.months);
  return el('li', { class: 'mvplan' },
    el('div', { class: 'mvtop' }, el('span', { class: 'mvcar', text: m.carrier }), el('span', { class: 'cd', text: [x.net, x.gen].filter(Boolean).join(' ') }), x.isNew ? badge('새로', 'new') : x.changes?.length ? badge('바뀜', 'warnb') : null, badge(m.zero ? '0원 요금제' : '요금제', 'gray')),
    money(p), diff(p, ln),
    el('div', { class: 's2 nm one', text: x.name }),
    el('div', { class: 's2', text: [x.data, x.call && `통화 ${x.call}`].filter(Boolean).join(' · ') }),
    el('div', { class: 's2', text: x.months ? `월 ${won(x.fee)}원${until ? `, ${ymLabel(until)}까지` : ` × ${x.months}개월`} · 이후 ${won(x.after)}원` : `월 ${won(x.fee)}원 계속${x.perks?.length && x.hold ? ` (이득은 ${x.hold}개월로 계산)` : ''}` }),
    x.perks?.length ? el('div', { class: 's2', text: x.perks.join(' / ') }) : null,
    x.note ? el('div', { class: 's2', text: x.note }) : null,
    ...(x.changes ?? []).map((c) => el('div', { class: 's2', text: `바뀐 점: ${c}` })),
    el('div', { class: 'acts2' }, el('button', { type: 'button', class: 'btn ghost sm fitgo2', text: '가입 기록 만들기', onclick: () => startSubFromPlan(x, m.carrier) }),
      ...x.places.map((q) => el('a', { class: 'btn ghost sm', href: q.url, target: '_blank', rel: 'noopener noreferrer' }, q.site, icon('out')))));
}

/**
 * 목록 그리기. items: lib/moves 항목(행사의 src = { open, badges, period, current, ended }).
 * @param {{picking: boolean, today: string, info: string[], empty: Node|null}} o
 */
export function renderMoves(items, { picking = false, today, info = [], empty = null }) {
  const redraw = M.picking !== picking || !$('moveFilter').childElementCount;
  if (picking && !M.picking) M.pickKind = 'all';
  M.items = items; M.picking = picking;
  if (redraw) renderMoveFilter();
  renderSort();
  const ln = picking ? null : line();
  const note = $('mvLine');
  if (note) { note.hidden = !ln; note.textContent = ln ? lineNote(ln) : ''; }
  const r = picking ? filterMoves(items, { kind: M.pickKind, q: M.f.q, carriers: M.f.carriers }) : filterMoves(items, M.f, ln);
  const rows = sortMoves(r.rows, picking ? 'date' : M.sort);
  M.count = rows.length;
  const from = ln?.moveYm && ln.moveYm > today.slice(0, 7) ? `${ln.moveYm}-01` : today;
  $('listInfo').textContent = [`${won(rows.length)}곳`, r.blocked ? `같은 통신사 ${r.blocked}곳 뺌` : '', r.unknown ? `값을 몰라 빠진 것 ${r.unknown}` : '', ...info].filter(Boolean).join(' · ');
  $('eventList').replaceChildren(...rows.slice(0, M.n).map((x) => (x.m.kind === 'event' ? eventRow(x, ln) : planRow(x, from, ln))));
  if (!rows.length) $('eventList').replaceChildren(el('li', { class: 'empty' }, empty ?? '조건에 맞는 곳이 없습니다. 고른 조건을 넓혀 보세요.'));
  const left = rows.length - M.n;
  $('moreBtn').hidden = left <= 0;
  $('moreBtn').textContent = `${won(left)}곳 더 보기`;
  $('moreBtn').onclick = () => { M.n += PAGE; M.onChange(); };
}
