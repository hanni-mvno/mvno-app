// 행사 수집기 (W2). GitHub Actions(비공개 저장소 mvno-archive)에서 실행한다.
//   node app/collector/collect.mjs --app <공개 저장소 폴더> --archive <비공개 저장소 폴더> [--url <쌀먹 행사 주소>] [--max 30] [--gap 3000]
// 흐름: 쌀먹 sitemap → 새로 생겼거나 lastmod가 바뀐 행사만 상세 수집 → 원문은 archive, 기록 JSON은 archive/records
//       → archive/records 전체를 app/data로 동기화 + 목록(index.json) → 공개 데이터 개인정보 검사
// 원칙: 요청 간격 지킴, 재시도 없음, 실패는 기록만(다음 정기 실행에서 20시간 지난 실패만 다시 시도).
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, appendFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { parseEventPage, validateEventUrl, ParseError, PARSER_VERSION } from '../lib/parse-ssalmuk.mjs';
import { parseSitemap } from './sitemap.mjs';
import { buildRecord, buildIndex, officialSummary } from './record.mjs';
import { openPcData } from './pc-data.mjs';
import { runDiscover, discoverSummaryText, enrichDiscovered, addSsalmukLive, dropUnreadSs } from './discover.mjs';
import { analyzeNew, analysisChecks, FLAG_TEXT } from '../lib/analyze/event.mjs';
import { runOfficial, officialResultPath, officialKey, officialSummaryText, kstDate, monthsBefore, OFFICIAL_MAX_PER_RUN } from './official.mjs';
import { knownUnreachable } from '../lib/analyze/status.mjs';
import { runSettle, settleSummaryText } from './settle.mjs';
import { runListRead, listReadSummaryText, runAiRead, aiSummaryText, aiOverview, AI_MAX_PER_RUN, runFreeRead, freeSummaryText, runPlanListCheck, planListSummaryText, runFeeConditionCheck, feeCheckSummaryText } from './ai-read.mjs';
import { runReuse, reuseSummaryText } from './ai-reuse.mjs';
import { runKtmPlans, ktmSummaryText } from './ktm-plans.mjs';
import { runPlanPages, planPagesSummaryText } from './plan-pages.mjs';

/** 앱 목록 보관 기간: 행사 종료 후 7개월(하니 님 결정 12-03). 지나면 공개 data에서 빠짐(비공개 records는 그대로) */
export const LIST_KEEP_MONTHS = 7;
import { getOnce, FetchError } from './http.mjs';
import { scanDir } from './privacy-scan.mjs';

const SITEMAP_URL = 'https://ssalmuk.life/sitemap.xml';
const RETRY_FAILED_AFTER_MS = 20 * 60 * 60 * 1000;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback);
function writeJson(p, value) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(value, null, 1) + '\n');
}
function writeIfChanged(p, text) {
  if (existsSync(p) && readFileSync(p, 'utf8') === text) return false;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return true;
}
const recordPath = (base, r) => join(base, r.slug, r.extId, `${r.startDate}.json`);

function listJson(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, name.name);
    if (name.isDirectory()) out.push(...listJson(abs));
    else if (name.name.endsWith('.json')) out.push(abs);
  }
  return out;
}

/**
 * 파서 버전이 바뀌었을 때(예: ssalmuk-1 → 2): 비공개 저장소에 보관한 쌀먹 원문(HTML)에서 기록을 다시 만든다.
 * 쌀먹에 다시 요청하지 않는다. 원문이 없거나 본문 해시가 다르거나 읽지 못하면 옛 기록을 그대로 둔다(건너뜀 사유를 돌려줌).
 * fetchedAt·lastmod·contentSha는 옛 기록 값을 유지한다(같은 원문이므로).
 */
