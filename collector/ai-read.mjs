// 서버 판독(F-3 서버판): 수집 때 보관한 공식 행사 글자·이미지를 Gemini로 읽어 공식 기록(archive/official)의 회차에 붙인다.
// - 키: 환경 변수 GEMINI_API_KEY(비공개 보관소 Actions 비밀값). 코드·저장소·결과에 키를 남기지 않음.
// - 보내는 것: 공개 행사 글자·이미지뿐. 회선·명의 등 개인정보 없음.
// - 1차 정확도 시험(12-05) 결과: 3.8 Flash + "글자 전부 + 잘라 낸 이미지"만 핵심 숫자를 맞춤 → 그 방식 고정.
// - 행사당 한 번만 읽음: 판독 질문 판(READ_VERSION)·모델·입력(글자+이미지 해시)이 같으면 다시 읽지 않음.
// - 결과는 언제나 'AI 판독(확인 전)'. 사람이 확정한 값(나중 단계: 확정본 전파)이 있으면 그쪽이 우선.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generate } from '../js/ai.mjs';
import { acceptEmpty, noneRead } from './settle.mjs';
import { buildReadPrompt, parseReadResponse, readIncomplete, READ_VERSION, LOW_VALUE, isEmptyAnswer } from '../lib/interpret/reading.mjs';
import { freeRead, FREE_MODEL, parseSk7PlanList, parseHelloPlanList, feeConditionIssues } from '../lib/interpret/free-read.mjs';
import { readHello, fillCommon } from '../lib/interpret/hello-read.mjs';
import { readKtm } from '../lib/interpret/ktm-read.mjs';
import { gunzipSync } from 'node:zlib';

export const AI_MODEL = 'gemini-3.8-flash';
export const AI_MAX_PER_RUN = 15; // 한 번 실행에 Gemini에 보내는 '요청' 수(다시 보낸 것도 셈, 01-02). 무료 하루 약 20건: 저녁 수집(17시 초기화 뒤)이 15건, 아침 수집이 남은 몫
export const AI_MAX_TRIES = 3;
/**
 * 구글 서버 바쁨(503)·시간 초과·연결 실패는 행사 탓이 아니므로 더 여러 번(요청 6번) 시도한다.
 * 전에는 실패 1번 = 요청 2번(바로 다시)이라 3번이면 6번이었음 — 01-02부터 바로 다시 보내지 않으므로 요청 수를 맞춤.
 */
export const AI_MAX_BUSY_TRIES = 6;
const isBusyError = (e) => e?.status === 503 || e?.kind === 'timeout' || e?.kind === 'network';
const isBusyRecord = (ai) => ai?.errorKind === 'timeout' || ai?.errorKind === 'network' || /서버 바쁨\(503\)/.test(ai?.error ?? '');
/** 같은 입력으로 이만큼 실패하면 더 읽지 않음 */
export const triesExhausted = (ai) => (ai?.tries ?? 0) >= (isBusyRecord(ai) ? AI_MAX_BUSY_TRIES : AI_MAX_TRIES);
const MIN_BYTES = 15000;
const RAW_FALLBACK = 6;
const HERE = dirname(fileURLToPath(import.meta.url));
export { LOW_VALUE };
// 쌀먹·우선 통신사(하니 님 12-05: KT M·헬로·유모바일 중심, 가끔 스카이라이프·세븐)
const PRIORITY = ['ktmmobile', 'hellomobile', 'umobile', 'sk7mobile', 'skylife', 'wooriwon'];
export const CARRIER_NAMES = { hellomobile: '헬로모바일', ktmmobile: 'KT M모바일', umobile: 'U+유모바일', sk7mobile: 'SK 7모바일', wooriwon: '우리WON모바일', skylife: '스카이라이프' };

/** 판독에 보내는 글자: 공식 페이지 글자 전부(줄 정리) */
export function allLines(extracted) {
  return (extracted?.sections ?? []).flatMap((s) => s.lines ?? []).map((l) => String(l).replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1);
}
/** 판독에 쓸 이미지(보관된 파일, 작은 아이콘 제외) */
export function usableImages(archiveDir, ed) {
  return (ed?.images ?? []).filter((i) => i.file && i.sha && (i.bytes ?? 0) >= MIN_BYTES && existsSync(join(archiveDir, i.file)));
}
export function inputHash(lines, imgs) {
  return createHash('sha256').update(JSON.stringify({ lines, imgs: imgs.map((i) => i.sha) })).digest('hex').slice(0, 16);
}

/** 읽을 게 없는 회차: 이미지 0장 + 글자가 '바깥 페이지로 안내' 몇 줄뿐 — Gemini 한도만 씀 */
export const nothingToRead = (lines, imgs) => !imgs.length && lines.length <= 3 && lines.some((l) => /바깥 페이지로 안내/.test(l));

/**
 * 판독 질문을 고친 뒤 '이 행사만' 다시 읽기(12-20). 판(READ_VERSION)을 올리면 모든 행사를 다시 읽어 한도를 넘기므로 골라서.
 * 키: 통신사/번호 → 날짜. 최신 회차의 Gemini 판독이 이 날짜보다 앞이면 한 번 더 읽음. 실패해도 기존 판독은 지움 없이 두고 AI_MAX_TRIES번까지.
 *  - umobile/12738: 이어지는 지급(첫 3개월 3만원 → 이후 2만원)·이벤트코드 묶음 대상(질문 9·10번)
 *  - hellomobile/7711: '기본 가입혜택 10만원 상당' 종류(12번) / hellomobile/6691: 현대홈쇼핑 전용 요금제·일시증정(10·11번)
 */
