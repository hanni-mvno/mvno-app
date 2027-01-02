// 공식 행사 판독(F-3): 쌀먹에 없는 새 행사의 '요금제별 월 요금·사은품'을 Gemini로 읽게 하고, 답을 검사한다.
// 판독 결과는 언제나 "확인 전" — 하니 님이 공식 이미지와 맞춰 보고 '맞음'을 눌러야 확인됨.
// 보내는 것: 공개 행사 이미지 주소와 공식 페이지 글자(조건·지급 줄)뿐. 회선·명의 등 개인정보는 넣지 않는다.
// 화면(DOM)을 모르는 순수 모듈 — tests/reading.test.mjs가 검사한다.
import { detectVariable } from './variable.mjs';

export const READ_VERSION = 'read-3';
export const MAX_READ_IMAGES = 6;
const MAX_TEXT = 8000;

const MEDIA = ['네이버페이', '상품권', '현금', '포인트', '쿠폰', '쿠폰팩', '요금할인', '현물', '기타'];
/** 현금성 합계에서 빼는 종류(쿠폰 = 매장 할인쿠폰·교환권처럼 그 가게에서만 쓰는 것) */
import { classifyBenefit } from './benefit-class.mjs';

export const NON_CASH = ['쿠폰', '요금할인', '현물'];
/** 쿠폰팩: 매월 여러 쿠폰(네이버페이·이마트·배민·CU 등) 중 하나를 고르는 혜택 — 현금성으로 셈(하니 님 12-05 결정).
 *  판독이 '쿠폰'·'네이버페이'로 적어도 이름이 쿠폰팩이면 쿠폰팩으로 바로잡는다(다시 판독 불필요). 영어 앱 '할인쿠폰팩'은 제외 */
export const COUPON_PACK_NOTE = '매월 쿠폰 중 택1·네이버페이 등, 현금성으로 셈';
const PACK_RE = /쿠폰\s*팩/;
const NOT_PACK_RE = /할인\s*쿠폰\s*팩|토스미|오픽미/;
export function mediumOf(b) {
  if (b?.mediumFixed) return b.medium; // 폰에서 직접 고친 종류는 그대로
  const name = String(b?.name ?? '');
  if (PACK_RE.test(name) && !NOT_PACK_RE.test(name) && !['현물', '요금할인'].includes(b?.medium)) return '쿠폰팩';
  return b?.medium ?? '기타';
}
/** 저장된 판독(서버·폰)을 지금 규칙으로: 종류만 바로잡은 사본 */
export function normalizeRead(r) {
  if (!r?.benefits) return r;
  return { ...r, benefits: r.benefits.map((b) => { const m = mediumOf(b); return m === b.medium ? b : { ...b, medium: m }; }) };
}
/** 받는 데 별도 조건이 붙는 혜택: friend 친구초대·추천인, phone 휴대폰 구매, bundle 결합·제휴카드, other 그 밖 */
const CONDITIONS = ['none', 'friend', 'phone', 'bundle', 'other'];

/**
 * 판독 질문 글자.
 * @param {{carrier: string, title: string, startDate?: string|null, endDate?: string|null, lines?: string[]}} ev 공개 정보만
 */
