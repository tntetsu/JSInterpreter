/**
 * library.test.js — インタープリター単体の表の層（src/lib/js-interpreter.js。ADR-107 の B8。P7-012）
 *
 * PyVisualizer の multilang-plan.md 8 節の決めごと 2〜5・8：export の一覧・結果の形・値の JSON の形・repr（本物の util.inspect と比べる）・
 * 全部の例（tests/cases）のトレースに、決めた形でない値（unknown・エンジンの内部）が出ないこと。
 * 配布物（scripts/build-lib.mjs）を import するテストは P7-013 で足す。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import vm from 'node:vm';
import * as lib from '../src/lib/js-interpreter.js';
import { JSDebugger } from '../src/engine/debugger.js';

const { run, createDebugger, toJSON, repr, typeName, traceToJSON, VERSION, BUILD } = lib;
const CASES = path.join(import.meta.dirname, 'cases');

/** 最後のイベントの変数（いちばん外のスコープ） */
const lastEnv = (r) => r.trace.at(-1).env.at(-1);

test('export の一覧は、ほかの言語と同じ 8 つ', () => {
  assert.deepEqual(Object.keys(lib).sort(), ['BUILD', 'VERSION', 'createDebugger', 'repr', 'run', 'toJSON', 'traceToJSON', 'typeName']);
  assert.match(VERSION, /^0\.\d+\.\d+$/);
  assert.deepEqual(BUILD, { version: VERSION, core: null, coreCommit: null, commit: null, source: true });
  assert.ok(Object.isFrozen(BUILD));
});

test('run：正しく終わったプログラムの結果の形', () => {
  const r = run('const x = 1 + 2;\nconsole.log(x);\nconsole.log("a\\nb");\nprocess.stdout.write("p");\nprocess.stdout.write("q\\n");\n');
  assert.deepEqual(Object.keys(r), ['status', 'source', 'trace', 'output', 'consoleLogs', 'error']);
  assert.equal(r.status, 'ok');
  assert.equal(r.error, null);
  assert.deepEqual(r.output, ['3', 'a', 'b', 'pq']);
  assert.equal(r.trace[0].nodeType, 'Program');
  assert.ok(r.consoleLogs.every(l => typeof l.atIndex === 'number'));
});

test('run：標準入力を渡せる', () => {
  const r = run("const s = require('fs').readFileSync('/dev/stdin', 'utf8');\nconsole.log(s.trim().split('\\n').length);\n", { stdin: 'a\nb\n' });
  assert.deepEqual(r.output, ['2']);
});

test('run：構文エラーと、まだ扱わない構文は syntax-error（英語は本物と同じ文面、ja は日本語）', () => {
  const r = run('let x = ;');
  assert.equal(r.status, 'syntax-error');
  assert.deepEqual(r.trace, []);
  assert.deepEqual(r.error, { type: 'SyntaxError', message: "Unexpected token ';'", line: 1, column: 9 });
  const u = run('with (a) {}');
  assert.equal(u.status, 'syntax-error');
  assert.equal(u.error.type, 'UnsupportedError');
  assert.equal(u.error.message, 'with statement is not supported yet');
  assert.match(run('with (a) {}', { lang: 'ja' }).error.message, /まだ対応していません/);
  assert.notEqual(run('let x = ;', { lang: 'ja' }).error.message, "Unexpected token ';'");
});

test('run：捕まえなかった例外は runtime-error。type は例外の名前、そこまでのトレースと出力を付ける', () => {
  const r = run('console.log(1);\nnull.x;\n');
  assert.equal(r.status, 'runtime-error');
  assert.deepEqual(r.error, { type: 'TypeError', message: "Cannot read properties of null (reading 'x')", line: 2, column: 1 });
  assert.deepEqual(r.output, ['1']);
  assert.ok(r.trace.length > 0);
  const ja = run('console.log(1);\nnull.x;\n', { lang: 'ja' });
  assert.match(ja.error.message, /null/);
  assert.notEqual(ja.error.message, r.error.message);
  // 利用者のクラス・拒否した Promise・深すぎる再帰
  assert.deepEqual(run('class MyError extends Error { constructor(m) { super(m); this.name = "MyError"; } }\nthrow new MyError("boom");').error,
    { type: 'MyError', message: 'boom', line: 2, column: 1 });
  assert.equal(run('Promise.reject(new RangeError("r"));').error.type, 'RangeError');
  assert.equal(run('function f() { f(); }\nf();').error.message, 'Maximum call stack size exceeded');
  // ゲッターの name・message は呼ばない
  const g = run('const e = new Error("x");\nObject.defineProperty(e, "message", { get() { console.log("called"); return "y"; } });\nthrow e;');
  assert.deepEqual([g.error.type, g.error.message, g.output], ['Error', '', []]);
});

