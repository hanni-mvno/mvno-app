// '옮길 곳' 한 목록(2027-01-02 하니 님: 행사·대기를 나누지 말고 합쳐서 위에서 거르기).
// 쌀먹 행사와 0원대 요금제를 같은 모양(항목 + 요금제 줄)으로 바꿔 함께 거르고 정렬한다. 화면(DOM)을 모르는 순수 모듈.
// 거르는 기준은 모요·알닷(데이터·소진 시 속도·통화량·할인 기간·통신망·통신사)을 따르고, 쌀먹 금액·내 회선을 더했다.
import { blockedFor, brandKeys, lineNet, WAIT_ZERO } from './waitplans.mjs';

/** 매일 주는 데이터는 30일치로 셈('11GB + 매일 2GB' = 71GB — 통신사들이 부르는 이름과 같음) */
const DAYS = 30;
/** 요금제 이름·데이터 글자 → 한 달 데이터(GB). 모르면 null. 여러 개 적혀 있으면 맨 앞 것 */
export function gbOf(text) {
  const t = String(text ?? '').replace(/,/g, '');
  const daily = /(?:매일|일)\s*(\d+(?:\.\d+)?)\s*GB/.exec(t);
  const rest = daily ? t.replace(daily[0], ' ') : t;
  const base = /(\d+(?:\.\d+)?)\s*(GB|MB)/i.exec(rest);
  if (!daily && !base) return null;
  const n = base ? Number(base[1]) / (/mb/i.test(base[2]) ? 1000 : 1) : 0;
  return Math.round((n + (daily ? Number(daily[1]) * DAYS : 0)) * 100) / 100;
}
/** 데이터를 다 쓴 뒤 속도(kbps). 적혀 있지 않으면 null */
export function kbpsOf(text) {
  const m = /(\d+(?:\.\d+)?)\s*([MK])bps/i.exec(String(text ?? ''));
  return m ? Math.round(Number(m[1]) * (/m/i.test(m[2]) ? 1000 : 1)) : null;
}
/** 통화량(분). 무제한은 Infinity, 모르면 null */
export function callOf(text) {
  const t = String(text ?? '');
  const m = /(\d[\d,]*)\s*분/.exec(t);
  if (m) return Number(m[1].replace(/,/g, ''));
  return /통화\s*(맘껏|맘편히|기본|무제한)|^무제한$|모두다\s*맘껏|DATA\s*걱정없는/i.test(t) ? Infinity : null;
}

// 같은 통신사를 곳마다 다르게 적음(KT엠모바일·KT M모바일, LG헬로모바일·헬로모바일…) → 한 이름으로
const SHOW = { 헬로모바일: '헬로모바일', 유모바일: '유모바일', 엠모바일: 'KT M모바일', 세븐모바일: 'SK 7모바일', 스카이라이프: 'KT스카이라이프', 에이모바일: '에이모바일', 웰: '웰(WELL)' };
/** 한 번이라도 쌀먹이 나온 곳(집중 관리) — 통신사 고르기에서 늘 앞에 */
export const MAIN_CARRIERS = ['유모바일', 'KT M모바일', '헬로모바일', 'SK 7모바일', '우리WON모바일'];
export function carrierOf(name) {
  const k = brandKeys(name);
  return k.map((x) => SHOW[x]).find(Boolean) ?? (String(name ?? '').replace(/\(.*?\)/g, '').trim() || '통신사 모름');
}
/** 행사 통신사의 망. 헬로는 망이 여럿이라 모름(null) */
const NET_OF_EVENT = { umobile: 'LG U+', wooriwon: 'LG U+', sk7mobile: 'SKT', ktmmobile: 'KT' };

