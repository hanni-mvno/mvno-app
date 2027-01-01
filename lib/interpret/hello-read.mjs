// 헬로모바일 규칙 판독(2027-01-02, AI 안 씀)
//   공식 페이지의 유의사항은 혜택마다 구역이 나뉘어 있고, 그림의 요금제 카드에는 요금제 번호가 붙어 있음.
//   → 혜택은 구역 글자에서, 요금제와 월 요금은 '카드의 번호 = 공식 요금제 목록의 번호'로 읽음(그림을 읽지 않음).
//   혜택마다 금액·횟수·시작 달·대상 요금제·받는 조건(need)·페이지에 적힌 기간(period)을 따로 적음.
//   기간이 지난 구역(헬로는 지난달 글이 남아 있는 일이 잦음)은 expired로 표시 → 계산에서 기본으로 뺌.
//   단 요금제에 붙은 혜택(혜택형 네이버페이·현대홈쇼핑·교보문고·외국인)은 요금제를 파는 동안 이어지므로 빼지 않고 stale(글이 지난 기간 기준)로 알림.
//   처음 보는 구역에 금액이 있으면 버리지 않고 경고로 알림.
// 화면(DOM)·파일을 모르는 순수 모듈 — tests/hello-read.test.mjs.
import { money } from './free-read.mjs';

const MONEY = String.raw`[\d.,]+\s*(?:만(?:\s*\d\s*천)?|천)?\s*원`;
const sq = (s) => String(s ?? '').replace(/\s+/g, '');
const pad = (n) => String(n).padStart(2, '0');

/** 요금제 자체에 붙은 혜택의 구역 이름 */
const PLAN_TIED = /Npay 주는 혜택형 요금제 전용 유의|현대홈쇼핑 제휴|교보문고 sam|외국인 전용요금제/;

/** 혜택을 받는 데 필요한 것 */
export const NEED_LABEL = {
  code: '프로모션 코드 입력', selfopen: '셀프개통', friend: '친구추천으로 가입', phone: '휴대폰 구매·기기등록', bundle: '결합',
  choose: '매번 선택해야 받음', member: '제휴사 회원가입', channel: '정해진 곳에서 산 유심',
};

// ── 날짜 ──
const DATE = String.raw`(?:´|')?(?:(\d{2}|\d{4})\s*(?:년|\/)\s*)?(\d{1,2})\s*(?:월|\/)\s*(\d{1,2})\s*일?`;
const RANGE = new RegExp(`${DATE}\\s*[~∼-]\\s*${DATE}`);
/**
 * '12/11 ~ 27년 1/4' · '26년 10월 16일 ~ 10월 31일' · '26/12/1~26/12/31' → { from, to }(없으면 null).
 * 연도가 없으면: 끝 연도가 있으면 그에 맞추고, 둘 다 없으면 ref(행사 시작일)에 가장 가까운 해.
 */
export function parsePeriod(text, ref) {
  const m = RANGE.exec(String(text ?? ''));
  if (!m) return null;
  const yr = (v) => (v ? (v.length === 2 ? 2000 + Number(v) : Number(v)) : null);
  let [y1, m1, d1, y2, m2, d2] = [yr(m[1]), Number(m[2]), Number(m[3]), yr(m[4]), Number(m[5]), Number(m[6])];
  if ([m1, m2].some((x) => x < 1 || x > 12) || [d1, d2].some((x) => x < 1 || x > 31)) return null;
  const wraps = m2 < m1 || (m2 === m1 && d2 < d1);
  if (y1 === null && y2 !== null) y1 = wraps ? y2 - 1 : y2;
  if (y1 === null) {
    const t = Date.parse(`${ref}T00:00:00Z`);
    const ry = Number(String(ref).slice(0, 4));
    y1 = [ry - 1, ry, ry + 1].sort((a, b) => Math.abs(Date.UTC(a, m1 - 1, d1) - t) - Math.abs(Date.UTC(b, m1 - 1, d1) - t))[0];
  }
  if (y2 === null) y2 = wraps ? y1 + 1 : y1;
  return { from: `${y1}-${pad(m1)}-${pad(d1)}`, to: `${y2}-${pad(m2)}-${pad(d2)}` };
}

