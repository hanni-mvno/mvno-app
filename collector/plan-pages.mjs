// 통신사 공개 요금제 목록 화면 원문 보관(수집개선안 2번, 12-12).
// 목적: 판독 재료 보강 — SK세븐 이미지 카드에만 있는 월 요금, 헬로·유모바일 요금제 코드 → 이름·요금.
// 1단계: 화면 원문만 하루 1번 비공개 저장소에 보관(해석은 원문을 보고 다음 단계에서 만든다).
// 공개 화면만, robots.txt가 막은 경로는 받지 않음, 사이트마다 한 번에 몇 쪽만.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { getOnce, FetchError } from './http.mjs';

export const PLAN_PAGES = [
  { key: 'sk7mobile/usim', url: 'https://www.sk7mobile.com/prod/data/callingPlanList.do?refCode=USIM' },
  { key: 'hellomobile/usim', url: 'https://direct.lghellovision.net/rate/rateViewUsim.do' },
];
const RECHECK_MS = 20 * 60 * 60 * 1000;

/** robots.txt 'User-agent: *' 묶음의 Disallow 접두어에 걸리면 true. robots.txt를 못 받으면 막지 않음(보통 규칙) */
export function robotsDisallows(robotsTxt, path) {
  let star = false;
  let rules = [];
  for (const raw of String(robotsTxt ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'user-agent') star = m[2].trim() === '*';
    else if (star && k === 'disallow' && m[2].trim()) rules.push(m[2].trim());
    else if (star && k === 'allow' && m[2].trim() && path.startsWith(m[2].trim())) rules = rules.filter((r) => !(r.length <= m[2].trim().length && path.startsWith(r)));
  }
  return rules.some((r) => path.startsWith(r.replace(/\*.*$/, '')));
}

export async function runPlanPages({ archiveDir, fetchImpl = globalThis.fetch, now = () => new Date(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), gapMs = 1500, pages = PLAN_PAGES }) {
  const statePath = join(archiveDir, 'state', 'plan-pages.json');
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { pages: {} };
  const report = { saved: [], same: [], skipped: [], failed: [] };
  const robots = new Map();
  for (const p of pages) {
    const prev = state.pages[p.key];
    if (prev?.triedAt && now().getTime() - Date.parse(prev.triedAt) < RECHECK_MS) { report.skipped.push(`${p.key}(20시간 안)`); continue; }
    const u = new URL(p.url);
    if (!robots.has(u.host)) {
      let txt = '';
      try { txt = (await getOnce(`${u.origin}/robots.txt`, { accept: /^text\/plain|^$/i, fetchImpl })).body.toString('utf8'); } catch { txt = ''; }
      robots.set(u.host, txt);
      await wait(gapMs);
    }
    if (robotsDisallows(robots.get(u.host), u.pathname)) { report.skipped.push(`${p.key}(robots.txt 제외)`); state.pages[p.key] = { ...prev, triedAt: now().toISOString(), lastStatus: 'robots' }; continue; }
    try {
      const r = await getOnce(p.url, { fetchImpl });
      const sha = createHash('sha256').update(r.body).digest('hex');
      if (prev?.sha === sha) report.same.push(p.key);
      else {
        const file = join('snapshots', 'plan-pages', p.key, `${now().toISOString().slice(0, 10)}-${sha.slice(0, 12)}.html.gz`);
        mkdirSync(dirname(join(archiveDir, file)), { recursive: true });
        writeFileSync(join(archiveDir, file), gzipSync(r.body));
        report.saved.push(`${p.key} (${Math.round(r.body.length / 1024)}KB)`);
        state.pages[p.key] = { ...prev, sha, file };
      }
      state.pages[p.key] = { ...state.pages[p.key], url: p.url, triedAt: now().toISOString(), lastStatus: 'ok', lastError: null };
    } catch (e) {
      if (!(e instanceof FetchError)) throw e;
      report.failed.push(`${p.key} — ${e.kind}: ${e.message}`.slice(0, 160));
      state.pages[p.key] = { ...prev, url: p.url, triedAt: now().toISOString(), lastStatus: 'fail', lastError: `${e.kind}: ${e.message}`.slice(0, 160) };
    }
    await wait(gapMs);
  }
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 1) + '\n');
  return report;
}

export const planPagesSummaryText = (r) => `- 요금제 목록 화면 원문(판독 재료): 새로 보관 ${r.saved.length}${r.saved.length ? `(${r.saved.join(', ')})` : ''} · 그대로 ${r.same.length} · 건너뜀 ${r.skipped.length}${r.failed.length ? ` · 실패 ${r.failed.length}(${r.failed.join(' / ')})` : ''}`;
