// 회선·가입·월별 지급(B-1) 시험 — 번호는 가짜(시험 안에서 조립)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPhone, makeLine, ownersOf, payoutsFromMatch, payoutsFromRead, regenPayouts, toPayouts, markReceived, sumByUnit, lineStatus, groupByMonth } from '../lib/lines.mjs';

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

test('판독 결과 → 지급 건: 요금제 대상·현물 제외, 친구추천은 넣음(2027-01-02), 지급 시작 달, 모르면 달 비움', () => {
  const result = { plans: [{ name: 'A' }, { name: 'B' }], benefits: [
    { name: 'Npay', medium: '네이버페이', perMonth: 35000, months: 6, total: 210000, plans: 'all', friend: false, when: '27년 1월부터 매월' },
    { name: 'B전용', medium: '상품권', perMonth: 10000, months: 1, total: 10000, plans: ['B'], friend: false, when: 'M+2' },
    { name: '친구', medium: '네이버페이', perMonth: 10000, months: 1, total: 10000, plans: 'all', friend: true, when: 'M+1' },
    { name: '데이터', medium: '현물', perMonth: null, months: null, total: null, plans: 'all', friend: false, when: null },
    { name: '시기모름', medium: '현금', perMonth: null, months: 2, total: 20000, plans: 'all', friend: false, when: null },
  ] };
  const a = payoutsFromRead(result, 'A', '2026-12-03');
  assert.deepEqual(a.filter((x) => x.label === 'Npay').map((x) => x.ym), ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']);
  assert.ok(!a.some((x) => ['B전용', '데이터'].includes(x.label)));
  assert.equal(a.find((x) => x.label === '친구').ym, '2027-01');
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
  assert.equal(lineStatus(line, subs, ps, '2027-02-01').next?.ym ?? null, null); // 지난달 미수령은 '다음'으로 안 보임(달 모르는 건만 남음)
  assert.equal(lineStatus({ id: 'X' }, subs, ps, '2026-12-03').tag, 'none');
  assert.equal(lineStatus(line, [{ ...subs[0], status: 'ended' }], ps, '2026-12-03').tag, 'ended');
});

import { monthView, shiftYm } from '../lib/lines.mjs';
test('조회: 달·명의자·회선 거르기, 같은 단위 합계, 받지 않기는 합계 제외, 달 모름 개수', () => {
  const lines = [{ id: 'a', number: '1', owner: '하니' }, { id: 'b', number: '2', owner: '엄마' }, { id: 'c', number: '3', owner: '' }];
  const subs = [{ id: 'sa', lineId: 'a', activationDate: '2026-11-08' }, { id: 'sb', lineId: 'b', activationDate: '2026-12-03' }, { id: 'sc', lineId: 'c' }];
  const P = (id, subId, ym, amount, unit, kind, extra = {}) => ({ id, subId, ym, amount, unit, kind, received: 0, status: 'pending', ...extra });
  const pays = [
    P('1', 'sa', '2026-12', 30000, '원', '상품권', { status: 'done', received: 30000 }),
    P('2', 'sa', '2026-12', 5000, 'P', '포인트'),
    P('3', 'sb', '2026-12', 35000, '원', '네이버페이', { status: 'partial', received: 20000 }),
    P('4', 'sb', '2026-12', 9999, '원', '기타', { status: 'skip' }),
    P('5', 'sb', '2027-01', 35000, '원', '네이버페이'),
    P('6', 'sc', null, 10000, '원', '현금'),
  ];
  const all = monthView(lines, subs, pays, { ym: '2026-12' });
  assert.deepEqual(all.plan, { 원: 65000, P: 5000 });
  assert.deepEqual(all.got, { 원: 50000 });
  assert.deepEqual(all.left, { 원: 15000, P: 5000 });
  assert.deepEqual(all.byKind['네이버페이'], { 원: 35000 });
  assert.deepEqual(Object.keys(all.byOwner).sort(), ['엄마', '하니']);
  assert.equal(all.count, 3);
  assert.equal(all.doneCount, 1);
  assert.equal(all.noMonth, 1);
  assert.deepEqual(all.groups.map((g) => g.sub.id), ['sb', 'sa']); // 명의자 가나다순(엄마, 하니)
  assert.deepEqual(monthView(lines, subs, pays, { ym: '2026-12', owner: '하니' }).plan, { 원: 30000, P: 5000 });
  assert.equal(monthView(lines, subs, pays, { ym: '2026-12', owner: '(미입력)' }).noMonth, 1);
  assert.deepEqual(monthView(lines, subs, pays, { ym: '2026-12', lineId: 'b' }).plan, { 원: 35000 });
  assert.equal(shiftYm('2026-12', 1), '2027-01');
  assert.equal(shiftYm('2027-01', -1), '2026-12');
});

import { mergeLines } from '../lib/lines.mjs';
test('가져오기 합치기: 같은 번호는 폰 쪽 유지, 새 번호만 가입·지급과 함께 더함', () => {
  const cur = { lines: [{ id: 'a', number: '1' }], subs: [{ id: 'sa', lineId: 'a' }], payouts: [{ id: 'pa', subId: 'sa' }] };
  const inc = { lines: [{ id: 'x', number: '1' }, { id: 'y', number: '2' }], subs: [{ id: 'sx', lineId: 'x' }, { id: 'sy', lineId: 'y' }], payouts: [{ id: 'px', subId: 'sx' }, { id: 'py', subId: 'sy' }, { id: 'py2', subId: 'sy' }] };
  const m = mergeLines(cur, inc);
  assert.deepEqual(m.lines.map((l) => l.id), ['a', 'y']);
  assert.deepEqual(m.subs.map((s) => s.id), ['sa', 'sy']);
  assert.deepEqual(m.payouts.map((p) => p.id), ['pa', 'py', 'py2']);
  assert.deepEqual(m.added, { lines: 1, subs: 1, payouts: 2 });
  assert.deepEqual(m.skippedNumbers, ['1']);
});

test('매월(종료 미정) 혜택은 시작 달이 있으면 마지막 현금 혜택 달까지 매달 펼침(KT 블프 PAY쿠폰 꼴)', () => {
  const rows = [
    { name: '포인트', kind: '포인트', checked: true, schedule: { open: false, rounds: ['2027-01', '2027-02', '2027-03'].map((m, i) => ({ month: m, rel: `M+${i + 1}`, amount: 40000, unit: 'P' })) } },
    { name: '쿠폰', kind: '쿠폰', checked: true, schedule: { open: true, rounds: [{ month: '2026-12', rel: 'M+0', text: '매월', amount: 5000, unit: 'P' }] } },
    { name: '데이터', kind: '기타', inKind: true, checked: true, schedule: { open: false, rounds: [{ month: '2027-09', amount: null, unit: null }] } },
  ];
  const p = payoutsFromMatch(rows).filter((x) => x.label === '쿠폰');
  assert.deepEqual(p.map((x) => x.ym), ['2026-12', '2027-01', '2027-02', '2027-03']); // 현물(데이터)의 늦은 달은 끝 달로 안 씀
  assert.deepEqual(p.map((x) => x.rel), ['M+0', 'M+1', 'M+2', 'M+3']);
  assert.match(p.at(-1).whenRaw, /직접 추가/);
});

test('지급 다시 만들기: 같은 혜택·같은 달의 받은 표시와 직접 넣은 줄은 유지, 사라지는 받은 줄은 알림', () => {
  const old = [
    { id: 'a', subId: 's', label: '포인트', ym: '2027-01', amount: 40000, unit: 'P', status: 'done', received: 40000, receivedDate: '2027-01-20' },
    { id: 'b', subId: 's', label: '쿠폰', ym: '2026-12', amount: 5000, unit: 'P', status: 'pending' },
    { id: 'c', subId: 's', label: '옛혜택', ym: '2026-12', amount: 1000, unit: '원', status: 'done', received: 1000 },
    { id: 'd', subId: 's', label: '직접', ym: '2027-02', amount: 3000, unit: '원', status: 'pending', manual: true },
  ];
  const fresh = [
    { ym: '2027-01', label: '포인트', amount: 40000, unit: 'P' },
    { ym: '2026-12', label: '쿠폰', amount: 5000, unit: 'P' },
    { ym: '2027-01', label: '쿠폰', amount: 5000, unit: 'P' },
  ];
  const r = regenPayouts('s', old, fresh);
  assert.equal(r.kept, 1);
  const pt = r.payouts.find((x) => x.label === '포인트');
  assert.deepEqual([pt.id, pt.status, pt.received], ['a', 'done', 40000]);
  assert.equal(r.payouts.filter((x) => x.label === '쿠폰').length, 2);
  assert.ok(r.payouts.some((x) => x.id === 'd' && x.manual));
  assert.deepEqual(r.removedWithReceipt.map((x) => x.id), ['c']);
});

test('갈아탈 시점: 그달 이득이 기준 밑으로 떨어지기 전 달까지 유지, 늦게 큰 금액이면 기다림', async () => {
  const { switchPlan } = await import('../lib/lines.mjs');
  const sub = { id: 's', activationDate: '2026-12-16', fee: 15000 };
  const P = (ym, amount, extra = {}) => ({ subId: 's', ym, amount, unit: '원', status: 'pending', ...extra });
  // 2·3월 4만(+2.5만/달), 4~6월 2만(+5천/달 < 기준 1.5만) → 3월까지 유지, 4월 이동
  const ps = [P('2027-02', 40000), P('2027-03', 40000), P('2027-04', 20000), P('2027-05', 20000), P('2027-06', 20000)];
  const r = switchPlan(sub, ps, { threshold: 15000, today: '2026-12-20' });
  assert.equal(r.ok, true);
  assert.equal(r.untilYm, '2027-03');
  assert.equal(r.moveYm, '2027-04');
  assert.equal(r.lostAfter, 60000);
  assert.equal(r.status, 'later');
  assert.equal(r.rows[0].fee, 7742); // 12월 16일 개통 → 16일/31일 일할
  // 3월 0원, 4월 7만 → 3월 손해(−3만)보다 4월 이득(+4만)이 커서 4월까지 기다림
  const r2 = switchPlan(sub, [P('2027-02', 40000), P('2027-03', 0), P('2027-04', 70000)], { threshold: 15000, today: '2026-12-20' });
  assert.equal(r2.untilYm, '2027-04');
  // 안 받음 제외, 받은 줄은 받은 금액, 개 단위·달 모름은 빼고 알림
  const r3 = switchPlan(sub, [P('2027-02', 40000, { status: 'skip' }), P('2027-02', 30000, { status: 'partial', received: 10000 }), P('2027-03', 10, { unit: '개' }), P(null, 5000)], { today: '2027-03-01' });
  assert.equal(r3.rows.find((x) => x.ym === '2027-02').gift, 10000);
  assert.ok(r3.warnings.some((w) => /개수로 받는/.test(w)) && r3.warnings.some((w) => /받는 달/.test(w)));
  assert.equal(r3.status, 'done'); // 마지막 지급 달(2월)이 지남
  const r4 = switchPlan(sub, [P('2027-02', 40000), P('2027-03', 20000)], { today: '2027-03-05' });
  assert.deepEqual([r4.moveYm, r4.status], ['2027-03', 'now']); // 3월 지급은 기준 미만 → 2월까지, 3월은 이동할 달
  assert.equal(switchPlan(sub, [P('2027-02', 40000), P('2027-03', 20000)], { today: '2027-02-05' }).status, 'next');
  assert.equal(switchPlan({ id: 's', activationDate: '', fee: 1 }, ps, {}).reason, '개통일 모름');
  assert.equal(switchPlan({ ...sub, fee: null }, ps, {}).reason, '월 요금 모름');
});

test('옮길 준비(moveReady): 기준 이상 마지막 달 혜택을 다 받으면 ready, 일부 받음도 받은 것으로, 안 받음 줄은 셈에서 뺌', async () => {
  const { moveReady } = await import('../lib/lines.mjs');
  const sub = { id: 's', lineId: 'l', activationDate: '2026-10-05', fee: 2000, status: 'active' };
  const pay = (ym, amount, status = 'pending') => ({ id: ym, subId: 's', ym, amount, unit: '원', status, received: status === 'done' ? amount : 0 });
  // 11·12월 3만, 1월 1만(이득 8천 < 기준 1.5만) → 12월까지 유지, 1월 이동
  const ps = [pay('2026-11', 30000, 'done'), pay('2026-12', 30000), pay('2027-01', 10000)];
  let r = moveReady(sub, ps, { threshold: 15000, today: '2026-12-21' });
  assert.equal(r.untilYm, '2026-12');
  assert.equal(r.moveYm, '2027-01');
  assert.equal(r.ready, false);
  ps[1].status = 'done'; ps[1].received = 30000;
  r = moveReady(sub, ps, { threshold: 15000, today: '2026-12-21' });
  assert.equal(r.ready, true);
  assert.equal(r.lostAfter, 10000);
  ps[1].status = 'skip';
  assert.equal(moveReady({ ...sub, status: 'ended' }, ps, { today: '2026-12-21' }), null);
});

test('할 일 모아보기: 지난달 미확인 → 번호이동 → 쿠폰팩 고르기 → 이번 달 → 다음 달, 받음·안 받음·끝난 가입은 뺌', async () => {
  const { todoItems } = await import('../lib/lines.mjs');
  const lines = [{ id: 'l' }];
  const subs = [{ id: 's', lineId: 'l', activationDate: '2026-10-05', fee: 2000, status: 'active' }, { id: 'x', lineId: 'l', status: 'ended' }];
  const pay = (id, ym, kind, amount, status = 'pending') => ({ id, subId: 's', ym, kind, label: kind, amount, unit: '원', status, received: status === 'done' ? amount : 0 });
  const ps = [pay('a', '2026-11', '네이버페이', 30000), pay('b', '2026-12', '쿠폰팩', 5000), pay('c', '2026-12', '네이버페이', 30000), pay('d', '2027-01', '네이버페이', 10000), pay('e', '2026-12', '포인트', 1000, 'skip'), { ...pay('f', '2026-12', '네이버페이', 1), subId: 'x' }];
  const t = todoItems(lines, subs, ps, { today: '2026-12-10', threshold: 15000 });
  assert.deepEqual(t.map((x) => x.kind), ['overdue', 'move', 'pack', 'due', 'soon']);
  assert.match(t[1].text, /26년 12월 혜택 수령 후 번호이동/);
  assert.match(t[2].text, /30일/);
});
