// 대기 요금제 탭: 쌀먹 행사가 없을 때 몇 달 머무는 0원대 요금제.
// 목록은 비공개 저장소에 있어 폰에 넣어 둔 '읽기 전용 열쇠'로 받는다. 열쇠와 받은 목록은 이 폰에만 두고 백업 파일에도 넣지 않는다.
// 화면 글자는 textContent로만 넣는다.
import { $, el, toast } from './shell.mjs';
import { Store } from './store.mjs';
import { filterWait, discountUntil, blockedFor, lineNet, readWait, waitError, WAIT_API, WAIT_KEY_PAGE, WAIT_REPO, WAIT_STALE_H } from '../lib/waitplans.mjs';
import { linesForWait } from './lines-ui.mjs';

const KEY = 'waitKey';
const SAVED = 'waitList';
const REST = 10 * 60e3; // 탭을 열 때마다 받지 않게 10분은 쉼
const W = { data: null, key: null, error: null, loaded: false, gotAt: 0, show: 'all', net: 'all', minMonths: 0, minGb: 0, freeCall: false, sort: 'gain', q: '', lineId: '', more: false };
const won = (v) => (v === null || v === undefined ? '?' : Number(v).toLocaleString('ko-KR'));
const ymText = (ym) => (ym ? `${ym.slice(2, 4)}년 ${Number(ym.slice(5, 7))}월` : '');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

