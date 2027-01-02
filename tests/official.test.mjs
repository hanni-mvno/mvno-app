// W4 공식 페이지 모듈 테스트 — 모두 가짜 자료(실제 통신사 페이지는 비공개 저장소 테스트에서).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { officialRequests, extractOfficial, OfficialReadError, parsePeriod, hasOfficialModule } from '../lib/official/carriers.mjs';
import { readOfficial, suggestKind, periodMatch, brandsIn, pickEdition } from '../lib/official/read.mjs';
import { htmlToLines, decodeEntities, sliceBetween } from '../lib/official/html.mjs';
import { officialSummary, buildRecord, buildIndex } from '../collector/record.mjs';
import { pickOfficialTargets, runOfficial, kstDate, migrateResult, monthsBefore, retentionReport, contentKey } from '../collector/official.mjs';
import { mergeConditions, usageDaysDefault, benefitKind, computeMatch, buildMonths, conditionTitle, editionNote } from '../js/view.mjs';

// ── 가짜 공식 페이지 ──
const SK7_HTML = `<html><body><div class="view-head"><strong class="title">세븐 가짜 행사</strong><p class="date">기간 2026-11-06 ~ 2026-11-10</p></div>
<div class="view-body"><div class="eventCont"><img src="/telink/upload/event/1/main.png"><img src="/telink/upload/banner/9/b.png"><img src="/telink/upload/event/1/share_icon_url.jpg"><img src="/telink/upload/event-recommend/19/2611301630575776419.png"></div>
<div class="noticeContainer evt"><h3 class="title">유의사항</h3>
<dl class="acc-item"><dt class="acc-head"><button>이벤트 공통 유의 사항</button></dt><dd class="acc-body"><ul>
<li>개통 후부터 사은품 지급까지 해지, 명의변경 또는 이벤트 대상 외 요금제로 변경한 이력이 1회라도 있는 경우 사은품이 지급되지 않습니다.</li>
<li>대상자 선정 시점에 일시정지, 마케팅 수신 미동의 등 지급 조건을 충족하지 않을 경우 사은품 지급 대상에서 제외됩니다.</li>
<li>개통일 기준 M+2회차 사은품부터 음성 15분 또는 데이터 100MB 이상 사용 시 사은품 혜택이 지급됩니다.</li>
<li>개통일로부터 90일이 지난 시점까지 사용량 조건을 충족하지 못한 경우 남은 회차는 모두 지급되지 않습니다.</li>
<li>정지 기간도 90일 계산에 포함</li><li>사용량은 90일 이내 발생분을 합산하여 판단</li>
<li>모바일 상품권은 발송일로부터 30일간 사용할 수 있습니다.</li></ul></dd></dl>
<dl class="acc-item"><dt class="acc-head"><button>[11월] 세븐가짜 코드 프로모션 이벤트 유의사항</button></dt><dd class="acc-body"><ul>
<li>사은품: 1,500명 이상 : 신세계 상품권 18만원 (3만원 X 6개월)</li><li>사은품 발송일 : <strong>2026년 12월부터 매월 셋째주 중 발송</strong></li></ul></dd></dl>
</div></div></section></body></html>`;

const KT_HTML = `<div class="c-board__head"><strong class="c-board__title"><span class="c-board__title__sub"></span>KT 가짜 행사</strong>
<div class="c-board__sub"><span class="c-board__sub__item"><span class="sr-only">기간</span>2026.11.17~2026.11.30</span><span class="c-board__sub__item"><span class="c-board__sub__title">조회</span>1</span></div></div>
<div class="c-board__content"><article class="c-editor"><img src="https://img.example-kt.test/resources/upload/editor/1/a.png" alt=""><p>이벤트코드 ‘가짜찬스’ 입력 시</p>
<div class="attention-box"><h3>유의사항</h3><ul class="c-accordion__box"><li class="c-accordion__item"><div class="c-accordion__head"><strong class="c-accordion__title">공통</strong></div>
<div class="c-accordion__panel"><ul><li>개통 후 사은품 지급 전, 요금제 변경·해지·정지·명의 변경 시 혜택 제공 대상에서 제외됩니다.</li><li>모든 사은품(상품권 등)은 월 말경에 지급됩니다.</li></ul></div></li></ul></div></article></div>`;

const UPLUS_HTML = `<section class="template-tit"><div class="title-wrap"><h2 class="tit evnt_title_">[타임딜] 가짜 타임딜</h2><p class="period"><span>2026-12-01</span> ~ <span>2026-12-08</span></p></div></section>
<section class="template-info unit-wide evt-cms-img"><img src="https://www.uplusumobile.com/upload/direct/img/evnt/Slice 1.png"></section>
<section class="template-info"><ul class="accordian-list"><li class="accordian type-01"><button class="title acc-trigger">이벤트 공통 유의사항</button><div class="acc-conts"><ul class="notification">
<li>가입한 요금제를 변경, 해지, 일시정지, 부정가입 방지를 위한 회선정지, 명의변경 시 상품권 증정 대상에서 제외됩니다.</li>
<li>모바일 상품권 유효기간은 발송 일부터 60일이며 유효기간 연장은 불가합니다.</li></ul>
<div class="notice_txtbox"><strong class="title">※ 혜택 안내를 위한 마케팅 수신 동의 (선택항목)에 미동의 시 사은품 및 경품 혜택을 받을 수 없습니다.</strong></div>
<div class="notice_txtbox"><strong class="title">※ 가입일 이후 사은품 지급 시점 이전에 일시정지 / 부정가입 방지를 위한 회선정지 1회 발생 시 사은품 대상에서 제외됩니다.</strong></div></div></li>
<li class="accordian type-01"><button class="title acc-trigger">이벤트코드 혜택 유의사항</button><div class="acc-conts"><ul><li>- 지급일 : 가입월 기준 M+2개월 후부터 매월 20일경 지급됩니다.</li></ul></div></li></ul></section>
<section><h2 class="tit">다른 이벤트도 살펴보세요.</h2></section>`;

const HELLO_JSON = JSON.stringify({
  list: [{ title: '가짜 헬로 행사 <br> 12월', sDate: '2026.12.02', eDate: '2026.12.10', mobileDetail: JSON.stringify({ attachFiles: [{ fileName: '20261022110235053.jpg', txtAlt: '띠배너' }, { fileName: '202612020811.png', txtAlt: '상단' }] }) }],
  noticeList: [{ noticeTitle: '프로모션 코드 입력 사은품 안내', noticeContent: '<p>①15,900원 이상 요금제 가입 시 : 네이버페이 18만원(3만원*6개월 증정)</p><p>27년 2월 23일 이후 매월 23일 발송</p><p>- 요금제변경/명의변경/일시정지/해지 시 사은품 지급 대상에서 제외됩니다.</p>' }],
  viewNotice: '<p>&nbsp;</p>',
});

test('HTML 도구: 엔티티·줄 나누기·태그 가운데에서 자르기', () => {
  assert.equal(decodeEntities('A&amp;B &#40;1&#41; &nbsp;x'), 'A&B (1)  x');
  assert.deepEqual(htmlToLines('<ul><li>가<b>나</b></li><li>다<br>라</li></ul><script>x()</script>'), ['가나', '다', '라']);
  assert.equal(sliceBetween('<div class="a">본문</div>', /class="a"/, /<\/div>/), '<div class="a">본문');
  assert.deepEqual(parsePeriod('2026.11.17~2026.11.30'), { start: '2026-11-17', end: '2026-11-30' });
});

test('§9-1 공식 주소: 통신사별 규칙, 우리WON은 화면을 그려 읽음, 이상한 번호 거부', () => {
  assert.equal(officialRequests('ktmmobile', '1818').requests[0].url, 'https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=1818');
  const sk = officialRequests('sk7mobile', 'abc123');
  assert.deepEqual(sk.requests.map((r) => r.url.match(/event(\w+)\.do/)[1]), ['IngView', 'EndView']);
  const h = officialRequests('hellomobile', '586');
  assert.equal(h.requests[0].method, 'POST');
  assert.deepEqual(h.requests[0].form, { idxOfEvent: '586', newPage: '', eventGubun: '00', status: 'Y' });
  assert.match(h.page, /viewEventDetailGuest\.do\?idxOfEvent=586$/);
  assert.equal(officialRequests('umobile', '12713').requests[0].url, 'https://www.uplusumobile.com/event-benefit/event/ongoing/12713');
  assert.equal(officialRequests('wooriwon', '1818'), null);
  assert.equal(officialRequests('wooriwon', 'EVT0015606').requests[0].render, true);
  assert.equal(hasOfficialModule('wooriwon'), true);
  assert.equal(officialRequests('ktmmobile', '../x'), null);
});

