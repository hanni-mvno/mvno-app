// 지난 판독 다시 쓰기(01-02): 기간만 바뀌고 내용이 같은 회차는 Gemini를 다시 부르지 않고 지난 회차의 판독을 이어 쓴다.
// 1월 1일에 통신사들이 기간을 한꺼번에 바꾸면서 38건이 밀렸는데, 그중 6건은 글자·그림이 지난번과 똑같았음.
//  - 같음(same): 판독에 쓰는 글자와 그림이 모두 같음(입력 해시가 같음)
//  - 거의 같음(near): 그림이 모두 같고, 바뀐 줄이 조금(한쪽 15줄까지)이며, 바뀐 줄 안의 금액·개월·횟수·용량·지급 수단·코드·요금제 글자가 앞뒤로 똑같음
//    (휴일 날짜, 해지 조건 문구, 행사 기간 같은 것). 새 문구는 판독 경고로 붙여 사람이 볼 수 있게 한다.
// 확실하지 않으면 다시 쓰지 않는다 → 지금처럼 Gemini 차례.
//  - Gemini가 직접 읽은 회차만 원본으로(다시 쓴 판독을 또 다시 쓰지 않음 — 작은 차이가 쌓이지 않게)
//  - 지난 판독에 요금·금액이 하나도 없으면(불완전) 다시 쓰지 않음
//  - 지난 판독 글에 새 페이지에 없는 날짜가 있으면 다시 쓰지 않음(예: '12월 31일까지 지급')
import { readFileSync, writeFileSync } from 'node:fs';
import { AI_MODEL, REREAD, allLines, inputHash, pickAiTargets, usableImages } from './ai-read.mjs';
import { READ_VERSION, readIncomplete } from '../lib/interpret/reading.mjs';
import { FREE_MODEL } from '../lib/interpret/free-read.mjs';
import { editionSince } from '../lib/official/read.mjs';

export const NEAR_MAX_LINES = 15;
/** 바뀌면 판독이 달라질 수 있는 글자. 'N개월 내/이내'(해지 조건)는 지급 개월이 아니라 뺀다 */
const KEY_RE = /\d[\d,.]*\s*(?:만\s*\d*\s*천?|천)?\s*(?:원|P(?![A-Za-z])|포인트)|\d[\d.]*\s*(?:GB|MB|분|건|회|종|명|%)|\d+\s*개월(?!\s*(?:내|이내|안))|[xX×]\s*\d+|네이버\s*페이|N\s*페이|N\s*pay|상품권|포인트|쿠폰|캐시|현금|코드|요금제|유심|무제한/gi;
const keyTokens = (lines) => lines.flatMap((l) => (l.match(KEY_RE) ?? []).map((t) => t.replace(/[\s,]/g, '').toLowerCase())).sort();
/** a에는 있고 b에는 없는 줄(같은 줄이 여러 번이면 수까지) */
function extraLines(a, b) {
  const left = new Map();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  return a.filter((x) => { const n = left.get(x) ?? 0; if (n) { left.set(x, n - 1); return false; } return true; });
}
const DATE_RE = /(?:\d{2,4}\s*[년./-]\s*)?\d{1,2}\s*(?:월\s*\d{1,2}\s*일|\/\s*\d{1,2}(?!\d))/g;
const datesIn = (s) => (String(s ?? '').match(DATE_RE) ?? []).map((d) => d.match(/\d+/g).slice(-2).map(Number).join('/'));
const noDates = (l) => l.replace(/\d{4}\s*[-.]\s*\d{1,2}\s*[-.]\s*\d{1,2}/g, '').replace(DATE_RE, '').replace(/\([월화수목금토일]\)/g, '').replace(/[\s~()※,.-]/g, '');
const HOLIDAY_RE = /^(신정|설날|설 연휴|추석|성탄절|공휴일|대체공휴일|매주 일요일|삼일절|어린이날|부처님|현충일|광복절|개천절|한글날)/;

/** 두 회차 입력 비교 → { kind: 'same'|'near', added: 새 문구(날짜·휴일만 바뀐 줄 제외) } 또는 null */
export function compareInputs(prev, cur) {
  if (JSON.stringify(prev.shas) !== JSON.stringify(cur.shas)) return null;
  const added = extraLines(cur.lines, prev.lines);
  const removed = extraLines(prev.lines, cur.lines);
  if (!added.length && !removed.length) return JSON.stringify(prev.lines) === JSON.stringify(cur.lines) ? { kind: 'same', added: [] } : null;
  if (added.length > NEAR_MAX_LINES || removed.length > NEAR_MAX_LINES) return null;
  if (JSON.stringify(keyTokens(added)) !== JSON.stringify(keyTokens(removed))) return null;
  const before = new Set(removed.map(noDates));
  return { kind: 'near', added: added.filter((l) => !HOLIDAY_RE.test(l) && noDates(l) && !before.has(noDates(l))) };
}

