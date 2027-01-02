// 알뜰폰 행사 웹앱 — 화면 동작. 행사 자료(data/)는 공개 자료, 검토·확정 결과는 폰 안(Store)에만 저장.
// 화면에 넣는 값은 모두 textContent(el 도우미)로 넣는다.
import { Store } from './store.mjs';
import { $, el, icon, toast, modal, banner, registerSW, checkUpdate, APP_VERSION } from './shell.mjs';
import { computeMatch, buildMonths, conditionTitle, mergeConditions, usageDaysDefault, benefitKind, editionNote, ssOf, planNumbers, planSS, bestPlanIndex, discoveredView, bucketOf, signed, DEFAULT_THRESHOLD, mergeRows, statusLabel, ssEventStatus, newEventStatus, eventStatus, healthPlace } from './view.mjs';
import { parseEventPage, validateEventUrl } from '../lib/parse-ssalmuk.mjs';
import { loadWait, initWait, waitItems, waitReady, waitWarnings } from './wait-ui.mjs';
import { initMoves, renderMoves, renderMoveFilter, setMoveLine, setMoveThreshold, moveFilter, moveKind, toggleMoveSearch } from './move-ui.mjs';
import { initHome, renderHome } from './home-ui.mjs';
import { renderFit } from './fit-ui.mjs';
import { endsBefore } from '../lib/fit.mjs';
import { baseOk, filterMoves, dealOf, eventMove, groupEvents, planMove } from '../lib/moves.mjs';
import { classifyBenefit, CLASS_LABEL, withPicks, benefitId, isAgePlan } from '../lib/interpret/benefit-class.mjs';
import { buildReadPrompt, parseReadResponse, planTotals, MAX_READ_IMAGES, normalizeRead, readIncomplete, offTopicKind } from '../lib/interpret/reading.mjs';
import { holdAll } from '../lib/interpret/hold.mjs';
import { keepRules, plainNotes, easyWhen } from '../lib/interpret/detail-notes.mjs';
import { NEED_LABEL } from '../lib/interpret/hello-read.mjs';
import { loadLines, renderLines, renderSummary, initLines, openLineById, mergeLinesFrom, linesCount, startSubFromEvent, showLineDetail, lineDetailOpen, linesBackup, restoreLines, autoOpenLine, toggleLineSearch, addLine, exportIcs } from './lines-ui.mjs';
import { payoutsFromMatch, payoutsFromRead } from '../lib/lines.mjs';
import { buildRecord } from '../collector/record.mjs';

const S = {
  discovered: null, tab: 'home', prevTab: 'home', pickFor: null,
  index: { events: [] }, indexAt: null, indexFrom: '',
  reviews: {}, pasted: {},
  // 새 행사 판독 결과(F-3): { '통신사/번호/시작일': {at, model, images[], result, confirmedAt} } — 폰에만
  reads: {}, newKey: null,
  // 행사마다 혜택을 켜고 끈 것(2027-01-02): { '통신사/번호/시작일': { '혜택 이름|종류|금액': true|false } } — 폰에만
  picks: {},
  records: new Map(),
  // move: '옮길 곳'에서 고른 거르기·정렬. 폰 안(Store 'prefs')에 저장
  prefs: { move: null, threshold: DEFAULT_THRESHOLD, benefitClass: {} },
  key: null, record: null, match: null,
};
const WIDE = matchMedia('(min-width: 700px)');
const won = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('ko-KR'));
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

// ── 저장 ──
const saveReads = () => Store.set('reads', S.reads).catch(() => toast('저장 실패 — 저장 공간을 확인하세요'));
const savePicks = () => Store.set('picks', S.picks).catch(() => toast('저장 실패 — 저장 공간을 확인하세요'));
const saveReviews = () => Store.set('reviews', S.reviews).catch(() => toast('저장 실패 — 저장 공간을 확인하세요'));
const savePasted = () => Store.set('pasted', S.pasted).catch(() => toast('저장 실패 — 저장 공간을 확인하세요'));
const savePrefs = () => Store.set('prefs', S.prefs).catch(() => toast('저장 실패 — 저장 공간을 확인하세요'));
function reviewOf(key) {
  if (!S.reviews[key]) S.reviews[key] = { key, status: 'draft', planIndex: 0, activationDate: '', decisions: {}, condChecks: {}, groupStatus: {}, kinds: {}, usageDays: '', updatedAt: null };
  const rv = S.reviews[key];
  rv.kinds ??= {};
  rv.usageDays ??= '';
  return rv;
}
function touch(rv) { rv.updatedAt = new Date().toISOString(); saveReviews(); if (rv.key === S.key) renderStatus(); }

// ── 행사 자료 ──
async function loadIndex() {
  try {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    S.index = await res.json();
    S.indexAt = res.headers.get('x-sw-cache') ? null : new Date().toISOString();
    S.indexFrom = res.headers.get('x-sw-cache') ? '지난번에 받은 것' : '최신';
  } catch (e) {
    S.indexFrom = '불러오지 못했습니다';
  }
}
/** 공식 목록에서 찾은 새 행사(없거나 실패해도 앱은 그대로) */
/** 수집 상태(data/health.json): 사이트 개편으로 0건이 되거나 수집이 멈추면 행사 탭 위에 알림. 고장이 아닌 안내는 화면에 안 보임(healthPlace) */
async function loadHealth() {
  try { const res = await fetch('data/health.json', { cache: 'no-cache' }); S.health = res.ok ? await res.json() : null; } catch { S.health = null; }
}
const healthAt = (place) => (S.health?.warnings ?? []).filter((w) => healthPlace(w) === place);
function renderHealth() {
  const box = $('healthBox');
  const h = S.health;
  const msgs = [];
  if (h?.checkedAt) {
    const hours = Math.floor((Date.now() - Date.parse(h.checkedAt)) / 3600e3);
    if (hours >= 30) msgs.push(`행사 목록이 ${Math.floor(hours / 24)}일째 그대로입니다. 금액이 바뀌었을 수 있으니 가입 전에 확인하세요.`);
  }
  if (healthAt('events').length) msgs.push('일부 통신사 행사를 새로 받지 못했습니다. 가입 전에 공식 페이지에서 금액을 확인하세요.');
  box.hidden = !msgs.length;
  box.replaceChildren(...msgs.map((t) => el('p', { class: 'warn', text: t })));
}
/** 회선 탭 백업 알림: 회선 기록은 폰에만 있으니 14일 넘게 백업이 없으면 알림 */
const BACKUP_REMIND_DAYS = 14;
function backupNow() {
  const d = new Date(); const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  download(`알뜰폰앱백업_클로드_${stamp}.json`, backupJson());
  S.prefs.lastBackupAt = new Date().toISOString(); savePrefs(); renderBackupHint();
}
/** 자동 저장본: 앱을 열 때 하루 1번, 내용이 바뀌었으면 이 폰 저장소에 백업을 하나 더 둠(최근 7개).
 *  실수로 지우거나 잘못 합쳤을 때 되돌리기용 — 브라우저 데이터가 지워지면 함께 사라지므로 파일 백업을 대신하지 못함 */
const AUTO_KEEP = 7;
async function autoSnapshot() {
  if (!linesCount()) return;
  const list = (await Store.get('autoBackups')) ?? [];
  const today = todayStr();
  const json = backupJson();
  const body = (t) => { try { const o = JSON.parse(t); delete o.exportedAt; return JSON.stringify(o); } catch { return t; } };
  if (list[0]?.day === today || (list[0] && body(list[0].json) === body(json))) return;
  list.unshift({ day: today, at: new Date().toISOString(), lines: linesCount(), json });
  await Store.set('autoBackups', list.slice(0, AUTO_KEEP));
}
async function shareBackup(stamp) {
  const f = new File([backupJson()], `알뜰폰앱백업_클로드_${stamp}.json`, { type: 'application/json' });
  try {
    await navigator.share({ files: [f], title: '알뜰폰 앱 백업' });
    S.prefs.lastBackupAt = new Date().toISOString(); savePrefs(); renderBackupHint(); toast('백업을 보냈습니다');
  } catch (e) { if (e?.name !== 'AbortError') toast('보내지 못했습니다 — "백업 파일 저장"을 써 주세요'); }
}
const canShareFiles = () => { try { return Boolean(navigator.canShare?.({ files: [new File(['x'], 'x.json', { type: 'application/json' })] })); } catch { return false; } };
function renderBackupHint() {
  const box = $('backupHint');
  if (!box) return;
  const last = S.prefs.lastBackupAt ? Date.parse(S.prefs.lastBackupAt) : null;
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  if (!linesCount() || (days !== null && days < BACKUP_REMIND_DAYS)) { box.hidden = true; box.replaceChildren(); return; }
  box.hidden = false;
  box.replaceChildren(el('p', { class: 'warn', text: `⚠ ${days === null ? '이 폰에서 아직 백업한 적이 없습니다' : `마지막 백업 ${days}일 전`} — 회선·혜택 기록은 이 폰에만 있어 브라우저 데이터가 지워지면 사라집니다.` }),
    el('button', { type: 'button', class: 'btn ghost block', text: '지금 백업 파일 저장', onclick: backupNow }));
}

