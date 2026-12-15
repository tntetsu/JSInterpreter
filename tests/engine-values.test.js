/**
 * engine-values.test.js — 画面への出し口（src/engine/values.js。ADR-106）
 *
 * - トレースの値（変数の写し）を、種類ごとに見分ける（describeValue）
 * - 利用者のコードを動かさない（ゲッター・static get name()・Symbol.hasInstance・差し替えた forEach など）
 * - 写しの印（Promise・Accessor）は形でなく一覧で見分ける
 * - ジェネレーター・async ジェネレーターの流れの番号（flowOf）が、トレースの flows の id と合う
 * - ブラウザ向けに 1 つにまとめたもの（esbuild）でも、同じ答えになる
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDebugger, describeValue, flowOf } from '../src/engine/debugger.js';
import { Interpreter } from '../src/engine/interpreter.js';
import { parse } from '../src/engine/parse.js';

/** プログラムの最後の行の手前（その行の文の enter）のグローバルの変数の写し */
function globalsBefore(Debugger, src, line) {
  const d = new Debugger(src);
  const ev = d.trace.find(e => e.phase === 'enter' && e.loc?.line === line && e.callDepth === 0);
  return { vars: ev.env.at(-1), event: ev, trace: d.trace };
}

const KINDS = `class A {}
class B extends A { constructor() { super(); this.x = 1; } }
function f() {}
const arrow = () => 1;
const obj = { m() {}, n: 1 };
function* gen() { yield 1; }
async function* agen() { yield 1; }
async function af() {}
const it = gen(); it.next();
const ai = agen();
const b = new B();
const m = new Map([[1, 'a'], ['k', { z: 2 }]]);
const s = new Set([2, 3]);
const d = new Date(0);
const r = /a+/gi;
const e = new TypeError("bad");
const pr = Promise.resolve(3);
const pending = new Promise(() => {});
const rejected = Promise.reject(4); rejected.catch(() => {});
const acc = { get z() { return 1; }, set w(v) {} };
const plain = { a: 1 };
const nul = Object.create(null);
const arr = [1, , 3];
const big = 10n;
const sym = Symbol("s");
const log = console.log;
let notYet = 0;
`;

test('describeValue：トレースの値を種類ごとに見分ける', () => {
  const { vars: g } = globalsBefore(JSDebugger, KINDS, 27);
  const dv = (k) => describeValue(g[k]);
  assert.deepEqual(dv('A'), { type: 'class', name: 'A', extends: null });
  assert.deepEqual(dv('B'), { type: 'class', name: 'B', extends: 'A' });
  assert.deepEqual(dv('f'), { type: 'function', name: 'f', user: true, form: 'function', generator: false, async: false });
  assert.deepEqual(dv('arrow'), { type: 'function', name: 'arrow', user: true, form: 'arrow', generator: false, async: false });
  assert.deepEqual(describeValue(g.obj.m), { type: 'function', name: 'm', user: true, form: 'method', generator: false, async: false });
  assert.deepEqual(dv('gen'), { type: 'function', name: 'gen', user: true, form: 'function', generator: true, async: false });
  assert.deepEqual(dv('agen'), { type: 'function', name: 'agen', user: true, form: 'function', generator: true, async: true });
  assert.deepEqual(dv('af'), { type: 'function', name: 'af', user: true, form: 'function', generator: false, async: true });
  assert.deepEqual(dv('log'), { type: 'function', name: 'log', user: false, form: 'native', generator: false, async: false });
  assert.equal(dv('it').type, 'generator');
  assert.equal(dv('it').async, false);
  assert.equal(dv('ai').type, 'generator');
  assert.equal(dv('ai').async, true);
  assert.deepEqual(dv('b'), { type: 'object', className: 'B' });
  assert.deepEqual(dv('m'), { type: 'map', className: 'Map', entries: [[1, 'a'], ['k', { z: 2 }]] });
  assert.deepEqual(dv('s'), { type: 'set', className: 'Set', values: [2, 3] });
  assert.deepEqual(dv('d'), { type: 'date', className: 'Date', time: 0 });
  assert.deepEqual(dv('r'), { type: 'regexp', className: 'RegExp', text: '/a+/gi' });
  assert.deepEqual(dv('e'), { type: 'error', className: 'TypeError', message: 'bad' });
  assert.deepEqual(dv('pr'), { type: 'promise', state: 'fulfilled', value: 3, flow: null });
  assert.deepEqual(dv('pending'), { type: 'promise', state: 'pending', value: undefined, flow: null });
  assert.deepEqual(dv('rejected'), { type: 'promise', state: 'rejected', value: 4, flow: null });
  assert.deepEqual(describeValue(g.acc.z), { type: 'accessor', get: true, set: false });
  assert.deepEqual(describeValue(g.acc.w), { type: 'accessor', get: false, set: true });
  assert.deepEqual(dv('plain'), { type: 'object', className: 'Object' });
  assert.deepEqual(dv('nul'), { type: 'object', className: null });
  assert.deepEqual(dv('arr'), { type: 'array', length: 3 });
  assert.deepEqual(dv('big'), { type: 'bigint' });
  assert.deepEqual(dv('sym'), { type: 'symbol' });
  assert.deepEqual(dv('notYet'), { type: 'tdz' });
  for (const [v, type] of [[undefined, 'undefined'], [null, 'null'], [true, 'boolean'], [1, 'number'], ['a', 'string']]) {
    assert.deepEqual(describeValue(v), { type });
  }
  // 写しの印は形でなく一覧で見分ける：利用者が同じ形のオブジェクトを作っても印ではない
  const look = globalsBefore(JSDebugger, 'const p = { __type__: "Promise", state: "fulfilled", value: 1 };\nconst q = { __type__: "Accessor", get: true, set: true };\n0;\n', 3).vars;
  assert.deepEqual(describeValue(look.p), { type: 'object', className: 'Object' });
  assert.deepEqual(describeValue(look.q), { type: 'object', className: 'Object' });
});

