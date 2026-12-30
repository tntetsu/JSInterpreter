/**
 * engine-parse.test.js — 新しいエンジンの構文の変換（src/engine/parse.js。ADR-101）
 *
 * 正解は 2 つ：AST の形は acorn（ESTree の基準の実装。位置の欄を除いて同じか）、構文エラーは本物の Node（node --check の行と文面）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/engine/parse.js';
import { JSSyntaxError, JSUnsupportedError } from '../src/engine/errors.js';
import { compare } from './tools/ast-diff.js';
import { exprGenerator } from './tools/random-expr.js';
import { nodeCheck } from './tools/node-check.js';

const same = (src) => {
  const r = compare(src);
  assert.ok(r.ok, `${JSON.stringify(src)}\n${JSON.stringify(r.diff).slice(0, 400)}`);
};

test('文・宣言・式の形が acorn と同じ', () => {
  for (const src of [
    'class A extends B { static #x = 1; static async *m(a = 1, ...r) {} get y() {} set y(v) {} [k]() {} static { f(); } constructor() { super(); this.#x; } #p() { return #x in this; } x; "s" = 1; 2() {} }',
    'o = { a, b: 1, [c]: 2, get d() {}, async *e() {}, ...f, "g": 1, 3: 4, set h(v) {}, i() {} };',
    'a?.b?.[c]?.(d); (a?.b).c; a?.b.c(); a.b?.();',
    '`a${b}c\\n${d}` ; tag`x${1}y`; ``; `${a}`; `\\u{41}\\x41\r\n`;',
    'new A.b(); new A().b; new A()(); new new A()(); new A; new (f())(); new a.b.c;',
    'x = /ab+c/gi.test(s); y = a / b / c;',
    'label: for (;;) { break label; continue label; }',
    'switch (x) { case 1: f(); g(); case 2: default: h(); }',
    'async (a, b) => a; async x => x; () => ({}); (a, {b, c: [d]}, ...e) => 0; x => y => x + y; async () => { await 1; };',
    'function* g() { yield 1; yield* h(); const x = yield; yield a + b; yield a, b; } const o = { *m() { yield; } };',
    'async function f() { await x; await a + b; for await (const x of y) {} } const h = async function () {};',
    'for (let i = 0, j = 9; i < j; i++, j--) {} for (;;) break; for (x in o) {} for (const [k, v] of Object.entries(o)) {} for (a.b of c) {} for (var i = 0; ;) {} for (i = 0; i < 1;) {}',
    'try { f() } catch { g() } finally { h() } try {} catch ({ message }) {} try {} catch (e) {}',
    'do x++; while (x < 3)', 'if (a) b; else if (c) d; else { e }', ';', 'debugger;', 'throw new Error("x");',
    'let a = 1, b, [c, , d] = e, {f, g: h = 2, ...i} = j, [k = 1, ...l] = m, {["n"]: o, 1: p, "q": r} = s;',
    'var s = "a\\tb\\u0041\\x41\\u{1F600}\'\\n\\r\\b\\f\\v\\0\\\\\\\n"; var t = \'it\\\'s\';',
    'x = 0x1F + 0b101 + 0o17 + 1_000 + .5 + 1e3 + 10n;',
    'a = b ? c : d ? e : f; a += 1; a **= 2; a ??= b; a ||= c; a &&= d; a >>>= 1;',
    'x = a, b; (a, b);', 'delete o.x; typeof x === "undefined"; void 0; !a; ~a; +a; -a; ++a; --a; a++; a--;',
    '"use strict"; function f() { "use strict"; return 1 } function g() { return; }',
    'let x = function fact(n) { return n <= 1 ? 1 : n * fact(n - 1) };',
    'const C = class extends Base {}; const D = class Named {}; function F() { new.target; }',
    'a\n++b', 'let x = 1\n[1, 2].forEach(f)', 'a = b\n(c)', 'x\n/foo/g',
    'a in b; a instanceof B; a !== b; a >> 2; a >>> 2; a << 1; a & b | c ^ d; a % b; a != b; a == b; a <= b; a >= b;',
    'x = { if: 1, class: 2, new: 3 }.if;', 'f(...a, b, ...c); [...a, , b]; [,]; [1,]; [];',
    'let get = 1, set = 2, of = 3, async = 4; get + set;',
    '#!/usr/bin/env node\nlet a = 1; // c\n/* d */ a;',
  ]) same(src);
});

test('回避 1：分割代入の左辺に、要素・プロパティを書ける（cover grammar）', () => {
  for (const src of ['[a[i], a[j]] = [a[j], a[i]];', '({a: this.x, b} = o);', '[a[i], [b.c, ...d.e]] = [1, [2, 3]];',
    '({ a: [x.y], ...z.w } = o);', '[a = 1, b.c = 2] = [];', 'x = [a[0], a[1]] = [1, 2];', '[a, b] = [b, a];',
    'function f() {\n  [p[0], p[1]] = [p[1], p[0]];\n  [q.x] = [1];\n}']) same(src);
});

test('回避 2・4・5・7：演算子の式の組み直し（-x++・yield a + b・new A + 1・a ** b ** c）', () => {
  for (const src of ['-x++; !x++; typeof x++; !-x--; void ++x;', 'a ** b ** c ** d; 2 ** -x; ++x ** 2; (-x) ** 2;',
    'new A + 1; 1 / new A * 2; new A ? 1 : 2; -new A * 2; new A.b * 2; new A || b;',
    'function* g() { yield a * b + c; (yield a) + b; yield a ? b : c; yield x++; yield a = b; yield yield a + 1; x = yield a || b; f(yield a, b); yield* a + b; a ? b : yield c; yield -x.y++; yield x => x; }',
    'async function f() { await a ** 2; }', '(a ?? b) || c; a ?? (b || c); a ?? b ?? c; a || b && c;']) {
    if (src.includes('await a ** 2')) { assert.throws(() => parse(src), JSSyntaxError); continue; }
    same(src);
  }
});

test('乱数で作った式 2,000 個の読み方（構文エラーになるかも含めて）が acorn と同じ', () => {
  const gen = exprGenerator(20261206);
  const bad = [];
  for (let i = 0; i < 2000; i++) {
    const e = gen(3);
    const r = compare(`async function* g() { return ${e}; }`);
    if (!r.ok) bad.push(`${e}\n   ${JSON.stringify(r.diff).slice(0, 200)}`);
  }
  assert.deepEqual(bad.slice(0, 5), []);
});

test('回避 3・6：本物が構文エラーにする式を、同じ行・同じ文面で止める（node --check と比べる）', () => {
  for (const src of [
    'let x = -2 ** 2;', 'let x = a ?? b || c;', 'let x = a && b ?? c;',  'x = 1;\n(x + 1)++;', '[f()] = [1];',
    'let y = 1;\nlet x = a + b = 1;', 'a + x => x;', 'let s = "abc\nlet t = 1;', 'let z = !a = 1;', 'new a = 1;',
    'let x = 1;\nif (x > 0 {\n  x = 2;\n}', 'function f() {\n  return 1;\n\nf();', 'let x = 1;\n}\n', 'let x = = 1;', 'let x = 1 +;\n',
    'if (a) {\n} ;else {\n}', 'function f(a b) {\n  return a;\n}', 'let a = [1 2, 3];', 'let o = { a 1 };', 'let class = 1;',
  ]) {
    const real = nodeCheck(src);
    assert.ok(real, `本物は誤りにしない：${src}`);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); assert.ok(e.message.length > 0); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  }
});

test('P2-001：呼び出しの閉じかっこ忘れ・「,」の書き忘れは、本物と同じ missing ) after argument list（引数の最後の字の行）', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); assert.ok(e.message.length > 0); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  // 引数の並びの途中で終わる形・別の字が来る形
  for (const src of [
    'console.log("a";', 'console.log("a";\n', 'f(1, 2;', 'f(1', 'f(a, b', 'f(a\n', 'f(1, 2\n', 'f(a, b}', 'f(a]', 'f(1 {', 'f(1 @',
    'f(a b);', 'f(1 2)', 'f("a" "b")', 'f(1, 2 3, 4)', 'a.b(c d)', 'f(a.b c)', 'f(a, ...b c)', 'f(a = b c)',
    'f(x => x;', 'new A(1;', 'f(...a;', 'a?.(1;', 'f(1)(2;', 'f(a)(b;', 'tag`x`(1;', 'f(g(1);', 'f((1);', 'f(function(){};',
    'f({a:1};', 'f([1];', 'f(`a`;', 'f(a ? b : c;', 'f(-1;', 'f(a++;', 'f(new A;', 'f(a[0];',
    'class A extends B { constructor() { super(1; } }',
    // 行は、次の字ではなく引数の最後の字の行
    'f(1\nlet x = 2;', 'console.log("a"\nconsole.log("b");', 'f(a,\n b;', 'x = f(1\n+ 2;', 'f(1 // c\n2)', 'f(1 /* c */\n2)', 'f(a\n/* x */ b)',
    'f(a /* x */ /* y */ b)', 'f(a // x\n b)', 'f(a.b /* x */\nc)', 'f(1 /* x */ 2)',
    'f(x => y z)', 'f(a ? b : c d)', 'f(-a b)', 'f(a + b c)', 'f(a = b /* x */\nc)', 'f(a, ...b\nc)', 'f(a b',
  ]) {
    assert.equal(nodeCheck(src)?.message, 'missing ) after argument list', `本物の文面：${src}`);
    sameAsNode(src);
  }
  // 引数の並びの外・引数の中の誤り・引数がまだない所は、別の文面のまま（本物と同じ）
  for (const src of ['f(1,', 'f(', 'f(,)', 'f(1 +;', 'f(a)b', 'f(a) {', 'if (f(1) {}', 'f(a);)', 'import(a;', 'f(function () { a b });', 'f(() => { x y });']) {
    assert.notEqual(nodeCheck(src)?.message, 'missing ) after argument list', `本物の文面：${src}`);
    sameAsNode(src);
  }
  for (const src of ['f(a,);', 'f(a, b)(c);', 'f(1 /* c */, 2);']) assert.doesNotThrow(() => parse(src), src);
});

test('P2-002：書けない文字（#・全角のかっこ・全角の記号など）は、本物と同じ Invalid or unexpected token（先に出会う誤りを出す）', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); assert.ok(e.message.length > 0); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    'let x = 1 # 2;', '#', 'let x = 1;\n# 2', 'x = "a" # 1', 'class A { #x; m() { # } }', 'let x = 1;\n#!foo', 'if (x) { #', 'x = {a: #}',
    'f（1）;', 'console.log（"a"）;', 'if (x) {\n  console.log（"a"）;\n}', 'let x = 1；', 'console.log("a")。', 'let a = 1、b = 2;', 'let s = 「a」;',
    'x = 1 ＋ 2;', 'if (x ＝＝ 1) {}', 'let x = 1;\nx ＝ 2;', 'for (let i = 0; i < 3; i＋＋) {}', 'let x = "a" ＋ "b";', 'x = `a` ＃', '  ＃', 'let x = 1;\n\n（',
    '"a"（', 'f(（', 'f(a, （b）)', '[a（] = 1', 'x = `${（}`', 'x（\n#', '#!/usr/bin/env node\nx（',
    'let x = 1 @ 2;', '@', '\\', 'x = 1 \\ 2', 'x = ¥1;', 'x = 1 ×2', 'x = 1 ÷ 2;', 'x = 1 ‐ 2;', 'x = 1 ✓', 'x = 😀;', 'let 😀 = 1;', 'x = \u200b1;', 'x = \x01;', 'x = 1\x7f', 'x = ١',
    // 先に出会う誤り：書けない文字の前の誤りはそのまま、後の誤りより書けない文字
    'x = 1 +; #', '# x = 1 +;', 'x = 1 # +;', 'let x = -2 ** 2; #', '#\nlet x = -2 ** 2;', 'let x = 1 +\n#', 'x = 1 # #', '#\n#', '#\n\n（', 'x = 1 # 2\n#',
    // 引数の後の書けない文字は、本物も missing ) after argument list
    'f(1 #', 'f(1 （', 'f(1 #\n#',
    // 閉じていない文字列：すぐ次が書けない文字なら、本物はその字の行を出す
    'let x = "abc\n#', 'let x = "abc\n\n#', '"abc\n# "', 'let x = "abc\nx #',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  // 書ける：全角の空白・全角の英字（名前）・文字列・コメント・正規表現・テンプレートの中・private の名前・先頭の #!
  for (const src of ['let　x = 1;', 'x\u3000= 1;', 'let ｘ = 1;', 'a\u00a0= 1', '\uFEFFx = 1', 'x\u2028= 1', 'let x\u200c = 1', 'x١ = 1', 'let 𝑥 = 1;', 'x = a\u00b7b',
    'let s = "（";\n// （\n/* （ */ x = `（${a}（`; y = /（/;', 'class A { #x = 1; m() { return #x in this; } }', '#!/usr/bin/env node\nlet a = 1;']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明：全角の英数字・記号は、半角で書くことを勧める
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.column]; } return null; };
  assert.deepEqual(ja('f（1）;'), ['全角の「（」は書けません（半角の「(」で書きます）', 2]);
  assert.deepEqual(ja('x = 1 ＋ 2;'), ['全角の「＋」は書けません（半角の「+」で書きます）', 7]);
  assert.deepEqual(ja('let x = 1 # 2;'), ['「#」は、文字列・コメントの外には書けません', 11]);
  assert.deepEqual(ja('let s = 「a」;'), ['「「」は、文字列・コメントの外には書けません', 9]);
  assert.deepEqual(ja('x = 😀;'), ['「😀」は、文字列・コメントの外には書けません', 5]);
});

test('P2-003・回避 9：代入できない左辺は、本物と同じ Invalid left-hand side in assignment（左辺の行）。かっこ・呼び出しの左辺は本物と同じく通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    '1 = x;', 'a + b = c;', 'x++ = 1', 'let a;\n\n(a) = 1; (1) = 2', '1 += 2', 'x\n=\n1 = 2', '"a" = 1', 'this = 1', '`a` = 1', 'new f() = 1', '-a = 1', '-(a) = 1',
    'a?.b = 1', 'x.y?.z.w = 1', 'a?.() = 1', '(a?.b) = 1', 'f`x` = 1', '(a, b) = 1', '(a = 1) = 2', 'x = (1 = 2)', 'a = 1 = 2', '({a}) = 1', '([a]) = 1', '[a] += 1', '({a}) += 1',
    'f() &&= 1', 'f() ??= 1', '(f()) ||= 1', 'a + (b) = 1', '(1 = 2) = 3', 'f((1) = 1) = 2', 'x = a => (1) = 2', 'a ? b : (1) = 2', '[(1)] = [1]',
    // 左辺が何行にもわたる・後の行の誤り
    '(a\n+ b) = 1', '(\na) = 1;\nx = 1 +;', '(a\n) = 1;\n1 = 2', 'let x;\n(\n  x\n) = 1;\nlet y = (\nx\n) += 2;\n1 = 3;',
    // 先に出会う誤り：左辺の誤りの後の誤りより左辺、前の誤りはそのまま
    '1 = ;', '1 =', '1 = 2; x = 1 +;', 'x = 1 +; 1 = 2', 'let x = 1;\n#\n1 = 2', '1 = 2 #',
    // 文の見出しのかっこは左辺ではない
    'if (x) = 1', 'while (1) = 2',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  // 本物が通す：かっこで囲んだ左辺・呼び出しの左辺（実行したときの ReferenceError。++f() と同じ）
  for (const src of ['f() = 1;', 'f() += 1', '(f()) = 1', '"use strict"; f() = 1', 'f()\n= 1', 'f()() = 1', '(a) += 1', '((a)) = 1', '(a.b) = 1',
    'a.b = 1;\n(a) = 2;\n[a] = [1];', 'x = (a) = (b) = 1', 'f((a) = 1) = 2', '[(a)] = [1]', '({a: (b)} = 1)', 'a.b\n= c\n= 1', '(let) = 1', 'a ? b : c = 1', 'a => a = 1']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // AST は acorn と同じ（acorn も通すもの）
  for (const src of ['(a) = 1;', '((a.b)) += 1;', 'x = (a) = (b) = 1;', '(\n  a\n) = 1;', '[(a)] = [1];', '(a[i]) **= 2;', 'o.f = (a) => (b) = 1;']) same(src);
  // 呼び出しの左辺は CallExpression のまま（位置は元のソースの所）
  const left = parse('f() = 1;\n(g()) += 2;').body.map(s => [s.expression.left.type, s.expression.left.loc, s.expression.operator]);
  assert.deepEqual(left, [['CallExpression', { line: 1, column: 1 }, '='], ['CallExpression', { line: 2, column: 2 }, '+=']]);
  // 日本語の説明と位置（左辺の始まり）
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = 1;\n  1 = x;'), ['代入の左辺には、変数かプロパティを書きます', 2, 3]);
  assert.deepEqual(ja('(1) = 2'), ['代入の左辺には、変数かプロパティを書きます', 1, 1]);
});