// ── 요금 조건 ──
/** '15,900원 미만, 28,820원 이상' → 요금이 맞는지 보는 함수(조건이 없으면 null). 여러 개면 하나만 맞아도 됨 */
export function feeTest(text) {
  const ms = [...String(text ?? '').matchAll(/([\d,]{4,7})\s*원\s*(이상|미만)/g)].map((m) => ({ n: Number(m[1].replace(/,/g, '')), ge: m[2] === '이상' }));
  if (!ms.length) return null;
  const f = (fee) => ms.some((c) => (c.ge ? fee >= c.n : fee < c.n));
  f.text = ms.map((c) => `${c.n.toLocaleString('ko-KR')}원 ${c.ge ? '이상' : '미만'}`).join(' 또는 ');
  return f;
}

/** 구역 안에서 '제외' 줄 바로 아래 이름들 */
function excludedNames(L) {
  const i = L.findIndex((l) => /제외됩니다/.test(l) && /요금제\s*\d+\s*종/.test(l));
  const out = [];
  for (let k = i + 1; i >= 0 && k < L.length && /^\[혜택형\]/.test(L[k]); k++) out.push(L[k]);
  return out;
}
const perMonths = (t) => { const m = new RegExp(`(${MONEY})(?:씩)?\\s*(?:[*xX×]|)\\s*(\\d+)\\s*개월`).exec(t); return m ? { perMonth: money(m[1]), months: Number(m[2]) } : null; };
const first = (L, re) => L.find((l) => re.test(l)) ?? null;
const MEDIUM = (t) => (/네이버페이|Npay/i.test(t) ? '네이버페이' : /상품권/.test(t) ? '상품권' : /할인\s*쿠폰|쿠폰/.test(t) ? '쿠폰' : '기타');

/**
 * 구역 하나 → 혜택 줄들. ctx: { plans:[{name,fee}], ref }
 * 돌려줌: 혜택 배열(없으면 []), 모르는 구역이면 null
 */
