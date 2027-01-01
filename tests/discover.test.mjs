// 새 행사 찾기(F-2) 시험 — 가짜 목록(실제 목록과 같은 모양)으로 읽기·쌀먹 대조·실패 처리 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHelloList, parseUplusList, parseSk7List, parseKtmList, pickNotInSsalmuk, runDiscover } from '../collector/discover.mjs';

const HELLO = JSON.stringify({ nTotCnt: 3, list: [
  { idxOfEvent: '9151', title: '[타임딜] 12월 타임딜 진행! <br> 지금 가입 시 Npay 매월 3.5만원X6개월!', sDate: '2026.12.03', eDate: '2026.12.04', telecom: 'USIM' },
  { idxOfEvent: '586', title: '[알뜰폰] 매월 5만원 네이버페이<br>12월 최대 혜택!', sDate: '2026.12.02', eDate: '2026.12.10', telecom: 'USIM' },
  { idxOfEvent: 'x;drop', title: '이상한 번호', sDate: '2026.12.02', eDate: '2026.12.10' },
] });
const card = (id, title, a, b, hid = '') => `<a href="/event-benefit/event/ongoing/${id}" class="cardList-wrap gtm-tracking" data-x="1"><div class="cardList-img"><img src="x.jpg"></div><div class="cardList-desc"><h3 class="main-title gtm-tracking">${title}</h3><p class="period gtm-tracking"><span>${a}</span> ~ <span>${b}</span></p></div>${hid}</a>`;
const UPLUS = `<html><body>${card('12713', '[타임딜] 12월 &amp; 타임딜', '2026-12-01', '2026-12-08')}${card('11525', '삼성 콜라보', '2025-06-01', '응모 마감까지', '<input type="hidden" id="endDt31" value="2034-06-20 23:59">')}${card('12713', '중복', '2026-12-01', '2026-12-08')}</body></html>`;

test('헬로 목록: <br> 제거, 번호 모양이 이상한 항목 제외, 날짜 정리', () => {
  const r = parseHelloList(HELLO);
  assert.deepEqual(r.map((x) => x.extId), ['9151', '586']);
  assert.equal(r[0].title, '[타임딜] 12월 타임딜 진행! 지금 가입 시 Npay 매월 3.5만원X6개월!');
  assert.deepEqual([r[0].startDate, r[0].endDate], ['2026-12-03', '2026-12-04']);
  assert.throws(() => parseHelloList('<html>'), /JSON/);
  assert.throws(() => parseHelloList('{"a":1}'), /list/);
});

test('U+ 목록: 카드 제목·기간, 글자 종료일은 숨은 값 사용, 중복 번호 1건', () => {
  const r = parseUplusList(UPLUS);
  assert.deepEqual(r.map((x) => x.extId), ['12713', '11525']);
  assert.equal(r[0].title, '[타임딜] 12월 & 타임딜');
  assert.deepEqual([r[0].startDate, r[0].endDate], ['2026-12-01', '2026-12-08']);
  assert.equal(r[1].endDate, '2034-06-20');
  assert.throws(() => parseUplusList('<html>바뀐 페이지</html>'), /카드/);
});

test('쌀먹 대조: 같은 번호라도 기간이 겹치지 않으면 새 회차로 본다', () => {
  const listed = [{ extId: '586', startDate: '2026-12-02', endDate: '2026-12-10' }, { extId: '9151', startDate: '2026-12-03', endDate: '2026-12-04' }, { extId: '8231', startDate: '2026-11-09', endDate: '2026-11-30' }];
  const recs = [
    { slug: 'hellomobile', extId: '586', startDate: '2026-11-09', endDate: '2026-11-30' },
    { slug: 'hellomobile', extId: '8231', startDate: '2026-11-09', endDate: '2026-11-30' },
    { slug: 'umobile', extId: '9151', startDate: '2026-12-03', endDate: '2026-12-04' },
  ];
  assert.deepEqual(pickNotInSsalmuk(listed, recs, 'hellomobile').map((x) => x.extId), ['586', '9151']);
});

const SK7 = `<ul class="event-group" id="event-group-0"> <li><a href="javascript:void(0);" onclick="fnSearchView('45a44b7fe87c60dc0dbbe82efb13e63b', false);"><div> <img src="/x.png" alt="가입 혜택"> </div> <div class="text-group"> <strong class="title">(12월 이벤트 모음.zip) 올 연말에도 최대 20만원 혜택 증정!</strong> <p>2026.12.01~2026.12.15</p> <span class="evt-dday-badge">D-10</span> </div> </a></li> <li><a href="javascript:void(0);" onclick="fnSearchView('4125c9aaaaaaaaaaaaaaaaaaaaaaaaaa', false);"><div><img src="/y.png" alt=""></div> <div class="text-group"> <strong class="title">새 폰부터 중고폰까지</strong> <p>2024.02.02~</p> </div></a></li></ul>`;
test('SK세븐 진행 목록: 32자리 번호·제목·기간, 목록 칸이 없으면 오류', () => {
  const r = parseSk7List(SK7);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].extId, r[0].startDate, r[0].endDate], ['45a44b7fe87c60dc0dbbe82efb13e63b', '2026-12-01', '2026-12-15']);
  assert.match(r[0].title, /최대 20만원/);
  assert.equal(r[1].endDate, null);
  assert.throws(() => parseSk7List('<html>바뀐 페이지</html>'), /event-group/);
});

