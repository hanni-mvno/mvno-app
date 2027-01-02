// 회선 탭(B-1): 회선 등록 → 가입 기록(행사·요금제·개통일) → 월별 수령 체크.
// 자료는 폰 저장소('lines'·'subs'·'payouts')에만. 백업 파일에는 들어간다(app.js backupJson).
import { Store } from './store.mjs';
import { buildIcs, payDate } from '../lib/ics.mjs';
import { $, el, toast, modal } from './shell.mjs';
import { lineNow, byMove, moreThanStay, oldSubs, endByMove } from '../lib/fit.mjs';
import { mergeLines, regenPayouts, switchPlan, moveReady, todoItems, keptEnd } from '../lib/lines.mjs';
import { keepPlan, planPayouts, lineNetOf, blockedFor } from '../lib/waitplans.mjs';
import { NETWORKS, MVNO_BY_NETWORK, MONEY_UNITS, formatPhone, makeLine, ownersOf, newId, toPayouts, markReceived, sumByUnit, lineStatus, groupByMonth, monthView, shiftYm } from '../lib/lines.mjs';
import { easyWhen } from '../lib/interpret/detail-notes.mjs';

const L = { lines: [], subs: [], payouts: [], lineId: null, subId: null, sum: { ym: null, owner: '', lineId: '' } };
const WIDE = matchMedia('(min-width: 700px)');
const won = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('ko-KR'));
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const ymLabel = (ym) => (/^\d{4}-\d{2}$/.test(ym) ? `${ym.slice(2, 4)}년 ${Number(ym.slice(5))}월` : ym);
const amt = (v, u) => (v === null || v === undefined ? '금액 모름' : `${won(v)}${u ?? ''}`);
const unitsText = (o) => Object.entries(o).map(([u, v]) => `${won(v)}${u}`).join(' + ') || '0';

const save = async () => {
  try { await Promise.all([Store.set('lines', L.lines), Store.set('subs', L.subs), Store.set('payouts', L.payouts)]); } catch { toast('저장 실패 — 저장 공간을 확인하세요'); }
};

export async function loadLines() {
  L.lines = (await Store.get('lines')) || [];
  L.subs = (await Store.get('subs')) || [];
  L.payouts = (await Store.get('payouts')) || [];
  if (fillCarriers()) await save();
}
/** 통신사가 빈 회선은 그 회선 가입의 통신사로 채움(예전 버전에서 빈 채로 저장된 회선) */
function fillCarriers() {
  let n = 0;
  for (const l of L.lines) {
    if (l.carrier) continue;
    const s = L.subs.filter((x) => x.lineId === l.id && x.carrier).sort((a, b) => `${b.activationDate}`.localeCompare(`${a.activationDate}`))[0];
    if (s) { l.carrier = s.carrier; n++; }
  }
  return n;
}
export const linesBackup = () => ({ lines: L.lines, subs: L.subs, payouts: L.payouts });
export async function restoreLines(data) {
  L.lines = Array.isArray(data?.lines) ? data.lines : [];
  L.subs = Array.isArray(data?.subs) ? data.subs : [];
  L.payouts = Array.isArray(data?.payouts) ? data.payouts : [];
  L.lineId = null; L.subId = null;
  fillCarriers();
  await save();
  renderLines();
}
export const linesCount = () => L.lines.length;
/** 합치기: 지금 회선 유지 + 새 번호만 더함 */
export async function mergeLinesFrom(data) {
  const m = mergeLines(L, data ?? {});
  L.lines = m.lines; L.subs = m.subs; L.payouts = m.payouts;
  await save();
  renderLines();
  return m;
}

// ── 화면 전환(접은 화면: 목록 ↔ 자세히) ──
export function showLineDetail(on) {
  $('linePanes').classList.toggle('show-detail', on);
  $('backBtn').hidden = !on || WIDE.matches;
}
export const lineDetailOpen = () => $('linePanes').classList.contains('show-detail');