test('run：まだ用意していない組み込みは UnsupportedError の runtime-error', () => {
  const r = run('console.log(0);\nrequire("http");\n');
  assert.equal(r.status, 'runtime-error');
  assert.deepEqual(r.error, { type: 'UnsupportedError', message: "require('http') is not supported yet", line: 2, column: 1 });
  assert.match(run('require("http");', { lang: 'ja' }).error.message, /まだ対応していません/);
});

test('run：Error でない値を投げたら type は Throw、値は error.value', () => {
  assert.deepEqual(run('throw 1;').error, { type: 'Throw', message: '1', line: null, column: null, value: 1 });
  const o = run('throw { a: 1, toString() { return "custom"; } };');
  assert.equal(o.error.message, 'custom');
  assert.equal(o.error.value.type, 'object');
  assert.deepEqual(o.error.value.attrs.a, 1);
  // 文字列にできない値（本物の String(e) も TypeError）
  assert.equal(run('throw Object.create(null);').error.message, 'Cannot convert object to primitive value');
});

test('run：ステップ数の上限は step-limit', () => {
  const r = run('while (true) {}', { maxSteps: 1000 });
  assert.equal(r.status, 'step-limit');
  assert.deepEqual(r.error, { type: null, message: 'Execution stopped: exceeded the maximum of 1,000 steps', line: null, column: null });
  assert.match(run('while (true) {}', { maxSteps: 1000, lang: 'ja' }).error.message, /最大ステップ数/);
});

test('run：引数の誤りは投げる（JS のエラーではないので）', () => {
  assert.throws(() => run(1), /source must be a string/);
  assert.throws(() => run('', { lang: 'fr' }), /lang must be 'en' or 'ja'/);
});

test('createDebugger：ステップ実行が JSDebugger と同じ（流れのあるトレースの「人」の単位も）', () => {
  const src = 'function* g() {\n  yield 1;\n  yield 2;\n}\nconst it = g();\nconsole.log(it.next().value);\nasync function f() {\n  await null;\n  console.log("f");\n}\nf();\nconsole.log(it.next().value);\n';
  const human = (d) => { const out = []; while (!d.isDone()) { d.humanStep(); out.push(d.cursor); } return out; };
  assert.deepEqual(human(createDebugger(run(src))), human(new JSDebugger(src)));
  const d = createDebugger(run('let x = 1;\nx++;\nconsole.log(x);'));
  d.stepIn();
  assert.equal(d.getCurrentEvent().nodeType, 'VariableDeclaration');
  d.continue([{ line: 3 }]);
  assert.equal(d.getCurrentEvent().loc.line, 3);
  // エラーで止まったトレースでも作れる
  const e = createDebugger(run('let y = 2;\nnull.x;'));
  e.continue([]);
  assert.ok(e.isDone());
  assert.throws(() => createDebugger({}), /pass the result of run\(\)/);
  assert.throws(() => createDebugger(null), /pass the result of run\(\)/);
});

