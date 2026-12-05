// 대기 요금제(쌀먹 행사가 없을 때 몇 달 머무는 청구 요금 100원 이하 요금제) — 앱·수집기 공용.
// 출처: 알뜰폰허브(mvnohub.kr, 과기정통부·KAIT 운영) 요금제 목록. 페이백으로 만든 '체감 0원'은 다루지 않는다.

export const WAIT_MAX_FEE = 100;
export const HUB_PAGE = (id) => `https://www.mvnohub.kr/product/products/${id}.do`;
const NETS = { SKT: 'SKT', KT: 'KT', LGU: 'LG U+' };

const int = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));
const str = (v, n = 80) => (v === null || v === undefined ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, n) || null);

/** 허브 요금제 1건 → 앱에 쓰는 모양(공개 정보만) */
export function normalizeHubPlan(x) {
  const id = int(x?.productId);
  if (id === null) return null;
  const dataAfter = str(x?.dataAfter, 20);
  const data = x?.dataUnlimited ? '무제한' : x?.data !== null && x?.data !== undefined ? `${x.data}${x.dataUnit ?? 'GB'}` : null;
  return {
    id,
    brand: str(x?.partnerName, 40) ?? '(브랜드 없음)',
    net: NETS[x?.networkOperator] ?? str(x?.networkOperator, 10),
    gen: str(x?.networkProtocol, 10),
    name: str(x?.productName, 80) ?? '(이름 없음)',
    fee: int(x?.monthlyPaymentFee),
    months: int(x?.contractDiscountPeriod),
    after: int(x?.baseMonthlyFee),
    data: data && dataAfter && /^\d/.test(dataAfter) && !/^0/.test(dataAfter) ? `${data}+${dataAfter}` : data,
    call: x?.callUnlimited ? '무제한' : int(x?.call) !== null ? `${int(x.call)}분` : null,
    sms: x?.smsUnlimited ? '무제한' : int(x?.sms) !== null ? `${int(x.sms)}건` : null,
    hubOnly: Boolean(x?.isHubOnly),
    url: HUB_PAGE(id),
  };
}

/** 'YYYY-MM' + n개월 */
function addYm(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** 이번 달 가입하면 할인 요금이 끝나는 달(마지막 할인 달). 가입 달을 1개월차로 셈 — 통신사마다 다를 수 있어 '대략' */
export function discountUntil(today, months) {
  if (!months || !/^\d{4}-\d{2}/.test(today ?? '')) return null;
  return addYm(today.slice(0, 7), months - 1);
}

/**
 * 고르기·정렬. net: 'all'|'SKT'|'KT'|'LG U+', minMonths: 숫자, sort: 'months'(할인 길게)|'after'(할인 뒤 싸게)|'fee'(청구 싸게)
 */
export function filterWait(items, { net = 'all', minMonths = 0, sort = 'months', q = '' } = {}) {
  const kw = String(q ?? '').trim();
  const list = (items ?? []).filter((x) => (net === 'all' || x.net === net) && (x.months ?? 0) >= minMonths && (!kw || `${x.brand} ${x.name}`.includes(kw)));
  const by = {
    months: (a, b) => (b.months ?? 0) - (a.months ?? 0) || (a.after ?? 1e9) - (b.after ?? 1e9) || a.fee - b.fee,
    after: (a, b) => (a.after ?? 1e9) - (b.after ?? 1e9) || (b.months ?? 0) - (a.months ?? 0) || a.fee - b.fee,
    fee: (a, b) => a.fee - b.fee || (b.months ?? 0) - (a.months ?? 0) || (a.after ?? 1e9) - (b.after ?? 1e9),
  }[sort] ?? (() => 0);
  return list.sort(by);
}

// ── 내 회선과 연결: 같은 통신사(브랜드)·같은 망끼리는 번호이동이 안 됨 ──
const NET_OF_LINE = { 'SKT 알뜰폰': 'SKT', 'KT 알뜰폰': 'KT', 'U+ 알뜰폰': 'LG U+' };
const BRAND_ALIAS = { 케이티스카이라이프: '스카이라이프', kt스카이라이프: '스카이라이프', lg헬로모바일: '헬로모바일', 'u+유모바일': '유모바일', sk7모바일: '세븐모바일', sk세븐모바일: '세븐모바일', 세븐모바일: '세븐모바일' };
function brandKeys(name) {
  const raw = String(name ?? '').toLowerCase();
  const parts = [raw.replace(/\(.*?\)/g, ''), ...[...raw.matchAll(/\(([^)]*)\)/g)].map((m) => m[1])];
  return parts.map((x) => x.replace(/\s+/g, '').replace(/망$/, '')).filter((x) => x.length >= 2).map((x) => BRAND_ALIAS[x] ?? x);
}
/** 회선의 알뜰폰 망('KT 알뜰폰' 등) → 허브 망 이름. 통신 3사 직접 가입이면 null(어느 알뜰폰으로든 이동 가능) */
export const lineNet = (network) => NET_OF_LINE[network] ?? null;
/** 이 요금제로 이 회선을 옮길 수 없는가(같은 브랜드·같은 망) */
export function blockedFor(item, { carrier, network } = {}) {
  const net = lineNet(network);
  if (!net || !carrier || item.net !== net) return false;
  const a = brandKeys(carrier);
  const b = brandKeys(item.brand);
  return a.some((x) => b.some((y) => x === y || (x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x)))));
}
