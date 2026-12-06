// 행사 탭 'KT M 요금제 혜택': KT M 요금제에 붙은 가입 혜택(행사 게시판 밖). data/ktmplans.json(하루 1번 수집).
import { $, el } from './shell.mjs';

const K = { data: null, open: false, q: '', showAll: false };
const won = (v) => (v === null || v === undefined ? '?' : Number(v).toLocaleString('ko-KR'));
const COND = { none: '', friend: '[친구] ', bundle: '[결합] ', other: '[별도 조건] ' };

export async function loadKtm() {
  try { const r = await fetch('data/ktmplans.json', { cache: 'no-cache' }); K.data = r.ok ? await r.json() : null; } catch { K.data = null; }
}

export function renderKtm() {
  const box = $('ktmBox');
  if (!box) return;
  const d = K.data;
  box.hidden = !d?.items?.length;
  if (box.hidden) return;
  const at = new Date(d.checkedAt);
  $('ktmSum').textContent = `KT M 요금제 혜택 (요금제에 붙은 가입 혜택) · ${d.count}개`;
  const kw = K.q.trim();
  const items = d.items.filter((x) => !kw || x.name.includes(kw));
  const shown = K.showAll ? items : items.slice(0, 20);
  $('ktmNote').replaceChildren(
    `행사 게시판에 없는, KT M 요금제 화면의 '가입 혜택'입니다. 조건 없는 혜택 합이 큰 순. 확인 ${at.getMonth() + 1}/${at.getDate()} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}. `,
    Date.now() - at > 48 * 3600e3 ? el('strong', { text: '⚠️ 이틀 넘게 갱신 안 됨. ' }) : '',
    '지급 수단(M마켓 포인트·네이버페이 등)은 요금제 화면에 적혀 있지 않은 경우가 많아 상세 화면에서 확인하세요.',
  );
  $('ktmFind').value = K.q;
  $('ktmList').replaceChildren(...shown.map((x) => {
    const none = x.groups.flatMap((g) => g.lines).filter((l) => l.condition === 'none');
    const months = Math.max(0, ...none.map((l) => l.months ?? 0));
    return el('li', {}, el('details', {},
      el('summary', {},
        el('div', { class: 't', text: x.name }),
        el('div', { class: 's' },
          el('span', { class: 'badge', text: x.gen ?? '' }),
          el('strong', { text: `혜택 ${won(x.total)}원` }),
          el('span', { text: `월 ${won(x.fee)}원${x.base ? `(정가 ${won(x.base)}원)` : ''}` }),
          months > 1 ? el('span', { text: `최장 ${months}개월` }) : null)),
      el('div', { class: 'ktmdet' },
        ...x.groups.map((g) => el('div', {}, el('div', { class: 'lbl', text: g.title || '혜택' }),
          el('ul', {}, ...g.lines.map((l) => el('li', {}, `${COND[l.condition] ?? ''}${l.text}`, l.total && l.months > 1 ? ` = ${won(l.total)}원` : '', l.link ? el('a', { href: l.link, target: '_blank', rel: 'noopener noreferrer', text: ' 행사 보기' }) : ''))))),
        el('a', { class: 'btn ghost sm', href: x.url, target: '_blank', rel: 'noopener noreferrer', text: 'KT M 요금제 화면 열기' }))));
  }), ...(items.length > shown.length ? [el('li', {}, el('button', { type: 'button', class: 'linkbtn', text: `나머지 ${items.length - shown.length}개 더 보기`, onclick: () => { K.showAll = true; renderKtm(); } }))] : []));
}

export function initKtm() {
  $('ktmFind')?.addEventListener('input', (e) => { K.q = e.target.value; renderKtm(); });
}
