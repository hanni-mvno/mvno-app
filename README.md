# mvno-app

알뜰폰 다회선 행사 혜택 관리 웹 앱(개인용). 갤럭시 Z 폴드7 펼친 화면 기준 2단 화면.

## 구성
| 폴더 | 내용 |
|---|---|
| `index.html`, `css/`, `js/`, `sw.js`, `manifest.webmanifest`, `icons/` | 웹앱 화면(홈 화면 설치·오프라인). 700px 이상 2단 |
| `lib/` | 쌀먹 행사 페이지 읽기·혜택 해석·요금제 매칭·지급 일정 계산(순수 계산, 브라우저·Node 공용) |
| `lib/official/` | 통신사 공식 페이지 읽기(KT M모바일·SK세븐·헬로모바일 JSON·U+유모바일): 받기 위한 조건·지급 시기·유효기간·종류 단서(W4) |
| `collector/` | 행사 수집기. 비공개 저장소 `mvno-archive`의 GitHub Actions에서 매일 2회 실행 |
| `data/` | 수집 결과(공개 행사 정보만). 수집기가 자동으로 갱신. 공식 페이지는 요지(근거 문장·공식 주소)만 `officialRead`에 — 원문·이미지는 비공개 저장소 |
| `tests/` | 가짜 자료 테스트 + 개인정보·키 모양 글자 검사 |

## 규칙
- 이 저장소는 **공개**입니다. 전화번호·명의자·개통일·가입 회선·수령 기록·API 키를 절대 넣지 않습니다. 개인 자료는 휴대폰 안에만 저장합니다.
- `npm test`의 개인정보 검사가 실패하면 올리지 않습니다.

## 실행
- 앱 주소: https://hanni-mvno.github.io/mvno-app/ (Settings → Pages 켠 뒤)
- 배포할 때: `sw.js`의 `VERSION`과 `js/shell.mjs`의 `APP_VERSION`을 같은 새 값으로 올린다(테스트가 확인)
- 테스트: `npm test` (Node 22 이상, 설치할 패키지 없음)
- 접속 시험: Actions → `W1 접속 시험` → Run workflow
