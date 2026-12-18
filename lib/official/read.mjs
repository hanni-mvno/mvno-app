// 공식 페이지 글자 → 받기 위한 조건·지급 시기·유효기간·종류 단서 '후보'(W4, A-6 §4).
// 자동 확정하지 않는다. 원문 줄(raw)을 항상 함께 남긴다. 순수 계산(Node·브라우저 공용).
import { clean } from '../interpret/text.mjs';
import { detectConditions } from '../interpret/conditions.mjs';
import { parseKind } from '../interpret/amount.mjs';

export const OFFICIAL_READ_VERSION = 'official-read-1';

// ── 종류(브랜드) 사전: 앞에 있는 것이 우선 ──
export const BRANDS = [
  { label: '신세계상품권', re: /신세계/, giftCard: true },
  { label: '롯데상품권', re: /롯데\s*(모바일\s*)?상품권/, giftCard: true },
  { label: '현대백화점상품권', re: /현대\s*백화점/, giftCard: true },
  { label: '컬처랜드상품권', re: /컬처\s*랜드/, giftCard: true },
  { label: '해피머니상품권', re: /해피\s*머니/, giftCard: true },
  { label: '네이버페이', re: /네이버\s*페이|N\s*페이|N\s*pay|Npay/i },
  { label: 'M마켓 포인트', re: /M\s*마켓/ },
  { label: 'hy 프레딧', re: /프레딧/ },
  { label: '야쿠르트 교환권', re: /야쿠르트|(^|[^가-힣])윌(?![가-힣])/ },
  { label: 'U+ 포인트', re: /U\+?\s*point|유플러스\s*포인트/i },
  { label: '이마트24', re: /이마트\s*24/ },
  { label: '다이소', re: /다이소/ },
  { label: '쿠팡캐시', re: /쿠팡\s*캐시/ },
  { label: '올리브영', re: /올리브영/ },
  { label: 'Hmall 적립금·쿠폰', re: /hmall|hamll|현대\s*홈쇼핑/i },
  { label: 'GS25', re: /GS\s*25/i },
  { label: '스타벅스', re: /스타벅스/ },
  { label: '배달의민족', re: /배달의\s*민족|배민/ },
  { label: '우리WON 꿀머니', re: /꿀머니/ },
  { label: '토스미·오픽미', re: /토스미|오픽미/ },
  { label: 'bhc 쿠폰', re: /bhc/i },
  { label: '추가 데이터', re: /(추가|더)\s*(제공\s*)?데이터|데이터\s*(추가|쿠폰)|\d+\s*GB\s*(추가|더)/i },
  { label: '요금 면제', re: /비용\s*(지원|면제)|면제/ },
];
export const brandsIn = (text) => BRANDS.filter((b) => b.re.test(clean(text))).map((b) => b.label);

// ── 줄 판별 ──
const GIFT_CTX = /사은품|혜택|상품권|지급|경품|증정|포인트|쿠폰|페이|발송/;
export const isMarketingLine = (t) => /마케팅|광고\s*수신|혜택\s*정보/.test(t) && /동의/.test(t)
  && /미동의|동의하지\s*않|받을\s*수\s*없|제외|지급되지|않습니다|동의해\s*(주|야)|동의\s*후|필수|동의\s*시|적용/.test(t);
