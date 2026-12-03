// Gemini 연결 모듈 — 가짜 fetch로만 검사(실제 키·네트워크 안 씀). 키 예시는 저장소에 남지 않게 실행 중에 조립한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generate, testConnection, testImageUrl, isKeyShape, maskKey, keyKind, mimeOf, DEFAULT_MODELS, AiError } from '../js/ai.mjs';

const KEY = 'AI' + 'za' + 'T'.repeat(35);
const ok = (text) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
const err = (status, message) => new Response(JSON.stringify({ error: { message } }), { status });

test('키 모양·가리기·MIME', () => {
  assert.equal(isKeyShape(KEY), true);
  assert.equal(isKeyShape('짧음'), false);
  assert.equal(isKeyShape(' ' + KEY + ' '), true);
  const AQ = 'AQ' + '.' + 'Ab' + 'x'.repeat(40) + '-y_z';
  assert.equal(isKeyShape(AQ), true); // 새 인증 키 형식(마침표 포함)
  assert.equal(keyKind(AQ), '새 형식(AQ.)');
  assert.equal(keyKind(KEY), '옛 형식(AIza)');
  assert.equal(maskKey(KEY), 'AIza…TTTT');
  assert.equal(mimeOf('https://x.test/a/b.JPG?x=1'), 'image/jpeg');
  assert.equal(mimeOf('https://x.test/Slice%2072.png'), 'image/png');
  assert.equal(mimeOf('https://x.test/noext'), 'image/png');
});

test('요청: 키는 헤더로(주소에 안 넣음), Google 주소로만, 기본 모델 순서', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return ok('확인'); };
  const r = await testConnection(KEY, { fetchImpl });
  assert.equal(r.model, DEFAULT_MODELS[0]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(calls[0].url.includes(KEY), false);
  assert.equal(calls[0].init.headers['x-goog-api-key'], KEY);
  assert.equal(JSON.parse(calls[0].init.body).generationConfig.temperature, 0);
});

test('이미지 주소 시험: file_data로 공개 주소만 보냄', async () => {
  let body;
  const r = await testImageUrl(KEY, 'https://www.uplusumobile.com/upload/direct/img/evnt/Slice%2072.png', { fetchImpl: async (u, init) => { body = JSON.parse(init.body); return ok('30000, 10200'); } });
  assert.equal(r.text, '30000, 10200');
  const parts = body.contents[0].parts;
  assert.deepEqual(parts[1], { file_data: { mime_type: 'image/png', file_uri: 'https://www.uplusumobile.com/upload/direct/img/evnt/Slice%2072.png' } });
  await assert.rejects(testImageUrl(KEY, 'http://x.test/a.png', { fetchImpl: async () => ok('x') }), AiError);
});

test('404면 다음 모델, 429·403은 재시도 없이 알림', async () => {
  const seen = [];
  const r = await generate({ key: KEY, parts: [{ text: 'x' }], fetchImpl: async (u) => { seen.push(u); return seen.length === 1 ? err(404, 'not found') : ok('확인'); } });
  assert.equal(r.model, DEFAULT_MODELS[1]);
  let n = 0;
  await assert.rejects(generate({ key: KEY, parts: [{ text: 'x' }], fetchImpl: async () => { n++; return err(429, 'Resource exhausted'); } }), (e) => e.kind === 'quota' && /429/.test(e.message));
  assert.equal(n, 1);
  await assert.rejects(generate({ key: KEY, parts: [{ text: 'x' }], fetchImpl: async () => err(403, 'denied') }), (e) => e.status === 403 && /권한/.test(e.message));
  await assert.rejects(generate({ key: '짧음', parts: [], fetchImpl: async () => ok('x') }), (e) => e.kind === 'key');
  await assert.rejects(generate({ key: KEY, parts: [], fetchImpl: async () => new Response(JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] })) }), (e) => e.kind === 'empty' && /SAFETY/.test(e.message));
});
