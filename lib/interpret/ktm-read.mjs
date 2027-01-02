// KT M모바일 규칙 판독(2027-01-02, AI 안 씀)
//   행사 페이지에는 요금제 이름·요금만 글자로 있고 코드 혜택은 그림에만 있는 일이 많음.
//   공식 요금제 화면(data/ktmplans.json)에는 요금제마다 "이벤트코드 'M' 입력 시 2.5만원 x 8개월" · "친구초대ID 입력 시 5천원 X 6개월"이 글자로 있음.
//   → 행사 글에서 요금제 이름을 찾아 요금제 화면의 요금·혜택을 붙임. 행사가 자기 코드(쯔양·롱타임)를 쓰면 그 코드로.
// 순수 모듈 — tests/ktm-read.test.mjs.
import { money } from './free-read.mjs';

const MONEY = String.raw`[\d.,]+\s*(?:만(?:\s*\d\s*천)?|천)?\s*원`;
const sq = (s) => String(s ?? '').replace(/\s+/g, '');
const SEG = new RegExp(`(${MONEY})\\s*[xX×*]\\s*(\\d+)\\s*개월`, 'g');
/** '2.5만원 X 6개월 + 2만원 X 2개월' → [{perMonth, months}] */
export const segments = (t) => [...String(t ?? '').matchAll(SEG)].map((m) => ({ perMonth: money(m[1]), months: Number(m[2]) })).filter((s) => s.perMonth && s.months);

/** 'M' 코드·친구초대 첫 지급: 공식 글자에는 없고 비교 사이트(쌀먹을 부탁해, 2027-01-02 확인)에 '가입 2개월 뒤부터 매월 말' */
const M_WHEN = '가입 2개월 뒤부터 매월 말';

/** 글자 줄에서 요금제 이름 찾기: 줄이 그 이름으로 시작하는 것 중 가장 긴 이름 */
function planOf(line, items) {
  const l = sq(line);
  let best = null;
  for (const p of items) { const n = sq(p.name); if (n.length >= 5 && l.startsWith(n) && /^(?:월?[\d,]+원)?$/.test(l.slice(n.length)) && (!best || n.length > sq(best.name).length)) best = p; }
  return best;
}

const feeOf = (x) => { const m = /(?:^|[\s/])(?:월\s*)?(\d{1,3}(?:,\d{3})+)원$/.exec(x); return m ? Number(m[1].replace(/,/g, '')) : null; };

const BONUS = [[/쿠팡/, /쿠팡/], [/밀리/, /밀리/], [/PAY쿠폰/, /N\s?페이|네이버\s?페이|N\s?pay/i], [/웨이브/, /웨이브/], [/모아진/, /모아진|매거진/], [/CU/, /CU/]];
const bonusIn = (name, text) => BONUS.some(([n, t]) => n.test(name) && t.test(text));

/** 행사가 쓰는 이벤트 코드(없으면 null) */
export function eventCode(lines) {
  const t = lines.join('\n');
  return /이벤트\s*코드(?:란)?(?:에|는|:)?\s*['‘"]([^'’"\n]{1,10})['’"]/.exec(t)?.[1] ?? /이벤트\s*코드\s*:?\s*([A-Z가-힣]{1,8})\s*(?:입력|←|$)/m.exec(t)?.[1] ?? null;
}

/**
 * 요금제 화면 목록에 없는 요금제를 행사 글의 표로 읽기(934 초알뜰): 이름 / 데이터:1GB / 음성:100분 / 문자:100건 / 월 2,900원.
 * 위쪽 배너 '핫딜 … 3만원(3대 마트 쿠폰 + 네이버페이 포인트) / 데이터 2GB / 월 2,900원'은 표와 요금이 다른 별도 상품이라 따로 적음.
 */
