/**
 * compare.test.js — 3 つで比べる道具（ADR-103。Phase 1）のテスト
 *
 * - 本物の側（tests/tools/node-oracle.js）：出力・例外・変数の状態の変化の列が、決めた形で取れる
 * - エンジンの側（tests/tools/state-changes.js）：本物と同じ所で記録する（止まる所の合わせ方）
 * - tests/cases/*.js を今の JS 版・新しい JS 版と本物で比べ、違いがすべて違いの一覧（docs/differences.md）の番号に当たる。
 *   どの例がどの番号の違いを持つかも決めておく（見分け方を壊したら分かるように）
 *
 * 兄弟の作業ツリーの 194 本は、時間がかかるので scripts/compare-three.mjs で比べる（CI には兄弟がない）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repr } from './tools/repr.js';
import { runNodeReal, nodeStates, childEnv } from './tools/node-oracle.js';
import { runCurrent } from './tools/current-js.js';
import { runNext } from './tools/next-js.js';
import { stateChanges, stopPoints } from './tools/state-changes.js';
import { topLevelNames } from './tools/declared.js';
import { compareProgram, skipReason } from './tools/compare.js';
import { classify, KNOWN } from './tools/known-differences.js';
import { ownCases } from './tools/corpus.js';
import { parse } from '../src/engine/parse.js';

const ROOT = resolve(new URL('..', import.meta.url).pathname);

test('repr：値の書き方', () => {
  assert.equal(repr(-0), '-0');
  assert.equal(repr('a"b'), '"a\\"b"');
  assert.equal(repr([1, , 3]), '[1, empty, 3]');   // eslint-disable-line no-sparse-arrays
  assert.equal(repr({ a: [1, { b: { c: 1 } }] }), '{ a: [1, { b: … }] }');   // 深さ 3 から先は …
  assert.equal(repr(() => 1), '<function>');
  assert.equal(repr({ __type__: 'JSFunction', name: 'f' }), '<function>');
  class P { constructor() { this.x = 1; } }
  assert.equal(repr(new P()), 'P { x: 1 }');
  assert.equal(repr({ __type__: '__instance__', __class__: { name: 'P' }, x: 1 }), 'P { x: 1 }');
  assert.equal(repr(Promise.resolve()), '<Promise>');
  assert.equal(repr(Symbol('TDZ')), '<TDZ>');
  assert.equal(repr(Array.from({ length: 60 }, () => 0)).endsWith(', …]'), true);
});

test('本物の側：スクリプトとして動かし、console の種類・process.stdout.write・非同期の後の出力と例外を取る', () => {
  const r = runNodeReal('console.log({ a: 1 });\nconsole.warn("w");\nprocess.stdout.write("x");\nsetTimeout(() => { console.log("t"); null.f; }, 0);\n');
  assert.deepEqual(r.logs, [{ level: 'log', text: '{ a: 1 }' }, { level: 'warn', text: 'w' }, { level: 'write', text: 'x' }, { level: 'log', text: 't' }]);
  assert.deepEqual(r.error, { name: 'TypeError', message: "Cannot read properties of null (reading 'f')", line: 4 });
  // CommonJS ではないので、関数の外の return は構文エラー
  assert.equal(runNodeReal('return 1;').error.name, 'SyntaxError');
});

test('本物の側：変数の状態の変化（最初の文から・いちばん外のグローバルは宣言した名前だけ・呼び出しごとのフレーム・非同期の続き）', () => {
  const src = [
    'let total = 0;',
    'var g = 1;',
    'function add(a, b) {',
    '  const s = a + b;',
    '  return s;',
    '}',
    'for (let i = 0; i < 2; i++) {',
    '  total = add(total, i);',
    '}',
    '[3, 1].sort((a, b) => a - b);',
    'async function later() { const v = await 7; g = v; }',
    'later();',
  ].join('\n');
  const r = nodeStates(src, topLevelNames(src).globals);
  assert.deepEqual(r.changes, [
    '0:add=<function>', '0:g=undefined', '0:later=<function>',   // 巻き上げた関数・var（最初の文で止まった所）
    '0:total=0', '0:g=1', '0:i=0',
    '1:a=0', '1:b=0', '1:s=0',        // 1 回目の add
    '0:i=1',
    '1:a=0', '1:b=1', '1:s=1',        // 2 回目の add は別のフレーム（同じ値でも記録する）
    '0:total=1', '0:i=2',
    '1:a=1', '1:b=3',                 // sort の比較の関数（続けて呼ばれても、呼び出しごとに別のフレーム）
    '1:v=7',                          // await の後（いちばん外から呼ばれたものとして、深さ 1）。
                                      // いちばん外にはもう止まらないので、g = v の変化は出ない（エンジンの側も同じ）
  ]);
  assert.equal(r.truncated, false);
});

test('エンジンの側：本物が止まる所でだけ記録する（文の途中の交換・for の見出し・組み込みから続けて呼ばれる関数）', () => {
  const src = 'const d = [3, 1, 2];\nfor (let i = 0; i < 2; i++) {\n  [d[i], d[i + 1]] = [d[i + 1], d[i]];\n}\nd.sort((a, b) => a - b);\n';
  const names = topLevelNames(src);
  const stops = stopPoints(parse(src));
  assert.ok(stops.has('BinaryExpression@2:17') && stops.has('UpdateExpression@2:24'), 'for の条件と更新の式で止まる');
  assert.ok(!stops.has('BlockStatement@2:30'), 'ブロックでは止まらない');
  const engine = stateChanges(runCurrent(src).trace, names, stops);
  assert.deepEqual(engine, nodeStates(src, names.globals).changes);
  assert.ok(!engine.includes('0:d=[3, 3, 2]'), '交換の途中の値は記録しない');
  // stops を渡さないと、すべてのイベントで記録する（交換の途中も出る）
  assert.ok(stateChanges(runCurrent(src).trace, names).includes('0:d=[1, 1, 2]'));
});

test('エンジンの側：本物（V8）の止まり方の癖と、ジョブで再開した呼び出し（P5-004）', () => {
  const same = (src) => {
    const names = topLevelNames(src);
    const engine = stateChanges(runNext(src).trace, names, stopPoints(parse(src)));
    assert.deepEqual(engine, nodeStates(src, names.globals).changes);
    return engine;
  };
  // for…of・for…in の見出しでは、let・const の左の変数はまだ初期化していない（再開したジェネレーターの新しいフレームで、前の回の値を記録しない）
  const stops = stopPoints(parse('for (const [a, { b, ...c }] of []) {}\nfor (var v of []) {}\n'));
  assert.deepEqual([...stops.fresh.get('exit:BlockStatement@1:36')], ['a', 'b', 'c']);
  assert.equal(stops.fresh.size, 1, 'var の左は関数のスコープ（見出しでも値がある）');
  assert.ok(!same('function* g() {\n  let s = 0;\n  for (const v of [1, 2]) {\n    s += v;\n    yield s;\n  }\n  for (let k in { a: 1, b: 2 }) {\n    yield k;\n  }\n}\n'
    + 'const it = g();\nit.next();\nit.next();\nit.next();\nit.next();\nit.next();\n').includes('1:v=1', 6));
  // async ジェネレーターの本体の終わりでは止まらない（最後の a = 2 は本物に見えない）
  assert.ok(!same('async function* g() {\n  let a = 1;\n  a = 2;\n}\ng().next();\n').includes('1:a=2'));
  // async ジェネレーターの中の for await：外側が再開してすぐ終わる間（本物は止まらない）、呼んだ側のフレームを残す
  same('async function* inner() {\n  yield 1;\n  yield 2;\n}\nasync function* outer() {\n  let total = 0;\n  for await (const v of inner()) {\n    total += v;\n    yield total;\n  }\n}\n'
    + 'async function main() {\n  let last;\n  for await (const t of outer()) {\n    last = t;\n  }\n  console.log(last);\n}\nmain();\n');
  // next() を続けて呼ぶ：await の続きでほかの await に進む間（本物は止まらない）、再開した呼び出しはフレームを入れ替えない
  same('async function* countdown(n) {\n  let got;\n  while (n > 0) {\n    await null;\n    got = yield n;\n    n--;\n  }\n}\n'
    + 'async function main() {\n  const again = countdown(2);\n  const p1 = again.next();\n  const p2 = again.next("again");\n  console.log(await p1, await p2);\n  let last = 0;\n  last = 1;\n}\nmain();\n');
});

test('エンジンの側：同期で呼んだ async 関数が await の後にジョブで再開しても、同じフレームのまま（P5-010）', () => {
  const same = (src) => {
    const names = topLevelNames(src);
    const engine = stateChanges(runNext(src).trace, names, stopPoints(parse(src)));
    assert.deepEqual(engine, nodeStates(src, names.globals).changes);
    return engine;
  };
  // 再開した続きは、await の前に覚えた a=1 を持ち越す（新しいフレームにして 1:a=1 を二度出さない）
  assert.deepEqual(same('async function g() {\n  let a = 1;\n  await null;\n  a = 2;\n}\ng();\n'), ['0:g=<function>', '1:a=1', '1:a=2']);
  // await を 2 回くぐっても同じフレーム
  assert.deepEqual(same('async function g() {\n  let a = 1;\n  await null;\n  a = 2;\n  await null;\n  a = 3;\n}\ng();\n'),
    ['0:g=<function>', '1:a=1', '1:a=2', '1:a=3']);
});

/** tests/cases の例ごとの、今の JS 版の違い（違いの一覧の番号）。空 = 本物と同じ */
const EXPECTED = {
  '01_basics.js': [], '02_arrays.js': [], '03_objects.js': [], '04_recursion.js': [], '05_strings.js': [],
  '06_while_break.js': [], '07_closure.js': [],
  '08_runtime_error.js': ['D-001'], '09_try_catch.js': ['D-001'], '10_class.js': ['D-009'],
  '11_hoisting.js': ['D-007'], '12_array_holes.js': ['D-008'], '13_async_order.js': ['D-010'],
  '14_sloppy_mode.js': ['D-012'], '15_use_strict.js': [], '16_class_features.js': ['D-001', 'D-009'],
  '17_sloppy_details.js': ['D-007', 'D-012', 'D-017'], '18_strict_details.js': ['D-007', 'D-017'], '19_console.js': ['D-007', 'D-017'],
  '20_host_errors.js': [], '21_tags_and_names.js': ['D-007', 'D-012', 'D-016'], '22_generators.js': ['D-015'],
  '23_syntax_features.js': ['D-007', 'D-012', 'D-016'], '24_functions_builtins.js': ['D-007', 'D-012', 'D-017'], '25_class_more.js': ['D-009'],
  '26_async.js': ['D-010'], '27_async_generators.js': ['D-010', 'D-015'], '28_web_apis.js': ['D-009', 'D-010'],
  '29_stdin.js': ['D-023'], '30_readline_paiza.js': ['D-010', 'D-023'], '31_readline_for_await.js': ['D-010', 'D-023'], '32_readline_question.js': ['D-023'],
  '33_proxy.js': ['D-009', 'D-017'],
};