test('공식 글자 꺼내기: 4개 통신사 가짜 페이지', () => {
  const sk = extractOfficial('sk7mobile', SK7_HTML, 'https://www.sk7mobile.com/bnef/event/eventEndView.do?cntId=a');
  assert.equal(sk.title, '세븐 가짜 행사');
  assert.equal(sk.start, '2026-11-06');
  assert.deepEqual(sk.images, ['https://www.sk7mobile.com/telink/upload/event/1/main.png']); // 배너·공유 아이콘·다른 이벤트 추천 배너 제외
  assert.deepEqual(sk.sections.map((s) => s.heading), ['이벤트 공통 유의 사항', '[11월] 세븐가짜 코드 프로모션 이벤트 유의사항']);
  const kt = extractOfficial('ktmmobile', KT_HTML, 'https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=1');
  assert.equal(kt.title, 'KT 가짜 행사');
  assert.deepEqual([kt.start, kt.end], ['2026-11-17', '2026-11-30']);
  assert.equal(kt.images.length, 1);
  assert.ok(kt.sections.some((s) => s.heading === '공통'));
  const u = extractOfficial('umobile', UPLUS_HTML, 'https://www.uplusumobile.com/');
  assert.equal(u.title, '[타임딜] 가짜 타임딜');
  assert.equal(u.images[0], 'https://www.uplusumobile.com/upload/direct/img/evnt/Slice%201.png');
  const h = extractOfficial('hellomobile', HELLO_JSON, 'https://direct.lghellovision.net/');
  assert.equal(h.title, '가짜 헬로 행사 12월');
  assert.deepEqual(h.images, ['https://directcdn.lghellovision.net/upload/atcfile/board/202612020811.png']); // 띠배너 제외
});

test('§9-5 구조가 바뀐 페이지 → OfficialReadError', () => {
  assert.throws(() => extractOfficial('sk7mobile', '<html>점검 중</html>', 'https://x.test/'), OfficialReadError);
  assert.throws(() => extractOfficial('hellomobile', '{"list":[]}', 'https://x.test/'), OfficialReadError);
  assert.throws(() => extractOfficial('hellomobile', '<html>', 'https://x.test/'), OfficialReadError);
});

test('§9-2 SK세븐형 글자 → 사용량(15분/100MB, M+2, 90일, 정지 포함) + 마케팅 동의 필수 + 회선 유지', () => {
  const r = readOfficial(extractOfficial('sk7mobile', SK7_HTML, 'https://www.sk7mobile.com/'));
  const usage = r.conditions.find((c) => c.type === 'usage');
  assert.deepEqual(usage.spec.any_of.map((i) => `${i.min}${i.unit}`), ['15분', '100MB']);
  assert.equal(usage.spec.from_round, 2);
  assert.equal(usage.spec.window_days, 90);
  assert.equal(usage.spec.includes_suspension, true);
  assert.ok(usage.related.length >= 2);
  const mk = r.conditions.find((c) => c.type === 'consent');
  assert.deepEqual(mk.spec, { kind: 'marketing', required: true });
  const rt = r.conditions.find((c) => c.type === 'retention');
  assert.ok(rt.spec.events.includes('해지') && rt.spec.events.includes('명의변경'));
  assert.ok(r.payouts.some((p) => /매월 셋째주/.test(p.raw)));
  assert.equal(r.expiries[0].days, 30);
  assert.ok(r.sectionBrands.some((s) => s.brands.includes('신세계상품권')));
});

test('§9-3 U+형 글자 → 마케팅 동의 필수, 회선정지 1회 제외, 지급 M+2개월 후부터 매월 20일경', () => {
  const r = readOfficial(extractOfficial('umobile', UPLUS_HTML, 'https://www.uplusumobile.com/'));
  assert.ok(r.conditions.some((c) => c.type === 'consent' && c.spec.kind === 'marketing'));
  const rt = r.conditions.find((c) => c.type === 'retention');
  assert.equal(rt.spec.suspension_once_excluded, true);
  assert.ok(rt.spec.events.includes('회선정지'));
  assert.ok(r.payouts.some((p) => /M\+2개월 후부터 매월 20일경/.test(p.raw)));
  assert.equal(r.expiries[0].days, 60);
});

test('§9-4 헬로형 JSON → 대상 15,900원 이상, 지급 27년 2월 23일 이후 매월 23일, 변경·해지 시 제외', () => {
  const r = readOfficial(extractOfficial('hellomobile', HELLO_JSON, 'https://direct.lghellovision.net/'));
  assert.ok(r.payouts.some((p) => p.raw === '27년 2월 23일 이후 매월 23일 발송'));
  assert.ok(r.targets.some((t) => /15,900원 이상 요금제/.test(t.raw)));
  assert.ok(r.conditions.some((c) => c.type === 'retention' && c.spec.events.includes('해지')));
});

test('종류 사전·제안: 이름 > 쌀먹 종류 > 관련 공식 섹션', () => {
  assert.deepEqual(brandsIn('Npay 포인트와 hy 프레딧'), ['네이버페이', 'hy 프레딧']);
  const off = { sectionBrands: [{ heading: '[11월] 세븐가짜 코드 프로모션 이벤트 유의사항', brands: ['신세계상품권'] }] };
  assert.equal(suggestKind({ name: '세븐가짜 코드 사은품', kind: '상품권 · 10,000원 이상' }, off).label, '신세계상품권');
  assert.equal(suggestKind({ name: '세븐가짜 코드 사은품', kind: '상품권' }, null).label, '상품권');
  assert.equal(suggestKind({ name: '네이버페이 #1', kind: '기타' }, off).label, '네이버페이');
  assert.equal(suggestKind({ name: '이상한 혜택', kind: '기타' }, null).label, '기타');
  const other = suggestKind({ name: '세븐가짜 코드 사은품', kind: '네이버페이' }, off);
  assert.equal(other.label, '네이버페이');
  assert.deepEqual(other.officialOther, ['신세계상품권']);
});

test('기간 비교: 겹치면 same, 아니면 different', () => {
  assert.equal(periodMatch({ start: '2025-11-06', end: '2026-11-10' }, { startDate: '2026-11-06', endDate: '2026-11-10' }), 'same');
  assert.equal(periodMatch({ start: '2026-11-17', end: '2026-11-30' }, { startDate: '2026-11-11', endDate: '2026-11-16' }), 'different');
  assert.equal(periodMatch({ start: null }, { startDate: '2026-11-11' }), 'unknown');
});

// ── 쌀먹 기록(가짜) ──
const PARSED = {
  parserVersion: 'ssalmuk-1', key: 'sk7mobile/abc/2026-11-06', url: 'https://ssalmuk.life/events/sk7mobile/abc/2026-11-06',
  slug: 'sk7mobile', extId: 'abc', carrier: 'SK 7모바일', title: '테스트', statusRaw: '', startDate: '2026-11-06', endDate: '2026-11-10',
  codes: [{ code: '세븐가짜' }], plans: [{ name: 'LTE 유심', priceRaw: '10,200' }],
  benefits: [{ name: '세븐가짜 코드 사은품', payout: 'M+1 2026-12 셋째주 중', amount: '30,000', count: '6', total: '180,000', targets: ['10,000원 이상'], kind: '상품권 · 10,000원 이상' }],
  notices: [
    { heading: '사은품 받으려면', text: '개통 시 마케팅 정보 수집 및 이용 동의, 회선 가입 고객 혜택 정보 및 광고 수신 동의' },
    { heading: '사은품 받으려면', text: '개통일 기준 M+2회차 사은품부터 음성 15분 또는 데이터 100MB 이상 사용' },
  ],
  warnings: [], contentText: 'x',
};
const SS = buildRecord(PARSED, { fetchedAt: '2026-12-03T00:00:00Z', lastmod: null, contentSha: 'x' });
const resultFor = (html, slug = 'sk7mobile') => {
  const extracted = extractOfficial(slug, html, 'https://www.sk7mobile.com/');
  return { status: 'ok', lastStatus: 'ok', page: 'https://www.sk7mobile.com/p', url: 'https://www.sk7mobile.com/p', triedAt: '2026-12-03T10:00:00Z', readAt: '2026-12-03T10:00:00Z', extracted, read: readOfficial(extracted), images: [] };
};

