// 서버 판독(collector/ai-read.mjs) 시험 — 가짜 AI·가짜 이미지 준비로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pickAiTargets, runAiRead, allLines, aiSummaryText } from '../collector/ai-read.mjs';
import { officialSummary } from '../collector/record.mjs';
import { READ_VERSION } from '../lib/interpret/reading.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'airead-test-'));
  const img = 'snapshots/official-img/hellomobile/aa.png';
  mkdirSync(join(dir, 'snapshots/official-img/hellomobile'), { recursive: true });
  writeFileSync(join(dir, img), Buffer.alloc(20000, 1));
  const ed = (start, end) => ({ extracted: { title: `타임딜 ${start}`, start, end, sections: [{ heading: '유의사항', lines: ['네이버페이 3.5만원 6개월', '  지급 매월 23일 '] }], images: ['https://x/1.png'] }, read: { version: 'official-3', conditions: [], payouts: [], targets: [], expiries: [], sectionBrands: [] }, images: [{ url: 'https://x/1.png', sha: 'aa', bytes: 20000, file: img }] });
  mkdirSync(join(dir, 'official/hellomobile'), { recursive: true });
  mkdirSync(join(dir, 'official/umobile'), { recursive: true });
  writeFileSync(join(dir, 'official/hellomobile/9151.json'), JSON.stringify({ slug: 'hellomobile', extId: '9151', status: 'ok', latest: '2026-12-03', editions: { '2026-12-03': ed('2026-12-03', '2026-12-10') } }));
  writeFileSync(join(dir, 'official/hellomobile/1000.json'), JSON.stringify({ slug: 'hellomobile', extId: '1000', status: 'ok', latest: '2026-11-01', editions: { '2026-11-01': ed('2026-11-01', '2026-11-30') } })); // 끝난 행사
  writeFileSync(join(dir, 'official/umobile/12713.json'), JSON.stringify({ slug: 'umobile', extId: '12713', status: 'ok', latest: '2026-12-01', editions: { '2026-12-01': ed('2026-12-01', '2026-12-08') } }));
  return dir;
}
const ANSWER = JSON.stringify({ plans: [{ name: '유심 9GB', fee: 16900, feeNote: '월 통신비 16,900원' }], benefits: [{ name: '네이버페이', medium: '네이버페이', perMonth: 35000, months: 6, plans: 'all', condition: 'none', when: '매월 23일' }], notes: [] });
const fakePrepare = () => ({ mode: 'sliced', parts: [{ mime: 'image/jpeg', data: Buffer.from('x') }], cleanup: () => {} });

test('판독 대상: 끝난 행사 빼고, 빨리 끝나는 행사 먼저(01-02), 끝나는 날이 같으면 통신사 순', () => {
  const dir = fixture();
  // 유모바일 12-08 종료가 헬로 12-10 종료보다 먼저(전에는 통신사 순이 먼저라 마감 전에 못 읽는 일이 생김)
  const t = pickAiTargets(dir, { today: '2026-12-05' });
  assert.deepEqual(t.map((x) => x.key), ['umobile/12713', 'hellomobile/9151']);
  const p = join(dir, 'official/umobile/12713.json');
  const d = JSON.parse(readFileSync(p, 'utf8')); d.editions['2026-12-01'].extracted.end = '2026-12-10'; writeFileSync(p, JSON.stringify(d));
  assert.deepEqual(pickAiTargets(dir, { today: '2026-12-05', priorityKeys: new Set(['umobile/12713']) }).map((x) => x.key), ['hellomobile/9151', 'umobile/12713']);
  // 사은품과 무관해 보이는 제목은 빨리 끝나도 맨 뒤
  d.editions['2026-12-01'].extracted.end = '2026-12-06'; d.editions['2026-12-01'].extracted.title = '중고폰 구매 이벤트'; writeFileSync(p, JSON.stringify(d));
  assert.deepEqual(pickAiTargets(dir, { today: '2026-12-05' }).map((x) => x.key), ['hellomobile/9151', 'umobile/12713']);
  assert.deepEqual(allLines({ sections: [{ lines: ['  a  b ', 'x', ''] }] }), ['a b']);
});

test('판독 결과는 회차의 ai 칸에 저장, 같은 입력이면 다시 읽지 않음, 공개 요약에 실림', async () => {
  const dir = fixture();
  let calls = 0;
  const gen = async ({ parts, models }) => { calls++; assert.equal(models[0], 'gemini-3.8-flash'); assert.ok(parts[0].text.includes('네이버페이 3.5만원')); assert.equal(parts[1].inline_data.mime_type, 'image/jpeg'); return { text: ANSWER, model: models[0], raw: { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } } }; };
  const r = await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', generateImpl: gen, prepare: fakePrepare, gapMs: 0, now: () => new Date('2026-12-05T00:00:00Z') });
  assert.deepEqual(r.read.sort(), ['hellomobile/9151', 'umobile/12713']);
  assert.equal(r.tokens.in, 200);
  const d = JSON.parse(readFileSync(join(dir, 'official/hellomobile/9151.json'), 'utf8'));
  const ai = d.editions['2026-12-03'].ai;
  assert.equal(ai.version, READ_VERSION);
  assert.equal(ai.read.plans[0].fee, 16900);
  assert.equal(ai.input.images, 1);
  // 두 번째 실행: 같은 판·모델·입력 → 읽지 않음
  const r2 = await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', generateImpl: gen, prepare: fakePrepare, gapMs: 0 });
  assert.equal(r2.read.length, 0);
  assert.equal(calls, 2);
  // 공개 요약(앱 자료)에 판독이 실림
  const s = officialSummary({ slug: 'hellomobile', extId: '9151', startDate: '2026-12-03', endDate: '2026-12-10' }, d);
  assert.equal(s.ai.state, 'ai');
  assert.equal(s.ai.plans[0].name, '유심 9GB');
  assert.equal(s.ai.benefits[0].condition, 'none');
  assert.match(aiSummaryText(r), /2건 완료/);
});