// ── 왼쪽: 회선 목록 ──
// 거르기: 검색(번호 뒤 4자리 등) + 명의자 버튼 + 상태 버튼(개수가 있는 것만 보임). 셋 다 맞는 회선만.
const TAG_LABEL = { move: '옮길 때', active: '진행', ending: '종료 임박', overdue: '미수령', ended: '종료', none: '가입 없음' };
const tagMatch = (t, st, n) => !t || (t === 'move' ? n.state === 'now' || n.state === 'next' : t === 'overdue' ? st.overdue > 0 : t === 'active' ? st.tag === 'active' || st.tag === 'ending' : st.tag === t);
/** 회선이 언제 옮길 때인지 짧은 말 */
export const moveLabel = (n) => ({ now: '지금 옮길 때', next: '이번 달 혜택 받고 옮기기', free: '언제든 옮기기', later: `${ymLabel(n.moveYm)}에 옮기기`, need: `${n.need} 필요`, none: '진행 중 가입 없음' }[n.state]);
const MOVE_CLS = { now: 'okb', next: 'warnb', need: 'warnb' };
const signWon = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${won(Math.abs(v))}원`;
const nowOf = (l) => lineNow(l, L.subs, L.payouts, { threshold: thresholdOf(), today: todayStr() });
/** 같은 회선에 겹쳐 남은 예전 가입(새 가입을 만들 때 끝내지 않은 것) */
function leftovers(lineId) {
  const act = L.subs.filter((s) => s.lineId === lineId && s.status === 'active').sort((a, b) => String(b.activationDate ?? '').localeCompare(String(a.activationDate ?? '')));
  return act.length > 1 && act[0].activationDate ? { newest: act[0], olds: oldSubs(act.slice(1), lineId, act[0].activationDate) } : { newest: null, olds: [] };
}
const shortDate = (d) => (/^\d{4}-\d{2}-\d{2}/.test(d ?? '') ? `${d.slice(2, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}` : null);

export function renderLines() {
  const today = todayStr();
  const F = (L.filter ??= { owner: '', tag: '' });
  const q = ($('lineQ')?.value ?? '').trim().toLowerCase();
  const all = L.lines.map((l) => ({ l, st: lineStatus(l, L.subs, L.payouts, today), n: nowOf(l) })).sort((a, b) => byMove(a.n, b.n));
  // 명의자 버튼: 명의자가 2명 이상(미입력 포함)일 때만
  const owners = ownersOf(L.lines);
  const hasBlank = L.lines.some((l) => !l.owner);
  if (F.owner && !(F.owner === '(미입력)' ? hasBlank : owners.includes(F.owner))) F.owner = '';
  const ownerChip = (v, label) => el('button', { type: 'button', class: `chip${F.owner === v ? ' on' : ''}`, 'aria-pressed': String(F.owner === v), text: label, onclick: () => { F.owner = v; renderLines(); } });
  $('lineOwners').hidden = owners.length + (hasBlank ? 1 : 0) < 2;
  $('lineOwners').replaceChildren(ownerChip('', '명의 전체'), ...owners.map((o) => ownerChip(o, o)), ...(hasBlank ? [ownerChip('(미입력)', '명의 미입력')] : []));
  // 상태 버튼: 명의자로 거른 회선 안에서 개수, 0개인 상태는 숨김
  const byOwner = all.filter(({ l }) => !F.owner || (F.owner === '(미입력)' ? !l.owner : l.owner === F.owner));
  const counts = Object.fromEntries(Object.keys(TAG_LABEL).map((t) => [t, byOwner.filter(({ st, n }) => tagMatch(t, st, n)).length]));
  if (F.tag && !counts[F.tag]) F.tag = '';
  const tagChip = (v, label) => el('button', { type: 'button', class: `chip${F.tag === v ? ' on' : ''}`, 'aria-pressed': String(F.tag === v), text: label, onclick: () => { F.tag = v; renderLines(); } });
  $('lineTags').hidden = !L.lines.length;
  $('lineTags').replaceChildren(tagChip('', '상태 전체'), ...Object.entries(TAG_LABEL).filter(([t]) => counts[t]).map(([t, label]) => tagChip(t, `${label} ${counts[t]}`)));
  const list = byOwner.filter(({ l, st, n }) => tagMatch(F.tag, st, n) && (!q || `${l.number} ${formatPhone(l.number)} ${l.alias} ${l.owner} ${l.carrier} ${l.network}`.toLowerCase().includes(q)));
  const narrowed = list.length !== L.lines.length;
  $('lineInfo').textContent = L.lines.length ? `회선 ${list.length}개${narrowed ? ` (전체 ${L.lines.length})` : ''}` : '';
  $('lineAddBtn').hidden = !L.lines.length; // 회선이 없을 때는 아래 안내 칸의 등록 버튼만
  $('lineList').replaceChildren(...list.map(({ l, st, n }) => {
    const canGo = ['now', 'next', 'free'].includes(n.state);
    const best = canGo ? bestHook(n) : null;
    const more = best ? moreThanStay(best.gain, n) : null;
    // 1줄: 번호·별칭 / 2줄: 옮길 때·명의자·통신사·이번 달 이득 / 3줄: 진행 중 행사 이름 / 옮길 수 있는 회선은 아래에 갈 곳 단추
    return el('li', { 'aria-current': String(l.id === L.lineId) }, el('button', { type: 'button', onclick: () => openLine(l.id, true) },
      el('div', { class: 't', text: `${formatPhone(l.number)}${l.alias ? ` · ${l.alias}` : ''}` }),
      el('div', { class: 's' },
        el('span', { class: `badge ${MOVE_CLS[n.state] ?? 'gray'}`, text: moveLabel(n) }),
        l.owner ? el('span', { class: 'badge gray', text: l.owner }) : null,
        l.carrier || l.network ? el('span', { text: l.carrier || l.network }) : null,
        n.gain !== null ? el('span', { text: `이번 달 ${signWon(n.gain)}` }) : null,
        leftovers(l.id).olds.length ? el('span', { class: 'badge warnb', text: '예전 가입 남음' }) : null,
        st.overdue ? el('span', { class: 'badge warnb', text: `지난달 미수령 ${st.overdue}` }) : null),
      st.active ? el('div', { class: 'u', text: st.active.title }) : null,
      n.feeUp ? el('div', { class: 'u', text: `${ymLabel(n.feeUp.ym)}부터 월 ${won(n.feeUp.fee)}원` }) : null),
    canGo ? el('button', { type: 'button', class: 'lngo', onclick: () => switchHook('events', { lineId: l.id }) },
      el('span', { text: more > 0 ? `옮기면 월 ${signWon(best.gain)}` : best ? '그대로 두는 것보다 나은 곳 없음' : n.state === 'next' ? '혜택을 받은 뒤 갈 행사는 아직 없음' : '' }), el('b', { text: '갈 곳 보기' })) : null);
  }));
  $('lineEmpty').hidden = L.lines.length > 0;
  renderLineDetail();
}

function openLine(id, fromList = false) {
  L.lineId = id;
  const subs = L.subs.filter((s) => s.lineId === id);
  const active = subs.find((s) => s.status === 'active');
  L.subId = (subs.some((s) => s.id === L.subId) ? L.subId : null) ?? active?.id ?? subs.at(-1)?.id ?? null;
  renderLines();
  if (fromList && !WIDE.matches) { history.pushState({ line: id }, ''); window.scrollTo(0, 0); }
  showLineDetail(true);
}

// ── 회선 등록·수정 ──
function lineForm(line = null) {
  const owners = ownersOf(L.lines);
  const num = el('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'off', value: line ? formatPhone(line.number) : '', placeholder: '숫자만 입력(하이픈 자동)', 'aria-label': '전화번호' });
  num.addEventListener('input', () => { num.value = formatPhone(num.value); });
  const owner = el('input', { type: 'text', value: line?.owner ?? '', list: 'ownerList', maxlength: '20', placeholder: '비워 두면 미입력', 'aria-label': '명의자' });
  const alias = el('input', { type: 'text', value: line?.alias ?? '', maxlength: '30', placeholder: '예: 엄마폰, 세컨드', 'aria-label': '별칭' });
  const net = el('select', { 'aria-label': '통신망' }, el('option', { value: '', text: '통신망 고르기' }), ...NETWORKS.map((n) => el('option', { value: n, text: n })));
  net.value = line?.network ?? '';
  const carrier = el('input', { type: 'text', value: line?.carrier ?? '', list: 'carrierList', maxlength: '30', placeholder: '목록에 없으면 직접 입력', 'aria-label': '통신사' });
  const carrierList = el('datalist', { id: 'carrierList' });
  const fillCarriers = () => carrierList.replaceChildren(...(MVNO_BY_NETWORK[net.value] ?? (net.value ? [net.value] : [])).map((c) => el('option', { value: c })));
  net.addEventListener('change', () => { fillCarriers(); if (!MVNO_BY_NETWORK[net.value] && net.value) carrier.value = net.value; });
  fillCarriers();
  const body = el('div', { class: 'form' },
    el('datalist', { id: 'ownerList' }, ...owners.map((o) => el('option', { value: o }))), carrierList,
    el('label', { class: 'f' }, '전화번호', num),
    el('label', { class: 'f' }, `명의자${owners.length ? ' (저장한 이름에서 고르거나 새로 입력)' : ''}`, owner),
    el('label', { class: 'f' }, '별칭', alias),
    el('label', { class: 'f' }, '통신망', net),
    el('label', { class: 'f' }, '통신사', carrier),
    el('p', { class: 'hint', text: '번호·명의자는 이 폰에만 저장되고 어디로도 보내지 않습니다.' }));
  modal(line ? '회선 수정' : '회선 등록', body, [
    { label: '취소' },
    { label: '저장', cls: '', fn: async () => {
      try {
        const v = makeLine({ number: num.value, owner: owner.value, alias: alias.value, network: net.value, carrier: carrier.value, memo: line?.memo, createdAt: line?.createdAt }, { id: line?.id ?? newId('ln') });
        if (L.lines.some((x) => x.number === v.number && x.id !== v.id)) { toast('같은 번호가 이미 있습니다'); return; }
        L.lines = line ? L.lines.map((x) => (x.id === v.id ? v : x)) : [...L.lines, v];
        await save();
        openLine(v.id);
        if (line) { toast('수정했습니다'); return; }
        // 회선 등록 → 바로 가입(어느 행사로 개통했는지)으로 이어 감
        modal('회선을 등록했습니다', `${formatPhone(v.number)} — 이 회선이 어느 행사나 요금제로 가입했는지 이어서 넣을까요? 받을 혜택이 달마다 채워집니다.`, [
          { label: '나중에' },
          { label: '직접 입력', fn: () => manualSubForm() },
          { label: '행사·요금제에서 고르기', cls: ' ', fn: () => pickHook({ id: v.id, label: `${formatPhone(v.number)}${v.owner ? ` · ${v.owner}` : ''}` }) },
        ]);
      } catch (e) { toast(e.message); setTimeout(() => lineForm(line), 50); }
    } },
  ]);
  setTimeout(() => num.focus(), 50);
}

// ── 가입 기록 ──
/**
 * 행사 탭에서 '이 행사로 가입 기록' — payload: {source, eventKey, carrier, title, plan, fee, code, activationDate, holdUntilYm, build(activationDate) → 지급 건[]}
 */
export function startSubFromEvent(p) {
  if (!L.lines.length) {
    modal('회선이 없습니다', '먼저 회선 탭에서 회선을 등록해 주세요.', [{ label: '닫기' }, { label: '회선 등록', cls: '', fn: () => { switchToLines(); lineForm(); } }]);
    return;
  }
  const sel = el('select', { 'aria-label': '회선' }, ...L.lines.map((l) => el('option', { value: l.id, text: `${formatPhone(l.number)}${l.owner ? ` · ${l.owner}` : ''}${l.alias ? ` · ${l.alias}` : ''}` })));
  sel.value = L.lineId && L.lines.some((l) => l.id === L.lineId) ? L.lineId : L.lines[0].id;
  const act = el('input', { type: 'date', value: p.activationDate || todayStr(), 'aria-label': '개통일' });
  const preview = el('p', { class: 'hint' });
  const upd = () => {
    const list = p.build(act.value);
    const sum = sumByUnit(list.map((x) => ({ ...x, status: 'pending' })));
    preview.textContent = !list.length && p.kept ? '받을 혜택 없음' : `받을 혜택 ${list.length}건 · 합계 ${unitsText(sum.plan)}${list.some((x) => !x.ym) ? ' · 달을 모르는 건 있음(개통일·지급 시기 확인)' : ''}${p.kept ? '. 받는 달은 다음 달부터로 넣었으니 다르면 고치세요' : ''}`;
  };
  act.addEventListener('change', upd);
  upd();
  const old = oldSubBox(() => sel.value, act);
  sel.addEventListener('change', old.update);
  // 요금제는 망을 아니까, 지금 회선과 같은 통신사·같은 망이면 미리 알림
  const same = el('p', { class: 'warn', text: '이 회선은 지금도 같은 통신사(같은 망)라 번호이동이 안 됩니다. 이미 쓰고 있는 가입을 적는 것이면 그대로 만드세요.' });
  const check = () => { const l = L.lines.find((x) => x.id === sel.value); same.hidden = !p.kept || !blockedFor({ brand: p.carrier, net: p.kept.net }, l); };
  sel.addEventListener('change', check); check();
  const body = el('div', { class: 'form' },
    el('p', { text: `${p.carrier} · ${p.title}` }),
    el('p', { class: 'hint', text: `${p.kept ? [p.kept.data, p.kept.call && `통화 ${p.kept.call}`].filter(Boolean).join(' · ') : `요금제 ${p.plan ?? '?'}`}${p.fee !== null && p.fee !== undefined ? ` · 월 ${won(p.fee)}원` : ''}${p.kept?.months ? ` × ${p.kept.months}개월, 이후 ${won(p.kept.after)}원` : ''}${p.code ? ` · 코드 ${p.code}` : ''}${p.holdUntilYm ? ` · 추천 유지 ${ymLabel(p.holdUntilYm)}까지` : ''}` }),
    el('label', { class: 'f' }, '회선', sel),
    el('label', { class: 'f' }, '개통일(YYYY-MM-DD)', act),
    preview, p.kept ? el('p', { class: 'hint', text: '이 내용은 가입 기록에 남아, 목록에서 사라져도 다음에 옮길 때까지 그대로 보입니다.' }) : null, same, old.box);
  modal(p.kept ? '이 요금제로 가입 기록 만들기' : '이 행사로 가입 기록 만들기', body, [
    { label: '취소' },
    { label: '만들기', cls: '', fn: async () => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(act.value)) { toast('개통일을 넣어 주세요'); return; }
      const sub = { id: newId('sb'), lineId: sel.value, source: p.source, eventKey: p.eventKey ?? null, carrier: p.carrier ?? '', title: p.title ?? '', plan: p.plan ?? '', fee: p.fee ?? null, code: p.code ?? '', activationDate: act.value, holdUntilYm: p.holdUntilYm ?? null, status: 'active', endedAt: null, memo: '', createdAt: new Date().toISOString(), ...(p.kept ? { kept: p.kept } : {}) };
      if (sub.kept) sub.holdUntilYm = keptEnd(sub);
      const ended = old.end();
      L.subs.push(sub);
      // 가장 최근 가입이면 회선의 통신사(·망)를 이 가입 기준으로 바꿈(번호이동 뒤 예전 통신사가 남지 않게)
      const ask = syncLineCarrier(sub, lineNetOf(p.kept?.net));
      L.payouts.push(...toPayouts(sub.id, p.build(act.value)));
      await save();
      L.subId = sub.id;
      p.onCreated?.();
      createdHook();
      switchToLines();
      openLine(sub.lineId);
      toast(ended ? `가입 기록을 만들고 예전 가입 ${ended}건을 끝냈습니다` : '가입 기록을 만들었습니다');
      if (ask) askNetwork(ask);
    } },
  ]);
}

/** 옮길 곳의 0원 요금제 → 가입 기록. 요금제 내용을 통째로 복사해 둔다(sub.kept) */
export function startSubFromPlan(x, carrier) {
  const kept = keepPlan(x, carrier);
  startSubFromEvent({ source: 'plan', carrier, title: kept.name, plan: kept.name, fee: kept.fee, kept, build: (date) => planPayouts(kept, date) });
}

/** 새 가입을 만드는 창의 '예전 가입 끝내기' 확인 칸. 회선·개통일을 바꾸면 따라 바뀜 */
function oldSubBox(lineId, act) {
  const box = el('div', { class: 'oldsub' });
  let list = []; let cb = null;
  const update = () => {
    list = /^\d{4}-\d{2}-\d{2}$/.test(act.value) ? oldSubs(L.subs, lineId(), act.value) : [];
    box.hidden = !list.length;
    cb = el('input', { type: 'checkbox', checked: cb?.checked ?? true });
    box.replaceChildren(el('label', {}, cb, el('span', { text: `예전 가입을 끝난 것으로 표시: ${list.map(subShort).join(', ')}` })),
      el('p', { class: 'hint', text: '끝낸 달 뒤에 받을 예정이던 혜택은 현황 합계에서 빠집니다. 가입 이력에서 다시 진행으로 되돌릴 수 있습니다.' }));
  };
  act.addEventListener('change', update);
  update();
  return { box, update, end: () => { if (!cb.checked) return 0; for (const s of list) endByMove(s, act.value); return list.length; } };
}
const subShort = (s) => `${s.carrier || s.title || '통신사 미입력'}(개통일 ${shortDate(s.activationDate) ?? '?'})`;

/**
 * 직접 입력 창의 '받을 혜택' 칸. 혜택마다 이름·1회 금액·단위·시작(개통 몇 달 뒤)·횟수.
 * build(개통일) → 지급 건 목록(달마다 1줄). 이름·금액이 다 빈 줄은 건너뜀.
 */
function giftRows(act) {
  const list = el('div', { class: 'giftrows' });
  const preview = el('p', { class: 'hint' });
  const rows = [];
  const START = ['개통 달', '다음 달', '2달 뒤', '3달 뒤', '4달 뒤', '5달 뒤', '6달 뒤'];
  const build = (date) => {
    const ym0 = /^\d{4}-\d{2}/.test(date ?? '') ? date.slice(0, 7) : null;
    const out = [];
    for (const r of rows) {
      const name = r.name.value.trim();
      const a = String(r.amount.value).replace(/[^\d]/g, '');
      if (!name && !a) continue;
      const n = Math.min(60, Math.max(1, Number(r.times.value) || 1));
      const start = Number(r.start.value) || 0;
      for (let i = 0; i < n; i++) out.push({ ym: ym0 ? shiftYm(ym0, start + i) : null, rel: `${i + 1}회차`, label: name || '(이름 없음)', kind: '', amount: a === '' ? null : Number(a), unit: r.unit.value, whenRaw: n > 1 ? `${START[start]}부터 ${n}회` : START[start] });
    }
    return out;
  };
  const upd = () => {
    const ps = build(act.value);
    preview.textContent = ps.length ? `받을 혜택 ${ps.length}줄 · 합계 ${unitsText(sumByUnit(ps.map((x) => ({ ...x, status: 'pending' }))).plan)}` : '혜택을 넣지 않으면 가입만 만들어집니다(나중에 "혜택 줄 추가"로 넣을 수 있음).';
  };
  const addRow = () => {
    const r = {
      name: el('input', { type: 'text', maxlength: '40', placeholder: '혜택 이름(예: 네이버페이, 윌)', 'aria-label': '혜택 이름' }),
      amount: el('input', { type: 'text', inputmode: 'numeric', placeholder: '1회 금액·개수', 'aria-label': '1회 금액' }),
      unit: el('select', { 'aria-label': '단위' }, ...['원', 'P', '개'].map((u) => el('option', { value: u, text: u }))),
      start: el('select', { 'aria-label': '시작 달' }, ...START.map((t, i) => el('option', { value: String(i), text: t }))),
      times: el('input', { type: 'number', min: '1', max: '60', value: '1', inputmode: 'numeric', 'aria-label': '횟수(개월)' }),
    };
    r.start.value = '1';
    const box = el('div', { class: 'giftrow' },
      el('div', { class: 'gr1' }, r.name, el('button', { type: 'button', class: 'linkbtn', text: '빼기', 'aria-label': '이 혜택 빼기', onclick: () => { rows.splice(rows.indexOf(r), 1); box.remove(); upd(); } })),
      el('div', { class: 'gr2' }, r.amount, r.unit, r.start, el('label', { class: 'times' }, r.times, '회')));
    for (const x of [r.name, r.amount, r.unit, r.start, r.times]) x.addEventListener('input', upd);
    rows.push(r);
    list.append(box);
    upd();
  };
  act.addEventListener('change', upd);
  addRow();
  const box = el('div', { class: 'giftbox' },
    el('div', { class: 'lbl', text: '받을 혜택(매달 같은 혜택은 횟수로)' }),
    list,
    el('button', { type: 'button', class: 'btn ghost sm', text: '＋ 혜택 하나 더', onclick: addRow }),
    preview,
    el('p', { class: 'hint', text: '예: 네이버페이 30,000원 · 다음 달 · 6회 → 다음 달부터 6달 동안 한 줄씩. [＋ 새 가입] → [행사·요금제에서 고르기]로 고르면 혜택이 자동으로 채워집니다.' }));
  return { box, build };
}

function manualSubForm(sub = null) {
  const f = (v, ph, extra = {}) => el('input', { type: 'text', value: v ?? '', placeholder: ph, ...extra });
  const carrier = f(sub?.carrier ?? L.lines.find((l) => l.id === L.lineId)?.carrier, '통신사');
  const title = f(sub?.title, '행사 이름');
  const plan = f(sub?.plan, '요금제');
  const fee = f(sub?.fee ?? '', '월 요금(원)', { inputmode: 'numeric' });
  const code = f(sub?.code, '가입(프로모션) 코드, 있으면');
  const act = el('input', { type: 'date', value: sub?.activationDate ?? todayStr() });
  // 새 가입(직접 입력)은 받을 혜택까지 한 번에: 혜택마다 이름·1회 금액·단위·시작 달·횟수 → 달별 혜택 줄로 펼침
  const gifts = sub ? null : giftRows(act);
  const old = sub ? null : oldSubBox(() => L.lineId, act);
  const body = el('div', { class: 'form' },
    el('label', { class: 'f' }, '통신사', carrier), el('label', { class: 'f' }, '행사', title), el('label', { class: 'f' }, '요금제', plan),
    el('label', { class: 'f' }, '월 요금', fee), el('label', { class: 'f' }, '가입코드', code), el('label', { class: 'f' }, '개통일(YYYY-MM-DD)', act),
    gifts ? gifts.box : null, old ? old.box : null);
  modal(sub ? '가입 기록 수정' : '가입 추가(직접 입력)', body, [
    { label: '취소' },
    // 행사에서 만든 가입: 계산 규칙이 고쳐졌을 때 개통일·요금제를 안 바꿔도 혜택 줄을 다시 계산(12-22 KT M 피날레 바로유심 '(27년 4월)' 표기)
    ...(sub?.source === 'ssalmuk' && sub.eventKey ? [{ label: '혜택 줄 다시 계산', fn: () => regenSub(sub) }] : []),
    { label: '저장', cls: '', fn: async () => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(act.value)) { toast('개통일을 넣어 주세요'); return; }
      const digits = String(fee.value).replace(/[^\d]/g, '');
      const feeN = digits === '' ? null : Number(digits); // 0원도 그대로
      const v = { carrier: carrier.value.trim(), title: title.value.trim() || '(행사 이름 없음)', plan: plan.value.trim(), fee: feeN, code: code.value.trim(), activationDate: act.value };
      const changed = sub && (sub.activationDate !== v.activationDate || (sub.plan ?? '') !== v.plan);
      let created = null;
      const moved = sub?.kept && sub.activationDate !== v.activationDate && (sub.kept.perks ?? []).length > 0;
      if (sub) { Object.assign(sub, v); if (sub.kept) sub.holdUntilYm = keptEnd(sub); }
      else {
        old.end();
        created = { id: newId('sb'), lineId: L.lineId, source: 'manual', eventKey: null, holdUntilYm: null, status: 'active', endedAt: null, memo: '', createdAt: new Date().toISOString(), ...v };
        L.subs.push(created); L.subId = created.id;
        L.payouts.push(...toPayouts(created.id, gifts.build(v.activationDate)).map((x) => ({ ...x, manual: true })));
      }
      const ask = created ? syncLineCarrier(created) : null;
      await save();
      renderLines();
      // 행사에서 만든 가입은 개통일·요금제를 바꾸면 혜택 줄을 다시 계산(받은 표시는 옮기고, 바뀌는 내용은 확인 창에서 보여 줌)
      if (moved || (changed && sub.source === 'ssalmuk' && sub.eventKey)) regenSub(sub);
      else if (ask) askNetwork(ask);
    } },
  ]);
}

function payoutForm(p = null) {
  const ym = el('input', { type: 'month', value: p?.ym ?? todayStr().slice(0, 7), 'aria-label': '지급 달' });
  const label = el('input', { type: 'text', value: p?.label ?? '', placeholder: '예: 네이버페이', maxlength: '40' });
  const amount = el('input', { type: 'text', inputmode: 'numeric', value: p?.amount ?? '', placeholder: '금액(숫자)' });
  const unit = el('select', {}, ...['원', 'P', '개'].map((u) => el('option', { value: u, text: u })));
  unit.value = p?.unit ?? '원';
  const when = el('input', { type: 'text', value: p?.whenRaw ?? '', placeholder: '예: 매월 20일경', maxlength: '60' });
  modal(p ? '혜택 줄 수정' : '혜택 줄 추가', el('div', { class: 'form' },
    el('label', { class: 'f' }, '지급 달', ym), el('label', { class: 'f' }, '혜택 이름', label), el('label', { class: 'f' }, '금액', amount), el('label', { class: 'f' }, '단위', unit), el('label', { class: 'f' }, '지급 시기', when)), [
    { label: '취소' },
    { label: '저장', cls: '', fn: async () => {
      const a = Number(String(amount.value).replace(/[^\d]/g, ''));
      const v = { ym: /^\d{4}-\d{2}$/.test(ym.value) ? ym.value : null, label: label.value.trim() || '(이름 없음)', amount: Number.isFinite(a) && amount.value !== '' ? a : null, unit: unit.value, whenRaw: when.value.trim() };
      if (p) Object.assign(p, v);
      else L.payouts.push(...toPayouts(L.subId, [{ ...v, rel: null, kind: '' }]).map((x) => ({ ...x, manual: true })));
      await save();
      renderLines();
    } },
  ]);
}

/** 받음 표시를 바꾸고 저장. 이번 변경으로 '기준 이상 마지막 달 혜택'을 다 받았으면 바로 옮길 곳 찾기 알림 */
async function receiveChange(p, change, after) {
  const sub = L.subs.find((s) => s.id === p.subId);
  const opt = { threshold: thresholdOf(), today: todayStr() };
  const was = sub ? moveReady(sub, L.payouts, opt)?.ready : false;
  Object.assign(p, change);
  await save();
  after();
  const now = sub ? moveReady(sub, L.payouts, opt) : null;
  if (!was && now?.ready) {
    const l = L.lines.find((x) => x.id === sub.lineId);
    modal('지금 옮길 곳을 찾을 때입니다', el('div', {},
      el('p', { text: `${l ? `${formatPhone(l.number)}${l.alias ? ` · ${l.alias}` : ''} — ` : ''}${sub.carrier || ''} ${sub.title || ''}`.trim() }),
      el('p', { text: `${ymLabel(now.untilYm)} 혜택까지 받았습니다. 그 뒤 혜택${now.lostAfter ? `(${won(now.lostAfter)}원)` : ''}은 해당 월 이득이 기준 ${won(opt.threshold)}원 미만이라 기다릴 가치가 적습니다.` }),
      el('p', { class: 'hint', text: `권장: 지금 번호이동(늦어도 ${ymLabel(now.moveYm)} 요금이 나가기 전). 쌀먹 행사가 없으면 0원 요금제로 잠시 옮겨 두세요.` })), [
      { label: '닫기' },
      { label: '옮길 곳 찾기', cls: '', fn: () => switchHook('events', { lineId: sub.lineId }) },
    ]);
  }
}
function partialForm(p) {
  const a = el('input', { type: 'text', inputmode: 'numeric', value: p.received || '', placeholder: `받은 금액(예정 ${amt(p.amount, p.unit)})` });
  const d = el('input', { type: 'date', value: p.receivedDate ?? todayStr() });
  modal('받은 금액 다름', el('div', { class: 'form' }, el('p', { text: `${p.ym ? ymLabel(p.ym) : easyWhen(p.rel)} · ${p.label}` }), el('label', { class: 'f' }, '받은 금액', a), el('label', { class: 'f' }, '받은 날', d),
    el('p', { class: 'hint', text: '예정 금액 이상이면 "받음", 적으면 "일부 받음", 비우면 받기 전으로 돌아갑니다.' })), [
    { label: '취소' },
    { label: '저장', cls: '', fn: () => receiveChange(p, markReceived(p, { amount: String(a.value).replace(/[^\d]/g, ''), date: d.value || null }), refreshAll) },
  ]);
}

// ── 가입 기록 보조 ──
/**
 * 새 가입이 이 회선의 가장 최근 진행 가입이면 회선 통신사를 그 통신사로 바꾼다.
 * 망: 통신 3사면 그대로, 알뜰폰이면 그 통신사가 쓰는 망이 하나뿐일 때만 정하고, 여럿이면 비우고 물어볼 후보를 돌려줌.
 * @returns {null | {line, carrier, cands: string[]}}
 */
function syncLineCarrier(sub, net = null) {
  const ln = L.lines.find((l) => l.id === sub.lineId);
  if (!ln || !sub.carrier || sub.status !== 'active') return null;
  const newest = L.subs.filter((s) => s.lineId === ln.id && s.status === 'active').sort((a, b) => String(b.activationDate ?? '').localeCompare(String(a.activationDate ?? '')))[0];
  if (newest?.id !== sub.id) return null;
  if (net) { ln.carrier = sub.carrier; ln.network = net; return null; }
  if (ln.carrier === sub.carrier) return null;
  ln.carrier = sub.carrier;
  if (['SKT', 'KT', 'LG U+'].includes(sub.carrier)) { ln.network = sub.carrier; return null; }
  const cands = Object.entries(MVNO_BY_NETWORK).filter(([, cs]) => cs.includes(sub.carrier)).map(([n]) => n);
  if (cands.length === 1) { ln.network = cands[0]; return null; }
  ln.network = '';
  return { line: ln, carrier: sub.carrier, cands: cands.length ? cands : NETWORKS.filter((n) => n.includes('알뜰폰')) };
}
function askNetwork({ line, carrier, cands }) {
  modal('망 확인', `회선 통신사를 ${carrier}(으)로 바꿨습니다. 어느 망인가요? (옮길 곳에서 같은 통신사·같은 망을 빼는 데 씁니다)`, [
    { label: '나중에' },
    ...cands.map((n) => ({ label: n, cls: ' ', fn: async () => { line.network = n; await save(); refreshAll(); } })),
  ]);
}
const END_REASON = { port: '번호이동', cancel: '해지' };
/** 혜택 줄 이름: 종류 / 이름(화면에서만 '코드'라는 말을 뺌, 저장된 이름은 그대로) */
const cleanLabel = (s) => String(s ?? '').replace(/\s*코드\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
function payName(p) {
  const k = String(p.kind ?? '').trim();
  const n = cleanLabel(p.label);
  if (!k) return n;
  if (!n || n.includes(k)) return n || k;
  if (k.includes(n)) return k;
  return `${k} / ${n}`;
}
/** 같은 이름·단위끼리 합친 혜택 목록: [{name, unit, total}] (원 큰 순) */
function benefitGroups(list, field = 'amount') {
  const m = new Map();
  for (const p of list) {
    if (p.status === 'skip') continue;
    const v = p[field];
    if (v === null || v === undefined || v === 0) continue;
    const name = String(p.kind ?? '').trim() || cleanLabel(p.label) || '(이름 없음)';
    const unit = p.unit || '단위 미상';
    const key = `${name}|${unit}`;
    const g = m.get(key) ?? { name, unit, total: 0 };
    g.total += v;
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => (b.unit === '원') - (a.unit === '원') || b.total - a.total);
}
const groupText = (gs) => gs.map((g) => `${g.name} ${won(g.total)}${g.unit === '단위 미상' ? '' : g.unit}`).join(' / ');
/** 요약 칸 전용 줄임 이름: 네이버페이→Npay, ○○ 상품권→○○, M마켓 포인트→M포인트 */
const shortName = (n) => String(n ?? '').replace(/네이버\s*페이/g, 'Npay').replace(/M마켓\s*포인트/g, 'M포인트').replace(/^(.+?)\s*(모바일\s*)?상품권$/, '$1').trim() || n;
/** 요약 칸 전용 금액: 1만 이상 원·P는 '18만'·'2.5만P' */
const shortAmt = (v, unit) => {
  if ((unit === '원' || unit === 'P') && Math.abs(v) >= 10000) { const m = Math.round(v / 1000) / 10; return `${m.toLocaleString('ko-KR')}만${unit === 'P' ? 'P' : ''}`; }
  return `${won(v)}${unit === '단위 미상' ? '' : unit}`;
};
const groupShort = (gs) => gs.map((g) => `${shortName(g.name)} ${shortAmt(g.total, g.unit)}`).join(' / ');

// ── 오른쪽: 회선 자세히 ──
function renderLineDetail() {
  const line = L.lines.find((l) => l.id === L.lineId);
  $('lineEmptyDetail').hidden = Boolean(line);
  $('lineDetail').hidden = !line;
  if (!line) return;
  // 첫 칸: 번호(별칭은 왼쪽 목록에만) + 수정·삭제, 아랫줄에 명의·통신사·망·가입 수
  $('ldTitle').textContent = formatPhone(line.number);
  const lineSubs = L.subs.filter((s) => s.lineId === line.id);
  const nActive = lineSubs.filter((s) => s.status === 'active').length;
  $('ldMeta').textContent = `${[line.owner ? `명의 ${line.owner}` : '명의 미입력', line.carrier, line.network ? (line.network === line.carrier ? null : line.network) : '망 미입력'].filter(Boolean).join(' · ')} / ${lineSubs.length ? `가입 ${lineSubs.length}건${nActive ? `(진행 ${nActive})` : ''}` : '가입 없음'}`;
  $('ldBtns').replaceChildren(
    el('button', { type: 'button', class: 'btn ghost sm', text: '회선 수정', onclick: () => lineForm(line) }),
    el('button', { type: 'button', class: 'btn danger sm', text: '회선 삭제', onclick: () => modal('회선 삭제', `${formatPhone(line.number)}와 이 회선의 가입 기록·수령 체크를 모두 지웁니다. 되돌릴 수 없습니다(백업 파일이 있으면 복원 가능).`, [{ label: '취소' }, { label: '삭제', cls: 'danger', fn: async () => {
      const subIds = new Set(L.subs.filter((s) => s.lineId === line.id).map((s) => s.id));
      L.payouts = L.payouts.filter((p) => !subIds.has(p.subId));
      L.subs = L.subs.filter((s) => s.lineId !== line.id);
      L.lines = L.lines.filter((l) => l.id !== line.id);
      L.lineId = null; L.subId = null;
      await save(); showLineDetail(false); renderLines(); toast('지웠습니다');
    } }]) }));
  // 가입 기록: 한 줄에 상태·개통일·월 요금·가입코드(통신사는 지금 회선과 다를 때만 — 예전 가입)
  const subs = lineSubs.sort((a, b) => (b.activationDate ?? '').localeCompare(a.activationDate ?? ''));
  $('ldSubs').hidden = !subs.length;
  $('ldSubsEmpty').hidden = subs.length > 0;
  const sub = subs.find((s) => s.id === L.subId);
  const left = leftovers(line.id);
  $('ldOld').hidden = !left.olds.length;
  $('ldOld').replaceChildren(...(left.olds.length ? [
    el('p', { text: `새로 옮긴 뒤에도 예전 가입이 진행으로 남아 있습니다: ${left.olds.map(subShort).join(', ')}` }),
    el('button', { type: 'button', class: 'btn sm', text: '예전 가입 끝내기', onclick: () => modal('예전 가입 끝내기', `${left.olds.map(subShort).join(', ')} 가입을 ${shortDate(left.newest.activationDate)}에 번호이동으로 끝난 것으로 표시합니다. 그 달 뒤의 안 받은 혜택은 현황 합계에서 빠지고, 가입 이력에서 다시 진행으로 되돌릴 수 있습니다.`, [{ label: '취소' }, { label: '끝내기', cls: ' ', fn: async () => { for (const s of left.olds) endByMove(s, left.newest.activationDate); await save(); renderLines(); toast('예전 가입을 끝냈습니다'); } }]) })] : []));
  // 제목만(최대 2줄), 작은 줄: 상태·개통일·요금제+월 요금(한 덩어리)·가입코드. 고른 가입 줄 안에 관리 버튼
  $('ldSubs').replaceChildren(...subs.map((s) => el('li', { 'aria-current': String(s.id === L.subId) },
    el('button', { type: 'button', onclick: () => { L.subId = s.id; renderLineDetail(); } },
      el('div', { class: 't one', text: s.title }),
      // 상태 원 오른쪽에 2줄을 같은 시작점으로: 개통일 · 통신사 · 가입코드 / 월 요금 · 요금제
      el('div', { class: 'subinfo' },
        el('span', { class: `badge ${s.status === 'active' ? 'okb' : 'gray'}`, text: s.status === 'active' ? '진행' : `종료${s.endReason ? ` · ${END_REASON[s.endReason]}` : ''}${s.endedAt ? ` ${shortDate(s.endedAt)}` : ''}` }),
        el('div', { class: 'l1', text: [`개통일 ${shortDate(s.activationDate) ?? '?'}`, s.carrier || null, s.code ? `가입코드 ${s.code}` : null].filter(Boolean).join(' · ') }),
        el('div', { class: 'l2', text: [s.kept ? feeText(s) : s.fee !== null && s.fee !== undefined && s.fee !== '' ? `월 ${won(s.fee)}원` : null, s.kept ? null : s.plan || null].filter(Boolean).join(' · ') || '월 요금·요금제 미입력' }))),
    s.id === L.subId ? subActions(s) : null)));
  renderSub();
}

/** 고른 가입 줄 안의 관리 버튼(새 가입은 머리줄 '＋ 새 가입') */
function subActions(sub) {
  return el('div', { class: 'row wrap subbtns' },
    el('button', { type: 'button', class: 'btn ghost sm', text: '수정', onclick: () => manualSubForm(sub) }),
    el('button', { type: 'button', class: 'btn ghost sm', text: '혜택 추가', onclick: () => addGiftsForm(sub) }),
    sub.status === 'active'
      ? el('button', { type: 'button', class: 'btn ghost sm', text: '종료', onclick: () => modal('가입 종료', '이 가입을 끝난 것으로 표시합니다. 남은 혜택 줄과 받음 체크는 그대로 남고, 가입 이력에서 다시 볼 수 있습니다. 어떻게 끝났나요?', [
        { label: '취소' },
        ...Object.entries(END_REASON).map(([k, label]) => ({ label, cls: k === 'port' ? ' ' : '', fn: async () => { sub.status = 'ended'; sub.endReason = k; sub.endedAt = new Date().toISOString(); await save(); renderLines(); } })),
      ]) })
      : el('button', { type: 'button', class: 'btn ghost sm', text: '다시 진행으로', onclick: async () => { sub.status = 'active'; sub.endedAt = null; sub.endReason = null; await save(); renderLines(); } }),
    el('button', { type: 'button', class: 'btn danger sm', text: '삭제', onclick: () => modal('가입 삭제', '이 가입 기록과 혜택 줄·수령 체크를 지웁니다.', [{ label: '취소' }, { label: '삭제', cls: 'danger', fn: async () => { L.payouts = L.payouts.filter((p) => p.subId !== sub.id); L.subs = L.subs.filter((s) => s.id !== sub.id); L.subId = null; await save(); renderLines(); } }]) }));
}

/** 고른 가입에 혜택 추가: 직접 입력과 같은 '혜택 + 횟수' 칸 */
function addGiftsForm(sub) {
  const act = el('input', { type: 'date', value: sub.activationDate || todayStr(), 'aria-label': '개통일' });
  const gifts = giftRows(act);
  modal('혜택 추가', el('div', { class: 'form' },
    el('p', { class: 'hint', text: `개통일 ${sub.activationDate || '?'} 기준으로 시작 달을 셉니다. 한 줄씩 고치는 건 아래 월별 혜택의 [수정]으로 합니다.` }), gifts.box), [
    { label: '취소' },
    { label: '추가', cls: '', fn: async () => {
      const list = gifts.build(sub.activationDate || act.value);
      if (!list.length) { toast('추가할 혜택이 없습니다'); return; }
      L.payouts.push(...toPayouts(sub.id, list).map((x) => ({ ...x, manual: true })));
      await save(); renderLines(); toast(`혜택 ${list.length}줄을 추가했습니다`);
    } },
  ]);
}


/** 개통일부터 해당 월 말일까지 'n개월 n일'(일할 계산과 같은 기준: 끝 달 다음 달 1일 전날까지) */
function spanText(fromDate, toYm) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(fromDate ?? '') || !/^\d{4}-\d{2}$/.test(toYm ?? '')) return null;
  const [y, m, d] = fromDate.slice(0, 10).split('-').map(Number);
  const [ty, tm] = toYm.split('-').map(Number);
  const end = new Date(Date.UTC(ty, tm, 1)); // 끝 달 다음 달 1일(이 날 전까지)
  let months = 0;
  const at = (k) => { const t = new Date(Date.UTC(y, m - 1 + k, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))); };
  while (at(months + 1) <= end) months++;
  const days = Math.round((end - at(months)) / 86400000);
  return `${months ? `${months}개월` : ''}${months && days ? ' ' : ''}${days ? `${days}일` : ''}` || '0일';
}

/** 요약 칸 한 줄: 이름 + 값(한 줄, 넘치면 … / scroll이면 좌우로 밀기) */
const sumRow = (k, v, { cls = '' } = {}) => el('div', { class: `sr ${cls}` }, el('span', { class: 'k', text: k }), el('span', { class: 'v scroll', text: v }));

/** 골라 둔 요금제의 요금: 언제까지 얼마, 그 뒤 얼마 */
const feeText = (s) => `월 ${won(s.fee)}원${keptEnd(s) ? ` (${ymLabel(keptEnd(s))}까지), 이후 ${won(s.kept.after)}원` : ''}`;
/** 골라 둔 요금제 내용(목록이 바뀌어도 가입할 때 그대로) */
function keptRows(sub) {
  const k = sub.kept;
  return [sumRow('데이터', [k.data, k.call && `통화 ${k.call}`].filter(Boolean).join(' · ') || '모름'),
    k.perks?.length ? sumRow('혜택', k.perks.join(' / ')) : null, k.note ? sumRow('참고', k.note) : null].filter(Boolean);
}
function summaryBox(sub, ps) {
  if (sub.kept && sub.status !== 'ended') {
    const r = switchPlan(sub, L.payouts, { threshold: thresholdOf(), today: todayStr() });
    return [...keptRows(sub), sumRow('이동 시점', r.feeUp ? `언제든. 늦어도 ${ymLabel(r.untilYm)} 안에` : '언제든', { cls: r.ok && r.feeUp && r.status !== 'later' ? 'warn' : '' })];
  }
  if (sub.status === 'ended') {
    const got = benefitGroups(ps, 'received');
    return [
      ...(sub.kept ? keptRows(sub) : []),
      sumRow('기간', `${ymLabel(String(sub.activationDate ?? '').slice(0, 7)) || '?'} ~ ${sub.endedAt ? ymLabel(sub.endedAt.slice(0, 7)) : '?'}${sub.endReason ? ` (${END_REASON[sub.endReason]})` : ''}`),
      sumRow('받은 혜택', got.length ? groupShort(got) : '받음 체크 없음'),
      sumRow('예정이던 혜택', groupShort(benefitGroups(ps)) || '없음'),
    ];
  }
  const thr = thresholdOf();
  const r = switchPlan(sub, L.payouts, { threshold: thr, today: todayStr() });
  if (!r.ok) {
    return [
      sumRow('총 혜택', groupShort(benefitGroups(ps)) || '없음'),
      sumRow('이동 시점', `계산 못 함(${r.reason})`, { cls: 'warn' }),
    ];
  }
  // 갈아탈 시점까지(그 달 혜택 포함) 기준. 원·포인트(1P=1원)만 이득 계산, 개수 혜택은 함께 적어 둠
  const kept = r.rows.filter((x) => x.ym <= r.untilYm);
  const fee = kept.reduce((a, x) => a + (x.fee ?? 0), 0);
  const months = Math.max(1, r.monthsHeld ?? kept.length);
  const inRange = ps.filter((p) => !p.ym || p.ym <= r.untilYm);
  const groups = benefitGroups(inRange);
  const cum = kept.at(-1)?.cum ?? 0;
  const per = Math.round(cum / months);
  // 개수 혜택(윌 등)은 평균 대신 '한 번에 받는 양(횟수)'으로: 윌 10개(3회)
  const perOther = groups.filter((g) => !MONEY_UNITS.includes(g.unit) && g.unit !== '단위 미상').map((g) => {
    const xs = inRange.filter((p) => p.status !== 'skip' && p.amount && (p.unit || '단위 미상') === g.unit && ((String(p.kind ?? '').trim() || cleanLabel(p.label) || '(이름 없음)') === g.name));
    const same = xs.length && xs.every((p) => p.amount === xs[0].amount);
    return same ? `${shortName(g.name)} ${won(xs[0].amount)}${g.unit}(${xs.length}회)` : `${shortName(g.name)} 모두 ${won(g.total)}${g.unit}`;
  });
  const sign = (n) => `${n < 0 ? '−' : ''}${won(Math.abs(n))}`;
  // 순이득(혜택 − 요금) ÷ 기간, 100원 단위 반올림. 개수 혜택은 한 번에 받는 양(횟수)
  const perR = Math.round(per / 100) * 100;
  // 이동 시점: 기준 이상 마지막 달 혜택을 받은 뒤 그 달에 옮겨도 됨(유지 조건이 있으면 그 달까지는 이미 반영됨)
  const when = r.status === 'done' ? `혜택 모두 지남(마지막 ${ymLabel(r.rows.at(-1).ym)}) — 지금 이동` : `${ymLabel(r.untilYm)} 혜택 수령 후`;
  const span = spanText(sub.activationDate, r.untilYm);
  return [
    sumRow('총 요금', `${won(fee)}원 (${span ?? `${months}개월`}, 월 ${won(sub.fee)}원)`),
    sumRow('총 혜택', groupShort(groups) || '없음'),
    sumRow('월 이득', `약 ${sign(perR)}원${perOther.length ? ` / ${perOther.join(' / ')}` : ''}`),
    sumRow('이동 시점', when, { cls: r.status === 'now' || r.status === 'next' || r.status === 'done' ? 'warn' : '' }),
  ];
}

function renderSub() {
  const sub = L.subs.find((s) => s.id === L.subId && s.lineId === L.lineId);
  $('ldSub').hidden = !sub;
  if (!sub) return;
  const ps = L.payouts.filter((p) => p.subId === sub.id);
  // 반복되는 행사 제목은 빼고, 칸 안의 칸(요약) → 달별 이득 표 → 월별 혜택 줄
  $('lsBox').replaceChildren(...summaryBox(sub, ps));
  requestAnimationFrame(() => { for (const v of $('lsBox').querySelectorAll('.v.scroll')) v.classList.toggle('more', v.scrollWidth > v.clientWidth + 1); });
  $('lsSwitch').replaceChildren(...switchDetail(sub));
  const nowYm = todayStr().slice(0, 7);
  $('lsMonths').replaceChildren(...groupByMonth(ps).map((g) => el('li', {},
    el('div', { class: 'mh' }, el('span', { text: /^\d{4}-\d{2}$/.test(g.key) ? ymLabel(g.key) : g.key }), el('span', { text: unitsText(sumByUnit(g.items).plan) })),
    el('ul', { class: 'pays' }, ...g.items.map((p) => {
      const cb = el('input', { type: 'checkbox', checked: p.status === 'done', 'aria-label': `${p.label} 받음` });
      cb.addEventListener('change', () => receiveChange(p, cb.checked ? markReceived(p, { full: true, date: todayStr() }) : markReceived(p, {}), renderLines));
      const late = p.status !== 'done' && p.status !== 'skip' && p.ym && p.ym < nowYm;
      return el('li', { class: `pay ${p.status}` },
        el('label', { class: 'payl' }, cb, el('span', { class: 'pn', text: payName(p), title: `${p.kind ? `${p.kind} · ` : ''}${p.label}` })),
        el('span', { class: 'amt', text: amt(p.amount, p.unit) }),
        el('div', { class: 'paym' },
          p.status === 'partial' ? el('span', { class: 'badge warnb', text: `일부 ${won(p.received)}${p.unit ?? ''}` }) : null,
          p.status === 'done' && p.receivedDate ? el('span', { class: 'hint', text: `받음 ${p.receivedDate}` }) : null,
          p.status === 'skip' ? el('span', { class: 'badge gray', text: '못 받음' }) : null,
          late ? el('span', { class: 'badge warnb', text: '지난달 — 확인' }) : null,
          p.whenRaw ? el('span', { class: 'hint', text: p.whenRaw }) : null,
          el('button', { type: 'button', class: 'more', text: '⋯', 'aria-label': `${p.label} 더 보기`, onclick: () => payMenu(p) })));
    })))));
  if (!ps.length) $('lsMonths').replaceChildren(el('li', { class: 'hint', text: '혜택 줄이 없습니다. 위 가입 줄의 [혜택 추가]로 넣어 주세요.' }));
}


/** 혜택 줄 [⋯]: 못 받음(되살리기) / 받은 금액 다름 / 수정 / 지우기(직접 넣은 줄만) — 세로 목록 */
function payMenu(p) {
  const go = (fn) => () => { $('modal').classList.remove('on'); fn(); };
  const item = (label, fn, cls = 'ghost') => el('button', { type: 'button', class: `btn ${cls} block`, text: label, onclick: go(fn) });
  modal(payName(p), el('div', { class: 'menu' },
    el('p', { class: 'hint', text: `${p.ym ? ymLabel(p.ym) : easyWhen(p.rel)} · 예정 ${amt(p.amount, p.unit)}${p.status === 'skip' ? ' · 못 받음' : ''}` }),
    item(p.status === 'skip' ? '되살리기' : '못 받음', async () => { Object.assign(p, p.status === 'skip' ? markReceived(p, {}) : { status: 'skip' }); await save(); refreshAll(); }),
    item('받은 금액 다름', () => partialForm(p)),
    item('수정', () => payoutForm(p)),
    p.manual ? item('지우기', async () => { L.payouts = L.payouts.filter((x) => x.id !== p.id); await save(); refreshAll(); }, 'danger') : null), [
    { label: '닫기' },
  ]);
}

// ── 조회 탭: 한 달씩, 명의자 → 회선 → 혜택 ──
function refreshAll() { renderLines(); if (!$('sumPanes').hidden) renderSummary(); }

// CSP(style-src 'self')라 style 속성 글자 대신 CSSOM으로 너비를 준다
function barFill(pct) { const d = el('div', { class: 'bf' }); d.style.width = `${pct}%`; return d; }
function bars(box, obj) {
  const rows = Object.entries(obj).map(([k, units]) => ({ k, units, won: units['원'] ?? 0 })).sort((a, b) => b.won - a.won || a.k.localeCompare(b.k, 'ko'));
  const max = Math.max(1, ...rows.map((r) => r.won));
  box.replaceChildren(...(rows.length ? rows.map((r) => el('li', {},
    el('div', { class: 'bh' }, el('span', { text: r.k }), el('span', { text: unitsText(r.units) })),
    el('div', { class: 'bt' }, barFill(Math.round((r.won / max) * 100))))) : [el('li', { class: 'hint', text: '없음' })]));
}

const SW_BADGE = { now: ['warnb', '지금 이동'], next: ['warnb', '이번 달 수령 후 이동'], later: ['gray', ''], done: ['gray', '혜택 끝남'] };
const SW_ORDER = { now: 0, next: 1, later: 2, done: 3 };
/** 회선 자세히: 달별 이득 표(갈아탈 시점 문장은 요약 칸에) */
function switchDetail(sub) {
  if (sub.status === 'ended') return [];
  const thr = thresholdOf();
  const r = switchPlan(sub, L.payouts, { threshold: thr, today: todayStr() });
  if (!r.ok) return r.warnings?.length ? r.warnings.map((w) => el('p', { class: 'hint warn', text: `⚠ ${w}` })) : [];
  const th = (t) => el('th', { text: t });
  const td = (t, cls = '') => el('td', { text: t, class: cls });
  const sign = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${won(Math.abs(n))}`;
  return [el('details', {}, el('summary', { text: '월별 혜택 보기' }), el('div', { class: 'tablewrap' }, el('table', { class: 'ntab' },
      el('thead', {}, el('tr', {}, th('달'), th('요금'), th('혜택'), th('해당 월 이득'), th('누적'))),
      el('tbody', {}, ...r.rows.map((x) => el('tr', { class: x.ym === r.untilYm ? 'sel' : '' },
        td(`${ymLabel(x.ym)}${x.k === 0 ? ' (쓴 날만큼)' : ''}`), td(won(x.fee)), td(x.gift ? won(x.gift) : '—'), td(sign(x.gain), x.k > 0 && x.gain < thr ? 'neg' : ''), td(sign(x.cum))))))),
      sub.kept ? null : el('p', { class: 'hint', text: `해당 월 이득(받는 혜택 − 요금)이 기준 ${won(thr)}원 이상인 동안 유지하는 것으로 계산합니다(설정에서 바꿈). 원과 포인트만 셉니다.` })),
    ...r.warnings.map((w) => el('p', { class: 'hint warn', text: `⚠ ${w}` }))];
}

