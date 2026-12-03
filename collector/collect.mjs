// 행사 수집기 (W2). GitHub Actions(비공개 저장소 mvno-archive)에서 실행한다.
//   node app/collector/collect.mjs --app <공개 저장소 폴더> --archive <비공개 저장소 폴더> [--url <쌀먹 행사 주소>] [--max 30] [--gap 3000]
// 흐름: 쌀먹 sitemap → 새로 생겼거나 lastmod가 바뀐 행사만 상세 수집 → 원문은 archive, 기록 JSON은 archive/records
//       → archive/records 전체를 app/data로 동기화 + 목록(index.json) → 공개 데이터 개인정보 검사
// 원칙: 요청 간격 지킴, 재시도 없음, 실패는 기록만(다음 정기 실행에서 20시간 지난 실패만 다시 시도).
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, appendFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { parseEventPage, validateEventUrl, ParseError } from '../lib/parse-ssalmuk.mjs';
import { parseSitemap } from './sitemap.mjs';
import { buildRecord, buildIndex, officialSummary } from './record.mjs';
import { runOfficial, officialResultPath, officialKey, officialSummaryText, kstDate, monthsBefore } from './official.mjs';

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

export async function runCollect({ appDir, archiveDir, url = null, max = 30, gapMs = 3000, official = true, officialMax = 16, imageGapMs = 1500, fetchImpl, now = () => new Date(), log = console.log }) {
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

  const records = listJson(join(archiveDir, 'records')).map((p) => JSON.parse(readFileSync(p, 'utf8')));

  // 공식 페이지(W4): 이번에 새로 받거나 바뀐 행사 + 아직 안 읽은 행사 + 진행 중 회차(20시간마다)
  if (official) {
    if (url) for (const r of records) if (url.includes(`/${r.slug}/${r.extId}/`)) touchedIds.add(officialKey(r.slug, r.extId));
    report.official = await runOfficial({ archiveDir, records, forced: touchedIds, max: officialMax, gapMs, imageGapMs, fetchImpl, now, log: () => {} });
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

  report.privacy = existsSync(dataDir) ? scanDir(dataDir) : [];
  log(summaryText(report));
  return report;
}

export function summaryText(r) {
  const lines = [
    '## 행사 수집 결과', '',
    `- sitemap: ${r.sitemap}`,
    `- 이번에 확인한 행사: ${r.picked}건 · 새로 저장 ${r.created.length} · 내용 바뀜 ${r.updated.length} · 그대로 ${r.unchanged.length} · 실패 ${r.failed.length}`,
  ];
  const sec = (title, list) => (list.length ? ['', `### ${title}`, ...list.map((x) => `- ${x}`)] : []);
  lines.push(...sec('새로 저장', r.created), ...sec('내용 바뀜', r.updated), ...sec('실패', r.failed));
  if (r.listDropped) lines.push(`- 앱 목록 보관 기간(종료 후 ${LIST_KEEP_MONTHS}개월) 지나 목록에서 뺀 행사: ${r.listDropped}건(비공개 기록은 그대로)`);
  if (r.official) lines.push(officialSummaryText(r.official));
  if (r.privacy.length) lines.push('', '### ⚠️ 개인정보 모양 글자 발견 — 공개 저장소에 올리지 않음', ...r.privacy.map((h) => `- ${h.file}:${h.line} ${h.name}`));
  return lines.join('\n');
}

// 명령줄 실행
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { app: { type: 'string' }, archive: { type: 'string' }, url: { type: 'string' }, max: { type: 'string', default: '30' }, gap: { type: 'string', default: '3000' }, 'no-official': { type: 'boolean', default: false }, 'official-max': { type: 'string', default: '16' } } });
  if (!values.app || !values.archive) { console.error('--app 과 --archive 폴더를 지정하세요.'); process.exit(64); }
  const max = Math.min(Math.max(Number.parseInt(values.max, 10) || 30, 1), 60);
  const gapMs = Math.max(Number.parseInt(values.gap, 10) || 3000, 2000);
  const officialMax = Math.min(Math.max(Number.parseInt(values['official-max'], 10) || 16, 1), 40);
  const report = await runCollect({ appDir: values.app, archiveDir: values.archive, url: values.url?.trim() || null, max, gapMs, official: !values['no-official'], officialMax });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryText(report) + '\n');
  if (report.privacy.length) process.exit(2); // 공개 저장소에 올리는 단계를 막는다
}