function readSection(heading, L, ctx) {
  const h = heading;
  const all = ctx.plans;
  const only = (test, excl = []) => all.filter((p) => !excl.some((x) => sq(x) === sq(p.name)) && test(p)).map((p) => p.name);
  const named = (lines) => { const set = new Set(lines.map(sq)); return only((p) => set.has(sq(p.name))); };
  const mk = (b) => {
    const r = { perMonth: null, months: null, total: null, friend: false, condition: 'none', when: null, note: null, need: [], ...b };
    if (r.total === null && r.perMonth !== null && r.months !== null) r.total = r.perMonth * r.months;
    r.friend = r.condition === 'friend';
    return r;
  };
  if (/공통 유의사항|요금제 혜택 안내사항|다추천인/.test(h)) return [];

  if (/프로모션 코드/.test(h)) {
    const code = /프로모션 코드\s*´([^´]+)´/.exec(L.join(' '))?.[1] ?? /\[([^\]]+)\]/.exec(h)?.[1] ?? null;
    const period = parsePeriod(first(L, /기간 내/), ctx.ref);
    const pay = first(L, /\d+\s*월.*(발송|지급)/) ?? null;
    const when = L[L.findIndex((l) => /지급시기/.test(l)) + 1] ?? pay;
    const excl = excludedNames(L);
    return L.filter((l) => /요금제 가입 시\s*:/.test(l)).map((l) => {
      const fee = feeTest(l); const pm = perMonths(l);
      return mk({
        name: `프로모션 코드 [${code}] ${l.split(':').slice(1).join(':').trim()}`, medium: MEDIUM(l), ...(pm ?? { total: money(new RegExp(MONEY).exec(l.split(':')[1] ?? '')?.[0] ?? '') }),
        plans: only((p) => !fee || (p.fee !== null && fee(p.fee)), excl), when, period, code,
        need: ['code', ...(/셀프개통/.test(L.join(' ')) ? ['selfopen'] : [])],
        note: [fee?.text && `${fee.text} 요금제`, code && `가입신청서에 '${code}' 입력`, '직영몰 가입, 미성년자·전화신청 제외'].filter(Boolean).join(' · '),
      });
    });
  }

  if (/5만원 추가증정/.test(h)) { // 현대홈쇼핑 요금제 추가 5만원(일시)
    const l = first(L, /^1\.\s*혜택/) ?? L[0];
    return [mk({ name: `현대홈쇼핑 요금제 추가 ${l.split(':').pop().trim()}`, medium: MEDIUM(l), perMonth: money(new RegExp(MONEY).exec(l.split(':').pop())?.[0] ?? ''), months: 1,
      plans: named(L.map((x) => x.replace(/^-\s*/, ''))), when: first(L, /혜택 발송/)?.split(':').pop().trim() ?? null, period: parsePeriod(first(L, /이벤트 기간/), ctx.ref), note: '현대홈쇼핑 요금제 신규·번호이동만' })];
  }

  if (/현대홈쇼핑 제휴/.test(h)) {
    const period = parsePeriod(first(L, /^2\.\s*기간/), ctx.ref);
    const months = Number(/총 제공기간\s*(\d+)\s*개월/.exec(L.join(' '))?.[1] ?? 0) || null;
    const when = first(L, /사은품 발송/)?.split(':').pop().trim() ?? null;
    const plans = only((p) => /^현대홈쇼핑/.test(p.name));
    return L.filter((l) => /^[①-⑨]\s*ha?ma?ll/i.test(l)).map((l) => mk({ name: l.replace(/^[①-⑨]\s*/, ''), medium: /적립금/.test(l) ? '포인트' : '쿠폰', perMonth: money(new RegExp(MONEY).exec(l.split(':')[1])?.[0] ?? ''), months, plans, when, period, need: ['member'], note: 'Hmall에서만 씀' }));
  }

  if (/친구추천.*추천 사은품 안내/.test(h)) {
    const period = parsePeriod(first(L, /피추천인 사은품 대상 기간/), ctx.ref);
    const from = L.findIndex((l) => /피추천인 사은품 지급 안내/.test(l));
    const excl = excludedNames(L);
    const out = [];
    for (let i = Math.max(0, from); i < L.length; i++) {
      if (!/^<.*친추 가입 시>$/.test(L[i])) continue;
      const blk = []; for (let k = i + 1; k < L.length && !/^<.*친추 가입 시>$|^\*아래|^4\./.test(L[k]); k++) blk.push(L[k]);
      const fee = feeTest(L[i]); const pm = perMonths(blk.find((l) => /^※/.test(l)) ?? '');
      const total = money(new RegExp(MONEY).exec(blk[0] ?? '')?.[0] ?? '');
      const b = mk({ name: `친구추천 가입 ${(blk[0] ?? '').replace(/[①②]\s*/g, '')}`, medium: '네이버페이', ...(pm ?? {}), total, plans: only((p) => !fee || (p.fee !== null && fee(p.fee)), excl),
        when: blk.find((l) => /\d\s*월.*(매월|부터)/.test(l)) ?? null, period, condition: 'friend', need: ['friend', 'selfopen', 'choose'],
        note: [fee?.text && `${fee.text} 요금제`, '알림톡에서 네이버페이를 골라야 함(개통 뒤 14일 안)', '본인 추천 안 됨'].filter(Boolean).join(' · ') });
      if (pm && total !== null && pm.perMonth * pm.months !== total) b.mismatch = `총액 ${total} ≠ ${pm.perMonth}×${pm.months}`;
      out.push(b);
    }
    return out;
  }

  if (/프레딧/.test(h)) {
    const fee = feeTest(L[0]); const l = first(L, /^1\.\s*사은품/) ?? '';
    const pm = perMonths(l.replace(/원이\s*/, '원 ')) ?? { perMonth: null, months: null };
    const plans = only((p) => !fee || (p.fee !== null && fee(p.fee)));
    const period = parsePeriod(first(L, /기간 내/), ctx.ref);
    const when = first(L, /1개월차/)?.split(':').pop().trim() ?? null;
    return [
      mk({ name: '프레딧 할인쿠폰(2만원 이상 살 때)', medium: '쿠폰', ...pm, plans, when, period, note: fee ? `${fee.text} 요금제` : null }),
      ...(/야쿠르트/.test(l) ? [mk({ name: '야쿠르트 무료교환쿠폰', medium: '현물', months: 1, plans, when, period, note: null })] : []),
    ];
  }

  if (/휴대폰 교체 지원금/.test(h)) {
    const l = first(L, /^1\.\s*사은품/) ?? '';
    return [mk({ name: '휴대폰 교체 지원금 쿠폰', medium: '네이버페이', perMonth: money(new RegExp(MONEY).exec(l)?.[0] ?? ''), months: 1, plans: 'all', condition: 'phone', need: ['phone'], when: '휴대폰 개통 다음 달', period: parsePeriod(first(L, /^2\.\s*기간/), ctx.ref), note: '3개월 안에 헬로 직영몰에서 휴대폰을 사야 받음' })];
  }

  if (/토스미|오픽미/.test(h)) return [mk({ name: '토스미·오픽미 모의고사 응시권·할인쿠폰팩', medium: '쿠폰', plans: 'all', when: first(L, /사은품 발송/)?.split(':').pop().trim() ?? null, period: parsePeriod(first(L, /대상자/), ctx.ref), note: '어학 앱에서만 씀' })];

  if (/쿠폰팩 전용/.test(h)) {
    const months = Number(/쿠폰팩을\s*(\d+)\s*개월/.exec(L.join(' '))?.[1] ?? 0) || null;
    const choices = (first(L, /매월 택1/) ?? '').replace(/^-\s*/, '');
    return [mk({ name: `쿠폰팩 매월 택1(${choices.replace(/\(매월 택1\)/, '').trim()})`, medium: '쿠폰팩', perMonth: ctx.couponPack ?? null, months, plans: only((p) => /^쿠폰팩/.test(p.name)), when: '개통 후 익월 말', need: ['choose'], note: '매월 문자에서 직접 골라야 함 · 1회 금액은 공식 요금제 목록(24개월 12만원)에서' })];
  }

  if (/eSIM비용 면제/.test(h)) return [mk({ name: 'eSIM 비용 2,750원 면제', medium: '요금할인', plans: 'all', when: '가입 때', note: null })];
  if (/데이터 추가제공|추가 데이터 지급/.test(h)) return [mk({ name: '결합 데이터 추가', medium: '현물', plans: 'all', condition: 'bundle', need: ['bundle'], note: '친구추천 데이터와 함께 받을 수 없음' })];
  if (/친구추천 데이터/.test(h)) return [mk({ name: '친구추천 데이터 추가', medium: '현물', plans: 'all', condition: 'friend', need: ['friend'], note: '결합 데이터와 함께 받을 수 없음' })];
  if (/추가데이터 증정안내/.test(h)) { const names = first(L, /지급대상 요금제/)?.split(':').pop() ?? ''; return [mk({ name: '외국인 요금제 데이터 매월 10GB', medium: '현물', months: 24, plans: named([names]), period: parsePeriod(first(L, /지급 대상/), ctx.ref) })]; }

  if (/유심 가입 시\s*[\d.]+만원/.test(h)) {
    const l = first(L, /^1\.\s*사은품/) ?? ''; const fee = feeTest(L[2] ?? '');
    return [mk({ name: `유심 구매처 사은품 ${l.split(':').pop().trim()}`, medium: MEDIUM(l), perMonth: money(new RegExp(MONEY).exec(l)?.[0] ?? ''), months: 1, plans: only((p) => !fee || (p.fee !== null && fee(p.fee)), excludedNames(L)), condition: 'other', need: ['channel'], when: first(L, /사은품 지급/)?.split(':').pop().trim() ?? null, period: parsePeriod(first(L, /^3\.\s*기간/), ctx.ref), note: 'eSIM·편의점·쿠팡·네이버 유심으로 개통' })];
  }
  if (/출시기념/.test(h)) {
    const fee = feeTest(first(L, /요금제로 개통/) ?? ''); const l = L[0];
    return [mk({ name: l.replace(/^1\.\s*사은품:\s*/, '출시기념 '), medium: MEDIUM(l), perMonth: money(new RegExp(MONEY).exec(l)?.[0] ?? ''), months: 1, plans: only((p) => !fee || (p.fee !== null && fee(p.fee)), excludedNames(L)), condition: 'phone', need: ['phone'], period: parsePeriod(first(L, /기간 내/), ctx.ref), when: null, note: '새 휴대폰을 기기등록해야 받음' })];
  }
  if (/유독/.test(h)) return [mk({ name: '유독 구독상품 할인쿠폰', medium: '쿠폰', ...(perMonths(first(L, /^1\.\s*사은품/) ?? '') ?? {}), plans: 'all', period: parsePeriod(first(L, /대상자/), ctx.ref), when: first(L, /사은품 발송/)?.split(':').pop().trim() ?? null, note: '유독 구독을 결제해야 쓸 수 있음' })];

  if (/교보문고 sam/.test(h)) {
    const plans = only((p) => /^교보문고/.test(p.name)); const when = first(L, /사은품 발송/)?.split(':').pop().trim() ?? null; const period = parsePeriod(first(L, /^2\.\s*기간/), ctx.ref);
    return [mk({ name: '교보문고 sam 무제한 구독권(9,900원 상당)', medium: '현물', plans, when, period, note: '매월' }), mk({ name: '교보문고 e교환권(1만원 이상 살 때)', medium: '쿠폰', perMonth: 1000, plans, when, period, note: '매월' })];
  }

  if (/Npay 주는 혜택형/.test(h)) {
    const period = parsePeriod(first(L, /이벤트 기간/), ctx.ref);
    const cut = L.findIndex((l) => /^②\s*LTE 유심/.test(l)); const s = L.findIndex((l) => /^①\s*5G 유심/.test(l)); const e = L.findIndex((l) => /^4\./.test(l));
    return [['5G', L.slice(s, cut)], ['LTE', L.slice(cut, e)]].map(([net, lines]) => {
      const l = first(L, new RegExp(`${net} 요금제 가입 시`)) ?? '';
      const m = new RegExp(`매월\\s*(${MONEY})씩\\s*(\\d+)\\s*개월`).exec(l);
      return mk({ name: `혜택형 ${net} 요금제 네이버페이`, medium: '네이버페이', perMonth: m ? money(m[1]) : null, months: m ? Number(m[2]) : null, plans: named(lines), when: '익월 23일부터 매월', period, note: '프로모션 코드·친구추천과 함께 받을 수 없음' });
    });
  }
  return null;
}

