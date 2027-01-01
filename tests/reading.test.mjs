// 새 행사 판독(F-3) 시험 — 가짜 Gemini 답으로 검사·합계·요청 모양 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReadPrompt, parseReadResponse, planTotals, officialLines } from '../lib/interpret/reading.mjs';
import { readEventImages } from '../js/ai.mjs';
import { pickReadLines, enrichDiscovered } from '../collector/discover.mjs';

// 헬로 9151(12월 타임딜) 공식 이미지에 실제로 보이는 값을 옮긴 가짜 답
const ANSWER = '```json\n' + JSON.stringify({
  plans: [
    { name: '보편 안심 유심 10GB 100분', fee: 18500, feeNote: '월 통신비 18,500원' },
    { name: 'The 착한 데이터 유심 9GB 3000분', fee: '16,900', feeNote: null },
    { name: 'The 착한 데이터 유심 300MB', fee: 14900 },
  ],
  benefits: [
    { name: '타임딜 네이버페이', medium: '네이버페이', perMonth: 35000, months: 6, total: 210000, plans: 'all', friend: false, when: '가입 다음 달부터 매월' },
    { name: '친구추천 상품권', medium: '상품권', perMonth: 10000, months: 1, total: null, plans: 'all' },
    { name: '데이터 쿠폰', medium: '현물', perMonth: null, months: null, total: null, plans: ['보편 안심 유심 10GB 100분'] },
    { name: '이상한 금액', medium: '이상한종류', perMonth: 5000, months: 3, total: 20000, plans: 'all' },
  ],
  notes: ['요금 표 아래 글자가 작음'],
}) + '\n```';

test('판독 답 검사: 코드 울타리 제거, 금액 숫자화, 총액 채움·불일치 경고, 친구초대·종류 정리', () => {
  const r = parseReadResponse(ANSWER);
  assert.equal(r.plans.length, 3);
  assert.equal(r.plans[1].fee, 16900);
  assert.equal(r.benefits[1].friend, true); // 이름에 친구추천 → 모델이 false여도 친구초대로
  assert.equal(r.benefits[1].total, 10000); // 1회×1 = 총액 채움
  assert.equal(r.benefits[3].medium, '기타');
  assert.ok(r.warnings.some((w) => /이상한 금액.*20,000원 ≠ 5,000원×3회/.test(w)));
  assert.deepEqual(r.notes, ['요금 표 아래 글자가 작음']);
  assert.throws(() => parseReadResponse('죄송합니다'), /JSON이 없음/);
  assert.throws(() => parseReadResponse('{"plans":[],"benefits":[]}'), /하나도 없음/);
  assert.throws(() => parseReadResponse('{"plans":[{"name":"a"'), /JSON/);
  const odd = parseReadResponse('{"plans":[{"name":"x","fee":9999999}],"benefits":[{"name":"y","months":99,"perMonth":1000}]}');
  assert.equal(odd.plans[0].fee, null);
  assert.equal(odd.benefits[0].months, null);
  assert.equal(odd.warnings.length, 2);
});

test('요금제별 합계: 친구추천 포함(2027-01-02)·현물 제외, 네이버페이 따로, 처음 보는 종류(기타)는 합계에서 빼고 분류 요청(12-19)', () => {
  const t = planTotals(parseReadResponse(ANSWER));
  assert.equal(t[0].name, '보편 안심 유심 10GB 100분');
  assert.equal(t[0].total, 220000);
  assert.deepEqual(t[0].unknownKinds, ['이상한 금액']);
  assert.equal(t[0].naverPay, 210000);
  assert.equal(t[0].friend, 10000);
  assert.equal(t[0].maxMonths, 6);
  assert.deepEqual(t[0].inKind, ['데이터 쿠폰']);
  assert.deepEqual(t[1].inKind, []);
  assert.equal(t[2].fee, 14900);
});

test('판독 질문: 행사 정보·공식 글자만, 추측 금지 문구, 글자 길이 제한', () => {
  const p = buildReadPrompt({ carrier: '헬로모바일', title: '12월 타임딜', startDate: '2026-12-03', endDate: '2026-12-04', lines: ['4. 사은품 : 네이버페이 21만원(3.5만원X6개월)', 'x'.repeat(5000)] });
  assert.match(p, /헬로모바일 · 12월 타임딜 · 기간 2026-12-03~2026-12-04/);
  assert.match(p, /네이버페이 21만원/);
  assert.match(p, /추측·계산으로 채우지 마세요/);
  assert.ok(p.length < 10000);
});

