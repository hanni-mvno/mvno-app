// 변동 혜택 후보 탐지 (D-A8). 후보로만 띄우고 확정은 하니 님이 한다.
import { clean } from './text.mjs';

/** @returns {null | {action: 'referee'|'referrer'|'other', reason: string}} */
export function detectVariable(name) {
  const t = clean(name);
  if (/피\s*추천/.test(t)) return { action: 'referee', reason: '이름에 피추천' };
  if (/추천인|초대한|추천한/.test(t)) return { action: 'referrer', reason: '이름에 추천인' };
  if (/친구\s*(추천|초대)/.test(t)) return { action: 'other', reason: '이름에 친구추천/초대(추천인·피추천인 구분 없음)' };
  return null;
}
