// 파싱 결과 → 공개 저장소에 올릴 행사 기록(JSON). 원문 HTML·본문 전체는 넣지 않는다.
// 해석(금액·대상·지급 시기)은 앱이 lib/interpret로 다시 계산하므로 원문 칸 값만 담는다.
import { mediumOf } from '../lib/interpret/reading.mjs';
import { conditionsFromNotices, detectGroupThreshold } from '../lib/interpret/conditions.mjs';
import { officialLinks } from './official-link.mjs';
import { periodMatch, pickEdition } from '../lib/official/read.mjs';
import { hasOfficialModule } from '../lib/official/carriers.mjs';
import { indexSummary } from '../lib/interpret/profit.mjs';

export const RECORD_SCHEMA = 1;

/**
 * @param {ReturnType<import('../lib/parse-ssalmuk.mjs').parseEventPage>} parsed
 * @param {{fetchedAt: string, lastmod: string|null, contentSha: string}} meta
 */
export function buildRecord(parsed, meta) {
  return {
    schema: RECORD_SCHEMA,
    key: parsed.key,
    slug: parsed.slug,
    extId: parsed.extId,
    carrier: parsed.carrier || parsed.slug,
    title: parsed.title || '',
    statusRaw: parsed.statusRaw || '',
    startDate: parsed.startDate,
    endDate: parsed.endDate || null,
    source: { kind: 'ssalmuk', url: parsed.url, fetchedAt: meta.fetchedAt, lastmod: meta.lastmod, parserVersion: parsed.parserVersion, contentSha: meta.contentSha },
    official: officialLinks(parsed.slug, parsed.extId),
    codes: parsed.codes.map((c) => c.code),
    plans: parsed.plans.map((p) => ({ name: p.name, priceRaw: p.priceRaw || '', holdingRaw: p.holdingRaw || '' })),
    benefits: parsed.benefits.map((b) => ({ name: b.name, kind: b.kind || '', amount: b.amount || '', count: b.count || '', total: b.total || '', payout: b.payout || '', targets: b.targets || [] })),
    notices: parsed.notices.map((n) => ({ heading: n.heading, text: n.text })),
    // 쌀먹 계산 숫자(F-1): 요금제별 표·요약 칸·사은품 줄의 원문 글자. 숫자 해석은 lib/interpret/profit.mjs. 읽지 못했으면 null
    summary: parsed.summary ? {
      rows: parsed.summary.rows.map((r) => ({ name: r.name, feeRaw: r.feeRaw, holdRaw: r.holdRaw, feeTotalRaw: r.feeTotalRaw, giftTotalRaw: r.giftTotalRaw, profitRaw: r.profitRaw, best: Boolean(r.best), giftLines: r.giftLines ?? null })),
      holdRaw: parsed.summary.holdRaw, feeTotalRaw: parsed.summary.feeTotalRaw, giftTotalRaw: parsed.summary.giftTotalRaw,
      giftLines: parsed.summary.giftLines, profitRaw: parsed.summary.profitRaw, monthlyRaw: parsed.summary.monthlyRaw,
    } : null,
    conditions: [
      ...conditionsFromNotices(parsed.notices).map((c) => ({ type: c.type, spec: c.spec, raw: c.raw, heading: c.heading })),
      ...parsed.benefits.map((b) => detectGroupThreshold(b.name)).filter(Boolean).map((g) => ({ type: g.type, spec: g.spec, raw: g.raw, heading: '혜택 이름' })),
    ],
    warnings: parsed.warnings || [],
  };
}

/** 행사 기록 목록 → 앱 첫 화면용 목록(작게) */
export function buildIndex(records, inSitemap = new Set(), { today = null, revs = null } = {}) {
  const events = records
    .map((r) => ({ r, ss: indexSummary(r) }))
    .map(({ r, ss }) => ({
      key: r.key, slug: r.slug, carrier: r.carrier, title: r.title, startDate: r.startDate, endDate: r.endDate,
      codes: r.codes, plans: r.plans.length, benefits: r.benefits.length,
      ...(ss ? { ss } : {}),
      inSitemap: inSitemap.has(r.key), fetchedAt: r.source.fetchedAt,
      ...(r.officialRead ? { official: r.officialRead.status, officialActive: Boolean(today && r.officialRead.status === 'ok' && (r.officialRead.currentEnd ?? r.officialRead.end) && (r.officialRead.currentEnd ?? r.officialRead.end) >= today), officialMatch: r.officialRead.periodMatch ?? null, officialCurrent: r.officialRead.currentStart ? `${r.officialRead.currentStart}~${r.officialRead.currentEnd ?? ''}` : null } : {}),
      ...(revs?.get(r.key) ? { rev: revs.get(r.key) } : {}),
      path: `events/${r.slug}/${r.extId}/${r.startDate}.json`,
    }))
    .sort((a, b) => (b.startDate.localeCompare(a.startDate)) || a.key.localeCompare(b.key));
  return { schema: RECORD_SCHEMA, count: events.length, events };
}

