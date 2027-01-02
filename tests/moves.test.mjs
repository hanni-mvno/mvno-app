import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gbOf, kbpsOf, callOf, carrierOf, eventMove, planMove, filterMoves, sortMoves, moveCheck, carrierCounts, cleanFilter, dealOf, groupEvents, NO_FILTER } from '../lib/moves.mjs';

const W = (o) => planMove({ id: 1, brand: '티플러스', name: 'a', net: 'LG U+', gen: 'LTE', data: '7GB+1Mbps', gb: 7, call: '100분', fee: 10, months: 7, after: 20000, monthly: 10, places: [], ...o });
const E = (o) => eventMove({ slug: 'hellomobile', carrier: '헬로모바일', title: '행사', start: '2027-01-01', plans: [{ name: '쿠폰팩 유심 7GB', fee: 9000, gain: 16000, months: 7 }, { name: '[혜택형] 유심 100GB', fee: 30000, gain: 5000, months: 7 }], ...o });
const names = (r) => r.rows.map((x) => x.m.title);

test('요금제 이름·데이터 글자에서 용량·소진 속도·통화량 읽기', () => {
  assert.deepEqual(['11GB + 매일 2GB+3Mbps', 'DATA 걱정없는 유심 일5GB', '번개유심 (3GB+/200분)', '500MB/50분', '15GB~20GB', '5G 스페셜', '5G 유심 통화 맘편히 9GB', '없음'].map(gbOf), [71, 150, 3, 0.5, 15, null, 9, null]);
  assert.deepEqual(['7GB+1Mbps', '1GB+400Kbps', '7GB+'].map(kbpsOf), [1000, 400, null]);
  assert.deepEqual(['무제한', '100분', 'LTE (7GB+/통화기본)', '모두다 맘껏 11GB+', '5G유심 15GB 300분', '쿠폰팩 유심 10GB', null].map(callOf), [Infinity, 100, Infinity, Infinity, 300, null, null]);
});

test('통신사 이름은 곳마다 달라도 하나로, 집중 관리 다섯 곳이 앞', () => {
  assert.deepEqual(['KT엠모바일', 'KT M모바일', 'LG헬로모바일', 'U+유모바일', '모빙(mobing)', 'WELL', '웰(Well)', '스카이라이프모바일', '우리WON모바일', 'SK 7모바일', 'A 모바일'].map(carrierOf), ['KT M모바일', 'KT M모바일', '헬로모바일', '유모바일', '모빙', '웰(WELL)', '웰(WELL)', 'KT스카이라이프', '우리WON모바일', 'SK 7모바일', '에이모바일']);
  assert.deepEqual(carrierCounts([W(), W(), W({ brand: 'LG헬로모바일' }), E()]).map((c) => [c.name, c.count, c.main]), [['헬로모바일', 2, true], ['티플러스', 2, false]]);
});

test('거르기: 행사는 조건에 맞는 요금제 중 가장 이득인 것으로 보여 줌', () => {
  const pick = (f) => filterMoves([E()], f).rows.map((r) => r.pick.name);
  assert.deepEqual(pick({}), ['쿠폰팩 유심 7GB']);
  assert.deepEqual(pick({ gb: 71 }), ['[혜택형] 유심 100GB']);
  assert.deepEqual(pick({ gb: 71, min: 10000 }), [], '100GB 요금제는 월 5천원이라 안 맞음');
});