export const REREAD = { 'umobile/12738': '2026-12-20', 'hellomobile/7711': '2026-12-20', 'hellomobile/6691': '2026-12-20' };
const wantsReread = (key, ai) => Boolean(REREAD[key] && ai?.read && ai.model !== FREE_MODEL && String(ai.at ?? '') < REREAD[key] && (ai.rereadTries ?? 0) < AI_MAX_TRIES);

/**
 * 판독할 회차 고르기: 각 공식 기록의 최신 회차 중 끝나지 않았고, 같은 판·모델·입력으로 아직 못 읽은 것.
 * 순서(01-02 하니 님): 사은품 무관해 보이는 제목은 맨 뒤 → 빨리 끝나는 행사 → 지난번에 실패한 것은 뒤로 → 통신사(KT M·헬로·유모바일·SK7…) → 새로 발견된 행사.
 */
export function pickAiTargets(archiveDir, { today, model = AI_MODEL, priorityKeys = new Set() }) {
  const dir = join(archiveDir, 'official');
  if (!existsSync(dir)) return [];
  const out = [];
  for (const slug of readdirSync(dir)) {
    if (!existsSync(join(dir, slug)) || slug.startsWith('.')) continue;
    let files = [];
    try { files = readdirSync(join(dir, slug)).filter((f) => f.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      const path = join(dir, slug, f);
      let d;
      try { d = JSON.parse(readFileSync(path, 'utf8')); } catch { continue; }
      const edKey = d.latest;
      const ed = d.editions?.[edKey];
      if (!ed?.extracted) continue;
      const ex = ed.extracted;
      if (ex.end && ex.end < today) continue;
      const lines = allLines(ex);
      const imgs = usableImages(archiveDir, ed);
      if (!lines.length && !imgs.length) continue;
      if (nothingToRead(lines, imgs)) continue; // 바깥 페이지 안내뿐(예: 헬로 926 친구추천 — 12-13 Gemini가 2번 '요금제·사은품 없음')
      const hash = inputHash(lines, imgs);
      const ai = ed.ai;
      const same = ai && ai.version === READ_VERSION && (ai.model === model || ai.model === FREE_MODEL) && ai.inputHash === hash;
      const extId = f.replace(/\.json$/, '');
      const reread = wantsReread(`${slug}/${extId}`, ai);
      if (same && !reread && (ai.read || triesExhausted(ai))) continue;
      out.push({ slug, extId, edKey, path, hash, start: ex.start ?? '', end: ex.end ?? '9999-12-31', key: `${slug}/${extId}`, retry: Boolean(same && ai.error), reread, low: LOW_VALUE.test(ex.title ?? '') });
    }
  }
  // 무료 하루 한도(약 20건)가 빠듯해 순서가 중요: 사은품과 무관해 보이는 행사는 맨 뒤, 나머지는 빨리 끝나는 행사부터.
  // 전에는 통신사 순서가 먼저라 1월 6일에 끝나는 유모바일이 15일에 끝나는 KT M 뒤에서 기다렸음(01-02)
  // 다시 읽기 목록(REREAD)은 화면 숫자를 바로잡는 몇 건이라 맨 앞(12-20: KT M 새 행사가 한도를 먼저 쓰지 않게)
  const group = (t) => (t.reread ? 0 : t.low ? 2 : 1);
  const pri = (t) => (PRIORITY.indexOf(t.slug) >= 0 ? PRIORITY.indexOf(t.slug) : 50) * 10 + (priorityKeys.has(t.key) ? 0 : 1);
  return out.sort((a, b) => group(a) - group(b) || a.end.localeCompare(b.end) || (a.retry - b.retry) || pri(a) - pri(b) || b.start.localeCompare(a.start));
}

/** 이미지 자르기(Python Pillow). 안 되면 원본 앞 6장 그대로 */
export function prepareImages(archiveDir, imgs, { python = process.env.PYTHON ?? 'python3' } = {}) {
  const files = imgs.map((i) => join(archiveDir, i.file));
  const tmp = mkdtempSync(join(tmpdir(), 'airead-'));
  try {
    const r = spawnSync(python, [join(HERE, 'slice-images.py'), tmp, ...files], { encoding: 'utf8', timeout: 120000 });
    if (r.status === 0) {
      const made = JSON.parse(r.stdout.trim().split('\n').at(-1) || '[]');
      if (made.length || !files.length) return { mode: 'sliced', parts: made.map((p) => ({ mime: 'image/jpeg', data: readFileSync(p) })), cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
    }
  } catch { /* 아래 원본으로 */ }
  rmSync(tmp, { recursive: true, force: true });
  return { mode: 'raw', parts: files.slice(0, RAW_FALLBACK).map((p) => ({ mime: /\.png$/i.test(p) ? 'image/png' : 'image/jpeg', data: readFileSync(p) })), cleanup: () => {} };
}

/**
 * 수집기가 보관한 SK세븐 요금제 목록(state/plan-pages.json의 가장 최근 그린 화면) → { sha, date, map } 또는 null
 * 12-18 보강: 그린 화면 해석(괄호 있는 이름만)이 놓치는 이름('번개 유심 15GB+'·'5G 태블릿 10GB' 등 6개)은
 *  수집기 요금제 표(state/plans/sk7mobile.json, 같은 화면 파일일 때만)에서, 휴대폰 요금제 표(sk7mobile-phone.json)는
 *  '~부터' 요금(feeFrom)이 아닌 것만 더함. 겹치는 이름은 그린 화면 해석이 먼저(12-17 화면 117개 요금 차이 0).
 */
export function loadSk7PlanList(archiveDir) {
  try {
    const st = JSON.parse(readFileSync(join(archiveDir, 'state', 'plan-pages.json'), 'utf8'));
    const pg = st.pages?.['sk7mobile/usim'];
    if (!pg?.file || !/rendered/.test(pg.file)) return null; // 원문(스크립트로 채우는 빈 목록)은 못 씀
    const map = parseSk7PlanList(gunzipSync(readFileSync(join(archiveDir, pg.file))).toString('utf8'));
    const shas = [pg.sha];
    const addTable = (name, page, keep) => {
      try {
        const t = JSON.parse(readFileSync(join(archiveDir, 'state', 'plans', `${name}.json`), 'utf8'));
        if (!page?.file || t.file !== page.file) return; // 표가 지금 화면과 다르면 안 씀
        let k = 0;
        for (const p of t.plans ?? []) if (p?.name && Number.isFinite(p.fee) && keep(p) && !map.has(p.name)) { map.set(p.name, { fee: p.fee, list: null, table: name }); k++; }
        shas.push(`${name}:${page.sha}:${k}`);
      } catch { /* 표 없으면 그린 화면만 */ }
    };
    addTable('sk7mobile', pg, () => true);
    addTable('sk7mobile-phone', st.pages?.['sk7mobile/phone'], (p) => p.feeFrom === false);
    return map.size ? { sha: shas.length > 1 ? shas.join('|') : pg.sha, date: pg.file.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? null, map } : null;
  } catch { return null; }
}

/**
 * 판독 요금제 이름 → SK세븐 요금제 목록 항목(12-18). 이름이 똑같을 때가 기본.
 *  - 페이지 글의 끝 쉼표·마침표만 뗀 이름이 똑같을 때('폰케어팩 (10GB+/통화맘껏),' — 원문이 ',,')
 *  - 줄인 이름 '7 PICK (100GB+)'은 목록에 '7 PICK (100GB+/…)'가 딱 하나일 때만(둘 이상이면 안 씀)
 * 돌려줌: { plan, how: 'exact'|'trim'|'short', listName } 또는 null
 */
export function findSk7Plan(map, name) {
  if (!map || !name) return null;
  if (map.has(name)) return { plan: map.get(name), how: 'exact', listName: name };
  const t = name.replace(/[,.\s]+$/, '');
  if (t !== name && map.has(t)) return { plan: map.get(t), how: 'trim', listName: t };
  const m = t.match(/^(.+\(\d+(?:\.\d+)?GB\+?)\)$/);
  if (m) {
    const hits = [...map.keys()].filter((k) => k.startsWith(`${m[1]}/`));
    if (hits.length === 1) return { plan: map.get(hits[0]), how: 'short', listName: hits[0] };
  }
  return null;
}

/** 무료 판독의 빈 요금을 SK세븐 요금제 목록 요금으로(이름이 똑같을 때 + findSk7Plan의 두 경우). 채운 개수 */
export function fillFromPlanList(read, planList) {
  let n = 0;
  for (const p of read.plans) {
    if (p.fee != null) continue;
    const h = findSk7Plan(planList.map, p.name);
    if (!h) continue;
    p.fee = h.plan.fee;
    p.feeNote = h.how === 'exact' ? `SK세븐 요금제 목록(${planList.date})` : `SK세븐 요금제 목록(${planList.date}) '${h.listName}'${h.how === 'short' ? ' — 행사 글이 이름을 줄여 씀' : ''}`;
    n++;
  }
  read.notes = read.notes.filter((x) => !/^월 요금 \d+개는 SK세븐 요금제 목록/.test(x));
  const tot = read.plans.filter((p) => /^SK세븐 요금제 목록/.test(p.feeNote ?? '')).length;
  if (tot) read.notes.push(`월 요금 ${tot}개는 SK세븐 요금제 목록 화면(${planList.date})에서 — 행사 글자·이미지에는 없음`);
  return n;
}

/** 수집기가 보관한 헬로 요금제 목록(그린 화면) → { sha, date, map } 또는 null */
export function loadHelloPlanList(archiveDir) {
  try {
    const st = JSON.parse(readFileSync(join(archiveDir, 'state', 'plan-pages.json'), 'utf8'));
    const pg = st.pages?.['hellomobile/usim'];
    if (!pg?.file || !/rendered/.test(pg.file)) return null;
    const map = parseHelloPlanList(gunzipSync(readFileSync(join(archiveDir, pg.file))).toString('utf8'));
    return map.size ? { sha: pg.sha, date: pg.file.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? null, map } : null;
  } catch { return null; }
}

/** 헬로 목록 대조 판(바뀌면 같은 목록·같은 판독도 다시 봄). 2 = 프로모션 코드 혜택 대조 추가(12-14) */
const HELLO_CHECK = 2;
const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
/** 판독 혜택 중 '프로모션 코드(셀프개통) 입력' 사은품: 친구추천·조건부 아님, 이름·안내·지급 글에 프로모션 코드/셀프개통 */
const isPromoBenefit = (b) => !b.friend && (b.condition ?? 'none') === 'none' && /프로모션 ?코드|셀프개통/.test(`${b.name ?? ''} ${b.note ?? ''} ${b.when ?? ''}`);

/**
 * 헬로 Gemini 판독을 헬로 요금제 목록과 대조(12-14~, 한도 안 씀): 이름이 똑같은 요금제만
 *  - 판독 요금이 비어 있으면 목록 요금으로 채움(feeNote '헬로 요금제 목록(날짜)')
 *  - 판독 요금과 목록 요금이 다르면 덮어쓰지 않고 경고(이미지 오독일 수도, 행사가·기간 차이일 수도 — 12-13 6691 35,720 vs 목록 35,730)
 *  - 판독에 프로모션 코드 혜택이 있는 행사면, 요금제마다 목록의 '프로모션 코드 … 입력 혜택 N원'과 판독이 이 요금제에 준 프로모션 코드 금액을 대조해
 *    다르면 경고(덮어쓰지 않음). 12-14 확인: 586 현대홈쇼핑 유심 1GB(11,700)·6691 쿠폰팩 유심 1GB(9,900)에 판독이 '15,900원 이상' 12만원을 줌(대상 'all'),
 *    2193 5G 스탠다드 150GB·중간요금제 95GB는 목록 18만원 vs 판독 12만원.
 * 목록이 바뀌었거나 판독이 새로 됐을 때만 다시 봄(ai.helloList = 목록 sha + 판독 시각 + 대조 판).
 */
export function runPlanListCheck(archiveDir, { today } = {}) {
  const report = { checked: 0, filled: 0, warned: [], promoWarned: [] };
  const list = loadHelloPlanList(archiveDir);
  const dir = join(archiveDir, 'official', 'hellomobile');
  if (!list || !existsSync(dir)) return report;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const path = join(dir, f);
    let d;
    try { d = JSON.parse(readFileSync(path, 'utf8')); } catch { continue; }
    const ed = d.editions?.[d.latest];
    const ai = ed?.ai;
    if (!ai?.read || ai.model === FREE_MODEL || (ed.extracted?.end && ed.extracted.end < today)) continue;
    const stamp = `${list.sha}:${ai.at}:${HELLO_CHECK}`;
    if (ai.helloList === stamp) continue;
    report.checked++;
    const note = `헬로 요금제 목록(${list.date})`;
    ai.read.warnings = (ai.read.warnings ?? []).filter((w) => !w.startsWith('헬로 요금제 목록('));
    const id = `hellomobile/${f.replace(/\.json$/, '')}`;
    const promos = (ai.read.benefits ?? []).filter(isPromoBenefit);
    for (const p of ai.read.plans) {
      const m = list.map.get(p.name.replace(/\s+/g, ''));
      if (!m) continue;
      // 전에 목록에서 채운 요금은 새 목록 값으로(목록 해석이 바뀌었을 수 있음)
      if (p.fee == null || String(p.feeNote ?? '').startsWith('헬로 요금제 목록(')) { if (p.fee == null) report.filled++; p.fee = m.fee; p.feeNote = note; }
      else if (p.fee !== m.fee) { ai.read.warnings.push(`${note}에는 '${p.name}' 월 ${won(m.fee)} — 판독 ${won(p.fee)}(이미지 확인 필요)`); report.warned.push(id); }
      if (!promos.length || !m.gifts) continue;
      const lp = m.gifts.filter((g) => /^프로모션 코드/.test(g.text) && g.price).reduce((s, g) => s + g.price, 0);
      const rp = promos.filter((b) => b.plans === 'all' || (Array.isArray(b.plans) && b.plans.includes(p.name))).reduce((s, b) => s + (b.total ?? 0), 0);
      if (lp !== rp) { ai.read.warnings.push(`${note}에는 '${p.name}' 프로모션 코드 혜택 ${lp ? won(lp) : '없음'} — 판독 ${rp ? won(rp) : '없음'}(대상 요금제·금액 확인 필요)`); report.promoWarned.push(id); }
    }
    ai.helloList = stamp;
    writeFileSync(path, JSON.stringify(d, null, 1) + '\n');
  }
  return report;
}

export function planListSummaryText(r) {
  if (!r || !r.checked) return '';
  const w = [...new Set(r.warned)];
  const pw = [...new Set(r.promoWarned ?? [])];
  return `- 헬로 요금제 목록 대조: 판독 ${r.checked}건 확인, 빈 요금 ${r.filled}개 채움${w.length ? `, 요금 다름 경고 ${w.length}건(${w.join(', ')})` : ''}${pw.length ? `, 프로모션 코드 혜택 다름 경고 ${pw.length}건(${pw.join(', ')})` : ''}`;
}

/** 요금 조건 맞추기 판(바뀌면 같은 판독도 다시 봄) */
const FEE_CHECK = 1;
const FEE_PREFIX = '요금 조건 확인:';
/**
 * Gemini 판독마다(모든 통신사) 대상이 전체인 사은품의 'N원 이상/미만' 조건을 판독 요금제 요금과 맞춰 봄 → 벗어난 요금제가 있으면 경고(값은 안 바꿈).
 * 판독이 새로 됐을 때만 다시 봄(ai.feeCheck = 판독 시각 + 판).
 */
export function runFeeConditionCheck(archiveDir, { today } = {}) {
  const report = { checked: 0, warned: [] };
  const base = join(archiveDir, 'official');
  if (!existsSync(base)) return report;
  for (const slug of readdirSync(base)) {
    const dir = join(base, slug);
    let files;
    try { files = readdirSync(dir).filter((x) => x.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      const path = join(dir, f);
      let d;
      try { d = JSON.parse(readFileSync(path, 'utf8')); } catch { continue; }
      const ed = d.editions?.[d.latest];
      const ai = ed?.ai;
      if (!ai?.read || ai.model === FREE_MODEL || (ed.extracted?.end && ed.extracted.end < today)) continue;
      const stamp = `${ai.at}:${FEE_CHECK}`;
      if (ai.feeCheck === stamp) continue;
      report.checked++;
      ai.read.warnings = (ai.read.warnings ?? []).filter((w) => !String(w).startsWith(FEE_PREFIX));
      for (const x of feeConditionIssues(ai.read)) {
        const eg = x.bad.slice(0, 2).map((p) => `${p.name} ${won(p.fee)}`).join(', ');
        ai.read.warnings.push(`${FEE_PREFIX} '${x.benefit}' 안내엔 '${x.cond}'인데 대상이 전체 — 판독 요금제 ${x.of}개 중 ${x.bad.length}개가 조건 밖(${eg}${x.bad.length > 2 ? ' 등' : ''}), 이 요금제들의 현금성 합계 확인 필요`);
        report.warned.push(`${slug}/${f.replace(/\.json$/, '')}`);
      }
      ai.feeCheck = stamp;
      writeFileSync(path, JSON.stringify(d, null, 1) + '\n');
    }
  }
  return report;
}

export function feeCheckSummaryText(r) {
  if (!r || !r.checked) return '';
  const w = [...new Set(r.warned)];
  return `- 판독 요금 조건 맞추기: 판독 ${r.checked}건 확인${w.length ? `, 조건 밖 요금제 경고 ${w.length}건(${w.join(', ')})` : ', 경고 없음'}`;
}

/** 무료 판독기가 '형식을 못 찾음' 말고 '페이지 안에서 숫자가 서로 다름'으로 넘긴 사유만 (경고로 붙일 것) */
export const isInconsistency = (reason) => /(≠|다름|서로 다른|카드에 없음|묶음에 카드|카드는 \d+종)/.test(reason);

/**
 * 무료 판독(12-12~): Gemini를 부르기 전에 공식 글자만으로 읽을 수 있는 행사(KT M·유모바일 HTML형·SK세븐)를 규칙으로 읽는다.
 * - 받아들이면(accept) 회차의 ai 칸에 model=FREE_MODEL로 적음 → pickAiTargets가 같은 입력이면 Gemini를 건너뜀(한도·503과 무관).
 * - 같은 입력의 Gemini 판독이 이미 있으면 무료 판독의 빈 요금만 이름이 똑같은 요금제의 Gemini 요금으로 채움(SK세븐 이미지 카드 요금).
 * - 넘기면(defer) 그대로 Gemini 차례. 사유가 '페이지 안 불일치'면 freeCheck에 남겨 Gemini 판독 경고로 붙임.
 * 키·네트워크 불필요. 정답지 16건: Gemini만 75.8 → 무료 우선 91.7(scripts/hybrid-score.mjs, 12-11).
 */
/** 무료 규칙 판(바뀌면 넘겼던 회차도 한 번 다시 봄). 2 = 유모바일 글자 카드형(12-18), 3 = 이어지는 지급 after(12-19), 4 = 유모바일 상품 카드형(01-02), 5 = SK세븐 조건·한 줄 사은품(01-02) */
const FREE_RULES = 5;
export function runFreeRead(archiveDir, { today, now = () => new Date(), log = () => {} } = {}) {
  const report = { read: [], deferred: 0, filled: 0, flagged: [], listFilled: 0 };
  const dir = join(archiveDir, 'official');
  if (!existsSync(dir)) return report;
  const planList = loadSk7PlanList(archiveDir);
  for (const slug of readdirSync(dir)) {
    if (slug.startsWith('.') || !['ktmmobile', 'umobile', 'sk7mobile'].includes(slug)) continue;
    let files = [];
    try { files = readdirSync(join(dir, slug)).filter((f) => f.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      const path = join(dir, slug, f);
      let d;
      try { d = JSON.parse(readFileSync(path, 'utf8')); } catch { continue; }
      const ed = d.editions?.[d.latest];
      const ex = ed?.extracted;
      if (!ex?.sections || (ex.end && ex.end < today)) continue;
      const hash = inputHash(allLines(ex), usableImages(archiveDir, ed));
      if (ed.ai?.by === 'list' && ed.ai.inputHash === hash) continue; // runListRead가 읽은 것
      if (ed.ai?.model === FREE_MODEL && ed.ai.version === READ_VERSION && ed.ai.inputHash === hash && (ed.ai.rules ?? 2) >= FREE_RULES) {
        // 같은 입력이라도 SK세븐 요금제 목록이 새로 들어왔으면 빈 요금만 채움
        if (slug === 'sk7mobile' && planList && ed.ai.planList !== planList.sha) {
          report.listFilled += fillFromPlanList(ed.ai.read, planList);
          ed.ai.planList = planList.sha;
          writeFileSync(path, JSON.stringify(d, null, 1) + '\n');
        }
        continue;
      }
      if (ed.freeCheck?.inputHash === hash && ed.freeCheck.version === READ_VERSION && (ed.freeCheck.rules ?? 1) === FREE_RULES) continue; // 같은 입력·같은 규칙 판으로 이미 넘김
      const key = `${slug}/${f.replace(/\.json$/, '')}`;
      let r;
      try { r = freeRead(slug, ex); } catch (e) { r = { status: 'defer', reasons: [`무료 판독 오류: ${String(e?.message ?? e).slice(0, 80)}`], warnings: [], read: null }; }
      if (r.status !== 'accept') {
        report.deferred++;
        const reasons = r.reasons.filter(isInconsistency);
        ed.freeCheck = { version: READ_VERSION, rules: FREE_RULES, inputHash: hash, at: now().toISOString(), reasons };
        // 같은 입력의 Gemini 판독이 이미 있으면 그 경고에 바로 붙임
        if (reasons.length && ed.ai?.read && ed.ai.inputHash === hash) {
          for (const w of reasons) { const t = `페이지 안 불일치(무료 판독 확인): ${w}`; if (!ed.ai.read.warnings.includes(t)) ed.ai.read.warnings.push(t); }
        }
        if (reasons.length) report.flagged.push(key);
        writeFileSync(path, JSON.stringify(d, null, 1) + '\n');
        continue;
      }
      const read = { version: READ_VERSION, plans: r.read.plans.map((p) => ({ name: p.name, fee: p.fee ?? null, feeNote: null })), benefits: r.read.benefits.map((b) => ({ ...b, when: b.when ?? null, note: b.note ?? null })), notes: ['무료 규칙 판독: 공식 페이지 글자에서 직접 읽음(Gemini 안 씀)'], warnings: [...r.warnings] };
      const gem = ed.ai?.read && ed.ai.model !== FREE_MODEL ? ed.ai : null;
      // 같은 회차의 Gemini 판독 요금(이미지 카드)을 회차에 남겨 두고(geminiFees), 이름이 똑같은 요금제의 빈 요금만 채움.
      // 입력이 조금 바뀌어도(배너 빼기 등) 같은 회차의 요금제 이름·요금은 그대로라 이어받음(12-13: SK세븐 b43b 요금 6개가 빠졌던 것)
      if (gem) for (const p of gem.read.plans) if (p.fee != null) (ed.geminiFees ??= {})[p.name] = { fee: p.fee, feeNote: p.feeNote ?? null, model: gem.model, at: gem.at };
      const keep = ed.geminiFees ?? {};
      let n = 0;
      for (const p of read.plans) if (p.fee == null && keep[p.name]) { p.fee = keep[p.name].fee; p.feeNote = keep[p.name].feeNote; n++; }
      if (n) { read.notes.push(`월 요금 ${n}개는 같은 회차의 Gemini 판독에서 가져옴(이미지 카드 — 글자에는 없음)`); report.filled += n; }
      if (slug === 'sk7mobile' && planList) report.listFilled += fillFromPlanList(read, planList);
      ed.ai = { version: READ_VERSION, rules: FREE_RULES, inputHash: hash, at: now().toISOString(), model: FREE_MODEL, state: 'free', input: { lines: allLines(ex).length, images: 0, mode: 'free' }, read, sec: 0, ...(gem ? { gemini: { model: gem.model, at: gem.at } } : {}), ...(slug === 'sk7mobile' && planList ? { planList: planList.sha } : {}) };
      delete ed.freeCheck;
      writeFileSync(path, JSON.stringify(d, null, 1) + '\n');
      report.read.push(key);
      log(`무료 판독 ${key}: 요금제 ${read.plans.length} · 사은품 ${read.benefits.length}`);
    }
  }
  return report;
}

/**
 * 헬로·KT M 규칙 판독(2027-01-02, AI 안 씀): 공식 글자와 공식 요금제 목록을 함께 봄.
 *  - 헬로: 혜택은 유의사항 구역, 요금제·요금은 카드 번호 = 요금제 목록 번호. 프로모션 코드·친구추천은 진행 중인 행사끼리 지금 글로 맞춤.
 *  - KT M: 행사 글의 요금제에 공식 요금제 화면(ktmplans.json)의 요금·코드 혜택을 붙임. 못 찾으면 runFreeRead·Gemini 차례.
 * 목록·날짜에 따라 결과가 바뀌므로 매번 다시 계산하고, 달라졌을 때만 적음.
 */
export function runListRead(archiveDir, { today, ktmItems = [], now = () => new Date() } = {}) {
  const report = { read: [], same: 0, deferred: 0 };
  const jobs = [];
  const collect = (slug) => {
    const dir = join(archiveDir, 'official', slug);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
      try {
        const path = join(dir, f);
        const d = JSON.parse(readFileSync(path, 'utf8'));
        const ex = d.editions?.[d.latest]?.extracted;
        return ex?.sections && !(ex.end && ex.end < today) ? [{ slug, id: f.replace(/\.json$/, ''), path, d, ed: d.editions[d.latest], ex }] : [];
      } catch { return []; }
    });
  };
  const list = loadHelloPlanList(archiveDir);
  if (list) {
    const live = collect('hellomobile');
    const byId = new Map(live.map((t) => [t.id, { ex: t.ex, res: readHello(t.ex, { plans: list.map, today }) }]));
    fillCommon(byId, { plans: list.map, today });
    for (const t of live) jobs.push({ ...t, res: byId.get(t.id).res });
  }
  if (ktmItems.length) for (const t of collect('ktmmobile')) jobs.push({ ...t, res: readKtm(t.ex, { items: ktmItems }) });
  for (const { slug, id, path, d, ed, ex, res } of jobs) {
    if (res.status !== 'accept') { report.deferred++; continue; }
    const hash = inputHash(allLines(ex), usableImages(archiveDir, ed));
    const read = { version: READ_VERSION, plans: res.read.plans.map((p) => ({ name: p.name, fee: p.fee ?? null, feeNote: p.feeNote ?? null })), benefits: res.read.benefits.map((b) => ({ ...b, when: b.when ?? null, note: b.note ?? null })), notes: ['규칙 판독: 공식 페이지 글자와 공식 요금제 목록에서 직접 읽음(Gemini 안 씀)'], warnings: [...res.warnings] };
    if (ed.ai?.model === FREE_MODEL && ed.ai.inputHash === hash && JSON.stringify(ed.ai.read) === JSON.stringify(read)) { report.same++; continue; }
    ed.ai = { version: READ_VERSION, rules: FREE_RULES, by: 'list', inputHash: hash, at: now().toISOString(), model: FREE_MODEL, state: 'free', input: { lines: allLines(ex).length, images: 0, mode: 'free' }, read, sec: 0 };
    delete ed.freeCheck;
    writeFileSync(path, JSON.stringify(d, null, 1) + '\n');
    report.read.push(`${slug}/${id}`);
  }
  return report;
}

export function listReadSummaryText(r) {
  if (!r) return '';
  return `- 헬로·KT M 규칙 판독(Gemini 안 씀): 새로 읽음 ${r.read.length}건, 그대로 ${r.same}건, 넘김 ${r.deferred}건`;
}

export function freeSummaryText(r) {
  if (!r) return '';
  return `- 무료 판독(${FREE_MODEL}, Gemini 안 씀): ${r.read.length}건${r.filled ? `(요금 ${r.filled}개는 Gemini 판독에서)` : ''}${r.listFilled ? `, SK세븐 요금제 목록으로 요금 ${r.listFilled}개 채움` : ''}, 넘김 ${r.deferred}${r.flagged.length ? `, 페이지 안 불일치 ${r.flagged.length}건(${r.flagged.join(', ')})` : ''}`;
}

/**
 * 서버 판독 실행. 회차의 `ai` 칸에 결과(또는 오류)를 적는다.
 * max는 이번 실행에서 Gemini에 보낼 요청 수. 구글 서버가 바쁘면(503·시간 초과·연결 실패) 그 행사를 맨 뒤로 보내고 다음 행사를 먼저 읽는다.
 * 다른 행사를 다 읽고 요청이 남으면 한 번 더, 안 남으면 다음 수집에서(01-02: 바로 다시 보내느라 하루 한도의 절반쯤을 실패에 쓰던 문제).
 * @returns {{read: string[], failed: {key, error}[], waiting: number, stopped: string|null, tokens: {in: number, out: number}}}
 */
export async function runAiRead({ archiveDir, key, model = AI_MODEL, max = AI_MAX_PER_RUN, today, priorityKeys, now = () => new Date(), generateImpl = generate, prepare = prepareImages, gapMs = 4000, log = () => {} }) {
  const report = { model, read: [], failed: [], waiting: 0, stopped: null, tokens: { in: 0, out: 0 }, requests: 0 };
  if (!key) { report.stopped = '키 없음(GEMINI_API_KEY)'; return report; }
  const targets = pickAiTargets(archiveDir, { today, model, priorityKeys });
  // 대기 = 이번 실행에서 손대지 못한 건(한 번에 읽는 수를 넘은 것 + 한도·키 문제로 중간에 멈춰 못 읽은 것). 실패는 따로(failed)
  const queue = targets.map((t) => ({ ...t, attempt: 1 }));
  while (queue.length && report.requests < max) {
    const t = queue.shift();
    if (t.attempt === 2 && gapMs) await new Promise((res) => setTimeout(res, 30000)); // 남은 것이 바빴던 행사뿐이면 잠깐 쉬고
    const d = JSON.parse(readFileSync(t.path, 'utf8'));
    const ed = d.editions[t.edKey];
    const ex = ed.extracted;
    const lines = allLines(ex);
    const prep = prepare(archiveDir, usableImages(archiveDir, ed));
    const prompt = buildReadPrompt({ carrier: CARRIER_NAMES[t.slug] ?? t.slug, title: ex.title ?? '', startDate: ex.start, endDate: ex.end, lines });
    const parts = [{ text: prompt }, ...prep.parts.map((p) => ({ inline_data: { mime_type: p.mime, data: p.data.toString('base64') } }))];
    const base = { version: READ_VERSION, inputHash: t.hash, at: now().toISOString(), input: { lines: lines.length, images: prep.parts.length, mode: prep.mode, kb: Math.round(prep.parts.reduce((a, p) => a + p.data.length, 0) / 1024) }, state: 'ai' };
    const t0 = Date.now(); // 걸린 시간(시간 초과 원인 살피기용: 조각 수·용량과 함께 봄)
    try {
      report.requests++;
      const r = await generateImpl({ key, models: [model], parts, maxTokens: 8192, json: true, timeoutMs: 180000 });
      const read = parseReadResponse(r.text);
      // 무료 판독기가 찾은 '페이지 안 불일치'(카드≠유의사항 등)는 Gemini도 알려 주지 않으니 경고로 붙임
      if (ed.freeCheck?.inputHash === t.hash) for (const w of ed.freeCheck.reasons) read.warnings.push(`페이지 안 불일치(무료 판독 확인): ${w}`);
      const u = r.raw?.usageMetadata ?? {};
      report.tokens.in += u.promptTokenCount ?? 0; report.tokens.out += u.candidatesTokenCount ?? 0;
      ed.ai = { ...base, model: r.model ?? model, read, tokens: { in: u.promptTokenCount ?? null, out: u.candidatesTokenCount ?? null }, sec: Math.round((Date.now() - t0) / 1000) };
      report.read.push(t.key);
      report.failed = report.failed.filter((f) => f.key !== t.key); // 처음엔 바빴지만 뒤에서 읽힘
      log(`판독 ${t.key}: 요금제 ${read.plans.length} · 사은품 ${read.benefits.length}`);
    } catch (e) {
      // 한도 초과·키 문제·모델 없음은 이 행사 탓이 아니고 다음 행사도 똑같이 실패 → 기록을 건드리지 않고(시도 횟수에도 안 셈) 이번 실행만 중단
      if (e?.kind === 'quota' || e?.kind === 'key' || e?.kind === 'model' || (e?.kind === 'http' && [401, 403].includes(e?.status))) {
        report.stopped = `${e.kind}: ${String(e?.message ?? e).slice(0, 200)}`;
        break; // finally에서 이미지 정리
      }
      report.failed = report.failed.filter((f) => f.key !== t.key); // 두 번째 시도면 앞의 실패를 이번 것으로 바꿈
      if (isBusyError(e) && t.attempt === 1) queue.push({ ...t, attempt: 2 }); // 바쁘면 맨 뒤로
      if (t.reread && ed.ai?.read) { // 다시 읽기 실패: 기존 판독은 그대로 두고 시도 횟수만(한 실행에 한 번만 셈)
        if (t.attempt === 1) ed.ai.rereadTries = (ed.ai.rereadTries ?? 0) + 1;
        ed.ai.rereadError = String(e?.message ?? e).slice(0, 200);
        report.failed.push({ key: t.key, error: `다시 읽기 실패(기존 판독 유지): ${ed.ai.rereadError}`, sec: Math.round((Date.now() - t0) / 1000) });
      } else {
        const prevTries = ed.ai && ed.ai.inputHash === t.hash && ed.ai.version === READ_VERSION ? (ed.ai.tries ?? 1) : 0;
        if (isEmptyAnswer(e?.message) && acceptEmpty({ title: ex.title, lines, tries: prevTries + 1 })) {
          ed.ai = { ...noneRead({ ...base, model }, '요금제·사은품이 없는 안내 글'), sec: Math.round((Date.now() - t0) / 1000) };
          report.read.push(t.key);
        } else {
          ed.ai = { ...base, model, error: String(e?.message ?? e).slice(0, 200), errorKind: e?.kind ?? null, tries: prevTries + 1, read: null, sec: Math.round((Date.now() - t0) / 1000) };
          report.failed.push({ key: t.key, error: ed.ai.error, sec: ed.ai.sec });
        }
      }
    } finally {
      prep.cleanup();
    }
    writeFileSync(t.path, JSON.stringify(d, null, 1) + '\n');
    if (gapMs) await new Promise((res) => setTimeout(res, gapMs));
  }
  report.waiting = Math.max(0, targets.length - report.read.length - report.failed.length);
  return report;
}

/**
 * 판독 상태 한눈에(수집 상태 경고용). 진행 중 회차만 본다. Gemini를 부르지 않음(키 없어도 됨).
 * - pending: 다음 수집에서 읽을 건(아직 안 읽음 + 실패했지만 시도 횟수가 남은 것) — pickAiTargets와 같은 기준
 * - low: 그중 유심 가입과 무관해 보여 맨 뒤로 미룬 건(pending에는 안 셈)
 * - givenUp: 같은 입력으로 AI_MAX_TRIES번(서버 바쁨은 AI_MAX_BUSY_TRIES번) 실패해 더는 안 읽는 건
 * - incomplete: 판독은 됐는데 요금제 요금도 현금성 금액도 하나도 없는 건(수집기가 금액을 놓쳤을 수 있음, 12-08 유모바일 HTML형).
 *   사은품과 무관해 보이는 제목(LOW_VALUE: 중고폰·가전 등)은 원래 금액이 없을 수 있어 뺀다.
 */
export function aiOverview(archiveDir, { today, model = AI_MODEL }) {
  const waiting = pickAiTargets(archiveDir, { today, model });
  const out = { pending: waiting.filter((t) => !t.low).length, low: waiting.filter((t) => t.low).length, givenUp: [], incomplete: [] };
  const dir = join(archiveDir, 'official');
  if (!existsSync(dir)) return out;
  for (const slug of readdirSync(dir)) {
    if (slug.startsWith('.')) continue;
    let files = [];
    try { files = readdirSync(join(dir, slug)).filter((f) => f.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      let d;
      try { d = JSON.parse(readFileSync(join(dir, slug, f), 'utf8')); } catch { continue; }
      const ed = d.editions?.[d.latest];
      const ex = ed?.extracted;
      if (!ex || (ex.end && ex.end < today) || !ed.ai) continue;
      const key = `${slug}/${f.replace(/\.json$/, '')}`;
      const title = String(ex.title ?? '').slice(0, 40);
      const hash = inputHash(allLines(ex), usableImages(archiveDir, ed));
      const same = ed.ai.version === READ_VERSION && (ed.ai.model === model || ed.ai.model === FREE_MODEL) && ed.ai.inputHash === hash;
      if (same && !ed.ai.read && triesExhausted(ed.ai)) out.givenUp.push({ key, title, error: String(ed.ai.error ?? '').slice(0, 60) });
      if (ed.ai.read && !ed.ai.none && readIncomplete(ed.ai.read) && !LOW_VALUE.test(ex.title ?? '')) out.incomplete.push({ key, title });
    }
  }
  return out;
}

export function aiSummaryText(r) {
  if (!r) return '';
  if (r.stopped && !r.read.length && !r.failed.length) return `- 서버 판독: 건너뜀(${r.stopped})`;
  return `- 서버 판독(${r.model}): ${r.read.length}건 완료${r.failed.length ? `, 실패 ${r.failed.length}(${r.failed.map((f) => `${f.key} — ${String(f.error ?? '').slice(0, 40)}${f.sec != null ? ` ${f.sec}초` : ''}`).join(', ')})` : ''}${r.waiting ? `, 다음 실행 대기 ${r.waiting}` : ''}${r.stopped ? `, 중단: ${r.stopped}` : ''}${r.requests ? ` · 보낸 요청 ${r.requests}` : ''} · 토큰 ${r.tokens.in}+${r.tokens.out}`;
}
