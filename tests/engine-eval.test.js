/**
 * engine-eval.test.js — 新しいエンジンの評価器（src/engine/interpreter.js・debugger.js。ADR-102）
 *
 * 正解は本物の Node（tests/tools/node-oracle.js の runNodeReal。ブラウザの <script> と同じ「スクリプト」として動かす）。
 * 小さなプログラムを両方で動かし、出力（console の種類と文面・process.stdout.write）と、捕まえなかった例外（名前・英語の文面・行）が同じことを確かめる。
 * 本物と比べられないもの（日本語の説明・記録の形・まだ扱わない構文）は、ここで直接確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runNodeReal, nodeStates } from './tools/node-oracle.js';
import { topLevelNames } from './tools/declared.js';
import { stateChanges, stopPoints } from './tools/state-changes.js';
import { runNext, runPlain } from './tools/next-js.js';
import { JSDebugger, ExecutionError, snapshotClone } from '../src/engine/debugger.js';
import { Interpreter, MAX_CALL_DEPTH, MAX_RECORDED_CALL_DEPTH, isFatal, formatTime } from '../src/engine/interpreter.js';
import { Recorder } from '../src/core/index.js';
import { errorInfo, JSUnsupportedError } from '../src/engine/errors.js';
import { parse } from '../src/engine/parse.js';

/**
 * 本物と、出力・例外が同じことを確かめるテスト。fn は same(src) を何度でも呼べる。違いはまとめて 1 回で知らせる
 * @param {string} name
 * @param {(same: (src: string) => void) => void} fn
 */
/** これより評価の回数が少ない例は、記録しても（JSDebugger）出力・例外が同じことも確かめる（HAR-003） */
export const RECORD_CHECK_STEPS = 20_000;

const compareTest = (name, fn) => test(name, () => {
  const diffs = [];
  fn((src) => {
    const real = runNodeReal(src);
    // 記録しないで動かして本物と比べる（深い再帰を記録すると 1 例に 1 分かかる。HAR-003）。評価の回数の上限で止まったら、記録して動かす
    const plain = runPlain(src);
    const mine = plain.limited ? runNext(src) : plain;
    try {
      assert.deepEqual({ logs: mine.logs, error: mine.error }, { logs: real.logs, error: real.error });
    } catch (e) {
      diffs.push(`${src}\n${e.message}`);
    }
    // 小さな例は、記録しても同じ（学生が見るのは記録した結果）
    if (!plain.limited && plain.steps < RECORD_CHECK_STEPS) {
      const rec = runNext(src);
      try {
        assert.deepEqual({ logs: rec.logs, error: rec.error }, { logs: plain.logs, error: plain.error });
      } catch (e) {
        diffs.push(`記録すると違う：${src}\n${e.message}`);
      }
    }
  });
  assert.deepEqual(diffs, [], diffs.join('\n\n'));
});

compareTest('変数・巻き上げ・TDZ・const', (same) => {
  same('console.log(typeof f, v); var v = 1; function f() {}');
  same('console.log(x); let x = 1;');
  same('const c = 1;\nc = 2;');
  same('let a; console.log(a); a = 5; console.log(a);');
  same('{ let x = 1; { let x = 2; console.log(x); } console.log(x); }');
  same('console.log(typeof nope, typeof undefined);');
  same('typeof t;\nlet t;');
  same('var v = 1; var v; console.log(v);');
  same('nope;');
  same('let z = z + 1;');
});

compareTest('strict でないモード・strict のモード（ADR-102 の決定 7）', (same) => {
  same('count = 1; count += 1; console.log(count);');
  same('"use strict";\ncount = 1;');
  same('function f() { return this === undefined; } console.log(f());');
  same('function f() { "use strict"; return this === undefined; } console.log(f());');
  same('function f() { return typeof this; } console.log(f.call(5));');
  same('"use strict"; function f() { return typeof this; } console.log(f.call(5));');
  same('console.log(this === globalThis);');
  same('"use strict";\nconst o = Object.freeze({ x: 1 });\no.x = 2;');
  same('const o = Object.freeze({ x: 1 }); o.x = 2; console.log(o.x);');
  same('"use strict";\n"abc".x = 1;');
  same('"use strict";\nconst a = Object.freeze([1]);\na[0] = 2;');
  same('"use strict";\nconst o = Object.freeze({});\ndelete o.x;\nconsole.log(1);\nconst p = Object.freeze({ y: 1 });\ndelete p.y;');
  same('const o = Object.freeze({ y: 1 }); console.log(delete o.y, delete o.z);');
  same('g = 1; console.log(delete g, typeof g); var h = 1; console.log(delete h);');
  same('console.log(delete 1);');
  same('const n = null;\ndelete n.x;');
  same('function f() { console.log(typeof this); } f(); f.call(null);');
});

compareTest('関数・閉包・引数', (same) => {
  same('function f(a, b = a + 1, ...r) { return [a, b, r]; } console.log(f(1), f(1, 5, 6, 7), f.length, f.name);');
  same('const g = function () {}; const h = () => 1; const k = function named() { return named.name; }; console.log(g.name, h.name, k(), (() => 1).name);');
  same('function f() { return arguments.length + arguments[0]; } console.log(f(3, 4));');
  same('function f() { const g = () => arguments[1]; return g(); } console.log(f(1, 2));');
  same('const add = (a) => (b) => a + b; console.log(add(1)(2));');
  same('function f({ a, b: [c] }, [d = 9]) { return a + c + d; } console.log(f({ a: 1, b: [2] }, []));');
  same('function f({ a }) {}\nf();');
  same('function f({}) {}\nf(null);');
  same('const o = { n: 1, m() { return this.n; }, get g() { return 2; }, set s(v) { this.n = v; } }; o.s = 5; console.log(o.m(), o.g, o.n, o);');
  same('const o = { get x() { return 1; }, set x(v) {} }; console.log(o);');
  same('const o = { set x(v) {}, get x() { return 1; } }; console.log(o, Object.getOwnPropertyDescriptor(o, "x").set.name);');
  same('const f = function () { return this; }; console.log(f() === globalThis);');
  same('function F(x) { this.x = x; } F.prototype.get = function () { return this.x; }; const o = new F(3); console.log(o.get(), o, o instanceof F);');
  same('function F() { return { y: 1 }; } console.log(new F());');
  same('function F() { return 1; } console.log(new F());');
  same('function F() {} F.prototype = null; console.log(Object.getPrototypeOf(new F()) === Object.prototype);');
  same('const r = [3, 1, 2].map((x, i) => x * i).filter(x => x > 0); console.log(r, [5, 1, 4].sort((a, b) => a - b));');
  same('function fact(n) { return n <= 1 ? 1 : n * fact(n - 1); } console.log(fact(20), fact(2000));');
  same('function f(n) { return f(n + 1); }\nf(0);');
  same('function f(n) { if (n === 0) return 0; return f(n - 1) + 1; }\ntry { f(1e6); } catch (e) { console.log(e.name, e.message); }');
  same('const o = { m: 1 };\no.m();');
  same('let u;\nu();');
  same('const o = { a: {} };\no.a.b();');
  same('const a = [1];\na[0]();');
  same('function f() { return 1; }\nf()();');
  same('(1)();');
  same('"s"();');
  same('const x = 1;\nnew x();');
  same('new (() => 1)();');
  same('const o = { m() {} };\nnew o.m();');
  same('new Math.max();');
  same('console.log(new Date(0).getTime(), new Map([[1, 2]]));');
  same('const f = (...a) => a; console.log(f(...[1, 2], ...new Set([3])));');
  same('Math.max(...7);');
  same('console.log([1, 2].map(function (x) { return this.k + x; }, { k: 10 }));');
  same('const o = { valueOf() { return 42; } }; console.log(o + 1, `${{ toString() { return "s"; } }}`);');
  same('const s = Symbol("a");\nconsole.log(`${s}`);');
  same('console.log(String(Symbol("q")), [Symbol("w")]);');
  same('function F() {} new F();\nconst a = (function () { return function () {}; })(); console.log(a.name === "", typeof new a());');
});

compareTest('制御文', (same) => {
  same('let i = 0; do { i++; } while (i < 3); console.log(i);');
  same('let i = 0; do { i++; if (i === 2) break; } while (true); console.log(i);');
  same('let s = 0; for (let i = 0; i < 10; i++) { if (i % 2) continue; if (i > 6) break; s += i; } console.log(s);');
  same('const fs = []; for (let i = 0; i < 3; i++) fs.push(() => i); console.log(fs.map(f => f()));');
  same('for (const x of [1, 2]) { const y = x; console.log(y); } for (var v of "ab") console.log(v); console.log(v);');
  same('let k; for (k of [5, 6]) {} console.log(k); const o = {}; for (o.p of [7]) {} console.log(o);');
  same('for (const [a, b] of [[1, 2], [3, 4]]) console.log(a + b);');
  same('for (const x of 5) {}');
  same('const o = {};\nfor (const x of o) {}');
  same('for (const k in { a: 1, b: 2 }) console.log(k); for (const k in null) console.log(k); for (var j in [7, 8]) {} console.log(j);');
  same('const o = { a: 1, b: 2, c: 3 }; for (const k in o) { if (k === "a") delete o.b; console.log(k); }');
  same('for (const k in { a: 1, b: 2 }) { if (k === "b") break; console.log(k); }');
  same('outer: for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) { if (j === 1) continue outer; if (i === 2) break outer; console.log(i, j); } }');
  same('a: b: for (const x of [1, 2, 3]) { if (x === 2) continue a; console.log(x); }');
  same('blk: { console.log(1); break blk; } console.log(2);');
  same('let n = 0; lbl: while (true) { n++; do { if (n > 2) break lbl; continue lbl; } while (false); } console.log(n);');
  same('function f(x) { switch (x) { case 1: return "one"; case 2: case 3: return "two-three"; default: return "other"; } } console.log(f(1), f(3), f(9));');
  same('let s = ""; switch (2) { case 1: s += "a"; case 2: s += "b"; case 3: s += "c"; break; case 4: s += "d"; } console.log(s);');
  same('switch (5) { case 1: console.log(1); } switch (1) { default: console.log("d"); case 2: console.log(2); }');
  same('for (const x of [1, 2, 3]) { switch (x) { case 2: continue; } console.log(x); }');
  same('let i = 0; for (;;) { if (++i > 3) break; } console.log(i);');
  same('const it = { [Symbol.iterator]() { let n = 0; return { next: () => ({ done: n > 2, value: n++ }), return() { console.log("closed"); return {}; } }; } };\nfor (const x of it) { if (x === 1) break; }\nfor (const x of it) { if (x === 1) throw new Error("e"); }');
  same('const it = { [Symbol.iterator]() { return { next: () => ({ done: false, value: 1 }), return() { console.log("closed"); return {}; } }; } };\nconst [a] = it;\ntry { const [b = (() => { throw 1; })()] = it; } catch (e) { console.log("caught", e); }');
  same('{ function inner() { return 1; } } console.log(inner());');
  same('if (true) { function g2() { return 2; } } console.log(typeof g2);');
});

compareTest('try・catch・finally・throw', (same) => {
  same('try { throw new Error("x"); } catch (e) { console.log(e.name, e.message, e instanceof Error); }');
  same('try { null.f; } catch ({ name, message }) { console.log(name, message); }');
  same('function f() { try { return 1; } finally { console.log("fin"); } } console.log(f());');
  same('function f() { try { throw 1; } catch { return 2; } finally { console.log("fin"); } } console.log(f());');
  same('for (let i = 0; i < 3; i++) { try { if (i === 1) continue; console.log(i); } finally { console.log("f", i); } }');
  same('try { try { throw new TypeError("t"); } finally { console.log("inner"); } } catch (e) { console.log(e.name); }');
  same('throw 5;');
  same('throw { a: 1 };');
  same('const e = new RangeError("r");\nfunction f() { throw e; }\nf();');
  same('function f() {\n  throw new Error("in f");\n}\nf();');
  same('const e = Error("no new");\nthrow e;');
  same('JSON.parse("{");');
  same('const e = Reflect.construct(Error, ["made by host"]);\n\nthrow e;');
  same('const m = new Map(5);');
  same('a: { b: { console.log(1); break a; } console.log(2); } console.log(3);');
  same('[].reduce((a, b) => a);');
  same('const o = {};\no.a.b.c;');
  same('null.x = 1;');
  same('let u;\nu.x = 1;');
  same('let n = null;\nn.foo();');
  same('const s = Symbol("k");\nundefined[s];');
  same('1 in 2;');
  same('console.log("a" in { a: 1 }, 0 in [1]);');
  same('1n + 1;');
  same('let b = 1n;\nb += 1;');
  same('try { throw new Error("m"); } catch (e) { console.log(String(e), e.message); }');
  same('const e = new Error("x");\ntry {\n  throw e;\n} catch (z) {\n  throw z;\n}');
  same('function f() {\n  return new Error("y");\n}\nconst e = f();\nthrow e;');
  same('[1].forEach(() => {\n  null.x;\n});');
  same('try { null.x; } catch (e) { console.log(e.stack.split("\\n")[0]); }');
  same('const o = { get x() { throw new Error("g"); } };\no.x;');
  same('const o = { set x(v) { throw new Error("s"); } };\no.x = 1;');
  same('const o = {}; Object.defineProperty(o, "x", { get() { return 1; } });\n"use strict";\no.x = 2; console.log(o.x);');
  same('"use strict";\nconst o = {}; Object.defineProperty(o, "x", { get() { return 1; } });\no.x = 2;');
});

compareTest('式・演算子', (same) => {
  same('console.log(1 + 2 * 3, 2 ** 10, 7 % 3, 7 / 2, 1 - 1, 5 & 3, 5 | 3, 5 ^ 3, 1 << 3, -16 >> 2, -16 >>> 28, 1 < 2, 2 > 1, 1 <= 1, 1 >= 2);');
  same('console.log(1 == "1", 1 != "1", 1 === 1, 1 !== 1, null ?? 3, 0 || 4, 1 && 5, !0, ~5, +"3", -"3", typeof null, void 1);');
  same('let a = 1; a += 2; a -= 1; a *= 3; a /= 2; a %= 2; a **= 2; a <<= 3; a >>= 1; a >>>= 0; a |= 1; a &= 3; a ^= 1; console.log(a);');
  same('let a = 0, b = 1, c = null; a ||= 5; b &&= 6; c ??= 7; a &&= 0; b ||= 9; c ??= 8; console.log(a, b, c);');
  same('const o = { a: 0, b: 1 }; o.a ||= 5; o.b &&= 0; o.c ??= 3; o.c ??= 4; o.a += 1; o["b"] -= 1; console.log(o);');
  same('const f = o => o.x ||= (() => 1); const p = {}; f(p); console.log(p.x.name); let q; q ||= function () {}; console.log(q.name);');
  same('let i = 0; const a = [i++, ++i, i--, --i]; const o = { n: 1 }; o.n++; ++o["n"]; let big = 1n; big++; console.log(a, i, o, big);');
  same('let s = "5"; s++; console.log(s, typeof s);');
  same('const x = (1, 2, 3); console.log(x, true ? "y" : "n", false ? "y" : "n");');
  same('const o = { a: { b: null } }; console.log(o?.a?.b?.c, o.z?.y.x, o.a.b?.(), o.f?.(), o?.["a"]);');
  same('const o = null; console.log(o?.m(), o?.a.b.c);');
  same('const o = { m() { return this === o; } }; console.log(o?.m(), (o.m)());');
  same('console.log(`a${1 + 1}b${"c"}`, `\\t${[1, 2]}`, /a(b)/.exec("xab")[1], 10n * 3n, 0.1 + 0.2);');
  same('let a, b, rest; [a, , b = 3, ...rest] = [1, 2, undefined, 4, 5]; ({ a, ...rest } = { a: 9, x: 1, y: 2 }); console.log(a, b, rest);');
  same('const { a = 1, b: { c } = { c: 2 }, ["d"]: d, 0: e } = { 0: "z", d: 4 }; console.log(a, c, d, e);');
  same('const [x, y] = "hi"; const [p, ...q] = new Set([1, 2, 3]); console.log(x, y, p, q);');
  same('const [a] = null;');
  same('const {} = undefined;');
  same('const { k } = null;');
  same('const { [1 + 1]: two } = null;');
  same('const { a: { b } } = {};');
  same('const { a: {} } = {};');
  same('const [{ c }] = [];');
  same('const x = null;\nconst {} = x;');
  same('let a;\n({ a } = null);');
  same('function f({}) {}\nf();');
  same('function f({ a }) {}\nf(null);');
  same('function g([d]) {}\ng();');
  same('const s = Symbol("s"); const { [s]: v, ...r } = { [s]: 1, w: 2 }; console.log(v, r);');
  same('const o = { [Symbol("k")]: 1, f: function () {}, [Symbol()]: () => {}, [Symbol("m")]() {} }; console.log(o);');
  same('const o = { __proto__: { inherited: 1 }, own: 2 }; console.log(o.inherited, o, Object.keys(o)); const p = { __proto__: 5 }; console.log(Object.getPrototypeOf(p) === Object.prototype);');
  same('const a = { x: 1 }; const b = { ...a, y: 2, ...null, ...undefined, ..."hi" }; console.log(b, [..."ab", ...[1, , 3]]);');
  same('const a = [1, , 3]; a[5] = 6; console.log(a, a.length, [, ,]);');
  same('[..."ab", ...5];');
  same('const o = {};\nfor (const x of o.list) {}');
  same('const [a] = {};');
  same('console.log("%s is %d years and %i, %f, %j %O %c|%%|%x", "Bob", 42, "7.5", "1.5", { a: 1 }, { b: 2 }, "color");');
  same('console.log("%s %s", 1n, Symbol("s"), null); console.log("%d %d %i %i %f", 2n, {}, 3n, Symbol(), Symbol()); console.log("%s", { a: 1 }, "x"); console.log("only %s");');
  same('const c = {}; c.self = c; console.log(c, JSON.stringify({ a: [1] })); console.log("%j", c);');
  same('console.log([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27], { a: "x".repeat(80) });');
  same('console.log(Array.from({ length: 120 }, (_, i) => i), Array.from({ length: 101 }, () => "s"));');
  same('console.log(new Array(130), [1, , , 4], Object.assign([1, 2], { k: 3 }), Object.create(null), new (function Foo() { this.a = 1; })());');
  same('console.log(new Set([1, "a", [2]]), new Map([["a", { b: [1, 2] }]]), new Set(), new Map(), /x/g, new Date(0), new Number(3), new String("ab"), new Boolean(false), Object.assign(() => {}, { p: 1 }));');
  same('console.log({ a: { b: { c: { d: { e: 1 } } } } }, [[[[[1]]]]], { "a-b": 1, 2: 3, "it\'s": "say \\"hi\\" it\'s `x`" });');
  same('console.log("a\\nb\\x01\\x7f", ["a\\nb\\x01\\x7f\\\\"], "x".repeat(10005).length, ["y".repeat(10002)].toString().length);');
  same('const e = new Error("with props"); e.code = 7; console.log({ e: 1 }, Object.assign(/r/, { k: 1 }), Object.assign(new Date(NaN), { k: 1 }), Object.assign(new Number(1), { k: 1 }), Object.assign(new String("s"), { k: 1 }));');
});

compareTest('組み込み：console の種類・process.stdout.write（違いの一覧の D-003）', (same) => {
  same('console.info("i"); console.debug("d"); console.warn("w"); console.error("e", 1);');
  same('process.stdout.write("a "); process.stdout.write("b\\n"); console.log("c");');
  same('console.log(Math.max(1, 3), parseInt("12px"), isNaN("x"), Number("0x10"), JSON.stringify([1, "a"]), encodeURIComponent("あ"));');
});

compareTest('console の残り（P2-103）：table・dir・group・assert・count・%o・arguments・関数に付けたプロパティ', (same) => {
  // table：行と列・名前を選ぶ・入れ子は浅く・Map と Set・表にできない値・全角の幅
  same('console.table([{ a: 1, b: "x" }, { a: 2, c: true }]); console.table([[1, 2], [3]]); console.table({ r: { x: 1 } });');
  same('console.table(5); console.table("s"); console.table(null); console.table([1, "a"]); console.table([{ a: 1 }], ["a", "z"]); console.table([]);');
  same('console.table(new Map([[1, 2]])); console.table(new Set(["a", { b: 1 }]));');
  same('console.table([{ 名前: "太郎", 点: 90 }, { 名前: "はなこ", 点: 85 }]); console.table({ a: [1, 2, 3, 4], b: { x: { y: 1 } }, c: { p: 1, q: 2, r: 3 } });');
  same('console.table([{ a: { b: { c: 1 } } }]); console.table([[1, [2, [3]]]]);');
  same('class P { constructor() { this.x = 1; } } console.table([new P(), new P()]); console.table([1, { a: 1 }]); console.table([{ a: 1 }, "z"], ["a"]);');
  // dir：深さ・showHidden。2 つ目の引数がオブジェクトでなければ無視する
  same('console.dir({ a: { b: { c: { d: 1 } } } }); console.dir({ a: { b: { c: { d: 1 } } } }, { depth: 0 }); console.dir("s"); console.dir(1, 2);');
  same('console.dir([1, [2, [3, [4, [5]]]]], { depth: null }); console.dir({ a: 1 }, { showHidden: true }); console.dir([1], { showHidden: true }); console.dir({ a: { b: 1 } }, { depth: Infinity });');
  // group：字下げは console のすべての出力の各行に付き、process.stdout.write には付かない。多すぎる groupEnd は何もしない
  same('console.group("G"); console.log("a\\nb"); console.group(); console.warn("w"); console.groupEnd(); console.groupCollapsed("C", 1); console.error({ a: 1 }); console.groupEnd(); console.groupEnd(); console.groupEnd(); console.log("c");');
  same('console.group("x", { a: 1 }); process.stdout.write("w\\n"); console.info([1, 2]); console.table([1]); console.dir({ a: 1 }); console.assert(false, "z"); console.count(); console.groupEnd(); console.log("end");');
  // assert：最初の引数が文字列なら「Assertion failed: 」を前に付けて書式に使う。そうでなければ前に足す
  same('console.assert(true, "no"); console.assert(false); console.assert(false, "msg %d", 5, "more"); console.assert(0, { a: 1 }); console.assert(false, 3); console.assert(null, [1]); console.assert();');
  // count：名前は文字列にする（undefined は default）。countReset で数え直す
  same('console.count(); console.count(); console.count("x"); console.countReset(); console.count(); console.count(undefined); console.count(null); console.count({});');
  same('console.count("a"); console.countReset("a"); console.count("a"); const o = { toString() { return "T"; } }; console.count(o); console.count(o);');
  // %o は showHidden・深さ 4。%O はふつうの書き方
  same('console.log("%o", [1, 2]); console.log("%o", { a: 1, b: [1] }); console.log("%o", () => 1); console.log("%o", "str", 5); console.log("%o", new Map([[1, 2]]), new Set([1]));');
  same('console.log("%o", class A {}); console.log("%o", class B { m() {} static s = 1; }); function h() { "use strict"; } console.log("%o", h);');
  same('console.log("%o", { a: { b: { c: { d: { e: { f: 1 } } } } } }); console.log("%O", { a: { b: { c: { d: 1 } } } }); console.log("%o", Object.create(null), "x", "tail %o");');
  // arguments：[Arguments] { \'0\': … }（strict でない形・strict の形とも）。関数の prototype のオブジェクトは Object
  same('function f() { return arguments; } console.log(f(1, 2), f(), [f(1)], { a: f("x") });');
  same('function g() { "use strict"; return arguments; } console.log(g(3), g()); console.log("%o", g(1));');
  same('function p() {} console.log(p.prototype, Object.getPrototypeOf(new p()) === p.prototype, new p());');
  // 関数・クラスに付けたプロパティ
  same('function h() {} h.x = 1; h.y = { z: 2 }; console.log(h); console.log([h]); const af = () => 1; af.p = "q"; console.log(af, { af }); class C { static s = 1; } console.log(C);');
});

compareTest('表示の残り（P5-009）：strict でない関数の %o・console.dir の showHidden（[arguments]・[caller]）、extends null の物・クラスの inspect', (same) => {
  // strict でない関数は自分の arguments・caller（null）を持ち、showHidden で書く。strict・アロー・メソッドは持たない
  same('function f(a, b) { return a; }\nconsole.log("%o", f);\nconsole.dir(f, { showHidden: true });\nconsole.log("%o", [f], { f });');
  same('function f() {}\nf.x = { y: 1 };\nconsole.dir(f, { showHidden: true, depth: 0 });\nconsole.log("%o", Object.create(f.prototype));');
  same('const o = { m() {} };\nconst g = () => 1;\nfunction* gen() {}\nasync function h() {}\nconsole.log("%o", o.m, g, gen, h);');
  // extends null のクラスと、その物
  same('class N extends null {}\nconsole.log(N, [N], { N });\nconsole.log("%o", N);\nconsole.dir(N, { showHidden: true });\nconsole.log(N.prototype, Object.getPrototypeOf(N.prototype));');
  same('class N extends null { constructor() { return Object.create(N.prototype); } }\nconst n = new N();\nn.x = 1;\nconsole.log(n, [n], { n });\nconsole.log("%o", n);\nconsole.dir(n, { showHidden: true });');
  // クラスの inspect：[class A]・[class B extends A]・名前なし・静的なプロパティ・prototype・showHidden
  same('class A { m() {} }\nclass B extends A { static s = 1; }\nconsole.log(A, B, [B], { B });\nconsole.dir(B, { showHidden: true });\nconsole.log(A.prototype, B.prototype, new B());');
  same('const C = class {};\nconsole.log(C, class {}, [class {}]);\nclass E extends Error {}\nconsole.log(E);\nconsole.log("%o", E);\nclass D extends C {}\nconsole.log(D, "%O", D);');
});

test('process.stdout.write に文字列でない値を渡すと、本物（この Node）と同じ TypeError', () => {
  for (const [arg, src] of [[5, '5'], [null, 'null'], [true, 'true']]) {
    let real;
    try { process.stdout.write(arg); } catch (e) { real = e.message; }
    assert.deepEqual(runNext(`process.stdout.write(${src});`).error, { name: 'TypeError', message: real, line: 1 });
  }
});

test('console.log に例外を渡すと、[名前: 文面] と書く（本物は呼び出しの場所（stack）も書く。違いの一覧の D-014）', () => {
  assert.deepEqual(runNext('try { null.x; } catch (e) { console.log(e); }\nconsole.log(new Error("m"), [new RangeError("r")]);').logs.map(l => l.text),
    ["[TypeError: Cannot read properties of null (reading 'x')]", '[Error: m] [ [RangeError: r] ]']);
});

test('日本語の説明：評価器が作る例外は、英語は本物と同じ文面、日本語は errorInfo（ADR-102 の決定 4）', () => {
  const ja = (src) => {
    const r = runNext(src);
    return { message: r.error?.message, ja: (() => { try { new JSDebugger(src); return null; } catch (e) { return e.messageJa; } })() };
  };
  assert.deepEqual(ja('null.x;'), { message: "Cannot read properties of null (reading 'x')", ja: 'null のプロパティ「x」は読めません（null にはプロパティがありません。値が入っているか確かめます）' });
  assert.match(ja('nope;').ja, /「nope」は宣言されていません/);
  assert.match(ja('const c = 1; c = 2;').ja, /const で宣言した「c」/);
  assert.match(ja('function f() { f(); } f();').ja, /深くなりすぎました（1,000 段）/, "記録するときの上限（D-005）");
  // 利用者が作った例外には日本語の説明がない。ホストの例外にはある（P2-104）
  assert.equal(ja('throw new Error("x");').ja, null);
  assert.match(ja('JSON.parse("{");').ja, /JSON の書き方が正しくありません：プロパティの名前/);
  assert.equal(errorInfo(5), null);
  assert.equal(errorInfo(null), null);
});

compareTest('クラス（P2-101）：宣言と式・constructor・extends と super・static・getter／setter・フィールド・#private・new.target・例外の文面', (same) => {
  same("class A{}; A()");
  same("class A{}; class B extends A{constructor(){this.x=1}}; new B()");
  same("class A{}; class B extends A{constructor(){}}; new B()");
  same("class A{}; class B extends A{constructor(){super();super()}}; new B()");
  same("class A{}; class B extends A{constructor(){super(); return 1}}; new B()");
  same("class A{#x=1; static g(o){return o.#x}}; A.g({})");
  same("class A{#x=1; static s(o){o.#x=2}}; A.s({})");
  same("class A{#m(){} static g(o){return o.#m()}}; A.g({})");
  same("class A{#m(){} static g(o){o.#m=1}}; A.g({})");
  same("class A{get #a(){return 1} static g(o){o.#a=1}}; A.g(new A)");
  same("class A{set #a(v){} static g(o){return o.#a}}; A.g(new A)");
  same("class A{#x=1; static h(o){return #x in o}}; console.log(A.h(new A), A.h({}))");
  same("class B extends 3{}");
  same("function f(){}; f.prototype=3; class B extends f{}");
  same("class A{static s=2; m(){}}; class B extends A{}; console.log(A, B, new B(), [A])");
  same("class A{constructor(){this.a=1}}; const o=new A; console.log(o, typeof A, Object.keys(A.prototype))");
  same("const C=class{}; console.log(C, class{}, new C)");
  same("class A extends null{}; console.log(A); new A");
  same("console.log(new (class X extends Array{})(3))");
  same("class A{m(){return new.target}}; console.log(new A().m())");
  same("function F(){console.log(new.target===F)}; new F(); F()");
  same("class A { x = this.constructor.name; }; class B extends A {}; console.log(new B().x)");
  same("class A { static m(){return \"A\"} }; class B extends A { static m(){return super.m()+\"B\"} }; console.log(B.m())");
  same("const o={m(){return super.toString===Object.prototype.toString}}; console.log(o.m())");
  same("class A{constructor(){ console.log(new.target.name) }}; class B extends A{}; new B");
  same("class A{m(){}}; new (new A().m)()");
  same("class A{static #m(){} static g(o){return o.#m()}}; A.g({})");
  same("class A{#x; static g(o){return o.#x}}; A.g(null)");
  same("class A{#x; static g(o){return o.#x}}; A.g(1)");
  same("class A{m(){ return super.nope() }}; new A().m()");
  same("class A{#m(){} g(){ return this.#x }}");
  same("class A{#m=1; g(){ return this.#m() }}; new A().g()");
  same("class A{#m(){} static s(o){ o.#m = 1 }}; A.s(new A)");
  same("class B extends undefined{}");
  same("class B extends ({}){}");
  same("new (class A extends null{})");
  same("class A{}; const a = new A; a()");
  same("A; class A{}");
  same("class A{ x = 1; y = this.x + 1; static z = A.name; static { this.w = this.z + \"!\" } }; console.log(new A, A)");
  same("class A{ static f = () => this.name }; console.log(A.f())");
  same("const o = { C: class {} }; console.log(o.C.name, (class {}).name)");
  same("class A { get v(){return 1} set v(x){} static get s(){return 2}}; console.log(new A().v, A.s, Object.getOwnPropertyNames(A.prototype))");
  same("class A { [\"a\"+1](){return 1} }; console.log(new A().a1())");
  same("class A { constructor(){ return {z:1} } }; console.log(new A)");
  same("class A { m(){} }; console.log(A.prototype.m, new A().m.name, A.name, A.length)");
  same("class A { constructor(x) { this.x = x; } get2() { return this.x * 2; } }\nclass B extends A { constructor() { super(5); this.y = [1]; } }\nconst b = new B();\nconsole.log(b.get2(), b);");
  same("class Counter { #n = 0; inc() { this.#n++; this.#n += 2; return this.#n; } static #make() { return new Counter(); } static make() { return Counter.#make(); } get n() { return this.#n; } set n(v) { this.#n = v; } }\nconst c = Counter.make(); c.inc(); console.log(c.inc(), c.n); c.n = 10; console.log(c.n, c);");
  same("class A { #a = 1; get #v() { return this.#a; } set #v(x) { this.#a = x * 10; } run() { this.#v = 3; this.#v += 1; return this.#v; } }\nconsole.log(new A().run());");
  same("class P { hi() { return 'P'; } }\nclass Q extends P { hi() { const f = () => super.hi(); return f() + 'Q'; } }\nconsole.log(new Q().hi(), Q.name, new Q() instanceof P);");
  same("class A { constructor() { console.log(new.target.name); } }\nclass B extends A {}\nnew B(); new A();");
  same("class E extends Error { constructor(m) { super(m); this.name = 'E'; } }\ntry { throw new E('boom'); } catch (e) { console.log(e.message, e instanceof E, e instanceof Error, e.name); }");
  same("class L extends Array { sum() { return this.reduce((a, b) => a + b, 0); } }\nconst l = new L(); l.push(1, 2, 3); console.log(l.sum(), l.length);");
  same("class A { static count = 0; constructor() { A.count++; } }\nnew A(); new A(); console.log(A.count, A);");
  same("class A { m() { return 1; } }\nconst a = new A();\nconsole.log(typeof A, a.m === A.prototype.m, Object.keys(a));\nA();");
  same("function F(x) { this.x = x; }\nF.prototype.get = function () { return this.x; };\nclass G extends F { constructor() { super(7); } }\nconsole.log(new G().get());");
  same("class A { toString() { return 'A!'; } }\nconsole.log(`${new A()}`, String(new A()));");
  same("const obj = { greet() { return 'hi ' + super.toString.call(this).length; } };\nconsole.log(obj.greet());");
  same("class Animal { constructor(name) { this.name = name; } speak() { return this.name + ' speaks'; } }\nclass Dog extends Animal { speak() { return super.speak() + ' loudly'; } }\nconst ds = [new Dog('Rex'), new Animal('Cat')].map(d => d.speak());\nconsole.log(ds);");
  same("class A { constructor() { this.x = 1; } }\nclass B extends A { constructor() { this.y = 2; super(); } }\nnew B();");
  same("class Base { constructor(o) { return o; } }\nclass Stamp extends Base { #x = 1; }\nconst o = {};\nnew Stamp(o);\nnew Stamp(o);");
  same("class Base { constructor(o) { return o; } }\nclass Stamp extends Base { #m() {} }\nconst o = {};\nnew Stamp(o);\nnew Stamp(o);");
  same("class A {}\nconsole.log(Reflect.construct(A, []));\n[1].map(A);");
  same("class A { set x(v) { console.log(\"set\", v); } }\nclass B extends A { m() { super.x = 5; super.y = 6; return this.y; } }\nconsole.log(new B().m());");
  same("class A { set x(v) { throw new RangeError(\"bad \" + v); } }\nclass B extends A { m() { super.x = 1; } }\nnew B().m();");
  same("class A { get g() { return undefined.p; } }\nclass B extends A { m() { return super.g; } }\nnew B().m();");
  same("class A { #x = 1; static s(o) { o.#x = 2; } }\nA.s(null);");
  same("class A extends null { m() { return super.x; } }\nA.prototype.m.call({});");
});