const NO_WOORI = { data: { list: [] } };
const res = (body, type) => new Response(body, { status: 200, headers: { 'content-type': type } });
test('runDiscover: 쌀먹에 없는 진행 중 행사만, 한쪽 실패해도 다른 쪽은 계속, 실패 때 지난 목록 유지', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'disc-'));
  const now = () => new Date('2026-12-03T10:00:00Z');
  const recs = [{ slug: 'umobile', extId: '12713', startDate: '2026-12-01', endDate: '2026-12-08' }];
  const ok = async (url) => (url.includes('lghellovision') ? res(HELLO, 'application/json') : url.includes('sk7mobile') ? res(SK7, 'text/html') : res(UPLUS, 'text/html; charset=utf-8'));
  const a = await runDiscover({ archiveDir: dir, records: recs, today: '2026-12-03', fetchImpl: ok, now, gapMs: 0, renderImpl: { ktmmobile: async () => [], wooriwon: async () => NO_WOORI } });
  // 11525(2025-06 시작 상시 안내)는 최근 30일 시작이 아니라 제외
  assert.deepEqual(a.items.map((x) => `${x.slug}/${x.extId}`).sort(), ['hellomobile/586', 'hellomobile/9151', 'sk7mobile/45a44b7fe87c60dc0dbbe82efb13e63b']);
  assert.ok(a.items.every((x) => x.url.startsWith('https://') && x.firstSeen));
  assert.ok(a.sources.every((s) => s.ok));
  const broken = async (url) => (url.includes('lghellovision') ? res('<html>점검중</html>', 'application/json') : url.includes('sk7mobile') ? res('<html></html>', 'text/html') : res(UPLUS, 'text/html'));
  const b = await runDiscover({ archiveDir: dir, records: recs, today: '2026-12-03', fetchImpl: broken, now, gapMs: 0 });
  const hs = b.sources.find((s) => s.slug === 'hellomobile');
  assert.equal(hs.ok, false);
  assert.match(hs.error, /JSON/);
  assert.equal(b.items.filter((x) => x.slug === 'hellomobile').length, 2); // 지난 성공 목록 유지
  const c = await runDiscover({ archiveDir: dir, records: recs, today: '2026-12-05', fetchImpl: broken, now, gapMs: 0 });
  assert.deepEqual(c.items.filter((x) => x.slug === 'hellomobile').map((x) => x.extId), ['586']); // 9151은 12-04 종료라 빠짐
  assert.ok(existsSync(join(dir, 'state', 'discovered.json')));
  assert.doesNotMatch(readFileSync(join(dir, 'state', 'discovered.json'), 'utf8'), /01[016789]-?\d{3,4}-?\d{4}/);
});

test('한 번 올린 행사는 시작 30일이 지나도 끝나는 날까지 남김(01-02 헬로 8012), 처음 보는 오래된 행사·몇 년짜리 상시 안내는 뺌', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'disckeep-'));
  const list = JSON.stringify({ list: [
    { idxOfEvent: 8012, title: '매월 1.5만원 Npay', sDate: '2026.12.01', eDate: '2027.01.04' },
    { idxOfEvent: 5784, title: '셀프개통 상시 안내', sDate: '2026.12.01', eDate: '2030.12.31' },
  ] });
  const withOld = JSON.stringify({ list: [...JSON.parse(list).list, { idxOfEvent: 4000, title: '처음 보는 오래된 행사', sDate: '2026.10.01', eDate: '2027.03.31' }] });
  const run = (body, day) => runDiscover({ archiveDir: dir, records: [], today: day, fetchImpl: async (url) => (url.includes('lghellovision') ? res(body, 'application/json') : url.includes('sk7mobile') ? res(SK7, 'text/html') : res(UPLUS, 'text/html')), now: () => new Date(`${day}T10:00:00Z`), gapMs: 0, renderImpl: { ktmmobile: async () => [], wooriwon: async () => NO_WOORI } });
  const hello = (r) => r.items.filter((x) => x.slug === 'hellomobile').map((x) => x.extId);
  assert.deepEqual(hello(await run(list, '2026-12-10')).sort(), ['5784', '8012']);
  assert.deepEqual(hello(await run(withOld, '2027-01-02')), ['8012']);
  assert.deepEqual(hello(await run(withOld, '2027-01-04')), ['8012'], '끝나는 날까지');
  assert.deepEqual(hello(await run(withOld, '2027-01-05')), [], '끝나면 뺌');
});

