// 0원대 요금제 목록 받기('옮길 곳' 탭): 쌀먹 행사가 없을 때 몇 달 머무는 곳.
// 목록은 비공개 저장소에 있어 폰에 넣어 둔 '읽기 전용 열쇠'로 받는다. 열쇠와 받은 목록은 이 폰에만 두고 백업 파일에도 넣지 않는다.
// 화면 글자는 textContent로만 넣는다.
import { $, el, toast } from './shell.mjs';
import { Store } from './store.mjs';
import { readWait, waitError, WAIT_API, WAIT_KEY_PAGE, WAIT_REPO, WAIT_STALE_H } from '../lib/waitplans.mjs';

const KEY = 'waitKey';
const SAVED = 'waitList';
const REST = 10 * 60e3; // 탭을 열 때마다 받지 않게 10분은 쉼
const W = { data: null, key: null, error: null, loaded: false, gotAt: 0, onChange: () => {} };
const won = (v) => (v === null || v === undefined ? '?' : Number(v).toLocaleString('ko-KR'));

function changed() { renderWaitBox(); W.onChange(); }
export function initWait(onChange) { W.onChange = onChange; }
export const waitItems = () => W.data?.items ?? [];
export const waitReady = () => !W.loaded || Boolean(W.key);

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
    changed();
  }
  if (!W.key || (!force && Date.now() - W.gotAt < REST)) return;
  const r = await fetchWait(W.key);
  W.error = r.error ?? null;
  if (r.data) { W.data = r.data; W.gotAt = Date.now(); await Store.set(SAVED, r.data).catch(() => {}); }
  changed();
}

async function connect(input, btn) {
  const key = input.value.trim();
  if (!key) { toast('열쇠를 붙여 넣어 주세요'); input.focus(); return; }
  if (!/^[\x21-\x7e]+$/.test(key)) { W.error = '열쇠에 들어갈 수 없는 글자가 있습니다. 처음부터 끝까지 다시 복사해 주세요.'; changed(); return; }
  btn.disabled = true; btn.textContent = '확인 중…';
  const r = await fetchWait(key);
  if (r.error) { W.error = r.error; changed(); return; }
  Object.assign(W, { key, data: r.data, error: null, gotAt: Date.now() });
  await Promise.all([Store.set(KEY, key), Store.set(SAVED, r.data)]).catch(() => toast('저장 실패 — 저장 공간을 확인하세요'));
  toast(`연결했습니다. 요금제 ${r.data.items.length}개를 받았습니다`);
  changed();
}
async function disconnect() {
  await Promise.all([Store.del(KEY), Store.del(SAVED)]).catch(() => {});
  Object.assign(W, { key: null, data: null, error: null, gotAt: 0 });
  toast('이 폰에서 열쇠와 받은 목록을 지웠습니다');
  changed();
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

const clock = (at) => `${at.getMonth() + 1}/${at.getDate()} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
/** 목록 아래 '0원 요금제 목록' 칸: 연결 전이면 열쇠 넣기, 연결 뒤에는 언제 모았는지와 관리 */
export function renderWaitBox() {
  if (!W.loaded) return;
  const d = W.data;
  $('waitSum').textContent = W.key ? '0원 요금제 목록 — 연결됨' : '0원 요금제 목록 연결하기';
  if (!W.key) { $('waitBody').replaceChildren(...keyForm()); return; }
  const at = d?.checkedAt ? new Date(d.checkedAt) : null;
  $('waitBody').replaceChildren(
    el('p', { class: 'hint', text: d ? `${Object.keys(d.sites ?? {}).join('·')}에서 모은 ${won(d.items.length)}개${at ? ` · ${clock(at)}에 모음` : ''}. 월 이득은 네이버페이를 기간으로 나눈 값에서 요금을 뺀 것입니다. 요금과 조건은 가입 전에 사이트에서 다시 확인하세요.` : '아직 받지 못했습니다.' }),
    el('button', { type: 'button', class: 'btn ghost block', text: '지금 새로 받기', onclick: async (ev) => { ev.target.disabled = true; await loadWait({ force: true }); toast(W.error ?? '새로 받았습니다'); } }),
    el('button', { type: 'button', class: 'btn ghost block', text: '이 폰에서 열쇠 지우기', onclick: disconnect }));
}
/** 목록 위에 꼭 알려야 할 것만(받기 실패·하루 넘게 멈춤) */
export function waitWarnings() {
  const d = W.data;
  if (!W.key) return [];
  const failed = Object.entries(d?.sites ?? {}).filter(([, s]) => !s.ok).map(([k]) => k);
  return [
    W.error ? `⚠ 0원 요금제: ${W.error}${d ? ' 지난번 목록입니다.' : ''}` : '',
    d?.checkedAt && Date.now() - new Date(d.checkedAt) > WAIT_STALE_H * 3600e3 ? '⚠ 0원 요금제를 하루 넘게 새로 모으지 못했습니다(봇을 돌리는 PC 확인)' : '',
    failed.length ? `⚠ ${failed.join(', ')}은(는) 지난 목록` : '',
  ].filter(Boolean);
}
