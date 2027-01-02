// 행사 상세에 보일 말(2027-01-02 하니 님: 내부 작업용 말은 걷어 내기). 화면을 모르는 순수 모듈.
//  keepRules 공식 글자에서 '받으려면 지킬 것'만 골라 짧은 말로 / plainNotes 읽을 때 남긴 메모 중 이득에 영향을 주는 것만 쉬운 말로

const GIFT = /사은품|혜택|지급|상품권|N\s*페이|Npay/i;
const LOSE = /지급되지|지급\s*불가|재지급|받을\s*수\s*없|제외|종료되|중단|제공되지|제공이\s*불가|소멸/;
const ACTS = [['해지', /해지/], ['일시정지', /일시\s*정지|회선\s*정지|\/\s*정지|·\s*정지/], ['명의변경', /명의\s*변경/], ['요금제 변경', /요금제\s*변경|요금제로\s*변경/], ['번호변경', /번호\s*변경/]];

/**
 * @param {string[]} lines 공식 페이지 글자
 * @returns {{text: string, raw: string[]}[]} 중요한 것부터. raw는 근거가 된 공식 글자
 */
export function keepRules(lines) {
  const out = new Map();
  const add = (key, text, raw) => { const o = out.get(key) ?? { text, raw: [] }; if (!o.raw.includes(raw)) o.raw.push(raw); out.set(key, o); return o; };
  const acts = new Set();
  for (const l of lines ?? []) {
    const t = String(l ?? '').trim();
    if (!t) continue;
    let m;
    if ((m = /기존\s*회선\s*해지\s*후\s*(\d+)\s*일\s*이내\s*신규/.exec(t)) && LOSE.test(t)) add('again', `같은 통신사 회선을 해지한 지 ${m[1]}일이 안 됐으면 못 받음. 새로 개통하고 ${m[1]}일 안에 쓰던 회선을 해지해도 못 받음`, t);
    else if ((m = /\((\d+)\s*일\s*내\s*취소\s*\/\s*해지\s*고객\)/.exec(t)) && LOSE.test(t)) add('again', `${m[1]}일 안에 취소하거나 해지한 고객은 빠질 수 있음`, t);
    if (/사용량\s*조건/.test(t) && LOSE.test(t)) add('usage', '정해진 사용량을 채워야 함', t);
    if (/(마케팅|광고|혜택\s*정보).*동의/.test(t) && /필수|동의해야|동의가\s*필요|미동의|동의를\s*하셔야/.test(t)) add('agree', '가입할 때 마케팅 수신 동의하기', t);
    if ((m = /개통\s*후\s*(\d+)\s*개월\s*내\s*요금제\s*변경이?\s*불가/.exec(t))) add('plan', `개통하고 ${m[1]}개월 동안 요금제를 바꿀 수 없음`, t);
    const hit = GIFT.test(t) && LOSE.test(t) && !/^.{0,12}회선을\s*해지한\s*후|산정/.test(t) ? ACTS.filter(([, re]) => re.test(t)).map(([k]) => k) : [];
    if (hit.length >= 2 || hit[0] === '일시정지') { hit.forEach((k) => acts.add(k)); add('keep', '', t); }
  }
  if (out.has('keep')) out.get('keep').text = `혜택을 다 받을 때까지 하지 않기: ${ACTS.map(([k]) => k).filter((k) => acts.has(k)).join(', ')}`;
  return ['again', 'keep', 'usage', 'agree', 'plan'].map((k) => out.get(k)).filter(Boolean);
}

const day = (d) => (/^\d{4}-(\d{2})-(\d{2})$/.exec(d ?? '') ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : d);
/** 이득과 상관없는 작업 기록 — 보이지 않음 */
const DROP = [/^지난 기간과 달라진 문구/, /^달라진 문구 \d+줄 더/, /지난 글 — 행사 \d+의 지금 글로 바꿈/, /^이어지는 지급 표시를 뺌/, /'N종'은/, /^공식 요금제 화면에 없는 요금제라/];
const SAY = [
  [/^요금이 도중에 바뀔 수 있음: (.+?) — 계산은/, (m) => `요금이 바뀝니다: ${m[1]} (이득은 처음 요금으로 계산)`],
  [/^(.+?): 총액 ([\d,]+)원만 있고 몇 번에/, (m) => `${m[1].replace(/^이벤트코드 /, '')} ${m[2]}원은 나눠 주는 횟수를 몰라 이득에서 뺐습니다`],
  [/^(.+?): 페이지에는 (\S+?)까지로 적혀 있음/, (m) => ({ until: day(m[2]), name: m[1].replace(/\s*[:(].*$/, '') })],
  [/^혜택 종류를 고르는 행사\((.+?)\)/, (m) => `혜택을 하나 골라 받는 행사입니다: ${m[1]}`],
  [/^'(.+?)' 요금제를 하나로 정하지 못함/, (m) => `${m[1]} 요금제는 이득 계산에서 빠졌습니다`],
  [/^'(.+?)' 행사 글에 요금제 화면의 요금\(월 ([\d,]+)원\)이 없음 — 행사 글 월 ([\d,]+)원/, (m) => `${m[1]} 요금이 공식 페이지마다 다릅니다: ${m[2]}원, ${m[3]}원`],
  [/바로유심 2만원 문구/, () => '바로유심 2만원은 지금도 주는지 분명하지 않아 이득에서 뺐습니다'],
  [/^(.+?): 지급 시작 달을 모름/, (m) => `${m[1]}은(는) 언제부터 주는지 몰라 다음 달부터로 셌습니다`],
  [/^(.+?): 지급 횟수 모름/, (m) => `${m[1]}은(는) 몇 번 주는지 몰라 한 번만 셌습니다`],
  [/매월 지급 \d+줄\((.+?)\)이 같은 달부터 겹쳐 셈/, (m) => `${m[1]}: 이어서 주는 혜택이면 실제 이득은 더 적습니다`],
];
/** 읽을 때 남긴 메모 → 보일 말. 모르는 메모가 있으면 마지막에 한 줄로만 알린다 */
export function plainNotes(notes) {
  const out = new Set(); const until = new Map(); let other = false;
  for (const n of notes ?? []) {
    const t = String(n ?? '').trim();
    if (!t || DROP.some((re) => re.test(t))) continue;
    const hit = SAY.map(([re, fn]) => { const m = re.exec(t); return m ? fn(m) : null; }).find(Boolean);
    if (!hit) { other = true; continue; }
    if (typeof hit === 'string') out.add(hit);
    else until.set(hit.until, [...new Set([...(until.get(hit.until) ?? []), hit.name])]);
  }
  for (const [d, names] of until) out.add(`공식 페이지에 ${d}까지로 적힌 혜택이 있습니다. 가입 전에 확인하세요: ${names.join(', ')}`);
  if (other) out.add('공식 페이지와 다르게 읽었을 수 있습니다. 가입 전에 금액을 확인하세요');
  return [...out];
}

/** 기록 속 표기(M+2회차 등)를 화면에 보일 말로 */
export const easyWhen = (t) => String(t ?? '')
  .replace(/^미상$/, '때 모름').replace(/M\s*\+\s*0(?!\d)(?:\s*회차)?/g, '개통한 달').replace(/M\s*\+\s*(\d+)(?:\s*회차)?/g, '개통 $1개월 뒤')
  .replace(/(\d+)\s*회차/g, '$1번째').replace(/\(단위 미상\)/g, '(종류 모름)');
