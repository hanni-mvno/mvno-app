// 쌀먹 행사 상세 HTML → 원문층(해석 전 문자열) (설계 §4.3).
// 표 읽기 방식은 기존 mvno-manager/lib/event-lookup.mjs(htmlTree, catalog·plan-peak 표)를 이어받았다.
// 바뀐 점: 해석은 하지 않고 칸 원문만 돌려줌, 합계 칸(5번째) 보존, 유의사항의 이벤트 코드 후보 추출,
//          본문 해시(content_sha256)용 텍스트 제공, 기존 store.mjs 의존 제거.
// 스크립트·스타일은 버리고 실행하지 않는다. 문서 일부만 읽혀도 읽힌 부분과 경고를 함께 돌려준다.
import { CODE_BEFORE_INPUT_RE } from './interpret/text.mjs';

export const PARSER_VERSION = 'ssalmuk-2'; // ssalmuk-2: 쌀먹 계산 숫자(summary) 추가(F-1)

const ORIGIN = 'https://ssalmuk.life';
const URL_RE = /^\/events\/([a-z0-9-]+)\/([A-Za-z0-9_-]+)\/(\d{4}-\d{2}-\d{2})\/?$/;

export class ParseError extends Error {}

/** 쌀먹 개별 행사 주소만 허용. 정규화한 주소와 행사 키를 돌려준다. */
export function validateEventUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) throw new ParseError('쌀먹 행사 주소를 확인해 주세요.');
  let url;
  try { url = new URL(value.trim()); } catch { throw new ParseError('쌀먹 행사 주소를 확인해 주세요.'); }
  const m = url.pathname.match(URL_RE);
  if (url.origin !== ORIGIN || url.username || url.password || url.search || url.hash || !m) {
    throw new ParseError('ssalmuk.life의 개별 행사 주소(/events/통신사/행사ID/시작일)만 조회할 수 있습니다.');
  }
  return { url: `${ORIGIN}/events/${m[1]}/${m[2]}/${m[3]}`, slug: m[1], extId: m[2], startDate: m[3], key: `${m[1]}/${m[2]}/${m[3]}` };
}

function decode(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', middot: '·', hellip: '…' };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, key) => {
    if (key[0] !== '#') return named[key.toLowerCase()] ?? whole;
    const n = key[1].toLowerCase() === 'x' ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '�';
  });
}

function htmlTree(html) {
  const source = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|head|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const root = { tag: '', attrs: {}, children: [] };
  const stack = [root];
  const voids = new Set(['br', 'img', 'meta', 'link', 'hr', 'input', 'area', 'base', 'embed', 'source', 'wbr', 'col']);
  const tokens = source.match(/<(?:"[^"]*"|'[^']*'|[^'">])*?>|[^<]+/g) || [];
  if (tokens.length > 200000) throw new ParseError('행사 자료가 너무 복잡해 읽을 수 없습니다.');
  for (const token of tokens) {
    if (!token.startsWith('<')) { stack.at(-1).children.push(decode(token)); continue; }
    const end = token.match(/^<\/\s*([a-z][\w:-]*)/i);
    if (end) {
      const tag = end[1].toLowerCase();
      const i = stack.findLastIndex((n) => n.tag === tag);
      if (i > 0) stack.length = i;
      continue;
    }
    const start = token.match(/^<\s*([a-z][\w:-]*)\b([\s\S]*?)\/?\s*>$/i);
    if (!start) continue;
    const attrs = Object.create(null);
    for (const m of start[2].matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s'"=<>`]+)))?/g)) attrs[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
    const node = { tag: start[1].toLowerCase(), attrs, children: [] };
    stack.at(-1).children.push(node);
    if (!voids.has(node.tag) && !token.endsWith('/>')) {
      if (stack.length >= 512) throw new ParseError('행사 자료가 너무 복잡해 읽을 수 없습니다.');
      stack.push(node);
    }
  }
  return root;
}

