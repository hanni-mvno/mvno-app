// 공식 페이지 수집(W4). GitHub Actions(비공개 저장소)에서 쌀먹 수집 뒤에 실행한다.
// 흐름: 쌀먹 기록의 통신사·행사 번호 → 공식 페이지(헬로는 JSON) 1건 → 원문 보관(바뀔 때만)
//       → 글자 읽기(조건·지급·유효기간·종류 단서) → archive/official/{통신사}/{번호}.json
//       → (진행 중 회차일 때만) 본문 이미지 최대 12장 보관(장당 5MB, 1회 실행 총량 상한)
// 원칙: 요청 간격 지킴, 재시도 없음, 실패는 기록만. 회선·명의 등 개인정보는 어떤 요청에도 넣지 않는다.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { getOnce, FetchError } from './http.mjs';
import { officialRequests, extractOfficial, hasOfficialModule, OfficialReadError, MAX_IMAGES } from '../lib/official/carriers.mjs';
import { readOfficial } from '../lib/official/read.mjs';

export const RECHECK_AFTER_MS = 20 * 60 * 60 * 1000;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_RUN_BUDGET = 80 * 1024 * 1024;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback);
function writeJson(p, value) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(value, null, 1) + '\n');
}
/** 한국 날짜(YYYY-MM-DD) — 행사 기간이 한국 날짜라서 */
export const kstDate = (d) => new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
export const officialKey = (slug, extId) => `${slug}/${extId}`;
export const officialResultPath = (archiveDir, slug, extId) => join(archiveDir, 'official', slug, `${extId}.json`);

/** 공식 수집 대상 고르기(순수 함수 — 테스트 대상) */
export function pickOfficialTargets(records, state, { forced = new Set(), max = 16, nowMs }) {
  const today = kstDate(new Date(nowMs));
  const byId = new Map();
  for (const r of records) {
    if (!hasOfficialModule(r.slug)) continue;
    const k = officialKey(r.slug, r.extId);
    const cur = byId.get(k) ?? { key: k, slug: r.slug, extId: r.extId, latestStart: '', active: false };
    if (r.startDate > cur.latestStart) cur.latestStart = r.startDate;
    if ((r.endDate ?? r.startDate) >= today) cur.active = true;
    byId.set(k, cur);
  }
  const due = [...byId.values()].filter((t) => {
    if (forced.has(t.key)) return true;
    const s = state.ids[t.key];
    if (!s) return true;
    if (nowMs - Date.parse(s.triedAt) < RECHECK_AFTER_MS) return false;
    return t.active || Boolean(s.end && s.end >= today);
  });
  const rank = (t) => (forced.has(t.key) ? 0 : !state.ids[t.key] ? 1 : 2);
  due.sort((a, b) => rank(a) - rank(b) || b.latestStart.localeCompare(a.latestStart) || a.key.localeCompare(b.key));
  return due.slice(0, max);
}

/** 파일 앞부분으로 이미지 종류 확인(PNG·JPEG·GIF·WEBP), 아니면 null */
export function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

function extOf(type, url) {
  if (/png/i.test(type)) return 'png';
  if (/jpe?g/i.test(type)) return 'jpg';
  if (/gif/i.test(type)) return 'gif';
  if (/webp/i.test(type)) return 'webp';
  return (url.match(/\.(png|jpe?g|gif|webp)(?:$|\?)/i)?.[1] || 'bin').toLowerCase();
}

/**
 * @param {{archiveDir: string, records: object[], forced?: Set<string>, max?: number, gapMs?: number, imageGapMs?: number,
 *          imageBudget?: number, fetchImpl?: typeof fetch, now?: () => Date, log?: Function}} opt
 */
