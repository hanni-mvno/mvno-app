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
  // 12-16: 판독 정답 요금제 중 3개(LTE 안심 2GB+, 안심차단 20GB·30GB)가 유심 목록 '전체' 탭에 없음 → 같은 화면에 링크된 휴대폰 요금제 목록도(같은 /prod/data/ 경로, robots 허용)
  { key: 'sk7mobile/phone', url: 'https://www.sk7mobile.com/prod/data/callingPlanList.do?refCode=PHONE', render: true },
  // 헬로: 처음엔 12개만, '요금제 더보기'(#moreBtn)를 눌러야 나머지가 나옴(12-13 확인 — 진행 행사 카드 코드 56개 중 12개만 보임)
  { key: 'hellomobile/usim', url: 'https://direct.lghellovision.net/rate/rateViewUsim.do', render: true, more: '#moreBtn' },
  // 유모바일: 행사 가입 링크의 urlHist2에서 찾은 유심 요금제 목록(12-14). 해석기는 그린 화면을 본 뒤
  { key: 'umobile/usim', url: 'https://www.uplusumobile.com/product/pric/usim/pricList', render: true },
];

/** 헤드리스 브라우저로 화면을 그려 HTML을 돌려줌. playwright 모듈 경로는 PLAYWRIGHT_MODULE(수집 서버에서 설치) */
export async function renderPage(url, { modulePath = process.env.PLAYWRIGHT_MODULE, more = null } = {}) {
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
    // '더보기' 단추가 있으면 사람이 누르듯 눌러 나머지 목록까지(최대 30번, 단추가 안 보이면 멈춤)
    if (more) {
      for (let i = 0; i < 30; i++) {
        const btn = p.locator(more).first();
        if (!(await btn.isVisible().catch(() => false))) break;
        await btn.click({ timeout: 10000 }).catch(() => {});
        await p.waitForTimeout(1500);
      }
    }
    return Buffer.from(await p.content(), 'utf8');
  } finally { await b.close(); }
}
const RECHECK_MS = 20 * 60 * 60 * 1000;