test('describeValue：継いだクラスの名前・自分の欄・名前のない関数', () => {
  const src = 'class M extends Map {}\nclass S extends Set {}\nclass E extends RangeError {}\nconst x = { f: function () {} };\n'
    + 'const mm = new M([[1, 2]]);\nconst ss = new S([1]);\nconst ee = new E("r");\nconst ee2 = new Error("m"); ee2.message = 5;\n'
    + 'class N extends null { constructor() { return Object.create(N.prototype); } }\nconst dd = new (class D extends Date {})(5);\n'
    + 'const g0 = (function* () {})();\nfunction del() {}\ndelete del.name;\n0;\n';
  const { vars: g } = globalsBefore(JSDebugger, src, 14);
  assert.deepEqual(describeValue(g.mm), { type: 'map', className: 'M', entries: [[1, 2]] });
  assert.deepEqual(describeValue(g.ss), { type: 'set', className: 'S', values: [1] });
  assert.deepEqual(describeValue(g.ee), { type: 'error', className: 'E', message: 'r' });
  assert.deepEqual(describeValue(g.ee2), { type: 'error', className: 'Error', message: '' }, '文字列でない message は空');
  assert.deepEqual(describeValue(g.N), { type: 'class', name: 'N', extends: null }, 'extends null は継いだ名前なし');
  assert.deepEqual(describeValue(g.dd), { type: 'date', className: 'D', time: 5 });
  assert.equal(describeValue(g.x.f).name, 'f');
  assert.equal(describeValue(g.g0).type, 'generator');
  assert.equal(describeValue(g.del).name, '', 'name の欄を消した関数は、本物と同じく名前なし');
  assert.deepEqual(describeValue(RegExp.prototype), { type: 'object', className: 'Object' }, 'RegExp.prototype は正規表現ではない');
  assert.deepEqual(describeValue(new Error('x', {})), { type: 'error', className: 'Error', message: 'x' });
  assert.equal(describeValue(Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('呼ばない'); } })).message, '');
});