test('구글 서버가 바쁘면 그 행사를 맨 뒤로(01-02): 다른 행사를 먼저 읽고, 요청이 남을 때만 한 번 더', async () => {
  const busy = () => Object.assign(new Error('Google 서버 바쁨(503)'), { status: 503, kind: 'http' });
  const ok = ({ models }) => ({ text: ANSWER, model: models[0], raw: {} });
  const nameOf = (parts) => (parts[0].text.includes('2026-12-01') ? 'umobile' : 'hello');
  // 첫 행사(유모바일)가 한 번 바쁨 → 헬로 먼저 → 유모바일 다시 성공
  let order = [];
  let dir = fixture();
  let r = await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', gapMs: 0, prepare: fakePrepare, generateImpl: async (q) => { order.push(nameOf(q.parts)); if (order.length === 1) throw busy(); return ok(q); } });
  assert.deepEqual(order, ['umobile', 'hello', 'umobile']);
  assert.deepEqual([r.read.length, r.failed.length, r.waiting, r.requests], [2, 0, 0, 3]);
  // 요청 수(max)를 넘기지 않음: 다시 보낼 몫이 없으면 실패로 남기고 다음 수집에서
  order = []; dir = fixture();
  r = await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', max: 2, gapMs: 0, prepare: fakePrepare, generateImpl: async (q) => { order.push(nameOf(q.parts)); if (order.length === 1) throw busy(); return ok(q); } });
  assert.deepEqual(order, ['umobile', 'hello']);
  assert.deepEqual([r.read, r.failed.map((f) => f.key), r.requests], [['hellomobile/9151'], ['umobile/12713'], 2]);
  assert.deepEqual(pickAiTargets(dir, { today: '2026-12-05' }).map((x) => [x.key, x.retry]), [['umobile/12713', true]]);
  // 바쁨은 행사 탓이 아니라 요청 6번까지, 답이 이상한 실패는 3번까지
  dir = fixture(); let calls = 0;
  for (let i = 0; i < 6; i++) await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', gapMs: 0, prepare: fakePrepare, generateImpl: async () => { calls++; throw busy(); } });
  assert.equal(calls, 12);
  dir = fixture(); calls = 0;
  for (let i = 0; i < 6; i++) await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', gapMs: 0, prepare: fakePrepare, generateImpl: async ({ models }) => { calls++; return { text: '모르겠음', model: models[0], raw: {} }; } });
  assert.equal(calls, 6);
});

test('지난 판독 이어 쓰기(01-02): 기간만 바뀌면 그대로, 조건 문구만 바뀌면 경고와 함께, 금액·그림이 바뀌거나 애매하면 안 함', async () => {
  const { runReuse, reuseSummaryText } = await import('../collector/ai-reuse.mjs');
  const today = '2026-12-12';
  const make = async (edit = () => {}, editOld = () => {}) => {
    const dir = fixture();
    const p = join(dir, 'official/hellomobile/9151.json');
    const d0 = JSON.parse(readFileSync(p, 'utf8'));
    d0.editions['2026-12-03'].extracted.sections[0].lines.push('12월 6일 일요일은 지급하지 않습니다.', '3개월 내 해지 이력이 있을 경우 혜택이 제공되지 않습니다.');
    writeFileSync(p, JSON.stringify(d0));
    await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', gapMs: 0, prepare: fakePrepare, generateImpl: async ({ models }) => ({ text: ANSWER, model: models[0], raw: {} }) });
    const d = JSON.parse(readFileSync(p, 'utf8'));
    const { ai, ...rest } = structuredClone(d.editions['2026-12-03']);
    const ed = { ...rest, extracted: { ...rest.extracted, start: '2026-12-11', end: '2026-12-20' } };
    edit(ed); editOld(d.editions['2026-12-03']);
    d.editions['2026-12-11'] = ed; d.latest = '2026-12-11';
    writeFileSync(p, JSON.stringify(d));
    const r = runReuse(dir, { today, now: () => new Date('2026-12-12T00:00:00Z') });
    return { dir, r, ai: JSON.parse(readFileSync(p, 'utf8')).editions['2026-12-11'].ai };
  };
  const lines = (ed) => ed.extracted.sections[0].lines;
  let x = await make();
  assert.deepEqual(x.r, { same: ['hellomobile/9151'], near: [] });
  assert.equal(x.ai.read.plans[0].fee, 16900);
  assert.equal(x.ai.reused.edition, '2026-12-03');
  assert.match(x.ai.read.notes.at(-1), /2026-12-03 시작.*똑같음/);
  assert.equal(pickAiTargets(x.dir, { today }).length, 0, 'Gemini 대상에서 빠짐');
  assert.match(reuseSummaryText(x.r), /1건 · 내용 똑같음 1/);
  // 날짜만 바뀐 줄은 경고 없이, 해지 조건은 경고로
  x = await make((ed) => { lines(ed)[2] = '12월 13일 일요일은 지급하지 않습니다.'; lines(ed)[3] = '90일 이내 해지 이력이 있을 경우 혜택이 제공되지 않습니다.'; });
  assert.deepEqual(x.r.near, ['hellomobile/9151']);
  assert.deepEqual(x.ai.read.warnings.filter((w) => /달라진 문구/.test(w)), ['지난 기간과 달라진 문구: 90일 이내 해지 이력이 있을 경우 혜택이 제공되지 않습니다.']);
  // 금액 / 지급 수단 / 그림이 바뀌면 안 함
  for (const edit of [(ed) => { lines(ed)[0] = '네이버페이 3만원 6개월'; }, (ed) => { lines(ed)[0] = '상품권 3.5만원 6개월'; }, (ed) => { ed.images[0].sha = 'bb'; }, (ed) => { lines(ed).push('추가로 유심 무료'); }]) {
    x = await make(edit);
    assert.deepEqual([x.r.same.length + x.r.near.length, x.ai], [0, undefined]);
  }
  // 지난 판독이 불완전하거나, 다시 쓴 판독이거나, 없어진 날짜를 말하면 안 함
  for (const old of [(e) => { e.ai.read.plans[0].fee = null; e.ai.read.benefits = []; }, (e) => { e.ai.reused = { kind: 'same' }; }, (e) => { e.ai.read.benefits[0].when = '12월 31일 지급'; }]) {
    x = await make(() => {}, old);
    assert.equal(x.r.same.length + x.r.near.length, 0);
  }
});

test('한도 초과(429)면 그 자리에서 멈춤, 기록·시도 횟수는 그대로라 몇 번을 막혀도 다음 실행에서 다시 시도', async () => {
  const dir = fixture();
  const err = Object.assign(new Error('한도 초과'), { kind: 'quota' });
  for (let i = 0; i < 5; i++) {
    const r = await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', generateImpl: async () => { throw err; }, prepare: fakePrepare, gapMs: 0 });
    assert.equal(r.failed.length, 0);
    assert.match(r.stopped, /quota/);
  }
  const t = pickAiTargets(dir, { today: '2026-12-05' });
  assert.equal(t.length, 2);
  assert.ok(!t.some((x) => x.retry));
});

test('키가 없으면 아무것도 하지 않음', async () => {
  const r = await runAiRead({ archiveDir: fixture(), key: null, today: '2026-12-05' });
  assert.equal(r.read.length, 0);
  assert.match(r.stopped, /키 없음/);
});

