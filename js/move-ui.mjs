// '옮길 곳' 화면: 위쪽 거르기와 한 목록(쌀먹 행사 + 0원대 요금제). 거르는 계산은 lib/moves.mjs.
// 화면 글자는 textContent로만 넣는다(el 도우미).
import { $, el } from './shell.mjs';
import { NO_FILTER, filterMoves, sortMoves, carrierCounts, cleanFilter } from '../lib/moves.mjs';
import { discountUntil } from '../lib/waitplans.mjs';
import { moreThanStay, endsBefore } from '../lib/fit.mjs';
import { linesForWait, preferLine, moveLabel, ymLabel, startSubFromPlan } from './lines-ui.mjs';

const PAGE = 30;
const SORTS = [['gain', '이득 큰 순'], ['gb', '데이터 많은 순'], ['months', '오래 쓰는 순'], ['date', '최신 행사 순']];
/** f 거르기, more 접은 칸 펼침, all 통신사 모두 보기, n 보여 줄 개수 */
const M = { f: { ...NO_FILTER }, sort: 'gain', lineId: '', more: false, all: false, n: PAGE, open: new Set(), items: [], picking: false, pickKind: 'all', threshold: 10000, onChange: () => {}, onSave: () => {} };
const KINDS = [['all', '전체'], ['event', '쌀먹 행사'], ['zero', '0원 요금제']];
const won = (v) => (v === null || v === undefined ? '?' : Number(v).toLocaleString('ko-KR'));
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${won(Math.abs(v))}`;
const ymShort = (ym) => `${ym.slice(2, 4)}년 ${Number(ym.slice(5, 7))}월`;
const line = () => (M.lineId ? linesForWait().find((l) => l.id === M.lineId) ?? null : null);

export const moveFilter = () => M.f;
/** 지금 '보기'에서 고른 것(회선에 넣을 곳을 고르는 중에는 따로) */
export const moveKind = (picking) => (picking ? M.pickKind : M.f.kind);
export function initMoves({ saved, threshold, onChange, onSave }) {
  Object.assign(M, { f: cleanFilter(saved?.f), sort: SORTS.some(([v]) => v === saved?.sort) ? saved.sort : 'gain', threshold, onChange, onSave });
}
export function setMoveThreshold(v) { M.threshold = v; }
/** 회선 화면의 '옮길 곳 찾기'에서 넘어올 때 */
export function setMoveLine(id) { M.lineId = id ?? ''; if (id) preferLine(id); M.n = PAGE; }

function change(o, { redraw = true } = {}) {
  Object.assign(M.f, o); M.n = PAGE;
  M.onSave({ f: { ...M.f, q: '' }, sort: M.sort });
  if (redraw) renderMoveFilter();
  M.onChange();
}
const chip = (text, on, fn) => el('button', { type: 'button', class: `chip${on ? ' on' : ''}`, 'aria-pressed': String(on), text, onclick: fn });
/** 한 줄: 왼쪽 이름 + 옆으로 넘기는 단추들 */
const row = (label, ...chips) => el('div', { class: 'mvf' }, el('span', { class: 'lbl', text: label }), el('div', { class: 'chips one', role: 'group', 'aria-label': label }, ...chips));
const pick = (label, field, options) => row(label, ...options.map(([v, t]) => chip(t, M.f[field] === v, () => change({ [field]: v }))));

function lineSelect() {
  const lines = linesForWait();
  if (!lines.length) return null;
  if (M.lineId && !lines.some((l) => l.id === M.lineId)) M.lineId = '';
  return el('div', {}, el('div', { class: 'mvf' }, el('span', { class: 'lbl', text: '회선' }),
    el('select', { 'aria-label': '옮길 회선', onchange: (ev) => { setMoveLine(ev.target.value); M.onChange(); } },
      el('option', { value: '', text: '옮길 회선 고르기(못 가는 곳 빼기)' }),
      ...lines.map((l) => el('option', { value: l.id, selected: l.id === M.lineId, text: [l.label, l.carrier, moveLabel(l)].filter(Boolean).join(' · ') })))),
    el('p', { id: 'mvLine', class: 'mvline', hidden: true }));
}
/** 고른 회선의 지금 형편 한 줄 */
function lineNote(n) {
  const stay = n.stay === null ? '' : `그대로 두면 월 ${signed(n.stay)}원`;
  if (n.state === 'later') return `${moveLabel(n)} 좋은 회선입니다 · 지금 옮기면 ${won(n.lose)}원을 못 받음`;
  if (n.state === 'next') return [`${ymLabel(n.untilYm)} 혜택을 받고 옮기기`, `그 뒤 ${stay}`].join(' · ');
  if (n.state === 'need') return `${n.need}을(를) 적으면 얼마나 더 이득인지 비교됩니다(회선 탭)`;
  if (n.state === 'none') return '진행 중 가입 기록이 없어 금액 비교는 못 합니다';
  return [moveLabel(n), stay].filter(Boolean).join(' · ');
}
function carrierRow() {
  const all = carrierCounts(M.items);
  const on = new Set(M.f.carriers);
  const list = M.all ? all : all.filter((c) => c.main || on.has(c.name));
  const toggle = (name) => () => change({ carriers: on.has(name) ? M.f.carriers.filter((c) => c !== name) : [...M.f.carriers, name] });
  const rest = all.length - list.length;
  const r = row('통신사', chip('전체', !on.size, () => change({ carriers: [] })), ...list.map((c) => chip(`${c.name} ${c.count}`, on.has(c.name), toggle(c.name))),
    rest || M.all ? chip(M.all ? '접기' : `+ ${rest}곳 더`, false, () => { M.all = !M.all; renderMoveFilter(); }) : null);
  if (M.all) r.lastChild.classList.remove('one');
  return r;
}
const MORE = ['kbps', 'call', 'months', 'net', 'gen', 'npay', 'fresh', 'mine'];
export function renderMoveFilter() {
  const box = $('moveFilter');
  const scroll = [...box.querySelectorAll('.chips')].map((c) => c.scrollLeft);
  const f = M.f;
  const search = el('input', { type: 'search', id: 'mvq', placeholder: '통신사·행사·요금제 이름 찾기', autocomplete: 'off', 'aria-label': '이름 찾기', value: f.q, oninput: (ev) => change({ q: ev.target.value }, { redraw: false }) });
  if (M.picking) {
    box.replaceChildren(row('보기', ...KINDS.map(([v, t]) => chip(t, M.pickKind === v, () => { M.pickKind = v; M.n = PAGE; renderMoveFilter(); M.onChange(); }))), search, carrierRow());
    return;
  }
  const more = MORE.filter((k) => f[k] !== NO_FILTER[k]).length;
  const any = more || f.kind !== 'all' || f.min !== null || f.gb || f.carriers.length || f.q;
  const mins = [...new Set([5000, 10000, 15000, 20000, M.threshold])].filter((n) => n > 0).sort((a, b) => a - b);
  const man = (n) => (n % 1000 ? `${won(n)}원` : n >= 10000 ? `${n / 10000}만` : `${n / 1000}천`);
  const flag = (k, t) => chip(t, f[k], () => change({ [k]: !f[k] }));
  box.replaceChildren(...[
    lineSelect(),
    pick('보기', 'kind', KINDS),
    pick('월 이득', 'min', [[null, '전체'], [0, '손해 없음'], ...mins.map((n) => [n, `${man(n)}+`])]),
    pick('데이터', 'gb', [[0, '전체'], [7, '7GB+'], [15, '15GB+'], [71, '71GB+'], [100, '100GB+']]),
    carrierRow(),
    el('div', { class: 'mvf mvlast' }, search,
      el('button', { type: 'button', class: `chip${more ? ' on' : ''}`, 'aria-expanded': String(M.more), text: `${M.more ? '접기' : '더 고르기'}${more ? ` ${more}` : ''}`, onclick: () => { M.more = !M.more; renderMoveFilter(); } })),
    M.more ? el('div', { class: 'mvmore' },
      pick('다 쓴 뒤', 'kbps', [[0, '전체'], [1000, '1Mbps+'], [3000, '3Mbps+'], [5000, '5Mbps+']]),
      pick('통화', 'call', [[0, '전체'], [100, '100분+'], [300, '300분+'], [Infinity, '무제한']]),
      pick('기간', 'months', [[0, '전체'], [6, '6개월+'], [7, '7개월+'], [12, '12개월+']]),
      pick('통신망', 'net', [['', '전체'], ['SKT', 'SKT'], ['KT', 'KT'], ['LG U+', 'LG U+']]),
      pick('세대', 'gen', [['', '전체'], ['5G', '5G'], ['LTE', 'LTE']]),
      row('이것만', flag('npay', '네이버페이'), flag('fresh', '새로·바뀐 것'), flag('mine', '내가 확정한 행사'))) : null,
    any ? el('button', { type: 'button', class: 'linkbtn', text: '고른 조건 모두 지우기', onclick: () => change({ ...NO_FILTER, carriers: [] }) }) : null,
  ].filter(Boolean));
  // 넘겨 둔 자리는 지키되, 고른 단추가 하나도 안 보이면 보이는 곳으로
  [...box.querySelectorAll('.chips')].forEach((c, i) => {
    c.scrollLeft = scroll[i] ?? 0;
    const on = [...c.querySelectorAll('.on')].map((b) => b.offsetLeft - c.offsetLeft);
    if (on.length && !on.some((x) => x >= c.scrollLeft - 1 && x < c.scrollLeft + c.clientWidth - 40)) c.scrollLeft = on[0] - 8;
  });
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

const badge = (text, cls = '') => el('span', { class: `badge ${cls}`, text });
/** 크게 보이는 금액: 이득이면 '월 +n원', 아니면 내는 돈 */
function money(p) {
  if (!p || p.gain === null) return el('b', { class: 'mvgain', text: '금액 모름' });
  return el('b', { class: `mvgain${p.gain >= M.threshold ? ' best' : p.gain > 0 ? ' pos' : ''}`, text: p.gain <= 0 && p.gain >= -1000 ? `월 ${won(-p.gain)}원 냄` : `월 ${signed(p.gain)}원` });
}
const monthsText = (p) => (p?.months === Infinity ? '평생' : p?.months ? `${p.months}개월` : '');

/** 고른 회선이 있으면 금액 옆에: 그대로 둘 때보다 얼마 더 */
function diff(p, ln) {
  const d = ln && p ? moreThanStay(p.gain, ln) : null;
  return d === null ? null : el('div', { class: `mvdiff ${d > 0 ? 'pos' : 'neg'}` }, '그대로 둘 때보다 ', el('b', { text: `월 ${signed(d)}원` }));
}

function eventRow({ m, pick: p, move }, ln) {
  const x = (p?.post ?? m).src; // 묶은 행사는 보여 주는 요금제가 든 글로
  const posts = m.posts ?? [];
  const title = m.plain ? '이벤트 코드 없이 가입' : (p?.post ?? m).title;
  const others = posts.filter((q) => q.src !== x);
  const best = (q) => Math.max(...m.plans.filter((a) => q.plans.some((b) => b.name === a.name && b.fee === a.fee)).map((a) => a.gain));
  return el('li', { class: x.ended ? 'ended' : '' },
    el('button', { type: 'button', 'aria-current': String(x.current), onclick: x.open },
      el('div', { class: 'mvtop' }, el('span', { class: 'mvcar', text: m.carrier }), m.code && m.posts ? badge(`코드 ${m.code}`, 'ev') : badge('행사', 'ev'), ...x.badges.map((b) => badge(b.text, b.cls)), p?.npay ? badge('네이버페이', 'okb') : null,
        move === 'check' ? badge('지금 회선과 같은 통신사 — 망 확인', 'warnb') : M.f.net && !m.net ? badge('망 확인', 'warnb') : null, endsBefore(ln, m.end) === 'over' ? badge(ln.state === 'next' ? '혜택 받기 전에 끝남' : '옮길 때엔 끝남', 'gray') : null),
      el('div', { class: 'mvnum' }, money(p), el('span', { text: [monthsText(p) && `${monthsText(p)} 유지`, x.period].filter(Boolean).join(' · ') })),
      diff(p, ln),
      el('div', { class: 't one', text: title }),
      p ? el('div', { class: 's2', text: [p.name, p.fee !== null && p.fee !== undefined ? `요금 ${won(p.fee)}원` : '', m.plans.length > 1 ? `요금제 ${m.plans.length}개 중` : ''].filter(Boolean).join(' · ') }) : null),
    others.length ? el('details', { class: 'mvposts', open: M.open.has(m.key), ontoggle: (ev) => { if (ev.target.open) M.open.add(m.key); else M.open.delete(m.key); } },
      el('summary', { text: m.plain ? `행사 글 ${others.length}개 더` : `같은 행사 글 ${others.length}개 더` }),
      ...others.map((q) => el('button', { type: 'button', 'aria-current': String(q.src.current), onclick: q.src.open }, el('span', { class: 't one', text: q.title }), el('b', { text: `월 ${signed(best(q))}원` })))) : null,
    x.ended ? el('span', { class: 'stamp', text: '행사종료' }) : null);
}
function planRow({ m, pick: p }, from, ln) {
  const x = m.src;
  const until = discountUntil(from, x.months);
  return el('li', { class: 'mvplan' },
    el('div', { class: 'mvtop' }, el('span', { class: 'mvcar', text: m.carrier }), m.zero ? badge('0원 요금제') : badge('요금제'), x.net ? badge([x.net, x.gen].filter(Boolean).join(' '), 'gray') : null, x.isNew ? badge('새로 나옴', 'new') : x.changes?.length ? badge('바뀜', 'warnb') : null),
    el('div', { class: 'mvnum' }, money(p), el('span', { text: x.months ? `${won(x.fee)}원 × ${x.months}개월 → 이후 ${won(x.after)}원` : `${won(x.fee)}원 평생${x.perks?.length && x.hold ? ` (이득은 ${x.hold}개월로 계산)` : ''}` })),
    diff(p, ln),
    el('div', { class: 't one', text: x.name }),
    el('div', { class: 's2', text: [x.data, x.call && `통화 ${x.call}`, until && `지금 가면 ${ymShort(until)}까지`].filter(Boolean).join(' · ') }),
    x.perks?.length ? el('div', { class: 's2', text: `혜택: ${x.perks.join(' / ')}` }) : null,
    x.note ? el('div', { class: 's2', text: x.note }) : null,
    ...(x.changes ?? []).map((c) => el('div', { class: 's2', text: `바뀐 점 — ${c}` })),
    el('button', { type: 'button', class: 'btn ghost fitgo', text: '이 요금제로 가입 기록', onclick: () => startSubFromPlan(x, m.carrier) }),
    el('div', { class: 'mvgo' }, ...x.places.map((q) => el('a', { href: q.url, target: '_blank', rel: 'noopener noreferrer', text: `${q.site} ↗` }))));
}

/**
 * 목록 그리기. items: lib/moves 항목(행사의 src = { open, badges, period, current, ended }).
 * @param {{picking: boolean, today: string, info: string[], empty: Node|null}} o
 */
export function renderMoves(items, { picking = false, today, info = [], empty = null }) {
  const redraw = M.picking !== picking || carrierCounts(items).map((c) => c.name + c.count).join() !== carrierCounts(M.items).map((c) => c.name + c.count).join() || !$('moveFilter').childElementCount;
  if (picking && !M.picking) M.pickKind = 'all';
  M.items = items; M.picking = picking;
  if (redraw) renderMoveFilter();
  renderSort();
  const ln = picking ? null : line();
  const note = $('mvLine');
  if (note) { note.hidden = !ln; note.textContent = ln ? lineNote(ln) : ''; }
  const r = picking ? filterMoves(items, { kind: M.pickKind, q: M.f.q, carriers: M.f.carriers }) : filterMoves(items, M.f, ln);
  const rows = sortMoves(r.rows, picking ? 'date' : M.sort);
  const ev = rows.filter((x) => x.m.kind === 'event').length;
  const from = ln?.moveYm && ln.moveYm > today.slice(0, 7) ? `${ln.moveYm}-01` : today;
  $('listInfo').textContent = [`${won(rows.length)}곳`, ev && ev < rows.length ? `행사 ${ev} · 요금제 ${rows.length - ev}` : '', r.blocked ? `같은 통신사·같은 망 ${r.blocked}곳 뺌` : '', r.unknown ? `값이 안 적혀 있어 빠진 것 ${r.unknown}` : '', ...info].filter(Boolean).join(' · ');
  $('eventList').replaceChildren(...rows.slice(0, M.n).map((x) => (x.m.kind === 'event' ? eventRow(x, ln) : planRow(x, from, ln))));
  if (!rows.length) $('eventList').replaceChildren(el('li', { class: 'empty' }, empty ?? '조건에 맞는 곳이 없습니다. 위에서 고른 조건을 넓혀 보세요.'));
  const left = rows.length - M.n;
  $('moreBtn').hidden = left <= 0;
  $('moreBtn').textContent = `더 보기 (${left}곳 남음)`;
  $('moreBtn').onclick = () => { M.n += PAGE; M.onChange(); };
}
