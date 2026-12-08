'use strict';
// 실행: node tests/run-tests.js  (외부 패키지 없음)
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(__dirname, p), 'utf8'));
const deepClone = (o) => JSON.parse(JSON.stringify(o));

// index.html 하나에 CSS/JS가 인라인되어 있으므로, 인라인 <script> 블록을 추출해 로드합니다.
function loadInlineScript() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/<script>\n([\s\S]*?)<\/script>/);
  if (!m) throw new Error('inline <script> block not found in index.html');
  const code = m[1];
  const mod = { exports: {} };
  // new Function은 구문 오류가 있으면 여기서 SyntaxError를 던집니다 (구문 검사 겸용).
  new Function('module', code)(mod);
  return { app: mod.exports, code };
}
const { app, code: appSrc } = loadInlineScript();

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}

function resolveInput(input, mock) {
  if (!input || !input.$mock) return input;
  const obj = deepClone(mock);
  for (const p of input.patch || []) {
    const keys = p.path.split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i++) cur = cur[keys[i]];
    const last = keys[keys.length - 1];
    if (p.truncate !== undefined) cur[last] = cur[last].slice(0, p.truncate);
    else cur[last] = p.value;
  }
  return obj;
}

// 최소 DOM 스텁: createElement / textContent / appendChild / replaceChildren 만 흉내냄
function makeStubDoc() {
  const made = [];
  return {
    made,
    createElement(tag) {
      const n = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        children: [],
        innerHTMLWrites: 0,
        appendChild(c) { this.children.push(c); return c; },
        replaceChildren() { this.children = []; },
        setAttribute() {},
      };
      Object.defineProperty(n, 'innerHTML', {
        set() { this.innerHTMLWrites++; },
        get() { return ''; },
      });
      made.push(n);
      return n;
    },
  };
}
function walk(node, fn) {
  fn(node);
  (node.children || []).forEach((c) => walk(c, fn));
}

const mock = readJson('mock-response.json');
const cases = readJson('validate-cases.json');
const sourceText = fs.readFileSync(path.join(__dirname, 'sample-source.txt'), 'utf8');

test('inline script parses and exports the validator', () => {
  assert.strictEqual(typeof app.validateOutput, 'function');
});

test('mock-response: validator ok with zero errors', () => {
  const r = app.validateOutput(mock);
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.ok, true);
});

test('mock-response: 20 items, unique codes and ids', () => {
  assert.strictEqual(mock.items.length, 20);
  assert.strictEqual(new Set(mock.items.map((i) => i.code)).size, 20);
  assert.strictEqual(new Set(mock.items.map((i) => i.id)).size, 20);
});

for (const c of cases) {
  test(`validate case: ${c.name}`, () => {
    const input = resolveInput(c.input, mock);
    const r = app.validateOutput(input);
    for (const sub of c.expectErrors) {
      assert.ok(r.errors.some((e) => e.includes(sub)), `expected error containing "${sub}", got ${JSON.stringify(r.errors).slice(0, 300)}`);
    }
  });
}

test('sentence counter: one sentence vs several', () => {
  assert.strictEqual(app.sentenceCount('한 문장입니다.'), 1);
  assert.strictEqual(app.sentenceCount('첫 문장이다. 둘째 문장이다.'), 2);
});

test('prompt: contains required Cheongwoon strings and JSON-only instruction', () => {
  const p = app.buildPrompt({ sourceText, notes: '' });
  const text = p.system + '\n' + p.user;
  for (const s of ['그림으로 구조 잡기', '제시문을 이렇게 읽습니다', '원문 요구에 맞춘 한 문장 답변', '1분 구술 답변 예시', '여기서 꼭 확인할 점', '창의']) {
    assert.ok(text.includes(s), `missing "${s}"`);
  }
  assert.ok(p.system.includes('JSON만 출력'));
  assert.ok(p.user.includes('예시 1'), 'sample set should be injected');
});