test('공개 요지: 번호 모양 가리기, 모듈 없음·아직 안 읽음 표시', () => {
  const phone = ['01', '0-', '9999-', '8888'].join('');
  const res = resultFor(SK7_HTML.replace('정지 기간도 90일 계산에 포함', `정지 기간도 90일 계산에 포함(문의 ${phone})`));
  const sum = officialSummary(SS, res);
  assert.equal(sum.status, 'ok');
  assert.equal(sum.periodMatch, 'same');
  assert.equal(JSON.stringify(sum).includes(phone), false);
  assert.ok(JSON.stringify(sum).includes('[번호 가림]'));
  assert.equal(officialSummary({ ...SS, slug: 'skylife' }, null).status, 'none');
  assert.equal(officialSummary(SS, null).status, 'pending');
  const idx = buildIndex([{ ...SS, officialRead: { ...sum, currentEnd: '2026-12-31' } }], new Set(), { today: '2026-12-03' });
  assert.equal(idx.events[0].officialActive, true);
});

test('화면: 쌀먹+공식 조건 합치기(둘 다), 사용량 90일은 공식에서, 종류는 신세계상품권', () => {
  const rec = { ...SS, officialRead: officialSummary(SS, resultFor(SK7_HTML)) };
  const items = mergeConditions(rec);
  const usage = items.find((it) => it.cond.type === 'usage');
  assert.equal(usage.source, '둘 다');
  assert.equal(usage.cond.spec.window_days, 90);
  assert.match(conditionTitle(usage.cond), /90일 이내\(정지 기간 포함\)/);
  assert.equal(items.find((it) => it.cond.type === 'consent').source, '둘 다');
  assert.ok(items.some((it) => it.cond.type === 'retention' && it.source === '공식' && it.key.startsWith('o') && it.main));
  assert.deepEqual(usageDaysDefault(items), { days: 90, from: '공식', hint: null, hasUsage: true });
  const k = benefitKind(rec, 0, {});
  assert.equal(k.label, '신세계상품권');
  assert.equal(benefitKind(rec, 0, { 0: '롯데상품권' }).label, '롯데상품권'); // 하니 님 수정값 우선
  assert.equal(editionNote(rec), null, '같은 기간이면 알릴 것 없음');
  const m = computeMatch(rec, 0, { activationDate: '2026-11-08', today: '2026-12-03', usageDays: 90, kinds: ['신세계상품권'] });
  assert.equal(m.deadlines[0].days, 90);
  assert.equal(m.deadlines[0].deadline, '2027-02-05');
  assert.match(buildMonths(m.rows)[0].entries[0], /^신세계상품권 · 세븐가짜 코드 사은품/);
});

test('화면: 공식이 다른 회차면 합치지 않고 따로(공식 다른 회차), 사용량 기본값은 비움', () => {
  const res = resultFor(SK7_HTML.replace('2026-11-06 ~ 2026-11-10', '2026-12-01 ~ 2026-12-08'));
  const rec = { ...SS, conditions: SS.conditions.filter((c) => c.type !== 'usage' || true), officialRead: officialSummary(SS, res) };
  assert.equal(rec.officialRead.periodMatch, 'different');
  const items = mergeConditions(rec);
  assert.ok(items.filter((it) => it.otherEdition).length >= 2);
  assert.equal(items.find((it) => it.key === '1').source, '쌀먹'); // 쌀먹 사용량 조건은 그대로
  const d = usageDaysDefault(items);
  assert.equal(d.days, null);
  assert.match(d.hint, /다른 회차 공식 글자: 90일/);
  assert.equal(benefitKind(rec, 0).label, '상품권'); // 다른 회차 공식 글자는 종류 제안에 안 씀
  assert.match(editionNote(rec), /다른 기간\(.+\) 행사를 보여 줍니다/);
});

// ── 수집기(가짜 fetch) ──
function fakeFetch(routes, calls) {
  return async (url, init = {}) => {
    calls.push(`${init.method || 'GET'} ${url}`);
    const r = routes[url];
    if (!r) return new Response('없음', { status: 404, headers: { 'content-type': 'text/html' } });
    if (r.status && r.status !== 200) return new Response('', { status: r.status, headers: { location: 'https://x.test/' } });
    return new Response(r.body, { headers: { 'content-type': r.type } });
  };
}
const SK_ING = 'https://www.sk7mobile.com/bnef/event/eventIngView.do?cntId=abc';
const SK_END = 'https://www.sk7mobile.com/bnef/event/eventEndView.do?cntId=abc';
const SK_IMG = 'https://www.sk7mobile.com/telink/upload/event/1/main.png';
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 1, 2]);
const ACTIVE_SK7 = SK7_HTML.replace('2026-11-06 ~ 2026-11-10', '2026-12-01 ~ 2026-12-31');

test('대상 고르기: 새 것·바뀐 것 먼저, 20시간 안 지난 것은 건너뜀, 끝난 행사는 다시 안 봄', () => {
  const now = Date.parse('2026-12-03T10:00:00Z');
  const recs = [
    { slug: 'sk7mobile', extId: 'a', startDate: '2026-11-01', endDate: '2026-11-10' },
    { slug: 'ktmmobile', extId: 'b', startDate: '2026-12-01', endDate: '2026-12-10' },
    { slug: 'skylife', extId: 'c', startDate: '2026-12-01', endDate: '2026-12-10' },
    { slug: 'umobile', extId: 'd', startDate: '2026-10-01', endDate: '2026-10-10' },
  ];
  const state = { ids: { 'ktmmobile/b': { triedAt: '2026-12-03T00:00:00Z' }, 'umobile/d': { triedAt: '2026-12-01T00:00:00Z', end: '2026-10-10' } } };
  assert.deepEqual(pickOfficialTargets(recs, state, { nowMs: now }).map((t) => t.key), ['sk7mobile/a']);
  assert.deepEqual(pickOfficialTargets(recs, state, { nowMs: now, forced: new Set(['ktmmobile/b']) }).map((t) => t.key), ['ktmmobile/b', 'sk7mobile/a']);
  assert.equal(kstDate(new Date('2026-12-03T16:00:00Z')), '2026-12-04');
});

test('수집: SK세븐 진행(302) → 종료 페이지, 원문·이미지 보관, 다시 실행하면 요청 없음', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const calls = [];
  const routes = { [SK_ING]: { status: 302 }, [SK_END]: { body: ACTIVE_SK7, type: 'text/html;charset=UTF-8' }, [SK_IMG]: { body: PNG, type: 'image/png' } };
  const now = () => new Date('2026-12-03T10:00:00Z');
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-11-06', endDate: '2026-11-10' }];
  const r1 = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, fetchImpl: fakeFetch(routes, calls), now });
  assert.deepEqual(calls, [`GET ${SK_ING}`, `GET ${SK_END}`, `GET ${SK_IMG}`]);
  assert.equal(r1.ok.length, 1);
  assert.equal(r1.images.saved, 1);
  const res = JSON.parse(readFileSync(join(arc, 'official', 'sk7mobile', 'abc.json'), 'utf8'));
  assert.equal(res.status, 'ok');
  assert.equal(res.url, SK_END);
  assert.equal(res.schema, 2);
  assert.equal(res.editions[res.latest].read.conditions.find((c) => c.type === 'usage').spec.window_days, 90);
  assert.equal(readdirSync(join(arc, 'snapshots', 'official', 'sk7mobile', 'abc')).length, 1);
  assert.ok(existsSync(join(arc, 'snapshots', 'official-img', 'sk7mobile')));
  calls.length = 0;
  const r2 = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, fetchImpl: fakeFetch(routes, calls), now });
  assert.equal(r2.picked, 0);
  assert.deepEqual(calls, []);
  // 21시간 뒤: 진행 중 회차라 다시 확인, 내용 같으면 원문 새로 저장 안 함, 이미지도 다시 안 받음
  const r3 = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, fetchImpl: fakeFetch(routes, calls), now: () => new Date('2026-12-04T07:00:00Z') });
  assert.equal(r3.picked, 1);
  assert.equal(calls.filter((c) => c.includes('.png')).length, 0);
  assert.equal(readdirSync(join(arc, 'snapshots', 'official', 'sk7mobile', 'abc')).length, 1);
});

