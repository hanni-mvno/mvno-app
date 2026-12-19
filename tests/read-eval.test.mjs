// 판독 채점(read-eval) 시험 — 가짜 정답지로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRead, matchPlan, normPlan } from '../lib/interpret/read-eval.mjs';

const gold = {
  plans: [{ name: '5G (15GB+/300분)', fee: 16900 }, { name: '플러스알파 (7GB+/통화기본)', fee: 17500 }, { name: 'LTE (1GB+/통화기본)', fee: 9900 }],
  benefits: [
    { name: 'N페이', medium: '네이버페이', perMonth: 20000, months: 7, total: 140000, plans: ['5G (15GB+/300분)', '플러스알파 (7GB+/통화기본)'], friend: false },
    { name: 'N페이', medium: '네이버페이', perMonth: 10000, months: 7, total: 70000, plans: ['LTE (1GB+/통화기본)'], friend: false },
    { name: '데이터', medium: '현물', perMonth: null, months: 24, total: null, plans: 'all', friend: false },
  ],
};

test('요금제 이름 맞추기: 띄어쓰기·괄호가 달라도, 숫자 단위 묶음이 같아도 같은 요금제', () => {
  assert.equal(normPlan('5G (15GB+/300분)'), '5g15gb300분');
  assert.equal(matchPlan('5G (15GB+/300분)', [{ name: '5G 15GB+ 300분' }]).i, 0);
  assert.equal(matchPlan('LTE (1GB+/통화기본)', [{ name: '25GB+' }, { name: 'LTE 1GB+ 통화기본' }]).i, 1);
  assert.equal(matchPlan('통화 맘껏 10GB', [{ name: '5G 통화 맘껏 30GB' }]), null);
});

test('정답지 그대로면 모두 맞음', () => {
  const r = compareRead(gold, gold);
  assert.equal(r.score.allCorrect, true);
  assert.equal(r.score.rate, 100);
  assert.equal(r.score.extraPlans, 0);
});

test("'최대 14만원'을 모든 요금제에 붙이고 요금 하나를 틀리면 그만큼 틀림", () => {
  const read = {
    plans: [{ name: '5G 15GB+/300분', fee: 16900 }, { name: '플러스알파 7GB+', fee: 17000 }, { name: 'LTE 1GB+ 통화기본', fee: 9900 }, { name: '없는 요금제', fee: 1000 }],
    benefits: [{ name: 'N페이 최대 14만원', medium: '네이버페이', perMonth: 20000, months: 7, total: 140000, plans: 'all', friend: false }],
  };
  const r = compareRead(gold, read);
  assert.equal(r.score.plansFound, '3/3');
  assert.equal(r.score.fee, '2/3');
  assert.equal(r.score.cashTotal, '2/3'); // LTE 7만원을 14만원으로 읽음
  assert.equal(r.plans[2].cashTotal.read, 140000);
  assert.deepEqual(r.extraPlans, ['없는 요금제']);
  assert.equal(r.score.allCorrect, false);
});

test('정답도 총액을 모르는 줄(매월 쿠폰)은 합계 비교에서 빠지고, 판독이 금액을 모르는 줄이 더 많으면 틀림', () => {
  const g = { plans: [{ name: 'A', fee: 1000 }], benefits: [{ name: '쿠폰', medium: '네이버페이', perMonth: 5000, months: null, total: null, plans: 'all', friend: false }, { name: 'M마켓 포인트', medium: '포인트', perMonth: 1000, months: 2, total: 2000, plans: 'all', friend: false }] };
  assert.equal(compareRead(g, g).plans[0].cashTotal.ok, true);
  const worse = { plans: [{ name: 'A', fee: 1000 }], benefits: [{ name: '쿠폰', medium: '네이버페이', perMonth: 5000, months: null, total: null, plans: 'all', friend: false }, { name: 'M마켓 포인트', medium: '포인트', perMonth: null, months: 2, total: null, plans: 'all', friend: false }] };
  assert.equal(compareRead(g, worse).plans[0].cashTotal.ok, false);
});

test('쌀먹 대조표: 요금제 이름이 달라도 맞추고, 요금·사은품 합계 일치 여부 표시', async () => {
  const { crossCheck } = await import('../lib/interpret/read-eval.mjs');
  const record = { summary: { rows: [
    { name: '5G 15GB+ 300분', feeRaw: '16,900', giftTotalRaw: '140,000' },
    { name: 'LTE 1GB+ 통화기본', feeRaw: '9,900', giftTotalRaw: '70,000' },
  ] } };
  const c = crossCheck(record, gold);
  assert.equal(c.total, 2);
  assert.equal(c.agree, 2);
  assert.deepEqual(c.onlyAi, ['플러스알파 (7GB+/통화기본)']);
  const wrong = crossCheck({ summary: { rows: [{ name: 'LTE 1GB+', feeRaw: '9,900', giftTotalRaw: '140,000' }] } }, gold);
  assert.equal(wrong.rows[0].giftOk, false);
  assert.equal(crossCheck(record, null), null);
});

test('이름 표기가 전혀 달라도(홍보 이름) 남은 요금제 중 요금이 같은 게 하나면 같은 요금제로 봄', () => {
  const g = { plans: [{ name: '쿠폰팩 데이터 더주는 유심 7GB', fee: 19800 }, { name: '쿠폰팩 유심 7GB', fee: 18330 }], benefits: [] };
  const r = { plans: [{ name: '7GB+ / 무제한', fee: 18330 }, { name: '17GB+ / 무제한', fee: 19800 }], benefits: [] };
  const c = compareRead(g, r);
  assert.equal(c.score.plansFound, '2/2');
  assert.equal(c.plans[0].read, '17GB+ / 무제한');
  assert.equal(c.plans[0].byFee, true);
  assert.equal(c.extraPlans.length, 0);
});
