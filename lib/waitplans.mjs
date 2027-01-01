// 대기 요금제(쌀먹 행사가 없을 때 몇 달 머무는 0원대 요금제) — 목록은 zero-bot이 알닷·KT 마이알뜰폰·모요에서 모아
// 비공개 저장소에 올린 것을 폰이 직접 받는다(세 사이트 약관의 유통 제한 때문에 이 공개 저장소에는 목록을 두지 않음).

export const WAIT_OWNER = 'hanni-mvno';
export const WAIT_REPO = 'mvno-archive';
export const WAIT_API = `https://api.github.com/repos/${WAIT_OWNER}/${WAIT_REPO}/contents/wait.json?ref=wait`;
/** 읽기 전용 열쇠를 만드는 GitHub 화면(이름·대상·권한이 미리 채워짐. 저장소 고르기는 직접) */
export const WAIT_KEY_PAGE = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: 'mvno-app wait', description: 'read wait list only', target_name: WAIT_OWNER, expires_in: '366', contents: 'read' })}`;
/** 이 금액(월)까지 '0원 요금제': 0원·10원·100원(부가세 포함 110원) */
export const WAIT_ZERO = 110;
export const WAIT_STALE_H = 36; // 하루 한 번 모으므로 이보다 오래되면 봇이 멈춘 것

/** 받기 실패 → 사람이 할 일 */
export function waitError(status) {
  if (status === 401) return '열쇠가 틀렸거나 기간이 끝났습니다. 새 열쇠를 만들어 다시 넣어 주세요.';
  if (status === 403 || status === 404) return `열쇠는 있지만 목록을 볼 수 없습니다. 열쇠를 만들 때 저장소 ${WAIT_REPO}를 골랐는지 확인해 주세요.`;
  if (!status) return '인터넷에 연결되지 않아 새로 받지 못했습니다.';
  return `GitHub가 목록을 주지 않았습니다(${status}). 잠시 뒤 다시 해 주세요.`;
}
/** 받은 글이 앱이 쓰는 목록인지 확인. 링크는 https만 남김 */
export function readWait(json) {
  if (json?.version !== 2 || !Array.isArray(json.items)) return null;
  const items = json.items.filter((x) => x && typeof x.name === 'string' && Number.isFinite(x.fee)).map((x) => ({ ...x, places: (x.places ?? []).filter((p) => /^https:\/\//.test(p?.url ?? '')) }));
  return { ...json, items };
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
 * 고르기·정렬. show: 'all'|'zero'(0원 요금제)|'gain'(이득)|'new'(새로·바뀜), net: 'all'|'SKT'|'KT'|'LG U+', minMonths·minGb: 숫자,
 * freeCall: 통화 무제한만, sort: 'gain'(월 이득 큰 순)|'months'(오래 쓰는 순)|'after'(끝난 뒤 싼 순). months가 없으면 평생 요금 — 기간은 hold(계산에 쓴 개월)로 봄
 */
export function filterWait(items, { show = 'all', net = 'all', minMonths = 0, minGb = 0, freeCall = false, sort = 'gain', q = '' } = {}) {
  const kw = String(q ?? '').trim().toLowerCase();
  const span = (x) => x.months ?? 99;
  const after = (x) => x.after ?? (x.months ? 1e9 : x.fee);
  const list = (items ?? []).filter((x) => (show === 'all' || (show === 'zero' ? x.fee <= WAIT_ZERO : show === 'gain' ? x.monthly < 0 : Boolean(x.isNew || x.changes?.length)))
    && (net === 'all' || x.net === net) && span(x) >= minMonths && (x.gb ?? 0) >= minGb && (!freeCall || x.call === '무제한') && (!kw || `${x.brand} ${x.name}`.toLowerCase().includes(kw)));
  const by = {
    gain: (a, b) => a.monthly - b.monthly || span(b) - span(a) || (b.gb ?? 0) - (a.gb ?? 0),
    months: (a, b) => span(b) - span(a) || a.monthly - b.monthly,
    after: (a, b) => after(a) - after(b) || a.monthly - b.monthly,
  }[sort] ?? (() => 0);
  return list.sort(by);
}

// ── 내 회선과 연결: 같은 통신사(브랜드)·같은 망끼리는 번호이동이 안 됨 ──
const NET_OF_LINE = { 'SKT 알뜰폰': 'SKT', 'KT 알뜰폰': 'KT', 'U+ 알뜰폰': 'LG U+' };
const BRAND_ALIAS = { 케이티스카이라이프: '스카이라이프', kt스카이라이프: '스카이라이프', lg헬로모바일: '헬로모바일', 'u+유모바일': '유모바일', sk7모바일: '세븐모바일', sk세븐모바일: '세븐모바일', 세븐모바일: '세븐모바일', a모바일: '에이모바일', well: '웰', 모빙mobing: '모빙', kt엠모바일: '엠모바일', ktm모바일: '엠모바일', 고고팩토리: '고고모바일' };
function brandKeys(name) {
  const raw = String(name ?? '').toLowerCase();
  const parts = [raw.replace(/\(.*?\)/g, ''), ...[...raw.matchAll(/\(([^)]*)\)/g)].map((m) => m[1])];
  return parts.map((x) => x.replace(/\s+/g, '').replace(/망$/, '')).filter((x) => x.length >= 2).map((x) => BRAND_ALIAS[x] ?? x);
}
/** 회선의 알뜰폰 망('KT 알뜰폰' 등) → 목록의 망 이름. 통신 3사 직접 가입이면 null(어느 알뜰폰으로든 이동 가능) */
export const lineNet = (network) => NET_OF_LINE[network] ?? null;
/** 이 요금제로 이 회선을 옮길 수 없는가(같은 브랜드·같은 망) */
export function blockedFor(item, { carrier, network } = {}) {
  const net = lineNet(network);
  if (!net || !carrier || item.net !== net) return false;
  const a = brandKeys(carrier);
  const b = brandKeys(item.brand);
  return a.some((x) => b.some((y) => x === y || (x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x)))));
}
