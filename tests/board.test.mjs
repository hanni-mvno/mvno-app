import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineBoard, monthSums, monthNow, paysToDo } from '../lib/board.mjs';

const TODAY = '2027-01-02'; const opt = { today: TODAY, threshold: 10000 };
const pay = (id, subId, ym, amount, o = {}) => ({ id, subId, ym, amount, unit: '원', label: '네이버페이', kind: '네이버페이', whenRaw: '매월 20일', received: 0, status: 'pending', ...o });
const lines = [{ id: 'a', number: '1' }, { id: 'b', number: '2' }, { id: 'c', number: '3' }];
const subs = [
  { id: 'sa', lineId: 'a', status: 'active', activationDate: '2026-12-01', carrier: 'X', fee: 10000 },
  { id: 'sb', lineId: 'b', status: 'active', activationDate: '2026-12-01', carrier: 'Y', fee: 10, kept: { months: 3, after: 20000 } },
];
const pays = [pay('p0', 'sa', '2026-12', 30000), pay('p1', 'sa', '2027-01', 30000), pay('p2', 'sa', '2027-02', 25000), pay('p3', 'sa', '2027-01', 5000, { whenRaw: '매월 5일', status: 'done', received: 5000 }), pay('p4', 'sa', '2027-04', 1000)];

test('회선 달력: 받는 달 → 옮길 달 → 빈칸, 0원 요금제는 쉬는 달, 가입 없는 회선은 모두 빈칸', () => {
  const b = lineBoard(lines, subs, pays, { ...opt, months: 4 });
  const of = (id) => b.find((x) => x.line.id === id).cells.map((c) => c.kind + (c.level || ''));
  assert.deepEqual(of('a'), ['earn3', 'earn2', 'move', 'off']);
  assert.deepEqual(of('b'), ['rest', 'rest', 'move', 'off']);
  assert.deepEqual(of('c'), ['off', 'off', 'off', 'off']);
  assert.equal(b[0].line.id, 'b'); // 언제든 옮길 수 있는 회선이 먼저
});

test('이번 달: 받을 돈·받은 돈·요금 뺀 이득', () => {
  const m = monthNow(lines, subs, pays, opt);
  assert.deepEqual([m.plan, m.got, m.count, m.done], [35000, 5000, 2, 1]);
  assert.equal(m.net, 35000 - 10000 - 10);
  assert.equal(m.unknown, 0);
});

test('달별 합계와 챙길 혜택(지난달 확인 안 된 것, 이번 달은 받는 날 순)', () => {
  assert.deepEqual(monthSums(lines, subs, pays, { from: '2026-12', count: 3 }).map((x) => x.plan), [30000, 35000, 25000]);
  const t = paysToDo(lines, subs, [...pays, pay('p9', 'sa', '2027-01', 700, { whenRaw: '매월 3일' })], opt);
  assert.deepEqual(t.late.map((x) => x.p.id), ['p0']);
  assert.deepEqual(t.due.map((x) => x.p.id), ['p9', 'p1']);
});
