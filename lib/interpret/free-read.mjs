// 무료 규칙 판독기(Gemini 안 씀) — 공식 페이지 글자만으로 요금제·사은품을 읽을 수 있는 형식만
//   KT M(페이지 글자의 요금제 카드), 유모바일 'HTML형'(카드 이미지 alt 글자), SK세븐(유의사항의 사은품·대상 요금제 목록)
//   원칙: 확실할 때만 결과(accept), 모양이 낯설거나 페이지 안에서 숫자가 서로 다르면 넘김(defer) + 사유 → 서버 판독은 Gemini로.
//   틀린 값을 자신 있게 내는 것이 가장 나쁨 → 넘김은 실패가 아니라 안전장치.
//   정답지 채점(12-11, mvno-archive scripts/hybrid-score.mjs): Gemini만 75.8~77.3점 → 무료 우선 91.7점(16건).
//   SK세븐은 Gemini 판독이 요금제 20개에서 잘려 24~37점, 무료 95~97점(요금은 이미지 카드에만 있어 일부 빈칸).

export const FREE_MODEL = 'free-rules-1';

const won = (s) => Number(String(s).replace(/[,\s]/g, ''));
/** '4만원' '1.5만원' '5천원' '30,000원' → 원 */
export function money(s) {
  const t = String(s).replace(/\s/g, '');
  let m = t.match(/^([\d.]+)만(?:([\d]+)천)?원?$/); if (m) return Math.round(Number(m[1]) * 10000 + (m[2] ? Number(m[2]) * 1000 : 0));
  m = t.match(/^([\d.]+)천원?$/); if (m) return Math.round(Number(m[1]) * 1000);
  m = t.match(/^([\d,]+)원$/); if (m) return won(m[1]);
  return null;
}
const MONEY = String.raw`[\d.,]+\s*(?:만(?:\s*\d\s*천)?|천)?\s*원`;

/** 카드 한 장(alt 글자) → {name, fee, benefits[]} 또는 null */
export function parseCard(t) {
  const feeM = t.match(/월\s*([\d,]{4,7})\s*원\s*에서\s*월\s*([\d,]{4,7})\s*원/);
  const callM = t.match(/\s통화\s*(기본제공|무제한|\d+\s*분)/);
  if (!feeM || !callM) return null;
  // 요금제 이름: '통화 …' 바로 앞 조각에서 마지막 문장·마지막 '추천 ' 뒤
  let head = t.slice(0, callM.index).replace(/[.\s]+$/, '');
  head = head.split(/\.\s+/).at(-1);
  if (head.includes('추천 ')) head = head.slice(head.lastIndexOf('추천 ') + 3);
  const name = head.trim();
  if (!/(5G|LTE|데이터|GB|스페셜)/.test(name) || name.length > 40) return null;
  const benefits = [];
  const np = t.match(new RegExp(String.raw`N\s*페이\s*(${MONEY})\s*[Xx×]\s*(\d+)\s*개월(?:\s*\+\s*(${MONEY})\s*[Xx×]\s*(\d+)\s*개월)?`));
  if (np) {
    benefits.push({ name: `N페이 ${np[1]} X ${np[2]}개월`, medium: '네이버페이', perMonth: money(np[1]), months: Number(np[2]), plans: [name] });
    // '3만원 × 3개월 + 2만원 × 21개월': 뒤쪽은 앞 지급이 끝난 다음 달부터(after, 12-19 유모바일 12711 — 같은 달부터 겹쳐 세던 문제)
    if (np[3]) benefits.push({ name: `N페이 ${np[3]} X ${np[4]}개월`, medium: '네이버페이', perMonth: money(np[3]), months: Number(np[4]), plans: [name], after: benefits.at(-1).name });
  }
  const em = t.match(new RegExp(String.raw`이마트\s*24\s*(${MONEY})\s*(?:혜택|쿠폰)?\s*[Xx×]\s*(\d+)\s*개월`));
  if (em) benefits.push({ name: `이마트24 ${em[1]} X ${em[2]}개월`, medium: '쿠폰', perMonth: money(em[1]), months: Number(em[2]), plans: [name] });
  for (const b of benefits) { b.total = b.perMonth && b.months ? b.perMonth * b.months : null; b.friend = false; b.condition = 'none'; }
  return { name, fee: won(feeM[2]), feeBefore: won(feeM[1]), benefits };
}

/**
 * 유모바일 '글자 카드형'(12-17 12740 연말결산~): 요금제 카드가 이미지 alt가 아니라 본문(글자) 줄에 있음
 *   요금제 이름 / '통화 …' / (데이터 줄) / '월 44,000원월 16,900원 … 체감가 월 0원' / 'N페이 2만원 × 12개월'
 * 이름은 '통화' 줄 바로 앞 줄. 가격 줄 뒤 두 줄 안의 N페이만. 체감가가 있으면 max(0, 요금 − 매달 N페이)와 맞아야 함(아니면 넘김 사유).
 * 돌려줌: { cards, issues[] }
 */