async function loadDiscovered() {
  try {
    const res = await fetch('data/discovered.json', { cache: 'no-cache' });
    S.discovered = res.ok ? await res.json() : null;
  } catch { S.discovered = null; }
}
/** 하니 님이 고른 혜택 분류(처음 보는 종류만, 12-19) */
const ovr = () => S.prefs.benefitClass ?? {};
/** 판독에서 '분류 필요'(처음 보는 종류) 혜택 이름 */
function unknownKindsOf(result) {
  return [...new Set((result?.benefits ?? []).filter((b) => classifyBenefit(b, ovr()).cls === 'unknown').map((b) => b.name))];
}
/** 계산에 쓸 판독: 이 행사에서 켜고 끈 혜택을 붙인 것 */
const pickedOf = (rd) => withPicks(rd.result, picksOf(rd.key));
/** 같은 통신사·같은 시작일의 글들(행사를 코드로 묶으니, 한 글에서 끈 혜택은 같은 회차 다른 글에서도 꺼져야 맞음) */
function roundKeys(key) { const [slug, , start] = key.split('/'); return Object.keys(S.picks).filter((k) => { const x = k.split('/'); return x[0] === slug && x[2] === start; }); }
function picksOf(key) { return Object.assign({}, ...roundKeys(key).map((k) => S.picks[k])); }
function setPick(key, id, on) {
  for (const k of roundKeys(key)) { const { [id]: _, ...rest } = S.picks[k]; if (Object.keys(rest).length) S.picks[k] = rest; else delete S.picks[k]; }
  if (on !== null) S.picks[key] = { ...S.picks[key], [id]: on };
}
/** 키즈·시니어를 뺀 요금제 합계 */
const shownTotals = (result) => planTotals(result, ovr()).filter((t) => !isAgePlan(t.name));
/** 처음 보는 혜택 종류 고르기(표 위): 이름 한 줄 + 넣기·따로·빼기 */
function unknownBox(r) {
  const seen = new Set();
  const rows = (r?.benefits ?? []).map((b) => ({ b, c: classifyBenefit(b, ovr()) })).filter(({ c }) => c.cls === 'unknown' && !seen.has(c.kind) && seen.add(c.kind));
  if (!rows.length) return null;
  const pick = (kind, cls) => () => { S.prefs.benefitClass = { ...ovr(), [kind]: cls }; savePrefs(); renderNew(); renderList(); toast(`앞으로 '${CLASS_LABEL[cls]}'로 계산합니다`); };
  return el('div', { class: 'unkbox' },
    el('h4', { text: `처음 보는 혜택 ${rows.length}개를 이득에 넣을까요?` }),
    el('p', { class: 'hint', text: '한 번 고르면 다른 행사에도 똑같이 적용됩니다.' }),
    ...rows.map(({ b, c }) => el('div', { class: 'unkrow' },
      el('div', { class: 't', text: `${b.name}${b.total ? ` · ${won(b.total)}원` : ''}` }),
      el('div', { class: 'clspick' }, ...['include', 'conditional', 'exclude'].map((k) => el('button', { type: 'button', class: 'btn sm ghost', text: CLASS_LABEL[k], onclick: pick(c.kind, k) }))))));
}
/** 혜택 표 '계산' 칸: 분류 이름(처음 보는 종류는 표 위 상자에서 고름), 내가 고른 것은 되돌리기 */
function classCell(c) {
  if (c.cls === 'unknown') return el('span', { class: 'badge warnb', text: '고르기 전' });
  const tag = el('span', { class: `badge ${c.cls === 'include' ? 'okb' : 'gray'}`, text: CLASS_LABEL[c.cls], title: c.label });
  if (c.rule !== 'mine') return tag;
  return el('div', { class: 'clspick' }, tag, el('button', { type: 'button', class: 'btn sm ghost', text: '되돌리기', onclick: () => { const o = { ...ovr() }; delete o[c.kind]; S.prefs.benefitClass = o; savePrefs(); renderNew(); renderList(); } }));
}
/** 공식 행사의 판독·계산 — 목록·거르기·정렬에 같이 씀 */
function newCalc(e) {
  const rd = readOf(e);
  const res = rd ? pickedOf(rd) : null;
  const tot = rd ? shownTotals(res) : null;
  const best = tot?.length ? Math.max(...tot.map((t) => t.total)) : 0;
  const st = readState(e, rd);
  let calc = null; let plans = [];
  try { const h = rd && st.kind !== 'incomplete' ? holdAll(res, { joinDate: rd.joinDate || todayStr(), threshold: S.prefs.threshold, overrides: ovr() }) : null; calc = h?.best ?? null; plans = (h?.plans ?? []).filter((p) => p.ok); } catch { calc = null; }
  const unknownKinds = rd ? unknownKindsOf(res) : [];
  const review = calc?.review ?? [];
  // 기타 혜택: 셈한 요금제(없으면 첫 요금제)의 금액 없는 포함 혜택
  const extras = calc?.extras ?? (tot?.[0]?.extras ?? []).map((name) => ({ name }));
  // 요금제마다 어느 행사(코드)에 드는지·네이버페이를 주는지. 켜고 끈 것과 상관없이 처음 분류로(끈다고 다른 행사가 되지 않게)
  if (plans.length) {
    const bens = res.benefits.map((b) => ({ ...b, counted: classifyBenefit({ ...b, pick: undefined }, ovr()).cls === 'include' }));
    plans = plans.map((p) => ({ ...p, deal: dealOf(bens.filter((b) => b.plans === 'all' || b.plans.includes(p.name))), npay: (tot.find((t) => t.name === p.name)?.naverPay ?? 0) > 0 }));
  }
  const npay = Boolean(e.npayTitle || (tot ?? []).some((t) => t.naverPay > 0));
  return { rd, best, st, calc, plans, unknownKinds, review, extras, npay };
}
/** 진행 상태 배지(종료·오늘 마감·D-n). 진행 중이고 3일 넘게 남으면 쌀먹 행사엔 안 붙임(칸 높이) */
function statusBadge(st, always = false) {
  if (st.state === 'ended') return null; // 종료는 도장이 말해 줌(배지가 도장 밑에 가려짐)
  const t = statusLabel(st);
  if (!t || (!always && st.state === 'active')) return null;
  return el('span', { class: `badge ${st.state === 'ended' ? 'gray' : st.daysLeft <= 2 ? 'warnb' : 'gray'}`, text: t });
}
/** 상세 맨 위 '행사 종료' 띠 */
function endBand(box, st) {
  if (!box) return;
  box.hidden = st.state !== 'ended';
  box.textContent = st.state === 'ended' ? `행사 종료 — ${st.end ?? '?'}${st.early ? '(예정보다 일찍 끝남)' : ''}. 새로 가입할 수 없습니다.` : '';
}

// ── 새 행사 자세히 + 판독(F-3) ──
const newKeyOf = (e) => `${e.slug}/${e.extId}/${e.startDate ?? ''}`;
/** 서버 판독(수집 때 GitHub에서 Gemini로 읽은 결과, 확인 전) → 폰 판독과 같은 모양 */
function serverReadOf(e) {
  const ai = e?.official?.ai;
  if (!ai?.plans?.length && !ai?.benefits?.length) return null;
  return { key: newKeyOf(e), source: 'server', at: ai.at, model: ai.model, images: Array.from({ length: ai.input?.images ?? 0 }, () => ''), result: normalizeRead({ version: ai.version, plans: ai.plans ?? [], benefits: ai.benefits ?? [], notes: ai.notes ?? [], warnings: ai.warnings ?? [] }), confirmedAt: null };
}
/** 판독 상태(목록 배지·자세히 배지 공통).
 *  off 혜택 없는 안내 글·유심 가입과 무관 / none 판독 전 / failed AI 판독 실패 / incomplete 요금·현금성 금액이 모두 비어 '확인' 불가 / ai 내 확인 전 / confirmed 확인함 */
function readState(e, rd) {
  if (rd?.confirmedAt) return { kind: 'confirmed', label: '✔ 확인함', cls: 'okb' };
  if (rd && readIncomplete(rd.result)) return { kind: 'incomplete', label: '금액 확인 필요', cls: 'warnb' };
  if (rd) return { kind: 'ai', label: '금액 모름', cls: 'gray' };
  if (e?.official?.ai?.none) return { kind: 'off', label: '안내 글', cls: 'gray' };
  const off = offTopicKind(e?.title);
  if (off) return { kind: 'off', label: off, cls: 'gray' };
  if (e?.official?.ai?.error) return { kind: 'failed', label: '아직 못 읽음', cls: 'gray' };
  return { kind: 'none', label: '아직 못 읽음', cls: 'gray' };
}
/** 이 행사에 쓸 판독: 폰에 저장된 것(직접 읽었거나 확인·개통일을 넣은 것) → 없으면 서버 판독.
 *  폰에 저장된 서버 판독이 확인 전이고 서버에 더 새 판독이 있으면 새 것(개통일은 유지) */