test('수집: 접속 실패는 지난 읽기 결과를 지우지 않음, 읽기 실패는 원문 보관 + 사유', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const calls = [];
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, imageBudget: 0, fetchImpl: fakeFetch({ [SK_ING]: { body: ACTIVE_SK7, type: 'text/html' } }, calls), now: () => new Date('2026-12-03T10:00:00Z') });
  const r2 = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, fetchImpl: fakeFetch({}, calls), now: () => new Date('2026-12-04T10:00:00Z') });
  assert.equal(r2.fetchFail.length, 1);
  const res = JSON.parse(readFileSync(join(arc, 'official', 'sk7mobile', 'abc.json'), 'utf8'));
  assert.equal(res.status, 'ok');
  assert.equal(res.lastStatus, 'fetch_fail');
  assert.ok(res.editions['2026-12-01'].read);
  const sum = officialSummary({ slug: 'sk7mobile', startDate: '2026-12-01', endDate: '2026-12-31' }, res);
  assert.equal(editionNote({ officialRead: sum }), null, '다시 받기 실패 같은 작업 기록은 화면에 안 보임');

  const arc2 = mkdtempSync(join(tmpdir(), 'arc-'));
  const r3 = await runOfficial({ archiveDir: arc2, records: recs, gapMs: 0, fetchImpl: fakeFetch({ [SK_ING]: { body: '<html>점검 중</html>', type: 'text/html' } }, []), now: () => new Date('2026-12-03T10:00:00Z') });
  assert.equal(r3.readFail.length, 1);
  const res3 = JSON.parse(readFileSync(join(arc2, 'official', 'sk7mobile', 'abc.json'), 'utf8'));
  assert.equal(res3.status, 'read_fail');
  assert.equal(readdirSync(join(arc2, 'snapshots', 'official', 'sk7mobile', 'abc')).length, 1);
  assert.equal(officialSummary({ slug: 'sk7mobile' }, res3).status, 'read_fail');
});

test('수집: 같은 회차를 다시 읽어 HTML이 조금 바뀌어도 서버 판독 결과(ai)는 그대로 남음', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, imageBudget: 0, fetchImpl: fakeFetch({ [SK_ING]: { body: ACTIVE_SK7, type: 'text/html' } }, []), now: () => new Date('2026-12-03T10:00:00Z') });
  const p = join(arc, 'official', 'sk7mobile', 'abc.json');
  const d = JSON.parse(readFileSync(p, 'utf8'));
  const ai = { version: 'read-3', inputHash: 'h1', model: 'm', read: { plans: [] } };
  d.editions[d.latest].ai = ai;
  writeFileSync(p, JSON.stringify(d));
  await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, imageBudget: 0, fetchImpl: fakeFetch({ [SK_ING]: { body: ACTIVE_SK7 + '<!-- 2 -->', type: 'text/html' } }, []), now: () => new Date('2026-12-05T10:00:00Z') });
  const d2 = JSON.parse(readFileSync(p, 'utf8'));
  assert.equal(d2.contentSha, d.contentSha, '행사 내용이 같으면 보관해 둔 원문을 그대로 가리킴(01-02)');
  assert.equal(d2.editions[d2.latest].readAt, '2026-12-05T10:00:00.000Z', '읽은 시각은 새로');
  assert.deepEqual(d2.editions[d2.latest].ai, ai);
});

test("'바뀜'은 행사 내용으로(01-02): 조회수·배너만 달라지면 원문을 새로 쌓지 않음, 글자가 바뀌거나 읽기 실패면 보관", async () => {
  const { readdirSync } = await import('node:fs');
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  const html = SK7_HTML.replace('2026-11-06 ~ 2026-11-10', '2026-12-01 ~ 2026-12-31');
  const run = (body, at) => runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageBudget: 0, forced: new Set(['sk7mobile/abc']), fetchImpl: fakeFetch({ [SK_ING]: { body, type: 'text/html' } }, []), now: () => new Date(at) });
  const snaps = () => readdirSync(join(arc, 'snapshots', 'official', 'sk7mobile', 'abc')).length;
  assert.equal((await run(html, '2026-12-03T10:00:00Z')).changed.length, 1);
  const r2 = await run(html + '<!-- 조회 1,764,650 -->', '2026-12-04T10:00:00Z');
  assert.deepEqual([r2.ok.length, r2.changed.length, snaps()], [1, 0, 1]);
  const r3 = await run(html.replace('18만원', '12만원') + '<!-- 조회 1,764,999 -->', '2026-12-05T10:00:00Z');
  assert.deepEqual([r3.changed.length, snaps()], [1, 2]);
  const r4 = await run('<html>개편</html>', '2026-12-06T10:00:00Z');
  assert.deepEqual([r4.readFail.length, snaps()], [1, 3], '읽기 실패한 원문은 나중에 볼 수 있게 보관');
  // 기간만 바뀌어도(글자에 날짜가 없더라도) 바뀐 것
  const r5 = await run(html.replace('18만원', '12만원').replace('2026-12-31', '2027-01-15'), '2026-12-07T10:00:00Z');
  assert.equal(r5.changed.length, 1);
});

test('수집: 형식 없는 이미지는 파일 앞부분으로 확인, 실패한 이미지는 다음 확인 때 다시', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  let imgOk = false;
  const fetchImpl = async (url) => {
    if (url === SK_ING) return new Response(ACTIVE_SK7, { headers: { 'content-type': 'text/html' } });
    if (url === SK_IMG) return imgOk ? new Response(PNG) : new Response('<html>오류</html>', { headers: { 'content-type': '' } });
    return new Response('x', { status: 404, headers: { 'content-type': 'text/html' } });
  };
  const r1 = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-03T10:00:00Z') });
  assert.equal(r1.images.failed, 1);
  imgOk = true;
  const r2 = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-04T08:00:00Z') });
  assert.equal(r2.images.saved, 1);
  const res = JSON.parse(readFileSync(join(arc, 'official', 'sk7mobile', 'abc.json'), 'utf8'));
  assert.equal(res.editions[res.latest].images.filter((i) => i.sha).length, 1);
});

test('수집: 헬로는 JSON을 POST로(행사 번호만 보냄)', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, method: init.method, body: init.body });
    if (url.endsWith('ajaxEventDetail.do')) return new Response(HELLO_JSON, { headers: { 'content-type': 'application/json;charset=UTF-8' } });
    return new Response('x', { status: 404, headers: { 'content-type': 'image/png' } });
  };
  const r = await runOfficial({ archiveDir: arc, records: [{ slug: 'hellomobile', extId: '586', startDate: '2026-12-02', endDate: '2026-12-10' }], gapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-03T10:00:00Z') });
  assert.equal(r.ok.length, 1);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].body, 'idxOfEvent=586&newPage=&eventGubun=00&status=Y');
  assert.equal(r.images.failed, 1); // 이미지 실패는 기록만
});