const RETENTION_EVENTS = [
  ['요금제 변경', /요금제\s*(를\s*)?변경|요금제\s*변경/],
  ['해지', /해지/],
  ['일시정지', /일시\s*정지/],
  ['회선정지', /회선\s*정지/],
  ['명의변경', /명의\s*변경/],
  ['번호변경', /번호\s*변경/],
  ['개통취소', /개통\s*취소/],
];
export const isRetentionLine = (t) => RETENTION_EVENTS.some(([, re]) => re.test(t)) && /제외|미지급|지급되지|중단|불가|종료|않|어렵/.test(t) && GIFT_CTX.test(t) && !/책임/.test(t);
const retentionScore = (t) => RETENTION_EVENTS.filter(([, re]) => re.test(t)).length + (/사은품|상품권/.test(t) ? 2 : 0) + (/제외|지급되지|미지급/.test(t) ? 2 : 0);
const PAYOUT_WHEN = /M\s*\+\s*\d|매월|익월|\d+\s*일\s*경|\d+\s*일\s*이후|\d{1,2}\s*월|주\s*차|(첫|둘|셋|넷)\s*째\s*주|말\s*경|초순|중순|하순|개통일|가입월|\d{2,4}\s*[./년]\s*\d{1,2}/;
export const isPayoutLine = (t) => /(지급|발송|증정|발행)/.test(t) && PAYOUT_WHEN.test(t) && t.length <= 200
  && !/유효\s*기간|사용\s*기한|제세공과금|재발송|사용량|음성\s*\d|데이터\s*\d|출생|동의/.test(t) && !isRetentionLine(t);
const EXPIRY_RE = /(유효\s*기간|사용\s*기한|사용할\s*수\s*있|사용\s*가능|이내\s*사용)/;
export function expiryDays(t) {
  if (!EXPIRY_RE.test(t)) return null;
  const m = t.match(/(\d{1,3})\s*일\s*(간|이내|까지|이며)?/) || t.match(/(\d{1,2})\s*개월/);
  if (!m) return null;
  return /개월/.test(m[0]) ? Number(m[1]) * 30 : Number(m[1]);
}

/** 사용량 기간 단서(전체 글자에서): 기간(일)·정지 기간 포함·합산 */
function usageWindow(lines) {
  const days = new Map();
  let includesSuspension = false;
  let summed = false;
  const related = [];
  for (const { t, raw, heading } of lines) {
    if (!/사용량|사용\s*조건|사용\s*시/.test(t) && !/정지\s*기간/.test(t)) continue;
    const m = t.match(/(\d{2,3})\s*일/);
    let hit = false;
    if (m && /사용량|조건/.test(t)) { days.set(Number(m[1]), (days.get(Number(m[1])) ?? 0) + 1); hit = true; }
    if (/정지\s*기간[^.。]*포함/.test(t)) { includesSuspension = true; hit = true; }
    if (/합산/.test(t) && /사용량/.test(t)) { summed = true; hit = true; }
    if (hit && related.length < 4 && !related.some((r) => r.raw === raw)) related.push({ raw, heading });
  }
  const best = [...days.entries()].sort((a, b) => b[1] - a[1])[0];
  return { window_days: best ? best[0] : null, includes_suspension: includesSuspension, summed, related };
}

/**
 * @param {{sections: {heading: string, lines: string[]}[]}} extracted carriers.extractOfficial 결과
 */
