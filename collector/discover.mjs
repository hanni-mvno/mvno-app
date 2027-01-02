// 새 행사 찾기(F-2): 통신사 공식 '진행 중 행사 목록'에서 행사 번호·제목·기간을 읽는다.
// 쌀먹에 아직 없는 행사(쌀먹이 늦거나 안 올리는 경우)를 앱 목록에 따로 보여 주기 위한 것.
// 대상: 헬로모바일(목록 JSON, 요청 1건) · 유모바일(목록 HTML, 요청 1건) · SK세븐(진행 목록 HTML, 요청 1건 — 12-05 추가)
//   · KT M(12-20 추가): 목록 HTML은 빈 칸이고 페이지 스크립트가 채움 → 헤드리스로 화면을 그려 읽음(내부 주소 직접 호출 안 함, robots.txt 'Allow: /').
//   · 우리WON(2027-01-02 추가): 같은 방식(collector/wooriwon.mjs). 점검 시간이면 '점검 중' — 실패로 세지 않고 지난 목록을 그대로 둠
//     KT M은 탭 중 프로모션(01)·요금제(02)만 — 제휴(03)·결합(04)과 바깥 사이트로 가는 항목은 뺌.
// 원칙: 요청 최소(통신사당 1건), 재시도 없음, 실패는 기록만, 개인정보 없음. 공개 저장소에는 목록에 나온 공개 정보(번호·제목·기간·주소)만 둔다.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { getOnce, FetchError } from './http.mjs';
import { decodeEntities } from '../lib/official/html.mjs';
import { pickEdition } from '../lib/official/read.mjs';
import { WOORI_ID_RE } from '../lib/official/carriers.mjs';
import { renderWooriList, WOORI_LIST, wooriPage } from './wooriwon.mjs';
import { pathToFileURL } from 'node:url';

export const DISCOVER_SOURCES = {
  hellomobile: {
    carrier: '헬로모바일',
    request: { url: 'https://direct.lghellovision.net/event/ajaxEventList.do', method: 'POST', accept: /json/i, form: { openyn: 'Y', flag: 'B107', startRow: '1', endRow: '40', isMobile: 'false', eventGubun: '00', status: 'Y', newPage: 'Y', telecom: 'USIM' } },
    page: (id) => `https://direct.lghellovision.net/event/viewEventDetailGuest.do?idxOfEvent=${id}`,
  },
  sk7mobile: {
    carrier: 'SK 7모바일',
    request: { url: 'https://www.sk7mobile.com/bnef/event/eventIngList.do', method: 'GET', accept: /^text\/html/i },
    page: (id) => `https://www.sk7mobile.com/bnef/event/eventIngView.do?cntId=${id}`,
  },
  ktmmobile: {
    carrier: 'KT M모바일',
    request: { url: 'https://www.ktmmobile.com/event/eventBoardList.do', render: true },
    page: (id) => `https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=${id}`,
  },
  umobile: {
    carrier: '유모바일',
    request: { url: 'https://www.uplusumobile.com/event-benefit/event/ongoing', method: 'GET', accept: /^text\/html/i },
    page: (id) => `https://www.uplusumobile.com/event-benefit/event/ongoing/${id}`,
  },
  wooriwon: { carrier: '우리WON모바일', request: { url: WOORI_LIST, render: true }, page: wooriPage },
};

/** 공식 목록에는 몇 달째 계속되는 상시 안내(~2035년)가 섞여 있어, 최근 이 기간 안에 시작한 행사만 '새 행사'로 본다 */
export const NEW_WINDOW_DAYS = 30;
/**
 * 한 번 목록에 올린 행사는 시작한 지 30일이 지나도 끝나는 날까지 남긴다(01-02 하니 님).
 * 헬로 8012(12-01~01-04, 총 36만원)가 진행 중인데 1월 1일에 목록에서 사라졌던 문제.
 * 기간이 이보다 긴 것(~2035년 같은 상시 안내)과 끝나는 날을 모르는 것은 지금처럼 30일 뒤 뺀다.
 */