// ── W4.1: 회차별 보관·보관 기간 ──
test('회차별 보관: 같은 번호에 새 회차가 덮어써져도 지난 회차가 남고, 쌀먹 기간에 맞는 회차가 붙음', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  const page = (a, b) => SK7_HTML.replace('2026-11-06 ~ 2026-11-10', `${a} ~ ${b}`);
  const run = (html, at) => runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageBudget: 0, forced: new Set(['sk7mobile/abc']), fetchImpl: fakeFetch({ [SK_ING]: { body: html, type: 'text/html' } }, []), now: () => new Date(at) });
  await run(page('2026-12-01', '2026-12-31'), '2026-12-03T10:00:00Z');
  await run(page('2027-01-01', '2027-01-15'), '2027-01-02T10:00:00Z');
  const res = JSON.parse(readFileSync(join(arc, 'official', 'sk7mobile', 'abc.json'), 'utf8'));
  assert.deepEqual(Object.keys(res.editions).sort(), ['2026-12-01', '2027-01-01']);
  assert.equal(res.latest, '2027-01-01');
  const dec = officialSummary({ slug: 'sk7mobile', startDate: '2026-12-01', endDate: '2026-12-31' }, res);
  assert.equal(dec.periodMatch, 'same');
  assert.equal(dec.start, '2026-12-01');
  assert.equal(dec.currentStart, '2027-01-01');
  assert.equal(dec.editions, 2);
  const nov = officialSummary({ slug: 'sk7mobile', startDate: '2026-11-01', endDate: '2026-11-10' }, res);
  assert.equal(nov.periodMatch, 'different');
  assert.equal(nov.start, '2027-01-01'); // 맞는 회차가 없으면 지금 회차를 '다른 회차'로
});

test('옛 모양(schema 1) 결과도 그대로 읽힘', () => {
  const res = resultFor(SK7_HTML);
  const sum = officialSummary(SS, res);
  assert.equal(sum.status, 'ok');
  assert.equal(sum.periodMatch, 'same');
  assert.equal(sum.currentStart, '2026-11-06');
  assert.equal(migrateResult(res).editions['2026-11-06'].read.version, 'official-read-1');
});

test('끝난 번호도 7개월 안이면 3일마다 새 회차 확인, 그보다 오래되면 안 봄', () => {
  const recs = [{ slug: 'ktmmobile', extId: 'k', startDate: '2026-11-11', endDate: '2026-11-16' }];
  const st = (triedAt) => ({ ids: { 'ktmmobile/k': { triedAt, end: '2026-11-30' } } });
  const now = Date.parse('2026-12-10T00:00:00Z');
  assert.equal(pickOfficialTargets(recs, st('2026-12-08T00:00:00Z'), { nowMs: now }).length, 0); // 2일 전
  assert.equal(pickOfficialTargets(recs, st('2026-12-06T00:00:00Z'), { nowMs: now }).length, 1); // 4일 전
  assert.equal(pickOfficialTargets(recs, st('2027-07-01T00:00:00Z'), { nowMs: Date.parse('2027-07-20T00:00:00Z') }).length, 0); // 7개월 넘음
});

test('보관 기간: 월 빼기, 원문 12개월 삭제 후보는 보고만(파일 그대로)', async () => {
  assert.equal(monthsBefore('2026-12-03', 7), '2026-05-03');
  assert.equal(monthsBefore('2027-03-31', 1), '2027-02-28');
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const recs = [{ key: 'sk7mobile/abc/2025-10-01', slug: 'sk7mobile', extId: 'abc', startDate: '2025-10-01', endDate: '2025-10-10' }];
  await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageBudget: 0, fetchImpl: fakeFetch({ [SK_ING]: { body: SK7_HTML.replace('2026-11-06 ~ 2026-11-10', '2025-10-01 ~ 2025-10-10'), type: 'text/html' } }, []), now: () => new Date('2026-12-03T10:00:00Z') });
  const rep = retentionReport(arc, recs, '2026-12-03');
  assert.equal(rep.purgeCandidates.length, 2);
  assert.match(rep.purgeCandidates[0], /공식 sk7mobile\/abc 회차 2025-10-01~2025-10-10/);
  assert.match(rep.storage, /공식 원문 [\d.]+MB/);
  assert.ok(existsSync(join(arc, 'official', 'sk7mobile', 'abc.json'))); // 지우지 않음
});

test('앱 목록: 종료 후 7개월 지난 행사는 공개 data에서 빠짐(비공개 records는 그대로)', async () => {
  const { runCollect } = await import('../collector/collect.mjs');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const app = mkdtempSync(join(tmpdir(), 'app-'));
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const put = (r) => { const p = join(arc, 'records', r.slug, r.extId); mkdirSync(p, { recursive: true }); writeFileSync(join(p, `${r.startDate}.json`), JSON.stringify(r)); };
  put({ ...SS, key: 'sk7mobile/abc/2026-04-01', startDate: '2026-04-01', endDate: '2026-04-30' });
  put(SS);
  const r = await runCollect({ appDir: app, archiveDir: arc, fetchImpl: fakeFetch({}, []), gapMs: 0, official: false, now: () => new Date('2026-12-03T10:00:00Z'), log: () => {} });
  assert.equal(r.listDropped, 1);
  const idx = JSON.parse(readFileSync(join(app, 'data', 'index.json'), 'utf8'));
  assert.deepEqual(idx.events.map((e) => e.key), ['sk7mobile/abc/2026-11-06']);
  assert.ok(existsSync(join(arc, 'records', 'sk7mobile', 'abc', '2026-04-01.json')));
});

// 12-08: 유모바일 'HTML형' 행사(카드 이미지 alt에 요금·N페이) — 예전에는 alt를 안 읽어 판독에 금액이 없었음
const UPLUS_CARD_HTML = `<section class="template-tit"><div class="title-wrap"><h2 class="tit evnt_title_">[가짜] 24개월 N페이 요금제</h2><p class="period"><span>2026-12-01</span> ~ <span>2026-12-08</span></p></div></section>
<div class="event-section-wrap"><img src="/upload/event/images/x-title.png" alt="가짜 요금제 카드">
<img src="/upload/event/images/x-card-1.png" alt="추천 요금제 가짜 5G [혜택형] 통화 기본제공.">
<img src="/upload/event/images/x-card-1-open.png" alt="추천 요금제 가짜 5G [혜택형] 통화 기본제공. 월 57,200원에서 월 47,300원. N페이 4만원 X 3개월 + 2만원 X 21개월">
<img src="/upload/event/images/x-card-1-open.png" alt="추천 요금제 가짜 5G [혜택형] 통화 기본제공. 월 57,200원에서 월 47,300원. N페이 4만원 X 3개월 + 2만원 X 21개월"></div>
<section class="template-info"><ul class="accordian-list"><li class="accordian type-01"><button class="title acc-trigger">이벤트 공통 유의사항</button><div class="acc-conts"><ul><li>마케팅 수신 동의 필수</li></ul></div></li></ul></section>
<section><h2 class="tit">다른 이벤트도 살펴보세요.</h2></section>`;

test('U+ HTML형: 카드 이미지 alt 글자를 본문 섹션으로(짧은 중복·같은 글 제거), 이미지형은 그대로', () => {
  const u = extractOfficial('umobile', UPLUS_CARD_HTML, 'https://www.uplusumobile.com/');
  assert.equal(u.sections[0].heading, '본문(이미지 설명)');
  assert.deepEqual(u.sections[0].lines, ['추천 요금제 가짜 5G [혜택형] 통화 기본제공. 월 57,200원에서 월 47,300원. N페이 4만원 X 3개월 + 2만원 X 21개월']);
  assert.equal(u.images.length, 0);
  const old = extractOfficial('umobile', UPLUS_HTML, 'https://www.uplusumobile.com/');
  assert.ok(!old.sections.some((s) => s.heading.startsWith('본문')));
});

test('수집: 공식 페이지 연결 실패는 잠깐 뒤 1번만 다시(12-08, 헬로 연속 연결 실패), 404 같은 응답 오류는 다시 안 함', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const calls = [];
  let n = 0;
  const base = fakeFetch({ [SK_ING]: { body: ACTIVE_SK7, type: 'text/html' }, [SK_IMG]: { body: PNG, type: 'image/png' } }, calls);
  const flaky = async (url, init) => { if (url === SK_ING && n++ === 0) { calls.push(`GET ${url}`); throw new TypeError('fetch failed'); } return base(url, init); };
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-11-06', endDate: '2026-11-10' }];
  const r = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, retryGapMs: 0, imageGapMs: 0, fetchImpl: flaky, now: () => new Date('2026-12-03T10:00:00Z') });
  assert.deepEqual(calls, [`GET ${SK_ING}`, `GET ${SK_ING}`, `GET ${SK_IMG}`]);
  assert.equal(r.ok.length, 1);
  const arc2 = mkdtempSync(join(tmpdir(), 'arc-'));
  const calls2 = [];
  const r2 = await runOfficial({ archiveDir: arc2, records: recs, gapMs: 0, retryGapMs: 0, fetchImpl: fakeFetch({}, calls2), now: () => new Date('2026-12-03T10:00:00Z') });
  assert.deepEqual(calls2, [`GET ${SK_ING}`, `GET ${SK_END}`]);
  assert.equal(r2.fetchFail.length, 1);
});