export function reparseRecords(archiveDir) {
  const out = { redone: [], skipped: [] };
  for (const p of listJson(join(archiveDir, 'records'))) {
    const rec = readJson(p, null);
    if (!rec?.source || rec.source.parserVersion === PARSER_VERSION) continue;
    const dir = join(archiveDir, 'snapshots', 'ssalmuk', rec.slug, rec.extId, rec.startDate);
    const names = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.html.gz')).sort() : [];
    const want = names.find((n) => rec.source.contentSha && n.endsWith(`_${rec.source.contentSha.slice(0, 8)}.html.gz`));
    if (!want) { out.skipped.push(`${rec.key} — 이 기록에 맞는 보관 원문이 없음`); continue; }
    try {
      const parsed = parseEventPage(gunzipSync(readFileSync(join(dir, want))).toString('utf8'), rec.source.url);
      if (sha256(parsed.contentText ?? '') !== rec.source.contentSha) { out.skipped.push(`${rec.key} — 본문 해시가 달라 건너뜀`); continue; }
      writeJson(p, buildRecord(parsed, { fetchedAt: rec.source.fetchedAt, lastmod: rec.source.lastmod, contentSha: rec.source.contentSha }));
      out.redone.push(rec.key);
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      out.skipped.push(`${rec.key} — 읽기 실패: ${e.message}`);
    }
  }
  return out;
}

/** 수집 대상 고르기(순수 함수 — 테스트 대상) */
export function pickTargets(entries, state, { max, nowMs }) {
  const due = entries.filter((e) => {
    const s = state.events[e.key];
    if (!s) return true;
    if (s.error) return nowMs - Date.parse(s.triedAt) >= RETRY_FAILED_AFTER_MS || (e.lastmod && e.lastmod !== s.lastmod);
    return Boolean(e.lastmod && s.lastmod && e.lastmod > s.lastmod);
  });
  due.sort((a, b) => (b.lastmod || '').localeCompare(a.lastmod || '') || b.startDate.localeCompare(a.startDate));
  return due.slice(0, max);
}

