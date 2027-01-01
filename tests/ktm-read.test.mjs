import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKtm, segments, eventCode } from '../lib/interpret/ktm-read.mjs';
import { holdAll } from '../lib/interpret/hold.mjs';

const line = (text, extra = {}) => ({ text, total: null, condition: 'none', ...extra });
const plan = (name, fee, ...lines) => ({ name, fee, cd: 'X', groups: [{ title: '모바일 혜택', lines }] });
const F = line('친구초대ID 입력 시 5천원 X 6개월', { condition: 'friend' });
const ITEMS = [
  plan('키즈 안심 2GB+', 5900, line("이벤트코드 'M' 입력 시 2만원 X 6개월"), F),
  plan('키즈 안심 8GB+', 10900, line("이벤트코드 'M' 입력 시 2.5만원 X 6개월 + 2만원 X 2개월"), F),
  plan('모두다 맘껏 7GB+(쿠팡캐시 5000원)', 18500, line("이벤트코드 'M' 입력 시 2.5만원 x 8개월"), F),
  plan('모두다 맘껏 7GB+(PAY쿠폰 5000P)', 18500, line("이벤트코드 'M' 입력 시 2.5만원 x 8개월"), F),
];
const ex = (title, lines) => ({ title, sections: [{ heading: '', lines }] });

test('금액×개월 구간과 이벤트 코드 읽기', () => {
  assert.deepEqual(segments('2.5만원 X 6개월 + 2만원 X 2개월'), [{ perMonth: 25000, months: 6 }, { perMonth: 20000, months: 2 }]);
  assert.equal(eventCode(["이벤트코드에 '쯔양' 입력하고 가입"]), '쯔양');
  assert.equal(eventCode(['이벤트 코드 M 입력']), 'M');
  assert.equal(eventCode(['아무 글']), null);
});

test('KT M 키즈: 요금·코드 혜택은 공식 요금제 화면에서, 두 구간은 이어서, 키즈 요금제는 계산에서 숨김', () => {
  const r = readKtm(ex('키즈', ['키즈 안심 2GB+', '5,900원', '키즈 안심 8GB+', '10,900원', '이벤트 코드 M 입력', '네이버페이 2.5만원 x 6개월 + 2만원 x 2개월']), { items: ITEMS });
  assert.equal(r.status, 'accept');
  assert.deepEqual(r.read.plans.map((p) => p.fee), [5900, 10900]);
  const cash = r.read.benefits.filter((b) => b.medium === '네이버페이');
  assert.deepEqual(cash.map((b) => b.total), [120000, 150000, 40000]);
  assert.equal(cash[2].after, cash[1].name);
  assert.deepEqual(r.warnings, []);
  const h = holdAll(r.read, { joinDate: '2027-01-02' });
  assert.deepEqual([h.best, h.hidden], [null, 2], '나이가 정해진 요금제는 숨김(하니 님)');
});

test('이름 없이 데이터·요금만 적힌 행사: 덤(쿠팡캐시)으로 하나를 고르고, 못 고르면 넘김', () => {
  const body = ['최대 22GB 무제한', '7GB+최대1Mbps', '18,500원'];
  const r = readKtm(ex('무한 쿠팡! 매월 쿠팡캐시', body), { items: ITEMS });
  assert.deepEqual(r.read.plans.map((p) => p.name), ['모두다 맘껏 7GB+(쿠팡캐시 5000원)']);
  // M마켓 포인트(코드·친구초대)와 쿠팡캐시(매월)를 모두 셈. 코드와 친구초대는 함께 받는 것이라 겹침 경고 없음
  const h = holdAll(r.read, { joinDate: '2027-01-02' }).best;
  assert.deepEqual([h.recommend.avg, h.recommend.months, h.review.length], [9089, 10, 0]);
  const d = readKtm(ex('그냥 행사', body), { items: ITEMS });
  assert.equal(d.status, 'defer');
  assert.ok(d.warnings.some((w) => /하나로 정하지 못함\(2개\)/.test(w)));
});

test('수집기 연결: KT M 행사를 공식 요금제 목록과 함께 읽어 적고, 같은 내용이면 다시 안 적음. 못 읽으면 그대로 둠', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { runListRead, runFreeRead } = await import('../collector/ai-read.mjs');
  const arc = mkdtempSync(join(tmpdir(), 'listread-'));
  const dir = join(arc, 'official', 'ktmmobile');
  mkdirSync(dir, { recursive: true });
  const put = (id, lines, end = '2027-01-15') => writeFileSync(join(dir, `${id}.json`), JSON.stringify({ latest: '2027-01-01', editions: { '2027-01-01': { extracted: { ...ex('행사', lines), start: '2027-01-01', end }, images: [] } } }));
  put('1', ['모두다 맘껏 7GB+(PAY쿠폰 5000P)', '이벤트 코드 M 입력', '18,500원']);
  put('2', ['아무 요금제도 없는 안내 글입니다']);
  put('3', ['모두다 맘껏 7GB+(PAY쿠폰 5000P)'], '2026-12-31');
  const opt = { today: '2027-01-02', ktmItems: ITEMS };
  const a = runListRead(arc, opt);
  assert.deepEqual([a.read, a.same, a.deferred], [['ktmmobile/1'], 0, 1]);
  const ai = JSON.parse(readFileSync(join(dir, '1.json'), 'utf8')).editions['2027-01-01'].ai;
  assert.deepEqual([ai.model, ai.read.plans[0].fee], ['free-rules-1', 18500]);
  runFreeRead(arc, { today: '2027-01-02' });
  assert.deepEqual([runListRead(arc, opt).read, JSON.parse(readFileSync(join(dir, '1.json'), 'utf8')).editions['2027-01-01'].ai.by], [[], 'list']);
});

test('쌀먹에도 있는 진행 중 행사: 공식 판독이 있으면 목록에 더하고 없으면 뺌', async () => {
  const { addSsalmukLive, dropUnreadSs } = await import('../collector/discover.mjs');
  const rec = (extId, endDate) => ({ slug: 'hellomobile', extId, title: 't', startDate: '2026-12-11', endDate, source: { url: 'u', fetchedAt: 'x' } });
  const d = addSsalmukLive({ items: [{ slug: 'hellomobile', extId: '9' }] }, [rec('586', '2027-01-04'), rec('1', '2026-12-31'), rec('9', '2027-01-04')], '2027-01-02');
  assert.deepEqual(d.items.map((e) => [e.extId, Boolean(e.alsoSs)]), [['9', false], ['586', true]]);
  assert.deepEqual(dropUnreadSs(d).items.map((e) => e.extId), ['9']);
  d.items[1].official = { periodMatch: 'same', ai: { plans: [{}], benefits: [{}] } };
  assert.equal(dropUnreadSs(d).items.length, 2);
});