test('P2-004：閉じていないテンプレート文字列は、本物と同じくファイルの終わりの行の Unexpected end of input（終わりの改行の後の行も数える）', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    '`a', '`a\n', '`', '`\n', '`a\nb\nc', 'x = `a\nlet y = 1;\n', 'let s = `\n  abc\n  def\n', 'f(`a', 'f(`a\n\n', 'tag`a\n\n', 'x = `a\r\nb',
    // ${ } の後・入れ子・エスケープした「`」・ほかのテンプレートの後・コメントの後
    'x = `a${b}\nc', '`a${b}c\n', 'x = `${`a`}\nb', 'x = `${`a\nb', '`a\\`', '`a\\`\n\n', 'x = `a${b}`; y = `c\nd', '`${a}`\n`b\n\n', 'x = `a` + `b\n',
    '/* `a */ `b\n', 'x = 1;\n`', 'x = `a\n#\n', 'x = `a ＃\nb', '`a\n#\n',
    // テンプレートでない、ファイルの終わりの誤りも、本物はファイルの終わりの行
    'if (a) {\n\n', 'x = 1 +\n', 'x = 1 +\n\n// c\n', 'function f() {\n  return 1;\n', 'x = [1,\n', 'x = `${', 'x = `${\n',
    // 先に出会う誤りはそのまま
    'x = 1 +; `a\n\n', 'x = `${1 +;}`\n', '#\n`a\n', 'f(1 #\n`a\n', 'x = `${a}\n`b',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of ['x = `${`a\n`}\n`\n', '`a\\``', '`\\\\`', 'tag`a\n`']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明：閉じていないテンプレートは「`」で閉じることを、ほかは途中で終わっていることを言う
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('let s = `abc\n'), ['テンプレート文字列が閉じていません（「`」で閉じます）', 2, 1]);
  assert.deepEqual(ja('`a${b}c'), ['テンプレート文字列が閉じていません（「`」で閉じます）', 1, 8]);
  assert.deepEqual(ja('`a\\`'), ['テンプレート文字列が閉じていません（「`」で閉じます）', 1, 5]);
  assert.deepEqual(ja('x = 1 +\n'), ['プログラムが途中で終わっています（かっこの閉じ忘れなど）', 2, 1]);
  assert.deepEqual(ja('x = `${'), ['プログラムが途中で終わっています（かっこの閉じ忘れなど）', 1, 8]);
});

test('回避 8：strict でないスクリプトでは、let を名前に使える（acorn と同じ形）。宣言の let と見分ける', () => {
  for (const src of [
    'let = 5;\nconsole.log(let);', 'var let = 1;\nlet + 1;', 'for (let in {a: 1}) {}', 'let.x = 1;', 'x = let[0];', 'let(1);',
    'f(let, 1);', '[let, b] = [1, 2];', 'let x = 1, y = let;', 'function let() {}', '(let) => 1;', 'x = { let };',
    'const s = "let" + `let ${let}` + /let/.source; // let', 'if (1) let\nx = 2;', 'if (1) {} else let\nx = 2;',
    // 宣言の let（次が名前・[・{。間の改行・コメントは関係ない）
    'let\nx = 1;', 'let /* c */ x = 1;', 'let [a] = [1];', 'let\n[a] = [1];', 'let {b} = {b: 1};', 'for (let x of [1]) {}',
    'for (let [a] of [[1]]) {}', 'x = 1\nlet y = 2;', '"use strict"; var o = { let: 1, let() {} }; o.let;',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    same(src);
  }
});

test('回避 8：strict のコード（"use strict"・クラスの中）と、let・const の名前では、本物と同じ構文エラー', () => {
  for (const src of [
    '"use strict";\nlet = 5;', 'function f() { "use strict"; return let; }', 'class A { m() { return let; } }', 'class B extends let {}',
    'function f(let) { "use strict"; }', '() => { "use strict"; let; };', 'let let = 1;', 'const let = 1;',
    '"use strict"; [let] = [1];',
  ]) {
    const real = nodeCheck(src);
    assert.ok(real, `本物は誤りにする：${src}`);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  }
  // strict は内側へ引き継ぎ、外へは出ない。ディレクティブは文の並びの先頭だけ
  assert.doesNotThrow(() => parse('function f() { "use strict"; }\nlet = 1;'));
  assert.doesNotThrow(() => parse('f();\n"use strict";\nlet = 1;'));
  assert.doesNotThrow(() => parse('"use strict" + 1;\nlet = 1;'));
});

test('++f() は、本物（V8）と同じく構文エラーにしない（実行したときの ReferenceError。acorn は構文エラーにする）', () => {
  assert.equal(nodeCheck('++f();\nf()--;'), null);
  assert.equal(parse('++f();\nf()--;').body[1].expression.argument.type, 'CallExpression');
  assert.equal(nodeCheck('++(f());'), null);
  assert.equal(parse('++(f());').body[0].expression.argument.type, 'CallExpression');
});

test('構文エラーの日本語の説明と位置（行・桁）', () => {
  const at = (src) => { try { parse(src); } catch (e) { return { line: e.loc.line, column: e.loc.column, ja: e.message, name: e.name }; } return null; };
  assert.deepEqual(at('let x = 1;\nlet y = (2;'), { line: 2, column: 11, ja: 'ここで「;」は書けません', name: 'SyntaxError' });
  assert.equal(at('f(1,').ja, 'プログラムが途中で終わっています（かっこの閉じ忘れなど）');
  assert.deepEqual(at('f(1\nlet x = 2;'), { line: 1, column: 3, ja: '関数を呼ぶときの引数の並びが閉じていません（「)」の閉じ忘れか、引数の間の「,」の書き忘れ）', name: 'SyntaxError' });
  assert.equal(at('let x = `a${}`;').ja, '${ } の中に式を書きます');
  assert.equal(at('let x = /(/;').name, 'SyntaxError');
  assert.equal(at('let x = 1 # 2;').ja, '「#」は、文字列・コメントの外には書けません');
  assert.equal(at('let x = 1 @ 2;').line, 1);
  assert.match(at('[a + 1] = [2];').ja, /配列・オブジェクトの要素/);
  assert.match(at('({ a: 1 + 2 } = o);').ja, /配列・オブジェクトの要素/);
  assert.match(at('let [a.b] = c;').ja, /ここで|変数の名前/);
});

test('まだ扱わない構文は「まだ対応していません」と説明する', () => {
  for (const [src, what] of [['import x from "y";', 'import'], ['export const a = 1;', 'export'], ['with (o) {}', 'with 文'],
    ['let x = import("m");', 'import'], ['using x = f();', 'using'], ['class A { accessor x = 1; }', 'accessor']]) {
    let err = null;
    try { parse(src); } catch (e) { err = e; }
    assert.ok(err instanceof JSUnsupportedError, src);
    assert.equal(err.message, `${what} はまだ対応していません`);
    assert.match(err.messageEn, /is not supported yet$/);
  }
});

test('位置：loc は 1 始まりの行・桁、end は最後の文字、range はソースの添字', () => {
  const p = parse('let x = a +\n  1;');
  const init = p.body[0].declarations[0].init;
  assert.deepEqual([init.loc, init.end, init.range], [{ line: 1, column: 9 }, { line: 2, column: 3 }, [8, 15]]);
  assert.deepEqual(p.loc, { line: 1, column: 1 });
  const swap = parse('x;\n[a[0], b] = [1, 2];').body[1].expression.left;
  assert.deepEqual([swap.type, swap.loc, swap.elements[0].loc], ['ArrayPattern', { line: 2, column: 1 }, { line: 2, column: 2 }]);
});

test('P2-005：値のない const は、本物と同じ Missing initializer in const declaration（名前の行）。for…of・for…in の const は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    'const x;', 'let a = 1;\nconst x;', 'const a = 1, x;', 'const a = 1,\n  x;', 'const\nx;', 'const x\n;', 'const x, y = 1;', '{ const x; }', 'const x\nfoo()',
    'for (const x; ;) {}', 'for (const x; x < 1;) ;', 'function f() { const x; }',
    // 名前の次が = でない（Lezer が誤りにする所）
    'const x 1', 'const x, ;', 'const x == 1', 'const x => 1', 'const x = 1, y\n, z = 2',
    // 先に出会う誤り：const の後の誤りより const、前の誤りはそのまま
    'const x;\nx = 1 +;', 'x = 1 +;\nconst x;', 'const x;\n1 = 2', '1 = 2;\nconst x;', 'const x;\n#', 'for (const x; ; ) 1 +;',
    'function f() { const x; }\nlet y = ;', 'const x;\nlet x;', '"a\nconst x;', '"a"; const x;\nlet y = (1 = 2);', 'const x = (1 = 2), y;',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of ['for (const x of a) {}', 'for (const x in a) {}', 'const x\n= 1;', 'const x /* c */ = 1;', 'const {a} = o, [b] = c;', 'let x; var y;']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明と位置（名前の始まり）
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  const msg = 'const で宣言する名前には、「=」で値を入れます（const の変数には、後から値を入れられません）';
  assert.deepEqual(ja('let a;\nconst b = 1, x;'), [msg, 2, 14]);
  assert.deepEqual(ja('const x 1'), [msg, 1, 7]);
});

test('P2-017：値のない分割の宣言は、本物と同じ Missing initializer in destructuring declaration（形の始まりの行）。for…of・for…in の形は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    'const {a};', 'let [a];', 'var [a];', 'var {a};', 'let {a}', 'const [a]\n;', 'let x = 1, [a];', 'let [a], x = 1;', 'let\n[a];', 'const {a}, x;',
    'for (let [a]; ;) {}', 'for (var [a]; ;) {}', 'function f() { let [a]; }', 'let [a] = 1, {b};', 'const {a: [b]};', 'let [a]\nfoo()', 'let [a, a];',
    // 形の次が = でない（Lezer が誤りにする所）
    'let [a] 1', 'let {a} == 1', 'let [a] => 1',
    // 先に出会う誤り：形の中の誤り・前の誤りが先、形の後の誤りより形
    'let [a];\nx = 1 +;', 'x = 1 +;\nlet [a];', 'let [a];\nconst x;', 'const x;\nlet [a];', 'let [a];\nlet a;', 'let a;\nlet [a];', 'let a;\nlet [a]\nx = 1 +;',
    'if (a) let [b];', 'let [a];\n#', 'let [a];\nbreak;', 'let [a];\n1 = 2;',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of ['for (const [a] of b) {}', 'for (let {a} in b) {}', 'for (var [a] of b) ;', 'let [a]\n= 1;', 'const {a} /* c */ = o;', 'let [a] = b, c;']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明と位置（形の始まり）
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  const msg = '分割の形（[ ] や { }）で宣言するときは、「=」で分ける元の値を入れます（例：let [a, b] = 配列;）';
  assert.deepEqual(ja('let a = 1;\nlet b = 2, {x};'), [msg, 2, 12]);
  assert.deepEqual(ja('let [a] 1'), [msg, 1, 5]);
});

test('P2-018：引数の名前の重なりは、本物と同じ Duplicate parameter name not allowed in this context（2 回目の名前の行）。strict でない単純な引数の function は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // 項目の題の例
    '(a, a) => 1', 'function f(a = 1, a) {}', '"use strict"; function f(a, a) {}', '"use strict";\nx = function (a,\n a) {}',
    // 分割・残りの引数・既定値（後ろにあっても）
    'function f(a, [a]) {}', 'function f({a}, a) {}', 'function f(a, ...a) {}', 'function f(a, b = 1, a) {}', 'function f(a, a, b = 1) {}', 'f = (a, {b: a}) => 1',
    'function f([a, a]) {}', 'function f({a, a}) {}', 'function f({a, b: a}) {}', 'function f(a,a,b,b=1){}', 'async function f(a, a = 1) {}', 'function* g(a, ...a) {}',
    // アロー関数・メソッド（クラス・オブジェクト）
    'async (a, a) => 1', '(a,\n b,\n a) => 1', 'o = { m(a, a) {} }', 'o = { async m(a, a) {} }', 'o = { *m(a, a) {} }', 'o = { set x(a) {}, m(b, b) {} }',
    'class A { m(a, a) {} }', 'class A { constructor(a, a) {} }', 'class A { static m(a,\n a) {} }',
    // 中身の "use strict"・入れ子
    'function f(a,\n  a) { "use strict"; }', 'function f(a, a) { "use strict" }', 'function f(a, a) { (b, b) => 1 }', 'function f(a, a) {}\nfunction g(b, b = 1) {}',
    // 先に出会う誤り
    'function f(a = 1, a) { let x; let x; }', '(a, a) => { let x; let x; }', 'function f(a, a) { let x; let x; }', '(a, a) =>', 'f((a, a) => 1 +)',
    'let x; let x;\n(a, a) => 1', '(a, a) => 1;\nlet x; let x;', 'x = 1 +;\n(a, a) => 1', '(a, a) => 1;\nbreak;', 'break;\n(a, a) => 1', '(a, a) => 1;\n#',
    'function f(a = (() => { let x; let x; })(), a) {}',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of [
    'function f(a, a) {}', 'x = function (a, a) {}', 'async function f(a, a) {}', 'function* g(a, a) {}', 'o = { set x(a) {}, get y() {} }', '(a, b) => 1',
    'function f(a, b) { "use strict"; }', 'function f(a, a) { function g() { "use strict"; } }', 'o = { m(a, b) {} }', '(a) => (b) => a',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明と位置（2 回目の名前の始まり）
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  const msg = name => `引数の名前「${name}」が 2 回あります（アロー関数・メソッド・strict の関数・既定値や分割や残りの引数を使う関数では、引数の名前を重ねられません。別の名前にします）`;
  assert.deepEqual(ja('(a, a) => 1'), [msg('a'), 1, 5]);
  assert.deepEqual(ja('function f(x,\n  y, x = 1) {}'), [msg('x'), 2, 6]);
});

