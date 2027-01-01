// 우리WON모바일 행사(2027-01-02, 한 번이라도 쌀먹이 나온 통신사는 집중 관리 — 하니 님).
// 화면이 스크립트로 그려지고 그림도 파일 주소로는 열리지 않아(302) 헤드리스로 화면을 한 번 열고, 그 화면이 스스로 받은 내용만 읽는다
// (KT M 목록과 같은 방식 — 내부 주소를 따로 부르지 않음, 로그인 없음). robots.txt는 없음(01-02 확인: 그 주소에 앱 화면이 나옴).
// 점검 시간(maintenance.html)은 고장이 아니라 '점검 중' — 지난 목록·기록을 그대로 두고 다음 수집 때 다시.
// playwright 모듈 경로는 PLAYWRIGHT_MODULE(수집 서버에서 설치).
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { FetchError } from './http.mjs';

const SITE = 'https://www.wooriwonmobile.com';
export const WOORI_LIST = `${SITE}/benefits/event`;
export const wooriPage = (id) => `${SITE}/benefits/event/detail/${id}`;
const WAIT_MS = 45000;
export const SHEET_H = 1600; // 판독이 그림을 자르는 높이(slice-images.py CUT)와 같게 — 표 가운데가 잘리지 않음
export const SHEET_MAX = 12; // 한 행사 그림 상한(MAX_IMAGES)

/** 행사 상세 자료에서 앱이 쓰는 것만(담당자 번호 등 내부 값은 버림) */
export function pickWooriDetail(json) {
  const e = json?.data?.getDetailEvent;
  if (!e?.eventId || !e.title) return null;
  const n = Array.from({ length: 30 }, (_, i) => i + 1);
  const tabs = (e.eventBookmarkList ?? []).filter((b) => b?.useYn !== 'N').map((b) => ({
    name: b.bookmarkNm ?? null,
    // 그림 번호가 비어도(10번 없이 11번) 화면은 이름·링크를 차례대로 붙임 — 01-02 15606 '더블쿠폰 5G 95GB+'로 확인
    pictures: [...(b.dtlImgPc ? [{ file: b.dtlImgPc, alt: b.dtlImgPcTransTxt ?? null, link: b.imgLinkUrl ?? null }] : []),
      ...n.map((i) => b[`addImgPc${i}`]).filter(Boolean).map((file, k) => ({ file, alt: b[`addImgPcTransTxt${k + 1}`] ?? null, link: b[`imgLinkUrl${k + 1}`] ?? null }))],
  }));
  return {
    eventId: e.eventId, title: e.title, description: e.description ?? null, start: e.eventStrtDt ?? null, end: e.eventEndDt ?? null,
    bodyImage: e.bodyImgPc ?? null, tabs,
    notices: [...(e.eventNoticeList ?? []), ...(e.eventNoticeInfoList ?? [])].filter((x) => x?.noticeTxt).map((x) => ({ name: x.noticeNm ?? null, text: x.noticeTxt })),
  };
}

/** (화면 안에서 실행) 조각 그림을 위에서부터 이어 붙임. 조각 하나는 나누지 않음 */
function joinInPage({ sheetH, sheetMax }) {
  const im = [...document.querySelectorAll('.event-contents-area img')].filter((i) => i.naturalHeight > 1);
  const plan = (w) => {
    const sheets = [];
    for (const i of im) {
      const h = Math.max(1, Math.round(i.naturalHeight * w / i.naturalWidth));
      const last = sheets.at(-1);
      if (last && last.h + h <= sheetH) { last.items.push([i, h]); last.h += h; } else sheets.push({ h, items: [[i, h]] });
    }
    return sheets;
  };
  let w = 1100;
  let sheets = plan(w);
  for (const t of [960, 820, 700]) { if (sheets.length <= sheetMax) break; w = t; sheets = plan(w); }
  return sheets.map((s) => {
    const c = document.createElement('canvas'); c.width = w; c.height = s.h;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, s.h);
    let y = 0;
    for (const [i, h] of s.items) { g.drawImage(i, 0, y, w, h); y += h; }
    return { jpg: c.toDataURL('image/jpeg', 0.9).split(',')[1], src: s.items.map(([i]) => i.src).join('|') };
  });
}

