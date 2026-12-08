'use strict';

/* 포항제철고 면접 예상문제 생성기. 정적 웹앱, 빌드 없음, 서버 없음.
 * API 키는 sessionStorage에만 저장하며, 영구 저장소는 쓰지 않습니다. */

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';
const MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'];
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const SECTIONS = ['인문', '자연'];
const DEFAULT_SECTION = '자연';
const ITEM_COUNT = 20;
const MAX_TOKENS = 64000;
const KEY_STORAGE = 'pohangGen.apiKey';
const MAX_SAMPLES_PER_SECTION = 2;
const MAX_SAMPLE_CHARS = 12000;
const NGRAM_WORDS = 12;
const SCHOOL = '포항제철고';

const SCHEMA_TEXT = `{
  "school": "포항제철고",
  "section": "인문" | "자연",
  "items": [ 항목 20개 ]
}
항목(item) 필드:
{
  "id": "예상 NN" (두 자리 번호, 항목 간 중복 금지),
  "title": 3~30자 제목,
  "tag": "인문" | "자연",
  "topic": 짧은 주제명 (항목 간 중복 금지),
  "stimulus_a": "제시문 가" 본문,
  "stimulus_b": "제시문 나" 본문,
  "stimulus_b_table": null 또는 { "headers": [문자열], "rows": [[문자열]] },
  "questions": [ { "no": 1 | 2 | 3, "text": 문제 } ]  (2개 또는 3개),
  "reading_guide": "제시문 독해" 문자열,
  "middle_school_concepts": ["연결할 중학교 개념"] (1~3개),
  "answers": [ 문제 수와 같은 개수의 아래 객체 ]
    {
      "no": questions의 no와 같은 번호,
      "core_answer": ["핵심 답 bullet"] (1~4개),
      "solution": "풀이(자연) 또는 근거 설명(인문)",
      "spoken_example": "구술 답변 예시" (2~5문장, 따옴표 없이),
      "criteria": ["평가 기준 1", "평가 기준 2", "평가 기준 3"] (정확히 3개),
      "points": null 또는 "배점 10점; 부분점수 ...",
      "pitfall": "확인할 점",
      "follow_up": { "question": "추가질문 (물음표로 끝남)", "example_answer": "답변 예시" }
    }
}`;

/* ============ 프롬프트 ============ */

function buildSystemPrompt(section) {
  const common = [
    `당신은 ${SCHOOL} 입학 면접 예상문제를 작성하는 전문가입니다.`,
    '출력은 JSON만 출력합니다. 마크다운, 코드펜스, 설명 문장을 붙이지 마세요. 최상위는 JSON 객체 하나입니다.',
    '각 항목은 "해설과 평가" 구조를 따릅니다: 제시문 독해, 연결할 중학교 개념, 문제 N · 핵심 답(핵심 답, 풀이 또는 근거 설명, 구술 답변 예시, 평가 기준 3개, 배점 선택, 확인할 점, 추가질문과 답변 예시).',
    '제시문은 가설적 설정입니다. 제시문 밖의 실제 사실, 공식 기준, 수치를 덧붙이지 마세요.',
    '참고 예시의 숫자, 인명, 문장을 그대로 복사하지 말고 상황과 값을 바꾸되 같은 추론 유형을 유지하세요.',
    '항목 20개의 topic은 서로 달라야 하고, id는 예상 01부터 예상 20까지 중복 없이 씁니다.',
    '문제는 2개 또는 3개이고, answers 개수와 questions 개수가 같으며 no 값이 일치해야 합니다.',
    '평가 기준은 정확히 3개이며, 추가질문은 물음표로 끝나야 합니다.',
  ];
  const sectionRules = section === '자연' ? [
    '계열: 자연. 모든 tag는 "자연"입니다.',
    '정량적으로 만드세요. 식의 연쇄, 단계별 풀이, 정확한 값을 씁니다.',
    '함정(trap)을 2~3개 넣고, 풀이에서 어떤 함정을 피했는지 드러나게 하세요.',
    '연결할 중학교 개념은 수학 또는 과학 개념이어야 합니다.',
    '그림이 필요하면 문자로 된 표(stimulus_b_table)로만 표현하고 이미지는 쓰지 마세요.',
    '풀이에는 계산 과정과 단위를 명시하세요.',
  ] : [
    '계열: 인문. 모든 tag는 "인문"입니다.',
    '자료와 관점을 비교하고, 찬반 입장을 세우되 구체적 근거 2가지 이상을 제시하게 하세요.',
    '제시문 독해는 근거와 전제를 구분하고, 전제가 성립하는지 검증하는 내용이어야 합니다.',
    '수식은 요구하지 않습니다. 풀이 대신 근거 설명을 씁니다.',
    '"언제나", "모든", "반드시" 같은 과도한 일반화는 제시문이 허용할 때만 쓰세요.',
  ];
  return [
    ...common,
    ...sectionRules,
    '',
    '[출력 스키마]',
    SCHEMA_TEXT,
    '',
    '위 스키마에 맞는 JSON만 출력하세요.',
  ].join('\n');
}