export function buildReadPrompt(ev) {
  let text = (ev.lines ?? []).map((l) => `- ${String(l).replace(/\s+/g, ' ').trim()}`).filter((l) => l.length > 2).join('\n');
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + '\n…(이하 생략)';
  return [
    '당신은 한국 알뜰폰 행사 안내를 정확히 옮겨 적는 도우미입니다. 첨부 이미지와 아래 공식 글자에 "보이는 것만" 적고, 보이지 않는 값은 null로 두세요. 추측·계산으로 채우지 마세요.',
    `행사: ${ev.carrier} · ${ev.title}${ev.startDate ? ` · 기간 ${ev.startDate}~${ev.endDate ?? '?'}` : ''}`,
    text ? `공식 페이지 글자(일부):\n${text}` : '공식 페이지 글자: 없음',
    '다음 JSON 하나로만 답하세요(설명 글 금지):',
    '{"plans":[{"name":"요금제 이름(공식 글자에 있으면 그 이름, 없으면 이미지 표기)","fee":월 요금 원(통신사에 실제로 내는 월 요금, 숫자만, 모르면 null),"feeNote":"요금 관련 표기 그대로(예: 월 통신비 18,500원, 7개월 후 25,300원) 또는 null"}],',
    ' "benefits":[{"name":"사은품 이름 그대로","medium":"네이버페이|상품권|현금|포인트|쿠폰|쿠폰팩|요금할인|현물|기타 중 하나","perMonth":한 번(한 달)에 받는 금액 원 또는 null,"months":몇 번(몇 달) 받는지 또는 null,"total":총액 원 또는 null,"plans":"all" 또는 해당 요금제 이름 배열,"condition":"none|friend|phone|bundle|other 중 하나","when":"지급 시기 표기 그대로 또는 null","note":"조건 요약 또는 null","after":"앞 지급이 끝난 뒤 이어서 받는 지급이면 앞 줄의 name, 아니면 null"}],',
    ' "notes":["이미지에서 읽기 어려웠던 부분 등"]}',
    '규칙:',
    '1. 금액은 원 단위 정수(3.5만원 → 35000). 포인트는 1P = 1원으로 숫자만.',
    '2. fee는 통신사에 내는 요금. "체감가·최종혜택가·실질 월 0원"처럼 사은품을 빼고 계산한 값은 fee가 아님(feeNote에만 적기).',
    '3. 요금제마다 금액이 다르면 금액별로 benefits 줄을 나누고 plans에 해당 요금제만 적기. "최대 ○원"은 가장 큰 요금제 기준일 뿐이니 모든 요금제에 붙이지 말 것.',
    '4. medium: 네이버페이·현금·포인트(통신사 몰 포인트)와 "상품권·금액권"이라고 적힌 것은 현금성. "○○ 5천원 혜택·할인·쿠폰·교환권"처럼 특정 가게에서만 쓰는 것은 "쿠폰", 데이터·통화 추가·제품은 "현물", 요금 깎아 주기·가입비 면제는 "요금할인".',
    '5. condition: 친구추천·초대·추천인 입력이 필요하면 friend, 휴대폰(단말) 구매·교체 시에만이면 phone, 인터넷·카드 결합이면 bundle. 이벤트코드·프로모션코드 입력, 셀프개통, 마케팅 수신 동의, 유심 받는 방식(바로유심 등), 요금제 유지처럼 누구나 가입 절차에서 할 수 있는 것은 조건이 아니므로 none. 그 밖에 따로 신청·구매·자격이 필요하면 other.',
    '6. 요금제 자체에 늘 붙는 혜택(매월 데이터 추가 등)도 benefits에 넣되 medium으로 구분.',
    '7. 매번 여러 개 중 하나를 고르는 혜택(택1)에 네이버페이·현금이 들어 있으면 medium은 "네이버페이"(또는 "현금"). 단 이름이 "쿠폰팩"인 혜택(매월 쿠폰 여러 종 중 택1)은 medium "쿠폰팩".',
    '8. "지급 제외·대상 아님" 목록에 나온 요금제는 plans에 넣지 말 것(그 요금제가 이 행사 대상이 아니면). 대상 요금제 중 일부만 받는 혜택은 plans에 받는 요금제만 적기.',
    '9. 같은 요금제에서 금액이 기간에 따라 바뀌는 지급(예: "첫 3개월 3만원, 이후 2만원", 24개월간)은 줄을 나누고, 뒤 줄에 "after": 앞 줄 name을 적으며 months는 그 줄만의 횟수(앞 3개월이면 뒤는 21). 같은 달에 함께 받는 별개 혜택에는 after를 쓰지 말 것.',
    '10. 이벤트코드·묶음마다 대상 요금제가 따로 나열되면(예: 코드 A → 요금제 1·2, 코드 B → 요금제 3) 그 혜택의 plans에는 그 묶음 요금제만 적기. "○○ 전용 요금제" 가입 혜택인데 그 요금제가 plans 목록에 없으면 plans에 "○○ 전용 요금제"라고 적기("all" 금지).',
    '11. "일시증정·일시 지급·1회 지급"이면 perMonth = 그 금액, months = 1. 1회 금액이나 횟수가 이미지·글자에 안 보이고 총액만 있으면 perMonth·months는 null로 두고 total만 적기(나눠 계산하지 말 것).',
    '12. "가입만 해도 ○만원 상당"처럼 여러 혜택(가입비 면제·할인쿠폰·응시권 등)을 묶어 금액으로 적은 것은 medium "기타". 상품권·네이버페이라고 적혀 있지 않으면 현금성으로 두지 말 것.',
  ].join('\n');
}

const toInt = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s원]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
};
const str = (v, n = 120) => (v === null || v === undefined ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, n) || null);

