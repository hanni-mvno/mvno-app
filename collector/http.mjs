// 수집용 HTTP 요청 1건. 우회·재시도 없음. 개인정보는 넣지 않는다(주소와 고정 헤더만).
// 쌀먹 robots.txt 제외 경로는 요청하지 않는다.

export const USER_AGENT = 'mvno-app/0.3 (personal use; daily new-event check)';
const MAX_BYTES = 6 * 1024 * 1024;
const ROBOTS_BLOCKED = {
  'ssalmuk.life': [/^\/api\/traffic/, /^\/go\//, /^\/unsubscribe/, /^\/telegram\//],
};

export class FetchError extends Error {
  constructor(kind, message, status = null) { super(message); this.kind = kind; this.status = status; }
}

/**
 * @param {string} url
 * @param {{accept?: RegExp, fetchImpl?: typeof fetch, timeoutMs?: number, maxBytes?: number, method?: 'GET'|'POST', form?: Record<string,string>|null}} [opt]
 *   form: POST 본문(공개 행사 번호 같은 고정 값만. 개인정보 금지)
 * @returns {Promise<{status: number, body: Buffer, type: string}>}
 */
export async function getOnce(url, { accept = /^text\/html/i, fetchImpl = globalThis.fetch, timeoutMs = 20000, maxBytes = MAX_BYTES, method = 'GET', form = null } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new FetchError('blocked', 'https 주소만 요청');
  if ((ROBOTS_BLOCKED[u.hostname] || []).some((re) => re.test(u.pathname))) throw new FetchError('blocked', 'robots.txt 제외 경로라 요청하지 않음');
  const signal = AbortSignal.timeout(timeoutMs);
  let res;
  try {
    const headers = { accept: '*/*', 'user-agent': USER_AGENT };
    const init = { redirect: 'manual', signal, headers, method };
    if (method === 'POST') {
      headers['content-type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      headers['x-requested-with'] = 'XMLHttpRequest';
      init.body = new URLSearchParams(form || {}).toString();
    }
    res = await fetchImpl(url, init);
  } catch (e) {
    if (signal.aborted || e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new FetchError('timeout', `시간 초과(${timeoutMs / 1000}초)`);
    throw new FetchError('network', `연결 실패: ${e?.cause?.code || e?.message || e}`);
  }
  if (res.status >= 300 && res.status < 400) throw new FetchError('redirect', `다른 주소로 이동(HTTP ${res.status}) — 따라가지 않음`, res.status);
  if (res.status !== 200) throw new FetchError('http', `HTTP ${res.status}`, res.status);
  const type = res.headers.get('content-type') || '';
  if (!accept.test(type)) throw new FetchError('type', `예상과 다른 형식(${type || '형식 없음'})`, res.status);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > maxBytes) throw new FetchError('size', `너무 큼(${len}바이트)`, res.status);
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > maxBytes) throw new FetchError('size', `너무 큼(${body.length}바이트)`, res.status);
  return { status: res.status, body, type };
}