compareTest('strict でないモードの残り（P2-102）：arguments と引数の結び付き', (same) => {
  same('function f(a, b) { arguments[0] = 10; b = 20; return [a, arguments[1], arguments.length]; } console.log(f(1, 2));');
  same('function f(a, b) { b = 5; return [arguments.length, arguments[1], b]; } console.log(f(1));');
  same('function f(a, b) { arguments.length = 5; return [arguments.length, Object.keys(arguments), JSON.stringify(arguments)]; } console.log(f(1, 2));');
  same('function f(a) { const x = [...arguments]; a = 9; return [x, Array.from(arguments), arguments[0]]; } console.log(f(4, 5));');
  same('function f(a) { delete arguments[0]; arguments[0] = 7; return [a, arguments[0]]; } console.log(f(3));');
  same('function f(a) { Object.defineProperty(arguments, "0", { value: 8, writable: false }); a = 1; return [a, arguments[0]]; } console.log(f(0));');
  same('function f(a) { Object.defineProperty(arguments, "0", { get() { return "g"; } }); a = 2; return [a, arguments[0]]; } console.log(f(0));');
  same('function f(a) { Object.defineProperty(arguments, "0", { enumerable: false }); a = 4; return [arguments[0], Object.keys(arguments)]; } console.log(f(0));');
  same('function f(a) { Object.defineProperty(arguments, "0", { writable: false }); a = 6; return [a, arguments[0]]; } console.log(f(5));');
  same('function f(a) { Object.freeze(arguments); a = 3; return [a, arguments[0]]; } console.log(f(0));');
  same('function f(a) { arguments[3] = 1; a = "x"; return [arguments.length, arguments[0], arguments[3]]; } console.log(f("a"));');
  same('function f(a) { a = 5; return Object.getOwnPropertyDescriptor(arguments, "0").value; } console.log(f(1));');
  same('function f(a) { return Object.getOwnPropertyDescriptor(arguments, "1"); } console.log(f(1));');
  same('function f(a, a) { arguments[0] = "zero"; arguments[1] = "one"; return a; } console.log(f(1, 2));');
  same('function f(a) { return arguments.callee === f; } console.log(f(), Object.prototype.toString.call((function (x) { return arguments; })(1)));');
  same('function f(n) { return n <= 1 ? 1 : n * arguments.callee(n - 1); } console.log(f(5));');
  same('function f(a) { arguments.callee = 1; return arguments.callee; } console.log(f());');
  same('function f(a) { const o = Object.create(arguments); o[0] = 2; return [a, arguments[0]]; } console.log(f(1));');
  same('function f(a) { Object.defineProperty(arguments, "0", { set(v) {} }); a = 2; return [a, Object.getOwnPropertyDescriptor(arguments, "0").set !== undefined]; } console.log(f(1));');
  // 単純でない引数・strict のモードは、結び付かない（callee を読むと TypeError）
  same('function f(a = 1) { arguments[0] = 99; return a; } console.log(f(1));');
  same('function f({ a }) { arguments[0] = null; return a; } console.log(f({ a: 1 }));');
  same('function f(a = 1) {\n  return arguments.callee;\n}\nf();');
  same('"use strict";\nfunction f(a) { arguments[0] = 2; a = 3; return [a, arguments[0]]; }\nconsole.log(f(1));');
  same('"use strict";\nfunction f() {\n  return arguments.callee;\n}\nf();');
  same('function f(a) { "use strict"; arguments[0] = 2; return a; } console.log(f(1));');
  same('"use strict";\nfunction f(a, a) {}');
  same('function f(a, a) { "use strict"; }');
});

compareTest('strict でないモードの残り（P2-102）：ブロックの中の関数の宣言（Annex B）', (same) => {
  same('console.log(typeof inner); { function inner() { return 1; } } console.log(inner());');
  same('if (false) { function never() {} } console.log(typeof never);');
  same('function f(g) { { function g() {} } return typeof g; } console.log(f(1));');
  same('function f() { let g = 1; { function g() {} } return g; } console.log(f());');
  same('function f() { { let g = 1; { function g() {} } } return typeof g; } console.log(f());');
  same('function f() { for (let g of [1]) { function g() {} } return typeof g; } console.log(f());');
  same('function f() { for (let g = 0; g < 1; g++) { function g() {} } return typeof g; } console.log(f());');
  same('function f(x) { switch (x) { case 1: function s() { return "s"; } } return typeof s; } console.log(f(1), f(2));');
  same('function f() { { function h() { return 1; } } { function h() { return 2; } } return h(); } console.log(f());');
  same('function f() { var k = "var"; { function k() {} } return typeof k; } console.log(f());');
  same('function f() { console.log(typeof q); if (true) { function q() {} } return typeof q; } console.log(f());');
  same('function f() { { function w() {} { function w() {} } } return typeof w; } console.log(f());');
  same('function f() { { function g() {} g = 5; console.log(g); } return typeof g; } console.log(f());');
  same('const f = () => { { function z() {} } return typeof z; }; console.log(f());');
  same('try { throw 1; } catch (c) { { function c() {} } } console.log(typeof c);');
  same('let top = 1; { function top() {} } console.log(top);');
  same('if (true) function bare() { return 1; }\nconsole.log(typeof bare);');
  same('function f() { if (false) ; else function q() {} return typeof q; } console.log(f());');
  same('lbl: function labelled() {}\nconsole.log(typeof labelled);');
  same('{ lbl: function inBlock() {} } console.log(typeof inBlock);');
  same('"use strict";\n{ function inner() {} console.log(typeof inner); }\nconsole.log(typeof inner);');
  same('function f() { "use strict"; { function g() {} } return typeof g; } console.log(f());');
  same('class A { static m() { { function g() {} } return typeof g; } } console.log(A.m());');
});

compareTest('strict でないモードの残り（P2-102）：this を書いたグローバルの関数（いちばん外の var・関数は、グローバルのオブジェクトから見える）', (same) => {
  same('var answer = 42; function f() { return this.answer; } console.log(f(), globalThis.answer, typeof this.f);');
  same('function setThis() { this.created = "yes"; } setThis(); console.log(created);');
  same('function counter() { this.n = (this.n || 0) + 1; return this.n; } counter(); counter(); console.log(n);');
  same('var gv = 1; console.log(delete gv, gv); globalThis.gv = 7; console.log(gv); gv = 8; console.log(this.gv);');
  same('let lx = 1; const cx = 2; class K {} console.log(this.lx, this.cx, this.K, "lx" in globalThis);');
  same('var v1; console.log("v1" in globalThis, Object.keys(globalThis).includes("v1"));');
  same('{ function blockFn() {} } console.log(typeof globalThis.blockFn);');
  same('"use strict";\nvar answer = 42;\nfunction f() { return this; }\nconsole.log(f(), globalThis.answer);');
  same('var console2 = 1; function f() { return this.console2 + 1; } console.log(f.call(undefined));');
});

test('strict でないモードの残り（P2-102）：ブロックの中の関数の宣言（Annex B）で、本物と同じ所で止まり、変数の状態の変化が同じ', () => {
  const diffs = [];
  const same = (src) => {
    const names = topLevelNames(src);
    const real = nodeStates(src, names.globals).changes;
    const mine = stateChanges(runNext(src).trace, names, stopPoints(parse(src)));
    if (JSON.stringify(mine) !== JSON.stringify(real)) diffs.push(`${src}\n  mine: ${mine.join(' ')}\n  real: ${real.join(' ')}`);
  };
  same('{\n  function inner() {}\n}\nvar after = 1;\n');
  same("'use strict';\n{\n  function inner() {}\n}\nvar after = 1;\n");
  same('let inner = 0;\n{\n  function inner() {}\n}\nvar after = 1;\n');
  same('function f() {\n  {\n    function g() {}\n  }\n  return 1;\n}\nf();\n');
  same('if (true) function bare() {}\nvar after = 1;\n');
  same('function f(a, b) {\n  arguments[0] = 10;\n  b = 20;\n  return a;\n}\nf(1, 2);\n');
  assert.deepEqual(diffs, [], diffs.join('\n\n'));
});

test('クラス（P2-101）：変数の状態の変化の深さが本物と同じ（書かない constructor・フィールドの初期化・静的な初期化は、本物と同じく 1 段深い関数）', () => {
  const diffs = [];
  const same = (src) => {
    const names = topLevelNames(src);
    const real = nodeStates(src, names.globals).changes;
    const mine = stateChanges(runNext(src).trace, names, stopPoints(parse(src)));
    if (JSON.stringify(mine) !== JSON.stringify(real)) diffs.push(`${src}\n  mine: ${mine.join(' ')}\n  real: ${real.join(' ')}`);
  };
  same("let s0 = 0;\nfunction f(v) { const q = v; return q; }\nclass A { x = f(1); static y = f(2); static { const z = f(3); } }\nnew A();");
  same("let s0 = 0;\nfunction f(v) { const q = v; return q; }\nclass A { x = f(1); constructor() { const k = 1; } }\nclass B extends A { y = f(2); }\nnew B();");
  same("class A { get v() { const g = 1; return g; } }\nconst a = new A();\nconst r = a.v;");
  same("let s = 0;\nfunction f(v) { const q = v; return q; }\nclass A { static y = f(2); static { const z = f(3); s = z; } }\nconsole.log(s);");
  same("let s = 0;\nclass A { static { let z = 3; s = z; } static m() { const w = 1; return w; } }\nA.m();");
  same("let s = 0;\nclass A { #p = 1; constructor(a) { const t = a; } }\nclass B extends A { constructor(b) { const u = b; super(u + 1); } }\nnew B(1);");
  same("class A { constructor(n) { this.n = n; } }\nclass B extends A {}\nclass C extends B {}\nconst c = new C(3);");
  assert.deepEqual(diffs, [], diffs.join('\n\n'));
});

test('クラス（P2-101）：フィールドの初期化で new を続けると、呼び出しの深さの上限で止まる（書かない constructor・初期化の関数も 1 段と数える）', () => {
  const r = runNext('class A { x = new A(); }\nnew A();');
  assert.equal(r.error?.name, 'RangeError');
  assert.equal(r.error.message, 'Maximum call stack size exceeded');
});

test('まだ扱わない構文・組み込みは JSUnsupportedError（違いの一覧の D-013）。利用者の try … catch では捕まえない', () => {
  const unsupported = (src, what) => {
    const r = runNext(src);
    assert.deepEqual(r.error?.name, 'UnsupportedError', src);
    assert.equal(r.error.message, `${what} is not supported yet`, src);
  };
  unsupported('try { fetch("a"); } catch (e) { console.log("caught"); }', 'fetch');
  unsupported('const a = [1]; [a.x] = [1]; fetch;', 'fetch');
  unsupported('let x; [x = 1] = [];\n({ x } = {});\n({ a: x } = { a: 1 });\nfor ([x] of [[1]]) {}\n[...x] = [1];\n({ ...x } = {});\nlabel: { }\nx = fetch;', 'fetch');
  assert.equal(isFatal(new JSUnsupportedError('x', null)), true);
  assert.equal(isFatal(new RangeError('[MaxSteps] x')), true);
  assert.equal(isFatal(new Error('評価器の誤り：x')), true);
  assert.equal(isFatal(new TypeError('x')), false);
});

test('まだ用意していない名前（ADR-107 の A2。P7-002）：ReferenceError・TypeError・undefined にせず、UnsupportedError（日本語・英語の文面と行）', () => {
  const unsupported = (src, what, line = 1) => {
    const r = runNext(src);
    assert.deepEqual(r.error, { name: 'UnsupportedError', message: `${what} is not supported yet`, line }, src);
  };
  // 背景の表の名前（本物の Node にはある）。typeof・globalThis.X・分割代入・try … catch の中も
  for (const name of ['WeakRef', 'FinalizationRegistry',
    'Buffer',
    'SharedArrayBuffer', 'Atomics', 'eval', 'module']) {
    unsupported(`let a = 1;\n${name};`, name, 2);
    unsupported(`typeof ${name};`, name);
    unsupported(`try { globalThis.${name}; } catch (e) { console.log('caught'); }`, name);
  }
  unsupported('const { Buffer } = globalThis;', 'Buffer');
  unsupported('new WeakRef({});', 'WeakRef');
  // process は stdout.write だけ（D-003）。ほかは読む・書く・呼ぶと UnsupportedError
  for (const k of ['argv', 'env', 'exit', 'nextTick', 'platform', 'stderr', 'cwd']) unsupported(`\nprocess.${k};`, `process.${k}`, 2);
  unsupported('process.exit(1);', 'process.exit');
  unsupported('process.nextTick(() => {});', 'process.nextTick');
  unsupported('process.exitCode = 1;', 'process.exitCode');
  unsupported('const { env } = process;', 'process.env');
  for (const k of ['trace']) unsupported(`console.log(1);\nconsole.${k}('t');`, `console.${k}`, 2);
  // 日本語の説明
  const d = (src) => { try { new JSDebugger(src); } catch (e) { return e.cause ?? e; } return null; };
  assert.match(d('WeakRef;').message, /^WeakRef はまだ対応していません$/);
  assert.match(d('process.argv;').message, /^process\.argv はまだ対応していません$/);
  assert.match(d('console.trace();').message, /^console\.trace はまだ対応していません$/);
  unsupported('document;', 'document');
});

compareTest('まだ用意していない名前（P7-002）：読まなければ本物と同じ（in・代入・同じ名前の宣言・本物にもないブラウザの名前の typeof）', (same) => {
  same("console.log('WeakRef' in globalThis, 'exit' in process, typeof process.stdout.write);");
  same('URL = 1;\nconsole.log(URL);');
  same('var Buffer = 2;\nlet performance = 3;\nconsole.log(Buffer, performance);');
  same("console.log(typeof window, typeof document);");
});

test('標準入力（ADR-107 の B7 (a)・P7-010）：require(\'fs\').readFileSync で、入力の全部を 1 回目に、2 回目からは空を返す', () => {
  const out = (src, stdin) => runNext(src, { stdin }).logs.map(l => l.text);
  const stdin = '2\n5 7\n';
  assert.deepEqual(out("const s = require('fs').readFileSync('/dev/stdin', 'utf8');\nconsole.log(JSON.stringify(s), JSON.stringify(require('fs').readFileSync('/dev/stdin', 'utf8')));", stdin),
    ['"2\\n5 7\\n" ""']);
  for (const form of ["require('fs').readFileSync(0, 'utf8')", "require('node:fs').readFileSync(0, 'utf-8')", "require('fs').readFileSync('/dev/stdin', { encoding: 'UTF8' })",
    "(() => { const { readFileSync } = require('fs'); return readFileSync(0, 'utf8'); })()"]) {
    assert.deepEqual(out(`console.log(JSON.stringify(${form}));`, stdin), ['"2\\n5 7\\n"'], form);
    assert.deepEqual(runPlain(`console.log(JSON.stringify(${form}));`, { stdin }).logs.map(l => l.text), ['"2\\n5 7\\n"'], form);
  }
  // 渡さなければ空。実行ごとに初めから（前の実行で読んだ分は残らない）
  assert.deepEqual(out("console.log(JSON.stringify(require('fs').readFileSync(0, 'utf8')));"), ['""']);
  const d = new JSDebugger("const s = require('fs').readFileSync(0, 'utf8');\nconsole.log(s.length);", { stdin: 'abc' });
  assert.deepEqual(d.output.map(l => l.text), ['3']);
  assert.deepEqual(new JSDebugger("console.log(require('fs').readFileSync(0, 'utf8'));", { stdin: 'xyz' }).output.map(l => l.text), ['xyz']);
});

test('標準入力（P7-010）：fs.readFileSync のほかの形・fs のほかの関数・fs のほかのモジュールは UnsupportedError（日本語・英語の文面と行）', () => {
  const unsupported = (src, what, line = 1) => {
    const r = runNext(src, { stdin: 'a' });
    assert.deepEqual(r.error, { name: 'UnsupportedError', message: `${what} is not supported yet`, line }, src);
  };
  const other = "fs.readFileSync (other than readFileSync('/dev/stdin', 'utf8') and readFileSync(0, 'utf8'))";
  unsupported("const fs = require('fs');\nfs.readFileSync('/dev/stdin');", other, 2);   // 文字コードがない（本物は Buffer）
  unsupported("require('fs').readFileSync(0, 'latin1');", other);
  unsupported("require('fs').readFileSync(0, null);", other);
  unsupported("require('fs').readFileSync(0, {});", other);
  unsupported("require('fs').readFileSync('input.txt', 'utf8');", other);
  unsupported("try { require('fs').readFileSync(1, 'utf8'); } catch (e) { console.log('caught'); }", other);   // 利用者の try … catch では捕まえない
  for (const k of ['writeFileSync', 'readFile', 'existsSync', 'promises', 'createReadStream']) unsupported(`\nrequire('fs').${k};`, `fs.${k}`, 2);
  unsupported("const { writeFileSync } = require('node:fs');", 'fs.writeFileSync');
  for (const m of ['http', 'node:path', 'fs/promises', 'readline/promises']) unsupported(`require('${m}');`, `require('${m}')`);
  // 日本語の説明
  const ja = (src) => { try { new JSDebugger(src); } catch (e) { return (e.cause ?? e).message; } return null; };
  assert.equal(ja("require('path');"), "require('path') はまだ対応していません");
  assert.equal(ja("require('fs').readFileSync('a.txt', 'utf8');"),
    "fs.readFileSync（標準入力を読む readFileSync('/dev/stdin', 'utf8')・readFileSync(0, 'utf8') のほかの形） はまだ対応していません");
  assert.equal(ja("require('fs').unlinkSync;"), 'fs.unlinkSync はまだ対応していません');
  // 名前でないものを渡すと、本物と同じ TypeError（日本語の説明つき）
  const e = (() => { try { new JSDebugger('require(1);'); } catch (err) { return err; } return null; })();
  assert.equal(e.messageJa, "require にはモジュールの名前を文字列で渡します（例：require('fs')）");
});

// readline の例（P7-011）。出力は本物の Node（22）に入力をパイプで渡したものと同じ（12-15 に確かめた）。
// ただし "order" の 0 ms のタイマー（t0）と行の順は、本物では決まらない（行が先のときもある）。エンジンは ADR-107 のとおりタイマーを先にする
const READLINE_CASES = [
  ["order", "a\nb\r\nc\rd",
    "const rl = require('readline').createInterface({ input: process.stdin });\nconsole.log('sync');\nsetTimeout(() => console.log('t0'), 0);\nsetTimeout(() => console.log('t9'), 9);\nsetImmediate(() => console.log('imm'));\nPromise.resolve().then(() => console.log('micro'));\nrl.on('line', (l) => { console.log('line', l); Promise.resolve().then(() => console.log(' m', l)); setTimeout(() => console.log(' t', l), 0); });\nrl.once('close', () => console.log('close'));",
    ["sync","micro","t0","line a","line b","line c"," m a"," m b"," m c","line d","close"," m d","imm"," t a"," t b"," t c"," t d","t9"]],
  ["close-mid", "x\ny\nz",
    "const rl = require('readline').createInterface({ input: process.stdin });\nrl.on('line', (l) => { console.log(l); if (l === 'x') { rl.close(); rl.close(); } });\nrl.on('close', () => console.log('close'));",
    ["x","close","y"]],
  ["listeners", "p\nq\n",
    "const rl = require('readline').createInterface(process.stdin, process.stdout);\nconst f = (l) => console.log('f', l);\nrl.on('line', f).addListener('line', (l) => console.log('g', l));\nrl.once('line', (l) => console.log('once', l));\nrl.off('line', f);\nrl.removeListener('line', () => {});\nrl.on('foo', (a, b) => console.log('foo', a, b));\nconsole.log(rl.emit('foo', 1, 2), rl.emit('bar'));\ntry { rl.on('line', 1); } catch (e) { console.log(e.name, e.code, e.message); }",
    ["foo 1 2","true false","TypeError ERR_INVALID_ARG_TYPE The \"listener\" argument must be of type function. Received type number (1)","g p","once p","g q"]],
  ["question2", "x\ny\n",
    "const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });\nrl.question('Q1? ', (a) => console.log('A1', a));\nrl.question('Q2? ', (a) => console.log('A2', a));\nrl.question('Q3? ');\nrl.on('line', (l) => console.log('line', l));",
    ["[write] Q1? ","[write] Q1? ","A1 x","line y"]],
  ["question-noout", "x\n",
    "const rl = require('readline').createInterface({ input: process.stdin });\nrl.question('Q? ', {}, (a) => { console.log('A', a); });",
    ["A x"]],
  ["break", "a\nb\nc\n",
    "const rl = require('readline').createInterface({ input: process.stdin });\nrl.on('close', () => console.log('close'));\n(async () => {\n  for await (const line of rl) { console.log('line', line); if (line === 'b') break; }\n  console.log('after');\n  for await (const line of rl) console.log('again', line);\n  console.log('end');\n})();",
    ["line a","line b","after","again c","end","close"]],
  ["closed-before", "a\n",
    "const rl = require('readline').createInterface({ input: process.stdin });\nrl.close();\n(async () => { for await (const l of rl) console.log(l); console.log('done'); })();",
    []],
  ["fs-then-rl", "a\nb\n",
    "const s = require('fs').readFileSync(0, 'utf8');\nconst rl = require('readline').createInterface({ input: process.stdin });\nrl.on('line', (l) => console.log('line', l));\nrl.on('close', () => console.log('close', JSON.stringify(s)));",
    ["close \"a\\nb\\n\""]],
  ["empty", "",
    "const rl = require('readline').createInterface({ input: process.stdin });\nrl.on('line', (l) => console.log('line', l));\nrl.on('close', () => console.log('close'));\nconsole.log(process.stdin.resume() === process.stdin, process.stdin.setEncoding('utf8') === process.stdin, typeof rl.close);",
    ["true true function","close"]],
  ["await-iter", "1\n2\n",
    "const rl = require('readline').createInterface({ input: process.stdin });\nconst it = rl[Symbol.asyncIterator]();\nconsole.log(it === rl[Symbol.asyncIterator](), it[Symbol.asyncIterator]() === it);\nit.next().then(r => console.log(JSON.stringify(r)));\nit.next().then(r => console.log(JSON.stringify(r)));\nit.next().then(r => console.log(JSON.stringify(r)));\nsetTimeout(() => it.next().then(r => console.log('later', JSON.stringify(r))), 50);",
    ["true true","{\"value\":\"1\",\"done\":false}","{\"value\":\"2\",\"done\":false}","{\"done\":true}","later {\"done\":true}"]],
];

test('標準入力（ADR-107 の B7 (b)・P7-011）：readline の行・close・question・for await は、本物と同じ順と中身で届く', () => {
  const text = (logs) => logs.map(l => (l.level === 'write' ? `[write] ${l.text}` : l.text));
  for (const [name, stdin, src, expected] of READLINE_CASES) {
    const r = runNext(src, { stdin });
    assert.equal(r.error, null, name);
    assert.deepEqual(text(r.logs), expected, name);
    assert.deepEqual(text(runPlain(src, { stdin }).logs), expected, name);
  }
  // 記録する実行（画面）でも同じ
  const d = new JSDebugger("const rl = require('node:readline').createInterface({ input: process.stdin });\nrl.on('line', (l) => console.log(l));", { stdin: 'a\nb' });
  assert.deepEqual(d.output.map(l => l.text), ['a', 'b']);
});

test('標準入力（P7-011）：readline のほかの物・process.stdin のほかの物は UnsupportedError（日本語・英語の文面と行）', () => {
  const unsupported = (src, what, line = 1) => {
    const r = runNext(src, { stdin: 'a\n' });
    assert.deepEqual(r.error, { name: 'UnsupportedError', message: `${what} is not supported yet`, line }, src);
  };
  const rl = "const rl = require('readline').createInterface({ input: process.stdin });\n";
  unsupported(rl + 'rl.prompt();', 'readline.Interface.prompt', 2);
  unsupported(rl + 'rl.line;', 'readline.Interface.line', 2);
  unsupported("require('readline').Interface;", 'readline.Interface');
  unsupported("require('node:readline').promises;", 'readline.promises');
  unsupported("process.stdin.on('data', () => {});", 'process.stdin.on');
  unsupported('process.stdin.isTTY;', 'process.stdin.isTTY');
  unsupported("require('readline').createInterface({ input: 1 });", 'readline.createInterface with an input other than process.stdin');
  unsupported("require('readline').createInterface();", 'readline.createInterface with an input other than process.stdin');
  unsupported("require('readline').createInterface({ input: process.stdin, output: {} });", 'readline.createInterface with an output other than process.stdout');
  unsupported("require('readline').createInterface(process.stdin, 1);", 'readline.createInterface with an output other than process.stdout');
  const ja = (src) => { try { new JSDebugger(src); } catch (e) { return (e.cause ?? e).message; } return null; };
  assert.equal(ja('require("readline").createInterface({ input: null });'), 'readline.createInterface の input（process.stdin のほか） はまだ対応していません');
  assert.equal(ja('require("readline").createInterface({ input: process.stdin, output: process.stdin });'),
    'readline.createInterface の output（process.stdout のほか） はまだ対応していません');
  // 持ち主でない this で呼ぶと TypeError
  const bad = runNext("const rl = require('readline').createInterface({ input: process.stdin });\nrl.close.call({});", { stdin: '' });
  assert.equal(bad.error.name, 'TypeError');
  assert.equal(bad.error.message, 'close called on incompatible receiver');
});

compareTest('標準入力（P7-011）：readline と process.stdin の形は本物と同じ（名前・同じ物・console.log(process) は今までどおり）', (same) => {
  same("const readline = require('readline');\nconsole.log(readline === require('node:readline'), typeof readline.createInterface, readline.createInterface.name);");
  same("console.log(typeof process.stdin, 'stdin' in process, typeof process.stdin.resume, typeof process.stdin.setEncoding);");
  same("const rl = require('readline').createInterface({ input: process.stdin });\nconsole.log(typeof rl.on, typeof rl.question, typeof rl[Symbol.asyncIterator], rl.on('x', () => {}) === rl);\nrl.close();");
});

compareTest('標準入力（P7-010）：require と fs の形は本物と同じ（同じ物・名前・引数の数・名前でない引数の TypeError）', (same) => {
  same("console.log(typeof require, require.name, require.length, require('fs') === require('node:fs'));");
  same("const { readFileSync } = require('fs');\nconsole.log(typeof readFileSync, readFileSync.name, readFileSync.length, 'readFileSync' in require('fs'));");
  same('try { require(1); } catch (e) { console.log(e.name, e.code, e.message); }');
  same('try { require({}); } catch (e) { console.log(e.message); }\nrequire();');
  same('let require = 1;\nconsole.log(require);');
});

compareTest('残りの構文（P2-107）：タグ付きテンプレート・String.raw・new.target・ラベルの付いた関数・カンマとかっこの中の名前・debugger', (same) => {
  const show = 'function show(s, ...v) { console.log(JSON.stringify(s), JSON.stringify(s.raw), v, Object.isFrozen(s), Object.isFrozen(s.raw), Object.keys(s), Array.isArray(s.raw)); return v.length; }\n';
  for (const t of ['show`a${1}b${2}c`', 'show``', 'show`${1}`', 'show`\\n\\t${"x"}\\u0041\\x41`', 'show`\\unicode${1}\\xz`', 'show`\\u{110000}`', 'show`a\r\nb\rc`',
    'show`\\01`', 'console.log(show`a${show`b`}c`)', "show`${[1, 2]}${{ a: 1 }}`"]) {
    same(show + t + ';');
  }
  same("console.log(String.raw`C:\\new\\${1}x`, String.raw`\\u{`, String.raw({ raw: ['a', 'b', 'c'] }, 1, 2, 3), String.raw``);");
  // 同じ場所なら同じ配列（関数を何度呼んでも・ループでも）。場所が違えば、同じ文字でも違う配列
  same('const id = (s) => s;\nconst list = [];\nfor (let i = 0; i < 3; i++) list.push(id`x${i}`);\nconsole.log(list[0] === list[2], id`x` === id`x`);\nfunction f() { return id`q`; }\nconsole.log(f() === f());');
  // タグの this・タグにできるもの
  same('const o = { k: 2, m(s, x) { return this.k * x; } };\nconsole.log(o.m`${5}`, o["m"]`${3}`);');
  same('function t() { "use strict"; return this; }\nconsole.log(t`a`);');
  same('class A { static tag(s) { return this.name + s[0]; } }\nclass B extends A { static go() { return super.tag`z`; } }\nconsole.log(B.go());');
  same('const mk = (p) => (s, ...v) => p + s.raw.join("_") + v.join("");\nconsole.log(mk("<")`a${1}b`);');
  same('const f = function (s) { return s.length; };\nconsole.log(f`a${1}b${2}`, (0, f)`x`);');
  // 順番：タグ → 式の値 → 呼ぶ（タグが関数でないと、式を評価してから TypeError）
  same('const log = (x) => { console.log("eval", x); return x; };\nconst o = { get t() { console.log("tag"); return 1; } };\no.t`${log(1)}${log(2)}`;');
  for (const t of ['const x = 1; x`a`', 'const o = {}; o.p`a${1}`', 'const o = {}; o.p.q`a`', '1`a`', 'const f = () => 1; f()`a`', 'null`a`', 'undefinedName`a`',
    'try { 1`a`; } catch (e) { console.log(e.name, e.message); }']) {
    same(t);
  }
  same('function boom(s) { throw new RangeError(s[0]); }\ntry { boom`bad`; } catch (e) { console.log(e.name, e.message); }\nboom`again`;');
  // new.target（ふつうの関数・アロー関数の中・組み込みから呼ばれた関数・Reflect.construct）
  same('function W() { console.log(new.target === W, typeof new.target); }\nW();\nnew W();\n[1].forEach(W);\nW.call({});');
  same('function O() { const a = () => () => new.target; return { r: a()() === O }; }\nconsole.log(new O().r, O().r);');
  same('function P() { return new.target; }\nclass Q {}\nconsole.log(Reflect.construct(P, [], Q) === Q, Reflect.construct(P, []) === P);');
  same('function R() { this.t = new.target?.name ?? "none"; }\nconsole.log(new R().t);\nconst r = {}; R.call(r); console.log(r.t);');
  // ラベルの付いた関数の宣言（strict でないときだけ書ける。巻き上げる）
  same('console.log(typeof lf);\na: b: function lf() { return 1; }\nconsole.log(lf());');
  same('function outer() { x: function inner() { return 2; } return inner(); }\nconsole.log(outer());');
  same('{ lbl: function blockFn() { return 3; } }\nconsole.log(typeof blockFn);');
  // 名前の推論（かっこはそのまま付く。カンマ・条件・論理の右は付かない）
  same('const a = (function () {});\nconst b = (0, function () {});\nconst c = (() => {});\nconst d = (1, () => {});\nconst e = true ? () => {} : 0;\nconst f = 0 || function () {};\nconst g = ((class {}));\nconst h = (0, class {});\nconsole.log([a, b, c, d, e, f, g, h].map((x) => JSON.stringify(x.name)).join(" "));');
  same('let p; p = (() => {}); let q; q = (0, () => {}); const o = { r: (() => {}), s: (0, () => {}) };\nconsole.log(JSON.stringify([p.name, q.name, o.r.name, o.s.name]));');
  same('const { k = (function () {}) } = {}; const [m = (0, () => {})] = [];\nlet n; n ??= (() => {});\nconsole.log(JSON.stringify([k.name, m.name, n.name]));');
  // debugger 文（デバッガーをつないでいなければ何もしない）
  same('let i = 0;\ndebugger;\ni++;\nif (i) debugger;\nconsole.log(i);');
});