const plan = (o) => ({ name: '', fee: null, gb: null, kbps: null, call: null, gain: null, months: null, ...o });
/** 쌀먹 행사 → 항목. plans: [{ name, fee, gain(월 이득), months(유지 개월) }] */
export function eventMove({ slug, carrier, title, start = '', npay = false, mine = false, isNew = false, code = '', id = '', end = '', plans = [], src = null }) {
  return {
    kind: 'event', carrier: carrierOf(carrier), net: NET_OF_EVENT[slug] ?? null, title: title ?? '', start, npay, mine, isNew, code, id, end, src,
    plans: plans.map((p) => plan({ ...p, gb: gbOf(p.name), kbps: kbpsOf(p.name), call: callOf(p.name), gen: /5G/i.test(p.name) ? '5G' : null })),
  };
}
// ── 같은 행사 묶기(2027-01-02 하니 님: 찐 쌀먹은 이벤트 게시물·이벤트 코드에 따라 묶인다) ──
/**
 * 요금제가 어느 행사에 드는지. benefits: 그 요금제에 걸리는 혜택 [{ name, medium, months, friend, counted(기본 분류가 넣기) }]
 *  code 이벤트 코드(여럿이면 '+') / bonus 코드와 따로 한 번 더 주는 사은품(현대홈쇼핑 추가 5만원) — 있으면 별도 행사
 *  own 코드 없이 그 글에서만 주는 사은품이 있음 → 글 하나가 한 행사
 */
export function dealOf(benefits) {
  const codes = new Set(); const bonus = new Set(); let own = false;
  for (const b of benefits ?? []) {
    const code = /코드\s*\[([^\]]+)\]/.exec(b.name ?? '')?.[1]?.trim();
    if (code) { codes.add(code); continue; }
    // 친구초대·요금제에 늘 붙는 쿠폰은 어느 글이나 같으므로 행사를 가르지 않음
    if (b.friend || !b.counted || b.medium === '쿠폰팩' || /^요금제 혜택/.test(b.name ?? '')) continue;
    own = true;
    if (b.months === 1) bonus.add(b.name.replace(/\s*\(.*?\)/g, '').trim());
  }
  return { code: [...codes].sort().join('+'), bonus: [...bonus].sort().join('+'), own };
}
/**
 * 행사 글 여러 개 → 행사(통신사 + 기간 + 추가 사은품, 없으면 코드). 한 글의 요금제가 서로 다른 코드를 쓰면 나뉘어 들어간다.
 * @param {object[]} posts eventMove 항목(id, end와 plans[].deal이 있는 것)
 * @returns {object[]} posts(글 목록)와 plans(같은 요금제는 하나, post = 대표 글)를 가진 항목
 */
export function groupEvents(posts) {
  const groups = new Map();
  for (const m of posts) for (const p of m.plans) {
    const d = p.deal ?? {};
    // 추가 사은품 행사는 코드가 안 되는 요금제(현대홈쇼핑 1GB)도 같은 행사
    const what = d.bonus ? `b:${d.bonus}` : d.code ? `c:${d.code}` : d.own ? `p:${m.id}` : 'plain';
    const key = [m.carrier, m.start, m.end ?? '', what].join('/');
    if (!groups.has(key)) groups.set(key, { key, code: d.code ?? '', plain: what === 'plain', by: new Map() });
    groups.get(key).code ||= d.code ?? '';
    const g = groups.get(key).by;
    if (!g.has(m)) g.set(m, []);
    g.get(m).push(p);
  }
  return [...groups.values()].map((g) => {
    // 대표 글: 이 행사 요금제가 많이 든 글 → 다른 행사 요금제가 덜 섞인 글
    const list = [...g.by.entries()].sort(([a, x], [b, y]) => y.length - x.length || (a.plans.length - x.length) - (b.plans.length - y.length)).map(([m]) => m);
    const plans = new Map();
    for (const m of list) for (const p of g.by.get(m)) {
      const k = `${p.name}|${p.fee}`; const old = plans.get(k);
      const words = `${old?.words ?? ''} ${m.title}`;
      if (!old || (p.gain ?? -Infinity) > (old.gain ?? -Infinity)) plans.set(k, { ...p, post: m, words }); else old.words = words;
    }
    const top = list[0];
    return { kind: 'event', key: g.key, carrier: top.carrier, net: top.net, title: top.title, start: top.start, end: top.end, code: g.code, plain: g.plain,
      npay: [...plans.values()].some((p) => p.npay), mine: list.some((m) => m.mine), isNew: list.every((m) => m.isNew), src: top.src, posts: list, plans: [...plans.values()] };
  });
}

