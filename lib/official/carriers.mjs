// 통신사 공식 행사 페이지 모듈(W4). 쌀먹 행사 번호 = 공식 행사 번호(사전조사 §1).
//   officialRequests(slug, id) → 받을 주소(앞에서부터 시도, 하나 성공하면 멈춤)
//   extractOfficial(slug, body, url) → { title, start, end, periodRaw, sections[{heading, lines[]}], images[] }
// 페이지 구조가 바뀌면 OfficialReadError를 던진다(수집기는 '읽기 실패 + 원문 보관'으로 남김).
// 우리WON모바일(2027-01-02): 화면을 그려야 내용이 나옴 → collector/wooriwon.mjs가 연 화면의 자료(JSON)를 읽는다(render).
import { htmlToLines, textOf, sliceBetween, imageUrls, imageAlts, splitByClass, decodeEntities } from './html.mjs';

export const OFFICIAL_MODULE_VERSION = 'official-7'; // 7: U+ 새 틀 유의사항(np-notice details) / 6: U+ alt에 없는 금액이 화면 글자에 있으면 '본문(글자)'도(12422) / 5: 요금제 카드 연결 정보(cards: 헬로 image map·유모바일 가입 링크, 판독 입력엔 안 넣음) / 4: U+ 유의사항 하나뿐인 섹션·예전 제목 틀, 헬로 바깥 페이지형 / 2: 유모바일 HTML형 행사의 카드 이미지 alt 글자를 '본문' 섹션으로 / 3: SK세븐 '추천 이벤트' 배너 이미지 제외
export const MAX_IMAGES = 12;
/** 유모바일은 요금제 카드마다 그림이 따로라 뒤쪽 요금제가 잘렸음(01-02 이즐 K-패스: 20장 중 12장만 받아 5종 중 2종만 읽힘) */
export const maxImages = (slug) => (slug === 'umobile' ? 20 : MAX_IMAGES);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const WOORI_ID_RE = /^EVT\d{4,10}$/;

export class OfficialReadError extends Error {
  constructor(message) { super(message); this.kind = 'read'; }
}

export const hasOfficialModule = (slug) => ['ktmmobile', 'sk7mobile', 'hellomobile', 'umobile', 'wooriwon'].includes(slug);

/**
 * 받을 주소 목록. 앞에서부터 시도하고 하나 성공하면 멈춘다(SK세븐: 진행 → 종료).
 * page: 사람이 열어 볼 공식 페이지 주소(헬로모바일은 내용이 JSON으로 따로 옴)
 * @returns {{page: string, requests: {url: string, method: 'GET'|'POST', form?: Record<string,string>, accept: RegExp, format: 'html'|'json'}[]}|null}
 */
export function officialRequests(slug, extId) {
  if (!hasOfficialModule(slug) || !ID_RE.test(String(extId))) return null;
  const id = encodeURIComponent(extId);
  const html = (url) => ({ url, method: 'GET', accept: /^text\/html/i, format: 'html' });
  switch (slug) {
    case 'ktmmobile': {
      const u = `https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=${id}`;
      return { page: u, requests: [html(u)] };
    }
    case 'sk7mobile':
      return {
        page: `https://www.sk7mobile.com/bnef/event/eventIngView.do?cntId=${id}`,
        requests: [html(`https://www.sk7mobile.com/bnef/event/eventIngView.do?cntId=${id}`), html(`https://www.sk7mobile.com/bnef/event/eventEndView.do?cntId=${id}`)],
      };
    case 'hellomobile':
      return {
        page: `https://direct.lghellovision.net/event/viewEventDetailGuest.do?idxOfEvent=${id}`,
        requests: [{ url: 'https://direct.lghellovision.net/event/ajaxEventDetail.do', method: 'POST', form: { idxOfEvent: String(extId), newPage: '', eventGubun: '00', status: 'Y' }, accept: /json/i, format: 'json' }],
      };
    case 'umobile': {
      const u = `https://www.uplusumobile.com/event-benefit/event/ongoing/${id}`;
      return { page: u, requests: [html(u)] };
    }
    case 'wooriwon': {
      if (!WOORI_ID_RE.test(String(extId))) return null;
      const u = `https://www.wooriwonmobile.com/benefits/event/detail/${id}`;
      return { page: u, requests: [{ url: u, method: 'GET', accept: /json/i, format: 'json', render: true }] };
    }
    default:
      return null;
  }
}

