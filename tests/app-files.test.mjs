// 웹앱 파일 점검: 버전 일치, 캐시 목록 파일 존재, 화면 코드에 innerHTML 없음, 화면 계산(view.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRecord } from '../collector/record.mjs';
import { computeMatch, buildMonths, conditionTitle, isMainCondition, filterIndex, toMatchEvent } from '../js/view.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('sw.js VERSION = shell.mjs APP_VERSION', () => {
  const sw = read('sw.js').match(/const VERSION = '([^']+)'/)[1];
  const app = read('js/shell.mjs').match(/APP_VERSION = '([^']+)'/)[1];
  assert.equal(sw, app);
});

test('서비스워커 캐시 목록의 파일이 모두 있음 + lib·js 모듈이 빠짐없이 들어 있음', () => {
  const files = [...read('sw.js').matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
  for (const f of files) assert.ok(existsSync(join(ROOT, f)), f);
  const need = ['js', 'lib', 'lib/interpret', 'lib/official'].flatMap((d) => readdirSync(join(ROOT, d)).filter((n) => /\.m?js$/.test(n)).map((n) => `${d}/${n}`));
  for (const f of need) assert.ok(files.includes(f), `캐시 목록에 없음: ${f}`);
});

test('index.html이 가리키는 파일이 있음, 화면 코드에 innerHTML·eval 없음', () => {
  const html = read('index.html');
  for (const m of html.matchAll(/(?:href|src)="([^"#:]+)"/g)) assert.ok(existsSync(join(ROOT, m[1])), m[1]);
  for (const f of ['js/app.js', 'js/shell.mjs', 'js/view.mjs', 'js/store.mjs', 'js/ai.mjs']) {
    const src = read(f);
    assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/.test(src), false, f);
  }
  assert.match(html, /Content-Security-Policy/);
});

const PARSED = {
  parserVersion: 'ssalmuk-1', key: 'sk7mobile/abc/2026-11-06', url: 'https://ssalmuk.life/events/sk7mobile/abc/2026-11-06',
  slug: 'sk7mobile', extId: 'abc', carrier: 'SK 7모바일', title: '테스트', statusRaw: '', startDate: '2026-11-06', endDate: '2026-11-10',
  codes: [{ code: '세븐타임딜' }],
  plans: [{ name: 'LTE 유심 (10GB/100분)', priceRaw: '10,200' }, { name: '싼 요금제', priceRaw: '5,500' }],
  benefits: [
    { name: '코드 사은품 (1,500명 이상)', payout: 'M+1 2026-12 셋째주 중', amount: '30,000', count: '6', total: '180,000', targets: ['10,000원 이상'], kind: '상품권 · 10,000원 이상' },
    { name: '친구초대 피추천인 사은품 (1회)', payout: '가입월', amount: '10,000', count: '1회', total: '10,000', targets: ['10,000원 이상'], kind: '상품권 · 10,000원 이상' },
  ],
  notices: [
    { heading: '사은품 받으려면', text: '개통 시 마케팅 정보 수집 및 이용 동의, 회선 가입 고객 혜택 정보 및 광고 수신 동의' },
    { heading: '사은품 받으려면', text: '개통일 기준 M+2회차 사은품부터 음성 15분 또는 데이터 100MB 이상 사용' },
    { heading: '지급일', text: '모바일 상품권 유효기간: 발송일로부터 30일 이내' },
  ],
  warnings: [], contentText: 'x',
};
const REC = buildRecord(PARSED, { fetchedAt: '2026-12-03T00:00:00Z', lastmod: null, contentSha: 'x' });

test('판정: 10,200원 요금제 → 2건 적용, 친구초대(변동)는 체크 해제 / 5,500원 → 미적용', () => {
  const m = computeMatch(REC, 0, { activationDate: '2026-11-08' });
  assert.equal(m.summary['적용'], 2);
  const code = m.rows.find((r) => r.name.startsWith('코드'));
  const friend = m.rows.find((r) => r.name.startsWith('친구'));
  assert.equal(code.checked, true);
  assert.equal(friend.checked, false);
  assert.equal(code.kindRaw, '상품권 · 10,000원 이상');
  assert.equal(computeMatch(REC, 1).summary['미적용'], 2);
});

test('저장한 체크가 자동 판정보다 우선', () => {
  const m = computeMatch(REC, 0, { decisions: { 1: true, 0: false } });
  assert.equal(m.rows.find((r) => r.index === 1).checked, true);
  assert.equal(m.rows.find((r) => r.index === 0).checked, false);
});

test('월별: 개통일 2026-11-08 → 코드 사은품 3만 원 × 6개월(12월~5월)', () => {
  const months = buildMonths(computeMatch(REC, 0, { activationDate: '2026-11-08' }).rows);
  assert.equal(months.length, 6);
  assert.equal(months[0].key, '2026-12');
  assert.equal(months.at(-1).key, '2027-05');
  for (const m of months) assert.deepEqual(m.totals, { 원: 30000 });
});

test('조건: 사용량·마케팅 동의는 핵심, 유효기간은 참고', () => {
  const titles = REC.conditions.map((c) => [conditionTitle(c), isMainCondition(c)]);
  assert.ok(titles.some(([t, main]) => t.startsWith('사용량 발생: 음성 15분 또는 데이터 100MB') && main));
  assert.ok(titles.some(([t, main]) => t === '마케팅 수신 동의' && main));
  assert.ok(titles.some(([t, main]) => t === '유효기간' && !main));
  assert.ok(titles.some(([t, main]) => t === '인원 조건: 1,500명' && main));
});

test('목록 검색: 단어 모두 포함, 통신사·내 행사 거르기', () => {
  const ev = [{ key: 'a', slug: 'sk7mobile', carrier: 'SK 7모바일', title: '세븐 타임딜 행사', codes: ['세븐타임딜'] }, { key: 'b', slug: 'umobile', carrier: 'U+유모바일', title: '데이터 행사', codes: [] }];
  assert.deepEqual(filterIndex(ev, { q: '행사 세븐' }).map((e) => e.key), ['a']);
  assert.deepEqual(filterIndex(ev, { slug: 'umobile' }).map((e) => e.key), ['b']);
  assert.deepEqual(filterIndex(ev, { onlyKeys: new Set(['b']) }).map((e) => e.key), ['b']);
  assert.equal(toMatchEvent(REC).plans[0].priceWon, 10200);
});

test('새 버전 적용(01-02): 아무것도 누르지 않았을 때만 바로 적용, 누르거나 창이 열려 있으면 단추로 묻기', async () => {
  const { canApplyNow } = await import('../js/shell.mjs');
  assert.equal(canApplyNow({ touched: false, modalOpen: false }), true);
  assert.equal(canApplyNow({ touched: true, modalOpen: false }), false);
  assert.equal(canApplyNow({ touched: false, modalOpen: true }), false);
  const re = new RegExp(readFileSync(new URL('../sw.js', import.meta.url), 'utf8').match(/some\(\(k\) => \/(.+)\/\.test/)[1]);
  for (const v of ['w4.9.1', 'w4.10.4', 'w4.10.23', 'w4.11.0']) assert.ok(re.test(`mvno-app-${v}`), v);
  for (const v of ['w4.11.1', 'w4.11.10', 'w4.12.0', 'w5.0.0']) assert.ok(!re.test(`mvno-app-${v}`), v);
  assert.ok(!re.test('mvno-app-data'));
});