test('describeValue：利用者のコードを動かさない（ゲッター・static get name()・Symbol.hasInstance・差し替えたメソッド）', () => {
  const src = 'const no = () => { throw new Error("呼ばない"); };\n'
    + 'class P { static get name() { return no(); } static [Symbol.hasInstance]() { return no(); } get [Symbol.toStringTag]() { return no(); } }\n'
    + 'class M extends Map { forEach() { no(); } entries() { no(); } get size() { return no(); } }\n'
    + 'class S extends Set { forEach() { no(); } values() { no(); } }\n'
    + 'class R extends RegExp { get global() { return no(); } get flags() { return no(); } get source() { return no(); } }\n'
    + 'class D extends Date { getTime() { return no(); } }\n'
    + 'const p = new P();\nconst m = new M([[1, 2]]);\nconst s = new S([3]);\nconst r = new R("b", "gy");\nconst d = new D(7);\n0;\n';
  const { vars: g } = globalsBefore(JSDebugger, src, 12);
  assert.deepEqual(describeValue(g.P), { type: 'class', name: 'P', extends: null }, 'ゲッターの name は呼ばず、作ったときの名前');
  assert.deepEqual(describeValue(g.p), { type: 'object', className: 'P' });
  assert.deepEqual(describeValue(g.m), { type: 'map', className: 'M', entries: [[1, 2]] });
  assert.deepEqual(describeValue(g.s), { type: 'set', className: 'S', values: [3] });
  assert.deepEqual(describeValue(g.r), { type: 'regexp', className: 'R', text: '/b/gy' });
  assert.deepEqual(describeValue(g.d), { type: 'date', className: 'D', time: 7 });
});

test('flowOf：ジェネレーター・async ジェネレーターの流れの番号は、トレースの flows の id（ほかの値は null）', () => {
  const src = 'function* count(n) { yield n; }\nasync function* tick() { yield 1; }\nconst a = count(1);\nconst b = tick();\nconst c = count(2);\na.next();\n0;\n';
  const { vars: g, event } = globalsBefore(JSDebugger, src, 7);
  const byId = new Map(event.flows.map(fl => [fl.id, fl]));
  assert.equal(byId.get(flowOf(g.a)).name, 'gen: count(1)');
  assert.equal(byId.get(flowOf(g.a)).kind, 'generator');
  assert.equal(byId.get(flowOf(g.b)).name, 'async gen: tick()');
  assert.equal(byId.get(flowOf(g.b)).kind, 'async-generator');
  assert.equal(byId.get(flowOf(g.c)).name, 'gen: count(2)');
  assert.equal(describeValue(g.c).flow, flowOf(g.c));
  assert.equal(describeValue(g.b).flow, flowOf(g.b));
  for (const v of [g.count, g.tick, 1, null, undefined, {}, []]) assert.equal(flowOf(v), null);
});

test('記録しないで動かした生きた値も、同じに見分ける（Promise は印でなく評価器の物。流れの番号は null）', () => {
  const src = 'function* g() { yield 1; }\nasync function* ag() {}\nvar it = g();\nvar ai = ag();\nvar p = Promise.resolve(2);\nvar q = new Promise(() => {});\n';
  const interp = new Interpreter(parse(src), src, {});
  interp.run();
  const o = interp.globalObject;
  assert.deepEqual(describeValue(o.it), { type: 'generator', async: false, flow: null });
  assert.deepEqual(describeValue(o.ai), { type: 'generator', async: true, flow: null });
  assert.equal(flowOf(o.it), null);
  assert.deepEqual(describeValue(o.p), { type: 'promise', state: 'fulfilled', value: 2, flow: null });
  assert.deepEqual(describeValue(o.q), { type: 'promise', state: 'pending', value: undefined, flow: null });
});

test('同じ物は、Map・Set の中でも変数でも同じ写しを指す（前のイベントの写しを使い回しても。ADR-106 の決定 8）', () => {
  const src = `class P { constructor(x) { this.x = x; } }
const p = new P(1);
const inner = new Set([p]);
const m = new Map([[p, { q: p }], ['in', inner]]);
const s = new Set([p, inner]);
const arr = [p];
p.x = 5;
1;
`;
  const d = new JSDebugger(src);
  for (const line of [7, 8]) {
    const g = d.trace.find(e => e.phase === 'enter' && e.loc?.line === line && e.callDepth === 0).env.at(-1);
    const [[mk, mv], [, mInner]] = describeValue(g.m).entries;
    const [sp, sInner] = describeValue(g.s).values;
    assert.equal(mk, g.p, `${line} 行：Map の鍵`);
    assert.equal(mv.q, g.p, `${line} 行：Map の値の中`);
    assert.equal(sp, g.p, `${line} 行：Set の要素`);
    assert.equal(describeValue(g.inner).values[0], g.p, `${line} 行：Set の中の Set`);
    assert.equal(mInner, g.inner, `${line} 行：Map の中の Set は、変数の Set と同じ写し`);
    assert.equal(sInner, g.inner, `${line} 行：Set の中の Set も同じ写し`);
    assert.equal(g.arr[0], g.p, `${line} 行：配列の要素`);
    assert.equal(sp.x, line === 7 ? 1 : 5, '書き換えた後は、新しい写しを指す');
  }
});