// ── 날짜 ──
const pad = (n) => String(n).padStart(2, '0');
/** '2026.11.17~2026.11.30', '2026-12-01 ~ 2026-12-08' → {start, end} */
export function parsePeriod(text) {
  const ds = [...String(text ?? '').matchAll(/(20\d{2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})/g)].map((m) => `${m[1]}-${pad(m[2])}-${pad(m[3])}`);
  // '2026-12-01 ~ 응모 마감까지'처럼 물결 뒤에 날짜가 없으면 끝 날짜는 모름(null = 진행 중으로 봄). 날짜 하나뿐이고 물결도 없으면 그날 하루.
  const openEnd = ds.length === 1 && /~\s*[^\s\d]/.test(String(text ?? ''));
  // '2026.12.15 ~ 12.31'처럼 끝 날짜에 연도가 없으면 시작 연도(끝이 시작보다 앞이면 다음 해) — 예전엔 그날 하루로 읽혔음(12-15 발견)
  if (ds.length === 1) {
    const m = String(text ?? '').match(/~\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})(?!\s*[.\-/]\s*\d)/);
    if (m) {
      const y = Number(ds[0].slice(0, 4));
      let end = `${y}-${pad(m[1])}-${pad(m[2])}`;
      if (end < ds[0]) end = `${y + 1}-${pad(m[1])}-${pad(m[2])}`;
      return { start: ds[0], end };
    }
  }
  return { start: ds[0] ?? null, end: ds[1] ?? (openEnd ? null : ds[0] ?? null) };
}

/** 섹션 목록 정리: 빈 섹션 제거, 같은 줄 연속 중복 제거 */
function tidy(sections) {
  return sections
    .map((s) => ({ heading: s.heading.replace(/\s+/g, ' ').trim(), lines: s.lines.filter((l, i, a) => l !== a[i - 1]) }))
    .filter((s) => s.lines.length);
}