test('toJSON：値の JSON の形', () => {
  const r = run([
    'const a = [1, , 3];', 'const o = { x: a, y: a, get g() { return 1; }, set s(v) {} };', 'o.self = o;',
    'const m = new Map([[1, { k: "v" }]]);', 'const st = new Set(["s"]);', 'const z = -0, nan = NaN, inf = -Infinity, big = 10n, u = undefined, nul = null;',
    'const sym = Symbol("d"), sym0 = Symbol();', 'class P {}', 'class Q extends P {}', 'const p = new Q();', 'const pr = Promise.resolve(5);',
    'const pending = new Promise(() => {});', 'function* gen() {}', 'const it = gen();', 'const d = new Date(0), bad = new Date(NaN);',
    'const re = /a+/gi;', 'const e = new TypeError("t");', 'e.code = 1;', 'const arrow = async (x) => x;', 'const nul2 = Object.create(null);',
    'nul2.k = true;', 'let later = 1;',
  ].join('\n'));
  const env = lastEnv(r);
  const j = (k) => toJSON(env[k]);
  assert.deepEqual(j('a'), { type: 'array', items: [1, { type: 'empty' }, 3] });
  assert.deepEqual(j('o'), {
    type: 'object', id: 1, class: 'Object',
    attrs: {
      x: { type: 'array', id: 2, items: [1, { type: 'empty' }, 3] }, y: { type: 'ref', id: 2 },
      g: { type: 'accessor', get: true, set: false }, s: { type: 'accessor', get: false, set: true }, self: { type: 'ref', id: 1 },
    },
  });
  assert.deepEqual(j('m'), { type: 'map', class: 'Map', entries: [[1, { type: 'object', class: 'Object', attrs: { k: 'v' } }]] });
  assert.deepEqual(j('st'), { type: 'set', class: 'Set', items: ['s'] });
  assert.deepEqual([j('z'), j('nan'), j('inf'), j('big'), j('u'), j('nul')], [
    { type: 'number', value: '-0' }, { type: 'number', value: 'NaN' }, { type: 'number', value: '-Infinity' },
    { type: 'bigint', value: '10' }, { type: 'undefined' }, null,
  ]);
  assert.deepEqual([j('sym'), j('sym0')], [{ type: 'symbol', description: 'd' }, { type: 'symbol', description: null }]);
  assert.deepEqual([j('P'), j('Q'), j('p')], [
    { type: 'class', name: 'P', extends: null }, { type: 'class', name: 'Q', extends: 'P' }, { type: 'object', class: 'Q', attrs: {} },
  ]);
  assert.deepEqual([j('pr'), j('pending')], [
    { type: 'promise', state: 'fulfilled', value: 5, flow: null }, { type: 'promise', state: 'pending', value: null, flow: null },
  ]);
  assert.deepEqual(j('gen'), { type: 'function', name: 'gen', user: true, form: 'function', generator: true, async: false });
  assert.deepEqual(j('arrow'), { type: 'function', name: 'arrow', user: true, form: 'arrow', generator: false, async: true });
  assert.equal(j('it').type, 'generator');
  assert.equal(j('it').async, false);
  assert.deepEqual([j('d'), j('bad'), j('re')], [
    { type: 'date', class: 'Date', time: 0 }, { type: 'date', class: 'Date', time: null }, { type: 'regexp', class: 'RegExp', source: '/a+/gi' },
  ]);
  assert.deepEqual(j('e'), { type: 'error', class: 'TypeError', message: 't', attrs: { code: 1 } });
  assert.deepEqual(j('nul2'), { type: 'object', class: null, attrs: { k: true } });
  // まだ初期化していない変数（途中のイベント）
  const before = r.trace.find(ev => ev.env?.at(-1)?.later !== undefined && toJSON(ev.env.at(-1).later)?.type === 'tdz');
  assert.ok(before);
  // 組み込みの関数・生きた物のゲッター（呼ばない）
  assert.deepEqual(toJSON(Math.max), { type: 'function', name: 'max', user: false, form: 'native', generator: false, async: false });
  let called = false;
  assert.deepEqual(toJSON({ get g() { called = true; return 1; } }), { type: 'object', class: 'Object', attrs: { g: { type: 'accessor', get: true, set: false } } });
  assert.deepEqual(toJSON([1, 2].concat()), { type: 'array', items: [1, 2] });
  const live = [];
  Object.defineProperty(live, 0, { get() { called = true; return 1; }, enumerable: true });
  assert.deepEqual(toJSON(live), { type: 'array', items: [{ type: 'accessor', get: true, set: false }] });
  assert.equal(called, false);
});