compareTest('クラスの static の後の改行（P2-110）：次の要素は静的なまま。次の要素がない・「;」・「=」なら static という名前のフィールド', (same) => {
  same("class K {\n  static\n  m() { return 'm'; }\n  static\n  x = 1;\n  static\n  = 2;\n  static\n  get y() { return 3; }\n  static\n  async a() { return 4; }\n  static // c\n  z = 5;\n  static /* a\n */ [`k`]() { return 6; }\n  static\n  #p = 7;\n  static\n  q() { return K.#p; }\n}\n" +
    "console.log(K.m(), K.x, K.prototype.m, K.y, typeof K.a, K.z, K.k(), K.q(), Object.keys(new K()), new K().static);");
  same('class L {\n  static\n}\nclass M { static\n ; x = 1 }\nclass N { static\n {} static\n static\n s() {} }\nconsole.log(Object.keys(new L()), Object.keys(new M()), Object.keys(N), N.static, typeof new N().s);');
  same('class E { st\\u0061tic\n m() {} }\nconsole.log(Object.keys(new E()), typeof E.m, typeof E.prototype.m);');
  same('class C { static\n constructor() { return 1; } }\nconsole.log(C.constructor === C, new C() instanceof C);');
});

test('残りの構文（P2-107）：タグが関数でないときの日本語の説明と場所。変数の状態の変化が本物と同じ', () => {
  try {
    new JSDebugger('const n = 3;\nn`x${1}`;\n');
    assert.fail('例外が出ない');
  } catch (e) {
    assert.ok(e instanceof ExecutionError);
    assert.equal(e.cause.message, 'n is not a function');
    assert.match(e.messageJa, /n は関数ではないので、タグ（n`…`）にできません/);
    assert.equal(errorInfo(e.cause).loc.line, 2);
  }
  const src = 'function tag(s, ...v) {\n  const joined = s.raw.join("+");\n  return joined + v.length;\n}\nconst r1 = tag`a${1}b`;\nfunction Make() {\n  const seen = new.target === Make;\n  this.seen = seen;\n}\nconst m = new Make();\nlbl: function later() { return 1; }\nconst r2 = later();\n';
  const names = topLevelNames(src);
  const real = nodeStates(src, names.globals).changes;
  const mine = stateChanges(runNext(src).trace, names, stopPoints(parse(src)));
  assert.ok(real.length > 5);
  assert.deepEqual(mine, real);
});

compareTest('入れ子の分割代入の例外（P2-108）：V8 と同じ文面（深さ・宣言／代入／引数／for／catch で変わる）', (same) => {
  for (const t of [
    // 配列の形の中の { … }：最初の名前があれば (reading 'c')、無ければ読もうとした名前を書かない
    'const [{ c }, ...[{}]] = [{ c: 1 }, null];', 'const [{}] = [];', 'const [{ ...r }] = [null];', 'const [{ [1]: c }] = [null];', 'let a; [{}] = [null];',
    'const [{ c } = null] = [];', 'const [{} = null] = [];',
    // いちばん外の { … } のプロパティの値の形：外の右の式を CallPrinter で書く（{ … } はプロパティごとに (intermediate value)）
    'const { a: [b] } = { a: null };', 'const { a: [b] } = { a: null, c: 2 };', 'const { a: [b] } = { a: null, ...{} };', 'const { a: {} } = { a: null };',
    'const { a: [b] } = [null];', 'const { 1: [b] } = [1, null];', 'const { 0: [b] } = [];', 'const { length: [b] } = [];', 'const { a: [b] } = new Object();',
    'let o = { a: 1 }; const { a: [b] } = o;', 'let o = { k: { a: null } }; const { a: [b] } = o["k"];', 'const x = { a: 1 }; const { a: [b] } = (0, x);',
    'const f = () => ({ a: 1 }); const { a: [b] } = f();', 'const f = () => ({ a: null }); const { a: [b] } = f();',
    'const { [1+1]: {} } = { 2: null };', 'const { a: { [1]: c } } = { a: null };', 'const { a: { ...r } } = { a: null };', 'const { "q": {} } = { q: null };',
    'let o = {a:null}; let b; ({ a: [b] } = o);', 'let o = {a:1}; let b; ({ a: [b] } = o);', 'let o = {}; ({ a: [o.b] } = { a: null });',
    'const { a: [b] = null } = {};', 'const { a: {} = null } = {};', 'const [[] = null] = [];',
    // それより深い入れ子・配列の中の配列：値の型で書き、読もうとしたプロパティも書く
    'const [[a]] = [null];', 'const [[a]] = [undefined];', 'const [[a]] = [{}];', 'const [[a]] = [true];', 'const [[a]] = [1n];', 'const [[a]] = [Symbol()];',
    'const [[a]] = [() => 1];', 'const [, [a]] = [1, 2];', 'const [...[[a]]] = [3];', 'const { a: [[c]] } = { a: [null] };', 'const [{ a: [c] }] = [{ a: null }];',
    'let o = { a: { b: null } }; const { a: { b: [c] } } = o;', 'let o = { a: { b: null } }; const { a: { b: {} } } = o;', 'const [{ a: {} }] = [{ a: null }];',
    // いちばん外の [ … ]：宣言は式の始まりで探す（o.k・o.f()・a + b は見つからない）。代入は値の型
    'const o = { k: 1 }; const [a] = o.k;', 'const o = { k: null }; const [a] = o.k;', 'const f = () => null; const [a] = f();', 'const [a] = new Number(1);',
    'const o = { f: () => 1 }; const [a] = o.f();', 'const [a] = (() => 1)();', 'const [a] = 5n;', 'const [a] = (0, 1);', 'const [a] = 1 + 2;', 'const x = 1; const [a] = -x;',
    'let x = 1; const [a] = x ? 1 : 2;', 'let x = 1; const [a] = x || 1;', 'let x = 1; const [a] = x++;', 'let x = 1; const [a] = ++x;', 'let o = {}; const [a] = new (class {})();',
    'let a; [a] = null;', 'let a; [a] = 1;', 'let a = 1; [a] = a;', 'let f = () => 1; let a; [a] = f();',
    // 引数：外の右の式がないので値の型で書く
    'function g([a]) {} g(1);', 'function g({ a: [b] }) {} g({ a: 1 });', 'function g({ a: [b] }) {} g({ a: undefined });', 'function g({ a: {} }) {} g({ a: null });',
    'function g(x, { a: {} }) {} g(1, { a: null });', 'function g([[a]]) {} g([null]);', 'function g([{}]) {} g([null]);',
    // for…of・catch：本物の内側の変数の名前（.for・.catch）が出る。for の代入の先は入れ子と同じ
    'for (const [a] of [null]) {}', 'for (const { a: [b] } of [{ a: null }]) {}', 'for (const { a: {} } of [{ a: null }]) {}', 'for (const [[a]] of [[1]]) {}',
    'let a; for ([a] of [null]) {}', 'let a; for ({ a } of [null]) {}', 'let a; for ({} of [null]) {}', 'let a; for ({ a: [a] } of [{ a: null }]) {}',
    'try { throw null; } catch ([a]) {}', 'try { throw { a: null }; } catch ({ a: [b] }) {}', 'try { throw null; } catch ({ a }) {}',
  ]) {
    same(t);
  }
});

compareTest('呼び出しの文面（P2-108）：V8 の CallPrinter と同じ書き方', (same) => {
  for (const t of [
    'const o = {}; o["k"]();', "const o = {}; o['it\\'s']();", 'const o = {}; o["a b"]();', 'const o = {}; o["1"]();', 'const o = {}; o[`k`]();', 'const o = {}; o[`k${1}`]();',
    'const o = {}; o[1n]();', 'const o = {}; o[a = 1]();', 'const o = {}; o[-1]();', 'const o = {}; o?.x();', 'const o = {}; o?.["k"]();', 'let o = { a: {} }; o.a?.["k"]();',
    'const o = {}; new o["k"]();', '(1 + 2)();', '(5 % 2)();', '(2 ** 3)();', '(-1)();', '(!1)();', '(~5)();', '0x10();', '1n();', '`a`.foo();', '`x`();', '`${1}${"a"}`();',
    'let a = 1, b = 2, c = 3; (a + b)();', 'let a = 1, b = 2, c = 3; (a + b + c)();', 'let a = 1, b = 2, c = 3; (a + b - c)();', 'let a = 1, b = 2, c = 3; (a + (b + c))();',
    'let a = 1, b = 2, c = 3; (a ** b ** c)();', 'let a = 1; (1 + 2 + a)();', 'let a = 1; (a + 1 + 2)();', '("a" + "b")();',
    'let a = 1; (-a)();', 'let a = 1; (typeof a)();', 'let a = 1; (void a)();', 'let a = 1; (a++)();', 'let a = 1; (++a)();',
    'let a = 1, b = 2; (a < b)();', 'let a = 1, b = 2; (a && b)();', 'let a = 1, b = 2; (a ?? b)();', 'let a = 1, b = 2, c = 3; (a ? b : c)();',
    'let a = 1, b = 2, c = 3; (a, b, c)();', 'let o = {}; (0, o.k)();', 'let a = 1; (a = 2)();', 'let a = 1; (a += 2)();',
    '[1, "s", x => 1, {}, [2], undefined, null, true, 1.5]();', '[, 1]();', 'let a = [1]; [...a]();', '({ x: 1 })();', '({ x: 1, y: 2 })();', '/ab+/gi();',
    // for…of・[...x]：呼び出しは「f is not a function or its return value is not iterable」
    'const f = () => 1; for (const v of f()) {}', 'const f = () => 1; [...f()];', 'const o = { f: () => 1 }; for (const v of o.f()) {}', 'const o = { f: () => 1 }; [...o.f()];',
    'const o = { f: () => 1 }; for (const v of o?.f()) {}', 'const o = { f: () => 1 }; [...o?.f()];', 'const o = { k: 1 }; for (const x of o["k"]) {}', 'const o = {}; [...o["k"]];',
  ]) {
    same(t);
  }
});

test('入れ子の分割代入・呼び出しの文面（P2-108）：日本語の説明', () => {
  const ja = (src) => {
    try {
      new JSDebugger(src);
    } catch (e) {
      assert.ok(e instanceof ExecutionError);
      return { en: e.cause.message, ja: e.messageJa };
    }
    return assert.fail('例外が出ない');
  };
  assert.match(ja('const [{}] = [null];').ja, /null は分割代入できません（\{ … \} の形で取り出す値が null です）/);
  assert.match(ja('const { a: [b] } = { a: null };').ja, /\{\(intermediate value\)\} の中の値が null なので、配列の形 \[ … \] で分割代入できません/);
  assert.match(ja('const { a: {} } = { a: null };').ja, /\{\(intermediate value\)\} の「a」は null なので、分割代入できません/);
  assert.match(ja('const { [1]: {} } = { 1: null };').ja, /\{\(intermediate value\)\} の中の値が null なので、分割代入できません/);
  assert.match(ja('const [[a]] = [{}];').ja, /オブジェクト は繰り返せないので、配列の形 \[ … \] で分割代入できません/);
  assert.match(ja('const [[a]] = [() => 1];').ja, /関数 は繰り返せない/);
  assert.match(ja('const [[a]] = [1n];').ja, /BigInt の値 は繰り返せない/);
  assert.match(ja('const [[a]] = [Symbol()];').ja, /Symbol の値 は繰り返せない/);
  assert.match(ja('const { a: [b] } = { a: 1 };').ja, /1 は繰り返せない/);
  assert.match(ja('const f = () => 1; for (const v of f()) {}').ja, /f は関数でないか、呼んだ結果が繰り返せません/);
  assert.match(ja('const o = { f: () => 1 }; for (const v of o?.f()) {}').ja, /o\?\.f を呼んだ結果は繰り返せません/);
  assert.match(ja('const o = { f: () => 1 }; [...o?.f()];').ja, /^.*呼んだ結果は繰り返せません/);
  const e = ja('const [{}] = [\n  null,\n];');
  assert.equal(e.en, 'Cannot read properties of null');
});

test('JSDebugger：今の JS 版と同じ API でステップ実行できる（記録の形）', () => {
  const src = 'let total = 0;\nfunction add(a, b) {\n  return a + b;\n}\ntotal = add(1, 2);\nconsole.log(total);\n';
  const d = new JSDebugger(src);
  assert.equal(d.trace[0].nodeType, 'Program');
  assert.equal(d.trace[0].depth, 0);
  assert.deepEqual(d.output, [{ level: 'log', text: '3' }]);
  assert.deepEqual(d.consoleLogs.map(l => l.text), ['3']);
  // 関数の本体は呼び出しの深さ 1。return の exit は値を持つ。コールスタックに呼び出しが載る
  const ret = d.trace.find(e => e.nodeType === 'ReturnStatement' && e.phase === 'exit');
  assert.equal(ret.callDepth, 1);
  assert.equal(ret.value, 3);
  assert.equal(ret.callStack.at(-1).name, 'add');
  assert.deepEqual(ret.callStack.at(-1).args, [1, 2]);
  assert.deepEqual(ret.frameEnvs.at(-1), { a: 1, b: 2 });
  // enter と exit の対
  for (const [i, e] of d.trace.entries()) assert.equal(d.trace[e.matchIdx].matchIdx, i);
  // ステップ操作
  d.stepOver();
  assert.equal(d.getCurrentEvent(), d.trace.at(-1));
  d.stepIn();
  assert.equal(d.isDone(), true);
  // 関数の宣言は、最初の文の前から見える（巻き上げ。違いの一覧の D-007）
  assert.equal(typeof d.trace[0].env.at(-1).add, 'function');
  assert.equal(JSDebugger.nodeCategories.call[0], 'CallExpression');
});

test('JSDebugger：変数の写しは配列の穴とインスタンスのプロトタイプを残し、あとで変えても前の写しは変わらない', () => {
  const src = 'function P() { this.v = 1; }\nconst p = new P();\nconst a = [1, , 3];\np.v = 2;\na[1] = 9;\n';
  const d = new JSDebugger(src);
  const first = d.trace.find(e => e.nodeType === 'ExpressionStatement' && e.phase === 'enter' && e.callDepth === 0).env.at(-1);
  assert.equal(first.p.v, 1);
  assert.equal(Object.getPrototypeOf(first.p).constructor.name, 'P');
  assert.equal(1 in first.a, false);
  assert.equal(first.a.length, 3);
  const last = d.trace.at(-1).env.at(-1);
  assert.equal(last.p.v, 2);
  assert.equal(last.a[1], 9);
  const wm = new WeakMap();
  assert.equal(snapshotClone(wm), wm);   // Map・Set・Date のほかの、ホストの中身を持つものは参照のまま
  const n = Object.create(null);
  n.k = 1;
  assert.deepEqual({ ...snapshotClone(n) }, { k: 1 });
  // getter・setter は呼ばずに印を置く（写しが利用者のコードを動かさない）
  const g = new JSDebugger('const o = { get x() { return 1; }, set y(v) {} };\nconst a = [];\nObject.defineProperty(a, 0, { get() { return 2; } });\no.x;\n');
  const lastG = g.trace.at(-1).env.at(-1);
  assert.deepEqual(lastG.o, { x: { __type__: 'Accessor', get: true, set: false }, y: { __type__: 'Accessor', get: false, set: true } });
  assert.deepEqual(lastG.a[0], { __type__: 'Accessor', get: true, set: false });
  assert.equal(g.trace.filter(e => e.callDepth > 0 && e.phase === 'enter').length, 3, 'getter を呼んだのは o.x の 1 回（本体のブロック・return の文・値）');
});

test('変数の写しの残り（P2-105）：Map・Set・Date を写し、後で中身を変えても前の写しは変わらない。変数の状態の変化が本物と同じ', () => {
  const src = "const m = new Map();\nm.set('a', 1);\nm.set('b', { n: 2 });\nconst s = new Set([1, 2]);\ns.add(3);\ns.delete(1);\n" +
    "const box = { m: m, s: s };\nm.clear();\nconst d = new Date(0);\nd.setTime(86400000);\nconsole.log(m.size, s.size, d.getTime());\n";
  const names = topLevelNames(src);
  const real = nodeStates(src, names.globals).changes;
  const mine = stateChanges(runNext(src).trace, names, stopPoints(parse(src)));
  assert.deepEqual(mine, real);
  assert.ok(real.includes('0:m=Map(2)') && real.includes('0:box={ m: Map(0), s: Set(2) }'), real.join(' '));
  // 前のイベントの写しが、後の変更で変わらない
  const d = new JSDebugger(src);
  const at = (line) => d.trace.find(e => e.phase === 'enter' && e.callDepth === 0 && /Statement|Declaration/.test(e.nodeType) && e.loc.line === line).env.at(-1);
  assert.deepEqual([...at(3).m], [['a', 1]]);
  assert.deepEqual([...at(7).m.entries()], [['a', 1], ['b', { n: 2 }]]);
  assert.deepEqual([...at(6).s], [1, 2, 3]);
  const last = d.trace.at(-1).env.at(-1);
  assert.equal(last.m.size, 0);
  assert.deepEqual([...last.s], [2, 3]);
  assert.equal(last.d.getTime(), 86400000);
  assert.equal(at(10).d.getTime(), 0);
  // 1 つのイベントの中では、同じ物は同じ写し
  assert.equal(last.box.m, last.m);
  assert.equal(last.box.s, last.s);
  assert.equal(at(8).m.size, 2);
});

test('変数の写しの残り（P2-105）：Map・Set・Date の写しは、継承したクラス・自分のプロパティ・入れ子・循環を残し、利用者のメソッドを呼ばない', () => {
  class M extends Map {}
  const inner = { k: 1 };
  const m = new M([[inner, new Set([inner])]]);
  m.self = m;
  m.forEach = () => { throw new Error('呼ばない'); };
  const c = snapshotClone(m);
  assert.notEqual(c, m);
  assert.equal(Object.getPrototypeOf(c), M.prototype);
  assert.equal(c.self, c);
  const [[k, v]] = [...Map.prototype.entries.call(c)];
  assert.notEqual(k, inner);
  assert.deepEqual(k, inner);
  assert.equal([...v][0], k, '鍵と、値の Set の要素は同じ物なので同じ写し');
  inner.k = 2;
  assert.equal(k.k, 1);
  // 中に自分を持つ Set
  const s = new Set();
  s.add(s);
  const cs = snapshotClone(s);
  assert.equal([...cs][0], cs);
  // Date は時刻と、自分のプロパティを写す
  const dt = new Date(5);
  dt.note = 'x';
  const cd = snapshotClone(dt);
  dt.setTime(7);
  assert.equal(cd.getTime(), 5);
  assert.equal(cd.note, 'x');
  // プロトタイプだけを借りた物・名札（Symbol.toStringTag）を変えた物に惑わされない
  const fake = Object.create(Map.prototype);
  assert.equal(snapshotClone(fake), fake);
  const tagged = new Map([[1, 2]]);
  Object.defineProperty(tagged, Symbol.toStringTag, { value: 'Object' });
  assert.deepEqual([...snapshotClone(tagged)], [[1, 2]]);
  assert.notEqual(snapshotClone(tagged), tagged);
});

test('JSDebugger：捕まえなかった例外は ExecutionError（途中までの記録・出力・日本語の説明）。構文エラーはそのまま', () => {
  assert.throws(() => new JSDebugger('console.log(1);\nnull.x;'), (e) => {
    assert.ok(e instanceof ExecutionError);
    assert.equal(e.cause.name, 'TypeError');
    assert.deepEqual(e.partialOutput, [{ level: 'log', text: '1' }]);
    assert.ok(e.partialTrace.length > 0);
    assert.match(e.messageJa, /null のプロパティ/);
    return true;
  });
  assert.throws(() => new JSDebugger('let = ;'), { name: 'SyntaxError' });
  assert.deepEqual(runNext('let = ;').error, { name: 'SyntaxError', message: "Unexpected token ';'", line: 1 });
  // ステップ数の上限（違いの一覧の D-006）
  const r = runNext('let i = 0;\nwhile (true) { i++; }', { maxSteps: 500 });
  assert.deepEqual(r.error, { name: 'RangeError', message: '実行が最大ステップ数 500 を超えたため停止しました', line: null });
});

test('Interpreter：記録しないで動かす（ステップ数の上限・深い再帰）', () => {
  const run = (src, opts) => {
    const it = new Interpreter(parse(src), src, opts);
    return { value: it.run(), output: it.output };
  };
  assert.deepEqual(run('const x = 1 + 1;\nconsole.log(x);\nx * 10;'), { value: 20, output: [{ level: 'log', text: '2' }] });
  assert.throws(() => run('while (true) {}', { maxSteps: 1000 }), /\[MaxSteps\] 実行が最大ステップ数 1,000/);
  // JS のスタックを使わない（上限を上げれば、本物があふれる深さでも動く）
  assert.equal(run('function s(n) { return n === 0 ? 0 : n + s(n - 1); }\ns(20000);', { maxCallDepth: 50000 }).value, 200010000);
  assert.equal(MAX_CALL_DEPTH, 3000);
  // 記録するとき（JSDebugger。画面）は 1,000 段（D-005。記録の時間が深さの 2 乗で増えるので。2026-12-07、田中さんの決定）
  assert.equal(MAX_RECORDED_CALL_DEPTH, 1000);
  const started = Date.now();
  const deep = runNext('function f(n) { return n + f(n - 1); }\nf(3);');
  assert.equal(deep.error.name, 'RangeError');
  assert.ok(Date.now() - started < 15_000, `終わらない再帰の記録に ${Date.now() - started} ms かかった`);
  assert.equal(Math.max(...deep.trace.map(e => e.callDepth)), 1000);
  assert.doesNotThrow(() => new JSDebugger('function s(n) { return n === 0 ? 0 : n + s(n - 1); }\ns(999);'));
  // 組み込みから呼ばれた関数は、入れ子の drive で動く。組み込みから new で呼ばれても動く
  assert.equal(run('function F(x) { this.x = x; }\nReflect.construct(F, [4]).x;').value, 4);
});

compareTest('ホストの演算・組み込みの例外（P2-104・ADR-102 の決定 4）：本物と同じ英語の文面', (same) => {
  for (const e of ['1n + 1', '1 * 2n', '1n < Symbol()', '1n >>> 1n', '+1n', '1n / 0n', '1n % 0n', '2n ** -1n', "Symbol() + ''", 'Symbol() * 1',
    '+Symbol()', '-Symbol()', '~Symbol()', "Symbol('a') + 1", 'null + Symbol()', 'Symbol() < 1', "'a' < Symbol()", '1n + 1.5',
    '({ valueOf() { return {}; }, toString() { return {}; } }) + 1', "Object.create(null) + ''", 'Object.create(null) * 2',
    '({ [Symbol.toPrimitive]: 1 }) + 1', '({ [Symbol.toPrimitive]() { return {}; } }) + 1', '({ [Symbol.toPrimitive]: "x" }) - 1', '({ [Symbol.toPrimitive]: true }) - 1',
    '({ [Symbol.toPrimitive]: [] }) - 1', '({ [Symbol.toPrimitive]: 1n }) - 1', '({ valueOf: 1, toString: () => 2 }) * 3', '[1] instanceof { [Symbol.hasInstance]: "h" }',
    '1 instanceof 2', '({}) instanceof {}', '({}) instanceof (() => 1)', '1 instanceof undefined', '({}) instanceof { [Symbol.hasInstance]: 1 }',
    'Math.max(1n)', 'Number(Symbol())', "'a'.repeat(-1)", 'new Array(-1)', 'BigInt(1.5)', "BigInt('x')", 'JSON.stringify(1n)']) {
    same(`console.log(1);\n${e};`);
    same(`try { ${e}; } catch (e) { console.log(e.name, e.message); }`);
  }
  same('let x = 1n; x++; x + 1;');
  same('let y = Symbol(); y++;');
  same('let z = 1n; z += 1;');
  same('let w = Symbol(); w -= 1;');
  same('const o = {}; o.a = o; JSON.stringify(o);');
  // 例外にならないもの（ToPrimitive を本物と同じ順に 1 回ずつ呼ぶ）
  same(`const log = []; const m = (n, v) => ({ valueOf() { log.push(n + 'v'); return v; }, toString() { log.push(n + 's'); return String(v); } });
console.log(m('a', 1) + m('b', 2), m('a', 3) > m('b', 4), m('a', 5) <= m('b', 6), m('a', 7) * m('b', 8), -m('c', 9), \`\${m('d', 10)}\`, log.join());`);
  same(`const d = { [Symbol.toPrimitive](h) { return h === 'number' ? 1 : 'x'; } }; console.log(d + 1, d * 2, +d, d < 2, \`\${d}\`, new Date(0) + 1 === String(new Date(0)) + '1');`);
  same(`console.log(1n + 2n, 7n / 2n, 7n % 3n, 2n ** 10n, 5n >> 1n, -3n, ~1n, 1n < 2, 2 > 1n, 'a' + 1n, [1] + 1, null + 1, true * 2, '3' - 1, 1 << 2, -1 >>> 28);
class A { static [Symbol.hasInstance](v) { return v === 1; } } function F() {} const b = F.bind(null);
console.log(1 instanceof A, new F() instanceof b, 1 instanceof F, [] instanceof Array);`);
});

compareTest('JSON.parse の例外（P2-104）：本物と同じ英語の文面', (same) => {
  for (const t of ['{', '', 'abc', '{a:1}', '[1,]', '{"a":1,}', '[1 2]', '{"a" 1}', '"abc', '1 2', 'undefined', '{"a":1}x', '-', '1.', '1e',
    '"\\\\x"', '"a\\tb"', '{"a": tru}', "{'a':1}", '[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, x]', '01', 'NaN',
    '{\\n"a": [1,\\r\\n 2 3]}', '"\\\\u12x4"', '{"a":1 "b":2}', '[true 1]', '{"a": null x}', 'false]', '[1, 2, 3, 4, 5, x, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]', 'tru', '"\\\\']) {
    same(`try { JSON.parse('${t}'); } catch (e) { console.log(e.name, e.message); }`);
  }
  same('JSON.parse(undefined);');
  same('JSON.parse({});');
  same('JSON.parse(Symbol());');
  same('console.log(JSON.parse(\'{"a":[1,{"b":2}]}\', (k, v) => (typeof v === "number" ? v * 10 : v)), JSON.parse({ toString() { return "[1]"; } }), JSON.parse(5));');
});

test('ホストの例外の日本語の説明（P2-104）：見分けた例外・組み込みが投げた例外', () => {
  const ja = (src) => { try { new JSDebugger(src); return null; } catch (e) { return e.messageJa; } };
  assert.match(ja('1n + 1;'), /BigInt（1n などの n の付いた数）と、ふつうの数は混ぜて/);
  assert.match(ja('Symbol() + "";'), /Symbol の値は文字列にできません/);
  assert.match(ja('+1n;'), /単項の \+ は使えません/);
  assert.match(ja('Object.create(null) + 1;'), /プリミティブ/);
  assert.match(ja('({}) instanceof (() => 1);'), /prototype がありません/);
  assert.match(ja('JSON.parse("[1 2]");'), /JSON の書き方が正しくありません：要素の後に , か ] を書きます（1 行目の 4 文字目）/);
  assert.equal(ja('JSON.parse("");'), 'JSON の書き方が正しくありません：JSON が途中で終わっています');
  assert.match(ja('JSON.stringify(1n);'), /BigInt は JSON にできません/);
  assert.match(ja('const o = {}; o.o = o; JSON.stringify(o);'), /循環する/);
  assert.match(ja('new Array(-1);'), /配列の長さ/);
  assert.match(ja('"a".repeat(-1);'), /repeat の回数/);
  assert.match(ja('BigInt(1.5);'), /整数でない数/);
  assert.match(ja('BigInt("x");'), /BigInt にできません/);
  assert.match(ja('Math.max(1n);'), /BigInt は、ここでは数として/);
  assert.match(ja('Number(Symbol());'), /Symbol の値は、数や文字列に/);
  assert.match(ja('Object.keys(null);'), /undefined・null は、オブジェクトとして/);
  assert.match(ja('(1).toFixed(200);'), /桁の数が/);
  assert.match(ja('[1].reduce((a, b) => a);') ?? '', /^$/);
  assert.match(ja('[].reduce((a, b) => a);'), /組み込みの処理が TypeError を投げました/);
  assert.match(ja('[1].map(5);'), /関数ではない値/);
});

compareTest('関数の文字列（P2-106）：String(f)・f.toString()・テンプレート・+ は関数のソース。自分のプロパティは本物と同じ（strict でない関数は arguments・caller）', (same) => {
  const defs = [
    'function add(a, b) {\n  return a + b; // 足す\n}',
    'const arrow = (x) => x * 2;',
    'const fe = function named() { "use strict"; return 1; };',
    'class Point { constructor(x) { this.x = x; } static make() { return 1; } get len() { return 0; } }',
    "const o = { m() { return 1; }, get g() { return 2; }, set s(v) {}, ['x' + 1]() {}, f: function () {}, a: () => {} };",
    'class K { static /* c */ make(){ } \'q-r\'() {} [Symbol.iterator]() {} 0x10() {} x = () => 1; }',
  ].join('\n');
  for (const e of ['String(add)', 'add.toString()', '`[${arrow}]`', "'x' + fe", 'String(Point)', 'String(o.m)', 'String(Object.getOwnPropertyDescriptor(o, "g").get)',
    'String(Object.getOwnPropertyDescriptor(o, "s").set)', 'String(o.x1)', 'String(o.f)', 'String(o.a)', 'String(Point.make)', 'String(Point.prototype.m)',
    'String(K.make)', "String(K.prototype['q-r'])", 'String(K.prototype[Symbol.iterator])', 'String(K.prototype[16])', 'String(new K().x)', 'String(class {})',
    'Object.getPrototypeOf(add).toString.call(arrow)', 'Object.getPrototypeOf(add).toString.apply(Point)', 'add.toString === Object.getPrototypeOf(add).toString',
    'Object.getOwnPropertyNames(add)', 'Object.getOwnPropertyNames(arrow)', 'Object.getOwnPropertyNames(fe)', 'Object.getOwnPropertyNames(Point)',
    'Object.getOwnPropertyNames(o.m)', 'Object.getOwnPropertyNames(function (a = 1) {})', 'Object.getOwnPropertyNames(function (...r) {})',
    "Object.getOwnPropertyDescriptor(add, 'arguments')", "[add.hasOwnProperty('toString'), add.arguments, add.caller]", 'String(Math.max)',
    'String(Symbol("q"))', 'String(null)', 'String()', 'String({ toString() { return "t"; } })']) {
    same(`${defs}\nconsole.log(${e});`);
  }
  // 関数の自分の toString・Symbol.toPrimitive が先。Symbol になる ToPrimitive は例外
  same('function f() {}\nf.toString = () => "mine";\nconsole.log(String(f), `${f}`, "" + f);');
  same('const f = () => 1;\nf[Symbol.toPrimitive] = (h) => h;\nconsole.log(String(f), `${f}`, "" + f);');
  same("try { String({ [Symbol.toPrimitive]() { return Symbol('s'); } }); } catch (e) { console.log(e.name, e.message); }");
  same("console.log(`${{ [Symbol.toPrimitive]() { return 'p'; } }}`);");
  same("`${{ toString() { return {}; }, valueOf() { return {}; } }}`;");
  // strict でない関数の this・new（ホストの strict でない関数として作っても、本物と同じ）
  same('function t() { return this === globalThis; }\nconsole.log([1].map(t), t(), t.call(5) instanceof Number, typeof t.call("s"));');
  same('function C(v) { this.v = v; }\nconst c = new C(3);\nconsole.log(c.v, c instanceof C, Object.getPrototypeOf(c) === C.prototype);');
  same("function f() {}\nconsole.log('%o', f);");
});