export async function runCollect({ appDir, archiveDir, url = null, max = 30, gapMs = 3000, official = true, discover = true, officialMax = OFFICIAL_MAX_PER_RUN, imageGapMs = 1500, fetchImpl, now = () => new Date(), log = console.log, aiKey = null, aiMax = AI_MAX_PER_RUN, aiModel, aiImpl, ktmPlans = true, ktmListImpl, pcDir = null }) {
  const pc = openPcData(pcDir, { now });
  const statePath = join(archiveDir, 'state', 'ssalmuk.json');
  const state = readJson(statePath, { version: 1, events: {}, sitemap: null });
  const report = { sitemap: null, picked: 0, created: [], updated: [], unchanged: [], failed: [], privacy: [], official: null };
  const touchedIds = new Set();
  let entries;

  if (url) {
    const ref = validateEventUrl(url);
    entries = [{ ...ref, lastmod: state.events[ref.key]?.lastmod ?? null }];
    report.sitemap = '수동 실행(주소 1건) — sitemap 생략';
  } else {
    try {
      const got = await getOnce(SITEMAP_URL, { accept: /xml/i, fetchImpl });
      entries = parseSitemap(got.body.toString('utf8'));
      const sh = sha256(got.body);
      if (state.sitemap?.sha !== sh) {
        const at = now().toISOString();
        const file = join(archiveDir, 'snapshots', 'sitemap', `${at.slice(0, 10)}_${sh.slice(0, 8)}.xml.gz`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, gzipSync(got.body, { level: 9 }));
      }
      state.sitemap = { sha: sh, fetchedAt: now().toISOString(), count: entries.length, keys: entries.map((e) => e.key) };
      report.sitemap = `행사 ${entries.length}건`;
    } catch (e) {
      if (!(e instanceof FetchError)) throw e;
      report.sitemap = `실패: ${e.kind} ${e.message}`;
      entries = [];
    }
  }

  const targets = url ? entries : pickTargets(entries, state, { max, nowMs: now().getTime() });
  report.picked = targets.length;
  for (const [i, t] of targets.entries()) {
    if (i) await sleep(gapMs);
    const triedAt = now().toISOString();
    try {
      const got = await getOnce(t.url, { accept: /^(text\/html|application\/xhtml\+xml)/i, fetchImpl });
      const parsed = parseEventPage(got.body.toString('utf8'), t.url);
      const contentSha = sha256(parsed.contentText ?? '');
      const prev = state.events[t.key];
      if (prev?.contentSha !== contentSha) {
        const stamp = triedAt.replace(/[-:.]/g, '');
        const snap = join(archiveDir, 'snapshots', 'ssalmuk', t.slug, t.extId, t.startDate, `${stamp}_${contentSha.slice(0, 8)}.html.gz`);
        mkdirSync(dirname(snap), { recursive: true });
        writeFileSync(snap, gzipSync(got.body, { level: 9 }));
        writeJson(recordPath(join(archiveDir, 'records'), parsed), buildRecord(parsed, { fetchedAt: triedAt, lastmod: t.lastmod, contentSha }));
        (prev?.contentSha ? report.updated : report.created).push(`${t.key} ${parsed.title}`);
        touchedIds.add(officialKey(t.slug, t.extId));
      } else {
        report.unchanged.push(t.key);
      }
      state.events[t.key] = { lastmod: t.lastmod, contentSha, fetchedAt: triedAt, triedAt, warnings: parsed.warnings.length };
    } catch (e) {
      if (!(e instanceof FetchError) && !(e instanceof ParseError)) throw e;
      const prev = state.events[t.key] || {};
      state.events[t.key] = { ...prev, triedAt, error: `${e.kind || 'parse'}: ${e.message}` };
      report.failed.push(`${t.key} — ${e.kind || 'parse'}: ${e.message}`);
    }
  }
  // 성공한 행사의 지난 오류 표시는 지운다
  for (const t of targets) if (state.events[t.key]?.contentSha && !report.failed.some((f) => f.startsWith(t.key))) delete state.events[t.key].error;
  state.lastRunAt = now().toISOString();
  writeJson(statePath, state);

  // 파서 버전이 바뀌었으면 보관 원문으로 기록을 다시 만든다(재수집 아님)
  report.reparsed = reparseRecords(archiveDir);
  const records = listJson(join(archiveDir, 'records')).map((p) => JSON.parse(readFileSync(p, 'utf8')));

  // 새 행사 찾기(F-2): 공식 목록에서 쌀먹에 없는 진행 중 행사. 실패해도 수집은 계속한다
  let discovered = null;
  if (discover && !url) {
    try { discovered = await runDiscover({ archiveDir, records, today: kstDate(now()), fetchImpl, now, gapMs, pc }); } catch (e) { report.discoverError = String(e?.message ?? e).slice(0, 160); }
    report.discover = discovered;
  }

  // 공식 페이지(W4): 이번에 새로 받거나 바뀐 행사 + 아직 안 읽은 행사 + 진행 중 회차(20시간마다)
  if (official) {
    if (url) for (const r of records) if (url.includes(`/${r.slug}/${r.extId}/`)) touchedIds.add(officialKey(r.slug, r.extId));
    // 쌀먹에 없는 새 행사도 공식 원문을 보관한다(마감이 짧은 타임딜 등) — 목록 번호를 기록처럼 대상에 넣음
    const extra = (discovered?.items ?? []).map((e) => ({ slug: e.slug, extId: e.extId, startDate: e.startDate ?? kstDate(now()), endDate: e.endDate }));
    report.official = await runOfficial({ archiveDir, records: [...records, ...extra], forced: touchedIds, max: officialMax, gapMs, imageGapMs, fetchImpl, now, pc, log: () => {} });
  }

  // 통신사 요금제 목록 화면 원문(판독 재료, 비공개 저장소만): 하루 1번. 실패해도 수집은 계속
  // 순서는 수집 → 판독 → 분석 → 화면(01-02 하니 님): 판독이 이 목록으로 빈 요금을 채우므로 판독보다 먼저 받는다(전에는 맨 뒤라 지난번 목록을 썼음)
  if (official && !url) {
    try { report.planPages = await runPlanPages({ archiveDir, fetchImpl, now, gapMs: Math.min(gapMs, 1500) }); } catch (e) { report.planPages = { saved: [], same: [], skipped: [], failed: [String(e?.message ?? e).slice(0, 160)] }; }
  }

  // KT M 요금제 가입 혜택(행사 게시판 밖): 하루 1번, 목록 화면은 헤드리스 브라우저. 실패해도 수집은 계속. 판독이 이 목록을 쓰므로 판독보다 먼저(01-02)
  if (ktmPlans && !url) {
    try { report.ktm = await runKtmPlans({ outPath: join(appDir, 'data', 'ktmplans.json'), fetchImpl, now, gapMs: Math.min(gapMs, 1500), ...(ktmListImpl ? { listImpl: ktmListImpl } : {}) }); } catch (e) { report.ktm = { ok: false, error: String(e?.message ?? e).slice(0, 160) }; }
  }

  // ── 여기부터 판독 ──
  // 헬로·KT M은 공식 요금제 목록과 함께 규칙으로(01-02). 키 불필요
  if (official) {
    try { report.listRead = runListRead(archiveDir, { today: kstDate(now()), now, ktmItems: readJson(join(appDir, 'data', 'ktmplans.json'), null)?.items ?? [] }); } catch (e) { report.listReadError = String(e?.message ?? e).slice(0, 160); }
  }
  // 공통 유의사항만 바뀐 행사는 지난 판독을 이어 쓰고, 혜택 없는 안내 글은 여기서 끝냄(01-02) — Gemini 하루 한도를 아낌
  // 규칙으로 읽히는 곳은 규칙이 먼저라 그 뒤에 둠
  const settle = () => { try { report.settle = runSettle(archiveDir, { today: kstDate(now()), now }); } catch (e) { report.settleError = String(e?.message ?? e).slice(0, 160); } };
  // 무료 판독(12-12~): 글자만으로 읽히는 행사(KT M·유모바일 HTML형·SK세븐)는 규칙으로 먼저 읽어 Gemini를 건너뜀. 키 불필요
  if (official) {
    try { report.free = runFreeRead(archiveDir, { today: kstDate(now()), now }); } catch (e) { report.freeError = String(e?.message ?? e).slice(0, 160); }
    settle();
  }

  // 지난 판독 이어 쓰기(01-02): 기간만 바뀌고 글자·그림이 같은 회차는 Gemini를 다시 부르지 않음. 키 불필요
  if (official) {
    try { report.reuse = runReuse(archiveDir, { today: kstDate(now()), now, ...(aiModel ? { model: aiModel } : {}) }); } catch (e) { report.reuseError = String(e?.message ?? e).slice(0, 160); }
  }

  // 서버 판독: 보관된 공식 글자·이미지를 AI로 읽음(키가 있을 때만, 실행당 상한). 실패해도 수집은 계속
  if (aiKey && aiMax > 0) {
    const priorityKeys = new Set((discovered?.items ?? []).map((e) => `${e.slug}/${e.extId}`));
    try { report.ai = await runAiRead({ archiveDir, key: aiKey, max: aiMax, today: kstDate(now()), priorityKeys, now, ...(aiModel ? { model: aiModel } : {}), ...(aiImpl ? { generateImpl: aiImpl.generate, prepare: aiImpl.prepare, gapMs: 0 } : {}) }); } catch (e) { report.aiError = String(e?.message ?? e).slice(0, 160); }
  }

  // 헬로 판독 요금을 헬로 요금제 목록과 대조(빈 요금 채우기·다르면 경고, 12-14~). 키 불필요
  if (official) {
    try { report.planCheck = runPlanListCheck(archiveDir, { today: kstDate(now()) }); } catch (e) { report.planCheckError = String(e?.message ?? e).slice(0, 160); }
    // 판독 안 '대상 전체'인 사은품의 'N원 이상/미만' 조건을 요금과 맞춰 봄(경고만, 12-15~)
    try { report.feeCheck = runFeeConditionCheck(archiveDir, { today: kstDate(now()) }); } catch (e) { report.feeCheckError = String(e?.message ?? e).slice(0, 160); }
  }

  // 판독 상태(대기·포기·불완전) — 키가 없어도 보관된 결과로 셈
  if (official) {
    try { report.aiState = aiOverview(archiveDir, { today: kstDate(now()), ...(aiModel ? { model: aiModel } : {}) }); } catch (e) { report.aiStateError = String(e?.message ?? e).slice(0, 160); }
  }

  // archive/records(+공식 요지) → app/data 동기화(앱 쪽이 한 번 실패해도 다음 실행에서 맞춰짐)
  const dataDir = join(appDir, 'data');
  const want = new Set();
  const revs = new Map();
  const listCut = monthsBefore(kstDate(now()), LIST_KEEP_MONTHS);
  const kept = records.filter((r) => (r.endDate ?? r.startDate) >= listCut);
  report.listDropped = records.length - kept.length;
  const pubs = kept.map((r) => ({ ...r, officialRead: officialSummary(r, readJson(officialResultPath(archiveDir, r.slug, r.extId), null)) }));
  for (const r of pubs) {
    const p = recordPath(join(dataDir, 'events'), r);
    want.add(p);
    const text = JSON.stringify(r, null, 1) + '\n';
    revs.set(r.key, sha256(text).slice(0, 12));
    writeIfChanged(p, text);
  }
  for (const p of listJson(join(dataDir, 'events'))) if (!want.has(p)) rmSync(p);
  writeIfChanged(join(dataDir, 'index.json'), JSON.stringify(buildIndex(pubs, new Set(state.sitemap?.keys || []), { today: kstDate(now()), revs }), null, 1) + '\n');

  // 새 행사 목록(공개 정보만). 내용이 같으면 파일을 건드리지 않아 불필요한 커밋을 막는다
  if (discovered) {
    const resOf = (slug, extId) => readJson(officialResultPath(archiveDir, slug, extId), null);
    discovered = dropUnreadSs(enrichDiscovered(addSsalmukLive(discovered, records, kstDate(now())), officialSummary, resOf));
    // ③ 분석(12-20): 행사마다 보여 줄 판·진행 상태·월 이득·혜택 분류·점검을 붙임(폰과 같은 계산 코드). 실패해도 수집은 계속
    try {
      const today = kstDate(now());
      discovered = { ...discovered, items: discovered.items.map((it) => ({ ...it, analysis: analyzeNew(it, resOf(it.slug, it.extId), { today }) })) };
      report.analysis = analysisChecks(discovered.items);
    } catch (e) { report.analysisError = String(e?.message ?? e).slice(0, 160); }
    const strip = (d) => JSON.stringify({ items: d.items.map(({ firstSeen, ...x }) => x), sources: d.sources.map(({ at, ...x }) => x) });
    const dp = join(dataDir, 'discovered.json');
    const prev = readJson(dp, null);
    if (!prev || strip(prev) !== strip(discovered)) writeIfChanged(dp, JSON.stringify(discovered, null, 1) + '\n');
  }

  // 수집 상태(앱 상단 경고용): 사이트 개편 등으로 조용히 0건이 되는 것을 알림. 수집 시각은 앱이 '수집 멈춤'을 알아채는 데 씀
  report.health = buildHealth(report, { now: now(), url });
  writeIfChanged(join(dataDir, 'health.json'), JSON.stringify(report.health, null, 1) + '\n');

  report.privacy = existsSync(dataDir) ? scanDir(dataDir) : [];
  log(summaryText(report));
  return report;
}