test('수집 상태 경고: sitemap 실패·목록 0건·공식 모두 실패·판독 한도', async () => {
  const { buildHealth } = await import('../collector/collect.mjs');
  const h = buildHealth({
    sitemap: '실패: http HTTP 503', picked: 2, failed: ['a', 'b'],
    discover: { sources: [{ ok: true, carrier: '헬로모바일', listed: 0, warn: '0건 — 사이트 구조가 바뀌었을 수 있음' }, { ok: false, carrier: '유모바일', error: 'HTTP 410' }] },
    official: { picked: 4, ok: [], readFail: ['x'], fetchFail: ['y', 'z', 'w'] },
    ai: { stopped: 'quota: 한도 초과', read: ['a'], failed: [{}], waiting: 5 },
  }, { now: new Date('2026-12-05T10:00:00Z') });
  const t = h.warnings.map((x) => `${x.level}:${x.text}`).join('\n');
  assert.match(t, /warn:쌀먹 목록\(sitemap\) 받기 실패/);
  assert.match(t, /모두 못 읽음/);
  assert.match(t, /헬로모바일 공식 목록 0건/);
  assert.match(t, /유모바일 공식 목록 확인 실패/);
  assert.match(t, /공식 페이지 4건을 모두 못 읽음/);
  assert.match(t, /info:서버 판독: 무료 하루 한도/);
  assert.equal(h.checkedAt, '2026-12-05T10:00:00.000Z');
  assert.equal(buildHealth({ sitemap: '행사 31건', picked: 0, failed: [] }).warnings.length, 0);
});

test('대기 수: 한도로 중간에 멈추면 못 읽은 건도 대기로 셈(한 번에 읽는 수 안쪽이라도)', async () => {
  const dir = fixture();
  let n = 0;
  const gen = async ({ models }) => { if (n++ >= 1) throw Object.assign(new Error('한도 초과'), { kind: 'quota' }); return { text: ANSWER, model: models[0], raw: {} }; };
  const r = await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', max: 20, generateImpl: gen, prepare: fakePrepare, gapMs: 0 });
  assert.equal(r.read.length, 1);
  assert.equal(r.waiting, 1); // 예전: 대상 2건 − 한 번에 20건 → 0건으로 나옴
  const { buildHealth } = await import('../collector/collect.mjs');
  assert.match(buildHealth({ picked: 0, failed: [], ai: r }).warnings[0].text, /대기 1건/);
  // 한 번에 읽는 수를 넘는 건도 그대로 셈
  const r2 = await runAiRead({ archiveDir: fixture(), key: 'k', today: '2026-12-05', max: 1, generateImpl: async ({ models }) => ({ text: ANSWER, model: models[0], raw: {} }), prepare: fakePrepare, gapMs: 0 });
  assert.equal(r2.waiting, 1);
});

test('판독 상태 집계: 대기(시도 남은 실패 포함)·여러 번 실패(포기)·요금·현금성 금액이 모두 빈 판독(불완전) → 수집 상태 경고', async () => {
  const { aiOverview, inputHash, usableImages, AI_MAX_TRIES } = await import('../collector/ai-read.mjs');
  const { buildHealth } = await import('../collector/collect.mjs');
  const dir = fixture();
  const set = (path, fn) => { const p = join(dir, path); const d = JSON.parse(readFileSync(p, 'utf8')); fn(d.editions[d.latest], d); writeFileSync(p, JSON.stringify(d)); };
  const hashOf = (ed) => inputHash(allLines(ed.extracted), usableImages(dir, ed));
  // 헬로 9151: 판독됐지만 요금·현금성 금액이 모두 빔 → 불완전
  set('official/hellomobile/9151.json', (ed) => { ed.ai = { version: READ_VERSION, model: 'gemini-3.8-flash', inputHash: hashOf(ed), read: { plans: [{ name: '유심', fee: null }], benefits: [{ name: '네이버페이', medium: '네이버페이', total: null }, { name: '정수기', medium: '현물', total: 300000 }] } }; });
  // 유모바일 12713: 같은 입력으로 3번 실패 → 포기
  set('official/umobile/12713.json', (ed) => { ed.ai = { version: READ_VERSION, model: 'gemini-3.8-flash', inputHash: hashOf(ed), read: null, error: '시간 초과(180초)', tries: AI_MAX_TRIES }; });
  let o = aiOverview(dir, { today: '2026-12-05' });
  assert.equal(o.pending, 0);
  assert.deepEqual(o.incomplete.map((x) => x.key), ['hellomobile/9151']);
  assert.deepEqual(o.givenUp.map((x) => x.key), ['umobile/12713']);
  const t = buildHealth({ picked: 0, failed: [], ai: { stopped: null, read: [], failed: [], waiting: 0 }, aiState: o }).warnings.map((x) => `${x.level}:${x.text}`).join('\n');
  assert.match(t, /warn:판독 불완전 1건: .*hellomobile\/9151 타임딜/);
  assert.match(t, /info:서버 판독: 1건은 같은 내용으로 여러 번 실패/);
  assert.doesNotMatch(t, /판독 대기/);
  // 시도 횟수가 남은 실패는 대기로 셈, 금액 하나라도 있으면 불완전 아님, 사은품 무관 제목은 불완전에서 뺌
  set('official/umobile/12713.json', (ed) => { ed.ai.tries = 1; });
  set('official/hellomobile/9151.json', (ed) => { ed.ai.read.benefits[0].total = 210000; });
  o = aiOverview(dir, { today: '2026-12-05' });
  assert.equal(o.pending, 1);
  assert.equal(o.incomplete.length, 0);
  assert.match(buildHealth({ picked: 0, failed: [], ai: { stopped: 'quota: 한도', read: [], failed: [], waiting: 0 }, aiState: o }).warnings[0].text, /판독 대기 1건/);
  assert.match(buildHealth({ picked: 0, failed: [], ai: { stopped: null, read: ['a'], failed: [], waiting: 0 }, aiState: o }).warnings[0].text, /info|판독 대기 1건/);
  set('official/hellomobile/9151.json', (ed, d) => { ed.ai.read.benefits[0].total = null; ed.extracted.title = '중고폰 구매 이벤트'; });
  assert.equal(aiOverview(dir, { today: '2026-12-05' }).incomplete.length, 0);
});

// ── 무료 판독(12-12): 글자만으로 읽히는 행사는 Gemini 없이 ──
import { runFreeRead, freeSummaryText } from '../collector/ai-read.mjs';
import { freeRead, FREE_MODEL } from '../lib/interpret/free-read.mjs';

const SK7_SECTIONS = [{ heading: '[12월] 무제한 요금제 코드 프로모션 이벤트 유의사항', lines: [
  '신세계 상품권 20만원 (2만원 X 10개월) : 7GB+ 이상 요금제 총 3종',
  'LTE 유심 (7GB+/통화맘껏), 5G 유심 (110GB+/통화맘껏), 번개 유심 15GB+',
  '이벤트 대상 요금제: 1만원 미만 요금제 2종',
  'LTE 유심 (1GB/100분), 5G 유심 (3GB/200분)',
  '사은품: 신세계 상품권 10만원 (1만원 X 10개월)' ] }];

test('무료 판독기 SK세븐: 사은품(1회×횟수)·대상 요금제 목록을 그대로, N종≠목록이면 경고', () => {
  const r = freeRead('sk7mobile', { sections: SK7_SECTIONS });
  assert.equal(r.status, 'accept');
  assert.equal(r.read.plans.length, 5);
  assert.deepEqual(r.read.benefits.map((b) => [b.medium, b.perMonth, b.months, b.total, b.plans.length]), [['상품권', 20000, 10, 200000, 3], ['상품권', 10000, 10, 100000, 2]]);
  const bad = freeRead('sk7mobile', { sections: [{ heading: 'x', lines: ['신세계 상품권 20만원 (2만원 X 10개월) : 총 4종', 'LTE 유심 (7GB+/통화맘껏), 5G 유심 (110GB+/통화맘껏)'] }] });
  assert.equal(bad.status, 'accept');
  assert.match(bad.warnings.join(), /4인데 목록은 2개/);
  assert.equal(freeRead('hellomobile', { sections: SK7_SECTIONS }).status, 'defer'); // 헬로는 아직 무료 판독기 없음 → Gemini
});

