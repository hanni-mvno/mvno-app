// PC 봇이 대신 모은 공식 페이지 자료 읽기(2027-01-02): 우리WON은 수집 서버에서 열리지 않아(시간 초과) 하니 님 PC의 봇이 모아
// 비공개 저장소 'pc' 가지에 통신사별 폴더로 둔다. 여기서는 그 폴더(PC_DATA_DIR)를 읽기만 함. 폴더가 없으면 지금까지처럼 서버가 직접 연다.
// 모양: <통신사>/index.json { version, slug, at, list, details: { 번호: { at, type, body, images: [{ url, type, file }] } } } + 그림 파일
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

/** 봇은 하루 1번 모음. 이보다 오래 안 들어오면 PC가 꺼져 있거나 봇이 멈춘 것 → 앱에 알림 */
export const PC_STALE_HOURS = 72;

export function openPcData(dir, { now = () => new Date() } = {}) {
  const all = new Map();
  if (dir && existsSync(dir)) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || !/^[a-z0-9]+$/.test(e.name)) continue;
      try {
        const x = JSON.parse(readFileSync(join(dir, e.name, 'index.json'), 'utf8'));
        if (x.version === 1 && x.slug === e.name && Number.isFinite(Date.parse(x.at)) && x.details) all.set(e.name, x);
      } catch { /* 깨진 묶음은 없는 것으로 */ }
    }
  }
  return {
    slugs: [...all.keys()],
    has: (slug) => all.has(slug),
    at: (slug) => all.get(slug)?.at ?? null,
    /** 목록 자료. 너무 오래됐으면 오류(지난 목록을 그대로 두고 앱에 알림) */
    list(slug) {
      const x = all.get(slug);
      const hours = (now() - Date.parse(x.at)) / 36e5;
      if (hours > PC_STALE_HOURS) throw new Error(`PC 봇 자료가 ${Math.floor(hours / 24)}일째 안 들어옴 — PC가 켜져 있는지 확인`);
      return x.list;
    },
    detailAt: (slug, id) => all.get(slug)?.details[id]?.at ?? null,
    /** 행사 한 건: 직접 연 것과 같은 모양 + at(PC에서 연 시각) */
    detail(slug, id) {
      const d = all.get(slug)?.details[id];
      if (!d) return null;
      const images = new Map();
      const root = resolve(dir, slug);
      for (const i of d.images ?? []) {
        const p = resolve(root, i.file);
        if (p.startsWith(root + sep) && existsSync(p)) images.set(i.url, { body: readFileSync(p), type: i.type });
      }
      return { body: Buffer.from(d.body, 'utf8'), type: d.type, images, at: d.at };
    },
  };
}