/** 조회 탭 고르기(명의자·회선)에 맞춰 앞으로 6개월 지급 예정·번호이동 달 → .ics 내려받기 */
function exportIcs() {
  const S2 = L.sum;
  const nowYm = todayStr().slice(0, 7);
  const endYm = shiftYm(nowYm, 6);
  const opt = { threshold: thresholdOf(), today: todayStr() };
  const lines = L.lines.filter((l) => (!S2.owner || (S2.owner === '(미입력)' ? !l.owner : l.owner === S2.owner)) && (!S2.lineId || l.id === S2.lineId));
  const ev = [];
  for (const l of lines) {
    const tag = `${l.alias || `…${String(l.number).slice(-4)}`}`;
    for (const sub of L.subs.filter((s) => s.lineId === l.id && s.status !== 'ended')) {
      for (const p of L.payouts.filter((x) => x.subId === sub.id && x.ym && x.ym >= nowYm && x.ym <= endYm && x.status !== 'skip' && x.status !== 'done')) {
        const d = payDate(p.ym, p.whenRaw);
        ev.push({ uid: `pay-${p.id}`, date: d.date, title: `[혜택] ${tag} ${sub.carrier || ''} ${p.label} ${p.amount !== null && p.amount !== undefined ? `${won(p.amount)}${p.unit ?? ''}` : ''}`.replace(/\s+/g, ' ').trim(),
          desc: [d.dayKnown ? null : '날짜 모름 — 해당 월 1일에 넣음', p.whenRaw ? `지급 시기: ${p.whenRaw}` : null, '받으면 앱에서 받음 체크(기준 미만 달 직전이면 옮길 곳 알림)'].filter(Boolean).join('\n') });
      }
      const r = switchPlan(sub, L.payouts, opt);
      if (r.ok && r.status !== 'done' && r.untilYm >= nowYm && r.untilYm <= endYm) {
        // 그 달 혜택 지급 예정일(모르면 1일)에 '받은 뒤 옮기기' 일정
        const last = L.payouts.filter((x) => x.subId === sub.id && x.ym === r.untilYm && x.status !== 'skip').map((x) => payDate(x.ym, x.whenRaw)).sort((a, b) => b.date.localeCompare(a.date))[0] ?? payDate(r.untilYm, '');
        ev.push({ uid: `move-${sub.id}-${r.untilYm}`, date: last.date, title: `[번호이동] ${tag} ${sub.carrier || ''} — ${r.feeUp ? '요금 오르기 전에 옮기기' : '혜택 받으면 옮길 곳 찾기'}`.replace(/\s+/g, ' '), desc: r.feeUp ? `${ymLabel(r.feeUp.ym)}부터 월 ${won(r.feeUp.fee)}원` : `${ymLabel(r.untilYm)} 혜택 수령 후 이동(그 뒤 혜택은 해당 월 이득이 기준 ${won(opt.threshold)}원 미만)${last.dayKnown ? '' : '\n지급일 모름 — 해당 월 1일에 넣음'}` });
      }
    }
  }
  if (!ev.length) { toast('내보낼 일정이 없습니다(앞으로 6개월 지급 예정·번호이동 없음)'); return; }
  const a = el('a', { href: URL.createObjectURL(new Blob([buildIcs(ev)], { type: 'text/calendar' })), download: `알뜰폰_일정_${todayStr()}_클로드.ics` });
  document.body.append(a); a.click(); a.remove();
  toast(`일정 ${ev.length}개를 캘린더 파일로 만들었습니다 — 파일을 열어 캘린더에 추가하세요`);
}
const TODO_BADGE = { overdue: ['warnb', '확인 안 됨'], move: ['warnb', '번호이동'], pack: ['warnb', '쿠폰팩 고르기'], due: ['', '이번 달'], soon: ['gray', '다음 달'] };
function renderTodo(S2) {
  const lines = L.lines.filter((l) => (!S2.owner || (S2.owner === '(미입력)' ? !l.owner : l.owner === S2.owner)) && (!S2.lineId || l.id === S2.lineId));
  const items = todoItems(lines, L.subs, L.payouts, { today: todayStr(), threshold: thresholdOf() });
  const n = (k) => items.filter((x) => x.kind === k).length;
  $('todoInfo').textContent = items.length ? [['overdue', '확인 안 됨'], ['move', '번호이동'], ['pack', '쿠폰팩'], ['due', '이번 달'], ['soon', '다음 달']].filter(([k]) => n(k)).map(([k, t]) => `${t} ${n(k)}`).join(' · ') : '할 일이 없습니다.';
  // 회선별로 묶고(회선 이름은 한 번), 할 일은 한 줄씩: [원] (지난 달이면 달) 혜택 이름 … 금액
  const payOf = new Map(L.payouts.map((p) => [p.id, p]));
  const groups = new Map();
  for (const x of items) { if (!groups.has(x.lineId)) groups.set(x.lineId, []); groups.get(x.lineId).push(x); }
  const open = (x) => () => { L.subId = x.subId; switchHook('lines'); openLine(x.lineId, true); };
  $('todoList').replaceChildren(...[...groups.entries()].map(([lineId, xs]) => {
    const l = L.lines.find((y) => y.id === lineId);
    return el('div', { class: 'tgroup' },
      el('button', { type: 'button', class: 'tghead', onclick: open(xs[0]) },
        el('span', { class: 'tn', text: l ? `${formatPhone(l.number)}${l.alias ? ` · ${l.alias}` : ''}` : '?' }),
        l?.owner ? el('span', { class: 'badge gray', text: l.owner }) : null),
      el('ul', { class: 'tlist' }, ...xs.map((x) => {
        const p = x.payoutId ? payOf.get(x.payoutId) : null;
        const when = x.kind === 'overdue' || x.kind === 'pack' ? `${ymLabel(x.ym)} · ` : '';
        const text = p ? `${when}${payName(p)}${x.kind === 'pack' ? ' — 문자 받으면 30일 안에 고르기' : ''}` : x.text;
        return el('li', {}, el('button', { type: 'button', onclick: open(x) },
          el('span', { class: `badge ${TODO_BADGE[x.kind][0]}`, text: TODO_BADGE[x.kind][1] }),
          el('span', { class: 'tx', text }),
          p ? el('span', { class: 'ta', text: amt(p.amount, p.unit) }) : null));
      })));
  }));
}
/** 현황 탭: 진행 중 가입들의 이동 시점(가까운 순) */
function renderSwitchList(S2) {
  const thr = thresholdOf();
  const today = todayStr();
  const nowYm = today.slice(0, 7);
  const lines = L.lines.filter((l) => (!S2.owner || (S2.owner === '(미입력)' ? !l.owner : l.owner === S2.owner)) && (!S2.lineId || l.id === S2.lineId));
  const items = [];
  let skipped = 0;
  for (const l of lines) for (const sub of L.subs.filter((s) => s.lineId === l.id && s.status !== 'ended')) {
    const r = switchPlan(sub, L.payouts, { threshold: thr, today });
    if (!r.ok) { skipped++; continue; }
    items.push({ l, sub, r });
  }
  items.sort((a, b) => SW_ORDER[a.r.status] - SW_ORDER[b.r.status] || a.r.moveYm.localeCompare(b.r.moveYm));
  const soon = items.filter((x) => x.r.status === 'now' || x.r.status === 'next' || x.r.status === 'done').length;
  $('switchInfo').textContent = items.length
    ? `진행 중 가입 ${items.length}건 · 곧 이동 ${soon}건 · 기준 해당 월 이득 ${won(thr)}원${skipped ? ` · 계산 못 한 가입 ${skipped}건(개통일·요금·혜택 금액 확인)` : ''}`
    : (skipped ? `계산할 수 있는 가입이 없습니다(${skipped}건: 개통일·월 요금·혜택 금액을 확인해 주세요).` : '진행 중인 가입이 없습니다.');
  $('switchList').replaceChildren(...items.map(({ l, sub, r }) => {
    const left = r.status === 'later' ? `${monthsBetween(nowYm, r.untilYm)}개월 뒤` : r.status === 'now' && r.moveYm < nowYm ? '이동 시점 지남' : SW_BADGE[r.status][1];
    return el('li', {}, el('button', { type: 'button', onclick: () => { L.subId = sub.id; switchHook('lines'); openLine(l.id, true); } },
      el('div', { class: 't', text: `${formatPhone(l.number)}${l.alias ? ` · ${l.alias}` : ''}` }),
      el('div', { class: 's' },
        el('span', { class: `badge ${SW_BADGE[r.status][0]}`, text: left }),
        el('span', { class: 'one', text: [r.feeUp ? `${ymLabel(r.untilYm)}까지 쓰고 이동` : r.status === 'done' ? `혜택 끝(${ymLabel(r.rows.at(-1).ym)})` : `${ymLabel(r.untilYm)} 혜택 수령 후 이동`, sub.carrier || l.carrier || null, l.owner || null].filter(Boolean).join(' · ') }))));
  }));
}
const monthsBetween = (a, b) => { const [ay, am] = a.split('-').map(Number); const [by, bm] = b.split('-').map(Number); return (by - ay) * 12 + (bm - am); };