export const KEEP_MAX_SPAN_DAYS = 400;
export function keepUntilEnd(e, seenBefore) {
  if (!seenBefore || !e.startDate || !e.endDate) return false;
  return (Date.parse(e.endDate) - Date.parse(e.startDate)) / 864e5 <= KEEP_MAX_SPAN_DAYS;
}
const daysBefore = (ymdStr, n) => new Date(Date.parse(`${ymdStr}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
const ID_RE = /^[0-9]{1,8}$/;
const HEX_ID_RE = /^[0-9a-f]{32}$/;
const cleanTitle = (s) => decodeEntities(String(s ?? '').replace(/<br\s*\/?>|<p>|<\/p>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 120);
const ymd = (s) => { const m = /(20\d{2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})/.exec(String(s ?? '')); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; };

/** 헬로모바일 목록 JSON → [{extId, title, startDate, endDate}] . 모양이 다르면 Error */
export function parseHelloList(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('헬로: 목록이 JSON이 아님'); }
  if (!d || !Array.isArray(d.list)) throw new Error('헬로: 목록 list 칸이 없음');
  const out = [];
  for (const it of d.list) {
    const extId = String(it?.idxOfEvent ?? '');
    if (!ID_RE.test(extId)) continue;
    out.push({ extId, title: cleanTitle(it.title), startDate: ymd(it.sDate), endDate: ymd(it.eDate) });
  }
  if (d.list.length && !out.length) throw new Error('헬로: 목록 항목에서 행사 번호를 못 읽음');
  return out;
}

/** 유모바일 진행 목록 HTML → [{extId, title, startDate, endDate}] . 카드가 하나도 없으면 Error */
export function parseUplusList(html) {
  const blocks = String(html).split(/(?=<a href="\/event-benefit\/event\/ongoing\/\d+")/).slice(1);
  if (!blocks.length) throw new Error('U+: 행사 카드(/event-benefit/event/ongoing/번호)를 못 찾음');
  const seen = new Set();
  const out = [];
  for (const raw of blocks) {
    const b = raw.split('</a>')[0];
    const extId = /ongoing\/(\d+)"/.exec(b)?.[1];
    if (!extId || !ID_RE.test(extId) || seen.has(extId)) continue;
    seen.add(extId);
    const title = cleanTitle(/<h3[^>]*main-title[^>]*>([\s\S]*?)<\/h3>/.exec(b)?.[1] ?? '');
    const period = /<p[^>]*class="period[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(b)?.[1] ?? '';
    const dates = [...period.replace(/<[^>]*>/g, ' ').matchAll(/20\d{2}-\d{2}-\d{2}/g)].map((m) => m[0]);
    const hidden = /type="hidden"[^>]*value="(20\d{2}-\d{2}-\d{2})/.exec(b)?.[1] ?? null; // '응모 마감까지'처럼 글자로 된 종료일의 실제 값
    out.push({ extId, title, startDate: dates[0] ?? null, endDate: dates[1] ?? hidden });
  }
  return out;
}

/** SK세븐 진행 목록 HTML → [{extId, title, startDate, endDate}] . 목록 칸(event-group)이 없으면 Error */
export function parseSk7List(html) {
  const s = String(html);
  if (!/class="event-group"/.test(s)) throw new Error('SK세븐: 행사 목록 칸(event-group)을 못 찾음');
  const out = [];
  const seen = new Set();
  for (const m of s.matchAll(/fnSearchView\('([0-9a-f]{32})'[\s\S]*?<strong class="title">([\s\S]*?)<\/strong>\s*<p>([\s\S]*?)<\/p>/g)) {
    const extId = m[1];
    if (!HEX_ID_RE.test(extId) || seen.has(extId)) continue;
    seen.add(extId);
    const dates = [...m[3].matchAll(/20\d{2}\s*[.\-]\s*\d{1,2}\s*[.\-]\s*\d{1,2}/g)].map((x) => ymd(x[0]));
    out.push({ extId, title: cleanTitle(m[2]), startDate: dates[0] ?? null, endDate: dates[1] ?? null });
  }
  return out;
}

/** KT M 행사 목록 화면(헤드리스)의 항목 → 행사. 프로모션(01)·요금제(02)만, 바깥 주소로 가는 항목 제외 */
export const KTM_CATEGORIES = { '01': '프로모션', '02': '요금제' };
export function parseKtmList(rows) {
  if (!Array.isArray(rows)) throw new Error('KT M 목록을 읽지 못함');
  const ymd = (s) => { const m = String(s ?? '').match(/(\d{4})\.(\d{1,2})\.(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; };
  const out = [];
  for (const r of rows) {
    const extId = String(r?.seq ?? '').trim();
    if (!/^\d+$/.test(extId) || !KTM_CATEGORIES[r.category]) continue;
    if (r.linkTarget === 'Y' || String(r.linkUrl ?? '').trim()) continue; // 바깥 사이트·다른 화면으로 가는 안내
    const [a, b] = String(r.period ?? '').split('~');
    out.push({ extId, title: String(r.title ?? '').replace(/\s+/g, ' ').trim(), startDate: ymd(a), endDate: ymd(b) });
  }
  return out;
}

/** KT M 행사 목록을 헤드리스 브라우저로 그려 항목을 읽음(사람이 화면을 여는 것과 같음). playwright 모듈 경로는 PLAYWRIGHT_MODULE */
export async function renderKtmEventList({ modulePath = process.env.PLAYWRIGHT_MODULE } = {}) {
  if (!modulePath) throw new Error('헤드리스 브라우저(playwright)가 설치되지 않음');
  const pw = await import(pathToFileURL(modulePath).href);
  const chromium = pw.chromium ?? pw.default?.chromium;
  const b = await chromium.launch();
  try {
    const p = await (await b.newContext({ viewport: { width: 1280, height: 2000 }, locale: 'ko-KR' })).newPage();
    await p.goto(DISCOVER_SOURCES.ktmmobile.request.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForSelector('#listArea1 li.event-list__item', { timeout: 60000 });
    await p.waitForTimeout(2000);
    return await p.evaluate(() => [...document.querySelectorAll('#listArea1 li.event-list__item')].map((li) => {
      const a = li.querySelector('a[ntcartseq]');
      const sub = [...li.querySelectorAll('.event-list__sub__item')].find((x) => /기간/.test(x.textContent));
      return { seq: a?.getAttribute('ntcartseq'), category: li.getAttribute('eventcategory'), linkTarget: a?.getAttribute('linktarget'), linkUrl: a?.getAttribute('linkurladr'), title: li.querySelector('.event-list__title__sub')?.textContent ?? '', period: (sub?.textContent ?? '').replace('기간', '').trim() };
    }));
  } finally { await b.close(); }
}

/** 우리WON 목록 화면이 받은 자료 → 행사. 진행 중(prgrsStat 01)만 */
export function parseWooriList(json) {
  const list = json?.data?.list;
  if (!Array.isArray(list)) throw new Error('우리WON: 목록 list 칸이 없음');
  const day = (s) => { const m = /^(20\d{2})(\d{2})(\d{2})$/.exec(String(s ?? '')); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
  const out = list.filter((e) => WOORI_ID_RE.test(e?.eventId ?? '') && (e.prgrsStat ?? '01') === '01')
    .map((e) => ({ extId: e.eventId, title: cleanTitle(e.title), startDate: day(e.eventStrtDt), endDate: day(e.eventEndDt) }));
  if (list.length && !out.length) throw new Error('우리WON: 목록 항목에서 행사 번호를 못 읽음');
  return out;
}

const PARSERS = { hellomobile: parseHelloList, sk7mobile: parseSk7List, umobile: parseUplusList, ktmmobile: parseKtmList, wooriwon: parseWooriList };
const seenKey = (slug, e) => `${slug}/${e.extId}/${e.startDate ?? ''}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (p, fb) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fb);
const overlaps = (aS, aE, bS, bE) => !aS || !bS || (aS <= (bE ?? '9999') && bS <= (aE ?? '9999'));

/**
 * 공식 목록에서 쌀먹 기록에 없는 행사만 골라 낸다.
 * 같은 번호의 쌀먹 기록이 있어도 기간이 겹치지 않으면(다음 회차) 쌀먹에 없는 것으로 본다.
 */
export function pickNotInSsalmuk(listed, records, slug) {
  const mine = records.filter((r) => r.slug === slug);
  return listed.filter((e) => !mine.some((r) => r.extId === e.extId && overlaps(e.startDate, e.endDate, r.startDate, r.endDate ?? r.startDate)));
}

/**
 * @returns {Promise<{checkedAt: string, sources: object[], items: object[]}>} 그대로 data/discovered.json 이 된다
 */
export async function runDiscover({ archiveDir, records, today, fetchImpl, now = () => new Date(), gapMs = 3000, pc = null, renderImpl = { ktmmobile: renderKtmEventList, wooriwon: renderWooriList } }) {
  const statePath = join(archiveDir, 'state', 'discovered.json');
  const state = readJson(statePath, { version: 1, firstSeen: {}, last: {} });
  const sources = [];
  const items = [];
  let first = true;
  for (const [slug, src] of Object.entries(DISCOVER_SOURCES)) {
    if (!first) await sleep(gapMs);
    first = false;
    const rq = src.request;
    try {
      let listed;
      if (pc?.has(slug)) listed = PARSERS[slug](pc.list(slug)); // PC 봇이 모은 것이 있으면 서버는 열지 않음
      else if (rq.render) {
        if (!renderImpl?.[slug]) throw new Error('헤드리스 화면 읽기 없음');
        listed = PARSERS[slug](await renderImpl[slug]());
      } else {
        const got = await getOnce(rq.url, { accept: rq.accept, method: rq.method, form: rq.form ?? null, fetchImpl });
        listed = PARSERS[slug](got.body.toString('utf8'));
      }
      const since = daysBefore(today, NEW_WINDOW_DAYS);
      const fresh = pickNotInSsalmuk(listed, records, slug).filter((e) => (!e.endDate || e.endDate >= today) && (!e.startDate || e.startDate >= since || keepUntilEnd(e, state.firstSeen[seenKey(slug, e)])));
      state.last[slug] = fresh.map((e) => ({ ...e }));
      // 목록이 0건이면 사이트 개편으로 읽기가 조용히 망가졌을 수 있음 → 경고(앱 상단·수집 요약)
      sources.push({ slug, carrier: src.carrier, ok: true, listed: listed.length, notInSsalmuk: fresh.length, windowDays: NEW_WINDOW_DAYS, at: pc?.has(slug) ? pc.at(slug) : now().toISOString(), ...(pc?.has(slug) ? { via: 'pc' } : {}), ...(listed.length ? {} : { warn: '0건 — 사이트 구조가 바뀌었을 수 있음' }) });
    } catch (e) {
      const why = e instanceof FetchError ? e.message : String(e?.message ?? e);
      // 실패하면 지난번 성공 때 목록을 그대로 두되(종료일 지난 것은 뺌) 실패 사실을 표시한다
      state.last[slug] = (state.last[slug] ?? []).filter((x) => !x.endDate || x.endDate >= today);
      if (e?.kind === 'maintenance') sources.push({ slug, carrier: src.carrier, ok: true, maintenance: true, at: now().toISOString() });
      else sources.push({ slug, carrier: src.carrier, ok: false, error: why.slice(0, 160), at: now().toISOString() });
    }
    for (const e of state.last[slug] ?? []) {
      const k = seenKey(slug, e);
      state.firstSeen[k] ??= now().toISOString();
      items.push({ slug, carrier: src.carrier, extId: e.extId, title: e.title, startDate: e.startDate, endDate: e.endDate, url: src.page(e.extId), firstSeen: state.firstSeen[k] });
    }
  }
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 1) + '\n');
  items.sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? '') || a.slug.localeCompare(b.slug));
  return { version: 1, checkedAt: now().toISOString(), sources, items };
}

