/**
 * library.test.js — インタープリター単体の表の層（src/lib/js-interpreter.js。ADR-107 の B8。P7-012）
 *
 * PyVisualizer の multilang-plan.md 8 節の決めごと 2〜5・8：export の一覧・結果の形・値の JSON の形・repr（本物の util.inspect と比べる）・
 * 全部の例（tests/cases）のトレースに、決めた形でない値（unknown・エンジンの内部）が出ないこと。
 * 後半（P7-013）：配布物（scripts/build-lib.mjs）を Node で import してソースと比べる・CLI・利用例・説明の Known Limitations。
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

// ── 配布物と CLI（P7-013。ADR-107 の B8 後半。GoVisualizer の tests/library.test.js の写し） ──
// scripts/build-lib.mjs で作った配布物（共通コアと @lezer/javascript を中に含めた 1 つの ES モジュール）を Node で import し、ソースと同じに動くことを確かめる

import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { before, after } from 'node:test';
import { buildLib, changelogHas, coreInfo, libNames, releaseTag } from '../scripts/build-lib.mjs';
import { errorText, parseArgs } from '../scripts/run.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const API = ['BUILD', 'VERSION', 'createDebugger', 'repr', 'run', 'toJSON', 'traceToJSON', 'typeName'];
let outDir;
let built;
let dist;

before(async () => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'js-interpreter-lib-'));
  built = await buildLib({ outDir });
  dist = await import(pathToFileURL(built.lib).href);
});
after(() => { if (outDir) fs.rmSync(outDir, { recursive: true, force: true }); });

test('配布物：名前・export の一覧・BUILD（版・共通コアのタグとコミット・このリポジトリのコミット）', () => {
  assert.deepEqual(libNames(), { lib: 'js-interpreter.js', cli: 'js-interpreter-cli.mjs' });
  assert.deepEqual(libNames('0.1.0'), { lib: 'js-interpreter-0.1.0.js', cli: 'js-interpreter-cli-0.1.0.mjs' });
  assert.equal(releaseTag('0.1.0'), 'js-interpreter-v0.1.0');
  assert.deepEqual(Object.keys(dist).sort(), API);
  assert.equal(dist.VERSION, VERSION);
  assert.ok(Object.isFrozen(dist.BUILD));
  assert.deepEqual(Object.keys(dist.BUILD), ['version', 'core', 'coreCommit', 'commit', 'source']);
  assert.equal(dist.BUILD.version, VERSION);
  assert.equal(dist.BUILD.source, false);
  assert.match(dist.BUILD.core, /^multilang-core-\d{4}\.\d{2}\.\d{2}(\.\d+)?$/);
  assert.deepEqual({ core: dist.BUILD.core, coreCommit: dist.BUILD.coreCommit }, coreInfo());
  assert.match(dist.BUILD.coreCommit, /^[0-9a-f]{40}$/);
  assert.match(dist.BUILD.commit, /^[0-9a-f]{40}(-dirty)?$/);
});

test('配布物：先頭にライセンスの表示（このリポジトリと、中に含めたパッケージ）。Node の組み込みのモジュールを使わない', () => {
  const text = fs.readFileSync(built.lib, 'utf8');
  const head = text.slice(0, text.indexOf('*/') + 2);
  assert.match(head, new RegExp(`^/\\*!\\n \\* js-interpreter ${VERSION.replace(/\./g, '\\.')} `));
  assert.match(head, /MIT License\. Copyright \(c\) 2026 tanaka/);
  for (const p of ['@lezer/common', '@lezer/javascript', '@lezer/lr']) assert.ok(head.includes(` *   ${p} (MIT) `), p);
  assert.deepEqual(built.packages.map(p => p.name), ['@lezer/common', '@lezer/highlight', '@lezer/javascript', '@lezer/lr']);
  // ブラウザでも動く：import は 1 つもなく、node: のモジュールを読まない
  assert.doesNotMatch(text, /^import /m);
  assert.doesNotMatch(text, /from ["']node:/);
  assert.ok(fs.readFileSync(built.cli, 'utf8').startsWith('#!/usr/bin/env node\n/*!\n * js-interpreter '));
});