async function fetchWait(key) {
  let res;
  try { res = await fetch(WAIT_API, { cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${key}` } }); } catch { return { error: waitError(0) }; }
  if (!res.ok) return { error: waitError(res.status) };
  const data = readWait(await res.json().catch(() => null));
  return data ? { data } : { error: '받은 목록의 모양이 달라 읽지 못했습니다.' };
}

export async function loadWait({ force = false } = {}) {
  if (!W.loaded) {
    W.key = (await Store.get(KEY).catch(() => null)) || null;
    W.data = W.key ? readWait(await Store.get(SAVED).catch(() => null)) : null;
    W.loaded = true;
  }
  if (!W.key || (!force && Date.now() - W.gotAt < REST)) return;
  const r = await fetchWait(W.key);
  W.error = r.error ?? null;
  if (r.data) { W.data = r.data; W.gotAt = Date.now(); await Store.set(SAVED, r.data).catch(() => {}); }
}

async function connect(input, btn) {
  const key = input.value.trim();
  if (!key) { toast('열쇠를 붙여 넣어 주세요'); input.focus(); return; }
  if (!/^[\x21-\x7e]+$/.test(key)) { W.error = '열쇠에 들어갈 수 없는 글자가 있습니다. 처음부터 끝까지 다시 복사해 주세요.'; renderWait(); return; }
  btn.disabled = true; btn.textContent = '확인 중…';
  const r = await fetchWait(key);
  if (r.error) { W.error = r.error; renderWait(); return; }
  Object.assign(W, { key, data: r.data, error: null, gotAt: Date.now() });
  await Promise.all([Store.set(KEY, key), Store.set(SAVED, r.data)]).catch(() => toast('저장 실패 — 저장 공간을 확인하세요'));
  toast(`연결했습니다. 요금제 ${r.data.items.length}개를 받았습니다`);
  renderWait();
}
async function disconnect() {
  await Promise.all([Store.del(KEY), Store.del(SAVED)]).catch(() => {});
  Object.assign(W, { key: null, data: null, error: null, gotAt: 0 });
  toast('이 폰에서 열쇠와 받은 목록을 지웠습니다');
  renderWait();
}

/** 열쇠를 넣기 전(또는 바꿀 때) 안내 */
function keyForm() {
  const input = el('input', { type: 'password', class: 'wq', autocomplete: 'off', spellcheck: 'false', placeholder: 'github_pat_…', 'aria-label': '읽기 전용 열쇠' });
  const btn = el('button', { type: 'button', class: 'btn block', text: '연결하기', onclick: () => connect(input, btn) });
  return [
    el('p', { class: 'hint', text: '목록이 비공개라서 읽기 전용 열쇠를 한 번 넣어야 합니다. 열쇠는 이 폰에만 저장되고 백업 파일에는 들어가지 않습니다.' }),
    el('ol', { class: 'hint' },
      el('li', {}, el('a', { href: WAIT_KEY_PAGE, target: '_blank', rel: 'noopener noreferrer', text: 'GitHub 열쇠 만들기 화면' }), '을 엽니다. 이름과 권한은 미리 채워져 있습니다.'),
      el('li', { text: `Repository access에서 Only select repositories를 누르고 ${WAIT_REPO} 하나만 고릅니다.` }),
      el('li', { text: '맨 아래 Generate token을 누르고, 나온 열쇠를 복사해 아래에 붙여 넣습니다.' })),
    input, W.error ? el('p', { class: 'hint', role: 'alert' }, el('strong', { text: W.error })) : null, btn,
  ].filter(Boolean);
}

function chipRow(label, field, options) {
  return [el('div', { class: 'lbl', text: label }),
    el('div', { class: 'chips', role: 'group', 'aria-label': label },
      ...options.map(([v, t]) => el('button', { type: 'button', class: `chip${v === W[field] ? ' on' : ''}`, 'aria-pressed': String(v === W[field]), text: t, onclick: () => { W[field] = v; renderWait(); } })))];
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
  if (!box) return;
  if (!W.loaded) { $('waitInfo').textContent = '불러오는 중…'; return; }
  if (!W.key) {
    box.replaceChildren(...keyForm());
    $('waitInfo').textContent = '열쇠를 넣으면 여기에 요금제 목록이 나옵니다.';
    $('waitList').replaceChildren();
    return;
  }
  const line = lineSelect();
  const picked = [W.minMonths, W.minGb, W.freeCall].filter(Boolean).length;
  box.replaceChildren(
    ...chipRow('보기', 'show', [['all', '전체'], ['zero', '0원 요금제'], ['gain', '이득 보는 것'], ['new', '새로·바뀐 것']]),
    ...chipRow('통신망', 'net', [['all', '전체'], ['SKT', 'SKT'], ['KT', 'KT'], ['LG U+', 'LG U+']]),
    ...chipRow('정렬', 'sort', [['gain', '이득 큰 순'], ['months', '오래 쓰는 순'], ['after', '끝난 뒤 싼 순']]),
    el('details', { open: W.more, ontoggle: (ev) => { W.more = ev.target.open; } }, el('summary', { text: `기간·데이터·통화 고르기${picked ? ` (${picked}개 고름)` : ''}` }),
      ...chipRow('할인 기간', 'minMonths', [[0, '전체'], [6, '6개월 이상'], [7, '7개월 이상'], [12, '12개월 이상']]),
      ...chipRow('데이터', 'minGb', [[0, '전체'], [5, '5GB 이상'], [7, '7GB 이상'], [10, '10GB 이상']]),
      ...chipRow('통화', 'freeCall', [[false, '전체'], [true, '무제한만']])),
    ...(line ? [line] : []),
    el('input', { type: 'search', class: 'wq', placeholder: '통신사·요금제 이름', 'aria-label': '통신사·요금제 이름 찾기', value: W.q, oninput: (ev) => { W.q = ev.target.value; renderWaitList(); } }),
    el('details', {}, el('summary', { text: '목록 연결' }),
      el('p', { class: 'hint', text: '열쇠의 기간이 끝나면 아래에서 지우고 새로 넣으면 됩니다.' }),
      el('button', { type: 'button', class: 'btn ghost block', text: '지금 새로 받기', onclick: async (ev) => { ev.target.disabled = true; await loadWait({ force: true }); toast(W.error ?? '새로 받았습니다'); renderWait(); } }),
      el('button', { type: 'button', class: 'btn ghost block', text: '이 폰에서 열쇠 지우기', onclick: disconnect })),
  );
  renderWaitList();
}

const clock = (at) => `${at.getMonth() + 1}/${at.getDate()} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;

function renderWaitList() {
  const d = W.data;
  const info = $('waitInfo');
  const list = $('waitList');
  const warn = (t) => el('strong', { text: `${t} ` });
  if (!d) { info.replaceChildren(W.error ? warn(W.error) : '불러오는 중…'); list.replaceChildren(); return; }
  const line = W.lineId ? linesForWait().find((l) => l.id === W.lineId) : null;
  const base = filterWait(d.items, W);
  const shown = line ? base.filter((x) => !blockedFor(x, line)) : base;
  const hidden = base.length - shown.length;
  const at = d.checkedAt ? new Date(d.checkedAt) : null;
  const failed = Object.entries(d.sites ?? {}).filter(([, s]) => !s.ok).map(([k]) => k);
  info.replaceChildren(...[
    `${Object.keys(d.sites ?? {}).join('·')}에서 모은 ${won(d.items.length)}개 중 ${won(shown.length)}개. `,
    at ? `${clock(at)}에 모음. ` : null,
    W.error ? warn(`${W.error} 지난번에 받은 목록을 보여 줍니다.`) : null,
    at && Date.now() - at > WAIT_STALE_H * 3600e3 ? warn('하루 넘게 새로 모으지 못했습니다 — 봇을 돌리는 PC가 켜져 있는지 확인해 주세요.') : null,
    failed.length ? warn(`${failed.join(', ')}은(는) 이번에 받지 못해 지난 목록입니다.`) : null,
    line ? (hidden ? `이 회선과 같은 통신사·같은 망 ${hidden}개를 뺐습니다. ` : lineNet(line.network) ? null : '이 회선은 망이 통신 3사 직접 가입이거나 비어 있어 빼지 않았습니다(회선 수정에서 망을 넣어 주세요). ') : '같은 통신사·같은 망끼리는 번호이동이 안 됩니다(옮길 회선을 고르면 자동으로 뺌). ',
    '월 이득은 네이버페이를 기간으로 나눈 값에서 요금을 뺀 것입니다. 요금과 조건은 가입 전에 사이트에서 다시 확인하세요.',
  ].filter(Boolean));
  const t = line?.moveYm && line.moveYm > today().slice(0, 7) ? `${line.moveYm}-01` : today();
  const when = t === today() ? '이번 달 가입 시' : `${t.slice(2, 4)}년 ${Number(t.slice(5, 7))}월 가입 시`;
  if (!shown.length) { list.replaceChildren(el('li', { class: 'pad hint', text: '조건에 맞는 요금제가 없습니다. 위에서 고른 조건을 넓혀 보세요.' })); return; }
  list.replaceChildren(...shown.map((x) => {
    const until = discountUntil(t, x.months);
    const badge = (text, cls = '') => el('span', { class: `badge${cls}`, text });
    return el('li', { class: 'waitrow' },
      el('div', { class: 't', text: `${x.brand} · ${x.name}` }),
      el('div', { class: 's' },
        x.net ? badge(x.net) : null, x.gen ? badge(x.gen) : null, x.isNew ? badge('새로 나옴', ' new') : null, x.changes?.length ? badge('바뀜', ' warnb') : null,
        el('strong', { text: x.months ? `월 ${won(x.fee)}원 × ${x.months}개월` : `월 ${won(x.fee)}원 (평생)` }),
        x.months ? el('span', { text: `→ 이후 ${won(x.after)}원` }) : null,
        until ? el('span', { text: `(${when} ${ymText(until)}까지·대략)` }) : null),
      el('div', { class: 's', text: [`데이터 ${x.data}`, x.call && `통화 ${x.call}`, x.note].filter(Boolean).join(' · ') }),
      x.monthly < 0 ? el('div', { class: 's' }, el('strong', { class: 'waitgain', text: `월 ${won(-x.monthly)}원 이득` }), x.hold && !x.months ? el('span', { text: `(${x.hold}개월로 계산)` }) : null) : null,
      x.perks?.length ? el('div', { class: 's', text: `혜택: ${x.perks.join(' / ')}` }) : null,
      ...(x.changes ?? []).map((c) => el('div', { class: 's', text: `바뀐 점 — ${c}` })),
      el('div', { class: 's waitgo' }, ...x.places.map((p) => el('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer', text: `${p.site}에서 보기` }))));
  }));
}
