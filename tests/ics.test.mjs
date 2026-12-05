import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs, payDate } from '../lib/ics.mjs';

test('캘린더 파일: 하루 종일 일정 + 오전 9시 알림, 특수문자 이스케이프, CRLF, 긴 줄 접기', () => {
  const s = buildIcs([{ uid: 'p1', date: '2026-12-23', title: '유모바일, 네이버페이; 3만원', desc: '첫 줄\n둘째 줄' }, { uid: 'bad', date: '2026-12', title: 'x' }], { now: new Date('2026-12-05T13:00:00Z') });
  assert.match(s, /^BEGIN:VCALENDAR\r\n/);
  assert.match(s, /DTSTART;VALUE=DATE:20261223\r\nDTEND;VALUE=DATE:20261224/);
  assert.match(s, /SUMMARY:유모바일\\, 네이버페이\; 3만원/);
  assert.match(s, /DESCRIPTION:첫 줄\\n둘째 줄/);
  assert.match(s, /TRIGGER:PT9H/);
  assert.equal((s.match(/BEGIN:VEVENT/g) || []).length, 1);
  for (const l of s.split('\r\n')) assert.ok(new TextEncoder().encode(l).length <= 75, l);
  const long = buildIcs([{ uid: 'l', date: '2026-12-01', title: '가'.repeat(60) }]);
  assert.match(long, /\r\n 가/);
});

test('지급 날짜: 글자에 날이 있으면 그날(28일 넘으면 28일), 없으면 1일', () => {
  assert.deepEqual(payDate('2027-02', '27년 2월 23일 이후 매월 23일'), { date: '2027-02-23', dayKnown: true });
  assert.deepEqual(payDate('2027-02', '매월 31일'), { date: '2027-02-28', dayKnown: true });
  assert.deepEqual(payDate('2027-02', '익월 말'), { date: '2027-02-01', dayKnown: false });
});