export function parseTextCards(lines) {
  const L = lines.map((l) => String(l).trim());
  const cards = [], issues = [];
  for (let i = 0; i < L.length; i++) {
    const pm = L[i].match(/^월\s*([\d,]{4,7})\s*원\s*월\s*([\d,]{4,7})\s*원/);
    if (!pm) continue;
    let j = -1;
    for (let k = i - 1; k >= Math.max(1, i - 4); k--) if (/^통화\s/.test(L[k])) { j = k; break; }
    if (j < 1) continue;
    const name = L[j - 1];
    if (!/(5G|LTE|GB|스페셜|데이터)/.test(name) || name.length > 40 || /^(매달|월|통화|BEST)/.test(name)) continue;
    let np = null;
    for (const t of [L[i], L[i + 1] ?? '', L[i + 2] ?? '']) { np = t.match(new RegExp(String.raw`N\s*페이\s*(${MONEY})\s*[Xx×]\s*(\d+)\s*개월`)); if (np) break; }
    const fee = won(pm[2]);
    const benefits = np ? [benefit(`N페이 ${np[1].replace(/\s/g, '')} X ${np[2]}개월`, '네이버페이', money(np[1]), Number(np[2]), [name])] : [];
    const felt = L[i].match(/체감가\s*월\s*([\d,]+)\s*원/);
    if (felt && np && won(felt[1]) !== Math.max(0, fee - money(np[1]))) issues.push(`'${name}' 체감가 월 ${felt[1]}원 ≠ 요금 ${fee} − N페이 ${money(np[1])}`);
    if (!cards.some((c) => c.name === name)) cards.push({ name, fee, feeBefore: won(pm[1]), benefits });
  }
  return { cards, issues };
}

/**
 * 유모바일 '상품 카드형'(2027-01-01 10314·12711·12740~): 카드 하나가 여러 줄
 *   'LTE' / 요금제 이름 / … / '정상가 41,400원' / '프로모션가 17,500원' / … / '… 실제 월 청구액 17,500원' / '월0원'(체감가)
 *   / 'N pay월 20,000원 × 8개월' / '총 혜택160,000원' / (데이터·이마트24·결합 줄) / '요금제 가입하기'
 * 카드 안 숫자를 서로 맞춰 봄: 청구액 = 프로모션가, 총 혜택 = 1회 × 개월, 체감가 = max(0, 요금 − 매달 N페이).
 * 모르는 모양(N페이 줄이 둘 이상, 처음 보는 매달 금액 혜택, 카드 수가 안 맞음)은 issues → 넘김.
 * 돌려줌: { cards, extras(여러 요금제가 함께 받는 혜택), issues[] }
 */
