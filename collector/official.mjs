// 공식 페이지 수집(W4). GitHub Actions(비공개 저장소)에서 쌀먹 수집 뒤에 실행한다.
// 흐름: 쌀먹 기록의 통신사·행사 번호 → 공식 페이지(헬로는 JSON) 1건 → 원문 보관(바뀔 때만)
//       → 글자 읽기(조건·지급·유효기간·종류 단서) → archive/official/{통신사}/{번호}.json
//       → (진행 중 회차일 때만) 본문 이미지 최대 12장 보관(장당 5MB, 1회 실행 총량 상한)
// 원칙: 요청 간격 지킴, 재시도는 연결 실패·시간 초과 때 15초 뒤 1번만, 실패는 기록만. 회선·명의 등 개인정보는 어떤 요청에도 넣지 않는다.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
const HERE = dirname(fileURLToPath(import.meta.url));
import { getOnce, FetchError } from './http.mjs';
import { openWooriwon } from './wooriwon.mjs';
import { officialRequests, extractOfficial, hasOfficialModule, OfficialReadError, maxImages, OFFICIAL_MODULE_VERSION } from '../lib/official/carriers.mjs';
import { readOfficial, editionSince } from '../lib/official/read.mjs';

export const RECHECK_AFTER_MS = 20 * 60 * 60 * 1000;
/** 끝난 행사 번호도 이 기간 동안은 RECHECK_IDLE_MS마다 다시 봐서 같은 번호의 새 회차를 놓치지 않는다(헬로·KT는 같은 주소를 덮어씀) */
export const WATCH_ENDED_DAYS = 210;
export const RECHECK_IDLE_MS = 72 * 60 * 60 * 1000;
/** 원문 보관 기간: 회차가 끝난 뒤 12개월(하니 님 결정 12-03). 지난 것은 삭제 '후보'로 보고만 한다 */
export const ORIGINAL_KEEP_MONTHS = 12;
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
export const OFFICIAL_MAX_PER_RUN = 40; // 12-20: KT M 행사 목록 추가로 진행 중 약 85건 × 20시간마다 ÷ 하루 2회 수집(그전 24 — 진행 중 52건)
export function pickOfficialTargets(records, state, { forced = new Set(), max = OFFICIAL_MAX_PER_RUN, nowMs }) {
  const today = kstDate(new Date(nowMs));
  const byId = new Map();
  for (const r of records) {
    if (!hasOfficialModule(r.slug)) continue;
    const k = officialKey(r.slug, r.extId);
    const cur = byId.get(k) ?? { key: k, slug: r.slug, extId: r.extId, latestStart: '', latestEnd: '', active: false };
    if (r.startDate > cur.latestStart) cur.latestStart = r.startDate;
    if ((r.endDate ?? r.startDate) > cur.latestEnd) cur.latestEnd = r.endDate ?? r.startDate;
    if ((r.endDate ?? r.startDate) >= today) cur.active = true;
    byId.set(k, cur);
  }
  const due = [...byId.values()].filter((t) => {
    if (forced.has(t.key)) return true;
    const s = state.ids[t.key];
    if (!s) return t.active || t.slug !== 'wooriwon'; // 우리WON은 끝난 행사를 지워서 처음 보는 지난 행사는 확인할 것이 없음(01-02)
    const since = nowMs - Date.parse(s.triedAt);
    // 읽는 규칙(모듈 판)이 바뀌면 20시간을 기다리지 않음: 읽기 실패한 번호, 진행 중인 번호(12-11: 읽기 실패 4건을 고친 뒤 다음 날 저녁까지 기다리던 문제)
    // (판 기록이 없는 예전 기록은 읽기 실패만 해당 — 정상 기록을 한꺼번에 다시 받지 않게)
    if (s.lastStatus === 'read_fail' && s.moduleVersion !== OFFICIAL_MODULE_VERSION) return true;
    if (s.moduleVersion && s.moduleVersion !== OFFICIAL_MODULE_VERSION && (t.active || Boolean(s.end && s.end >= today))) return true;
    if (since < RECHECK_AFTER_MS) return false;
    if (t.active || Boolean(s.end && s.end >= today)) return true;
    // 끝난 번호: 최근 7개월 안에 쌀먹·공식 기간이 있었으면 3일마다 새 회차 확인
    const lastEnd = [t.latestEnd, s.end].filter(Boolean).sort().at(-1);
    const recent = lastEnd && (Date.parse(today) - Date.parse(lastEnd)) / 864e5 <= WATCH_ENDED_DAYS;
    return Boolean(recent) && since >= RECHECK_IDLE_MS;
  });
  const rank = (t) => (forced.has(t.key) ? 0 : !state.ids[t.key] ? 1 : t.active ? 2 : 3);
  // 같은 묶음 안에서는 '가장 오래전에 본 것'부터(12-09: 시작일 최신순으로만 고르니 진행 중 38건 중 헬로·유모바일만 매번 뽑히고
  // SK세븐 20건은 28~40시간째 못 봄). 처음 보는 번호(묶음 1)는 기록이 없으니 시작일 최신순.
  const tried = (t) => state.ids[t.key]?.triedAt ?? '';
  due.sort((a, b) => rank(a) - rank(b) || tried(a).localeCompare(tried(b)) || b.latestStart.localeCompare(a.latestStart) || a.key.localeCompare(b.key));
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
export async function runOfficial({ archiveDir, records, forced = new Set(), max = OFFICIAL_MAX_PER_RUN, gapMs = 3000, retryGapMs = 15000, imageGapMs = 1500, imageBudget = IMAGE_RUN_BUDGET, renderOpen = openWooriwon, pc = null, fetchImpl, now = () => new Date(), log = () => {} }) {
  const statePath = join(archiveDir, 'state', 'official.json');
  const state = readJson(statePath, { version: 1, ids: {}, images: {} });
  state.images ??= {};
  const report = { picked: 0, ok: [], changed: [], readFail: [], fetchFail: [], maintenance: [], unreachable: [], imageOnly: [], images: { saved: 0, bytes: 0, skipped: 0, failed: 0 }, cards: { made: 0, failed: 0, error: null } };
  // PC 봇이 모으는 통신사: 봇이 가져온 행사만 확인하고(나머지는 지난 기록 그대로), 봇이 새로 연 것이면 20시간을 기다리지 않음
  if (pc) {
    records = records.filter((r) => !pc.has(r.slug) || pc.detailAt(r.slug, r.extId));
    const newer = records.filter((r) => pc.has(r.slug)).map((r) => [officialKey(r.slug, r.extId), pc.detailAt(r.slug, r.extId)]).filter(([k, at]) => !(state.ids[k]?.fetchedAt >= at)).map(([k]) => k);
    forced = new Set([...forced, ...newer]);
  }
  const targets = pickOfficialTargets(records, state, { forced, max, nowMs: now().getTime() });
  report.picked = targets.length;
  let budget = imageBudget;
  let first = true;
  const wait = async (ms) => { if (!first) await sleep(ms); first = false; };

  const ctx = { archiveDir, state, report, fetchImpl, wait: (ms) => wait(ms), imageGapMs, now, budget: () => budget, spend: (n) => { budget -= n; } };

  let browser = null; // 화면을 그려야 하는 곳(우리WON)만 처음 쓸 때 한 번 엶
  const render = async (t) => {
    try { browser ??= await renderOpen(); } catch (e) { throw e instanceof FetchError ? e : new FetchError('browser', `브라우저를 열지 못함: ${String(e?.message ?? e).slice(0, 100)}`); }
    try { return await browser.detail(t.extId); } catch (e) { throw e instanceof FetchError ? e : new FetchError('network', `화면 읽기 실패: ${String(e?.message ?? e).split('\n')[0].slice(0, 120)}`); }
  };
  const closed = new Set(); // 이번 실행에서 점검 중인 통신사
  const blocked = new Set(); // 이번 실행에서 아예 열리지 않는 통신사(화면을 그려 읽는 곳만: 한 건에 45초씩 기다리다 수집이 길어짐)

  try {
  for (const t of targets) {
    if (closed.has(t.slug)) { report.maintenance.push(t.key); continue; }
    if (blocked.has(t.slug)) { report.unreachable.push(t.key); continue; }
    const plan = officialRequests(t.slug, t.extId);
    const prev = state.ids[t.key] ?? {};
    const triedAt = now().toISOString();
    let got = null;
    let usedUrl = null;
    const errors = [];
    if (pc?.has(t.slug)) { got = pc.detail(t.slug, t.extId); usedUrl = plan.requests[0].url; }
    for (const rq of got ? [] : plan.requests) {
      await wait(gapMs);
      // 연결 실패·시간 초과는 일시적인 경우가 많아(헬로 12-05~07: 같은 행사가 연속 연결 실패 → 이미지를 못 받아 판독에 금액 없음) 잠깐 뒤 한 번만 더
      for (let attempt = 1; attempt <= 2 && !got; attempt++) {
        if (attempt === 2) await sleep(retryGapMs);
        try {
          got = rq.render ? await render(t) : await getOnce(rq.url, { accept: rq.accept, method: rq.method, form: rq.form ?? null, fetchImpl });
          usedUrl = rq.url;
        } catch (e) {
          if (!(e instanceof FetchError)) throw e;
          if (e.kind === 'maintenance') { closed.add(t.slug); break; }
          if (rq.render && ['timeout', 'network'].includes(e.kind)) { blocked.add(t.slug); break; }
          errors.push(`${e.kind}: ${e.message}${attempt === 2 ? '(다시 시도)' : ''}`);
          if (!['network', 'timeout'].includes(e.kind)) break;
        }
      }
      if (got || closed.has(t.slug) || blocked.has(t.slug)) break;
    }
    // 점검 중: 고장이 아니므로 시도한 것으로 적지 않음(지난 기록 그대로, 다음 수집 때 다시)
    if (closed.has(t.slug)) { report.maintenance.push(t.key); continue; }
    if (blocked.has(t.slug)) { report.unreachable.push(t.key); continue; }
    if (!got) {
      state.ids[t.key] = { ...prev, triedAt, lastError: errors.join(' / '), lastStatus: 'fetch_fail' };
      if (!prev.status) state.ids[t.key].status = 'fetch_fail';
      report.fetchFail.push(`${t.key} — ${errors.join(' / ')}`);
      // 페이지는 못 받았어도, 지난번에 읽어 둔 진행 중 회차에 못 받은 이미지가 있으면 그 주소로 이미지만 다시 받는다
      // (헬로 586: 12-03 이미지 8장이 예전 형식 검사로 실패 → 그 뒤 페이지 연결 실패만 반복해 이미지 재시도까지 못 감).
      // 이미지 서버(CDN)는 페이지 서버와 다르고, 같은 공개 주소를 같은 방식으로 한 번씩 받을 뿐 — 차단 우회 아님.
      const old = migrateResult(readJson(officialResultPath(archiveDir, t.slug, t.extId), null));
      const ed = old?.editions?.[old.latest];
      const today = kstDate(now());
      if (ed?.extracted && ed.extracted.end && ed.extracted.end >= today && (ed.images || []).some((i) => !i.sha)) {
        const prevImgs = (prev.images?.length ? prev.images : ed.images).map((i) => ({ ...i }));
        const imgs = await fetchImages(t, (ed.extracted.images || []).slice(0, maxImages(t.slug)), prevImgs, ctx);
        state.ids[t.key].images = imgs;
        report.imageOnly.push(`${t.key} — 이미지 ${imgs.filter((i) => i.sha).length}/${imgs.length}장`);
        writeResult(archiveDir, t, plan, state.ids[t.key], null, { images: imgs });
      } else {
        writeResult(archiveDir, t, plan, state.ids[t.key], null);
      }
      continue;
    }
    const format = plan.requests.find((r) => r.url === usedUrl).format;
    let extracted = null;
    let read = null;
    let readError = null;
    try {
      extracted = extractOfficial(t.slug, got.body.toString('utf8'), usedUrl);
      read = readOfficial(extracted);
    } catch (e) {
      if (!(e instanceof OfficialReadError)) throw e;
      extracted = null;
      readError = e;
    }
    // '바뀜'은 행사 내용(제목·기간·글자·이미지·카드)으로 판단한다(01-02). 페이지에는 조회수처럼 볼 때마다 달라지는 값이 있어,
    // 파일 전체로 비교하면 매번 '바뀜'이 되고 원문도 매번 새로 쌓였다. 내용이 같으면 원문을 새로 두지 않고 contentSha도 보관해 둔 원문 것을 그대로 쓴다.
    const contentSha = sameAsStored(archiveDir, t, prev, extracted) ? prev.contentSha : sha256(got.body);
    const fetchedAt = got.at ?? triedAt; // PC 봇 자료는 PC에서 연 시각
    const changed = prev.contentSha !== contentSha;
    if (changed) {
      const stamp = triedAt.replace(/[-:.]/g, '');
      const snap = join(archiveDir, 'snapshots', 'official', t.slug, t.extId, `${stamp}_${contentSha.slice(0, 8)}.${format}.gz`);
      mkdirSync(dirname(snap), { recursive: true });
      writeFileSync(snap, gzipSync(got.body, { level: 9 }));
    }
    let entry;
    if (extracted) {
      entry = { status: 'ok', lastStatus: 'ok', triedAt, fetchedAt, url: usedUrl, contentSha, moduleVersion: OFFICIAL_MODULE_VERSION, start: extracted.start, end: extracted.end, title: extracted.title, images: prev.contentSha === contentSha ? (prev.images ?? []).filter((i) => i.sha) : [] }; // 실패한 이미지는 다음 확인 때 다시
      report.ok.push(t.key);
      if (changed) report.changed.push(`${t.key} ${extracted.title}`);
    } else {
      entry = { ...prev, status: 'read_fail', lastStatus: 'read_fail', triedAt, fetchedAt, url: usedUrl, contentSha, moduleVersion: OFFICIAL_MODULE_VERSION, lastError: readError.message, images: [] };
      report.readFail.push(`${t.key} — ${readError.message}`);
    }
    // 이미지: 진행 중(또는 기간 미상) 회차만, 아직 안 받은 것만
    const today = kstDate(now());
    if (extracted && (!extracted.end || extracted.end >= today)) {
      entry.images = await fetchImages(t, extracted.images.slice(0, maxImages(t.slug)), entry.images || [], { ...ctx, given: got.images });
      // 요금제 카드 잘라 두기(좌표가 있는 카드만, 헬로 image map) — 판독 입력엔 안 넣음, 판독 쪽이 쓸지 정함
      if (extracted.cards?.some((c) => c.coords)) {
        const cc = cropCards(archiveDir, t.slug, extracted.cards, entry.images);
        entry.cardCrops = cc.crops;
        report.cards.made += cc.made;
        report.cards.failed += cc.failed;
        if (cc.error) report.cards.error = cc.error;
      }
    }
    state.ids[t.key] = entry;
    writeResult(archiveDir, t, plan, entry, extracted ? { extracted, read } : null);
    delete entry.cardCrops; // 카드 목록은 회차 기록에만(상태 파일은 가볍게)
  }
  } finally { await browser?.close?.().catch(() => {}); }
  state.lastRunAt = now().toISOString();
  writeJson(statePath, state);
  Object.assign(report, retentionReport(archiveDir, records, kstDate(now())));
  log(officialSummaryText(report));
  return report;
}

/**
 * 회차 이미지 받기. urls = 지금 회차의 이미지 주소(순서대로). prevImages = 지난번 결과({url, sha|error, tries}).
 * - 받은 것은 그대로(지금 목록에 없는 주소는 뺌 — 추천 배너 거르기 등으로 목록이 바뀐 경우)
 * - 실패한 것은 3번까지 다시(예전 형식 검사로 실패한 헬로 이미지 등)
 */
const IMAGE_TRIES = 3;
async function fetchImages(t, urls, prevImages, { archiveDir, state, report, fetchImpl, wait, imageGapMs, now, budget, spend, given }) {
  const want = new Set(urls);
  const prevFail = new Map(prevImages.filter((i) => !i.sha).map((i) => [i.url, i.tries ?? 1]));
  const out = prevImages.filter((i) => want.has(i.url) && (i.sha || (prevFail.get(i.url) ?? 1) >= IMAGE_TRIES));
  const have = new Set(out.map((i) => i.url));
  const at = now().toISOString();
  for (const url of urls) {
    if (have.has(url)) continue;
    const known = state.images[url];
    if (known?.sha) { out.push({ url, sha: known.sha, bytes: known.bytes, file: known.file }); continue; }
    if (budget() <= 0) { report.images.skipped++; continue; }
    if (!given?.has(url)) await wait(imageGapMs);
    try {
      // 헬로 CDN은 형식(content-type)을 안 보내는 경우가 있어 비어 있으면 파일 앞부분으로 확인
      // 화면과 함께 온 그림(given, 우리WON)은 따로 받지 않음
      const img = given?.get(url) ?? await getOnce(url, { accept: /^(image\/|$)/i, maxBytes: Math.min(IMAGE_MAX_BYTES, budget()), fetchImpl });
      const sniffed = sniffImage(img.body);
      if (!sniffed) throw new FetchError('type', `이미지가 아님(${img.type || '형식 없음'})`);
      if (!img.type) img.type = sniffed;
      const sha = sha256(img.body);
      const file = join('snapshots', 'official-img', t.slug, `${sha}.${extOf(img.type, url)}`);
      if (!existsSync(join(archiveDir, file))) {
        mkdirSync(dirname(join(archiveDir, file)), { recursive: true });
        writeFileSync(join(archiveDir, file), img.body);
        spend(img.body.length);
        report.images.saved++;
        report.images.bytes += img.body.length;
      }
      state.images[url] = { sha, bytes: img.body.length, file, at };
      out.push({ url, sha, bytes: img.body.length, file });
    } catch (e) {
      if (!(e instanceof FetchError)) throw e;
      out.push({ url, error: `${e.kind}: ${e.message}`, tries: (prevFail.get(url) ?? 0) + 1 });
      report.images.failed++;
    }
  }
  // 받은 순서가 아니라 페이지 순서로(판독에 보내는 이미지 순서가 페이지와 같도록)
  const pos = new Map(urls.map((u, i) => [u, i]));
  return out.sort((a, b) => pos.get(a.url) - pos.get(b.url));
}

/**
 * 요금제 카드 잘라 두기(12-11): 헬로 image map 좌표로 카드 하나씩 잘라 snapshots/official-cards/<통신사>/<해시>.png.
 * 카드 하나에 요금제 이름·월 요금·혜택이 함께 있어, 큰 그림 전체보다 짝 맞추기가 쉬움(무료 OCR·이미지 AI용 재료).
 * 같은 그림·같은 좌표면 같은 파일(다시 만들지 않음). Python Pillow가 없으면 건너뜀(수집은 계속).
 */
export function cropCards(archiveDir, slug, cards, images, { python = process.env.PYTHON ?? 'python3' } = {}) {
  const shaOf = new Map((images || []).filter((i) => i.sha && i.file).map((i) => [i.url, i]));
  const jobs = [];
  const crops = [];
  for (const c of cards || []) {
    if (!c.coords) continue;
    const img = shaOf.get(c.image);
    if (!img) { crops.push({ code: c.code ?? null, image: c.image, coords: c.coords, file: null, error: '그림을 아직 못 받음' }); continue; }
    const key = sha256(Buffer.from(`${img.sha}:${c.coords.join(',')}`)).slice(0, 40);
    const file = join('snapshots', 'official-cards', slug, `${key}.png`);
    jobs.push({ src: join(archiveDir, img.file), box: c.coords, out: join(archiveDir, file) });
    crops.push({ code: c.code ?? null, image: c.image, coords: c.coords, file });
  }
  if (!jobs.length) return { crops, made: 0, failed: crops.filter((x) => x.error).length, error: null };
  let res = [];
  let error = null;
  try {
    const r = spawnSync(python, [join(HERE, 'crop-cards.py')], { input: JSON.stringify(jobs), encoding: 'utf8', timeout: 60000 });
    if (r.status === 0) res = JSON.parse(r.stdout.trim().split('\n').at(-1) || '[]');
    else error = `카드 자르기 실패: ${String(r.stderr || r.error || '').slice(0, 120)}`;
  } catch (e) { error = `카드 자르기 실패: ${String(e?.message ?? e).slice(0, 120)}`; }
  const byOut = new Map(res.map((x) => [x.out, x]));
  let made = 0;
  let failed = 0;
  for (const c of crops) {
    if (!c.file) { failed++; continue; }
    const x = byOut.get(join(archiveDir, c.file));
    if (x && !x.error) { c.w = x.w; c.h = x.h; c.bytes = x.bytes; made++; } else { c.error = x?.error ?? error ?? '만들지 못함'; c.file = null; failed++; }
  }
  return { crops, made, failed, error };
}

const dirBytes = (d) => {
  if (!existsSync(d)) return 0;
  let n = 0;
  for (const e of readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? dirBytes(join(d, e.name)) : statSync(join(d, e.name)).size;
  return n;
};
/** 'YYYY-MM-DD'에서 n개월 뺀 날짜 */
export function monthsBefore(ymdStr, n) {
  const [y, m, d] = ymdStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 - n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** 원문 용량 + 보관 기간 지난 것(삭제 후보) 목록. 지우지는 않는다(하니 님 확인 후 별도 작업). */
export function retentionReport(archiveDir, records, today) {
  const cut = monthsBefore(today, ORIGINAL_KEEP_MONTHS);
  const purgeCandidates = [];
  const offDir = join(archiveDir, 'official');
  if (existsSync(offDir)) {
    for (const slug of readdirSync(offDir)) {
      for (const f of readdirSync(join(offDir, slug))) {
        const res = migrateResult(readJson(join(offDir, slug, f), null));
        for (const [k, ed] of Object.entries(res?.editions || {})) {
          const end = ed.extracted?.end ?? ed.extracted?.start;
          if (end && end < cut) purgeCandidates.push(`공식 ${slug}/${f.replace(/\.json$/, '')} 회차 ${k}~${end} (이미지 ${(ed.images || []).filter((i) => i.sha).length}장)`);
        }
      }
    }
  }
  for (const r of records) if ((r.endDate ?? r.startDate) < cut) purgeCandidates.push(`쌀먹 ${r.key} (~${r.endDate ?? '?'})`);
  const mb = (d) => (dirBytes(join(archiveDir, ...d)) / 1048576).toFixed(1);
  return { purgeCandidates, storage: `쌀먹 ${mb(['snapshots', 'ssalmuk'])}MB · 공식 원문 ${mb(['snapshots', 'official'])}MB · 공식 이미지 ${mb(['snapshots', 'official-img'])}MB` };
}

export const editionKey = (ex) => ex?.start || 'nodate';

/** 지난 달 목록 메뉴('2026년 11월2026년 10월…'처럼 연·월만 이어진 줄) — 달이 바뀔 때마다 늘어날 뿐 행사 내용이 아님(12-19 SK세븐 b0a5) */
const MONTH_MENU = /^(?:\s*\d{4}년\s*\d{1,2}월\s*){3,}$/;

/**
 * 행사 내용 지문 — 이것이 바뀌면 같은 시작일이라도 새 버전(12-18·12-19 하니 님: 제목·코드·혜택이 바뀌면 새 것).
 * 게시글 제목 + 판독에 쓰는 글자 줄(혜택·기간·조건) + 이미지 주소 + 요금제 카드 코드(헬로 요금제 코드, 유모바일 요금제·행사 코드).
 * 페이지 HTML의 배너·추적 코드 변화, 지난 달 목록 메뉴는 무시.
 */
export function contentKey(ex) {
  const lines = (ex?.sections ?? []).flatMap((s) => s.lines ?? []).map((l) => String(l).replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1 && !MONTH_MENU.test(l));
  const title = String(ex?.title ?? '').replace(/\s+/g, ' ').trim();
  const codes = (ex?.cards ?? []).map((c) => [c?.code ?? '', c?.eventCode ?? ''].join('|')).filter((c) => c !== '|');
  return sha256(Buffer.from(JSON.stringify({ title, lines, imgs: (ex?.images ?? []).map((i) => i?.url ?? i), codes }))).slice(0, 16);
}

/** 방금 읽은 것이 보관해 둔 최신 회차와 같은 행사 내용인지(같은 읽기 규칙으로 읽은 것끼리만 비교, 모르면 false) */
function sameAsStored(archiveDir, t, prev, extracted) {
  if (!extracted || !prev.contentSha) return false;
  const old = migrateResult(readJson(officialResultPath(archiveDir, t.slug, t.extId), null));
  const ed = old?.editions?.[old.latest];
  if (!ed?.extracted || ed.contentSha !== prev.contentSha) return false;
  const a = ed.extracted;
  return (a.moduleVersion ?? null) === (extracted.moduleVersion ?? null) && (a.start ?? null) === (extracted.start ?? null) && (a.end ?? null) === (extracted.end ?? null) && contentKey(a) === contentKey(extracted);
}

/** 보관 원문(snapshots/official/…/<시각>_<해시8>.*.gz)을 지금 규칙으로 다시 읽기. 없거나 실패하면 null */
export function reextractSnapshot(archiveDir, slug, extId, contentSha, url = '') {
  if (!contentSha) return null;
  const dir = join(archiveDir, 'snapshots', 'official', slug, extId);
  let f;
  try { f = readdirSync(dir).filter((x) => x.includes(`_${contentSha.slice(0, 8)}.`)).sort().at(-1); } catch { return null; }
  if (!f) return null;
  try { return extractOfficial(slug, gunzipSync(readFileSync(join(dir, f))).toString('utf8'), url); } catch { return null; }
}

/** 옛 모양(schema 1: 번호당 읽기 1개) → 회차별(schema 2) */
export function migrateResult(old) {
  if (!old) return null;
  if (old.editions) return old;
  const editions = {};
  if (old.extracted && old.read) editions[editionKey(old.extracted)] = { extracted: old.extracted, read: old.read, readAt: old.readAt, lastSeenAt: old.triedAt, contentSha: old.contentSha, images: old.images || [] };
  const { extracted, read, readAt, ...rest } = old;
  return { ...rest, schema: 2, editions, latest: extracted ? editionKey(extracted) : null };
}

/**
 * archive/official/{통신사}/{번호}.json — 회차별로 쌓는다(같은 번호에 새 회차가 덮어써져도 지난 회차 읽기 결과가 남음).
 * 같은 시작일 회차를 다시 읽으면 그 회차만 최신으로 바꾼다. 실패해도 지난 회차들은 지우지 않는다.
 */
function writeResult(archiveDir, t, plan, entry, fresh, { images = null } = {}) {
  const p = officialResultPath(archiveDir, t.slug, t.extId);
  const old = migrateResult(readJson(p, null));
  const editions = { ...(old?.editions || {}) };
  let latest = old?.latest ?? null;
  if (fresh) {
    // 같은 시작일 회차의 가장 최근 버전과 비교: 행사 내용(판독 글자·이미지 주소)이 바뀌었으면 덮어쓰지 않고 새 버전으로(12-18 하니 님).
    // 우리 읽기 규칙(모듈 판)만 바뀐 경우는 지난 버전 원문을 지금 규칙으로 다시 읽어 비교 → 같으면 그 버전을 새 규칙으로 갱신.
    const start = editionKey(fresh.extracted);
    const sameStart = Object.entries(editions).filter(([, e]) => e?.extracted && editionKey(e.extracted) === start)
      .sort(([ka, a], [kb, b]) => editionSince(a).localeCompare(editionSince(b)) || ka.localeCompare(kb));
    const [prevKey, prevEdRaw] = sameStart.at(-1) ?? [start, editions[start]];
    let prevEd = prevEdRaw;
    let key = prevKey;
    if (prevEd?.extracted && prevEd.contentSha !== entry.contentSha) {
      let prevContent = contentKey(prevEd.extracted);
      if ((prevEd.extracted.moduleVersion ?? null) !== (fresh.extracted.moduleVersion ?? null)) {
        const re = reextractSnapshot(archiveDir, t.slug, t.extId, prevEd.contentSha, entry.url ?? old?.url ?? '');
        if (re) { prevEd = { ...prevEd, extracted: re, read: readOfficial(re) }; editions[prevKey] = prevEd; prevContent = contentKey(re); }
        else prevContent = null; // 지난 원문을 못 찾으면 판단 불가 → 지우지 않는 쪽(새 버전)
      }
      if (prevContent !== contentKey(fresh.extracted)) {
        key = `${start}@${String(entry.fetchedAt).replace(/[-:]/g, '').slice(0, 13)}`;
        prevEd = null; // 새 버전: 지난 버전의 시각·판독을 물려받지 않음(새 내용은 새로 판독)
      }
    }
    latest = key;
    editions[key] = {
      extracted: fresh.extracted, read: fresh.read,
      readAt: entry.fetchedAt, // 화면의 '읽은 시각' — 내용이 같아도 오늘 읽었으면 오늘(01-02: 같은 내용이면 contentSha가 그대로라 시각이 멈추지 않게). 처음 본 때는 since·firstSeenAt
      firstSeenAt: prevEd?.firstSeenAt ?? prevEd?.readAt ?? entry.fetchedAt,
      since: prevEd ? (prevEd.since ?? prevEd.firstSeenAt ?? prevEd.readAt ?? entry.fetchedAt) : entry.fetchedAt,
      lastSeenAt: entry.fetchedAt, contentSha: entry.contentSha,
      images: (entry.images || []).map((i) => ({ url: i.url, sha: i.sha ?? null, bytes: i.bytes ?? null, file: i.file ?? null, error: i.error ?? null })),
      ...(entry.cardCrops?.length ? { cardCrops: entry.cardCrops } : {}),
      // 서버 판독 결과는 유지한다. 페이지 HTML은 매번 조금씩 달라지므로, 다시 읽을지는 판독 입력(글자·이미지) 해시로만 판단한다
      ...(prevEd?.ai ? { ai: prevEd.ai } : {}),
      ...(prevEd?.geminiFees ? { geminiFees: prevEd.geminiFees } : {}),
      ...(prevEd?.freeCheck ? { freeCheck: prevEd.freeCheck } : {}),
    };
  } else if (images && latest && editions[latest]) {
    // 페이지는 실패했지만 이미지만 다시 받은 경우: 그 회차의 이미지 칸만 바꾼다(글자·판독 결과는 그대로)
    editions[latest] = { ...editions[latest], images: images.map((i) => ({ url: i.url, sha: i.sha ?? null, bytes: i.bytes ?? null, file: i.file ?? null, error: i.error ?? null })) };
  }
  writeJson(p, {
    schema: 2, slug: t.slug, extId: t.extId, page: plan.page,
    status: entry.status, lastStatus: entry.lastStatus, lastError: entry.lastStatus === 'ok' ? null : entry.lastError ?? null,
    triedAt: entry.triedAt, url: entry.url ?? null, contentSha: entry.contentSha ?? null,
    latest, editions,
  });
}

export function officialSummaryText(r) {
  const lines = ['', '## 공식 페이지', '', `- 이번에 확인: ${r.picked}건 · 읽기 성공 ${r.ok.length}(내용 바뀜 ${r.changed.length}) · 읽기 실패 ${r.readFail.length} · 접속 실패 ${r.fetchFail.length}${r.imageOnly?.length ? `(그중 이미지만 다시 받음 ${r.imageOnly.length})` : ''}`,
    ...(r.unreachable?.length ? [`- 사이트가 열리지 않아 건너뜀(지난 기록 그대로): ${r.unreachable.join(', ')}`] : []),
    ...(r.maintenance?.length ? [`- 사이트 점검 중이라 다음에 확인: ${r.maintenance.join(', ')}`] : []),
    `- 이미지: 새로 보관 ${r.images.saved}장(${(r.images.bytes / 1048576).toFixed(1)}MB) · 실패 ${r.images.failed} · 용량 상한으로 건너뜀 ${r.images.skipped}`];
  const sec = (title, list) => (list.length ? ['', `### ${title}`, ...list.map((x) => `- ${x}`)] : []);
  if (r.cards && (r.cards.made || r.cards.failed)) lines.push(`- 요금제 카드 잘라 두기: ${r.cards.made}장${r.cards.failed ? ` · 못 만듦 ${r.cards.failed}` : ''}${r.cards.error ? ` (${r.cards.error})` : ''}`);
  lines.push(...sec('내용 바뀜', r.changed), ...sec('읽기 실패', r.readFail), ...sec('접속 실패', r.fetchFail), ...sec('페이지 실패 → 지난 주소로 이미지만 다시 받음', r.imageOnly ?? []));
  if (r.storage) lines.push('', `- 비공개 저장소 원문 용량: ${r.storage}`);
  if (r.purgeCandidates?.length) lines.push('', `### 보관 기간(회차 종료 후 ${ORIGINAL_KEEP_MONTHS}개월) 지난 원문 — 삭제 후보(아직 지우지 않음)`, ...r.purgeCandidates.slice(0, 30).map((x) => `- ${x}`));
  return lines.join('\n');
}
