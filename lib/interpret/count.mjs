// 지급 횟수 해석 (설계 §4.4(c)). '매월'은 종료 미정 열린 회차(D-A4) — 개수를 지어내지 않는다.
import { clean, isBlank } from './text.mjs';

/** @returns {{raw, n: number|null, open: boolean, unknown: boolean}} */
export function parseCount(raw) {
  const t = clean(raw);
  const out = { raw, n: null, open: false, unknown: false };
  let m;
  if (isBlank(t)) out.unknown = true;
  else if ((m = t.match(/^(\d+)\s*(회|개월|번)?$/)) && Number(m[1]) > 0) out.n = Number(m[1]);
  else if (/^매\s*월$/.test(t)) out.open = true;
  else out.unknown = true;
  return out;
}