test('거르기: 종류·통신사·월 이득·데이터·속도·통화·기간·망·새것·검색, 모르는 값 때문에 빠진 개수', () => {
  const list = [E(), W({ name: '0원', data: '7GB' }), W({ name: '이득', brand: '모나', fee: 1650, monthly: -3350, months: 12, data: '11GB + 매일 2GB+3Mbps', call: '무제한', net: 'KT', isNew: true }), W({ name: '평생', fee: 900, monthly: 900, months: null, data: '1GB' }), E({ title: '용량 모름', plans: [{ name: '5G 스페셜', fee: 1, gain: 20000, months: 7 }] })];
  const go = (f) => names(filterMoves(list, f));
  assert.deepEqual(go({ kind: 'event' }), ['행사', '용량 모름']);
  assert.deepEqual(go({ kind: 'zero' }), ['0원']);
  assert.deepEqual(go({ carriers: ['모나', '헬로모바일'] }), ['행사', '이득', '용량 모름']);
  assert.deepEqual(go({ min: 0 }), ['행사', '이득', '용량 모름']);
  assert.deepEqual(go({ min: 20000 }), ['용량 모름']);
  assert.deepEqual(go({ gb: 71 }), ['행사', '이득']);
  assert.equal(filterMoves(list, { gb: 71 }).unknown, 1);
  assert.deepEqual(go({ kbps: 3000 }), ['이득']);
  assert.equal(filterMoves(list, { kbps: 3000, kind: 'zero' }).unknown, 0, '속도가 안 적힌 요금제는 모름이 아니라 없음');
  assert.deepEqual(go({ call: Infinity }), ['이득']);
  assert.deepEqual(go({ months: 12 }), ['이득', '평생']);
  assert.deepEqual(go({ net: 'KT' }), ['행사', '이득', '용량 모름'], '망을 모르는 헬로 행사는 빼지 않음');
  assert.deepEqual(go({ fresh: true }), ['이득']);
  assert.deepEqual(go({ q: '스페셜' }), ['용량 모름']);
});

test('정렬: 이득·데이터·기간·최신, 평생 요금은 가장 긴 것으로', () => {
  const { rows } = filterMoves([W({ name: 'a', months: null }), W({ name: 'b', months: null, data: '100GB' }), E(), W({ name: 'c', monthly: -3000 })], {});
  const by = (k) => sortMoves(rows, k).map((r) => r.m.title);
  assert.deepEqual(by('gain'), ['행사', 'c', 'b', 'a']);
  assert.deepEqual(by('gb').slice(0, 1), ['b']);
  assert.deepEqual(by('months').slice(0, 2), ['a', 'b']);
  assert.equal(by('date')[0], '행사');
});

test('내 회선: 같은 통신사·같은 망이면 빠지고 개수를 알림, 망을 모르는 행사는 확인 표시', () => {
  const line = { carrier: '티플러스', network: 'U+ 알뜰폰' };
  const r = filterMoves([W(), W({ net: 'KT', name: 'kt' }), E()], {}, line);
  assert.deepEqual([names(r), r.blocked], [['kt', '행사'], 1]);
  assert.equal(moveCheck(E(), { carrier: '헬로모바일', network: 'U+ 알뜰폰' }), 'check');
  assert.equal(moveCheck(eventMove({ slug: 'umobile', carrier: '유모바일' }), { carrier: '유모바일', network: 'U+ 알뜰폰' }), 'no');
  assert.equal(moveCheck(W(), null), 'ok');
});

test('저장한 거르기: 모르는 칸·틀린 값은 버리고 검색어는 남기지 않음', () => {
  assert.deepEqual(cleanFilter({ min: 10000, gb: '7', x: 1, q: '가', carriers: ['모나', 3] }), { ...NO_FILTER, min: 10000, carriers: ['모나'] });
  assert.deepEqual(cleanFilter(null), NO_FILTER);
});

test('회선에 넣을 행사를 고를 때: 금액을 모르는 행사도 보임(요금제 줄 없이)', () => {
  const m = { ...E({ title: '판독 전', plans: [] }), always: true };
  assert.deepEqual(filterMoves([m], {}).rows.map((r) => r.pick), [null]);
  assert.equal(sortMoves(filterMoves([m, E()], {}).rows, 'date').length, 2);
});

