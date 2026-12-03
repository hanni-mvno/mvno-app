// 공식 행사 판독(F-3): 쌀먹에 없는 새 행사의 '요금제별 월 요금·사은품'을 Gemini로 읽게 하고, 답을 검사한다.
// 판독 결과는 언제나 "확인 전" — 하니 님이 공식 이미지와 맞춰 보고 '맞음'을 눌러야 확인됨.
// 보내는 것: 공개 행사 이미지 주소와 공식 페이지 글자(조건·지급 줄)뿐. 회선·명의 등 개인정보는 넣지 않는다.
// 화면(DOM)을 모르는 순수 모듈 — tests/reading.test.mjs가 검사한다.
import { detectVariable } from './variable.mjs';

export const READ_VERSION = 'read-1';
export const MAX_READ_IMAGES = 6;
const MAX_TEXT = 4000;

const MEDIA = ['네이버페이', '상품권', '현금', '포인트', '요금할인', '현물', '기타'];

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
    '{"plans":[{"name":"요금제 이름(이미지 표기 그대로)","fee":월 요금 원(행사 할인 뒤 실제 내는 월 요금, 숫자만, 모르면 null),"feeNote":"요금 관련 표기 그대로(예: 월 통신비 18,500원, 7개월 후 25,300원) 또는 null"}],',
    ' "benefits":[{"name":"사은품 이름 그대로","medium":"네이버페이|상품권|현금|포인트|요금할인|현물|기타 중 하나","perMonth":한 번(한 달)에 받는 금액 원 또는 null,"months":몇 번(몇 달) 받는지 또는 null,"total":총액 원 또는 null,"plans":"all" 또는 해당 요금제 이름 배열,"friend":친구추천·초대·추천인 조건 혜택이면 true,"when":"지급 시기 표기 그대로 또는 null","note":"조건 요약 또는 null"}],',
    ' "notes":["이미지에서 읽기 어려웠던 부분 등"]}',
    '금액은 원 단위 정수(3.5만원 → 35000). 요금할인·데이터 같은 현물도 benefits에 넣되 medium으로 구분하세요.',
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
  const plans = (Array.isArray(d.plans) ? d.plans : []).slice(0, 20).map((p) => {
    const fee = toInt(p?.fee);
    if (fee !== null && (fee < 0 || fee > 200000)) warnings.push(`요금 값이 이상함: ${str(p?.name)} ${fee}원`);
    return { name: str(p?.name) ?? '(이름 없음)', fee: fee !== null && fee >= 0 && fee <= 200000 ? fee : null, feeNote: str(p?.feeNote) };
  });
  const benefits = (Array.isArray(d.benefits) ? d.benefits : []).slice(0, 30).map((x) => {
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
    const medium = MEDIA.includes(x?.medium) ? x.medium : '기타';
    const friend = x?.friend === true || Boolean(detectVariable(name));
    const planList = x?.plans === 'all' || !Array.isArray(x?.plans) ? 'all' : x.plans.map((n) => str(n)).filter(Boolean).slice(0, 20);
    return { name, medium, perMonth, months, total, plans: planList, friend, when: str(x?.when), note: str(x?.note, 200) };
  });
  if (!plans.length && !benefits.length) throw new Error('판독 답에 요금제·사은품이 하나도 없음');
  const notes = (Array.isArray(d.notes) ? d.notes : []).map((n) => str(n, 200)).filter(Boolean).slice(0, 10);
  return { version: READ_VERSION, plans, benefits, notes, warnings };
}

/**
 * 요금제별 사은품 합계(친구초대 제외 / 포함, 네이버페이). 금액을 모르는 줄이 있으면 unknown 개수로 알림.
 * 유지 기간·요금 합계를 빼는 '월 평균' 계산은 하지 않는다(F-4에서 쌀먹과 대조하며 정함).
 */
export function planTotals(result) {
  const plans = result?.plans?.length ? result.plans : [{ name: '(요금제 구분 없음)', fee: null }];
  return plans.map((p) => {
    const mine = (result?.benefits ?? []).filter((b) => b.plans === 'all' || b.plans.includes(p.name) || !result.plans.length);
    const sum = (list) => list.reduce((s, b) => s + (b.total ?? 0), 0);
    const cashLike = mine.filter((b) => !['현물', '요금할인'].includes(b.medium));
    const noFriend = cashLike.filter((b) => !b.friend);
    return {
      name: p.name, fee: p.fee ?? null,
      total: sum(noFriend), friend: sum(cashLike.filter((b) => b.friend)),
      naverPay: sum(noFriend.filter((b) => b.medium === '네이버페이')),
      maxMonths: Math.max(0, ...noFriend.map((b) => b.months ?? 0)) || null,
      unknown: cashLike.filter((b) => b.total === null).length,
      inKind: mine.filter((b) => ['현물', '요금할인'].includes(b.medium)).map((b) => b.name),
    };
  });
}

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
