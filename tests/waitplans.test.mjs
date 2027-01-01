import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHubPlan, filterWait, discountUntil } from '../lib/waitplans.mjs';

const hub = (o) => ({ productId: 1, networkOperator: 'LGU', networkProtocol: 'LTE', partnerName: '가짜모바일', productName: '가짜 10원 요금제', contractDiscountPeriod: 7, data: 7, dataUnit: 'GB', dataAfter: '1Mbps', dataUnlimited: false, call: null, callUnlimited: true, sms: 100, smsUnlimited: false, isHubOnly: true, baseMonthlyFee: 22000, monthlyPaymentFee: 10, ...o });

test('대기 요금제: 허브 1건 → 앱 모양(망 이름, 데이터+속도, 통화 무제한, 링크)', () => {
  const p = normalizeHubPlan(hub({}));
  assert.deepEqual(p, { id: 1, brand: '가짜모바일', net: 'LG U+', gen: 'LTE', name: '가짜 10원 요금제', fee: 10, months: 7, after: 22000, data: '7GB+1Mbps', call: '무제한', sms: '100건', hubOnly: true, url: 'https://www.mvnohub.kr/product/products/1.do' });
  assert.equal(normalizeHubPlan(hub({ dataAfter: '0Mbps' })).data, '7GB');
  assert.equal(normalizeHubPlan(hub({ dataUnlimited: true })).data, '무제한+1Mbps');
  assert.equal(normalizeHubPlan({}), null);
});

test('대기 요금제: 망·할인 개월 고르기, 정렬(할인 길게/할인 뒤 싸게/청구 싸게), 끝나는 달', () => {
  const items = [
    { id: 1, brand: 'A', name: 'a', net: 'KT', fee: 10, months: 7, after: 20000 },
    { id: 2, brand: 'B', name: 'b', net: 'SKT', fee: 100, months: 12, after: 9900 },
    { id: 3, brand: 'C', name: 'c', net: 'KT', fee: 0, months: 6, after: 15000 },
  ];
  assert.deepEqual(filterWait(items, {}).map((x) => x.id), [2, 1, 3]);
  assert.deepEqual(filterWait(items, { sort: 'after' }).map((x) => x.id), [2, 3, 1]);
  assert.deepEqual(filterWait(items, { sort: 'fee' }).map((x) => x.id), [3, 1, 2]);
  assert.deepEqual(filterWait(items, { net: 'KT', minMonths: 7 }).map((x) => x.id), [1]);
  assert.deepEqual(filterWait(items, { q: 'B' }).map((x) => x.id), [2]);
  assert.equal(discountUntil('2026-12-05', 7), '2027-06');
  assert.equal(discountUntil('2026-12-05', null), null);
});

test('대기 요금제: 같은 브랜드·같은 망만 막음(헬로 LG망↔LG헬로모바일, 티플러스↔KCT(티플러스), 3사 직접 가입은 안 막음)', async () => {
  const { blockedFor, lineNet } = await import('../lib/waitplans.mjs');
  assert.equal(blockedFor({ brand: 'LG헬로모바일', net: 'LG U+' }, { carrier: '헬로모바일', network: 'U+ 알뜰폰' }), true);
  assert.equal(blockedFor({ brand: 'LG헬로모바일', net: 'LG U+' }, { carrier: '헬로모바일', network: 'KT 알뜰폰' }), false);
  assert.equal(blockedFor({ brand: 'KCT (티플러스)', net: 'KT' }, { carrier: '티플러스', network: 'KT 알뜰폰' }), true);
  assert.equal(blockedFor({ brand: '이지모바일', net: 'LG U+' }, { carrier: '유모바일', network: 'U+ 알뜰폰' }), false);
  assert.equal(blockedFor({ brand: '아이즈모바일', net: 'SKT' }, { carrier: '아이즈모바일', network: 'SKT' }), false);
  assert.equal(lineNet('KT 알뜰폰'), 'KT');
});
