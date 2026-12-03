// W1 접속 시험 — GitHub 서버(해외)에서 쌀먹·통신사 페이지에 접속되는지만 확인한다.
// 내용은 저장하지 않고 상태코드·크기·시간만 기록한다. 개인정보는 어떤 요청에도 넣지 않는다.
// 실행: node collector/probe.mjs   (Node 22 이상, 외부 패키지 없음)
import { appendFileSync } from 'node:fs';

const USER_AGENT = 'mvno-app/0.1 (personal use; connectivity probe)';
const GAP_MS = 2000;      // 요청 간격
const TIMEOUT_MS = 20000; // 요청당 시간 제한

const TARGETS = [
  { name: '쌀먹 robots', method: 'GET', url: 'https://ssalmuk.life/robots.txt' },
  { name: '쌀먹 sitemap', method: 'GET', url: 'https://ssalmuk.life/sitemap.xml' },
  { name: 'KT M모바일 robots', method: 'GET', url: 'https://www.ktmmobile.com/robots.txt' },
  { name: 'KT M모바일 행사 목록', method: 'GET', url: 'https://www.ktmmobile.com/event/eventBoardList.do' },
  { name: 'SK세븐 robots', method: 'GET', url: 'https://www.sk7mobile.com/robots.txt' },
  { name: 'SK세븐 진행 행사 목록', method: 'GET', url: 'https://www.sk7mobile.com/bnef/event/eventIngList.do' },
  { name: '헬로모바일 robots', method: 'GET', url: 'https://direct.lghellovision.net/robots.txt' },
  { name: '헬로모바일 첫 화면', method: 'GET', url: 'https://direct.lghellovision.net/' },
  {
    name: '헬로모바일 행사 내용(JSON, 586)', method: 'POST',
    url: 'https://direct.lghellovision.net/event/ajaxEventDetail.do',
    body: new URLSearchParams({ idxOfEvent: '586', newPage: '1', eventGubun: '00', status: '' }).toString(),
    contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
  },
  { name: 'U+유모바일 robots', method: 'GET', url: 'https://www.uplusumobile.com/robots.txt' },
  { name: 'U+유모바일 진행 행사 목록', method: 'GET', url: 'https://www.uplusumobile.com/event-benefit/event/ongoing' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probe(t) {
  const started = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const headers = { 'user-agent': USER_AGENT, accept: '*/*' };
    if (t.contentType) headers['content-type'] = t.contentType;
    const res = await fetch(t.url, { method: t.method, headers, body: t.body, redirect: 'manual', signal: ac.signal });
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      ...t, ok: res.status >= 200 && res.status < 300, status: res.status, bytes: buf.length,
      ms: Date.now() - started, type: res.headers.get('content-type') || '',
      location: res.headers.get('location') || '',
      // robots.txt만 앞부분을 남긴다(수집 허용 범위 판단용). 다른 페이지 내용은 남기지 않는다.
      head: /robots\.txt$/.test(t.url) && res.status === 200 ? buf.toString('utf8').slice(0, 600) : '',
    };
  } catch (e) {
    return { ...t, ok: false, status: 0, bytes: 0, ms: Date.now() - started, error: e.name === 'AbortError' ? '시간 초과' : `${e.name}: ${e.cause?.code || e.message}` };
  } finally {
    clearTimeout(timer);
  }
}

const results = [];
for (const [i, t] of TARGETS.entries()) {
  if (i) await sleep(GAP_MS);
  const r = await probe(t);
  results.push(r);
  console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${String(r.status).padStart(3)} ${String(r.bytes).padStart(8)}B ${String(r.ms).padStart(6)}ms  ${r.name}${r.location ? ' → ' + r.location : ''}${r.error ? ' (' + r.error + ')' : ''}`);
}

const lines = [
  `## 접속 시험 결과 (${new Date().toISOString()})`, '',
  '| 결과 | 상태 | 크기 | 시간 | 대상 | 비고 |', '|---|---|---|---|---|---|',
  ...results.map((r) => `| ${r.ok ? '성공' : '실패'} | ${r.status} | ${r.bytes} | ${r.ms}ms | ${r.name} | ${[r.location && '이동: ' + r.location, r.error].filter(Boolean).join(' ')} |`),
  '', '### robots.txt 앞부분', '',
  ...results.filter((r) => r.head).flatMap((r) => [`**${r.name}**`, '```', r.head, '```', '']),
];
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');

const failed = results.filter((r) => !r.ok).length;
console.log(`\n성공 ${results.length - failed} / 전체 ${results.length}`);
// 실패가 있어도 작업 자체는 성공 처리(결과표를 보려는 시험이므로)
