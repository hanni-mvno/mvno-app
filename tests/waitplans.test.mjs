import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { discountUntil, readWait, waitError, WAIT_API, WAIT_KEY_PAGE } from '../lib/waitplans.mjs';

const P = (o) => ({ id: 1, brand: 'A', name: 'a', net: 'KT', gb: 7, call: '100분', fee: 10, months: 7, hold: 7, after: 20000, monthly: 10, places: [], ...o });

test('0원대 요금제: 할인이 끝나는 달', () => {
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