test('配布物：全部の例（tests/cases）で、ソースと同じ結果・同じトレース（traceToJSON）になる', () => {
  const hash = (trace, L) => {
    const h = crypto.createHash('sha256');
    for (const ev of L.traceToJSON(trace)) h.update(JSON.stringify(ev));
    return h.digest('hex');
  };
  const files = fs.readdirSync(CASES).filter(f => f.endsWith('.js')).sort();
  assert.ok(files.length >= 30);
  for (const f of files) {
    const src = fs.readFileSync(path.join(CASES, f), 'utf8');
    const stdinPath = path.join(CASES, f.replace(/\.js$/, '.stdin'));
    const opts = fs.existsSync(stdinPath) ? { stdin: fs.readFileSync(stdinPath, 'utf8') } : {};
    const sum = (L) => {
      const r = L.run(src, opts);
      const dbg = L.createDebugger(r);
      let stops = 0;
      for (dbg.humanStep(); !dbg.isDone(); dbg.humanStep()) stops++;
      // 乱数（crypto.randomUUID など）の値はトレースに入るので、乱数を使う例はトレースの中身を比べない
      const random = /randomUUID|getRandomValues|Math\.random/.test(src);
      return { status: r.status, output: r.output, error: r.error, events: r.trace.length, stops, trace: random ? null : hash(r.trace, L) };
    };
    assert.deepEqual(sum(dist), sum(lib), f);
  }
});

test('配布物：エラーの結果と toJSON・repr・typeName もソースと同じ', () => {
  for (const src of ['let x = ;', 'with (a) {}', 'null.x;', 'throw { a: 1 };', "require('http');", 'while (true) {}']) {
    const pick = (r) => ({ status: r.status, error: r.error, events: r.trace.length });
    assert.deepEqual(pick(dist.run(src, { maxSteps: 1000 })), pick(run(src, { maxSteps: 1000 })), src);
    assert.deepEqual(dist.run(src, { lang: 'ja', maxSteps: 1000 }).error, run(src, { lang: 'ja', maxSteps: 1000 }).error, src);
  }
  const r = dist.run('const m = new Map([[1, [2]]]);\nclass P { constructor() { this.x = 1; } }\nconst p = new P();\n');
  const env = r.trace.at(-1).env.at(-1);
  assert.deepEqual(dist.toJSON(env.m), toJSON(env.m));
  assert.deepEqual([dist.repr(env.m), dist.repr(env.p)], ['Map(1) { 1 => [ 2 ] }', 'P { x: 1 }']);
  assert.deepEqual([dist.typeName(env.m), dist.typeName(env.p)], [typeName(env.m), typeName(env.p)]);

  // まとめても、利用者に見える組み込みの関数の名前は変わらない（keepNames。無いと require が require2 になる）
  const names = "console.log(require.name, require('fs').readFileSync.name, require('readline').createInterface.name, setTimeout.name, structuredClone.name);\n";
  assert.deepEqual(dist.run(names).output, run(names).output);
  assert.deepEqual(dist.run(names).output, ['require readFileSync createInterface setTimeout structuredClone']);
});

// ── CLI（js-interpreter-cli.mjs。元は scripts/run.mjs） ──

const runCli = (args, { cwd } = {}) => spawnSync(process.execPath, [built.cli, ...args], { encoding: 'utf8', cwd });
const tmpFile = (name, text) => {
  const p = path.join(outDir, name);
  fs.writeFileSync(p, text);
  return p;
};

test('CLI：出力は本物の node と同じく console.log は標準出力、console.error・warn は標準エラー。--version', () => {
  const v = runCli(['--version']);
  assert.equal(v.status, 0);
  assert.equal(v.stdout, `${VERSION}\n`);
  const file = tmpFile('out.js', 'console.log("a", 1);\nconsole.error("e");\nprocess.stdout.write("x");\nconsole.warn("w");\nconsole.info("i");\n');
  const r = runCli([file]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'a 1\nxi\n');
  assert.match(r.stderr, /^e\nw\n\[trace \d+\]\n$/);
  const real = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.deepEqual([r.stdout, r.stderr.replace(/\[trace \d+\]\n$/, '')], [real.stdout, real.stderr]);
});

test('CLI：標準入力は 2 つ目の引数・--stdin・同じ名前の .stdin', () => {
  const file = tmpFile('in.js', "const lines = require('fs').readFileSync('/dev/stdin', 'utf8').trim().split('\\n');\nconsole.log(lines.length, lines[0]);\n");
  const input = tmpFile('input.txt', 'x y\nz\n');
  assert.equal(runCli([file, input]).stdout, '2 x y\n');
  assert.equal(runCli([file, '--stdin', input]).stdout, '2 x y\n');
  assert.equal(runCli([file]).stdout, '1 \n');
  tmpFile('in.stdin', 'a\nb\nc\n');
  assert.equal(runCli([file]).stdout, '3 a\n');
  const rl = tmpFile('rl.js', "const rl = require('readline').createInterface({ input: process.stdin });\nrl.on('line', (l) => console.log(l.toUpperCase()));\n");
  assert.equal(runCli([rl, input]).stdout, 'X Y\nZ\n');
});

