// 공개 저장소 보호: 전화번호·주민번호·API 키·토큰 모양의 글자를 찾는다.
// 걸리면 수집기는 공개 저장소에 올리지 않고, 테스트는 실패한다.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const PATTERNS = [
  { name: '휴대폰 번호', re: /(?<!\d)01[016789][-. ]?\d{3,4}[-. ]?\d{4}(?!\d)/ },
  { name: '주민등록번호', re: /(?<!\d)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])-[1-4]\d{6}(?!\d)/ },
  { name: 'Google API 키', re: /AIza[0-9A-Za-z_-]{35}/ },
  { name: 'Google 인증 키(AQ.)', re: /(?<![A-Za-z0-9])AQ\.[0-9A-Za-z_-]{30,}/ },
  { name: 'GitHub 토큰', re: /(ghp_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{40,})/ },
];

const SKIP_DIRS = new Set(['.git', 'node_modules']);
const TEXT_EXT = /\.(mjs|js|json|md|html|css|yml|yaml|txt|webmanifest|svg|xml)$/i;

/** @returns {{file: string, line: number, name: string}[]} */
export function scanText(text, file = '') {
  const hits = [];
  String(text).split('\n').forEach((line, i) => {
    for (const p of PATTERNS) if (p.re.test(line)) hits.push({ file, line: i + 1, name: p.name });
  });
  return hits;
}

export function scanDir(root, { ignore = [] } = {}) {
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const abs = join(dir, name);
      const rel = relative(root, abs).split('\\').join('/');
      if (ignore.some((re) => re.test(rel))) continue;
      const st = statSync(abs);
      if (st.isDirectory()) walk(abs);
      else if (TEXT_EXT.test(name) && st.size < 5 * 1024 * 1024) hits.push(...scanText(readFileSync(abs, 'utf8'), rel));
    }
  };
  walk(root);
  return hits;
}