export function parseProductCards(lines) {
  const L = lines.map((l) => String(l).replace(/\s+/g, ' ').trim());
  const cards = [], issues = [], extras = new Map();
  const END = '요금제 가입하기';
  const extra = (b, plan) => { const k = JSON.stringify([b.name, b.perMonth, b.months]); if (!extras.has(k)) extras.set(k, { ...b, plans: [] }); extras.get(k).plans.push(plan); };
  const ends = L.filter((l) => l === END).length;
  if (!ends) return { cards, extras: [], issues };
  for (let i = 0; i < L.length - 1; i++) {
    if (!/^(LTE|5G)$/.test(L[i])) continue;
    const name = L[i + 1];
    const e = L.indexOf(END, i);
    if (e < 0) break;
    const block = L.slice(i + 2, e);
    const feeL = block.map((l) => l.match(/^프로모션가 ([\d,]{4,7})원$/)).filter(Boolean);
    if (!feeL.length) continue; // 카드가 아님(설명 글의 'LTE' 같은 것) — 카드 수 확인에서 걸림
    if (!/(5G|LTE|GB|스페셜|데이터)/.test(name) || name.length > 40) { issues.push(`요금제 이름을 모르겠음(${name.slice(0, 20)})`); i = e; continue; }
    const one = (re) => { const m = block.map((l) => l.match(re)).filter(Boolean); return m.length === 1 ? m[0] : null; };
    const fee = won(feeL[0][1]);
    const before = one(/^정상가 ([\d,]{4,7})원$/);
    const np = one(/^N\s*pay\s*월\s*([\d,]+)원\s*[×xX]\s*(\d+)개월$/i);
    const total = one(/^총 혜택\s*([\d,]+)원$/);
    const bill = one(/실제 월 청구액 ([\d,]+)원/);
    const felt = one(/^월\s*([\d,]+)원$/);
    if (feeL.length !== 1 || !np || !total || !bill || !felt) { issues.push(`'${name}' 카드에서 요금·N페이·총 혜택 줄을 하나씩 찾지 못함`); i = e; continue; }
    const per = won(np[1]), months = Number(np[2]);
    if (won(bill[1]) !== fee) issues.push(`'${name}' 청구액 ${bill[1]}원 ≠ 프로모션가 ${feeL[0][1]}원`);
    if (won(total[1]) !== per * months) issues.push(`'${name}' 총 혜택 ${total[1]}원 ≠ N페이 ${per}×${months}`);
    if (won(felt[1]) !== Math.max(0, fee - per)) issues.push(`'${name}' 체감가 월 ${felt[1]}원 ≠ 요금 ${fee} − N페이 ${per}`);
    if (cards.some((c) => c.name === name)) issues.push(`'${name}' 카드가 서로 다른 곳에 두 번 나옴`);
    cards.push({ name, fee, feeBefore: before ? won(before[1]) : null, benefits: [benefit(`N페이 ${per.toLocaleString('en-US')}원 X ${months}개월`, '네이버페이', per, months, [name])] });
    for (let k = 0; k < block.length; k++) {
      let m;
      if ((m = block[k].match(/^(\d+)개월간\s*월\s*([\d,]+)원$/))) { // 'emart24편의점 혜택' 다음 줄 '24개월간월 5,000원'
        const label = block[k - 1] ?? '';
        if (/(emart\s*24|이마트\s*24)/i.test(label)) extra(benefit(`이마트24 ${m[2]}원 X ${m[1]}개월`, '쿠폰', won(m[2]), Number(m[1]), []), name);
        else issues.push(`처음 보는 혜택 줄('${label.slice(0, 20)}')`);
      } else if ((m = block[k].match(/^데이터\s*월\s*\+?(\d+)GB 추가 제공 [×xX] (\d+)개월/))) {
        extra({ ...benefit(`데이터 매월 ${m[1]}GB 추가`, '현물', null, Number(m[2]), []), note: block[k].slice(0, 80) }, name);
      } else if ((m = block[k].match(/^결합\s*랜덤결합 시 월 \+?(\d+)GB 제공 [×xX] (\d+)개월/))) {
        extra({ ...benefit(`랜덤결합 데이터 매월 ${m[1]}GB 추가`, '현물', null, Number(m[2]), []), condition: 'bundle', note: block[k].replace(/자세히 보기$/, '').slice(0, 80) }, name);
      } else if (/^(?!총 혜택|※|정상가|프로모션가|실제).*\d[\d,]*원/.test(block[k]) && !/^(월\s*[\d,]+원|[−-]?[\d,]+원|N\s*pay)/i.test(block[k])) issues.push(`처음 보는 금액 줄('${block[k].slice(0, 24)}')`);
    }
    i = e;
  }
  if (cards.length !== ends) issues.push(`요금제 카드 수가 다름(읽음 ${cards.length} · '${END}' ${ends})`);
  return { cards, extras: [...extras.values()], issues };
}

