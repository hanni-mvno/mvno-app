// Gemini 연결(W5 준비). 키는 폰 저장소(Store 'ai')에만 두고 백업에도 넣지 않는다.
// 요청은 Google(generativelanguage.googleapis.com)로만 간다. 보내는 것은 공개 행사 이미지 주소와 질문 글자뿐 — 회선·명의 등 개인정보 금지.
// 화면(DOM)을 모르는 순수 모듈 — tests/ai.test.mjs가 가짜 fetch로 검사한다.

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
/** 기본 모델 순서: 404(없는 모델)면 다음으로. 2026-12 공식 문서 기준(새 프로젝트 권장 3.5 Flash-Lite·3.8 Flash) */
export const DEFAULT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'];
// 옛 키 AIza…(39자) + 새 인증 키 AQ.…(마침표 포함, 2026년부터 AI Studio 기본)
const KEY_RE = /^[A-Za-z0-9_.-]{20,200}$/;

export const isKeyShape = (k) => KEY_RE.test(String(k ?? '').trim());
/** 화면 표시용: 앞 4자·뒤 4자만 */
export const maskKey = (k) => (k && k.length > 8 ? `${k.slice(0, 4)}…${k.slice(-4)}` : '없음');
/** 키 종류 표시: AQ.(새 인증 키) / AIza(옛 키) */
export const keyKind = (k) => (/^AQ\./.test(k || '') ? '새 형식(AQ.)' : /^AIza/.test(k || '') ? '옛 형식(AIza)' : '형식 미상');

export class AiError extends Error {
  constructor(kind, message, status = null) { super(message); this.kind = kind; this.status = status; }
}

/** 이미지 주소 → MIME(확장자 기준, 모르면 png) */
export function mimeOf(url) {
  const m = String(url).toLowerCase().match(/\.(png|jpe?g|webp|gif)(?:$|[?#])/);
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[m?.[1]] ?? 'image/png';
}

function explain(status, bodyText) {
  let msg = '';
  try { msg = JSON.parse(bodyText)?.error?.message ?? ''; } catch { msg = String(bodyText || '').slice(0, 200); }
  const head = {
    400: '요청 형식 오류(400)', 401: '키 인증 실패(401)', 403: '권한 없음·키 막힘(403)', 404: '모델 없음(404)',
    429: '사용 한도 초과·잠시 뒤 다시(429)', 500: 'Google 서버 오류(500)', 503: 'Google 서버 바쁨(503)',
  }[status] ?? `HTTP ${status}`;
  return `${head}${msg ? ` — ${msg.slice(0, 200)}` : ''}`;
}

/**
 * generateContent 1회. 재시도 없음(429 등은 그대로 알림). 404면 다음 모델.
 * @param {{key: string, models?: string[], parts: object[], maxTokens?: number, fetchImpl?: typeof fetch, timeoutMs?: number}} opt
 * @returns {Promise<{model: string, text: string, raw: object}>}
 */
export async function generate({ key, models = DEFAULT_MODELS, parts, maxTokens = 512, json = false, fetchImpl = globalThis.fetch, timeoutMs = 60000 }) {
  if (!isKeyShape(key)) throw new AiError('key', '키 형식이 아닙니다(설정에서 다시 넣어 주세요)');
  let lastErr = null;
  for (const model of models) {
    let res;
    try {
      res = await fetchImpl(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key.trim() },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: maxTokens, temperature: 0, ...(json ? { responseMimeType: 'application/json' } : {}) } }),
        signal: AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
        referrerPolicy: 'no-referrer',
      });
    } catch (e) {
      if (e?.name === 'TimeoutError') throw new AiError('timeout', `시간 초과(${Math.round(timeoutMs / 1000)}초) — 구글이 이미지를 받는 데 오래 걸림`);
      // 브라우저의 'Failed to fetch': 응답이 중간에 끊김. 인터넷 문제이거나, 구글이 이미지 주소를 받지 못해 오류를 낸 경우
      throw new AiError('network', `응답이 중간에 끊김(${e?.message || e}) — 인터넷이 되면 구글이 이 이미지 주소를 받지 못했을 수 있음`);
    }
    const bodyText = await res.text();
    if (res.status === 404) { lastErr = new AiError('model', explain(404, bodyText), 404); continue; }
    if (!res.ok) throw new AiError(res.status === 429 ? 'quota' : 'http', explain(res.status, bodyText), res.status);
    let raw;
    try { raw = JSON.parse(bodyText); } catch { throw new AiError('format', '응답이 JSON이 아님'); }
    const text = (raw?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    const block = raw?.promptFeedback?.blockReason || raw?.candidates?.[0]?.finishReason;
    if (!text) throw new AiError('empty', `빈 응답${block ? `(${block})` : ''}`);
    return { model, text, raw };
  }
  throw lastErr ?? new AiError('model', '쓸 수 있는 모델이 없음');
}

/** 연결 확인: 아주 짧은 글자 요청 1회 */
export async function testConnection(key, opt = {}) {
  const r = await generate({ key, parts: [{ text: '연결 확인입니다. "확인"이라고만 답하세요.' }], maxTokens: 16, ...opt });
  return { model: r.model, text: r.text };
}

/**
 * 이미지 주소 시험: Google 서버가 공개 이미지 주소를 직접 받아 읽는지(폰이 못 읽는 헬로·U+ 이미지 대비).
 * @returns {Promise<{model: string, text: string}>}
 */
export async function testImageUrl(key, url, opt = {}) {
  if (!/^https:\/\//.test(url)) throw new AiError('url', 'https 주소가 아님');
  const r = await generate({
    key, maxTokens: 120, ...opt,
    parts: [
      { text: '이 알뜰폰 행사 이미지에 보이는 금액(원) 숫자를 최대 5개까지 쉼표로만 적어 주세요. 숫자가 없으면 "없음". 지어내지 마세요.' },
      { file_data: { mime_type: mimeOf(url), file_uri: url } },
    ],
  });
  return { model: r.model, text: r.text };
}

/**
 * 행사 판독(F-3): 공식 이미지 주소(최대 6장) + 공식 글자 → 요금제·사은품 JSON 글자.
 * 검사·정리는 lib/interpret/reading.mjs의 parseReadResponse가 한다.
 * @param {string} key
 * @param {{prompt: string, images: string[]}} req
 */
export async function readEventImages(key, { prompt, images }, opt = {}) {
  const urls = (images ?? []).filter((u) => /^https:\/\//.test(u));
  const parts = [{ text: prompt }, ...urls.map((u) => ({ file_data: { mime_type: mimeOf(u), file_uri: u } }))];
  const r = await generate({ key, parts, maxTokens: 4096, json: true, timeoutMs: 120000, ...opt });
  return { model: r.model, text: r.text, images: urls };
}