test('P2-006：同じ名前の宣言は、本物と同じ Identifier \'x\' has already been declared（2 回目の名前の行）。var を 2 回・別のブロックは通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // 項目の題の例
    'let x; let x;', 'let x;\nvar x;', 'var x;\nlet x;', 'const x = 1;\nfunction x() {}', 'function x() {}\nconst x = 1;', 'function f(a) { let a; }',
    'for (let i = 0, i < 3, i++) {}', 'let x;\nlet y;\nlet x;', 'let x; let\nx;', 'let x;\nlet\n  x = 2;',
    // 同じブロック・宣言の中
    'let x = 1, y = 2, x = 3;', 'const a = 1, a = 2;', 'let [a, a] = [];', 'let {a, b: a} = {};', 'let a, {a: b, c: a} = o;', 'class A {} class A {}', 'class A {} let A;',
    'let x; function x() {}', 'label: { let x; let x; }', 'switch (1) { case 1: let x; case 2: let x; }', 'switch (x) { case 1: var a; default: let a; }',
    'if (1) { let x; let x; }', 'while (1) { const x = 1; let x; }', 'class A { static { let a; let a; } }',
    // var は関数の中身まで上がる
    'var x; { let x; var x; }', '{ var x; } let x;', 'let x; { var x; }', 'function f() { var x; let x; }', 'for (let i = 0;;) { var i; }', 'for (let x;;) { var x; }',
    'for (const x of a) { var x; }', 'for (let [a, b] of c) { var b; }', 'for (let i = 0, j = 1, i;;) {}',
    // ブロックの中の function は let と同じ（strict でなければ、ふつうの function どうしは通す）
    '{ let x; function x() {} }', '{ function f(){} var f; }', '{ async function f(){} function f(){} }', '"use strict"; { function f() {} function f() {} }',
    'function f() { "use strict"; { function g(){} function g(){} } }', 'class A { m() { { function f(){} function f(){} } } }',
    'function f() { function g() {} let g; }', 'function f() { let g; function g() {} }',
    // 引数・catch の引数
    'function f({a}) { let a; }', 'function f(...a) { let a; }', 'const f = (a) => { let a; };', 'x => { let x; }', 'async (x) => { let x; }', 'function* g(a) { let a; }',
    'class A { m(a) { let a; } }', 'const o = { m(a) { let a; } };', 'function f(a = function(b) { let b; }) {}', 'function f(a) { function a() {} let a; }',
    'try {} catch (e) { let e; }', 'try {} catch ([e]) { var e; }', 'try {} catch ({a, b: [c]}) { var c; }', 'try {} catch (e) { var e; let f; var f; }',
    // 先に出会う誤り
    'let x; let x;\nlet y = ;', 'let x; let x; 1 = 2;', '1 = 2; let x; let x;', 'const y;\nlet x; let x;', 'let x; let x;\nconst y;', 'let x = (1 = 2); let x;', 'let x; let x; #',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of [
    'var x; var x;', '{ let x; } { let x; }', 'let x; { let x; }', 'function f() {} function f() {}', '{ function f() {} function f() {} }', 'var f; function f() {}',
    'function f(a) { var a; }', 'function f(a) { { let a; } }', 'function f(x) { function x() {} }', 'function f(a, a) {}', 'function f() { var g; function g() {} }',
    'try {} catch (e) { var e; }', 'try {} catch (e) { { let e; } }', 'for (let i of a) { let i; }', 'for (let i = 0;;) { let i; }', 'for (let x in a) { let x; }',
    'for (var x;;) { let x; }', 'for (var i = 0, i = 1;;) {}', '{ function f(){} } var f;', 'let f = function g() { let g; };', 'class A { static { var a; } } var a;',
    'let {a = function a(){}} = o;', 'var let; var let;', 'let x; (function () { let x; })();', 'let a; class B extends (a) {}',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明と位置（2 回目の名前の始まり）
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  const msg = name => `「${name}」は、同じ範囲ですでに宣言されています（let・const・class では、同じ名前を 2 回宣言できません。別の名前にするか、2 回目は「=」で代入します）`;
  assert.deepEqual(ja('let x = 1;\nlet x = 2;'), [msg('x'), 2, 5]);
  assert.deepEqual(ja('for (let i = 0, i < 3, i++) {}'), [msg('i'), 1, 17]);
  assert.deepEqual(ja('let total;\n  function total() {}'), [msg('total'), 2, 12]);
});

test('P2-019：同じラベルの入れ子は、本物と同じ Label \'a\' has already been declared（内側のラベルの行）。並べた同じラベル・関数の中のラベルは通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    'a: a: ;', 'a: { a: ; }', 'a: b: a: ;', 'a: while (1) { a: ; }', 'a: for (;;) { a: ; }', 'a: if (1) a: ;', 'a: if (1) ; else a: ;',
    'a: try { a: ; } finally {}', 'a: switch (1) { case 1: a: ; }', 'a: {\n b: {\n  a: x;\n }\n}', 'a: { b: ; a: { } }', 'x: { () => { a: { a: ; } } }',
    // 先に出会う誤り
    'a: { a: ; break a\n }', 'a: { a: ; }\n1 +;', 'a: { break b; a: ; }', 'a: { a: ; break b; }', 'a: { a: ; }\nlet x; let x;', 'let x; let x;\na: { a: ; }',
    'a: { return; a: ; }', 'a: { a: ; return; }', 'a: { await x; a: ; }', 'a: { a: ; await x; }',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of [
    'a: ; a: ;', 'a: { b: ; } a: ;', 'a: { () => { a: ; } }', 'a: { function f() { a: ; } }', 'a: { x = function () { a: ; } }', 'a: { x = { m() { a: ; } } }',
    'a: { class A { static { a: ; } } }', 'a: { class A { m() { a: ; } } }', 'a: { x = { a: 1 }; }', 'a: { b: { } b: { } }',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明と位置（内側のラベルの始まり）
  assert.throws(() => parse('a: {\n  a: x;\n}'), (e) => e instanceof JSSyntaxError && e.loc.line === 2 && e.loc.column === 3
    && e.message.includes('ラベル「a」は、この文を囲む文にもう付いています') && e.messageEn === "Label 'a' has already been declared");
});

test('P2-007：使えない所の break・continue・return、ないラベルは、本物と同じ文面（キーワードの行）。ループ・switch・関数の中は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // ループ・switch の外の break、ループの外の continue、関数の外の return
    'break;', 'continue;', 'return;', 'return 1;', 'if (1) break;', 'a: { break; }', 'a: { continue; }', 'switch (1) { case 1: continue; }',
    'break\n;', 'break\na;', 'continue\na;', 'continue /*\n*/ a;', 'a: {\n continue /*\n*/ a; }', 'return\n;', 'return /*\n*/ 1;',
    // 関数・static ブロックの中からは、外のループ・ラベルは見えない。static ブロックの中の return
    'while (1) { function f() { break; } }', 'while(1) { () => { continue; } }', 'x = { m() { break; } }', 'while (1) { x = { a: (() => { break; }) } }',
    'x = `${() => { break; }}`', 'class A { static { break; } }', 'while(1) { x = class { static { break; } } }', 'class A { static { return; } }',
    'class A { static { while(1) break; return; } }', 'a: while (1) { function f() { break a; } }', 'a: while(1) { class A { static { continue a; } } }',
    // ないラベル
    'break a;', 'continue a;', 'break /* c */ a;', 'break a\n;', 'a: { }\nbreak a;', 'a: var x = 1; break a;', 'a: { b: ; break b; }', 'a: { b: ; continue b; }',
    'while(1) { a: x; continue a; }', 'for(;;) { a: continue a; }', 'a: if (1) continue a;', 'a: if (1) ; else continue a;', 'label: function f() { break label; }',
    'while (1) { a: function f() {} continue a; }',
    // ループでないラベルへの continue
    'a: { continue a; }', 'a: { { continue a; } }', 'a: b: { continue a; }', 'a: { b: while(1) continue a; }', 'a: while(1) { b: { continue b; } }',
    'while(1) { a: switch(1) { case 1: continue a; } }', 'while(1) { a: try { continue a; } finally {} }', 'while(1) { a: if (1) { continue a; } }',
    'a: if (1) while(1) continue a;',
    // 先に出会う誤り
    'x = 1;\nbreak;\nlet y = ;', 'let y = ;\nbreak;', 'return\n1 +;', 'break;\nlet x; let x;', 'let x; let x;\nbreak;', 'continue;\nlet x; let x;',
    'while(1) { let x; let x; } break;', 'if (1) break; let x; let x;', 'break;\n1 = 2;', '1 = 2;\nbreak;', 'break;\nconst x;', 'return;\n#',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of [
    'switch (1) { case 1: break; }', 'while (1) { switch (1) { case 1: continue; } }', 'do break; while (0)', 'for (;;) break;', 'for (const x of a) continue;',
    'while (1) { try { break; } finally { continue; } }', 'while(1) a: { continue; }', 'while(1) break\na: ;',
    'function f() { return; }', '() => { return 1; }', 'function* g() { return; }', 'async () => { return; }', 'class A { m() { return; } }',
    'x = { get m() { return 1; } }', 'x = { a: 1, b() { return } }', 'class A { x = () => { return 1; } }', 'class A { [(() => { return 1; })()] = 1 }',
    'class A { static { () => { return 1; }; } }', 'class A { x = 1 + (() => {while(1) break})() }',
    // ラベル
    'a: break a;', 'a: b: break a;', 'a: { break a; }', 'a: { b: { break a; } }', 'a: if (1) break a;', 'a: if (1) { break a; }', 'a: x = 1;', 'a: { x; } a: { y; }',
    'a: while (1) continue a;', 'a: b: while(1) continue a;', 'a: while(1) { if (1) { continue a; } }', 'a: for(;;) { b: if (1) continue a; }',
    'a: do continue a; while(0)', 'a: while(1) { switch(1) { case 1: continue a; } }', 'a: for (const x of y) continue a;', 'a: try { break a; } finally {}',
    'a: { function f() { a: { break a; } } }',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明と位置（キーワードの始まり）
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('let x = 1;\n  break;'), ['break は、ループ（for・while・do）か switch の中でだけ使えます（関数の中から、外のループは抜けられません）', 2, 3]);
  assert.deepEqual(ja('if (x) continue;'), ['continue は、ループ（for・while・do）の中でだけ使えます（関数の中から、外のループには戻れません）', 1, 8]);
  assert.deepEqual(ja('x = 1;\nreturn x;'), ['return は、関数の中でだけ使えます', 2, 1]);
  assert.deepEqual(ja('while (1) { break outer; }'), ['ラベル「outer」が見つかりません（break・continue に書けるのは、その文を囲む文に付けたラベルだけです）', 1, 13]);
  assert.deepEqual(ja('a: { continue a; }'), ['ラベル「a」はループに付いていません（continue に書けるのは、for・while・do に付けたラベルだけです）', 1, 6]);
});

test('P2-008：async の外の await・ジェネレーターの外の yield・strict の yield は、本物と同じ文面（行）。async・ジェネレーターの中と、名前の await・yield は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // async の外の await（await の行）
    'await f();', 'await 1;', 'await x', 'x = await f();', 'function g() { await f(); }', 'await !x', 'await new A', 'await typeof x', 'await async',
    'x = 1 +\n  await f()', '"use strict"; await 1', 'async function g() { function h() { await 1; } }', 'async function g() { () => { await 1; } }',
    'async () => { function h() { await 1 } }', 'async () => () => () => await 1', 'async function f() { class A { m() { await 1 } } }',
    'async function f() { ({ m() { await 1 } }) }', 'function* g() { await 1 }',
    // 本物が await を名前と読み、次の字で止まる（++ の次・async の関数のすぐ中の、中身が式のアロー関数・クラスのフィールド）
    'await ++x', 'await --x', 'async function g() { () => await 1 }', 'async () => { () => await 1 }', 'async function f() { class A { x = await 1 } }',
    // ジェネレーターの外の yield（strict でなければ名前。次の字で止まる）
    'yield 1;', 'x = yield 1', 'function g() { yield 1; }', 'yield f', 'yield "s"', 'yield !x', 'yield true', 'yield null', 'yield this', 'yield {}',
    'yield function(){}', 'yield class {}', 'yield 1n', 'yield ++x', 'yield /**/ 1', 'function* g() { function h() { yield 1; } }', 'function* g() { () => yield 1 }',
    'function f() { "use strict"; } yield 1', 'x = 1;\nyield  2',
    // strict のコードの yield
    '"use strict"; yield;', '"use strict"; yield 1;', '"use strict"; let yield = 1;', 'function f() { "use strict"; yield; }', '"use strict";\nx = 1;\nyield;',
    'class A { m() { yield; } }', 'class A { m() { yield 1; } }', '"use strict"; x = {yield}', '"use strict"; yield.x', '"use strict"; function yield() {}',
    'function yield() { "use strict"; }', '(function yield() { "use strict"; })', '(function() { "use strict"; return yield; })', 'class A { static { yield } }',
    'function* g() { "use strict"; var yield }', 'function* g() { class A { x = yield 1 } }', '"use strict"; yield: ;', '"use strict"; var yield',
    '"use strict"; let {yield} = o', '"use strict"; ({yield} = o)', '"use strict"; f(...yield)',
    // 先に出会う誤り
    'await f();\n)', 'yield 1;\n)', 'let x = ;\nawait f();', 'await f();\nlet x; let x;', 'let x; let x;\nawait f();', 'await f();\nbreak;', 'break;\nawait f();',
    'await f();\n1 = 2;', '1 = 2;\nawait f();', 'await f();\nconst x;',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of [
    'let await = 1; await;', 'async function g() { await f(); }', 'async () => await 1', 'async () => async () => await 1', 'x = { async m() { await 1 } }',
    'class A { async m() { await 1 } }', 'await (1)', 'await[1]', 'await `x`', 'await -1', 'x = await\nf', 'await /* \n */ f', 'await ++\nx', '"use strict"; var await',
    'yield;', 'let yield = 1; yield;', 'yield\n1', 'yield * 2', 'var yield = 2; yield * 2', 'yield (1)', 'yield `a`', 'yield -1', 'yield.x', 'yield\n++x',
    'x = yield /*\n*/ 1', 'x = {yield}', 'function yield() {}', 'function f(yield) {}', 'let {yield} = o',
    'function* g() { yield 1; }', 'function* g() { yield\n1 }', 'function* g() { () => { yield; } }', 'function* g() { function* h() { } yield 1 }',
    'x = { *g() { yield 1 } }', 'class A { *g() { yield 1 } }', '"use strict";\nfunction* g() { yield; }', '"use strict"; ({ yield: 1, m() {} })', '"use strict"; o.yield',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 名前の yield・await は、acorn と同じ形（アロー関数の中の yield は、ジェネレーターの中でも名前）
  for (const src of ['yield;', 'let yield = 1; yield;', 'let await = 1; await;', 'function* g() { () => { yield; } }', 'function* g() { yield; () => yield; }']) same(src);
  // 日本語の説明と位置
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = 1;\n  await f();'), ['await は、async の付いた関数の中でだけ使えます（関数に async を付けます）', 2, 3]);
  assert.deepEqual(ja('"use strict";\nyield;'), ['strict モードでは、yield を名前に使えません', 2, 1]);
  assert.deepEqual(ja('yield 1;'), ['ここで「1」は書けません', 1, 7]);
});

