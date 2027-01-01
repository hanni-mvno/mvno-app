import { test } from 'node:test';
import assert from 'node:assert/strict';

test('수집 알림 자리(2027-01-02): 행사 탭에는 진짜 고장만, 안내는 설정 탭, 그만둔 알뜰폰허브는 아무 데도 안 보임', async () => {
  const { healthPlace } = await import('../js/view.mjs');
  const { buildHealth } = await import('../collector/collect.mjs');
  const o = { pending: 13, givenUp: [], incomplete: [{ key: 'ktmmobile/994', title: '유심 퀵배송' }] };
  const base = { picked: 0, failed: [], ai: { stopped: null, read: [], failed: [], waiting: 0 }, aiState: o };
  const of = (r) => buildHealth(r).warnings.map(healthPlace);
  assert.deepEqual(of(base).sort(), ['log', 'log']);
  assert.equal(healthPlace({ level: 'warn', text: '대기 요금제(알뜰폰허브) 받기 실패 — 예상과 다른 형식' }), 'none', '예전 수집 결과에 남은 알림');
  assert.ok(of({ ...base, sitemap: '실패: HTTP 500' }).includes('events'));
  assert.ok(of({ ...base, discover: { sources: [{ ok: false, carrier: '헬로모바일', error: 'x' }] } }).includes('events'));
  assert.ok(of({ ...base, ktm: { ok: false, error: 'x' } }).includes('events'));
});
