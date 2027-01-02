// 알뜰폰 행사 웹앱 — 화면 동작. 행사 자료(data/)는 공개 자료, 검토·확정 결과는 폰 안(Store)에만 저장.
// 화면에 넣는 값은 모두 textContent(el 도우미)로 넣는다.
import { Store } from './store.mjs';
import { $, el, toast, modal, banner, registerSW, checkUpdate, APP_VERSION } from './shell.mjs';
import { computeMatch, buildMonths, conditionTitle, filterIndex, mergeConditions, usageDaysDefault, benefitKind, officialBadge, applyListView, ssBadges, ssOf, planNumbers, planSS, bestPlanIndex, discoveredView, filterFresh, signed, DEFAULT_THRESHOLD, mergeRows, statusLabel, ssEventStatus, newEventStatus, eventStatus, healthPlace } from './view.mjs';
import { parseEventPage, validateEventUrl } from '../lib/parse-ssalmuk.mjs';
import { loadWait, renderWait } from './wait-ui.mjs';
import { classifyBenefit, CLASS_LABEL, withPicks, benefitId, isAgePlan } from '../lib/interpret/benefit-class.mjs';
import { buildReadPrompt, parseReadResponse, planTotals, MAX_READ_IMAGES, normalizeRead, COUPON_PACK_NOTE, readIncomplete, offTopicKind } from '../lib/interpret/reading.mjs';
import { holdAll } from '../lib/interpret/hold.mjs';
import { NEED_LABEL } from '../lib/interpret/hello-read.mjs';
import { crossCheck } from '../lib/interpret/read-eval.mjs';
import { loadLines, renderLines, renderSummary, initLines, openLineById, mergeLinesFrom, linesCount, startSubFromEvent, showLineDetail, lineDetailOpen, linesBackup, restoreLines } from './lines-ui.mjs';
import { payoutsFromMatch, payoutsFromRead } from '../lib/lines.mjs';
import { buildRecord } from '../collector/record.mjs';