test('P5-005：ジェネレーターの中の名前の yield（宣言・引数・分割代入・ラベル・アロー関数の引数・引数の既定値）と strict の名前の yield は、本物と同じ文面（行）。ジェネレーターの外・strict でない名前の yield は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // 宣言する名前（Unexpected identifier 'yield'。strict なら Unexpected strict mode reserved word）
    'function* g() { const yield = 1; }', 'function* g() { var yield; }', 'function* g() { let yield; }', 'function* g(yield) {}', 'function* g() { let {yield} = o; }',
    'function* g() { let {yield = 1} = o }', 'function* g() { function yield() {} }', '(function* yield() {})', 'function* g() { class yield {} }', 'function* g() { (class yield {}) }',
    'function* g() { try {} catch (yield) {} }', 'function* g() { ({yield} = o) }', 'function* g() { x = {yield} }', 'function* g() {\n var o = {yield}\n}',
    'function* g() { for (var yield of a); }', 'function* g() { for (let yield of a); }', 'function* g({yield}) {}', 'function* g(...yield) {}', 'function* g() { ({yield}) => 1 }',
    'function* g() { (...yield) => 1 }', 'function* g() { async yield => 1 }', 'function* g() {\nlet\nyield }', 'function* g() { function* h() {} var yield }',
    'async function* g() { var yield }', 'function* g() { async function* h() { var yield } }', 'function* g() { ({ *m(yield) {} }) }', 'x = { *g(yield) {} }',
    'var g = function* () { var yield }', 'function* g() { yield\n;\nvar yield }', 'function* g() { var y\\u0069eld }', 'class A { *g(yield) {} }',
    '"use strict"; function* g() { x = {yield} }', '"use strict"; function* g() { var yield }', '"use strict"; function* g() { function* h(yield) {} }',
    'function* g() { class A { m(yield) {} } }', 'function* g() { class A { static { var yield } } }',
    // 本物が yield を式と読む所（分割代入・かっこの付いたアロー関数の引数・ラベル・かっこのないアロー関数の引数・for の左）
    'function* g() { let [yield] = o; }', 'function* g() { let {a: yield} = o; }', 'function* g() { [yield] = o }', 'function* g() { let [...yield] = o }',
    'function* g() { (yield) => 1 }', 'function* g() { (x, yield) => 1 }', 'function* g() { async (yield) => 1 }', 'function* g() { yield: ; }', 'function* g() {\n  yield\n  : 1 }',
    'function* g() { yield\nyield: 1 }', 'function* g() { yield => 1 }', 'function* g() { yield\n=> 1 }', 'function* g() { for (yield of a); }', 'function* g() { for (yield in o); }',
    '"use strict"; function* g() { let [yield] = o }', '"use strict"; function* g() { let {a: yield} = o }', '"use strict"; function* g() { yield: 1 }',
    'function* g() { "use strict"; yield: 1 }', '"use strict"; function* g() { (yield) => 1 }', '"use strict"; function* g() { yield => 1 }', '"use strict"; function* g() { [yield] = o }',
    // ジェネレーターの引数の中の yield（Yield expression not allowed in formal parameter）
    'function* g(a = yield) {}', 'function* g(a = yield 1) {}', 'function* g(a = [yield]) {}', 'function* g([yield]) {}', 'function* g({a: yield}) {}',
    'function* g() { (a = yield) => 1 }', 'function* g() { (a = yield 1) => 1 }', 'function* g() { ([yield]) => 1 }', 'function* g() { function* h(a = yield) {} }',
    'x = { *g(a = yield) {} }', 'class A { *g(a = yield) {} }', 'async function* g(a = yield) {}', '"use strict"; function* g(a = yield) {}',
    // エスケープで書いた yield の式・ラベル
    'function* g() { y\\u0069eld }', 'function* g() { x = y\\u0069eld }', 'function* g() { y\\u0069eld: 1 }', '"use strict"; function* g() { y\\u0069eld: 1 }',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of [
    'function* g() { function f(yield) {} }', 'function* g() { function f(a = yield) {} }', 'function* yield() {}', 'function* g() { async function f(yield) {} }',
    'function* g() { var o = { yield() {} } }', 'function* g() { o.yield }', 'function* g() { var o = { yield: 1 } }', 'function* g() { x = {yield: 1, yield() {}} }',
    'function* g() { (function yield() {}) }', 'function* g() { ({ m(yield) {} }) }', 'function* g() { ({ get yield() {} }) }', 'function* g() { label: yield }',
    'function* g(a = () => yield) {}', 'function* g() { let x = (a = yield) }', 'function* g() { ({ m(a = yield) {} }) }', 'function* g() { let [a = yield] = o; }',
    'function* g() { [a = yield] = o; }', 'function* g() { (a = 1) => yield }', 'function* g() { x => yield }', 'function* g() { (x = yield) }',
    'var g = function* () { yield 1 }', 'function* g() { ({ m() { var yield } }) }', 'function* g() { ({ m: function() { var yield } }) }', 'function* g() { () => { var yield } }',
    'function* g() { x => { var yield } }', 'function* g() { for (yield;;); for (let x of yield); }', 'function* g() { yield\n++x }',
    'yield => 1', '(yield) => 1', 'function f(a = yield) {}', 'let [yield] = o', 'yield: 1', 'var yield', 'function f(yield) { var yield; yield: 1 }', 'y\\u0069eld = 1',
    'function f() { "use strict"; } function yield() {}', 'class A { yield() {} }',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 日本語の説明と位置
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('function* g() {\n  const yield = 1;\n}'), ['ジェネレーター（function*）の中では、yield を名前に使えません（yield はキーワードです。名前を変えます）', 2, 9]);
  assert.deepEqual(ja('function* g(a = yield) {}'), ['ジェネレーターの引数（既定値・分割代入の形）の中には、yield を書けません', 1, 17]);
  assert.deepEqual(ja('function* g() { [yield] = o }'), ['ジェネレーターの中の yield は式なので、分割代入・アロー関数の引数の名前の所には書けません（名前を変えます）', 1, 18]);
  assert.deepEqual(ja('function* g() {\n  yield\n  : 1 }'), ['ジェネレーターの中では、yield をラベルに使えません（yield はキーワードです。ラベルの名前を変えます）', 3, 3]);
  assert.deepEqual(ja('function* g() { yield => 1 }')[2], 23);
  assert.deepEqual(ja('function* g() { y\\u0069eld }'), ['キーワード「yield」は、「\\u」のエスケープを使って書けません', 1, 17]);
  assert.match(ja('function* g() { for (yield in o); }')[0], /for の「in」の左/);
});

test('P5-011：ジェネレーターの中のクラスの extends の後の、かっこのない yield は、本物と同じ strict の文面（行）。かっこの中の yield は通す', () => {
  for (const src of [
    'function* g() { class A extends yield {} }', 'function* g() { class A extends yield 1 {} }', 'function* g() { (class extends yield {}) }',
    'function* g() {\n  class A extends yield\n  {} }', 'function* g() { class A extends yield.x {} }', 'function* g() { class A extends yield() {} }',
    'function* g() { class A extends yield => 1 {} }', 'function* g() { class A extends y\\u0069eld {} }', 'function* g(a = class extends yield {}) {}',
    'function* g() { class A extends yield, B {} }', 'function* g() {\n  x = 1;\n  class A extends yield\n{} }', 'function* g() { class yield extends yield {} }',
  ]) {
    const real = nodeCheck(src);
    assert.ok(real, `本物は誤りにする：${src}`);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  }
  for (const src of [
    'function* g() { class A extends (yield) {} }', 'function* g() { class A extends f(yield) {} }', 'function* g() { class A extends (yield, B) {} }',
    'function* g() { class A extends B { m() { return 1 } } }', 'function* g() { class A extends (yield 1) {} }',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  try { parse('function* g() {\n  class A extends yield {}\n}'); assert.fail('誤りにする'); } catch (e) {
    assert.deepEqual([e.message, e.loc.line, e.loc.column], ['クラスの extends の後には、かっこなしで yield を書けません（クラスの中は strict モードです。yield の式は、かっこで囲みます）', 2, 19]);
  }
});

test('P5-012：ジェネレーター・async の関数の中のクラスの計算したフィールド名（`[yield 1] = 1`）は通す。「=」の後の初期値の yield・await は本物と同じ文面（行）', () => {
  for (const src of [
    'function* g() { class C { [yield 1] = 1; } }', 'function* g() { class C { static [yield] = 1; } }', 'function* g() { class C { [yield 1]; } }',
    'function* g() { (class { [yield 1] = 1; [yield 2]() {} }) }', 'async function f() { class C { [await 1] = 1; } }',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  for (const src of [
    'function* g() { class C { x = yield; } }', 'function* g() { class C { [yield] = yield; } }', 'function* g() {\n  class C {\n    static [yield 1] =\n      yield 2; } }',
    'async function f() { class C { x = await 1; } }',
  ]) {
    const real = nodeCheck(src);
    assert.ok(real, `本物は誤りにする：${src}`);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  }
});

test('P2-009：1 つの文の所（if・else・ループ・with・ラベルの後）の宣言と、中身が式のアロー関数の let は、本物と同じ文面（行）。名前の let は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // アロー関数の { 忘れ（let は名前なので、次の名前で止まる。const・var はそこで止まる）
    'const f = (x) =>\n  let y = x;\n  return y;\n', 'f = x =>\n  let y;', 'f = async x => let y;', 'x = let y;', 'const f = (x) =>\n  const y = x;\n', 'f = x => var y = 1;',
    '"use strict"; f = x => let y;', '"use strict";\nf = x =>\n  let y;',
    // strict のコードの、分割代入の左辺の中の let（左辺は別に読むので、変換器の strict で止める。クラスの中も strict）
    'class A { m() { [let] = a; } }', 'class A { m() { ({x: let} = a); } }',
    // 1 つの文の所の let（let の行）
    'if (a) let x = 1;', 'while (a) let x = 1;', 'x = 1;\nif (a)\n  let y = 1;', 'label: let x = 1;', 'if (a) let [x] = 1;', 'if (a) let\n[x] = 1;', 'if (a) let {x} = 1;',
    'do let x = 1; while (0)', 'if (a) {} else let x = 1;', 'with (a) let x = 1;', 'for (x of y) let z = 1;', 'for (let i = 0; i < 3; i++) let x = i;', 'if (a) let /*c*/ x;',
    'if (a) let target;', '"use strict"; if (a) let x = 1;', '"use strict"; label: let x', 'function g() { if (a) let x = 1; }', 'if (a) let x = await 1;',
    // const・class
    'if (a) const x = 1;', 'while (a) const x = 1;', 'label: const x = 1;', 'for (x in y) const z = 1;', 'if (a) const x;', 'if (a) class A {}', 'if (a) {} else class A {}',
    'do class A {} while (0)', 'for (;;) class A {}', 'if (a) const x = 1; else let y = 2;',
    // 関数
    'for (;;) function f() {}', 'while (a) function f() {}', 'if (a) label: function f() {}', 'while (a) label: function f() {}', 'if (a) async function f() {}',
    'if (a) function* g() {}', 'label: async function f() {}', 'label: function* f() {}', 'while (a) async function f() {}', 'if (a) async function* f() {}',
    '"use strict"; if (a) function f() {}', '"use strict"; label: function f() {}', '"use strict"; while (a) function f() {}', '"use strict"; if (a) function* f() {}',
    'class A { m() { if (a) function f() {} } }', 'function g() { "use strict"; if (a) function f() {} }',
    // 先に出会う誤り
    'if (a) let x = 1; else 1', 'if (a) let x\n1/', 'while (a) function f() {}\n)', 'if (a)\n  let x = 1\n)', 'if (a) let\nx = 1\n)', 'if (a) class A {}\n)', 'if (a) const x = 1\n)',
    'if (a) let x;\nlet x;', 'let x;\nif (a) let x;', 'if (a) let x = 1;\nreturn;', 'return;\nif (a) let x = 1;', 'if (a) let yield = 1;', 'if (a) let of = 1;',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  const pass = [
    'if (a) var x = 1;', 'if (a) function f() {}', 'label: function f() {}', 'if (a) {} else function f() {}', 'label: label2: function f() {}', 'a: if (b) function f() {}',
    'if (a) let\nx = 1;', 'label: let\nx = 1;', 'if (a) let;', 'if (a) let in b;', 'if (a) let // c\n x;', 'if (a) let\n{x}', 'if (a) letter = 1;', 'x = let;',
    'f = x => let[0] = 1;', 'f = () =>\n  let\n  y;', 'foo()\nlet x = 1;', 'if (a) { let x = 1; }', 'switch (a) { case 1: let x = 1; }', 'class B extends A { m() { let x = 1; } }',
  ];
  for (const src of pass) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 名前の let は、acorn と同じ形
  for (const src of ['if (a) let\nx = 1;', 'label: let\nx = 1;', 'if (a) let in b;', 'f = x => let[0] = 1;', 'foo()\nlet x = 1;', 'do let; while (0)']) same(src);
  // 日本語の説明と位置
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('if (a)\n  let x = 1;'), ['if・else・ループ（while・for・do）・with・ラベルの後の、1 つの文の所には、let の宣言を書けません（{ } のブロックで囲み、その中に書きます）', 2, 3]);
  assert.deepEqual(ja('while (a) function f() {}'), ['関数の宣言は、いちばん外・{ } のブロックの中・if の後にだけ書けます（{ } のブロックで囲みます）', 1, 11]);
  assert.deepEqual(ja('"use strict";\nf = x => let;'), ['strict モードでは、let を名前に使えません', 2, 10]);
});

test('P2-011：引数の並びの空の所・「=>」の前の誤り・使えない所の super は、本物と同じ文面（行）。変換が落ちない。メソッドの中の super は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}：${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // 引数の並びの空の所（2 つ目の「,」の行）。中身のない「...」の次の「,」
    'f(1,,2)', 'x = 1;\nf(1,,2);', 'f(1,\n,2)', 'f(1,2,,)', 'new f(1,,2)', 'f(1,/*c*/,2)', 'f(1,\n// c\n,2)', 'f(...a,,)', 'f(1,,', 'a.b(c)(1,,2)', 'f(...,1)', 'f(,)',
    // 「=>」の前が、名前でもかっこの並びでもない（左の式の始まりの行）
    'f(1 =>', 'f(1\n=>', 'f(\n1\n=>', 'f(a +\n1 =>', 'f(a,\n1 =>', 'f(a\n, 1 =>', 'f(1 =>\n2)', 'f(a.b => 1)', 'f(1, 2 =>', 'f(1 => {})', 'f(a,\nb +\n1 =>',
    'f(a +\n1, 2 =>', 'x = 1 =>', 'x =\n1 =>', 'f(-1 =>', 'f(-\n1 =>', 'f(a + -1 =>', 'f(typeof 1 =>', 'f(=>', '=>', 'f(a b =>', 'f(a, b =>',
    // 使えない所の super（super の行）
    'super(1;', 'super(1)', 'x = 1\nsuper(1;', 'x = 1;\nsuper.x;', 'super', 'super\n.x', 'function f(){ super(1; }', 'function f(){ super.x }', 'super(1 =>',
    '({ m(){ super(1) } })', '({ constructor(){ super() } })', '({ f: function(){ super.x } })', 'class A { m(){ super(1) } }', 'class A { constructor(){ super(1) } }',
    'class A extends B { m(){ super(1) } }', 'class A extends B { x = super() }', 'class A extends B { static { super() } }', 'class A extends B { static constructor(){ super() } }',
    'class A extends B { constructor(){ super?.x } }', 'class A extends B { constructor(){ super } }', 'class A extends B { constructor(){ function g(){ super(1) } } }',
    'class A extends B { constructor(){ class C { m(){ super() } } } }', 'class A extends B { constructor(){ ({ m(){ super() } }) } }', 'class A extends B { [super.x](){} }',
    'class A extends B { constructor(){ super(1; } }', 'f(1,,super.x)', 'super.x;\nf(1,,2)',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  const pass = [
    'class A extends B { constructor(){ super(1); } }', 'class A extends B { constructor(){ () => super(1) } }', 'class A extends B { constructor(a = super()){} }',
    'class A extends B { "constructor"(){ super() } }', 'class A extends B { x = super.y }', 'class A { static { super.x } }', 'class A extends B { static m(){ super.x } }',
    'class A extends B { m(){ super[x] } }', '({ m(){ super.x } })', '({ get x(){ return super.x } })', '({ set x(v){ super.x = v } })', '({ m(){ return () => super.x } })',
    '({ m(){ class C extends super.x {} } })', 'f(a => 1, (b) => 2)', 'f(...a, 1)', '[1,,2]',
  ];
  for (const src of pass) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    same(src);
  }
  // 日本語の説明と位置
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('f(1,\n  ,2)'), ['引数の並びに、空の所があります（「,」と「,」の間に引数を書くか、「,」を 1 つ消します）', 2, 3]);
  assert.deepEqual(ja('f(a +\n1 =>'), ['「=>」の前に書けるのは、引数の名前か、かっこで囲んだ引数の並び（`(a, b) =>`）だけです', 1, 3]);
  assert.deepEqual(ja('x = 1;\n  super(1);'), ['super(…) は、extends の付いたクラスの constructor の中でだけ呼べます', 2, 3]);
  assert.deepEqual(ja('function f() { super.x; }'), ['super は、メソッド（クラス・オブジェクトの中で「名前() { }」と書いた関数）の中で、「super.名前」の形でだけ使えます', 1, 16]);
});

