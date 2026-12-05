// 새 행사 찾기(F-2) 시험 — 가짜 목록(실제 목록과 같은 모양)으로 읽기·쌀먹 대조·실패 처리 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHelloList, parseUplusList, parseSk7List, pickNotInSsalmuk, runDiscover } from '../collector/discover.mjs';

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

const res = (body, type) => new Response(body, { status: 200, headers: { 'content-type': type } });
test('runDiscover: 쌀먹에 없는 진행 중 행사만, 한쪽 실패해도 다른 쪽은 계속, 실패 때 지난 목록 유지', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'disc-'));
  const now = () => new Date('2026-12-03T10:00:00Z');
  const recs = [{ slug: 'umobile', extId: '12713', startDate: '2026-12-01', endDate: '2026-12-08' }];
  const ok = async (url) => (url.includes('lghellovision') ? res(HELLO, 'application/json') : url.includes('sk7mobile') ? res(SK7, 'text/html') : res(UPLUS, 'text/html; charset=utf-8'));
  const a = await runDiscover({ archiveDir: dir, records: recs, today: '2026-12-03', fetchImpl: ok, now, gapMs: 0 });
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

test('목록이 0건이면 경고(사이트 개편 의심)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'disc0-'));
  const empty = async (url) => (url.includes('lghellovision') ? res('{"list":[]}', 'application/json') : url.includes('sk7mobile') ? res(SK7, 'text/html') : res(UPLUS, 'text/html'));
  const a = await runDiscover({ archiveDir: dir, records: [], today: '2026-12-03', fetchImpl: empty, now: () => new Date('2026-12-03T10:00:00Z'), gapMs: 0 });
  assert.match(a.sources.find((s) => s.slug === 'hellomobile').warn, /0건/);
  assert.equal(a.sources.find((s) => s.slug === 'sk7mobile').warn, undefined);
});