/** 0원대 요금제(봇 목록 한 줄) → 항목 */
export function planMove(x) {
  return {
    kind: 'plan', carrier: carrierOf(x.brand), net: x.net ?? null, title: x.name, start: '', npay: (x.perks ?? []).some((p) => /네이버\s*페이|n\s*pay/i.test(p)), mine: false, isNew: Boolean(x.isNew || x.changes?.length), src: x, zero: x.fee <= WAIT_ZERO,
    plans: [plan({ name: x.name, fee: x.fee, gb: gbOf(x.data) ?? x.gb ?? null, kbps: kbpsOf(x.data) ?? (x.data ? 0 : null), call: callOf(x.call), gen: x.gen ?? null, gain: -x.monthly, months: x.months ?? Infinity })],
  };
}

/** 거르기 기본값(= 전체). min이 null이면 금액으로 거르지 않음 */
export const NO_FILTER = { kind: 'all', carriers: [], min: null, gb: 0, kbps: 0, call: 0, months: 0, net: '', gen: '', npay: false, fresh: false, mine: false, q: '' };
const planOk = (p, f) => (!f.npay || p.npay !== false) && (f.min === null || (p.gain !== null && p.gain >= f.min)) && (!f.gb || (p.gb !== null && p.gb >= f.gb)) && (!f.kbps || (p.kbps !== null && p.kbps >= f.kbps))
  && (!f.call || (p.call !== null && p.call >= f.call)) && (!f.months || (p.months !== null && p.months >= f.months)) && (!f.gen || p.gen === f.gen);
/** 조건에 쓰는 값을 몰라서 빠진 것인지(모르는 값만 빼면 맞음) */
const maybe = (p, f) => planOk({ ...p, gain: p.gain ?? Infinity, gb: p.gb ?? Infinity, kbps: p.kbps ?? Infinity, call: p.call ?? Infinity, months: p.months ?? Infinity, gen: p.gen ?? f.gen }, f);

