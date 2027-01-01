import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { filterWait, discountUntil, readWait, waitError, WAIT_API, WAIT_KEY_PAGE } from '../lib/waitplans.mjs';

const P = (o) => ({ id: 1, brand: 'A', name: 'a', net: 'KT', gb: 7, call: '100분', fee: 10, months: 7, hold: 7, after: 20000, monthly: 10, places: [], ...o });
const ids = (l) => l.map((x) => x.id);

test('대기 요금제: 고르기(0원·이득·새로/바뀜·망·기간·데이터·통화·이름)와 정렬, 평생 요금은 가장 긴 것으로', () => {
  const items = [P({ id: 1 }), P({ id: 2, brand: 'B', net: 'SKT', fee: 1650, monthly: -3350, months: 12, after: 9900, gb: 11, call: '무제한' }), P({ id: 3, name: 'Cc', fee: 900, monthly: 900, months: null, after: null, gb: 1, isNew: true }), P({ id: 4, fee: 110, monthly: 110, months: 6, after: 15000, changes: ['x'] })];
  assert.deepEqual(ids(filterWait(items, {})), [2, 1, 4, 3]);
  assert.deepEqual(ids(filterWait(items, { sort: 'months' })), [3, 2, 1, 4]);
  assert.deepEqual(ids(filterWait(items, { sort: 'after' })), [3, 2, 4, 1]);
  assert.deepEqual(ids(filterWait(items, { show: 'zero' })), [1, 4]);
  assert.deepEqual(ids(filterWait(items, { show: 'gain' })), [2]);
  assert.deepEqual(ids(filterWait(items, { show: 'new' })), [4, 3]);
  assert.deepEqual(ids(filterWait(items, { net: 'KT', minMonths: 7 })), [1, 3]);
  assert.deepEqual(ids(filterWait(items, { minGb: 10, freeCall: true })), [2]);
  assert.deepEqual(ids(filterWait(items, { q: 'cC' })), [3]);
  assert.equal(discountUntil('2026-12-05', 7), '2027-06');
  assert.equal(discountUntil('2026-12-05', null), null);
});

test('대기 요금제: 받은 목록 확인(모양이 다르면 버림, https 아닌 링크는 뺌), 실패 안내', () => {
  assert.equal(readWait(null), null);
  assert.equal(readWait({ version: 1, items: [] }), null);
  const r = readWait({ version: 2, items: [P({ places: [{ site: '가', url: 'javascript:alert(1)' }, { site: '나', url: 'https://x/' }] }), { name: 3 }] });
  assert.deepEqual([r.items.length, r.items[0].places.length], [1, 1]);
  assert.match(waitError(401), /기간이 끝났/);
  assert.match(waitError(404), /mvno-archive/);
  assert.match(waitError(0), /인터넷/);
  assert.match(WAIT_KEY_PAGE, /contents=read/);
});

test('대기 요금제: 목록은 공개 저장소에 두지 않고, 열쇠·목록은 백업에 안 들어감, 화면 보안 설정이 GitHub 주소를 허용', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.equal(existsSync(new URL('../data/waitplans.json', import.meta.url)), false);
  assert.doesNotMatch(read('js/app.js').match(/function backupJson\(\)[\s\S]*?\n}/)[0], /wait/i);
  assert.ok(read('index.html').match(/connect-src([^;]*)/)[1].includes(new URL(WAIT_API).origin));
});

test('대기 요금제: 같은 브랜드·같은 망만 막음(헬로 LG망↔LG헬로모바일, 티플러스↔KCT(티플러스), 3사 직접 가입은 안 막음)', async () => {
  const { blockedFor, lineNet } = await import('../lib/waitplans.mjs');
  assert.equal(blockedFor({ brand: 'LG헬로모바일', net: 'LG U+' }, { carrier: '헬로모바일', network: 'U+ 알뜰폰' }), true);
  assert.equal(blockedFor({ brand: 'LG헬로모바일', net: 'LG U+' }, { carrier: '헬로모바일', network: 'KT 알뜰폰' }), false);
  assert.equal(blockedFor({ brand: 'KCT (티플러스)', net: 'KT' }, { carrier: '티플러스', network: 'KT 알뜰폰' }), true);
  assert.equal(blockedFor({ brand: '이지모바일', net: 'LG U+' }, { carrier: '유모바일', network: 'U+ 알뜰폰' }), false);
  assert.equal(blockedFor({ brand: '아이즈모바일', net: 'SKT' }, { carrier: '아이즈모바일', network: 'SKT' }), false);
  assert.equal(blockedFor({ brand: 'A 모바일', net: 'KT' }, { carrier: '에이모바일', network: 'KT 알뜰폰' }), true);
  assert.equal(blockedFor({ brand: 'KT엠모바일', net: 'KT' }, { carrier: 'KT M모바일', network: 'KT 알뜰폰' }), true);
  assert.equal(lineNet('KT 알뜰폰'), 'KT');
});