test('수집: 페이지가 연결 실패여도 진행 중 회차에 못 받은 이미지가 있으면 지난 주소로 이미지만 다시 받음(12-08 헬로 586), 글자·판독은 그대로', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  let pageUp = true;
  let imgOk = false;
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === SK_ING || url === SK_END) { if (!pageUp) throw new TypeError('fetch failed'); return new Response(ACTIVE_SK7, { headers: { 'content-type': 'text/html' } }); }
    if (url === SK_IMG) return imgOk ? new Response(PNG) : new Response('<html>오류</html>', { headers: { 'content-type': '' } });
    return new Response('x', { status: 404, headers: { 'content-type': 'text/html' } });
  };
  await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, retryGapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-03T10:00:00Z') });
  const p = join(arc, 'official', 'sk7mobile', 'abc.json');
  const d1 = JSON.parse(readFileSync(p, 'utf8'));
  assert.equal(d1.editions[d1.latest].images[0].sha, null);
  const ai = { version: 'read-3', inputHash: 'h1', model: 'm', read: { plans: [] } };
  d1.editions[d1.latest].ai = ai;
  writeFileSync(p, JSON.stringify(d1));
  pageUp = false; imgOk = true; calls.length = 0;
  const r = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, retryGapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-04T08:00:00Z') });
  assert.equal(r.fetchFail.length, 1);
  assert.equal(r.imageOnly.length, 1);
  assert.equal(r.images.saved, 1);
  assert.equal(calls.at(-1), SK_IMG);
  const d2 = JSON.parse(readFileSync(p, 'utf8'));
  const ed = d2.editions[d2.latest];
  assert.equal(ed.images.filter((i) => i.sha).length, 1);
  assert.deepEqual(ed.ai, ai);
  assert.deepEqual(ed.extracted, d1.editions[d1.latest].extracted);
  assert.equal(d2.lastStatus, 'fetch_fail');
  // 이미지를 다 받았으면 다음 페이지 실패 때는 이미지 요청 없음
  calls.length = 0;
  const r2 = await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, retryGapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-05T08:00:00Z') });
  assert.equal(r2.imageOnly.length, 0);
  assert.ok(!calls.includes(SK_IMG));
  // 끝난 회차는 이미지만 다시 받지 않음
  const arc2 = mkdtempSync(join(tmpdir(), 'arc-'));
  pageUp = true; imgOk = false;
  await runOfficial({ archiveDir: arc2, records: recs, gapMs: 0, retryGapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-03T10:00:00Z') });
  pageUp = false; imgOk = true; calls.length = 0;
  const r3 = await runOfficial({ archiveDir: arc2, records: recs, gapMs: 0, retryGapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2027-01-05T08:00:00Z') });
  assert.equal(r3.imageOnly.length, 0);
  assert.ok(!calls.includes(SK_IMG));
});

test('수집: 받아 둔 이미지라도 지금 이미지 목록에서 빠진 주소(SK세븐 추천 배너 등)는 회차 이미지에서 뺌', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const REC = 'https://www.sk7mobile.com/telink/upload/event-recommend/19/x.png';
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  const fetchImpl = fakeFetch({ [SK_ING]: { body: ACTIVE_SK7, type: 'text/html' }, [SK_IMG]: { body: PNG, type: 'image/png' } }, []);
  await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-03T10:00:00Z') });
  // 예전 판(추천 배너를 받던 때)의 기록을 흉내
  const sp = join(arc, 'state', 'official.json');
  const st = JSON.parse(readFileSync(sp, 'utf8'));
  st.ids['sk7mobile/abc'].images.push({ url: REC, sha: 'bb', bytes: 70000, file: 'x.png' });
  writeFileSync(sp, JSON.stringify(st));
  await runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, fetchImpl, now: () => new Date('2026-12-04T08:00:00Z') });
  const d = JSON.parse(readFileSync(join(arc, 'official', 'sk7mobile', 'abc.json'), 'utf8'));
  assert.deepEqual(d.editions[d.latest].images.map((i) => i.url), [SK_IMG]);
});

test('공식 대상 고르기: 한 번에 볼 수보다 많으면 가장 오래전에 본 것부터(12-09 SK세븐이 시작일이 오래돼 계속 밀림)', () => {
  const now = Date.parse('2026-12-09T00:00:00Z');
  const recs = [
    { slug: 'hellomobile', extId: 'new1', startDate: '2026-12-08', endDate: '2026-12-31' },
    { slug: 'hellomobile', extId: 'new2', startDate: '2026-12-07', endDate: '2026-12-31' },
    { slug: 'sk7mobile', extId: 'old1', startDate: '2026-11-01', endDate: '2026-12-31' },
    { slug: 'sk7mobile', extId: 'old2', startDate: '2026-11-02', endDate: '2026-12-31' },
    { slug: 'umobile', extId: 'fresh', startDate: '2026-12-09', endDate: '2026-12-31' },
  ];
  const st = { ids: {
    'hellomobile/new1': { triedAt: '2026-12-07T23:00:00Z', end: '2026-12-31' },
    'hellomobile/new2': { triedAt: '2026-12-07T23:00:00Z', end: '2026-12-31' },
    'sk7mobile/old1': { triedAt: '2026-12-07T11:00:00Z', end: '2026-12-31' },
    'sk7mobile/old2': { triedAt: '2026-12-06T23:00:00Z', end: '2026-12-31' },
  }, images: {} };
  // 처음 보는 번호(fresh)가 먼저, 그다음 오래전에 본 순서
  assert.deepEqual(pickOfficialTargets(recs, st, { nowMs: now, max: 3 }).map((t) => t.key), ['umobile/fresh', 'sk7mobile/old2', 'sk7mobile/old1']);
  assert.equal(pickOfficialTargets(recs, st, { nowMs: now }).length, 5); // 기본 한도(24) 안
});

test('기간: 물결 뒤에 날짜가 없으면(응모 마감까지) 끝 날짜 모름, 날짜 하나뿐이면 그날 하루(12-11 유모바일 12422가 11-17 종료로 잘못 읽힘)', () => {
  assert.deepEqual(parsePeriod('2026-11-17 ~ 응모 마감까지'), { start: '2026-11-17', end: null });
  assert.deepEqual(parsePeriod('2026.12.11'), { start: '2026-12-11', end: '2026-12-11' });
  assert.deepEqual(parsePeriod('2026-12-09 ~ 2026-12-31'), { start: '2026-12-09', end: '2026-12-31' });
});

test('U+: 유의사항이 하나뿐인 섹션·예전 제목 틀·글자형 본문, 헬로: 바깥 페이지형(12-11 읽기 실패 4건)', () => {
  const u = `<section class="template-tit unit-origin"><div class="title-wrap"><h2 class="tit">아이폰 쓰면서 월 7,500원!</h2><p class="period"><span>2026-12-09</span> ~ <span>2026-12-31</span></p></div></section>
<div><p>LTE (4+10)GB 7,500원</p><p>5G 5GB 7,900원</p><p>쓰던 폰 반납 시 10만원 추가 보상</p></div>
<section class="template-info"><div class="fix-info-tit"><h2 class="tit">유의사항</h2></div><ul><li>가입 후 해지 시 할인 종료</li><li>상품권 유효기간 60일</li></ul></section>
<section><h2 class="tit">다른 이벤트도 살펴보세요.</h2></section>`;
  const r = extractOfficial('umobile', u, 'https://www.uplusumobile.com/event-benefit/event/ongoing/1');
  assert.equal(r.title, '아이폰 쓰면서 월 7,500원!');
  assert.equal(r.end, '2026-12-31');
  assert.deepEqual(r.sections.map((s) => s.heading), ['본문(글자)', '유의사항']);
  assert.ok(r.sections[0].lines.some((l) => /7,500원/.test(l)));
  assert.ok(r.sections[1].lines.some((l) => /60일/.test(l)));
  const h = JSON.stringify({ noticeList: [], list: [{ title: '친구추천 이벤트', sDate: '2026.12.11', eDate: '2026.12.17', viewType: 'U', viewUrl: 'https://direct.lghellovision.net/mgm/x' }] });
  const hr = extractOfficial('hellomobile', h, 'https://direct.lghellovision.net/event/ajaxEventDetail.do');
  assert.equal(hr.end, '2026-12-17');
  assert.match(hr.sections[0].lines[0], /바깥 페이지/);
});

