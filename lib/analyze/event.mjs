// ③ 분석: 행사 하나의 분석 결과와 점검(12-20). 서버 수집이 공개 데이터에 넣고, 폰도 같은 코드로 다시 계산할 수 있다.
// 입력: 공식 목록 항목(discovered item, official 요지 포함) + 공식 기록(official/<통신사>/<번호>.json)
// 출력: 보여 줄 판·최신 여부, 진행 상태, 가장 나은 요금제의 월 이득·유지 기간, 조건부·기타 혜택, 분류 필요·검토 필요, 점검 경고
import { holdAll } from '../interpret/hold.mjs';
import { planTotals } from '../interpret/reading.mjs';
import { classifyBenefit, SSALMEOK_THRESHOLD } from '../interpret/benefit-class.mjs';
import { pickEdition } from '../official/read.mjs';
import { newEventStatus } from './status.mjs';

export const ANALYZE_VERSION = 'analyze-2';

/** 점검 기준: 월 이득이 이보다 크면 '비정상적으로 큼'(사람이 볼 것) */
export const HUGE_AVG = 100000;

/** 점검 경고 종류 → 사람이 읽을 글 */
export const FLAG_TEXT = {
  'not-latest': '최신 판이 아닌 판독을 보여 줌',
  'latest-unread': '최신 판은 아직 판독 전(지난 판 판독을 보여 줌)',
  'huge-avg': `월 이득이 ${HUGE_AVG.toLocaleString('ko-KR')}원 이상 — 계산·판독 확인 필요`,
  'short-hold': '기준 충족인데 1~2개월만 유지 추천 — 한 번에 몰린 사은품일 수 있음',
  'unknown-kind': '처음 보는 혜택 종류(분류 필요) — 포함으로 고르면 기준을 넘을 수 있음',
  review: '검토 필요(총액만 있는 혜택 등)',
  'no-read': '진행 중인데 판독 없음',
};

/**
 * @param {object} item 공개 목록 항목(enrichDiscovered 뒤: official 요지 포함)
 * @param {object|null} res 공식 기록 전체(editions·latest)
 * @param {{today: string, threshold?: number, overrides?: object}} opts
 */
export function analyzeNew(item, res, { today, threshold = SSALMEOK_THRESHOLD, overrides = {} } = {}) {
  const status = newEventStatus(item, today);
  const picked = pickEdition(res, { startDate: item.startDate ?? '', endDate: item.endDate ?? null });
  const read = item.official?.ai ?? null;
  const result = read?.plans ? { plans: read.plans, benefits: read.benefits ?? [] } : null;
  const flags = [];
  const latestEd = picked?.latestEd ?? null;
  const edition = picked ? { shown: picked.key, latest: picked.latestKey, isLatest: picked.key === picked.latestKey } : null;
  // 보여 주는 판이 최신이 아니면: 최신 판이 이 행사(같은 기간)에 해당하는데도 옛 판을 고른 경우만 문제
  if (edition && !edition.isLatest && latestEd?.extracted?.start === item.startDate) flags.push('not-latest');
  if (edition?.isLatest === false && latestEd?.extracted?.start === item.startDate && !latestEd?.ai) flags.push('latest-unread');

  let upper = null;
  let best = null; let conditional = 0; let extras = []; let unknown = []; let review = [];
  if (result) {
    let h = null;
    try { h = holdAll(result, { joinDate: today, threshold, overrides }); } catch { h = null; }
    const b = h?.best ?? null;
    const tot = planTotals(result, overrides);
    if (b) {
      best = { plan: b.name, fee: b.fee ?? null, avg: b.recommend.avg, months: b.recommend.months, untilYm: b.recommend.untilYm, moveYm: b.recommend.moveYm, meets: b.recommend.meets };
      conditional = tot.find((t) => t.name === b.name)?.conditional ?? 0;
      extras = (b.extras ?? []).map((x) => x.name);
      review = b.review ?? [];
    } else {
      // 셀 사은품이 없어도 기타 혜택·검토 필요는 알려 줌(첫 요금제 기준)
      const p0 = h?.plans?.[0];
      extras = (p0?.extras ?? []).map((x) => x.name);
      review = p0?.review ?? [];
    }
    unknown = [...new Set(result.benefits.filter((x) => classifyBenefit(x, overrides).cls === 'unknown').map((x) => x.name))];
    // 분류 필요를 모두 포함으로 쳤을 때의 최고 월 이득: 이래도 기준 미만이면 분류와 상관없이 쌀먹 아님 → 점검 경고에서 뺌(12-20)
    if (unknown.length) {
      const all = { ...overrides };
      for (const x of result.benefits) { const c = classifyBenefit(x, overrides); if (c.cls === 'unknown') all[c.kind] = 'include'; }
      try { upper = holdAll(result, { joinDate: today, threshold, overrides: all }).best?.recommend?.avg ?? null; } catch { upper = null; }
    }
    if (best && best.avg >= HUGE_AVG) flags.push('huge-avg');
    if (best?.meets && best.months <= 2) flags.push('short-hold');
    if (unknown.length && upper !== null && upper >= threshold) flags.push('unknown-kind');
    if (review.length) flags.push('review');
  } else if (status.state !== 'ended' && !read) flags.push('no-read');

  return {
    v: ANALYZE_VERSION, on: today, threshold,
    status: { state: status.state, end: status.end, early: status.early },
    edition, reader: read?.model ?? null,
    best, upper, conditional, extras, unknown, review, flags,
  };
}

/** 목록 전체 점검 요약(수집 요약·health용). 끝난 행사는 경고에서 뺌 */
export function analysisChecks(items) {
  const live = items.filter((x) => x.analysis && x.analysis.status.state !== 'ended');
  const by = (f) => live.filter((x) => x.analysis.flags.includes(f)).map((x) => ({ key: `${x.slug}/${x.extId}`, title: (x.title ?? '').slice(0, 40), best: x.analysis.best, overlap: x.analysis.review.some((r) => r.includes('겹쳐')) }));
  const out = {};
  for (const f of Object.keys(FLAG_TEXT)) { const l = by(f); if (l.length) out[f] = l; }
  return { live: live.length, meets: live.filter((x) => x.analysis.best?.meets).length, flags: out };
}