// ── KT M모바일 ──
function extractKt(html, url) {
  const head = sliceBetween(html, /class="c-board__head"/, /class="c-board__content"/);
  if (!head) throw new OfficialReadError('KT: 행사 머리(c-board__head)를 찾지 못함');
  const title = textOf(sliceBetween(head, /<strong[^>]*c-board__title/, /<\/strong>/) ?? '');
  const periodRaw = textOf(sliceBetween(head, /<span[^>]*c-board__sub__item/, /<\/span>\s*<\/span>|조회/) ?? '').replace(/^기간\s*/, '');
  const content = sliceBetween(html, /<article[^>]*class="c-editor/, /class="attention-box|<\/article>/) ?? '';
  const notice = sliceBetween(html, /class="attention-box/, /<\/section>|class="c-board__foot|id="modalShareAlert/) ?? '';
  if (!content && !notice) throw new OfficialReadError('KT: 본문·유의사항을 찾지 못함');
  const sections = [];
  const bodyLines = htmlToLines(content);
  if (bodyLines.length) sections.push({ heading: '본문', lines: bodyLines });
  for (const item of splitByClass(notice, 'c-accordion__item')) {
    const heading = textOf(sliceBetween(item, /<strong[^>]*c-accordion__title/, /<\/strong>/) ?? '') || '유의사항';
    const panel = sliceBetween(item, /class="c-accordion__panel/) ?? '';
    sections.push({ heading, lines: htmlToLines(panel) });
  }
  if (!sections.length) throw new OfficialReadError('KT: 유의사항 항목이 비어 있음');
  return { title, periodRaw, ...parsePeriod(periodRaw), sections: tidy(sections), images: imageUrls(content, url, (u) => /\/resources\/upload\/editor\//.test(u)) };
}

// ── SK세븐모바일 ──
function extractSk7(html, url) {
  const head = sliceBetween(html, /class="view-head"/, /class="view-body"/);
  if (!head) throw new OfficialReadError('SK세븐: 행사 머리(view-head)를 찾지 못함');
  const title = textOf(sliceBetween(head, /<strong[^>]*class="title"/, /<\/strong>/) ?? '');
  const periodRaw = textOf(sliceBetween(head, /<p[^>]*class="date"/, /<\/p>/) ?? '').replace(/^기간\s*/, '');
  const body = sliceBetween(html, /class="eventCont"/, /class="noticeContainer/) ?? '';
  const notice = sliceBetween(html, /class="noticeContainer/, /<\/section>/);
  if (!notice) throw new OfficialReadError('SK세븐: 유의사항(noticeContainer)을 찾지 못함');
  const sections = splitByClass(notice, 'acc-item').map((item) => ({
    heading: textOf(sliceBetween(item, /class="acc-head"/, /<\/dt>/) ?? '') || '유의사항',
    lines: htmlToLines(sliceBetween(item, /class="acc-body"/) ?? ''),
  }));
  if (!sections.length) throw new OfficialReadError('SK세븐: 유의사항 항목이 비어 있음');
  // /event-recommend/: 본문 아래 '다른 이벤트 추천' 배너(행사 21건 중 16~19건에 같은 5장) — 이 행사 내용이 아니고 다른 행사 금액(최대 111만원 등)이 적혀 있어
  // 판독을 헷갈리게 하고 조각 수만 늘림(12-08: SK세븐 판독 시간 초과·503 다수) → 뺀다
  const images = imageUrls(body, url, (u) => /\/telink\/upload\//.test(u) && !/\/banner\/|\/event-recommend\/|share_icon/i.test(u));
  return { title, periodRaw, ...parsePeriod(periodRaw), sections: tidy(sections), images };
}

/**
 * 요금제 카드 연결 정보(판독 재료, 12-11): 그림 속 카드가 어느 요금제인지 페이지가 따로 적어 둔 것.
 * - 헬로: 이미지마다 클릭 영역 <area alt="PC_하단_8,900" data-detail="PDLB000042" coords="x1,y1,x2,y2">
 * - 유모바일 이미지형: 카드 이미지의 가입 링크 linktext="/onsale/joinHowtoOpen?hpPpnCd=LPZ7100942&eventSeq=…"
 * 판독 입력(섹션 글자)에는 넣지 않음 — 쓸지·어떻게 쓸지는 판독 쪽이 정함(재판독 한도 때문).
 */
export function parseImageMapAreas(mapHtml) {
  const out = [];
  for (const m of String(mapHtml ?? '').matchAll(/<area\b([^>]*)>/gi)) {
    const a = m[1];
    const attr = (n) => decodeEntities((a.match(new RegExp(`\\b${n}\\s*=\\s*(["'])(.*?)\\1`, 'i')) ?? [])[2] ?? '').trim();
    const code = attr('data-detail');
    const label = attr('alt');
    const href = attr('href');
    const coords = attr('coords').split(',').map((v) => Number(v.trim()));
    const box = coords.length === 4 && coords.every(Number.isFinite) && coords[2] > coords[0] && coords[3] > coords[1] ? coords : null;
    const amt = label.match(/(\d{1,3}(?:,\d{3})+|\d{3,})\s*$/);
    const link = href && !/^#|^$/.test(href) ? href : null;
    if (!code && !link) continue;
    out.push({ code: code || null, label: label || null, amount: amt ? Number(amt[1].replace(/,/g, '')) : null, coords: box, link });
  }
  return out;
}

// ── 헬로모바일(JSON) ──
function extractHello(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new OfficialReadError('헬로: JSON 형식이 아님'); }
  const ev = data?.list?.[0];
  if (!ev) throw new OfficialReadError('헬로: 행사 내용(list) 없음 — 없는 번호이거나 종료');
  const title = textOf(String(ev.title ?? '').replace(/<br\s*\/?>/gi, ' '));
  const periodRaw = [ev.sDate, ev.eDate].filter((v) => v && v !== 'None').join(' ~ ');
  const sections = (Array.isArray(data.noticeList) ? data.noticeList : []).map((n) => ({ heading: textOf(n.noticeTitle ?? '') || '유의사항', lines: htmlToLines(n.noticeContent ?? '') }));
  const vn = htmlToLines(data.viewNotice ?? ev.viewNotice ?? '');
  if (vn.length) sections.push({ heading: '유의사항', lines: vn });
  // 바깥 페이지로 넘기는 행사(viewType U, 12-11 헬로 926 친구추천): 유의사항이 비어 있음 → 실패 대신 바깥 주소만 남김
  if (!sections.length && ev.viewType === 'U' && ev.viewUrl) sections.push({ heading: '안내', lines: [`바깥 페이지로 안내하는 행사: ${ev.viewUrl}`] });
  if (!sections.length) throw new OfficialReadError('헬로: 유의사항(noticeList) 없음');
  const files = [];
  try { for (const f of JSON.parse(ev.mobileDetail || '{}').attachFiles || []) files.push(f); } catch { /* 구조 바뀜 — 이미지만 건너뜀 */ }
  if (!files.length) for (const f of Array.isArray(data.imgMapList) ? data.imgMapList : []) files.push(f);
  const images = [];
  for (const f of files) {
    const name = decodeEntities(String(f.fileName ?? ''));
    if (!/^[\w.-]+\.(png|jpe?g|gif|webp)$/i.test(name) || /띠배너/.test(f.txtAlt ?? '')) continue;
    const u = `https://directcdn.lghellovision.net/upload/atcfile/board/${name}`;
    if (!images.includes(u)) images.push(u);
  }
  const cards = [];
  for (const m of Array.isArray(data.imgMapList) ? data.imgMapList : []) {
    const name = decodeEntities(String(m.fileName ?? ''));
    if (!/^[\w.-]+\.(png|jpe?g|gif|webp)$/i.test(name)) continue;
    const image = `https://directcdn.lghellovision.net/upload/atcfile/board/${name}`;
    for (const a of parseImageMapAreas(m.viewImgMap)) cards.push({ image, imageAlt: textOf(m.txtAlt ?? '') || null, ...a });
  }
  return { title, periodRaw, ...parsePeriod(periodRaw), sections: tidy(sections), images, cards };
}

// ── U+유모바일 ──
function extractUmobile(html, url) {
  // 제목: 보통 <h2 class="tit evnt_title_">, 예전 틀(12-11 11406 중고폰)은 <section class="template-tit ..."> 안의 <h2 class="tit">
  const head = sliceBetween(html, /<h2[^>]*class="[^"]*evnt_title_/, /<\/section>/) ?? sliceBetween(html, /<section[^>]*class="[^"]*template-tit/, /<\/section>/);
  if (!head) throw new OfficialReadError('U+: 행사 제목(evnt_title_·template-tit)을 찾지 못함');
  const title = textOf(sliceBetween(head, /<h2/, /<\/h2>/) ?? '');
  const periodRaw = textOf(sliceBetween(head, /<p[^>]*class="period"/, /<\/p>/) ?? '');
  const body = sliceBetween(html, /evt-cms-img/, /class="accordian-list|<h2[^>]*class="tit"[^>]*>\s*유의사항|class="[^"]*np-notice|다른 이벤트도 살펴보세요/) ?? '';
  const notice = sliceBetween(html, /<ul[^>]*class="accordian-list/, /다른 이벤트도 살펴보세요|<\/section>/);
  let sections;
  if (notice) {
    sections = splitByClass(notice, 'accordian').map((item) => ({
      heading: textOf(sliceBetween(item, /<button/, /<\/button>/) ?? '') || '유의사항',
      lines: htmlToLines(sliceBetween(item, /class="acc-conts/) ?? ''),
    }));
  } else {
    // 유의사항이 하나뿐이면 아코디언 대신 <h2 class="tit">유의사항</h2> 섹션으로 나옴(12-11 12735·12641 휴대폰 행사)
    const single = sliceBetween(html, /<h2[^>]*class="tit"[^>]*>\s*유의사항\s*<\/h2>/, /<\/section>/);
    // 새 틀(12-15 12723 휴대폰 기획전): <section class="np-notice"><h2>꼭 확인하세요</h2><details class="np-acc"><summary>제목</summary><ul>…</ul></details>…
    const np = single ? null : sliceBetween(html, /<section[^>]*class="[^"]*np-notice/, /<\/section>/);
    if (single) sections = [{ heading: '유의사항', lines: htmlToLines(single) }];
    else if (np) {
      sections = np.split(/<details\b/i).slice(1).map((d) => ({
        heading: textOf(sliceBetween(d, /<summary[^>]*>/, /<\/summary>/) ?? '') || '유의사항',
        lines: htmlToLines(d.replace(/<summary[\s\S]*?<\/summary>/i, '')),
      }));
      if (!sections.length) sections = [{ heading: '유의사항', lines: htmlToLines(np) }];
    } else throw new OfficialReadError('U+: 유의사항(accordian-list·유의사항 섹션·np-notice)을 찾지 못함');
  }
  if (!sections.length) throw new OfficialReadError('U+: 유의사항 항목이 비어 있음');
  // 'HTML형' 행사(이미지형 evt-cms-img 대신 카드·표로 만든 화면): 요금제·월 요금·N페이 금액이 카드 이미지 alt 글자에 있음.
  // 제목 아래 ~ 유의사항 앞 영역의 긴 alt 글자를 '본문(이미지 설명)'으로 맨 앞에 둔다(이미지형 행사는 alt가 비어 있어 변화 없음).
  const alts = imageAlts(sliceBetween(html, /class="[^"]*(?:evnt_title_|template-tit)/, /class="accordian-list|<h2[^>]*class="tit"[^>]*>\s*유의사항|class="[^"]*np-notice|다른 이벤트도 살펴보세요/) ?? '');
  // 글자형 행사(이미지 카드 evt-cms-img 없음): 요금제·월 요금이 화면 글자에 있을 수 있음 → '본문(글자)'.
  // 넣는 경우: ① alt도 없을 때(12-11 12735·12641) ② alt에 없는 금액이 글자에 있을 때(12-12 12422 K-패스: alt 5줄엔 요금 없음, 글자에 요금 5개).
  // alt만으로 충분한 행사(12711·12503·10314 — 글자에 금액 없음)는 이 칸이 안 생겨 판독 입력이 그대로다.
  if (!/evt-cms-img/.test(html)) {
    const area = sliceBetween(html, /class="[^"]*(?:evnt_title_|template-tit)/, /class="accordian-list|<h2[^>]*class="tit"[^>]*>\s*유의사항|class="[^"]*np-notice|다른 이벤트도 살펴보세요/) ?? '';
    const lines = htmlToLines(area.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '')).filter((l) => l.length > 1 && !/^공유아이콘$/.test(l)).slice(0, 300);
    const amounts = (t) => new Set((String(t).match(/\d{1,3}(?:,\d{3})+원|\d+만\s*원/g) ?? []).map((x) => x.replace(/\s/g, '')));
    const altAmt = amounts(alts.join(' '));
    const extra = [...amounts(lines.join(' '))].some((a) => !altAmt.has(a));
    if (lines.length >= 3 && (!alts.length || extra)) sections.unshift({ heading: '본문(글자)', lines });
  }
  if (alts.length) sections.unshift({ heading: '본문(이미지 설명)', lines: alts });
  const images = imageUrls(body, url, (u) => /\/upload\/direct\/img\/evnt\//.test(u));
  // 카드 이미지의 가입 링크에서 요금제 코드(hpPpnCd)·이벤트 코드(EVENT_CD)
  const cards = [];
  for (const m of body.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = (tag.match(/\ssrc\s*=\s*(["'])(.*?)\1/i) ?? [])[2];
    const lt = decodeEntities((tag.match(/\slinktext\s*=\s*(["'])(.*?)\1/i) ?? [])[2] ?? '');
    if (!src || !lt) continue;
    let image;
    try { image = new URL(decodeEntities(src).trim(), url).href; } catch { continue; }
    const code = (lt.match(/[?&]hpPpnCd=([\w-]+)/) ?? [])[1] ?? null;
    const eventCode = (lt.match(/EVENT_CD=([^&#\s]+)/) ?? [])[1] ?? null;
    // 가입 링크의 feeName = 요금제 이름(12-14 확인: hpPpnCd=LPZ1008907&feeName=5G (95GB+/통화기본) [혜택형])
    let name = null;
    try { const fn = (lt.match(/[?&]feeName=([^&#]*)/) ?? [])[1]; if (fn) name = decodeURIComponent(fn.replace(/\+/g, ' ')).trim() || null; } catch { name = null; }
    if (code || eventCode) cards.push({ image, imageAlt: decodeEntities((tag.match(/\salt\s*=\s*(["'])(.*?)\1/i) ?? [])[2] ?? '') || null, code, name, eventCode: eventCode ? decodeURIComponent(eventCode) : null, link: lt });
  }
  return { title, periodRaw, ...parsePeriod(periodRaw), sections: tidy(sections), images, cards };
}

// ── 우리WON모바일(화면이 받은 자료 중 필요한 것만 담은 JSON: collector/wooriwon.mjs pickWooriDetail) ──
/** 'YYYYMMDD' → 'YYYY-MM-DD' */
const dash = (s) => { const m = /^(20\d{2})(\d{2})(\d{2})$/.exec(String(s ?? '')); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
function extractWooriwon(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new OfficialReadError('우리WON: JSON 형식이 아님'); }
  if (d?.missing || !d?.title) throw new OfficialReadError('우리WON: 행사 내용 없음 — 없는 번호이거나 종료');
  const sections = [];
  const title = textOf(d.title);
  const about = textOf(d.description ?? '');
  if (about.length > 10 && about !== title) sections.push({ heading: '행사 소개', lines: [about] });
  // 유의사항은 한 덩어리 글 — '[통신비 꿀머니 지원]' 같은 줄에서 나눔. 글자가 엔티티로 한 번 싸여 있음(&lt;p&gt;)
  for (const { name, text: raw } of d.notices ?? []) {
    let cur = { heading: textOf(name ?? '').replace(/^\[|\]$/g, '') || '유의사항', lines: [] };
    for (const l of htmlToLines(/<[a-z]/i.test(raw) ? raw : decodeEntities(raw))) {
      const h = /^\[\s*([^\]]{2,40}?)\s*\]$/.exec(l);
      if (h) { sections.push(cur); cur = { heading: h[1], lines: [] }; } else cur.lines.push(l);
    }
    sections.push(cur);
  }
  const images = (d.images ?? []).filter((u) => /^https:\/\/www\.wooriwonmobile\.com\//.test(u));
  if (!sections.some((s) => s.lines.length) && !images.length) throw new OfficialReadError('우리WON: 본문·유의사항이 비어 있음');
  // 그림 조각마다 붙은 요금제 이름과 요금제 화면 주소(/rate-plan/detail/01/02/PD00006049)
  const cards = [];
  for (const t of d.tabs ?? []) for (const p of t.pictures ?? []) {
    const code = /\/(PD\d+)(?:$|[/?#])/.exec(p.link ?? '')?.[1];
    if (code) cards.push({ image: null, imageAlt: textOf(p.alt ?? '') || null, code, name: textOf(p.alt ?? '').replace(/\s*(?:\(PC\d+\)|(?<=[+\s])\d{1,2})$/, '').trim() || null, link: p.link });
  }
  const start = dash(d.start);
  const end = dash(d.end);
  return { title, periodRaw: [start, end].filter(Boolean).join(' ~ '), start, end, sections: tidy(sections), images, cards };
}

/**
 * @param {string} slug
 * @param {string} body HTML 또는 JSON 글자
 * @param {string} url 받은 주소(상대 주소 풀기용)
 */
export function extractOfficial(slug, body, url) {
  let r;
  switch (slug) {
    case 'ktmmobile': r = extractKt(body, url); break;
    case 'sk7mobile': r = extractSk7(body, url); break;
    case 'hellomobile': r = extractHello(body); break;
    case 'umobile': r = extractUmobile(body, url); break;
    case 'wooriwon': r = extractWooriwon(body); break;
    default: throw new OfficialReadError(`공식 모듈 없음(${slug})`);
  }
  if (!r.title) throw new OfficialReadError('행사 제목이 비어 있음');
  return { ...r, images: r.images.slice(0, maxImages(slug)), imagesFound: r.images.length, ...(r.cards?.length ? { cards: r.cards } : {}), moduleVersion: OFFICIAL_MODULE_VERSION };
}