test('공식 대상 고르기: 읽기 실패한 번호는 읽는 규칙(모듈 판)이 바뀌면 20시간을 안 기다림', () => {
  const now = Date.parse('2026-12-11T23:30:00Z');
  const recs = [{ slug: 'umobile', extId: '1', startDate: '2026-12-09', endDate: '2026-12-31' }, { slug: 'umobile', extId: '2', startDate: '2026-12-09', endDate: '2026-12-31' }];
  const st = { ids: {
    'umobile/1': { triedAt: '2026-12-11T11:49:00Z', lastStatus: 'read_fail', end: null },
    'umobile/2': { triedAt: '2026-12-11T11:49:00Z', lastStatus: 'ok', end: '2026-12-31' },
  }, images: {} };
  assert.deepEqual(pickOfficialTargets(recs, st, { nowMs: now }).map((t) => t.key), ['umobile/1']);
});

test('요금제 카드 연결 정보: 헬로 image map(코드·라벨·좌표) → cards, 좌표로 카드 잘라 두기 → 회차 cardCrops(판독 입력엔 안 들어감)', async () => {
  const { parseImageMapAreas } = await import('../lib/official/carriers.mjs');
  const areas = parseImageMapAreas('<area shape="rect" coords="91,580,395,825"alt="PC_상단_1,700"title="hello" href="#none" onclick="newOpenPop(this);" data-detail="PDLB000042"><area coords="0,0,0,0" alt="map 없음" href=""><area coords="14,200,1032,456" alt="PC_상세혜택" href="https://direct.lghellovision.net/event/viewEventDetailGuest.do?idxOfEvent=8934" />');
  assert.deepEqual(areas, [
    { code: 'PDLB000042', label: 'PC_상단_1,700', amount: 1700, coords: [91, 580, 395, 825], link: null },
    { code: null, label: 'PC_상세혜택', amount: null, coords: [14, 200, 1032, 456], link: 'https://direct.lghellovision.net/event/viewEventDetailGuest.do?idxOfEvent=8934' },
  ]);
  const json = JSON.stringify({ noticeList: [{ noticeTitle: '유의', noticeContent: '<p>가입 후 유지</p>' }], list: [{ title: '카드 시험', sDate: '2026.12.01', eDate: '2026.12.31', mobileDetail: JSON.stringify({ attachFiles: [{ fileName: 'card.png', txtAlt: '요금제' }] }) }],
    imgMapList: [{ fileName: 'card.png', txtAlt: '요금제', viewImgMap: '<area coords="10,10,60,50" alt="PC_8,900" data-detail="PDLB000001">' }] });
  const ex = extractOfficial('hellomobile', json, 'https://direct.lghellovision.net/event/ajaxEventDetail.do');
  assert.equal(ex.cards.length, 1);
  assert.equal(ex.cards[0].image, 'https://directcdn.lghellovision.net/upload/atcfile/board/card.png');
  assert.ok(!ex.sections.some((s) => s.lines.some((l) => /PDLB/.test(l))), '판독 입력(섹션 글자)에는 안 들어감');
  // 잘라 두기: 실제 PNG(100x80)
  const { cropCards } = await import('../collector/official.mjs');
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const { spawnSync } = await import('node:child_process');
  const png = join(arc, 'src.png');
  const mk = spawnSync('python3', ['-c', `from PIL import Image; Image.new('RGB',(100,80),(200,0,0)).save(${JSON.stringify(png)})`]);
  if (mk.status !== 0) return; // Pillow 없는 환경이면 자르기 시험은 건너뜀
  const r = cropCards(arc, 'hellomobile', ex.cards, [{ url: ex.cards[0].image, sha: 'aa', file: 'src.png' }]);
  assert.equal(r.made, 1);
  assert.equal(r.crops[0].w, 50);
  assert.equal(r.crops[0].h, 40);
  assert.ok(existsSync(join(arc, r.crops[0].file)));
  // 다시 하면 같은 파일(새로 만들지 않음)
  assert.equal(cropCards(arc, 'hellomobile', ex.cards, [{ url: ex.cards[0].image, sha: 'aa', file: 'src.png' }]).crops[0].file, r.crops[0].file);
});

test('U+: alt가 있어도 alt에 없는 금액이 화면 글자에 있으면 본문(글자)도, alt만으로 충분하면 안 붙임(12-12 12422 K-패스)', () => {
  const page = (body) => `<h2 class="tit evnt_title_">K-패스 요금제</h2><p class="period">2026-11-17 ~ 응모 마감까지</p></section>${body}<ul class="accordian-list"><li class="accordian"><button>유의</button><div class="acc-conts"><p>유지 필요</p></div></li></ul>`;
  const alt = '<img src="/upload/event/images/kv.jpg" alt="티머니 모두의카드 요금제 — 통신비 절약은 시작일 뿐, 이제 교통비까지 아껴 보세요">';
  const withFee = extractOfficial('umobile', page(`${alt}<div><p>티머니 K-패스 (1GB+)</p><p>월 10,900원</p><p>2만원 혜택 적용 시 월 체감가 0원</p></div>`), 'https://www.uplusumobile.com/event-benefit/event/ongoing/1');
  assert.deepEqual(withFee.sections.map((s) => s.heading).slice(0, 2), ['본문(이미지 설명)', '본문(글자)']);
  assert.equal(withFee.end, null);
  const altOnly = extractOfficial('umobile', page(`<img src="/upload/event/images/c.png" alt="5G 요금제 월 16,900원 N페이 14만원 지급 — 24개월간 매달 나눠 드려요"><div><p>지금 바로 가입하기</p><p>자세히 보기</p><p>유모바일</p></div>`), 'https://www.uplusumobile.com/event-benefit/event/ongoing/2');
  assert.ok(!altOnly.sections.some((s) => s.heading === '본문(글자)'));
});

test('기간: 끝 날짜에 연도가 없으면 시작 연도(해가 넘어가면 다음 해) — 그날 하루로 읽던 문제(12-15)', () => {
  assert.deepEqual(parsePeriod('2026.12.15 ~ 12.31'), { start: '2026-12-15', end: '2026-12-31' });
  assert.deepEqual(parsePeriod('2026.12.20 ~ 1.10'), { start: '2026-12-20', end: '2027-01-10' });
  assert.deepEqual(parsePeriod('2026.12.01(월) ~ 12.31(수)'), { start: '2026-12-01', end: '2026-12-31' });
});

test('U+: 새 틀 유의사항(<section class="np-notice"> + <details><summary>) 읽기(12-15 12723)', () => {
  const html = `<h2 class="tit evnt_title_">N페이 최대 48만원 받고 휴대폰 구매하세요!</h2><p class="period">2026-12-15 ~ 응모 마감까지</p></section>
<section class="np-steps"><h3>[혜택형] 요금제 선택</h3><p>월 33,000원 요금제부터 N페이 2만원 X 24개월</p><p>신규 · 번호이동만</p><p>교환권은 60일 이내 등록</p></section>
<section class="np-notice"><h2>꼭 확인하세요</h2><details class="np-acc"><summary>대상 고객 · 기간</summary><ul><li>기획전 기간: 2026.12.15 ~ 12.31</li><li>신규·번호이동만</li></ul></details><details class="np-acc"><summary>N페이 지급</summary><ul><li>가입 다음 달 20일부터 24개월</li></ul></details></section>
<section><h2 class="tit">다른 이벤트도 살펴보세요.</h2></section>`;
  const r = extractOfficial('umobile', html, 'https://www.uplusumobile.com/event-benefit/event/ongoing/12723');
  assert.deepEqual(r.sections.map((s) => s.heading), ['본문(글자)', '대상 고객 · 기간', 'N페이 지급']);
  assert.ok(r.sections[0].lines.some((l) => /33,000원/.test(l)));
  assert.ok(!r.sections[0].lines.some((l) => /24개월$/.test(l) && /다음 달/.test(l)), '유의사항이 본문에 섞이지 않음');
  assert.equal(r.end, null);
});