test('목록이 0건이면 경고(사이트 개편 의심)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'disc0-'));
  const empty = async (url) => (url.includes('lghellovision') ? res('{"list":[]}', 'application/json') : url.includes('sk7mobile') ? res(SK7, 'text/html') : res(UPLUS, 'text/html'));
  const a = await runDiscover({ archiveDir: dir, records: [], today: '2026-12-03', fetchImpl: empty, now: () => new Date('2026-12-03T10:00:00Z'), gapMs: 0 });
  assert.match(a.sources.find((s) => s.slug === 'hellomobile').warn, /0건/);
  assert.equal(a.sources.find((s) => s.slug === 'sk7mobile').warn, undefined);
});

// 12-20 KT M 행사 목록 화면(헤드리스로 그린 #listArea1)에서 읽은 실제 항목 일부(공개 정보)
const KTM_ROWS = [
  { seq: '1764', category: '01', linkTarget: 'N', linkUrl: '', title: '  [피날레] 1만원대 요금제 6개월간 매월 4.5만원 혜택! ', period: '2026.12.18~2026.12.31' },
  { seq: '1892', category: '01', linkTarget: 'N', linkUrl: '', title: '[롱타임] 대용량 요금제 4종, 최대 50만원 대용량 혜택!', period: '2026.12.16~2026.12.31' },
  { seq: '1828', category: '02', linkTarget: 'N', linkUrl: '', title: '22GB+ 맘껏 요금제 압도적 체감가💸 월 13,500원', period: '2026.12.16~2026.12.31' },
  { seq: '1490', category: '04', linkTarget: 'N', linkUrl: '', title: 'KT인터넷+TV+M모바일 트리플할인🛜', period: '2026.12.16~2026.12.31' },
  { seq: '1458', category: '03', linkTarget: 'N', linkUrl: '', title: 'M모바일 고객 한정! 최저가 온라인 스토어, M마켓', period: '2026.09.01~2026.12.31' },
  { seq: '1852', category: '01', linkTarget: 'Y', linkUrl: 'https://airs.ktmmobile.com/', title: '[알뜰폰 최초🎉] AI로 내게 딱 맞는 요금제 찾기', period: '2026.10.01~2026.12.31' },
  { seq: '948', category: '01', linkTarget: 'N', linkUrl: '/appForm/appSimpleInfo.do', title: '초.간.단 5분 컷 셀프개통', period: '2026.01.01~2026.12.31' },
  { seq: '1333', category: '02', linkTarget: 'N', linkUrl: '', title: '워치 단독으로 전화, 카톡까지!', period: '2026.09.01~2026.12.31' },
];

test('KT M 행사 목록(12-20): 프로모션·요금제 탭만, 바깥·다른 화면으로 가는 항목 제외, 기간은 YYYY-MM-DD', () => {
  const r = parseKtmList(KTM_ROWS);
  assert.deepEqual(r.map((x) => x.extId), ['1764', '1892', '1828', '1333']);
  assert.deepEqual(r[0], { extId: '1764', title: '[피날레] 1만원대 요금제 6개월간 매월 4.5만원 혜택!', startDate: '2026-12-18', endDate: '2026-12-31' });
  assert.throws(() => parseKtmList(null), /KT M/);
});

test('runDiscover + KT M(12-20): 쌀먹에 있는 1764·1828은 빼고, 최근 30일 시작한 것만, 헤드리스 실패는 KT M만 실패로', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'disck-'));
  const now = () => new Date('2026-12-20T00:00:00Z');
  const recs = [{ slug: 'ktmmobile', extId: '1764', startDate: '2026-12-18', endDate: '2026-12-31' }, { slug: 'ktmmobile', extId: '1828', startDate: '2026-12-16', endDate: '2026-12-31' }];
  const ok = async (url) => (url.includes('lghellovision') ? res(HELLO, 'application/json') : url.includes('sk7mobile') ? res(SK7, 'text/html') : res(UPLUS, 'text/html; charset=utf-8'));
  const a = await runDiscover({ archiveDir: dir, records: recs, today: '2026-12-20', fetchImpl: ok, now, gapMs: 0, renderImpl: { ktmmobile: async () => KTM_ROWS, wooriwon: async () => NO_WOORI } });
  const k = a.items.filter((x) => x.slug === 'ktmmobile');
  assert.deepEqual(k.map((x) => x.extId), ['1892']); // 1333은 09-01 시작 상시 안내라 제외
  assert.equal(k[0].url, 'https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=1892');
  assert.equal(k[0].carrier, 'KT M모바일');
  const ks = a.sources.find((s) => s.slug === 'ktmmobile');
  assert.equal(ks.ok, true); assert.equal(ks.listed, 4); assert.equal(ks.notInSsalmuk, 1);
  const b = await runDiscover({ archiveDir: dir, records: recs, today: '2026-12-20', fetchImpl: ok, now, gapMs: 0, renderImpl: { ktmmobile: async () => { throw new Error('page.goto: Timeout'); }, wooriwon: async () => NO_WOORI } });
  assert.equal(b.sources.find((s) => s.slug === 'ktmmobile').ok, false);
  assert.ok(b.sources.filter((s) => s.slug !== 'ktmmobile').every((s) => s.ok));
  assert.deepEqual(b.items.filter((x) => x.slug === 'ktmmobile').map((x) => x.extId), ['1892']); // 지난 목록 유지
});
