// 행사 상세의 '내 회선' 칸: 이 행사로 어느 회선이 갈 수 있는지(계산은 lib/fit.mjs).
import { el } from './shell.mjs';
import { eventFit, byFit } from '../lib/fit.mjs';
import { linesForWait, preferLine, moveLabel, ymLabel } from './lines-ui.mjs';

const won = (v) => Number(v).toLocaleString('ko-KR');
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const BADGE = { good: ['okb', '지금 가기 좋음'], open: ['gray', '갈 수 있음'], wait: ['warnb', '아직 아님'], worse: ['gray', '그대로가 나음'], check: ['warnb', '망 확인'], unknown: ['gray', '적을 것 있음'], no: ['gray', '못 감'] };
const COUNT = { wait: '아직 아님', worse: '그대로가 나음', check: '망 확인', unknown: '적을 것 있음', no: '못 감' };

/** 한 줄 까닭 */
function why(f, n, m) {
  const more = f.more === null ? '' : f.more > 0 ? `그대로 둘 때보다 월 ${won(f.more)}원 더 이득` : `그대로 두는 편이 월 ${won(-f.more)}원 더 이득`;
  const lose = f.lose ? `지금 옮기면 ${won(f.lose)}원을 못 받음` : '';
  if (f.kind === 'no') return [`지금도 ${n.carrier}(같은 망)라 번호이동이 안 됨`];
  if (f.kind === 'check') return [`지금도 ${n.carrier} — 망이 다를 때만 갈 수 있음`];
  if (f.kind === 'unknown') return [`${n.need}을(를) 적으면 비교됩니다`];
  if (f.kind === 'open') return ['가입 기록이 없어 금액 비교는 못 함'];
  if (f.kind !== 'wait') return [more, lose];
  const gift = `${ymLabel(n.untilYm)} 혜택${n.payBy ? `(${n.payBy}일쯤)` : ''}`;
  const when = f.ends === 'over' ? `${gift}을 받기 전에 이 행사가 끝남(${md(m.end)}까지)` : f.ends === 'tight' ? `${gift}을 받고 ${md(m.end)}까지 옮기면 가능${n.payBy ? '' : ' — 지급일을 확인하세요'}` : `${gift}을 받은 뒤 옮기기`;
  return n.state === 'next' && f.ends !== 'over' ? [when, more] : [lose, when];
}

/**
 * @param {HTMLElement} box 그릴 칸(숨김까지 여기서 정함)
 * @param {{carrier, net, gain, end}|null} m 행사(금액을 모르거나 끝났으면 null → 숨김)
 */
export function renderFit(box, m, onJoin) {
  const lines = m ? linesForWait() : [];
  box.hidden = !lines.length;
  if (!lines.length) { box.replaceChildren(); return; }
  const list = lines.map((n) => ({ n, f: eventFit(m, n) })).sort((a, b) => byFit(a.f, b.f));
  // 지금 움직일 수 있는 회선만 펼치고(회선이 열 개 넘는 경우), 나머지는 접어 둠
  const top = ({ n, f }) => f.kind === 'good' || f.kind === 'open' || (f.kind === 'wait' && n.state === 'next' && f.ends !== 'over' && f.more > 0);
  const row = ({ n, f }, big) => el('li', {},
    el('div', { class: 'fittop' }, el('b', { class: 'one', text: n.short }), el('span', { class: `badge ${BADGE[f.kind][0]}`, text: big && f.kind === 'wait' ? moveLabel(n) : BADGE[f.kind][1] })),
    ...why(f, n, m).filter(Boolean).map((t) => el('div', { class: 's2', text: t })),
    big ? el('button', { type: 'button', class: 'btn ghost fitgo', text: '이 회선으로 가입 기록', onclick: () => { preferLine(n.id); onJoin(); } }) : null);
  const good = list.filter(top); const rest = list.filter((x) => !top(x));
  const sum = Object.entries(COUNT).map(([k, t]) => [t, rest.filter((x) => x.f.kind === k).length]).filter(([, c]) => c).map(([t, c]) => `${t} ${c}`).join(' · ');
  const wasOpen = box.querySelector('details')?.open ?? false;
  box.replaceChildren(...[
    el('h3', { text: good.length ? `내 회선 ${lines.length}개 중 ${good.length}개가 갈 만함` : `내 회선 ${lines.length}개 중 지금 갈 만한 회선 없음` }),
    good.length ? el('ul', { class: 'fitlist' }, ...good.map((x) => row(x, true))) : null,
    rest.length ? el('details', { open: wasOpen }, el('summary', { text: `나머지 ${rest.length}개 — ${sum}` }), el('ul', { class: 'fitlist' }, ...rest.map((x) => row(x, false)))) : null].filter(Boolean));
}