const S = {
  discovered: null, tab: 'events', pickFor: null,
  index: { events: [] }, indexAt: null, indexFrom: '',
  reviews: {}, pasted: {},
  // 새 행사 판독 결과(F-3): { '통신사/번호/시작일': {at, model, images[], result, confirmedAt} } — 폰에만
  reads: {}, newKey: null,
  // 행사마다 혜택을 켜고 끈 것(2027-01-02): { '통신사/번호/시작일': { '혜택 이름|종류|금액': true|false } } — 폰에만
  picks: {},
  records: new Map(),
  q: '', slug: '', onlyMine: false,
  // 행사 찾기 기준(F-1): 월 평균 10,000원 이상 기본 켬. 폰 안(Store 'prefs')에 저장
  prefs: { minOnly: true, npayOnly: false, activeOnly: true, sort: 'date', threshold: DEFAULT_THRESHOLD, benefitClass: {} },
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
    S.indexFrom = res.headers.get('x-sw-cache') ? '저장본(오프라인)' : '최신';
  } catch (e) {
    S.indexFrom = `불러오기 실패(${e.message})`;
  }
}
/** 공식 목록에서 찾은 새 행사(없거나 실패해도 앱은 그대로) */
/** 수집 상태(data/health.json): 사이트 개편으로 0건이 되거나 수집이 멈추면 행사 탭 위에 알림. 고장이 아닌 안내는 설정 탭에(healthPlace) */
async function loadHealth() {
  try { const res = await fetch('data/health.json', { cache: 'no-cache' }); S.health = res.ok ? await res.json() : null; } catch { S.health = null; }
}
const healthAt = (place) => (S.health?.warnings ?? []).filter((w) => healthPlace(w) === place);
const healthLine = (m) => el('p', { class: m.level === 'warn' ? 'warn' : 'hint', text: `${m.level === 'warn' ? '⚠ ' : 'ℹ '}${m.text}` });
function renderHealth() {
  const box = $('healthBox');
  const h = S.health;
  const msgs = [];
  if (h?.checkedAt) {
    const hours = Math.floor((Date.now() - Date.parse(h.checkedAt)) / 3600e3);
    if (hours >= 30) msgs.push({ level: 'warn', text: `자료 수집이 ${hours}시간째 없습니다 — GitHub 수집(하루 2회)이 멈췄을 수 있습니다. 목록·판독이 오래된 내용일 수 있어요.` });
  }
  msgs.push(...healthAt('events'));
  if (!msgs.length) { box.hidden = true; box.replaceChildren(); return; }
  box.hidden = false;
  box.replaceChildren(el('p', { class: 'hint', text: `수집 상태${h?.checkedAt ? ` · 마지막 수집 ${fmtTime(h.checkedAt)}` : ''}` }),
    ...msgs.map(healthLine));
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
const pickedOf = (rd) => withPicks(rd.result, S.picks[rd.key]);
/** 키즈·시니어를 뺀 요금제 합계 */
const shownTotals = (result) => planTotals(result, ovr()).filter((t) => !isAgePlan(t.name));
/** 처음 보는 혜택 종류 고르기(표 위): 이름 한 줄 + 넣기·따로·빼기 */
function unknownBox(r) {
  const seen = new Set();
  const rows = (r?.benefits ?? []).map((b) => ({ b, c: classifyBenefit(b, ovr()) })).filter(({ c }) => c.cls === 'unknown' && !seen.has(c.kind) && seen.add(c.kind));
  if (!rows.length) return null;
  const pick = (kind, cls) => () => { S.prefs.benefitClass = { ...ovr(), [kind]: cls }; savePrefs(); renderNew(); renderList(); toast(`이 종류는 앞으로 '${CLASS_LABEL[cls]}'로 계산합니다`); };
  return el('div', { class: 'unkbox' },
    el('h4', { text: `⚠ 처음 보는 혜택 종류 ${rows.length}개 — 계산에 넣을지 골라 주세요` }),
    el('p', { class: 'hint', text: '고르기 전에는 숫자에서 뺍니다. 한 번 고르면 같은 종류는 다른 행사에서도 자동으로 분류됩니다.' }),
    ...rows.map(({ b, c }) => el('div', { class: 'unkrow' },
      el('div', { class: 't', text: `${b.name}${b.total ? ` · ${won(b.total)}원` : ''} (${mediumLabel(b.medium)})` }),
      el('div', { class: 'clspick' }, ...['include', 'conditional', 'exclude'].map((k) => el('button', { type: 'button', class: 'btn sm ghost', text: CLASS_LABEL[k], onclick: pick(c.kind, k) }))))));
}
/** 혜택 표 '계산' 칸: 분류 이름(처음 보는 종류는 표 위 상자에서 고름), 내가 고른 것은 되돌리기 */
function classCell(c) {
  if (c.cls === 'unknown') return el('span', { class: 'badge warnb', text: '⚠ 분류 필요' });
  const tag = el('span', { class: `badge ${c.cls === 'include' ? 'okb' : 'gray'}`, text: CLASS_LABEL[c.cls], title: c.label });
  if (c.rule !== 'mine') return tag;
  return el('div', { class: 'clspick' }, tag, el('button', { type: 'button', class: 'btn sm ghost', text: '되돌리기', onclick: () => { const o = { ...ovr() }; delete o[c.kind]; S.prefs.benefitClass = o; savePrefs(); renderNew(); renderList(); } }));
}
/** 기타 혜택 배지: 금액으로 환산되지 않는 포함 혜택(월 이득과 따로, 12-19) */
function extrasBadge(extras) {
  if (!extras?.length) return null;
  const short = (n) => n.replace(/\s*\(.*?\)\s*/g, ' ').replace(/무료\s*/g, '').trim();
  const names = [...new Set(extras.map((x) => short(x.name)))];
  return el('span', { class: 'badge extra', text: `+ ${names[0]}${names.length > 1 ? ` 외 ${names.length - 1}` : ''}`, title: `기타 혜택(금액 환산 안 됨, 월 이득에 넣지 않음): ${names.join(', ')}` });
}
/** 공식 새 행사(쌀먹에 없음)의 판독·계산 — 목록 배지·월 평균 정렬·기준 거르기에 같이 씀 */
function newCalc(e) {
  const rd = readOf(e);
  const res = rd ? pickedOf(rd) : null;
  const tot = rd ? shownTotals(res) : null;
  const best = tot?.length ? Math.max(...tot.map((t) => t.total)) : 0;
  const st = readState(e, rd);
  let calc = null;
  try { calc = rd && st.kind !== 'incomplete' ? holdAll(res, { joinDate: rd.joinDate || todayStr(), threshold: S.prefs.threshold, overrides: ovr() }).best : null; } catch { calc = null; }
  const unknownKinds = rd ? unknownKindsOf(res) : [];
  // 분류 필요 혜택을 모두 '포함'으로 쳤을 때의 최고 월 이득(12-20): 이래도 기준 미만이면 어떻게 분류해도 쌀먹이 아님
  let upper = null;
  if (rd && unknownKinds.length && st.kind !== 'incomplete') {
    const all = { ...ovr() };
    for (const b of res.benefits ?? []) { const c = classifyBenefit(b, ovr()); if (c.cls === 'unknown') all[c.kind] = 'include'; }
    try { upper = holdAll(res, { joinDate: rd.joinDate || todayStr(), threshold: S.prefs.threshold, overrides: all }).best?.recommend?.avg ?? null; } catch { upper = null; }
  }
  const review = calc?.review ?? [];
  // 기타 혜택: 셈한 요금제(없으면 첫 요금제)의 금액 없는 포함 혜택
  const extras = calc?.extras ?? (tot?.[0]?.extras ?? []).map((name) => ({ name }));
  return { rd, best, st, calc, unknownKinds, review, extras, upper };
}
/** 진행 상태 배지(종료·오늘 마감·D-n). 진행 중이고 3일 넘게 남으면 쌀먹 행사엔 안 붙임(칸 높이) */
function statusBadge(st, always = false) {
  if (st.state === 'ended') return null; // 종료는 도장이 말해 줌(배지가 도장 밑에 가려짐)
  const t = statusLabel(st);
  if (!t || (!always && st.state === 'active')) return null;
  return el('span', { class: `badge ${st.state === 'ended' ? 'gray' : st.daysLeft <= 2 ? 'warnb' : 'gray'}`, text: t });
}
/** 목록 한 칸 껍데기: 종료면 회색 + '행사종료' 도장(칸 위에 겹쳐 그려 높이 그대로) */
function rowLi(st, current, onclick, title, badges) {
  const ended = st.state === 'ended';
  return el('li', { class: ended ? 'ended' : '' },
    el('button', { type: 'button', 'aria-current': String(current), onclick }, el('div', { class: 't', text: title }), el('div', { class: 's' }, ...badges)),
    ended ? el('span', { class: 'stamp', title: statusLabel(st), text: st.early ? '조기종료' : '행사종료' }) : null);
}
/** 상세 맨 위 '행사 종료' 띠 */
function endBand(box, st) {
  if (!box) return;
  box.hidden = st.state !== 'ended';
  box.textContent = st.state === 'ended' ? `행사 종료 — ${st.end ?? '?'}${st.early ? '(공식 페이지 기준 조기 종료)' : ''}. 새로 가입할 수 없습니다. 이미 가입한 회선 등록·기록용으로만 보세요.` : '';
}
/** 어디서 온 행사인지: 쌀먹에도 있지만 우리 공식 판독으로 셈 / 쌀먹에 없음 */
const srcBadge = (e) => (e.alsoSs
  ? el('span', { class: 'badge src-ss', text: '쌀먹에도 있음', title: '쌀먹에도 있는 행사 — 금액은 공식 페이지를 직접 읽어 내가 고른 기준으로 계산' })
  : el('span', { class: 'badge src-new', text: '쌀먹에 없음', title: '쌀먹에 아직 없는 공식 목록 행사 — 금액은 공식 페이지 자동 판독' }));
function newRow(r) {
  const e = r.item;
  const { rd, best, st, calc, unknownKinds, review } = r.calc;
  return rowLi(r.st, newKeyOf(e) === S.newKey, () => openNew(e, true), e.title || `행사 ${e.extId}`, [
    srcBadge(e),
    el('span', { class: 'badge', text: e.carrier }),
    el('span', { class: `badge ${st.cls}`, text: st.kind === 'confirmed' ? `${st.label}${best ? ` · 사은품 ${won(best)}원` : ''}` : st.kind === 'ai' ? `${st.label}${best ? ` · 사은품 ${won(best)}원` : ''}` : st.label }),
    review.length ? el('span', { class: 'badge warnb', text: '⚠ 검토 필요', title: review.join(' / ') }) : null,
    unknownKinds.length ? el('span', { class: 'badge warnb', text: `⚠ 분류 필요 ${unknownKinds.length}`, title: `처음 보는 혜택 종류(숫자에서 뺌): ${unknownKinds.join(', ')} — 행사를 열어 넣기·따로·빼기를 골라 주세요` }) : null,
    calc ? el('span', { class: `badge ${calc.recommend.avg >= S.prefs.threshold ? 'okb' : 'gray'}`, text: `월 ${signed(calc.recommend.avg)}원 · ${calc.recommend.months}개월`, title: `판독 값으로 계산(넣기로 켜진 혜택만, 가입월 일할). ${calc.name}, ${calc.recommend.untilYm}까지 유지 → ${calc.recommend.moveYm} 번호이동` }) : null,
    extrasBadge(r.calc.extras),
    statusBadge(r.st, true),
    e.npayTitle ? el('span', { class: 'badge okb', text: '제목에 네이버페이', title: '제목 글자 기준 — 금액·조건은 공식 페이지에서 확인' }) : null,
    el('span', { text: `${e.startDate ?? '?'} ~ ${e.endDate ?? '?'}` }),
  ]);
}

// ── 새 행사 자세히 + 판독(F-3) ──
const mediumLabel = (m) => (m === '쿠폰팩' ? `쿠폰팩(${COUPON_PACK_NOTE})` : m);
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
  if (rd?.confirmedAt) return { kind: 'confirmed', label: '✔ 판독 확인', cls: 'okb' };
  if (rd && readIncomplete(rd.result)) return { kind: 'incomplete', label: '판독 불완전 · 공식 페이지 확인', cls: 'warnb' };
  if (rd) return { kind: 'ai', label: rd.model === 'free-rules-1' ? '자동 판독(규칙)' : '자동 판독', cls: 'gray' };
  if (e?.official?.ai?.none) return { kind: 'off', label: '안내 글(혜택 없음)', cls: 'gray' };
  const off = offTopicKind(e?.title);
  if (off) return { kind: 'off', label: `유심 가입과 무관 · ${off}`, cls: 'gray' };
  if (e?.official?.ai?.error) return { kind: 'failed', label: 'AI 판독 실패', cls: 'gray' };
  return { kind: 'none', label: '판독 전', cls: 'gray' };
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
  $('topTitle').textContent = !WIDE.matches ? e.carrier : '알뜰폰 행사';
}
function newImages(e) { return (e.official?.images?.urls ?? []).slice(0, MAX_READ_IMAGES); }
async function renderNew() {
  const e = findNew(S.newKey);
  if (!e) { $('newDetail').hidden = true; $('emptyDetail').hidden = false; return; }
  const today = todayStr();
  const nst = newEventStatus(e, today);
  $('ndBadges').replaceChildren(el('span', { class: 'badge', text: e.carrier }), srcBadge(e), statusBadge(nst, true));
  endBand($('ndEnded'), nst);
  $('subFromNewBtn').textContent = nst.state === 'ended' ? '지난 가입 등록(회선 탭) — 이미 가입한 회선만' : '이 행사로 가입 기록 만들기(회선 탭)';
  $('ndTitle').textContent = e.title || `행사 ${e.extId}`;
  $('ndMeta').textContent = `기간 ${e.startDate ?? '?'} ~ ${e.endDate ?? '?'} · 공식 행사 번호 ${e.extId} · 처음 발견 ${fmtTime(e.firstSeen)}`;
  $('ndLinks').replaceChildren(el('a', { href: e.url, target: '_blank', rel: 'noopener noreferrer', text: '공식 페이지 열기 ↗' }), ...(e.ssUrl ? [el('a', { href: e.ssUrl, target: '_blank', rel: 'noopener noreferrer', text: '쌀먹에서 보기 ↗' })] : []));
  const imgs = newImages(e);
  const found = e.official?.images?.found ?? imgs.length;
  $('ndImages').replaceChildren(...imgs.map((u, i) => el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: `이미지 ${i + 1} ↗` })));
  const lines = e.readLines ?? [];
  $('ndLines').replaceChildren(...(lines.length ? lines : ['(아직 공식 페이지를 읽지 않음 — 다음 수집 때 채워짐)']).map((l) => el('li', { text: l })));
  const rd = readOf(e);
  const srvErr = e.official?.ai?.error;
  const st = readState(e, rd);
  $('ndReadBadge').textContent = `${st.kind === 'confirmed' ? `✔ 확인 ${fmtTime(rd.confirmedAt)}` : st.label}${rd?.editedAt ? ' · 직접 고침' : ''}`;
  $('ndReadBadge').className = `badge ${st.cls}`;
  $('ndReadHint').textContent = st.kind === 'incomplete'
    ? `서버(GitHub)에서 Gemini가 읽었지만 요금제 월 요금과 현금성 사은품 금액을 하나도 찾지 못했습니다(공식 글자·이미지에 숫자가 없거나 못 읽음). 계산할 수 없으니 '공식 페이지 열기'로 직접 확인하고, 필요하면 '값 수정'으로 금액을 넣어 주세요 — 금액을 넣으면 '맞음(확인)'이 다시 보입니다.`
    : rd?.source === 'server'
    ? `수집 때 서버(GitHub)에서 ${rd.model === 'free-rules-1' ? '공식 페이지 글자를 규칙으로' : `Gemini가 공식 글자 전부와 이미지 ${rd.images.length}조각을`} 읽은 결과입니다. 확인하지 않아도 됩니다 — 금액은 하니 님이 고른 기준(넣기·따로·빼기)대로 계산하고, 이 행사만 다르게 하려면 아래에서 켜고 끄면 됩니다. 틀린 값이 보이면 '값 수정'.`
    : rd ? '이 폰에서 읽은 결과입니다.'
    : st.kind === 'off' ? '요금제 사은품 행사가 아니어서 금액을 계산하지 않습니다. 자세한 내용은 공식 페이지에서 확인해 주세요.'
    : srvErr ? `서버 판독에 실패했습니다(${srvErr}) — 다음 수집(하루 두 번) 때 정해진 횟수까지 다시 읽습니다. 그동안은 공식 페이지를 직접 확인해 주세요.`
    : '아직 판독 전입니다 — 다음 수집(하루 두 번) 때 서버에서 자동으로 읽습니다.';
  const btns = [];
  if (rd) btns.push(el('button', { type: 'button', class: 'btn ghost', text: '값 수정', onclick: () => editReadForm(rd) }));
  if (false) btns.push(el('button', { type: 'button', class: 'btn', text: '맞음(확인)', onclick: () => { rd.confirmedAt = new Date().toISOString(); keepRead(rd); renderNew(); renderList(); toast('판독을 확인으로 표시했습니다'); } }));
  if (rd?.confirmedAt) btns.push(el('button', { type: 'button', class: 'btn ghost', text: '확인 취소', onclick: () => { rd.confirmedAt = null; saveReads(); renderNew(); renderList(); } }));
  if (S.reads[S.newKey]) btns.push(el('button', { type: 'button', class: 'btn danger', text: rd?.source === 'server' ? (rd.editedAt ? '수정한 값·확인 지우기' : '확인·개통일 지우기') : '판독 지우기', onclick: () => modal('폰 기록 지우기', rd?.source === 'server' ? '이 행사의 수정한 값·확인 표시·개통 예정일을 폰에서 지웁니다(서버 판독 원래 값으로 돌아갑니다).' : '이 폰에서 읽은 판독 결과를 지웁니다(서버 판독이 있으면 그것이 보입니다).', [{ label: '취소' }, { label: '지우기', cls: 'danger', fn: () => { delete S.reads[S.newKey]; saveReads(); renderNew(); renderList(); } }]) }));
  $('ndReadBtns').replaceChildren(...btns);
  renderReadResult(rd);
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
    el('h4', { text: '사은품' }),
    ...r.benefits.map((b, i) => el('fieldset', { class: 'benedit' }, el('legend', { text: b.name }),
      el('label', { class: 'f' }, '종류', bRows[i].medium), el('label', { class: 'f' }, '조건', bRows[i].cond),
      el('div', { class: 'row3' }, el('label', { class: 'f' }, '1회 금액', bRows[i].perMonth), el('label', { class: 'f' }, '횟수', bRows[i].months), el('label', { class: 'f' }, '총액(비우면 1회×횟수)', bRows[i].total)))),
    el('p', { class: 'hint', text: '수정한 값은 이 폰에만 저장되고 계산(현금성 합계·유지 기간)에 바로 쓰입니다. 서버 판독이 새로 와도 덮어쓰지 않습니다. 원래 값으로 돌리려면 "수정한 값·확인 지우기".' }));
  modal('판독 값 수정', body, [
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
      renderNew(); renderList(); toast('수정한 값을 저장했습니다');
    } },
  ]);
}
/** 유지 기간·월 평균 계산(F-4): 그달 이득이 기준 이상이면 유지, 가입월 일할 */
function holdSection(rd) {
  const join = rd.joinDate || todayStr();
  const thr = S.prefs.threshold;
  let calc;
  try { calc = holdAll(pickedOf(rd), { joinDate: join, threshold: thr, overrides: ovr() }); } catch (err) { return el('p', { class: 'warn', text: `계산 실패: ${err.message}` }); }
  const dateIn = el('input', { type: 'date', value: join, 'aria-label': '가입(개통) 예정일', onchange: (ev) => { const v = ev.target.value; if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return; rd.joinDate = v === todayStr() ? null : v; keepRead(rd); renderReadResult(rd); renderList(); } });
  const th = (t) => el('th', { text: t });
  const td = (t, cls = '') => el('td', { text: t ?? '', class: cls });
  const ymK = (s) => `${Number(s.slice(2, 4))}년 ${Number(s.slice(5))}월`;
  const ordered = [...calc.plans].sort((a, b) => (b.recommend?.avg ?? -Infinity) - (a.recommend?.avg ?? -Infinity));
  const planTable = (list) => el('div', { class: 'tablewrap' }, el('table', { class: 'ntab' },
    el('thead', {}, el('tr', {}, th('요금제'), th('추천 유지'), th('월 평균'), th('누적 이득'), th('쌀먹식(평균 최대)'))),
    el('tbody', {}, ...list.map((p) => p.ok
      ? el('tr', { class: calc.best && p.name === calc.best.name ? 'sel' : '' },
        td(`${calc.best && p.name === calc.best.name ? '★ ' : ''}${p.name}`),
        td(`${ymK(p.recommend.untilYm)}까지 ${p.recommend.months}개월 → ${ymK(p.recommend.moveYm)} 이동`),
        td(`${signed(p.recommend.avg)}원`, p.recommend.avg >= thr ? 'pos' : 'neg'),
        td(`${signed(p.recommend.cum)}원`),
        td(p.ssalmukStyle.k === p.recommend.k ? '같음' : `${p.ssalmukStyle.months}개월 · ${signed(p.ssalmukStyle.avg)}원`))
      : el('tr', {}, td(p.name), td(`계산 불가: ${p.reason}`), td(''), td(''), td(''))))));
  // 이득이 큰 요금제 5개만 먼저, 나머지는 접어 둠
  const sum = el('div', {}, planTable(ordered.slice(0, 5)), ordered.length > 5 ? el('details', {}, el('summary', { text: `다른 요금제 ${ordered.length - 5}개` }), planTable(ordered.slice(5))) : null);
  const b = calc.best;
  const monthly = b ? el('details', {}, el('summary', { text: `월별 혜택 보기(${b.name})` }), el('div', { class: 'tablewrap' }, el('table', { class: 'ntab' },
    el('thead', {}, el('tr', {}, th('달'), th('요금'), th('사은품'), th('해당 월 이득'), th('누적'), th('월 평균'))),
    el('tbody', {}, ...b.rows.map((r) => el('tr', { class: r.k === b.recommend.k ? 'sel' : '' },
      td(`${ymK(r.ym)}${r.k === 0 ? ' (일할)' : ''}`), td(won(r.fee)), td(r.gift ? won(r.gift) : '—'),
      td(signed(r.gain), r.k > 0 && r.gain < thr ? 'neg' : ''), td(signed(r.cum)), td(signed(r.avg)))))))) : null;
  const warns = [...new Set(calc.plans.flatMap((p) => p.warnings ?? []))];
  const reviews = [...new Set(calc.plans.flatMap((p) => p.review ?? []))];
  return el('div', { class: 'holdbox' },
    el('h4', { text: '유지 기간·월 평균(판독 값으로 계산)' }),
    el('label', { class: 'f' }, '가입(개통) 예정일 ', dateIn),
    el('p', { class: 'hint', text: `해당 월 받는 사은품 − 해당 월 요금이 기준(${won(thr)}원) 이상인 동안 유지하고, 기준 밑으로 떨어지기 전에 번호이동하는 것으로 계산합니다. 가입월 요금은 일할, 사은품은 지급되는 달에 셉니다(지급일에 회선 유지 필요). 위에서 켜진 혜택만 셉니다.${calc.hidden ? ` 키즈·시니어 요금제 ${calc.hidden}개는 숨겼습니다.` : ''}` }),
    sum, monthly,
    ...(() => { const ex = [...new Set(calc.plans.flatMap((p) => (p.extras ?? []).map((x) => `${x.name}${x.months ? ` ×${x.months}회` : ''}`)))]; return ex.length ? [el('p', { class: 'extraline', text: `🎁 기타 혜택(금액 환산 안 됨, 월 이득과 별도): ${ex.join(', ')}` })] : []; })(),
    ...reviews.map((w) => el('p', { class: 'warn', text: `⚠ 검토 필요: ${w} — 공식 페이지에서 지급 방식을 보고 '값 수정'으로 1회 금액·횟수를 넣으면 계산에 들어갑니다.` })),
    ...warns.map((w) => el('p', { class: 'warn', text: `⚠ ${w}` })));
}
/** 혜택 고르기(2027-01-02 하니 님: 조건을 하나씩 읽고 넣을지 뺄지 고르기). 켜면 이득에 더하고 끄면 뺌 — 누르면 바로 다시 계산 */
function pickSection(rd) {
  const r = pickedOf(rd);
  const opt = { joinDate: rd.joinDate || todayStr(), threshold: S.prefs.threshold, overrides: ovr() };
  const calc = (res) => { try { return holdAll(res, opt).best; } catch { return null; } };
  const best = calc(r);
  const picks = S.picks[rd.key] ?? {};
  const shown = r.plans.filter((p) => !isAgePlan(p.name)).map((p) => p.name);
  const seen = new Set();
  const rows = r.benefits.map((b) => ({ b, id: benefitId(b), c: classifyBenefit(b, ovr()), base: classifyBenefit({ ...b, pick: undefined }, ovr()) }))
    .filter((x) => !seen.has(x.id) && seen.add(x.id))
    .filter(({ b }) => b.plans === 'all' || !r.plans.length || b.plans.some((n) => shown.includes(n)));
  const plansOf = (id) => { const l = r.benefits.filter((b) => benefitId(b) === id); return l.some((b) => b.plans === 'all') ? 'all' : [...new Set(l.flatMap((b) => b.plans))].filter((n) => shown.includes(n)); };
  const set = (x, on) => {
    const p = { ...picks };
    if (on === (x.base.cls === 'include')) delete p[x.id]; else p[x.id] = on;
    if (Object.keys(p).length) S.picks[rd.key] = p; else delete S.picks[rd.key];
    // 다시 그려도 펼쳐 둔 칸은 그대로
    const open = [...document.querySelectorAll('#ndResult details')].map((d) => d.open);
    savePicks(); renderReadResult(rd); renderList();
    const now = [...document.querySelectorAll('#ndResult details')];
    if (now.length === open.length) now.forEach((d, i) => { d.open = open[i]; });
  };
  const money = (b) => b.perMonth != null || b.total != null;
  const amount = (b) => (b.perMonth != null && b.months ? `${won(b.perMonth)}원 × ${b.months}번` : b.total != null ? `${won(b.total)}원` : b.perMonth != null ? `${won(b.perMonth)}원` : '');
  const sub = (x) => {
    const pl = plansOf(x.id);
    return [x.c.cls === 'include' && x.base.cls === 'include' ? '' : x.base.label, x.b.need?.length ? `조건: ${x.b.need.map((k) => NEED_LABEL[k] ?? k).join(', ')}` : '', pl === 'all' ? '모든 요금제' : pl.length <= 2 ? pl.join(', ') : `${pl[0]} 외 ${pl.length - 1}개`, x.b.after ? '앞 지급이 끝난 뒤' : x.b.when ?? ''].filter(Boolean).join(' · ');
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
  return el('div', { class: 'pickbox' },
    best ? el('p', { class: 'picksum' }, el('b', { class: best.recommend.avg >= opt.threshold ? 'pos' : 'neg', text: `월 ${signed(best.recommend.avg)}원` }), el('span', { text: `${best.name} · 월 요금 ${won(best.fee)}원 · ${best.recommend.months}개월 유지 · 모두 ${signed(best.recommend.cum)}원` }))
      : el('p', { class: 'picksum' }, el('span', { text: '이득으로 셀 혜택이 없습니다.' })),
    ...block('넣기 — 이득에 더하는 혜택', '받지 않을 것은 끄세요. 바로 다시 계산합니다.', inc),
    ...block('따로 — 이것도 받으면', '이득에는 안 들어 있습니다. 쓸 것만 켜면 더해집니다.', side),
    out.length ? el('details', { class: 'pickmore' }, el('summary', { text: `빼기 ${out.length}개 — 계산하지 않는 혜택` }), ...out.map(row)) : null,
    Object.keys(picks).length ? el('button', { type: 'button', class: 'btn sm ghost', text: '처음 기준으로 되돌리기', onclick: () => { delete S.picks[rd.key]; savePicks(); renderReadResult(rd); renderList(); } }) : null);
}
const COND_LABEL = { friend: '(친구초대) ', phone: '(휴대폰 구매 시) ', bundle: '(결합 시) ', other: '(별도 조건) ' };
function renderReadResult(rd) {
  const box = $('ndResult');
  if (!rd) { box.replaceChildren(); return; }
  const r = pickedOf(rd);
  const th = (t) => el('th', { text: t });
  const td = (t, cls = '') => el('td', { text: t ?? '', class: cls });
  const tot = shownTotals(r);
  const planTab = el('div', { class: 'tablewrap' }, el('table', { class: 'ntab' },
    el('thead', {}, el('tr', {}, th('요금제'), th('월 요금'), th('넣은 사은품 합'), th('네이버페이'), th('최대 지급 횟수'), th('친구초대'), th('따로·할인쿠폰'))),
    el('tbody', {}, ...tot.map((t) => el('tr', {}, td(t.name), td(t.fee === null ? '?' : `${won(t.fee)}원`), td(`${won(t.total)}원${t.unknown ? ` (+금액 모름 ${t.unknown})` : ''}${t.extras?.length ? ` + 기타 ${t.extras.length}` : ''}`), td(t.naverPay ? `${won(t.naverPay)}원` : '—'), td(t.maxMonths ? `${t.maxMonths}회` : '?'), td(t.friend ? `${won(t.friend)}원` : '—'), td([t.conditional ? `따로 ${won(t.conditional)}원` : '', t.coupon ? `쿠폰 ${won(t.coupon)}원` : ''].filter(Boolean).join(' · ') || '—'))))));
  const fmtPlans = (p) => (p === 'all' ? '전체' : p.join(', '));
  const benTab = el('div', { class: 'tablewrap' }, el('table', { class: 'ntab' },
    el('thead', {}, el('tr', {}, th('계산'), th('사은품'), th('종류'), th('1회'), th('횟수'), th('총액'), th('대상'), th('지급 시기'))),
    el('tbody', {}, ...r.benefits.map((b) => {
      const c = classifyBenefit(b, ovr());
      return el('tr', { class: c.cls === 'include' ? '' : 'gray' }, el('td', {}, classCell(c)), td(`${COND_LABEL[b.friend ? 'friend' : b.condition] ?? ''}${b.name}`), td(mediumLabel(b.medium)), td(b.perMonth === null ? '?' : won(b.perMonth)), td(b.months === null ? '?' : `${b.months}`), td(b.total === null ? '?' : won(b.total)), td(fmtPlans(b.plans)), td(b.after ? `${b.after} 끝난 다음 달부터` : b.when ?? ''));
    }))));
  const feeNotes = r.plans.filter((p) => p.feeNote).map((p) => `${p.name}: ${p.feeNote}`);
  box.replaceChildren(...[
    el('p', { class: 'hint', text: `${fmtTime(rd.at)} · ${rd.model} · ${rd.source === 'server' ? '서버 판독' : '폰 판독'} · 이미지 ${rd.images.length}${rd.source === 'server' ? '조각' : '장'}.` }),
    unknownBox(r), pickSection(rd),
    holdSection(rd),
    el('details', {}, el('summary', { text: '요금제별 합계·읽은 값 전체 표' }), planTab, benTab),
    ...feeNotes.map((t) => el('p', { class: 'hint', text: `요금 표기: ${t}` })),
    ...r.warnings.map((w) => el('p', { class: 'warn', text: `⚠ ${w}` })),
    ...r.notes.map((n) => el('p', { class: 'hint', text: `판독 메모: ${n}` }))].filter(Boolean)); // 빈 칸(null)이 'null' 글자로 찍히던 것 고침
}

async function loadRecord(key) {
  if (S.pasted[key]) return S.pasted[key];
  if (S.records.has(key)) return S.records.get(key);
  const item = S.index.events.find((e) => e.key === key);
  if (!item) throw new Error('목록에 없는 행사');
  const res = await fetch(`data/${item.path}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`행사 자료를 받지 못했습니다(HTTP ${res.status})`);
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

// ── 왼쪽: 목록 ──
function renderChips() {
  const slugs = [...new Map([...allEvents(), ...(S.discovered?.items ?? [])].map((e) => [e.slug, e.carrier])).entries()];
  const chip = (slug, label) => el('button', { type: 'button', class: `chip${S.slug === slug ? ' on' : ''}`, text: label, onclick: () => { S.slug = S.slug === slug ? '' : slug; renderChips(); renderList(); } });
  $('carrierChips').replaceChildren(chip('', '전체'), ...slugs.map(([s, c]) => chip(s, c)));
}
function renderList() {
  // 쌀먹에도 있는 진행 중 행사는 우리 공식 판독 줄로 보여 주고 쌀먹 줄은 숨김(검토·확정한 것은 그대로)
  const ours = new Set(S.onlyMine ? [] : (S.discovered?.items ?? []).filter((e) => e.alsoSs && readOf(e) && (!e.endDate || e.endDate >= todayStr())).map((e) => `${e.slug}/${e.extId}/${e.startDate}`));
  const found = filterIndex(allEvents().filter((e) => e.pasted || S.reviews[e.key] || !ours.has(e.key)), { q: S.q, slug: S.slug, onlyKeys: S.onlyMine ? new Set(Object.keys(S.reviews)) : null });
  // 목록 어디에도 쌀먹 숫자가 없으면(수집기가 아직 채우기 전) 거르지 않고 모두 보여 준다
  const anyNumbers = S.index.events.some((e) => e.ss);
  const { sort, threshold } = S.prefs;
  const minOnly = S.prefs.minOnly && anyNumbers;
  const npayOnly = S.prefs.npayOnly && anyNumbers;
  // 회선에 넣을 행사를 고르는 중이면 이미 끝난 행사·기준 미만도 보여 준다(지난 가입 등록용)
  const picking = Boolean(S.pickFor);
  $('pickBar').hidden = !picking;
  if (picking) $('pickText').textContent = `📱 ${S.pickFor.label} 회선에 넣을 행사를 고르세요`;
  // 종료는 숨기지 않고 아래 '종료' 칸으로(12-19) — applyListView는 기준·네이버페이 거르기만
  const view = applyListView(found, { minOnly: minOnly && !picking, npayOnly: npayOnly && !picking, activeOnly: false, today: todayStr(), sort, threshold, keep: new Set(Object.keys(S.reviews)) });
  // 공식 새 행사(쌀먹에 없음)도 같은 목록에: 거르는 기준은 view.mjs filterFresh
  const dv = discoveredView(S.discovered, { today: todayStr(), slug: S.slug, q: S.q });
  const ff = filterFresh(S.onlyMine ? [] : dv.items.map((item) => ({ item, calc: newCalc(item) })), { minOnly: minOnly && !picking, npayOnly: npayOnly && !picking, threshold });
  const fresh = ff.rows.map((x) => ({ ...x, avg: x.calc.calc?.recommend?.avg ?? null }));
  const { live, ended } = mergeRows({ ss: view.events, fresh, today: todayStr(), sort, splitEnded: S.prefs.activeOnly && !picking });
  const calcOf = new Map(fresh.map((x) => [x.item, x.calc]));
  const hidden = [
    view.hiddenLow + ff.n.low ? `기준 미만 ${view.hiddenLow + ff.n.low}` : null,
    view.hiddenNpay + ff.n.noNpay ? `네이버페이 없음 ${view.hiddenNpay + ff.n.noNpay}` : null,
    ff.n.npayUnknown ? `판독 전이라 네이버페이 모름 ${ff.n.npayUnknown}` : null,
    ff.n.noGift ? `셀 사은품 없음 ${ff.n.noGift}` : null,
    ff.n.offTopic ? `안내 글·후기·로밍·단말 등 ${ff.n.offTopic}` : null,
  ].filter(Boolean);
  const pendNote = minOnly && ff.n.pending ? ` · 분류·검토 필요 ${ff.n.pending}건은 거르지 않고 표시` : '';
  const unreadNote = minOnly && ff.n.unread ? ` · 판독 전 ${ff.n.unread}건은 쌀먹인지 아직 몰라 그대로 표시` : '';
  const noNum = minOnly && view.noNumber ? ` · 쌀먹 숫자 없는 ${view.noNumber}건은 거르지 않고 표시` : '';
  const failed = dv.sources.filter((x) => !x.ok).map((x) => ` · ⚠ ${x.carrier} 공식 목록 확인 실패(${x.error}) — 지난번 목록`).join('');
  $('listInfo').textContent = `진행 ${live.length}건${ended.length ? ` · 종료 ${ended.length}건(아래)` : ''}${hidden.length ? ` (숨김: ${hidden.join(' · ')})` : ''}${pendNote}${unreadNote}${noNum}${anyNumbers ? '' : ' · 쌀먹 숫자는 다음 수집 때 채워집니다'} · 목록 ${S.indexFrom}${S.indexAt ? ` (${fmtTime(S.indexAt)} 확인)` : ''}${failed}`;
  const now = Date.now();
  const ssRow = (r) => {
    const e = r.item;
    const rv = S.reviews[e.key];
    const badges = [el('span', { class: 'badge src-ss', text: e.pasted ? '붙여넣기' : '쌀먹' }), el('span', { class: 'badge', text: e.carrier })];
    if (rv?.status === 'confirmed') badges.push(el('span', { class: 'badge okb', text: '✔ 확정' }));
    else if (rv) badges.push(el('span', { class: 'badge gray', text: '검토 중' }));
    else if (e.fetchedAt && now - Date.parse(e.fetchedAt) < 2 * 864e5 && r.st.state !== 'ended') badges.push(el('span', { class: 'badge new', text: '새로' }));
    if (!e.ss && anyNumbers) badges.push(el('span', { class: 'badge gray', text: '쌀먹 숫자 없음', title: '이 행사는 쌀먹 숫자를 읽지 못했습니다 — 행사 상세·쌀먹 원문에서 확인' }));
    for (const b of ssBadges(e.ss, threshold)) badges.push(el('span', { class: `badge ${b.cls}`, text: b.text, title: b.title }));
    badges.push(statusBadge(r.st));
    if (e.officialActive && r.st.state !== 'ended') badges.push(el('span', { class: 'badge okb', text: e.officialMatch === 'different' && e.officialCurrent ? `공식에 새 회차 진행 중(${e.officialCurrent.replace(/\d{4}-/g, '')})` : '공식 진행 중' }));
    if (e.archived) badges.push(el('span', { class: 'badge gray', text: '목록 보관 기간 지남 — 확정본' }));
    if (!e.pasted && !e.inSitemap) badges.push(el('span', { class: 'badge gray', text: '목록에서 빠짐' }));
    badges.push(el('span', { text: `${e.startDate} ~ ${e.endDate ?? '?'}` }), e.codes?.length ? el('span', { text: `코드 ${e.codes.join(', ')}` }) : null);
    return rowLi(r.st, e.key === S.key, () => openEvent(e.key, true), e.title || e.key, badges);
  };
  const row = (r) => (r.kind === 'new' ? newRow({ ...r, calc: calcOf.get(r.item) }) : ssRow(r));
  $('eventList').replaceChildren(...live.map(row));
  if (!live.length) $('eventList').replaceChildren(el('li', { class: 'empty', text: ended.length ? '진행 중인 행사가 없습니다. 끝난 행사는 아래 칸에 있습니다.' : '조건에 맞는 행사가 없습니다.' }));
  $('endedBox').hidden = !ended.length;
  $('endedSum').textContent = `종료된 행사 ${ended.length}건`;
  $('endedList').replaceChildren(...ended.map(row));
}

// ── 탭(행사·회선) ──
function switchTab(tab) {
  S.tab = ['lines', 'summary', 'wait', 'settings'].includes(tab) ? tab : 'events';
  $('panes').hidden = S.tab !== 'events';
  $('linePanes').hidden = S.tab !== 'lines';
  $('sumPanes').hidden = S.tab !== 'summary';
  $('waitPanes').hidden = S.tab !== 'wait';
  $('setPanes').hidden = S.tab !== 'settings';
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-current', b.dataset.tab === S.tab ? 'page' : 'false');
  if (S.tab === 'lines') { renderLines(); renderBackupHint(); showLineDetail(lineDetailOpen()); $('topTitle').textContent = '내 회선'; }
  else if (S.tab === 'summary') { renderSummary(); $('backBtn').hidden = true; $('topTitle').textContent = '내 혜택 현황'; }
  else if (S.tab === 'settings') { $('backBtn').hidden = true; $('topTitle').textContent = '설정'; renderSettings(); }
  else if (S.tab === 'wait') { $('backBtn').hidden = true; $('topTitle').textContent = '대기 요금제'; renderWait(); loadWait().then(renderWait); }
  else { showDetail($('panes').classList.contains('show-detail')); }
  window.scrollTo(0, 0);
}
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
  if (!rd) { toast('아직 판독 전입니다(다음 수집 때 서버에서 읽음)'); return; }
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
  $('topTitle').textContent = on && !WIDE.matches && S.record ? S.record.carrier : '알뜰폰 행사';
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
  $('evStatus').textContent = confirmed ? `✔ 확정 ${fmtTime(rv.confirmedAt)}` : rv ? '검토 중(자동 저장)' : '미검토';
  $('evStatus').className = `badge ${confirmed ? 'okb' : 'gray'}`;
}

/** 요금제별 쌀먹 숫자(1위 요금제 + 표). 선택한 요금제 행을 강조 */
function renderNumbers() {
  const box = $('numBox');
  const nums = planNumbers(S.record);
  if (!nums) { box.hidden = false; box.open = false; $('numSum').textContent = '쌀먹 숫자: 읽지 못함 — 쌀먹 원문에서 직접 확인'; $('numNote').textContent = ''; $('numTable').replaceChildren(); return; }
  box.hidden = false;
  const b = nums.best;
  const selIndex = Number($('plan').value || 0);
  const selName = S.record.plans[selIndex]?.name ?? null;
  const sel = nums.rows.find((x) => x.name === selName) ?? null;
  const line = (x) => `${x.hold}개월 · 월 ${signed(x.monthly ?? x.monthlyFull)}원${x.monthly !== null && x.friend > 0 ? ` (친구초대 제외 · 쌀먹 ${signed(x.monthlyFull)})` : ''}${x.naverPay > 0 ? ` · 네이버페이 ${won(x.naverPay)}원` : ''}`;
  $('numSum').textContent = sel
    ? `고른 요금제 ${sel.name} · ${line(sel)}${b && b.name !== sel.name ? ` — 쌀먹 1위는 ${b.name} 월 ${signed(b.monthly ?? b.monthlyFull)}원` : ' (쌀먹 1위)'}`
    : b ? `쌀먹 1위 ${b.name} · ${line(b)}` : '쌀먹 1위 요금제를 찾지 못함';
  // 검토 중인 행사는 목록 배지도 고른 요금제 숫자로(폰에만 저장)
  const rvn = S.reviews[S.key];
  if (rvn) { const ps = planSS(S.record, rvn.planIndex ?? selIndex); if (JSON.stringify(rvn.planSS ?? null) !== JSON.stringify(ps)) { rvn.planSS = ps; saveReviews(); } }
  const notes = ['월 평균 = 순이익 ÷ 유지 개월(쌀먹과 같은 방식). 친구초대·추천 혜택은 실제로 받기 어려워 뺀 값을 따로 보여 줍니다.', ...nums.warnings];
  $('numNote').textContent = notes.join(' / ');
  const th = (t) => el('th', { text: t });
  const head = el('tr', {}, th('요금제'), th('월요금'), th('유지'), th('쌀먹 월 평균'), th('친구초대 제외'), th('네이버페이'));
  const rows = nums.rows.map((x) => {
    const m = x.monthly;
    return el('tr', { class: selName !== null && x.name === selName ? 'sel' : '' },
      el('td', { text: `${x.best ? '★ ' : ''}${x.name}` }),
      el('td', { text: won(x.fee) }),
      el('td', { text: x.hold ? `${x.hold}개월` : '' }),
      el('td', { class: x.monthlyFull >= S.prefs.threshold ? 'pos' : 'neg', text: signed(x.monthlyFull) }),
      el('td', { class: m === null ? '' : m >= S.prefs.threshold ? 'pos' : 'neg', text: m === null ? '계산 불가' : signed(m) }),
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
  $('evMeta').textContent = [`기간 ${r.startDate} ~ ${r.endDate ?? '?'}`, r.codes.length ? `코드 ${r.codes.join(', ')}` : null, `요금제 ${r.plans.length} · 혜택 ${r.benefits.length}`, `쌀먹 ${fmtTime(r.source?.fetchedAt)} 받음`].filter(Boolean).join(' · ');
  const ob = officialBadge(r, fmtTime);
  $('evSources').replaceChildren(
    el('span', { class: 'badge', text: `${r.source?.kind === 'paste' ? '붙여넣기' : '쌀먹'} ${fmtTime(r.source?.fetchedAt)} 받음` }),
    el('span', { class: `badge ${ob.cls}`, text: ob.text }),
  );
  const links = [el('a', { href: r.source.url, target: '_blank', rel: 'noopener noreferrer', text: '쌀먹 원문' })];
  for (const o of r.official || []) if (/^https:\/\//.test(o.url)) links.push(el('a', { href: o.url, target: '_blank', rel: 'noopener noreferrer', text: o.label }));
  if (!(r.official || []).length) links.push(el('span', { class: 'hint', text: '공식 페이지 연결 규칙 없음' }));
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
    $('subFromEventBtn').textContent = ended ? `${confirmed ? '' : '확정하고 '}지난 가입 등록(회선 탭) — 이미 가입한 회선만` : confirmed ? '이 행사로 가입 기록 만들기(회선 탭)' : '확정하고 가입 기록 만들기(회선 탭)';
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
  const srcText = it.otherEdition ? '공식(다른 회차)' : it.source;
  const srcCls = it.otherEdition ? 'warnb' : it.source === '둘 다' ? 'okb' : it.source === '공식' ? '' : 'gray';
  const kids = [el('div', { class: 'r1' }, box, el('span', { class: 'name', text: `${conditionTitle(c)}${it.friendOnly ? ' (친구초대용)' : ''}` }), el('span', { class: `badge src ${srcCls}`, text: srcText }))];
  if (c.type === 'group_threshold') {
    const s = el('select', { 'aria-label': '인원 조건 상태', disabled: confirmed }, ...['미확인', '달성', '미달'].map((v) => el('option', { text: v })));
    s.value = rv?.groupStatus?.[it.key] ?? '미확인';
    s.addEventListener('change', () => { const v = reviewOf(S.key); v.groupStatus[it.key] = s.value; touch(v); });
    kids.push(s);
  }
  const rawLine = (r) => el('div', { class: 'raw' }, el('b', { text: `${r.from}${r.heading ? `·${r.heading}` : ''}` }), r.raw);
  const firstOf = (from) => it.raws.find((r) => r.from === from && r.raw && r.raw !== r.heading);
  const shown = [firstOf('쌀먹'), firstOf('공식')].filter(Boolean);
  kids.push(...shown.map(rawLine));
  const more = it.raws.filter((r) => !shown.includes(r) && r.raw);
  if (more.length) kids.push(el('details', {}, el('summary', { text: `근거 ${more.length}줄 더` }), ...more.map(rawLine)));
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
    : [el('li', { class: 'hint', text: '사용량 발생·마케팅 동의·회선 유지 조건을 쌀먹·공식 글자에서 찾지 못했습니다. 조건이 없다고 단정하지 말고 원문을 확인하세요.' })]));
  $('condMoreBox').hidden = !rest.length;
  $('condMoreSum').textContent = `참고 조건 ${rest.length}개 (기한·코드·유효기간 등)`;
  $('condMore').replaceChildren(...rest.map(condItem));
  // 사용량 기간(일): 저장값 > 쌀먹 > 같은 회차 공식
  const def = usageDaysDefault(items);
  const rv = S.reviews[S.key];
  const saved = rv?.usageDays !== undefined && rv?.usageDays !== '' ? Number(rv.usageDays) : null;
  $('usageBox').hidden = !def.hasUsage && saved === null;
  $('usageDays').value = saved ?? def.days ?? '';
  $('usageFrom').textContent = saved !== null
    ? `직접 입력한 값${def.days && def.days !== saved ? ` (자동: ${def.from} ${def.days}일)` : ''}`
    : def.days ? `${def.from} 글자에서 읽음 — 다르면 수정하세요` : def.hint ? `${def.hint} — 이번 회차 값은 원문에서 확인 후 입력` : '원문에서 기간을 찾지 못했습니다. 알면 입력하세요(사용량 마감일 계산에 씀).';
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
  if (!o || o.status === 'none' || o.status === 'pending') {
    $('offCard').hidden = !o;
    $('offSum').textContent = o?.status === 'none' ? '공식 페이지: 이 통신사는 웹 행사 페이지가 없음(쌀먹·직접 확인)' : '공식 페이지: 다음 수집 때 읽습니다';
    $('offBody').replaceChildren();
    return;
  }
  $('offCard').hidden = false;
  if (o.status !== 'ok') {
    $('offSum').textContent = `공식 페이지: ${o.status === 'read_fail' ? '읽기 실패' : '접속 실패'}`;
    $('offBody').replaceChildren(...[el('p', { class: 'hint warn', text: `${o.lastError || ''} — 쌀먹 내용으로만 보여 줍니다. 원문은 비공개 저장소에 보관됩니다.` }),
      o.page ? el('p', {}, el('a', { href: o.page, target: '_blank', rel: 'noopener noreferrer', text: '공식 페이지 열기' })) : null].filter(Boolean));
    return;
  }
  const sec = (title, list, fn) => (list?.length ? el('div', { class: 'offsec' }, el('h3', { text: title }), el('ul', {}, ...list.map(fn))) : null);
  const ln = (l) => el('li', { text: `${l.raw}${l.heading ? ` (${l.heading})` : ''}` });
  const imgs = o.images?.urls || [];
  $('offSum').textContent = `공식 페이지 내용 — 지급 시기 ${o.payouts?.length ?? 0} · 유효기간 ${o.expiries?.length ?? 0} · 이미지 ${o.images?.found ?? 0}장`;
  $('offBody').replaceChildren(...[
    el('p', { class: 'hint' }, `공식 제목: ${o.title || '-'} · 기간 ${o.start ?? '?'} ~ ${o.end ?? '?'}`),
    o.periodMatch === 'different' ? el('p', { class: 'hint warn', text: '통신사가 같은 행사 주소에 다음 회차 내용을 덮어써서, 공식 페이지는 지금 위 기간의 회차를 보여 줍니다. 이 행사(쌀먹 기간) 당시의 공식 내용은 받아 둔 것이 없어 조건·금액은 참고만 하세요.' }) : null,
    o.periodMatch === 'same' && o.editions > 1 ? el('p', { class: 'hint', text: `이 번호의 공식 회차 ${o.editions}개를 보관 중 — 이 행사 기간에 맞는 회차를 보여 줍니다.` }) : null,
    sec('지급 시기(공식 글자)', o.payouts, ln),
    sec('상품권 유효기간', o.expiries, (e) => el('li', { text: `${e.days}일 — ${e.raw}` })),
    sec('대상 요금제 단서', o.targets, ln),
    sec('종류 단서(섹션별)', o.sectionBrands, (b) => el('li', { text: `${b.heading}: ${b.brands.join(', ')}` })),
    aiCheckSection(o),
    imgs.length ? el('div', { class: 'offsec' }, el('h3', { text: `공식 이미지 ${o.images.found}장${o.images.found > imgs.length ? `(앞 ${imgs.length}장)` : ''} — 금액·종류는 대부분 이미지 안` }),
      el('ul', { class: 'imgs' }, ...imgs.map((u, i) => el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: `이미지 ${i + 1}` }))))) : null,
    el('p', { class: 'hint' }, `읽은 시각 ${fmtTime(o.readAt)} · `, el('a', { href: o.page, target: '_blank', rel: 'noopener noreferrer', text: '공식 페이지 열기' })),
  ].filter(Boolean));
}

/** 서버 AI 판독(공식 원문) ↔ 쌀먹 표 대조. 쌀먹 의존을 줄이기 위한 검증용 — 다르면 '확인 필요'일 뿐 */
function aiCheckSection(o) {
  const ai = o.ai;
  if (!ai) return null;
  if (ai.error) return el('p', { class: 'hint', text: `AI 판독(서버): 실패 ${ai.tries ?? 1}회 — ${ai.error}. 다음 수집 때 다시 시도합니다.` });
  const c = crossCheck(S.record, ai);
  const th = (t) => el('th', { text: t });
  const td = (t, cls = '') => el('td', { text: t ?? '', class: cls });
  const mark = (ok) => (ok === null ? '—' : ok ? '✓' : '≠');
  const v = (n) => (n === null || n === undefined ? '?' : won(n));
  const diffPeriod = o.periodMatch === 'different';
  const head = c ? `자동 판독(서버) — 쌀먹과 요금·사은품 합계 ${c.agree}/${c.total} 일치` : '자동 판독(서버)';
  const body = c ? el('div', { class: 'tablewrap' }, el('table', { class: 'ntab' },
    el('thead', {}, el('tr', {}, th('요금제(쌀먹)'), th('요금 쌀먹 / AI'), th(''), th('사은품 합 쌀먹 / AI'), th(''))),
    el('tbody', {}, ...c.rows.map((r) => el('tr', {},
      td(r.aiPlan && r.aiPlan !== r.plan ? `${r.plan} (AI: ${r.aiPlan})` : r.aiPlan ? r.plan : `${r.plan} (AI에 없음)`),
      td(`${v(r.ssFee)} / ${v(r.aiFee)}`), td(mark(r.feeOk), r.feeOk === false ? 'neg' : ''),
      td(`${v(r.ssGift)} / ${v(r.aiGift)}${r.aiUnknown ? ` (+금액 모름 ${r.aiUnknown})` : ''}`), td(mark(r.giftOk), r.giftOk === false ? 'neg' : '')))))) : null;
  const ben = el('details', {}, el('summary', { text: `AI가 읽은 사은품 ${ai.benefits.length}줄` }), el('ul', {}, ...normalizeRead(ai).benefits.map((b) => el('li', { text: `${COND_LABEL[b.friend ? 'friend' : b.condition] ?? ''}${b.name} · ${mediumLabel(b.medium)} · ${b.perMonth === null ? '?' : won(b.perMonth)}원 × ${b.months ?? '?'}회${b.total !== null ? ` = ${won(b.total)}원` : ''} · ${b.plans === 'all' ? '전체 요금제' : b.plans.join(', ')}${b.when ? ` · ${b.when}` : ''}` }))));
  return el('div', { class: 'offsec' }, el('h3', { text: head }),
    diffPeriod ? el('p', { class: 'hint warn', text: '공식 페이지가 다음 회차로 바뀌어, AI 판독은 위 기간(지금 회차) 내용입니다 — 쌀먹 숫자와 다를 수 있습니다.' }) : null,
    el('p', { class: 'hint', text: `${fmtTime(ai.at)} · ${ai.model} · 공식 글자 ${ai.input?.lines ?? '?'}줄 + 이미지 ${ai.input?.images ?? '?'}조각. 쌀먹 합계는 요금제 자체 쿠폰(PAY쿠폰 등)을 넣기도 해 차이가 날 수 있습니다. 공식 원문이 우선입니다.` }),
    body, c?.onlyAi.length ? el('p', { class: 'hint', text: `AI만 읽은 요금제: ${c.onlyAi.join(', ')}` }) : null, ben,
    ...(ai.warnings ?? []).map((w) => el('p', { class: 'warn', text: `⚠ ${w}` })));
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
  if (r.kindRaw) tags.push(el('span', { class: 'badge gray', text: `쌀먹 종류: ${r.kindRaw}` }));
  if (k && !k.edited && k.source !== '쌀먹 이름') tags.push(el('span', { class: 'badge gray', text: `종류 출처: ${k.source}` }));
  if (r.basis) tags.push(el('span', { class: `badge ${r.basis === '가격 기준' ? 'warnb' : 'gray'}`, text: r.basis }));
  if (r.variable) tags.push(el('span', { class: 'badge warnb', text: '변동 혜택' }));
  const sched = r.schedule?.rounds?.length
    ? `${r.schedule.rounds[0].text}${r.schedule.rounds.length > 1 ? ` ~ ${r.schedule.rounds.at(-1).text} (${r.schedule.rounds.length}회)` : ''}${r.schedule.open ? ' · 종료 미정' : ''}`
    : `지급 ${r.payoutRaw || '?'} · ${r.countRaw || '?'}`;
  const warns = [...r.notes.filter((n) => !/^가격 기준 판정/.test(n)), ...(r.schedule?.warnings ?? []).filter((w) => !/개통일 없음/.test(w)), ...r.warnings];
  return el('li', {},
    el('div', { class: 'r1' }, box, el('span', { class: 'name', text: r.name }), kindBtn, el('span', { class: 'amt', text: amountText(r.amount) })),
    tags.length ? el('div', { class: 'tags' }, tags) : null,
    k?.officialOther?.length ? el('div', { class: 'w', text: `⚠ 공식 글자(관련 섹션)에는: ${k.officialOther.join(', ')} — 확인 후 종류를 수정하세요` }) : null,
    el('div', { class: 'sub', text: sched }),
    ...warns.map((w) => el('div', { class: 'w', text: `⚠ ${w}` })),
    r.basis === '가격 기준' ? el('div', { class: 'sub', text: '가격 기준 판정 — 쌀먹 표시 요금으로 비교, 공식 미확인' }) : null,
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
  $('benSummary').textContent = `적용 ${s['적용']}(가격 기준 ${s['가격기준']}) · 판단 불가 ${s['판단 불가']} · 미적용 ${s['미적용']}`;
  const by = (res) => S.match.rows.filter((r) => r.result === res);
  $('listOk').replaceChildren(...(by('적용').length ? by('적용').map(benefitItem) : [el('li', { class: 'hint', text: '없음' })]));
  $('listUnk').replaceChildren(...(by('판단 불가').length ? by('판단 불가').map(benefitItem) : [el('li', { class: 'hint', text: '없음' })]));
  $('noCount').textContent = `(${by('미적용').length})`;
  $('listNo').replaceChildren(...by('미적용').map(benefitItem));
  $('deadlines').textContent = S.match.deadlines.map((d) => `사용량 기한 ${d.deadline}${d.days ? `(${d.days}일)` : ''}${d.remaining !== null && d.remaining !== undefined ? ` (D-${d.remaining})` : ''}`).join(' · ');
  renderMonths();
}

function renderMonths() {
  const months = buildMonths(S.match?.rows ?? []);
  const row = (m) => el('li', {},
    el('div', { class: 'mh' }, el('span', { text: m.key }), el('span', { text: Object.entries(m.totals).map(([u, v]) => `${won(v)}${u}`).join(' + ') || '—' })),
    el('ul', {}, ...m.entries.map((t) => el('li', { text: t }))));
  // 현금성 혜택이 끝난 뒤의 달(데이터 같은 현물만 남은 달)은 접어 둔다
  const cut = months.lastCash;
  const head = cut ? months.filter((m) => !/^\d{4}-\d{2}$/.test(m.key) || m.key <= cut) : months;
  const tail = cut ? months.filter((m) => /^\d{4}-\d{2}$/.test(m.key) && m.key > cut) : [];
  const items = head.map(row);
  if (tail.length) items.push(el('li', {}, el('details', {}, el('summary', { text: `이후 ${tail.length}개월(${tail[0].key} ~ ${tail.at(-1).key}) — 현물·종료 미정 혜택만` }), el('ul', { class: 'mlist' }, ...tail.map(row)))));
  if (months.some((m) => m.totals['(단위 미상)'])) items.unshift(el('li', { class: 'hint warn', text: "⚠ 단위를 모르는 금액이 있습니다(종류 '기타'). 혜택의 종류 ✎를 눌러 'M마켓 포인트'·'네이버페이' 등으로 고르면 원·P로 나뉘어 더해집니다." }));
  if (!$('act').value) items.unshift(el('li', { class: 'hint', text: '개통일을 넣으면 달력 월로 보여 줍니다. 지금은 M+n(개통월 기준 회차)입니다.' }));
  if (!months.length) items.push(el('li', { class: 'hint', text: '체크한 혜택이 없거나 지급 회차를 만들 수 없습니다.' }));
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
    toast(t && t !== k.suggested ? `종류를 '${t}'(으)로 저장했습니다` : '자동 제안으로 되돌렸습니다');
  };
  const cands = [...new Set([k.suggested, ...(k.candidates || [])])].filter(Boolean).slice(0, 10);
  const body = el('div', {},
    el('p', { class: 'hint', text: `${name} — 자동 제안: ${k.suggested} (${k.edited ? '지금은 직접 수정값' : k.source})` }),
    input,
    el('div', { class: 'kindcands' }, ...cands.map((c) => el('button', { type: 'button', class: 'chip', text: c, onclick: () => { input.value = c; } }))),
    el('p', { class: 'hint', text: '확정한 행사도 종류는 고칠 수 있습니다. 비우면 자동 제안으로 돌아갑니다.' }));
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
  modal('확정 해제', '확정을 풀면 다시 수정할 수 있습니다. 체크 내용은 그대로 남고, 행사 내용은 최신 수집본으로 바뀝니다.', [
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
    toast(`붙여넣기로 열었습니다${parsed.warnings.length ? ` (경고 ${parsed.warnings.length})` : ''}`);
    renderChips();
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
  try { data = JSON.parse(text); } catch { toast('JSON 형식이 아닙니다'); return; }
  if (data?.app !== 'mvno-app' || data.kind !== 'backup' || typeof data.reviews !== 'object') { toast('이 앱의 백업 파일이 아닙니다'); return; }
  const nLines = Array.isArray(data.lines) ? data.lines.length : 0;
  modal('백업 불러오기', el('div', {},
    el('p', { text: `이 파일: 회선 ${nLines}개 · 행사 검토 ${Object.keys(data.reviews).length}건 · 붙여넣기 ${Object.keys(data.pasted || {}).length}건. 지금 폰: 회선 ${linesCount()}개.` }),
    el('p', { class: 'hint', text: "'합치기'는 지금 폰 내용을 그대로 두고, 없는 회선(번호 기준)과 없는 행사 검토만 더합니다. '모두 바꾸기'는 지금 폰 내용을 지우고 파일 내용으로 바꿉니다." })), [
    { label: '취소' },
    { label: '합치기', cls: ' ', fn: async () => {
      for (const [k, v] of Object.entries(data.reviews || {})) S.reviews[k] ??= v;
      for (const [k, v] of Object.entries(data.pasted || {})) S.pasted[k] ??= v;
      for (const [k, v] of Object.entries(data.reads || {})) S.reads[k] ??= v;
      for (const [k, v] of Object.entries(data.picks || {})) S.picks[k] ??= v;
      await savePicks(); await saveReviews(); await savePasted(); await saveReads();
      const m = await mergeLinesFrom(data);
      toast(`합쳤습니다 — 회선 ${m.added.lines}개 · 가입 ${m.added.subs}건 · 혜택 ${m.added.payouts}줄 추가${m.skippedNumbers.length ? ` · 이미 있는 번호 ${m.skippedNumbers.length}개는 건너뜀` : ''}`);
      renderChips(); renderList(); if (S.key) openEvent(S.key);
    } },
    { label: '모두 바꾸기', cls: 'danger', fn: async () => { S.reviews = data.reviews; S.pasted = data.pasted || {}; S.reads = data.reads || {}; S.picks = data.picks || {}; await savePicks(); await saveReviews(); await savePasted(); await saveReads(); await restoreLines(data); toast('불러왔습니다'); renderChips(); renderList(); if (S.key) openEvent(S.key); } },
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
  return el('div', { class: 'row' }, el('label', { class: 'f', for: 'thr', text: '기준 금액' }), inp, el('span', { class: 'unit', text: '원' }));
}
// 글씨 크기(설정): 보통 = 여행 가계부 앱과 같은 크기(기본 16px). 화면 전체가 rem이라 한 번에 바뀜
const TEXT_SIZES = { s: ['작게', '15px'], m: ['보통', '16px'], l: ['크게', '17.5px'], xl: ['아주 크게', '19px'] };
function applyTextSize() { document.documentElement.style.fontSize = (TEXT_SIZES[S.prefs.textSize] ?? TEXT_SIZES.m)[1]; }
function textSizeRow() {
  const box = el('div', { class: 'chips', role: 'group', 'aria-label': '글씨 크기' });
  const draw = () => box.replaceChildren(...Object.entries(TEXT_SIZES).map(([k, [label]]) => el('button', { type: 'button', class: `chip${(S.prefs.textSize ?? 'm') === k ? ' on' : ''}`, text: label, onclick: () => { S.prefs.textSize = k; savePrefs(); applyTextSize(); draw(); } })));
  draw();
  return box;
}
function syncListControls() {
  $('minOnly').checked = S.prefs.minOnly;
  $('npayOnly').checked = S.prefs.npayOnly;
  $('activeOnly').checked = S.prefs.activeOnly;
  $('sortSel').value = S.prefs.sort;
  $('minOnlyText').textContent = `월 평균 ${won(S.prefs.threshold)}원 이상만`;
}
/** 설정 탭(2단): 왼쪽 = 백업, 오른쪽 = 최소 쌀먹 기준·글씨 크기·앱 정보·행사 자료 */
async function renderSettings() {
  const persisted = await Store.persisted();
  const kv = (k, v) => el('div', { class: 'kv' }, el('span', { text: k }), el('b', { text: v }));
  const stamp = todayStr().replace(/-/g, '');
  const file = el('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  file.addEventListener('change', async () => { const f = file.files?.[0]; if (f) { await restoreFrom(await f.text()); file.value = ''; } });
  const autoList = el('div', { class: 'autobk' }, el('h4', { text: '자동 저장본(이 폰 안, 최근 7일)' }), el('p', { class: 'hint', text: '앱을 열 때 하루 1번, 내용이 바뀌었으면 자동으로 남깁니다. 실수로 지우거나 잘못 합쳤을 때 되돌리기용이고, 브라우저 데이터가 지워지면 함께 사라집니다(파일 백업은 따로 해 두세요).' }));
  Store.get('autoBackups').then((list) => {
    const rows = (list ?? []).map((b) => el('div', { class: 'autorow' }, el('span', { text: `${fmtTime(b.at)} · 회선 ${b.lines}개` }), el('button', { type: 'button', class: 'linkbtn', text: '이걸로 되돌리기', onclick: () => restoreFrom(b.json) })));
    autoList.append(...(rows.length ? rows : [el('p', { class: 'hint', text: '아직 없음' })]));
  }).catch(() => {});
  const backedUp = () => { S.prefs.lastBackupAt = new Date().toISOString(); savePrefs(); renderBackupHint(); renderSettings(); };
  $('setL').replaceChildren(
    el('div', { class: 'card setsec' }, el('h3', { text: '백업' }),
      el('p', { class: 'hint', text: '회선·가입·검토 내용은 이 폰에만 있습니다. 브라우저 데이터를 지우면 함께 사라지므로 가끔 백업하세요. 백업 파일에는 번호·개통일 등 개인 자료가 들어 있으니 안전한 곳에 보관하세요.' }),
      kv('마지막 백업', S.prefs.lastBackupAt ? fmtTime(S.prefs.lastBackupAt) : '없음(이 폰)'),
      kv('삭제 방지', persisted === true ? '켜짐' : persisted === false ? '꺼짐 — 브라우저가 자료를 지울 수 있음' : '확인 불가'),
      persisted === true ? null : el('button', { type: 'button', class: 'btn ghost block', text: '삭제 방지 켜기', onclick: async () => { toast((await Store.persist()) ? '삭제 방지가 켜졌습니다' : '브라우저가 허용하지 않았습니다(홈 화면에 설치하면 켜지기 쉬움)'); renderSettings(); } }),
      el('button', { type: 'button', class: 'btn block', text: '백업 파일 저장', onclick: () => { download(`알뜰폰앱백업_클로드_${stamp}.json`, backupJson()); backedUp(); } }),
      canShareFiles() ? el('button', { type: 'button', class: 'btn ghost block', text: '백업 보내기(드라이브·카톡 등)', onclick: () => shareBackup(stamp) }) : null,
      el('button', { type: 'button', class: 'btn ghost block', text: '백업 내용 복사', onclick: async () => { try { await navigator.clipboard.writeText(backupJson()); backedUp(); toast('복사했습니다'); } catch { toast('복사하지 못했습니다'); } } }),
      el('button', { type: 'button', class: 'btn ghost block', text: '백업 불러오기(파일 고르기)', onclick: () => file.click() }), file,
      autoList));
  $('setR').replaceChildren(
    el('div', { class: 'card setsec' }, el('h3', { text: '최소 쌀먹 기준(월)' }), thresholdRow(),
      el('p', { class: 'hint', text: '두 곳에 쓰입니다. ① 행사 탭: 가장 나은 요금제의 월 평균(순이익 ÷ 유지 개월)이 이 금액 이상인 행사만 보기(내가 검토·확정한 행사는 항상 보임). 쌀먹 숫자만 있는 행사는 친구추천을 뺀 값으로 봅니다. ② 회선·현황 탭: 해당 월 이득(혜택 − 요금)이 이 금액 밑으로 떨어지기 전까지 유지 → 이동 시점 계산. 바꾸면 이동 시점도 바뀝니다.' })),
    el('div', { class: 'card setsec' }, el('h3', { text: '글씨 크기' }), textSizeRow()),
    el('div', { class: 'card setsec' }, el('h3', { text: '앱 정보' }),
      el('div', { class: 'row verrow' }, el('span', { text: `버전 ${APP_VERSION}` }),
        el('button', { type: 'button', class: 'btn ghost sm', text: '업데이트 확인', onclick: async () => {
          const r = await checkUpdate();
          toast({ applying: '새 버전을 적용합니다', installing: '새 버전을 받는 중입니다', latest: '최신 버전입니다', offline: '인터넷 연결을 확인하세요', unsupported: '이 화면에서는 확인할 수 없습니다' }[r]);
        } })),
      el('details', { class: 'more' }, el('summary', { text: '자세히' }),
        kv('화면 크기(CSS px)', `${innerWidth} × ${innerHeight}`),
        kv('픽셀 배율', String(devicePixelRatio)),
        kv('화면 배치', WIDE.matches ? '2단(펼친 화면)' : '1단(접은 화면)'),
        kv('저장 방식', { indexeddb: '폰 안(IndexedDB)', localstorage: '폰 안(localStorage)', memory: '임시(창 닫으면 사라짐)' }[Store.mode()]),
        kv('검토·확정 / 붙여넣기', `${Object.keys(S.reviews).length}건 / ${Object.keys(S.pasted).length}건`))),
    el('div', { class: 'card setsec' }, el('h3', { text: '행사 자료' }),
      kv('목록', `${S.index.count ?? S.index.events.length}건 · ${S.indexFrom}`),
      kv('마지막 수집', S.health?.checkedAt ? fmtTime(S.health.checkedAt) : '모름'),
      healthAt('log').length ? el('details', {}, el('summary', { text: `수집 기록 ${healthAt('log').length}건` }), ...healthAt('log').map((m) => healthLine({ ...m, level: 'info' }))) : null,
      el('p', { class: 'hint', text: '행사 자료와 AI 판독 결과는 공개 저장소(hanni-mvno/mvno-app)에서 받습니다. 판독은 수집 서버(GitHub)가 하루 두 번 합니다. 개인 자료는 어디로도 보내지 않습니다.' })));
}

// ── 시작 ──
async function start() {
  registerSW();
  const mode = await Store.init();
  if (mode === 'memory') banner('store', '이 브라우저에서는 저장이 되지 않습니다. 창을 닫으면 검토 내용이 사라집니다.');
  S.reviews = (await Store.get('reviews')) || {};
  S.reads = (await Store.get('reads')) || {};
  S.picks = (await Store.get('picks')) || {};
  S.pasted = (await Store.get('pasted')) || {};
  const savedPrefs = (await Store.get('prefs')) || {};
  S.prefs = {
    minOnly: typeof savedPrefs.minOnly === 'boolean' ? savedPrefs.minOnly : S.prefs.minOnly,
    npayOnly: typeof savedPrefs.npayOnly === 'boolean' ? savedPrefs.npayOnly : S.prefs.npayOnly,
    activeOnly: typeof savedPrefs.activeOnly === 'boolean' ? savedPrefs.activeOnly : S.prefs.activeOnly,
    sort: savedPrefs.sort === 'avg' ? 'avg' : 'date',
    // 예전 기본값 15,000원이 저장돼 있으면 새 기준 10,000원으로 한 번만 바꿈(2027-01-02)
    threshold: savedPrefs.threshold === 15000 && !savedPrefs.thresholdV ? DEFAULT_THRESHOLD : Number.isFinite(savedPrefs.threshold) && savedPrefs.threshold >= 0 ? savedPrefs.threshold : DEFAULT_THRESHOLD,
    thresholdV: 2,
    lastBackupAt: savedPrefs.lastBackupAt,
    textSize: ['s', 'm', 'l', 'xl'].includes(savedPrefs.textSize) ? savedPrefs.textSize : 'm',
    // 처음 보는 혜택 종류를 하니 님이 고른 분류(종류 키 → include·conditional·exclude, 12-19)
    benefitClass: savedPrefs.benefitClass && typeof savedPrefs.benefitClass === 'object' ? savedPrefs.benefitClass : {},
  };
  applyTextSize();
  Store.persist();
  await loadIndex();
  await loadDiscovered();
  await loadHealth();
  renderHealth();
  syncListControls();
  renderChips();
  renderList();
  $('topStatus').textContent = S.indexFrom.startsWith('불러오기 실패') ? '목록 오류' : '';
  setTimeout(() => prefetchRecords().catch(() => {}), 1500);

  $('q').addEventListener('input', () => { S.q = $('q').value; renderList(); });
  $('onlyMine').addEventListener('change', () => { S.onlyMine = $('onlyMine').checked; renderList(); });
  $('minOnly').addEventListener('change', () => { S.prefs.minOnly = $('minOnly').checked; savePrefs(); renderList(); });
  $('activeOnly').addEventListener('change', () => { S.prefs.activeOnly = $('activeOnly').checked; savePrefs(); renderList(); });
  $('npayOnly').addEventListener('change', () => { S.prefs.npayOnly = $('npayOnly').checked; savePrefs(); renderList(); });
  $('sortSel').addEventListener('change', () => { S.prefs.sort = $('sortSel').value === 'avg' ? 'avg' : 'date'; savePrefs(); renderList(); });
  $('plan').addEventListener('change', onPlanOrDate);
  $('act').addEventListener('change', onPlanOrDate);
  $('usageDays').addEventListener('change', onUsageDays);
  $('confirmBtn').addEventListener('click', confirmNow);
  $('unconfirmBtn').addEventListener('click', unconfirm);
  $('pasteBtn').addEventListener('click', pasteImport);
  $('backBtn').addEventListener('click', () => {
    if (S.tab === 'lines') { if (history.state?.line) history.back(); else showLineDetail(false); return; }
    if (history.state?.detail) history.back(); else showDetail(false);
  });
  window.addEventListener('popstate', () => { if (WIDE.matches) return; if (S.tab === 'lines') showLineDetail(false); else showDetail(false); });
  for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => switchTab(b.dataset.tab));
  $('subFromEventBtn').addEventListener('click', subFromEvent);
  $('subFromNewBtn').addEventListener('click', subFromNew);
  await loadLines();
  autoSnapshot().catch(() => {});
  initLines({
    onSwitch: switchTab,
    // 새 회선 등록 직후 '행사에서 고르기' → 행사 탭으로 가서 고르는 중 표시
    onPickEvent: (line) => { S.pickFor = line; switchTab('events'); showDetail(false); renderList(); },
    onSubCreated: () => { if (S.pickFor) { S.pickFor = null; renderList(); } },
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
  $('pickCancel').addEventListener('click', () => { const id = S.pickFor?.id; S.pickFor = null; renderList(); switchTab('lines'); if (id) openLineById(id); });
  $('pickManual').addEventListener('click', () => { const id = S.pickFor?.id; S.pickFor = null; renderList(); switchTab('lines'); if (id) openLineById(id, true); });
  WIDE.addEventListener('change', () => showDetail(Boolean(S.key) && (WIDE.matches || $('panes').classList.contains('show-detail'))));
}
start();