test('しばらく見えなかった物も、中の物は今の写しを指す（クロージャ・止まっていたジェネレーター。共通コア 840f471・ADR-018 の追記）', () => {
  // outer が見えない間に inner だけを書き換え、後で outer が見えたとき、outer.inner が古い写しのままだった（前のコアで 14〜15 イベント）
  const closure = `const inner = { v: 1 };
function make() { const outer = { inner }; return () => outer; }
function look(o) { const x = o.inner.v; return x; }
const get = make();
inner.v = 2;
look(get());
`;
  const generator = `const inner = { v: 1 };
function* g() {
  const outer = { inner };
  yield 1;
  const seen = outer.inner.v;
  yield 2;
}
const it = g();
it.next();
inner.v = 2;
inner.v = 3;
it.next();
`;
  for (const [name, src] of [['クロージャ', closure], ['ジェネレーター', generator]]) {
    const d = new JSDebugger(src);
    let checked = 0;
    for (const [i, e] of d.trace.entries()) {
      const inners = [];
      const walk = (o, depth) => {
        if (!o || typeof o !== 'object' || depth > 8) return;
        for (const [k, v] of Object.entries(o)) {
          if (k === 'inner' && v && typeof v === 'object') inners.push(v);
          walk(v, depth + 1);
        }
      };
      walk({ env: e.env, frames: e.frameEnvs, blocks: e.globalBlockVars }, 0);
      if (inners.length < 2) continue;
      checked++;
      for (const x of inners) assert.equal(x, inners[0], `${name}：イベント ${i} で、outer.inner と変数 inner が同じ写し`);
    }
    assert.ok(checked > 10, `${name}：outer と inner が両方見えるイベントを確かめた（${checked}）`);
  }
});

test('async 関数が返した Promise は、それを決める流れの番号を持つ（画面が Promise の箱と流れの箱を結ぶ。ADR-106 の決定 9）', () => {
  const src = `async function load(x) {
  const v = await Promise.resolve(x * 2);
  return v + 1;
}
const pr = load(5);
const other = Promise.resolve(1);
console.log('sync');
`;
  const d = new JSDebugger(src);
  const ev = d.trace.find(e => e.phase === 'enter' && e.loc?.line === 7 && e.callDepth === 0);
  const flow = ev.flows.find(f => f.name === 'async: load(5)');
  assert.equal(flow.state, 'waiting');
  const g = ev.env.at(-1);
  assert.deepEqual(describeValue(g.pr), { type: 'promise', state: 'pending', value: undefined, flow: flow.id });
  assert.equal(flowOf(g.pr), null, '変数の矢印は Promise の箱へ（流れの箱へは、Promise の箱から）');
  assert.equal(describeValue(g.other).flow, null, 'async 関数が返したのでない Promise は null');
  const done = d.trace.findLast(e => e.flows?.find(f => f.id === flow.id)?.state === 'done');
  assert.equal(describeValue(done.env.at(-1).pr).flow, flow.id, '流れが終わった後も同じ番号（画面は、流れが止まっているときだけ結ぶ）');
  // 記録しないで動かしたときは流れがないので null
  const live = 'async function load() { await null; }\nvar pr = load();\n';
  const interp = new Interpreter(parse(live), live, {});
  interp.run();
  assert.deepEqual(describeValue(interp.globalObject.pr), { type: 'promise', state: 'fulfilled', value: undefined, flow: null });
});