export function discoverSummaryText(r) {
  const s = r.sources.map((x) => `${x.carrier} ${x.maintenance ? '점검 중(지난 목록 그대로)' : x.ok ? `목록 ${x.listed}건 중 쌀먹에 없음 ${x.notInSsalmuk}건${x.via === 'pc' ? '(PC 봇 자료)' : ''}${x.warn ? ` ⚠ ${x.warn}` : ''}` : `확인 실패(${x.error})`}`).join(' · ');
  return `새 행사 찾기: ${s}`;
}

// ── 새 행사에 공식 읽기 결과 붙이기(F-3 판독 재료) ──
const PHONE_RE = /(?<!\d)01[016789][-. ]?\d{3,4}[-. ]?\d{4}(?!\d)/g;
const READ_LINE_RE = /원|개월|요금제|사은품|증정|지급|네이버\s*페이|n\s*pay|n페이|상품권|코드|기간|대상/i;
export const MAX_READ_LINES = 40;

/**
 * 공식 원문 섹션에서 판독에 쓸 줄만 골라 낸다(금액·요금제·사은품·지급·코드 단어가 있는 줄, 최대 40줄, 줄당 200자).
 * 공개 저장소에 들어가므로 전화번호 모양은 가린다.
 */
export function pickReadLines(extracted) {
  const out = [];
  for (const s of extracted?.sections ?? []) {
    for (const raw of s.lines ?? []) {
      const l = String(raw).replace(PHONE_RE, '[번호 가림]').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (l.length < 4 || !READ_LINE_RE.test(l) || out.includes(l)) continue;
      out.push(l);
      if (out.length >= MAX_READ_LINES) return out;
    }
  }
  return out;
}