const hasClass = (n, name) => typeof n !== 'string' && String(n.attrs.class || '').split(/\s+/).includes(name);
function all(node, pred) {
  if (typeof node === 'string') return [];
  const found = pred(node) ? [node] : [];
  for (const c of node.children) if (typeof c !== 'string') found.push(...all(c, pred));
  return found;
}
const first = (node, pred) => all(node, pred)[0];
const ofClass = (node, name) => first(node, (n) => hasClass(n, name));
// 버튼(캘린더 추가 등)은 표 칸 원문에서 뺀다
const SKIP_TAGS = new Set(['button']);
function nodeText(node, lineBreaks = false) {
  if (!node) return '';
  if (typeof node === 'string') return node.replace(/\s+/g, ' ');
  if (SKIP_TAGS.has(node.tag)) return '';
  if (node.tag === 'br') return lineBreaks ? '\n' : ' ';
  const blockish = /^(div|p|li|tr|h[1-6]|span)$/.test(node.tag) && lineBreaks;
  const v = node.children.map((c) => nodeText(c, lineBreaks)).join(blockish ? '\n' : ' ');
  return lineBreaks ? v.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n') : v.replace(/\s+/g, ' ').trim();
}
// 대상 칸처럼 원문 줄바꿈(또는 <br>, 블록 요소)으로 여러 항목을 나눈 칸 → 줄 목록.
// 쌀먹 대상 칸은 <br> 없이 원문 줄바꿈으로만 나뉜다(KT 1828 '5,000원 이상' / '10,000원 미만').
function rawLines(node) {
  const parts = [];
  const walk = (n) => {
    if (typeof n === 'string') { parts.push(n); return; }
    if (SKIP_TAGS.has(n.tag)) return;
    if (n.tag === 'br') { parts.push('\n'); return; }
    const block = /^(div|p|li|tr)$/.test(n.tag);
    if (block) parts.push('\n');
    n.children.forEach(walk);
    if (block) parts.push('\n');
  };
  walk(node);
  return parts.join('').split(/\r?\n/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function tableRows(table) {
  const body = first(table, (n) => n.tag === 'tbody') || table;
  return all(body, (n) => n.tag === 'tr').map((r) => r.children.filter((n) => typeof n !== 'string' && (n.tag === 'td' || n.tag === 'th')));
}

// ── 쌀먹 계산 숫자(F-1) ──
// 요금제별 표(#plan-peak-table: 요금제·월요금·유지·총요금·총사은품·순이익, 1위 행 tr.plan-best)와
// 요약 칸(#sum-hold·#sum-gift·#sum-profit·#sum-monthly), 1위 요금제의 사은품 줄(.gift-note).
// 다른 요금제의 사은품 줄은 페이지에 내장된 계산 자료(optionsByPlan, JSON)에서 읽는다 — 실행하지 않고 JSON 글자로만 읽으며,
// 못 읽으면 그 요금제는 사은품 줄 없이(= 친구초대 제외 계산 불가) 돌려준다. 해석은 lib/interpret/profit.mjs.
const byId = (node, id) => first(node, (n) => n.attrs.id === id);
const MAX_GIFT_LINES = 40;
const MAX_LINE_CHARS = 200;
const cleanLines = (lines) => (Array.isArray(lines) && lines.length <= MAX_GIFT_LINES && lines.every((l) => typeof l === 'string' && l.length <= MAX_LINE_CHARS) ? lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean) : null);

/** 페이지에 내장된 요금제×유지월 계산 자료 → 객체. 없거나 모양이 다르면 null */
function readOptionsByPlan(html) {
  const m = String(html).match(/const optionsByPlan = (\{[\s\S]*?\});\s*\n/);
  if (!m || m[1].length > 3_000_000) return null;
  try {
    const d = JSON.parse(m[1]);
    return d && typeof d === 'object' && !Array.isArray(d) ? d : null;
  } catch { return null; }
}

function readSummary(root, html, warnings) {
  const peak = first(root, (n) => n.tag === 'table' && (n.attrs.id === 'plan-peak-table' || hasClass(n, 'plan-peak')));
  const sumGift = byId(root, 'sum-gift');
  if (!peak && !sumGift) { warnings.push('쌀먹 계산 숫자를 읽지 못함 — 월 평균은 쌀먹 원문에서 직접 확인'); return null; }

  const header = peak ? all(first(peak, (n) => n.tag === 'thead') || peak, (n) => n.tag === 'th').map((n) => nodeText(n).replace(/\s+/g, '')) : [];
  const col = (re) => header.findIndex((v) => re.test(v));
  const cols = { name: col(/^요금제(?:명)?$/), fee: col(/^월요금/), hold: col(/^유지/), feeTotal: col(/^총요금/), giftTotal: col(/^총사은품/), profit: col(/^순이익/) };
  const options = readOptionsByPlan(html);
  const body = peak ? first(peak, (n) => n.tag === 'tbody') || peak : null;
  const rows = [];
  for (const tr of body ? all(body, (n) => n.tag === 'tr') : []) {
    const cells = tr.children.filter((n) => typeof n !== 'string' && (n.tag === 'td' || n.tag === 'th'));
    const get = (i) => (i >= 0 && cells[i] ? nodeText(cells[i]) : '');
    const name = get(cols.name);
    if (!name) continue;
    const row = { name, feeRaw: get(cols.fee), holdRaw: get(cols.hold), feeTotalRaw: get(cols.feeTotal), giftTotalRaw: get(cols.giftTotal), profitRaw: get(cols.profit), best: hasClass(tr, 'plan-best'), giftLines: null };
    const holdN = Number.parseInt(row.holdRaw.replace(/\D/g, ''), 10);
    const titled = cells[cols.name]?.attrs?.title;
    const byPlan = options && (Object.hasOwn(options, name) ? options[name] : titled && Object.hasOwn(options, titled) ? options[titled] : null);
    const opt = byPlan && Number.isInteger(holdN) && Object.hasOwn(byPlan, String(holdN)) ? byPlan[String(holdN)] : null;
    row.giftLines = cleanLines(opt?.gift_monthly_lines);
    rows.push(row);
  }
  if (!rows.length) warnings.push('요금제별 계산 표를 읽지 못함 — 쌀먹 월 평균은 원문에서 직접 확인');
  if (rows.length && !options) warnings.push('요금제별 사은품 줄(내장 계산 자료)을 읽지 못함 — 1위 요금제만 친구초대 제외 계산');

  // 1위 요금제(요약 칸이 보여 주는 요금제)의 사은품 줄: 화면에 보이는 글자가 기준이다
  const note = sumGift ? ofClass(sumGift, 'gift-note') : null;
  const giftLines = note ? note.children.filter((n) => typeof n !== 'string' && n.tag === 'div').map((n) => nodeText(n)).filter(Boolean) : [];
  const best = rows.find((r) => r.best) ?? null;
  if (best && sumGift) best.giftLines = giftLines;
  if (rows.length && !best) warnings.push('1위 요금제 행(plan-best)을 찾지 못함');
  const summary = {
    rows,
    holdRaw: nodeText(byId(root, 'sum-hold')),
    feeTotalRaw: nodeText(byId(root, 'sum-fee')),
    giftTotalRaw: sumGift ? sumGift.children.filter((c) => typeof c === 'string').join(' ').replace(/\s+/g, ' ').trim() : '',
    giftLines,
    profitRaw: nodeText(byId(root, 'sum-profit')),
    monthlyRaw: nodeText(byId(root, 'sum-monthly')),
  };
  if (!summary.monthlyRaw) warnings.push('쌀먹 요약의 월별 순이익 칸을 읽지 못함');
  return summary;
}

/**
 * @param {string} html
 * @param {string} url 행사 주소(검증함)
 */
export function parseEventPage(html, url) {
  const ref = validateEventUrl(url);
  const root = htmlTree(String(html ?? ''));
  const article = first(root, (n) => n.tag === 'article' && hasClass(n, 'event'));
  if (!article) throw new ParseError('행사 상세 영역을 찾지 못했습니다. 쌀먹 원문을 직접 확인해 주세요.');
  const warnings = [];

  // 머리 정보
  const top = ofClass(article, 'event-top');
  const title = nodeText(first(top || article, (n) => n.tag === 'strong'));
  const badge = nodeText(ofClass(top || article, 'badge'));
  const carrier = badge.replace(/\s*·\s*(만료|진행중?|예정)\s*$/, '').trim();
  const statusRaw = (badge.match(/·\s*(만료|진행중?|예정)\s*$/) || [])[1] ?? null;
  const meta = ofClass(article, 'meta');
  const range = nodeText(meta).match(/(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/);
  const codeHeader = nodeText(ofClass(meta || article, 'event-code')).replace(/^·?\s*코드\s*/, '').trim() || null;
  if (!title) warnings.push('행사 제목을 읽지 못함');
  if (!carrier) warnings.push('통신사 표시를 읽지 못함');
  if (!range) warnings.push('행사 기간을 읽지 못함');
  if (range && range[1] !== ref.startDate) warnings.push(`주소의 시작일(${ref.startDate})과 페이지 기간 시작(${range[1]})이 다름`);

  // 요금제 표(요금제별 요약)
  const peak = first(root, (n) => n.tag === 'table' && (n.attrs.id === 'plan-peak-table' || hasClass(n, 'plan-peak')));
  const header = peak ? all(first(peak, (n) => n.tag === 'thead') || peak, (n) => n.tag === 'th').map((n) => nodeText(n).replace(/\s+/g, '')) : [];
  const col = (re) => header.findIndex((v) => re.test(v));
  const plans = [];
  const nameCol = col(/^요금제(?:명)?$/);
  const feeCol = col(/^(월요금|월납부요금|월정액|할인요금)$/);
  const holdCol = col(/^유지(?:기간)?$/);
  for (const row of peak ? tableRows(peak) : []) {
    const get = (i) => (i >= 0 && row[i] ? nodeText(row[i]) : '');
    const name = get(nameCol);
    if (!name) continue;
    plans.push({ name, priceRaw: get(feeCol), holdingRaw: get(holdCol) });
  }
  if (!plans.length) warnings.push('요금제 표를 읽지 못함 — 요금제·요금은 직접 확인');

  // 혜택 표(사은품 목록): 이름 | 지급 시작·세부 | 1회 금액 | 횟수 | 합계 | 대상(여러 줄) | 종류
  const catalog = first(root, (n) => n.tag === 'table' && hasClass(n, 'catalog'));
  const benefits = [];
  let skipped = 0;
  for (const row of catalog ? tableRows(catalog) : []) {
    if (row.length < 7) { if (row.length) skipped++; continue; }
    const name = nodeText(ofClass(row[0], 'gift-label') || row[0]);
    if (!name) { skipped++; continue; }
    benefits.push({
      name,
      payout: nodeText(row[1]),
      amount: nodeText(row[2]),
      count: nodeText(row[3]),
      total: nodeText(row[4]),
      targets: rawLines(row[5]),
      kind: nodeText(row[6]),
    });
  }
  if (!benefits.length) warnings.push('혜택 표를 읽지 못함 — "혜택 없음"으로 판단하지 말 것');
  if (skipped) warnings.push(`혜택 표에서 칸 수가 맞지 않는 행 ${skipped}개를 건너뜀`);

  // 유의사항(요약)
  const notices = [];
  const box = ofClass(root, 'notice-summary');
  let heading = '유의사항';
  for (const node of box?.children || []) {
    if (typeof node === 'string') continue;
    if (/^h[2-4]$/.test(node.tag)) { heading = nodeText(node); continue; }
    const items = all(node, (n) => n.tag === 'li');
    for (const item of items.length ? items : node.tag === 'p' ? [node] : []) {
      const text = nodeText(item);
      if (text) notices.push({ heading, text });
    }
  }
  if (!notices.length) warnings.push('유의사항을 찾지 못함 — 의무조항 없음으로 판단하지 말 것');

  // 이벤트 코드: 머리 표시 + 유의사항에서 따옴표로 적힌 코드 후보
  const codes = [];
  if (codeHeader) codes.push({ code: codeHeader, source: 'header' });
  for (const n of notices) {
    if (!/코드/.test(n.text) || /추천|초대/.test(n.text)) continue; // 친구추천 코드는 이벤트 코드가 아님
    for (const m of n.text.matchAll(CODE_BEFORE_INPUT_RE)) {
      const code = m[1].trim();
      if (!/코드/.test(code) && !codes.some((c) => c.code === code)) codes.push({ code, source: 'notice' });
    }
  }

  const summary = readSummary(root, html, warnings);

  return {
    parserVersion: PARSER_VERSION,
    key: ref.key, url: ref.url, slug: ref.slug, extId: ref.extId,
    carrier, title, statusRaw,
    startDate: range ? range[1] : ref.startDate, endDate: range ? range[2] : null,
    codes, plans, benefits, notices, summary, warnings,
    contentText: nodeText(article, true),
  };
}
