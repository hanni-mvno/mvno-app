// 파싱 결과 → 공개 저장소에 올릴 행사 기록(JSON). 원문 HTML·본문 전체는 넣지 않는다.
// 해석(금액·대상·지급 시기)은 앱이 lib/interpret로 다시 계산하므로 원문 칸 값만 담는다.
import { conditionsFromNotices, detectGroupThreshold } from '../lib/interpret/conditions.mjs';
import { officialLinks } from './official-link.mjs';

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
    conditions: [
      ...conditionsFromNotices(parsed.notices).map((c) => ({ type: c.type, spec: c.spec, raw: c.raw, heading: c.heading })),
      ...parsed.benefits.map((b) => detectGroupThreshold(b.name)).filter(Boolean).map((g) => ({ type: g.type, spec: g.spec, raw: g.raw, heading: '혜택 이름' })),
    ],
    warnings: parsed.warnings || [],
  };
}

/** 행사 기록 목록 → 앱 첫 화면용 목록(작게) */
export function buildIndex(records, inSitemap = new Set()) {
  const events = records
    .map((r) => ({
      key: r.key, slug: r.slug, carrier: r.carrier, title: r.title, startDate: r.startDate, endDate: r.endDate,
      codes: r.codes, plans: r.plans.length, benefits: r.benefits.length,
      inSitemap: inSitemap.has(r.key), fetchedAt: r.source.fetchedAt,
      path: `events/${r.slug}/${r.extId}/${r.startDate}.json`,
    }))
    .sort((a, b) => (b.startDate.localeCompare(a.startDate)) || a.key.localeCompare(b.key));
  return { schema: RECORD_SCHEMA, count: events.length, events };
}
