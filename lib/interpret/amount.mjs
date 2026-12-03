// 금액·단위 해석 (설계 §4.4(d)). 원·P·GB·개를 섞어 더하지 않도록 단위를 꼭 붙인다.
// 쌀먹 '추정가'는 별도 칸으로만 두고 합계에 쓰지 않는다. 모르는 값은 null(0 아님).
import { clean, isBlank, parseWon } from './text.mjs';

// 종류 칸 첫 항목 → 숫자만 있는 금액의 단위. 목록에 없으면(예: '기타') 단위 미상.
const MEDIUM_UNIT = {
  네이버페이: '원',
  상품권: '원',
  쿠폰: '원',
  라이프케어: '원',
  'M마켓 포인트': 'P',
};
const UNIT_RE = /^([\d,]+(?:\.\d+)?)\s*(GB|MB|개|매|P|원)$/i;

/** 종류 칸 '네이버페이 · 15,900원 이상' → { medium, tags[], inKind, estWon } */
export function parseKind(raw) {
  const parts = clean(raw).split(/\s*·\s*/).filter(Boolean);
  const medium = parts[0] ?? null;
  const tags = parts.slice(1);
  const est = tags.map((t) => t.match(/^추정가\s*([\d,]+)\s*원$/)).find(Boolean);
  return { medium, tags, inKind: tags.includes('현물보너스'), estWon: est ? parseWon(est[1]) : null };
}

/**
 * @param {string} amountRaw 1회 금액 칸
 * @param {string} kindRaw 종류 칸
 * @param {string} [totalRaw] 합계 칸(있으면)
 */
// 종류 칸으로 단위를 못 정할 때(예: '기타')만 혜택 이름으로 보조 판단. 출처는 unitSource로 남긴다.
function unitFromName(name) {
  const t = clean(name);
  if (/M\s*마켓\s*포인트/.test(t)) return 'P';
  if (/네이버\s*페이|N\s*pay/i.test(t) || /상품권/.test(t)) return '원';
  return null;
}

export function parseAmount(amountRaw, kindRaw, totalRaw, nameRaw) {
  const kind = parseKind(kindRaw);
  const out = { raw: amountRaw, value: null, unit: null, unitSource: null, medium: kind.medium, inKind: kind.inKind, estWon: kind.estWon, totalRaw: totalRaw ?? null, totalValue: null, warnings: [] };
  const t = clean(amountRaw);
  let m;
  if (isBlank(t)) {
    // 금액 없음 — null 유지
  } else if ((m = t.match(/^([\d,]+)$/))) {
    out.value = parseWon(m[1]);
    out.unit = MEDIUM_UNIT[kind.medium] ?? null;
    out.unitSource = out.unit ? 'kind' : null;
    if (!out.unit && nameRaw) {
      out.unit = unitFromName(nameRaw);
      out.unitSource = out.unit ? 'name' : null;
    }
    if (!out.unit) out.warnings.push(`단위 미상(종류 '${kind.medium ?? ''}')`);
  } else if ((m = t.match(UNIT_RE))) {
    out.value = Number(m[1].replace(/,/g, ''));
    out.unit = m[2].toUpperCase() === 'GB' || m[2].toUpperCase() === 'MB' ? m[2].toUpperCase() : m[2];
    out.unitSource = 'amount';
  } else {
    out.warnings.push(`금액 해석 불가 '${t}'`);
  }
  if (totalRaw !== undefined && !isBlank(totalRaw)) {
    out.totalValue = parseWon(totalRaw);
    if (out.totalValue === null) out.warnings.push(`합계 해석 불가 '${clean(totalRaw)}'`);
  }
  return out;
}
