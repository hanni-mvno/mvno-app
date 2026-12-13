// 통신사 공개 요금제 목록 화면 원문 보관(수집개선안 2번, 12-12).
// 목적: 판독 재료 보강 — SK세븐 이미지 카드에만 있는 월 요금, 헬로·유모바일 요금제 코드 → 이름·요금.
// 1단계: 화면 원문만 하루 1번 비공개 저장소에 보관(해석은 원문을 보고 다음 단계에서 만든다).
// 공개 화면만, robots.txt가 막은 경로는 받지 않음, 사이트마다 한 번에 몇 쪽만.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getOnce, FetchError } from './http.mjs';

// render: 목록이 스크립트로 채워지는 화면(12-13 확인: SK세븐 원문엔 요금제 0개, 목록은 별도 내부 주소로 불러옴).
// 내부 주소를 직접 부르지 않고 헤드리스 브라우저로 화면을 그린 뒤 그려진 HTML을 보관(KT M 요금제 목록과 같은 방식).
export const PLAN_PAGES = [
  { key: 'sk7mobile/usim', url: 'https://www.sk7mobile.com/prod/data/callingPlanList.do?refCode=USIM', render: true },
  { key: 'hellomobile/usim', url: 'https://direct.lghellovision.net/rate/rateViewUsim.do', render: true },
];

/** 헤드리스 브라우저로 화면을 그려 HTML을 돌려줌. playwright 모듈 경로는 PLAYWRIGHT_MODULE(수집 서버에서 설치) */
export async function renderPage(url, { modulePath = process.env.PLAYWRIGHT_MODULE } = {}) {
  if (!modulePath) throw new Error('헤드리스 브라우저(playwright)가 설치되지 않음');
  const pw = await import(pathToFileURL(modulePath).href);
  const chromium = pw.chromium ?? pw.default?.chromium;
  const b = await chromium.launch();
  try {
    const p = await (await b.newContext({ viewport: { width: 1280, height: 2000 }, locale: 'ko-KR' })).newPage();
    await p.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
    await p.waitForTimeout(3000);
    // 아래로 내려 늦게 불러오는 목록까지(최대 6번)
    for (let i = 0; i < 6; i++) { await p.mouse.wheel(0, 4000); await p.waitForTimeout(800); }
    return Buffer.from(await p.content(), 'utf8');
  } finally { await b.close(); }
}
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

export async function runPlanPages({ archiveDir, fetchImpl = globalThis.fetch, now = () => new Date(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), gapMs = 1500, pages = PLAN_PAGES, renderImpl = renderPage }) {
  const statePath = join(archiveDir, 'state', 'plan-pages.json');
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { pages: {} };
  const report = { saved: [], same: [], skipped: [], failed: [] };
  const robots = new Map();
  for (const p of pages) {
    const prev = state.pages[p.key];
    // 그린 화면을 아직 못 받은 render 화면은 20시간을 안 기다림(12-13: 원문만 받아 둔 상태에서 그리기를 추가)
    const needRender = p.render && !/-rendered-/.test(prev?.file ?? '');
    if (!needRender && prev?.triedAt && now().getTime() - Date.parse(prev.triedAt) < RECHECK_MS) { report.skipped.push(`${p.key}(20시간 안)`); continue; }
    const u = new URL(p.url);
    if (!robots.has(u.host)) {
      let txt = '';
      try { txt = (await getOnce(`${u.origin}/robots.txt`, { accept: /^text\/plain|^$/i, fetchImpl })).body.toString('utf8'); } catch { txt = ''; }
      robots.set(u.host, txt);
      await wait(gapMs);
    }
    if (robotsDisallows(robots.get(u.host), u.pathname)) { report.skipped.push(`${p.key}(robots.txt 제외)`); state.pages[p.key] = { ...prev, triedAt: now().toISOString(), lastStatus: 'robots' }; continue; }
    try {
      let body;
      let how = 'raw';
      if (p.render) {
        try { body = await renderImpl(p.url); how = 'rendered'; } catch (e) { report.failed.push(`${p.key} 그리기 실패 → 원문만 — ${String(e?.message ?? e).slice(0, 100)}`); }
      }
      if (!body) body = (await getOnce(p.url, { fetchImpl })).body;
      const r = { body };
      const sha = createHash('sha256').update(r.body).digest('hex');
      if (prev?.sha === sha) report.same.push(p.key);
      else {
        const file = join('snapshots', 'plan-pages', p.key, `${now().toISOString().slice(0, 10)}-${how}-${sha.slice(0, 12)}.html.gz`);
        mkdirSync(dirname(join(archiveDir, file)), { recursive: true });
        writeFileSync(join(archiveDir, file), gzipSync(r.body));
        report.saved.push(`${p.key} (${how === 'rendered' ? '그린 화면 ' : ''}${Math.round(r.body.length / 1024)}KB)`);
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
