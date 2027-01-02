import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPcData } from '../collector/pc-data.mjs';
import { wooriPage } from '../collector/wooriwon.mjs';
import { runDiscover, discoverSummaryText } from '../collector/discover.mjs';
import { runOfficial } from '../collector/official.mjs';
import { buildHealth } from '../collector/collect.mjs';
import { healthPlace } from '../js/view.mjs';

const ID = 'EVT0099001';
const U = `${wooriPage(ID)}#img-1-abc`;
const AT = '2027-01-01T23:00:00.000Z';
const ev = { eventId: ID, title: '가짜 행사', description: '가짜 행사를 소개하는 긴 문장입니다', start: '20270101', end: '20270131', bodyImage: null, tabs: [], notices: [], images: [U] };
function pcDir({ at = AT, file = `${ID}/1.jpg`, title = ev.title } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'pc-'));
  mkdirSync(join(d, 'wooriwon', ID), { recursive: true });
  writeFileSync(join(d, 'wooriwon', ID, '1.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]));
  writeFileSync(join(d, 'secret.jpg'), 'x');
  writeFileSync(join(d, 'wooriwon', 'index.json'), JSON.stringify({ version: 1, slug: 'wooriwon', at, list: { data: { list: [{ eventId: ID, title, eventStrtDt: '20270101', eventEndDt: '20270131', prgrsStat: '01' }] } }, details: { [ID]: { at, type: 'application/json', body: JSON.stringify({ ...ev, title }), images: [{ url: U, type: 'image/jpeg', file }] } } }));
  return d;
}
const never = async () => { throw new Error('서버가 직접 열면 안 됨'); };
const clock = (s) => () => new Date(s);
const recs = [ID, 'EVT0090000'].map((extId) => ({ slug: 'wooriwon', extId, startDate: '2027-01-01', endDate: '2027-01-31' }));
const run = (arc, dir, t) => runOfficial({ archiveDir: arc, records: recs, gapMs: 0, imageGapMs: 0, fetchImpl: never, renderOpen: never, now: clock(t), pc: openPcData(dir, { now: clock(t) }) });

test('PC 봇 자료가 있으면 서버는 그 통신사를 열지 않고, 봇이 연 시각으로 적음', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'pcarc-'));
  const r = await run(arc, pcDir(), '2027-01-02T02:00:00Z');
  assert.deepEqual([r.picked, r.ok, r.images.saved, r.fetchFail.length], [1, [`wooriwon/${ID}`], 1, 0], '봇이 안 가져온 번호는 건드리지 않음');
  const d = JSON.parse(readFileSync(join(arc, 'official', 'wooriwon', `${ID}.json`), 'utf8'));
  assert.equal(d.editions[d.latest].readAt, AT);
  assert.equal((await run(arc, pcDir(), '2027-01-02T05:00:00Z')).picked, 0, '같은 자료는 다시 안 봄');
  const r3 = await run(arc, pcDir({ at: '2027-01-02T04:00:00.000Z', title: '바뀐 행사' }), '2027-01-02T05:00:00Z');
  assert.deepEqual([r3.picked, r3.changed.length], [1, 1], '봇이 새로 가져왔으면 20시간을 기다리지 않음');
});

test('PC 봇 목록: 행사 찾기에 쓰고, 사흘 넘게 안 들어오면 지난 목록을 두고 앱에 알림', async () => {
  const arc = mkdtempSync(join(tmpdir(), 'pcarc-'));
  const go = (t) => runDiscover({ archiveDir: arc, records: [], today: t.slice(0, 10), fetchImpl: async () => { throw new Error('x'); }, now: clock(t), gapMs: 0, renderImpl: { ktmmobile: async () => [], wooriwon: never }, pc: openPcData(dir, { now: clock(t) }) });
  const dir = pcDir();
  const a = await go('2027-01-02T02:00:00Z');
  const s = a.sources.find((x) => x.slug === 'wooriwon');
  assert.deepEqual([s.ok, s.at, a.items.filter((e) => e.slug === 'wooriwon').length], [true, AT, 1]);
  assert.match(discoverSummaryText(a), /PC 봇 자료/);
  const b = await go('2027-01-06T02:00:00Z');
  const s2 = b.sources.find((x) => x.slug === 'wooriwon');
  assert.match(s2.error, /4일째/);
  assert.equal(b.items.filter((e) => e.slug === 'wooriwon').length, 1);
  assert.deepEqual(buildHealth({ sitemap: '행사 3건', picked: 0, failed: [], discover: { sources: [s2] } }).warnings.map(healthPlace), ['events']);
});

test('PC 봇 자료: 폴더가 없거나 깨졌으면 없는 것으로, 폴더 밖 파일은 읽지 않음', () => {
  assert.deepEqual([openPcData(null).slugs, openPcData(join(tmpdir(), '없는폴더-pc')).slugs], [[], []]);
  const d = pcDir(); mkdirSync(join(d, 'umobile')); writeFileSync(join(d, 'umobile', 'index.json'), '{깨짐');
  assert.deepEqual(openPcData(d).slugs, ['wooriwon']);
  assert.equal(openPcData(pcDir({ file: '../secret.jpg' })).detail('wooriwon', ID).images.size, 0);
});
