// 캘린더 파일(.ics, iCalendar) 만들기 — 폰 캘린더로 가져가 지급 예정일·번호이동 달에 알림을 받기 위함.
// 하루 종일 일정 + 그날 오전 9시 알림. UID가 같으면 다시 가져와도 같은 일정으로 취급하는 캘린더가 많다.

const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const dt = (d) => d.replace(/-/g, '');
function nextDay(d) {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}
/** 75바이트 넘는 줄 접기(RFC 5545). 한글은 3바이트라 글자 수로 넉넉히 자름 */
function fold(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > 73) { out.push(cur); cur = ' '; bytes = 1; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

/**
 * @param {{uid: string, date: string, title: string, desc?: string, alarm?: boolean}[]} events date는 'YYYY-MM-DD'
 * @param {{now?: Date, name?: string}} [opt]
 */
export function buildIcs(events, { now = new Date(), name = '알뜰폰 혜택·이동' } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//mvno-app//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`];
  for (const e of events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '')) continue;
    lines.push('BEGIN:VEVENT', `UID:${esc(e.uid)}@mvno-app`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${dt(e.date)}`, `DTEND;VALUE=DATE:${dt(nextDay(e.date))}`, `SUMMARY:${esc(e.title)}`);
    if (e.desc) lines.push(`DESCRIPTION:${esc(e.desc)}`);
    if (e.alarm !== false) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, 'TRIGGER:PT9H', 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** 'YYYY-MM' + 지급 시기 글자('매월 23일', '27년 2월 23일 이후') → 그달 날짜. 날을 모르면 1일(dayKnown=false) */
export function payDate(ym, whenRaw) {
  const m = String(whenRaw ?? '').match(/(\d{1,2})\s*일/);
  const day = m ? Math.min(28, Math.max(1, Number(m[1]))) : 1;
  return { date: `${ym}-${String(day).padStart(2, '0')}`, dayKnown: Boolean(m) };
}