export function readCards(L) {
  const plans = [];
  for (let i = 0; i + 4 < L.length; i++) {
    if (!/^데이터\s*:/.test(L[i + 1]) || !/^음성\s*:/.test(L[i + 2]) || !/^문자\s*:/.test(L[i + 3])) continue;
    const fee = feeOf(L[i + 4]);
    if (fee && !plans.some((p) => p.name === L[i])) plans.push({ name: L[i], fee, feeNote: null, code: null });
  }
  if (!plans.length) return null;
  const benefits = []; const warnings = [];
  for (let i = 0; i + 2 < L.length; i++) {
    const g = /^(\d+(?:\.\d+)?)\s*만원\s*\((.+)\)$/.exec(L[i]);
    const gb = /^데이터\s+(\d+(?:\.\d+)?GB\+?)$/.exec(L[i + 1])?.[1];
    const fee = feeOf(L[i + 2]);
    if (!g || !gb || !fee) continue;
    const head = L.slice(0, i).find((l) => /핫딜|이벤트/.test(l)) ?? '배너 상품';
    const name = `${head.replace(/\s*(?:0원\s*)?이벤트.*$/, '')} ${gb}`;
    const total = Math.round(Number(g[1]) * 1e4);
    plans.unshift({ name, fee, feeNote: '행사 글 위쪽 배너', code: null });
    benefits.push({ name: `${g[2]} ${total.toLocaleString('ko-KR')}원`, medium: '쿠폰', perMonth: total, months: 1, total, plans: [name], friend: false, condition: 'other', need: [], when: null, note: '배너에 적힌 합계. 지급 시기·조건과 쿠폰별 금액이 글에 없어 월 이득에는 넣지 않음' });
    warnings.push(`'${name}' 사은품의 마트 쿠폰·네이버페이 비율이 글에 없음 — 공식 페이지 확인`);
  }
  return { plans, benefits, warnings };
}

/**
 * @param {object} ex 공식 페이지에서 뽑은 것
 * @param {{items: object[]}} ctx items: data/ktmplans.json의 items(name·fee·groups)
 */