/**
 * 헬로 행사 하나 판독.
 * @param {object} ex 공식 페이지에서 뽑은 것(sections·cards·start·end)
 * @param {{plans: Map|Iterable, today: string}} ctx plans: 공식 요금제 목록 [{code,name,fee,step,gifts}]
 */
export function readHello(ex, { plans, today }) {
  const list = [...(plans instanceof Map ? plans.values() : plans ?? [])];
  const byCode = new Map(list.filter((p) => p.code).map((p) => [p.code, p]));
  const warnings = [], reasons = [];
  const codes = [...new Set((ex.cards ?? []).map((c) => c.code).filter(Boolean))];
  const missing = codes.filter((c) => !byCode.has(c));
  if (missing.length) warnings.push(`공식 요금제 목록에 없는 요금제 번호 ${missing.length}개(${missing.join(', ')})`);
  const mine = codes.map((c) => byCode.get(c)).filter(Boolean);
  if (!mine.length) reasons.push('요금제 번호가 붙은 카드가 없음');
  const out = mine.map((p) => ({ name: p.name, fee: p.fee, feeNote: p.step ?? null, code: p.code }));
  const pack = list.flatMap((p) => p.gifts ?? []).find((g) => /^쿠폰팩 혜택/.test(g.text) && g.price);
  const ctx = { plans: out, ref: ex.start ?? today, couponPack: pack ? Math.round(pack.price / 24) : null };
  const benefits = [];
  for (const s of ex.sections ?? []) {
    const L = s.lines.map((l) => String(l).replace(/\s+/g, ' ').trim());
    const r = readSection(s.heading ?? '', L, ctx);
    if (r === null) { if (new RegExp(MONEY).test(L.join(' '))) warnings.push(`처음 보는 혜택 구역: '${s.heading}' — 공식 페이지에서 직접 확인`); continue; }
    for (const b of r) {
      if (b.plans !== 'all' && !b.plans.length) continue; // 이 행사에 나온 요금제는 대상이 아님
      if (b.mismatch) { warnings.push(`${b.name}: ${b.mismatch}`); delete b.mismatch; }
      const past = Boolean(b.period && b.period.to < today);
      b.expired = past && !PLAN_TIED.test(s.heading ?? '');
      if (past && !b.expired) { b.stale = true; warnings.push(`${b.name}: 페이지에는 ${b.period.to}까지로 적혀 있음(행사는 ${ex.end ?? '?'}까지) — 이어지는 것으로 봄, 첫 지급 달은 확인 필요`); }
      if (b.period && b.period.from > today) b.notYet = true;
      benefits.push(b);
    }
  }
  return { status: reasons.length ? 'defer' : 'accept', reasons, warnings, read: out.length ? { plans: out, benefits } : null };
}

