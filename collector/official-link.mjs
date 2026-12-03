// 쌀먹 행사 번호 = 통신사 공식 행사 번호(사전조사 §1). 공식 페이지 주소를 만든다(W2는 링크만, 수집은 W4).
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** @returns {{label: string, url: string}[]} 모듈이 없는 통신사는 빈 목록 */
export function officialLinks(slug, extId) {
  if (!ID_RE.test(String(extId))) return [];
  const id = encodeURIComponent(extId);
  switch (slug) {
    case 'ktmmobile':
      return [{ label: 'KT M모바일 공식', url: `https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=${id}` }];
    case 'sk7mobile':
      return [
        { label: 'SK세븐모바일 공식(진행 중)', url: `https://www.sk7mobile.com/bnef/event/eventIngView.do?cntId=${id}` },
        { label: 'SK세븐모바일 공식(종료)', url: `https://www.sk7mobile.com/bnef/event/eventEndView.do?cntId=${id}` },
      ];
    case 'hellomobile':
      return [{ label: '헬로모바일 공식', url: `https://direct.lghellovision.net/event/viewEventDetailGuest.do?idxOfEvent=${id}` }];
    case 'umobile':
      return [{ label: 'U+유모바일 공식', url: `https://www.uplusumobile.com/event-benefit/event/ongoing/${id}` }];
    default:
      return [];
  }
}