export function renderSummary() {
  const S2 = L.sum;
  S2.ym ??= todayStr().slice(0, 7);
  const owners = ownersOf(L.lines);
  const hasBlank = L.lines.some((l) => !l.owner);
  const chip = (v, label) => el('button', { type: 'button', class: `chip${S2.owner === v ? ' on' : ''}`, 'aria-pressed': String(S2.owner === v), text: label, onclick: () => { S2.owner = v; S2.lineId = ''; renderSummary(); } });
  $('sumOwners').replaceChildren(chip('', '명의 전체'), ...owners.map((o) => chip(o, o)), ...(hasBlank ? [chip('(미입력)', '명의 미입력')] : []));
  const lineChoices = L.lines.filter((l) => !S2.owner || (S2.owner === '(미입력)' ? !l.owner : l.owner === S2.owner));
  if (S2.lineId && !lineChoices.some((l) => l.id === S2.lineId)) S2.lineId = '';
  $('sumLine').replaceChildren(el('option', { value: '', text: '모든 회선' }), ...lineChoices.map((l) => el('option', { value: l.id, text: `${formatPhone(l.number)}${l.alias ? ` · ${l.alias}` : ''}${l.owner ? ` · ${l.owner}` : ''}` })));
  $('sumLine').value = S2.lineId;
  $('sumYm').textContent = ymLabel(S2.ym);
  renderSwitchList(S2);
  renderTodo(S2);
  const v = monthView(L.lines, L.subs, L.payouts, S2);
  $('sumPlan').textContent = Object.keys(v.plan).length ? unitsText(v.plan) : '0';
  $('sumSub').textContent = `받음 ${unitsText(v.got)} · 남음 ${unitsText(v.left)} · ${v.doneCount}/${v.count}건 받음${v.noMonth ? ` · 지급 달 모르는 혜택 ${v.noMonth}건(회선 탭에서 확인)` : ''}`;
  bars($('sumKinds'), v.byKind);
  bars($('sumOwnersBar'), v.byOwner);
  $('sumInfo').textContent = L.lines.length ? `${ymLabel(S2.ym)} 받을 혜택 ${v.count}건 · 체크 = 받음` : '회선 탭에서 회선과 가입 기록을 먼저 만들어 주세요.';
  const nowYm = todayStr().slice(0, 7);
  $('sumList').replaceChildren(...(v.groups.length ? v.groups.map((g) => el('div', { class: 'card sumgrp' },
    el('h4', {}, el('button', { type: 'button', class: 'linkbtn', text: `${formatPhone(g.line.number)}${g.line.alias ? ` · ${g.line.alias}` : ''}`, onclick: () => { L.subId = g.sub.id; switchHook('lines'); openLine(g.line.id, true); } })),
    el('p', { class: 'hint one', text: [g.line.owner || '명의 미입력', g.sub.carrier, g.sub.title, g.sub.status === 'ended' ? '가입 종료' : null].filter(Boolean).join(' · ') }),
    el('ul', { class: 'pays' }, ...g.items.map((p) => {
      const cb = el('input', { type: 'checkbox', checked: p.status === 'done', 'aria-label': `${p.label} 받음` });
      cb.addEventListener('change', () => receiveChange(p, cb.checked ? markReceived(p, { full: true, date: todayStr() }) : markReceived(p, {}), refreshAll));
      const late = p.status !== 'done' && p.status !== 'skip' && p.ym < nowYm;
      return el('li', { class: `pay ${p.status}` },
        el('label', { class: 'payl' }, cb, el('span', { class: 'pn', text: payName(p), title: `${p.kind ? `${p.kind} · ` : ''}${p.label}` })),
        el('span', { class: 'amt', text: amt(p.amount, p.unit) }),
        el('div', { class: 'paym' },
          p.status === 'partial' ? el('span', { class: 'badge warnb', text: `일부 ${won(p.received)}${p.unit ?? ''}` }) : null,
          p.status === 'done' && p.receivedDate ? el('span', { class: 'hint', text: `받음 ${p.receivedDate}` }) : null,
          p.status === 'skip' ? el('span', { class: 'badge gray', text: '못 받음' }) : null,
          late ? el('span', { class: 'badge warnb', text: '지난달 — 확인' }) : null,
          p.whenRaw ? el('span', { class: 'hint', text: p.whenRaw }) : null,
          el('button', { type: 'button', class: 'more', text: '⋯', 'aria-label': `${p.label} 더 보기`, onclick: () => payMenu(p) })));
    })))) : [el('div', { class: 'card' }, el('p', { class: 'hint', text: `${ymLabel(S2.ym)}에 받을 혜택이 없습니다.` }))]));
}

