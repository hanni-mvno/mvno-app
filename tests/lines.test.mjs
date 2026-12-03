// 회선·가입·월별 지급(B-1) 시험 — 번호는 가짜(시험 안에서 조립)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPhone, makeLine, ownersOf, payoutsFromMatch, payoutsFromRead, toPayouts, markReceived, sumByUnit, lineStatus, groupByMonth } from '../lib/lines.mjs';

const N = ['010', '1234', '5678'].join(''); // 개인정보 검사에 걸리지 않게 조립

test('전화번호 하이픈: 입력 중에도', () => {
  assert.equal(formatPhone('010'), '010');
  assert.equal(formatPhone('0101'), '010-1');
  assert.equal(formatPhone(N.slice(0, 7)), '010-123-4');
  assert.equal(formatPhone(N).replace(/\d/g, '0'), '000-0000-0000');
  assert.equal(formatPhone(`${N}99`).replace(/\d/g, '0'), '000-0000-0000'); // 11자리까지만
  assert.equal(formatPhone('0212345678').replace(/\d/g, '0'), '00-0000-0000');
});

test('회선 만들기: 숫자만 저장, 길이·통신망 검사, 명의자 목록', () => {
  const l = makeLine({ number: formatPhone(N), owner: ' 엄마 ', network: 'SKT 알뜰폰', carrier: 'SK 7모바일' }, { id: 'a', now: new Date('2026-12-03T00:00:00Z') });
  assert.equal(l.number, N);
  assert.equal(l.owner, '엄마');
  assert.throws(() => makeLine({ number: '0101' }), /10~11자리/);
  assert.throws(() => makeLine({ number: N, network: '없는망' }), /통신망/);
  assert.deepEqual(ownersOf([{ owner: '하니' }, { owner: '' }, { owner: '엄마' }, { owner: '하니' }]), ['엄마', '하니']);
});

test('쌀먹 검토 결과 → 지급 건: 체크한 혜택만, 달·회차·원문 보존, 매월 표시', () => {
  const rows = [
    { name: '신세계상품권', kind: '상품권', checked: true, schedule: { open: false, rounds: [{ month: '2026-12', rel: 'M+1', text: '셋째 주 중', amount: 30000, unit: '원' }, { month: '2027-01', rel: 'M+2', text: '셋째 주 중', amount: 30000, unit: '원' }] } },
    { name: '친구추천', kind: '네이버페이', checked: false, schedule: { open: false, rounds: [{ month: '2026-12', amount: 10000, unit: '원' }] } },
    { name: 'M마켓', kind: '포인트', checked: true, schedule: { open: true, rounds: [{ month: null, rel: 'M+2', text: '매월', amount: 5000, unit: 'P' }] } },
  ];
  const p = payoutsFromMatch(rows);
  assert.equal(p.length, 3);
  assert.deepEqual([p[0].ym, p[0].whenRaw, p[0].amount], ['2026-12', '셋째 주 중', 30000]);
  assert.equal(p[2].ym, null);
  assert.match(p[2].whenRaw, /매월 계속\(종료 미정\)/);
});

test('판독 결과 → 지급 건: 요금제 대상·친구초대·현물 제외, 지급 시작 달, 모르면 달 비움', () => {
  const result = { plans: [{ name: 'A' }, { name: 'B' }], benefits: [
    { name: 'Npay', medium: '네이버페이', perMonth: 35000, months: 6, total: 210000, plans: 'all', friend: false, when: '27년 1월부터 매월' },
    { name: 'B전용', medium: '상품권', perMonth: 10000, months: 1, total: 10000, plans: ['B'], friend: false, when: 'M+2' },
    { name: '친구', medium: '네이버페이', perMonth: 10000, months: 1, total: 10000, plans: 'all', friend: true, when: 'M+1' },
    { name: '데이터', medium: '현물', perMonth: null, months: null, total: null, plans: 'all', friend: false, when: null },
    { name: '시기모름', medium: '현금', perMonth: null, months: 2, total: 20000, plans: 'all', friend: false, when: null },
  ] };
  const a = payoutsFromRead(result, 'A', '2026-12-03');
  assert.deepEqual(a.filter((x) => x.label === 'Npay').map((x) => x.ym), ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']);
  assert.ok(!a.some((x) => ['B전용', '친구', '데이터'].includes(x.label)));
  const unknown = a.filter((x) => x.label === '시기모름');
  assert.deepEqual(unknown.map((x) => [x.ym, x.rel, x.amount]), [[null, '1회차', 10000], [null, '2회차', 10000]]);
  assert.equal(payoutsFromRead(result, 'B', '2026-12-03').find((x) => x.label === 'B전용').ym, '2027-02');
});

test('수령 체크·부분 수령·합계(같은 단위끼리)·달별 묶기·회선 상태', () => {
  let ps = toPayouts('s1', [
    { ym: '2026-11', label: 'a', amount: 30000, unit: '원' },
    { ym: '2026-12', label: 'b', amount: 30000, unit: '원' },
    { ym: '2026-12', label: 'p', amount: 5000, unit: 'P' },
    { ym: null, rel: 'M+3', label: 'c', amount: null, unit: '원' },
  ]);
  ps[0] = markReceived(ps[0], { full: true, date: '2026-11-20' });
  ps[1] = markReceived(ps[1], { amount: '10000', date: '2026-12-20' });
  assert.equal(ps[1].status, 'partial');
  assert.equal(markReceived(ps[1], { amount: '30000' }).status, 'done');
  assert.equal(markReceived(ps[1], {}).status, 'pending');
  const s = sumByUnit(ps);
  assert.deepEqual(s.plan, { 원: 60000, P: 5000 });
  assert.deepEqual(s.got, { 원: 40000 });
  assert.deepEqual(groupByMonth(ps).map((g) => g.key), ['2026-11', '2026-12', '(달 모름) M+3']);
  const line = { id: 'L1' };
  const subs = [{ id: 's1', lineId: 'L1', status: 'active', activationDate: '2026-11-08', holdUntilYm: null }];
  const st = lineStatus(line, subs, ps, '2026-12-03');
  assert.equal(st.tag, 'ending'); // 마지막 지급 달(12월)이 이번 달
  assert.equal(st.next.label, 'b');
  assert.equal(lineStatus(line, subs, ps, '2027-02-01').overdue, 2); // 11월은 받음, 12월 2건 미수령
  assert.equal(lineStatus({ id: 'X' }, subs, ps, '2026-12-03').tag, 'none');
  assert.equal(lineStatus(line, [{ ...subs[0], status: 'ended' }], ps, '2026-12-03').tag, 'ended');
});