test('Gemini 요청: JSON 모드, 이미지 주소는 file_uri로(https만), 키는 헤더로', async () => {
  let seen = null;
  const fake = async (url, init) => { seen = { url, init, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"plans":[{"name":"a","fee":1}],"benefits":[]}' }] } }] }), { status: 200 }); };
  const key = 'AQ.' + 'x'.repeat(40);
  const r = await readEventImages(key, { prompt: '질문', images: ['https://cdn.example/a.png', 'http://bad/b.jpg', 'https://cdn.example/c.jpg'] }, { fetchImpl: fake, models: ['m1'] });
  assert.deepEqual(r.images, ['https://cdn.example/a.png', 'https://cdn.example/c.jpg']);
  assert.equal(seen.body.generationConfig.responseMimeType, 'application/json');
  assert.equal(seen.body.contents[0].parts.length, 3);
  assert.deepEqual(seen.body.contents[0].parts[2], { file_data: { mime_type: 'image/jpeg', file_uri: 'https://cdn.example/c.jpg' } });
  assert.equal(seen.init.headers['x-goog-api-key'], key);
  assert.ok(!seen.url.includes(key));
});

test('판독용 공식 글자: 금액·요금제 줄만, 전화번호 가림, 40줄 제한 / 새 행사에 공식 요지 붙이기', () => {
  const ex = { sections: [{ heading: 'h', lines: ['4. 사은품 : 네이버페이 21만원(3.5만원X6개월)', `문의 ${'010'}-1234-5678 요금제 상담`, '단순 안내 문장', ...Array.from({ length: 60 }, (_, i) => `요금제 ${i}`)] }] };
  const l = pickReadLines(ex);
  assert.equal(l.length, 40);
  assert.equal(l[0], '4. 사은품 : 네이버페이 21만원(3.5만원X6개월)');
  assert.match(l[1], /\[번호 가림\]/);
  assert.ok(!l.includes('단순 안내 문장'));
  const d = enrichDiscovered({ items: [{ slug: 'hellomobile', extId: '9151', startDate: '2026-12-03', endDate: '2026-12-04' }] },
    (rec, res) => ({ status: res ? 'ok' : 'pending', images: { urls: ['https://x/1.png'] } }),
    () => ({ latest: '2026-12-03', editions: { '2026-12-03': { extracted: { start: '2026-12-03', sections: ex.sections } } } }));
  assert.equal(d.items[0].official.status, 'ok');
  assert.equal(d.items[0].readLines.length, 40);
  assert.deepEqual(officialLines({ status: 'pending' }), []);
});

test('read-2 + 하니 님 분류(12-19): 쿠폰·휴대폰 구매 조건은 미포함, 인터넷 결합도 빼기, 친구추천은 넣기(2027-01-02 22종 표)', () => {
  const r = parseReadResponse(JSON.stringify({
    plans: [{ name: 'A', fee: 10000 }],
    benefits: [
      { name: '네이버페이', medium: '네이버페이', perMonth: 35000, months: 6, plans: 'all', condition: 'none' },
      { name: '휴대폰 교체 지원금', medium: '네이버페이', perMonth: 100000, months: 1, plans: 'all', condition: 'phone' },
      { name: 'hy 할인쿠폰', medium: '쿠폰', perMonth: null, months: null, total: 20000, plans: 'all', condition: 'none' },
      { name: '친구 초대', medium: '상품권', perMonth: 10000, months: 1, plans: 'all', condition: 'friend' },
      { name: '인터넷 결합 상품권', medium: '상품권', perMonth: 50000, months: 1, plans: 'all', condition: 'bundle' },
    ],
  }));
  assert.equal(r.version, 'read-3');
  assert.equal(r.benefits[1].condition, 'phone');
  assert.equal(r.benefits[3].friend, true);
  const t = planTotals(r)[0];
  assert.equal(t.total, 220000);
  assert.equal(t.conditional, 0);
  assert.ok(t.excluded.includes('인터넷 결합 상품권'));
  assert.ok(t.excluded.includes('휴대폰 교체 지원금') && t.excluded.includes('hy 할인쿠폰'));
  assert.equal(t.friend, 10000);
  assert.equal(t.coupon, 20000);
});

test('쿠폰팩: 판독이 쿠폰·네이버페이로 적어도 이름이 쿠폰팩이면 쿠폰팩, 기본은 합계에 들어가고 끄면 빠짐(2027-01-02) / 토스미 할인쿠폰팩은 그대로', async () => {
  const { mediumOf, normalizeRead, planTotals, parseReadResponse } = await import('../lib/interpret/reading.mjs');
  assert.equal(mediumOf({ name: '쿠폰팩 (매월 5천원)', medium: '쿠폰' }), '쿠폰팩');
  assert.equal(mediumOf({ name: '쿠폰팩 요금제 혜택', medium: '네이버페이' }), '쿠폰팩');
  assert.equal(mediumOf({ name: '토스미, 오픽미 최대 15만원 할인쿠폰팩', medium: '쿠폰' }), '쿠폰');
  assert.equal(mediumOf({ name: '매월 10GB', medium: '현물' }), '현물');
  assert.equal(mediumOf({ name: '쿠폰팩 (매월 5천원)', medium: '쿠폰', mediumFixed: true }), '쿠폰'); // 폰에서 고친 값은 존중
  const r = { plans: [{ name: 'A', fee: 18330 }], benefits: [
    { name: '쿠폰팩 (매월 5천원)', medium: '쿠폰', perMonth: 5000, months: 24, total: 120000, plans: 'all', friend: false, condition: 'none' },
    { name: '네이버페이 18만원', medium: '네이버페이', perMonth: 30000, months: 6, total: 180000, plans: 'all', friend: false, condition: 'none' },
  ] };
  const t = planTotals(r)[0];
  assert.equal(t.total, 300000);
  assert.equal(planTotals({ ...r, benefits: [{ ...r.benefits[0], pick: false }, r.benefits[1]] })[0].total, 180000);
  assert.equal(t.naverPay, 180000);
  assert.equal(t.coupon, 0);
  assert.equal(normalizeRead(r).benefits[0].medium, '쿠폰팩');
  assert.equal(r.benefits[0].medium, '쿠폰'); // 원본은 그대로
  const p = parseReadResponse(JSON.stringify({ plans: [{ name: 'A', fee: 1 }], benefits: [{ name: '쿠폰팩', medium: '쿠폰팩', perMonth: 5000, months: 24, plans: 'all' }] }));
  assert.equal(p.benefits[0].medium, '쿠폰팩');
});

test('판독 불완전: 요금(fee)과 현금성 총액(total)이 모두 비면 true — 유모바일 12711·12503 모양', async () => {
  const { readIncomplete } = await import('../lib/interpret/reading.mjs');
  const r12711 = { plans: [], benefits: [{ name: 'N페이', medium: '네이버페이', perMonth: null, months: 24, total: null, plans: 'all', condition: 'none' }] };
  assert.equal(readIncomplete(r12711), true);
  const r12503 = { plans: [], benefits: [{ name: '추가 데이터 10GB', medium: '현물', total: 30000, plans: 'all' }, { name: '모바일 상품권', medium: '상품권', total: null, plans: 'all' }] };
  assert.equal(readIncomplete(r12503), true); // 현물 금액만 있으면 여전히 불완전
  assert.equal(readIncomplete({ plans: [{ name: 'a', fee: 16900 }], benefits: [] }), false);
  assert.equal(readIncomplete({ plans: [], benefits: [{ name: 'N페이', medium: '네이버페이', total: 210000, plans: 'all' }] }), false);
  assert.equal(readIncomplete({ plans: [{ name: 'a', fee: 0 }], benefits: [] }), false); // 0원 요금도 값
  assert.equal(readIncomplete(null), false);
});

test('판독 답: 이어지는 지급 after(12-20 유모바일 12738) — 다른 줄 이름일 때만 남김, 일시증정은 1회×1번', () => {
  const r = parseReadResponse(JSON.stringify({
    plans: [{ name: 'LTE 스페셜', fee: 32990 }, { name: '5G 95GB+', fee: 40900 }],
    benefits: [
      { name: 'N페이 3만원 X 3개월', medium: '네이버페이', perMonth: 30000, months: 3, plans: ['LTE 스페셜'], condition: 'none', after: null },
      { name: 'N페이 2만원 X 21개월', medium: '네이버페이', perMonth: 20000, months: 21, plans: ['LTE 스페셜'], condition: 'none', after: 'N페이 3만원 X 3개월' },
      { name: 'N페이 2만원 X 24개월', medium: '네이버페이', perMonth: 20000, months: 24, plans: ['5G 95GB+'], condition: 'none', after: '없는 이름' },
      { name: '현대홈쇼핑 전용 요금제 가입 혜택', medium: '네이버페이', perMonth: null, months: null, total: 50000, plans: ['현대홈쇼핑 전용 요금제'], condition: 'none', note: '네이버페이 5만원 일시증정' },
      { name: '기본 가입혜택', medium: '기타', perMonth: null, months: null, total: 100000, plans: 'all', condition: 'none' },
    ],
  }));
  const [a, b, c, d, e] = r.benefits;
  assert.equal('after' in a, false);
  assert.equal(b.after, 'N페이 3만원 X 3개월');
  assert.equal('after' in c, false);
  assert.ok(r.warnings.some((w) => w.includes('이어지는 지급 표시를 뺌')));
  assert.deepEqual([d.perMonth, d.months, d.total], [50000, 1, 50000]);
  assert.deepEqual(d.plans, ['현대홈쇼핑 전용 요금제']);
  assert.deepEqual([e.perMonth, e.months, e.total], [null, null, 100000]); // 총액만이면 그대로
});

test('판독 질문: 이어지는 지급·묶음 대상·일시증정·상당 묶음 규칙이 들어 있음(12-20)', () => {
  const p = buildReadPrompt({ carrier: 'U+유모바일', title: 't', lines: [] });
  for (const k of ['"after"', '첫 3개월 3만원', '이벤트코드·묶음', '일시증정', '상당']) assert.ok(p.includes(k), k);
});
