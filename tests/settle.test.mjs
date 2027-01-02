import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSettle, coreHash, noMoney, acceptEmpty } from '../collector/settle.mjs';
import { allLines, inputHash, runAiRead, pickAiTargets, aiOverview } from '../collector/ai-read.mjs';
import { READ_VERSION, offTopicKind, LOW_VALUE } from '../lib/interpret/reading.mjs';
import { aiPublic } from '../collector/record.mjs';
import { classifyBenefit } from '../lib/interpret/benefit-class.mjs';
import { readKtm } from '../lib/interpret/ktm-read.mjs';

const today = '2027-01-02';
const sec = (heading, ...lines) => ({ heading, lines });
const ex = (title, sections, end = '2027-01-31') => ({ title, start: '2027-01-01', end, sections });
const answer = { version: READ_VERSION, plans: [{ name: 'A', fee: 1000, feeNote: null }], benefits: [], notes: [], warnings: [] };
const aiOf = (e, more) => ({ version: READ_VERSION, model: 'gemini-3.8-flash', inputHash: inputHash(allLines(e), []), at: '2026-12-20T00:00:00Z', state: 'ai', ...more });
function put(arc, slug, id, editions, latest) {
  mkdirSync(join(arc, 'official', slug), { recursive: true });
  writeFileSync(join(arc, 'official', slug, `${id}.json`), JSON.stringify({ slug, extId: id, latest, editions }));
}
const get = (arc, slug, id) => { const d = JSON.parse(readFileSync(join(arc, 'official', slug, `${id}.json`), 'utf8')); return d.editions[d.latest].ai; };
const arcDir = () => mkdtempSync(join(tmpdir(), 'settle-'));

test('이어 쓰기: SK세븐 공통 유의사항만 바뀌면 지난 판독을 씀. 행사 글이 바뀌면 안 씀', () => {
  const arc = arcDir();
  const old = ex('행사', [sec('[12월] 요금제 가입 유의사항', '12월 6일'), sec('이벤트 공통 유의 사항', '3개월 내 해지'), sec('행사 유의사항', '상품권 1만원')]);
  const common = ex('행사', [sec('[1월] 요금제 가입 유의사항', '1월 3일'), sec('이벤트 공통 유의 사항', '90일 이내 해지'), sec('행사 유의사항', '상품권 1만원')]);
  const real = ex('행사', [sec('이벤트 공통 유의 사항', '90일 이내 해지'), sec('행사 유의사항', '상품권 2만원')]);
  const prev = { extracted: old, ai: aiOf(old, { read: answer }) };
  put(arc, 'sk7mobile', 'aa', { o: prev, n: { extracted: common } }, 'n');
  put(arc, 'sk7mobile', 'bb', { o: prev, n: { extracted: real } }, 'n');
  put(arc, 'umobile', 'cc', { o: prev, n: { extracted: common } }, 'n');
  assert.equal(pickAiTargets(arc, { today }).length, 3);
  assert.deepEqual(runSettle(arc, { today }), { carried: ['sk7mobile/aa'], none: [] });
  const a = get(arc, 'sk7mobile', 'aa');
  assert.deepEqual([a.carriedFrom, a.read.plans[0].name, a.at], ['o', 'A', '2026-12-20T00:00:00Z']);
  assert.deepEqual(pickAiTargets(arc, { today }).map((t) => t.key).sort(), ['sk7mobile/bb', 'umobile/cc']);
  assert.deepEqual(runSettle(arc, { today }), { carried: [], none: [] }); // 다시 돌려도 그대로
  assert.equal(coreHash('umobile', old, []), null);
});