/** 모델 답(글자) → 검사된 판독 결과. 고칠 수 없으면 Error */
export function parseReadResponse(text) {
  let t = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('판독 답에 JSON이 없음');
  let d;
  try { d = JSON.parse(t.slice(a, b + 1)); } catch { throw new Error('판독 답 JSON이 깨짐(다시 읽어 주세요)'); }
  const warnings = [];
  const plans = (Array.isArray(d.plans) ? d.plans : []).slice(0, 120).map((p) => {
    const fee = toInt(p?.fee);
    if (fee !== null && (fee < 0 || fee > 200000)) warnings.push(`요금 값이 이상함: ${str(p?.name)} ${fee}원`);
    return { name: str(p?.name) ?? '(이름 없음)', fee: fee !== null && fee >= 0 && fee <= 200000 ? fee : null, feeNote: str(p?.feeNote) };
  });
  const benefits = (Array.isArray(d.benefits) ? d.benefits : []).slice(0, 60).map((x) => {
    const name = str(x?.name) ?? '(이름 없음)';
    let perMonth = toInt(x?.perMonth);
    let months = toInt(x?.months);
    let total = toInt(x?.total);
    if (months !== null && (months < 1 || months > 60)) { warnings.push(`지급 횟수가 이상함: ${name} ${months}회`); months = null; }
    if (perMonth !== null && (perMonth < 0 || perMonth > 2000000)) { warnings.push(`금액이 이상함: ${name}`); perMonth = null; }
    if (total !== null && (total < 0 || total > 5000000)) { warnings.push(`총액이 이상함: ${name}`); total = null; }
    if (perMonth !== null && months !== null) {
      const calc = perMonth * months;
      if (total === null) total = calc;
      else if (total !== calc) warnings.push(`${name}: 총액 ${total.toLocaleString('ko-KR')}원 ≠ ${perMonth.toLocaleString('ko-KR')}원×${months}회 — 이미지 확인 필요`);
    }
    const medium = mediumOf({ name, medium: MEDIA.includes(x?.medium) ? x.medium : '기타' });
    let condition = CONDITIONS.includes(x?.condition) ? x.condition : 'none';
    if (x?.friend === true || (condition === 'none' && detectVariable(name))) condition = 'friend';
    const friend = condition === 'friend';
    const planList = x?.plans === 'all' || !Array.isArray(x?.plans) ? 'all' : x.plans.map((n) => str(n)).filter(Boolean).slice(0, 120); // 12-11: 20개에서 잘라 SK세븐(요금제 47~114개)이 대부분 빠졌음
    // 일시증정·일시 지급(12-20, 헬로 6691 현대홈쇼핑 5만원·휴대폰 지원금 쿠폰): 총액만 있으면 1회 × 1번(정답지 6691도 이렇게 적음)
    if (total !== null && perMonth === null && months === null && /일시\s*(?:증정|지급|발송)|1회\s*(?:증정|지급)/.test(`${name} ${x?.note ?? ''} ${x?.when ?? ''}`)) { perMonth = total; months = 1; }
    return { name, medium, perMonth, months, total, plans: planList, friend, condition, when: str(x?.when), note: str(x?.note, 200), after: str(x?.after) };
  });
  // 이어지는 지급(after, 12-20 유모바일 12738): 다른 줄의 이름을 가리킬 때만 남김(무료 규칙 판독과 같은 뜻)
  const names = new Set(benefits.map((b) => b.name));
  for (const b of benefits) {
    if (b.after === null) { delete b.after; continue; }
    if (b.after === b.name || !names.has(b.after)) { warnings.push(`이어지는 지급 표시를 뺌: '${b.name}' → '${b.after}'(같은 이름의 앞 지급이 없음)`); delete b.after; }
  }
  if (!plans.length && !benefits.length) throw new Error(EMPTY_ANSWER);
  const notes = (Array.isArray(d.notes) ? d.notes : []).map((n) => str(n, 200)).filter(Boolean).slice(0, 10);
  return { version: READ_VERSION, plans, benefits, notes, warnings };
}

/**
 * 요금제별 사은품 합계(친구초대 제외 / 포함, 네이버페이). 금액을 모르는 줄이 있으면 unknown 개수로 알림.
 * 유지 기간·요금 합계를 빼는 '월 평균' 계산은 하지 않는다(F-4에서 쌀먹과 대조하며 정함).
 */