test('async ジェネレーターの next()・return()・throw() が返した Promise は、その async ジェネレーターの流れの番号を持つ（ADR-106 の決定 9。P5-002）', () => {
  const src = `async function* tick() {
  await null;
  yield 1;
  yield 2;
}
const it = tick();
const a = it.next();
const b = it.next();
const r = it.return(9);
const t = tick().throw(new Error('x'));
t.catch(() => {});
const other = Promise.resolve(1);
console.log('sync');
`;
  const d = new JSDebugger(src);
  const ev = d.trace.find(e => e.phase === 'enter' && e.loc?.line === 13 && e.callDepth === 0);
  const g = ev.env.at(-1);
  const flow = ev.flows.find(f => f.id === flowOf(g.it));
  assert.equal(flow.name, 'async gen: tick()');
  assert.equal(flow.state, 'waiting');
  assert.deepEqual(describeValue(g.a), { type: 'promise', state: 'pending', value: undefined, flow: flow.id });
  assert.deepEqual(describeValue(g.b), { type: 'promise', state: 'pending', value: undefined, flow: flow.id });
  assert.deepEqual(describeValue(g.r), { type: 'promise', state: 'pending', value: undefined, flow: flow.id });
  assert.equal(flowOf(g.a), null, '変数の矢印は Promise の箱へ（流れの箱へは、Promise の箱から）');
  const other = ev.flows.filter(f => f.name === 'async gen: tick()' && f.id !== flow.id);
  assert.equal(other.length, 1);
  assert.equal(describeValue(g.t).flow, other[0].id, '始まる前の throw() が返した Promise も、その async ジェネレーターの流れ');
  assert.equal(describeValue(g.t).state, 'rejected');
  assert.equal(describeValue(g.other).flow, null, 'async ジェネレーターが返したのでない Promise は null');
  const last = d.trace.at(-1).env.at(-1);
  assert.deepEqual(describeValue(last.a), { type: 'promise', state: 'fulfilled', value: { value: 1, done: false }, flow: flow.id },
    '決まった後も同じ番号（画面は、流れが止まっているときだけ結ぶ）');
  assert.equal(describeValue(last.r).flow, flow.id);
  // async ジェネレーターでない物の next() が返した Promise は、結ぶ流れがないので null
  const bad = new JSDebugger("async function* g() {}\nconst p = g.prototype.next.call({});\np.catch(() => {});\n");
  assert.equal(describeValue(bad.trace.at(-1).env.at(-1).p).flow, null);
  // 記録しないで動かしたときは流れがないので null
  const live = 'async function* g() { yield 1; }\nvar pr = g().next();\n';
  const interp = new Interpreter(parse(live), live, {});
  interp.run();
  assert.deepEqual(describeValue(interp.globalObject.pr).flow, null);
  assert.equal(describeValue(interp.globalObject.pr).state, 'fulfilled');
});