test('prompt: validation errors appended on retry', () => {
  const p = app.buildPrompt({ sourceText, notes: '', validationErrors: ['items 개수는 20개여야 합니다'] });
  assert.ok(p.user.includes('이전 출력의 검증 오류'));
});

test('sample parsing: keeps longest per label, picks S0NN codes', () => {
  const sets = app.parseSampleSets(sourceText);
  const labels = sets.map((s) => s.label).sort();
  assert.deepStrictEqual(labels, ['창의 A', '창의 B']);
  const a = sets.find((s) => s.label === '창의 A');
  assert.ok(a.text.includes('더 길어서'), 'longest duplicate kept');
  assert.deepStrictEqual(a.codes, ['S033']);
});

test('parseModelJson: strips code fences, rejects non-JSON', () => {
  assert.deepStrictEqual(app.parseModelJson('```json\n{"items": []}\n```'), { items: [] });
  assert.throws(() => app.parseModelJson('no json here'));
});

test('render: 20 cards, each with a concept card and one-sentence answers', () => {
  const doc = makeStubDoc();
  const container = doc.createElement('div');
  const n = app.renderResults(container, mock, { doc });
  assert.strictEqual(n, 20);
  const cards = container.children.filter((c) => c.className.split(' ').includes('card'));
  assert.strictEqual(cards.length, 20);
  let concept = 0;
  let oneSentence = 0;
  walk(container, (node) => {
    if (node.className.split(' ').includes('concept-card')) concept++;
    if (node.className.split(' ').includes('one-sentence')) oneSentence++;
  });
  assert.strictEqual(concept, 20);
  const expected = mock.items.reduce((a, it) => a + it.one_sentence_answer.length, 0);
  assert.strictEqual(oneSentence, expected);
});

test('render: HTML in model text is escaped (no IMG element, no innerHTML writes)', () => {
  const obj = deepClone(mock);
  obj.items[0].title = '<img src=x onerror=alert(1)>';
  obj.items[0].prompt.situation = '<img src=x onerror=alert(1)>';
  const doc = makeStubDoc();
  const container = doc.createElement('div');
  app.renderResults(container, obj, { doc });
  let imgs = 0;
  let found = false;
  walk(container, (node) => {
    if (node.tagName === 'IMG') imgs++;
    if (typeof node.textContent === 'string' && node.textContent.includes('<img src=x')) found = true;
  });
  assert.strictEqual(imgs, 0);
  assert.ok(found, 'payload rendered as text');
  assert.strictEqual(doc.made.reduce((a, n) => a + n.innerHTMLWrites, 0), 0);
});

test('markdown export contains every item id and the spoken answer label', () => {
  const md = app.toMarkdown(mock);
  for (const it of mock.items) assert.ok(md.includes(`## ${it.id}`));
  assert.ok(md.includes('1분 구술 답변 예시'));
});

test('security: API key is never written to localStorage; sessionStorage is used', () => {
  assert.ok(!/localStorage/.test(appSrc), 'inline script must not reference localStorage');
  assert.ok(/sessionStorage/.test(appSrc));
});

test('security: no innerHTML assignment in the inline script', () => {
  assert.ok(!/\.innerHTML\s*=/.test(appSrc));
});

test('browser access header and model IDs are present', () => {
  assert.ok(appSrc.includes("'anthropic-dangerous-direct-browser-access': 'true'"));
  assert.ok(appSrc.includes("'claude-sonnet-5-5'"));
  assert.ok(appSrc.includes("'claude-opus-5-5'"));
  assert.ok(appSrc.includes("'claude-haiku-5-5'"));
});

test('prompt copy: copyPrompt exists and is wired to the button', () => {
  assert.ok(/function copyPrompt\b/.test(appSrc));
  assert.ok(/copyPromptBtn\.addEventListener\('click', \(\) => copyPrompt\(\)\)/.test(appSrc));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