function readOf(e) {
  const key = newKeyOf(e);
  const mine = S.reads[key];
  const srv = serverReadOf(e);
  if (mine && mine.source === 'server' && !mine.confirmedAt && !mine.editedAt && srv && srv.at > mine.at) { S.reads[key] = { ...srv, joinDate: mine.joinDate ?? null }; saveReads(); return S.reads[key]; }
  // 폰에 저장된 예전 판독도 지금 종류 규칙(쿠폰팩 등)으로(같은 객체를 고쳐야 확인·개통일 저장이 이어짐)
  if (mine) { mine.result = normalizeRead(mine.result); return mine; }
  return srv;
}
/** 서버 판독에 확인·개통일을 넣으면 폰에 저장 */
function keepRead(rd) { if (rd?.key && !S.reads[rd.key]) S.reads[rd.key] = rd; saveReads(); }
function findNew(key) { return (S.discovered?.items ?? []).find((e) => newKeyOf(e) === key) ?? null; }
function openNew(e, fromList = false) {
  S.newKey = newKeyOf(e);
  S.key = null;
  S.record = null;
  $('detail').hidden = true;
  $('emptyDetail').hidden = true;
  $('newDetail').hidden = false;
  renderNew();
  renderList();
  if (fromList && !WIDE.matches) { history.pushState({ detail: S.newKey }, ''); window.scrollTo(0, 0); }
  showDetail(true);
  $('topTitle').textContent = !WIDE.matches ? e.carrier : '옮길 곳';
}
function newImages(e) { return (e.official?.images?.urls ?? []).slice(0, MAX_READ_IMAGES); }
async function renderNew() {
  const e = findNew(S.newKey);
  if (!e) { $('newDetail').hidden = true; $('emptyDetail').hidden = false; return; }
  const today = todayStr();
  const nst = newEventStatus(e, today);
  $('ndBadges').replaceChildren(...[el('b', { text: e.carrier }), statusBadge(nst, true)].filter(Boolean));
  endBand($('ndEnded'), nst);
  $('subFromNewBtn').textContent = nst.state === 'ended' ? '이미 가입한 회선 등록' : '가입 기록 만들기';
  $('ndTitle').textContent = e.title || `행사 ${e.extId}`;
  const dot = (d) => (d ? d.slice(2).replaceAll('-', '.') : '?');
  $('ndMeta').textContent = `${dot(e.startDate)} ~ ${dot(e.endDate)}`;
  $('ndLinks').replaceChildren(el('a', { class: 'btn', href: e.url, target: '_blank', rel: 'noopener noreferrer' }, '공식 페이지', icon('out')));
  $('ndImages').replaceChildren(...newImages(e).map((u, i) => el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: `공식 그림 ${i + 1} ↗` })));
  $('ndLines').replaceChildren(...(e.readLines ?? []).map((l) => el('li', { text: l })));
  const rd = readOf(e);
  const st = readState(e, rd);
  const btns = [];
  if (rd) btns.push(el('button', { type: 'button', class: 'btn ghost', text: '금액 고치기', onclick: () => editReadForm(rd) }));
  if (rd?.confirmedAt) btns.push(el('button', { type: 'button', class: 'btn ghost', text: '확인 취소', onclick: () => { rd.confirmedAt = null; saveReads(); renderNew(); renderList(); } }));
  if (S.reads[S.newKey]) btns.push(el('button', { type: 'button', class: 'btn danger', text: '처음 값으로 되돌리기', onclick: () => modal('처음 값으로 되돌리기', '이 행사에서 고친 금액과 개통 예정일을 지웁니다.', [{ label: '취소' }, { label: '되돌리기', cls: 'danger', fn: () => { delete S.reads[S.newKey]; saveReads(); renderNew(); renderList(); } }]) }));
  $('ndReadBtns').replaceChildren(...btns);
  $('ndMore').hidden = !btns.length && !$('ndImages').childElementCount && !$('ndLines').childElementCount;
  $('ndJoin').hidden = !rd;
  renderReadResult(rd, st);
}
/** 판독 값 직접 수정: 요금제 요금, 사은품 종류·1회 금액·횟수·총액·조건. 수정한 값은 폰에만 저장(새 서버 판독이 와도 덮지 않음) */
const MEDIA_CHOICES = ['네이버페이', '상품권', '현금', '포인트', '쿠폰팩', '쿠폰', '요금할인', '현물', '기타'];
const COND_CHOICES = [['none', '조건 없음'], ['friend', '친구초대'], ['phone', '휴대폰 구매'], ['bundle', '결합'], ['other', '별도 조건']];
function editReadForm(rd) {
  const r = rd.result;
  const num = (v) => el('input', { type: 'text', inputmode: 'numeric', value: v ?? '', class: 'numin', placeholder: '?' });
  const toN = (inp) => { const t = String(inp.value).replace(/[^\d]/g, ''); return t ? Number(t) : null; };
  const feeIns = r.plans.map((p) => num(p.fee));
  const bRows = r.benefits.map((b) => ({
    medium: el('select', {}, ...MEDIA_CHOICES.map((m) => el('option', { value: m, text: m, selected: m === b.medium }))),
    perMonth: num(b.perMonth), months: num(b.months), total: num(b.total),
    cond: el('select', {}, ...COND_CHOICES.map(([v, t]) => el('option', { value: v, text: t, selected: v === (b.friend ? 'friend' : b.condition ?? 'none') }))),
  }));
  const body = el('div', { class: 'form editread' },
    el('h4', { text: '요금제 월 요금' }),
    ...r.plans.map((p, i) => el('label', { class: 'f' }, p.name, feeIns[i])),
    el('h4', { text: '혜택' }),
    ...r.benefits.map((b, i) => el('fieldset', { class: 'benedit' }, el('legend', { text: b.name }),
      el('label', { class: 'f' }, '종류', bRows[i].medium), el('label', { class: 'f' }, '조건', bRows[i].cond),
      el('div', { class: 'row3' }, el('label', { class: 'f' }, '1회 금액', bRows[i].perMonth), el('label', { class: 'f' }, '횟수', bRows[i].months), el('label', { class: 'f' }, '총액(비우면 1회×횟수)', bRows[i].total)))),
    el('p', { class: 'hint', text: '고친 금액은 이 폰에만 저장되고 이득에 바로 반영됩니다.' }));
  modal('금액 고치기', body, [
    { label: '취소' },
    { label: '저장', cls: '', fn: () => {
      const plans = r.plans.map((p, i) => ({ ...p, fee: toN(feeIns[i]) }));
      const benefits = r.benefits.map((b, i) => {
        const perMonth = toN(bRows[i].perMonth); const months = toN(bRows[i].months);
        let total = toN(bRows[i].total);
        if (total === null && perMonth !== null && months !== null) total = perMonth * months;
        const condition = bRows[i].cond.value;
        const medium = bRows[i].medium.value;
        return { ...b, medium, ...(medium !== b.medium || b.mediumFixed ? { mediumFixed: true } : {}), perMonth, months, total, condition, friend: condition === 'friend' };
      });
      rd.result = { ...r, plans, benefits };
      rd.editedAt = new Date().toISOString();
      if (S.reads[rd.key] === rd) saveReads(); else keepRead(rd);
      renderNew(); renderList(); toast('고친 금액을 저장했습니다');
    } },
  ]);
}
/** 요금제 비교: 그달 이득이 기준 이상이면 유지, 가입월 일할(계산은 hold.mjs) */
function plansSection(rd, calc) {
  const thr = S.prefs.threshold;
  const dateIn = el('input', { type: 'date', value: rd.joinDate || todayStr(), 'aria-label': '개통 예정일', onchange: (ev) => { const v = ev.target.value; if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return; rd.joinDate = v === todayStr() ? null : v; keepRead(rd); renderReadResult(rd); renderList(); } });
  const th = (t) => el('th', { text: t });
  const td = (t, cls = '') => el('td', { text: t ?? '', class: cls });
  const ymK = (s) => `${Number(s.slice(2, 4))}년 ${Number(s.slice(5))}월`;
  const b = calc.best;
  const ordered = [...calc.plans].sort((x, y) => (y.recommend?.avg ?? -Infinity) - (x.recommend?.avg ?? -Infinity));
  const table = (list) => el('div', { class: 'tablewrap' }, el('table', { class: 'ntab plantab' },
    el('thead', {}, el('tr', {}, th('요금제'), th('월 이득'), th('월 요금'), th('유지'))),
    el('tbody', {}, ...list.map((p) => el('tr', { class: b && p.name === b.name ? 'sel' : '' }, td(p.name),
      p.ok ? td(`${signed(p.recommend.avg)}원`, p.recommend.avg >= thr ? 'pos' : 'neg') : td('모름'), td(p.fee === null || p.fee === undefined ? '모름' : `${won(p.fee)}원`), td(p.ok ? `${p.recommend.months}개월` : ''))))));
  return [
    el('h3', { text: '요금제 비교' }),
    el('label', { class: 'f' }, '개통 예정일 ', dateIn),
    table(ordered.slice(0, 5)),
    ordered.length > 5 ? el('details', {}, el('summary', { text: `다른 요금제 ${ordered.length - 5}개` }), table(ordered.slice(5))) : null,
    b ? el('details', {}, el('summary', { text: '달마다 얼마씩 남는지' }), el('div', { class: 'tablewrap' }, el('table', { class: 'ntab' },
      el('thead', {}, el('tr', {}, th('달'), th('요금'), th('혜택'), th('이득'), th('누적'))),
      el('tbody', {}, ...b.rows.map((x) => el('tr', { class: x.k === b.recommend.k ? 'sel' : '' },
        td(ymK(x.ym)), td(won(x.fee)), td(x.gift ? won(x.gift) : '—'), td(signed(x.gain), x.k > 0 && x.gain < thr ? 'neg' : ''), td(signed(x.cum)))))))) : null];
}
/** 혜택 고르기(2027-01-02 하니 님: 조건을 하나씩 읽고 넣을지 뺄지 고르기). 켜면 이득에 더하고 끄면 뺌 — 누르면 바로 다시 계산 */
function pickSection(rd) {
  const r = pickedOf(rd);
  const opt = { joinDate: rd.joinDate || todayStr(), threshold: S.prefs.threshold, overrides: ovr() };
  const calc = (res) => { try { return holdAll(res, opt).best; } catch { return null; } };
  const best = calc(r);
  const picks = picksOf(rd.key);
  const shown = r.plans.filter((p) => !isAgePlan(p.name)).map((p) => p.name);
  const seen = new Set();
  const rows = r.benefits.map((b) => ({ b, id: benefitId(b), c: classifyBenefit(b, ovr()), base: classifyBenefit({ ...b, pick: undefined }, ovr()) }))
    .filter((x) => !seen.has(x.id) && seen.add(x.id))
    .filter(({ b }) => b.plans === 'all' || !r.plans.length || b.plans.some((n) => shown.includes(n)));
  const plansOf = (id) => { const l = r.benefits.filter((b) => benefitId(b) === id); return l.some((b) => b.plans === 'all') ? 'all' : [...new Set(l.flatMap((b) => b.plans))].filter((n) => shown.includes(n)); };
  const set = (x, on) => {
    setPick(rd.key, x.id, on === (x.base.cls === 'include') ? null : on);
    // 다시 그려도 펼쳐 둔 칸은 그대로
    const open = [...document.querySelectorAll('#newDetail details')].map((d) => d.open);
    savePicks(); renderReadResult(rd); renderList();
    const now = [...document.querySelectorAll('#newDetail details')];
    if (now.length === open.length) now.forEach((d, i) => { d.open = open[i]; });
  };
  const money = (b) => b.perMonth != null || b.total != null;
  const amount = (b) => (b.perMonth != null && b.months ? `${won(b.perMonth)}원 × ${b.months}번` : b.total != null ? `${won(b.total)}원` : b.perMonth != null ? `${won(b.perMonth)}원` : '');
  const sub = (x) => {
    const pl = plansOf(x.id);
    return [x.c.cls === 'include' && x.base.cls === 'include' ? '' : x.base.label, x.b.need?.length ? `조건: ${x.b.need.map((k) => NEED_LABEL[k] ?? k).join(', ')}` : '', pl === 'all' ? '모든 요금제' : pl.length <= 2 ? pl.join(', ') : `${pl[0]} 외 ${pl.length - 1}개`, x.b.after ? '앞 혜택이 끝난 뒤' : x.b.when ?? ''].filter(Boolean).join(' · ');
  };
  /** 켜면 늘어나는 월 이득(가장 나은 요금제 기준) */
  const gain = (x) => { const v = calc(withPicks(r, { [x.id]: true })); return v ? v.recommend.avg - (best?.recommend.avg ?? 0) : null; };
  const row = (x) => {
    const on = x.c.cls === 'include';
    const can = money(x.b);
    const g = !on && x.base.cls === 'conditional' && can ? gain(x) : null;
    const box = can ? el('input', { type: 'checkbox', checked: on, onchange: (ev) => set(x, ev.target.checked) }) : el('span', { class: 'nobox', text: '·' });
    return el(can ? 'label' : 'div', { class: `pickrow${on ? ' on' : ''}` }, box,
      el('span', { class: 'pt' }, el('b', { text: x.b.name }), el('small', { text: sub(x) })),
      el('span', { class: 'pa' }, el('b', { text: amount(x.b) || '금액 없음' }), g > 0 ? el('small', { text: `받으면 월 +${won(g)}원` }) : null));
  };
  const mine = (x) => !best || plansOf(x.id) === 'all' || plansOf(x.id).includes(best.name);
  const of = (f) => rows.filter(f);
  const inc = of((x) => x.base.cls === 'include');
  const side = of((x) => x.base.cls === 'conditional');
  const out = of((x) => x.base.cls === 'exclude');
  const block = (title, hint, list) => (list.length ? [el('h4', { text: title }), hint ? el('p', { class: 'hint', text: hint }) : null, ...list.filter(mine).map(row),
    list.some((x) => !mine(x)) ? el('details', { class: 'pickmore' }, el('summary', { text: `다른 요금제 혜택 ${list.filter((x) => !mine(x)).length}개` }), ...list.filter((x) => !mine(x)).map(row)) : null] : []);
  if (!rows.length) return null;
  return el('div', { class: 'pickbox' },
    ...block('받을 혜택', '받지 않을 것은 끄세요.', inc),
    ...block('이것도 받으면', '이득에는 안 들어 있습니다. 쓸 것만 켜세요.', side),
    out.length ? el('details', { class: 'pickmore' }, el('summary', { text: `이득에 안 넣는 혜택 ${out.length}개` }), ...out.map(row)) : null,
    rows.some((x) => x.id in picks) ? el('button', { type: 'button', class: 'btn sm ghost', text: '처음 기준으로 되돌리기', onclick: () => { for (const x of rows) setPick(rd.key, x.id, null); savePicks(); renderReadResult(rd); renderList(); } }) : null);
}
const COND_LABEL = { friend: '(친구초대) ', phone: '(휴대폰 구매 시) ', bundle: '(결합 시) ', other: '(별도 조건) ' };
/** '내 회선' 칸에 넘길 행사(끝났거나 금액을 모르거나, 넣을 회선을 이미 고르는 중이면 null) */
const fitEvent = (e, st, gain) => (S.pickFor || st.state === 'ended' || gain === null || gain === undefined ? null : { ...eventMove({ slug: e.slug, carrier: e.carrier }), gain, end: e.endDate ?? '' });
/** 열려 있는 행사의 '내 회선' 칸. 회선 탭에서 가입을 고치고 돌아왔을 때도 다시 그림 */
function renderFits() {
  const ev = S.newKey ? findNew(S.newKey) : null;
  renderFit($('ndFit'), ev && readOf(ev) ? fitEvent(ev, newEventStatus(ev, todayStr()), newCalc(ev).calc?.recommend?.avg) : null, subFromNew);
  const r = S.key ? S.record : null;
  if (!r) { renderFit($('evFit'), null); return; }
  const o = r.officialRead?.status === 'ok' ? r.officialRead : null;
  const ss = allEvents().find((e) => e.key === S.key)?.ss;
  renderFit($('evFit'), fitEvent(r, eventStatus({ startDate: r.startDate, endDate: r.endDate, officialStart: o?.start ?? null, officialEnd: o?.end ?? null }, todayStr()), ss?.monthly ?? ss?.monthlyFull), subFromEvent);
}
/** 이득에 넣은 혜택을 받는 조건(가장 나은 요금제 기준): 이벤트 코드와 혜택마다 적힌 조건 */
function needsOf(r, best) {
  const bens = r.benefits.filter((b) => classifyBenefit(b, ovr()).cls === 'include' && (!best || b.plans === 'all' || b.plans.includes(best.name)));
  const code = dealOf(bens.map((b) => ({ ...b, counted: true }))).code;
  const need = new Set(bens.flatMap((b) => [...(b.need ?? []), ...(b.friend ? ['friend'] : [])]));
  return [code ? `이벤트 코드: ${code}` : need.has('code') ? NEED_LABEL.code : '', ...[...need].filter((k) => k !== 'code' && !(k === 'selfopen' && code.includes('셀프개통'))).map((k) => NEED_LABEL[k] ?? '')].filter(Boolean);
}
function renderReadResult(rd, st = null) {
  renderFits();
  const e = findNew(S.newKey);
  const put = (id, kids) => { const list = (kids ?? []).filter(Boolean); $(id).replaceChildren(...list); $(id).hidden = !list.length; };
  const state = st ?? readState(e, rd);
  const note = (t) => el('p', { class: 'warn', text: t });
  const rules = keepRules(e?.readLines);
  const keep = (needs) => [...(needs.length || rules.length ? [el('h3', { text: '받으려면 지킬 것' }), el('ul', { class: 'keeplist' }, ...needs.map((t) => el('li', { text: t })), ...rules.map((x) => el('li', { text: x.text })))] : []),
    rules.length ? el('details', { class: 'pickmore' }, el('summary', { text: '공식 페이지에 적힌 글' }), el('ul', { class: 'plain' }, ...rules.flatMap((x) => x.raw).map((t) => el('li', { text: t })))) : null];
  if (!rd) {
    put('ndGain', []); put('ndPick', []); put('ndPlans', []); put('ndTable', []); put('ndKeep', keep([]));
    put('ndNotes', [el('p', { class: 'hint', text: state.kind === 'off' ? '요금제 가입 혜택이 아닌 행사입니다.' : '아직 금액을 읽지 못했습니다. 공식 페이지에서 확인해 주세요.' })]);
    return;
  }
  const r = pickedOf(rd);
  let calc = { plans: [], best: null };
  try { calc = holdAll(r, { joinDate: rd.joinDate || todayStr(), threshold: S.prefs.threshold, overrides: ovr() }); } catch { /* 아래에서 '금액 확인' 안내 */ }
  const b = calc.best;
  const extras = [...new Set((b?.extras ?? []).map((x) => x.name.replace(/^요금제 혜택:\s*/, '')))];
  put('ndGain', state.kind === 'incomplete' ? [] : b ? [el('p', { class: 'picksum' }, el('b', { class: b.recommend.avg >= S.prefs.threshold ? 'pos' : 'neg', text: `월 ${signed(b.recommend.avg)}원` }),
    el('span', { text: `${b.name} · 월 요금 ${won(b.fee)}원 · ${b.recommend.months}개월 유지 · 모두 ${signed(b.recommend.cum)}원` })), extras.length ? el('p', { class: 'extraline', text: `함께 쓰는 혜택: ${extras.join(', ')}` }) : null]
    : [el('p', { class: 'hint', text: '이득으로 셀 혜택이 없습니다.' })]);
  // '공식 페이지에 m/d까지로 적힘'은 이득에 넣은 혜택일 때만 알림
  const counted = new Set(r.benefits.filter((x) => classifyBenefit(x, ovr()).cls === 'include').map((x) => x.name));
  const matters = (w) => { const m = /^(.+): 페이지에는 \S+까지로 적혀 있음/.exec(w); return !m || counted.has(m[1]); };
  // 가장 나은 요금제의 메모와, 글 전체의 메모(이득에 영향을 주는 것만 쉬운 말로)
  put('ndNotes', [state.kind === 'incomplete' ? note("공식 페이지에서 금액을 찾지 못했습니다. 직접 확인한 뒤 맨 아래 '금액 고치기'로 넣어 주세요.") : null,
    ...plainNotes([...(b?.warnings ?? []), ...new Set(calc.plans.flatMap((p) => p.review ?? [])), ...r.warnings.filter(matters)]).map(note)]);
  put('ndKeep', keep(needsOf(r, b)));
  put('ndPick', [unknownBox(r), pickSection(rd)]);
  put('ndPlans', calc.plans.some((p) => p.ok || p.fee) ? plansSection(rd, calc) : []);
  const th = (t) => el('th', { text: t });
  const td = (t, cls = '') => el('td', { text: t ?? '', class: cls });
  const num = (v) => (v === null || v === undefined ? '?' : won(v));
  put('ndTable', r.benefits.length ? [el('details', { class: 'pickmore' }, el('summary', { text: `읽은 혜택 ${r.benefits.length}줄 모두 보기` }), el('div', { class: 'tablewrap' }, el('table', { class: 'ntab' },
    el('thead', {}, el('tr', {}, th('혜택'), th('한 번에'), th('횟수'), th('모두'), th('이득에'), th('대상 요금제'), th('주는 때'))),
    el('tbody', {}, ...r.benefits.map((x) => el('tr', {}, td(`${COND_LABEL[x.friend ? 'friend' : x.condition] ?? ''}${x.name}`), td(num(x.perMonth)), td(num(x.months)), td(num(x.total)), el('td', {}, classCell(classifyBenefit(x, ovr()))), td(x.plans === 'all' ? '전체' : x.plans.join(', ')), td(x.after ? '앞 혜택이 끝난 뒤' : x.when ?? '')))))))] : []);
}

