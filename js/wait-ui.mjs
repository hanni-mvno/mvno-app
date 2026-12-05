// 대기 요금제 탭: 쌀먹 행사가 없을 때 몇 달 머무는 '청구 100원 이하' 요금제(알뜰폰허브 목록, 하루 1번 수집).
// 페이백으로 만든 체감 0원은 다루지 않는다. 화면 글자는 textContent로만 넣는다.
import { $, el } from './shell.mjs';
import { filterWait, discountUntil, WAIT_MAX_FEE } from '../lib/waitplans.mjs';

const W = { data: null, net: 'all', minMonths: 0, sort: 'months', q: '', loaded: false };
const won = (v) => (v === null || v === undefined ? '?' : Number(v).toLocaleString('ko-KR'));
const ymText = (ym) => (ym ? `${ym.slice(2, 4)}년 ${Number(ym.slice(5, 7))}월` : '');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export async function loadWait() {
  try { const res = await fetch('data/waitplans.json', { cache: 'no-cache' }); W.data = res.ok ? await res.json() : null; } catch { W.data = null; }
  W.loaded = true;
}

function chipRow(id, label, options, cur, set) {
  return el('div', { class: 'chips', role: 'group', 'aria-label': label, id },
    ...options.map(([v, t]) => el('button', { type: 'button', class: `chip${v === cur ? ' on' : ''}`, 'aria-pressed': String(v === cur), text: t, onclick: () => { set(v); renderWait(); } })));
}

export function renderWait() {
  const box = $('waitFilters');
  const info = $('waitInfo');
  const list = $('waitList');
  if (!box) return;
  const d = W.data;
  box.replaceChildren(
    el('div', { class: 'lbl', text: '망' }),
    chipRow('waitNet', '망', [['all', '전체'], ['SKT', 'SKT'], ['KT', 'KT'], ['LG U+', 'LG U+']], W.net, (v) => { W.net = v; }),
    el('div', { class: 'lbl', text: '할인 기간' }),
    chipRow('waitMonths', '할인 기간', [[0, '전체'], [6, '6개월 이상'], [7, '7개월 이상'], [12, '12개월 이상']], W.minMonths, (v) => { W.minMonths = v; }),
    el('div', { class: 'lbl', text: '정렬' }),
    chipRow('waitSort', '정렬', [['months', '할인 길게'], ['after', '할인 뒤 싸게'], ['fee', '청구 싸게']], W.sort, (v) => { W.sort = v; }),
    el('input', { type: 'search', class: 'wq', placeholder: '브랜드·요금제 이름', 'aria-label': '브랜드·요금제 이름 찾기', value: W.q, oninput: (ev) => { W.q = ev.target.value; renderWaitList(); } }),
  );
  if (!d) {
    info.textContent = W.loaded ? '대기 요금제 목록이 아직 없습니다(수집이 하루 1번 받아 옵니다).' : '불러오는 중…';
    list.replaceChildren();
    return;
  }
  renderWaitList();
}

function renderWaitList() {
  const d = W.data;
  const info = $('waitInfo');
  const list = $('waitList');
  if (!d) return;
  const shown = filterWait(d.items, { net: W.net, minMonths: W.minMonths, sort: W.sort, q: W.q });
  const at = d.checkedAt ? new Date(d.checkedAt) : null;
  const stale = at && Date.now() - at > 48 * 3600e3;
  info.replaceChildren(
    `${d.source?.name ?? '알뜰폰허브'} 요금제 ${won(d.total)}개 중 청구 ${WAIT_MAX_FEE}원 이하 ${won(d.count)}개 → 조건에 맞는 ${won(shown.length)}개. `,
    at ? `확인 ${at.getMonth() + 1}/${at.getDate()} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}. ` : '',
    stale ? el('strong', { text: '⚠️ 이틀 넘게 갱신 안 됨. ' }) : '',
    '같은 통신사·같은 망끼리는 번호이동이 안 됩니다. 할인 기간·요금은 가입 전에 링크에서 다시 확인하세요.',
  );
  const t = today();
  if (!shown.length) { list.replaceChildren(el('li', { class: 'pad hint', text: '조건에 맞는 요금제가 없습니다. 망·할인 기간을 넓혀 보세요.' })); return; }
  list.replaceChildren(...shown.map((x) => {
    const until = discountUntil(t, x.months);
    const spec = [x.data && `데이터 ${x.data}`, x.call && `통화 ${x.call}`, x.sms && `문자 ${x.sms}`].filter(Boolean).join(' · ');
    return el('li', {},
      el('a', { class: 'waitrow', href: x.url, target: '_blank', rel: 'noopener noreferrer' },
        el('div', { class: 't', text: `${x.brand} · ${x.name}` }),
        el('div', { class: 's' },
          el('span', { class: 'badge', text: x.net ?? '' }),
          x.gen ? el('span', { class: 'badge', text: x.gen }) : null,
          x.hubOnly ? el('span', { class: 'badge', text: '허브 전용' }) : null,
          el('strong', { text: `월 ${won(x.fee)}원 × ${x.months ?? '?'}개월` }),
          el('span', { text: `→ 이후 ${won(x.after)}원` }),
          until ? el('span', { text: `(이번 달 가입 시 ${ymText(until)}까지·대략)` }) : null),
        spec ? el('div', { class: 's', text: spec }) : null));
  }));
}

