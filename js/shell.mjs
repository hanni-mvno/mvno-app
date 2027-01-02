// 웹앱 껍데기: 공통 UI(토스트·확인 창·배너), 서비스워커 등록·업데이트(여행 가계부 shell.js 구조).
// 화면에 넣는 글자는 모두 textContent로 넣는다.
export const APP_VERSION = 'w5.0.1'; // sw.js의 VERSION과 항상 같게 올린다(tests/app-files.test.mjs가 확인)

export const $ = (id) => document.getElementById(id);

/** 요소 만들기: el('div', {class:'x', text:'글자'}, 자식...) */
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k in n && typeof v !== 'string') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}

const SVG = 'http://www.w3.org/2000/svg';
function svg(id, cls) {
  const n = document.createElementNS(SVG, 'svg');
  n.setAttribute('class', cls); n.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(SVG, 'use');
  u.setAttribute('href', `#i-${id}`);
  n.append(u);
  return n;
}
/** 그림 기호(index.html의 #i-… 모음) */
export const icon = (id) => svg(id, 'i');
/** 회선을 나타내는 작은 유심. 통신망마다 색이 다름 */
export const simIcon = (network) => svg('card', `simi ${/SKT/.test(network ?? '') ? 'skt' : /^KT|\bKT/.test(network ?? '') ? 'kt' : /U\+/.test(network ?? '') ? 'lgu' : ''}`);

export function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), 2600);
}

/** 확인 창. body는 요소 또는 글자, buttons: [{label, cls, fn}] — cls를 안 적으면 연한 단추, ''·' '이면 짙은 단추 */
export function modal(title, body, buttons) {
  $('modalTitle').textContent = title;
  $('modalBody').replaceChildren(typeof body === 'string' ? el('p', { text: body }) : body);
  $('modalBody').scrollTop = 0;
  $('modal').dataset.sheet = '';
  $('modalActs').hidden = !buttons.length;
  $('modalActs').replaceChildren(...buttons.map((b) => el('button', { type: 'button', class: `btn ${b.cls === undefined ? 'ghost' : b.cls.trim()}`.trim(), text: b.label, onclick: () => { $('modal').classList.remove('on'); b.fn?.(); } })));
  $('modal').classList.add('on');
}
/**
 * 고르기 창. draw(close, redraw)가 안을 그리고, 바깥을 눌러도 닫힌다.
 * done이 있으면 아래에 그 글자의 단추(고를 때마다 새로 씀), 없으면 하나 고르고 바로 닫는 창
 */
export function sheet(title, draw, done = null) {
  const close = () => $('modal').classList.remove('on');
  const box = el('div');
  const redraw = () => { box.replaceChildren(...draw(close, redraw)); const b = $('modalActs').querySelector('button'); if (done && b) b.textContent = done(); };
  modal(title, box, done ? [{ label: done(), cls: '' }] : []);
  $('modal').dataset.sheet = 'on';
  redraw();
}
globalThis.document?.getElementById('modal')?.addEventListener('click', (ev) => { if (ev.target === $('modal') && $('modal').dataset.sheet) $('modal').classList.remove('on'); });

export function banner(id, content, cls = '') {
  const box = $('banners');
  let b = document.getElementById(`bn-${id}`);
  if (!content) { b?.remove(); return null; }
  if (!b) { b = el('div', { id: `bn-${id}` }); box.append(b); }
  b.className = `banner ${cls}`;
  b.replaceChildren(...[content].flat());
  return b;
}

let swReg = null;
let touched = false; // 앱을 연 뒤 한 번이라도 누르거나 입력했는가
/** 새 버전을 묻지 않고 바로 적용해도 되는가: 아직 아무것도 누르지 않았을 때만(적용하면 화면을 다시 불러와 입력이 사라짐) */
export const canApplyNow = ({ touched: t, modalOpen }) => !t && !modalOpen;
/** 저장된 앱 파일 묶음 이름들(만든 순서)을 보고: 이 화면이 이미 가장 새것인가, 아니면 어떤 묶음을 치울 것인가 */
export function updatePlan(keys, version = APP_VERSION) {
  const app = keys.filter((k) => k.startsWith('mvno-app-w'));
  return { current: !app.length || app.at(-1) === `mvno-app-${version}`, drop: app.slice(0, -1) };
}
/** 다 받아 둔 새 버전으로 바꾼다. 예전 서비스워커는 마지막 일을 마치고 30초쯤 지나야 자리를 비켜서(2027-01-02 시험),
    기다리지 않고 예전 묶음을 치운 뒤 화면을 한 번 다시 불러온다. 예전 서비스워커도 남은 묶음(새 파일)을 내준다. */
async function applyUpdate(w) {
  w.postMessage({ type: 'skip' });
  const { current, drop } = updatePlan(await caches.keys());
  if (current) return false; // 이미 새 화면. 서비스워커만 뒤따라 바뀌면 된다
  await Promise.all(drop.map((k) => caches.delete(k)));
  location.reload();
  return true;
}
export async function checkUpdate() {
  if (!swReg) return 'unsupported';
  try {
    await swReg.update();
    if (swReg.waiting) return (await applyUpdate(swReg.waiting)) ? 'applying' : 'latest';
    return swReg.installing ? 'installing' : 'latest';
  } catch { return 'offline'; }
}

/** 새 버전이 다 받아지면 한 번 알린다. 이미 받아 둔 것, 지금 받는 중인 것, 나중에 받기 시작하는 것을 모두 본다.
    (받는 중인 것을 빼먹으면 'updatefound'가 먼저 지나간 경우 다음에 열 때까지 옛 화면에 머문다) */
export function watchUpdates(reg, ready) {
  const seen = new WeakSet();
  const watch = (w) => {
    if (!w || seen.has(w)) return;
    seen.add(w);
    if (w.state === 'installed') { ready(w); return; }
    w.addEventListener('statechange', () => { if (w.state === 'installed') ready(w); });
  };
  watch(reg.waiting); watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));
}

export function registerSW() {
  if (!('serviceWorker' in navigator) || !(location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) return;
  for (const t of ['pointerdown', 'keydown', 'input']) document.addEventListener(t, () => { touched = true; }, { capture: true, passive: true });
  const free = () => canApplyNow({ touched, modalOpen: $('modal').classList.contains('on') });
  const ask = (go) => banner('update', [
    '새 버전이 있습니다. ',
    el('button', { type: 'button', class: 'btn sm', text: '업데이트', onclick: go }),
    el('span', { class: 'hint', text: ' 기록은 그대로 남습니다.' }),
  ], 'ok');
  navigator.serviceWorker.register('sw.js').then((reg) => {
    swReg = reg;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    watchUpdates(reg, async (w) => {
      if (!navigator.serviceWorker.controller) return;
      if (updatePlan(await caches.keys()).current || free()) applyUpdate(w); else ask(() => applyUpdate(w));
    });
  }).catch(() => banner('sw', '인터넷이 있을 때만 앱이 열립니다.'));
  /* 서비스워커가 뒤늦게 바뀌었을 때: 이미 새 화면이면 그대로 두고, 쓰는 중이면 입력이 사라지지 않게 묻는다 */
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    if (updatePlan(await caches.keys()).current) return;
    if (free()) location.reload(); else ask(() => location.reload());
  });
}