/** 수집 결과 → 경고 목록. level: warn(확인 필요) / info(참고) */
export function buildHealth(r, { now = new Date(), url = null } = {}) {
  const w = [];
  const add = (level, text) => w.push({ level, text });
  if (!url) {
    if (String(r.sitemap ?? '').startsWith('실패')) add('warn', `쌀먹 목록(sitemap) 받기 실패 — ${r.sitemap}`);
    else if (/^행사 0건/.test(String(r.sitemap ?? ''))) add('warn', '쌀먹 목록이 0건 — 쌀먹 사이트 구조가 바뀌었을 수 있음');
  }
  if (r.picked > 0 && r.failed.length === r.picked) add('warn', `쌀먹 행사 ${r.picked}건을 모두 못 읽음 — 쌀먹 페이지 구조가 바뀌었을 수 있음`);
  for (const s of r.discover?.sources ?? []) {
    if (s.maintenance) add('info', `${s.carrier} 사이트 점검 중 — 지난번 목록을 보여 줌(다음 수집 때 다시)`);
    // 우리WON은 GitHub 서버(외국)에서 열리지 않음(01-02 수집에서 시간 초과) — 매번 같은 일이라 행사 탭에는 띄우지 않고 기록만
    else if (knownUnreachable(s)) add('info', `${s.carrier} 사이트가 수집 서버에서 열리지 않음(${s.error}) — 지난번 목록을 보여 줌`);
    else if (!s.ok) add('warn', `${s.carrier} 공식 목록 확인 실패(${s.error}) — 지난번 목록을 보여 줌`);
    else if (s.warn) add('warn', `${s.carrier} 공식 목록 ${s.warn}`);
  }
  if (r.discoverError) add('warn', `새 행사 찾기 실패: ${r.discoverError}`);
  const o = r.official;
  if (o && o.picked >= 3 && o.ok.length === 0) add('warn', `공식 페이지 ${o.picked}건을 모두 못 읽음(읽기 실패 ${o.readFail.length}·접속 실패 ${o.fetchFail.length})`);
  // 대기 수: 실행 뒤 보관 기록을 다시 세어 '다음 수집에서 읽을 건'(시도 횟수가 남은 실패 포함, 다 쓴 실패 제외). 없으면 실행 보고로 짐작
  const st = r.aiState;
  const pending = st ? st.pending : (r.ai ? r.ai.waiting + r.ai.failed.length : 0);
  if (r.ai?.stopped && /quota/.test(r.ai.stopped)) add('info', `서버 판독: 무료 하루 한도에 걸려 ${r.ai.read.length}건만 읽음 — 다음 수집 때 이어서(판독 대기 ${pending}건)`);
  else if (r.ai?.stopped && !/키 없음/.test(r.ai.stopped)) add('warn', `서버 판독 중단: ${r.ai.stopped}`);
  else if (r.ai && pending > 0) add('info', `서버 판독: 판독 대기 ${pending}건 — 다음 수집 때 이어서`);
  if (st?.low) add('info', `서버 판독: 유심 가입과 무관해 보이는 ${st.low}건은 맨 뒤로 미룸(한도가 남으면 읽음)`);
  if (st?.givenUp.length) add('info', `서버 판독: ${st.givenUp.length}건은 같은 내용으로 여러 번 실패해 더 읽지 않음(공식 페이지가 바뀌면 다시) — ${st.givenUp.map((x) => x.key).join(', ')}`);
  if (st?.incomplete.length) add('warn', `판독 불완전 ${st.incomplete.length}건: 요금제 요금·현금성 금액이 모두 비어 있음 — 수집기가 금액을 놓쳤을 수 있음(공식 페이지 확인) — ${st.incomplete.map((x) => `${x.key} ${x.title}`).join(' / ')}`);
  if (r.aiStateError) add('warn', `판독 상태 집계 오류: ${r.aiStateError}`);
  if (r.aiError) add('warn', `서버 판독 오류: ${r.aiError}`);
  // ③ 분석 점검(12-20): 화면 숫자가 틀어질 수 있는 것은 warn, 사람이 한 번 볼 것은 info
  if (r.analysisError) add('warn', `분석 오류: ${r.analysisError}`);
  const af = r.analysis?.flags ?? {};
  const list = (l) => l.slice(0, 5).map((x) => `${x.key} ${x.title}${x.best ? ` (월 ${x.best.avg.toLocaleString('ko-KR')}원)` : ''}`).join(' / ') + (l.length > 5 ? ` 외 ${l.length - 5}` : '');
  for (const f of ['not-latest', 'huge-avg']) if (af[f]) add('warn', `분석 점검: ${FLAG_TEXT[f]} ${af[f].length}건 — ${list(af[f])}`);
  for (const f of ['short-hold', 'unknown-kind', 'review']) if (af[f]) add(f === 'review' && af[f].some((x) => x.overlap) ? 'warn' : 'info', `분석 점검: ${FLAG_TEXT[f]} ${af[f].length}건 — ${list(af[f])}`);
  if (r.ktm && !r.ktm.ok) add('warn', `KT M 요금제 혜택 받기 실패 — ${r.ktm.error} — 지난 목록을 보여 줌`);
  else if (r.ktm?.warn) add('warn', `KT M 요금제 혜택: ${r.ktm.warn}`);
  return { version: 1, checkedAt: now.toISOString(), warnings: w };
}