test('P2-012：テンプレートの誤ったエスケープと、${ } の中の式の後に「}」が来ないものは、本物と同じ文面（行）。変換が落ちない。タグ付きは通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // 誤ったエスケープ（16 進・Unicode・大きすぎる数・8 進・\8 \9）。${ } の後・改行の後・閉じていないテンプレートの中も
    '`\\x`', '`\\x1`', '`\\xg1`', 'x = `a\\x4`', '`\\u{`', '`\\u{}`', '`\\u12`', '`\\u{41`', '`\\u{zz}`', '`\\u`', 'x = `a\\u00`', '`\\u{110000}`',
    '`\\01`', '`\\1`', '`\\08`', '`\\09`', '`\\8`', '"use strict"; `\\01`', 'x = `a${b}\\x`', 'x = `${a}\n\\x1`', 'x = `a\n\n\\xg`', '`a\r\n\\x`',
    '`\\x`\n\n', '`\\x', '`a\n\\x', '`${`\\x`}`', '`\\x\\u{`', '`\\u{110000}\\x`',
    // 前の誤りが先・テンプレートの誤りが先
    'x = 1 +; `\\x`', '`\\x` +;', '`\\x` ＃', '＃ `\\x`', '`\\x${a b}`', '`${a b}\\x`', 'x = `\\x`\nf(', 'x = 1\nlet x; `\\x`', '`\\x`; let x; let x;',
    // ${ } の中の式の後に「}」が来ない（式の始まりの行）
    'x = `a${b', '`${ a b }`', 'x = `a${b\n\n', '`${a}${b c}`', '`${a; b}`', 'x = `${a}`; y = `${b', '`${ a b`', 'x = `${a\nb}`', '`${a)}`', '`${a]}`',
    '`${\n a b}`', '`${a\n+ b c}`', '`${a /* c */ b}`', 'f(`${a b}`)', '`${a => b c}`', '`${function(){} x}`', '`${`${a b}`}`', '`${a ＃}`', '`${a ＃`', '`${1 2}`',
    // 式が途中・式がない・式の中の誤りは、別の文面
    'x = `${a +`', '`${`', '`${f(}`', '`${a,}`', 'tag`\\x${a b}`',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of ['`a\\u{1F600}b`', '`\\0`', '`\\u{0041}`', '`\\u{00000000041}`', '`a\\\\x`', '`\\\\u{`', 'tag`\\x`', 'tag`\\u{`', 'tag`\\01`', 'tag`\\u{41`']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // タグ付きの誤ったエスケープは cooked が null（acorn と同じ）
  for (const src of ['tag`\\x`', 'tag`\\u{`', 'tag`a${1}\\01${2}\\u{110000}`', 'tag`\\u{41`', 'x = `\\u{1F600}\\x41\\u0041`']) same(src);
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = `a\\x4`'), ['「\\x」の後には、16 進の数字を 2 つ書きます（例：\\x41）（「\\」そのものは「\\\\」と書きます）', 1, 7]);
  assert.deepEqual(ja('`\\u{`'), ['「\\u」の後には、16 進の数字を 4 つか、{ } で囲んだ 16 進の数字を書きます（例：\\u0041・\\u{1F600}）（「\\」そのものは「\\\\」と書きます）', 1, 2]);
  assert.deepEqual(ja('`\\u{110000}`'), ['「\\u{ }」の中の数が大きすぎます（10FFFF までです）', 1, 2]);
  assert.deepEqual(ja('`a\n\\01`'), ['テンプレート文字列には、「\\」の後に数字（8 進のエスケープ）は書けません（\\0 だけは書けます）（「\\」そのものは「\\\\」と書きます）', 2, 1]);
  assert.deepEqual(ja('`\\9`'), ['テンプレート文字列には、「\\8」「\\9」は書けません（「\\」そのものは「\\\\」と書きます）', 1, 2]);
  assert.deepEqual(ja('`\\x` +;'), ['「\\x」の後には、16 進の数字を 2 つ書きます（例：\\x41）（「\\」そのものは「\\\\」と書きます）', 1, 2]);
  assert.deepEqual(ja('x = `${\n  a b}`'), ['${ } の中には式を 1 つだけ書き、「}」で閉じます', 2, 3]);
});

test('P2-020：文字列の誤ったエスケープ・${ } の中の「\\」・書けない所のテンプレートは、本物と同じ文面（行）。変換が落ちない', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // 文字列の誤ったエスケープ（16 進・Unicode・大きすぎる数）。閉じていない文字列・行の続き・${ } の中も
    '"a\\x"', "'a\\x4'", '"\\u"', '"\\u12"', '"\\u{110000}"', '"\\u{12"', '"\\u{}"', 'x = 1;\ny = "a\\xg";', 'x\n= "\\uZZZZ"', '"a\\\n\\x1"',
    '"\\x', 'x = "a\\x', "f('\\u{1g}')", 'f(\n"\\u{"', 'x = `${ "\\x" }`', '`${"\\x"}`', '"\\u{110000}" + 1',
    // 前の誤りが先・文字列の誤りが先（本物は、文字列を 1 つ先まで読む）
    '"a\\x" +;', 'x = 1 +;\n"\\x"', 'f(1, "\\x"', 'x = 1 1 "\\x"', 'a "\\x"', 'a b "\\x"', '"\\x" ＃', '＃ "\\x"', '"\\x" #', '"\\x" `\\x`', '`\\x` "\\x"',
    'a\\u0062 "\\x"', '"\\x" a\\u00', '/\\x/; "\\x"', '"\\x"; let x; let x;', 'let x; let x; "\\x"', '"abc\n"\\x"', "'abc\n'\\u{'",
    // ${ } の中・名前のすぐ後の「\」（本物は名前ごと書けない字句にする）。間に空白があれば、前の誤り
    '`${\\x}`', 'x = `${\\x}`;', '`${\\}`', '`${ \\x }`', '`${a}${\\x}`', '`${a\\x}`', '`${a \\x}`', '`${\\u0062 \\x}`',
    'x = a\\x', 'f(a\\x', 'f(a \\x', 'x = 1 a\\x', 'a\\x', 'ab\\', 'a.b\\x', 'x = a\\u0062\\x',
    // 閉じていない文字列の次の行の「\」：u が続けばその行、続かなければ文字列の行
    '"abc\n#"', '"abc\n\\u0"', '"abc\n\\x"', '"abc\n\\\\x"', '"abc\n\\',
    // 書けない所のテンプレート（オブジェクトのプロパティの名前・宣言の名前）
    '`${{`', '`${{`;\nx', 'a\n`${{`', '`${ {`', 'x = {`a`: 1}', 'var `a`', 'let {`a`}', 'let {`a`} = 1',
    // 閉じていない ${ { } は、別の文面
    '`a${{}`', '`${{ }`',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  for (const src of ['"\\x41\\u0041\\u{41}"', '"\\08"', '"\\1"', '"\\8"', '"\\u{0}"', '"\\u{10FFFF}"', "'\\u{1F600}\\x41'", '"a\\\\x"', '`${{}}`', '`${ {a:1} }`', '`${\\u0062}`', '({ a: 1 `b` })', 'x = `a` `b`']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  same('x = "\\x41\\u0041\\u{1F600}"');
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = "a\\x4"'), ['「\\x」の後には、16 進の数字を 2 つ書きます（例：\\x41）（「\\」そのものは「\\\\」と書きます）', 1, 7]);
  assert.deepEqual(ja('x\n= "\\u{"'), ['「\\u」の後には、16 進の数字を 4 つか、{ } で囲んだ 16 進の数字を書きます（例：\\u0041・\\u{1F600}）（「\\」そのものは「\\\\」と書きます）', 2, 4]);
  assert.deepEqual(ja("'\\u{110000}'"), ['「\\u{ }」の中の数が大きすぎます（10FFFF までです）', 1, 2]);
  assert.deepEqual(ja('`${a\\x}`'), ['「\\」は、文字列・コメントの外には書けません', 1, 5]);
  assert.deepEqual(ja('x = {\n  `a`: 1}'), ['ここにテンプレート文字列（「`」で囲んだもの）は書けません', 2, 3]);
});

test('P2-013：名前の中の \\u エスケープは、本物と同じく通し、名前は acorn と同じ。誤ったエスケープ・エスケープで書いたキーワードは、本物と同じ行・文面', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  // 本物が通す：名前は読み解いたもの（acorn と同じ）
  for (const src of [
    'a\\u0062 = 1;', 'var \\u0061 = 1;', '\\u{61}b = 1;', '\\u0061\\u0062 = 1', 'x = a\\u{62}c', 'x\\u0031 = 1', 'f(\\u0061, b\\u0062)', '\\u0061\n\\u0062',
    'o.\\u0061', 'o = {\\u0061: 1}', 'class A { \\u0061() {} }', 'class \\u0041 {}', '\\u0061 => 1', 'var y\\u0069eld = 1', 'é\\u0062 = 1', '\\u{1d400} = 1', 'a\\u{1d400}b = 1',
    // キーワードの名前でも、プロパティの名前の所は通す。場所でキーワードになる語は、名前の所なら通す
    'o.\\u0069f', 'o?.\\u0069f', 'o = {\\u0069f: 1}', 'class A { \\u0069f() {} }', 'o.\\u0069f = 1', 'x = { \\u0067et: 1 }', 'x = \\u0061sync', '\\u0061wait: 1', 'l\\u0065t = 1',
    // 文字列・コメント・テンプレートの文字の所はそのまま。${ } の中は名前
    '"\\u0061" + \\u0061', '// \\u00\nx', '`\\u0061${\\u0062}`', 'x = `${a\\u0062}`', '`${\\u0062}${c\\u0064}`', '`${`${\\u0062}`}`',
    'class A { #\\u0061 = 1; m() { this.#a } }',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    same(src);
  }
  for (const src of [
    // 誤ったエスケープ（名前の始まりより前に誤りがあれば、そちらが先）
    'a\\u00', 'a\\u{}', 'a\\u{zz}', 'a\\u12;', 'x = 1;\na\\u00', 'f(a\\u00)', 'a\\u00 +;', 'a\\u{110000}', '`${\\u00}`', '＃ a\\u00', 'a\\u00 ＃', 'x = 1 +;\na\\u00',
    // 名前に使えない文字
    '\\u0031x', '\\u0020', 'a\\u0020b', '\\u{0}', 'let \\u{1F600}', 'a\\u{1F600}',
    // エスケープで書いたキーワード
    'var \\u0076ar = 1', 'let \\u0069f = 1', 'x = \\u0074his', 'x = \\u0074rue', '\\u0069f (1);', 'x = t\\u0079peof 1', 'x = 1\n\\u0076ar', '\\u0069f\nx = 1 +;', 'x = 1 +;\n\\u0069f',
    '({\\u0069f} = o)', 'x = {\\u0069f}', '\\u0061sync function f(){}', 'x = { \\u0067et a(){} }', 'new.t\\u0061rget', '`${\\u0069f}`',
    'async function f(){ \\u0061wait x }', 'function* g(){ \\u0079ield 1 }',
    // 読み解いた名前で、ほかの誤りも本物と同じ
    'a \\u0062', 'let \\u0061; let a;', 'let l\\u0065t', '"use strict"; var y\\u0069eld', '`${\\u0062 c}`',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = a\\u00'), ['名前の中の「\\u」の後には、16 進の数字を 4 つか、{ } で囲んだ 16 進の数字を書きます（例：\\u0041・\\u{41}）', 1, 6]);
  assert.deepEqual(ja('a\\u{110000}'), ['名前の中の「\\u{ }」の数が大きすぎます（10FFFF までです）', 1, 2]);
  assert.deepEqual(ja('ab\\u0020'), ['「\\u0020」が表す文字は、名前には使えません', 1, 3]);
  assert.deepEqual(ja('x = 1;\n  \\u0069f (1);'), ['キーワード「if」は、「\\u」のエスケープを使って書けません（そのまま「if」と書きます）', 2, 3]);
});

test('P2-014：for-in・for-of の左辺は、本物と同じ。書けない左辺は Invalid left-hand side in for-loop（左辺の行）。かっこ・呼び出しの左辺は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // 本物が誤りにする
    'for (1 of a) ;', 'for (1 in a) ;', 'for (a?.b of c) ;', 'for (a?.b in c) ;', 'for (a + b in c) ;', 'for (x++ of a) ;', 'for (\n1 of a) ;', 'for (this of a);', 'for (new A() of a);',
    'for (a = 1 of b);', 'for ((a = 1) of b);', 'for ("s" in a) ;', 'for (a, b in c);', 'for (`a` of b);', 'for (`${a}` of b);', 'for (a ? b : c in d);',
    'async function g() { for await (1 of a); }', 'for ((() => { for (1 in a); }) of b);',
    // 前から読んで先に出会う誤り
    'for (1 of a) +;', '1 = 2; for (1 of a);', 'for (1 of a); 1 = 2;', 'for (1 of a) { 2 = 3 }', 'x = 1;\nfor (1 of a) {\n  x +;\n}', 'for (x of a b);', 'for (a in b c);', 'for ((\na\n) of b) x;\n1 +;', 'for (a +', 'for (a b) ;',
    // 本物が通す
    'for (f() in a) ;', 'for (f() of a) ;', 'for ((a) of b) ;', 'for ((a) in b) ;', 'for ((f()) of a) ;', 'for ((a.b) in c);', 'for ((async) of a);', 'for (f(a, (b)) in c);', 'for (f()\nin a);',
    'async function g() { for await ((x) of a); }', 'for ((a)\nof b) {}\nx = 1', 'for (of of a);', 'for (a.b of c) ;', 'for ([a] of b) ;', 'for ({a} in b) ;',
  ]) sameAsNode(src);
  // 通る左辺の AST は acorn と同じ。呼び出しは CallExpression のまま（実行したときの ReferenceError）
  for (const src of ['for ((a) of b) {}', 'for ((a.b) in c);', 'async function g() { for await ((x) of a); }', 'for ((a)\nof b) {}\nx = 1', 'for (of of a);']) same(src);
  assert.equal(parse('for (f() in a) ;').body[0].left.type, 'CallExpression');
  assert.equal(parse('for ((f()) of a) ;').body[0].left.type, 'CallExpression');
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = 1;\nfor (1 of a) {}'), ['for の in・of の左には、変数かプロパティを書きます（値を 1 つずつ入れる所です）', 2, 6]);
});