export function readOfficial(extracted) {
  const lines = [];
  for (const s of extracted.sections || []) for (const raw of s.lines) lines.push({ raw, t: clean(raw), heading: s.heading });

  const conditions = [];
  const push = (c) => { if (!conditions.some((o) => o.type === c.type && o.raw === c.raw && JSON.stringify(o.spec) === JSON.stringify(c.spec))) conditions.push(c); };

  // 1) 사용량: 줄 단위로 찾고, 기간(일)·정지 포함은 전체 글자에서 보탠다
  const win = usageWindow(lines);
  for (const l of lines) {
    for (const c of detectConditions(l.raw)) {
      if (c.type === 'usage') push({ type: 'usage', spec: { ...c.spec, ...(win.window_days && !c.spec.window_days ? { window_days: win.window_days } : {}), ...(win.includes_suspension ? { includes_suspension: true } : {}), ...(win.summed ? { summed: true } : {}) }, raw: l.raw, heading: l.heading, related: win.related.filter((r) => r.raw !== l.raw) });
      else if (c.type === 'code' && c.spec.code) push({ type: 'code', spec: c.spec, raw: l.raw, heading: l.heading });
      else if (c.type === 'other' && (['exclusive', 'channel', 'choose_gift', 'apply'].includes(c.spec.kind) || (c.spec.kind === 'signup_deadline' && /까지|이내|기한/.test(l.t)))) push({ type: 'other', spec: c.spec, raw: l.raw, heading: l.heading });
    }
  }
  // 2) 마케팅 동의: 한 건으로 묶고 근거 줄을 붙인다
  const mk = lines.filter((l) => isMarketingLine(l.t));
  if (mk.length) {
    const main = mk.find((l) => /미동의|받을\s*수\s*없|제외|지급되지/.test(l.t)) ?? mk[0];
    conditions.push({ type: 'consent', spec: { kind: 'marketing', required: true }, raw: main.raw, heading: main.heading, related: dedupeRaw(mk.filter((l) => l !== main)).slice(0, 3) });
  }
  // 3) 회선 유지: 한 건으로 묶고 어떤 일이 생기면 빠지는지 모은다
  const rt = lines.filter((l) => isRetentionLine(l.t));
  if (rt.length) {
    const events = RETENTION_EVENTS.filter(([, re]) => rt.some((l) => re.test(l.t))).map(([name]) => name);
    const main = [...rt].sort((a, b) => retentionScore(b.t) - retentionScore(a.t))[0];
    conditions.push({ type: 'retention', spec: { kind: 'no_change_until_paid', events, ...(rt.some((l) => /1\s*회/.test(l.t) && /정지/.test(l.t)) ? { suspension_once_excluded: true } : {}) }, raw: main.raw, heading: main.heading, related: dedupeRaw(rt.filter((l) => l !== main)).slice(0, 4) });
  }

  const payouts = dedupeRaw(lines.filter((l) => isPayoutLine(l.t))).slice(0, 12);
  // 대상 요금제 단서(금액 기준·제외 요금제) — 판정에는 쓰지 않고 보여 주기만
  const targets = dedupeRaw(lines.filter((l) => l.t.length <= 200 && (/[\d,]+\s*원\s*(이상|미만)\s*(의\s*)?요금제/.test(l.t) || /제외\s*요금제|요금제[^.]{0,20}(지급에서\s*)?제외/.test(l.t)))).slice(0, 6);
  const expiries = [];
  for (const l of lines) {
    const d = expiryDays(l.t);
    if (d && !expiries.some((e) => e.days === d && e.heading === l.heading)) expiries.push({ days: d, raw: l.raw, heading: l.heading });
  }
  const sectionBrands = (extracted.sections || []).map((s) => ({ heading: s.heading, brands: brandsIn(`${s.heading} ${s.lines.join(' ')}`) })).filter((s) => s.brands.length);
  return { version: OFFICIAL_READ_VERSION, conditions, payouts, targets, expiries: expiries.slice(0, 6), sectionBrands };
}

function dedupeRaw(list) {
  const out = [];
  for (const l of list) if (!out.some((o) => o.raw === l.raw)) out.push({ raw: l.raw, heading: l.heading });
  return out;
}

// ── 기간 비교 ──
/** 공식 기간과 쌀먹 행사 기간이 겹치는지: 'same' | 'different' | 'unknown' */
export function periodMatch(official, record) {
  if (!official?.start || !record?.startDate) return 'unknown';
  const oEnd = official.end ?? official.start;
  const rEnd = record.endDate ?? record.startDate;
  return official.start <= rEnd && record.startDate <= oEnd ? 'same' : 'different';
}

// ── 회차·버전 고르기 ──
/** 이 내용 버전을 처음 본 때(정렬 기준). since(12-18~) → firstSeenAt → readAt */
export const editionSince = (ed) => ed?.since ?? ed?.firstSeenAt ?? ed?.readAt ?? '';

/**
 * 공식 기록에서 이 행사(쌀먹 기록·공식 목록 항목)에 보여 줄 회차 버전 하나.
 * 같은 시작일이라도 내용이 바뀌면 버전이 따로 쌓이므로(12-18) 항상 '가장 최근 버전'을 고른다:
 *   ① 시작일이 똑같은 버전 중 최근 → ② 기간이 겹치는 버전 중 최근 → ③ 최신(latest)
 * (12-18 이전: officialSummary는 '겹치는 첫 회차', enrichDiscovered는 '시작일 같은 회차'를 따로 골라
 *  유모바일 12711이 12-09 회차 판독을 보여 줌 — 그 어긋남을 이 함수 하나로 막는다)
 * @param {{editions?: object, latest?: string}} result
 * @param {{startDate?: string, endDate?: string|null}} record
 * @param {(ed: object) => boolean} [usable]
 * @returns {{key: string, ed: object, latestKey: string|null, latestEd: object|null}|null}
 */
