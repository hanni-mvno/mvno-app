// 수집기 단위 테스트 — 가짜 자료만 사용(실제 쌀먹 페이지 테스트는 비공개 저장소 mvno-archive에서).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSitemap } from '../collector/sitemap.mjs';
import { officialLinks } from '../collector/official-link.mjs';
import { buildRecord, buildIndex } from '../collector/record.mjs';
import { pickTargets, runCollect } from '../collector/collect.mjs';
import { getOnce, FetchError } from '../collector/http.mjs';

const SITEMAP = `<?xml version="1.0"?><urlset>
<url><loc>https://ssalmuk.life/</loc></url>
<url><loc>https://ssalmuk.life/events/ktmmobile/1001/2026-12-01</loc><lastmod>2026-12-02</lastmod></url>
<url><loc>https://ssalmuk.life/events/sk7mobile/abc123/2026-11-20</loc><lastmod>2026-11-25</lastmod></url>
<url><loc>https://ssalmuk.life/events/ktmmobile/1001/2026-12-01</loc><lastmod>2026-12-02</lastmod></url>
<url><loc>https://ssalmuk.life/go/ktmmobile/1001</loc></url>
<url><loc>https://example.com/events/ktmmobile/1/2026-01-01</loc></url>
</urlset>`;

test('sitemap: 행사 주소만, 중복 없이, lastmod 포함', () => {
  const e = parseSitemap(SITEMAP);
  assert.deepEqual(e.map((x) => [x.key, x.lastmod]), [['ktmmobile/1001/2026-12-01', '2026-12-02'], ['sk7mobile/abc123/2026-11-20', '2026-11-25']]);
});

test('공식 링크: 4개 통신사 규칙, 모듈 없는 통신사·이상한 번호는 빈 목록', () => {
  assert.equal(officialLinks('ktmmobile', '1818')[0].url, 'https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=1818');
  assert.equal(officialLinks('sk7mobile', 'a88d').length, 2);
  assert.match(officialLinks('hellomobile', '586')[0].url, /idxOfEvent=586$/);
  assert.match(officialLinks('umobile', '12713')[0].url, /ongoing\/12713$/);
  assert.deepEqual(officialLinks('wooriwon', 'EVT0015005'), []);
  assert.deepEqual(officialLinks('ktmmobile', '1/../x'), []);
});

test('수집 대상: 새 행사, lastmod 바뀐 행사, 20시간 지난 실패만. 최신 lastmod 먼저, 상한 적용', () => {
  const entries = parseSitemap(SITEMAP);
  const nowMs = Date.parse('2026-12-03T10:00:00Z');
  assert.equal(pickTargets(entries, { events: {} }, { max: 30, nowMs }).length, 2);
  assert.equal(pickTargets(entries, { events: {} }, { max: 1, nowMs })[0].key, 'ktmmobile/1001/2026-12-01');
  const same = { events: { 'ktmmobile/1001/2026-12-01': { lastmod: '2026-12-02', contentSha: 'x' }, 'sk7mobile/abc123/2026-11-20': { lastmod: '2026-11-25', contentSha: 'y' } } };
  assert.equal(pickTargets(entries, same, { max: 30, nowMs }).length, 0);
  const changed = { events: { ...same.events, 'sk7mobile/abc123/2026-11-20': { lastmod: '2026-11-21', contentSha: 'y' } } };
  assert.deepEqual(pickTargets(entries, changed, { max: 30, nowMs }).map((x) => x.key), ['sk7mobile/abc123/2026-11-20']);
  const failedRecent = { events: { ...same.events, 'sk7mobile/abc123/2026-11-20': { lastmod: '2026-11-25', error: 'http', triedAt: '2026-12-03T00:00:00Z' } } };
  assert.equal(pickTargets(entries, failedRecent, { max: 30, nowMs }).length, 0);
  const failedOld = { events: { ...same.events, 'sk7mobile/abc123/2026-11-20': { lastmod: '2026-11-25', error: 'http', triedAt: '2026-12-02T00:00:00Z' } } };
  assert.equal(pickTargets(entries, failedOld, { max: 30, nowMs }).length, 1);
});

const PARSED = {
  parserVersion: 'ssalmuk-1', key: 'sk7mobile/abc123/2026-11-20', url: 'https://ssalmuk.life/events/sk7mobile/abc123/2026-11-20',
  slug: 'sk7mobile', extId: 'abc123', carrier: 'SK 7모바일', title: '테스트 행사', statusRaw: '진행', startDate: '2026-11-20', endDate: '2026-11-30',
  codes: [{ code: '테스트코드', source: 'header' }],
  plans: [{ name: '요금제 A', priceRaw: '10,000', holdingRaw: '7개월' }],
  benefits: [{ name: '코드 사은품 (1,500명 이상)', payout: 'M+1', amount: '30,000', count: '6', total: '180,000', targets: ['10,000원 이상'], kind: '상품권' }],
  notices: [
    { heading: '사은품 받으려면', text: '개통 시 마케팅 정보 수집 및 이용 동의' },
    { heading: '사은품 받으려면', text: '개통일 기준 M+2회차 사은품부터 음성 15분 또는 데이터 100MB 이상 사용' },
  ],
  warnings: [], contentText: '본문',
};