// ── 탭 ──
let switchHook = () => {};
let regenHook = async () => { throw new Error('준비 안 됨'); };
let thresholdOf = () => 10000;
/** 쌀먹 행사 가입: 지금 개통일·요금제·행사 검토로 혜택 줄을 다시 만든다(받은 표시는 같은 혜택·같은 달이면 유지) */
async function regenSub(sub) {
  let fresh;
  try { fresh = sub.kept ? planPayouts(sub.kept, sub.activationDate) : await regenHook(sub); } catch (e) { toast(`다시 만들 수 없음: ${e.message}`); return; }
  const old = L.payouts.filter((p) => p.subId === sub.id);
  const r = regenPayouts(sub.id, old, fresh);
  const sumOld = unitsText(sumByUnit(old).plan);
  const sumNew = unitsText(sumByUnit(r.payouts).plan);
  modal('지급 다시 만들기', el('div', {},
    el('p', { text: `지금 ${old.length}줄(${sumOld}) → 새로 ${r.payouts.length}줄(${sumNew}).` }),
    el('p', { class: 'hint', text: `개통일 ${sub.activationDate} · 요금제 ${sub.plan || '?'}. 받은 표시 ${r.kept}건과 직접 넣은 줄은 그대로 둡니다.` }),
    r.removedWithReceipt.length ? el('p', { class: 'warn', text: `⚠ 받은 표시가 있는데 새 계산에 없는 줄 ${r.removedWithReceipt.length}개가 지워집니다: ${r.removedWithReceipt.map((p) => `${p.ym ?? easyWhen(p.rel)} ${p.label}`).join(', ')}` }) : null), [
    { label: '취소' },
    { label: '다시 만들기', cls: ' ', fn: async () => { L.payouts = [...L.payouts.filter((p) => p.subId !== sub.id), ...r.payouts]; await save(); refreshAll(); toast('혜택 줄을 다시 만들었습니다'); } },
  ]);
}
let pickHook = () => {};
let createdHook = () => {};
/** 행사 고르기를 그만두거나 직접 입력으로 갈 때 회선 열기 */
export function openLineById(id, manual = false) { if (!L.lines.some((l) => l.id === id)) return; openLine(id); if (manual) manualSubForm(); }
export function switchToLines() { switchHook('lines'); }
/** 옮길 곳에서 고른 회선: 가입 기록을 만들 때 이 회선이 먼저 골라져 있게 */
export function preferLine(id) { if (L.lines.some((l) => l.id === id)) L.lineId = id; }
/** 옮길 곳·행사 상세용: 회선마다 지금 형편(lib/fit.mjs lineNow) + 부르는 이름. 옮길 때가 가까운 순 */
export function linesForWait() {
  return L.lines.map((l) => {
    const short = l.alias || formatPhone(l.number);
    return { ...nowOf(l), short: l.owner ? `${short} · ${l.owner}` : short, label: `${formatPhone(l.number)}${l.alias ? ` · ${l.alias}` : ''}${l.owner ? ` · ${l.owner}` : ''}` };
  }).sort(byMove);
}
let bestHook = () => null;

