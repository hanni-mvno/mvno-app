// 해석 모듈 공통 문자열 도구. 원문은 바꾸지 않고, 비교용 값만 만든다.

/** 전각·호환 문자를 표준형으로 */
export const nfkc = (s) => String(s ?? '').normalize('NFKC');

/** 앞뒤 공백 제거, 연속 공백 하나로 */
export const clean = (s) => nfkc(s).replace(/\s+/g, ' ').trim();

/** 요금제 비교 키: 공백 제거 + 소문자. 괄호 안 부가 혜택은 지우지 않는다(다른 요금제일 수 있음). */
export const planKey = (s) => nfkc(s).replace(/\s+/g, '').toLowerCase();

/** 요금제 기본 이름(괄호 부분 제외) 키. 후보 좁히기에만 쓰고 자동 확정에는 쓰지 않는다. */
export const planBaseKey = (s) => planKey(nfkc(s).replace(/\([^)]*\)/g, ''));

/** '입력/기입' 바로 앞의 [코드] 또는 '코드' — 예: "이벤트코드에 '빅찬스' 정확히 입력", "코드이벤트'란에 [세븐타임딜] 입력" */
export const CODE_BEFORE_INPUT_RE = /['‘"“[]([^'’"”\][]{1,20})['’"”\]]\s*(?:을|를|으로|로)?\s*(?:정확히\s*)?(?:입력|기입)/g;

/** 값 없음 표기(—, -, 빈칸) */
export const isBlank = (s) => /^[\s—–\-−]*$/.test(nfkc(s));

/** '10,200' / '10,200원' → 10200. 숫자가 아니면 null */
export function parseWon(s) {
  const m = clean(s).match(/^([\d,]+)\s*원?$/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isSafeInteger(n) ? n : null;
}