test('P2-015：閉じていない /* は、本物と同じ /* の行の Invalid or unexpected token。\\r 単独・\\u2028・\\u2029 は、本物と同じく行の区切りに数える', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // 閉じていない /*（その前の誤りが先。引数の後なら missing )）
    '/*', 'x = 1;\n/* abc\n\ny', 'x = 1 /* a', 'x = (1 /*\n a', 'x = 1 /* a *', '/* a */ x = 1; /*/', '/* a */\n/* b', 'f(1 /*', '"a\n/*', '1 +;\n/*', '/* a */ x = 1;',
    // 行の区切り
    'x = 1;\r1 +;', 'x = 1;\u20281 +;', 'x = 1;\u20291 +;', 'x = 1;\r\n1 +;', 'x = 1;\r\r1 +;', 'x = 1;\n\r\n1 +;', '/* a\r b */ 1 +;', 'x = 1\ry = 2\r#',
    'x = 1;\u2028y = 2\u2028let x; let x;', 'x = 1 +\r', 'x = 1 +\u2028', 'x = `a\r', 'a\u2028b +;', 'return\u20281', 'x = 1\u2028++y\u2028;', 'x = 1;\r',
    // 1 行のコメントも \r・\u2028・\u2029 で終わる。文字列・テンプレートの中の \u2028 は文字のまま（行には数える）
    '// c\u2028 1 +;', 'x = 1; // c\r 1+;', '"😀"; // a\u2028// b\u2029 1 +;', '// a\u2028x = "b\u2028c" // d\u2028 1 +;', '#! a\u2028 1 +;',
    'x = "a\u2028b"; 1+;', 'x = `a\rb`\r1+;', 'x = `a${1}\u2028${2}`;\n1+;', 'x = "a\rb";', 'x = "a\u2028b"; // c\u2029y = 1',
  ]) sameAsNode(src);
  // 文字列・テンプレートの中の \u2028・\u2029 の値はそのまま。テンプレートの \r は \n（本物と同じ）
  const p = parse('x = "a\u2028b"; y = `c\u2029d`;\rz = `e\rf`;');
  assert.equal(p.body[0].expression.right.value, 'a\u2028b');
  assert.deepEqual(p.body[1].expression.right.quasis[0].value, { raw: 'c\u2029d', cooked: 'c\u2029d' });
  assert.deepEqual(p.body[2].expression.right.quasis[0].value, { raw: 'e\nf', cooked: 'e\nf' });
  assert.deepEqual([p.body[1].loc, p.body[2].loc], [{ line: 2, column: 5 }, { line: 4, column: 1 }]);   // 文字列・テンプレートの中の \u2028・\u2029 も行に数える
  same('x = 1;\u2028y = "a\u2028b";\u2029z = 3;');
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = 1;\ny = 2 /* a\n'), ['コメントが閉じていません（「/*」で始めたコメントは、「*/」で閉じます）', 2, 7]);
});

test('P2-016：場所の違う private の名前（`a #b`）は、本物と同じ Unexpected identifier \'#b\'。デコレーター（`@dec`）は、本物（Node 22）と同じく、いつも Invalid or unexpected token', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.ok(real, `本物は誤りにする：${src}`);
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // # で始まる名前
    'a #b', 'a #b c', 'x = 1;\nlet y = a #b', 'class A { #x; m() { a #x } }', 'x = { #b: 1 }', 'a #\\u0062', 'a #$', 'a #ｂ', 'f(1 #b',
    // デコレーター（クラス・メソッド・フィールド・式・行の始め。前の誤りが先、引数の後は missing )）
    '@dec class A {}', '@dec\nclass A {}', 'x = 1;\n@dec class A {}', 'let x = 1\n@dec class A {}', '"use strict"; @dec class A {}',
    'class A { @dec m() {} }', 'class A { @dec #x = 1 }', 'class A {\n  @dec static x = 1;\n}', 'x = @dec class {}', '@dec.a class A {}', '@(dec) class A {}',
    '@dec(1) class A {}', 'f(1 @dec', '1 +;\n@dec class A {}',
  ]) sameAsNode(src);
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = 1;\n@dec class A {}'), ['「@」（デコレーター）は、まだ JavaScript（Node 22）では書けません', 2, 1]);
  assert.deepEqual(ja('a #b'), ['ここで「#b」は書けません', 1, 3]);
});

test('P2-021：閉じていない正規表現は、本物と同じ「/」の行の Invalid regular expression: missing /。前の誤りが先・閉じた正規表現は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // Lezer が行の終わり・「\」の前で切って RegExp と読むもの
    'x = /a\n/;', 'x = /a', 'x = /a\\', 'x = /a\\\n/;', 'x = /a\r/;', 'x = /a /;', '/a\n/', 'f(/a\n)', 'if (a) /a\n', '`${/a\n}`', 'x = /a/;\ny = /b\n',
    'x = 1;\n/a\\/', 'f(1,\n/a', 'x = /a\n/b/;', 'x = /a/ / /b\n', 'x = /a\\u', 'a\\u0062 = /c\n', 'x = /\\', 'x = /a #', '/a\nlet x; let x;', 'x = /a\n + "\\x"',
    // Lezer が読めずに「/」の所を誤りにするもの（[ ] の中の改行・「/」だけ）
    'x = /[a\n]/;', 'x = /[/;\n', '/\n', '/', 'x = /\n', 'x = /',
  ]) {
    assert.equal(nodeCheck(src)?.message, 'Invalid regular expression: missing /', `本物の文面：${src}`);
    sameAsNode(src);
  }
  // 前の誤りが先
  for (const src of ['x = 1 +;\ny = /b\n', 'x = /a/ +;\ny=/b\n', 'x = "\\x" + /a\n', 'x = # /a\n', 'let x; let x; /a\n']) {
    assert.notEqual(nodeCheck(src)?.message, 'Invalid regular expression: missing /', `本物の文面：${src}`);
    sameAsNode(src);
  }
  for (const src of ['x = /a/;\n/* c */', 'x = a / b / c', 'x = /[/]/;', 'x = /a\\/b/;', 'x = 1 // c /\n', 'x = `${a}` / 2;', 'x = (1) /a\n', 'x = 1 / 2\n/b']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    assert.doesNotThrow(() => parse(src), src);
  }
  // 中身の誤った閉じた正規表現が先なら、そちらの行（文面は今のまま）
  assert.equal(nodeCheck('x = /(/;\ny = /b\n').line, 1);
  assert.throws(() => parse('x = /(/;\ny = /b\n'), (e) => e.loc.line === 1 && e.messageEn !== 'Invalid regular expression: missing /');
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = 1;\ny = /a\n/;'), ['正規表現が閉じていません（「/」で始めた正規表現は、同じ行のうちに「/」で閉じます）', 2, 5]);
});