test('CLI：エラーは本物の node と同じ頭の形（ファイル:行・その行・^・名前: 文面）。終了コードは 1、--lang ja は日本語', () => {
  const syntax = tmpFile('syntax.js', 'let x = ;\n');
  const s = runCli([syntax]);
  assert.equal(s.status, 1);
  assert.equal(s.stderr, `${syntax}:1\nlet x = ;\n        ^\n\nSyntaxError: Unexpected token ';'\n[trace 0]\n`);
  const real = spawnSync(process.execPath, [syntax], { encoding: 'utf8' });
  assert.ok(real.stderr.startsWith(s.stderr.replace('[trace 0]\n', '')), real.stderr);
  const thrown = tmpFile('thrown.js', 'console.log(1);\nnull.x;\n');
  const t = runCli([thrown]);
  assert.equal(t.status, 1);
  assert.equal(t.stdout, '1\n');
  assert.match(t.stderr, /:2\nnull\.x;\n\^\n\nTypeError: Cannot read properties of null \(reading 'x'\)\n\[trace \d+\]\n$/);
  assert.match(runCli([thrown, '--lang', 'ja']).stderr, /^実行時エラー（2行目）: /);
  assert.match(runCli([syntax, '--lang', 'ja']).stderr, /^構文エラー（1行目）: /);
  assert.match(runCli([tmpFile('throw1.js', 'throw 1;\n')]).stderr, /^Uncaught 1\n/);
  const unsupported = runCli([tmpFile('http.js', "require('http');\n")]);
  assert.match(unsupported.stderr, /\n\nUnsupportedError: require\('http'\) is not supported yet\n/);
  const loop = runCli([tmpFile('loop.js', 'while (true) {}\n'), '--max-steps', '500']);
  assert.equal(loop.status, 1);
  assert.match(loop.stderr, /^Execution stopped: exceeded the maximum of 500 steps\n/);
});

test('CLI：--trace はトレースを JSON（traceToJSON の形）で書く。--no-env・--no-flows', () => {
  const file = tmpFile('tr.js', 'function* g() { yield 1; }\nconst x = [...g()];\nconsole.log(x);\n');
  const out = path.join(outDir, 'trace.json');
  assert.equal(runCli([file, '--trace', out]).status, 0);
  const json = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(Object.keys(json), ['version', 'status', 'output', 'error', 'trace']);
  assert.deepEqual([json.version, json.status, json.output, json.error], [VERSION, 'ok', ['[ 1 ]'], null]);
  assert.deepEqual(json.trace, JSON.parse(JSON.stringify(traceToJSON(run(fs.readFileSync(file, 'utf8')).trace))));
  assert.ok(json.trace.some(ev => ev.flows));
  runCli([file, '--trace', out, '--no-env', '--no-flows']);
  assert.ok(JSON.parse(fs.readFileSync(out, 'utf8')).trace.every(ev => !('env' in ev) && !('flows' in ev)));
});

test('CLI：使い方の誤りは終了コード 2', () => {
  for (const args of [[], ['--lang', 'fr', 'a.js'], ['--max-steps', '0', 'a.js'], ['--bogus', 'a.js'], ['--trace'], ['no-such-file.js'],
    [tmpFile('ok.js', '1;\n'), 'no-such-input.txt']]) {
    const r = runCli(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /usage: js-interpreter main\.js/, args.join(' '));
  }
  assert.deepEqual(parseArgs(['a.js', '--no-env']).env, false);
  assert.equal(errorText({ status: 'internal-error', error: { message: 'boom' } }, 'a.js', 'en'), 'boom');
});

// ── 利用例（lib/example.html）と説明（docs/library.md・docs/library.en.md） ──

test('利用例 lib/example.html：配布物を同じディレクトリから import し、例のプログラムが本物の Node と同じ出力になる', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'lib/example.html'), 'utf8');
  assert.match(html, /import \{ run, createDebugger, repr, VERSION \} from '\.\/js-interpreter\.js';/);
  const code = html.match(/<textarea id="code"[^>]*>([\s\S]*?)<\/textarea>/)[1];
  assert.doesNotMatch(code, /[<&]/);   // HTML の中でそのまま読める
  const r = dist.run(code);
  assert.equal(r.status, 'ok');
  const { runNodeReal } = await import('./tools/node-oracle.js');
  const real = runNodeReal(code);
  assert.equal(real.error, null);
  assert.deepEqual(r.output, real.logs.map(l => l.text));
  // ページと同じ手順で表を作れる（流れの列が埋まる）
  const dbg = dist.createDebugger(r);
  let flows = 0;
  for (dbg.humanStep(); !dbg.isDone(); dbg.humanStep()) {
    const ev = dbg.getCurrentEvent();
    if (ev.flows?.some(f => f.id === ev.flow && f.kind === 'async')) flows++;
    Object.values(dbg.getVariables('local')).map(dist.repr);
  }
  assert.ok(flows > 0);
});