function hasWords(q, text) {
  const words = String(q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hay = text.toLowerCase();
  return words.every((w) => hay.includes(w));
}
/** 요금제 값과 상관없는 조건(종류·통신사·망·네이버페이·새것·내가 확정·검색) — 금액을 모르는 행사와 끝난 행사 칸에도 씀 */
export function baseOk(m, filter = {}) {
  const f = { ...NO_FILTER, ...filter };
  if (f.kind === 'event' ? m.kind !== 'event' : f.kind === 'zero' && !m.zero) return false;
  if (f.carriers.length && !f.carriers.includes(m.carrier)) return false;
  if (f.net && m.net && m.net !== f.net) return false; // 망을 모르는 행사(헬로)는 빼지 않음
  if ((f.npay && !m.npay) || (f.fresh && !m.isNew) || (f.mine && !m.mine)) return false;
  return hasWords(f.q, `${m.carrier} ${m.title} ${m.src?.brand ?? ''} ${m.code ?? ''} ${m.plans.map((p) => `${p.name} ${p.words ?? ''}`).join(' ')}`);
}

/** 이 회선에서 옮길 수 있는지: 'no' 같은 통신사·같은 망 / 'check' 같은 통신사인데 망을 모름 / 'ok' */
export function moveCheck(m, line) {
  if (!line) return 'ok';
  if (m.net) return blockedFor({ brand: m.carrier, net: m.net }, line) ? 'no' : 'ok';
  const net = lineNet(line.network);
  return net && blockedFor({ brand: m.carrier, net }, line) ? 'check' : 'ok';
}

/**
 * 거르기. 한 행사에 요금제가 여럿이면 조건에 맞는 것 중 이득이 가장 큰 요금제로 보여 준다(pick).
 * @returns {{rows: {m: object, pick: object, move: string}[], unknown: number, blocked: number}} unknown = 데이터·통화량 등이 적혀 있지 않아 빠진 개수
 */
export function filterMoves(items, filter = {}, line = null) {
  const f = { ...NO_FILTER, ...filter };
  const rows = []; let unknown = 0; let blocked = 0;
  for (const m of items) {
    if (!baseOk(m, f)) continue;
    // 묶은 행사를 검색하면 그 말이 든 글·요금제만(교보문고를 찾았는데 다른 요금제가 나오지 않게)
    const plans = m.posts ? m.plans.filter((p) => hasWords(f.q, `${m.carrier} ${m.code} ${p.name} ${p.words}`)) : m.plans;
    const fit = plans.filter((p) => planOk(p, f));
    if (!fit.length && !m.plans.length && m.always) { rows.push({ m, move: 'ok', pick: null }); continue; }
    if (!fit.length) { if (plans.some((p) => maybe(p, f))) unknown++; continue; }
    const move = moveCheck(m, line);
    if (move === 'no') { blocked++; continue; }
    rows.push({ m, move, pick: fit.reduce((a, b) => ((b.gain ?? -Infinity) > (a.gain ?? -Infinity) ? b : a)) });
  }
  return { rows, unknown, blocked };
}

const num = (v, none = -Infinity) => (v === null || v === undefined ? none : v);
/** 정렬: gain 월 이득 큰 순 / gb 데이터 많은 순 / months 오래 쓰는 순 / date 최신 행사 순(요금제는 뒤) */
export function sortMoves(rows, by = 'gain') {
  const d = (a, b) => (a === b ? 0 : a > b ? 1 : -1); // Infinity끼리 빼면 NaN이라 비교로
  const gain = (a, b) => d(num(b.pick?.gain), num(a.pick?.gain));
  const gb = (a, b) => d(num(b.pick?.gb), num(a.pick?.gb));
  const months = (a, b) => d(num(b.pick?.months), num(a.pick?.months));
  const date = (a, b) => d(b.m.start, a.m.start);
  const order = { gain: [gain, months, gb], gb: [gb, gain], months: [months, gain], date: [date, gain] }[by] ?? [gain];
  return [...rows].sort((a, b) => { for (const f of order) { const r = f(a, b); if (r) return r; } return 0; });
}

/** 통신사별 개수: 집중 관리 다섯 곳 먼저, 나머지는 많은 순 */
export function carrierCounts(items) {
  const n = new Map();
  for (const m of items) n.set(m.carrier, (n.get(m.carrier) ?? 0) + 1);
  const at = (c) => (MAIN_CARRIERS.indexOf(c) + 1) || 99;
  return [...n.entries()].map(([name, count]) => ({ name, count, main: at(name) < 99 })).sort((a, b) => at(a.name) - at(b.name) || b.count - a.count || a.name.localeCompare(b.name, 'ko'));
}

/** 저장해 둔 거르기를 지금 쓰는 모양으로(모르는 값은 버림) */
export function cleanFilter(x) {
  const out = { ...NO_FILTER };
  for (const [k, v] of Object.entries(x && typeof x === 'object' ? x : {})) {
    if (!(k in NO_FILTER) || k === 'q') continue;
    if (k === 'carriers') out.carriers = Array.isArray(v) ? v.filter((c) => typeof c === 'string') : [];
    else if (k === 'min') out.min = Number.isFinite(v) ? v : null;
    else if (typeof v === typeof NO_FILTER[k]) out[k] = v;
  }
  return out;
}
