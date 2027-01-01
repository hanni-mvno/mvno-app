// 대기 요금제 탭: 쌀먹 행사가 없을 때 몇 달 머무는 '청구 100원 이하' 요금제(알뜰폰허브에서 2026-12-09에 받은 목록, 수집은 2027-01-02에 그만둠).
// 페이백으로 만든 체감 0원은 다루지 않는다. 화면 글자는 textContent로만 넣는다.
import { $, el } from './shell.mjs';
import { filterWait, discountUntil, blockedFor, lineNet, WAIT_MAX_FEE } from '../lib/waitplans.mjs';
import { linesForWait } from './lines-ui.mjs';

const W = { data: null, net: 'all', minMonths: 0, sort: 'months', q: '', loaded: false, lineId: '' };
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

function lineSelect() {
  const lines = linesForWait();
  if (!lines.length) return null;
  if (W.lineId && !lines.some((l) => l.id === W.lineId)) W.lineId = '';
  return el('label', { class: 'f' }, '옮길 회선(고르면 같은 통신사·같은 망 요금제는 빼고, 이동 달 기준으로 할인 끝 달을 보여 줌)',
    el('select', { 'aria-label': '옮길 회선', onchange: (ev) => { W.lineId = ev.target.value; renderWaitList(); } },
      el('option', { value: '', text: '고르지 않음' }),
      ...lines.map((l) => el('option', { value: l.id, selected: l.id === W.lineId, text: `${l.label}${l.carrier ? ` — ${l.carrier}` : ''}${l.network ? `(${l.network})` : ''}${l.moveYm ? ` · ${l.moveYm.slice(2, 4)}년 ${Number(l.moveYm.slice(5, 7))}월 이동` : ''}` }))));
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
    lineSelect(),
    el('input', { type: 'search', class: 'wq', placeholder: '브랜드·요금제 이름', 'aria-label': '브랜드·요금제 이름 찾기', value: W.q, oninput: (ev) => { W.q = ev.target.value; renderWaitList(); } }),
  );
  if (!d) {
    info.textContent = W.loaded ? '대기 요금제 목록이 없습니다.' : '불러오는 중…';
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
  const line = W.lineId ? linesForWait().find((l) => l.id === W.lineId) : null;
  const base = filterWait(d.items, { net: W.net, minMonths: W.minMonths, sort: W.sort, q: W.q });
  const shown = line ? base.filter((x) => !blockedFor(x, line)) : base;
  const hidden = base.length - shown.length;
  const at = d.checkedAt ? new Date(d.checkedAt) : null;
  const stale = at && Date.now() - at > 48 * 3600e3;
  info.replaceChildren(
    `${d.source?.name ?? '알뜰폰허브'} 요금제 ${won(d.total)}개 중 청구 ${WAIT_MAX_FEE}원 이하 ${won(d.count)}개 → 조건에 맞는 ${won(shown.length)}개. `,
    at ? `확인 ${at.getMonth() + 1}/${at.getDate()} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}. ` : '',
    stale ? el('strong', { text: '이 목록은 더 새로 받지 않습니다(알뜰폰허브 수집 그만둠) — 지금은 끝난 요금제가 있을 수 있어요. ' }) : '',
    line ? (hidden ? `이 회선과 같은 통신사·같은 망 ${hidden}개를 뺐습니다. ` : lineNet(line.network) ? '' : '이 회선은 망이 통신 3사 직접 가입이거나 비어 있어 빼지 않았습니다(회선 수정에서 망을 넣어 주세요). ') : '같은 통신사·같은 망끼리는 번호이동이 안 됩니다(위에서 옮길 회선을 고르면 자동으로 뺌). ',
    '할인 기간·요금은 가입 전에 링크에서 다시 확인하세요.',
  );
  const t = line?.moveYm && line.moveYm > today().slice(0, 7) ? `${line.moveYm}-01` : today();
  const when = t === today() ? '이번 달 가입 시' : `${t.slice(2, 4)}년 ${Number(t.slice(5, 7))}월 가입 시`;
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
          until ? el('span', { text: `(${when} ${ymText(until)}까지·대략)` }) : null),
        spec ? el('div', { class: 's', text: spec }) : null));
  }));
}

