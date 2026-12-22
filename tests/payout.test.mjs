import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePayout } from '../lib/interpret/payout.mjs';

test("지급 시기: 날짜를 적은 목록 — '(27년 4월)' 두 자리 연도+년(12-22 KT M 피날레 바로유심)", () => {
  const p = parsePayout('10,000원 (27년 4월) 10,000원 (27년 7월)');
  assert.equal(p.anchor, 'explicit_list');
  assert.deepEqual(p.items.map((i) => [i.amountWon, i.month]), [[10000, '2027-04'], [10000, '2027-07']]);
  assert.deepEqual(p.warnings, []);
  // 기존 형식도 그대로
  assert.deepEqual(parsePayout('10,000원 (2027-03 중순)').items.map((i) => [i.month, i.part]), [['2027-03', 'mid']]);
  assert.deepEqual(parsePayout('10,000원 (27.3월 중순)').items.map((i) => i.month), ['2027-03']);
  assert.deepEqual(parsePayout('10,000원 (2027년 3월 하순)').items.map((i) => [i.month, i.part]), [['2027-03', 'late']]);
});

test("지급 시기: '(26년 11월 23일) 30,000원 (12월 23일) …' 연도 생략은 앞 줄 연도·해 넘김(12-22 헬로 8791)", () => {
  const p = parsePayout('30,000원 (26년 11월 23일) 30,000원 (12월 23일) 30,000원 (27년 1월 23일) 30,000원 (27년 2월 23일)');
  assert.deepEqual(p.items.map((i) => [i.month, i.day]), [['2026-11', 23], ['2026-12', 23], ['2027-01', 23], ['2027-02', 23]]);
  assert.deepEqual(p.warnings, []);
  const q = parsePayout('30,000원 (12월 23일) 30,000원 (1월 23일)');
  assert.equal(q.items.length, 0, '처음부터 연도가 없으면 지어내지 않음');
});
