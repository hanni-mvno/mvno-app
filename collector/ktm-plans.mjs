// KT M모바일 요금제에 붙은 '가입 혜택' 수집 (행사 게시판 밖 혜택, 예: 이벤트코드 'M' 2.5만원×8개월).
// ① 요금제 목록 화면(/rate/rateList.do)은 스크립트가 그려서, 하루 1번 헤드리스 브라우저로 사람이 보는 화면을 띄워
//    요금제 이름·요금·'최대 ○만원 혜택'·상세 화면 번호만 읽는다(사이트 내부 주소를 직접 부르지 않음).
// ② 요금제 상세 화면(/rate/rateProductDetail.do, 공개 페이지, 서버 HTML)을 1.5초 간격으로 읽어 가입 혜택 줄을 규칙으로 정리(AI 없음).
// 실패하면 지난 파일 유지 + 수집 상태 경고. 결과: app/data/ktmplans.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getOnce } from './http.mjs';

export const KTM_LIST = 'https://www.ktmmobile.com/rate/rateList.do';
export const KTM_DETAIL = (seq, cd) => `https://www.ktmmobile.com/rate/rateProductDetail.do?rateAdsvcGdncSeq=${encodeURIComponent(seq)}&rateAdsvcCd=${encodeURIComponent(cd)}`;
const EVERY_HOURS = 20;
const MAX_DETAILS = 220; // 01-02: 혜택 있는 요금제가 174개인데 150개에서 끊겨 24개가 빠졌음
const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (t) => { const n = Number(String(t ?? '').replace(/[^\d]/g, '')); return Number.isFinite(n) && String(t ?? '').match(/\d/) ? n : null; };
const unhtml = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

/** 목록 화면 한 줄(innerText를 ' | '로 이은 것) → 이름·요금·정가·최대 혜택 */
export function parseListRow({ name, text, seq, cd }) {
  const parts = String(text ?? '').split('|').map((x) => x.trim()).filter(Boolean);
  const i = parts.findIndex((x) => /월 기본료/.test(x));
  const base = i >= 0 ? num(parts[i + 1]) : null;
  const feeTxt = parts.find((x) => /원\s*\/\s*월/.test(x));
  const maxTxt = parts.find((x) => /최대\s*[\d.]+\s*만원\s*혜택/.test(x));
  const max = maxTxt ? Math.round(Number(maxTxt.match(/([\d.]+)\s*만원/)[1]) * 10000) : 0;
  const gen = parts.find((x) => /^(LTE|5G|3G)$/.test(x)) ?? null;
  return { seq: String(seq ?? ''), cd: String(cd ?? ''), name: String(name ?? '').trim() || (parts.find((x) => /GB|분|요금제/.test(x)) ?? '(이름 없음)'), gen, fee: feeTxt ? num(feeTxt) : null, base, max };
}

/** 혜택 한 줄 → 1회 금액·횟수·총액·조건 */
export function parseBenefitLine(text, group = '') {
  const t = String(text ?? '');
  let per = null;
  let m = t.match(/([\d.]+)\s*만\s*원/);
  if (m) per = Math.round(Number(m[1]) * 10000);
  else if ((m = t.match(/([\d.]+)\s*천\s*원/))) per = Math.round(Number(m[1]) * 1000);
  else if ((m = t.match(/(\d[\d,]*)\s*(?:원|P)\b/))) per = num(m[1]);
  const mo = t.match(/[xX×*]\s*(\d+)\s*개월/);
  const months = mo ? Number(mo[1]) : per !== null ? 1 : null;
  let condition = 'none';
  if (/친구/.test(t)) condition = 'friend';
  else if (/결합|인터넷/.test(t) || /인터넷/.test(group)) condition = 'bundle';
  else if (/이용후기|부가서비스|링투유|캐치콜|온가족|한정/.test(t) || /한정/.test(group)) condition = 'other';
  else if (/^최대/.test(t)) condition = 'other';
  // '2.5만원 X 6개월 + 2만원 X 2개월'처럼 여러 구간이면 모두 더함
  const segs = [...t.matchAll(/([\d.]+)\s*(만|천)\s*원\s*[xX×*]\s*(\d+)\s*개월/g)];
  if (segs.length > 1) {
    const sum = segs.reduce((a, g) => a + Math.round(Number(g[1]) * (g[2] === '만' ? 10000 : 1000)) * Number(g[3]), 0);
    return { text: t, perMonth: per, months: segs.reduce((a, g) => a + Number(g[3]), 0), total: /최대/.test(t) ? null : sum, condition };
  }
  const total = per !== null && months !== null && !/최대/.test(t) ? per * months : null;
  return { text: t, perMonth: per, months, total, condition };
}