test('행사 기록: 원문 칸 값·조건 후보·공식 링크, 본문 전체(contentText)는 넣지 않음', () => {
  const r = buildRecord(PARSED, { fetchedAt: '2026-12-03T00:00:00Z', lastmod: '2026-11-25', contentSha: 'abc' });
  assert.equal(r.schema, 1);
  assert.equal(r.official.length, 2);
  assert.deepEqual(r.codes, ['테스트코드']);
  assert.equal(r.benefits[0].total, '180,000');
  assert.ok(r.conditions.some((c) => c.type === 'usage'));
  assert.ok(r.conditions.some((c) => c.type === 'consent'));
  assert.ok(r.conditions.some((c) => c.type === 'group_threshold' && c.spec.min_people === 1500));
  assert.equal(JSON.stringify(r).includes('contentText'), false);
  const idx = buildIndex([r], new Set([r.key]));
  assert.equal(idx.events[0].path, 'events/sk7mobile/abc123/2026-11-20.json');
  assert.equal(idx.events[0].inSitemap, true);
});

const fakeFetch = (routes) => async (url) => {
  const r = routes[url];
  if (!r) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
  return new Response(r.body, { status: r.status ?? 200, headers: { 'content-type': r.type ?? 'text/html; charset=utf-8' } });
};

test('요청: robots 제외 경로·http·이동은 요청하지 않거나 실패 처리', async () => {
  await assert.rejects(getOnce('https://ssalmuk.life/go/x', { fetchImpl: fakeFetch({}) }), (e) => e instanceof FetchError && e.kind === 'blocked');
  await assert.rejects(getOnce('http://ssalmuk.life/', { fetchImpl: fakeFetch({}) }), (e) => e.kind === 'blocked');
  await assert.rejects(getOnce('https://ssalmuk.life/x', { fetchImpl: fakeFetch({}) }), (e) => e.kind === 'http' && e.status === 404);
  const moved = async () => new Response('', { status: 301, headers: { location: '/' } });
  await assert.rejects(getOnce('https://ssalmuk.life/x', { fetchImpl: moved }), (e) => e.kind === 'redirect');
});

test('수집 흐름: sitemap 실패·상세 실패는 기록만 하고 앱 데이터 목록은 만들어짐', async () => {
  const app = mkdtempSync(join(tmpdir(), 'app-'));
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const log = () => {};
  // 1) sitemap 실패
  let r = await runCollect({ appDir: app, archiveDir: arc, fetchImpl: fakeFetch({}), gapMs: 0, log });
  assert.match(r.sitemap, /실패/);
  assert.equal(r.picked, 0);
  // 2) sitemap 성공, 상세는 404
  r = await runCollect({ appDir: app, archiveDir: arc, gapMs: 0, log, fetchImpl: fakeFetch({ 'https://ssalmuk.life/sitemap.xml': { body: SITEMAP, type: 'application/xml' } }) });
  assert.equal(r.picked, 2);
  assert.equal(r.failed.length, 2);
  const state = JSON.parse(readFileSync(join(arc, 'state', 'ssalmuk.json'), 'utf8'));
  assert.match(state.events['ktmmobile/1001/2026-12-01'].error, /HTTP 404/);
  assert.ok(existsSync(join(app, 'data', 'index.json')));
  assert.equal(JSON.parse(readFileSync(join(app, 'data', 'index.json'), 'utf8')).count, 0);
  assert.deepEqual(r.privacy, []);
  // 3) 수동 주소가 쌀먹 행사 주소가 아니면 거부
  await assert.rejects(runCollect({ appDir: app, archiveDir: arc, url: 'https://example.com/x', fetchImpl: fakeFetch({}), gapMs: 0, log }));
});