const DOCS = [
  { file: 'docs/library.md', limits: '### 構文・組み込み', names: '### まだ用意していない名前', changelog: '### 変更の記録' },
  { file: 'docs/library.en.md', limits: '### Syntax and built-ins', names: '### Names not provided yet', changelog: '### Changelog' },
];
/** 見出しから次の見出しまでの、表の行（見出しの行と区切りの行を除く）をセルに分ける */
const docRows = (text, heading) => {
  const start = text.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `見出し「${heading}」がない`);
  const rest = text.slice(start + heading.length + 2);
  const end = rest.search(/^#/m);
  return rest.slice(0, end < 0 ? undefined : end).split('\n').filter(l => l.startsWith('|')).slice(2)
    .map(l => l.replace(/^\| | \|$/g, '').split(' | '));
};
const engineNames = (name) => {
  const m = fs.readFileSync(path.join(ROOT, 'src/engine/interpreter.js'), 'utf8').match(new RegExp(`const ${name} = (?:new Set\\()?\\[([^\\]]*)\\]`));
  assert.ok(m, name);
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
};

test('説明の Known Limitations の例は、本当に UnsupportedError で止まる（表の status）。日本語と英語で例が同じ', () => {
  const [ja, en] = DOCS.map(d => docRows(fs.readFileSync(path.join(ROOT, d.file), 'utf8'), d.limits).map(c => [c[0], c[2]]));
  assert.ok(ja.length >= 15);
  assert.deepEqual(en, ja);
  for (const [cell, status] of ja) {
    const src = cell.match(/^`(.*)`$/)[1];
    const r = dist.run(src);
    assert.deepEqual([r.status, r.error?.type], [status.replace(/`/g, ''), 'UnsupportedError'], src);
  }
});

test('説明の「まだ用意していない名前」は、エンジンの「まだ対応していません」の表と同じ', () => {
  for (const d of DOCS) {
    const rows = docRows(fs.readFileSync(path.join(ROOT, d.file), 'utf8'), d.names).map(c => [...c[1].matchAll(/`([^`]+)`/g)].map(m => m[1]));
    const strip = (prefix, names) => names.map(n => { assert.ok(n.startsWith(prefix), n); return n.slice(prefix.length); });
    assert.deepEqual(rows[0], engineNames('UNSUPPORTED_GLOBALS'), d.file);
    assert.deepEqual(strip('process.', rows[1]), engineNames('UNSUPPORTED_PROCESS'), d.file);
    assert.deepEqual(strip('fs.', rows[2]), engineNames('UNSUPPORTED_FS'), d.file);
    assert.deepEqual(strip('console.', rows[3]), engineNames('UNSUPPORTED_CONSOLE'), d.file);
    assert.deepEqual(strip('performance.', rows[4]), engineNames('UNSUPPORTED_PERFORMANCE'), d.file);
    assert.deepEqual(rows[5], engineNames('BROWSER_GLOBALS'), d.file);
  }
});

test('説明の変更の記録に今の版がある（--release が確かめるもの）。配布物は版管理の外（dist/）', () => {
  const ja = fs.readFileSync(path.join(ROOT, 'docs/library.md'), 'utf8');
  assert.ok(changelogHas(ja, VERSION));
  assert.ok(!changelogHas(ja, '9.9.9'));
  assert.ok(!changelogHas('# x\n| 0.1.0 | a |\n', '0.1.0'));
  assert.ok(docRows(fs.readFileSync(path.join(ROOT, 'docs/library.en.md'), 'utf8'), '### Changelog').some(c => c[0] === VERSION));
  assert.match(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8'), /^dist\/$/m);
  assert.equal(execFileSync('git', ['-C', ROOT, 'check-ignore', 'dist/js-interpreter.js'], { encoding: 'utf8' }).trim(), 'dist/js-interpreter.js');
  for (const f of ['README.md', 'README.ja.md']) assert.ok(fs.readFileSync(path.join(ROOT, f), 'utf8').includes('docs/library'), f);
});