export async function runOfficial({ archiveDir, records, forced = new Set(), max = 16, gapMs = 3000, imageGapMs = 1500, imageBudget = IMAGE_RUN_BUDGET, fetchImpl, now = () => new Date(), log = () => {} }) {
  const statePath = join(archiveDir, 'state', 'official.json');
  const state = readJson(statePath, { version: 1, ids: {}, images: {} });
  state.images ??= {};
  const report = { picked: 0, ok: [], changed: [], readFail: [], fetchFail: [], images: { saved: 0, bytes: 0, skipped: 0, failed: 0 } };
  const targets = pickOfficialTargets(records, state, { forced, max, nowMs: now().getTime() });
  report.picked = targets.length;
  let budget = imageBudget;
  let first = true;
  const wait = async (ms) => { if (!first) await sleep(ms); first = false; };

  for (const t of targets) {
    const plan = officialRequests(t.slug, t.extId);
    const prev = state.ids[t.key] ?? {};
    const triedAt = now().toISOString();
    let got = null;
    let usedUrl = null;
    const errors = [];
    for (const rq of plan.requests) {
      await wait(gapMs);
      try {
        got = await getOnce(rq.url, { accept: rq.accept, method: rq.method, form: rq.form ?? null, fetchImpl });
        usedUrl = rq.url;
        break;
      } catch (e) {
        if (!(e instanceof FetchError)) throw e;
        errors.push(`${e.kind}: ${e.message}`);
      }
    }
    if (!got) {
      state.ids[t.key] = { ...prev, triedAt, lastError: errors.join(' / '), lastStatus: 'fetch_fail' };
      if (!prev.status) state.ids[t.key].status = 'fetch_fail';
      report.fetchFail.push(`${t.key} — ${errors.join(' / ')}`);
      writeResult(archiveDir, t, plan, state.ids[t.key], null);
      continue;
    }
    const format = plan.requests.find((r) => r.url === usedUrl).format;
    const contentSha = sha256(got.body);
    const changed = prev.contentSha !== contentSha;
    if (changed) {
      const stamp = triedAt.replace(/[-:.]/g, '');
      const snap = join(archiveDir, 'snapshots', 'official', t.slug, t.extId, `${stamp}_${contentSha.slice(0, 8)}.${format}.gz`);
      mkdirSync(dirname(snap), { recursive: true });
      writeFileSync(snap, gzipSync(got.body, { level: 9 }));
    }
    let extracted = null;
    let read = null;
    let entry;
    try {
      extracted = extractOfficial(t.slug, got.body.toString('utf8'), usedUrl);
      read = readOfficial(extracted);
      entry = { status: 'ok', lastStatus: 'ok', triedAt, fetchedAt: triedAt, url: usedUrl, contentSha, start: extracted.start, end: extracted.end, title: extracted.title, images: prev.contentSha === contentSha ? (prev.images ?? []).filter((i) => i.sha) : [] }; // 실패한 이미지는 다음 확인 때 다시
      report.ok.push(t.key);
      if (changed) report.changed.push(`${t.key} ${extracted.title}`);
    } catch (e) {
      if (!(e instanceof OfficialReadError)) throw e;
      entry = { ...prev, status: 'read_fail', lastStatus: 'read_fail', triedAt, fetchedAt: triedAt, url: usedUrl, contentSha, lastError: e.message, images: [] };
      report.readFail.push(`${t.key} — ${e.message}`);
    }
    // 이미지: 진행 중(또는 기간 미상) 회차만, 아직 안 받은 것만
    const today = kstDate(now());
    if (extracted && (!extracted.end || extracted.end >= today)) {
      const have = new Set((entry.images || []).map((i) => i.url));
      for (const url of extracted.images.slice(0, MAX_IMAGES)) {
        if (have.has(url)) continue;
        const known = state.images[url];
        if (known?.sha) { entry.images.push({ url, sha: known.sha, bytes: known.bytes, file: known.file }); continue; }
        if (budget <= 0) { report.images.skipped++; continue; }
        await wait(imageGapMs);
        try {
          // 헬로 CDN은 형식(content-type)을 안 보내는 경우가 있어 비어 있으면 파일 앞부분으로 확인
          const img = await getOnce(url, { accept: /^(image\/|$)/i, maxBytes: Math.min(IMAGE_MAX_BYTES, budget), fetchImpl });
          const sniffed = sniffImage(img.body);
          if (!sniffed) throw new FetchError('type', `이미지가 아님(${img.type || '형식 없음'})`);
          if (!img.type) img.type = sniffed;
          const sha = sha256(img.body);
          const file = join('snapshots', 'official-img', t.slug, `${sha}.${extOf(img.type, url)}`);
          if (!existsSync(join(archiveDir, file))) {
            mkdirSync(dirname(join(archiveDir, file)), { recursive: true });
            writeFileSync(join(archiveDir, file), img.body);
            budget -= img.body.length;
            report.images.saved++;
            report.images.bytes += img.body.length;
          }
          state.images[url] = { sha, bytes: img.body.length, file, at: triedAt };
          entry.images.push({ url, sha, bytes: img.body.length, file });
        } catch (e) {
          if (!(e instanceof FetchError)) throw e;
          entry.images.push({ url, error: `${e.kind}: ${e.message}` });
          report.images.failed++;
        }
      }
    }
    state.ids[t.key] = entry;
    writeResult(archiveDir, t, plan, entry, extracted ? { extracted, read } : null);
  }
  state.lastRunAt = now().toISOString();
  writeJson(statePath, state);
  log(officialSummaryText(report));
  return report;
}

/** archive/official/{통신사}/{번호}.json — 읽기에 성공한 적 있으면 그 내용은 남기고 상태만 갱신 */
function writeResult(archiveDir, t, plan, entry, fresh) {
  const p = officialResultPath(archiveDir, t.slug, t.extId);
  const old = readJson(p, null);
  const base = fresh ? { extracted: fresh.extracted, read: fresh.read, readAt: entry.fetchedAt } : { extracted: old?.extracted ?? null, read: old?.read ?? null, readAt: old?.readAt ?? null };
  writeJson(p, {
    schema: 1, slug: t.slug, extId: t.extId, page: plan.page,
    status: entry.status, lastStatus: entry.lastStatus, lastError: entry.lastStatus === 'ok' ? null : entry.lastError ?? null,
    triedAt: entry.triedAt, url: entry.url ?? null, contentSha: entry.contentSha ?? null,
    images: (entry.images || []).map((i) => ({ url: i.url, sha: i.sha ?? null, bytes: i.bytes ?? null, error: i.error ?? null })),
    ...base,
  });
}

export function officialSummaryText(r) {
  const lines = ['', '## 공식 페이지', '', `- 이번에 확인: ${r.picked}건 · 읽기 성공 ${r.ok.length}(내용 바뀜 ${r.changed.length}) · 읽기 실패 ${r.readFail.length} · 접속 실패 ${r.fetchFail.length}`,
    `- 이미지: 새로 보관 ${r.images.saved}장(${(r.images.bytes / 1048576).toFixed(1)}MB) · 실패 ${r.images.failed} · 용량 상한으로 건너뜀 ${r.images.skipped}`];
  const sec = (title, list) => (list.length ? ['', `### ${title}`, ...list.map((x) => `- ${x}`)] : []);
  lines.push(...sec('내용 바뀜', r.changed), ...sec('읽기 실패', r.readFail), ...sec('접속 실패', r.fetchFail));
  return lines.join('\n');
}