/** 브라우저 하나로 목록·상세 여러 건을 읽는다. 다 쓰면 close() */
export async function openWooriwon({ modulePath = process.env.PLAYWRIGHT_MODULE } = {}) {
  if (!modulePath) throw new FetchError('browser', '헤드리스 브라우저(playwright)가 설치되지 않음');
  const pw = await import(pathToFileURL(modulePath).href);
  const browser = await (pw.chromium ?? pw.default?.chromium).launch();
  const visit = async (url, api, work) => {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 2000 }, locale: 'ko-KR' })).newPage();
    try {
      let json = null;
      let bad = null;
      p.on('response', async (r) => { if (json || new URL(r.url()).pathname.endsWith(api) === false) return; try { json = await r.json(); } catch (e) { bad = e; } });
      try { await p.goto(url, { waitUntil: 'domcontentloaded', timeout: WAIT_MS }); } catch (e) { throw new FetchError('network', `연결 실패: ${String(e?.message ?? e).split('\n')[0].slice(0, 120)}`); }
      const end = Date.now() + WAIT_MS;
      while (!json) {
        if (/maintenance/i.test(await p.evaluate(() => location.pathname).catch(() => ''))) throw new FetchError('maintenance', '점검 중');
        if (bad) throw new FetchError('type', '행사 자료를 읽지 못함(JSON 아님)');
        if (Date.now() > end) throw new FetchError('timeout', `시간 초과(${WAIT_MS / 1000}초)`);
        await p.waitForTimeout(250);
      }
      return await work(p, json);
    } finally { await p.close().catch(() => {}); }
  };
  return {
    list: () => visit(WOORI_LIST, '/EventCommon/list', async (p, json) => json),
    /** @returns {{body: Buffer, type: string, images: Map<string, {body: Buffer, type: string}>}} */
    detail: (id) => visit(wooriPage(id), '/EventCommon/getDetailEvent', async (p, json) => {
      const d = pickWooriDetail(json);
      if (!d) return { body: Buffer.from(JSON.stringify({ missing: true })), type: 'application/json', images: new Map() };
      const want = (d.bodyImage ? 1 : 0) + d.tabs.reduce((a, t) => a + t.pictures.length, 0);
      if (want) {
        try {
          await p.waitForFunction((n) => { const l = [...document.querySelectorAll('.event-contents-area img')].filter((i) => /^(data|blob):/.test(i.src) && i.complete && i.naturalWidth); return l.length >= n; }, want, { timeout: WAIT_MS });
        } catch { throw new FetchError('timeout', `그림 ${want}장이 다 뜨지 않음(${WAIT_MS / 1000}초)`); }
      }
      const images = new Map();
      for (const [i, s] of (await p.evaluate(joinInPage, { sheetH: SHEET_H, sheetMax: SHEET_MAX })).entries()) {
        // 그림 주소 대신 '행사 화면#몇 번째-내용 지문': 조각이 바뀌면 지문이 바뀌어 새 그림으로 봄
        images.set(`${wooriPage(id)}#img-${i + 1}-${createHash('sha256').update(s.src).digest('hex').slice(0, 12)}`, { body: Buffer.from(s.jpg, 'base64'), type: 'image/jpeg' });
      }
      return { body: Buffer.from(JSON.stringify({ ...d, images: [...images.keys()] }, null, 1)), type: 'application/json', images };
    }),
    close: () => browser.close(),
  };
}

/** 목록만 한 번(새 행사 찾기용) */
export async function renderWooriList(opt) {
  const w = await openWooriwon(opt);
  try { return await w.list(); } finally { await w.close(); }
}
