// 쌀먹 sitemap.xml → 개별 행사 주소 목록. 행사 주소 규칙에 맞지 않는 줄은 버린다.
import { validateEventUrl } from '../lib/parse-ssalmuk.mjs';

/** @returns {{url: string, slug: string, extId: string, startDate: string, key: string, lastmod: string|null}[]} */
export function parseSitemap(xml) {
  const out = [];
  const seen = new Set();
  for (const m of String(xml).matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = m[1].match(/<loc>\s*([^<\s]+)\s*<\/loc>/)?.[1];
    if (!loc) continue;
    let ref;
    try { ref = validateEventUrl(loc); } catch { continue; }
    if (seen.has(ref.key)) continue;
    seen.add(ref.key);
    const lastmod = m[1].match(/<lastmod>\s*(\d{4}-\d{2}-\d{2})[^<]*<\/lastmod>/)?.[1] ?? null;
    out.push({ ...ref, lastmod });
  }
  return out;
}
