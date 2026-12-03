// 유의사항·혜택 이름 → 조건 '후보' 탐지 (설계 §4.4(f)). 자동 확정하지 않는다(clause_status='후보').
// 행사의 의무조항 검토 상태(obligation_review)는 여기서 바꾸지 않는다 — 하니 님이 확인.
import { clean, CODE_BEFORE_INPUT_RE } from './text.mjs';

const num = (s) => Number(String(s).replace(/,/g, ''));

function usageSpec(t) {
  const voice = t.match(/(음성|통화)\s*(\d[\d,]*)\s*분/);
  const data = t.match(/데이터\s*(\d[\d,]*(?:\.\d+)?)\s*(MB|GB)/i);
  if (!voice && !data) return null;
  if (!/사용/.test(t)) return null;
  const items = [];
  if (voice) items.push({ metric: 'voice', min: num(voice[2]), unit: '분' });
  if (data) items.push({ metric: 'data', min: num(data[1]), unit: data[2].toUpperCase() });
  const join = items.length > 1 ? (/또는|이나|혹은/.test(t) ? 'any_of' : /및|그리고|와|과/.test(t) ? 'all_of' : 'unknown') : 'any_of';
  const fromRound = t.match(/M\s*\+\s*(\d+)\s*회차/);
  const days = t.match(/(\d+)\s*일\s*(이내|안에|동안)/);
  return { [join]: items, ...(fromRound ? { from_round: Number(fromRound[1]) } : {}), ...(days ? { window_days: Number(days[1]) } : {}) };
}

/** 유의사항 한 줄 → 조건 후보 목록 */
export function detectConditions(text) {
  const t = clean(text);
  const out = [];
  const usage = usageSpec(t);
  if (usage) out.push({ type: 'usage', spec: usage });
  if (/(요금제\s*변경|해지|정지|명의\s*변경)/.test(t) && /(제외|미지급|중단|불가|않)/.test(t)) out.push({ type: 'retention', spec: { kind: 'no_change_until_paid' } });
  else if (/유지/.test(t) && /(지급|혜택|종료)/.test(t)) out.push({ type: 'retention', spec: { kind: 'keep' } });
  if (/코드/.test(t) && /(입력|기입)/.test(t)) {
    const codes = [...t.matchAll(CODE_BEFORE_INPUT_RE)].map((m) => m[1].trim()).filter((c) => !/코드/.test(c));
    out.push({ type: 'code', spec: codes.length ? { code: codes[0] } : {} });
  }
  if (/동의/.test(t)) out.push({ type: 'consent', spec: {} });
  if (/중복\s*불가|하나만\s*적용/.test(t)) out.push({ type: 'other', spec: { kind: 'exclusive' } });
  if (/(까지|이내)\s*개통|개통\s*(완료|인정)|가입\s*및\s*개통/.test(t) && /\d/.test(t)) out.push({ type: 'other', spec: { kind: 'signup_deadline' } });
  if (/유효\s*기간/.test(t)) out.push({ type: 'other', spec: { kind: 'expiry' } });
  if (/출생/.test(t) && /대신/.test(t)) out.push({ type: 'other', spec: { kind: 'medium_exception' } });
  if (/셀프\s*개통/.test(t) && /(반드시|제외|필수)/.test(t)) out.push({ type: 'other', spec: { kind: 'channel' } });
  if (/응모/.test(t) && /(완료|필수)/.test(t)) out.push({ type: 'other', spec: { kind: 'apply' } });
  if (/선택\s*필수|미선택/.test(t)) out.push({ type: 'other', spec: { kind: 'choose_gift' } });
  return out.map((c) => ({ ...c, raw: text }));
}

/** 혜택 이름의 인원 조건 '(1,500명 이상)' → group_threshold 후보 */
export function detectGroupThreshold(name) {
  const m = clean(name).match(/(\d[\d,]*)\s*명\s*(이상|달성)/);
  return m ? { type: 'group_threshold', spec: { min_people: num(m[1]) }, raw: name } : null;
}

/** 유의사항 목록 → 조건 후보(중복 제거: 같은 문장·같은 종류는 1건) */
export function conditionsFromNotices(notices) {
  const out = [];
  for (const n of notices) {
    if (/지급일/.test(n.heading) && !/유효\s*기간|출생/.test(n.text)) continue; // 지급 일정 문장은 조건이 아님(유효기간·지급수단 예외만)
    for (const c of detectConditions(n.text)) {
      if (!out.some((o) => o.raw === c.raw && o.type === c.type && JSON.stringify(o.spec) === JSON.stringify(c.spec))) out.push({ ...c, heading: n.heading });
    }
  }
  return out;
}
