import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FetchError } from '../collector/http.mjs';
import { pickWooriDetail, wooriPage } from '../collector/wooriwon.mjs';
import { parseWooriList, runDiscover, discoverSummaryText } from '../collector/discover.mjs';
import { runOfficial, officialSummaryText } from '../collector/official.mjs';
import { extractOfficial } from '../lib/official/carriers.mjs';
import { buildHealth } from '../collector/collect.mjs';
import { healthPlace } from '../js/view.mjs';

const ID = 'EVT0099001';
const LIST = { data: { list: [{ eventId: ID, title: '가짜 <br>행사 ', eventStrtDt: '20270101', eventEndDt: '20270131', prgrsStat: '01' }, { eventId: 'EVT0099002', title: '끝남', eventStrtDt: '20261201', eventEndDt: '20261231', prgrsStat: '02' }] } };
const DETAIL = { data: { getDetailEvent: {
  eventId: ID, title: '가짜 행사 ', description: '가짜 행사를 소개하는 긴 문장입니다', eventStrtDt: '20270101', eventEndDt: '20270131', chgrId: '담당자번호', bodyImgPc: 'body.png',
  eventBookmarkList: [{ bookmarkNm: '탭', useYn: 'Y', dtlImgPc: 'a.jpg', dtlImgPcTransTxt: '머리', addImgPc1: 'b.jpg', addImgPcTransTxt1: '가짜 요금제 LTE 100GB+ 14', imgLinkUrl1: '/rate-plan/detail/01/01/PD00000001', addImgPc2: null, addImgPc3: 'c.jpg', addImgPcTransTxt2: '데이터업 17', imgLinkUrl2: '/rate-plan/detail/01/01/PD00000002' }],
  eventNoticeList: [{ noticeNm: '공통 유의사항', noticeTxt: '&lt;p&gt;· 기간 : 1월&lt;/p&gt;&lt;p&gt;&lt;b&gt;[&lt;/b&gt;꿀머니 지원]&lt;/p&gt;&lt;p&gt;· 익익월부터 매월 말일&nbsp;지급&lt;/p&gt;' }],
} } };
const body = (images) => Buffer.from(JSON.stringify({ ...pickWooriDetail(DETAIL), images }));
const now = () => new Date('2027-01-02T00:00:00Z');
const noFetch = async () => { throw new Error('따로 받으면 안 됨'); };

test('우리WON 목록: 진행 중만, 날짜·제목 정리, 모양이 다르면 오류', () => {
  assert.deepEqual(parseWooriList(LIST), [{ extId: ID, title: '가짜 행사', startDate: '2027-01-01', endDate: '2027-01-31' }]);
  assert.throws(() => parseWooriList({ data: {} }), /list/);
  assert.throws(() => parseWooriList({ data: { list: [{ id: 1 }] } }), /번호/);
});

test('우리WON 상세: 담당자 번호는 버림, 유의사항을 제목별로 나눔, 그림 조각의 요금제 이름·번호', () => {
  assert.doesNotMatch(body([]).toString(), /담당자번호/);
  const u = `${wooriPage(ID)}#img-1-abc`;
  const r = extractOfficial('wooriwon', body([u, 'https://evil.example/x.jpg']).toString(), '');
  assert.deepEqual([r.title, r.start, r.end, r.images], ['가짜 행사', '2027-01-01', '2027-01-31', [u]]);
  assert.deepEqual(r.sections.map((s) => [s.heading, s.lines]), [['행사 소개', ['가짜 행사를 소개하는 긴 문장입니다']], ['공통 유의사항', ['· 기간 : 1월']], ['꿀머니 지원', ['· 익익월부터 매월 말일 지급']]]);
  assert.deepEqual(r.cards.map((c) => [c.name, c.code]), [['가짜 요금제 LTE 100GB+', 'PD00000001'], ['데이터업', 'PD00000002']]);
  assert.throws(() => extractOfficial('wooriwon', '{"missing":true}', ''), /없는 번호/);
});