/** 유모바일 HTML형 → {status:'accept'|'defer', reasons[], warnings[], read} */
export function freeReadUmobile(extracted) {
  const reasons = [];
  let body = extracted.sections.find((s) => s.heading === '본문(이미지 설명)');
  const text = extracted.sections.find((s) => s.heading === '본문(글자)');
  if (!body && !text) return { status: 'defer', reasons: ['본문(이미지 설명) 없음 — 금액이 이미지에만 있는 형식'], warnings: [], read: null };
  let cards = [];
  let extras = [];
  let product = false; // 상품 카드형으로 읽었는지
  for (const l of body?.lines ?? []) { const c = parseCard(l); if (c && !cards.some((x) => x.name === c.name)) cards.push(c); }
  if (!cards.length && text) { // 글자 카드형(12-18): alt 카드가 없을 때만
    let t = parseTextCards(text.lines);
    if (!t.cards.length) { t = parseProductCards(text.lines); product = t.cards.length > 0; } // 상품 카드형(2027-01-01~)
    cards = t.cards;
    extras = t.extras ?? [];
    reasons.push(...t.issues);
    if (cards.length) body = { heading: '본문(이미지 설명)', lines: [...(body?.lines ?? []), ...text.lines] };
  }
  if (!cards.length) return { status: 'defer', reasons: [body ? '요금제 카드 모양을 못 찾음' : '본문(이미지 설명) 없음 — 금액이 이미지에만 있는 형식'], warnings: [], read: null };
  const read = { plans: cards.map((c) => ({ name: c.name, fee: c.fee })), benefits: cards.flatMap((c) => c.benefits).concat(extras) };
  // ── 확인(서로 다른 숫자 잡기) ──
  if (cards.some((c) => !c.benefits.some((b) => b.medium === '네이버페이'))) reasons.push('N페이 금액이 없는 카드가 있음');
  const notice = extracted.sections.filter((s) => !s.heading.startsWith('본문')).flatMap((s) => s.lines);
  const all = [...body.lines, ...notice].join('\n');
  // ① 이벤트 코드가 두 가지 이상
  const codes = [...new Set([...all.matchAll(/이벤트\s*코드\s*:\s*([^\s.,|)]+)/g)].map((m) => m[1]))];
  if (codes.length > 1) reasons.push(`이벤트 코드가 서로 다름(${codes.join(' / ')})`);
  // ② 유의사항의 '요금제 : N페이 X만원 (Y만원 x n개월)'이 카드와 다름
  for (const l of notice) {
    const m = l.match(new RegExp(String.raw`^-?\s*(.+?)\s*:\s*N\s*페이\s*${MONEY}\s*\(\s*(${MONEY})\s*[xX×]\s*(\d+)\s*개월\s*\)`));
    if (!m) continue;
    const names = m[1].split(/\s*,\s*/);
    for (const n of names) {
      const c = cards.find((x) => x.name.replace(/\s/g, '') === n.replace(/\s/g, ''));
      const nb = c?.benefits.find((b) => b.medium === '네이버페이');
      if (!c) reasons.push(`유의사항 요금제 '${n}'가 카드에 없음`);
      else if (nb && (nb.perMonth !== money(m[2]) || nb.months !== Number(m[3]))) reasons.push(`'${n}' N페이: 카드 ${nb.perMonth}×${nb.months} ≠ 유의사항 ${money(m[2])}×${m[3]}`);
    }
  }
  // 상품 카드형: 지급 시기('가입월 기준 M+2개월 후부터 매월 20일경')와 코드를 N페이에 붙임(지급 일정 계산에 씀)
  if (product) {
    const whens = [...new Set(notice.map((l) => l.match(/^-?\s*사은품 지급일\s*:\s*(.+)$/)?.[1]?.trim()).filter(Boolean))];
    for (const b of read.benefits) if (b.medium === '네이버페이') {
      if (whens.length === 1) b.when = whens[0].slice(0, 120);
      if (codes.length === 1) b.note = `이벤트코드(${codes[0]}) 입력${/마케팅 수신 동의가 필수/.test(all) ? ' · 마케팅 수신 동의 필수' : ''}`;
    }
  }
  // ③ 지급 개월 수가 글 안에서 둘 이상('7개월간' vs '6개월간')
  const spans = [...new Set([...all.matchAll(/(\d+)\s*개월간/g)].map((m) => Number(m[1])))].filter((n) => n < 24 || !all.includes('24개월'));
  const cardMonths = [...new Set(read.benefits.filter((b) => b.medium === '네이버페이').map((b) => b.months))];
  if (cardMonths.length === 1 && spans.some((n) => n !== cardMonths[0] && n <= 12)) reasons.push(`지급 개월 수가 글 안에서 다름(카드 ${cardMonths[0]}개월, 글 ${spans.join('·')}개월간)`);
  // ④ 머리글 합계('2년 합계 54만원'·'N페이 최대 10.5만원'·'총 510,000원')가 카드 계산값 중 하나와 맞는지
  //    (달마다 금액 '최대 4만원 X 3개월'·쓰던 폰 '추가보상'은 합계가 아니라 건너뜀)
  const npTotals = cards.map((c) => c.benefits.filter((b) => b.medium === '네이버페이').reduce((s, b) => s + (b.total ?? 0), 0));
  const maxPer = Math.max(...read.benefits.map((b) => b.perMonth ?? 0));
  for (const line of all.split('\n')) {
    if (/추가\s*보상|중고|쓰던\s*폰/.test(line)) continue;
    for (const m of line.matchAll(new RegExp(String.raw`(?:합계|최대|총)\s*(${MONEY})(?!\s*[Xx×])`, 'g'))) {
      const v = money(m[1]);
      if (v === null || v <= maxPer) continue;
      if (!npTotals.includes(v)) reasons.push(`머리글 합계 ${m[1].replace(/\s/g, '')}이 카드 계산값(${[...new Set(npTotals)].join('·')})과 다름`);
    }
  }
  // 경고만(금액은 그대로 써도 됨): 이벤트 코드가 둘 이상 — 어느 코드를 넣어야 하는지 사람 확인
  const warn = reasons.filter((r) => r.startsWith('이벤트 코드'));
  const block = reasons.filter((r) => !r.startsWith('이벤트 코드'));
  return { status: block.length ? 'defer' : 'accept', reasons: block, warnings: warn, read };
}

