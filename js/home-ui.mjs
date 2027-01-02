// 홈: 앱을 열면 가장 먼저 볼 것만. 이번 달 받을 돈 → 지금 옮길 회선 → 회선 달력 → 챙길 혜택.
// 계산은 lib/board.mjs. 화면 글자는 textContent로만 넣는다(el 도우미).
import { $, el, icon, simIcon } from './shell.mjs';
import { lineBoard, monthNow, paysToDo } from '../lib/board.mjs';
import { homeData, payRow, lineName, moveLabel, goLine, addLine, bestFor, ymLabel } from './lines-ui.mjs';
import { moreThanStay } from '../lib/fit.mjs';

const won = (v) => Number(v).toLocaleString('ko-KR');
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${won(Math.abs(v))}`;
const mon = (ym) => `${Number(ym.slice(5, 7))}월`;
const H = { go: () => {}, deals: () => [], today: () => '', allMoves: false };
export function initHome(o) { Object.assign(H, o); }

const section = (title, more, ...kids) => el('section', { class: 'sec' }, el('div', { class: 'sechead' }, el('h2', { text: title }), more), ...kids);
const moreBtn = (text, fn) => el('button', { type: 'button', class: 'more', onclick: fn }, text, icon('next'));

/** 이번 달: 받을 돈, 받은 만큼 채워지는 칸(혜택 한 건이 한 칸), 요금을 뺀 이득 */
function hero(m) {
  const left = Math.max(0, m.plan - m.got);
  const segs = m.count && m.count <= 18 ? el('div', { class: 'segs' }, ...Array.from({ length: m.count }, (_, i) => el('i', { class: i < m.done ? 'on' : '' }))) : el('div', { class: 'segs bar' }, el('i', { class: 'on' }));
  if (segs.classList.contains('bar')) segs.firstChild.style.width = `${m.plan ? Math.round((m.got / m.plan) * 100) : 0}%`;
  return el('button', { type: 'button', class: 'sim hero homehero', onclick: () => H.go('summary') },
    el('span', { class: 'simtop' }, el('b', { text: `${mon(m.ym)}에 받을 혜택` })),
    el('p', { class: 'simbig' }, won(m.plan), el('small', { text: '원' })), el('span', { class: 'chipart', 'aria-hidden': 'true' }),
    segs,
    el('p', { class: 'simsub' }, m.count ? [el('b', { text: `${m.count}건 중 ${m.done}건 받음` }), left ? ` · ${won(left)}원 남음` : ' · 모두 받았습니다'] : '이번 달에 받을 혜택이 없습니다', m.other.length ? ` · ${m.other.map(([u, v]) => `${won(v)}${u}`).join(', ')}는 따로` : ''),
    m.net !== null ? el('p', { class: 'simsub netline' }, '요금을 빼면 ', el('b', { class: m.net > 0 ? 'lime' : '', text: `${signed(m.net)}원` }), m.unknown ? ` (모르는 회선 ${m.unknown}개 제외)` : '') : null);
}

/** 왜 지금 옮길 회선인지 한 문장 */
function why(n) {
  if (n.state === 'next') return `${ymLabel(n.untilYm)} 혜택을 받고${n.payBy ? `(${n.payBy}일쯤)` : ''} 옮기세요`;
  if (n.feeUp) return n.state === 'now' ? `${ymLabel(n.feeUp.ym)}부터 월 ${won(n.feeUp.fee)}원으로 오릅니다` : `${ymLabel(n.untilYm)}까지 월 ${won(n.sub.fee)}원, 언제든 옮길 수 있습니다`;
  if (n.state === 'free') return '받을 혜택이 없어 언제든 옮길 수 있습니다';
  return '남은 혜택이 기준보다 적습니다';
}
/** 가장 나은 곳 단추: 누르면 그 회선을 고른 채 옮길 곳으로 */
export function goButton(line, n) {
  const best = bestFor(n);
  const more = best ? moreThanStay(best.gain, n) : null;
  const good = best && (more === null || more > 0);
  const text = best === undefined ? '갈 곳 보기' : good ? ['옮기면 ', el('strong', { text: best.carrier })] : '그대로 두는 것보다 나은 곳이 없습니다';
  return el('button', { type: 'button', class: `gobtn${good && n.state === 'now' ? ' hot' : ''}`, onclick: () => H.go('events', { lineId: line.id }) },
    el('span', { class: 'one' }, text), el('span', { class: 'row' }, good ? el('b', { text: `월 ${signed(best.gain)}원` }) : null, icon('next')));
}
function moves(board) {
  const list = board.filter(({ now }) => ['now', 'next', 'free'].includes(now.state));
  if (!list.length) return null;
  const shown = H.allMoves ? list : list.slice(0, 4);
  return section(`옮길 회선 ${list.length}개`, list.length > 4 ? el('button', { type: 'button', class: 'more', text: H.allMoves ? '접기' : `${list.length - 4}개 더`, onclick: () => { H.allMoves = !H.allMoves; renderHome(); } }) : null,
    el('ul', { class: 'golist' }, ...shown.map(({ line, now }) => el('li', { class: 'go' },
      el('button', { type: 'button', class: 'gotop', onclick: () => goLine(line.id) }, simIcon(line.network),
        el('span', { class: 'x' }, el('span', { class: 'nm' }, lineName(line), line.owner ? el('span', { text: line.owner }) : null), el('br'), el('span', { class: 'wy', text: why(now) }))),
      goButton(line, now)))));
}

/** 회선 달력: 칸 안 숫자는 그달 받는 돈(만 원) */
function calendar(board) {
  const rows = board.filter(({ now }) => now.sub);
  if (!rows.length) return null;
  const man = (v) => (v ? String(Math.round(v / 1000) / 10) : '');
  const cell = (c, line) => el('span', { class: `cell ${c.kind}${c.level ? ` l${c.level}` : ''}`, title: `${ymLabel(c.ym)} ${c.kind === 'earn' ? `${won(c.gift)}원` : c.kind === 'move' ? '옮길 때' : c.kind === 'rest' ? '0원 요금제' : ''}`, 'aria-label': line ? `${lineName(line)} ${ymLabel(c.ym)} ${c.kind === 'earn' ? `${won(c.gift)}원 받음` : c.kind === 'move' ? '옮길 때' : c.kind === 'rest' ? '0원 요금제' : '비어 있음'}` : null }, c.kind === 'move' ? icon('swap') : c.kind === 'earn' ? man(c.gift) : '');
  const key = (kind, level, text) => el('span', {}, cell({ kind, level, gift: 0, ym: rows[0].cells[0].ym }), text);
  return section('회선 달력', null, el('div', { class: 'card' },
    el('div', { class: 'board' }, el('span'), ...rows[0].cells.map((c) => el('span', { class: 'mh', text: mon(c.ym) })),
      ...rows.flatMap(({ line, cells }) => [el('button', { type: 'button', class: 'bl', text: lineName(line), onclick: () => goLine(line.id) }), ...cells.map((c) => cell(c, line))])),
    el('div', { class: 'key' }, key('earn', 3, '받는 돈(만 원)'), key('move', 0, '옮길 달'), rows.some((r) => r.cells.some((c) => c.kind === 'rest')) ? key('rest', 0, '0원 요금제') : null)));
}

function pays(d) {
  const t = paysToDo(d.lines, d.subs, d.payouts, d);
  const list = (xs) => el('ul', { class: 'rows pays' }, ...xs.map((x) => payRow(x.p, { line: x.line, month: x.kind === 'overdue' })));
  return [
    t.late.length ? section(`지난달까지 못 받은 혜택 ${t.late.length}건`, null, list(t.late.slice(0, 5))) : null,
    t.pack.length ? section('쿠폰팩 고르기', null, list(t.pack)) : null,
    t.due.length ? section('이번 달에 받을 혜택', moreBtn(t.due.length > 7 ? `${t.due.length}건 모두` : '받을 돈', () => H.go('summary')), list(t.due.slice(0, 7))) : null];
}

/** 기준 금액을 넘는 행사 다섯 곳까지: 7일 안에 끝나는 것 먼저, 그다음 이득 큰 순 */
function deals(d) {
  const days = (end) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${d.today}T00:00:00Z`)) / 864e5);
  const all = H.deals().map((m) => ({ m, gain: Math.max(...m.plans.map((p) => p.gain).filter((g) => g !== null), -Infinity), left: /^\d{4}-\d{2}-\d{2}$/.test(m.end ?? '') ? days(m.end) : null }))
    .filter((x) => x.gain >= d.threshold).sort((a, b) => b.gain - a.gain);
  const soon = all.filter((x) => x.left !== null && x.left >= 0 && x.left <= 7);
  const list = [...soon, ...all.filter((x) => !soon.includes(x))].slice(0, 5);
  if (!list.length) return null;
  return section('눈여겨볼 행사', moreBtn('모두 보기', () => H.go('events')),
    el('ul', { class: 'rows' }, ...list.map(({ m, gain, left }) => el('li', {}, el('button', { type: 'button', class: 'deal', onclick: () => { H.go('events', { auto: false }); m.src.open(); } },
      left !== null && left >= 0 ? el('span', { class: `badge ${left <= 2 ? 'warnb' : 'gray'}`, text: left ? `D-${left}` : '오늘' }) : null,
      el('span', { class: 'x' }, el('span', { class: 'nm one', text: m.carrier }), el('br'), el('span', { class: 'wy one', text: m.plans.find((p) => p.gain === gain)?.name ?? '' })), el('span', { class: 'amt num', text: `월 ${signed(gain)}원` }))))));
}

export function renderHome() {
  const d = { ...homeData(), today: H.today() };
  const put = (id, kids) => $(id).replaceChildren(...kids.flat().filter(Boolean));
  if (!d.lines.length) {
    put('homeL', [el('div', { class: 'sim hero' }, el('p', { class: 'simnum', text: '회선을 등록하면 시작됩니다' }), el('p', { class: 'simsub', text: '이번 달 받을 돈과 옮길 때를 회선마다 알려 드립니다. 번호와 명의자는 이 폰에만 저장됩니다.' }), el('button', { type: 'button', class: 'btn block', text: '회선 등록', onclick: addLine }))]);
    put('homeR', [deals(d)]);
    return;
  }
  const board = lineBoard(d.lines, d.subs, d.payouts, d);
  put('homeL', [hero(monthNow(d.lines, d.subs, d.payouts, d)), moves(board), deals(d)]);
  put('homeR', [calendar(board), pays(d)]);
}
export { moveLabel };