compareTest('関数の文字列の残り（P5-008）：配列の join・toString・console.log の %s の中の関数も関数のソース', (same) => {
  const defs = 'function f(a) { return a; }\nconst g = () => 1;\nclass C { m() {} }\n';
  for (const e of ['[f].join()', "[f, g].join(' | ')", 'String([f])', '`${[f]}`', "'%s', f", "'%s', C", "'%s', [f]", "'' + [g, [C]]", '[f].toString()',
    "[null, undefined, f, 1].join('-')", "'%s:%s', f, () => 2", "'%s', Math.max", '[class { static x = 1; }].toString()']) {
    same(`${defs}console.log(${e});`);
  }
  // 穴・循環・区切りの物・配列の自分の join・関数の自分の toString・Symbol.toPrimitive・配列でない物・例外
  same('function f() {}\nconst a = [f, , 2]; a[5] = f; console.log(a.join(), a.join(undefined), a.join(null));');
  same('function f() {}\nconst b = [1, [2, [f]]]; b[1][1].push(b); const e = [1, 2]; console.log(String(b), [e, e].join(";"));');
  same("function f() {}\nconsole.log([f].join({ toString() { return '+'; } }));");
  same("function f() {}\nconst c = [f]; c.join = () => 'J'; const d = [f]; d.join = 5; console.log(String(c), `${c}`, String(d));");
  same("function f() {}\nf.toString = () => 'mine'; console.log([f].join(), '%s', f);");
  same("const g = () => 3; g[Symbol.toPrimitive] = () => 'P'; console.log([g] + '', `${[g]}`);");
  same("console.log(Array.prototype.join.call({ length: 2, 0: 'x', 1: 'y' }, '-'));");
  same("try { [Symbol('s')].join(); } catch (e) { console.log(e.name, e.message); }\nconsole.log('%s', Symbol('t'));");
  same("try { [{ toString() { throw new Error('in'); } }].join(); } catch (e) { console.log(e.message); }");
  same("console.log([Symbol('u')].join());");
});

compareTest('console.log の %s の物（P5-013）：自分の toString・Symbol.toPrimitive・利用者のクラスの toString は String(o)、組み込みは深さ 0 の inspect', (same) => {
  same("const o = { toString() { return 'T'; } };\nconsole.log('%s', o);");
  same("class T { toString() { return 'cls'; } }\nclass B extends T {}\nclass A {}\nconsole.log('%s|%s|%s', new T(), new B(), new A());");
  same("console.log('%s', { [Symbol.toPrimitive](h) { return h; } });");
  same("console.log('%s', { a: { b: { c: 1 } } }, [1, [2, [3]]]);\nconsole.log('%s', [1, [2, [3]]]);");
  same("console.log('%s', Object.create(null), '%s');\nconsole.log('%s', { toString: 5 });");
  same("const p = Object.create({ toString() { return 'proto'; } });\nconsole.log('%s', p, '%s', new Map([[1, { x: [1] }]]));");
  same("try { console.log('%s', { toString() { throw new Error('in'); } }); } catch (e) { console.log(e.message); }");
});

compareTest('関数の文字列の残り（P5-014）：toLocaleString・文字列のメソッド・new Error(f) など、組み込みが文字列にする所の関数も関数のソース', (same) => {
  const defs = 'function f(a) { return a; }\nconst g = () => 1;\nclass C { m() {} }\nconst o = { toString() { console.log(\'ts\'); return \'O\'; } };\n';
  for (const e of ['[f, g].toLocaleString()', "[1234.5, null, undefined, 'x', [g]].toLocaleString('de')", 'f.toLocaleString()', 'Object.prototype.toLocaleString.call(C)',
    "'a'.concat(f, g, [C], 1)", "String.prototype.concat.call(f, 1)", 'String.prototype.trim.call(g)', "'abc'.indexOf(f)", "f.toString().lastIndexOf(f)", "'x'.localeCompare(g)",
    "'x'.padEnd(40, f)", "'x'.padStart(9, g)", "'() => 1'.includes(g)", "'() => 1!'.startsWith(g)", "'!() => 1'.endsWith(g)", "'a() => 1b'.split(g)",
    "'a() => 1b'.match(g)[0]", "[...'() => 1'.matchAll(g)].length", "'() => 1'.search(g)", "'() => 1'.replace(g, 'R')", "'() => 1 () => 1'.replaceAll(g, 'R')",
    "'s'.replace('s', f)", "'s'.replace('s', o)", "'sts'.split(/t/)", "'sts'.replace(/t/g, 'x')", "String.raw({ raw: ['a', 'b', 'c'] }, f, o)",
    'new Error(f).message', 'TypeError(g).message', 'new AggregateError([], g).message', 'RegExp(g).source', 'new RegExp(/a/g, o).flags', 'new RegExp(g, o).source',
    'encodeURIComponent(g)', 'encodeURI(f)', 'decodeURI(g)', 'decodeURIComponent(o)', 'new String(g).length', 'String(f)', 'String()', 'Symbol(g).toString()', 'Symbol.for(f).description',
    "f.call.call(''.concat, 'a', f)", "''.concat.apply('a', [f, , g])", "''.concat.apply('a', { length: 1, 0: g })", "''.concat.apply('a')", "Reflect.apply(''.concat, 'a', [f])",
    'f.toString.apply(f)', 'encodeURI.call(o, "a b")']) {
    same(`${defs}console.log(${e});`);
  }
  // 例外：正規表現を渡す includes、関数でない toLocaleString・toString、配列のようでない apply の引数、関数でない物の call・apply、循環した配列
  for (const e of ["'a'.includes(/a/)", "[Object.create(null)].toLocaleString()", "[{ toLocaleString: 'x' }].toLocaleString()", "[{ toLocaleString: null }].toLocaleString()",
    'Object.prototype.toLocaleString.call({ toString: null })', 'Object.prototype.toLocaleString.call(Object.create(null))', 'g.apply(null, 5)', 'Reflect.apply(g, null, 5)',
    'g.call.call(1)', 'g.apply.call(1)', "'a'.concat({ [Symbol.toPrimitive]() { return Symbol('s'); } })", "new Error({ toString() { throw new RangeError('in'); } })"]) {
    same(`try { console.log(${e}); } catch (e) { console.log(e.name, e.message); }`);
  }
  same('function f() {}\nconst a = [f, 2]; a.push(a); console.log(a.toLocaleString(), Object.prototype.toLocaleString.call(1), (5).toLocaleString());');
  same("const n = { toLocaleString(l) { return 'L' + l; } };\nconsole.log([n, n].toLocaleString('ja'), [1n].toLocaleString());");
});

compareTest('計算したプロパティ名の中の関数・クラス（P5-015）：名前（ToPropertyKey）は関数・クラスのソース。自分の toString・Symbol.toPrimitive はそれを呼ぶ', (same) => {
  const defs = "function f(a) { return a; }\nconst g = () => 1;\nclass K { m() {} }\nconst t = { toString() { console.log('ts'); return 'T'; } };\n" +
    "const p = { [Symbol.toPrimitive](h) { console.log('tp', h); return 'P'; } };\nconst h = function () {}; h.toString = () => 'H';\n";
  for (const body of ['const o = {}; o[f] = 1; o[g] = 2; o[K] = 3; o[t] = 4; o[p] = 5; o[h] = 6; console.log(Object.keys(o), o[f], o[g], o[K], o[t], o[p], o[h]);',
    'const o = { [g]: 1, [f]() {}, get [K]() { return 2; }, [t]: 3, [[f, g]]: 4 }; console.log(JSON.stringify(Object.keys(o)), o[K]);',
    'class C { [f]() {} static [g] = 1; [K] = 2; get [t]() { return 3; } }\nconsole.log(Object.getOwnPropertyNames(C.prototype), Object.keys(C), Object.keys(new C()));',
    'const r = {}; r[[f]] = 1; r[[g, K]] = 2; console.log(JSON.stringify(Object.keys(r)), r[[f]]);',
    'const o = {}; o[f] = 1; console.log(f in o, g in o, t in { T: 1 }, [f] in o); console.log(delete o[f], f in o, Object.keys(o).length);',
    'const o = {}; o[f] = 1; o[g] = 2; const { [f]: x, [g]: y, [t]: z = 9 } = o; let w; ({ [K]: w = 7 } = o); console.log(x, y, z, w);',
    'const o = {}; o[f] = 1; o[f]++; o[f] += 2; console.log(o[f], o?.[f], Object.keys(o).length);']) {
    same(defs + body);
  }
  same(`${defs}try { ({})[{ [Symbol.toPrimitive]() { return {}; } }]; } catch (e) { console.log(e.name, e.message); }`);
  same(`${defs}try { console.log({ toString: null, valueOf: null } in {}); } catch (e) { console.log(e.name, e.message); }`);
});

// ─── Phase 3：ジェネレーター（ADR-104） ─────────────────────────────────────

compareTest('ジェネレーターの骨組み（ADR-104 の決定 1〜3）：next・return・throw と、繰り返しの道具から動かす', (same) => {
  const count = 'function* count(n) {\n  for (let i = 1; i <= n; i++) {\n    const got = yield i;\n    if (got) console.log("got", got);\n  }\n  return "end";\n}\n';
  for (const t of [
    'const g = count(2);\nconsole.log(g.next(), g.next("a"), g.next(), g.next());',
    'console.log([...count(3)], Array.from(count(2)), Math.max(...count(4)));',
    'for (const x of count(5)) { if (x === 3) break; console.log(x); }',
    'const [a, , b] = count(5); console.log(a, b);',
    'const h = count(5); h.next();\ntry { h.throw(new Error("boom")); } catch (e) { console.log(e.message); }\nconsole.log(h.next());',
    'const k = count(5); k.next(); console.log(k.return(7), k.next(), k.return(8));',
    'const s = count(1); console.log(s.return(1), s.next());',
    'const s = count(1);\ntry { s.throw(2); } catch (e) { console.log("thrown", e); }\nconsole.log(s.next());',
    'const g = count(1);\nconsole.log(Object.getPrototypeOf(g) === count.prototype, g[Symbol.iterator]() === g, Object.prototype.toString.call(g));',
    'console.log(Object.getOwnPropertyNames(Object.getPrototypeOf(count.prototype)), typeof count.prototype.next);',
    'const d = Object.getOwnPropertyDescriptor(count, "prototype");\nconsole.log(d.writable, d.enumerable, d.configurable, count.hasOwnProperty("caller"));',
    'const P = Object.getPrototypeOf(count.prototype);\nconsole.log(P.constructor.prototype === P, P[Symbol.toStringTag], P.constructor[Symbol.toStringTag]);',
    'try { new count(1); } catch (e) { console.log(e.name, e.message); }',
    'count.prototype = null;\nconsole.log(Object.prototype.toString.call(count(1)), count(2).next());',
    'const n = count(1).next;\nfor (const r of [{}, 1, "a", null, undefined, [], new Map()]) { try { n.call(r); } catch (e) { console.log(e.message); } }',
    'count(1).next();\nconst g = count(3);\ng.next();\nnull.x;',
  ]) same(count + t);
  same('function* fin() {\n  try { yield 1; yield 2; } finally { console.log("cleanup"); }\n}\nconst f = fin(); f.next(); console.log(f.return(9), f.next());\nfor (const x of fin()) { console.log(x); break; }');
  same('function* fin() {\n  try { yield 1; } finally { return "fin"; }\n}\nconst f = fin(); f.next(); console.log(f.return(9));');
  same('function* c() {\n  while (true) { try { yield 1; } catch (e) { console.log("caught", e); } }\n}\nconst g = c(); g.next(); console.log(g.throw("x"), g.throw("y"));');
  same('function* self() { s.next(); yield 1; }\nconst s = self();\ntry { s.next(); } catch (e) { console.log(e.name, e.message); }\nconsole.log(s.next());');
  same('function* self2() {\n  try { s2.next(); } catch (e) { console.log("inner", e.message); }\n  yield 1;\n  yield 2;\n}\nconst s2 = self2();\nconsole.log([...s2]);');
  same('function* bad() { yield 1; throw new TypeError("in gen"); }\nconst g = bad(); g.next();\nconsole.log(1);\ng.next();');
  same('function* d(a = console.log("default")) { console.log("body"); yield a; }\nconst g = d();\nconsole.log("made");\ng.next();');
  same('function* d(a = null.x) { yield a; }\nconsole.log(1);\nd();');
  same('function* t() { yield this; }\nconsole.log(t().next().value === globalThis, t.call(5).next().value);');
  same('"use strict";\nfunction* t() { yield this; yield arguments.length; }\nconst g = t(1, 2); console.log(g.next(), g.next());');
  same('const o = { *m(x) { yield x * 2; } };\nclass K { *n() { yield 1; } static *s() { yield 2; } }\nconsole.log(o.m(4).next(), [...new K().n()], [...K.s()]);');
  same('const e = function* () { yield 1; };\nconst n = function* named() { yield typeof named; };\nconsole.log(e.name, [...e()], [...n()]);');
  same('function* labels() {\n  outer: for (let i = 0; i < 3; i++) {\n    for (let j = 0; j < 3; j++) { yield [i, j]; if (j === 1) continue outer; }\n  }\n}\nconsole.log(JSON.stringify([...labels()]));');
  same('function* inner() { yield 1; yield 2; }\nfunction* outer() { const g = inner(); yield g.next().value * 10; yield g.next().value * 10; }\nconsole.log([...outer()]);');
  same('function* fib() { let [a, b] = [0, 1]; while (true) { yield a; [a, b] = [b, a + b]; } }\nconst out = [];\nfor (const x of fib()) { if (x > 50) break; out.push(x); }\nconsole.log(out.join(" "));');
  same('function* g() { const x = yield; console.log("x", x); }\nconst it = g(); it.next(1); it.next(2); it.next(3);');
});

compareTest('yield*（P3-001。ADR-104 の決定 2）：内側を 1 つずつ進め、next・throw・return を内側へ渡す', (same) => {
  const inner = 'function* inner() {\n  try {\n    const a = yield 1;\n    console.log("inner got", a);\n    yield 2;\n  } finally { console.log("inner finally"); }\n  return "R";\n}\n';
  for (const t of [
    'function* outer() { const r = yield* inner(); console.log("r", r); yield 3; }\nconsole.log([...outer()]);',
    'function* outer() { const r = yield* inner(); console.log("r", r); }\nconst g = outer();\nconsole.log(g.next("x"), g.next("y"), g.next("z"), g.next());',
    'function* outer() { try { yield* inner(); } catch (e) { console.log("outer caught", e); yield 9; } }\nconst g = outer(); g.next();\nconsole.log(g.throw("E"), g.next());',
    'function* outer() { try { yield* inner(); } finally { console.log("outer finally"); } }\nconst g = outer(); g.next();\nconsole.log(g.return(5), g.next());',
    'function* outer() { yield* inner(); }\nfor (const x of outer()) { console.log(x); break; }',
    'function* outer() { yield 0; yield* inner(); yield* inner(); }\nconsole.log(Array.from(outer()));',
  ]) same(inner + t);
  // 配列・文字列・Map・Set・引数・利用者の反復子
  same('function* g(...a) { yield* [1, 2]; yield* "ab"; yield* new Set([3]); yield* new Map([[4, 5]]); yield* a; yield* arguments; }\nconsole.log([...g(6, 7)]);');
  same('function* g() { const r = yield* [1, 2]; console.log("r", r); }\nconst it = g(); console.log(it.next(), it.next(), it.next());');
  // 内側の結果の物を包み直さずに渡す（value を読まない。next は始めに 1 回だけ読む）
  same('const res = { value: 1, done: false, extra: true };\nfunction* g() { yield* { [Symbol.iterator]() { return { next() { return res; } }; } }; }\nconsole.log(g().next() === res, g().next());');
  same('function* g() { yield* { [Symbol.iterator]() { return { get next() { console.log("get next"); return (v) => ({ get done() { console.log("done?", v); return v === 3; }, get value() { console.log("value?"); return 1; } }); } }; } }; }\nconst x = g(); console.log("a"); const r = x.next(1); console.log("b"); r.value; x.next(2); console.log(x.next(3));');
  // 利用者の反復子の throw・return
  const mk = (m) => `function* g() { const r = yield* { [Symbol.iterator]() { return { next(v) { console.log("next", v); return { value: 1 }; }, ${m} }; } }; console.log("r", r); return "end"; }\nconst x = g(); x.next("ignored");\n`;
  for (const t of [
    mk('throw(v) { return { done: true, value: "T" + v }; }') + 'console.log(x.throw(3));',
    mk('throw(v) { return { done: false, value: "T" + v }; }') + 'console.log(x.throw(3), x.next(4));',
    mk('return(v) { return { done: true, value: "R" + v }; }') + 'console.log(x.return(3), x.next());',
    mk('return(v) { return { done: false, value: "R" + v }; }') + 'console.log(x.return(3), x.next(4));',
    mk('return: null') + 'console.log(x.return(3));',
    mk('return: undefined, throw: null') + 'try { x.throw(3); } catch (e) { console.log(e.name, e.message); }\nconsole.log(x.next());',
    mk('return() { console.log("closed"); return {}; }') + 'x.throw(3);',
    mk('return() { return 5; }') + 'x.throw(3);',
    mk('return() { throw "rt"; }') + 'try { x.throw(3); } catch (e) { console.log("caught", e); }',
    mk('return() { return 5; }') + 'x.return(3);',
    mk('throw() { return 5; }') + 'x.throw(3);',
    mk('return: 5') + 'x.throw(3);',
    mk('throw: 5') + 'x.throw(3);',
    mk('return: "s"') + 'x.return(3);',
  ]) same(t);
  // 繰り返せない値・形の違う反復子（本物と同じ文面）
  for (const v of ['5', 'x', 'null', 'true', '{}', 'f()', 'Symbol("s")', 'f', '1n', 'o.k', 'o?.k', 'undefined', '3.5', '-5', '(1 + 2)', '(-x)', '"a" * 2', '!0', '(0, x)', 'this',
    'new C()', 'y = 3', 'x ? 1 : 2', 'x || 2', 'x && 0', 'delete o.k', 'z++', 'x === 1', 'o["k"]', '(() => 1)', 'void 0', 'yield 1', 'class {}']) {
    same(`var y; let z = 1; const x = 5; const o = { k: 2 }; function f() { return 5; } function C() {}\nfunction* g() {\n  yield* ${v};\n}\nconst it = g(); it.next(); it.next();`);
  }
  const it = (body) => `function* g() {\n  yield* { [Symbol.iterator]() { ${body} } };\n}\ng().next();`;
  for (const b of ['return 3;', 'return undefined;', 'return {};', 'return { next: 5 };', 'return { next: "s" };', 'return { next: null };', 'return { next() { return 1; } };',
    'return { next() { return "s"; } };', 'return { next() { return undefined; } };', 'return { next() { return Symbol("q"); } };', 'throw new RangeError("in iter");']) same(it(b));
  same('function* g() { yield* { [Symbol.iterator]: 5 }; }\ng().next();');
  same('function* g() { yield* { get [Symbol.iterator]() { throw "gi"; } }; }\ntry { g().next(); } catch (e) { console.log(e); }');
  same('function* g() { yield* { [Symbol.iterator]() { return { next() { throw new Error("from next"); } }; } }; }\ntry { g().next(); } catch (e) { console.log(e.message); }');
  // 繰り返しの深い入れ子・再帰（木をたどる）
  same('function* walk(t) { if (!t) return; yield* walk(t.l); yield t.v; yield* walk(t.r); }\nconst tree = { v: 2, l: { v: 1 }, r: { v: 4, l: { v: 3 } } };\nconsole.log([...walk(tree)]);');
  same('function* a() { const x = yield* b(); return x * 2; }\nfunction* b() { const y = yield* c(); return y + 1; }\nfunction* c() { yield "c"; return 10; }\nconst g = a(); console.log(g.next(), g.next());');
  // 内側が動いている間に外側の next()
  same('function* inner() { o.next(); yield 1; }\nfunction* outer() { yield* inner(); }\nconst o = outer();\ntry { o.next(); } catch (e) { console.log(e.name, e.message); }\nconsole.log(o.next());');
  same('const o = { *m() { yield* [1, 2]; } };\nclass K { *[Symbol.iterator]() { yield* o.m(); yield 3; } }\nconsole.log([...new K()]);');
});

compareTest('P3-002（ADR-104 の決定 3 の残り）：finally の中の yield・throw() を受けて続ける・終わった後の throw()・for…of を抜けたときの return()・投げ入れた例外の行', (same) => {
  // finally の中の yield（return() の後も、finally の yield で止まる。finally の return は return() の値を変える）
  same('function* g() { try { yield 1; } finally { yield 2; console.log("after"); } }\nconst it = g(); it.next();\nconsole.log(it.return(9), it.next(), it.next());');
  same('function* g() { try { yield 1; } finally { yield 2; } }\nconsole.log([...g()]);');
  same('function* g() { try { yield 1; } finally { yield 2; } }\nconst it = g(); it.next();\nconsole.log(it.return(9));\ntry { it.throw("t"); } catch (e) { console.log("c", e); }\nconsole.log(it.next());');
  same('function* g() { try { yield 1; } finally { console.log("f"); return 5; } }\nconst it = g(); it.next();\nconsole.log(it.throw("x"), it.next());');
  same('function* g() { try { yield 1; } finally { try { yield 2; } finally { console.log("inner f"); } } }\nconst it = g(); it.next(); console.log(it.return(1), it.return(2), it.next());');
  same('function* g() { try { try { yield 1; } finally { console.log("f1"); yield 2; } } finally { console.log("f2"); } }\nconst it = g(); it.next(); console.log(it.return(1), it.next(), it.next());');
  // throw() を catch で受けて続ける
  same('function* g() { let i = 0; while (i < 3) { try { yield i++; } catch (e) { console.log("caught", e); } } return "done"; }\nconst it = g(); console.log(it.next(), it.throw("a"), it.next(), it.throw("b"), it.next());');
  same('function* g() { try { yield 1; } catch (e) { console.log("c", e); } yield 2; }\nconst it = g(); it.next(); console.log(it.throw(new Error("E").message), it.next());');
  same('function* g() { try { yield 1; } catch (e) { throw new RangeError("re-" + e); } }\nconst it = g(); it.next();\nit.throw("x");');
  // 始まる前・終わった後の throw()（捕まえなかった例外の行は、始まる前はジェネレーター関数、終わった後は throw() を呼んだ所）
  same('function* g() { yield 1; }\nconst it = g(); [...it];\ntry { it.throw(new TypeError("late")); } catch (e) { console.log(e.name, e.message); }\nconsole.log(it.return(4), it.next());');
  same('function* g() { yield 1; }\nconst it = g(); it.next(); it.next();\nit.throw(new Error("late"));');
  same('function* g() {\n  yield 1;\n}\nconst it = g();\nit.throw(new Error("early"));');
  same('function* g() {\n  yield 1;\n}\nconst it = g();\nit.throw(5);');
  const early = 'const e = new Error("made early");\n';
  for (const t of [
    'function* g() {\n  yield 1;\n}\nconst it = g(); it.next();\nit.throw(e);',
    'function* g() {\n  yield 1;\n}\nconst it = g(); it.next(); it.next();\nit.throw(e);',
    'function* g() {\n  yield 1;\n}\nconst it = g();\nconsole.log(1);\nit.throw(e);',
    'const o = {\n  *m() { yield 1; }\n};\nconst it = o.m();\nit.throw(e);',
    'function* g() {\n  yield* [1, 2];\n}\nconst it = g(); it.next();\nit.throw(e);',
    'function* g() {\n  yield* h();\n}\nfunction* h() {\n  yield 1;\n}\nconst it = g(); it.next();\nit.throw(e);',
    'function* g() {\n  const x = 1;\n  yield x;\n}\nconst it = g(); it.next();\nconst r = [it].map(\n  (q) => q.throw(e));',
    'function* g() {\n  try {\n    yield 1;\n  } finally {\n    console.log("f");\n  }\n}\nconst it = g(); it.next();\nit.throw(e);',
    'function* g() {\n  try { yield 1; } catch {}\n}\nconst it = g(); it.next();\nit.throw(e);\nit.throw(e);',
  ]) same(early + t);
  // for…of を break・return・continue・例外で抜けたときの return()（例外で抜けたときは、return() の例外より元の例外）
  const fin = 'function* g() { try { yield 1; yield 2; } finally { console.log("closed"); } }\n';
  for (const t of [
    'function f() { for (const x of g()) { return x; } }\nconsole.log(f());',
    'try { for (const x of g()) { throw new Error("out"); } } catch (e) { console.log(e.message); }',
    'outer: for (const a of [1, 2]) { for (const x of g()) { continue outer; } }\nconsole.log("end");',
    'for (const x of g()) { throw new Error("uncaught"); }',
    'const [a] = g(); console.log(a);',
    'const it = g();\nfor (const x of it) break;\nconsole.log(it.next());',
  ]) same(fin + t);
  same('function* g() { try { yield 1; } finally { throw new Error("from finally"); } }\ntry { for (const x of g()) break; } catch (e) { console.log(e.message); }');
  same('function* g() { try { yield 1; } finally { throw new Error("from finally"); } }\ntry { for (const x of g()) throw new Error("body"); } catch (e) { console.log(e.message); }');
  same('function* g() { try { yield 1; yield 2; } finally { console.log("closed"); yield 99; } }\nfor (const x of g()) { console.log(x); break; }\nconsole.log("after");');
  same('function* inner() { try { yield 1; } finally { console.log("inner closed"); } }\nfunction* outer() { for (const x of inner()) { yield x; } }\nconst o = outer(); o.next();\nconsole.log(o.return(3));');
  // 利用者の反復子の return()：関数でない・結果がオブジェクトでないと TypeError。例外で抜けたときは見ない
  const it = (r) => `const o = { [Symbol.iterator]() { return { next() { return { value: 1 }; }, ${r} }; } };\n`;
  for (const t of [
    it('return() { return 5; }') + 'for (const x of o) break;',
    it('return() { return 5; }') + 'try { for (const x of o) throw "body"; } catch (e) { console.log(e); }',
    it('return: 5') + 'for (const x of o) break;',
    it('return: "s"') + 'for (const x of o) break;',
    it('return: {}') + 'for (const x of o) break;',
    it('return: 5') + 'try { for (const x of o) throw "body"; } catch (e) { console.log(e); }',
    it('get return() { throw "getter"; }') + 'try { for (const x of o) throw "body"; } catch (e) { console.log(e); }',
    it('get return() { throw "getter"; }') + 'try { for (const x of o) break; } catch (e) { console.log(e); }',
    it('return() { throw "rt"; }') + 'try { for (const x of o) break; } catch (e) { console.log(e); }',
    it('return() { return 5; }') + 'const [a] = o; console.log(a);',
    it('return() { return 5; }') + 'try { const [a = (() => { throw "d"; })()] = o; } catch (e) { console.log(e.message); }',
    it('return() { return 5; }') + 'try { const [{ x }] = [null][Symbol.iterator] ? o : 0; } catch (e) { console.log(e.name); }',
    it('return() { console.log("ret"); return {}; }') + 'try { const [{ x } = null] = o; } catch (e) { console.log(e.name); }\nconst [p] = o; console.log(p);',
    it('return: null') + 'for (const x of o) break; console.log("ok");',
    it('return() { return "s"; }') + 'function f() { for (const x of o) return 1; }\nf();',
    it('return() { return 5; }') + 'function* h() { for (const x of o) yield x; }\nconst q = h(); q.next();\nq.return(1);',
  ]) same(t);
  // incompatible receiver の受け手（関数はソース。長いと途中を省く。Error・Date などは V8 と同じ書き方）
  same('const n = (function* () {})().next;\nfunction foo(a) { return a + 1; }\ntry { n.call(foo); } catch (e) { console.log(e.message); }\nn.call(function (x) {\n  return x;\n});');
  const long = 'function longName(a) {\n' + Array.from({ length: 12 }, (_, i) => `  const v${i} = a + ${i} * 1000;\n`).join('') + '  return a;\n}\n';
  same(long + 'const n = (function* () {})().next;\ntry { n.call(longName); } catch (e) { console.log(e.message); }');
  same('const n = (function* () {})().return;\ntry { n.call(() => 1); } catch (e) { console.log(e.message); }\ntry { n.call(class A {}); } catch (e) { console.log(e.message); }\ntry { n.call(Math.max); } catch (e) { console.log(e.message); }');
  same('const n = (function* () {})().throw;\nfor (const r of [Symbol("s"), 1n, Object.create(null), new (class Foo {})(), function* q() {}, new Error("e"), new Date(0), /re/g, { [Symbol.toStringTag]: "T" },\n  Object.create(Array.prototype), new Map(), (function () { return arguments; })(), Math, JSON, globalThis, new Number(1), new String("s"),\n  Object.create(null, { constructor: { value: { name: "X" } } }), Object.assign(new Error("m"), { name: "" }), Object.assign(new Error(""), { name: "N" }), { toString: Error.prototype.toString, message: "tm" },\n  Object.create({ constructor: function () {} }), Object.create({ get toString() { return 1; } }), Object.create({ get constructor() { return Map; } }),\n  Object.assign(new Error("m"), { name: 5 }), Object.assign(Object.create(Error.prototype), { message: "nm" }), Object.create(Error.prototype)]) {\n  try { n.call(r); } catch (e) { console.log(e.message); }\n}');
  same('const n = (function* () {})().next;\nclass Q { constructor() { this.a = 1; } method() { return 2; } }\nfor (const f of [Q, n, Symbol.prototype.toString, function () {}.bind()]) { try { n.call(f); } catch (e) { console.log(e.message); } }\nconsole.log(String(n), `${n}`, n.toString());');
  // Reflect.construct・extends に new で呼べない利用者の関数（本物と同じく、関数のソースで書く）
  same('function* g() {}\ntry { Reflect.construct(g, []); } catch (e) { console.log(e.name, e.message); }\nfunction F() {}\ntry { Reflect.construct(F, [], g); } catch (e) { console.log(e.name, e.message); }\nReflect.construct(g, []);');
  same('const o = { *m() {}, n() {}, get g() { return 1; } };\nconst a = (x) => x;\nfor (const f of [o.m, o.n, Object.getOwnPropertyDescriptor(o, "g").get, a]) { try { Reflect.construct(f, []); } catch (e) { console.log(e.message); } }\ntry { new o.m(); } catch (e) { console.log(e.name, e.message); }');
  same(long.replace('function longName', 'function* longName') + 'try { Reflect.construct(longName, []); } catch (e) { console.log(e.message); }\ntry { class A extends longName {} } catch (e) { console.log(e.message); }');
  same('function* g() {}\ntry { class A extends g {} } catch (e) { console.log(e.message); }\ntry { class B extends (() => 1) {} } catch (e) { console.log(e.message); }\ntry { Reflect.construct(g.bind(null), []); } catch (e) { console.log(e.message); }\nconsole.log(Reflect.construct(function F() { this.x = 1; }, []).x);\nclass K {}\nconsole.log(Reflect.construct(Object, [], K) instanceof K, Reflect.construct(K, [], function () {}) instanceof K);');
  // ジェネレーターのメソッド（計算したキー・static・private・super）
  same('const k = "dyn";\nconst o = { *[k + 1](a) { yield a; }, *[Symbol.iterator]() { yield 7; } };\nconsole.log([...o.dyn1(3)], [...o], o.dyn1.name);');
  same('class A { static *[`s${1}`]() { yield "s"; } *#p() { yield "p"; } run() { return [...this.#p()]; } static *gen() { yield* A.s1(); } }\nconsole.log([...A.s1()], new A().run(), [...A.gen()]);');
  same('class B { *m() { yield super.toString === Object.prototype.toString; } }\nconsole.log([...new B().m()]);');
  same('const o = { *m() { yield 1; } };\nconsole.log(o.m.name, o.m.length, typeof o.m.prototype, Object.getPrototypeOf(o.m()) === o.m.prototype, o.m.hasOwnProperty("caller"));');
  same('class C { *m() {} }\ntry { new (new C().m)(); } catch (e) { console.log(e.name, e.message); }');
});