/** 요금제 표 파일: 유심 목록은 state/plans/<통신사>.json(판독 쪽이 이미 씀), 그 밖의 목록은 <통신사>-<종류>.json으로 따로(덮어쓰지 않게) */
export function planTablePath(key) {
  const [carrier, kind] = key.split('/');
  return join('state', 'plans', `${carrier}${kind && kind !== 'usim' ? `-${kind}` : ''}.json`);
}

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
  const report = { saved: [], same: [], skipped: [], failed: [], parsed: [] };
  const robots = new Map();
  for (const p of pages) {
    const prev = state.pages[p.key];
    // 그린 화면을 아직 못 받은 render 화면은 20시간을 안 기다림(12-13: 원문만 받아 둔 상태에서 그리기를 추가)
    const needRender = (p.render && !/-rendered-/.test(prev?.file ?? '')) || (PARSERS[p.key] && !existsSync(join(archiveDir, planTablePath(p.key))));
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
        try { body = await renderImpl(p.url, { more: p.more ?? null }); how = 'rendered'; } catch (e) { report.failed.push(`${p.key} 그리기 실패 → 원문만 — ${String(e?.message ?? e).slice(0, 100)}`); }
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
      // 해석해 둘 수 있는 화면은 표로도(판독 재료: 요금제 코드·이름·월 요금·혜택) — state/plans/<통신사>.json
      const parser = PARSERS[p.key];
      if (parser && how === 'rendered') {
        const plans = parser(r.body.toString('utf8'));
        if (plans.length) {
          const out = join(archiveDir, planTablePath(p.key));
          mkdirSync(dirname(out), { recursive: true });
          writeFileSync(out, JSON.stringify({ checkedAt: now().toISOString(), source: p.url, file: state.pages[p.key]?.file ?? null, count: plans.length, plans }, null, 1) + '\n');
          report.parsed.push(`${p.key} ${plans.length}개`);
        } else report.failed.push(`${p.key} 해석 0개 — 화면이 바뀌었을 수 있음`);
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

export const planPagesSummaryText = (r) => `- 요금제 목록 화면 원문(판독 재료): 새로 보관 ${r.saved.length}${r.saved.length ? `(${r.saved.join(', ')})` : ''}${r.parsed?.length ? ` · 표로 정리 ${r.parsed.join(', ')}` : ''} · 그대로 ${r.same.length} · 건너뜀 ${r.skipped.length}${r.failed.length ? ` · 실패 ${r.failed.length}(${r.failed.join(' / ')})` : ''}`;

/**
 * SK세븐 요금제 목록(그린 화면) 해석(12-13). <li class="planTab-item"> 하나 = 요금제 하나.
 * 돌려줌: [{ code, name, fee, data, voice, sms, benefits:[{ kind:'가입 혜택'|'추가 혜택', title, text }] }] (같은 코드는 한 번만)
 */
export function parseSk7PlanList(html) {
  const dec = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  const text = (s) => dec(String(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const out = new Map();
  for (const it of String(html).split(/<li class="planTab-item">/).slice(1)) {
    const code = (it.match(/fnSearchView\('([A-Z0-9]+)'\)/) ?? [])[1];
    const name = text((it.match(/<strong class="planTab-item-title">([\s\S]*?)<\/strong>/) ?? [])[1]);
    const fee = Number(((it.match(/class="planTab-item-price">[\s\S]*?<b>([\d,]+)<\/b>/) ?? [])[1] ?? '').replace(/,/g, '')) || null;
    if (!code || !name) continue;
    const spec = [...((it.match(/class="planTab-item-data">([\s\S]*?)<\/span>\s*<\/span>|class="planTab-item-data">([\s\S]*?)<span class="planTab-item-price"/) ?? [])[0] ?? '').matchAll(/<span>([^<]*)<\/span>/g)].map((m) => text(m[1]));
    const benefits = [];
    for (const row of it.split(/class="planTab-benefit-row"/).slice(1)) {
      const kind = text((row.match(/class="planTab-benefit-tag">([\s\S]*?)<\/span>/) ?? [])[1]);
      for (const p of row.matchAll(/<p>\s*<b>([\s\S]*?)<\/b>([\s\S]*?)<\/p>/g)) benefits.push({ kind, title: text(p[1]), text: text(p[2]) });
    }
    if (!out.has(code)) out.set(code, { code, name, fee, data: spec[0] ?? null, voice: spec[1] ?? null, sms: spec[2] ?? null, benefits });
  }
  // 휴대폰 요금제 목록(refCode=PHONE, 12-16 확인): 묶음(<dl class="acc-item">, 제목 strong.title) 안에 <a class="planItem" onclick="fnSearchView('코드')">,
  // 이름 span.name, 데이터·통화·문자 ul.service li 3개, 요금 '월 9,900원' 또는 '월 9,900원~'(~ = 부터, feeFrom: true)
  for (const grp of String(html).split(/<dl class="acc-item[^"]*">/).slice(1)) {
    const group = text((grp.match(/<strong class="title">([\s\S]*?)<\/strong>/) ?? [])[1]) || null;
    for (const it of grp.split(/<a [^>]*class="planItem\b/).slice(1)) {
      const code = (it.match(/fnSearchView\('([A-Z0-9]+)'\)/) ?? [])[1];
      const name = text((it.match(/<span class="name">([\s\S]*?)<\/span>/) ?? [])[1]);
      if (!code || !name || out.has(code)) continue;
      const spec = [...((it.match(/<ul class="service">([\s\S]*?)<\/ul>/) ?? [])[1] ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
      const pm = it.match(/class="data-price[^"]*">[\s\S]*?<strong>\s*월\s*([\d,]+)\s*원\s*(~?)/);
      out.set(code, { code, name, fee: pm ? Number(pm[1].replace(/,/g, '')) : null, feeFrom: pm ? pm[2] === '~' : false, data: spec[0] ?? null, voice: spec[1] ?? null, sms: spec[2] ?? null, group, benefits: [] });
    }
  }
  return [...out.values()];
}

/** 요금제 이름 비교용 정규화: 공백만 지우고 소문자. [셀프]는 지우지 않음 — '[셀프] LTE 유심 (15GB+/100분)' 24,200원과 'LTE 유심 (15GB+/100분)' 25,300원은 다른 요금제(12-13 확인, 8쌍) */
export const planNameKey = (s) => String(s ?? '').replace(/\s+/g, '').replace(/[,，]+$/, '').toLowerCase();

/**
 * 헬로 유심 요금제 목록(그린 화면) 해석(12-13). <div class="info-wrap" data-detail="이름&통화&PDLB…&망" data-ga4-item-price="정가" data-ga4-item-discount="할인가">.
 * 돌려줌: [{ code, name, voice, net, price, fee }] — fee = 할인가(화면의 월 요금), price = 정가. 같은 코드는 한 번만.
 */
export function parseHelloPlanList(html) {
  const dec = (s) => String(s ?? '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const out = new Map();
  for (const m of String(html).matchAll(/<[a-z]+\b[^>]*\sdata-ga4-item-id="PDLB\d+"[^>]*>/g)) {
    const tag = m[0];
    const attr = (n) => dec((tag.match(new RegExp(`\\s${n}="([^"]*)"`)) ?? [])[1] ?? '');
    const code = attr('data-ga4-item-id');
    if (!/^PDLB\d+$/.test(code) || out.has(code)) continue;
    const [name, voice, , net] = attr('data-detail').split('&');
    const num = (v) => (v && /^\d+$/.test(v) ? Number(v) : null);
    out.set(code, { code, name: (name || attr('data-ga4-item-name')).trim(), voice: voice?.trim() || null, net: net?.trim() || null, price: num(attr('data-ga4-item-price')), fee: num(attr('data-ga4-item-discount')) ?? num(attr('data-ga4-item-price')) });
  }
  return [...out.values()];
}

const PARSERS = { 'sk7mobile/usim': parseSk7PlanList, 'sk7mobile/phone': parseSk7PlanList, 'hellomobile/usim': parseHelloPlanList };
