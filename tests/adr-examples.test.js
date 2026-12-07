/**
 * adr-examples.test.js — ADR の「利用者に見える例」が、そのとおりに動くことを確かめる（ADR ごとに番号を付ける）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/engine/parse.js';
import { compare } from './tools/ast-diff.js';
import { JSDebugger, describeValue } from '../src/engine/debugger.js';

test('ADR-101 例 1：配列の要素の交換 [data[i], data[min]] = [data[min], data[i]] が読める', () => {
  const src = 'function sort(data) {\n  for (let i = 0; i < data.length; i++) {\n    let min = i;\n    [data[i], data[min]] = [data[min], data[i]];\n  }\n}';
  const r = compare(src);
  assert.ok(r.ok, JSON.stringify(r.diff));
  const swap = parse(src).body[0].body.body[0].body.body[1].expression;
  assert.equal(swap.left.type, 'ArrayPattern');
  assert.deepEqual(swap.left.elements.map(e => e.type), ['MemberExpression', 'MemberExpression']);
});

test('ADR-101 例 2：-x++ は -(x++)', () => {
  const e = parse('console.log(-x++);').body[0].expression.arguments[0];
  assert.equal(e.type, 'UnaryExpression');
  assert.equal(e.argument.type, 'UpdateExpression');
  assert.equal(e.argument.prefix, false);
});

test('ADR-101 例 3：-2 ** 2 は本物と同じ構文エラー（日本語の説明と、V8 と同じ英語の文面）', () => {
  assert.throws(() => parse('let y = -2 ** 2;'), (e) => {
    assert.equal(e.message, '** の左に -・! などを付けるときは、かっこで囲みます（例：(-x) ** 2）');
    assert.equal(e.messageEn, 'Unary operator used immediately before exponentiation expression. Parenthesis must be used to disambiguate operator precedence');
    assert.deepEqual(e.loc, { line: 1, column: 12 });
    return true;
  });
});

test('ADR-101 例 4：strict でないスクリプトでは let = 5; の let は名前（本物と同じ）。"use strict" では構文エラー', () => {
  const e = parse('let = 5;').body[0].expression;
  assert.equal(e.type, 'AssignmentExpression');
  assert.deepEqual([e.left.type, e.left.name], ['Identifier', 'let']);
  assert.throws(() => parse('"use strict";\nlet = 5;'), (err) => {
    assert.equal(err.message, 'strict モードでは、let を名前に使えません');
    assert.equal(err.messageEn, 'Unexpected strict mode reserved word');
    assert.deepEqual(err.loc, { line: 2, column: 1 });
    return true;
  });
});

// ADR-106（画面への出し方）の 5-3 の例：画面のメモリのビュー・コールスタックのビューに見えるもの
const ASYNC = `async function load(x) {
  const v = await Promise.resolve(x * 2);
  return v + 1;
}
const pr = load(5);
const never = new Promise(() => {});
async function stuck() { await never; }
const sp = stuck();
console.log('sync end');
`;

test('ADR-106 例 1（決定 9）：pr = load(5) が await で止まっている間、pr の Promise は <pending> で、それを決める流れは async: load(5)', () => {
  const d = new JSDebugger(ASYNC);
  const ev = d.trace.find(e => e.phase === 'enter' && e.loc?.line === 9 && e.callDepth === 0);
  const flow = ev.flows.find(f => f.id === describeValue(ev.env.at(-1).pr).flow);
  assert.deepEqual([flow.name, flow.kind, flow.state, flow.wait, flow.loc.line], ['async: load(5)', 'async', 'waiting', 'await', 2]);
  assert.equal(describeValue(ev.env.at(-1).pr).state, 'pending');
});

test('ADR-106 例 2（決定 10・12）：最後のステップはプログラムの終わり（main）で、load は done、stuck は await で待ったまま（画面は「待ったまま終わった」）', () => {
  const last = new JSDebugger(ASYNC).trace.at(-1);
  assert.deepEqual([last.nodeType, last.phase, last.flow], ['Program', 'exit', 1]);
  const state = (name) => last.flows.find(f => f.name === name).state;
  assert.deepEqual([state('async: load(5)'), state('async: stuck()')], ['done', 'waiting']);
  assert.equal(describeValue(last.env.at(-1).pr).state, 'fulfilled');
});

test('ADR-106 例 3（決定 11）：yield* で内側に任せて止まった外側のジェネレーターの止まった行は、yield* の行', () => {
  const src = 'function* inner() {\n  yield 1;\n}\nfunction* outer() {\n  yield* inner();\n}\nconst g = outer();\ng.next();\nconsole.log(1);\n';
  const ev = new JSDebugger(src).trace.find(e => e.phase === 'enter' && e.loc?.line === 9 && e.callDepth === 0);
  const at = (name) => ev.flows.find(f => f.name === name).loc.line;
  assert.deepEqual([at('gen: outer()'), at('gen: inner()')], [5, 2]);
});