compareTest('ジェネレーターの表示（P3-003。ADR-104 の決定 7）：console.log・%o・console.dir・継ぎ先の %GeneratorFunction.prototype%', (same) => {
  same('function* g(a) { yield a; }\nconst it = g(1);\nconsole.log(it, g, [g, it], { g, it });\nconsole.log("%o", it);\nconsole.log("%o", g);\nconsole.log("%o", [g]);\nconsole.dir(it);\nconsole.dir(g);\nconsole.dir(it, { showHidden: true });\nconsole.dir(g, { depth: 0, showHidden: true });\nconsole.log({ a: { b: { c: { it, g } } } }, [[[[it]]]]);\nit.x = 1;\ng.y = 2;\nconsole.log(it, g);');
  same('const anon = function* () {};\nconsole.log(anon, function* () {});\nclass A { *m() {} static *s() {} }\nconsole.log(new A().m, A.s);\nconst o = { *k() {} };\nconsole.log(o.k, o.k());\nconst ga = function* () {};\nga.prototype = null;\nconsole.log(ga());');
  same('function* g() {}\nconst GP = Object.getPrototypeOf(g);\nconsole.log(GP === Object.getPrototypeOf(function* () {}), GP, Object.getOwnPropertyNames(GP));\nconsole.log(Object.prototype.toString.call(g), Object.prototype.toString.call(g()), String(GP[Symbol.toStringTag]));\nconsole.log(g.prototype, Object.getPrototypeOf(g()) === g.prototype, GP.prototype === Object.getPrototypeOf(g.prototype), Object.getPrototypeOf(g()).constructor);\nconst GF = GP.constructor;\nconsole.log(GF, GF.name, GF.length, String(GF), Object.getPrototypeOf(GF) === Object.getPrototypeOf(Object), GF.prototype === GP, g instanceof GF, g() instanceof g);\nconsole.log(Object.getOwnPropertyDescriptor(GF, "prototype"));');
  // toStringTag を持つ物・showHidden のプロトタイプの名前（ジェネレーターに限らない。Node の書き方）
  same('class C { get x() { return 1; } m() {} }\nC.prototype.y = 5;\nconsole.log("%o", new C());\nconsole.dir(new C(), { showHidden: true });\nconst tg = { [Symbol.toStringTag]: "T" };\nconsole.log(tg, Object.create(tg), [tg]);\nclass Q { get [Symbol.toStringTag]() { return "QQ"; } }\nconsole.log(new Q(), [new Q()]);\nconsole.log("%o", new Q());\nconst nm = Object.create(null);\nObject.defineProperty(nm, Symbol.toStringTag, { value: "N" });\nconsole.log(nm, { a: { b: { c: nm } } });\nconsole.log("%o", nm);');
});

test('GeneratorFunction（文字列からジェネレーター関数を作る）は、Function と同じく、まだ対応しない（呼んだ行）', () => {
  for (const src of ['function* g() {}\nconst GF = Object.getPrototypeOf(g).constructor;\ntry { GF("yield 1"); } catch (e) { console.log("caught"); }',
    'function* g() {}\nnew (Object.getPrototypeOf(g).constructor)("yield 1");']) {
    const r = runNext(src);
    assert.deepEqual(r.logs, []);
    assert.deepEqual(r.error, { name: 'UnsupportedError', message: 'GeneratorFunction is not supported yet', line: src.split('\n').length });
  }
  assert.throws(() => new JSDebugger('function* g() {}\nObject.getPrototypeOf(g).constructor();'),
    (e) => e.cause instanceof JSUnsupportedError && /GeneratorFunction（文字列からジェネレーター関数を作る） はまだ対応していません/.test(e.cause.message));
});

/** トレースの流れの欄を短く書く（id:状態、つながっている流れ） */
const flowSummary = (ev) => ev.flows && ev.flows.map(f => `${f.id}:${f.name}:${f.state}${f.joinedTo ? `^${f.joinedTo}@${f.base}` : ''}${f.vars ? '+vars' : ''}`).join(' ');

test('ジェネレーターを実行の流れとして記録する（ADR-104 の決定 4・5）', () => {
  // ジェネレーターを使わないプログラムは、流れの欄を書かない
  assert.ok(new JSDebugger('let a = 1;\nfunction f() { return a; }\nf();\n').trace.every(e => !('flows' in e) && !('flow' in e)));
  const src = 'function* count(n) {\n  for (let i = 1; i <= n; i++) {\n    yield i;\n  }\n}\nfunction call() { return g.next(); }\nconst g = count(2);\ncall();\ncall();\ncall();\n';
  const t = new JSDebugger(src).trace;
  // 作る前は書かない。作ったら main（流れ 1）と gen（流れ 2）
  const first = t.findIndex(e => e.flows);
  assert.ok(first > 0 && t.slice(0, first).every(e => !e.flows));
  assert.equal(flowSummary(t[first]), '1:main:running 2:gen: count(2):suspended');
  // ジェネレーターの中：流れ 2、next() を呼んだ関数（深さ 1）の上に積む（深さ 2）。コールスタックは call の上に count
  const inside = t.filter(e => e.flow === 2);
  assert.ok(inside.length > 0);
  assert.ok(inside.every(e => e.callDepth === 2 && e.callStack.map(f => f.name).join('>') === 'call>count'));
  assert.ok(inside.every(e => flowSummary(e) === '1:main:running 2:gen: count(2):running^1@1'));
  // yield で止まっている間は、止まった時の変数（i）を持つ。終わったら done で、変数を持たない
  const paused = t.find(e => e.flow === 1 && flowSummary(e)?.includes('suspended+vars'));
  assert.equal(paused.flows[1].vars[0].i, 1);
  assert.equal(paused.flows[1].loc.line, 3);
  assert.equal(flowSummary(t.at(-1)), '1:main:running 2:gen: count(2):done');
  // 名前：引数は inspect の書き方、名前のない関数は (anonymous)
  const t2 = new JSDebugger('const gs = [function* () {}][0];\nfunction* h(a, b) {}\nh("x", [1, 2]);\ngs();\n').trace;
  assert.deepEqual(t2.at(-1).flows.map(f => f.name), ['main', "gen: h('x', [ 1, 2 ])", 'gen: (anonymous)()']);
  // ジェネレーターの中で別のジェネレーターを進める：内側は外側の流れにつながる
  const t3 = new JSDebugger('function* inner() { yield 1; }\nfunction* outer() { const i = inner(); yield i.next().value; }\nconst o = outer();\no.next();\n').trace;
  const deep = t3.find(e => e.flow === 3);
  assert.equal(flowSummary(deep), '1:main:running 2:gen: outer():running^1@0 3:gen: inner():running^2@1');
  assert.equal(deep.callDepth, 2);
  assert.deepEqual(deep.callStack.map(f => f.name), ['outer', 'inner']);
  // yield*：内側のジェネレーターは別の流れで、外側の流れの上につながる（P3-001。田中さんの決定 2）
  const t4 = new JSDebugger('function* inner() {\n  yield 1;\n  return 2;\n}\nfunction* outer() {\n  const r = yield* inner();\n  yield r;\n}\nconst o = outer();\no.next();\no.next();\no.next();\n').trace;
  const inInner = t4.filter(e => e.flow === 3);
  assert.ok(inInner.length > 0);
  assert.ok(inInner.every(e => /^1:main:running 2:gen: outer\(\):running\^1@0 3:gen: inner\(\):running\^2@1$/.test(flowSummary(e))), flowSummary(inInner[0]));
  assert.ok(inInner.every(e => e.callDepth === 2 && e.callStack.map(f => f.name).join('>') === 'outer>inner'));
  // 内側の yield で止まっている間は、内側も外側も止まっている（内側は 2 行目で止まる。外側の止まった行は引継ぎの残りを見る）
  const pausedBoth = t4.find(e => e.flow === 1 && e.flows[2]?.state === 'suspended' && e.flows[1].state === 'suspended');
  assert.equal(pausedBoth.flows[2].loc.line, 2);
  assert.ok(pausedBoth.flows[2].vars && pausedBoth.flows[1].vars);
  // 内側が終わると done、外側は 7 行目の yield で止まる
  const after = t4.find(e => e.flow === 1 && e.flows[2]?.state === 'done' && e.flows[1].state === 'suspended');
  assert.equal(after.flows[1].loc.line, 7);
});

test('yield* で内側に任せて止まった外側の流れの止まった行は、yield* の行（本物のデバッガーと同じ。ADR-106 の決定 11）', () => {
  const src = 'function* inner() {\n  yield 1;\n  yield 2;\n}\nfunction* outer() {\n  yield 0;\n  yield* inner();\n  yield 3;\n}\nconst g = outer();\ng.next();\ng.next();\ng.next();\ng.next();\n';
  const t = new JSDebugger(src).trace;
  // main に戻った所（g.next() の exit）ごとの、outer と inner の止まった行
  const lines = [11, 12, 13, 14].map((line) => {
    const ev = t.find(e => e.phase === 'exit' && e.nodeType === 'ExpressionStatement' && e.loc.line === line);
    const at = (name) => { const f = ev.flows.find(x => x.name === name); return f ? `${f.state}@${f.loc?.line}` : '-'; };
    return `${at('gen: outer()')} ${at('gen: inner()')}`;
  });
  assert.deepEqual(lines, ['suspended@6 -', 'suspended@7 suspended@2', 'suspended@7 suspended@3', 'suspended@8 done@1']);
  // 行を読ませた後、最後のイベントの行は元のまま
  const innerYield = t.find(e => e.phase === 'exit' && e.nodeType === 'YieldExpression' && e.loc.line === 2 && e.flow === 3);
  assert.ok(innerYield);
});

test('「人」の単位の停止点（ADR-104 の決定 6。P3-005）：humanStep がジェネレーターの中の文と yield で止まる', () => {
  // 止まる所を「行:流れ:phase:ノード型」で並べる（流れのないイベントは 1）
  const stops = (src) => {
    const d = new JSDebugger(src);
    const r = [];
    while (!d.humanStep().done) {
      const e = d.getCurrentEvent();
      r.push(`${e.loc.line}:${e.flow ?? 1}:${e.phase}:${e.nodeType}`);
    }
    // 戻るときも同じ所に止まる
    const back = [];
    for (;;) {
      d.humanStepBack();
      if (!d._getHumanIndices().has(d.cursor)) break;
      const e = d.getCurrentEvent();
      back.unshift(`${e.loc.line}:${e.flow ?? 1}:${e.phase}:${e.nodeType}`);
    }
    assert.deepEqual(back, r);
    return r;
  };
  const src = 'function* count(n) {\n  let i = 0;\n  while (i < n) {\n    yield i;\n    i++;\n  }\n}\nconst g = count(2);\n'
    + 'let a = g.next().value;\nlet b = g.next().value;\nfor (const v of count(2)) {\n  console.log(v);\n}\n';
  assert.deepEqual(stops(src), [
    '8:1:exit:VariableDeclaration',
    // 1 回目の next()：呼び出し・本体の最初の文・while の条件（まだ終わらない while でも止まる）・yield で止まる直前・呼び出しの終わり
    '9:1:enter:CallExpression', '2:2:enter:VariableDeclaration', '2:2:exit:VariableDeclaration', '3:2:exit:BinaryExpression',
    '4:2:exit:Identifier', '9:1:exit:CallExpression', '9:1:exit:VariableDeclaration',
    // 2 回目の next()：yield の式文が終わる・続きの文・条件・yield の式文の始め（終わらない式文の enter。同じ行なので直前には足さない）
    '10:1:enter:CallExpression', '4:2:exit:ExpressionStatement', '5:2:enter:ExpressionStatement', '5:2:exit:UpdateExpression',
    '3:2:exit:BinaryExpression', '4:2:enter:ExpressionStatement', '10:1:exit:CallExpression', '10:1:exit:VariableDeclaration',
    // for…of：ジェネレーターの中と、main の本体（console.log(v) の文に 1 回だけ。ほかの流れの while の条件と取り違えない）
    '2:3:exit:VariableDeclaration', '3:3:exit:BinaryExpression', '4:3:exit:Identifier', '12:1:exit:ExpressionStatement',
    '4:3:exit:ExpressionStatement', '5:3:exit:UpdateExpression', '3:3:exit:BinaryExpression', '4:3:exit:Identifier', '12:1:exit:ExpressionStatement',
    '4:3:exit:ExpressionStatement', '5:3:exit:UpdateExpression',
    // 終わるとき（条件が false）。終わって main に戻る直前（本体のブロックの exit）には足さない
    '3:3:exit:BinaryExpression',
  ]);
  // yield*：内側の yield でも止まる
  assert.deepEqual(stops('function* inner() {\n  yield 1;\n}\nfunction* outer() {\n  yield* inner();\n  yield 2;\n}\nconst r = [];\nfor (const x of outer()) {\n  r.push(x);\n}\n'), [
    '8:1:exit:VariableDeclaration', '2:3:exit:Literal', '10:1:exit:ExpressionStatement', '2:3:exit:ExpressionStatement',
    '5:2:exit:ExpressionStatement', '6:2:exit:Literal', '10:1:exit:ExpressionStatement', '6:2:exit:ExpressionStatement',
  ]);
  // 流れのないプログラムは、共通コアの計算のまま
  const plain = new JSDebugger('let s = 0;\nfor (let i = 0; i < 2; i++) {\n  s += i;\n}\nwhile (s > 0) s--;\n');
  const core = Object.getPrototypeOf(JSDebugger.prototype)._getHumanIndices.call({ trace: plain.trace, nodeCategories: JSDebugger.nodeCategories, _humanIndices: null });
  assert.deepEqual([...plain._getHumanIndices()].sort((x, y) => x - y), [...core].sort((x, y) => x - y));
  assert.equal(plain._getHumanIndices(), plain._getHumanIndices());   // 1 回だけ計算する
});

test('「人」の単位の停止点（ADR-105 の決定 9。P4-006）：humanStep が async 関数の中の文と await で止まる', () => {
  const stops = (src) => {
    const d = new JSDebugger(src);
    const r = [];
    while (!d.humanStep().done) {
      const e = d.getCurrentEvent();
      r.push(`${e.loc.line}:${e.flow ?? 1}:${e.phase}:${e.nodeType}`);
    }
    const back = [];
    for (;;) {
      d.humanStepBack();
      if (!d._getHumanIndices().has(d.cursor)) break;
      const e = d.getCurrentEvent();
      back.unshift(`${e.loc.line}:${e.flow ?? 1}:${e.phase}:${e.nodeType}`);
    }
    assert.deepEqual(back, r);
    return r;
  };
  const src = 'async function f(n) {\n  let s = 0;\n  for (let i = 0; i < n; i++) {\n    await null;\n    s += i;\n  }\n  return s;\n}\n'
    + 'async function main() {\n  const r = await f(2);\n  console.log(r);\n}\nmain();\nconsole.log("sync");\n';
  assert.deepEqual(stops(src), [
    // main() の呼び出し・main の最初の文・f(2) の呼び出し・f の文と for の条件
    '13:1:enter:CallExpression', '10:2:enter:VariableDeclaration', '10:2:enter:CallExpression',
    '2:3:enter:VariableDeclaration', '2:3:exit:VariableDeclaration', '3:3:exit:VariableDeclaration', '3:3:exit:BinaryExpression',
    // f が await で止まる直前（await のオペランド）・main が await で止まる直前（f(2) の値が出た所）・main に戻って同期の残り
    '4:3:exit:Literal', '10:2:exit:CallExpression', '13:1:exit:CallExpression', '13:1:exit:ExpressionStatement', '14:1:exit:ExpressionStatement',
    // ジョブで f の続き。2 回目の for の条件と await（ほかの流れに切り替わらずに続きが動くときも、await で止まる直前に止まる）
    '4:3:exit:ExpressionStatement', '5:3:exit:AssignmentExpression', '3:3:exit:UpdateExpression', '3:3:exit:BinaryExpression',
    '4:3:exit:Literal', '4:3:exit:ExpressionStatement', '5:3:exit:AssignmentExpression', '3:3:exit:UpdateExpression', '3:3:exit:BinaryExpression',
    '7:3:exit:ReturnStatement',
    // main の続き
    '10:2:exit:VariableDeclaration', '11:2:exit:ExpressionStatement',
  ]);
  // await の式文：式文の enter（同じ行）の後なので、直前には足さない。オペランドに例外が出たら止まる所を足さない
  assert.deepEqual(stops('async function h(x) {\n  await x;\n  return 1;\n}\nh(2);\n'), [
    '5:1:enter:CallExpression', '2:2:enter:ExpressionStatement', '5:1:exit:CallExpression', '5:1:exit:ExpressionStatement',
    '2:2:exit:ExpressionStatement', '3:2:exit:ReturnStatement',
  ]);
  assert.deepEqual(stops('async function h() {\n  let a = 1;\n  await a.b.c;\n}\nh().catch(e => 0);\n'), [
    '5:1:enter:CallExpression', '2:2:enter:VariableDeclaration', '2:2:exit:VariableDeclaration', '3:2:enter:ExpressionStatement',
    '5:1:exit:CallExpression', '5:1:exit:ExpressionStatement',
    '5:1:enter:Literal',   // ジョブから呼んだ catch の式本体（P5-003。中にイベントがないので始まりだけ）
  ]);
});

test('「人」の単位の停止点の残り（P5-003）：ジョブから呼んだ式本体のコールバックの中・g(await x) の g の本体で止まる', () => {
  const stops = (src) => {
    const d = new JSDebugger(src);
    const r = [];
    while (!d.humanStep().done) {
      const e = d.getCurrentEvent();
      r.push(`${e.loc.line}:${e.flow ?? 1}:${e.phase}:${e.nodeType}`);
    }
    return r;
  };
  // 流れのないプログラム：then・setTimeout の式本体の始まりと終わり（戻る所）。ブロックの本体は、中の文で止まる（前と同じ）
  assert.deepEqual(stops('const p = Promise.resolve(1);\np.then(v => console.log(v));\nsetTimeout(() => {\n  console.log(2);\n});\n'), [
    '1:1:exit:VariableDeclaration', '2:1:exit:ExpressionStatement', '3:1:exit:ExpressionStatement',
    '2:1:enter:CallExpression', '2:1:exit:CallExpression', '4:1:exit:ExpressionStatement',
  ]);
  // 同期の map の中の式本体と同じ所（式本体の始まり）で止まる
  const sync = stops('[1].map(v =>\n  v * 2);\n');
  assert.ok(sync.includes('2:1:enter:BinaryExpression'));
  assert.ok(stops('Promise.resolve(1).then(v =>\n  v * 2);\n').includes('2:1:enter:BinaryExpression'));
  // 流れのあるプログラム：ジョブの式本体（flow 1）で止まる。async のコールバックの本体は、その流れの文で止まる
  assert.deepEqual(stops('async function f() {\n  await null;\n  return 1;\n}\nf().then(v => console.log(v));\n').slice(-3), [
    '3:2:exit:ReturnStatement', '5:1:enter:CallExpression', '5:1:exit:CallExpression',
  ]);
  // g(await x)：再開した後の callDepth を呼んだ側から数え直すので、g の呼び出しと g の本体の最初の文で止まる。
  // f を入れ子の呼び出し（start）から呼ぶと、再開した側（ジョブ）の callDepth は、止まる前より浅い
  const src = 'function g(x) {\n  const y = x + 1;\n  return y;\n}\nasync function f() {\n  const r = g(await 1);\n  console.log(r);\n}\n'
    + 'function start() {\n  f();\n}\nstart();\n';
  assert.deepEqual(stops(src), [
    '12:1:enter:CallExpression', '10:1:enter:ExpressionStatement', '10:1:enter:CallExpression', '6:2:enter:VariableDeclaration',
    '6:2:enter:CallExpression', '10:1:exit:ExpressionStatement', '12:1:exit:CallExpression',
    // 再開した後：g の本体の最初の文（前は止まらなかった）・g から戻る所・f の続き
    '2:2:enter:VariableDeclaration', '2:2:exit:VariableDeclaration', '3:2:exit:ReturnStatement', '6:2:exit:CallExpression',
    '6:2:exit:VariableDeclaration', '7:2:exit:ExpressionStatement',
  ]);
  // ジェネレーターも同じ：g(yield) を、止まる前と違う深さの next() で再開する
  const gen = 'function g(x) {\n  const y = x;\n  return y;\n}\nfunction* h() {\n  const r = g(yield 1);\n  console.log(r);\n}\n'
    + 'const it = h();\nfunction first() {\n  it.next();\n}\nfirst();\nit.next(5);\n';
  const gs = stops(gen);
  assert.ok(gs.includes('2:2:enter:VariableDeclaration'), gs.join(' '));
});

test('ジェネレーター：記録しないで動かす・記録器が FlowRecorder でないときは評価器の誤り（ADR-104 の決定 4）', () => {
  const src = 'function* g() { yield 1; yield 2; }\nlet s = 0;\nfor (const x of g()) s += x;\ns;';
  assert.equal(new Interpreter(parse(src), src).run(), 3);
  assert.throws(() => new Interpreter(parse(src), src, { recorder: new Recorder(0) }).run(), /評価器の誤り：ジェネレーターを記録するには FlowRecorder が要る/);
});

compareTest('async／await と Promise の骨組み（ADR-105 の決定 1・2・4・7）：本物と同じ順・例外・捕まえなかった拒否', (same) => {
  for (const t of [
    // 順：同期の部分 → マイクロタスク。await は 1 回分、thenable と Promise で解決した Promise は遅れる
    'queueMicrotask(() => console.log("micro"));\nPromise.resolve().then(() => console.log("then1")).then(() => console.log("then2"));\n'
      + '(async () => { console.log("a0"); await Promise.resolve(); console.log("a1"); await 1; console.log("a2"); })();\n'
      + 'const thenable = { then(r) { console.log("thenable.then"); r(1); } };\n(async () => { await thenable; console.log("after thenable"); })();\n'
      + 'Promise.resolve(Promise.resolve(1)).then(() => console.log("wrapped"));\nnew Promise(r => r(Promise.resolve(2))).then(() => console.log("resolve-with-promise"));\nconsole.log("sync end");',
    'async function load() {\n  console.log("start");\n  await null;\n  console.log("after await");\n}\nload();\nPromise.resolve().then(() => console.log("then"));\nconsole.log("end");',
    'async function f() { return 1; }\nasync function g() { const v = await f(); return v + 1; }\ng().then(console.log);',
    'async function f() {\n  try {\n    await Promise.reject(new Error("no"));\n  } catch (e) {\n    console.log("caught", e.message);\n  }\n  return 5;\n}\nf().then(v => console.log("v", v));',
    'Promise.resolve(1).then(v => { throw new RangeError("r" + v); }).catch(e => console.log(e.name, e.message));',
    'const p = Promise.reject(1);\np.catch(e => console.log("caught", e));',
    'const p = Promise.resolve().then(() => p);\np.catch(e => console.log(e.message));',
    'const f = async (x) => x * 2;\nf(3).then(v => console.log(v));',
    'class A { async m() { await null; return "m"; } }\nnew A().m().then(console.log);\nconst o = { async n() { return "n"; } };\no.n().then(console.log);',
    'const o = { then: 5 };\nPromise.resolve(o).then(v => console.log(v === o));\nconst bad = { get then() { throw new Error("getter"); } };\nPromise.resolve(bad).catch(e => console.log(e.message));',
    'new Promise((res, rej) => { res(1); rej(2); res(3); }).then(console.log);\nnew Promise(() => { throw new TypeError("in executor"); }).catch(e => console.log(e.name));',
    'Promise.prototype.then.call(1);',
    'const t = { then(r) { throw new Error("then threw"); } };\n(async () => { try { await t; } catch (e) { console.log(e.message); } })();',
    'const bad = { get constructor() { throw new Error("ctor"); } };\nObject.setPrototypeOf(bad, Promise.prototype);\n(async () => { try { await bad; } catch (e) { console.log(e.message); } })();',
    'const p = Promise.resolve(1);\nObject.defineProperty(p, "constructor", { get() { throw new Error("ctor getter"); } });\n(async () => { try { await p; } catch (e) { console.log("caught", e.message); } })();',
    'Promise.resolve(1).then().then(v => console.log("passed", v));\nPromise.reject(2).then(v => console.log("no")).catch(e => console.log("rejected", e));',
    // 例外の文面
    'try { Promise(() => {}); } catch (e) { console.log(e.message); }\ntry { new Promise(1); } catch (e) { console.log(e.message); }',
    'async function f() {}\ntry { new f(); } catch (e) { console.log(e.message); }',
    'queueMicrotask(1);', 'queueMicrotask("a");', 'queueMicrotask({});', 'queueMicrotask(null);', 'queueMicrotask(Object.create(null));', 'queueMicrotask("abcdefghijklmnopqrstuvwxyz0123");',
    // 捕まえなかった拒否・マイクロタスクの中の例外（本物の Node と同じく止める。決定 7）
    'Promise.resolve().then(() => console.log("micro after reject"));\nPromise.reject(new Error("boom"));\nconsole.log("end");',
    'async function f() {\n  throw new TypeError("x");\n}\nf();\nconsole.log("end");',
    'Promise.reject(1);',
    'queueMicrotask(() => { throw new Error("in micro"); });\nconsole.log("end");',
  ]) same(t);
});

compareTest('捕まえなかった拒否・ジョブの中の例外の行と文面（ADR-105 の決定 7。P4-004）：同期の部分は投げた行、ジョブから出たら作った行', (same) => {
  for (const t of [
    // Promise.reject(new Error()) は作った行
    'console.log("a");\nconst e = new Error("made");\nPromise.reject(e);',
    'const e = new Error("made");\n\nsetTimeout(() => Promise.reject(e), 1);',
    'new Promise((res, rej) => {\n  rej(new Error("rej"));\n});',
    'new Promise(() => {\n  throw new Error("executor");\n});',
    'const p = new Promise((_, rej) => setTimeout(() => rej(new Error("late rej")), 5));\np.then(() => {});',
    'Promise.reject(new Error("e")).finally(() => {\n  console.log("fin");\n});',
    'class MyErr extends Error {}\nPromise.reject(new MyErr("m"));',
    'const e = new Error("x");\ne.name = "Custom";\nPromise.reject(e);',
    // async 関数の中の throw は投げた行（作った行と同じ）
    'async function f() {\n  await null;\n  throw new Error("after await");\n}\nf();',
    'async function g() {\n  throw new RangeError("g");\n}\nasync function f() {\n  await g();\n}\nf();',
    'async function inner() {\n  await null;\n  throw new SyntaxError("deep");\n}\nasync function mid() {\n  return await inner();\n}\nasync function outer() {\n  await mid();\n}\nouter();',
    'async function f() {\n  try {\n    throw new Error("t");\n  } finally {\n    await null;\n  }\n}\nf();',
    'async function f() {\n  await null;\n  JSON.parse("{");\n}\nf();',
    // await で受けて投げ直した例外・前に作っておいた例外は、作った行（本物は stack の行）
    'async function g() {\n  await null;\n  throw new RangeError("g");\n}\nasync function f() {\n  try { await g(); } catch (e) {\n    throw e;\n  }\n}\nf();',
    'async function f() {\n  try {\n    await Promise.reject(new Error("inner"));\n  } catch (e) {\n    throw e;\n  }\n}\nf();',
    'const e = new Error("x");\nasync function f() {\n  await null;\n  throw e;\n}\nf();',
    'async function f() {\n  await null;\n  const e = new Error("x");\n\n  throw e;\n}\nf();',
    'async function f() {\n  let saved;\n  try {\n    null.x;\n  } catch (e) {\n    saved = e;\n  }\n  await null;\n  throw saved;\n}\nf();',
    'async function f() {\n  try {\n    await Promise.any([Promise.reject(1)]);\n  } catch (e) {\n    throw e;\n  }\n}\nf();',
    'async function f() {\n  await null;\n  Promise.all(1).catch((e) => {\n    throw e;\n  });\n}\nf();',
    // 同期の部分から出た例外は、今までどおり最後に投げた行
    'const e = new Error("sync");\nPromise.resolve().then(() => console.log("never"));\nthrow e;',
    'function g() {\n  throw new RangeError("g");\n}\ntry { g(); } catch (e) {\n  throw e;\n}',
    // Error でない値の拒否（UnhandledPromiseRejection の文面）
    'Promise.reject("str");', 'Promise.reject(undefined);', 'Promise.reject(null);', 'Promise.reject({ a: 1 });', 'Promise.reject([1, 2]);',
    'Promise.reject(Symbol("s"));', 'Promise.reject(10n);', 'const o = Object.create(null);\nPromise.reject(o);',
    'async function f() {\n  throw "plain";\n}\nf();', 'async function f() {\n  throw { code: 1 };\n}\nf();',
    // then の関数・マイクロタスク・タイマーの中の例外
    'Promise.resolve(1).then((v) => {\n  throw new TypeError("in then " + v);\n});',
    'Promise.resolve(1).then((v) => {\n  null.x;\n});',
    'Promise.resolve(1).then(() => {\n  throw 42;\n});',
    'Promise.resolve().then(() => {\n  return Promise.reject(new Error("nested"));\n});',
    'const e = Error("no new");\nPromise.resolve().then(() => {\n  throw e;\n});',
    'queueMicrotask(() => {\n  undefinedVar;\n});', 'queueMicrotask(() => {\n  throw "s";\n});',
    'const e = new Error("x");\nqueueMicrotask(() => {\n  throw e;\n});',
    'setTimeout(() => {\n  throw new Error("timer");\n}, 1);', 'setTimeout(() => {\n  throw 5;\n}, 1);',
    'class MyErr extends Error {}\nconst e = new MyErr("m");\nsetTimeout(() => {\n  throw e;\n}, 1);',
    'function* g() {\n  yield 1;\n  throw new Error("gen");\n}\nPromise.resolve().then(() => {\n  const it = g();\n  it.next();\n  it.next();\n});',
  ]) same(t);
});

