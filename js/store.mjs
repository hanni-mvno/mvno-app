// 폰 안 저장소: IndexedDB 우선 → localStorage → 메모리(창 닫으면 사라짐).
// 여행 가계부 store.js 구조를 이름만 바꿔 가져왔다(DB 'mvno-app', 접두사 'mv.').
// 개인 자료(회선·명의·검토 결과)는 여기에만 저장하고 어디로도 보내지 않는다.
const DB_NAME = 'mvno-app';
const STORE = 'kv';
const LS = 'mv.';
let dbp = null;
let mode = 'memory';
const mem = new Map();

function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    if (!globalThis.indexedDB) { rej(new Error('no-idb')); return; }
    let rq;
    try { rq = indexedDB.open(DB_NAME, 1); } catch (e) { rej(e); return; }
    rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return dbp;
}
function idb(method, key, val) {
  return openDB().then((db) => new Promise((res, rej) => {
    const tx = db.transaction(STORE, method === 'get' ? 'readonly' : 'readwrite');
    const st = tx.objectStore(STORE);
    const rq = method === 'get' ? st.get(key) : method === 'del' ? st.delete(key) : st.put(val, key);
    rq.onsuccess = () => { if (method === 'get') res(rq.result); };
    tx.oncomplete = () => { if (method !== 'get') res(true); };
    tx.onerror = () => rej(tx.error);
  }));
}

export const Store = {
  async init() {
    try { await openDB(); mode = 'indexeddb'; } catch {
      try { localStorage.setItem(LS + '__t', '1'); localStorage.removeItem(LS + '__t'); mode = 'localstorage'; } catch { mode = 'memory'; }
    }
    return mode;
  },
  mode: () => mode,
  async get(key) {
    if (mode === 'indexeddb') return idb('get', key);
    if (mode === 'localstorage') { try { const r = localStorage.getItem(LS + key); return r == null ? undefined : JSON.parse(r); } catch { return undefined; } }
    return mem.has(key) ? JSON.parse(mem.get(key)) : undefined;
  },
  async set(key, val) {
    const copy = JSON.parse(JSON.stringify(val));
    if (mode === 'indexeddb') return idb('put', key, copy);
    if (mode === 'localstorage') { localStorage.setItem(LS + key, JSON.stringify(copy)); return true; }
    mem.set(key, JSON.stringify(copy)); return true;
  },
  async del(key) {
    if (mode === 'indexeddb') return idb('del', key);
    if (mode === 'localstorage') { localStorage.removeItem(LS + key); return true; }
    mem.delete(key); return true;
  },
  /** 브라우저에 "지우지 말아 달라"고 요청. true/false/null(미지원) */
  async persist() {
    const s = globalThis.navigator?.storage;
    if (!s?.persist) return null;
    try { return (await s.persisted()) ? true : await s.persist(); } catch { return null; }
  },
  async persisted() {
    const s = globalThis.navigator?.storage;
    if (!s?.persisted) return null;
    try { return await s.persisted(); } catch { return null; }
  },
};
