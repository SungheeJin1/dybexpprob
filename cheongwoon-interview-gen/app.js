'use strict';

/* 청운고 면접 예상문제 생성기 (창의 A-F). 정적 웹앱, 빌드 없음, 서버 없음.
 * API 키는 sessionStorage에만 저장하며, 영구 저장소는 쓰지 않습니다. */

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';
const MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'];
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const ITEM_COUNT = 20;
const MAX_TOKENS = 64000;
const KEY_STORAGE = 'cheongwoonGen.apiKey';
const MAX_SAMPLES = 3;
const MAX_SAMPLE_CHARS = 12000;
const DEFAULT_SCHOOL = '현대청운고';
const LABELS = ['창의 A', '창의 B', '창의 C', '창의 D', '창의 E', '창의 F'];

const SCHEMA_TEXT = `{
  "school": "현대청운고",
  "items": [ 항목 20개 ]
}
항목(item) 필드:
{
  "id": "창의 A-1" 형식 (라벨 + 번호, 중복 금지),
  "title": 제목,
  "code": "S0NN" 형식 (예: S001, 중복 금지),
  "prompt": { "label": "창의 A" ~ "창의 F", "situation": "창의 상황 글", "steps": [문자열] (0~4개, 1. 2. 3. 단계) },
  "questions": [ { "no": "1)" 또는 "2-1"/"2-2", "text": "문제" } ]  (1개면 no는 "1)", 2개면 "2-1", "2-2"),
  "concept_card": { "title": 개념 제목, "summary": 한두 문장 요약, "formula_chain": [줄 문자열] (2~5개), "key_link": "핵심 연결", "caveat": "해석 주의" },
  "reading_guide": ["제시문을 이렇게 읽습니다 문단"] (2~5개),
  "restated_question": "원문 요구를 다시 쓴 문장",
  "one_sentence_answer": [ { "no": questions와 같은 번호, "text": "원문 요구에 맞춘 한 문장 답변" } ],
  "spoken_answer_1min": "1분 구술 답변 예시 (5~8문장)",
  "alt_path": null 또는 "다른 답변 경로 문단",
  "check_point": "여기서 꼭 확인할 점 (1~2문장)"
}`;

/* ============ 프롬프트 ============ */

function buildSystemPrompt() {
  return [
    `당신은 ${DEFAULT_SCHOOL} 면접 창의 문제를 작성하는 전문가입니다.`,
    '출력은 JSON만 출력합니다. 마크다운, 코드펜스, 설명 문장을 붙이지 마세요. 최상위는 JSON 객체 하나입니다.',
    '모든 항목은 창의 A부터 F 중 하나의 라벨을 씁니다. 라벨 하나에 핵심 개념 하나를 두고, 그림이나 셈하기 모델로 풀게 하세요.',
    '각 항목은 "그림으로 구조 잡기"(개념 카드), "제시문을 이렇게 읽습니다"(2~5문단), "원문 요구에 맞춘 한 문장 답변", "1분 구술 답변 예시"(5~8문장), 선택 항목인 "다른 답변 경로", "여기서 꼭 확인할 점"으로 구성합니다.',
    '문제는 "문제 1)" 하나 또는 "문제 2-1" "문제 2-2" 두 개로 쓰고, 각 문제를 원문 요구에 맞게 다시 씁니다.',
    'one_sentence_answer는 문제 번호와 같은 순서로, 각 문제마다 정확히 한 문장입니다.',
    '1분 구술 답변 예시는 5~8문장이어야 하며, 원문 요구에 대한 답을 먼저 말하세요.',
    '제시문 밖의 실제 사실이나 공식을 덧붙이지 마세요. 중학교 수준의 개념만 씁니다.',
    '참고 예시의 상황, 숫자, 문장을 그대로 복사하지 말고 상황과 값을 바꾸되 같은 추론 유형을 유지하세요.',
    'code는 S001부터 S020까지 중복 없이 쓰고, 항목 간 title은 서로 달라야 합니다.',
    '',
    '[출력 스키마]',
    SCHEMA_TEXT,
    '',
    '위 스키마에 맞는 JSON만 출력하세요.',
  ].join('\n');
}

