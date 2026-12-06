import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseListRow, parseBenefitLine, parseDetail, cashTotal, runKtmPlans, KTM_DETAIL } from '../collector/ktm-plans.mjs';

const DETAIL = `<ul class="rate-plan__benefit">
<li class="rate-plan__benefit-item"><h4 class="rate-plan__benefit-title">모바일 혜택 최대 <em>25</em>만원</h4><ul class="rate-plan__benefit-products">
<li class="rate-plan__benefit-product"><a onclick="return handleGiftPrmtClick('', 'EVENTBNFIT');"><p>이벤트코드 'M' 입력 시 2.5만원 x 8개월</p></a></li>
<li class="rate-plan__benefit-product"><a onclick="return handleGiftPrmtClick('https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=866&amp;x=1', 'E');"><p>친구초대ID 입력 시 5천원 X 6개월</p></a></li>
<li class="rate-plan__benefit-product"><a onclick="return handleGiftPrmtClick('', 'E');"><p>바로배송/바로유심으로 가입 시 2만원</p></a></li>
</ul></li>
<li class="rate-plan__benefit-item"><h4>인터넷 혜택 최대 <em>25</em>만원</h4><ul>
<li class="rate-plan__benefit-product"><a><p>KT인터넷+TV+M모바일 결합시 최대 25만원</p></a></li></ul></li>
<li class="rate-plan__benefit-item"><h4>엠모바일 고객 한정</h4><ul>
<li class="rate-plan__benefit-product"><a><p>캐치콜플러스 가입 시 N페이 3천원</p></a></li></ul></li></ul>`;

test('KT M 요금제: 목록 줄 → 요금·정가·최대 혜택', () => {
  const r = parseListRow({ seq: '548', cd: 'PL249N779', name: '통화 맘껏 25GB', text: '5G | NEW | 통화 맘껏 25GB | 25GB | 데이터 | 25GB | AI 추천 | 월 기본료(VAT 포함) | 40,000 원 | 16,400원/월 | 최대 25만원 혜택' });
  assert.deepEqual(r, { seq: '548', cd: 'PL249N779', name: '통화 맘껏 25GB', gen: '5G', fee: 16400, base: 40000, max: 250000 });
  assert.equal(parseListRow({ seq: '1', cd: 'a', name: 'x', text: '월 기본료(VAT 포함) | 0원/월' }).max, 0);
});

test('KT M 요금제: 혜택 줄 → 1회 금액·횟수·조건(친구·결합·고객 한정), "최대"는 총액 없음', () => {
  assert.deepEqual(parseBenefitLine("이벤트코드 'M' 입력 시 2.5만원 x 8개월", '모바일 혜택'), { text: "이벤트코드 'M' 입력 시 2.5만원 x 8개월", perMonth: 25000, months: 8, total: 200000, condition: 'none' });
  assert.equal(parseBenefitLine('친구초대ID 입력 시 5천원 X 6개월').condition, 'friend');
  assert.deepEqual(parseBenefitLine("이벤트코드 'M' 입력 시 2.5만원 X 6개월 + 2만원 X 2개월"), { text: "이벤트코드 'M' 입력 시 2.5만원 X 6개월 + 2만원 X 2개월", perMonth: 25000, months: 8, total: 190000, condition: 'none' });
  assert.equal(parseBenefitLine("이벤트코드 '롱타임' 입력 + 셀프개통 시 M마켓P 48만원").total, 480000);
  assert.equal(parseBenefitLine('KT인터넷+TV+M모바일 결합시 최대 25만원').total, null);
  assert.equal(parseBenefitLine('캐치콜플러스 가입 시 N페이 3천원', '엠모바일 고객 한정').condition, 'other');
  const g = parseDetail(DETAIL);
  assert.deepEqual(g.map((x) => [x.title, x.lines.length]), [['모바일 혜택 최대 25 만원', 3], ['인터넷 혜택 최대 25 만원', 1], ['엠모바일 고객 한정', 1]]);
  assert.equal(g[0].lines[1].link, 'https://www.ktmmobile.com/event/eventDetail.do?ntcartSeq=866&x=1');
  assert.equal(cashTotal(g), 220000);
  assert.throws(() => parseDetail('<html>점검 중</html>'), /가입 혜택 영역/);
});

test('KT M 요금제 수집: 혜택 있는 요금제만 상세를 읽고, 20시간 안엔 건너뜀, 목록 실패면 지난 파일 유지', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ktm-'));
  const out = join(dir, 'ktmplans.json');
  const list = async () => [
    { seq: '548', cd: 'A', name: '통화 맘껏 25GB', text: '5G | 월 기본료(VAT 포함) | 40,000 원 | 16,400원/월 | 최대 25만원 혜택' },
    { seq: '1', cd: 'B', name: '혜택 없음', text: 'LTE | 월 기본료(VAT 포함) | 3,000 원 | 3,000원/월' },
  ];
  const calls = [];
  const fetchImpl = async (u) => { calls.push(u); return new Response(DETAIL, { status: 200, headers: { 'content-type': 'text/html' } }); };
  let r = await runKtmPlans({ outPath: out, fetchImpl, gapMs: 0, listImpl: list, now: () => new Date('2026-12-06T10:00:00Z') });
  assert.deepEqual([r.ok, r.listed, r.count], [true, 2, 1]);
  assert.deepEqual(calls, [KTM_DETAIL('548', 'A')]);
  const d = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(d.items[0].total, 220000);
  r = await runKtmPlans({ outPath: out, fetchImpl, gapMs: 0, listImpl: list, now: () => new Date('2026-12-07T01:00:00Z') });
  assert.equal(r.skipped, true);
  r = await runKtmPlans({ outPath: out, fetchImpl, gapMs: 0, listImpl: async () => { throw new Error('브라우저 없음'); }, now: () => new Date('2026-12-08T10:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).count, 1);
});