async function loadRecord(key) {
  if (S.pasted[key]) return S.pasted[key];
  if (S.records.has(key)) return S.records.get(key);
  const item = S.index.events.find((e) => e.key === key);
  if (!item) throw new Error('목록에 없는 행사');
  const res = await fetch(`data/${item.path}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error('행사 내용을 받지 못했습니다');
  const rec = await res.json();
  S.records.set(key, rec);
  return rec;
}
/** 인터넷 될 때 행사 자료를 미리 받아 두기(오프라인에서도 열리게). 바뀐 것만, 하나씩. */
async function prefetchRecords() {
  if (S.indexFrom !== '최신' || !navigator.serviceWorker?.controller) return;
  const done = (await Store.get('prefetched')) || {};
  let n = 0;
  for (const e of S.index.events) {
    const rev = e.rev ?? e.fetchedAt;
    if (done[e.key] === rev) continue;
    try {
      const res = await fetch(`data/${e.path}`, { cache: 'no-cache' });
      if (res.ok) { S.records.set(e.key, await res.json()); done[e.key] = rev; n++; }
    } catch { break; }
  }
  if (n) await Store.set('prefetched', done);
}

function allEvents() {
  const known = new Set(S.index.events.map((e) => e.key));
  const pastedItems = Object.values(S.pasted)
    .filter((r) => !known.has(r.key))
    .map((r) => ({ key: r.key, slug: r.slug, carrier: r.carrier, title: r.title, startDate: r.startDate, endDate: r.endDate, codes: r.codes, ss: ssOf({}, r), pasted: true, inSitemap: false, fetchedAt: r.source.fetchedAt }));
  // 공개 목록에서 빠진(종료 후 7개월 지난) 행사라도 확정한 것은 폰의 확정본으로 계속 보여 준다
  const kept = Object.values(S.reviews)
    .filter((v) => v.status === 'confirmed' && v.record && !known.has(v.key) && !S.pasted[v.key])
    .map((v) => ({ key: v.key, slug: v.record.slug, carrier: v.record.carrier, title: v.record.title, startDate: v.record.startDate, endDate: v.record.endDate, codes: v.record.codes, ss: ssOf({}, v.record), archived: true, inSitemap: true, fetchedAt: v.record.source?.fetchedAt }));
  const withMine = (e) => (S.reviews[e.key]?.planSS ? { ...e, ss: S.reviews[e.key].planSS } : e);
  return [...pastedItems, ...kept, ...S.index.events].map(withMine).sort((a, b) => b.startDate.localeCompare(a.startDate));
}

// ── 왼쪽: 옮길 곳(행사 + 0원대 요금제 한 목록, 2027-01-02 하니 님) ──
/** 목록 항목을 새로 만들고 그림(행사 자료·판독·기준이 바뀌었을 때). 거르기만 바꿀 때는 drawList */
function renderList() {
  const today = todayStr();
  const now = Date.now();
  // 쌀먹에도 있는 진행 중 행사는 우리 공식 판독 줄로 보여 주고 쌀먹 줄은 숨김(검토·확정한 것은 그대로)
  const ours = new Set((S.discovered?.items ?? []).filter((e) => e.alsoSs && readOf(e) && (!e.endDate || e.endDate >= today)).map(newKeyOf));
  const dv = discoveredView(S.discovered, { today });
  const { live, ended } = mergeRows({ ss: allEvents().filter((e) => e.pasted || S.reviews[e.key] || !ours.has(e.key)), fresh: dv.items, today });
  const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '?');
  const common = (r) => ({ ended: r.st.state === 'ended', period: `${md(r.item.startDate)}~${md(r.item.endDate)}` });
  const dday = (r) => { const t = r.st.state === 'ended' ? '' : statusLabel(r.st); return t && r.st.daysLeft !== null && r.st.daysLeft !== undefined && r.st.daysLeft <= 7 ? [{ text: t, cls: r.st.daysLeft <= 2 ? 'warnb' : 'gray' }] : []; };
  const fresh2 = (at) => Boolean(at) && now - Date.parse(at) < 2 * 864e5;
  const toItem = (r) => {
    const e = r.item;
    const base = { slug: e.slug, carrier: e.carrier, title: e.title || e.key || `행사 ${e.extId}`, start: e.startDate ?? '' };
    if (r.kind === 'new') {
      const c = newCalc(e);
      const isNew = fresh2(e.firstSeen);
      const badges = [...dday(r), isNew && { text: '새로', cls: 'new' }, c.unknownKinds.length && { text: `고를 혜택 ${c.unknownKinds.length}`, cls: 'warnb' }, c.review.length && { text: '금액 확인', cls: 'warnb' }].filter(Boolean);
      return { bucket: bucketOf(e, c), m: eventMove({ ...base, npay: c.npay, mine: Boolean(c.rd?.confirmedAt), isNew, id: String(e.extId), end: e.endDate ?? '',
        plans: c.calc ? c.plans.map((p) => ({ name: p.name, fee: p.fee, gain: p.recommend.avg, months: p.recommend.months, npay: p.npay, deal: p.deal })) : [],
        src: { ...common(r), badges, state: c.st.label, key: newKeyOf(e), open: () => openNew(e, true) } }) };
    }
    const rv = S.reviews[e.key];
    const gain = e.ss?.monthly ?? e.ss?.monthlyFull ?? null;
    const isNew = !rv && fresh2(e.fetchedAt);
    const badges = [...dday(r), rv?.status === 'confirmed' ? { text: '✔ 확정', cls: 'okb' } : rv ? { text: '확정 전', cls: 'gray' } : isNew ? { text: '새로', cls: 'new' } : null, gain !== null && e.ss.monthly == null && { text: '친구초대 포함 금액', cls: 'warnb' }, e.ss?.warn > 0 && { text: '금액 확인', cls: 'warnb' }].filter(Boolean);
    return { bucket: gain === null ? 'unsure' : 'known', m: eventMove({ ...base, npay: e.ss?.naverPay > 0, mine: Boolean(rv), isNew, code: (e.codes ?? []).join(' '),
      plans: gain === null ? [] : [{ name: e.ss.plan ?? '', fee: null, gain, months: e.ss.hold ?? null, npay: e.ss.naverPay > 0 }],
      src: { ...common(r), badges, state: '금액 모름', key: e.key, open: () => openEvent(e.key, true) } }) };
  };
  const items = live.map(toItem);
  const known = items.filter((x) => x.bucket === 'known').map((x) => x.m);
  S.moves = { live: items, deals: [...known.filter((m) => !m.id), ...groupEvents(known.filter((m) => m.id))], ended: ended.map(toItem), plans: waitItems().map(planMove), failed: dv.sources.filter((x) => !x.ok).map((x) => `${x.carrier} 행사는 지난번 목록입니다`) };
  drawList();
  drawHome();
}
/** 홈은 보고 있을 때만 다시 그림(열 때마다 새로 그리니까) */
function drawHome() { if (S.tab === 'home') renderHome(); }
/** 거르기만 다시: 만들어 둔 항목으로 */
function drawList() {
  if (!S.moves) return;
  const { live, deals, ended, plans, failed } = S.moves;
  const cur = S.newKey ?? S.key;
  for (const x of [...live, ...ended]) x.m.src.current = x.m.src.key === cur;
  // 회선에 넣을 행사를 고르는 중이면 끝난 행사·금액 모르는 행사도 모두(지난 가입 등록용)
  const picking = Boolean(S.pickFor);
  $('pickBar').hidden = !picking;
  if (picking) $('pickText').textContent = `${S.pickFor.label} 회선에 넣을 행사나 요금제를 고르세요`;
  const items = picking ? [...[...live, ...ended].map(({ m }) => ({ ...m, always: true })), ...plans] : [...deals, ...plans];
  const f = moveFilter();
  const needKey = moveKind(picking) === 'zero' && !waitReady();
  renderMoves(items, { picking, today: todayStr(), info: [...failed, ...waitWarnings(), S.indexFrom === '최신' ? '' : `행사 목록 ${S.indexFrom}`],
    empty: needKey ? el('div', {}, el('p', { text: '0원 요금제 목록이 아직 이 폰에 연결되지 않았습니다.' }), el('button', { type: 'button', class: 'btn', text: '연결하기', onclick: () => { switchTab('settings'); $('waitBox').open = true; $('waitBox').scrollIntoView({ block: 'start' }); } })) : null });
  // 아래 접은 칸: 통신사·검색 같은 조건만 따라감(금액·데이터를 모르거나 끝난 행사라서)
  const box = (id, label, list) => {
    const rows = picking ? [] : list.filter((x) => baseOk(x.m, f));
    $(`${id}Box`).hidden = !rows.length;
    $(`${id}Sum`).textContent = `${label} ${rows.length}건`;
    $(`${id}List`).replaceChildren(...rows.map(({ m }) => el('li', {}, el('button', { type: 'button', 'aria-current': String(m.src.current), onclick: m.src.open }, el('div', { class: 't', text: m.title }),
      el('div', { class: 's' }, el('span', { class: 'mvcar', text: m.carrier }), el('span', { text: m.src.period }), el('span', { text: m.plans.length ? `월 ${signed(Math.max(...m.plans.map((p) => p.gain)))}원` : m.src.state }))))));
  };
  box('unsure', '금액 확인 중인 행사', live.filter((x) => x.bucket === 'unsure'));
  box('ended', '끝난 행사', ended);
  box('none', '셀 혜택이 없는 행사', live.filter((x) => x.bucket === 'none'));
}

// ── 탭 ──
const TABS = { home: ['homePanes', '홈'], events: ['panes', '옮길 곳'], lines: ['linePanes', '내 회선'], summary: ['sumPanes', '받을 돈'], settings: ['setPanes', '설정'] };
/** 머리줄 오른쪽 단추: 화면마다 꼭 쓰는 것만 */
function topActs() {
  const b = (id, label, fn, press = false) => el('button', { type: 'button', class: 'iconbtn', 'aria-label': label, 'aria-pressed': press ? 'false' : null, onclick: (ev) => { const on = fn(); if (press) ev.currentTarget?.setAttribute('aria-pressed', String(on)); } }, icon(id));
  const acts = { events: [b('search', '찾기', toggleMoveSearch, true)], summary: [b('cal', '캘린더로 보내기', exportIcs)],
    lines: [linesCount() > 3 ? b('search', '회선 찾기', toggleLineSearch, true) : null, b('plus', '회선 등록', addLine)] }[S.tab] ?? [];
  $('topActs').replaceChildren(...[...acts, S.tab === 'settings' ? el('button', { type: 'button', class: 'iconbtn here', 'aria-label': '설정 닫기', 'aria-current': 'page', onclick: () => $('backBtn').click() }, icon('gear')) : b('gear', '설정', () => switchTab('settings'))].filter(Boolean));
}
function switchTab(tab, { lineId = null, auto = true } = {}) {
  const next = TABS[tab] ? tab : 'home';
  if (next === 'settings' && S.tab !== 'settings') { S.prevTab = S.tab; history.pushState({ settings: true }, ''); }
  S.tab = next;
  for (const [t, [id]] of Object.entries(TABS)) $(id).hidden = t !== S.tab;
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-current', b.dataset.tab === S.tab ? 'page' : 'false');
  $('topTitle').textContent = TABS[S.tab][1];
  $('backBtn').hidden = S.tab !== 'settings';
  $('topActs').classList.remove('off');
  topActs();
  if (S.tab === 'home') drawHome();
  else if (S.tab === 'lines') { renderLines(); renderBackupHint(); showLineDetail(!WIDE.matches && auto ? false : lineDetailOpen()); if (auto) autoOpenLine(); }
  else if (S.tab === 'summary') renderSummary();
  else if (S.tab === 'settings') renderSettings();
  else {
    if (lineId) setMoveLine(lineId);
    showDetail(WIDE.matches && $('panes').classList.contains('show-detail'));
    renderMoveFilter(); drawList(); renderFits();
    loadWait();
    // 펼친 화면은 오른쪽이 비지 않게 첫 행사를 열어 둠
    if (auto) autoOpenEvent();
  }
  window.scrollTo(0, 0);
}
function autoOpenEvent() { if (S.tab === 'events' && WIDE.matches && !S.key && !S.newKey && !S.pickFor) $('eventList').querySelector('.mvb')?.click(); }
/** 쌀먹 행사 → 가입 기록(검토 화면에서 체크한 혜택과 요금제로) */
function subFromEvent() {
  if (!S.record) return;
  const planIndex = Number($('plan').value || 0);
  const plan = S.record.plans[planIndex];
  const rv = S.reviews[S.key];
  const wasConfirmed = rv?.status === 'confirmed';
  startSubFromEvent({
    onCreated: () => { if (!wasConfirmed) confirmNow({ quiet: true }); },
    source: 'ssalmuk', eventKey: S.key, carrier: S.record.carrier, title: S.record.title, plan: plan?.name ?? '',
    fee: plan?.priceRaw ? Number(String(plan.priceRaw).replace(/[^\d]/g, '')) || null : null, code: S.record.codes?.[0] ?? '',
    activationDate: $('act').value || '', holdUntilYm: null,
    build: (date) => { try { return payoutsFromMatch(computeMatch(S.record, planIndex, { activationDate: date, today: todayStr(), decisions: rv?.planIndex === planIndex ? rv.decisions : {}, usageDays: usageDaysValue(), kinds: S.kinds.map((k) => k.label) }).rows); } catch { return []; } },
  });
}
/** 판독한 새 행사 → 가입 기록(월 평균이 가장 높은 요금제) */
function subFromNew() {
  const e = findNew(S.newKey);
  const rd = e ? readOf(e) : null;
  if (!rd) { toast('아직 금액을 읽지 못한 행사입니다'); return; }
  let best = null;
  try { best = holdAll(pickedOf(rd), { joinDate: rd.joinDate || todayStr(), threshold: S.prefs.threshold, overrides: ovr() }).best; } catch { best = null; }
  const plan = best ? rd.result.plans.find((p) => p.name === best.name) : rd.result.plans[0];
  startSubFromEvent({
    source: 'official', eventKey: S.newKey, carrier: e.carrier, title: e.title, plan: plan?.name ?? '', fee: plan?.fee ?? null, code: '',
    activationDate: rd.joinDate || todayStr(), holdUntilYm: best?.recommend?.untilYm ?? null,
    build: (date) => payoutsFromRead(pickedOf(rd), plan?.name ?? '', date, ovr()),
  });
}

// ── 오른쪽: 자세히 ──
function showDetail(on) {
  $('panes').classList.toggle('show-detail', on);
  $('backBtn').hidden = !on || WIDE.matches;
  $('topActs').classList.toggle('off', on && !WIDE.matches);
  $('topTitle').textContent = on && !WIDE.matches && S.record ? S.record.carrier : '옮길 곳';
}

async function openEvent(key, fromList = false) {
  try {
    const rv = S.reviews[key];
    const live = rv?.status === 'confirmed' && rv.record && !S.index.events.some((e) => e.key === key) && !S.pasted[key] ? rv.record : await loadRecord(key);
    S.key = key;
    S.newKey = null;
    $('newDetail').hidden = true;
    // 확정본은 그대로 쓰되, 공식 요지가 없는 확정본(W3 이전 확정)은 지금 받은 공식 요지를 참고로 붙인다
    S.record = rv?.status === 'confirmed' && rv.record ? (rv.record.officialRead ? rv.record : { ...rv.record, officialRead: live.officialRead }) : live;
    if (!S.record.summary && live.summary) S.record = { ...S.record, summary: live.summary };
    $('evChanged').hidden = !(rv?.status === 'confirmed' && rv.record && live.source?.contentSha && rv.record.source?.contentSha !== live.source.contentSha);
    renderEvent();
    renderList();
    if (fromList && !WIDE.matches) { history.pushState({ detail: key }, ''); window.scrollTo(0, 0); }
    showDetail(true);
  } catch (e) { toast(e.message); }
}

function renderStatus() {
  const rv = S.reviews[S.key];
  const confirmed = rv?.status === 'confirmed';
  $('evStatus').textContent = confirmed ? `✔ 확정 ${fmtTime(rv.confirmedAt)}` : rv ? '확정 전' : '';
  $('evStatus').hidden = !rv;
  $('evStatus').className = `badge ${confirmed ? 'okb' : 'gray'}`;
}

/** 요금제별 쌀먹 숫자(1위 요금제 + 표). 선택한 요금제 행을 강조 */
function renderNumbers() {
  const box = $('numBox');
  const nums = planNumbers(S.record);
  if (!nums) { box.hidden = false; box.open = false; $('numSum').textContent = '금액을 읽지 못했습니다. 쌀먹 사이트에서 확인하세요'; $('numNote').textContent = ''; $('numTable').replaceChildren(); return; }
  box.hidden = false;
  const b = nums.best;
  const selIndex = Number($('plan').value || 0);
  const selName = S.record.plans[selIndex]?.name ?? null;
  const sel = nums.rows.find((x) => x.name === selName) ?? null;
  const line = (x) => `${x.name} · 월 ${signed(x.monthly ?? x.monthlyFull)}원 · ${x.hold}개월 유지`;
  $('numSum').textContent = sel ? `${line(sel)}${b && b.name !== sel.name ? ` (가장 나은 요금제는 ${b.name} 월 ${signed(b.monthly ?? b.monthlyFull)}원)` : ''}` : b ? line(b) : '요금제별 이득';
  // 검토 중인 행사는 목록 배지도 고른 요금제 숫자로(폰에만 저장)
  const rvn = S.reviews[S.key];
  if (rvn) { const ps = planSS(S.record, rvn.planIndex ?? selIndex); if (JSON.stringify(rvn.planSS ?? null) !== JSON.stringify(ps)) { rvn.planSS = ps; saveReviews(); } }
  $('numNote').textContent = nums.warnings.length ? '금액이 서로 다르게 적힌 곳이 있습니다. 가입 전에 확인하세요.' : '';
  const th = (t) => el('th', { text: t });
  const head = el('tr', {}, th('요금제'), th('월 요금'), th('유지'), th('월 이득'), th('친구초대 빼면'), th('네이버페이'));
  const rows = nums.rows.map((x) => {
    const m = x.monthly;
    return el('tr', { class: selName !== null && x.name === selName ? 'sel' : '' },
      el('td', { text: `${x.best ? '★ ' : ''}${x.name}` }),
      el('td', { text: won(x.fee) }),
      el('td', { text: x.hold ? `${x.hold}개월` : '' }),
      el('td', { class: x.monthlyFull >= S.prefs.threshold ? 'pos' : 'neg', text: signed(x.monthlyFull) }),
      el('td', { class: m === null ? '' : m >= S.prefs.threshold ? 'pos' : 'neg', text: m === null ? '모름' : signed(m) }),
      el('td', { text: x.naverPay > 0 ? won(x.naverPay) : x.naverPay === 0 ? '—' : '?' }));
  });
  $('numTable').replaceChildren(el('thead', {}, head), el('tbody', {}, rows));
}

function renderEvent() {
  const r = S.record;
  const rv = S.reviews[S.key];
  const confirmed = rv?.status === 'confirmed';
  $('emptyDetail').hidden = true;
  $('detail').hidden = false;
  $('evCarrier').textContent = r.carrier;
  renderStatus();
  $('evTitle').textContent = r.title || r.key;
  const o = r.officialRead;
  const est = eventStatus({ startDate: r.startDate, endDate: r.endDate, officialStart: o?.status === 'ok' ? o.start : null, officialEnd: o?.status === 'ok' ? o.end : null }, todayStr());
  endBand($('evEnded'), est);
  renderFits();
  const dot = (d) => (d ? d.slice(2).replaceAll('-', '.') : '?');
  $('evMeta').textContent = [`${dot(r.startDate)} ~ ${dot(r.endDate)}`, r.codes.length ? `코드 ${r.codes.join(', ')}` : null].filter(Boolean).join(' · ');
  const other = editionNote(r);
  $('evSources').textContent = other ?? ''; $('evSources').hidden = !other;
  const links = [el('a', { href: r.source.url, target: '_blank', rel: 'noopener noreferrer', text: '쌀먹 사이트 열기 ↗' })];
  for (const o of r.official || []) if (/^https:\/\//.test(o.url)) links.push(el('a', { href: o.url, target: '_blank', rel: 'noopener noreferrer', text: o.label }));
  $('evLinks').replaceChildren(...links);

  const plan = $('plan');
  plan.replaceChildren(...r.plans.map((p, i) => el('option', { value: String(i), text: `${p.name}${p.priceRaw ? ` · ${p.priceRaw}원` : ''}` })));
  plan.value = String(rv?.planIndex ?? bestPlanIndex(r) ?? 0);
  $('act').value = rv?.activationDate || '';
  plan.disabled = confirmed;
  $('act').disabled = confirmed;
  $('confirmBtn').hidden = confirmed;
  $('unconfirmBtn').hidden = !confirmed;
  {
    const o2 = S.record.officialRead;
    const ended = eventStatus({ startDate: S.record.startDate, endDate: S.record.endDate, officialStart: o2?.status === 'ok' ? o2.start : null, officialEnd: o2?.status === 'ok' ? o2.end : null }, todayStr()).state === 'ended';
    $('subFromEventBtn').textContent = ended ? '이미 가입한 회선 등록' : '가입 기록 만들기';
  }
  renderNumbers();
  renderConditions();
  renderOfficial();
  runMatch();
}

function condItem(it) {
  const c = it.cond;
  const rv = S.reviews[S.key];
  const confirmed = rv?.status === 'confirmed';
  const checked = Boolean(rv?.condChecks?.[it.key]);
  const box = el('input', { type: 'checkbox', checked, disabled: confirmed, 'aria-label': `${conditionTitle(c)} 확인함` });
  box.addEventListener('change', () => { const v = reviewOf(S.key); v.condChecks[it.key] = box.checked; touch(v); renderList(); });
  const kids = [el('div', { class: 'r1' }, box, el('span', { class: 'name', text: `${easyWhen(conditionTitle(c))}${it.friendOnly ? ' (친구초대용)' : ''}` }), it.otherEdition ? el('span', { class: 'badge src warnb', text: '다른 기간 글' }) : null)];
  if (c.type === 'group_threshold') {
    const s = el('select', { 'aria-label': '인원 조건 상태', disabled: confirmed }, ...['미확인', '달성', '미달'].map((v) => el('option', { text: v })));
    s.value = rv?.groupStatus?.[it.key] ?? '미확인';
    s.addEventListener('change', () => { const v = reviewOf(S.key); v.groupStatus[it.key] = s.value; touch(v); });
    kids.push(s);
  }
  const rawLine = (r) => el('div', { class: 'raw' }, r.heading ? el('b', { text: r.heading }) : null, r.raw);
  const firstOf = (from) => it.raws.find((r) => r.from === from && r.raw && r.raw !== r.heading);
  const shown = [firstOf('쌀먹'), firstOf('공식')].filter(Boolean);
  kids.push(...shown.map(rawLine));
  const more = it.raws.filter((r) => !shown.includes(r) && r.raw);
  if (more.length) kids.push(el('details', {}, el('summary', { text: `같은 내용 ${more.length}줄 더` }), ...more.map(rawLine)));
  return el('li', {}, kids);
}

function renderConditions() {
  const items = mergeConditions(S.record);
  // 친구초대·추천인 코드 조건은 친구초대 혜택용이라 '참고 조건'으로 내림(코드 입력이 두 번 보이던 것)
  const FRIEND = /친구|추천인|피추천|초대\s*코드/;
  for (const it of items) if (it.cond?.type === 'code' && it.raws.some((r) => r.raw) && it.raws.filter((r) => r.raw).every((r) => FRIEND.test(r.raw))) { it.main = false; it.friendOnly = true; }
  S.condItems = items;
  const main = items.filter((it) => it.main);
  const rest = items.filter((it) => !it.main);
  $('condMain').replaceChildren(...(main.length ? main.map(condItem)
    : [el('li', { class: 'hint', text: '찾은 조건이 없습니다. 가입 전에 공식 페이지에서 확인하세요.' })]));
  $('condMoreBox').hidden = !rest.length;
  $('condMoreSum').textContent = `그 밖의 조건 ${rest.length}개`;
  $('condMore').replaceChildren(...rest.map(condItem));
  // 사용량 기간(일): 저장값 > 쌀먹 > 같은 회차 공식
  const def = usageDaysDefault(items);
  const rv = S.reviews[S.key];
  const saved = rv?.usageDays !== undefined && rv?.usageDays !== '' ? Number(rv.usageDays) : null;
  $('usageBox').hidden = !def.hasUsage && saved === null;
  $('usageDays').value = saved ?? def.days ?? '';
  $('usageFrom').textContent = saved !== null ? (def.days && def.days !== saved ? `직접 넣은 값입니다(행사 글에는 ${def.days}일)` : '')
    : def.days ? '' : '행사 글에 기간이 없습니다. 알면 넣어 주세요.';
}

function usageDaysValue() {
  const v = Number.parseInt($('usageDays').value, 10);
  return Number.isInteger(v) && v > 0 && v <= 400 ? v : null;
}
function onUsageDays() {
  const v = reviewOf(S.key);
  const n = usageDaysValue();
  const def = usageDaysDefault(S.condItems || []).days;
  v.usageDays = n === null || n === def ? '' : n; // 자동값과 같으면 저장하지 않음(나중에 자동값이 바뀌면 따라감)
  touch(v);
  renderConditions();
  runMatch();
}

// ── 공식 페이지 내용(요지) ──
function renderOfficial() {
  const o = S.record.officialRead;
  if (o?.status !== 'ok') { $('offCard').hidden = true; $('offBody').replaceChildren(); return; }
  $('offCard').hidden = false;
  const sec = (title, list, fn) => (list?.length ? el('div', { class: 'offsec' }, el('h3', { text: title }), el('ul', {}, ...list.map(fn))) : null);
  const ln = (l) => el('li', { text: `${l.raw}${l.heading ? ` (${l.heading})` : ''}` });
  const imgs = o.images?.urls || [];
  $('offSum').textContent = '공식 페이지 글';
  $('offBody').replaceChildren(...[
    sec('주는 때', o.payouts, ln),
    sec('상품권 유효기간', o.expiries, (e) => el('li', { text: `${e.days}일 — ${e.raw}` })),
    sec('대상 요금제', o.targets, ln),
    imgs.length ? el('div', { class: 'offsec' }, el('h3', { text: '공식 그림' }),
      el('ul', { class: 'imgs' }, ...imgs.map((u, i) => el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: `그림 ${i + 1} ↗` }))))) : null,
    o.page ? el('p', {}, el('a', { href: o.page, target: '_blank', rel: 'noopener noreferrer', text: '공식 페이지 열기 ↗' })) : null,
  ].filter(Boolean));
}

function amountText(a) {
  if (a.value === null || a.value === undefined) return a.total ? `합계 ${won(a.total)}` : '금액 —';
  return `${won(a.value)}${a.unit ?? ''}`;
}

function benefitItem(r) {
  const confirmed = S.reviews[S.key]?.status === 'confirmed';
  const box = el('input', { type: 'checkbox', checked: r.checked, disabled: confirmed, 'aria-label': `${r.name} 받을 예정으로 체크` });
  box.addEventListener('change', () => {
    const v = reviewOf(S.key); v.decisions[r.index] = box.checked; touch(v);
    r.checked = box.checked; renderMonths(); renderList();
  });
  const k = S.kinds?.[r.index];
  const kindBtn = el('button', { type: 'button', class: `kindbtn${k?.edited ? ' edited' : ''}`, text: `${k?.label ?? '종류'} ✎`, 'aria-label': `${r.name} 종류 수정`, onclick: () => editKind(r.index, r.name) });
  const tags = [];
  if (r.basis === '가격 기준') tags.push(el('span', { class: 'badge warnb', text: '대상 요금제 확인' }));
  if (r.variable) tags.push(el('span', { class: 'badge warnb', text: '금액이 바뀔 수 있음' }));
  const sched = r.schedule?.rounds?.length
    ? `${r.schedule.rounds[0].text}${r.schedule.rounds.length > 1 ? ` ~ ${r.schedule.rounds.at(-1).text} (${r.schedule.rounds.length}회)` : ''}${r.schedule.open ? ' · 끝나는 때 모름' : ''}`
    : `지급 ${r.payoutRaw || '?'} · ${r.countRaw || '?'}`;
  const unsure = (r.schedule?.warnings ?? []).some((w) => !/개통일 없음/.test(w)) || r.warnings.length > 0;
  return el('li', {},
    el('div', { class: 'r1' }, box, el('span', { class: 'name', text: r.name }), kindBtn, el('span', { class: 'amt', text: amountText(r.amount) })),
    tags.length ? el('div', { class: 'tags' }, tags) : null,
    k?.officialOther?.length ? el('div', { class: 'w', text: `공식 페이지에는 ${k.officialOther.join(', ')}(으)로 적혀 있습니다` }) : null,
    el('div', { class: 'sub', text: easyWhen(sched) }),
    unsure ? el('div', { class: 'w', text: '금액이나 받는 때를 공식 페이지에서 확인하세요' }) : null,
  );
}

function runMatch() {
  const rv = S.reviews[S.key];
  const planIndex = Number($('plan').value || 0);
  S.kinds = S.record.benefits.map((_, i) => benefitKind(S.record, i, rv?.kinds));
  try {
    S.match = computeMatch(S.record, planIndex, { activationDate: $('act').value || null, today: todayStr(), decisions: rv?.planIndex === planIndex ? rv.decisions : {}, usageDays: usageDaysValue(), kinds: S.kinds.map((k) => k.label) });
  } catch (e) { toast(`계산 실패: ${e.message}`); return; }
  const s = S.match.summary;
  $('benSummary').textContent = `${s['적용']}개${s['판단 불가'] ? ` · 확인할 것 ${s['판단 불가']}개` : ''}`;
  const by = (res) => S.match.rows.filter((r) => r.result === res);
  $('listOk').replaceChildren(...(by('적용').length ? by('적용').map(benefitItem) : [el('li', { class: 'hint', text: '없음' })]));
  $('listUnk').replaceChildren(...(by('판단 불가').length ? by('판단 불가').map(benefitItem) : [el('li', { class: 'hint', text: '없음' })]));
  $('noCount').textContent = `(${by('미적용').length})`;
  $('listNo').replaceChildren(...by('미적용').map(benefitItem));
  $('deadlines').textContent = S.match.deadlines.map((d) => `사용량 채울 날 ${d.deadline}${d.days ? `(${d.days}일)` : ''}${d.remaining !== null && d.remaining !== undefined ? ` (D-${d.remaining})` : ''}`).join(' · ');
  renderMonths();
}

function renderMonths() {
  const months = buildMonths(S.match?.rows ?? []);
  const row = (m) => el('li', {},
    el('div', { class: 'mh' }, el('span', { text: easyWhen(m.key) }), el('span', { text: easyWhen(Object.entries(m.totals).map(([u, v]) => `${won(v)}${u}`).join(' + ')) || '—' })),
    el('ul', {}, ...m.entries.map((t) => el('li', { text: easyWhen(t) }))));
  // 현금성 혜택이 끝난 뒤의 달(데이터 같은 현물만 남은 달)은 접어 둔다
  const cut = months.lastCash;
  const head = cut ? months.filter((m) => !/^\d{4}-\d{2}$/.test(m.key) || m.key <= cut) : months;
  const tail = cut ? months.filter((m) => /^\d{4}-\d{2}$/.test(m.key) && m.key > cut) : [];
  const items = head.map(row);
  if (tail.length) items.push(el('li', {}, el('details', {}, el('summary', { text: `이후 ${tail.length}개월(${tail[0].key} ~ ${tail.at(-1).key}) — 현금이 아닌 혜택만` }), el('ul', { class: 'mlist' }, ...tail.map(row)))));
  if (months.some((m) => m.totals['(단위 미상)'])) items.unshift(el('li', { class: 'hint warn', text: '무엇으로 주는지 모르는 금액이 있습니다. 혜택 옆 ✎를 눌러 골라 주세요.' }));
  if (!$('act').value) items.unshift(el('li', { class: 'hint', text: '개통일을 넣으면 몇 월에 받는지 보여 줍니다.' }));
  if (!months.length) items.push(el('li', { class: 'hint', text: '체크한 혜택이 없습니다.' }));
  $('monthList').replaceChildren(...items);
}

function onPlanOrDate() {
  const v = reviewOf(S.key);
  const planIndex = Number($('plan').value || 0);
  if (v.planIndex !== planIndex) { v.planIndex = planIndex; v.decisions = {}; }
  v.activationDate = $('act').value || '';
  touch(v);
  renderNumbers();
  runMatch();
  renderList();
}

// ── 혜택 종류 수정(확정 뒤에도 가능 — 확정 잠금 대상 아님) ──
function editKind(index, name) {
  const k = S.kinds[index];
  const input = el('input', { type: 'text', value: k.label, maxlength: '30', 'aria-label': '종류 이름', autocomplete: 'off' });
  const save = (val) => {
    const v = reviewOf(S.key);
    const t = String(val ?? '').trim().slice(0, 30);
    if (!t || t === k.suggested) delete v.kinds[index]; else v.kinds[index] = t;
    touch(v);
    runMatch();
    toast(t && t !== k.suggested ? `종류를 '${t}'(으)로 저장했습니다` : '처음 값으로 되돌렸습니다');
  };
  const cands = [...new Set([k.suggested, ...(k.candidates || [])])].filter(Boolean).slice(0, 10);
  const body = el('div', {},
    el('p', { class: 'hint', text: name }),
    input,
    el('div', { class: 'kindcands' }, ...cands.map((c) => el('button', { type: 'button', class: 'chip', text: c, onclick: () => { input.value = c; } }))),
    el('p', { class: 'hint', text: '비우면 처음 값으로 돌아갑니다.' }));
  modal('혜택 종류', body, [{ label: '취소' }, { label: '저장', cls: 'primary', fn: () => save(input.value) }]);
  setTimeout(() => input.focus(), 50);
}

function confirmNow({ quiet = false } = {}) {
  const v = reviewOf(S.key);
  v.planIndex = Number($('plan').value || 0);
  v.activationDate = $('act').value || '';
  for (const r of S.match.rows) v.decisions[r.index] = r.checked; // 지금 화면의 체크 상태를 그대로 고정
  v.status = 'confirmed';
  v.confirmedAt = new Date().toISOString();
  v.record = JSON.parse(JSON.stringify(S.record));
  touch(v);
  if (!quiet) toast('확정 저장했습니다.');
  openEvent(S.key);
}
function unconfirm() {
  modal('확정 해제', '확정을 풀면 다시 수정할 수 있습니다. 체크 내용은 그대로 남고, 행사 내용은 새로 받은 것으로 바뀝니다.', [
    { label: '취소' },
    { label: '확정 해제', cls: 'danger', fn: () => { const v = reviewOf(S.key); v.status = 'draft'; delete v.record; delete v.confirmedAt; touch(v); toast('확정을 해제했습니다.'); openEvent(S.key); } },
  ]);
}

// ── 붙여넣기(C) ──
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function pasteImport() {
  try {
    const ref = validateEventUrl($('pasteUrl').value.trim());
    const html = $('pasteHtml').value;
    if (html.length < 200) throw new Error('페이지 소스가 너무 짧습니다. 전체를 복사해 넣어 주세요.');
    const parsed = parseEventPage(html, ref.url);
    if (!parsed.plans.length && !parsed.benefits.length) throw new Error('요금제·혜택 표를 찾지 못했습니다. 행사 상세 페이지 소스가 맞는지 확인하세요.');
    const rec = buildRecord(parsed, { fetchedAt: new Date().toISOString(), lastmod: null, contentSha: crypto.subtle ? await sha256Hex(parsed.contentText ?? '') : '' });
    rec.source.kind = 'paste';
    S.pasted[rec.key] = rec;
    await savePasted();
    $('pasteHtml').value = '';
    toast(`행사를 열었습니다${parsed.warnings.length ? '. 금액을 한 번 확인하세요' : ''}`);
    openEvent(rec.key, true);
  } catch (e) { toast(e.message); }
}

// ── 설정 ──
function download(name, text) {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function backupJson() {
  return JSON.stringify({ app: 'mvno-app', kind: 'backup', version: 1, exportedAt: new Date().toISOString(), appVersion: APP_VERSION, reviews: S.reviews, pasted: S.pasted, reads: S.reads, picks: S.picks, ...linesBackup() }, null, 1);
}
async function restoreFrom(text) {
  let data;
  try { data = JSON.parse(text); } catch { toast('이 앱의 백업 파일이 아닙니다'); return; }
  if (data?.app !== 'mvno-app' || data.kind !== 'backup' || typeof data.reviews !== 'object') { toast('이 앱의 백업 파일이 아닙니다'); return; }
  const nLines = Array.isArray(data.lines) ? data.lines.length : 0;
  modal('백업 불러오기', el('div', {},
    el('p', { text: `이 파일: 회선 ${nLines}개 · 행사 ${Object.keys(data.reviews).length}건. 지금 폰: 회선 ${linesCount()}개.` }),
    el('p', { class: 'hint', text: "'합치기'는 지금 폰 내용을 그대로 두고, 없는 회선과 행사만 더합니다. '모두 바꾸기'는 지금 폰 내용을 지우고 파일 내용으로 바꿉니다." })), [
    { label: '취소' },
    { label: '합치기', cls: ' ', fn: async () => {
      for (const [k, v] of Object.entries(data.reviews || {})) S.reviews[k] ??= v;
      for (const [k, v] of Object.entries(data.pasted || {})) S.pasted[k] ??= v;
      for (const [k, v] of Object.entries(data.reads || {})) S.reads[k] ??= v;
      for (const [k, v] of Object.entries(data.picks || {})) S.picks[k] ??= v;
      await savePicks(); await saveReviews(); await savePasted(); await saveReads();
      const m = await mergeLinesFrom(data);
      toast(`합쳤습니다 — 회선 ${m.added.lines}개 · 가입 ${m.added.subs}건 · 혜택 ${m.added.payouts}줄 추가${m.skippedNumbers.length ? ` · 이미 있는 번호 ${m.skippedNumbers.length}개는 건너뜀` : ''}`);
      renderList(); if (S.key) openEvent(S.key);
    } },
    { label: '모두 바꾸기', cls: 'danger', fn: async () => { S.reviews = data.reviews; S.pasted = data.pasted || {}; S.reads = data.reads || {}; S.picks = data.picks || {}; await savePicks(); await saveReviews(); await savePasted(); await saveReads(); await restoreLines(data); toast('불러왔습니다'); renderList(); if (S.key) openEvent(S.key); } },
  ]);
}
function thresholdRow() {
  const inp = el('input', { id: 'thr', type: 'number', class: 'num', inputmode: 'numeric', min: '0', step: '1000', value: String(S.prefs.threshold), 'aria-label': '월 평균 기준(원)' });
  inp.addEventListener('change', () => {
    const n = Math.round(Number(inp.value));
    if (!Number.isFinite(n) || n < 0 || n > 1000000) { inp.value = String(S.prefs.threshold); toast('0 이상 숫자로 입력하세요'); return; }
    S.prefs.threshold = n;
    savePrefs();
    syncListControls();
    renderList();
    if (S.record) renderNumbers();
    toast(`기준을 ${won(n)}원으로 바꿨습니다`);
  });
  return el('div', { class: 'row' }, el('label', { class: 'f', for: 'thr', text: '월 이득' }), inp, el('span', { class: 'unit', text: '원' }));
}
// 글씨 크기(설정): 보통 = 여행 가계부 앱과 같은 크기(기본 16px). 화면 전체가 rem이라 한 번에 바뀜
const TEXT_SIZES = { s: ['작게', '13px'], m: ['보통', '14px'], l: ['크게', '16px'], xl: ['아주 크게', '18px'] };
function applyTextSize() { document.documentElement.style.fontSize = (TEXT_SIZES[S.prefs.textSize] ?? TEXT_SIZES.m)[1]; }
function textSizeRow() {
  const box = el('div', { class: 'chips', role: 'group', 'aria-label': '글씨 크기' });
  const draw = () => box.replaceChildren(...Object.entries(TEXT_SIZES).map(([k, [label]]) => el('button', { type: 'button', class: `chip${(S.prefs.textSize ?? 'm') === k ? ' on' : ''}`, text: label, onclick: () => { S.prefs.textSize = k; savePrefs(); applyTextSize(); draw(); } })));
  draw();
  return box;
}
function syncListControls() { setMoveThreshold(S.prefs.threshold); renderMoveFilter(); }
// 화면 밝기: 폰 설정을 따르거나 하나로 고정
const THEMES = { auto: '폰 설정대로', light: '밝게', dark: '어둡게' };
function applyTheme() { const t = S.prefs.theme; if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
function themeRow() {
  const box = el('div', { class: 'chips', role: 'group', 'aria-label': '화면 밝기' });
  const draw = () => box.replaceChildren(...Object.entries(THEMES).map(([k, t]) => el('button', { type: 'button', class: `chip${(S.prefs.theme ?? 'auto') === k ? ' on' : ''}`, 'aria-pressed': String((S.prefs.theme ?? 'auto') === k), text: t, onclick: () => { S.prefs.theme = k; savePrefs(); applyTheme(); draw(); } })));
  draw();
  return box;
}
/** 설정 탭(2단): 왼쪽 = 백업, 오른쪽 = 최소 쌀먹 기준·글씨 크기·앱 정보·행사 자료 */
async function renderSettings() {
  const persisted = await Store.persisted();
  const kv = (k, v) => el('div', { class: 'kv' }, el('span', { text: k }), el('b', { text: v }));
  const stamp = todayStr().replace(/-/g, '');
  const file = el('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  file.addEventListener('change', async () => { const f = file.files?.[0]; if (f) { await restoreFrom(await f.text()); file.value = ''; } });
  const autoList = el('div', { class: 'autobk' }, el('h4', { text: '자동 저장본(이 폰 안, 최근 7일)' }), el('p', { class: 'hint', text: '실수로 지웠을 때 되돌리는 용도입니다. 파일 백업은 따로 해 두세요.' }));
  Store.get('autoBackups').then((list) => {
    const rows = (list ?? []).map((b) => el('div', { class: 'autorow' }, el('span', { text: `${fmtTime(b.at)} · 회선 ${b.lines}개` }), el('button', { type: 'button', class: 'linkbtn', text: '이걸로 되돌리기', onclick: () => restoreFrom(b.json) })));
    autoList.append(...(rows.length ? rows : [el('p', { class: 'hint', text: '아직 없음' })]));
  }).catch(() => {});
  const backedUp = () => { S.prefs.lastBackupAt = new Date().toISOString(); savePrefs(); renderBackupHint(); renderSettings(); };
  $('setL').replaceChildren(
    el('div', { class: 'card setsec' }, el('h3', { text: '백업' }),
      el('p', { class: 'hint', text: '회선과 가입 기록은 이 폰에만 있습니다. 가끔 백업하고, 파일에는 전화번호가 들어 있으니 안전한 곳에 두세요.' }),
      kv('마지막 백업', S.prefs.lastBackupAt ? fmtTime(S.prefs.lastBackupAt) : '없음(이 폰)'),
      kv('삭제 방지', persisted === true ? '켜짐' : persisted === false ? '꺼짐 — 브라우저가 자료를 지울 수 있음' : '확인 불가'),
      persisted === true ? null : el('button', { type: 'button', class: 'btn ghost block', text: '삭제 방지 켜기', onclick: async () => { toast((await Store.persist()) ? '삭제 방지가 켜졌습니다' : '브라우저가 허용하지 않았습니다(홈 화면에 설치하면 켜지기 쉬움)'); renderSettings(); } }),
      el('button', { type: 'button', class: 'btn block', text: '백업 파일 저장', onclick: () => { download(`알뜰폰앱백업_클로드_${stamp}.json`, backupJson()); backedUp(); } }),
      canShareFiles() ? el('button', { type: 'button', class: 'btn ghost block', text: '백업 보내기(드라이브·카톡 등)', onclick: () => shareBackup(stamp) }) : null,
      el('button', { type: 'button', class: 'btn ghost block', text: '백업 내용 복사', onclick: async () => { try { await navigator.clipboard.writeText(backupJson()); backedUp(); toast('복사했습니다'); } catch { toast('복사하지 못했습니다'); } } }),
      el('button', { type: 'button', class: 'btn ghost block', text: '백업 불러오기(파일 고르기)', onclick: () => file.click() }), file,
      autoList));
  $('setR').replaceChildren(
    el('div', { class: 'card setsec' }, el('h3', { text: '쌀먹 기준' }), thresholdRow(),
      el('p', { class: 'hint', text: '월 이득이 이 금액 밑으로 떨어지면 옮길 때로 봅니다. 회선 달력과 옮길 회선도 이 금액으로 계산합니다.' })),
    el('div', { class: 'card setsec' }, el('h3', { text: '화면 밝기' }), themeRow()),
    el('div', { class: 'card setsec' }, el('h3', { text: '글씨 크기' }), textSizeRow()),
    el('div', { class: 'card setsec' }, el('h3', { text: '앱 정보' }),
      el('div', { class: 'row verrow' }, el('span', { text: `버전 ${APP_VERSION}` }),
        el('button', { type: 'button', class: 'btn ghost sm', text: '업데이트 확인', onclick: async () => {
          const r = await checkUpdate();
          toast({ applying: '새 버전을 적용합니다', installing: '새 버전을 받는 중입니다', latest: '최신 버전입니다', offline: '인터넷 연결을 확인하세요', unsupported: '이 화면에서는 확인할 수 없습니다' }[r]);
        } })),
      kv('저장', { indexeddb: '이 폰 안', localstorage: '이 폰 안', memory: '임시(창 닫으면 사라짐)' }[Store.mode()])),
    el('div', { class: 'card setsec' }, el('h3', { text: '행사 자료' }),
      kv('마지막으로 받은 때', S.health?.checkedAt ? fmtTime(S.health.checkedAt) : '모름'),
      el('p', { class: 'hint', text: '하루 두 번, 아침과 저녁에 새로 받습니다. 번호와 가입 기록은 어디로도 보내지 않습니다.' }),
      el('a', { id: 'collectLink', href: 'https://github.com/hanni-mvno/mvno-archive/actions/workflows/collect.yml', target: '_blank', rel: 'noopener noreferrer', class: 'btn ghost block', text: '지금 새로 모으기' })));
}

// ── 시작 ──
async function start() {
  registerSW();
  const mode = await Store.init();
  if (mode === 'memory') banner('store', '이 브라우저에서는 저장이 되지 않습니다. 창을 닫으면 넣은 내용이 사라집니다.');
  S.reviews = (await Store.get('reviews')) || {};
  S.reads = (await Store.get('reads')) || {};
  S.picks = (await Store.get('picks')) || {};
  S.pasted = (await Store.get('pasted')) || {};
  const savedPrefs = (await Store.get('prefs')) || {};
  S.prefs = {
    move: savedPrefs.move ?? null,
    // 예전 기본값 15,000원이 저장돼 있으면 새 기준 10,000원으로 한 번만 바꿈(2027-01-02)
    threshold: savedPrefs.threshold === 15000 && !savedPrefs.thresholdV ? DEFAULT_THRESHOLD : Number.isFinite(savedPrefs.threshold) && savedPrefs.threshold >= 0 ? savedPrefs.threshold : DEFAULT_THRESHOLD,
    thresholdV: 2,
    lastBackupAt: savedPrefs.lastBackupAt,
    theme: ['light', 'dark'].includes(savedPrefs.theme) ? savedPrefs.theme : 'auto',
    textSize: ['s', 'm', 'l', 'xl'].includes(savedPrefs.textSize) ? savedPrefs.textSize : 'm',
    // 처음 보는 혜택 종류를 하니 님이 고른 분류(종류 키 → include·conditional·exclude, 12-19)
    benefitClass: savedPrefs.benefitClass && typeof savedPrefs.benefitClass === 'object' ? savedPrefs.benefitClass : {},
  };
  applyTextSize();
  applyTheme();
  Store.persist();
  await loadLines();
  initMoves({ saved: S.prefs.move, threshold: S.prefs.threshold, onChange: drawList, onSave: (v) => { S.prefs.move = v; savePrefs(); } });
  initWait(renderList);
  initHome({ go: switchTab, deals: () => S.moves?.deals ?? [], today: todayStr });
  initLines({
    onSwitch: switchTab,
    onHome: drawHome,
    // 새 회선 등록 직후 '행사에서 고르기' → 옮길 곳 탭으로 가서 고르는 중 표시
    onPickEvent: (line) => { S.pickFor = line; switchTab('events', { auto: false }); showDetail(false); renderList(); },
    onSubCreated: () => { if (S.pickFor) { S.pickFor = null; renderList(); } },
    // 이 회선이 갈 수 있는 곳 중 월 이득이 가장 큰 곳(같은 통신사인데 망을 모르는 곳, 옮기기 전에 끝나는 행사는 뺌)
    bestFor: (n) => (S.moves ? filterMoves([...S.moves.deals, ...S.moves.plans], {}, n).rows.filter((x) => x.move === 'ok' && endsBefore(n, x.m.end) !== 'over' && x.pick && x.pick.gain !== null).reduce((a, x) => (!a || x.pick.gain > a.gain ? { gain: x.pick.gain, carrier: x.m.carrier } : a), null) : undefined),
    getThreshold: () => S.prefs.threshold ?? DEFAULT_THRESHOLD,
    // 쌀먹 행사 가입의 혜택 줄 다시 계산: 확정본(없으면 지금 자료) + 가입의 요금제·개통일 + 행사 검토의 체크·종류
    onRegen: async (sub) => {
      const rv = S.reviews[sub.eventKey];
      const record = rv?.status === 'confirmed' && rv.record ? rv.record : await loadRecord(sub.eventKey);
      const planIndex = record.plans.findIndex((p) => p.name === sub.plan);
      if (planIndex < 0) throw new Error(`요금제 '${sub.plan}'를 행사 자료에서 못 찾음`);
      const kinds = record.benefits.map((_, i) => benefitKind(record, i, rv?.kinds).label);
      const usage = Number(rv?.usageDays) || null;
      return payoutsFromMatch(computeMatch(record, planIndex, { activationDate: sub.activationDate, today: todayStr(), decisions: rv?.planIndex === planIndex ? rv.decisions : {}, usageDays: usage, kinds }).rows);
    },
  });
  topActs();
  renderHome(); // 내 회선은 폰에 있으니 행사를 받기 전에 먼저 보여 줌

  $('plan').addEventListener('change', onPlanOrDate);
  $('act').addEventListener('change', onPlanOrDate);
  $('usageDays').addEventListener('change', onUsageDays);
  $('confirmBtn').addEventListener('click', confirmNow);
  $('unconfirmBtn').addEventListener('click', unconfirm);
  $('pasteBtn').addEventListener('click', pasteImport);
  const leaveSettings = () => switchTab(S.prevTab, { auto: false });
  $('backBtn').addEventListener('click', () => {
    if (S.tab === 'settings') { if (history.state?.settings) history.back(); else leaveSettings(); return; }
    if (S.tab === 'lines') { if (history.state?.line) history.back(); else showLineDetail(false); return; }
    if (history.state?.detail) history.back(); else showDetail(false);
  });
  window.addEventListener('popstate', () => { if (S.tab === 'settings') { leaveSettings(); return; } if (WIDE.matches) return; if (S.tab === 'lines') showLineDetail(false); else showDetail(false); });
  for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => switchTab(b.dataset.tab));
  $('subFromEventBtn').addEventListener('click', subFromEvent);
  $('subFromNewBtn').addEventListener('click', subFromNew);
  autoSnapshot().catch(() => {});
  $('pickCancel').addEventListener('click', () => { const id = S.pickFor?.id; S.pickFor = null; renderList(); switchTab('lines', { auto: false }); if (id) openLineById(id); });
  $('pickManual').addEventListener('click', () => { const id = S.pickFor?.id; S.pickFor = null; renderList(); switchTab('lines', { auto: false }); if (id) openLineById(id, true); });
  // 접었다 펼 때: 보던 것은 그대로, 펼치면 빈 칸이 없게
  WIDE.addEventListener('change', () => {
    if (S.tab === 'lines') { showLineDetail(lineDetailOpen()); autoOpenLine(); }
    if (S.tab === 'events') { showDetail(Boolean(S.key || S.newKey) && (WIDE.matches || $('panes').classList.contains('show-detail'))); autoOpenEvent(); }
  });
  await Promise.all([loadIndex(), loadDiscovered(), loadHealth()]);
  renderHealth();
  renderList();
  renderLines();
  autoOpenEvent();
  loadWait();
  setTimeout(() => prefetchRecords().catch(() => {}), 1500);
}
start();