// ── KT M모바일: 페이지 글자(본문)에 요금제 카드가 글자로 있는 행사 ──
const benefit = (name, medium, perMonth, months, plans, total = perMonth && months ? perMonth * months : null) => ({ name, medium, perMonth, months, total, plans, friend: false, condition: 'none' });
export function freeReadKtm(extracted) {
  const reasons = [], warnings = [];
  const body = extracted.sections.find((s) => s.heading === '본문');
  if (!body) return { status: 'defer', reasons: ['본문 글자 없음'], warnings, read: null };
  const L = body.lines;
  const GROUP = /^최대\s*([\d.]+)\s*만원\s*받는\s*요금제\s*(\d+)\s*종$/;
  const plans = [], benefits = [];
  if (L.includes('가입하러가기')) {
    // 카드형(1764): '가입하러가기'로 카드 나누기, 카드 = 이름 … 혜택 줄 … 'N원 월 체감가'
    let start = 0, group = null;
    const groups = [];
    for (let i = 0; i < L.length; i++) {
      const g = L[i].match(GROUP);
      if (g) { group = { total: money(`${g[1]}만원`), count: Number(g[2]), cards: [] }; groups.push(group); start = i + 1; continue; }
      if (/^네이버페이\s*매월\s*[\d,]+P$/.test(L[i]) && i === start) { start = i + 1; continue; }
      if (L[i] !== '가입하러가기') continue;
      const block = L.slice(start, i);
      start = i + 1;
      const feeIdx = block.findIndex((l) => /^([\d,]{4,7})\s*원\s*월\s*체감가/.test(l));
      if (feeIdx < 0 || !block.length) { reasons.push('카드에 요금 줄이 없음'); continue; }
      const name = block[0];
      const fee = won(block[feeIdx].match(/^([\d,]+)/)[1]);
      const card = { name, fee, cash: 0 };
      for (const l of block) {
        let m;
        if ((m = l.match(new RegExp(String.raw`M\s*마켓\s*포인트\s*(${MONEY})\s*[xX×]\s*(\d+)\s*개월`)))) { benefits.push(benefit('이벤트코드 M마켓 포인트', '포인트', money(m[1]), Number(m[2]), [name])); card.cash += money(m[1]) * Number(m[2]); }
        else if ((m = l.match(new RegExp(String.raw`바로배송\s*/\s*바로유심\s*(${MONEY})`)))) { benefits.push(benefit('바로배송/바로유심', '상품권', money(m[1]), 1, [name])); card.cash += money(m[1]); }
        else if ((m = l.match(/^네이버페이\s*매월\s*([\d.,]+\s*(?:만|천)?\s*원)\s*쿠폰/))) benefits.push(benefit(l, '네이버페이', money(m[1]), null, [name], null));
      }
      if (!benefits.some((b) => b.plans[0] === name)) reasons.push(`'${name}' 혜택 줄을 못 찾음`);
      plans.push({ name, fee });
      if (group) group.cards.push(card);
    }
    // 확인: 묶음 머리글 '최대 N만원 받는 요금제 K종'과 카드 수·합계
    for (const g of groups) {
      if (g.cards.length !== g.count) reasons.push(`'최대 ${g.total / 10000}만원 ${g.count}종' 묶음에 카드 ${g.cards.length}장`);
      for (const c of g.cards) if (c.cash !== g.total) reasons.push(`'${c.name}' 합계 ${c.cash} ≠ 머리글 ${g.total}`);
    }
    // 확인: '요금제 K종 X만원 (… / Y만원 x n개월)' 줄과 카드
    for (const l of L) {
      const m = l.match(new RegExp(String.raw`^요금제\s*(\d+)\s*종\s*(${MONEY})\s*\(.*?/\s*(${MONEY})\s*[xX×]\s*(\d+)\s*개월\)`));
      if (!m) continue;
      const n = benefits.filter((b) => b.medium === '포인트' && b.perMonth === money(m[3]) && b.months === Number(m[4])).length;
      if (n !== Number(m[1])) reasons.push(`'${l}' — 카드는 ${n}종`);
    }
  } else {
    // 한 요금제형(1828): '이름 월 N원' + '매달 N천원 쿠폰'
    const pm = L.map((l) => l.match(/^(.*?(?:\d+\s*GB|요금제).*?)\s+월\s*([\d,]{4,7})\s*원$/)).filter(Boolean);
    if (pm.length !== 1) return { status: 'defer', reasons: [`'요금제 월 N원' 줄이 ${pm.length}개`], warnings, read: null };
    const name = pm[0][1].trim();
    plans.push({ name, fee: won(pm[0][2]) });
    for (const l of L) { const m = l.match(/^매달\s*([\d.,]+\s*(?:만|천)?\s*원)\s*(쿠폰|N\s*페이|네이버페이)/); if (m) benefits.push(benefit(l, /쿠폰/.test(m[2]) ? '쿠폰' : '네이버페이', money(m[1]), null, [name], null)); }
    if (!benefits.length) reasons.push('혜택 줄을 못 찾음');
    if (L.some((l) => /^(생활|로켓|쇼핑|뷰티)$/.test(l))) warnings.push('혜택 종류를 고르는 행사(생활·로켓·쇼핑·뷰티) — 종류는 사람 확인');
    const ex = L.find((l) => /실\s*체감가/.test(l)); // 체감가 = 요금 - 매달 금액
    const ce = L.map((l) => l.match(/^월\s*([\d,]{4,7})\s*원$/)).filter(Boolean).map((m) => won(m[1]));
    if (ex && ce.length && benefits[0]?.perMonth && !ce.includes(plans[0].fee - benefits[0].perMonth)) reasons.push(`체감가(${ce.join('·')})가 요금-매달 금액(${plans[0].fee - benefits[0].perMonth})과 다름`);
  }
  if (!plans.length) reasons.push('요금제를 못 찾음');
  return { status: reasons.length ? 'defer' : 'accept', reasons, warnings, read: plans.length ? { plans, benefits } : null };
}