// ── 공식 페이지 읽기 결과 → 공개 기록에 붙일 요지(W4) ──
// 원문 전체·이미지는 넣지 않는다(비공개 저장소에만). 조건·지급·유효기간 근거 줄과 공식 주소만.
const PHONE_RE = /(?<!\d)01[016789][-. ]?\d{3,4}[-. ]?\d{4}(?!\d)/g;
const safe = (s, n = 300) => String(s ?? '').replace(PHONE_RE, '[번호 가림]').slice(0, n);
const line = (l) => ({ raw: safe(l.raw), heading: safe(l.heading, 80) });
const safeN = (v, n = 200) => (v === null || v === undefined ? null : safe(v, n));
/** 서버 판독 결과의 공개용 모양(번호 모양 글자 가림). 상태: ai(확인 전) — 사람이 확정한 값은 나중 단계에서 따로 얹음 */
export function aiPublic(ai) {
  if (!ai) return null;
  const base = { state: ai.state ?? 'ai', version: ai.version, model: ai.model, at: ai.at, input: ai.input ?? null };
  if (!ai.read) return { ...base, error: safeN(ai.error), tries: ai.tries ?? 1 };
  const r = ai.read;
  return {
    ...base,
    ...(ai.none ? { none: true } : {}),
    plans: r.plans.map((p) => ({ name: safe(p.name, 80), fee: p.fee ?? null, feeNote: safeN(p.feeNote, 120) })),
    benefits: r.benefits.map((b) => ({ name: safe(b.name, 120), medium: mediumOf(b), perMonth: b.perMonth, months: b.months, total: b.total, plans: b.plans === 'all' ? 'all' : b.plans.map((x) => safe(x, 80)), friend: b.friend, condition: b.condition ?? (b.friend ? 'friend' : 'none'), when: safeN(b.when, 120), note: safeN(b.note, 200), ...(b.after ? { after: safe(b.after, 120) } : {}), ...(b.need?.length ? { need: b.need.map((x) => safe(x, 40)) } : {}), ...(b.expired ? { expired: true } : {}) })),
    notes: (r.notes ?? []).map((x) => safe(x, 200)),
    warnings: (r.warnings ?? []).map((x) => safe(x, 200)),
  };
}

/**
 * @param {object} record 쌀먹 기록
 * @param {object|null} result archive/official/{통신사}/{번호}.json (없으면 null)
 * @returns {object} officialRead 요지
 */
export function officialSummary(record, rawResult) {
  if (!hasOfficialModule(record.slug)) return { status: 'none', reason: '공식 모듈 없음' };
  if (!rawResult) return { status: 'pending', reason: '아직 공식 페이지를 읽지 않음' };
  // schema 1(번호당 1개) → 회차별 모양으로 맞춘다
  const result = rawResult.editions ? rawResult : { ...rawResult, editions: rawResult.extracted && rawResult.read ? { [rawResult.extracted.start || 'nodate']: { extracted: rawResult.extracted, read: rawResult.read, readAt: rawResult.readAt, images: rawResult.images } } : {}, latest: rawResult.extracted?.start || (rawResult.extracted ? 'nodate' : null) };
  const eds = Object.values(result.editions || {}).filter((e) => e.extracted && e.read);
  // 시작일 같은 최근 버전 → 겹치는 최근 버전 → 최신(겹치지 않으면 '다른 회차'로 표시됨). enrichDiscovered와 같은 함수(12-18)
  const picked = pickEdition(result, record, (e) => !!(e?.extracted && e.read));
  const latestEd = picked?.latestEd ?? null;
  const ed = picked?.ed ?? null;
  const out = {
    status: ed ? 'ok' : result.status,
    lastStatus: result.lastStatus,
    lastError: result.lastError ? safe(result.lastError, 200) : null,
    page: result.page, url: result.url, triedAt: result.triedAt, readAt: ed?.readAt ?? null,
    editions: eds.length,
    ...(latestEd ? { currentStart: latestEd.extracted.start, currentEnd: latestEd.extracted.end } : {}),
  };
  if (!ed) return out;
  const ex = ed.extracted;
  const rd = ed.read;
  return {
    ...out,
    title: safe(ex.title, 120), periodRaw: safe(ex.periodRaw, 60), start: ex.start, end: ex.end,
    periodMatch: periodMatch(ex, record),
    conditions: rd.conditions.map((c) => ({ type: c.type, spec: c.spec, raw: safe(c.raw), heading: safe(c.heading, 80), related: (c.related || []).map(line) })),
    payouts: rd.payouts.map(line), targets: (rd.targets || []).map(line), expiries: rd.expiries.map((e) => ({ days: e.days, ...line(e) })),
    sectionBrands: rd.sectionBrands.map((s) => ({ heading: safe(s.heading, 80), brands: s.brands })),
    images: { found: ex.imagesFound ?? ex.images.length, saved: (ed.images || []).filter((i) => i.sha).length, urls: ex.images },
    version: rd.version,
    ai: aiPublic(ed.ai),
  };
}