test('P2-022：名前と読む await・yield（async・ジェネレーターの外。strict でない）の後に (・[・`・- などが続く形は、acorn と同じ呼び出し・メンバー・二項演算。構文の誤りの有無は本物と同じ', () => {
  for (const src of [
    'x = await (1);', 'await (1)', 'await[1]', 'await `x`', 'await -1', 'await + 1 * 2', 'await(await(1))', 'await (1)\n(2)',
    'x = yield -1;', 'yield (1)', 'yield `a`', 'yield -1', 'yield * 2', 'yield + 1 * 2', 'f(await (1), yield [2])',
    'function f() { return await (1) + yield(2); }', 'function* g() { () => yield (1) }', 'async function g() { () => await (1) }',
    'async function f() { class A { x = await (1) } }', 'async function f() { await (1) }', 'function* g() { yield (1) }',
    // 行が変わると、名前で文が終わる（改行を含むコメントも）
    'x = await\nf', 'yield\n1', 'await\n(1)', 'x = await\n[1]', 'await ++\nx', 'yield\n++x', 'await /* \n */ f', 'x = yield /*\n*/ 1',
    // 左辺・分割代入の中
    '[await[0]] = a', '({a: yield (1).b} = o)', 'for (yield[0] in o);', '[x = await (1)] = a',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    same(src);
  }
  // 呼び出しの左辺は、本物が通す（acorn は誤りにする）
  for (const src of ['await (1) = 2', 'for (await (1) of a);']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${src}`);
    const s = parse(src).body[0];
    assert.equal((s.expression ?? s).left.type, 'CallExpression', src);
  }
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    'f(await\n1)', 'x = await (1', 'await (1) +;', 'yield (1', 'x = yield -;', 'await [1\n', 'await\n(1)\nlet x; let x;', 'x = await (1);\nawait 2', 'yield (1)\nyield 2',
    '"use strict"; yield (1)', 'await /x/', 'await `${1 +}`', 'let x = await (1); let x;', 'await /* \n */ f g', 'await (1) &&= 2',
  ]) {
    assert.ok(nodeCheck(src), `本物は誤りにする：${src}`);
    sameAsNode(src);
  }
});

test('P2-023：for の左辺の分割の形・アロー関数のかっこの引数・「...」の後の要素・for-of の async と let は、本物と同じ文面（行）。書ける形は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  for (const src of [
    // Invalid destructuring assignment target
    'for ([1] of b);', 'for ([1] in b);', 'for ({a: 1} of b);', 'for ({a: 1} in d);', 'for ([f()] of c);', 'for ([\n1] of b);', 'x = 1;\nfor ([1] of b);',
    'f((1) => 1);', '((a)) => 1;', '(a, 1) => 1;', '([1]) => 1;', '({a: 1}) => 1;', 'f(([1]) => 1);', '(a.b) => 1;', '("a") => 1;', '((a), b) => 1;',
    'x = (a, 1) => 1;', 'x = 1 + (1) => 1;', '(a, b = 1, {c: 1}) => 1;', '(a, [b], (c)) => 1;', 'f((a,\n1) => 1);', '(a,\nb,\n(c)) => 1;', '(\n[1]) => 1;',
    // Rest element must be last element
    'for ([...a, b] of c);', 'for ([...a,] of c);', 'for ({...a, b} of c);', '([...a, b]) => 1;', '([...a, b] = c);', '[...a,\nb] = c;', '[\n...a,\n] = c;',
    '({\n...a,\nb} = c);', '[...a.b, c] = d;', 'for ([...a.b, c] of d);', 'let [...a, b] = c;', 'function f([...a, b]) {}', 'for (let [...a, b] of c);', '[[...a, b]] = c;', '({...a,} = c);',
    // for-of の左辺の async・let
    'for (async of a);', 'for (\nasync of a);', 'for (let.x of a);', 'for (\nlet.x of a);', 'for (let.x of a) +;',
    // 前から読んで先に出会う誤り
    '1 = 2; for ([1] of b);', 'for ([1] of b) +;', 'x +;\n((a)) => 1;',
    'for ([...a, b] of c) +;', 'let [...a, b] = c; +;', 'x +;\nlet [...a, b] = c;', 'for (async of a) {}\nx +;', '((a)) => 1; +;', 'let [a, [...b, c]] = d\n+;',
    // 本物が通す
    'for ([a.b] of c);', 'for ([...a.b] of c);', 'for ([(a)] of c);', 'for ([a = 1] of c);', 'for ([a, ...b.c] of d);', 'for ({a: b.c} of d);', 'for (async.x of a);',
    'for ((async) of a);', 'for (async in a);', 'for (let.x in a);', 'for (lets of a);', 'for (asyncx of a);', 'async function f(){ for await (async of a); }',
    'for ([...a] of b);', 'for ({...a} of b);', '[...a] = b;', 'x = [...a, b];', 'for ([a, , b] of c);', 'for ([a,] of c);', '(a = 1) => 1;', '(a, [b], {c}) => 1;',
  ]) sameAsNode(src);
  // 通る左辺の AST は acorn と同じ
  for (const src of ['for ([a.b] of c);', 'for ([...a.b] of c);', 'for ({a: b.c} of d);', 'for (async.x of a);', 'for ((async) of a);', 'for ([a = 1, ...b.c] in d);']) same(src);
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = 1;\n[a, ...b, c] = d;'), ['分割の形の「...」（残りをまとめる所）は、いちばん最後に書きます（後ろに要素も「,」も書けません）', 2, 5]);
  assert.deepEqual(ja('for (\n  async of a);')?.slice(1), [2, 3]);
  assert.deepEqual(ja('x = (a,\n  1) => 1;')?.slice(1), [2, 3]);
});

test('P2-024：エスケープで書いた let・宣言していない private の名前・async の中の宣言の await・with の中の関数の宣言は、本物と同じ文面（行）。書ける形は通す', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc.line, message: e.messageEn }; assert.ok(e instanceof JSSyntaxError, `${src}\n${e}`); }
    assert.deepEqual(mine, real, JSON.stringify(src));
  };
  const L = 'l\\u0065t', A = '\\u0061wait';
  for (const src of [
    // エスケープで書いた let は、いつも名前（本物は次の字で止める。strict ではキーワードのエスケープ）
    `${L} x = 1;`, `a;\n${L} x, y;`, `${L} {a} = 1;`, `for (${L} x of a);`, `for (${L} x = 0;;);`, `if (a) ${L} x;`, `${L} yield = 1;`,
    `"use strict"; ${L} = 1;`, `class A { m() { ${L} = 1; } }`,
    // 宣言していない private の名前（クラスの外は使った所で、クラスの中はクラスの終わりで、本物が気づく）
    'o.#a;', 'x = 1;\no.#a;', '#a in o;', 'o?.#a', 'class A { m(){ o.#b; } }', 'class A { m(){ #b in o; } }', 'o.#b;\no.#a;', 'o.#a;\nclass A { #a }',
    'class A { m() { o.#a } }\nclass B { #a }', 'class A { m(){ o.#x; class B { n(){ o.#y } } } }', 'class A { m(){ class B { n(){ o.#y } } o.#x; } }',
    'class A extends B { [o.#c]() {} }', 'o.#a; 1 +;', 'class A { m(){ o.#b } }\n1 +;', 'class A { m(){ o.#b } \n 1 +; }', 'class A { #a; m() { o.#b; } }\nx = 1 +;',
    'o.#a;\nwith (a) {}', 'with (a) {}\no.#a;', 'x = 1 +;\no.#a;',
    // async の関数・static ブロックの中の、宣言する名前の await（エスケープで書いても同じ）
    `async function f() { var ${A}; }`, `async function f() { let ${A}; }`, `async () => { var ${A}; }`, `async function f() { var x, ${A}; }`,
    'async function f() { var await = 1; }', 'async function f() { const await = 1; }', 'class A { static { var await; } }', 'async function f() { class await {} }',
    'async function f() { try {} catch (await) {} }', 'async function f() { var {await} = 1; }', 'async function f(await) {}', 'async function f() { for (var await of a); }',
    'async function f() { var\nawait; }', 'async function f() { function await() {} }', '(async function await() {})', 'async (await) => 1',
    'async function f() { var {a: await} = 1; }', 'async function f() { var [await] = 1; }', 'async function f() { (await) => 1; }',
    // with の中身の関数の宣言（with をまだ扱わないことより、本物の構文エラーが先）
    'with (a) function f() {}', 'with (a)\n  function f() {}', 'with (a) let x = 1;', 'with (a) class A {}',
    // 本物が通す
    `${L}\nx = 1;`, `x = ${L};`, `${L} = 1;`, `${L};`, `${L} [a] = 1;`, `${L}\n[a] = 1;`, `for (${L} in a);`, `for (${L}[0] of a);`, `var ${L} = 1;`,
    'class A { #a; m(){ o.#a; } }', 'class A { #a; static m(o) { return #a in o && o?.#a; } }', 'class A { m() { o.#b } #b = 1; }', 'class A { #a; m() { class B { n() { o.#a } } } }',
    'class A { get #g() {} static #s() {} m() { this.#g; A.#s(); } }',
    `var ${A};`, 'async function await() {}', 'async function f() { (x) => { var await; } }', 'async function f() { function g() { var await; } }', 'var await; function await() {}',
  ]) sameAsNode(src);
  // エスケープで書いた let の名前の AST は acorn と同じ
  for (const src of [`${L}[a] = 1;`, `x = ${L};`, `for (${L} in a);`, `${L}\nx = 1;`]) same(src);
  const ja = (src) => { try { parse(src); } catch (e) { return [e.message, e.loc.line, e.loc.column]; } return null; };
  assert.deepEqual(ja('x = 1;\n  o.#a;'), ['private の名前「#a」は、それを宣言したクラスの中でだけ使えます（クラスの中に「#a」を宣言します）', 2, 5]);
  assert.deepEqual(ja('async function f() {\n  var await;\n}'), ['async の関数の中では、await を名前に使えません（await はキーワードです。名前を変えます）', 2, 7]);
  assert.deepEqual(ja(`"use strict";\n${L} = 1;`)?.slice(1), [2, 1]);
  assert.match(ja(`"use strict"; ${L} = 1;`)[0], /エスケープ/);
  assert.deepEqual(ja('async (\n  await) => 1')?.slice(1), [2, 3]);
  // 構文エラーのない with は、まだ扱わない
  assert.throws(() => parse('with (a) {}'), JSUnsupportedError);
});

// Phase 0 の 30 件（初学者のよくある構文の誤り。もとは scripts/spike/syntax-errors.mjs）。P2-010
const BEGINNER_CASES = [
  ['閉じかっこ忘れ（呼び出し）', 'console.log("a";\nlet x = 1;'],
  ['閉じかっこ忘れ（if）', 'let x = 1;\nif (x > 0 {\n  x = 2;\n}'],
  ['波かっこ忘れ（末尾）', 'function f() {\n  return 1;\n\nf();'],
  ['波かっこが多い', 'let x = 1;\n}\n'],
  ['文字列が閉じていない', 'let s = "abc;\nconsole.log(s);'],
  ['let の後に名前がない', 'let = 5;'],
  ['予約語を名前に', 'let class = 1;'],
  ['= を 2 回', 'let x = = 1;'],
  ['演算子の後に何もない', 'let x = 1 +;\n'],
  ['for の ; を , に', 'for (let i = 0, i < 3, i++) {\n}'],
  ['else の前に ;', 'if (a) {\n} ;else {\n}'],
  ['関数の引数の , 忘れ', 'function f(a b) {\n  return a;\n}'],
  ['配列の , 忘れ', 'let a = [1 2, 3];'],
  ['オブジェクトの : 忘れ', 'let o = { a 1 };'],
  ['const に値なし', 'const x;\nx = 1;'],
  ['同じ名前の let を 2 回', 'let x = 1;\nlet x = 2;'],
  ['ループの外の break', 'let x = 1;\nbreak;'],
  ['関数の外の return', 'let x = 1;\nreturn x;'],
  ['数に代入', 'let x = 1;\n1 = x;'],
  ['++ を式に', 'let x = 1;\n(x + 1)++;'],
  ['アロー関数の { 忘れ', 'const f = (a) => \n  let y = a;\n'],
  ['テンプレートが閉じていない', 'let s = `abc${1};\n'],
  ['?? と || を混ぜる', 'let x = a ?? b || c;'],
  ['-x ** 2', 'let x = -2 ** 2;'],
  ['分割代入の左辺に呼び出し', '[f()] = [1];'],
  ['不正な文字', 'let x = 1 # 2;'],
  ['全角の空白', 'let　x = 1;'],
  ['全角のかっこ', 'console.log（"a"）;'],
  ['await を async の外で', 'function f() { await g(); }'],
  ['yield を generator の外で', 'function f() { yield 1; }'],
];

test('P2-010：Phase 0 の 30 件（初学者のよくある構文の誤り）は、30 件すべてで本物と誤りの有無・行・文面が同じ', () => {
  assert.equal(BEGINNER_CASES.length, 30);
  let errors = 0;
  for (const [name, src] of BEGINNER_CASES) {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) {
      assert.ok(e instanceof JSSyntaxError, `${name}：構文エラーとして止める`);
      assert.ok(e.message.length > 0 && e.message !== e.messageEn, `${name}：日本語の説明がある`);
      mine = { line: e.loc.line, message: e.messageEn };
    }
    assert.deepEqual(mine, real, `${name}：${JSON.stringify(src)}`);
    if (real) errors++;
  }
  // 本物が通す 2 件（let = 5 は let という名前への代入、全角の空白は空白）のほかは、すべて誤り
  assert.equal(errors, 28);
});

test('P2-109：後置の ++・-- の後の (・.・[・?.・テンプレートは、本物と同じ構文エラー（行・文面）。間に改行があれば文を終える（セミコロンの自動挿入）', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) {
      assert.ok(e instanceof JSSyntaxError, JSON.stringify(src));
      assert.ok(e.message.length > 0 && e.message !== e.messageEn, `日本語の説明がある：${JSON.stringify(src)}`);
      mine = { line: e.loc.line, message: e.messageEn };
    }
    assert.deepEqual(mine, real, JSON.stringify(src));
    return real;
  };
  // 同じ行で続ける形は、続けた字句で止める（呼び出し・メンバー・?.・テンプレート。前置の演算子・プロパティの後置も）
  for (const src of [
    'x++();', 'x--();', 'x++ ();', 'x++ /* c */ ();', 'x++`a`;', 'x++.a;', 'x++[0];', 'x++?.();', 'x++.a.b();', 'a.b++();', 'a[0]--(1);',
    '-x++();', '!x++[0];', 'x++()++;', 'let y = 1;\ny = x++(1);', 'x++\n.a;', 'x--\n\n?.a', 'a = x++\n[0]\nb++\n.c',
    // 式の右の端でない・かっこの中・for の見出しの中は、改行があっても自動挿入しない
    'f(a ? x++() : b);', 'a ? x++\n(1) : b', '(x++\n(1));', 'a[x++\n(1)];', '({ a: x++\n(1) });', '[x++\n(1)]', 'class A { a = x++\n(1) }',
    'for (x++\n[0];;);', 'for (;;x++\n()) ;', 'for (x of y++\n[0]);', 'function f(a = x++\n(1)) {}',
    // 引数の右の端は missing ) after argument list（引数の終わりの行）、${ } の中の右の端は Missing } in template expression
    'f(x++());', 'f(x++ [0]);', 'f(1, x++.a);', 'f(x++\n.a);', 'f(x++`a`);', 'f(() => x++\n(1));', 'f(a + x++\n(1));', 'new f(x++());', 'f(...x++());', 'f(x++ ?.a);',
    '`${x++ (1)}`;', '`a\n${x++()}`', '`a\n${x++\n()}`', '`${\nx++\n(1)}`;', '`${() => x++()}`', '`${f(x++ (1))}`;',
  ]) assert.ok(sameAsNode(src), `本物は誤りにする：${JSON.stringify(src)}`);
  // 改行の後の (・[・テンプレートは、新しい文（本物も通す）。AST も acorn と同じ
  for (const src of [
    'x++\n(1);', 'x--\n[0];', 'x++\n`a`;', 'x++\r\n(1)', 'x++ (1)', 'x++ // c\n(1)', 'x++\n/* c */ (1)', 'x++/*\n*/(1)', 'x++ /* a */ /* b\n */ [1]', 'x++/* a */\n(1)', 'x++/* a *//* b\n */[1]',
    'if (a) x++\n(1)', '{ x++\n(1) }', 'let a = x++\n[0], b = 1', 'x = () => x++\n(1)', 'x++\n[0]();', 'x++\n`a`\n.b', 'x++\n(1)\n()',
    'function f() { return x++\n(1) }', '(x++)();', 'f(x++)();', 'x++ + 1;', 'x\n++\n(y);', '`${x++\n}`',
  ]) {
    assert.equal(sameAsNode(src), null, `本物は通す：${JSON.stringify(src)}`);
    same(src);
  }
  // ++x() は本物も構文エラーにしない（acorn は誤りにするので、AST は比べない）
  assert.equal(sameAsNode('++x();'), null);
  // 補った「;」は文に含めない（文の終わりは x++ の終わり）
  const [s1, s2] = parse('x++\n(1);').body;
  assert.deepEqual([s1.range, s1.end, s2.range], [[0, 3], { line: 1, column: 3 }, [4, 8]]);
  const [d] = parse('let a = x++ \n[0]').body;
  assert.deepEqual(d.range, [0, 11]);
});

test('XR-073：本文が { } のアロー関数は、( ) で囲まない限り、呼び出し・添字・メンバー・テンプレート・演算子の左にならない（改行があれば文を終える。なければ本物と同じ構文エラー）', () => {
  const sameAsNode = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) {
      assert.ok(e instanceof JSSyntaxError, JSON.stringify(src));
      assert.ok(e.message.length > 0 && e.message !== e.messageEn, `日本語の説明がある：${JSON.stringify(src)}`);
      mine = { line: e.loc.line, message: e.messageEn };
    }
    assert.deepEqual(mine, real, JSON.stringify(src));
    return real;
  };
  // 改行の後の (・[・テンプレート・前置の演算子・正規表現は、新しい文（本物も通す）。AST も acorn と同じ
  for (const src of [
    // const の宣言
    'const f = x => { console.log(x); }\n[1, 2].forEach(f)', 'const f = x => { console.log(x); }\n\n[1, 2].forEach(f)', 'const f = () => { g() }\n(function () { h() })()',
    'const f = () => { }\n(1 + 2)', 'const f = () => { }\n[0]', 'const f = () => { }\n`t`', 'const f = x => { }, g = y => { }\n(1)', 'var f = x => { }\n(1), g',
    // 代入
    'let f; f = x => { }\n(1)', 'let f; f = x => { }\n[0]', 'let f; f = x => { }\n`t`', 'f += x => { }\n(1)', 'f = x => { }\n[a] = [1]', 'f = x => { }\n({ a } = { a: 1 })',
    // async のアロー関数
    'const f = async x => { }\n(1)', 'const f = async x => { }\n[0]', 'const f = async x => { }\n`t`', 'const f = async () => { }\n(1)', 'const f = async (a, b) => { }\n[a, b] = [1, 2]',
    // コメント・改行の種類・後ろに続く並び
    'const f = x => { } // c\n(1)', 'const f = x => { } /* a\n */ (1)', 'const f = x => { }/* a */\n[0]', 'const f = x => { }\r\n(1)', 'f = x => { }\u2028(1)', 'f = x => { }\n/* c */ // d\n /* e */ [0]',
    'const f = x => { }\n(1)\n(2)', 'const f = x => { }\n[0]()', 'const f = x => { }\n`a`\n.b', 'f = x => { }\n\n\n  (1)', 'f = x => {\n  a\n}\n(1)',
    // 文の中・関数の中・クラスのフィールド・式の右の端
    'if (a) f = x => { }\n(1)', '{ f = x => { }\n(1) }', 'function h() { return x => { }\n(1) }', 'const h = y => x => { }\n(1)', 'const h = function () { return x => { }\n[0] }',
    'class A { m = x => { }\n[0] }', 'class A { m = x => { }\n[0] = 1 }', 'class A { m = x => { }\nn() {} }', 'class A { m = x => { }\n*g() {} }', 'x => { }\n(1)', 'x => { }\n[0]',
    'a ? b : x => { }\n(1)', 'f = yield => { }\n(1)', 'function* h() { yield x => { }\n(1) }', 'label: f = x => { }\n(1)', 'throw x => { }\n(1)',
    // アロー関数の中と外、続けて何度も、次の行がアロー関数
    'f = x => { return y\n(z) }\n[0]', 'f = x => { h = y => { }\n(1) }\n(2)', 'f = x => { }\n(1)\nx => { }\n[2]\nz = async y => { }\n`t`', 'f = x => { }\n(a, b) => { }\n(1)', 'f = x => { }\n(a) => 2', 'f = x => { }\nasync () => { }',
    // 次の行が前置の演算子・正規表現・ふつうの文
    'const f = x => { }\n+1', 'const f = x => { }\n-1', 'const f = x => { }\n/re/.test(y)', 'f = x => { }\n/a/g', 'const f = x => { }\n++y', 'const f = x => { }\n!y', 'f = x => { }\ng()', 'f = x => { }\nlet y', 'f = x => { }\n1',
    // 続けてよい字句（「,」）と、書いてある「;」
    'const f = x => { }\n, g = 1', 'f = x => { };\n[1, 2].forEach(f)',
  ]) {
    assert.equal(sameAsNode(src), null, `本物は通す：${JSON.stringify(src)}`);
    same(src);
  }
  // 続けて読むのが正しい形は、変わらない（本物も続けて読む）：function の式・名前・本文が式のアロー関数・( ) で囲んだアロー関数・オブジェクト・クラス
  for (const src of [
    'const f = function (x) { }\n[0]', 'const f = function (x) { }\n(1)', 'const f = function (x) { }\n`t`', 'const a = b\n(c)', 'const a = b\n[c]', 'const a = b\n`c`', 'f = y\n[a] = [1]',
    'f = x => y\n(z)', 'f = x => y\n[z]', 'f = x => y\n`z`', 'f = x => y\n.z', 'f = x => y\n* z', 'f = x => ({ })\n(z)', 'f = x => ({ })\n[0]', 'f = x => function () { }\n(1)', 'f = x => class { }\n[0]', 'f = async x => y\n(z)',
    'f = (x => { })\n(1)', 'f = (x => { })(1)', 'f = (x => { })[0]', 'f = (x => { })`t`', 'f = (x => { }).foo', 'f = (x => { }) * 2', '(x => { })\n(1)', 'g(a + (x => { })\n(1))', 'async function h() { await (x => { })\n(1) }',
    'const o = { }\n[0]', 'const c = class { }\n(1)',
  ]) {
    assert.equal(sameAsNode(src), null, `本物は通す：${JSON.stringify(src)}`);
    same(src);
  }
  for (const [src, callee] of [['const a = b\n(c)', 'Identifier'], ['f = x => y\n(z)', 'Identifier'], ['const f = function (x) { }\n(1)', 'FunctionExpression']]) {
    const [st] = parse(src).body;
    const v = st.declarations?.[0].init ?? st.expression.right;
    assert.equal((v.body ?? v).callee.type, callee, JSON.stringify(src));
    assert.equal(parse(src).body.length, 1, JSON.stringify(src));
  }
  // 本物が構文エラーにする形（行・文面も同じ）
  for (const src of [
    // 同じ行で続ける
    'f = x => { }(1)', 'f = x => { }[0]', 'f = x => { }`t`', 'f = x => { }.foo', 'f = x => { }?.foo', 'f = x => { } /* c */ (1)', 'const f = x => { }(1)', 'const f = async x => { }(1)', 'const f = async () => { }[0]',
    'x => { }(1)', '() => { }()', 'y => x => { }(1)', 'function* h() { yield x => { }(1) }', 'f = x => { } (1) => 2',
    // 同じ行の演算子（2 字より長い演算子も、字句の全体を文面に出す）
    'f = x => { } * 2', 'f = x => { } + 2', 'f = x => { } - 2', 'f = x => { } / 2', 'f = x => { } in y', 'f = x => { } instanceof y', 'f = x => { } ? 1 : 2', 'f = x => { } && y', 'f = x => { }++', 'f = x => { }--',
    'f = x => { } == 1', 'f = x => { } === 1', 'f = x => { } !== 1', 'f = x => { } != 1', 'f = x => { } >> 1', 'f = x => { } >>> 1', 'f = x => { } <= 1', 'f = x => {} ^ 1', 'f = x => { } /a/g',
    // 同じ行・次の行の、代入の演算子と「=>」
    'f = x => { } = 1', 'f = x => { } += 1', 'f = x => { } => 1', 'x => { } >>>= 1', 'f = x => {} %= y', 'const f = x => { }\n= 1', 'f = x => { }\n+= 1', 'x => { }\n=> 1', '[x => { } = 1]',
    // 改行の後の . ・?. ・二項演算子・条件演算子は、文を終えた後の、次の行の頭の字句で止める
    'const f = x => { }\n.foo', 'const f = x => { }\n?.foo', 'f = x => {}\n?.(1)', 'const f = x => { }\n* 2', 'const f = x => { }\n% 2', 'const f = x => { }\n** 2', 'const f = x => { }\n&& y', 'const f = x => { }\n|| y', 'const f = x => { }\n?? y',
    'const f = x => { }\n== y', 'const f = x => { }\n< y', 'const f = x => { }\n| y', 'const f = x => { }\nin y', 'const f = x => { }\ninstanceof y', 'const f = x => { }\n? 1 : 2', 'const f = x => { }\n/ 2', 'const f = x => { }\n/ 2 / 3', 'f = x => { }\n...y', 'f = x => { }\n++',
    // 式の右の端でない・かっこの中・for の見出しの中は、改行があっても文を終えない
    '[x => { }(1)]', '[x => { }\n(1)]', '(x => { }\n(1))', '(x => { }(1))', '({ a: x => { }\n(1) })', '({ a: x => { }(1) })', 'a[x => { }\n(1)]', 'a ? x => { }\n(1) : b', 'a ? x => { }(1) : b', 'a ? b : x => { }(1)',
    'for (f = x => { }\n(1);;);', 'for (;;f = x => { }\n[0]);', 'for (const f = x => { }\n(1);;);', 'function h(a = x => { }\n(1)) {}', 'switch (a) { case x => { }\n(1): }', 'do f = x => { }\n(1); while (0)', 'g(a ? x => {}(1) : b)',
    // 引数の右の端は missing ) after argument list、${ } の中の右の端は Missing } in template expression
    'g(x => { }\n(1))', 'g(x => { }\n[0])', 'g(x => { }\n`t`)', 'g(1, x => { }\n(1), 2)', 'g(x => { }(1))', 'g(x => { }[0])', 'g(x => { }.foo)', 'g(x => { } * 2)', 'g(x => { }\n.foo)', 'g(x => { }\n* 2)',
    'g(1, x => { }(1), 2)', 'g(...x => { }(1))', 'new g(x => { }(1))', 'g(y => x => { }\n(1))', 'g(a = x => { }\n(1))', 'g(x => { } = 1)', 'g(x => { }\n=> 1)', 'f = x => { g(y => { }\n[0]) }',
    '`${x => { }(1)}`', '`${x => { }\n(1)}`', '`${g(x => { } (1))}`', '`${x => { } = 1}`',
    // 中の誤りが先（アロー関数の中の x++() ・中のアロー関数）
    'a = x => { y++() } = 1', 'a = x => { y = } = 1', 'f = x => { y => { }(1) }\n(2)',
    // かっこのないアロー関数を演算子の右に書いたもの（文を終えた後に、もとの誤りを出す）
    'a = b ?? x => { }\n(1)', 'a = 1 + x => { }\n(1)', 'a = typeof x => { }\n(1)', 'async function h() { await x => { }\n(1) }',
    // 後置の ++ の後の同じ形（P2-109）
    'for (let a = x++\n(1);;);',
  ]) assert.ok(sameAsNode(src), `本物は誤りにする：${JSON.stringify(src)}`);
  assert.equal(sameAsNode('x++\n[a] = [1]'), null);
  same('x++\n[a] = [1]');
  // 補った「;」は文に含めない（文の終わりはアロー関数の終わり）
  const [s1, s2] = parse('const f = x => { }\n[1, 2].forEach(f)').body;
  assert.deepEqual([s1.range, s1.end, s2.range], [[0, 18], { line: 1, column: 18 }, [19, 36]]);
  // 引数と「=>」の間では改行できない
  for (const src of ['x\n=> 1', 'x\n=> { }', '(a, b)\n=> { }', 'async x\n=> 1', 'async (a)\n=> 1', 'x /* c\n */ => 1', 'x // c\n=> 1', 'f(x\n=> 1)']) assert.ok(sameAsNode(src), `本物は誤りにする：${JSON.stringify(src)}`);
  for (const src of ['x =>\n1', '(a,\nb) => 1', '() /* c */ => 1']) { assert.equal(sameAsNode(src), null); same(src); }
});