export function initLines({ onSwitch, onPickEvent = () => {}, onSubCreated = () => {}, onRegen, getThreshold, bestFor }) {
  switchHook = onSwitch;
  if (bestFor) bestHook = bestFor;
  $('icsBtn')?.addEventListener('click', exportIcs);
  if (onRegen) regenHook = onRegen;
  if (getThreshold) thresholdOf = getThreshold;
  pickHook = onPickEvent;
  createdHook = onSubCreated;
  $('lineAddBtn').addEventListener('click', () => lineForm());
  $('lineAddBtn2').addEventListener('click', () => lineForm());
  // 이미 등록한 회선에서도 행사 탭으로 가서 고르기
  // 새 가입: 행사에서 고르기(행사 탭으로, 이 회선을 고른 채) 또는 직접 입력
  $('subNewBtn').addEventListener('click', () => {
    const l = L.lines.find((x) => x.id === L.lineId);
    if (!l) return;
    modal('새 가입', `${formatPhone(l.number)} — 번호이동이나 새 개통으로 들어간 행사나 요금제를 넣습니다. 예전 가입을 끝난 것으로 할지는 만들 때 고릅니다.`, [
      { label: '취소' },
      { label: '직접 입력', fn: () => manualSubForm() },
      { label: '행사·요금제에서 고르기', cls: ' ', fn: () => pickHook({ id: l.id, label: `${formatPhone(l.number)}${l.owner ? ` · ${l.owner}` : ''}` }) },
    ]);
  });
  $('lineQ').addEventListener('input', () => renderLines());
  $('sumPrev').addEventListener('click', () => { L.sum.ym = shiftYm(L.sum.ym ?? todayStr().slice(0, 7), -1); renderSummary(); });
  $('sumNext').addEventListener('click', () => { L.sum.ym = shiftYm(L.sum.ym ?? todayStr().slice(0, 7), 1); renderSummary(); });
  $('sumNow').addEventListener('click', () => { L.sum.ym = todayStr().slice(0, 7); renderSummary(); });
  $('sumLine').addEventListener('change', () => { L.sum.lineId = $('sumLine').value; renderSummary(); });
  renderLines();
}