function buildUserPrompt({ section, sampleSets, notes }) {
  const samples = sampleSets.length
    ? sampleSets.map((s, i) => `### 예시 ${i + 1} (${s.id}, ${s.section})\n${s.text}`).join('\n\n')
    : '(업로드된 예시 없음: 계열 조건만 따르세요)';
  return [
    `## 계열\n${section}`,
    `## 참고 예시 (업로드 원문 발췌, 구조와 추론 유형만 참고)\n${samples}`,
    `## 추가 요청\n${notes && notes.trim() ? notes.trim() : '없음'}`,
    `## 작업\n위 조건으로 예상 면접 문제 ${ITEM_COUNT}개를 만드세요. JSON만 출력하세요.`,
  ].join('\n\n');
}

function buildPrompt({ section, sourceText, notes, validationErrors }) {
  const sets = selectSamples(parseSampleSets(sourceText), section);
  let user = buildUserPrompt({ section, sampleSets: sets, notes });
  if (validationErrors && validationErrors.length) {
    user += `\n\n## 이전 출력의 검증 오류 (모두 고쳐서 전체 JSON을 다시 출력하세요)\n${validationErrors.map((e) => `- ${e}`).join('\n')}`;
  }
  return { system: buildSystemPrompt(section), user };
}

/* ============ 원문 파싱 ============ */

function parseSampleSets(text) {
  const src = String(text || '');
  const re = /^[ \t]*예상\s*(\d{2})\b[^\n]*/gm;
  const heads = [];
  let m;
  while ((m = re.exec(src)) !== null) heads.push({ num: m[1], index: m.index });
  const map = new Map();
  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : src.length;
    const body = src.slice(h.index, end).trim();
    const tag = body.slice(0, 200).match(/\[(인문|자연)\]/);
    const set = { id: `예상 ${h.num}`, section: tag ? tag[1] : null, text: body, length: body.length };
    const key = `${set.id}|${set.section}`;
    const prev = map.get(key);
    if (!prev || set.length > prev.length) map.set(key, set); // 2025/2026 중복은 가장 긴 것을 남김
  });
  return [...map.values()];
}

function selectSamples(sets, section) {
  return sets
    .filter((s) => s.section === section)
    .sort((a, b) => b.length - a.length)
    .slice(0, MAX_SAMPLES_PER_SECTION)
    .map((s) => ({ ...s, text: s.text.slice(0, MAX_SAMPLE_CHARS) }));
}

function detectSections(text) {
  const src = String(text || '');
  return { 인문: /\[인문\]/.test(src), 자연: /\[자연\]/.test(src) };
}

/* ============ 검증 ============ */

function isNonEmptyStr(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function collectStrings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => collectStrings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => collectStrings(x, out));
  return out;
}

function buildNgramSet(text) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const set = new Set();
  for (let i = 0; i + NGRAM_WORDS <= words.length; i++) set.add(words.slice(i, i + NGRAM_WORDS).join(' '));
  return set;
}