test('repr：本物の util.inspect（console.log）と同じ書き方。利用者のコードは呼ばない', () => {
  const cases = [
    '[1, , 3]', '({ x: [1, 2], s: "str", n: null, u: undefined })', 'new Map([[1, { k: "v" }]])', 'new Set(["s"])', '-0', '10n', '"it\'s"',
    'Symbol("d")', '({ get g() { return 1; }, set s(v) {}, get gs() { return 1; }, set gs(v) {} })', 'new Date(0)', '/a+/gi',
    '(() => { class P { constructor() { this.v = 1; } } return new P(); })()', '(() => { const o = { a: 1 }; o.self = o; return o; })()',
    '({ a: { b: { c: { d: 1 } } } })', 'Object.create(null)', '(function named() {})', '(class K {})',
  ];
  for (const expr of cases) {
    const r = run(`const v = ${expr};`);
    assert.equal(r.status, 'ok', expr);
    assert.equal(repr(lastEnv(r).v), util.inspect(vm.runInNewContext(`(${expr})`)), expr);
  }
  // Promise（写しの印）・まだ初期化していない変数・写しの中のゲッターの印そのもの
  const p = run('const p = Promise.resolve(5);\nconst q = new Promise(() => {});');
  assert.equal(repr(lastEnv(p).p), 'Promise { 5 }');
  assert.equal(repr(lastEnv(p).q), 'Promise { <pending> }');
  const nested = run('const o = { p: Promise.resolve([1]), r: Promise.reject(2) };\no.r.catch(() => {});');
  assert.equal(repr(lastEnv(nested).o), '{ p: Promise { [ 1 ] }, r: Promise { <rejected> 2 } }');
  const t = run('let x = 1;');
  assert.equal(repr(t.trace.find(ev => typeName(ev.env?.at(-1)?.x) === null && ev.env.at(-1).x !== undefined)?.env.at(-1).x), '<uninitialized>');
  const g = run('const o = { get a() { return 1; }, set b(v) {}, get c() { return 1; }, set c(v) {} };');
  const o = lastEnv(g).o;
  assert.deepEqual(['a', 'b', 'c'].map(k => repr(o[k])), ['[Getter]', '[Setter]', '[Getter/Setter]']);
  let called = false;
  assert.equal(repr({ get g() { called = true; return 1; } }), '{ g: [Getter] }');
  assert.equal(repr({ toString() { called = true; return 'x'; } }), '{ toString: [Function: toString] }');
  assert.equal(called, false);
  // 印のない写し・プリミティブはそのまま
  assert.equal(repr('s'), "'s'");
  assert.equal(repr(1), '1');
});

test('typeName：プリミティブは typeof、オブジェクトはクラスの名前', () => {
  const r = run([
    'const n = 1, s = "", b = true, u = undefined, nul = null, big = 1n, sym = Symbol();', 'class P {}', 'const p = new P();',
    'function f() {}', 'function* gen() {}', 'async function* agen() {}', 'const it = gen(), ait = agen();',
    'const arr = [], m = new Map(), o = {}, pr = Promise.resolve(), e = new RangeError(), np = Object.create(null);',
    'const g = { get x() { return 1; } };',
  ].join('\n'));
  const env = lastEnv(r);
  const names = Object.fromEntries(Object.keys(env).map(k => [k, typeName(env[k])]));
  assert.deepEqual(names, {
    n: 'number', s: 'string', b: 'boolean', u: 'undefined', nul: 'null', big: 'bigint', sym: 'symbol', P: 'Function', p: 'P',
    f: 'Function', gen: 'Function', agen: 'Function', it: 'Generator', ait: 'AsyncGenerator',
    arr: 'Array', m: 'Map', o: 'Object', pr: 'Promise', e: 'RangeError', np: 'Object', g: 'Object',
  });
  assert.equal(typeName(env.g.x), null);   // 写しの中のゲッターの印は値ではない
});