test('안내 글: 빈 답을 여러 번 실패로 세지 않음. 금액이 있는 글의 첫 빈 답은 그대로 실패(놓쳤을 수 있음)', async () => {
  assert.equal(noMoney(['통신비 50% 이상 저렴', 'CU 편의점 방문']), true);
  assert.equal(noMoney(['네이버페이 1만원']), false);
  assert.equal(acceptEmpty({ title: '행사', lines: ['1만원'], tries: 1 }), false);
  assert.equal(acceptEmpty({ title: '행사', lines: ['1만원'], tries: 2 }), true);
  const arc = arcDir();
  const err = { error: '판독 답에 요금제·사은품이 하나도 없음', tries: 3, read: null };
  const guide = ex('편의점에서 사기', [sec('본문', '편의점 방문')]);
  const out = ex('친구추천', [sec('안내', '바깥 페이지로 안내하는 행사: https://example.com/a')]);
  put(arc, 'ktmmobile', '1', { n: { extracted: guide, ai: aiOf(guide, err) } }, 'n');
  put(arc, 'hellomobile', '2', { n: { extracted: out } }, 'n');
  const money = ex('사은품', [sec('본문', '네이버페이 1만원')]);
  const plain = ex('새 안내', [sec('본문', '편의점 안내')]);
  put(arc, 'ktmmobile', '3', { n: { extracted: money } }, 'n');
  put(arc, 'ktmmobile', '4', { n: { extracted: plain } }, 'n');
  assert.deepEqual(runSettle(arc, { today }).none.sort(), ['hellomobile/2', 'ktmmobile/1']);
  const r = await runAiRead({ archiveDir: arc, key: 'k', today, gapMs: 0, prepare: () => ({ parts: [], mode: 'none', cleanup() {} }), generateImpl: async () => ({ text: '{"plans":[],"benefits":[]}' }) });
  assert.deepEqual([r.read, r.failed.map((f) => f.key)], [['ktmmobile/4'], ['ktmmobile/3']]);
  assert.equal(aiPublic(get(arc, 'ktmmobile', '4')).none, true);
  assert.equal(aiPublic(get(arc, 'ktmmobile', '3')).none, undefined);
  const o = aiOverview(arc, { today });
  assert.deepEqual([o.pending, o.givenUp.length, o.incomplete.length], [1, 0, 0]);
});

test('유심 가입과 무관한 행사: 종류 이름, 따로 셈. 요금제 사은품 행사는 해당 없음', () => {
  const kinds = { '다이렉트몰 이용후기 작성 시 N페이 20만원 기회!': '후기 이벤트', '집에서 유심 받고 간편하게 개통까지! 유심 배송 안내': '유심 구매·배송 안내', '1분 간편 신청하면 무료 데이터 20GB': '추가 데이터', '워치 단독으로 전화, 카톡까지!': '워치 요금제' };
  for (const [t, k] of Object.entries(kinds)) { assert.ok(offTopicKind(t), t); if (k) assert.equal(offTopicKind(t), k); }
  for (const t of ['통신비 다이어트 끝판왕! 초절약 초저가 특가전', '배송비도 아끼고 Npay도 챙기는 간편유심 프로모션', 'LTE/5G 데이터 쿠폰 20GB X 3회 무료 제공', '[롱타임] 대용량 요금제 4종, 48만원 대용량 혜택!', '교통비 절약하는 이즐 K-패스 요금제']) assert.ok(!LOW_VALUE.test(t), t);
  const arc = arcDir();
  put(arc, 'sk7mobile', 'x', { n: { extracted: ex('로밍 요금제 출시', [sec('본문', '1만원')]) } }, 'n');
  put(arc, 'sk7mobile', 'y', { n: { extracted: ex('사은품', [sec('본문', '1만원')]) } }, 'n');
  const o = aiOverview(arc, { today });
  assert.deepEqual([o.pending, o.low], [1, 1]);
});

test('KT M 요금제 화면에 없는 요금제(934 초알뜰): 행사 글의 표로 읽고 배너 상품은 따로', () => {
  const L = ['초알뜰 핫딜 0원 이벤트', '3만원(3대 마트 쿠폰 + 네이버페이 포인트)', '데이터 2GB', '월 2,900원', '초알뜰 1GB/100분', '데이터:1GB', '음성:100분', '문자:100건', '월 2,900원', '초알뜰 2GB/100분', '데이터:2GB', '음성:100분', '문자:100건', '월 3,900원'];
  const r = readKtm({ title: '초저가', sections: [{ heading: '본문', lines: L }] }, { items: [{ name: '모두다 맘껏 11GB+', fee: 33000, groups: [] }] });
  assert.equal(r.status, 'accept');
  assert.deepEqual(r.read.plans.map((p) => [p.name, p.fee]), [['초알뜰 핫딜 2GB', 2900], ['초알뜰 1GB/100분', 2900], ['초알뜰 2GB/100분', 3900]]);
  assert.deepEqual(r.read.benefits.map((b) => [b.total, b.plans, classifyBenefit(b).cls]), [[30000, ['초알뜰 핫딜 2GB'], 'conditional']]);
  assert.equal(readKtm({ title: 'x', sections: [{ heading: '본문', lines: ['월 7,700원'] }] }, { items: [] }).status, 'defer');
});