test('우리WON 공식 수집: 화면과 함께 온 그림을 그대로 보관, 브라우저는 한 번만 열고 닫음, 같은 내용이면 바뀜 아님', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'woori-'));
  const img = { body: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]), type: 'image/jpeg' };
  const u = `${wooriPage(ID)}#img-1-abc`;
  let opened = 0; let closed = 0;
  const renderOpen = async () => { opened++; return { detail: async () => ({ body: body([u]), type: 'application/json', images: new Map([[u, img]]) }), close: async () => { closed++; } }; };
  const records = [ID, 'EVT0099003'].map((extId) => ({ slug: 'wooriwon', extId, startDate: '2027-01-01', endDate: '2027-01-31' }));
  const r = await runOfficial({ archiveDir: arc, records, gapMs: 0, imageGapMs: 0, fetchImpl: noFetch, renderOpen, now });
  assert.deepEqual([r.ok.length, r.images.saved, r.images.failed, opened, closed], [2, 1, 0, 1, 1]);
  const d = JSON.parse(readFileSync(join(arc, 'official', 'wooriwon', `${ID}.json`), 'utf8'));
  assert.ok(d.editions[d.latest].images[0].file);
  const r2 = await runOfficial({ archiveDir: arc, records, gapMs: 0, imageGapMs: 0, fetchImpl: noFetch, renderOpen, now: () => new Date('2027-01-03T00:00:00Z') });
  assert.deepEqual([r2.ok.length, r2.changed.length, r2.images.saved], [2, 0, 0]);
});

test('우리WON 점검 중: 고장으로 세지 않고 지난 기록·목록을 그대로 둠, 앱 행사 탭에 경고를 띄우지 않음', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'woori-'));
  const maint = async () => { throw new FetchError('maintenance', '점검 중'); };
  let tried = 0;
  const records = [ID, 'EVT0099003'].map((extId) => ({ slug: 'wooriwon', extId, startDate: '2027-01-01', endDate: '2027-01-31' }));
  const r = await runOfficial({ archiveDir: arc, records, gapMs: 0, imageGapMs: 0, retryGapMs: 0, fetchImpl: noFetch, renderOpen: async () => ({ detail: () => { tried++; return maint(); }, close: async () => {} }), now });
  assert.deepEqual([r.maintenance.length, r.fetchFail.length, tried], [2, 0, 1]);
  assert.deepEqual(JSON.parse(readFileSync(join(arc, 'state', 'official.json'), 'utf8')).ids, {});
  assert.match(officialSummaryText(r), /점검 중/);

  const run = (woori) => runDiscover({ archiveDir: arc, records: [], today: '2027-01-02', fetchImpl: async () => { throw new Error('x'); }, now, gapMs: 0, renderImpl: { ktmmobile: async () => [], wooriwon: woori } });
  assert.equal((await run(async () => LIST)).items.filter((e) => e.slug === 'wooriwon').length, 1);
  const d = await run(maint);
  assert.equal(d.items.filter((e) => e.slug === 'wooriwon').length, 1);
  assert.match(discoverSummaryText(d), /우리WON모바일 점검 중/);
  const w = buildHealth({ sitemap: '행사 3건', picked: 0, failed: [], discover: { sources: d.sources.filter((s) => s.slug === 'wooriwon') } }).warnings;
  assert.deepEqual(w.map((x) => [x.level, healthPlace(x)]), [['info', 'log']]);
  // 점검이 아닌 진짜 실패는 그대로 경고
  const f = await run(async () => { throw new FetchError('timeout', '시간 초과'); });
  assert.equal(f.sources.find((s) => s.slug === 'wooriwon').ok, false);
});

test('우리WON이 열리지 않을 때(01-02 GitHub 수집): 첫 건에서 그만두고 지난 기록 그대로, 처음 보는 끝난 행사는 확인 안 함, 경고는 기록에만', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'woori-'));
  let tried = 0;
  const records = [...['EVT0099001', 'EVT0099002'].map((extId) => ({ slug: 'wooriwon', extId, startDate: '2027-01-01', endDate: '2027-01-31' })), { slug: 'wooriwon', extId: 'EVT0090000', startDate: '2026-11-01', endDate: '2026-11-30' }];
  const r = await runOfficial({ archiveDir: arc, records, gapMs: 0, imageGapMs: 0, retryGapMs: 0, fetchImpl: noFetch, renderOpen: async () => ({ detail: async () => { tried++; throw new FetchError('timeout', '시간 초과(45초)'); }, close: async () => {} }), now });
  assert.deepEqual([r.picked, r.unreachable.length, r.fetchFail.length, tried], [2, 2, 0, 1]);
  assert.match(officialSummaryText(r), /열리지 않아 건너뜀/);
  const w = buildHealth({ sitemap: '행사 3건', picked: 0, failed: [], discover: { sources: [{ slug: 'wooriwon', carrier: '우리WON모바일', ok: false, error: '시간 초과(45초)' }, { slug: 'umobile', carrier: '유모바일', ok: false, error: '시간 초과(30초)' }] } }).warnings;
  assert.deepEqual(w.map(healthPlace), ['log', 'events']);
});