test('버전 보관(12-18): 같은 시작일이라도 행사 내용이 바뀌면 덮어쓰지 않고 새 버전, HTML 잡음·같은 내용은 그대로', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  const page = (gift) => SK7_HTML.replace('2026-11-06 ~ 2026-11-10', '2026-12-01 ~ 2026-12-31').replace('신세계 상품권 18만원 (3만원 X 6개월)', gift);
  const run = (html, at) => runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageBudget: 0, forced: new Set(['sk7mobile/abc']), fetchImpl: fakeFetch({ [SK_ING]: { body: html, type: 'text/html' } }, []), now: () => new Date(at) });
  const p = join(arc, 'official', 'sk7mobile', 'abc.json');
  await run(page('신세계 상품권 18만원 (3만원 X 6개월)'), '2026-12-03T10:00:00Z');
  const d1 = JSON.parse(readFileSync(p, 'utf8'));
  const ai = { version: 'read-3', inputHash: 'h1', model: 'm', read: { plans: [] } };
  d1.editions[d1.latest].ai = ai;
  writeFileSync(p, JSON.stringify(d1));
  await run(page('신세계 상품권 18만원 (3만원 X 6개월)') + '<!-- 배너 -->', '2026-12-04T10:00:00Z'); // HTML만 조금 바뀜
  let d = JSON.parse(readFileSync(p, 'utf8'));
  assert.deepEqual(Object.keys(d.editions), ['2026-12-01']);
  assert.deepEqual(d.editions['2026-12-01'].ai, ai);
  await run(page('신세계 상품권 12만원 (2만원 X 6개월)'), '2026-12-05T10:00:00Z'); // 사은품이 바뀜
  d = JSON.parse(readFileSync(p, 'utf8'));
  assert.deepEqual(Object.keys(d.editions).sort(), ['2026-12-01', '2026-12-01@20261205T1000']);
  assert.equal(d.latest, '2026-12-01@20261205T1000');
  assert.deepEqual(d.editions['2026-12-01'].ai, ai, '지난 버전의 판독은 남음');
  assert.ok(JSON.stringify(d.editions['2026-12-01'].extracted).includes('18만원'));
  assert.equal(d.editions[d.latest].ai, undefined, '새 버전은 새로 판독');
  assert.equal(d.editions[d.latest].since, '2026-12-05T10:00:00.000Z');
  // 화면 요지: 시작일 같은 버전 중 가장 최근 것
  const s = officialSummary({ slug: 'sk7mobile', startDate: '2026-12-01', endDate: '2026-12-31' }, d);
  assert.equal(s.editions, 2);
  assert.ok(JSON.stringify(s.payouts).includes('12만원') || JSON.stringify(d.editions[d.latest].extracted).includes('12만원'));
  await run(page('신세계 상품권 12만원 (2만원 X 6개월)'), '2026-12-06T10:00:00Z'); // 같은 내용 다시
  d = JSON.parse(readFileSync(p, 'utf8'));
  assert.equal(Object.keys(d.editions).length, 2);
});

test('버전 보관(12-18): 우리 읽기 규칙(모듈 판)만 바뀐 경우는 새 버전을 만들지 않음 — 지난 원문을 지금 규칙으로 다시 읽어 비교', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'arc-'));
  const recs = [{ slug: 'sk7mobile', extId: 'abc', startDate: '2026-12-01', endDate: '2026-12-31' }];
  const html = SK7_HTML.replace('2026-11-06 ~ 2026-11-10', '2026-12-01 ~ 2026-12-31');
  const run = (body, at) => runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageBudget: 0, forced: new Set(['sk7mobile/abc']), fetchImpl: fakeFetch({ [SK_ING]: { body, type: 'text/html' } }, []), now: () => new Date(at) });
  const p = join(arc, 'official', 'sk7mobile', 'abc.json');
  await run(html, '2026-12-03T10:00:00Z');
  const d1 = JSON.parse(readFileSync(p, 'utf8'));
  // 옛 규칙으로 읽었던 것처럼: 모듈 판이 다르고 글자 한 줄이 달랐다고 꾸밈
  const ed = d1.editions[d1.latest];
  ed.extracted.moduleVersion = 'official-0';
  ed.extracted.sections[0].lines.push('옛 규칙이 잘못 넣은 줄');
  writeFileSync(p, JSON.stringify(d1));
  await run(html + '<!-- 2 -->', '2026-12-04T10:00:00Z');
  const d = JSON.parse(readFileSync(p, 'utf8'));
  assert.deepEqual(Object.keys(d.editions), ['2026-12-01']);
  assert.ok(!JSON.stringify(d.editions['2026-12-01'].extracted).includes('옛 규칙이 잘못 넣은 줄'));
});

test('판 고르기(12-18 유모바일 12711): 목록·요지 모두 시작일 같은 최근 버전 → 겹치는 최근 버전 → 최신', () => {
  const ed = (start, end, since) => ({ extracted: { start, end, sections: [], images: [] }, read: { conditions: [], payouts: [], expiries: [], sectionBrands: [], version: 'official-read-1' }, since });
  const res = { latest: '2026-12-14', editions: { '2026-12-01': ed('2026-12-01', '2026-12-08', '2026-12-01T00:00:00Z'), '2026-12-09': ed('2026-12-09', '2026-12-22', '2026-12-08T23:00:00Z'), '2026-12-14': ed('2026-12-14', '2026-12-22', '2026-12-14T23:00:00Z') } };
  assert.equal(pickEdition(res, { startDate: '2026-12-14', endDate: '2026-12-22' }).key, '2026-12-14');
  assert.equal(pickEdition(res, { startDate: '2026-12-10', endDate: '2026-12-31' }).key, '2026-12-14', '겹치는 것 중 최근');
  assert.equal(pickEdition(res, { startDate: '2027-01-01', endDate: '2027-01-31' }).key, '2026-12-14', '겹치는 것 없으면 최신');
  const s = officialSummary({ slug: 'umobile', startDate: '2026-12-14', endDate: '2026-12-22' }, res);
  assert.equal(s.start, '2026-12-14');
  res.editions['2026-12-14@20261217T1638'] = ed('2026-12-14', '2026-12-22', '2026-12-17T16:38:00Z');
  res.latest = '2026-12-14@20261217T1638';
  assert.equal(pickEdition(res, { startDate: '2026-12-14', endDate: '2026-12-22' }).key, '2026-12-14@20261217T1638');
});

test('내용 지문(12-19 하니 님): 제목·글자·이미지·카드 코드가 바뀌면 다름, 지난 달 목록 메뉴만 늘면 같음', () => {
  const base = { title: '후기 작성하고 Npay 받자', sections: [{ lines: ['사은품 3만원 X 6개월', '2026년 11월2026년 10월2026년 09월2026년 08월'] }], images: [{ url: 'https://x/a.png' }], cards: [{ code: 'PDLB000041' }] };
  const k = contentKey(base);
  assert.equal(contentKey({ ...base, sections: [{ lines: ['사은품 3만원 X 6개월', '2026년 12월2026년 11월2026년 10월2026년 09월2026년 08월'] }] }), k, '달 목록 메뉴는 무시');
  assert.notEqual(contentKey({ ...base, title: '후기 작성하고 Npay 5만원 받자' }), k, '제목');
  assert.notEqual(contentKey({ ...base, sections: [{ lines: ['사은품 2만원 X 6개월'] }] }), k, '혜택 글자');
  assert.notEqual(contentKey({ ...base, images: [{ url: 'https://x/b.png' }] }), k, '이미지');
  assert.notEqual(contentKey({ ...base, cards: [{ code: 'PDLB000042' }] }), k, '요금제 카드 코드');
  assert.notEqual(contentKey({ ...base, cards: [{ code: 'PDLB000041', eventCode: '타임딜' }] }), k, '행사 코드');
});