// ── SK세븐모바일: 유의사항 글자에 '사은품(1회 X 횟수)'과 대상 요금제 목록이 그대로 있음(12-11 확인) ──
//   형태 ① '이벤트 대상 요금제: … N종' 다음 줄에 요금제 목록(쉼표) … '사은품: 신세계 상품권 12만원 (1만원 X 12개월)'
//   형태 ② '신세계 상품권 20만원 (2만원 X 10개월) : … 총 N종' 다음 줄에 요금제 목록
//   요금(월 요금)은 행사 글자·이미지에 없음 → fee null(Gemini도 같음). 'N종'과 목록 수가 다르면 경고(목록을 따름).
const SK7_GIFT = new RegExp(String.raw`(신세계\s*상품권|네이버페이(?:\s*포인트)?|N\s*페이(?:\s*포인트)?|[가-힣A-Za-z]+\s*상품권|[가-힣A-Za-z]+\s*포인트)\s*(${MONEY})\s*\(\s*(${MONEY})\s*[Xx×]\s*(\d+)\s*개월\s*\)`);
const sk7Medium = (n) => (/네이버|N\s*페이/.test(n) ? '네이버페이' : /상품권/.test(n) ? '상품권' : /포인트/.test(n) ? '포인트' : '기타');
const splitPlans = (l) => l.split(/\s*,\s+/).map((x) => x.trim()).filter((x) => x && x.length <= 40);
/** 구역 글에서 지급 시작 달과 받는 조건(휴대폰·워치를 사야 함 / 마케팅 동의) */
const sk7Cond = (L) => {
  const when = L.find((l) => /^사은품 발송일\s*:/.test(l))?.split(':').slice(1).join(':').trim() ?? null;
  const phone = L.some((l) => /(?:워치폰|휴대폰|단말)[^.]{0,12}(?:구매|결제)/.test(l));
  return { when, ...(phone ? { condition: 'phone', need: ['phone'] } : {}) };
};
export function freeReadSk7(extracted) {
  const reasons = [], warnings = [];
  const groups = [];
  for (const sec of extracted.sections) {
    const L = sec.lines.map((l) => l.trim());
    let pending = null; // 목록은 나왔고 사은품 줄을 기다리는 중
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      const cnt = l.match(/(\d+)\s*종\s*$/);
      const g = l.match(SK7_GIFT);
      if (g && /:\s*.*\d+\s*종\s*$/.test(l)) { // 형태 ②
        const plans = splitPlans(L[i + 1] ?? '');
        groups.push({ sec: sec.heading, L, gift: g, plans, count: cnt ? Number(cnt[1]) : null });
        i++; continue;
      }
      if (/대상\s*요금제\s*:/.test(l) && cnt) { pending = { plans: splitPlans(L[i + 1] ?? ''), count: Number(cnt[1]) }; i++; continue; }
      if (pending && /^사은품\s*:/.test(l) && g) { groups.push({ sec: sec.heading, L, gift: g, plans: pending.plans, count: pending.count }); pending = null; }
    }
    if (pending) warnings.push(`'${sec.heading}': 대상 요금제 목록 뒤에 사은품 줄을 못 찾음`);
  }
  if (!groups.length) {
    // 요금제 목록 없이 '사은품: 네이버 페이 상품권 3천원' 한 줄만 있는 행사(01-02 간편유심). 인터넷 결합 사은품만 있으면 본 혜택은 그림에 있는 것이라 넘김
    const single = extracted.sections.flatMap((sec) => {
      if (/인터넷|결합/.test(sec.heading)) return [];
      const L = sec.lines.map((l) => l.trim());
      const m = L.map((l) => l.match(new RegExp(String.raw`^사은품\s*:\s*(.+?)\s*(${MONEY})$`))).find(Boolean);
      if (!m || L.some((l) => /인터넷\(?IPTV|SK\s*브로드밴드/.test(l))) return [];
      const medium = /네이버|N\s*페이/.test(m[1]) ? '네이버페이' : sk7Medium(m[1]);
      return [{ ...benefit(`${m[1]} ${m[2]}`, medium, money(m[2]), 1, 'all'), ...sk7Cond(L), note: L.find((l) => /^이벤트 기간 및 대상/.test(l))?.slice(0, 160) ?? null }];
    });
    if (single.length) return { status: 'accept', reasons, warnings, read: { plans: [], benefits: single } };
    return { status: 'defer', reasons: ['사은품·대상 요금제 목록 모양을 못 찾음'], warnings, read: null };
  }
  const plans = [], benefits = [];
  const seen = new Map();
  for (const gr of groups) {
    if (gr.plans.length < 1 || gr.plans.some((p) => !/\(|GB|PICK|유심|요금제/.test(p))) { reasons.push(`'${gr.sec}' 목록이 요금제 목록 같지 않음`); continue; }
    if (gr.count !== null && gr.count !== gr.plans.length) warnings.push(`'${gr.sec}': 'N종'은 ${gr.count}인데 목록은 ${gr.plans.length}개(목록을 따름)`);
    for (const p of gr.plans) { if (!seen.has(p)) { seen.set(p, []); plans.push({ name: p, fee: null }); } seen.get(p).push(gr); }
    const [, name, , per, months] = gr.gift;
    benefits.push(benefit(`${gr.gift[0].replace(/\s+/g, ' ')}`, sk7Medium(name), money(per), Number(months), gr.plans));
    Object.assign(benefits.at(-1), sk7Cond(gr.L));
  }
  // 한 요금제가 두 사은품 목록에 들면(중복 지급 안 됨이라 적혀 있음) 사람 확인
  const dup = [...seen].filter(([, gs]) => new Set(gs.map((g) => g.gift[0])).size > 1).map(([p]) => p);
  if (dup.length) reasons.push(`요금제 ${dup.length}개가 서로 다른 사은품 목록에 함께 있음(중복 지급 안 됨) — 예: ${dup.slice(0, 3).join(', ')}`);
  return { status: reasons.length ? 'defer' : 'accept', reasons, warnings, read: { plans, benefits } };
}

/** 통신사별 무료 판독. 모르는 형식은 넘김 */
export function freeRead(slug, extracted) {
  if (slug === 'umobile') return freeReadUmobile(extracted);
  if (slug === 'ktmmobile') return freeReadKtm(extracted);
  if (slug === 'sk7mobile') return freeReadSk7(extracted);
  return { status: 'defer', reasons: ['이 통신사 형식은 아직 무료 판독기 없음'], warnings: [], read: null };
}

/**
 * SK세븐 요금제 목록 화면(헤드리스로 그린 HTML, 수집기가 snapshots/plan-pages/sk7mobile/usim/에 보관) → Map(요금제 이름 → { fee, list })
 * 화면 모양: 요금제 이름 줄 다음 몇 줄 안에 'N원'(할인 있으면 '정가 원 · 할인가 원') — 마지막 가격을 월 요금으로.
 * 12-13 확인: 정답지 2건의 이미지 카드 요금 16개 전부 일치, 무료 판독 SK세븐 요금제 866개 중 812개를 찾음.
 */
export function parseSk7PlanList(html) {
  const t = String(html ?? '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ');
  const L = t.split('\n').map((x) => x.trim()).filter(Boolean);
  const NUM = /^\d{1,3}(,\d{3})+$/;
  const isName = (l) => /\((?:\d|[^)]*(GB|MB|분|맘껏))[^)]*\)\s*$/.test(l) && l.length <= 40 && !l.startsWith('*');
  const out = new Map();
  const conflicts = new Set();
  for (let i = 0; i < L.length; i++) {
    if (!isName(L[i])) continue;
    const prices = [];
    for (let j = i + 1; j < Math.min(L.length, i + 10); j++) {
      if (isName(L[j])) break;
      if (NUM.test(L[j]) && L[j + 1] === '원') prices.push(Number(L[j].replace(/,/g, '')));
      if (/혜택 제공|지금 가입 시/.test(L[j])) break;
    }
    if (!prices.length) continue;
    const fee = prices.at(-1);
    const prev = out.get(L[i]);
    if (prev && prev.fee !== fee) conflicts.add(L[i]);
    else if (!prev) out.set(L[i], { fee, list: prices.length > 1 ? prices[0] : null });
  }
  for (const n of conflicts) out.delete(n); // 같은 이름에 요금이 둘이면 쓰지 않음
  return out;
}