function buildUserPrompt({ sampleSets, notes }) {
  const samples = sampleSets.length
    ? sampleSets.map((s, i) => `### 예시 ${i + 1} (${s.label}${s.codes.length ? ', ' + s.codes.join('/') : ''})\n${s.text}`).join('\n\n')
    : '(업로드된 예시 없음: 창의 라벨 조건만 따르세요)';
  return [
    `## 참고 예시 (업로드 원문 발췌, 구조와 추론 유형만 참고)\n${samples}`,
    `## 추가 요청\n${notes && notes.trim() ? notes.trim() : '없음'}`,
    `## 작업\n위 조건으로 창의 면접 예상 문제 ${ITEM_COUNT}개를 만드세요. JSON만 출력하세요.`,
  ].join('\n\n');
}

function buildPrompt({ sourceText, notes, validationErrors }) {
  const sets = selectSamples(parseSampleSets(sourceText));
  let user = buildUserPrompt({ sampleSets: sets, notes });
  if (validationErrors && validationErrors.length) {
    user += `\n\n## 이전 출력의 검증 오류 (모두 고쳐서 전체 JSON을 다시 출력하세요)\n${validationErrors.map((e) => `- ${e}`).join('\n')}`;
  }
  return { system: buildSystemPrompt(), user };
}

/* ============ 원문 파싱 ============ */

function parseSampleSets(text) {
  const src = String(text || '');
  const re = /^[ \t]*창의\s*([A-F])\b[^\n]*/gm;
  const heads = [];
  let m;
  while ((m = re.exec(src)) !== null) heads.push({ letter: m[1], index: m.index });
  const map = new Map();
  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : src.length;
    const body = src.slice(h.index, end).trim();
    const codes = Array.from(new Set(body.match(/S0\d{2}/g) || []));
    const label = `창의 ${h.letter}`;
    const set = { label, codes, text: body, length: body.length };
    const prev = map.get(label);
    if (!prev || set.length > prev.length) map.set(label, set); // 같은 라벨은 가장 긴 것을 남김
  });
  return [...map.values()];
}

function selectSamples(sets) {
  return sets
    .slice()
    .sort((a, b) => b.length - a.length)
    .slice(0, MAX_SAMPLES)
    .map((s) => ({ ...s, text: s.text.slice(0, MAX_SAMPLE_CHARS) }));
}

/* ============ 검증 ============ */

function isNonEmptyStr(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

// 문장 수: 마침표/물음표/느낌표 뒤에 공백이나 끝이 오는 경우를 문장 경계로 본다.
function sentenceCount(s) {
  return String(s || '').trim().split(/(?<=[.?!。])\s+/).filter((x) => x.trim().length > 0).length;
}

function validateOutput(obj) {
  const errors = [];
  const warnings = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, errors: ['최상위 값이 JSON 객체가 아닙니다.'], warnings };
  }
  if (!Array.isArray(obj.items)) {
    return { ok: false, errors: ['items 배열이 없습니다.'], warnings };
  }
  if (obj.items.length !== ITEM_COUNT) {
    errors.push(`items 개수는 ${ITEM_COUNT}개여야 합니다 (현재 ${obj.items.length}개).`);
  }
  const ctx = { errors, warnings, seenIds: new Set(), seenCodes: new Set(), seenTitles: new Set() };
  obj.items.forEach((it, i) => validateItem(it, i, ctx));
  return { ok: errors.length === 0, errors, warnings };
}

