// 수집용 HTTP 요청 1건. 우회·재시도 없음. 개인정보는 넣지 않는다(주소와 고정 헤더만).
// 쌀먹 robots.txt 제외 경로는 요청하지 않는다.

export const USER_AGENT = 'mvno-app/0.2 (personal use; daily new-event check)';
const MAX_BYTES = 4 * 1024 * 1024;
const ROBOTS_BLOCKED = {
  'ssalmuk.life': [/^\/api\/traffic/, /^\/go\//, /^\/unsubscribe/, /^\/telegram\//],
};

export class FetchError extends Error {
  constructor(kind, message, status = null) { super(message); this.kind = kind; this.status = status; }
}

/**
 * @param {string} url
 * @param {{accept?: RegExp, fetchImpl?: typeof fetch, timeoutMs?: number}} [opt]
 * @returns {Promise<{status: number, body: Buffer, type: string}>}
 */
export async function getOnce(url, { accept = /^text\/html/i, fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new FetchError('blocked', 'https 주소만 요청');
  if ((ROBOTS_BLOCKED[u.hostname] || []).some((re) => re.test(u.pathname))) throw new FetchError('blocked', 'robots.txt 제외 경로라 요청하지 않음');
  const signal = AbortSignal.timeout(timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, { redirect: 'manual', signal, headers: { accept: '*/*', 'user-agent': USER_AGENT } });
  } catch (e) {
    if (signal.aborted || e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new FetchError('timeout', `시간 초과(${timeoutMs / 1000}초)`);
    throw new FetchError('network', `연결 실패: ${e?.cause?.code || e?.message || e}`);
  }
  if (res.status >= 300 && res.status < 400) throw new FetchError('redirect', `다른 주소로 이동(HTTP ${res.status}) — 따라가지 않음`, res.status);
  if (res.status !== 200) throw new FetchError('http', `HTTP ${res.status}`, res.status);
  const type = res.headers.get('content-type') || '';
  if (!accept.test(type)) throw new FetchError('type', `예상과 다른 형식(${type || '형식 없음'})`, res.status);
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_BYTES) throw new FetchError('size', `너무 큼(${body.length}바이트)`, res.status);
  return { status: res.status, body, type };
}
