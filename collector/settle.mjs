// 판독 전 정리(2027-01-02, AI 안 씀): Gemini에 보내지 않아도 되는 것을 먼저 끝낸다.
//  1) 이어 쓰기: 모든 행사에 똑같이 붙는 공통 유의사항만 바뀐 회차는 지난 회차의 판독을 그대로 씀.
//     (SK세븐은 공통 문구 한 줄이 바뀌면 행사 18건이 한꺼번에 '새 내용'이 되어 무료 하루 한도를 다 썼음)
//  2) 안내 글: 요금제도 사은품도 없는 글(유심 사는 곳 안내, 바깥 페이지로 보내는 글)은 '실패'가 아니라 '혜택 없음'으로 끝냄.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { READ_VERSION, LOW_VALUE, isEmptyAnswer } from '../lib/interpret/reading.mjs';
import { allLines, usableImages, inputHash, nothingToRead } from './ai-read.mjs';

/** 행사 내용과 무관하게 모든 행사에 붙는 구역 제목 */
const COMMON = { sk7mobile: /^(?:이벤트 공통 유의 ?사항|\[\d+월(?: ?\d+차)?\] ?요금제 가입 유의 ?사항)$/ };

/** 공통 구역을 뺀 내용의 지문. 공통 구역이 없는 통신사는 null(이어 쓰기 안 함) */
export function coreHash(slug, extracted, imgs) {
  const re = COMMON[slug];
  if (!re || !extracted?.sections) return null;
  const sections = extracted.sections.filter((s) => !re.test(String(s.heading ?? '').replace(/\s+/g, ' ').trim()));
  const lines = allLines({ sections });
  if (!lines.length && !imgs.length) return null;
  return inputHash([extracted.title ?? '', ...lines], imgs);
}

/** 글자에 금액이 하나도 없음 → 판독 답이 비어도 맞는 답 */
export const noMoney = (lines) => !lines.some((l) => /\d[\d,.]*\s*(?:만|천)?\s*(?:원|포인트|P\b|꿀)/.test(l));

/** 혜택 없는 안내 글의 판독 칸 */
export function noneRead(base, why) {
  return { ...base, state: 'none', none: true, read: { version: READ_VERSION, plans: [], benefits: [], notes: [why], warnings: [] } };
}
/** Gemini가 '요금제·사은품 없음'이라고 답했을 때 그대로 받아들여도 되는가: 글자에 금액이 없거나, 유심 가입과 무관한 제목이거나, 같은 내용으로 두 번째 같은 답 */
export const acceptEmpty = ({ title, lines, tries }) => noMoney(lines) || LOW_VALUE.test(title ?? '') || tries >= 2;

export function runSettle(archiveDir, { today, now = () => new Date() } = {}) {
  const report = { carried: [], none: [] };
  const dir = join(archiveDir, 'official');
  if (!existsSync(dir)) return report;
  for (const slug of readdirSync(dir)) {
    if (slug.startsWith('.')) continue;
    let files = [];
    try { files = readdirSync(join(dir, slug)).filter((f) => f.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      const path = join(dir, slug, f);
      let d;
      try { d = JSON.parse(readFileSync(path, 'utf8')); } catch { continue; }
      const ed = d.editions?.[d.latest];
      const ex = ed?.extracted;
      if (!ex?.sections || (ex.end && ex.end < today)) continue;
      const lines = allLines(ex);
      const imgs = usableImages(archiveDir, ed);
      const hash = inputHash(lines, imgs);
      const current = ed.ai?.inputHash === hash && ed.ai.version === READ_VERSION;
      if (current && ed.ai.read) continue;
      const key = `${slug}/${f.replace(/\.json$/, '')}`;
      const base = { version: READ_VERSION, inputHash: hash, at: now().toISOString(), model: ed.ai?.model ?? null, input: { lines: lines.length, images: imgs.length, mode: 'settle' } };
      if (nothingToRead(lines, imgs)) {
        ed.ai = noneRead(base, '바깥 페이지로 안내하는 글 — 이 글에는 요금제·사은품이 없음');
        report.none.push(key);
      } else if (current && isEmptyAnswer(ed.ai.error) && acceptEmpty({ title: ex.title, lines, tries: ed.ai.tries ?? 1 })) {
        ed.ai = noneRead(base, '요금제·사은품이 없는 안내 글');
        report.none.push(key);
      } else {
        const core = coreHash(slug, ex, imgs);
        if (!core) continue;
        const prev = Object.entries(d.editions).filter(([k, e]) => k !== d.latest && e.ai?.read && e.ai.version === READ_VERSION && coreHash(slug, e.extracted, usableImages(archiveDir, e)) === core)
          .sort(([, a], [, b]) => String(b.ai.at ?? '').localeCompare(String(a.ai.at ?? '')))[0];
        if (!prev) continue;
        const note = '공통 유의사항만 바뀌어 지난 판독을 이어 씀';
        const ai = structuredClone(prev[1].ai);
        ed.ai = { ...ai, inputHash: hash, carriedFrom: prev[0], read: { ...ai.read, notes: [...(ai.read.notes ?? []).filter((n) => n !== note), note] } };
        report.carried.push(key);
      }
      writeFileSync(path, JSON.stringify(d, null, 1) + '\n');
    }
  }
  return report;
}

export function settleSummaryText(r) {
  if (!r || (!r.carried.length && !r.none.length)) return '';
  return `- 판독 전 정리(Gemini 안 씀): 지난 판독 이어 씀 ${r.carried.length}건${r.carried.length ? `(${r.carried.join(', ')})` : ''}, 혜택 없는 안내 글 ${r.none.length}건${r.none.length ? `(${r.none.join(', ')})` : ''}`;
}
