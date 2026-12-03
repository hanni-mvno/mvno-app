// 새 행사 찾기(F-2): 통신사 공식 '진행 중 행사 목록'에서 행사 번호·제목·기간을 읽는다.
// 쌀먹에 아직 없는 행사(쌀먹이 늦거나 안 올리는 경우)를 앱 목록에 따로 보여 주기 위한 것.
// 대상: 헬로모바일(목록 JSON, 요청 1건) · 유모바일(목록 HTML, 요청 1건). KT·SK세븐 목록은 배너 이미지라 제목을 못 읽어 제외.
// 원칙: 요청 최소(통신사당 1건), 재시도 없음, 실패는 기록만, 개인정보 없음. 공개 저장소에는 목록에 나온 공개 정보(번호·제목·기간·주소)만 둔다.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { getOnce, FetchError } from './http.mjs';
import { decodeEntities } from '../lib/official/html.mjs';

export const DISCOVER_SOURCES = {
  hellomobile: {
    carrier: '헬로모바일',
    request: { url: 'https://direct.lghellovision.net/event/ajaxEventList.do', method: 'POST', accept: /json/i, form: { openyn: 'Y', flag: 'B107', startRow: '1', endRow: '40', isMobile: 'false', eventGubun: '00', status: 'Y', newPage: 'Y', telecom: 'USIM' } },
    page: (id) => `https://direct.lghellovision.net/event/viewEventDetailGuest.do?idxOfEvent=${id}`,
  },
  umobile: {
    carrier: '유모바일',
    request: { url: 'https://www.uplusumobile.com/event-benefit/event/ongoing', method: 'GET', accept: /^text\/html/i },
    page: (id) => `https://www.uplusumobile.com/event-benefit/event/ongoing/${id}`,
  },
};

/** 공식 목록에는 몇 달째 계속되는 상시 안내(~2035년)가 섞여 있어, 최근 이 기간 안에 시작한 행사만 '새 행사'로 본다 */
export const NEW_WINDOW_DAYS = 30;
const daysBefore = (ymdStr, n) => new Date(Date.parse(`${ymdStr}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
const ID_RE = /^[0-9]{1,8}$/;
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

const PARSERS = { hellomobile: parseHelloList, umobile: parseUplusList };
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
export async function runDiscover({ archiveDir, records, today, fetchImpl, now = () => new Date(), gapMs = 3000 }) {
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
      const got = await getOnce(rq.url, { accept: rq.accept, method: rq.method, form: rq.form ?? null, fetchImpl });
      const listed = PARSERS[slug](got.body.toString('utf8'));
      const since = daysBefore(today, NEW_WINDOW_DAYS);
      const fresh = pickNotInSsalmuk(listed, records, slug).filter((e) => (!e.endDate || e.endDate >= today) && (!e.startDate || e.startDate >= since));
      state.last[slug] = fresh.map((e) => ({ ...e }));
      sources.push({ slug, carrier: src.carrier, ok: true, listed: listed.length, notInSsalmuk: fresh.length, windowDays: NEW_WINDOW_DAYS, at: now().toISOString() });
    } catch (e) {
      const why = e instanceof FetchError ? e.message : String(e?.message ?? e);
      // 실패하면 지난번 성공 때 목록을 그대로 두되(종료일 지난 것은 뺌) 실패 사실을 표시한다
      state.last[slug] = (state.last[slug] ?? []).filter((x) => !x.endDate || x.endDate >= today);
      sources.push({ slug, carrier: src.carrier, ok: false, error: why.slice(0, 160), at: now().toISOString() });
    }
    for (const e of state.last[slug] ?? []) {
      const k = `${slug}/${e.extId}/${e.startDate ?? ''}`;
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
  const s = r.sources.map((x) => `${x.carrier} ${x.ok ? `목록 ${x.listed}건 중 쌀먹에 없음 ${x.notInSsalmuk}건` : `확인 실패(${x.error})`}`).join(' · ');
  return `새 행사 찾기: ${s}`;
}