test('XR-078：初期値の頭の ** を見逃さず、値の後の ... を 1 つの字句として止める（行・文面は本物と同じ）', () => {
  const check = (src) => {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) {
      assert.ok(e instanceof JSSyntaxError, JSON.stringify(src));
      mine = { line: e.loc.line, message: e.messageEn };
    }
    assert.deepEqual(mine, real, JSON.stringify(src));
    return real;
  };
  for (const src of [
    // 初期値・既定値・値の頭の **（Lezer は yield の字のない「yield の式」と読む）
    'const a = ** 2;', 'let a = ** 2', 'let a = 1, b = ** 2', 'const a =\n** 2', 'const a = /* c */ ** 2', 'const a = **', 'const a = ** 2 ** 3', 'for (let a = ** 2;;);', 'function f(a = ** 2) {}', 'let {a = ** 2} = b', '({a: ** 2})',
    'const a = **= 2', '"use strict"; const a = ** 2', 'class A { m() { const a = ** 2 } }', 'function* g(a = ** 2) {}', 'function* g() { const a = ** 2 }', 'async function h() { const a = ** 2 }', 'const a = 1; const b = ** a;', 'var a = ** 2, b = yield',
    // 値の後の ...
    '[1 ...b]', 'const a = 1 ...b', 'a ...b', 'a\n...b', '({a: 1 ...b})', '(1 ...b)', 'a ? 1 ...b : c', 'a.b ...c', 'a?.b ...c', 'a() ...c', 'a[b ...c]', 'f([a ...b])', 'f(a ? b ...c : d)', 'for (a ...b;;);', 'if (a ...b) c', 'a ...', 'a ....5', '[...a ...b]', '`x` ...b',
    // 引数の右の端・${ } の中の右の端
    'f(1 ...b)', 'f(a\n...b)', 'f(a, b ...c)', 'f(a ...b, c)', 'new f(a ...b)', 'f(x => a ...b)', 'f(...a ...b)', 'f(a + b ...c)', 'f(a ...b())', 'f(a ...b + 1)', 'f(a ...b ? c : d)', 'f(a ...b = 1)', 'f(g(a ...b))', '`${1 ...b}`', '`${a ...b, c}`',
    'f(x++() + 1)', '[x++\n(1), 2]',
  ]) assert.ok(check(src), `本物は誤りにする：${JSON.stringify(src)}`);
  // 正しい形・名前の yield は変わらない。補う「;」の後に演算・「,」が続いてもよい
  for (const src of ['const a = 2 ** 3', 'yield ** 2', 'const a = yield ** 2', 'yield * 2', 'const a = yield', 'function* g() { yield* 2 }', '[a, ...b]', 'f(...a, ...b)', '1..b', 'x++\n(1) + 2', 'y, x++\n(1), 2', 'const f = x => { }\n(1) + 2']) {
    assert.equal(check(src), null, `本物は通す：${JSON.stringify(src)}`);
    same(src);
  }
  // 印は「...」の頭
  assert.throws(() => parse('[1 ...b]'), e => e.loc.column === parseColumn('[1 ;b]'));
});
/** 構文エラーの桁 */
function parseColumn(src) { try { parse(src); } catch (e) { return e.loc.column; } return null; }

test('P2-110：クラスの static の後で改行しても、次の要素を静的にする（AST が acorn と同じ。誤りの行と文面は本物と同じ）', () => {
  for (const src of [
    'class K { static\n m() {} }', 'class K { static\n = 1 }', 'class K { static\n x = 1 }', 'class K { static\n {} }', 'class K { static\n async m() {} }', 'class K { static\n *g() {} }',
    'class K { static\n get x() {} }', 'class K { static\n set x(v) {} }', 'class K { static\n #p = 1 }', 'class K { static\n [a]() {} }', 'class K { static\n "s"() {} }', 'class K { static\n 1() {} }',
    'class K { static\n x }', 'class K { static\n ; }', 'class K { static\n }', 'class K { static\n () {} }', 'class K { static async\n m() {} }', 'class K { static\n\n\n m() {} }',
    'class K { static\r\n m() {} }', 'class K { static\u2028 m() {} }', 'class K { static // c\n m() {} }', 'class K { static /* a\n */ m() {} }', 'class K { static /* a */\n /* b */ m() {} }',
    'class K { static\n static\n m() {} }', 'class K { static\n static }', 'class K { static\n constructor() {} }', 'class K { static\n async\n m() {} }', 'class K { static\n x\n y }',
    'class K { static\n await = 1 }', 'class K { st\\u0061tic\n m() {} }', 'class A { x = class { static\n m() {} } }', 'x = class { static\n m() {} }; class B { static\n y = 1; static\n z }',
  ]) {
    assert.equal(nodeCheck(src), null, `本物は通す：${JSON.stringify(src)}`);
    same(src);
  }
  // 静的なメソッドの誤り（静的でなければ誤りでない・違う文面になるもの）
  for (const src of ['class A extends Object { static\n constructor() { super(); } }', 'class K { static\n m() { await 1; } }', 'class K { static\n m() {}\n x = 1 +; }']) {
    const real = nodeCheck(src);
    assert.ok(real, `本物は誤りにする：${JSON.stringify(src)}`);
    assert.throws(() => parse(src), (e) => e instanceof JSSyntaxError && e.loc.line === real.line && e.messageEn === real.message && e.message !== e.messageEn, JSON.stringify(src));
  }
  // 要素の位置は static から
  const [m] = parse('class K { static\n m() {} }').body[0].body.body;
  assert.deepEqual([m.range, m.static, m.kind], [[10, 24], true, 'method']);
});

test('P3-002：クラスの constructor は、ジェネレーター・getter／setter・async にできない（本物と同じ文面・行）。ジェネレーターのメソッドの書き方の誤りも本物と同じ', () => {
  for (const src of [
    'class A {\n  *constructor() {}\n}', 'class A {\n  get constructor() {}\n}', 'class A {\n  set "constructor"(v) {}\n}', 'class A {\n  async constructor() {}\n}',
    'const o = {\n  get *x() {}\n};', 'const o = {\n  *get x() {}\n};', 'class A {\n  static get *x() {}\n}', 'class A {\n  *static x() {}\n}', 'class A {\n  set *x(v) {}\n}',
    'const o = {\n  *x\n};', 'const o = {\n  *x: 1\n};', 'class A {\n  *x = 1\n}', 'const o = {\n  * () {}\n};', 'class A {\n  x = 1;\n  y = 2 +;\n  *constructor() {}\n}',
  ]) {
    const real = nodeCheck(src);
    assert.ok(real, `本物は誤りにする：${JSON.stringify(src)}`);
    assert.throws(() => parse(src), (e) => e instanceof JSSyntaxError && e.loc.line === real.line && e.messageEn === real.message && e.message !== e.messageEn, JSON.stringify(src));
  }
  // static・計算したキー・オブジェクトの中の constructor は、ジェネレーター・アクセサーにできる
  for (const src of ['class A {\n  static *constructor() {}\n  static get constructor() {}\n  *["constructor"]() {}\n}', 'const o = { *constructor() {}, get constructor() {} };',
    'const o = { *[k]() {} };', 'class A { static *[k]() {} *#p() {} }', 'const o = { *get() {}, *set() {}, *static() {} };', 'class A { static *static() {} *get() {} }']) {
    assert.equal(nodeCheck(src), null, `本物は通す：${JSON.stringify(src)}`);
    same(src);
  }
});

test('P5-006：constructor にできない修飾は、本物と同じく名前の所で止まる（名前より後の Lezer の誤り・後の行の誤りより先。前の誤りは前のまま）', () => {
  for (const src of [
    // 名前より後の、Lezer の誤り（後の行・同じメソッドの引数と本体・後の要素）
    'class A { *constructor() {} }\nlet = = 1;', 'class A { async constructor() {} }\n)', 'class A { get constructor() {} }\nfoo(;', 'class A { set constructor(v) {} }\n1 +;',
    'class A {\n *constructor() {}\n}\nclass B { x y }', 'class A { *constructor() { ) } }', 'class A { *constructor( }', 'class A { *constructor\n',
    'class A { *constructor() {} m() { a b } }', 'class A { get constructor() { return 1 } x( }',
    'class A { m() {} async *"constructor"() {} }\n)', "class A { get 'constructor'() {} }\n)", 'let x = class { set constructor(v) {} }\n1 +;',
    // 名前より前の誤りは、そちらが先（本物と同じ）
    '1 +;\nclass A { *constructor() {} }', 'const a = `\\x`; class A { *constructor() {} }\n)',
    // constructor でないもの（static・計算した名前・改行で分かれた async）は、後の誤りのまま
    'class A { static *constructor() {} }\n)', "class A { ['constructor']() {} }\n)", 'class A { async\nconstructor() {} }\n)', 'class A { constructor() {} }\n)',
  ]) {
    const real = nodeCheck(src);
    assert.ok(real, `本物は誤りにする：${JSON.stringify(src)}`);
    assert.throws(() => parse(src), (e) => e instanceof JSSyntaxError && e.loc.line === real.line && e.messageEn === real.message && e.message !== e.messageEn, JSON.stringify(src));
  }
});

test('かっこで囲んだ式を被演算子にする式は、acorn と同じく、かっこから始まる（画面の式のビューの強調が、かっこの途中から始まらない。ADR-106 の結果（5-4））', async () => {
  const acorn = await import('acorn');
  for (const src of [
    'x = Math.floor((a + b) / 2);', 'y = (a) + (b);', 'z = (-a) ** 2;', 'w = (a)++;', 'v = (a) ? (b) : (c);', 'u = !(a);',
    't = ((a)) * 2;', 's = (a, b) + 1;', 'q = new (F)(1);', 'yy = typeof (a + b);', 'async function f() { await (p); }', 'function* g() { yield (a); }',
  ]) {
    const mine = [], ref = [];
    const walk = (n, out, rangeOf) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) walk(x, out, rangeOf); return; }
      if (n.type) out.push(`${n.type} ${rangeOf(n)}`);
      for (const [k, v] of Object.entries(n)) if (!['loc', 'end', 'range', 'start'].includes(k)) walk(v, out, rangeOf);
    };
    walk(parse(src), mine, n => n.range.join('-'));
    walk(acorn.parse(src, { ecmaVersion: 'latest' }), ref, n => `${n.start}-${n.end}`);
    assert.deepEqual(mine, ref, src);
  }
});