/** 値の JSON の形の type（約束した一覧） */
const TYPES = new Set(['undefined', 'tdz', 'number', 'bigint', 'symbol', 'function', 'class', 'generator', 'promise', 'accessor',
  'array', 'map', 'set', 'date', 'regexp', 'error', 'object', 'ref', 'empty']);

/** 値の JSON が、約束した形だけでできているか（unknown・エンジンの内部が出ない） */
function checkValue(v, where) {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return;
  if (typeof v === 'number') { assert.ok(Number.isFinite(v) && !Object.is(v, -0), where); return; }
  assert.equal(typeof v, 'object', where);
  assert.ok(TYPES.has(v.type), `${where}: ${JSON.stringify(v).slice(0, 200)}`);
  for (const x of v.items ?? []) checkValue(x, where);
  for (const [k, x] of v.entries ?? []) { checkValue(k, where); checkValue(x, where); }
  for (const x of Object.values(v.attrs ?? {})) checkValue(x, where);
  if (v.type === 'promise') checkValue(v.value, where);
}

test('全部の例（tests/cases）のトレースを JSON にでき、決めた形でない値が出ない', () => {
  const files = fs.readdirSync(CASES).filter(f => f.endsWith('.js')).sort();
  assert.ok(files.length >= 30);
  for (const f of files) {
    const src = fs.readFileSync(path.join(CASES, f), 'utf8');
    const stdinPath = path.join(CASES, f.replace(/\.js$/, '.stdin'));
    const r = run(src, fs.existsSync(stdinPath) ? { stdin: fs.readFileSync(stdinPath, 'utf8') } : {});
    assert.notEqual(r.status, 'internal-error', f);
    const json = traceToJSON(r.trace);
    assert.deepEqual(JSON.parse(JSON.stringify(json)), json, f);   // 関数・undefined が混ざらない
    for (const [i, ev] of json.entries()) {
      const where = `${f} #${i}`;
      for (const s of ev.env) for (const v of Object.values(s)) checkValue(v, where);
      for (const fr of ev.callStack) for (const v of fr.args) checkValue(v, where);
      if ('value' in ev) checkValue(ev.value, where);
      for (const fl of ev.flows ?? []) for (const fr of fl.callStack ?? []) for (const v of fr.args) checkValue(v, where);
    }
    if (r.error?.value !== undefined) checkValue(r.error.value, f);
  }
});

test('traceToJSON：欄の形と、env・flows を省く', () => {
  const r = run('function* g() {\n  yield 1;\n}\nconst it = g();\nit.next();\nfunction f(a) { return a; }\nf([1]);\n');
  const json = traceToJSON(r.trace);
  assert.equal(json.length, r.trace.length);
  const keys = ['phase', 'nodeType', 'loc', 'end', 'depth', 'callDepth', 'callStack', 'matchIdx'];
  for (const ev of json) for (const k of keys) assert.ok(k in ev, k);
  const call = json.find(ev => ev.callStack.some(fr => fr.name === 'f')).callStack.at(-1);
  assert.deepEqual(call.args, [{ type: 'array', items: [1] }]);
  assert.deepEqual(Object.keys(call), ['name', 'loc', 'callId', 'args']);
  const withFlows = json.find(ev => ev.flows);
  assert.ok(withFlows.flows.some(fl => fl.kind === 'generator'));
  assert.deepEqual(Object.keys(withFlows.flows[0]), ['id', 'name', 'kind', 'state', 'wait', 'createdAt', 'loc', 'callStack']);
  assert.ok(json.some(ev => ev.flow === 2));
  const exit = json.find(ev => ev.phase === 'exit' && ev.nodeType === 'Literal');
  assert.equal(exit.value, 1);
  const bare = traceToJSON(r.trace, { env: false, flows: false });
  assert.ok(bare.every(ev => !('env' in ev) && !('flows' in ev)));
  // 同じイベントの中で同じ物を指す所は id と ref
  const shared = run('const a = [1];\nconst b = a;\n');
  const last = traceToJSON(shared.trace).at(-1).env.at(-1);
  assert.deepEqual([last.a, last.b], [{ type: 'array', id: 1, items: [1] }, { type: 'ref', id: 1 }]);
});