export function planTotals(result, overrides = {}) {
  const plans = result?.plans?.length ? result.plans : [{ name: '(요금제 구분 없음)', fee: null }];
  return plans.map((p) => {
    const mine = (result?.benefits ?? []).filter((b) => b.plans === 'all' || b.plans.includes(p.name) || !result.plans.length).map((b) => ({ ...b, medium: mediumOf(b) }));
    const sum = (list) => list.reduce((s, b) => s + (b.total ?? 0), 0);
    // 하니 님 분류(12-19, benefit-class.mjs)로: 포함만 합계, 조건부·미포함·분류 필요는 따로
    const cls = mine.map((b) => ({ b, c: classifyBenefit(b, overrides) }));
    const of = (k) => cls.filter(({ c }) => c.cls === k).map(({ b }) => b);
    const inc = of('include');
    return {
      name: p.name, fee: p.fee ?? null,
      total: sum(inc),
      friend: sum(cls.filter(({ c }) => c.rule === 'friend').map(({ b }) => b)),
      conditional: sum(of('conditional')),
      coupon: sum(cls.filter(({ c }) => c.rule === 'store-coupon').map(({ b }) => b)),
      naverPay: sum(inc.filter((b) => b.medium === '네이버페이')),
      maxMonths: Math.max(0, ...inc.map((b) => b.months ?? 0)) || null,
      unknown: inc.filter((b) => b.total === null && b.perMonth !== null).length,
      extras: inc.filter((b) => b.total === null && b.perMonth === null).map((b) => b.name), // 기타 혜택(금액 환산 안 됨)
      unknownKinds: of('unknown').map((b) => b.name),
      excluded: of('exclude').map((b) => b.name),
      inKind: mine.filter((b) => NON_CASH.includes(b.medium)).map((b) => b.name),
    };
  });
}

/** 판독 답이 비었을 때의 오류 글(예전 기록에도 이 글로 남아 있음) */
const EMPTY_ANSWER = '판독 답에 요금제·사은품이 하나도 없음';
export const isEmptyAnswer = (error) => String(error ?? '').includes(EMPTY_ANSWER);

/** 판독 불완전: 요금제 월 요금(fee)과 현금성 사은품 총액(total)이 모두 비어 있음 — 계산에 쓸 숫자가 없으니
 *  '확인'으로 넘기지 말고 공식 페이지를 직접 봐야 함(예: 유모바일 12711 — 요금제 구분 없음, N페이 금액 ?) */
export function readIncomplete(result) {
  if (!result) return false;
  const anyFee = (result.plans ?? []).some((p) => p.fee !== null && p.fee !== undefined);
  const anyCash = (result.benefits ?? []).some((b) => !NON_CASH.includes(mediumOf(b)) && b.total !== null && b.total !== undefined);
  return !anyFee && !anyCash;
}

/** 제목으로 보아 유심 가입 사은품과 무관한 안내(가전·로밍·후기·중고폰 등) — 수집기는 판독을 맨 뒤로, 화면은 판독 전이면 목록에서 뺌(01-02) */
const OFF_TOPIC = [
  ['후기 이벤트', /후기/], ['워치 요금제', /워치 단독/], ['가전 구독', /(?<!특)가전|정수기/], ['로밍', /로밍/], ['알림 신청', /플친|카톡/],
  ['휴대폰 판매', /중고폰|0원폰|바른폰|폰케어|단말|휴대폰 구매/], ['인터넷 결합', /인터넷 가입/], ['당첨자 발표', /당첨자/],
  ['유심 구매·배송 안내', /유심 (?:퀵)?배송|유심 구매|구매처/], ['추가 데이터', /무료 데이터/], // 01-02 원문·그림 확인: 1628·c7b4·994·1333·363f. '특가전'은 가전이 아님(934가 이 때문에 계속 밀렸음)
];
export const LOW_VALUE = new RegExp(OFF_TOPIC.map(([, re]) => re.source).join('|'));
/** 유심 가입과 무관한 행사의 종류 이름(아니면 null) */
export const offTopicKind = (title) => OFF_TOPIC.find(([, re]) => re.test(title ?? ''))?.[0] ?? null;

/** 판독에 쓸 공식 글자 줄: 사은품·대상·지급·조건 줄(중복 제거) */
export function officialLines(official) {
  if (!official || official.status !== 'ok') return [];
  const out = [];
  const add = (s) => { const v = String(s ?? '').trim(); if (v && !out.includes(v)) out.push(v); };
  for (const l of official.targets ?? []) add(l.raw);
  for (const l of official.payouts ?? []) add(l.raw);
  for (const c of official.conditions ?? []) { add(c.raw); for (const r of c.related ?? []) add(r.raw); }
  for (const e of official.expiries ?? []) add(e.raw);
  return out.slice(0, 60);
}