test('행사 가르기: 코드, 코드와 따로 주는 사은품, 코드 없는 글', () => {
  const b = (name, o = {}) => ({ name, medium: '네이버페이', months: 6, counted: true, ...o });
  const self = b('프로모션 코드 [셀프개통] 네이버페이 12만원(2만원*6개월 증정)');
  const friend = b('친구추천 가입 네이버페이 9만원', { friend: true });
  const pack = b('쿠폰팩 매월 택1', { medium: '쿠폰팩', months: 24 });
  assert.deepEqual(dealOf([self, friend, pack]), { code: '셀프개통', bonus: '', own: false });
  assert.deepEqual(dealOf([self, b('현대홈쇼핑 요금제 추가 네이버페이 5만원 (일시 증정)', { months: 1 })]), { code: '셀프개통', bonus: '현대홈쇼핑 요금제 추가 네이버페이 5만원', own: true });
  assert.deepEqual(dealOf([b('이벤트코드 [롱타임] M마켓 포인트'), b('요금제 혜택: PAY쿠폰 5000P', { medium: '쿠폰' })]), { code: '롱타임', bonus: '', own: false });
  assert.deepEqual(dealOf([b('N페이 20,000원 X 12개월')]), { code: '', bonus: '', own: true });
  assert.deepEqual(dealOf([friend, b('결합 데이터 추가', { counted: false })]), { code: '', bonus: '', own: false });
});

const post = (id, title, plans, o = {}) => E({ id, title, end: '2027-01-04', start: '2026-12-11', plans: plans.map(([name, gain, deal, npay = true]) => ({ name, fee: 1000, gain, months: 7, npay, deal })), ...o });
const SELF = { code: '셀프개통', bonus: '' }; const HMALL = { code: '셀프개통', bonus: '현대홈쇼핑 추가 5만원' }; const PLAIN = { code: '', bonus: '', own: false };
const POSTS = () => [
  post('586', '매월 4만원 혜택', [['현대 7GB', 17215, HMALL], ['쿠폰팩 7GB', 16114, SELF], ['5G 15GB', 13239, SELF], ['DATA 7GB', 14239, SELF]]),
  post('8231', '현대홈쇼핑 추가 5만원', [['현대 1GB', 15256, { ...HMALL, code: '' }], ['현대 7GB', 17215, HMALL]]),
  post('6691', '올리브영부터 쿠폰', [['쿠폰팩 7GB', 16114, SELF]]),
  post('8515', '교보문고 sam', [['교보문고 7GB', 12939, SELF], ['교보문고 1GB', 4117, PLAIN]]),
  post('4631', '천원대 초저가', [['슬림 500MB', -178, PLAIN]]),
];

test('묶기: 통신사·코드·추가 사은품·기간이 같으면 한 행사, 대표 글은 요금제가 가장 많이 든 글(같으면 덜 섞인 글)', () => {
  const g = groupEvents(POSTS());
  assert.deepEqual(g.map((x) => [x.code, x.title, x.posts.length, x.plans.length]), [['셀프개통', '현대홈쇼핑 추가 5만원', 2, 2], ['셀프개통', '매월 4만원 혜택', 3, 4], ['', '천원대 초저가', 2, 2]]);
  assert.equal(g[2].plain, true);
  // 기간이 다르면 다른 회차, 코드 없는 글은 글마다
  assert.equal(groupEvents([post('1', 'a', [['x', 1, SELF]]), post('1', 'b', [['x', 1, SELF]], { start: '2027-01-05' })]).length, 2);
  assert.equal(groupEvents([post('1', 'a', [['x', 1, { code: '', bonus: '', own: true }]]), post('2', 'b', [['x', 1, { code: '', bonus: '', own: true }]])]).length, 2);
});

test('묶은 행사 거르기: 검색은 그 말이 든 글의 요금제로, 네이버페이는 요금제마다', () => {
  const g = groupEvents(POSTS());
  const pick = (f) => filterMoves(g, f).rows.map((r) => [r.pick.name, r.pick.post.id]);
  assert.deepEqual(pick({ q: '교보' }), [['교보문고 7GB', '8515'], ['교보문고 1GB', '8515']]);
  assert.deepEqual(pick({ min: 10000 }), [['현대 7GB', '8231'], ['쿠폰팩 7GB', '586']]);
  const mix = groupEvents([post('1', '포인트', [['가', 9000, SELF, false]]), post('2', '네이버', [['나', 5000, SELF, true]])]);
  assert.deepEqual(filterMoves(mix, { npay: true }).rows.map((r) => r.pick.name), ['나']);
});