function hasVerbatimOverlap(str, ngrams) {
  if (!ngrams || ngrams.size === 0) return false;
  const words = String(str).split(/\s+/).filter(Boolean);
  for (let i = 0; i + NGRAM_WORDS <= words.length; i++) {
    if (ngrams.has(words.slice(i, i + NGRAM_WORDS).join(' '))) return true;
  }
  return false;
}

function validateOutput(obj, options = {}) {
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
  const ctx = {
    errors,
    warnings,
    seenIds: new Set(),
    seenTopics: new Set(),
    expectedSection: options.section || null,
    ngrams: options.sourceText ? buildNgramSet(options.sourceText) : null,
  };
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
  if (typeof it.id !== 'string' || !/^예상 \d{2}$/.test(it.id)) {
    e('id 형식이 잘못되었습니다 ("예상 NN").');
  } else if (c.seenIds.has(it.id)) {
    e(`id가 중복되었습니다 (${it.id}).`);
  } else {
    c.seenIds.add(it.id);
  }
  if (!isNonEmptyStr(it.title)) e('title이 비어 있습니다.');
  else if (it.title.trim().length < 3 || it.title.trim().length > 30) e('title 길이는 3~30자여야 합니다.');
  if (!SECTIONS.includes(it.tag)) e('tag는 "인문" 또는 "자연"이어야 합니다.');
  else if (c.expectedSection && it.tag !== c.expectedSection) e(`tag가 선택한 계열(${c.expectedSection})과 다릅니다.`);
  const topicKey = String(it.topic || '').trim().toLowerCase();
  if (!topicKey) e('topic이 비어 있습니다.');
  else if (c.seenTopics.has(topicKey)) e(`topic이 중복되었습니다 (${it.topic}).`);
  else c.seenTopics.add(topicKey);
  if (!isNonEmptyStr(it.stimulus_a)) e('제시문 가(stimulus_a)가 비어 있습니다.');
  if (!isNonEmptyStr(it.stimulus_b)) e('제시문 나(stimulus_b)가 비어 있습니다.');
  if (it.stimulus_b_table !== null && it.stimulus_b_table !== undefined) {
    const t = it.stimulus_b_table;
    if (!t || !Array.isArray(t.headers) || !Array.isArray(t.rows)) {
      e('stimulus_b_table 형식이 잘못되었습니다.');
    } else {
      t.rows.forEach((r, ri) => {
        if (!Array.isArray(r) || r.length !== t.headers.length) {
          e(`stimulus_b_table의 rows[${ri}] 열 수가 headers와 맞지 않습니다.`);
        }
      });
    }
  }
  if (!isNonEmptyStr(it.reading_guide)) e('제시문 독해(reading_guide)가 비어 있습니다.');
  if (!Array.isArray(it.middle_school_concepts) || it.middle_school_concepts.length < 1 || it.middle_school_concepts.length > 3) {
    e('연결할 중학교 개념은 1~3개여야 합니다.');
  }
  const qs = Array.isArray(it.questions) ? it.questions : null;
  if (!qs || (qs.length !== 2 && qs.length !== 3)) {
    e('문제(questions)는 2개 또는 3개여야 합니다.');
  } else {
    qs.forEach((q, k) => {
      if (!q || q.no !== k + 1) e(`questions[${k}].no는 ${k + 1}이어야 합니다.`);
      if (!isNonEmptyStr(q && q.text)) e(`questions[${k}].text가 비어 있습니다.`);
    });
  }
  const ans = Array.isArray(it.answers) ? it.answers : null;
  if (!ans) {
    e('answers 배열이 없습니다.');
  } else {
    if (qs && ans.length !== qs.length) e(`answers 개수(${ans.length})가 questions 개수(${qs.length})와 같아야 합니다.`);
    ans.forEach((a, k) => validateAnswer(a, k, qs && qs[k] ? qs[k].no : null, c, p));
  }
  if (c.ngrams) {
    collectStrings(it).forEach((s) => {
      if (hasVerbatimOverlap(s, c.ngrams)) c.warnings.push(`${p}: 원문과 ${NGRAM_WORDS}단어 이상 동일한 구절이 있습니다. 확인하세요.`);
    });
  }
}