test('순서(01-02 하니 님): 수집 → 판독 → 분석 → 화면 — 요금제 목록은 판독보다 먼저, 이어 쓰기는 Gemini보다 먼저', () => {
  const src = readFileSync(new URL('../collector/collect.mjs', import.meta.url), 'utf8');
  const at = (s) => { const i = src.indexOf(s); assert.ok(i > 0, s); return i; };
  const order = ['await runDiscover(', 'await runOfficial(', 'await runPlanPages(', 'await runKtmPlans(', 'runListRead(archiveDir', 'runFreeRead(archiveDir', 'runReuse(archiveDir', 'await runAiRead(', 'runPlanListCheck(archiveDir', 'analyzeNew('].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('요금제 목록 화면 원문 보관: robots.txt 제외 경로는 안 받음, 같은 원문은 다시 저장 안 함, 20시간 안엔 건너뜀', async () => {
  const { runPlanPages, robotsDisallows } = await import('../collector/plan-pages.mjs');
  assert.equal(robotsDisallows('User-agent: *\nDisallow: /prod/', '/prod/data/x.do'), true);
  assert.equal(robotsDisallows('User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin', '/prod/data/x.do'), false);
  assert.equal(robotsDisallows('', '/prod'), false);
  const { mkdtempSync, existsSync: ex, readdirSync: rd } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j } = await import('node:path');
  const arc = mkdtempSync(j(tmpdir(), 'pp-'));
  const pages = [{ key: 'a/list', url: 'https://a.example/prod/list.do' }, { key: 'b/list', url: 'https://b.example/secret/list.do' }, { key: 'c/list', url: 'https://c.example/plans.do', render: true }];
  const fetchImpl = async (u) => {
    if (u.endsWith('/robots.txt')) return new Response(u.includes('b.example') ? 'User-agent: *\nDisallow: /secret' : '', { headers: { 'content-type': 'text/plain' } });
    return new Response('<html>요금제 목록</html>', { headers: { 'content-type': 'text/html' } });
  };
  const t0 = new Date('2026-12-12T12:00:00Z');
  const r1 = await runPlanPages({ archiveDir: arc, fetchImpl, now: () => t0, wait: async () => {}, pages, renderImpl: async () => Buffer.from('<html>그린 화면</html>') });
  assert.equal(r1.saved.length, 2);
  assert.ok(r1.saved.some((x) => /c\/list \(그린 화면/.test(x)));
  assert.deepEqual(r1.skipped, ['b/list(robots.txt 제외)']);
  // 그리기 실패 → 원문으로 대신
  const arcB = mkdtempSync(j(tmpdir(), 'pp-'));
  const rb = await runPlanPages({ archiveDir: arcB, fetchImpl, now: () => t0, wait: async () => {}, pages: [pages[2]], renderImpl: async () => { throw new Error('브라우저 없음'); } });
  assert.equal(rb.saved.length, 1);
  assert.match(rb.failed[0], /그리기 실패 → 원문만/);
  assert.equal(rd(j(arc, 'snapshots', 'plan-pages', 'a', 'list')).length, 1);
  const r2 = await runPlanPages({ archiveDir: arc, fetchImpl, now: () => new Date('2026-12-12T13:00:00Z'), wait: async () => {}, pages });
  assert.ok(r2.skipped.includes('a/list(20시간 안)'));
  const r3 = await runPlanPages({ archiveDir: arc, fetchImpl, now: () => new Date('2026-12-13T12:00:00Z'), wait: async () => {}, pages });
  assert.deepEqual(r3.same.sort(), ['a/list']);
  assert.ok(ex(j(arc, 'state', 'plan-pages.json')));
});

test('SK세븐 요금제 목록(그린 화면) 해석: 코드·이름·월 요금·데이터·혜택, 같은 코드는 한 번만, 이름 비교 키', async () => {
  const { parseSk7PlanList, planNameKey } = await import('../collector/plan-pages.mjs');
  const li = (code, name, fee) => `<li class="planTab-item"> <a href="javascript:void(0);" class="planTab-item-link" onclick="fnSearchView('${code}');"> <span class="planTab-item-badge"><span class="badge-keyin"><span>3Mbps</span><button type="button" class="planTab-badge-tooltip-ico" data-tooltip="속도"> </button></span></span> <strong class="planTab-item-title">${name}</strong> <span class="planTab-item-row"> <span class="planTab-item-data"> <span>15GB</span> <span>100분</span> <span>100건</span> </span> <span class="planTab-item-price">월 <b>${fee}</b>원<i class="ico-next"></i></span> </span> </a> <div class="planTab-benefit"> <div class="planTab-benefit-row"> <button type="button" class="planTab-benefit-toggle"> <span class="planTab-benefit-tag">가입 혜택</span> <em>최대20만원</em> </button> <div class="planTab-benefit-cont"> <p><b>무제한 요금제 코드이벤트</b>신세계 상품권 2만원 X 10개월</p> </div> </div> </div> </li>`;
  const html = `<ul>${li('PC0RB00494', '[셀프] LTE 유심 (15GB+/100분)', '24,200')}${li('PC0RB00494', '[셀프] LTE 유심 (15GB+/100분)', '24,200')}${li('PD00000378', 'LTE 유심 (7GB+/통화맘껏)', '18,000')}</ul>`;
  const p = parseSk7PlanList(html);
  assert.equal(p.length, 2);
  assert.deepEqual({ ...p[0], benefits: p[0].benefits.length }, { code: 'PC0RB00494', name: '[셀프] LTE 유심 (15GB+/100분)', fee: 24200, data: '15GB', voice: '100분', sms: '100건', benefits: 1 });
  assert.equal(p[0].benefits[0].text, '신세계 상품권 2만원 X 10개월');
  assert.equal(planNameKey('LTE 유심 (7GB+/통화맘껏),'), planNameKey('LTE유심(7GB+/통화맘껏)'));
  assert.notEqual(planNameKey('[셀프] LTE 유심 (15GB+/100분)'), planNameKey('LTE 유심 (15GB+/100분)'));
});

test('헬로 유심 요금제 목록(그린 화면) 해석: 코드·이름·통화·정가·할인가, 속성 순서가 달라도', async () => {
  const { parseHelloPlanList } = await import('../collector/plan-pages.mjs');
  const html = `<ul id="rateList"><li><div class="info-wrap ga4-select-item" onclick="openPop(this)" data-detail="The 착한 데이터 유심 11GB&amp;300분&amp;PDLB000041&amp;L" data-ga4-item-name="The 착한 데이터 유심 11GB" data-ga4-item-id="PDLB000041" data-ga4-item-price="49390" data-ga4-item-discount="32990"></div></li>
<li><div data-ga4-item-discount="1900" data-ga4-item-price="6490" data-ga4-item-id="PDLB000042" class="ga4-select-item info-wrap" data-detail="슬림 유심 500MB 50분&amp;50분&amp;PDLB000042&amp;L"></div></li>
<li><div class="info-wrap" data-ga4-item-id="PDLB000041" data-ga4-item-price="49390" data-ga4-item-discount="32990" data-detail="중복&amp;&amp;PDLB000041&amp;L"></div></li></ul>`;
  assert.deepEqual(parseHelloPlanList(html), [
    { code: 'PDLB000041', name: 'The 착한 데이터 유심 11GB', voice: '300분', net: 'L', price: 49390, fee: 32990 },
    { code: 'PDLB000042', name: '슬림 유심 500MB 50분', voice: '50분', net: 'L', price: 6490, fee: 1900 },
  ]);
});

test('요금제 표 파일: 유심 목록은 통신사 이름 그대로, 다른 목록은 따로(덮어쓰지 않게)', async () => {
  const { planTablePath, PLAN_PAGES } = await import('../collector/plan-pages.mjs');
  assert.equal(planTablePath('sk7mobile/usim').replace(/\\/g, '/'), 'state/plans/sk7mobile.json');
  assert.equal(planTablePath('sk7mobile/phone').replace(/\\/g, '/'), 'state/plans/sk7mobile-phone.json');
  const paths = PLAN_PAGES.map((p) => planTablePath(p.key));
  assert.equal(new Set(paths).size, paths.length);
});

test('SK세븐 휴대폰 요금제 목록(그린 화면) 해석: 묶음·코드·이름·요금(~는 부터)·데이터', async () => {
  const { parseSk7PlanList } = await import('../collector/plan-pages.mjs');
  const item = (code, name, price) => `<a href="javascript:void(0);" class="planItem " onclick="fnSearchView('${code}');"><div class="info"><strong class="name-area"><span class="name">${name}</span></strong><div class="detail"><ul class="service"><li>10GB</li>\n<li>200분</li>\n<li>100건</li></ul><div class="price"><div class="data-price recommend-data"><div>\n<strong>${price}</strong></div></div></div></div></div></a>`;
  const html = `<dl class="acc-item active"><dt><strong class="title">바른폰S 프리(약정없음)</strong></dt><dd>${item('PC0RB00599', '5G 온라인 (10GB/200분)', '월 9,900원')}${item('PC0RB00590', 'LTE 온라인 (1GB+/통화맘껏)', '월 11,000원~')}</dd></dl><dl class="acc-item"><dt><strong class="title">다른 묶음</strong></dt><dd>${item('PC0RB00599', '5G 온라인 (10GB/200분)', '월 9,900원')}</dd></dl>`;
  const r = parseSk7PlanList(html);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], { code: 'PC0RB00599', name: '5G 온라인 (10GB/200분)', fee: 9900, feeFrom: false, data: '10GB', voice: '200분', sms: '100건', group: '바른폰S 프리(약정없음)', benefits: [] });
  assert.equal(r[1].fee, 11000);
  assert.equal(r[1].feeFrom, true);
});
