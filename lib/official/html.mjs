// 공식 페이지용 아주 작은 HTML 도구(외부 패키지 없음, Node·브라우저 공용).
// 화면에 그리지 않고 '글자 줄'만 뽑는다. 원문은 바꾸지 않는다.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', times: '×', bull: '•', acute: '´', laquo: '«', raquo: '»' };

/** HTML 엔티티 풀기(&amp; &#40; &#x2F; 등) */
export function decodeEntities(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** 주석·script·style·noscript·svg·form 안 내용을 지운다 */
export function stripNoise(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
}

const BLOCK = /<\/?(p|div|li|ul|ol|dl|dt|dd|tr|table|thead|tbody|section|article|h[1-6]|br|hr|button|caption)\b[^>]*>/gi;

/**
 * HTML 조각 → 글자 줄 목록. 표 칸은 ' | '로 잇는다. 빈 줄·공백만 있는 줄은 버린다.
 * @returns {string[]}
 */
export function htmlToLines(html) {
  const s = stripNoise(html)
    .replace(/<\/t[dh]\s*>\s*<t[dh]\b[^>]*>/gi, ' | ')
    .replace(BLOCK, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(s)
    .split('\n')
    .map((l) => l.replace(/[\s ​﻿]+/g, ' ').trim())
    .filter((l) => l && !/^[|\s]*$/.test(l));
}

/** 태그를 모두 지운 한 줄 글자 */
export const textOf = (html) => htmlToLines(html).join(' ').replace(/\s+/g, ' ').trim();

/** startRe가 처음 맞는 곳부터 그 뒤 endRe가 처음 맞는 곳까지(못 찾으면 null/끝까지) */
export function sliceBetween(html, startRe, endRe = null) {
  const s = String(html ?? '');
  let a = s.search(startRe);
  if (a < 0) return null;
  // 태그 가운데(class="…")에서 맞았으면 그 태그 처음('<')부터 자른다
  const lt = s.lastIndexOf('<', a);
  if (lt >= 0 && lt > s.lastIndexOf('>', a - 1)) a = lt;
  if (!endRe) return s.slice(a);
  const rest = s.slice(a + 1);
  const b = rest.search(endRe);
  return b < 0 ? s.slice(a) : s.slice(a, a + 1 + b);
}

/** 조각 안 <img src> 주소들(절대 주소로). filter에 맞는 것만, 중복 제거, 순서 유지 */
export function imageUrls(html, baseUrl, filter = () => true) {
  const out = [];
  for (const m of String(html ?? '').matchAll(/<img\b[^>]*?\ssrc\s*=\s*(["'])(.*?)\1/gi)) {
    let u;
    try { u = new URL(decodeEntities(m[2]).trim(), baseUrl); } catch { continue; }
    if (u.protocol !== 'https:') continue;
    const href = u.href;
    if (filter(href) && !out.includes(href)) out.push(href);
  }
  return out;
}

/** 조각 안 <img alt> 글자들(minLen자 이상, 공백 정리, 중복·앞부분이 같은 짧은 것 제거, 순서 유지)
 *  — 유모바일 'HTML형' 행사는 요금·혜택이 카드 이미지의 alt 글자에 그대로 들어 있음(12-08 확인) */
export function imageAlts(html, minLen = 20) {
  const all = [];
  for (const m of String(html ?? '').matchAll(/<img\b[^>]*?\salt\s*=\s*(["'])([\s\S]*?)\1/gi)) {
    const t = decodeEntities(m[2]).replace(/[\s\u00a0\u200b\ufeff]+/g, ' ').trim();
    if (t.length >= minLen && !all.includes(t)) all.push(t);
  }
  // 접힌 카드(짧은 글)와 펼친 카드(같은 글 + 금액)가 함께 있으면 긴 쪽만
  return all.filter((t) => !all.some((o) => o !== t && o.startsWith(t)));
}

/** 'class="..."'에 이름이 들어간 여는 태그 위치들로 조각 나누기(마지막 조각은 끝까지) */
export function splitByClass(html, className) {
  const re = new RegExp(`<[a-z]+\\b[^>]*class\\s*=\\s*["'][^"']*\\b${className}\\b[^"']*["'][^>]*>`, 'gi');
  const idx = [...String(html).matchAll(re)].map((m) => m.index);
  return idx.map((a, i) => html.slice(a, idx[i + 1] ?? html.length));
}
