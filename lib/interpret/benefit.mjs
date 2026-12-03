// 혜택 한 행 해석: 대상·지급 시점·횟수·금액·변동 후보를 모으고 서로 맞는지 점검한다.
// 점검 결과는 경고로만 돌려주고 값을 고치지 않는다(원문 우선).
import { buildTargetRule, crossCheckHints } from './target.mjs';
import { parsePayout } from './payout.mjs';
import { parseCount } from './count.mjs';
import { parseAmount } from './amount.mjs';
import { detectVariable } from './variable.mjs';

/**
 * @param {{name: string, payout: string, amount: string, count: string, total?: string, targets: string[], kind: string}} row
 */
export function interpretBenefit(row) {
  const target = buildTargetRule(row.targets ?? []);
  const payout = parsePayout(row.payout);
  const count = parseCount(row.count);
  const amount = parseAmount(row.amount, row.kind, row.total, row.name);
  const variable = detectVariable(row.name);
  const warnings = [...target.errors, ...crossCheckHints(target, row.name, row.kind), ...payout.warnings, ...amount.warnings];
  if (count.unknown) warnings.push(`횟수 해석 불가 '${row.count ?? ''}'`);

  if (payout.anchor === 'explicit_list' && count.n !== null && payout.items.length !== count.n) {
    warnings.push(`지급 일정 ${payout.items.length}건과 횟수 ${count.n}회가 다름`);
  }
  if (/\(\s*1\s*회\s*\)/.test(row.name) && count.n !== null && count.n !== 1) warnings.push(`이름은 1회인데 횟수 ${count.n}`);
  // 합계 점검: 수량형(GB·MB·개·매)은 쌀먹 합계 칸이 비어 있거나 의미가 달라 제외
  if (amount.value !== null && amount.totalValue !== null && count.n !== null && !['GB', 'MB', '개', '매'].includes(amount.unit)) {
    const product = amount.value * count.n;
    if (product !== amount.totalValue) warnings.push(`금액×횟수(${product.toLocaleString('ko-KR')})와 합계(${amount.totalValue.toLocaleString('ko-KR')})가 다름 — 회차별 금액이 다를 수 있음`);
  }
  return { name: row.name, target, payout, count, amount, variable, warnings };
}