function validateItem(it, i, c) {
  const p = `items[${i}]`;
  const e = (m) => c.errors.push(`${p}: ${m}`);
  if (!it || typeof it !== 'object' || Array.isArray(it)) {
    e('항목이 객체가 아닙니다.');
    return;
  }
  if (typeof it.id !== 'string' || !/^창의 [A-F](-\d+)?$/.test(it.id)) {
    e('id 형식이 잘못되었습니다 ("창의 A" 또는 "창의 A-1").');
  } else if (c.seenIds.has(it.id)) {
    e(`id가 중복되었습니다 (${it.id}).`);
  } else {
    c.seenIds.add(it.id);
  }
  if (!isNonEmptyStr(it.title)) e('title이 비어 있습니다.');
  else {
    const t = it.title.trim();
    if (c.seenTitles.has(t)) e(`title이 다른 항목과 중복되었습니다 (${t}).`);
    c.seenTitles.add(t);
  }
  if (typeof it.code !== 'string' || !/^S\d{3}$/.test(it.code)) {
    e(`code 형식이 잘못되었습니다 ("S0NN" 형식, 현재 "${it.code}").`);
  } else if (c.seenCodes.has(it.code)) {
    e(`code가 중복되었습니다 (${it.code}).`);
  } else {
    c.seenCodes.add(it.code);
  }
  const pr = it.prompt;
  if (!pr || typeof pr !== 'object') {
    e('prompt 객체가 없습니다.');
  } else {
    if (typeof pr.label !== 'string' || !/^창의 [A-F]$/.test(pr.label)) e(`prompt.label은 "창의 A"~"창의 F"여야 합니다.`);
    if (typeof it.id === 'string' && typeof pr.label === 'string' && !it.id.startsWith(pr.label)) e('id와 prompt.label의 라벨이 다릅니다.');
    if (!isNonEmptyStr(pr.situation)) e('prompt.situation이 비어 있습니다.');
    if (!Array.isArray(pr.steps) || pr.steps.length > 4) e('prompt.steps는 0~4개여야 합니다.');
  }
  const qs = Array.isArray(it.questions) ? it.questions : null;
  if (!qs || (qs.length !== 1 && qs.length !== 2)) {
    e('문제(questions)는 1개 또는 2개여야 합니다.');
  } else {
    const nos = qs.map((q) => (q ? q.no : undefined));
    const okShape = (qs.length === 1 && nos[0] === '1)') || (qs.length === 2 && nos[0] === '2-1' && nos[1] === '2-2');
    if (!okShape) e(`문제 번호 형식이 잘못되었습니다 (현재 ${JSON.stringify(nos)}; 1개면 "1)", 2개면 "2-1", "2-2").`);
    qs.forEach((q, k) => { if (!q || !isNonEmptyStr(q.text)) e(`questions[${k}].text가 비어 있습니다.`); });
  }
  const cc = it.concept_card;
  if (!cc || typeof cc !== 'object') {
    e('concept_card 객체가 없습니다.');
  } else {
    if (!isNonEmptyStr(cc.title)) e('concept_card.title이 비어 있습니다.');
    if (!isNonEmptyStr(cc.summary)) e('concept_card.summary가 비어 있습니다.');
    if (!Array.isArray(cc.formula_chain) || cc.formula_chain.length < 2 || cc.formula_chain.length > 5) e('formula_chain은 2~5개여야 합니다.');
    if (!isNonEmptyStr(cc.key_link)) e('key_link(핵심 연결)가 비어 있습니다.');
    if (!isNonEmptyStr(cc.caveat)) e('caveat(해석 주의)가 비어 있습니다.');
  }
  if (!Array.isArray(it.reading_guide) || it.reading_guide.length < 2 || it.reading_guide.length > 5 || !it.reading_guide.every(isNonEmptyStr)) {
    e('reading_guide는 2~5개의 비어 있지 않은 문단이어야 합니다.');
  }
  if (!isNonEmptyStr(it.restated_question)) e('restated_question이 비어 있습니다.');
  const one = Array.isArray(it.one_sentence_answer) ? it.one_sentence_answer : null;
  if (!one) {
    e('one_sentence_answer 배열이 없습니다.');
  } else {
    if (qs && one.length !== qs.length) e(`one_sentence_answer 개수(${one.length})가 questions 개수(${qs.length})와 같아야 합니다.`);
    one.forEach((a, k) => {
      if (qs && qs[k] && a && a.no !== qs[k].no) e(`one_sentence_answer[${k}].no(${a.no})가 questions 번호(${qs[k].no})와 다릅니다.`);
      if (!a || !isNonEmptyStr(a.text)) e(`one_sentence_answer[${k}].text가 비어 있습니다.`);
      else if (sentenceCount(a.text) !== 1) e(`one_sentence_answer[${k}]은 한 문장이어야 합니다 (현재 ${sentenceCount(a.text)}문장).`);
    });
  }
  if (!isNonEmptyStr(it.spoken_answer_1min)) {
    e('spoken_answer_1min이 비어 있습니다.');
  } else {
    const n = sentenceCount(it.spoken_answer_1min);
    if (n < 5 || n > 8) e(`1분 구술 답변은 5~8문장이어야 합니다 (현재 ${n}문장).`);
  }
  if (it.alt_path !== null && it.alt_path !== undefined && typeof it.alt_path !== 'string') e('alt_path는 null 또는 문자열이어야 합니다.');
  if (!isNonEmptyStr(it.check_point)) e('check_point(여기서 꼭 확인할 점)가 비어 있습니다.');
}

