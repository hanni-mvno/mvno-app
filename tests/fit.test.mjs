import test from 'node:test';
import assert from 'node:assert/strict';
import { payDay, lineNow, byMove, moreThanStay, endsBefore, eventFit, byFit, oldSubs, endByMove } from '../lib/fit.mjs';
import { monthView } from '../lib/lines.mjs';

const opt = { threshold: 10000, today: '2027-01-15' };
const line = (id, network = 'KT 알뜰폰', carrier = 'KT M모바일') => ({ id, network, carrier, number: '' });
const sub = (id, o = {}) => ({ id: `s${id}`, lineId: id, carrier: 'KT M모바일', fee: 10000, activationDate: '2026-11-01', status: 'active', ...o });
const pay = (id, ym, amount, o = {}) => ({ id: `${id}${ym}`, subId: `s${id}`, ym, amount, unit: '원', status: 'pending', received: 0, ...o });

test('혜택이 지난달에 끝난 회선 → 지금 옮길 때, 이번 달은 요금만 나감', () => {
  const r = lineNow(line('a'), [sub('a')], [pay('a', '2026-12', 50000, { status: 'done', received: 50000 })], opt);
  assert.equal(r.state, 'now'); assert.equal(r.gain, -10000); assert.equal(r.lose, 0);
});
test('나중에 큰 혜택이 남은 회선 → 옮길 달과 지금 옮기면 못 받는 돈', () => {
  const r = lineNow(line('a'), [sub('a')], [pay('a', '2027-01', 30000), pay('a', '2027-02', 30000), pay('a', '2027-03', 5000, { unit: '개' })], opt);
  assert.equal(r.state, 'later'); assert.equal(r.untilYm, '2027-02'); assert.equal(r.moveYm, '2027-03'); assert.equal(r.gain, 20000); assert.equal(r.stay, null); assert.equal(r.lose, 60000);
});
test('이번 달이 마지막: 받기 전에는 next, 받음 체크하면 now', () => {
  const p = pay('a', '2027-01', 60000);
  assert.equal(lineNow(line('a'), [sub('a')], [p], opt).state, 'next');
  const r = lineNow(line('a'), [sub('a')], [{ ...p, status: 'done', received: 60000 }], opt);
  assert.equal(r.state, 'now'); assert.equal(r.lose, 0);
  // 이번 달 이득은 크지만 다음 달부터 요금만 나가므로 비교는 다음 달 것으로(실제 기록에서 나온 경우)
  assert.equal(r.gain, 50000); assert.equal(r.stay, -10000);
  assert.equal(moreThanStay(17000, r), 27000);
});
test('0원 요금제로 쉬는 회선은 언제든, 적을 것이 모자라면 무엇인지', () => {
  const f = lineNow(line('a'), [sub('a', { fee: 0 })], [], opt);
  assert.equal(f.state, 'free'); assert.ok(f.gain === 0);
  assert.equal(lineNow(line('a'), [sub('a', { activationDate: '' })], [], opt).need, '개통일');
  assert.equal(lineNow(line('a'), [sub('a', { fee: null })], [], opt).need, '월 요금');
  assert.equal(lineNow(line('a'), [sub('a')], [pay('a', null, 30000)], opt).need, '혜택 금액·지급 달');
  assert.equal(lineNow(line('a'), [sub('a', { status: 'ended' })], [], opt).state, 'none');
});
test('회선 순서: 지금 → 이번 달 받고 → 언제든 → 가까운 달 → 적을 것 → 가입 없음', () => {
  const xs = [{ state: 'none' }, { state: 'later', moveYm: '2027-05' }, { state: 'need' }, { state: 'later', moveYm: '2027-03' }, { state: 'free' }, { state: 'now', gain: -3000 }, { state: 'next' }, { state: 'now', gain: -9000 }];
  assert.deepEqual(xs.sort(byMove).map((x) => x.moveYm ?? x.gain ?? x.state), [-9000, -3000, 'next', 'free', '2027-03', '2027-05', 'need', 'none']);
});
test('행사마다 회선 판정: 좋음·아직·지금이 나음·못 감·망 확인·모름', () => {
  const hello = { carrier: '헬로모바일', net: null, gain: 17215, end: '2027-01-31' };
  const now = { id: 'a', carrier: 'KT M모바일', network: 'KT 알뜰폰', state: 'now', gain: -6400, stay: -6400, lose: 0 };
  assert.deepEqual(eventFit(hello, now), { id: 'a', kind: 'good', more: 23615, lose: 0, ends: 'ok' });
  assert.equal(eventFit(hello, { ...now, stay: 20000 }).kind, 'worse');
  const w = eventFit(hello, { ...now, state: 'later', stay: null, untilYm: '2027-02', moveYm: '2027-03', lose: 40000 });
  assert.equal(w.kind, 'wait'); assert.equal(w.ends, 'over'); assert.equal(w.lose, 40000);
  assert.equal(eventFit({ ...hello, carrier: 'KT M모바일', net: 'KT' }, now).kind, 'no');
  assert.equal(eventFit(hello, { ...now, carrier: '헬로모바일' }).kind, 'check');
  assert.equal(eventFit(hello, { ...now, state: 'need', stay: null }).kind, 'unknown');
  assert.equal(eventFit(hello, { ...now, state: 'none', stay: null }).kind, 'open');
  assert.equal(eventFit({ ...hello, gain: null }, now).kind, 'open');
  assert.deepEqual([{ kind: 'no' }, { kind: 'wait', more: 1 }, { kind: 'good', more: 5 }, { kind: 'good', more: 9 }].sort(byFit).map((x) => x.more ?? x.kind), [9, 5, 1, 'no']);
});
test('행사 끝나는 날과 옮길 달', () => {
  const l = { state: 'later', untilYm: '2027-02', moveYm: '2027-03' };
  assert.equal(endsBefore(l, '2027-01-31'), 'over');
  assert.equal(endsBefore(l, '2027-02-28'), 'tight');
  assert.equal(endsBefore(l, '2027-03-05'), 'ok');
  assert.equal(endsBefore(l, ''), null);
  assert.equal(moreThanStay(0, { stay: null }), null);
});
test('지급일을 알면 혜택을 받기 전에 끝나는 행사를 가려냄', () => {
  assert.deepEqual(['2027-01 1일', '매월 23일', '2027-01 셋째 주 중', '매월 말', '2027-02 말경', '2027-02 말일까지', '엑셀 기록', '2027-01', null].map(payDay), [1, 23, 15, 25, 25, 25, null, null, null]);
  const r = lineNow(line('a'), [sub('a')], [pay('a', '2027-01', 60000, { whenRaw: '매월 말' })], opt);
  assert.equal(r.payBy, 25);
  assert.equal(endsBefore(r, '2027-01-20'), 'over');
  assert.equal(endsBefore(r, '2027-01-31'), 'tight');
  assert.equal(endsBefore({ ...r, payBy: null }, '2027-01-20'), 'tight');
  assert.equal(endsBefore(r, '2027-02-03'), 'ok');
});
test('예전 가입 끝내기: 먼저 개통한 진행 중 가입만, 끝난 달 뒤의 안 받은 혜택은 현황에서 빠지고 되돌리면 다시 보임', () => {
  const old = sub('a'); const nw = sub('a', { id: 'sb', activationDate: '2027-01-15', carrier: '헬로모바일' });
  const subs = [old, { ...sub('b') }, { ...sub('a'), id: 'sx', status: 'ended' }];
  assert.deepEqual(oldSubs(subs, 'a', '2027-01-15').map((s) => s.id), ['sa']);
  assert.equal(oldSubs(subs, 'a', '2026-10-01').length, 0);
  const pays = [pay('a', '2027-01', 1000), pay('a', '2027-02', 30000), pay('b', '2027-02', 20000, { id: 'n', subId: 'sb' }), pay('a', '2027-02', 7000, { id: 'd', status: 'done', received: 7000 })];
  const view = (ym) => monthView([line('a')], [old, nw], pays, { ym }).plan;
  assert.deepEqual(view('2027-02'), { 원: 57000 });
  endByMove(old, '2027-01-15');
  assert.equal(old.endReason, 'port');
  assert.deepEqual(view('2027-02'), { 원: 27000 });
  assert.deepEqual(view('2027-01'), { 원: 1000 });
  Object.assign(old, { status: 'active', endedAt: null });
  assert.deepEqual(view('2027-02'), { 원: 57000 });
});