compareTest('関数を投げた・拒否した値の文字列（本物は関数のソース）と、stack を変えた例外の行（P5-007）', (same) => {
  // 関数・クラス・アロー関数・async ジェネレーター関数を投げる・拒否する（同期・マイクロタスク・タイマー）
  same('throw function f() {}');
  same('throw function f(a,  b) { return a; }');
  same('throw () => 1');
  same('throw class A { m() {} }');
  same('throw async function* g() { yield 1; }');
  same('const o = { m() { return 1; } };\nthrow o.m;');
  same('Promise.reject(() => 1);');
  same('Promise.reject(function g() { /*c*/ });');
  same('Promise.resolve().then(() => { throw function h() {}; });');
  same('setTimeout(() => { throw (x) => x * 2; });');
  same('async function a() { throw class B {}; }\na();');
  // 関数の toString・Symbol.toPrimitive を変えた物は、それを呼ぶ
  same('function f() {}\nf.toString = () => "T";\nthrow f;');
  same('function f() {}\nf[Symbol.toPrimitive] = () => "P";\nPromise.reject(f);');
  same('throw { toString() { return "o"; } }');
  same('throw Symbol("s")');
  // delete e.stack した例外は行なし（同期・マイクロタスク・タイマー・async 関数・評価器が作った例外）
  same('const e = new Error("x");\ndelete e.stack;\nthrow e;');
  same('const e = new TypeError("y");\ndelete e.stack;\nPromise.reject(e);');
  same('setTimeout(() => {\n const e = new Error("z");\n delete e.stack;\n throw e; });');
  same('async function h() {\n const e = new Error("a");\n delete e.stack; throw e; }\nh();');
  same('const e = new Error("x");\ndelete e.stack;\nsetTimeout(() => { throw e; });');
  same('class E extends Error {}\nconst e = new E("x");\ndelete e.stack;\nthrow e;');
  same('try { null.x } catch (e) {\n delete e.stack;\n throw e; }');
  same('Promise.resolve().then(() => {\n null.x; }).catch(e => {\n delete e.stack;\n throw e; });');
  // stack を変えた例外：同期の部分は書き換えられるデータなら投げた行、ジョブは作ったときのままなら作った行
  same('const e = new Error("x");\ne.stack = "";\nthrow e;');
  same('const e = new Error("w");\ne.stack = "nope";\nthrow e;');
  same('const e = new Error("x");\ne.stack = "nope";\nPromise.reject(e);');
  same('const e = new Error("x");\ne.stack = e.stack;\nPromise.reject(e);');
  same('const e = new Error("x");\nObject.defineProperty(e, "stack", { get() { return "g"; } });\nthrow e;');
  same('const e = new Error("x");\nObject.defineProperty(e, "stack", { value: "v", writable: false });\nthrow e;');
  same('const e = new Error("x");\ndelete e.stack;\ne.stack = "s";\nthrow e;');
});

test('捕まえなかった例外の画面の文面と行：関数はソース、stack を消した例外は行なし（P5-007）', () => {
  const fail = (src) => { try { new JSDebugger(src); } catch (e) { assert.ok(e instanceof ExecutionError); return e; } assert.fail('例外にならない'); };
  assert.equal(fail('throw function f() {}').message, 'function f() {}');
  assert.equal(fail('Promise.reject(() => 1);').message, '() => 1');
  assert.equal(fail('function f() {}\nf.toString = () => "T";\nthrow f;').message, 'T');
  assert.equal(fail('const e = new Error("x");\ndelete e.stack;\nthrow e;').loc, null);
  assert.equal(fail('const e = new Error("x");\nthrow e;').loc.line, 2);
  assert.equal(fail('const e = new Error("x");\ndelete e.stack;\nPromise.reject(e);').loc, null);
  assert.equal(fail('const e = new Error("x");\nPromise.reject(e);').loc.line, 1);
});

test('Error でない値を投げたときの文字列は、エンジンが記録を閉じる前に 1 回だけ作る（P5-016。共通コア multilang-core-2026.12.08 は利用者のコードを呼ばない）', () => {
  const fail = (src) => { try { new JSDebugger(src); } catch (e) { assert.ok(e instanceof ExecutionError, String(e)); return e; } assert.fail('例外にならない'); };
  // toString の中の console.log は 1 回（本物の String(e) と同じ）。そのイベントは記録の中にあり、トレースの対応は壊れない
  const e = fail('function f() {}\nf.toString = () => { console.log("called"); return "C"; };\nthrow f;');
  assert.equal(e.message, 'C');
  assert.deepEqual(e.partialOutput.map(l => l.text), ['called']);
  for (const [i, ev] of e.partialTrace.entries()) {
    if (ev.phase === 'enter') assert.ok(ev.matchIdx > i && ev.matchIdx <= e.partialTrace.length, `matchIdx ${i}`);
  }
  const prog = e.partialTrace[0];
  assert.equal(prog.nodeType, 'Program');
  assert.ok(prog.matchIdx === e.partialTrace.length || e.partialTrace[prog.matchIdx]?.nodeType === 'Program');
  // オブジェクト・Symbol.toPrimitive・プリミティブ
  assert.equal(fail('throw { toString() { return "o"; } };').message, 'o');
  assert.equal(fail('throw { [Symbol.toPrimitive]() { return "p"; } };').message, 'p');
  assert.equal(fail('throw {};').message, '[object Object]');
  assert.equal(fail('throw 42;').message, '42');
  assert.equal(fail('throw Symbol("s");').message, 'Symbol(s)');
  assert.equal(fail('throw null;').message, 'null');
  // toString が投げても、ExecutionError で部分のトレースを持つ（生の例外を外へ漏らさない）
  const inner = fail('throw { toString() { throw new Error("inner"); } };');
  assert.equal(inner.message, 'inner');
  assert.equal(inner.thrownTextError?.message, 'inner');
  assert.ok(inner.partialTrace.length > 0);
  assert.equal(fail('throw Object.create(null);').thrownTextError?.message, 'Cannot convert object to primitive value');
  // Error は共通コアの文面のまま（ここでは文字列を作らない）。message が getter の Error でも、トレースの対応は壊れない
  const g = fail('class E extends Error { get message() { console.log("getter"); return "m"; } }\nthrow new E();');
  assert.equal(g.thrownText, undefined);
  for (const [i, ev] of g.partialTrace.entries()) if (ev.phase === 'enter') assert.ok(ev.matchIdx > i && ev.matchIdx <= g.partialTrace.length, `matchIdx ${i}`);
});

compareTest('Error でない値を投げた・拒否したときの文字列と、その中の console.log（P5-016。ループの記録 0053 で外した例）', (same) => {
  same('function f() {}\nf.toString = () => { console.log("called"); return "C"; };\nthrow f;');
  same('throw { toString() { console.log("t"); return "o"; } };');
  same('Promise.reject({ toString() { console.log("r"); return "R"; } });');
  // toString が投げる例は、本物の側（node-oracle.js の describe の String(e)）が子プロセスごと落ちるので、上の画面のテストだけで確かめる
});

compareTest('タイマーと仮の時計（ADR-105 の決定 2・3。P4-001）：起きる時刻・作った順・タイマーごとのマイクロタスク・Node の文面', (same) => {
  for (const t of [
    "setTimeout(() => console.log(\"b0\"), 0);\nsetTimeout(() => console.log(\"a1\"), 1);\nsetTimeout(() => console.log(\"c2\"), 2);\nsetTimeout(() => console.log(\"b0b\"), 0);",
    "setTimeout(() => { console.log(\"t1\"); Promise.resolve().then(() => console.log(\"m1\")); }, 0);\nsetTimeout(() => console.log(\"t2\"), 0);",
    "setTimeout((a, b) => console.log(a, b), 5, \"x\", 2);",
    "const t = setTimeout(() => console.log(\"no\"), 1);\nclearTimeout(t);\nconsole.log(typeof t);",
    "let n = 0;\nconst i = setInterval(() => { n++; console.log(\"tick\", n); if (n === 3) clearInterval(i); }, 10);\nsetTimeout(() => console.log(\"t25\"), 25);",
    "setTimeout(1);",
    "setTimeout(\"x\");",
    "setInterval(null);",
    "setTimeout(() => console.log(\"later\"), 0);\nPromise.reject(new Error(\"boom\"));",
    "setTimeout(() => { Promise.reject(new Error(\"in timer\")); }, 1);\nsetTimeout(() => console.log(\"not run\"), 2);",
    "setTimeout(() => { throw new Error(\"thrown\"); }, 1);\nsetTimeout(() => console.log(\"not run\"), 2);",
    "clearTimeout(undefined); clearTimeout(123); clearInterval({}); clearTimeout(null); console.log(\"ok\");",
    "const t = setTimeout(() => console.log(\"no\"), 1);\nclearInterval(t);\nconst u = setInterval(() => console.log(\"no2\"), 1);\nclearTimeout(u);",
    "const t = setTimeout(() => console.log(\"no\"), 1);\nclearTimeout(+t);\nconsole.log(typeof +t);",
    "setTimeout(() => console.log(\"a\"), \"10\");\nsetTimeout(() => console.log(\"b\"), -5);\nsetTimeout(() => console.log(\"c\"), NaN);\nsetTimeout(() => console.log(\"d\"), 5);",
    "console.log(typeof setTimeout(() => {}, 0), setTimeout.name, setTimeout.length, clearTimeout.length, setInterval.length);",
    "const t = setTimeout(() => {}, 1); console.log(t.hasRef(), t.ref() === t, t.unref() === t, typeof t[Symbol.toPrimitive]);",
    "setTimeout(() => { console.log(\"outer\"); setTimeout(() => console.log(\"inner0\"), 0); }, 1);\nsetTimeout(() => console.log(\"two\"), 2);",
    "setTimeout(function () { console.log(this === globalThis, typeof this); }, 0);",
    "setTimeout(function () { \"use strict\"; console.log(this === undefined, Object.prototype.toString.call(this)); }, 0);",
    "queueMicrotask(() => setTimeout(() => console.log(\"from micro\"), 0));\nsetTimeout(() => console.log(\"first\"), 0);",
    "setTimeout(() => console.log(\"x\"), 1, );const s = setTimeout(()=>{},1); s.refresh(); clearTimeout(s); console.log(s === s.close());",
    "setTimeout(() => console.log(\"u\"), 1).unref();\nsetTimeout(() => console.log(\"r\"), 5);",
    "setTimeout(() => console.log(\"u\"), 1).unref();\nconsole.log(\"end\");",
    "const t = setTimeout(() => console.log(\"u\"), 1).unref();\nt.ref();\nconsole.log(t.hasRef());",
    "let k = 0; const t = setTimeout(() => { console.log(\"fired\", ++k); if (k < 3) t.refresh(); }, 2);",
    "setTimeout(() => {}, Symbol());",
    // 3 ms と 2 ms では、本物は 2 つの setTimeout の間に 1 ms 過ぎると順が入れ替わる（キャッシュを作り直して出た。HAR-004）。差を広げる
    "setTimeout(() => console.log(\"v\"), { valueOf() { console.log(\"valueOf\"); return 40; } });\nsetTimeout(() => console.log(\"w\"), 2);",
    "const t = setTimeout(() => console.log(\"x\"), 1);\nclearTimeout(String(+t));",
    "console.log(Date);",
    "console.log(typeof Date.now(), new Date(0).toISOString(), Date.UTC(2020, 0), typeof Date(), new Date() instanceof Date);",
    // 本物の時間で回数が変わる例（setInterval(…, 0) を setTimeout(…, 3) で止める）は、負荷で 2 回にも 3 回にもなる。回数で止める（HAR-004）
    "let n = 0; const i = setInterval(() => { console.log(\"i\", ++n); if (n === 3) clearInterval(i); }, 0);\nsetTimeout(() => console.log(\"t\"), 50);",
    "async function wait(ms) { await new Promise(r => setTimeout(r, ms)); }\n(async () => { console.log(\"a\"); await wait(10); console.log(\"b\"); })();\nsetTimeout(() => console.log(\"t5\"), 5);\nsetTimeout(() => console.log(\"t15\"), 15);",
    "setTimeout(console.log, 1, \"host fn\", 1);",
  ]) same(t);
});

compareTest('Promise の残り（ADR-105 の決定 1。P4-002）：finally・all・allSettled・race・any・withResolvers・反復できない物・派生クラス', (same) => {
  for (const t of [
    // finally：値・理由を通す、投げる・拒否で置き換える、then の回数（順）が本物と同じ
    'Promise.resolve(1).finally(() => 5).then(v => console.log("fin", v));\nPromise.reject(2).finally(() => {}).catch(e => console.log("fin rej", e));\n'
      + 'Promise.reject(1).finally(() => { throw 9; }).catch(e => console.log("thrown", e));\nPromise.resolve(1).finally(() => Promise.reject(8)).catch(e => console.log("replaced", e));\n'
      + 'Promise.resolve().then(() => console.log("a1")).then(() => console.log("a2")).then(() => console.log("a3")).then(() => console.log("a4")).then(() => console.log("a5"));\n'
      + 'Promise.resolve(0).finally(() => console.log("f")).then(() => console.log("fdone"));',
    'Promise.resolve(3).finally().then(v => console.log(v));\nPromise.resolve(4).finally(5).then(v => console.log(v));\nPromise.resolve(1).finally(function () { console.log(arguments.length, this === globalThis); });',
    'Promise.resolve(1).finally(() => new Promise(r => setTimeout(() => { console.log("waited"); r(); }, 5))).then(v => console.log("after", v));',
    'Promise.prototype.finally.call({ then(a, b) { console.log("then called", typeof a, typeof b); return "r"; } }, () => {});\nconsole.log(Promise.prototype.finally.call({ then() { return 7; } }, 1));',
    'try { Promise.prototype.finally.call(1); } catch (e) { console.log(e.message); }\ntry { Promise.prototype.catch.call(1); } catch (e) { console.log(e.message); }',
    // all・allSettled・race・any・withResolvers
    'Promise.all([1, Promise.resolve(2), new Promise(r => setTimeout(r, 5, 3))]).then(v => console.log("all", v));\nPromise.all([]).then(v => console.log("empty", v));\n'
      + 'Promise.all([1, Promise.reject(new Error("x")), 3]).catch(e => console.log("all rej", e.message));\nPromise.all("ab").then(v => console.log(v));',
    'Promise.allSettled([1, Promise.reject(2), Promise.resolve(3)]).then(v => console.log(v));\nPromise.allSettled([]).then(v => console.log(v));',
    'Promise.race([new Promise(r => setTimeout(r, 10, "slow")), "fast"]).then(v => console.log("race", v));\nPromise.race([Promise.reject(1), 2]).catch(e => console.log("race rej", e));\n'
      + 'Promise.race([]).then(() => console.log("never"));\nconsole.log("end");',
    'Promise.any([Promise.reject(1), Promise.resolve(2), 3]).then(v => console.log("any", v));\nPromise.any([]).catch(e => console.log(e.name, e.message, e.errors, e instanceof AggregateError, e instanceof Error));\n'
      + 'Promise.any([Promise.reject(1), Promise.reject(new Error("2"))]).catch(e => console.log(e.message, e.errors.length, Object.keys(e)));',
    'Promise.any([Promise.reject(new Error("e1"))]);',
    'const w = Promise.withResolvers();\nw.promise.then(v => console.log("wr", v, Object.keys(w)));\nw.resolve(7);\nw.resolve(8);\nconsole.log(w.resolve, w.resolve.length, typeof w.reject);',
    'function* g() { yield 1; yield Promise.resolve(2); }\nPromise.all(g()).then(v => console.log(v));\nPromise.all(new Set([3, 4])).then(v => console.log(v));\nPromise.all(new Map([[1, 2]])).then(v => console.log(v));',
    // 順：本物と同じ回数のジョブ
    'Promise.all([1, 2]).then(() => console.log("all"));\nPromise.allSettled([1]).then(() => console.log("settled"));\nPromise.race([1]).then(() => console.log("race"));\n'
      + 'Promise.any([1]).then(() => console.log("any"));\nPromise.resolve().then(() => console.log("m1")).then(() => console.log("m2")).then(() => console.log("m3"));',
    // 反復できない物・取り出し役の誤り・this の誤り
    'const x = 5;\nPromise.all(x).catch(e => console.log(e.name, e.message));\nPromise.all(undefined).catch(e => console.log(e.message));\nPromise.allSettled({}).catch(e => console.log(e.message));\n'
      + 'Promise.race(null).catch(e => console.log(e.message));\nPromise.any(true).catch(e => console.log(e.message));\nPromise.all(Symbol("s")).catch(e => console.log(e.message));\nPromise.all(() => 1).catch(e => console.log(e.message));',
    'Promise.all({ [Symbol.iterator]() { return 1; } }).catch(e => console.log(e.message));\nPromise.all({ [Symbol.iterator]() { return { next() { return 1; } }; } }).catch(e => console.log(e.message));\n'
      + 'Promise.all({ [Symbol.iterator]() { return { next() { throw new Error("nx"); }, return() { console.log("not closed"); } }; } }).catch(e => console.log(e.message));',
    'const it = { i: 0, [Symbol.iterator]() { return this; }, next() { return { done: this.i++ > 1, value: this.i }; }, return() { console.log("closed"); return {}; } };\n'
      + 'const old = Promise.resolve;\nPromise.resolve = function (v) { if (v === 2) throw new Error("resolve threw"); return old.call(this, v); };\nPromise.all(it).catch(e => console.log(e.message));\nPromise.resolve = old;',
    'Promise.all(1);',
    'const tryIt = (f) => { try { f(); } catch (e) { console.log(e.name, e.message); } };\ntryIt(() => Promise.resolve.call(1, 2));\ntryIt(() => { const { resolve } = Promise; resolve(1); });\n'
      + 'tryIt(() => Promise.reject.call(1, 2));\ntryIt(() => Promise.all.call(1, []));\ntryIt(() => Promise.race.call(1, []));\ntryIt(() => Promise.any.call(1, []));\n'
      + 'tryIt(() => Promise.allSettled.call(1, []));\ntryIt(() => Promise.withResolvers.call(1));\ntryIt(() => Promise.all.call({}, []));',
    'Promise.all.call({ resolve: 1 }, []).catch(e => console.log(e.message));',
    'class C extends Promise {}\nC.resolve = 1;\nC.all([]).catch(e => console.log(e.message));\nclass D extends Promise {}\nD.resolve = function () { throw new Error("rs"); };\n'
      + 'D.race({ [Symbol.iterator]() { return { next() { return { done: false, value: 1 }; }, return() { console.log("ret"); throw new Error("ignored"); } }; } }).catch(e => console.log(e.message));',
    'console.log(Promise.all.length, Promise.allSettled.length, Promise.race.length, Promise.any.length, Promise.withResolvers.length, Promise.prototype.finally.length, Promise.any.name, String(Promise.all));',
    'const p = Promise.resolve(1);\np.then = function (a, b) { console.log("own then"); return Promise.prototype.then.call(this, a, b); };\nPromise.all([p]).then(v => console.log(v));\np.finally(() => console.log("fin"));\np.catch(() => {});',
    // class P extends Promise（species は扱わないが、作る物のプロトタイプは P）
    'class P extends Promise {}\nconst pp = P.resolve(3);\nconsole.log(pp instanceof P, pp.then(() => {}) instanceof P, P.all([]) instanceof P, pp.finally(() => {}) instanceof P, P.reject(1).catch(() => {}) instanceof P);\n'
      + 'console.log(P.resolve(pp) === pp, Promise.resolve(pp) === pp, P.withResolvers().promise instanceof P, P.race([]) instanceof P, P.any([1]) instanceof Promise);\npp.then(v => console.log("v", v));',
    'class P extends Promise { hello() { return "hi"; } }\nnew P(r => r(5)).then(v => console.log(v)).finally(() => console.log("done"));\nconsole.log(new P(() => {}).hello(), Object.getPrototypeOf(P.resolve(1)) === P.prototype);',
    'async function f() { return 1; }\nconst results = await0();\nfunction await0() { return Promise.all([f(), f()]); }\nresults.then(v => console.log(v));\n(async () => { const [a, b] = await Promise.all([f(), 2]); console.log(a, b); try { await Promise.any([]); } catch (e) { console.log(e.constructor.name); } })();',
  ]) same(t);
});

test('Promise.all：取り出し役を閉じる return() の中で上限に達したら、拒否にせずに止める（P4-002）', () => {
  const src = 'class D extends Promise {}\nD.resolve = function () { throw 1; };\nD.all({ [Symbol.iterator]() { return { next() { return { done: false }; }, return() { for (;;); } }; } });';
  assert.throws(() => new Interpreter(parse(src), src, { maxSteps: 500 }).run(), /\[MaxSteps\] 実行が最大ステップ数 500 を超えた/);
});

test('タイマー：Date.now() は始めの時刻＋仮の時計・止めない setInterval はステップ数の上限で止める・日本語の説明（ADR-105 の決定 3。D-006）', () => {
  // 本当には待たないので、時刻の差はちょうど待つ時間になる（本物は計算の速さで変わるので、本物とは比べない）
  const d = new JSDebugger('const t0 = Date.now();\nsetTimeout(() => console.log(Date.now() - t0, new Date().getTime() - t0 <= 30, typeof Date()), 30);\nconsole.log(Date.now() - t0);\n');
  assert.deepEqual(d.output.map(o => o.text), ['0', '30 true string']);
  // 止めない setInterval（評価器の上限・記録器の上限。関数をほとんど評価しないホストの関数も）
  for (const src of ['setInterval(() => {}, 10);', 'setInterval(Math.max, 10);']) {
    assert.throws(() => new Interpreter(parse(src), src, { maxSteps: 50 }).run(), /\[MaxSteps\] 実行が最大ステップ数 50 を超えた/);
    assert.match(runNext(src, { maxSteps: 200 }).error.message, /^実行が最大ステップ数 200 を超えた/);
  }
  // 日本語の説明
  try {
    new JSDebugger('setInterval(5);');
    assert.fail('投げない');
  } catch (e) {
    assert.ok(e instanceof ExecutionError);
    assert.equal(e.cause.message, 'The "callback" argument must be of type function. Received type number (5)');
    assert.match(e.messageJa, /setInterval の最初の引数には、あとで呼ぶ関数を渡します/);
    assert.equal(errorInfo(e.cause).loc.line, 1);
  }
});

test('async 関数を実行の流れとして記録する（ADR-105 の決定 5・6）', () => {
  // async を使わないプログラムは、流れの欄を書かない
  assert.ok(new JSDebugger('const p = Promise.resolve(1);\np.then(v => v);\n').trace.every(e => !('flows' in e)));
  const src = 'async function f(x) {\n  const v = await x;\n  return v + 1;\n}\nf(1).then((r) => console.log(r));\nconsole.log("end");\n';
  const t = new JSDebugger(src).trace;
  // 呼んだとき：main の上につながる（深さ 1、コールスタックは f）
  const first = t.find(e => e.flow === 2);
  assert.equal(flowSummary(first), '1:main:running 2:async: f(1):running^1@0');
  assert.equal(first.callDepth, 1);
  // await で止まっている間：waiting（待っている理由は await）で、止まった時の変数を持つ。止まった行は 2 行目
  const waiting = t.find(e => e.flow === 1 && e.flows[1].state === 'waiting');
  assert.equal(waiting.flows[1].wait, 'await');
  assert.ok(waiting.flows[1].vars);
  assert.equal(waiting.flows[1].loc.line, 2);
  // プログラム（同期の部分）を終えた後の続き：いちばん外から数えて深さ 1（本物のデバッガーと同じ）
  const { syncEnd } = new JSDebugger(src);
  assert.equal(t[syncEnd].nodeType, 'ExpressionStatement', '同期の部分の最後は、最後の文の exit');
  const resumed = t.slice(syncEnd).filter(e => e.flow === 2);
  assert.ok(resumed.length > 0 && resumed.every(e => e.callDepth === 1 && e.callStack.map(f => f.name).join('>') === 'f'));
  // 終わったら done。then の関数は main の流れで、深さ 1
  const thenEnd = t.findLast(e => e.nodeType === 'CallExpression' && e.phase === 'exit' && e.loc.line === 5 && e.callDepth === 1);
  assert.equal(flowSummary(thenEnd), '1:main:running 2:async: f(1):done');
  // 最後のイベントは、ジョブの後の Program の exit（main の流れ。流れの最後の状態を持つ。ADR-106 の決定 10）
  const last = t.at(-1);
  assert.equal(last.nodeType, 'Program');
  assert.equal(last.phase, 'exit');
  assert.equal(last.callDepth, 0);
  assert.equal(flowSummary(last), '1:main:running 2:async: f(1):done');
  assert.equal(new JSDebugger(src).output.map(o => o.text).join(','), 'end,2');
});

test('async 関数：記録しないで動かす・記録器が FlowRecorder でないときは評価器の誤り（ADR-105 の決定 5）', () => {
  const src = 'let s = 0;\nasync function f() { s += await 2; }\nf();\ns;';
  const interp = new Interpreter(parse(src), src);
  assert.equal(interp.run(), 0);   // 同期の部分の値（続きは後で動く）
  assert.equal(interp.global.lookup('s').bindings.get('s'), 2);
  assert.throws(() => new Interpreter(parse(src), src, { recorder: new Recorder(0) }).run(), /評価器の誤り：async 関数を記録するには FlowRecorder が要る/);
});

compareTest('Promise と async 関数の表示（ADR-105 の決定 8。P4-003）：console.log・%o・console.dir・%AsyncFunction.prototype%', (same) => {
  same('const r = Promise.reject(2);\nr.catch(() => {});\nconsole.log(Promise.resolve(1), new Promise(() => {}), r, Promise.resolve(), Promise.resolve({ a: 1, b: [1, 2] }));\n'
    + 'console.log({ p: Promise.resolve("s") }, [Promise.resolve(1), new Promise(() => {})], Promise.resolve(Promise.resolve(3)));\nconsole.log(new Promise(res => res(Promise.resolve(4))));');
  same('class P extends Promise {}\nconsole.log(P.resolve(1), new P(() => {}), [P.reject(0).catch(() => {})]);\nconst wp = Object.assign(Promise.resolve(1), { x: 2 });\nconsole.log(wp);\n'
    + 'let res;\nconst c = new Promise(x => { res = x; });\nres({ c });\nconsole.log(c);\nconsole.log(Promise.resolve("x".repeat(90)));\nconsole.log(Promise.resolve({ a: { b: { c: { d: 1 } } } }));');
  same('console.log("%o", Promise.resolve([1]));\nconsole.log("%O", new Promise(() => {}));\nconsole.dir(Promise.resolve({ a: 1 }), { depth: 0 });\nconsole.dir({ p: Promise.resolve(1) }, { depth: 0 });\n'
    + 'console.dir(Promise.resolve(1), { showHidden: true });\nconsole.log(String(Promise.resolve(1)), `${Promise.resolve(1)}`);');
  // 状態は、決まった後に見ると変わっている（then は呼ばない）
  same('const p = Promise.resolve(5);\nconst q = p.then(v => v * 2);\nconst t = new Promise(r => setTimeout(r, 5, "late"));\nconsole.log(p, q, t);\nsetTimeout(() => console.log(p, q, t), 10);\n'
    + 'const bad = { then() { console.log("then called"); } };\nconsole.log(Promise.resolve(bad));');
  same('async function f() { return 1; }\nasync function g() { await null; return 2; }\nasync function h() { throw new RangeError("x"); }\nconst fr = f(), gr = g(), hr = h();\nhr.catch(e => console.log(e.message));\n'
    + 'console.log(fr, gr, hr === hr);\nsetTimeout(() => console.log(fr, gr), 0);');
  // async 関数：[AsyncFunction: f]・名前のないもの・メソッド・アロー・%o（toStringTag）・継ぎ先
  same('async function f() {}\nconst o = { async m() {} };\nclass C { async n() {} static async s() {} }\nconsole.log(f, async () => {}, o.m, [async function () {}][0], new C().n, C.s, { f });\n'
    + 'const af = async (a, b) => a;\nconsole.log(af, af.name, af.length);\nconsole.log("%o", f);\nconsole.dir(o.m, { showHidden: true });\nf.extra = 1;\nconsole.log(f);');
  same('async function f() {}\nconst AP = Object.getPrototypeOf(f);\nconst FP = Object.getPrototypeOf(Object);\nconsole.log(AP === Object.getPrototypeOf(async () => {}), AP === FP, Object.getPrototypeOf(AP) === FP);\n'
    + 'console.log(Object.prototype.toString.call(f), String(AP[Symbol.toStringTag]), AP, Object.getOwnPropertyNames(AP));\nconst AF = AP.constructor;\n'
    + 'console.log(AF, AF.name, AF.length, String(AF), Object.getPrototypeOf(AF) === Object.getPrototypeOf(Object), AF.prototype === AP, f instanceof AF, f instanceof Object);\n'
    + 'console.log(Object.getOwnPropertyDescriptor(AF, "prototype"), "prototype" in f, typeof f.call);');
});

test('AsyncFunction（文字列から async 関数を作る）は、Function と同じく、まだ対応しない（呼んだ行）', () => {
  for (const src of ['async function f() {}\nconst AF = Object.getPrototypeOf(f).constructor;\ntry { AF("return 1"); } catch (e) { console.log("caught"); }',
    'new (Object.getPrototypeOf(async () => {}).constructor)("return 1");']) {
    const r = runNext(src);
    assert.deepEqual(r.logs, []);
    assert.deepEqual(r.error, { name: 'UnsupportedError', message: 'AsyncFunction is not supported yet', line: src.split('\n').length });
  }
});

test('変数の写し（ADR-105 の決定 8。P4-003）：Promise は状態と値の印。then・ゲッターを呼ばず、決まったら後のイベントの印が変わる', () => {
  const src = 'const box = { n: 1 };\nconst p = new Promise(r => setTimeout(r, 5, box));\nconst q = Promise.reject(new Error("e"));\nq.catch(() => {});\n'
    + 'const t = Promise.resolve(7);\nt.then = () => { throw new Error("呼ばない"); };\nconst arr = [p, p];\nsetTimeout(() => { box.n = 2; }, 10);\n';
  const d = new JSDebugger(src);
  const at = (line) => d.trace.find(e => e.phase === 'enter' && e.callDepth === 0 && /Statement|Declaration/.test(e.nodeType) && e.loc.line === line).env.at(-1);
  const early = at(8);
  assert.deepEqual(early.p, { __type__: 'Promise', state: 'pending', value: undefined });
  assert.equal(early.q.__type__, 'Promise');
  assert.equal(early.q.state, 'rejected');
  assert.equal(early.q.value.message, 'e');
  assert.equal(early.t.state, 'fulfilled');
  assert.equal(early.t.value, 7);
  assert.equal(early.arr[0], early.p, '1 つのイベントの中では、同じ物は同じ写し');
  const last = d.trace.at(-1).env.at(-1);
  assert.deepEqual(last.p, { __type__: 'Promise', state: 'fulfilled', value: { n: 2 } });
  assert.equal(last.p.value, last.box, '値も写す（同じイベントの box と同じ写し）');
  assert.equal(at(8).p.state, 'pending', '前のイベントの印は変わらない');
  // 自分を値に持つ Promise（循環）
  const c = new JSDebugger('let res;\nconst c = new Promise(x => { res = x; });\nres([c]);\nres = 0;\n');
  const lc = c.trace.at(-1).env.at(-1).c;
  assert.equal(lc.value[0], lc);
});