export function pickEdition(result, record, usable = (ed) => !!ed?.extracted) {
  const eds = Object.entries(result?.editions ?? {}).filter(([, e]) => usable(e))
    .sort(([ka, a], [kb, b]) => editionSince(a).localeCompare(editionSince(b)) || ka.localeCompare(kb));
  const lk = result?.latest && usable(result.editions?.[result.latest]) ? result.latest : eds.at(-1)?.[0] ?? null;
  const latest = lk ? [lk, result.editions[lk]] : null;
  const exact = record?.startDate ? eds.filter(([, e]) => e.extracted.start === record.startDate).at(-1) : undefined;
  const overlap = eds.filter(([, e]) => periodMatch(e.extracted, record) === 'same').at(-1);
  const pick = exact ?? overlap ?? latest;
  return pick ? { key: pick[0], ed: pick[1], latestKey: latest?.[0] ?? null, latestEd: latest?.[1] ?? null } : null;
}

// ── 혜택 종류 제안 ──
const STOP = new Set(['사은품', '혜택', '이벤트', '코드', '프로모션', '유의사항', '안내', '안내사항', '지급', '사용', '공통', '요금제', '가입', '이상', '미만', '증정', '1회', '추가', '및', '할인쿠폰', '쿠폰', '쿠폰팩']);
const words = (s) => clean(s).replace(/[[\]()#·,/&]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d/.test(w));

/**
 * 쌀먹 혜택 1건 → 종류 이름 제안.
 * @param {{name: string, kind?: string}} benefit 쌀먹 혜택(원문 칸)
 * @param {{sectionBrands?: {heading: string, brands: string[]}[]}|null} official 공식 읽기 결과(없어도 됨)
 * @returns {{label: string, source: string, candidates: string[]}}
 */
export function suggestKind(benefit, official = null) {
  const medium = parseKind(benefit.kind || '').medium || '';
  const fromName = brandsIn(benefit.name || '');
  const secs = official?.sectionBrands || [];
  const bw = words(benefit.name || '');
  const related = secs.filter((s) => words(s.heading).some((w) => bw.some((x) => x.includes(w) || w.includes(x))));
  const relBrands = [...new Set(related.flatMap((s) => s.brands))];
  const allBrands = [...new Set(secs.flatMap((s) => s.brands))];
  const candidates = [...new Set([...fromName, ...relBrands, ...(medium && medium !== '기타' ? [medium] : []), ...allBrands])];
  const gift = (list) => list.filter((b) => BRANDS.find((x) => x.label === b)?.giftCard);
  const nonGeneric = relBrands.filter((b) => !['추가 데이터', '요금 면제'].includes(b));
  // 관련 공식 섹션에 다른 종류만 보이면 '공식에는 …'으로 알려 준다(자동으로 바꾸지 않음)
  const out = (label, source) => ({ label, source, candidates, officialOther: nonGeneric.length && !nonGeneric.includes(label) && !(label === '상품권' && gift(nonGeneric).length) ? nonGeneric : [] });

  if (fromName.length) return out(fromName[0], '쌀먹 이름');
  if (['네이버페이', 'M마켓 포인트'].includes(medium)) return out(medium, '쌀먹 종류');
  if (medium === '상품권') {
    const g = gift(relBrands).length ? gift(relBrands) : gift(allBrands);
    if (g.length === 1) return out(g[0], '공식 글자');
    return out('상품권', '쌀먹 종류');
  }
  if (nonGeneric.length === 1) return out(nonGeneric[0], '공식 글자');
  if (medium && medium !== '기타') return out(medium, '쌀먹 종류');
  return out('기타', '기본');
}