/** 상세 화면 HTML → 가입 혜택 묶음(모바일 혜택·인터넷 혜택·고객 한정 …) */
export function parseDetail(html) {
  const s = String(html ?? '');
  const groups = [];
  const items = s.split('<li class="rate-plan__benefit-item">').slice(1);
  for (const it of items) {
    const title = unhtml((it.match(/<h4[^>]*>([\s\S]*?)<\/h4>/) ?? [])[1]);
    const lines = [];
    for (const pm of it.matchAll(/<li class="rate-plan__benefit-product">([\s\S]*?)<\/li>/g)) {
      const txt = unhtml((pm[1].match(/<p[^>]*>([\s\S]*?)<\/p>/) ?? [])[1]);
      if (!txt) continue;
      const link = ((pm[1].match(/handleGiftPrmtClick\(\s*'([^']*)'/) ?? [])[1] || '').replace(/&amp;/g, '&') || null;
      lines.push({ ...parseBenefitLine(txt, title), link: link && /^https:\/\/www\.ktmmobile\.com\//.test(link) ? link : null });
    }
    if (title || lines.length) groups.push({ title, lines });
  }
  if (!items.length && !/rate-plan__benefit/.test(s)) throw new Error('KT M 요금제 상세: 가입 혜택 영역(rate-plan__benefit)을 찾지 못함 — 화면이 바뀌었을 수 있음');
  return groups;
}

/** 조건 없는 혜택 합(같은 문구 중복은 한 번) */
export function cashTotal(groups) {
  const seen = new Set();
  let sum = 0;
  for (const g of groups) for (const l of g.lines) if (l.condition === 'none' && l.total && !seen.has(l.text)) { seen.add(l.text); sum += l.total; }
  return sum;
}

/** 목록 화면을 헤드리스 브라우저로 띄워 줄 읽기. playwright 모듈 경로는 PLAYWRIGHT_MODULE(수집 서버에서 설치) */
export async function renderList({ modulePath = process.env.PLAYWRIGHT_MODULE } = {}) {
  if (!modulePath) throw new Error('헤드리스 브라우저(playwright)가 설치되지 않음');
  const pw = await import(pathToFileURL(modulePath).href);
  const chromium = pw.chromium ?? pw.default?.chromium;
  const b = await chromium.launch();
  try {
    const p = await (await b.newContext({ viewport: { width: 1280, height: 2000 }, locale: 'ko-KR' })).newPage();
    await p.goto(KTM_LIST, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForSelector('.rate-plan__detail', { timeout: 60000 });
    await p.waitForTimeout(2000);
    return await p.evaluate(() => [...document.querySelectorAll('.rate-plan__detail')].map((e) => {
      let c = e;
      for (let i = 0; i < 8 && c && !/(^|\s)rate-plan__item(\s|$)/.test(c.className || ''); i++) c = c.parentElement;
      const nameEl = c?.querySelector('[class*="rate-plan__title"], [class*="__name"], strong, h3, h4');
      return { seq: e.dataset.rateAdsvcGdncSeq, cd: e.dataset.rateAdsvcCd, name: nameEl?.textContent?.trim() ?? '', text: (c?.innerText ?? '').replace(/\s*\n\s*/g, ' | ') };
    }));
  } finally { await b.close(); }
}

export async function runKtmPlans({ outPath, fetchImpl, now = () => new Date(), gapMs = 1500, force = false, listImpl = renderList }) {
  const prev = readJson(outPath, null);
  if (!force && prev?.checkedAt && now() - new Date(prev.checkedAt) < EVERY_HOURS * 3600e3) return { ok: true, skipped: true, count: prev.count ?? 0 };
  let rows;
  try { rows = (await listImpl()).map(parseListRow).filter((r) => r.seq && r.cd); } catch (e) { return { ok: false, error: `목록 화면: ${String(e?.message ?? e).slice(0, 140)}` }; }
  if (!rows.length) return { ok: false, error: '목록 화면에서 요금제 0개 — 화면이 바뀌었을 수 있음' };
  const uniq = [...new Map(rows.map((r) => [r.cd, r])).values()];
  const targets = uniq.filter((r) => r.max > 0).sort((a, b) => b.max - a.max).slice(0, MAX_DETAILS);
  const items = [];
  let failed = 0;
  let lastErr = null;
  for (const [i, r] of targets.entries()) {
    if (i) await sleep(gapMs);
    const url = KTM_DETAIL(r.seq, r.cd);
    try {
      const got = await getOnce(url, { accept: /html/i, fetchImpl });
      const groups = parseDetail(got.body.toString('utf8'));
      items.push({ ...r, url, groups, total: cashTotal(groups) });
    } catch (e) { failed++; lastErr = String(e?.message ?? e).slice(0, 140); }
  }
  if (!items.length) return { ok: false, error: `상세 화면 ${targets.length}개 모두 실패 — ${lastErr ?? '대상 없음'}` };
  items.sort((a, b) => b.total - a.total || (a.fee ?? 1e9) - (b.fee ?? 1e9));
  const out = { version: 1, checkedAt: now().toISOString(), source: { name: 'KT M모바일 요금제', url: KTM_LIST }, listed: uniq.length, withBenefit: uniq.filter((r) => r.max > 0).length, count: items.length, failed, items };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(out) + '\n'); // 줄바꿈 없이(앱이 받는 크기 줄이기)
  return { ok: true, listed: uniq.length, count: items.length, failed, ...(failed ? { warn: `상세 화면 ${failed}개 읽기 실패(${lastErr})` } : {}) };
}

export function ktmSummaryText(r) {
  if (!r) return '';
  if (r.skipped) return `- KT M 요금제 혜택: 20시간 안 지나 건너뜀(지난 목록 ${r.count}개)`;
  if (!r.ok) return `- KT M 요금제 혜택: 실패 — ${r.error}(지난 목록 유지)`;
  return `- KT M 요금제 혜택: 요금제 ${r.listed}개 중 혜택 읽음 ${r.count}개${r.failed ? ` · 실패 ${r.failed}` : ''}`;
}