/** tests/cases の例ごとの、新しい JS 版の違い（違いの一覧の番号）。空 = 本物と同じ（出力・例外・変数の状態の変化） */
const EXPECTED_NEXT = {};

const ENGINES = [
  { key: 'current', label: '今の JS 版', run: runCurrent, expected: (file) => EXPECTED[file] ?? ['（EXPECTED に足す）'] },
  { key: 'next', label: '新しい JS 版', run: runNext, expected: (file) => EXPECTED_NEXT[file] ?? [] },
];

for (const p of ownCases()) {
  const file = p.name.replace(/^case /, '');
  for (const engine of ENGINES) {
    test(`${engine.label}と本物：${file} の違いは、違いの一覧の番号にすべて当たる`, () => {
      assert.equal(skipReason(p), null);
      const r = compareProgram(p, engine.run);
      const parts = classify({ program: p, diff: r, real: r.real, mine: r.mine }, engine.key);
      const unknown = parts.filter(x => !x.ids.length).map(x => `${x.aspect}: ${JSON.stringify(r[x.aspect])}`);
      assert.deepEqual(unknown, [], 'まだ違いの一覧にない違い（docs/differences.md に書き、tests/tools/known-differences.js に見分け方を足す）');
      assert.deepEqual([...new Set(parts.flatMap(x => x.ids))].sort(), engine.expected(file));
    });
  }
}