export function summaryText(r) {
  const lines = [
    '## 행사 수집 결과', '',
    `- sitemap: ${r.sitemap}`,
    `- 이번에 확인한 행사: ${r.picked}건 · 새로 저장 ${r.created.length} · 내용 바뀜 ${r.updated.length} · 그대로 ${r.unchanged.length} · 실패 ${r.failed.length}`,
  ];
  const sec = (title, list) => (list.length ? ['', `### ${title}`, ...list.map((x) => `- ${x}`)] : []);
  lines.push(...sec('새로 저장', r.created), ...sec('내용 바뀜', r.updated), ...sec('실패', r.failed));
  if (r.reparsed?.redone.length) lines.push(`- 파서 버전이 바뀌어 보관 원문으로 기록을 다시 만든 행사: ${r.reparsed.redone.length}건(쌀먹 재요청 없음)`);
  if (r.reparsed?.skipped.length) lines.push(...sec('다시 만들지 못한 기록(옛 기록 유지)', r.reparsed.skipped));
  if (r.listDropped) lines.push(`- 앱 목록 보관 기간(종료 후 ${LIST_KEEP_MONTHS}개월) 지나 목록에서 뺀 행사: ${r.listDropped}건(비공개 기록은 그대로)`);
  if (r.discover) lines.push(`- ${discoverSummaryText(r.discover)}`);
  if (r.analysis) lines.push(`- ③ 분석: 진행 중 ${r.analysis.live}건 · 기준 충족 ${r.analysis.meets}건${Object.keys(r.analysis.flags).length ? ` · 점검 ${Object.entries(r.analysis.flags).map(([f, l]) => `${FLAG_TEXT[f]} ${l.length}(${l.map((x) => x.key).join(', ')})`).join(' / ')}` : ' · 점검 이상 없음'}`);
  if (r.analysisError) lines.push(`- ③ 분석 오류: ${r.analysisError}`);
  if (r.discoverError) lines.push(`- 새 행사 찾기 실패: ${r.discoverError}`);
  if (r.official) lines.push(officialSummaryText(r.official));
  if (r.settle && settleSummaryText(r.settle)) lines.push(settleSummaryText(r.settle));
  if (r.settleError) lines.push(`- 판독 전 정리 오류: ${r.settleError}`);
  if (r.listRead) lines.push(listReadSummaryText(r.listRead));
  if (r.listReadError) lines.push(`- 헬로·KT M 규칙 판독 오류: ${r.listReadError}`);
  if (r.free) lines.push(freeSummaryText(r.free));
  if (r.freeError) lines.push(`- 무료 판독 오류: ${r.freeError}`);
  if (r.reuseError) lines.push(`- 지난 판독 이어 쓰기 오류: ${r.reuseError}`);
  if (r.reuse && reuseSummaryText(r.reuse)) lines.push(reuseSummaryText(r.reuse));
  if (r.ai) lines.push(aiSummaryText(r.ai));
  if (r.planCheck && planListSummaryText(r.planCheck)) lines.push(planListSummaryText(r.planCheck));
  if (r.planCheckError) lines.push(`- 헬로 요금제 목록 대조 오류: ${r.planCheckError}`);
  if (r.feeCheck && feeCheckSummaryText(r.feeCheck)) lines.push(feeCheckSummaryText(r.feeCheck));
  if (r.feeCheckError) lines.push(`- 판독 요금 조건 맞추기 오류: ${r.feeCheckError}`);
  if (r.aiError) lines.push(`- 서버 판독 오류: ${r.aiError}`);
  if (r.ktm) lines.push(ktmSummaryText(r.ktm));
  if (r.planPages) lines.push(planPagesSummaryText(r.planPages));
  if (r.health?.warnings.length) lines.push('', '### 확인 필요', ...r.health.warnings.map((x) => `- ${x.level === 'warn' ? '⚠️' : 'ℹ️'} ${x.text}`));
  if (r.privacy.length) lines.push('', '### ⚠️ 개인정보 모양 글자 발견 — 공개 저장소에 올리지 않음', ...r.privacy.map((h) => `- ${h.file}:${h.line} ${h.name}`));
  return lines.join('\n');
}

