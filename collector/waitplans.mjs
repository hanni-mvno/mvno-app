// 대기 요금제 수집: 알뜰폰허브 요금제 목록(화면이 쓰는 공개 GET 주소, JSON) → 청구 100원 이하만 app/data/waitplans.json.
// 하루 1번(20시간 안 지났으면 건너뜀). 실패하면 지난 파일을 그대로 두고 경고만 남긴다. 우회·재시도 없음.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { getOnce, FetchError } from './http.mjs';
import { normalizeHubPlan, WAIT_MAX_FEE } from '../lib/waitplans.mjs';

export const HUB_SEARCH = (page, size) => `https://www.mvnohub.kr/rest/product/search?page=${page}&size=${size}&sortBy=product.monthlyPaymentFee&sortDirection=ASC`;
export const HUB_LIST_PAGE = 'https://www.mvnohub.kr/product/products.do';
const PAGE_SIZE = 50;
const MAX_PAGES = 40;
const EVERY_HOURS = 20;

const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @returns {Promise<{ok: boolean, skipped?: boolean, error?: string, total?: number, got?: number, count?: number, warn?: string}>}
 */
export async function runWaitPlans({ outPath, fetchImpl, now = () => new Date(), gapMs = 1500, force = false }) {
  const prev = readJson(outPath, null);
  if (!force && prev?.checkedAt && now() - new Date(prev.checkedAt) < EVERY_HOURS * 3600e3) return { ok: true, skipped: true, count: prev.count ?? 0 };
  const seen = new Map();
  let total = null;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      if (page) await sleep(gapMs);
      const got = await getOnce(HUB_SEARCH(page, PAGE_SIZE), { accept: /json/i, fetchImpl });
      const d = JSON.parse(got.body.toString('utf8'));
      const r = d?.pageResult ?? d;
      if (!Array.isArray(r?.content)) throw new Error('알뜰폰허브 응답 모양이 다름(content 없음) — 사이트가 바뀌었을 수 있음');
      total = Number.isFinite(r.totalElements) ? r.totalElements : total;
      for (const x of r.content) { const p = normalizeHubPlan(x); if (p && !seen.has(p.id)) seen.set(p.id, p); }
      if (!r.hasNext) break;
    }
  } catch (e) {
    return { ok: false, error: (e instanceof FetchError ? e.message : String(e?.message ?? e)).slice(0, 160) };
  }
  const items = [...seen.values()].filter((p) => p.fee !== null && p.fee <= WAIT_MAX_FEE);
  const warn = !seen.size ? '0건 — 사이트 구조가 바뀌었을 수 있음' : total !== null && seen.size < total ? `전체 ${total}개 중 ${seen.size}개만 받음(목록 순서가 흔들렸을 수 있음)` : null;
  const out = { version: 1, checkedAt: now().toISOString(), source: { name: '알뜰폰허브', by: '과기정통부·한국정보통신진흥협회', url: HUB_LIST_PAGE }, maxFee: WAIT_MAX_FEE, total: seen.size, count: items.length, items };
  // 0건이면 지난 목록을 지우지 않는다
  if (seen.size) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(out, null, 1) + '\n'); // 하루 1번이라 확인 시각이 바뀌어도 커밋 1건
  }
  return { ok: true, total: seen.size, got: seen.size, count: items.length, ...(warn ? { warn } : {}) };
}

export function waitSummaryText(r) {
  if (!r) return '';
  if (r.skipped) return `- 대기 요금제(알뜰폰허브): 20시간 안 지나 건너뜀(지난 목록 ${r.count}개)`;
  if (!r.ok) return `- 대기 요금제(알뜰폰허브): 실패 — ${r.error}(지난 목록 유지)`;
  return `- 대기 요금제(알뜰폰허브): 요금제 ${r.total}개 중 청구 ${WAIT_MAX_FEE}원 이하 ${r.count}개${r.warn ? ` ⚠️ ${r.warn}` : ''}`;
}