test('runFreeRead: 받아들이면 ai에 무료 판독(Gemini 대상에서 빠짐), 같은 입력의 Gemini 요금은 이름이 같으면 채움, 불일치 넘김은 Gemini 경고로', async () => {
  const dir = fixture();
  mkdirSync(join(dir, 'official/sk7mobile'), { recursive: true });
  const gemRead = { version: READ_VERSION, plans: [{ name: '5G 유심 (110GB+/통화맘껏)', fee: 41500, feeNote: '41,500원' }], benefits: [], notes: [], warnings: [] };
  const sk7 = { slug: 'sk7mobile', extId: 'abc', status: 'ok', latest: '2026-12-01', editions: { '2026-12-01': { extracted: { title: '무제한', start: '2026-12-01', end: '2026-12-31', sections: SK7_SECTIONS, images: [] }, images: [] } } };
  writeFileSync(join(dir, 'official/sk7mobile/abc.json'), JSON.stringify(sk7));
  // 먼저 Gemini로 읽힌 상태를 만들고(같은 입력), 무료 판독이 요금을 이어받는지
  const t0 = pickAiTargets(dir, { today: '2026-12-05' }).find((t) => t.key === 'sk7mobile/abc');
  const rec = JSON.parse(readFileSync(join(dir, 'official/sk7mobile/abc.json'), 'utf8'));
  rec.editions['2026-12-01'].ai = { version: READ_VERSION, inputHash: t0.hash, model: 'gemini-3.8-flash', at: 'x', read: gemRead };
  writeFileSync(join(dir, 'official/sk7mobile/abc.json'), JSON.stringify(rec));
  // 유모바일 HTML형인데 카드와 유의사항이 다름 → 넘김 + 불일치 기록
  const um = { slug: 'umobile', extId: '1', status: 'ok', latest: '2026-12-01', editions: { '2026-12-01': { extracted: { title: 'N페이', start: '2026-12-01', end: '2026-12-31', images: [], sections: [
    { heading: '본문(이미지 설명)', lines: ['데이터 걱정 없이 쓰는 분께 추천 데이터플러스 (7GB+/통화기본) 통화 기본제공. 월 25,000원에서 월 17,500원. N페이 2만원 X 7개월'] },
    { heading: '혜택 유의사항', lines: ['- 데이터플러스 (7GB+/통화기본) : N페이 17.5만원 (2.5만원 x 7개월)'] }] }, images: [] } } };
  writeFileSync(join(dir, 'official/umobile/1.json'), JSON.stringify(um));
  const r = runFreeRead(dir, { today: '2026-12-05', now: () => new Date('2026-12-05T00:00:00Z') });
  assert.deepEqual(r.read, ['sk7mobile/abc']);
  assert.equal(r.filled, 1);
  assert.deepEqual(r.flagged, ['umobile/1']);
  const ed = JSON.parse(readFileSync(join(dir, 'official/sk7mobile/abc.json'), 'utf8')).editions['2026-12-01'];
  assert.equal(ed.ai.model, FREE_MODEL);
  assert.equal(ed.ai.read.plans.find((p) => p.name === '5G 유심 (110GB+/통화맘껏)').fee, 41500);
  assert.equal(ed.ai.read.plans.find((p) => p.name === 'LTE 유심 (7GB+/통화맘껏)').fee, null);
  assert.ok(!pickAiTargets(dir, { today: '2026-12-05' }).some((t) => t.key === 'sk7mobile/abc')); // Gemini 건너뜀
  assert.ok(pickAiTargets(dir, { today: '2026-12-05' }).some((t) => t.key === 'umobile/1')); // 넘긴 건 Gemini 차례
  // 같은 입력이면 다시 안 함
  assert.equal(runFreeRead(dir, { today: '2026-12-05' }).read.length, 0);
  // 넘긴 행사를 Gemini가 읽으면 불일치 경고가 붙음
  const gen = async ({ models }) => ({ text: JSON.stringify({ plans: [{ name: '데이터플러스 (7GB+/통화기본)', fee: 17500 }], benefits: [{ name: 'N페이', medium: '네이버페이', perMonth: 25000, months: 7, plans: 'all', condition: 'none' }] }), model: models[0], raw: {} });
  await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', max: 20, generateImpl: gen, prepare: fakePrepare, gapMs: 0 });
  const umEd = JSON.parse(readFileSync(join(dir, 'official/umobile/1.json'), 'utf8')).editions['2026-12-01'];
  assert.match(umEd.ai.read.warnings.join(), /페이지 안 불일치\(무료 판독 확인\): '데이터플러스/);
  assert.match(freeSummaryText(r), /무료 판독\(free-rules-1, Gemini 안 씀\): 1건\(요금 1개는 Gemini 판독에서\), 넘김 2, 페이지 안 불일치 1건\(umobile\/1\)/);
});

test('판독 답 요금제·대상 요금제 목록을 20개에서 자르지 않음(SK세븐 47~114개)', async () => {
  const { parseReadResponse } = await import('../lib/interpret/reading.mjs');
  const names = Array.from({ length: 50 }, (_, i) => `요금제 ${i + 1}`);
  const r = parseReadResponse(JSON.stringify({ plans: names.map((n) => ({ name: n, fee: 10000 })), benefits: [{ name: '상품권', medium: '상품권', perMonth: 10000, months: 10, plans: names, condition: 'none' }] }));
  assert.equal(r.plans.length, 50);
  assert.equal(r.benefits[0].plans.length, 50);
});

test('무료 판독: 입력이 바뀌어도 같은 회차 Gemini 판독의 요금은 geminiFees로 남겨 이어받음, 바깥 페이지 안내뿐인 회차는 Gemini 대상 아님', async () => {
  const { nothingToRead } = await import('../collector/ai-read.mjs');
  assert.equal(nothingToRead(['바깥 페이지로 안내하는 행사: https://x/mgm'], []), true);
  assert.equal(nothingToRead(['바깥 페이지로 안내하는 행사: https://x/mgm'], ['a.png']), false);
  const dir = fixture();
  mkdirSync(join(dir, 'official/sk7mobile'), { recursive: true });
  const sk7 = { slug: 'sk7mobile', extId: 'b', status: 'ok', latest: '2026-12-01', editions: { '2026-12-01': { extracted: { title: 'x', start: '2026-12-01', end: '2026-12-31', sections: SK7_SECTIONS, images: [] }, images: [],
    ai: { version: READ_VERSION, inputHash: 'old-input', model: 'gemini-3.8-flash', at: 'x', read: { version: READ_VERSION, plans: [{ name: 'LTE 유심 (1GB/100분)', fee: 3300, feeNote: null }], benefits: [], notes: [], warnings: [] } } } } };
  writeFileSync(join(dir, 'official/sk7mobile/b.json'), JSON.stringify(sk7));
  const r = runFreeRead(dir, { today: '2026-12-05' });
  assert.equal(r.filled, 1);
  const ed = JSON.parse(readFileSync(join(dir, 'official/sk7mobile/b.json'), 'utf8')).editions['2026-12-01'];
  assert.equal(ed.ai.read.plans.find((p) => p.name === 'LTE 유심 (1GB/100분)').fee, 3300);
  assert.equal(ed.geminiFees['LTE 유심 (1GB/100분)'].fee, 3300);
});

test('SK세븐 요금제 목록(그린 화면)으로 무료 판독 빈 요금 채움 — 할인가는 마지막 가격, 같은 이름 요금이 둘이면 안 씀', async () => {
  const { parseSk7PlanList } = await import('../lib/interpret/free-read.mjs');
  const html = `<ul><li><p>월 체감 0원</p><p>[셀프] LTE 유심 (7GB+)</p><span>48,400</span><span>원</span><span>16,900</span><span>원</span><p>지금 가입 시 최대</p></li>
    <li><p>LTE 유심 (1GB/100분)</p><p>1GB</p><p>100분</p><span>월</span><span>3,300</span><span>원</span><p>혜택 제공</p></li>
    <li><p>LTE 유심 (7GB+/통화맘껏)</p><span>월</span><span>18,000</span><span>원</span></li><li><p>LTE 유심 (7GB+/통화맘껏)</p><span>월</span><span>43,100</span><span>원</span></li></ul>`;
  const m = parseSk7PlanList(html);
  assert.deepEqual(m.get('[셀프] LTE 유심 (7GB+)'), { fee: 16900, list: 48400 });
  assert.equal(m.get('LTE 유심 (1GB/100분)').fee, 3300);
  assert.equal(m.has('LTE 유심 (7GB+/통화맘껏)'), false);
  const dir = fixture();
  mkdirSync(join(dir, 'official/sk7mobile'), { recursive: true });
  mkdirSync(join(dir, 'snapshots/plan-pages/sk7mobile/usim'), { recursive: true });
  const { gzipSync } = await import('node:zlib');
  writeFileSync(join(dir, 'snapshots/plan-pages/sk7mobile/usim/2026-12-13-rendered-abc.html.gz'), gzipSync(html));
  mkdirSync(join(dir, 'state'), { recursive: true });
  writeFileSync(join(dir, 'state/plan-pages.json'), JSON.stringify({ pages: { 'sk7mobile/usim': { sha: 'abc', file: 'snapshots/plan-pages/sk7mobile/usim/2026-12-13-rendered-abc.html.gz' } } }));
  const sk7 = { slug: 'sk7mobile', extId: 'c', status: 'ok', latest: '2026-12-01', editions: { '2026-12-01': { extracted: { title: 'x', start: '2026-12-01', end: '2026-12-31', sections: SK7_SECTIONS, images: [] }, images: [] } } };
  writeFileSync(join(dir, 'official/sk7mobile/c.json'), JSON.stringify(sk7));
  const r = runFreeRead(dir, { today: '2026-12-05' });
  assert.equal(r.listFilled, 1);
  const ed = JSON.parse(readFileSync(join(dir, 'official/sk7mobile/c.json'), 'utf8')).editions['2026-12-01'];
  assert.equal(ed.ai.read.plans.find((p) => p.name === 'LTE 유심 (1GB/100분)').fee, 3300);
  assert.match(ed.ai.read.notes.join(), /SK세븐 요금제 목록 화면\(2026-12-13\)/);
  assert.equal(ed.ai.planList, 'abc');
});

test('헬로 요금제 목록 대조: 이름이 같은 요금제의 빈 요금만 채우고, 다르면 덮어쓰지 않고 경고 + 프로모션 코드 혜택 대상·금액 대조', async () => {
  const { runPlanListCheck, planListSummaryText } = await import('../collector/ai-read.mjs');
  const { parseHelloPlanList } = await import('../lib/interpret/free-read.mjs');
  const item = (code, name, fee, gifts, extra = '') => `<li class="list-item is-inview" id="list-item"><div class="info-wrap" data-ga4-item-id="${code}"><div class="plan-rate-wrap"><div class="plan-rate-name">${name}</div><div class="plan-badge-wrap"><p class="complex">U+결합할인</p></div></div>${extra}<div class="price"><span class="type">평생요금</span><div class="m-price"> 월<span class="num" id="priceNum">${fee}</span><span class="won">원</span></div></div></div><div class="gift-wrap"><ul class="gift-list"><li class="item"><div class="gift-title" data-gubun="B" data-price="0" data-title=""><p class="text">지금 가입 시 최대 혜택</p></div><div class="gift-info"><ul>${gifts.map(([t, n]) => `<li data-imgpath="x" data-imgalt="" data-text="${t}" data-price="${n}">${t}</li>`).join('')}</ul></div></li></ul></div></li>`;
  const html = `<ul>${item('PDLB000332', '쿠폰팩 유심 11GB', '35,730', [['친구추천 혜택', 90000], ['프로모션 코드 [셀프개통] 입력 혜택', 120000], ['쿠폰팩 혜택', 120000], ['hy 프레딧 할인쿠폰&amp;야쿠르트 무료교환쿠폰', 20000]])}`
    + `${item('PDLB000300', '쿠폰팩 유심 15GB', '24,800', [['프로모션 코드 입력 혜택', 120000], ['쿠폰팩 혜택', 120000]], '<span class="step">7개월 후 31,900원</span>')}`
    + `${item('PDLB000334', '쿠폰팩 유심 1GB', '9,900', [['친구추천 가입 혜택', 90000], ['쿠폰팩 혜택', 120000], ['3개월 내 휴대폰 개통 시 사용 가능한 쿠폰 증정', 'null']])}</ul>`;
  const m = parseHelloPlanList(html);
  assert.deepEqual([...m.values()].map((p) => [p.name, p.fee, p.step, p.code]), [['쿠폰팩 유심 11GB', 35730, null, 'PDLB000332'], ['쿠폰팩 유심 15GB', 24800, '7개월 후 31,900원', 'PDLB000300'], ['쿠폰팩 유심 1GB', 9900, null, 'PDLB000334']]);
  assert.deepEqual(m.get('쿠폰팩유심11GB').gifts[3], { text: 'hy 프레딧 할인쿠폰&야쿠르트 무료교환쿠폰', price: 20000 });
  assert.equal(m.get('쿠폰팩유심1GB').gifts[2].price, null);
  const dir = fixture();
  mkdirSync(join(dir, 'official/hellomobile'), { recursive: true });
  mkdirSync(join(dir, 'snapshots/plan-pages/hellomobile/usim'), { recursive: true });
  mkdirSync(join(dir, 'state'), { recursive: true });
  const { gzipSync } = await import('node:zlib');
  writeFileSync(join(dir, 'snapshots/plan-pages/hellomobile/usim/2026-12-13-rendered-h1.html.gz'), gzipSync(html));
  writeFileSync(join(dir, 'state/plan-pages.json'), JSON.stringify({ pages: { 'hellomobile/usim': { sha: 'h1', file: 'snapshots/plan-pages/hellomobile/usim/2026-12-13-rendered-h1.html.gz' } } }));
  const read = {
    version: READ_VERSION,
    plans: [{ name: '쿠폰팩 유심 11GB', fee: 35720, feeNote: null }, { name: '쿠폰팩 유심 15GB', fee: null, feeNote: null }, { name: '쿠폰팩 유심 1GB', fee: 9900, feeNote: null }, { name: '없는 요금제', fee: 9900, feeNote: null }],
    // 판독이 15,900원 이상 대상인 12만원을 모든 요금제(all)에 줌 → 목록에 프로모션 코드 혜택이 없는 쿠폰팩 유심 1GB만 경고
    benefits: [{ name: '네이버페이 12만원', medium: '네이버페이', total: 120000, plans: 'all', friend: false, condition: 'none', note: "15,900원 이상 요금제 가입 시 프로모션 코드 '셀프개통' 입력" },
      { name: '피추천인 사은품', medium: '네이버페이', total: 90000, plans: 'all', friend: true, condition: 'friend', note: '친구추천 프로모션' }],
    notes: [], warnings: [],
  };
  writeFileSync(join(dir, 'official/hellomobile/6691.json'), JSON.stringify({ slug: 'hellomobile', extId: '6691', latest: 'e', editions: { e: { extracted: { start: '2026-12-11', end: '2026-12-31', sections: [] }, ai: { version: READ_VERSION, model: 'gemini-3.8-flash', at: 't1', inputHash: 'x', read } } } }));
  const r = runPlanListCheck(dir, { today: '2026-12-14' });
  assert.equal(r.filled, 1);
  assert.deepEqual(r.warned, ['hellomobile/6691']);
  assert.deepEqual(r.promoWarned, ['hellomobile/6691']);
  const ai = JSON.parse(readFileSync(join(dir, 'official/hellomobile/6691.json'), 'utf8')).editions.e.ai;
  assert.equal(ai.read.plans[0].fee, 35720); // 덮어쓰지 않음
  assert.equal(ai.read.plans[1].fee, 24800);
  assert.match(ai.read.warnings.join(), /헬로 요금제 목록\(2026-12-13\)에는 '쿠폰팩 유심 11GB' 월 35,730원 — 판독 35,720원/);
  assert.match(ai.read.warnings.join(), /헬로 요금제 목록\(2026-12-13\)에는 '쿠폰팩 유심 1GB' 프로모션 코드 혜택 없음 — 판독 120,000원/);
  assert.equal(ai.read.warnings.filter((w) => w.includes('프로모션 코드')).length, 1); // 11GB·15GB는 목록과 같은 12만원
  assert.equal(runPlanListCheck(dir, { today: '2026-12-14' }).checked, 0); // 같은 목록·같은 판독이면 다시 안 봄
  assert.match(planListSummaryText(r), /빈 요금 1개 채움, 요금 다름 경고 1건\(hellomobile\/6691\), 프로모션 코드 혜택 다름 경고 1건/);
});

test('판독 요금 조건 맞추기: 대상 전체(all)인 사은품의 안내에 N원 이상/미만이 하나면 조건 밖 요금제를 경고(값은 그대로), 조건이 둘이면 안 봄', async () => {
  const { runFeeConditionCheck, feeCheckSummaryText } = await import('../collector/ai-read.mjs');
  const { feeConditionIssues } = await import('../lib/interpret/free-read.mjs');
  const read = {
    version: READ_VERSION,
    plans: [{ name: '현대홈쇼핑 유심 1GB', fee: 11700 }, { name: '보편 안심 유심 15GB 100분', fee: 18700 }, { name: '요금 모름', fee: null }],
    benefits: [
      { name: '네이버페이 12만원(프로모션 코드)', total: 120000, plans: 'all', note: "15,900원 이상 요금제 개통, 프로모션 코드 '셀프개통' 입력" },
      { name: '프레딧 할인쿠폰 2만원', total: 20000, plans: 'all', note: '15,900원 미만 또는 28,820원 이상 요금제' },
      { name: '대상 지정', total: 50000, plans: ['현대홈쇼핑 유심 1GB'], note: '15,900원 이상' },
    ],
    notes: [], warnings: ['다른 경고'],
  };
  assert.deepEqual(feeConditionIssues(read), [{ benefit: '네이버페이 12만원(프로모션 코드)', cond: '15,900원 이상', bad: [{ name: '현대홈쇼핑 유심 1GB', fee: 11700 }], of: 3 }]);
  const dir = fixture();
  mkdirSync(join(dir, 'official/hellomobile'), { recursive: true });
  const file = join(dir, 'official/hellomobile/586.json');
  writeFileSync(file, JSON.stringify({ slug: 'hellomobile', extId: '586', latest: 'e', editions: { e: { extracted: { start: '2026-12-11', end: '2026-12-31', sections: [] }, ai: { version: READ_VERSION, model: 'gemini-3.8-flash', at: 't1', inputHash: 'x', read } } } }));
  const r = runFeeConditionCheck(dir, { today: '2026-12-15' });
  assert.deepEqual(r, { checked: 1, warned: ['hellomobile/586'] });
  const ai = JSON.parse(readFileSync(file, 'utf8')).editions.e.ai;
  assert.equal(ai.read.benefits[0].plans, 'all'); // 값은 그대로
  assert.equal(ai.read.warnings[0], '다른 경고');
  assert.match(ai.read.warnings[1], /^요금 조건 확인: '네이버페이 12만원\(프로모션 코드\)' 안내엔 '15,900원 이상'인데 대상이 전체 — 판독 요금제 3개 중 1개가 조건 밖\(현대홈쇼핑 유심 1GB 11,700원\)/);
  assert.equal(ai.read.warnings.length, 2);
  assert.equal(runFeeConditionCheck(dir, { today: '2026-12-15' }).checked, 0); // 같은 판독이면 다시 안 봄
  assert.match(feeCheckSummaryText(r), /판독 1건 확인, 조건 밖 요금제 경고 1건\(hellomobile\/586\)/);
});

test('SK세븐 요금제 목록 보강(12-18): 수집기 표·휴대폰 표(~부터 제외)로 괄호 없는 이름 더함, 끝 쉼표·줄인 이름 짝', async () => {
  const { loadSk7PlanList, findSk7Plan, fillFromPlanList } = await import('../collector/ai-read.mjs');
  const { gzipSync } = await import('node:zlib');
  const dir = mkdtempSync(join(tmpdir(), 'sk7list-'));
  mkdirSync(join(dir, 'snapshots/plan-pages/sk7mobile/usim'), { recursive: true });
  mkdirSync(join(dir, 'state/plans'), { recursive: true });
  const usimFile = 'snapshots/plan-pages/sk7mobile/usim/2026-12-17-rendered-u.html.gz';
  const phoneFile = 'snapshots/plan-pages/sk7mobile/phone/2026-12-17-rendered-p.html.gz';
  writeFileSync(join(dir, usimFile), gzipSync(`<li><p>폰케어팩 (10GB+/통화맘껏)</p><span>20,000</span><span>원</span></li><li><p>7 PICK (100GB+/통화맘껏)</p><span>43,100</span><span>원</span></li>
    <li><p>7 PICK (15GB+/300분)</p><span>29,700</span><span>원</span></li><li><p>7 PICK (15GB+/100분)</p><span>26,400</span><span>원</span></li><li><p>번개 유심 15GB+</p><span>25,300</span><span>원</span></li>`));
  writeFileSync(join(dir, 'state/plan-pages.json'), JSON.stringify({ pages: { 'sk7mobile/usim': { sha: 'u', file: usimFile }, 'sk7mobile/phone': { sha: 'p', file: phoneFile } } }));
  writeFileSync(join(dir, 'state/plans/sk7mobile.json'), JSON.stringify({ file: usimFile, plans: [{ name: '번개 유심 15GB+', fee: 25300 }, { name: '폰케어팩 (10GB+/통화맘껏)', fee: 99999 }] }));
  writeFileSync(join(dir, 'state/plans/sk7mobile-phone.json'), JSON.stringify({ file: phoneFile, plans: [{ name: '5G 온라인 (10GB/200분)', fee: 9900, feeFrom: false }, { name: 'LTE 온라인 음성 S1', fee: 9900, feeFrom: true }] }));
  const pl = loadSk7PlanList(dir);
  assert.equal(pl.map.get('번개 유심 15GB+').fee, 25300); // 그린 화면 해석이 놓친 이름 → 표에서
  assert.equal(pl.map.get('폰케어팩 (10GB+/통화맘껏)').fee, 20000); // 겹치면 그린 화면이 먼저
  assert.equal(pl.map.get('5G 온라인 (10GB/200분)').fee, 9900);
  assert.equal(pl.map.has('LTE 온라인 음성 S1'), false); // '~부터' 요금은 안 씀
  assert.notEqual(pl.sha, 'u');
  assert.equal(findSk7Plan(pl.map, '폰케어팩 (10GB+/통화맘껏),').how, 'trim');
  assert.equal(findSk7Plan(pl.map, '7 PICK (100GB+)').listName, '7 PICK (100GB+/통화맘껏)');
  assert.equal(findSk7Plan(pl.map, '7 PICK (15GB+)'), null); // 둘 이상이면 안 씀
  assert.equal(findSk7Plan(pl.map, '7 PICK (10GB+)'), null); // 100GB+와 섞지 않음
  const read = { plans: [{ name: '7 PICK (100GB+)', fee: null }, { name: '폰케어팩 (10GB+/통화맘껏),', fee: null }, { name: 'LTE 안심 (2GB+/1000분)', fee: null }], notes: [] };
  assert.equal(fillFromPlanList(read, pl), 2);
  assert.match(read.plans[0].feeNote, /줄여 씀/);
  assert.equal(read.plans[2].fee, null);
  // 표가 다른 날 화면이면 안 씀
  writeFileSync(join(dir, 'state/plans/sk7mobile.json'), JSON.stringify({ file: 'other', plans: [{ name: '번개 유심 15GB+', fee: 25300 }] }));
  assert.equal(loadSk7PlanList(dir).map.has('번개 유심 15GB+'), false);
});

test('무료 판독기 유모바일 글자 카드형(12-18, 12740 연말결산): 본문 글자 카드의 이름·할인 요금·N페이, 체감가가 안 맞으면 넘김', async () => {
  const { freeReadUmobile, parseTextCards } = await import('../lib/interpret/free-read.mjs');
  const card = (name, call, before, fee, np, felt) => [name, call, '매달 4GB', `월 ${before}원월 ${fee}원혜택 적용 12개월 체감가 월 ${felt}원`, `NN페이 ${np} × 12개월`, '연말결산 코드 받고 개통하기 ›'];
  const lines = ['올해 가장 사랑받은 요금제 TOP 5!', '가입 신청서에 코드를 붙여 넣으면N페이 최대 24만원 받아요', '월 16,900원 요금제도 매달 N페이 2만원을 받으면 요금이 0원인 셈이에요.', 'BEST 01', '출퇴근길 추천',
    ...card('5G 15GB+', '통화 300분 · 문자 300건', '44,000', '16,900', '2만원', '0'), 'BEST 05', ...card('LTE 1.5GB', '통화 · 문자 기본제공', '23,000', '5,900', '5천원', '900')];
  const ex = { sections: [{ heading: '본문(이미지 설명)', lines: ['연말결산 트로피'] }, { heading: '본문(글자)', lines }, { heading: '이벤트코드 혜택 유의사항', lines: ['이벤트코드 : 연말결산'] }] };
  const r = freeReadUmobile(ex);
  assert.equal(r.status, 'accept', r.reasons.join());
  assert.deepEqual(r.read.plans, [{ name: '5G 15GB+', fee: 16900 }, { name: 'LTE 1.5GB', fee: 5900 }]);
  assert.deepEqual(r.read.benefits.map((b) => [b.plans[0], b.perMonth, b.months, b.total]), [['5G 15GB+', 20000, 12, 240000], ['LTE 1.5GB', 5000, 12, 60000]]);
  // 체감가가 요금 − N페이와 다르면 넘김
  const bad = structuredClone(ex); bad.sections[1].lines = bad.sections[1].lines.map((l) => l.replace('체감가 월 900원', '체감가 월 0원'));
  assert.equal(freeReadUmobile(bad).status, 'defer');
  // 머리글 최대 금액이 카드 합계와 다르면 넘김
  const bad2 = structuredClone(ex); bad2.sections[1].lines[1] = 'N페이 최대 36만원 받아요';
  assert.equal(freeReadUmobile(bad2).status, 'defer');
  // alt 카드가 있으면 글자 카드는 보지 않음(기존 HTML형 그대로), 글자 카드 없는 기획전은 넘김
  assert.equal(parseTextCards(['혜택형 요금제 N페이 기획전', 'LTE 스페셜 [혜택형](월 49,000원) 기준']).cards.length, 0);
});

test('무료 판독기 유모바일 상품 카드형(01-02, 10314·12711·12740): 요금·N페이·이마트24·지급 시기, 카드 안 숫자가 어긋나거나 처음 보는 줄이면 넘김', async () => {
  const { freeReadUmobile } = await import('../lib/interpret/free-read.mjs');
  const card = (net, name, before, fee, per, n, felt, more = []) => [net, name, '무제한', '통화 기본 제공·문자 기본 제공', `정상가 ${before}원`, `프로모션가 ${fee}원`, `${n}개월간 Npay 적용 시 체감가`, `프로모션가 × ${n}개월`, '140,000원', 'Npay 총 혜택', '−160,000원', '0원',
    `※ Npay 반영 체감가이며, 실제 월 청구액 ${fee}원`, `월${felt}원`, `N pay월 ${per.toLocaleString('en-US')}원 × ${n}개월`, `총 혜택${(per * n).toLocaleString('en-US')}원`, ...more, '요금제 가입하기'];
  const lines = ['새해 절약 다짐', '8개월간 Npay 최대 16만원', 'Npay 혜택을 받으려면 가입 신청 시 이벤트코드 입력과 마케팅 수신 동의가 필수예요.', '요금제',
    ...card('LTE', '데이터플러스 (7GB+/통화기본)', '41,400', '17,500', 20000, 8, '0', ['데이터월 +10GB 추가 제공 × 24개월', '결합랜덤결합 시 월 +5GB 제공 × 24개월자세히 보기']),
    ...card('LTE', 'LTE (15GB+/통화기본)', '48,400', '20,900', 20000, 8, '900', ['emart24편의점 혜택', '24개월간월 5,000원']), '참여 방법'];
  const ex = { sections: [{ heading: '본문(글자)', lines }, { heading: '이벤트코드 혜택 유의사항', lines: ['이벤트코드 : 새로고침', '- 사은품 지급일 : 가입월 기준 M+2개월 후부터 매월 20일경 지급됩니다.'] }] };
  const r = freeReadUmobile(ex);
  assert.equal(r.status, 'accept', r.reasons.join());
  assert.deepEqual(r.read.plans, [{ name: '데이터플러스 (7GB+/통화기본)', fee: 17500 }, { name: 'LTE (15GB+/통화기본)', fee: 20900 }]);
  const np = r.read.benefits.filter((b) => b.medium === '네이버페이');
  assert.deepEqual(np.map((b) => [b.plans, b.perMonth, b.months, b.total]), [[['데이터플러스 (7GB+/통화기본)'], 20000, 8, 160000], [['LTE (15GB+/통화기본)'], 20000, 8, 160000]]);
  assert.match(np[0].when, /M\+2개월 후부터 매월 20일경/);
  assert.match(np[0].note, /이벤트코드\(새로고침\).*마케팅/);
  assert.deepEqual(r.read.benefits.filter((b) => b.medium !== '네이버페이').map((b) => [b.medium, b.total, b.condition, b.plans[0]]), [['현물', null, 'none', '데이터플러스 (7GB+/통화기본)'], ['현물', null, 'bundle', '데이터플러스 (7GB+/통화기본)'], ['쿠폰', 120000, 'none', 'LTE (15GB+/통화기본)']]);
  const bad = (from, to) => { const x = structuredClone(ex); const i = x.sections[0].lines.indexOf(from); assert.ok(i >= 0, from); x.sections[0].lines[i] = to; return freeReadUmobile(x); };
  assert.equal(bad('총 혜택160,000원', '총 혜택180,000원').status, 'defer');
  assert.equal(bad('월900원', '월0원').status, 'defer');
  assert.equal(bad('프로모션가 20,900원', '프로모션가 21,900원').status, 'defer');
  assert.equal(bad('emart24편의점 혜택', '올리브영 혜택').status, 'defer', '처음 보는 혜택은 Gemini에게');
  assert.equal(bad('LTE (15GB+/통화기본)', '아주 좋은 상품').status, 'defer', '카드 수가 안 맞으면 넘김');
  assert.equal(bad('8개월간 Npay 최대 16만원', '8개월간 Npay 최대 24만원').status, 'defer');
});

test('다시 읽기 목록(REREAD, 12-20): 지정한 날짜 전 Gemini 판독만 한 번 더, 실패해도 기존 판독 유지·시도 횟수 제한', async () => {
  const { REREAD } = await import('../collector/ai-read.mjs');
  assert.equal(REREAD['umobile/12738'], '2026-12-20');
  const dir = fixture();
  const src = JSON.parse(readFileSync(join(dir, 'official/umobile/12713.json'), 'utf8'));
  src.extId = '12738'; src.editions['2026-12-01'].extracted.end = '2026-12-31';
  writeFileSync(join(dir, 'official/umobile/12738.json'), JSON.stringify(src));
  let calls = 0;
  const ok = async ({ models }) => { calls++; return { text: ANSWER, model: models[0], raw: {} }; };
  await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', generateImpl: ok, prepare: fakePrepare, gapMs: 0, now: () => new Date('2026-12-18T00:00:00Z') });
  // 12-18 판독은 목록 날짜(12-20) 전 → 다시 읽기 대상, 다른 행사는 아님
  assert.deepEqual(pickAiTargets(dir, { today: '2026-12-05' }).map((x) => [x.key, x.reread]), [['umobile/12738', true]]);
  // 새로 발견된 다른 행사보다 앞
  const d0 = JSON.parse(readFileSync(join(dir, 'official/hellomobile/9151.json'), 'utf8')); delete d0.editions['2026-12-03'].ai; writeFileSync(join(dir, 'official/hellomobile/9151.json'), JSON.stringify(d0));
  assert.deepEqual(pickAiTargets(dir, { today: '2026-12-05', priorityKeys: new Set(['hellomobile/9151']) }).map((x) => x.key), ['umobile/12738', 'hellomobile/9151']);
  writeFileSync(join(dir, 'official/hellomobile/9151.json'), JSON.stringify({ ...d0, editions: { '2026-12-03': { ...d0.editions['2026-12-03'], extracted: { ...d0.editions['2026-12-03'].extracted, end: '2026-12-04' } } } }));
  // 실패(503 두 번): 기존 판독은 그대로, 시도 횟수만
  const busy = Object.assign(new Error('Google 서버 바쁨(503)'), { status: 503, kind: 'http' });
  for (let i = 0; i < 3; i++) {
    const r = await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', generateImpl: async () => { throw busy; }, prepare: fakePrepare, gapMs: 0 });
    assert.match(r.failed[0].error, /기존 판독 유지/);
  }
  let ai = JSON.parse(readFileSync(join(dir, 'official/umobile/12738.json'), 'utf8')).editions['2026-12-01'].ai;
  assert.equal(ai.read.plans[0].fee, 16900);
  assert.equal(ai.rereadTries, 3);
  assert.equal(pickAiTargets(dir, { today: '2026-12-05' }).length, 0); // 3번 실패하면 더 안 읽음
  // 성공하면 날짜가 지나 더는 대상 아님
  ai.rereadTries = 0;
  const d = JSON.parse(readFileSync(join(dir, 'official/umobile/12738.json'), 'utf8')); d.editions['2026-12-01'].ai.rereadTries = 0;
  writeFileSync(join(dir, 'official/umobile/12738.json'), JSON.stringify(d));
  const before = calls;
  await runAiRead({ archiveDir: dir, key: 'k', today: '2026-12-05', generateImpl: ok, prepare: fakePrepare, gapMs: 0, now: () => new Date('2026-12-20T09:00:00Z') });
  assert.equal(calls, before + 1);
  assert.equal(pickAiTargets(dir, { today: '2026-12-05' }).length, 0);
});