test('違いの一覧：見分け方のある番号は、すべて docs/differences.md に節がある', () => {
  const doc = readFileSync(join(ROOT, 'docs/differences.md'), 'utf8');
  const sections = new Set([...doc.matchAll(/^### (D-\d{3})/gm)].map(m => m[1]));
  assert.deepEqual(KNOWN.map(k => k.id).filter(id => !sections.has(id)), []);
  // 分け方は 3 つのどれか（台帳 XR-029 の「確かめ方」）
  for (const m of doc.matchAll(/^- 分け方：(.*)$/gm)) {
    assert.match(m[1].replace(/\*\*/g, ''), /^(今の JS 版の不具合（本物に合わせる）|意図した違い（残す）|新しく作った所の誤り（直す）|田中さんが選ぶ)/, m[0]);
  }
});

test('HAR-004：本物を動かす子には、カバレッジを測る設定を渡さない（V8 が例外の文面を変え、coverage:check の中でだけ正解が変わる）', () => {
  // 消すだけでは Node が子に入れ直すので、空の値で上書きする
  assert.deepEqual(childEnv({ PATH: '/bin', NODE_V8_COVERAGE: '/tmp/cov', HOME: '/h' }), { PATH: '/bin', NODE_V8_COVERAGE: '', HOME: '/h' });
  assert.deepEqual(childEnv({ PATH: '/bin' }), { PATH: '/bin', NODE_V8_COVERAGE: '' });
  // 動かした本物の文面（カバレッジを測る中で流れても、測らないときと同じ。キャッシュに当たらない新しいソース）
  const src = `const { a: [b] } = { a: null, k${process.pid}_${Date.now()}: 1 };`;
  assert.match(runNodeReal(src).error.message, /^Cannot destructure property 'Symbol\(Symbol\.iterator\)' of/);
});