/** 지난 판독 글에 적힌 날짜가 모두 새 글자에도 있는지 */
export function datesStillValid(read, lines) {
  const now = new Set(lines.flatMap(datesIn));
  const texts = [...(read.plans ?? []).flatMap((p) => [p.name, p.feeNote]), ...(read.benefits ?? []).flatMap((b) => [b.name, b.when, b.note])];
  return texts.flatMap(datesIn).every((d) => now.has(d));
}

/**
 * 판독 대상 가운데 지난 회차 판독을 그대로 쓸 수 있는 것을 채운다(Gemini를 부르지 않음 — 키·한도와 무관).
 * @returns {{same: string[], near: string[]}}
 */
export function runReuse(archiveDir, { today, model = AI_MODEL, now = () => new Date() } = {}) {
  const report = { same: [], near: [] };
  for (const t of pickAiTargets(archiveDir, { today, model })) {
    if (t.reread) continue; // 일부러 다시 읽는 목록
    const d = JSON.parse(readFileSync(t.path, 'utf8'));
    const ed = d.editions[t.edKey];
    const cur = { lines: allLines(ed.extracted), shas: usableImages(archiveDir, ed).map((i) => i.sha) };
    const sources = Object.entries(d.editions)
      .filter(([k, e]) => k !== t.edKey && e?.extracted && e.ai?.read && !e.ai.reused && e.ai.model !== FREE_MODEL && e.ai.model === model && e.ai.version === READ_VERSION && !(REREAD[t.key] && String(e.ai.at ?? '') < REREAD[t.key]) && !readIncomplete(e.ai.read))
      .sort(([ka, a], [kb, b]) => editionSince(b).localeCompare(editionSince(a)) || kb.localeCompare(ka));
    let hit = null;
    for (const [k, e] of sources) {
      const imgs = usableImages(archiveDir, e);
      const lines = allLines(e.extracted);
      if (inputHash(lines, imgs) !== e.ai.inputHash) continue; // 그 판독이 지금 보관된 글자·그림으로 읽은 것이 아님
      const c = compareInputs({ lines, shas: imgs.map((i) => i.sha) }, cur);
      if (!c || !datesStillValid(e.ai.read, cur.lines)) continue;
      if (!hit || (hit.kind === 'near' && c.kind === 'same')) hit = { ...c, key: k, ed: e };
      if (hit.kind === 'same') break;
    }
    if (!hit) continue;
    const from = hit.ed.extracted.start ?? hit.key;
    const read = structuredClone(hit.ed.ai.read);
    read.notes = [...(read.notes ?? []), `지난 기간(${from} 시작) 판독을 이어 씀 — ${hit.kind === 'same' ? '글자와 그림이 그때와 똑같음' : '그림과 금액·개월·코드 글자는 그때와 같음'}(Gemini 다시 안 부름)`];
    read.warnings = [...(read.warnings ?? []), ...hit.added.slice(0, 4).map((l) => `지난 기간과 달라진 문구: ${l}`.slice(0, 200)), ...(hit.added.length > 4 ? [`달라진 문구 ${hit.added.length - 4}줄 더 있음 — 공식 페이지 확인`] : [])];
    const src = hit.ed.ai;
    ed.ai = { version: src.version, inputHash: t.hash, at: now().toISOString(), input: src.input, state: 'ai', model: src.model, read, reused: { kind: hit.kind, edition: hit.key, at: src.at }, tokens: { in: 0, out: 0 }, sec: 0 };
    writeFileSync(t.path, JSON.stringify(d, null, 1) + '\n');
    report[hit.kind].push(t.key);
  }
  return report;
}

export function reuseSummaryText(r) {
  const n = r ? r.same.length + r.near.length : 0;
  if (!n) return '';
  return `- 지난 판독 이어 쓰기(Gemini 안 씀): ${n}건${r.same.length ? ` · 내용 똑같음 ${r.same.length}(${r.same.join(', ')})` : ''}${r.near.length ? ` · 날짜·조건 문구만 바뀜 ${r.near.length}(${r.near.join(', ')})` : ''}`;
}