compareTest('async ジェネレーター（P4-007）：next() が Promise を返す・頼みの列・await と yield・return(v) と throw(e)・表示', (same) => {
  same('async function* g(n) {\n  console.log("start", n);\n  const x = yield 1;\n  console.log("got", x);\n  await null;\n  yield Promise.resolve(2);\n  try { yield 3; } finally { console.log("cleanup"); }\n  return "end";\n}\n'
    + 'const it = g(5);\nconsole.log(it, g, Object.prototype.toString.call(it), Object.prototype.toString.call(g));\nconsole.log(typeof it[Symbol.asyncIterator], it[Symbol.asyncIterator]() === it);\n'
    + 'const p1 = it.next("a"); const p2 = it.next("b"); const p3 = it.next("c");\nconsole.log(p1);\np1.then(r => console.log("p1", r)); p2.then(r => console.log("p2", r)); p3.then(r => console.log("p3", r));\n'
    + 'it.return(9).then(r => console.log("ret", r));\nit.next().then(r => console.log("after", r));\nit.throw(new Error("late")).catch(e => console.log("late", e.message));\n'
    + 'Promise.resolve().then(() => console.log("t1")).then(() => console.log("t2")).then(() => console.log("t3"));');
  // 始まる前の throw・return、終わった後の return（待ってから決まる）、return の値の拒否、終わった後に残った頼み
  same('async function* g() { console.log("never"); yield 1; }\ng().throw(1).catch(e => console.log("rej", e));\ng().return(Promise.resolve(4)).then(r => console.log("r", r));\n'
    + 'const a = g();\na.return(Promise.reject(new Error("x"))).catch(e => console.log("rx", e.message));\na.next().then(r => console.log("an", r));\n'
    + 'async function* h() { yield 1; }\nconst b = h();\nb.next(); b.next(); b.throw(new Error("q")).catch(e => console.log("q", e.message)); b.return(7).then(r => console.log("b", r)); b.next().then(r => console.log("bn", r));\n'
    + 'const bad = Promise.resolve(1);\nObject.defineProperty(bad, "constructor", { get() { throw new Error("ctor"); } });\nh().return(bad).catch(e => console.log("ctor", e.message));');
  // yield の中の return(v)：v を待つ・finally・拒否は yield で投げた例外に。return v も v を待つ。中で投げた例外は拒否
  same('async function* t() { try { const v = yield 1; console.log("t got", v); } finally { console.log("t fin"); } }\nconst it = t();\n'
    + 'it.next().then(() => it.return(Promise.reject(new Error("rr")))).catch(e => console.log("rr", e.message));\n'
    + 'async function* u() { try { yield 1; } catch (e) { console.log("u caught", e); yield 2; } }\nconst ui = u();\nui.next().then(() => ui.return(Promise.resolve(42))).then(r => console.log(r));\n'
    + 'const u2 = u();\nu2.next().then(() => u2.throw("boom")).then(r => console.log("u2", r));\n'
    + 'async function* r() { return Promise.resolve(7); }\nr().next().then(v => console.log(v));\nasync function* w() { throw new Error("inside"); }\nw().next().catch(e => console.log("w", e.message));\n'
    + 'async function* z() { await bad; }\nconst bad = Promise.resolve(1);\nObject.defineProperty(bad, "constructor", { get() { throw new TypeError("c2"); } });\nz().next().catch(e => console.log("z", e.message));\n'
    + 'async function* e() { return; }\ne().next().then(v => console.log(v));');
  // メソッド・式・クラス・prototype の継ぎ先・組み込みの this の誤り（拒否になる）
  same('const o = { async *m() { yield 1; } };\nclass C { static async *s() {} }\nconst f = async function* () {};\nconsole.log(o.m, C.s, f, Object.getPrototypeOf(o.m()) === o.m.prototype);\n'
    + 'console.log(Object.getPrototypeOf(f).constructor.name, typeof f.prototype.next, f.prototype instanceof Object);\n'
    + 'f().next.call({}).catch(e => console.log(e.message));\nf.prototype.next.call(1).catch(e => console.log(e.constructor.name));');
  same('async function* g() { yield 1; }\nnew g();');
  // 捕まえなかった拒否で止まる（行は投げた所）
  same('async function* bad() { yield 1; throw new Error("unhandled"); }\n(async () => { for await (const v of bad()) console.log("bad", v); })();');
});

compareTest('async ジェネレーターの中の yield*（P5-001）：内側の async 反復子を待って進め、next・throw・return を内側へ渡す', (same) => {
  // 内側の async ジェネレーター：頼みの列・await・return の値が式の値（ジョブの順も本物と同じ）
  same('const log = console.log;\nasync function* inner() { try { const a = yield 1; log("in got", a); await null; yield 2; return "r"; } finally { log("in fin"); } }\n'
    + 'async function* outer() { const r = yield* inner(); log("outer r", r); yield 3; }\nconst o = outer();\n'
    + 'o.next("x").then(v => log("n1", v)); o.next("y").then(v => log("n2", v)); o.next("z").then(v => log("n3", v)); o.next().then(v => log("n4", v));\n'
    + 'Promise.resolve().then(() => log("t1")).then(() => log("t2")).then(() => log("t3")).then(() => log("t4")).then(() => log("t5")).then(() => log("t6"));');
  // 同期の取り出し役の包み（値の Promise を待つ）・[Symbol.asyncIterator] を持つ物・value と done のゲッターの順
  same('async function* g() { yield* [1, Promise.resolve(2)]; yield* "ab"; yield* { [Symbol.asyncIterator]: async function* () { yield "x"; } }; }\n'
    + '(async () => { for await (const v of g()) console.log(v); })();\n'
    + 'const it = { [Symbol.asyncIterator]() { return { next() { return { get value() { console.log("get value"); return 7; }, get done() { console.log("get done"); return false; } }; } }; } };\n'
    + 'async function* h() { yield* it; }\nh().next().then(r => console.log(r));');
  // 取り出せない物・誤った取り出し役（拒否で、async ジェネレーターの中の catch で捕まえられる）
  const mkA = (o) => `{ [Symbol.asyncIterator]() { return ${o}; } }`;
  for (const right of ['5', 'undefined', 'x', '{}', '{ [Symbol.asyncIterator]: 1 }', mkA('1'), '{ [Symbol.iterator]() { return 1; } }', '{ [Symbol.iterator]: 1 }',
    mkA('{ next: 1 }'), mkA('{ next() { return 5; } }'), mkA('{ next: async () => 5 }')]) {
    same(`const x = null;\nasync function* g() {\n  try { return yield* ${right}; } catch (e) { console.log("caught", e.constructor.name, e.message); }\n}\ng().next().then(r => console.log(r));`);
  }
  same('async function* g() {\n  yield* 5;\n}\ng().next();');   // 捕まえなかった拒否（行は yield* の行）
  // throw(e)・return(v) を内側へ渡す。throw がなければ return() を待ってから TypeError、return がなければ v を待って終わる
  const drive = (inner, steps) => `const log = console.log;\nconst inner = ${inner};\n`
    + 'async function* g() { try { return yield* inner; } catch (e) { log("caught", e.constructor.name, e.message); } finally { log("g fin"); } }\n'
    + `const it = g();\n(async () => { try { ${steps} } catch (e) { log("rej", e && e.message || e); } })();\n`
    + 'Promise.resolve().then(() => log("t1")).then(() => log("t2")).then(() => log("t3")).then(() => log("t4")).then(() => log("t5"));';
  const A = (body) => mkA(`{ next: async () => ({ value: 1, done: false })${body} }`);
  const T = 'log(await it.next()); log(await it.throw(new Error("E")));';
  const R = 'log(await it.next()); log(await it.return(Promise.resolve("R"))); log(await it.next());';
  same(drive(A(', return() { log("ret called", arguments.length); return Promise.resolve({ done: true }); }'), T));
  same(drive(A(''), T));
  same(drive(A(', return: async () => 3'), T));
  same(drive(A(', throw: async (e) => { log("inner throw", e.message); return { value: "t", done: true }; }'), T));
  same(drive(A(', throw: async (e) => ({ value: "again", done: false })'), T + ' log(await it.next());'));
  same(drive(A(', throw: 1'), T));
  same(drive(A(''), R));
  same(drive(A(', return: async (v) => { log("inner return", v); return { value: Promise.resolve("rv"), done: true }; }'), R));
  same(drive(A(', return: async (v) => ({ value: "again", done: false })'), R));
  same(drive(A(', return: async (v) => 4'), R));
  same(drive(A(', return: 4'), R));
  same(drive(A(', return() { throw new Error("rt"); }'), R));
  // return(v) の v が拒否されたとき、本物（V8）は拒否の理由を内側の next へ渡す
  same(drive(A(''), 'log(await it.next()); log(await it.return(Promise.reject(new Error("RJ"))));'));
  same(drive(mkA('{ next: async (...a) => { log("next", a.length, a[0]?.message); return { value: 1, done: false }; }, return: async (v) => ({ value: v, done: true }) }'),
    'log(await it.next()); log(await it.return(Promise.reject(new Error("RJ")))); log(await it.return("R"));'));
  // 同期の取り出し役の包みの throw・return
  same(drive('{ [Symbol.iterator]() { return { next: () => ({ value: 1, done: false }), return() { log("sync ret"); return {}; } }; } }', T));
  same(drive('(function* () { try { yield 1; } catch (e) { log("sg caught", e.message); yield Promise.resolve(9); } })()', T + ' log(await it.next());'));
  same(drive('(function* () { try { yield 1; } finally { log("sg fin"); } })()', R));
  same(drive('{ [Symbol.iterator]() { return { next: () => ({ value: 1, done: false }), return: (v) => ({ value: Promise.resolve("pv"), done: true }) }; } }', R));
  same(drive('{ [Symbol.iterator]() { return { next: () => ({ value: 1, done: false }) }; } }', R));
  // 内側の async ジェネレーターに throw・return を渡す
  same(drive('(async function* () { try { yield 1; await null; yield 2; } catch (e) { log("ag caught", e.message); yield "c"; } finally { log("ag fin"); } })()', T + ' log(await it.next());'));
  same(drive('(async function* () { try { yield 1; } finally { log("ag fin"); await null; log("ag fin2"); } })()', R));
});

test('async ジェネレーターの中の yield*（P5-001）：内側の async ジェネレーターは別の流れで、外側の流れの上につながる。外側の止まった行は yield* の行', () => {
  const src = 'async function* inner() {\n  yield 1;\n  await null;\n  yield 2;\n}\nasync function* outer() {\n  yield 0;\n  yield* inner();\n  yield 3;\n}\n'
    + 'const g = outer();\ng.next();\ng.next();\ng.next();\n';
  const t = new JSDebugger(src).trace;
  const inInner = t.filter(e => e.flow === 3);
  assert.ok(inInner.length > 0);
  // 外側が動いている間に内側の next() を呼ぶと、内側の流れが外側の流れの上につながる
  assert.match(flowSummary(inInner[0]), /^1:main:running 2:async gen: outer\(\):running\^1@0 3:async gen: inner\(\):running\^2@1$/);
  assert.equal(inInner[0].callStack.map(f => f.name).join('>'), 'outer>inner');
  const state = (e, id) => `${e.flows[id].state}@${e.flows[id].loc?.line}`;
  // next() が 2 回なら、内側の yield 1 で止まる：内側は 2 行目、外側は yield* の 8 行目
  const paused = new JSDebugger(src.replace(/g\.next\(\);\n$/, '')).trace.at(-1);
  assert.deepEqual([state(paused, 1), state(paused, 2)], ['suspended@8', 'suspended@2']);
  // 内側の next() の結果を待つ間（内側はジョブで await の後を動く）、外側の止まった行は yield* の行
  const waiting = t.find(e => e.flow === 3 && e.flows[1].state === 'waiting');
  assert.deepEqual([state(waiting, 1), waiting.flows[1].wait, waiting.loc.line], ['waiting@8', 'await', 3]);
  // 最後は、内側の yield 2 を外へ渡して止まる（外側は 8 行目、内側は 4 行目）
  const last = t.at(-1);
  assert.deepEqual([state(last, 1), state(last, 2)], ['suspended@8', 'suspended@4']);
});

compareTest('for await（P4-007）：async の取り出し役・同期の取り出し役（Promise を待つ）・break と閉じる・例外', (same) => {
  same('(async () => {\n  for await (const v of [1, Promise.resolve(2), 3]) console.log("fa", v);\n'
    + '  async function* h() { try { yield "a"; yield "b"; } finally { console.log("h closed"); } }\n  for await (const v of h()) { console.log("h", v); break; }\n'
    + '  const obj = { [Symbol.asyncIterator]: async function* () { yield "x"; yield "y"; } };\n  for await (const v of obj) console.log(v);\n'
    + '  label: for await (const a of [1, 2]) { for await (const b of [3, 4]) { if (b === 4) continue label; console.log(a, b); } }\n'
    + '  function* s() { try { yield 1; yield Promise.reject(new Error("r")); yield 3; } finally { console.log("sync closed"); } }\n'
    + '  try { for await (const v of s()) console.log("s", v); } catch (e) { console.log("caught", e.message); }\n'
    + '  function* s2() { try { yield 1; yield 2; } finally { console.log("s2 closed"); } }\n  for await (const v of s2()) { console.log("s2", v); break; }\n'
    + '  for await (const v of [1, 2]) { console.log("arr", v); break; }\n'
    + '  const f = async () => { for await (const v of h()) return v; };\n  console.log("ret", await f());\n'
    + '  try { for await (const v of h()) throw new Error("body"); } catch (e) { console.log(e.message); }\n'
    + '})();\nPromise.resolve().then(() => console.log("t1")).then(() => console.log("t2"));');
  // 取り出せない物の誤り（本物と同じ文面）
  for (const right of ['x', 'undefined', '{ a: 1 }', '5', '{ [Symbol.asyncIterator]: 1 }', '{ [Symbol.asyncIterator]() { return 1; } }',
    '{ [Symbol.iterator]() { return 1; } }', '{ [Symbol.asyncIterator]() { return { next() { return 1; } }; } }',
    '{ [Symbol.iterator]() { return { next() { return 1; } }; } }', '{ [Symbol.iterator]() { return { next() { throw new Error("n"); } }; } }']) {
    same(`const x = null;\n(async () => {\n  for await (const v of ${right}) {}\n})().catch(e => console.log(e.constructor.name, e.message));`);
  }
  // 閉じるときの誤り：return が関数でない・結果がオブジェクトでない（break）。例外で抜けたときは return の誤りを捨てる
  same('const mk = (ret) => ({ [Symbol.asyncIterator]() { return { next: async () => ({ value: 1, done: false }), return: ret }; } });\n(async () => {\n'
    + '  try { for await (const v of mk(1)) break; } catch (e) { console.log(e.message); }\n'
    + '  try { for await (const v of mk(async () => 2)) break; } catch (e) { console.log(e.message); }\n'
    + '  try { for await (const v of mk(() => { throw new Error("ret"); })) throw new Error("body"); } catch (e) { console.log(e.message); }\n'
    + '  try { for await (const v of mk(async () => ({}))) break; console.log("closed ok"); } catch (e) { console.log(e.message); }\n'
    + '  const it = { [Symbol.iterator]() { return { next: () => ({ value: 1, done: false }), return() { console.log("sync ret"); return 5; } }; } };\n'
    + '  try { for await (const v of it) break; } catch (e) { console.log(e.message); }\n'
    + '})();');
});

test('async ジェネレーターを実行の流れとして記録する（P4-007）：kind async-generator・yield で suspended・await で waiting', () => {
  const src = 'async function* g(n) {\n  await null;\n  yield n;\n  yield n + 1;\n}\nconst it = g(1);\nit.next().then((r) => console.log(r.value));\n';
  const t = new JSDebugger(src).trace;
  const flow = t.find(e => e.flows).flows[1];
  assert.deepEqual([flow.kind, flow.name], ['async-generator', 'async gen: g(1)']);
  assert.equal(flowSummary(t.find(e => e.flows)), '1:main:running 2:async gen: g(1):suspended');
  const waiting = t.find(e => e.flow === 1 && e.flows[1].state === 'waiting');
  assert.equal(waiting.flows[1].wait, 'await');
  assert.equal(flowSummary(t.at(-1)), '1:main:running 2:async gen: g(1):suspended+vars');   // yield n で止まった（止まった時の変数を持つ）
  assert.equal(new JSDebugger(src).output.map(o => o.text).join(','), '1');
  // 文字列から async ジェネレーター関数を作る %AsyncGeneratorFunction% はまだ扱わない（利用者の try … catch では捕まえない）
  const agf = 'async function* g() {}\nconst AGF = Object.getPrototypeOf(g).constructor;\ntry { AGF("yield 1"); } catch (e) { console.log("caught"); }';
  assert.deepEqual(runNext(agf).error, { name: 'UnsupportedError', message: 'AsyncGeneratorFunction is not supported yet', line: 3 });
});

compareTest('記録も評価器も、利用者のゲッターの toStringTag・クラスの name を呼ばない。console のメソッドの名前（Phase 5 の 5-1。ADR-106）', (same) => {
  // 写し（snapshotClone）が種類を見るとき、ゲッターの Symbol.toStringTag を呼ぶと、本物では起きない例外になる
  same('class P { get [Symbol.toStringTag]() { throw new Error("呼ばない"); } }\nconst p = new P();\nconsole.log("ok");');
  same('const o = { get [Symbol.toStringTag]() { throw new Error("呼ばない"); }, a: 1 };\nconst e = Object.defineProperty(new Error("m"), Symbol.toStringTag, { get() { throw 1; } });\nconsole.log(o.a, e.message);');
  // クラスのフィールドの初期化・エラーの文面は、作ったときの名前（static get name() を呼ばない）
  same('class P { x = 1; static get name() { throw new Error("呼ばない"); } }\nconst p = new P();\nconsole.log(p.x);');
  same('class P { static get name() { throw new Error("呼ばない"); } }\nclass Q extends P {}\nnew Q();\nconsole.log("ok");');
  same('class P { static get name() { return "X"; } }\ntry { P(); } catch (e) { console.log(e.message); }');
  same('class P { #m() {} static get name() { return "X"; } constructor(o) { return o; } }\nclass Q extends P { constructor(o) { super(o); } }\nconst o = {};\nnew Q(o);\ntry { new Q(o); } catch (e) { console.log(e.message); }');
  same('const C = class { static name = "Y"; };\ntry { C(); } catch (e) { console.log(e.message, C.name); }');
  same('for (const k of ["log", "info", "warn", "error", "debug", "dir", "table", "group", "groupCollapsed", "groupEnd", "count", "countReset", "assert", "dirxml"]) console.log(k, console[k].name, console[k].length);');
  same('console.log(console.log);\nconsole.log([console.group]);');
});

test('P5-012：ジェネレーターの中のクラスの計算したフィールド名・メソッド名の yield は、クラスを書いた所で止まり、送った値が名前になる（本物と同じ出力・変数の状態の変化）', () => {
  const src = [
    'function* g() {',
    '  class C { [yield 1] = 1; static [yield 2] = 2; [yield 3]() { return 3; } }',
    '  return C;',
    '}',
    'const it = g();',
    'console.log(it.next().value);',
    "console.log(it.next('a').value);",
    "console.log(it.next('b').value);",
    "const r = it.next('c');",
    'const o = new r.value();',
    'console.log(r.done, o.a, r.value.b, o.c());',
  ].join('\n');
  const real = runNodeReal(src);
  assert.deepEqual(real.logs.map(l => l.text), ['1', '2', '3', 'true 1 2 3']);
  assert.deepEqual(runNext(src).logs, real.logs);
  const names = topLevelNames(src);
  assert.deepEqual(stateChanges(runNext(src).trace, names, stopPoints(parse(src))), nodeStates(src, names.globals).changes);
});

compareTest('P7-001：Array.fromAsync を自前の Promise とジョブの列で動かす（反復子・async 反復子・配列のような物・写す関数・拒否・閉じる・順）', (same) => {
  const r = 'const r = (tag, p) => p.then((a) => console.log(tag, a), (e) => console.log(tag, e.constructor.name, e.message));\n';
  same('Array.fromAsync([1, Promise.resolve(2), 3]).then((a) => console.log(a));');
  same('async function* g() { yield 1; yield Promise.resolve(5); yield 2; }\nArray.fromAsync(g(), (x, i) => x * 10 + i).then((a) => console.log(a));');
  same("Array.fromAsync({ length: 2, 0: 'x', 1: Promise.resolve('y') }).then((a) => console.log(a));\nArray.fromAsync({ length: '2', 0: 1 }).then((a) => console.log(a));\nArray.fromAsync(5).then((a) => console.log(a));\nArray.fromAsync('ab').then((a) => console.log(a));");
  same('Array.fromAsync(new Set([1, 2]), async (x) => x + 1).then((a) => console.log(a));\nArray.fromAsync([1, 2], function (x) { return this.k + x; }, { k: 100 }).then((a) => console.log(a));');
  // 順（ジョブの数）：ほかの Promise の連なりと混ぜる
  same([
    'const log = console.log;',
    "Array.fromAsync([1, Promise.resolve(2), 3]).then((a) => log('A', a));",
    'async function* g() { yield 1; yield Promise.resolve(5); }',
    "Array.fromAsync(g(), (x, i) => x * 10 + i).then((a) => log('B', a));",
    "Array.fromAsync({ length: 2, 0: 'x', 1: Promise.resolve('y') }).then((a) => log('C', a));",
    "Array.fromAsync(new Set([1, 2]), async (x) => x + 1).then((a) => log('D', a));",
    "Array.fromAsync([Promise.reject(new Error('no'))]).catch((e) => log('G', e.message));",
    "Array.fromAsync(5).then((a) => log('M', a));",
    "Promise.resolve().then(() => log('t1')).then(() => log('t2')).then(() => log('t3')).then(() => log('t4'));",
    "log('sync end');",
  ].join('\n'));
  // 例外は返す Promise の拒否（文面は本物と同じ）
  same(`${r}r('a', Array.fromAsync(undefined));\nr('n', Array.fromAsync(null));\nr('e', Array.fromAsync([1], 5));\nr('f', Array.fromAsync([1], {}));`);
  same(`${r}r('b', Array.fromAsync({ [Symbol.asyncIterator]: 1 }));\nr('c', Array.fromAsync({ [Symbol.iterator]: 1 }));\nr('d', Array.fromAsync({ [Symbol.asyncIterator]() { return 1; } }));\nr('d2', Array.fromAsync({ [Symbol.iterator]() { return 1; } }));`);
  same(`${r}r('e2', Array.fromAsync({ [Symbol.asyncIterator]() { return { next() { return 'x'; } }; } }));\nr('e3', Array.fromAsync({ [Symbol.iterator]() { return { next() { return 'x'; } }; } }));`);
  // 写す関数の例外・拒否で取り出し役を閉じる（return() を待つ）
  same([
    r,
    "const it = { [Symbol.iterator]() { let i = 0; return { next() { i++; return { value: i, done: i > 3 }; }, return() { console.log('closed'); return {}; } }; } };",
    "r('i', Array.fromAsync(it, (x) => { if (x === 2) throw new Error('map'); return x; }));",
    "async function* g2() { try { yield 1; yield 2; } finally { console.log('g2 finally'); } }",
    "r('n', Array.fromAsync(g2(), async (x) => { throw new Error('m2'); }));",
  ].join('\n'));
  // this がコンストラクターなら new C()・new C(長さ)（同期の部分で作る）。でなければ配列。.call・.apply・Reflect.apply も同じ
  same([
    r,
    "class C2 { constructor(...a) { console.log('C2 ctor', a); } }",
    "r('j', Array.fromAsync.call(C2, [1, 2]).then((a) => [a instanceof C2, a.length, a[0]]));",
    "r('k', Reflect.apply(Array.fromAsync, C2, [{ length: 1, 0: 9 }]).then((a) => [a instanceof C2, a.length]));",
    "r('h', Array.fromAsync.call(() => {}, [1]));",
    "r('o', Array.fromAsync.apply(5, [[1]]));",
    'const frozen = Object.freeze([]);',
    "r('x', Array.fromAsync.call(function () { return frozen; }, [1]));",
    'const p = Array.fromAsync([]);',
    'console.log(p instanceof Promise, Object.prototype.toString.call(p), Array.fromAsync.length, Array.fromAsync.name);',
  ].join('\n'));
  // 本物（V8）は、next() が投げた・拒否された・結果が物でないときも取り出し役を閉じてから拒否する（閉じるのを待つ分、順が遅れる）
  const order = (items) => `${r}let i = 0;\nconst tick = () => { if (i < 6) { console.log('t' + (++i)); Promise.resolve().then(tick); } };\nr('R', Array.fromAsync(${items}));\nPromise.resolve().then(tick);`;
  const ret = "return() { console.log('ret'); return {}; }";
  same(order('[Promise.reject(new Error("no"))]'));
  same(order(`{ [Symbol.iterator]() { return { next() { throw new Error('no'); }, ${ret} }; } }`));
  same(order(`{ [Symbol.iterator]() { return { next() { return { value: Promise.reject(new Error('no')), done: false }; }, ${ret} }; } }`));
  same(order(`{ [Symbol.asyncIterator]() { return { next() { return Promise.reject(new Error('no')); }, ${ret} }; } }`));
  same(order(`{ [Symbol.asyncIterator]() { return { next() { throw new Error('no'); }, ${ret} }; } }`));
  same(order(`{ [Symbol.asyncIterator]() { return { next() { return 1; }, ${ret} }; } }`));
  same(order(`{ [Symbol.iterator]() { return { next() { return 1; }, ${ret} }; } }`));
  same(order("{ length: 1, 0: Promise.reject(new Error('no')) }"));
  same(order('[1], () => Promise.reject(new Error("no"))'));
  // 閉じるときの return() の例外・拒否は捨て、元の例外で拒否する（仕様どおり）。本物の Node 22.23 は、どちらも返す Promise が決まらない
  // （return() が拒否すると、プロセスも終わらない。V8 の不具合とみられ、本物とは比べられない）ので、新しいエンジンだけで確かめる
  for (const end of ["throw new Error('ret');", "return Promise.reject(new Error('ret'));"]) {
    const src = order(`{ [Symbol.asyncIterator]() { return { next() { throw new Error('no'); }, return() { ${end} } }; } }`);
    assert.deepEqual(runNext(src).logs.map(l => l.text).filter(t => t.startsWith('R')), ['R Error no']);
  }
  // await の中から
  same('(async () => {\n  const a = await Array.fromAsync([1, 2]);\n  console.log(a);\n  try { await Array.fromAsync(null); } catch (e) { console.log(e.message); }\n})();');
  // 捕まえない拒否は、捕まえなかった例外としてプログラムを止める
  same("Array.fromAsync([1], 1);\nsetTimeout(() => console.log('not reached'), 0);");
});

compareTest('P7-004：structuredClone（Map・Set・Date・RegExp・循環・Error・クラスのインスタンス・transfer・写せない物の DataCloneError）', (same) => {
  const t = 'const t = (f) => { try { console.log(f()); } catch (e) { console.log(e.constructor.name, e.name, e.message, e.code, e instanceof Error); } };\n';
  same([
    "const o = { a: 1, m: new Map([[1, { x: 2 }]]), s: new Set([1, 2]), d: new Date(0), r: /ab+c/gi, n: [1, , 3], w: [Object(1), Object('s'), Object(true)] };",
    'o.self = o;',
    'const b = structuredClone(Object(2n)); console.log(typeof b, b.valueOf(), b instanceof BigInt);',
    'const c = structuredClone(o);',
    'console.log(c, c.self === c, c.m !== o.m, c.d instanceof Date, c.d.getTime(), c.r.flags, c.n.length, 1 in c.n);',
    'const shared = { k: 1 }; const two = structuredClone([shared, shared]); console.log(two[0] === two[1], two[0] !== shared);',
    "const arr = [1, 2]; arr.p = 'q'; console.log(structuredClone(arr), structuredClone(new Array(3)));",
    'const re = /x/g; re.lastIndex = 3; console.log(structuredClone(re).lastIndex);',
    'console.log(structuredClone(1), structuredClone(undefined), structuredClone(null), structuredClone(10n), structuredClone("s"), structuredClone(NaN));',
    'console.log(structuredClone(new Date(NaN)), structuredClone(Object.assign(Object.create(null), { z: 1 })));',
  ].join('\n'));
  // クラスのインスタンスはプロトタイプを失う（getter・#private は写さない。自分の列挙できるキーだけ）。getter は 1 回呼ぶ
  same([
    'class P { #h = 9; constructor() { this.x = 1; } get y() { return 2; } }',
    'const p = structuredClone(new P());',
    'console.log(p, p instanceof P, Object.getPrototypeOf(p) === Object.prototype);',
    "console.log(structuredClone({ get g() { console.log('getter'); return 3; } }));",
    "const o = { [Symbol('k')]: 1, a: 2 }; Object.defineProperty(o, 'h', { value: 3 }); console.log(structuredClone(o));",
    'class M extends Map {} const m = structuredClone(new M([[1, 2]])); console.log(m, m instanceof M, m instanceof Map);',
    'console.log(structuredClone(Math), structuredClone(JSON));',
  ].join('\n'));
  // Error の類：名前で決まる（派生クラス・名前を変えた物）。message・cause を写し、ほかのプロパティは写さない
  same([
    "const e = structuredClone(new RangeError('bad')); console.log(e instanceof RangeError, e.name, e.message, e === e);",
    "class E2 extends TypeError {} const e2 = new E2('x'); e2.extra = 1; const c2 = structuredClone(e2); console.log(c2.constructor.name, c2.extra, c2.name, c2 instanceof E2);",
    "const e3 = new Error('y'); e3.name = 'Custom'; console.log(structuredClone(e3).name);",
    "const e4 = new Error('y'); e4.name = 'SyntaxError'; console.log(structuredClone(e4).constructor.name);",
    "const e5 = new Error('q'); e5.message = 5; console.log(structuredClone(e5).message, structuredClone(new Error()).hasOwnProperty('message'));",
    "const e6 = structuredClone(new Error('z', { cause: { n: 1 } })); console.log(Object.keys(e6), e6.cause, Object.getOwnPropertyDescriptor(e6, 'cause').enumerable);",
    "const e7 = new Error('s'); console.log(structuredClone(e7).stack === e7.stack);",
  ].join('\n'));
  // 写せない物（本物と同じ DataCloneError の文面。関数は表のソース）
  same([
    t,
    't(() => structuredClone(function foo() { return 1; }));',
    't(() => structuredClone({ a: { b: () => 1 } }));',
    't(() => structuredClone(class K {}));',
    "t(() => structuredClone([1, Symbol('q')]));",
    't(() => structuredClone(new WeakMap()));',
    't(() => structuredClone(new WeakSet()));',
    't(() => structuredClone(Promise.resolve(1)));',
    't(() => structuredClone((function* () {})()));',
    't(() => structuredClone((async function* () {})()));',
    't(() => structuredClone(new Map([[() => 1, 1]])));',
    "const big = { f() { return 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'; } };",
    't(() => structuredClone(big));',
    "try { structuredClone(() => 1); } catch (e) { console.log(e instanceof DOMException, String(e), Object.prototype.toString.call(e), Object.keys(e)); }",
  ].join('\n'));
  // 引数と transfer
  same([
    t,
    't(() => structuredClone());',
    't(() => structuredClone(1, 5));',
    "t(() => structuredClone(1, 'x'));",
    't(() => structuredClone(1, null));',
    't(() => structuredClone(1, { transfer: undefined }));',
    't(() => structuredClone(1, { transfer: [] }));',
    't(() => structuredClone(1, { transfer: 5 }));',
    't(() => structuredClone(1, { transfer: null }));',
    't(() => structuredClone(1, { transfer: [1] }));',
    't(() => structuredClone(1, { transfer: [{}] }));',
    'console.log(typeof structuredClone, structuredClone.name, structuredClone.length);',
  ].join('\n'));
  // 捕まえなかった DataCloneError（行と文面）
  same('const a = 1;\nstructuredClone({ f() {} });');
});
compareTest('P7-005：Intl（NumberFormat・DateTimeFormat・Collator・PluralRules・RelativeTimeFormat・ListFormat・Segmenter など。ロケールと時間帯を書いた形）', (same) => {
  // format の書き方
  same([
    "console.log(new Intl.NumberFormat('en-US').format(1234567.891));",
    "console.log(new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' }).format(12345));",
    "console.log(new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(1234.5));",
    "console.log(Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(3.14159), new Intl.NumberFormat('en').format(12345678901234567890n));",
    "const nf = new Intl.NumberFormat('en-US'); console.log([1, 2000, 30000].map(nf.format));",
    "console.log(new Intl.NumberFormat('en-US', { notation: 'compact' }).formatToParts(12345));",
    "console.log(new Intl.NumberFormat('en', { style: 'unit', unit: 'kilometer-per-hour' }).format(50), new Intl.NumberFormat('en-US').resolvedOptions());",
    "console.log((1234.5).toLocaleString('en-IN'), (1234.5).toLocaleString('de-DE', { minimumFractionDigits: 2 }));",
    "console.log(new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'full', timeStyle: 'long' }).format(new Date(Date.UTC(2024, 0, 15, 12, 30))));",
    "console.log(new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(0)));",
    "console.log(new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).formatToParts(new Date(0)));",
    "console.log(new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).formatRange(new Date(0), new Date(86400000 * 3)));",
    "console.log(new Intl.DateTimeFormat('en', { timeZone: 'UTC' }).resolvedOptions(), new Date(0).toLocaleString('en-US', { timeZone: 'UTC' }));",
    "console.log([new Date(0)].map(new Intl.DateTimeFormat('ja', { timeZone: 'UTC' }).format), new Intl.DateTimeFormat('en', { timeZone: 'UTC' }).format('x'));",
    "const pr = new Intl.PluralRules('en-US'); console.log([0, 1, 2].map(n => pr.select(n)), new Intl.PluralRules('en-US', { type: 'ordinal' }).select(22));",
    "const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }); console.log(rtf.format(-1, 'day'), rtf.format(2, 'week'), new Intl.RelativeTimeFormat('ja').format(3, 'hours'));",
    "console.log(new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(['a', 'b', 'c']), new Intl.ListFormat('ja', { type: 'disjunction' }).format(['りんご', 'みかん']));",
    "const seg = new Intl.Segmenter('en', { granularity: 'word' }); console.log([...seg.segment('Hello, world!')].filter(s => s.isWordLike).map(s => s.segment));",
    "console.log([...new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment('👨‍👩‍👧あ')].length);",
    "for (const s of new Intl.Segmenter('en', { granularity: 'sentence' }).segment('Hi. Bye.')) console.log(s);",
    "console.log(new Intl.DisplayNames(['en'], { type: 'region' }).of('JP'), Intl.getCanonicalLocales(['EN-us']), Intl.supportedValuesOf('currency').length > 100);",
    "console.log(new Intl.Locale('ja-Jpan-JP').language, String(new Intl.Locale('en', { region: 'US' })));",
  ].join('\n'));
  // Collator#compare を sort に渡す形
  same([
    "const c = new Intl.Collator('de'); console.log(['z', 'ä', 'a', 'Z'].sort(c.compare));",
    "console.log(['b', 'a', 'C'].sort(new Intl.Collator('en', { sensitivity: 'base' }).compare));",
    "console.log(['item10', 'item2', 'item1'].sort(new Intl.Collator(undefined, { numeric: true }).compare));",
    "console.log(['b', 'a'].sort((x, y) => x.localeCompare(y, 'en')));",
  ].join('\n'));
  // console.log の書き方・名前・継ぐ形
  same([
    'console.log(new Intl.NumberFormat(), new Intl.DateTimeFormat(), new Intl.Collator(\'en\'), new Intl.PluralRules(\'en\'));',
    "console.log(new Intl.RelativeTimeFormat('en'), new Intl.ListFormat('en'), new Intl.Segmenter('en'));",
    'console.log(Intl, typeof Intl, Object.prototype.toString.call(Intl), Object.getOwnPropertyNames(Intl));',
    'console.log(Intl.NumberFormat, Intl.DateTimeFormat, Intl.DateTimeFormat.prototype, Intl.Segmenter);',
    "console.log(Intl.DateTimeFormat.supportedLocalesOf(['en-US', 'xx']), Intl.DateTimeFormat.length, Intl.DateTimeFormat.name, String(Intl.DateTimeFormat));",
    "console.log(Intl.DateTimeFormat === Intl.DateTimeFormat.prototype.constructor, Object.prototype.toString.call(Intl.DateTimeFormat('en')));",
    "const d = Intl.DateTimeFormat('en', { timeZone: 'UTC' }); console.log(d instanceof Intl.DateTimeFormat, d.format(0), d.formatToParts(0).length);",
    "const g = new Intl.DateTimeFormat('en').format; console.log(JSON.stringify(g.name), g.length, typeof g, g === new Intl.DateTimeFormat('en').format);",
    "const f = new Intl.NumberFormat('en'); console.log(f.format === f.format, typeof f.format, f.format.name);",
    "class MyFmt extends Intl.NumberFormat { hi() { return this.format(1e6); } } console.log(new MyFmt('en').hi());",
    "class F extends Intl.DateTimeFormat { constructor() { super('en', { timeZone: 'UTC', year: 'numeric' }); } } const ff = new F(); console.log(ff, ff.format(0), ff instanceof Intl.DateTimeFormat);",
  ].join('\n'));
  // 例外（本物と同じ文面）
  const t = 'const t = (f) => { try { console.log(f()); } catch (e) { console.log(e.name, e.message); } };\n';
  same(t + [
    "t(() => new Intl.NumberFormat('en', { style: 'currency' }));",
    't(() => Intl.Collator.prototype.compare.call({}));',
    "t(() => new Intl.DateTimeFormat('en', { timeZone: 'Nowhere/City' }));",
    "t(() => new Intl.RelativeTimeFormat('en').format(1, 'parsec'));",
    't(() => Intl.DateTimeFormat.prototype.format);',
    't(() => Intl.DateTimeFormat.prototype.formatToParts.call({}, 0));',
    "t(() => new Intl.DateTimeFormat('en', { timeZone: 'UTC' }).format(8.64e15 + 1));",
  ].join('\n'));
  same("let a = 1;\nnew Intl.NumberFormat('!!bad');");
});