/**
 * 헬로 공개 요금제 목록 화면(헤드리스로 그린 HTML, snapshots/plan-pages/hellomobile/usim/) →
 *   Map(공백 뺀 이름 → { name, fee, step, code, gifts: [{ text, price }] })
 * 요금제 하나가 <li class="list-item"> 한 칸: 이름(plan-rate-name)·화면 요금(priceNum)·'N개월 후 N원'·혜택 줄(gift-info의 data-text/data-price).
 * 같은 이름에 요금이 둘이면 안 씀.
 * 12-14 글자 줄 방식(1판)은 이름 옆 꼬리표('매월 데이터 10GB * 24개월'·'[혜택형]')를 이름으로 잘못 잡아 109개 중 91개만 읽음 →
 *   칸 방식으로 바꿈: 109개 전부, 수집기 state/plans/hellomobile.json(코드 기준)과 이름·요금 모두 같음.
 * 12-14 확인: 정답지 헬로 요금 61개 중 56개가 목록 요금에 있음(빠진 5개는 제휴·외국인 요금제),
 *   이름이 똑같은 요금제는 대부분 요금이 같으나 기간이 지나 값이 바뀐 것(18,500→18,700)·정답지가 이름을 줄여 쓴 것도 있음 → 덮어쓰지 말고 빈 요금 채우기·경고만.
 */