/**
 * 쌀먹에도 있는 진행 중 행사를 목록에 더함(2027-01-02): 쌀먹 숫자는 친구추천을 빼거나 넣거나 둘뿐이라 하니 님 분류(22종)·켜고 끄기를 쓸 수 없고,
 * 월 기준에 못 미쳐 숨겨지기도 했음(헬로 586·8231). alsoSs 표시 — 공식 판독이 없으면 dropUnreadSs에서 빼고 쌀먹 줄을 그대로 씀.
 */
export function addSsalmukLive(discovered, records, today) {
  const have = new Set(discovered.items.map((e) => `${e.slug}/${e.extId}`));
  const add = [];
  for (const r of [...records].sort((a, b) => b.startDate.localeCompare(a.startDate))) {
    const k = `${r.slug}/${r.extId}`;
    const src = DISCOVER_SOURCES[r.slug];
    if (!src || have.has(k) || r.startDate > today || (r.endDate && r.endDate < today)) continue;
    have.add(k);
    add.push({ slug: r.slug, carrier: src.carrier, extId: r.extId, title: r.title, startDate: r.startDate, endDate: r.endDate ?? null, url: src.page(r.extId), firstSeen: r.source?.fetchedAt ?? null, alsoSs: true, ssUrl: r.source?.url ?? null });
  }
  return { ...discovered, items: [...discovered.items, ...add] };
}
/** alsoSs 항목 중 이 회차의 공식 판독(요금·사은품)이 없는 것은 뺌 */
export const dropUnreadSs = (discovered) => ({ ...discovered, items: discovered.items.filter((e) => !e.alsoSs || (e.official?.ai?.plans?.length && e.official.ai.benefits?.length && e.official.periodMatch !== 'different')) });

/**
 * discovered 항목마다 공식 읽기 요지(official)와 판독용 글자(readLines)를 붙인다.
 * @param {(record: object, result: object|null) => object} summarize record.mjs의 officialSummary
 * @param {(slug: string, extId: string) => object|null} readResult 비공개 저장소 official/{통신사}/{번호}.json 읽기
 */
export function enrichDiscovered(discovered, summarize, readResult) {
  return {
    ...discovered,
    items: discovered.items.map((e) => {
      const res = readResult(e.slug, e.extId);
      const official = summarize({ slug: e.slug, extId: e.extId, startDate: e.startDate ?? '', endDate: e.endDate ?? null }, res);
      const ed = pickEdition(res, { startDate: e.startDate ?? '', endDate: e.endDate ?? null })?.ed ?? null;
      return { ...e, official, readLines: ed ? pickReadLines(ed.extracted) : [] };
    }),
  };
}