test('P7-005：Intl.DateTimeFormat の format()・formatToParts() に日時を渡さないと、仮の時計の「今」を書く（引数のない new Date() と同じ。ADR-105 の決定 3）', () => {
  const r = runNext([
    "const o = { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium' };",
    'const dtf = new Intl.DateTimeFormat(\'en\', o);',
    'const show = () => { const now = new Date(); console.log(dtf.format() === now.toLocaleString(\'en\', o), JSON.stringify(dtf.formatToParts()) === JSON.stringify(dtf.formatToParts(now)),dtf.format(undefined) === dtf.format(Date.now())); };',
    'show();',
    'setTimeout(show, 3_600_000);',   // 1 時間後（本当には待たない）。ホストの時計なら違う時刻になる
  ].join('\n'));
  assert.equal(r.error, null);
  assert.deepEqual(r.logs.map((l) => l.text), ['true true true', 'true true true']);
  // 実行ごとに別の Intl（利用者が足したプロパティは次の実行に残らない）
  assert.deepEqual(runNext("Intl.mine = 1; Intl.DateTimeFormat.mine = 2; console.log(Intl.mine, Intl.DateTimeFormat.mine);").logs.map((l) => l.text), ['1 2']);
  assert.deepEqual(runNext('console.log(Intl.mine, Intl.DateTimeFormat.mine, globalThis.Intl.mine);').logs.map((l) => l.text), ['undefined undefined undefined']);
});

compareTest('P7-006：型付き配列・ArrayBuffer・DataView・TextEncoder・TextDecoder（書き方・コールバック・例外）', (same) => {
  const t = 'const t = (f) => { try { console.log(f()); } catch (e) { console.log(e.constructor.name, e.message); } };\n';
  // console.log の書き方（長さ・グループ・BigInt・入れ子・自分の欄・空・継いだクラス）
  same([
    'const u = new Uint8Array([1, 2, 300]);',
    'console.log(u, [u], { u });',
    'console.log(new Float64Array(2), new BigInt64Array([1n, -2n]), new BigUint64Array(1), new Float32Array([1.5, -0]));',
    'console.log(new Int16Array(30).map((x, i) => i * 3));',
    'console.log(new Uint8Array(200));',
    'const sub = u.subarray(1); sub.x = 1; console.log(sub);',
    'console.log(new Uint8Array(0), new ArrayBuffer(0), new Int8Array([-1]), new Uint8ClampedArray([300, -5]), new Uint16Array(1), new Int32Array(1), new Uint32Array([-1]));',
    'class B extends Uint8Array {} console.log(new B(2), new B(0));',
    'console.log(String(u), `${new Float32Array([1.5, 0.1])}`, Object.prototype.toString.call(u), typeof Uint8Array, u.length, u.BYTES_PER_ELEMENT);',
    'console.log({ a: { b: { c: { d: new Uint8Array(2) } } } });',
  ].join('\n'));
  // ArrayBuffer・DataView
  same([
    'const buf = new ArrayBuffer(4); console.log(buf);',
    'const dv = new DataView(buf, 1); dv.setUint8(0, 255); dv.setInt16(1, -2); console.log(dv, dv.getInt16(1), dv.getUint8(0));',
    'const v = new Uint8Array(buf); console.log(v, buf.byteLength, buf.slice(1, 3));',
    'console.log(new ArrayBuffer(60));',
    'const big = new ArrayBuffer(120); console.log(big);',
    'const ab = new ArrayBuffer(2); ab.tag = 1; console.log(ab);',
    'console.log(new Float64Array([1, 2]).buffer, new DataView(new ArrayBuffer(8)).getFloat64(0));',
    'console.log([new ArrayBuffer(1)], { d: new DataView(new ArrayBuffer(1)) });',
  ].join('\n'));
  // コールバックを取るメソッド（評価器の関数を呼ぶ）・反復・from・of
  same([
    'const a = Int32Array.from([3, 1, 2], (x) => x * 10);',
    'a.forEach((x, i, arr) => console.log(i, x, arr === a));',
    'console.log(a.filter(x => x > 10), a.reduce((s, x) => s + x, 0), a.find(x => x > 15), a.some(x => x < 0), a.every(x => x > 0));',
    'console.log(a.sort(), a.slice().sort((x, y) => y - x), [...a], Array.from(a), Uint8Array.of(1, 2));',
    'for (const x of new Uint8Array([7, 8])) console.log(x);',
    'console.log(a.indexOf(20), a.includes(30), a.join("-"), a.at(-1), a.toReversed(), a.with(0, 5), a.toSorted((x, y) => y - x));',
    'const f = new Float64Array(3); f.set([1, 2], 1); f.fill(9, 0, 1); console.log(f, f.findLast(x => x < 9), f.findIndex(x => x === 2));',
    'console.log(Object.keys(new Uint8Array(2)), JSON.stringify(new Uint8Array([1, 2])), JSON.stringify({ b: new ArrayBuffer(1) }));',
  ].join('\n'));
  // TextEncoder・TextDecoder
  same([
    'const enc = new TextEncoder(); const bytes = enc.encode("あa");',
    'console.log(enc, new TextDecoder(), enc.encoding, bytes);',
    'console.log(new TextDecoder().decode(bytes), new TextDecoder("utf-8", { fatal: true }).fatal);',
    'const r = enc.encodeInto("xyz", new Uint8Array(2)); console.log(r);',
    'console.log(new TextDecoder().decode(new Uint8Array([0xff])), new TextDecoder().decode());',
  ].join('\n'));
  // 例外（本物と同じ文面）
  same([
    t,
    'const sb = new ArrayBuffer(3); const sv = new Uint8Array(sb, 1); sv[0] = 5; sv.x = 1; class SubU extends Uint8Array {}',
    'const sc = structuredClone({ sb, sv, d: new DataView(sb, 2), s: new SubU(1), f: new BigInt64Array([3n]) });',
    'console.log(sc, sc.sv.buffer === sc.sb, sc.d.buffer === sc.sb, sc.sb !== sb, sc.s instanceof SubU);',
    'const nu = new Uint8Array([1]); Object.setPrototypeOf(nu, null); console.log(nu);',
    't(() => new Uint8Array(-1));',
    't(() => Uint8Array());',
    't(() => new DataView(new ArrayBuffer(1)).getInt16(0));',
    't(() => new BigInt64Array([1]));',
    't(() => new Uint8Array([1]).map(5));',
    't(() => new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array([0xff])));',
    't(() => new TextDecoder("nope"));',
    't(() => new Uint8Array(new ArrayBuffer(3), 0, 4));',
    't(() => { new Uint8Array([1, 2]).forEach((x) => { if (x === 2) throw new Error("in " + x); }); });',
  ].join('\n'));
});

compareTest('P7-007：URL・atob/btoa・crypto・AbortController・Iterator・setImmediate（書き方・コールバック・順・例外）', (same) => {
  const t = 'const t = (f) => { try { console.log(f()); } catch (e) { console.log(e.name, e.code, e.message); } };\n';
  // URL・URLSearchParams（書き方・コールバック・例外）
  same([
    t,
    'const u = new URL("https://user:pw@example.com/a?x=1#h"); u.searchParams.set("y", "2");',
    'console.log(u, [u.searchParams], { p: new URLSearchParams() }, JSON.stringify({ u }), URL.canParse("nope"));',
    'new URLSearchParams("a=1&b=2").forEach(function (v, k, self) { console.log(k, v, self.size, this); }, "ctx");',
    't(() => new URL("nope"));',
    't(() => atob("*"));',
    't(() => btoa("あ"));',
    'console.log(btoa("hi"), atob("aGk="), typeof crypto.randomUUID(), crypto, Object.keys(crypto));',
    't(() => crypto.getRandomValues(new Float64Array(1)));',
    'const g = crypto.getRandomValues; t(() => g(new Uint8Array(1)));',
  ].join('\n'));
  // AbortController・AbortSignal（リスナーは abort() の中で呼ぶ。timeout は仮の時計）
  same([
    t,
    'const c = new AbortController(); console.log(c, AbortSignal.abort());',
    'c.signal.addEventListener("abort", (ev) => console.log("listener", ev.type, c.signal.reason.message));',
    'c.abort(); console.log(c.signal.aborted, c.signal.reason.name);',
    't(() => c.signal.throwIfAborted());',
    't(() => AbortSignal.timeout("x"));',
    't(() => AbortSignal.timeout(-1));',
    'const s = AbortSignal.timeout(20); s.onabort = () => console.log("timeout", s.reason.name, s.reason.message);',
    'setTimeout(() => console.log("later"), 30);',
    'const once = AbortSignal.timeout(10); once.onabort = () => console.log("never");',   // unref：ほかに待つものがなければ動かない
  ].join('\n'));
  // Iterator（ジェネレーター・利用者の反復子・Iterator.from・継いだクラス）
  same([
    t,
    'function* gen() { yield 1; yield 2; yield 3; }',
    'console.log(gen().map((x) => x * 10).filter((x) => x > 10).toArray(), gen().drop(1).toArray(), gen() instanceof Iterator);',
    'gen().forEach((x) => console.log("each", x)); console.log(gen().some((x) => x > 2), gen().find((x) => x > 1), gen().flatMap((x) => [x, x]).toArray());',
    'console.log(Iterator.from({ i: 0, next() { return { done: this.i > 1, value: this.i++ }; } }).toArray(), gen().map((x) => x));',
    'class C extends Iterator { next() { return { done: true }; } } console.log(new C().toArray(), [...new C()]);',
    't(() => new Iterator());',
    't(() => Iterator.from(5));',
    't(() => gen().map(1));',
    't(() => gen().take(-1));',
  ].join('\n'));
  // setImmediate（タイマー・マイクロタスクとの順。本物で順が決まる所だけ）
  same([
    't0 = setTimeout(() => {',
    '  setTimeout(() => console.log("timeout"), 0);',
    '  setImmediate(function (a, b) { console.log("immediate", a, b, this.hasRef()); Promise.resolve().then(() => console.log("micro")); }, 1, 2);',
    '  setImmediate(() => console.log("immediate 2"));',
    '  clearImmediate(setImmediate(() => console.log("cleared")));',
    '  clearImmediate();',
    '}, 5);',
    'setImmediate(() => { console.log("first"); setImmediate(() => console.log("nested")); });',
    'setImmediate(() => console.log("unref")).unref();',
    'console.log(typeof setImmediate(() => {}).ref().hasRef(), Object.prototype.toString.call(setImmediate(() => {})));',
    'try { setImmediate(1); } catch (e) { console.log(e.code, e.message); }',
  ].join('\n'));
});

test('P7-007：performance.now は仮の時計・まだ用意していない名前', () => {
  const r = runPlain([
    'const t0 = performance.now(); const d0 = Date.now();',
    'setTimeout(() => console.log(performance.now() - t0, Date.now() - d0, typeof performance.timeOrigin, performance), 100);',
    'setImmediate(() => console.log(performance.now() - t0));',
  ].join('\n'));
  assert.deepEqual(r.logs.map(l => l.text), ['0', '100 100 number Performance {}']);
  for (const [src, name] of [['performance.mark("a")', 'performance.mark'], ['crypto.subtle', 'crypto.subtle'], ['Buffer', 'Buffer']]) {
    const e = runPlain(src).error;
    assert.equal(e.name, 'UnsupportedError', src);
    assert.match(e.message, new RegExp(name.replace('.', '\\.')), src);
  }
});

test('P7-008：console.time・timeEnd・timeLog（数の所を除いて本物と同じ。ないラベル・同じラベルの警告・group の字下げ・nextTick の順）', () => {
  // 本物の時間とプロセスの番号は毎回違うので、数の所を除いて比べる
  const norm = (r) => ({
    logs: r.logs.map(l => ({ level: l.level, text: l.text.replace(/\(node:\d+\)/g, '(node:N)').replace(/: [\d.:]+(ms|s| \([hm:s.]+\))/g, ': T') })),
    error: r.error,
  });
  for (const src of [
    [
      'console.time(); console.timeLog(undefined, "a", { x: 1 }, "%d"); console.timeEnd();',
      'console.timeEnd("nope"); console.timeLog("nope2");',
      'console.time("x"); console.time("x"); console.log("after"); console.timeEnd("x"); console.timeEnd("x");',
      'console.time({ toString() { return "obj"; } }); console.timeEnd("obj");',
      'try { console.time(Symbol("s")); } catch (e) { console.log(e.name, e.message); }',
      'Promise.resolve().then(() => console.log("micro"));',
      'setTimeout(() => console.log("timeout"));',
      'console.log(console.time.name, console.time.length, console.timeEnd.length, console.timeLog.length, console.time("y"), console.timeEnd("y"));',
    ].join('\n'),
    [
      'console.group("g");',
      'console.timeEnd("a");',
      'Promise.resolve().then(() => { console.timeEnd("b"); console.log("m1"); }).then(() => console.log("m2"));',
      'setTimeout(() => { console.timeLog("c"); Promise.resolve().then(() => console.log("m3")); console.log("t"); console.groupEnd(); }, 20);',
      'Promise.reject(new Error("r")); console.time("%s");console.time("%s");',
    ].join('\n'),
  ]) {
    const real = norm(runNodeReal(src));
    assert.deepEqual(norm(runPlain(src)), real, src);
    assert.deepEqual(norm(runNext(src)), real, `記録すると違う：${src}`);
  }
});

test('P7-008：console.time の時間は仮の時計（書き方は Node の formatTime）', () => {
  const r = runPlain([
    'console.time(); console.time("t");',
    'setTimeout(() => console.timeLog("t", "x"), 1500);',
    'setTimeout(() => console.timeLog("t"), 61000);',
    'setTimeout(() => { console.timeEnd("t"); console.timeEnd(); }, 3725123);',
    'console.timeEnd("default");',
  ].join('\n'));
  assert.deepEqual(r.logs.map(l => l.text), [
    'default: 0ms', 't: 1.500s x', 't: 1:01.000 (m:ss.mmm)', 't: 1:02:05.123 (h:mm:ss.mmm)',
    "(node:1000) Warning: No such label 'default' for console.timeEnd()\n(Use `node --trace-warnings ...` to show where the warning was created)",
  ]);
  for (const [ms, text] of [[0, '0ms'], [0.5, '0.5ms'], [1.23456, '1.235ms'], [999.9996, '1000ms'], [1000, '1.000s'],
    [59999.9996, '60.000s'], [60000, '1:00.000 (m:ss.mmm)'], [63000.5, '1:03.001 (m:ss.mmm)'], [3600000, '1:00:00.000 (h:mm:ss.mmm)'],
    [36005000, '10:00:05.000 (h:mm:ss.mmm)']]) {
    assert.equal(formatTime(ms), text, String(ms));
  }
});

// すべての罠を数える Proxy（罠の名前を log に残す）。記録して動かしても（変数の写し・console.log・例外の見分け）、本物と同じ回数だけ罠を呼ぶ
const SPY = `const log = [];
const spy = (t, name) => new Proxy(t, Object.fromEntries(['get', 'set', 'has', 'deleteProperty', 'ownKeys', 'getOwnPropertyDescriptor', 'defineProperty',
  'getPrototypeOf', 'setPrototypeOf', 'isExtensible', 'preventExtensions', 'apply', 'construct'].map((k) => [k, (...a) => {
  log.push(name + ':' + k + (typeof a[1] === 'string' ? ' ' + a[1] : '')); return Reflect[k](...a); }])));
const flush = (label) => { console.log(label, log.join(',')); log.length = 0; };
`;

compareTest('Proxy の罠を本物と同じ順・回数で呼ぶ。写し・console.log・例外の見分けは罠を呼ばない（ADR-107 の B6。P7-009）', (same) => {
  same(SPY + "const o = spy({ a: 1 }, 'o');\nfor (const k in o) console.log(k);\nflush('forin');\nconsole.log(o, [o]);\nflush('log');\nconsole.log('%s|%o', o, 1);\nflush('%s');");
  same(SPY + "const o = spy({ a: 1 }, 'o');\nconsole.log(Object.keys(o), JSON.stringify(o), { ...o }, 'a' in o);\nflush('ops');\ndelete o.a; o.b = 2;\nflush('write');");
  same(SPY + "const o = spy({ a: 1 }, 'o');\ntry { structuredClone(o); } catch (e) { console.log(e.name, e.message); }\ntry { structuredClone({ x: [o] }); } catch (e) { console.log(e.message); }\nflush('clone');");
  same(SPY + "const o = spy({ a: 1 }, 'o');\ntry { throw o; } catch (e) { console.log(e === o); }\nconst c = Object.create(o);\ntry { throw c; } catch (e) { console.log(c.a); }\nconst lit = { __proto__: o, z: 1 };\nconsole.log(lit.z);\nflush('throw');");
  same(SPY + "class A { constructor(v) { this.v = v; } }\nconst PA = spy(A, 'A');\nconst a = new PA(1);\nflush('new');\nclass B extends PA {}\nflush('extends');\nconst b = new B(2);\nflush('newB');\nconsole.log(a.v, b.v, b instanceof A, typeof PA);\nflush('instanceof');");
  same(SPY + "const f = spy(function g(x) { return x * 2; }, 'f');\nconsole.log(f(5), f.call(null, 1));\nflush('call');\nconst C = spy(class { constructor() { this.k = 1; } }, 'C');\nconsole.log(new C().k, Reflect.construct(C, []).k);\nflush('construct');");
  // strict で set の罠が false を返した。罠のない Proxy はもとの決まりの文面。鎖の Proxy の罠も同じ文面
  same("'use strict';\nconst t = (f) => { try { f(); } catch (e) { console.log(e.name + ': ' + e.message); } };\n"
    + "t(() => { const p = new Proxy({}, { set() { return false; } }); p.x = 1; });\n"
    + "t(() => { const p = new Proxy({}, { set() { return 0; } }); p[Symbol('s')] = 2; });\n"
    + "t(() => { const p = new Proxy(Object.freeze({ x: 1 }), {}); p.x = 2; });\n"
    + "t(() => { const o = Object.create(new Proxy({}, { set() { return false; } })); o.y = 1; });\n"
    + "const p = new Proxy({}, { set() { return false; } }); (function () { p.q = 1; })(); console.log('ok');");
  // 伸ばせない物に足す（Proxy は、もとに定義する文面）
  same("'use strict';\nconst t = (f) => { try { f(); } catch (e) { console.log(e.name + ': ' + e.message); } };\nt(() => { const p = new Proxy(Object.preventExtensions({}), {}); p.n = 1; });\nt(() => { const o = Object.create(Object.preventExtensions({})); Object.preventExtensions(o); o.n = 1; });\nt(() => { const o = Object.freeze({}); o.n = 1; });\nt(() => { const o = Object.seal({ a: 1 }); o.a = 2; o.b = 1; });\nt(() => { const o = Object.preventExtensions(Object.create(Object.freeze({ r: 1 }))); o.r = 2; });\nt(() => { const o = Object.preventExtensions([]); o.push(1); });\nt(() => { const o = Object.preventExtensions([]); o[0] = 1; });\n");
  // 捕まえなかった Proxy（罠を呼ばない）
  same("const p = new Proxy({ a: 1 }, {});\nthrow p;");
  same("const c = Object.create(new Proxy({}, {}));\nthrow c;");
  same("throw new Proxy(new Proxy([1, 2], {}), {});");
  // Proxy・Proxy.revocable の形と誤り
  same("const { proxy, revoke } = Proxy.revocable(function f() {}, {});\nconsole.log(typeof proxy, typeof revoke, revoke.name, revoke.length);\nrevoke(); revoke();\n"
    + "try { proxy(); } catch (e) { console.log(e.message); }\ntry { new proxy(); } catch (e) { console.log(e.message); }\n"
    + "try { structuredClone(proxy); } catch (e) { console.log(e.message); }\nconsole.log(proxy);\n"
    + "try { new revoke(); } catch (e) { console.log(e.message); }\ntry { new Proxy({}, 1); } catch (e) { console.log(e.message); }");
  // %o は Proxy [ もと, ハンドラー ]（showProxy）。%O・console.log は、もとを書く
  same("const p = new Proxy({ a: 1 }, {});\nconsole.log('%o', p);\nconsole.log('%O', p, [p]);\nconsole.log('%o', new Proxy(new Proxy([1], {}), { get(t, k, r) { return Reflect.get(t, k, r); } }));\n"
    + "const r = Proxy.revocable({}, {});\nr.revoke();\nconsole.log('%o', r.proxy, [r.proxy]);\nconsole.log('%o', { d: { e: { f: { g: { p } } } } });");
  same("class Foo {}\nconst t = (v) => { try { structuredClone(v); } catch (e) { console.log(e.name, e.message); } };\n"
    + "t(new Proxy(new Foo(), {})); t(new Proxy(new Map(), {})); t(new Proxy(() => 1, {})); t(new Proxy(new Proxy([], {}), {})); t(new Proxy(new Date(0), {}));");
});

test('Proxy：取り消した Proxy を投げて捕まえなかった（罠を呼ばずに <Revoked Proxy>。toJSON も落ちない）', async () => {
  const src = 'const r = Proxy.revocable({ a: 1 }, {});\nr.revoke();\nthrow r.proxy;';
  assert.deepEqual(runNext(src).error, { name: null, message: '<Revoked Proxy>', line: null });
  const JS = await import('../src/lib/js-interpreter.js');
  const r = JS.run(src);
  assert.equal(r.error.message, '<Revoked Proxy>');
  assert.deepEqual(r.error.value, { type: 'object', class: null, attrs: {} });
});

test('Proxy：記録して動かしても（変数の写し・値の種類の判定）、罠を本物より多く呼ばない（P7-009）', () => {
  const src = SPY + "const o = spy({ a: 1, n: [1, 2] }, 'o');\nconst c = Object.create(o);\nclass A {}\nconst PA = spy(A, 'A');\nclass B extends PA {}\n"
    + "const r = Proxy.revocable({}, {});\nr.revoke();\nlet x = 1;\nx = 2;\nflush('end');";
  const out = runNext(src);
  assert.equal(out.error, null);
  assert.deepEqual(out.logs.map((l) => l.text), runNodeReal(src).logs.map((l) => l.text));
  assert.deepEqual(out.logs.map((l) => l.text), ['end A:get prototype']);
});

compareTest('本文が { } のアロー関数の後の改行で文を終える（XR-073）：次の行の (・[・テンプレートとつなげない。続けて読むのが正しい形は続ける', (same) => {
  // const の宣言（台帳の例。空行があってもなくても）
  same('const f = x => { console.log(x); }\n[1, 2].forEach(f)');
  same('const f = x => { console.log(x); }\n\n[1, 2].forEach(f)');
  same("const f = () => { console.log('f'); }\n(function () { console.log('iife'); })()\nconsole.log(typeof f);");
  same("const f = () => { console.log('f'); }\n(1 + 2)\nconsole.log(typeof f);");
  same("const f = () => { console.log('f'); }\n[0]\nconsole.log(typeof f);");
  same("const f = () => { console.log('f'); return 1; }\n`t`\nconsole.log(typeof f);");
  // 代入
  same("let f;\nf = x => { console.log('f', x); }\n(1 + 2)\nconsole.log(typeof f);");
  same("let f;\nf = x => { console.log('f', x); }\n[0]\nconsole.log(typeof f);");
  same("let f;\nf = x => { console.log('f', x); return 1; }\n`t`\nconsole.log(typeof f);");
  same("let f, a, b;\nf = x => { console.log('f', x); }\n[a, b] = [1, 2]\nconsole.log(typeof f, a, b);");
  // async のアロー関数
  same("const f = async x => { console.log('f', x); }\n(1 + 2)\nconsole.log(typeof f);");
  same("const f = async () => { console.log('f'); }\n[3, 4].forEach(v => console.log(v))\nconsole.log(typeof f);");
  same("const f = async x => { console.log('f', x); return 1; }\n`t`\nconsole.log(typeof f);");
  // 関数の中・クラスのフィールド・続けて何度も
  same("function h() { const g = x => { console.log('g', x); }\n[5, 6].forEach(g) }\nh();");
  same("class A { m = x => { console.log('m', x); }\n[0] = 7 }\nconst a = new A();\nconsole.log(typeof a.m, a[0]);");
  same("const f = x => { console.log('f', x); }\n(1)\nconst g = x => { console.log('g', x); }\n[2].forEach(g)\nconsole.log(typeof f, typeof g);");
  // 引数の中・同じ行・次の行の . や演算子は、構文エラー（文面も本物と同じ）
  same("const g = v => v;\ng(x => { console.log('f', x); }\n(1))");
  same("const g = v => v;\ng(x => { }\n[0])");
  same('const f = x => { }(1)');
  same('const f = x => { }[0]');
  same('const f = x => { }`t`');
  same('const f = x => { }\n.name');
  same('const f = x => { }\n* 2');
  // 続けて読むのが正しい形は、そのまま続けて読む
  same("const f = function (x) { return ['a', 'b']; }\n[0]\nconsole.log(typeof f);");
  same("const f = function (x) { console.log('called', x); return 9; }\n(1)\nconsole.log(f);");
  same("const b = c => { console.log('b', c); return 8; };\nconst c = 2;\nconst a = b\n(c)\nconsole.log(a);");
  same("const y = z => z * 2, z = 5;\nconst f = x => y\n(z)\nconsole.log(f(0));");
  same("const y = [10, 20], z = 1;\nconst f = x => y\n[z]\nconsole.log(f(0));");
  same("const f = (x => { console.log('f', x); return [7]; })\n(1)\nconsole.log(f);");
});

compareTest('Promise のコールバックの this（XR-063）：普通の関数は globalThis、strict の関数は undefined（反応の記録を見せない）', (same) => {
  const body = "const k = (t) => (t === undefined ? 'undefined' : t === globalThis ? 'globalThis' : 'other');\n"
    + "const f = (n) => function () { console.log(n, k(this)); };\nclass P extends Promise {}\n"
    + "const wait = new Promise((resolve) => { queueMicrotask(resolve); });\nwait.then(f('pending then'));\n"
    + "Promise.resolve().then(f('then'));\nPromise.reject(1).then(null, f('then 2'));\nPromise.reject(1).catch(f('catch'));\n"
    + "Promise.resolve().finally(f('finally'));\nPromise.reject(1).finally(f('finally 2')).catch(() => {});\n"
    + "P.resolve().then(f('subclass'));\nqueueMicrotask(f('queueMicrotask'));\nnew Promise(f('executor'));\n"
    + "const o = { m: f('method'), then2() { return Promise.resolve().then(this.m); } };\no.then2();\n";
  same(body);
  same(`'use strict';\n${body}`);
});

test('フレームの callId（XR-076）：呼び出しごとに違う番号。組み込みから続けて呼ばれても見分けられ、ジェネレーターは再開しても同じ番号', () => {
  /** 一番内側のフレームが変わった所の「名前#番号」の並び */
  const calls = (src) => {
    const out = [];
    for (const e of new JSDebugger(src).trace) {
      const f = e.callStack.at(-1);
      const s = f ? `${f.name}#${f.callId}` : '-';
      if (s !== out.at(-1)) out.push(s);
    }
    return out.filter(s => s !== '-');
  };
  assert.deepEqual(calls('function f(n) { return n * 10; }\n[3, 1].map(f);\nf(1) + f(2);\n'), ['f#1', 'f#2', 'f#3', 'f#4']);
  assert.deepEqual(calls('const g = x => x;\nconst f = n => g(n) + 1;\n[3, 1].map(f);\n'), ['f#1', 'g#2', 'f#1', 'f#3', 'g#4', 'f#3']);
  // 既定値を結ぶとき（呼んだとき）と、本体（next() のたび）は、同じ呼び出し
  assert.deepEqual(calls('function* g(a = 1) { yield a; yield 2; }\nconst it = g();\nit.next();\nit.next();\ng().next();\n'),
    ['g#1', 'g#1', 'g#1', 'g#2', 'g#2']);
  // 本物が作る関数（書かない constructor・フィールドの初期化）も数える
  assert.deepEqual(calls('class A { x = 1; }\nnew A();\nnew A();\n'),
    ['A#1', '<instance_members_initializer>#2', 'A#1', 'A#3', '<instance_members_initializer>#4', 'A#3']);
});