export function parseHelloPlanList(html) {
  const dec = (x) => String(x ?? '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
  const txt = (x) => dec(String(x ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const out = new Map();
  const bad = new Set();
  for (const blk of String(html ?? '').split(/<li class="list-item\b/).slice(1)) {
    const name = txt(/class="plan-rate-name"[^>]*>([\s\S]*?)<\/div>/.exec(blk)?.[1]);
    const fee = Number((/id="priceNum"[^>]*>([\d,]+)</.exec(blk)?.[1] ?? '').replace(/,/g, '')) || null;
    if (!name || !fee) continue;
    const step = /(\d+개월 후\s*[\d,]+원)/.exec(txt(blk))?.[1]?.replace(/\s+/g, ' ') ?? null;
    const gifts = [...blk.matchAll(/data-text="([^"]*)"\s+data-price="([^"]*)"/g)].map((m) => ({ text: dec(m[1]).trim(), price: /^\d+$/.test(m[2]) ? Number(m[2]) : null }));
    const code = /data-ga4-item-id="([^"]+)"/.exec(blk)?.[1] ?? null;
    const key = name.replace(/\s+/g, '');
    if (out.has(key) && out.get(key).fee !== fee) bad.add(key);
    else if (!out.has(key)) out.set(key, { name, fee, step, code, gifts });
  }
  for (const k of bad) out.delete(k);
  return out;
}

/**
 * 판독 안 '요금 조건' 맞추기(무료, 판독 자체만 봄): 대상이 전체(all)인 사은품의 안내·지급 글에 'N원 이상/미만'이 딱 하나 있으면,
 * 판독 요금제 중 그 조건을 벗어난 요금제를 돌려줌 → 경고용(값은 안 바꿈).
 * 12-15 확인: 헬로 586 '네이버페이 12만원(프로모션 코드)' 안내 '15,900원 이상'인데 대상 all → 29개 중 11개 벗어남(현대홈쇼핑 유심 1GB 11,700 등),
 *   같은 행사 친구추천 '5,000원 이상'인데 all → 4개 벗어남. 헬로 요금제 목록의 프로모션 코드 대상도 15,900원 이상과 같음(화면 요금 기준).
 * '15,900원 미만 또는 28,820원 이상'처럼 조건이 둘 이상이면 보지 않음. 요금 모르는 요금제는 셈하지 않음.
 */
export function feeConditionIssues(read) {
  const out = [];
  const plans = Array.isArray(read?.plans) ? read.plans : [];
  for (const b of Array.isArray(read?.benefits) ? read.benefits : []) {
    if (b?.plans !== 'all') continue;
    const ms = [...`${b.note ?? ''} ${b.when ?? ''}`.matchAll(/(\d{1,3}(?:,\d{3})+|\d{4,})원\s*(이상|미만)/g)];
    if (ms.length !== 1) continue;
    const n = Number(ms[0][1].replace(/,/g, ''));
    const ge = ms[0][2] === '이상';
    const bad = plans.filter((p) => Number.isFinite(p?.fee) && (ge ? p.fee < n : p.fee >= n));
    if (bad.length) out.push({ benefit: b.name, cond: ms[0][0].replace(/\s+/g, ' '), bad: bad.map((p) => ({ name: p.name, fee: p.fee })), of: plans.length });
  }
  return out;
}