/* ============ API ============ */

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function describeApiError(status, msg) {
  if (status === 401) return 'API 키가 올바르지 않습니다 (401).';
  if (status === 403) return '이 키로는 요청이 허용되지 않습니다 (403).';
  if (status === 429) return '요청이 너무 많습니다. 잠시 후 다시 시도하세요 (429).';
  if (status >= 500) return `서버 오류가 발생했습니다 (${status}). 잠시 후 다시 시도하세요.`;
  return `요청이 실패했습니다 (${status}). ${msg || ''}`.trim();
}

async function readErrorMessage(res) {
  try {
    const j = await res.json();
    return (j && j.error && j.error.message) || '';
  } catch (_) {
    return '';
  }
}

async function callMessagesApi({ apiKey, model, system, user, signal, onProgress }) {
  const body = {
    model,
    max_tokens: MAX_TOKENS,
    stream: true,
    system,
    messages: [{ role: 'user', content: user }],
  };
  const res = await fetch(API_URL, {
    method: 'POST',
    signal,
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': API_VERSION,
      'content-type': 'application/json',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiError(res.status, await readErrorMessage(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  let truncated = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let ev;
      try { ev = JSON.parse(payload); } catch (_) { continue; }
      if (ev.type === 'error') throw new ApiError(0, (ev.error && ev.error.message) || '스트림 오류');
      if (ev.type === 'message_delta' && ev.delta && ev.delta.stop_reason === 'max_tokens') truncated = true;
      if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
        text += ev.delta.text;
        if (onProgress) onProgress(text.length);
      }
    }
  }
  if (truncated) throw new ApiError(0, '출력이 최대 길이에 도달했습니다. 다시 시도하세요.');
  return text;
}

function parseModelJson(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first < 0 || last < first) throw new Error('JSON 객체를 찾지 못했습니다.');
  return JSON.parse(s.slice(first, last + 1));
}

/* ============ 렌더링 (textContent만 사용) ============ */

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function append(parent, ...kids) {
  kids.forEach((k) => { if (k) parent.appendChild(k); });
  return parent;
}

function renderItemCard(doc, it) {
  const card = el(doc, 'article', 'card');
  append(card,
    append(el(doc, 'header', 'card-head'),
      el(doc, 'span', 'badge', it.id),
      el(doc, 'span', 'tag', it.code),
      el(doc, 'h3', 'card-title', it.title)));

  const pr = it.prompt || {};
  const prompt = append(el(doc, 'section', 'block prompt-block'),
    el(doc, 'span', 'label', pr.label || ''),
    el(doc, 'p', 'situation', pr.situation));
  if (pr.steps && pr.steps.length) {
    const ol = el(doc, 'ol', 'steps');
    pr.steps.forEach((s) => ol.appendChild(el(doc, 'li', null, s)));
    prompt.appendChild(ol);
  }
  card.appendChild(prompt);

  const qs = append(el(doc, 'section', 'block'), el(doc, 'h4', null, '문제'));
  (it.questions || []).forEach((q) => qs.appendChild(el(doc, 'p', 'question', `문제 ${q.no} ${q.text}`)));
  card.appendChild(qs);

  const cc = it.concept_card || {};
  const box = el(doc, 'section', 'concept-card');
  append(box, el(doc, 'h4', null, '그림으로 구조 잡기'), el(doc, 'p', 'concept-title', cc.title), el(doc, 'p', 'concept-summary', cc.summary));
  const chain = el(doc, 'div', 'formula-chain');
  (cc.formula_chain || []).forEach((line) => chain.appendChild(el(doc, 'div', 'chain-line', line)));
  box.appendChild(chain);
  append(box,
    append(el(doc, 'div', 'field'), el(doc, 'span', 'label', '핵심 연결'), el(doc, 'p', 'value', cc.key_link)),
    append(el(doc, 'div', 'field'), el(doc, 'span', 'label', '해석 주의'), el(doc, 'p', 'value', cc.caveat)));
  card.appendChild(box);

  const reading = append(el(doc, 'section', 'block'), el(doc, 'h4', null, '제시문을 이렇게 읽습니다'));
  (it.reading_guide || []).forEach((para) => reading.appendChild(el(doc, 'p', 'para', para)));
  card.appendChild(reading);

  const ans = append(el(doc, 'section', 'block'), el(doc, 'h4', null, '원문 요구에 맞춘 한 문장 답변'));
  ans.appendChild(el(doc, 'p', 'restated', it.restated_question));
  (it.one_sentence_answer || []).forEach((a) => ans.appendChild(el(doc, 'p', 'one-sentence', `${a.no} ${a.text}`)));
  card.appendChild(ans);

  const spoken = append(el(doc, 'section', 'block'), el(doc, 'h4', null, '1분 구술 답변 예시'));
  spoken.appendChild(el(doc, 'blockquote', 'spoken', it.spoken_answer_1min));
  card.appendChild(spoken);

  if (it.alt_path) {
    card.appendChild(append(el(doc, 'section', 'block'), el(doc, 'h4', null, '다른 답변 경로'), el(doc, 'p', 'para', it.alt_path)));
  }
  card.appendChild(append(el(doc, 'div', 'highlight check'), el(doc, 'span', 'label', '여기서 꼭 확인할 점'), el(doc, 'p', 'value', it.check_point)));
  return card;
}