export function readKtm(ex, { items = [] } = {}) {
  const L = (ex.sections ?? []).flatMap((s) => s.lines.map((l) => String(l).replace(/\s+/g, ' ').trim()));
  const warnings = [];
  const head = `${ex.title ?? ''}\n${L.slice(0, 40).join('\n')}`;
  const found = new Map();
  for (const [i, l] of L.entries()) {
    const p = planOf(l, items);
    if (!p || found.has(p.name)) continue;
    found.set(p.name, p);
    // 가까운 줄에 여러 금액(코드 혜택·체감가·요금)이 섞여 있어, 요금제 화면의 요금이 하나도 없을 때만 알림
    const near = [l, ...L.slice(i + 1, i + 12)].map(feeOf).filter((n) => n !== null);
    if (near.length && p.fee !== null && !near.includes(p.fee)) warnings.push(`'${p.name}' 행사 글에 요금제 화면의 요금(월 ${p.fee.toLocaleString('ko-KR')}원)이 없음 — 행사 글 월 ${near[0].toLocaleString('ko-KR')}원`);
  }
  // 이름 없이 '최대 22GB 무제한 / 7GB+최대1Mbps … / 17,600원'으로 적힌 행사: 기본 데이터와 요금이 둘 다 맞는 요금제가 딱 하나일 때만
  for (const [i, l] of L.entries()) {
    const gb = /^(?:데이터\s*:\s*)?(\d+(?:\.\d+)?)GB\+\s*(?:일\s*2GB\s*\+\s*)?최대/.exec(l)?.[1];
    if (!gb) continue;
    const fee = L.slice(i, i + 6).map(feeOf).find((n) => n !== null);
    if (!fee) continue;
    // 키즈·시니어는 같은 데이터·요금이 많아 이름으로만 찾음. 여럿이면 행사 글에 나오는 덤(쿠팡캐시·밀리·PAY쿠폰 …)으로 고름
    let hit = items.filter((p) => p.fee === fee && !/키즈|시니어/.test(p.name) && new RegExp(`(?<![\\d.])${gb.replace('.', '\\.')}GB\\+`).test(p.name));
    if (hit.length > 1) { const byBonus = hit.filter((p) => bonusIn(p.name, head)); if (byBonus.length) hit = byBonus; }
    if (hit.length === 1) found.set(hit[0].name, hit[0]);
    else if (![...found.values()].some((p) => p.fee === fee)) warnings.push(`'${gb}GB+ 월 ${fee.toLocaleString('ko-KR')}원' 요금제를 하나로 정하지 못함(${hit.length}개)`);
  }
  if (!found.size) {
    const own = readCards(L);
    if (own) return { status: 'accept', reasons: [], warnings: [...own.warnings, '공식 요금제 화면에 없는 요금제라 행사 글의 표만으로 읽음'], read: { plans: own.plans, benefits: own.benefits } };
  }
  if (!found.size) return { status: 'defer', reasons: ['행사 글에서 공식 요금제 이름을 찾지 못함'], warnings, read: null };

  const code = eventCode(L);
  const pageSegs = L.flatMap((l) => segments(l));
  const kidsNpay = L.some((l) => /네이버페이.*[xX×]\s*\d+\s*개월/.test(l));
  const groups = new Map(); // 같은 혜택끼리 요금제를 모음
  const put = (b, plan) => { const k = JSON.stringify([b.name, b.perMonth, b.months, b.after ?? '']); if (!groups.has(k)) groups.set(k, { ...b, plans: [] }); groups.get(k).plans.push(plan); };
  for (const p of found.values()) {
    for (const l of (p.groups ?? []).flatMap((g) => g.lines)) {
      const own = /이벤트\s*코드\s*['‘]([^'’]+)['’]/.exec(l.text)?.[1];
      if (own) {
        let segs = segments(l.text);
        const total = segs.length ? segs.reduce((a, s) => a + s.perMonth * s.months, 0) : l.total;
        if (!segs.length) segs = pageSegs.filter((s) => s.perMonth * s.months === total).slice(0, 1); // '48만원'만 적힌 롱타임: 행사 글의 '2만원 X 24개월'
        // 행사 전용 코드(쯔양)인데 요금제 화면은 'M'으로 적힘: 금액이 같을 때만 코드 이름을 바꿔 적음(코드는 하나만 쓸 수 있음)
        const special = code && code !== own;
        const same = special && segs.length && pageSegs.some((s) => s.perMonth === segs[0].perMonth && s.months === segs[0].months);
        const c = same ? code : own;
        const kids = /키즈/.test(p.name);
        const medium = kids ? '네이버페이' : '포인트';
        const base = { medium, condition: 'none', friend: false, need: ['code', ...(/셀프개통/.test(l.text) ? ['selfopen'] : [])], code: c, when: own === 'M' ? M_WHEN : '익월 말부터 매월', note: `가입신청서 이벤트코드에 '${c}' 입력 · 공식 요금제 화면에서${kids && !kidsNpay ? ' · 네이버페이인지는 키즈 행사 글 기준' : ''}` };
        if (!segs.length) { put({ ...base, name: `이벤트코드 [${c}] ${kids ? '네이버페이' : 'M마켓 포인트'}`, perMonth: null, months: null, total }, p.name); continue; }
        let prev = null;
        for (const s of segs) {
          const b = { ...base, name: `이벤트코드 [${c}] ${kids ? '네이버페이' : 'M마켓 포인트'} ${s.perMonth.toLocaleString('ko-KR')}원×${s.months}`, perMonth: s.perMonth, months: s.months, total: s.perMonth * s.months, ...(prev ? { after: prev } : {}) };
          put(b, p.name); prev = b.name;
        }
        if (special && !same) warnings.push(`행사 코드는 '${code}'인데 요금제 화면에는 '${own}' 코드 혜택만 있음 — '${p.name}'`);
      } else if (/친구초대/.test(l.text)) {
        const s = segments(l.text)[0];
        if (s) put({ name: `친구초대 ID M마켓 포인트 ${s.perMonth.toLocaleString('ko-KR')}원×${s.months}`, medium: '포인트', perMonth: s.perMonth, months: s.months, total: s.perMonth * s.months, condition: 'friend', friend: true, need: ['friend'], when: M_WHEN, note: '추천인 ID 입력 · 본인 명의 추천 안 됨' }, p.name);
      }
    }
    const bonus = /\((.+)\)\s*$/.exec(p.name)?.[1];
    if (bonus) {
      const amt = Number((/(\d[\d,]*)\s*(?:P|원)/.exec(bonus)?.[1] ?? '').replace(/,/g, '')) || null;
      // 네이버페이 쿠폰·쿠팡캐시: 30일 쓴 다음 날부터 요금제를 쓰는 동안 매월(공식 1012·1830) — 계산은 24번까지
      put({ name: `요금제 혜택: ${bonus}`, medium: amt ? '쿠폰' : '현물', perMonth: amt, months: amt ? 24 : null, total: amt ? amt * 24 : null, condition: 'none', friend: false, need: [], when: amt ? '가입 1개월 뒤부터 매월' : '매월', note: amt ? '30일 쓸 때마다 지급, 30일 안에 등록 · 요금제를 쓰는 동안 계속(계산은 24번까지)' : '요금제를 쓰는 동안' }, p.name);
    }
  }
  if (L.some((l) => /바로배송\/?바로유심|바로유심/.test(l)) && code) warnings.push('행사 글에 바로유심 2만원 문구가 남아 있으나 지금도 주는지 확인 필요 — 계산에 넣지 않음');
  const plans = [...found.values()].map((p) => ({ name: p.name, fee: p.fee ?? null, feeNote: null, code: p.cd ?? null }));
  return { status: 'accept', reasons: [], warnings, read: { plans, benefits: [...groups.values()] } };
}
