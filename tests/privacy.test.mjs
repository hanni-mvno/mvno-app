// 공개 저장소 보호: 저장소 전체에 전화번호·주민번호·키·토큰 모양 글자가 없어야 한다.
// (예시 값은 저장소에 그대로 남지 않도록 실행 중에 조립한다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanDir, scanText } from '../collector/privacy-scan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('검사기가 위험한 모양을 잡아냄', () => {
  const phone = ['01', '0-', '1234-', '5678'].join('');
  const rrn = ['8001', '01-', '1', '234567'].join('');
  const key = 'AI' + 'za' + 'x'.repeat(35);
  assert.equal(scanText(`연락처 ${phone}`).length, 1);
  assert.equal(scanText(`번호 ${phone.replace(/-/g, '')}`).length, 1);
  assert.equal(scanText(rrn).length, 1);
  assert.equal(scanText(key).length, 1);
  assert.equal(scanText('AQ' + '.' + 'Ab' + 'z'.repeat(40)).length, 1);
  assert.equal(scanText('고객센터 1588-0000, 요금 10,200원, 2026-11-08').length, 0);
});

test('저장소 전체에 개인정보·키 모양 글자가 없음', () => {
  assert.deepEqual(scanDir(ROOT), []);
});