function renderResults(container, output, opts = {}) {
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  container.replaceChildren();
  const items = (output && output.items) || [];
  items.forEach((it) => container.appendChild(renderItemCard(doc, it)));
  return items.length;
}

/* ============ 내보내기 ============ */

function toMarkdown(output) {
  const lines = [`# ${output.school || DEFAULT_SCHOOL} 창의 면접 예상문제`, ''];
  for (const it of output.items) {
    const pr = it.prompt || {};
    lines.push(`## ${it.id} ${it.title} (${it.code})`, '', `**${pr.label}** ${pr.situation}`, '');
    (pr.steps || []).forEach((s) => lines.push(`- ${s}`));
    if (pr.steps && pr.steps.length) lines.push('');
    it.questions.forEach((q) => lines.push(`- 문제 ${q.no} ${q.text}`));
    lines.push('', '### 그림으로 구조 잡기', `**${it.concept_card.title}**: ${it.concept_card.summary}`, '');
    it.concept_card.formula_chain.forEach((l) => lines.push(`    ${l}`));
    lines.push('', `- 핵심 연결: ${it.concept_card.key_link}`, `- 해석 주의: ${it.concept_card.caveat}`, '');
    lines.push('### 제시문을 이렇게 읽습니다', ...it.reading_guide.map((p) => `${p}\n`));
    lines.push('### 원문 요구에 맞춘 한 문장 답변', it.restated_question, '');
    it.one_sentence_answer.forEach((a) => lines.push(`- ${a.no} ${a.text}`));
    lines.push('', '### 1분 구술 답변 예시', `> ${it.spoken_answer_1min}`, '');
    if (it.alt_path) lines.push('### 다른 답변 경로', it.alt_path, '');
    lines.push(`**여기서 꼭 확인할 점**: ${it.check_point}`, '');
  }
  return lines.join('\n');
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function buildStandaloneHtml(bodyHtml, css, title) {
  return `<!DOCTYPE html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<title>${escapeHtml(title)}</title>\n<style>\n${css}\n</style>\n</head>\n<body>\n${bodyHtml}\n</body>\n</html>\n`;
}

/* ============ 클립보드 ============ */

async function copyText(text) {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* 아래 대체 경로 */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
  ta.remove();
  return ok;
}

function promptAsText(prompt) {
  return `## 시스템 지침\n${prompt.system}\n\n---\n\n## 사용자 입력\n${prompt.user}`;
}

async function copyPrompt() {
  const prompt = buildPrompt(readInput());
  const ok = await copyText(promptAsText(prompt));
  setStatus(ok ? '프롬프트를 클립보드에 복사했습니다. 챗봇에 붙여넣으세요.' : '복사에 실패했습니다. 프롬프트 내용을 직접 선택해 복사하세요.');
}

/* ============ UI ============ */

const state = { lastOutput: null, lastErrors: [], controller: null };
let els = {};

function readInput() {
  return { model: els.model.value, notes: els.notes.value, sourceText: els.source.value };
}

function setStatus(msg) {
  if (els.status) els.status.textContent = msg;
}

function showErrors(errors, warnings = []) {
  els.errorBox.replaceChildren();
  if (errors.length) {
    els.errorBox.appendChild(el(document, 'p', 'error-title', `검증 실패 (${errors.length}건)`));
    const ul = el(document, 'ul', null);
    errors.forEach((e) => ul.appendChild(el(document, 'li', null, e)));
    els.errorBox.appendChild(ul);
  }
  if (warnings.length) {
    const wl = el(document, 'ul', 'warn');
    warnings.forEach((w) => wl.appendChild(el(document, 'li', null, w)));
    els.errorBox.appendChild(wl);
  }
  els.errorBox.hidden = false;
}

function clearErrors() {
  els.errorBox.replaceChildren();
  els.errorBox.hidden = true;
}

function setBusy(busy) {
  els.generateBtn.disabled = busy;
  els.cancelBtn.hidden = !busy;
  if (busy) els.retryBtn.hidden = true;
}

function setResultButtons(enabled) {
  els.copyMdBtn.disabled = !enabled;
  els.printBtn.disabled = !enabled;
  els.downloadBtn.disabled = !enabled;
}

async function runGeneration({ isRetry = false } = {}) {
  clearErrors();
  const apiKey = (els.apiKey.value || '').trim();
  if (!apiKey) {
    showErrors(['API 키를 입력하세요. 키가 없다면 "프롬프트 복사"로 다른 챗봇에 붙여넣을 수 있습니다.'], []);
    return;
  }
  const input = readInput();
  if (!input.sourceText.trim()) {
    showErrors(['문제 원문을 붙여넣거나 .txt 또는 .pdf 파일을 올려 주세요.']);
    return;
  }
  const prompt = buildPrompt({ ...input, validationErrors: isRetry ? state.lastErrors : [] });
  state.controller = new AbortController();
  setBusy(true);
  try {
    setStatus('모델에 요청하는 중입니다. 응답이 길어 수 분 걸릴 수 있습니다.');
    const raw = await callMessagesApi({
      apiKey,
      model: input.model,
      system: prompt.system,
      user: prompt.user,
      signal: state.controller.signal,
      onProgress: (n) => setStatus(`생성 중... (${n.toLocaleString('ko-KR')}자 수신)`),
    });
    setStatus('응답을 검증하는 중입니다.');
    let obj;
    try {
      obj = parseModelJson(raw);
    } catch (e) {
      state.lastErrors = [`JSON 파싱 실패: ${e.message}`];
      showErrors(state.lastErrors);
      setStatus('JSON을 해석하지 못했습니다.');
      if (!isRetry) els.retryBtn.hidden = false;
      return;
    }
    const result = validateOutput(obj);
    if (!result.ok) {
      state.lastErrors = result.errors;
      showErrors(result.errors, result.warnings);
      setStatus('검증에 실패했습니다.');
      if (!isRetry) els.retryBtn.hidden = false;
      return;
    }
    state.lastOutput = obj;
    renderResults(els.results, obj);
    if (result.warnings.length) showErrors([], result.warnings);
    setStatus(`완료: ${obj.items.length}개 항목을 생성했습니다.`);
    setResultButtons(true);
  } catch (e) {
    if (e && e.name === 'AbortError') {
      setStatus('생성을 취소했습니다.');
    } else if (e instanceof ApiError) {
      showErrors([describeApiError(e.status, e.message)]);
      setStatus('요청이 실패했습니다.');
    } else if (e instanceof TypeError) {
      showErrors(['네트워크 오류입니다. 연결을 확인하세요.']);
      setStatus('네트워크 오류');
    } else {
      showErrors([e.message || String(e)]);
      setStatus('오류가 발생했습니다.');
    }
  } finally {
    setBusy(false);
    state.controller = null;
  }
}

async function extractPdfText(file) {
  if (typeof window === 'undefined' || !window.pdfjsLib) {
    throw new Error('pdf.js를 불러오지 못했습니다. 인터넷 연결을 확인하거나 텍스트를 붙여넣으세요.');
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await window.pdfjsLib.getDocument({ data }).promise;
  let out = '';
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    out += tc.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('') + '\n';
  }
  if (!out.trim()) throw new Error('PDF에서 텍스트를 찾지 못했습니다. 스캔본(이미지 PDF)은 지원하지 않습니다.');
  return out;
}

function refreshSampleInfo() {
  const used = selectSamples(parseSampleSets(els.source.value));
  els.sampleInfo.textContent = used.length
    ? `생성에 사용할 예시: ${used.map((s) => `${s.label}${s.codes.length ? ' (' + s.codes.join(', ') + ')' : ''}`).join(' / ')}`
    : '창의 예시가 감지되지 않았습니다. 라벨 조건만으로 생성합니다.';
}

function initApp() {
  const $ = (id) => document.getElementById(id);
  els = {
    source: $('sourceText'), txtFile: $('txtFile'), pdfFile: $('pdfFile'), notes: $('notes'),
    apiKey: $('apiKey'), clearKeyBtn: $('clearKeyBtn'), model: $('model'),
    generateBtn: $('generateBtn'), cancelBtn: $('cancelBtn'), retryBtn: $('retryBtn'),
    copyPromptBtn: $('copyPromptBtn'), status: $('status'), errorBox: $('errorBox'),
    results: $('results'), copyMdBtn: $('copyMdBtn'), printBtn: $('printBtn'), downloadBtn: $('downloadBtn'),
    sampleInfo: $('sampleInfo'),
  };
  MODELS.forEach((m) => {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = m;
    if (m === DEFAULT_MODEL) o.selected = true;
    els.model.appendChild(o);
  });
  if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  const saved = sessionStorage.getItem(KEY_STORAGE);
  if (saved) els.apiKey.value = saved;
  els.apiKey.addEventListener('input', () => {
    const v = els.apiKey.value.trim();
    if (v) sessionStorage.setItem(KEY_STORAGE, v);
    else sessionStorage.removeItem(KEY_STORAGE);
  });
  els.clearKeyBtn.addEventListener('click', () => {
    sessionStorage.removeItem(KEY_STORAGE);
    els.apiKey.value = '';
    setStatus('저장된 API 키를 지웠습니다.');
  });
  els.source.addEventListener('input', refreshSampleInfo);
  els.txtFile.addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    els.source.value = await f.text();
    refreshSampleInfo();
  });
  els.pdfFile.addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try {
      setStatus('PDF에서 텍스트를 추출하는 중입니다.');
      els.source.value = await extractPdfText(f);
      refreshSampleInfo();
      setStatus('PDF 텍스트를 불러왔습니다.');
    } catch (e) {
      showErrors([e.message]);
    }
  });
  els.generateBtn.addEventListener('click', () => runGeneration({ isRetry: false }));
  els.retryBtn.addEventListener('click', () => { els.retryBtn.hidden = true; runGeneration({ isRetry: true }); });
  els.cancelBtn.addEventListener('click', () => { if (state.controller) state.controller.abort(); });
  els.copyPromptBtn.addEventListener('click', () => copyPrompt());
  els.copyMdBtn.addEventListener('click', async () => {
    if (!state.lastOutput) return;
    const ok = await copyText(toMarkdown(state.lastOutput));
    setStatus(ok ? 'Markdown으로 복사했습니다.' : '복사에 실패했습니다.');
  });
  els.printBtn.addEventListener('click', () => window.print());
  els.downloadBtn.addEventListener('click', async () => {
    if (!state.lastOutput) return;
    let css = '';
    try {
      css = await (await fetch('style.css')).text();
    } catch (_) {
      css = Array.from(document.styleSheets).map((s) => { try { return Array.from(s.cssRules).map((r) => r.cssText).join('\n'); } catch (__) { return ''; } }).join('\n');
    }
    const html = buildStandaloneHtml(els.results.innerHTML, css, `${DEFAULT_SCHOOL} 창의 면접 예상문제`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    a.download = 'cheongwoon-interview.html';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  setResultButtons(false);
  refreshSampleInfo();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    buildSystemPrompt, buildUserPrompt, buildPrompt, parseSampleSets, selectSamples, validateOutput,
    sentenceCount, parseModelJson, renderResults, toMarkdown, promptAsText, describeApiError,
    callMessagesApi, copyPrompt, ITEM_COUNT,
  };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && document.getElementById('generateBtn')) {
  initApp();
}
