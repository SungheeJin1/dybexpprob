'use strict';
// 실행: node tests/run-tests.js  (외부 패키지 없음)
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');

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

const readJson = (p) => JSON.parse(fs.readFileSync(path.join(__dirname, p), 'utf8'));
const deepClone = (o) => JSON.parse(JSON.stringify(o));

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

// 패치 적용: { "$mock": true, "patch": [ {path, value} | {path, truncate} ] }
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
  const r = app.validateOutput(mock, { section: '자연' });
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.ok, true);
});

test('mock-response: exactly 20 items with unique ids', () => {
  assert.strictEqual(mock.items.length, 20);
  assert.strictEqual(new Set(mock.items.map((i) => i.id)).size, 20);
});

for (const c of cases) {
  test(`validate case: ${c.name}`, () => {
    const input = resolveInput(c.input, mock);
    const r = app.validateOutput(input, { section: c.section || '자연' });
    for (const sub of c.expectErrors) {
      assert.ok(r.errors.some((e) => e.includes(sub)), `expected error containing "${sub}", got ${JSON.stringify(r.errors).slice(0, 300)}`);
    }
  });
}

test('prompt 인문: contains required strings and 인문 tag rules', () => {
  const p = app.buildPrompt({ section: '인문', sourceText, notes: '' });
  const text = p.system + '\n' + p.user;
  for (const s of ['제시문 가', '제시문 나', '해설과 평가', '제시문 독해', '연결할 중학교 개념', '평가 기준', '확인할 점', '추가질문', '인문']) {
    assert.ok(text.includes(s), `missing "${s}"`);
  }
  assert.ok(p.system.includes('JSON만 출력'));
  assert.ok(p.user.includes('예시 1'), 'sample set should be injected');
});

test('prompt 자연: contains 자연 and 풀이', () => {
  const p = app.buildPrompt({ section: '자연', sourceText, notes: '수학 위주로' });
  const text = p.system + '\n' + p.user;
  for (const s of ['제시문 가', '제시문 나', '해설과 평가', '제시문 독해', '연결할 중학교 개념', '평가 기준', '확인할 점', '추가질문', '자연', '풀이']) {
    assert.ok(text.includes(s), `missing "${s}"`);
  }
  assert.ok(p.user.includes('수학 위주로'), 'notes passed into prompt');
});

test('prompt: validation errors are appended on retry', () => {
  const p = app.buildPrompt({ section: '자연', sourceText, notes: '', validationErrors: ['items 개수는 20개여야 합니다'] });
  assert.ok(p.user.includes('이전 출력의 검증 오류'));
});

test('sample parsing: dedupes by id+section keeping longest, detects tags', () => {
  const sets = app.parseSampleSets(sourceText);
  const ids = sets.map((s) => `${s.id}|${s.section}`).sort();
  assert.deepStrictEqual(ids, ['예상 01|자연', '예상 12|인문']);
  const kept = sets.find((s) => s.id === '예상 01');
  assert.ok(kept.text.includes('더 길어서'), 'longest duplicate kept');
});

test('section detection: single-section text', () => {
  const d = app.detectSections(sourceText);
  assert.strictEqual(d.인문, true);
  assert.strictEqual(d.자연, true);
  const only = app.detectSections('예상 03 [자연] 내용');
  assert.deepStrictEqual(only, { 인문: false, 자연: true });
});

test('parseModelJson: strips code fences', () => {
  const raw = '```json\n{"items": []}\n```';
  assert.deepStrictEqual(app.parseModelJson(raw), { items: [] });
  assert.throws(() => app.parseModelJson('no json here'));
});

test('n-gram overlap is only a warning, not an error', () => {
  const src = Array.from({ length: 14 }, (_, i) => `단어${i}`).join(' ');
  const obj = deepClone(mock);
  obj.items[0].stimulus_a = src; // 12단어 이상 동일 구절
  const r = app.validateOutput(obj, { section: '자연', sourceText: src });
  assert.ok(r.warnings.some((w) => w.includes('동일한 구절')));
  assert.strictEqual(r.errors.length, 0);
});

test('render: 20 cards, criteria lists have 3 items each', () => {
  const doc = makeStubDoc();
  const container = doc.createElement('div');
  const n = app.renderResults(container, mock, { doc });
  assert.strictEqual(n, 20);
  const cards = container.children.filter((c) => c.className.split(' ').includes('card'));
  assert.strictEqual(cards.length, 20);
  let criteriaLists = 0;
  walk(container, (node) => {
    if (node.className === 'criteria') {
      criteriaLists++;
      assert.strictEqual(node.children.length, 3);
    }
  });
  assert.ok(criteriaLists >= 20, 'criteria lists rendered');
});

test('render: HTML in model text is escaped (no IMG element, no innerHTML writes)', () => {
  const obj = deepClone(mock);
  obj.items[0].title = '<img src=x onerror=alert(1)>';
  obj.items[0].stimulus_a = '<img src=x onerror=alert(1)>';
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

test('markdown export contains every item id', () => {
  const md = app.toMarkdown(mock);
  for (const it of mock.items) assert.ok(md.includes(`## ${it.id}`));
});

test('security: API key is never written to localStorage; sessionStorage is used', () => {
  assert.ok(!/localStorage/.test(appSrc), 'app.js must not reference localStorage');
  assert.ok(/sessionStorage/.test(appSrc));
});

test('security: no innerHTML assignment in app.js', () => {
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
  assert.ok(/copyPromptBtn'\)\.addEventListener\(|copyPromptBtn\.addEventListener\('click', \(\) => copyPrompt\(\)\)/.test(appSrc));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