test('ブラウザ向けに 1 つにまとめたもの（esbuild。画面が読む形）でも、同じ答えになる', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-bundle-'));
  try {
    const outfile = join(dir, 'engine.bundle.js');
    await build({
      entryPoints: [fileURLToPath(new URL('../src/engine/debugger.js', import.meta.url))],
      bundle: true, format: 'esm', platform: 'browser', outfile, logLevel: 'silent',
    });
    const bundled = await import(pathToFileURL(outfile).href);
    const show = (describe, flow, vars) => JSON.stringify(Object.entries(vars).map(([k, v]) => [k, describe(v), flow(v)]),
      (k, v) => (typeof v === 'bigint' ? `${v}n` : v === undefined ? '<undefined>' : v));
    const here = globalsBefore(JSDebugger, KINDS, 27).vars;
    const there = globalsBefore(bundled.JSDebugger, KINDS, 27).vars;
    assert.equal(show(bundled.describeValue, bundled.flowOf, there), show(describeValue, flowOf, here));
    assert.equal(bundled.flowOf(there.it), 2);
    assert.equal(bundled.describeValue(there.b).className, 'B');
    // まとめるときに esbuild が名前を付け替えても、利用者に見える組み込みの名前・console.log の文面は変わらない
    // （5-2 の画面で `Promise3 [Promise] { 42 }` と出た）
    const NAMES = `const proto = Object.getPrototypeOf;
console.log(Promise.name, String(Promise), Promise.resolve(42), new Promise(() => {}));
console.log(proto(function* () {}).constructor.name, proto(async () => {}).constructor.name,
  proto(async function* () {}).constructor.name);
console.log(proto(function* () {}).constructor, proto(async () => {}).constructor, proto(async function* () {}).constructor);
console.log(queueMicrotask.name, setTimeout.name, Date.now.name);
class P extends Promise {}
console.log(P.resolve(1), Object.prototype.toString.call(Promise.resolve(1)));
`;
    const logs = (Debugger) => new Debugger(NAMES).consoleLogs.map(l => l.text).join('\n');
    assert.equal(logs(bundled.JSDebugger), logs(JSDebugger));
    assert.doesNotMatch(logs(bundled.JSDebugger), /[A-Za-z]\d\b/, '名前の後ろに番号が付かない');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('捕まえなかった実行時エラーの ExecutionError は、場所（loc）と日本語の説明を持つ（画面がエラーの行を示す。ADR-106 の決定 6）', () => {
  const at = (src) => { try { new JSDebugger(src); } catch (e) { return e; } return null; };
  const e = at('let a = 1;\nx + 1;');
  assert.equal(e.name, 'ExecutionError');
  assert.deepEqual(e.loc, { line: 2, column: 1 });
  assert.equal(e.cause.name, 'ReferenceError');
  assert.equal(e.cause.message, 'x is not defined');
  assert.match(e.messageJa, /「x」は宣言されていません/);
  const thrown = at('throw 5;');
  assert.equal(thrown.loc, null, 'Error でない値を投げたときは、場所が分からない');
  assert.equal(thrown.messageJa, null);
  assert.deepEqual(at('let a = 1;\neval("1");').loc, { line: 2, column: 1 }, 'まだ扱わない組み込み（UnsupportedError）も場所を持つ');
});

test('文（と Program）のイベントは終わりの位置（end）を持たず、式のイベントだけが持つ。Program の行は最初の文の行（画面が文の全体・コメントの行を強調しない。ADR-106 の決定 13）', () => {
  const src = 'function f(a) {\n  return a + 1;\n}\nfor (let j = 0; j < 2; j++) {\n  if (j) f(j);\n}\nclass C {}\n';
  const { trace } = new JSDebugger(src);
  const ends = new Map();
  for (const e of trace) if (!ends.has(`${e.phase} ${e.nodeType}`)) ends.set(`${e.phase} ${e.nodeType}`, e.end);
  for (const t of ['Program', 'FunctionDeclaration', 'ForStatement', 'VariableDeclaration', 'BlockStatement', 'IfStatement', 'ExpressionStatement', 'ReturnStatement', 'ClassDeclaration']) {
    assert.equal(ends.get(`enter ${t}`), null, `enter ${t}`);
    assert.equal(ends.get(`exit ${t}`), null, `exit ${t}`);
  }
  assert.deepEqual(ends.get('enter BinaryExpression'), { line: 4, column: 21 });   // j < 2
  // Program のイベントの行は、最初の文の行（前のコメントの行でない）
  const commented = new JSDebugger('// はじめのコメント\n\nlet x = 1;\n').trace;
  assert.equal(commented[0].nodeType, 'Program');
  assert.equal(commented[0].loc.line, 3);
  assert.equal(commented.at(-1).loc.line, 3);
  assert.deepEqual(ends.get('exit CallExpression'), { line: 5, column: 13 });
});

test('メソッド・コンストラクターの中では、受け手の this を変数の写しの先頭に出す（ふつうの関数・アロー関数・super の前は出さない。ADR-106 の決定 14）', () => {
  const src = `function f(a) { return a; }
const o = { m() { return 1; } };
class A { constructor(x) { this.x = x; } }
class B extends A { constructor() { const k = 1; super(k); this.y = 2; } }
f(1);
o.m();
const g = () => 2;
g();
new B();
`;
  const { trace } = new JSDebugger(src);
  const frameAt = (line, type = 'ReturnStatement') => trace.find(e => e.phase === 'enter' && e.loc.line === line && e.nodeType === type && e.callDepth > 0)?.frameEnvs.at(-1);
  assert.deepEqual(Object.keys(frameAt(1)), ['a']);                     // ふつうの関数（this はグローバルのオブジェクト）
  assert.deepEqual(Object.keys(frameAt(2)), ['this']);                  // メソッド
  assert.equal(frameAt(2).this, trace.at(-1).env.at(-1).o);              // 変数 o と同じ写し
  const inMethod = trace.find(e => e.phase === 'enter' && e.loc.line === 2 && e.nodeType === 'ReturnStatement');
  assert.equal(inMethod.env.filter(s => 'this' in s).length, 1);       // スコープの列（env）でも、関数のスコープにだけ
  assert.deepEqual(Object.keys(frameAt(7, 'Literal')), []);             // アロー関数
  const ctorA = trace.find(e => e.phase === 'enter' && e.nodeType === 'AssignmentExpression' && e.loc.line === 3);
  assert.deepEqual(Object.keys(ctorA.frameEnvs.at(-1)), ['this', 'x']);  // コンストラクター
  assert.deepEqual(ctorA.env.slice(0, -1).filter(sc => 'A' in sc), []);  // クラスの中の名前（A）は、メソッドのスコープの列に出ない（グローバルにだけ）
  assert.ok('A' in ctorA.env.at(-1));
  const beforeSuper = trace.find(e => e.phase === 'enter' && e.nodeType === 'VariableDeclaration' && e.loc.line === 4);
  assert.deepEqual(Object.keys(beforeSuper.frameEnvs.at(-1)), ['k']);   // 派生クラスの super(...) の前は this がない
  const afterSuper = trace.find(e => e.phase === 'enter' && e.nodeType === 'AssignmentExpression' && e.loc.line === 4);
  assert.deepEqual(Object.keys(afterSuper.frameEnvs.at(-1)), ['this', 'k']);
  assert.equal(afterSuper.frameEnvs.at(-1).this.x, 1);
});

test('型付き配列・ArrayBuffer・DataView の写しは、そのときの中身の写し（同じ ArrayBuffer を見る物は写しでも同じ物を見る）。describeValue は object（P7-006）', () => {
  const src = [
    'const b = new ArrayBuffer(4); const u = new Uint8Array(b, 1, 2); const dv = new DataView(b, 2); const big = new BigInt64Array([5n]);',
    'u.tag = [1];',
    'u[0] = 7;',
    'dv.setUint8(1, 9);',
    'class Bytes extends Uint16Array {} const own = new Bytes(2); const enc = new TextEncoder();',
    'let end = 0;',
  ].join('\n');
  const before = (line) => globalsBefore(JSDebugger, src, line).vars;
  const at3 = before(3);
  assert.deepEqual([...new Uint8Array(at3.b)], [0, 0, 0, 0]);
  assert.deepEqual(at3.u.tag, [1], '自分の欄も写す');
  const g = before(6);
  assert.deepEqual([...new Uint8Array(g.b)], [0, 7, 0, 9]);
  assert.ok(g.u instanceof Uint8Array && g.u.buffer === g.b && g.dv.buffer === g.b, '同じ ArrayBuffer を見る');
  assert.deepEqual([g.u.byteOffset, g.u.length, g.dv.byteOffset, g.dv.byteLength], [1, 2, 2, 2]);
  assert.deepEqual([...g.u], [7, 0]);
  assert.deepEqual(Object.keys(g.u), ['0', '1', 'tag'], '要素は自分の欄として写し直さない');
  assert.deepEqual([...g.big], [5n]);
  assert.equal(at3.u === g.u, false, '前の写しは変わらない');
  assert.deepEqual([...at3.u], [0, 0]);
  assert.deepEqual(describeValue(g.u), { type: 'object', className: 'Uint8Array' });
  assert.deepEqual(describeValue(g.b), { type: 'object', className: 'ArrayBuffer' });
  assert.deepEqual(describeValue(g.dv), { type: 'object', className: 'DataView' });
  const g3 = globalsBefore(JSDebugger, src + '\nlet z = 1;', 7).vars;
  assert.ok(Object.getPrototypeOf(g3.own).constructor.name === 'Bytes', '継いだクラスのプロトタイプも写す');
  assert.deepEqual(describeValue(g3.own), { type: 'object', className: 'Bytes' });
  assert.deepEqual(describeValue(g3.enc), { type: 'object', className: 'TextEncoder' });
});

test('型付き配列・DataView の組み込みの例外は、日本語の説明を持つ（P7-006）', () => {
  const ja = (src) => { try { new JSDebugger(src); } catch (e) { return e.messageJa; } return null; };
  assert.equal(ja('new Uint8Array(-1);'), '型付き配列の長さは 0 以上の整数にします（ArrayBuffer に収まる長さ）');
  assert.equal(ja('new Uint8Array(new ArrayBuffer(2), 0, 4);'), '型付き配列の長さは 0 以上の整数にします（ArrayBuffer に収まる長さ）');
  assert.equal(ja('new DataView(new ArrayBuffer(1)).getInt16(0);'), 'DataView の範囲の外を読み書きしようとしました');
});
