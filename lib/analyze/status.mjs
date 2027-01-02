// ③ 분석: 행사 진행·종료 판정(서버 수집·폰 화면 공용, 12-20 js/view.mjs에서 옮김)

export const dayDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

/**
 * 행사 진행 상태. 종료일 = 목록 종료일과 '같은 회차(시작일 같음)' 공식 페이지 종료일 중 이른 날 → 조기 종료 반영.
 * 다른 회차의 공식 기간은 쓰지 않는다(지난 회차 판으로 잘못 끝냄 방지).
 * @returns {{state: 'active'|'ending'|'ended', end: string|null, daysLeft: number|null, early: boolean}}
 */
export function eventStatus({ startDate = null, endDate = null, officialStart = null, officialEnd = null } = {}, today = null) {
  let end = endDate || null;
  const early = Boolean(officialEnd && officialStart && startDate && officialStart === startDate && (!end || officialEnd < end));
  if (early) end = officialEnd;
  if (!end || !today) return { state: 'active', end, daysLeft: null, early };
  const daysLeft = dayDiff(today, end);
  return { state: daysLeft < 0 ? 'ended' : daysLeft <= 2 ? 'ending' : 'active', end, daysLeft, early };
}

/** 쌀먹 목록 항목(index 이벤트)의 상태: officialCurrent('시작~끝')가 같은 회차면 조기 종료 반영 */
export function ssEventStatus(e, today) {
  const [os, oe] = String(e?.officialCurrent ?? '').split('~');
  return eventStatus({ startDate: e?.startDate, endDate: e?.endDate, officialStart: os || null, officialEnd: oe || null }, today);
}

/** 공식 목록(쌀먹에 없음) 항목의 상태 */
export function newEventStatus(e, today) {
  return eventStatus({ startDate: e?.startDate, endDate: e?.endDate, officialStart: e?.official?.start ?? null, officialEnd: e?.official?.end ?? null }, today);
}

/** 상태 배지 글자: 종료 / 오늘 마감 / D-n */
export function statusLabel(st) {
  if (st.state === 'ended') return `종료${st.end ? ` ${st.end.slice(5).replace('-', '/')}` : ''}${st.early ? '(조기)' : ''}`;
  if (st.daysLeft === null) return null;
  return st.daysLeft === 0 ? '오늘 마감' : `D-${st.daysLeft}`;
}

/** 수집 서버(GitHub, 외국)에서 늘 열리지 않는 곳: 우리WON(01-02 시간 초과). 매번 같은 일이라 행사 탭에는 경고로 띄우지 않고 기록에만 남김 */
export const knownUnreachable = (s) => s?.slug === 'wooriwon' && !s.ok && /시간 초과|연결/.test(s.error ?? '');