function validateAnswer(a, k, expectedNo, c, p) {
  const e = (m) => c.errors.push(`${p}: answers[${k}] ${m}`);
  if (!a || typeof a !== 'object') { e('객체가 아닙니다.'); return; }
  if (expectedNo !== null && a.no !== expectedNo) e(`no(${a.no})가 questions의 no(${expectedNo})와 다릅니다.`);
  if (!Array.isArray(a.core_answer) || a.core_answer.length < 1 || a.core_answer.length > 4) e('핵심 답(core_answer)은 1~4개여야 합니다.');
  if (!isNonEmptyStr(a.solution)) e('풀이/근거 설명(solution)이 비어 있습니다.');
  if (!isNonEmptyStr(a.spoken_example)) e('구술 답변 예시(spoken_example)가 비어 있습니다.');
  if (!Array.isArray(a.criteria) || a.criteria.length !== 3) {
    e(`평가 기준(criteria)은 정확히 3개여야 합니다 (현재 ${Array.isArray(a.criteria) ? a.criteria.length : 0}개).`);
  }
  if (a.points !== null && a.points !== undefined && typeof a.points !== 'string') e('배점(points)은 null 또는 문자열이어야 합니다.');
  if (!isNonEmptyStr(a.pitfall)) e('확인할 점(pitfall)이 비어 있습니다.');
  const f = a.follow_up;
  if (!f || !isNonEmptyStr(f.question) || !f.question.trim().endsWith('?')) e('추가질문(follow_up.question)은 물음표로 끝나야 합니다.');
  if (!f || !isNonEmptyStr(f.example_answer)) e('추가질문 답변 예시(follow_up.example_answer)가 비어 있습니다.');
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
  if (truncated) throw new ApiError(0, '출력이 최대 길이에 도달했습니다. 항목 수를 줄이거나 원문을 줄여 다시 시도하세요.');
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

/* ============ 렌더링 (textContent만 사용, 모델 출력은 HTML로 해석하지 않음) ============ */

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

function labeled(doc, label, value) {
  return append(el(doc, 'div', 'field'), el(doc, 'span', 'label', label), el(doc, 'p', 'value', value));
}

function renderAnswer(doc, a, tag, questionText) {
  const wrap = el(doc, 'div', 'answer');
  append(wrap, el(doc, 'h4', null, `문제 ${a.no} · 핵심 답`));
  if (questionText) wrap.appendChild(el(doc, 'p', 'question-ref', questionText));
  const ul = el(doc, 'ul', 'core');
  (a.core_answer || []).forEach((b) => ul.appendChild(el(doc, 'li', null, b)));
  wrap.appendChild(ul);
  wrap.appendChild(labeled(doc, tag === '자연' ? '풀이' : '근거 설명', a.solution));
  wrap.appendChild(labeled(doc, '구술 답변 예시', `"${a.spoken_example}"`));
  const ol = el(doc, 'ol', 'criteria');
  (a.criteria || []).forEach((c) => ol.appendChild(el(doc, 'li', null, c)));
  wrap.appendChild(append(el(doc, 'div', 'field'), el(doc, 'span', 'label', '평가 기준'), ol));
  if (a.points) wrap.appendChild(labeled(doc, '배점', a.points));
  wrap.appendChild(append(el(doc, 'div', 'highlight check'), el(doc, 'span', 'label', '확인할 점'), el(doc, 'p', 'value', a.pitfall)));
  const f = a.follow_up || {};
  wrap.appendChild(append(el(doc, 'div', 'highlight follow'),
    el(doc, 'span', 'label', '추가질문'),
    el(doc, 'p', 'value', f.question),
    el(doc, 'p', 'value', `답변 예시: ${f.example_answer || ''}`)));
  return wrap;
}

function renderItemCard(doc, it) {
  const card = el(doc, 'article', 'card');
  append(card,
    append(el(doc, 'header', 'card-head'),
      el(doc, 'span', 'badge', it.id),
      el(doc, 'span', it.tag === '자연' ? 'tag tag-nat' : 'tag tag-hum', it.tag),
      el(doc, 'h3', 'card-title', it.title)),
    el(doc, 'p', 'topic', `주제: ${it.topic}`));

  const stim = append(el(doc, 'section', 'block'), el(doc, 'h4', null, '제시문'));
  stim.appendChild(labeled(doc, '제시문 가', it.stimulus_a));
  stim.appendChild(labeled(doc, '제시문 나', it.stimulus_b));
  if (it.stimulus_b_table) {
    const t = it.stimulus_b_table;
    const table = el(doc, 'table', 'data');
    const thead = el(doc, 'thead', null);
    const hr = el(doc, 'tr', null);
    t.headers.forEach((h) => hr.appendChild(el(doc, 'th', null, h)));
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el(doc, 'tbody', null);
    t.rows.forEach((r) => {
      const tr = el(doc, 'tr', null);
      r.forEach((cell) => tr.appendChild(el(doc, 'td', null, cell)));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    stim.appendChild(table);
  }
  card.appendChild(stim);

  const qs = append(el(doc, 'section', 'block'), el(doc, 'h4', null, '문제'));
  (it.questions || []).forEach((q) => qs.appendChild(el(doc, 'p', 'question', `문제 ${q.no} [${it.tag}] ${q.text}`)));
  card.appendChild(qs);

  const explain = el(doc, 'details', 'block explain');
  explain.open = true;
  explain.appendChild(el(doc, 'summary', null, '해설과 평가'));
  explain.appendChild(labeled(doc, '제시문 독해', it.reading_guide));
  const concepts = el(doc, 'ul', 'concepts');
  (it.middle_school_concepts || []).forEach((c) => concepts.appendChild(el(doc, 'li', null, c)));
  explain.appendChild(append(el(doc, 'div', 'field'), el(doc, 'span', 'label', '연결할 중학교 개념'), concepts));
  (it.answers || []).forEach((a) => {
    const q = (it.questions || []).find((x) => x.no === a.no);
    explain.appendChild(renderAnswer(doc, a, it.tag, q ? q.text : ''));
  });
  card.appendChild(explain);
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
  const lines = [`# ${output.school || SCHOOL} 면접 예상문제 (${output.section || ''})`, ''];
  for (const it of output.items) {
    lines.push(`## ${it.id} ${it.title} [${it.tag}]`, '', `주제: ${it.topic}`, '');
    lines.push('### 제시문 가', it.stimulus_a, '', '### 제시문 나', it.stimulus_b, '');
    if (it.stimulus_b_table) {
      const t = it.stimulus_b_table;
      lines.push(`| ${t.headers.join(' | ')} |`, `| ${t.headers.map(() => '---').join(' | ')} |`);
      t.rows.forEach((r) => lines.push(`| ${r.join(' | ')} |`));
      lines.push('');
    }
    lines.push('### 문제');
    it.questions.forEach((q) => lines.push(`${q.no}. [${it.tag}] ${q.text}`));
    lines.push('', '### 해설과 평가', '', '#### 제시문 독해', it.reading_guide, '', '#### 연결할 중학교 개념');
    it.middle_school_concepts.forEach((c) => lines.push(`- ${c}`));
    lines.push('');
    for (const a of it.answers) {
      lines.push(`#### 문제 ${a.no} · 핵심 답`);
      a.core_answer.forEach((b) => lines.push(`- ${b}`));
      lines.push('', `**${it.tag === '자연' ? '풀이' : '근거 설명'}**`, a.solution, '', '**구술 답변 예시**', `> "${a.spoken_example}"`, '', '**평가 기준**');
      a.criteria.forEach((c, i) => lines.push(`${i + 1}. ${c}`));
      if (a.points) lines.push('', `**배점**: ${a.points}`);
      lines.push('', `**확인할 점**: ${a.pitfall}`, `**추가질문**: ${a.follow_up.question}`, `**답변 예시**: ${a.follow_up.example_answer}`, '');
    }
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
  const checked = typeof document !== 'undefined' ? document.querySelector('input[name="section"]:checked') : null;
  return {
    section: checked ? checked.value : DEFAULT_SECTION,
    model: els.model.value,
    notes: els.notes.value,
    sourceText: els.source.value,
  };
}

function setStatus(msg) {
  if (els.status) els.status.textContent = msg;
}

function showErrors(errors, warnings = []) {
  els.errorBox.replaceChildren();
  const h = el(document, 'p', 'error-title', `검증 실패 (${errors.length}건)`);
  els.errorBox.appendChild(h);
  const ul = el(document, 'ul', null);
  errors.forEach((e) => ul.appendChild(el(document, 'li', null, e)));
  els.errorBox.appendChild(ul);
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
    showErrors(['API 키를 입력하세요. 키가 없다면 "프롬프트 복사"로 다른 챗봇에 붙여넣을 수 있습니다.']);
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
    const result = validateOutput(obj, { section: input.section, sourceText: input.sourceText });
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

function refreshSourceDependent() {
  const text = els.source.value;
  const avail = detectSections(text);
  const tagged = SECTIONS.filter((s) => avail[s]);
  const radios = Array.from(document.querySelectorAll('input[name="section"]'));
  radios.forEach((r) => { r.disabled = false; });
  if (tagged.length === 1) {
    radios.forEach((r) => { if (r.value !== tagged[0]) r.disabled = true; });
    const pick = radios.find((r) => r.value === tagged[0]);
    if (pick) pick.checked = true;
    els.sectionNote.textContent = `업로드된 원문에는 "${tagged[0]}" 계열만 있어 다른 계열 선택을 비활성화했습니다.`;
  } else {
    els.sectionNote.textContent = '';
  }
  const sets = parseSampleSets(text);
  const sel = readInput().section;
  const used = selectSamples(sets, sel);
  els.sampleInfo.textContent = used.length
    ? `생성에 사용할 예시: ${used.map((s) => `${s.id}(${s.section})`).join(', ')}`
    : `"${sel}" 계열 예시가 감지되지 않았습니다. 계열 조건만으로 생성합니다.`;
}

function initApp() {
  const $ = (id) => document.getElementById(id);
  els = {
    source: $('sourceText'), txtFile: $('txtFile'), pdfFile: $('pdfFile'), notes: $('notes'),
    apiKey: $('apiKey'), keyNote: $('keyNote'), clearKeyBtn: $('clearKeyBtn'), model: $('model'),
    generateBtn: $('generateBtn'), cancelBtn: $('cancelBtn'), retryBtn: $('retryBtn'),
    copyPromptBtn: $('copyPromptBtn'), status: $('status'), errorBox: $('errorBox'),
    results: $('results'), copyMdBtn: $('copyMdBtn'), printBtn: $('printBtn'), downloadBtn: $('downloadBtn'),
    sectionNote: $('sectionNote'), sampleInfo: $('sampleInfo'),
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
  els.source.addEventListener('input', refreshSourceDependent);
  document.querySelectorAll('input[name="section"]').forEach((r) => r.addEventListener('change', refreshSourceDependent));
  els.txtFile.addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    els.source.value = await f.text();
    refreshSourceDependent();
  });
  els.pdfFile.addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try {
      setStatus('PDF에서 텍스트를 추출하는 중입니다.');
      els.source.value = await extractPdfText(f);
      refreshSourceDependent();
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
    const html = buildStandaloneHtml(els.results.innerHTML, css, `${SCHOOL} 면접 예상문제 (${state.lastOutput.section})`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    a.download = `pohang-interview-${state.lastOutput.section}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  setResultButtons(false);
  refreshSourceDependent();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    buildSystemPrompt, buildUserPrompt, buildPrompt, parseSampleSets, selectSamples, detectSections,
    validateOutput, buildNgramSet, parseModelJson, renderResults, toMarkdown, promptAsText,
    describeApiError, callMessagesApi, copyPrompt, ITEM_COUNT,
  };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && document.getElementById('generateBtn')) {
  initApp();
}