// 명령줄 실행
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { app: { type: 'string' }, archive: { type: 'string' }, url: { type: 'string' }, max: { type: 'string', default: '30' }, gap: { type: 'string', default: '3000' }, 'no-official': { type: 'boolean', default: false }, 'official-max': { type: 'string', default: String(OFFICIAL_MAX_PER_RUN) }, 'ai-max': { type: 'string', default: String(AI_MAX_PER_RUN) } } });
  if (!values.app || !values.archive) { console.error('--app 과 --archive 폴더를 지정하세요.'); process.exit(64); }
  const max = Math.min(Math.max(Number.parseInt(values.max, 10) || 30, 1), 60);
  const gapMs = Math.max(Number.parseInt(values.gap, 10) || 3000, 2000);
  const officialMax = Math.min(Math.max(Number.parseInt(values['official-max'], 10) || 16, 1), 40);
  const aiMax = Math.min(Math.max(Number.parseInt(values['ai-max'], 10) || 0, 0), 20);
  const report = await runCollect({ appDir: values.app, archiveDir: values.archive, url: values.url?.trim() || null, max, gapMs, official: !values['no-official'], officialMax, aiKey: process.env.GEMINI_API_KEY || null, aiMax, aiModel: process.env.AI_MODEL || undefined, pcDir: process.env.PC_DATA_DIR || null });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryText(report) + '\n');
  for (const x of report.health?.warnings ?? []) if (x.level === 'warn') console.log(`::warning::${x.text}`);
  if (report.privacy.length) process.exit(2); // 공개 저장소에 올리는 단계를 막는다
}