/** 가입만 하면 어느 행사로든 받는 통신사 공통 혜택(프로모션 코드·친구추천)인지 */
const commonKind = (b) => (b.need?.includes('code') ? 'code' : b.condition === 'friend' && b.medium !== '현물' ? 'friend' : null);

/**
 * 여러 행사를 함께 봄: 프로모션 코드·친구추천은 모든 헬로 요금제 공통인데, 어떤 행사 페이지에는 안 적혔거나 지난 기간 글이 남아 있음.
 * 지금 유효한 글이 다른 진행 중 행사에 있으면 그것으로 채우고 어디서 왔는지(from)를 적음.
 * @param {Map<string, {ex: object, res: object}>} byId 행사 번호 → 공식 글과 판독
 */
export function fillCommon(byId, { plans, today }) {
  for (const kind of ['code', 'friend']) {
    // 본보기: 유효 기간이 가장 늦게 끝나는 행사의 구역
    let src = null;
    for (const [id, { ex, res }] of byId) {
      const ok = (res.read?.benefits ?? []).filter((b) => commonKind(b) === kind && !b.expired && b.period);
      if (ok.length && (!src || ok[0].period.to > src.to)) src = { id, ex, to: ok[0].period.to };
    }
    if (!src) continue;
    const sec = src.ex.sections.filter((s) => (kind === 'code' ? /프로모션 코드/ : /친구추천.*추천 사은품 안내/).test(s.heading));
    for (const [id, { ex, res }] of byId) {
      if (!res.read || id === src.id) continue;
      const have = res.read.benefits.filter((b) => commonKind(b) === kind);
      if (have.some((b) => !b.expired && b.period?.to >= src.to)) continue;
      const r = readHello({ ...ex, sections: sec }, { plans, today });
      const add = (r.read?.benefits ?? []).map((b) => ({ ...b, from: id === src.id ? undefined : src.id }));
      if (!add.length) continue;
      if (have.length) res.warnings.push(`이 페이지의 ${kind === 'code' ? '프로모션 코드' : '친구추천'} 안내는 ${have[0].period?.to ?? '?'}까지로 적힌 지난 글 — 행사 ${src.id}의 지금 글로 바꿈`);
      res.read.benefits = [...add, ...res.read.benefits.filter((b) => commonKind(b) !== kind)];
    }
  }
  return byId;
}
