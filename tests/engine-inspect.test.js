/**
 * engine-inspect.test.js — console の書き方（src/engine/inspect.js。ADR-102 の決定 5）を、本物の util.inspect・util.format と直接比べる
 *
 * 評価器を通さずに、ホストの値を両方で書く（同じ設定で）。利用者のプログラムで比べるのは engine-eval.test.js。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import util from 'node:util';
import { inspect, format, formatTable, stringWidth } from '../src/engine/inspect.js';

/** 本物の util.inspect と同じ書き方か（違いはまとめて知らせる） */
function sameAsUtil(values, opts = {}) {
  const diffs = [];
  for (const v of values) {
    const real = util.inspect(v, opts);
    const mine = inspect(v, opts);
    if (real !== mine) diffs.push(`${real}\n≠\n${mine}`);
  }
  assert.deepEqual(diffs, [], diffs.join('\n\n'));
}

function sampleArguments() { return arguments; }   // eslint-disable-line prefer-rest-params

const values = () => {
  const fn = function named() {};
  fn.extra = { deep: [1, 2] };
  const circ = { name: 'c' };
  circ.self = circ;
  const tagged = { a: 1 };
  Object.defineProperty(tagged, 'hidden', { value: 2, enumerable: false });
  return [
    1, -0, 's', "it's", [1, , 3], { a: { b: { c: { d: { e: 1 } } } } }, [[[[[1]]]]], new Map([[1, { a: [1] }]]), new Set([1, 'a']),
    fn, [fn], () => 1, sampleArguments(1, 'two'), sampleArguments(), [sampleArguments(1)], circ, tagged,
    Object.create(null), Array.from({ length: 120 }, (_, i) => i), { 'key-x': 1, [Symbol('s')]: 2 }, new String('ab'),
    fn.prototype, Object.create(fn.prototype), ['太郎', 'はなこ', 'a', 'b', 'c', 'd', 'e'], Array.from({ length: 30 }, (_, i) => i),
  ];
};

test('既定の設定（console.log）で、util.inspect と同じ', () => {
  sameAsUtil(values());
});

test('showHidden（%o・console.dir の showHidden）で、数え上げない名前も [名前] で書き、util.inspect と同じ', () => {
  sameAsUtil(values().filter(v => typeof v !== 'function' || v.name === ''), { showHidden: true });
  sameAsUtil([[1, 2], { a: [1] }, new String('x'), sampleArguments('a')], { showHidden: true, depth: 4 });
});

test('深さ（depth：数・0・null・Infinity）・配列の数の上限・折り返しの幅で、util.inspect と同じ', () => {
  for (const opts of [{ depth: 0 }, { depth: 4 }, { depth: null }, { depth: Infinity }, { depth: -1 },
    { maxArrayLength: 3 }, { maxArrayLength: 0 }, { breakLength: Infinity }, { breakLength: 40 },
    { depth: 0, maxArrayLength: 3, breakLength: Infinity }]) {
    sameAsUtil(values(), opts);
  }
});

test('util.format と同じ（%o は showHidden・深さ 4、%O はふつうの書き方）', () => {
  const cases = [['%o', [1, 2]], ['%o', { a: { b: { c: { d: { e: { f: 1 } } } } } }], ['%O', { a: { b: { c: { d: 1 } } } }],
    ['%o and %O', { p: [1] }, { p: [1] }], ['%o', 'str', 5], ['%o', sampleArguments(1)], ['%o', () => 1]];
  for (const args of cases) assert.equal(format(args), util.format(...args), JSON.stringify(args[0]));
});

test('文字列の幅：全角は 2、結合文字・制御文字は 0（Node の getStringWidth）', () => {
  assert.equal(stringWidth('abc'), 3);
  assert.equal(stringWidth('太郎'), 4);
  assert.equal(stringWidth('ｱ'), 1);
  assert.equal(stringWidth('Ａ'), 2);
  assert.equal(stringWidth('é'), 1);   // NFC で 1 文字
  assert.equal(stringWidth('a​b\u0007'), 2);
  assert.equal(stringWidth('한'), 2);
  assert.equal(stringWidth('\u{20000}'), 2);
});

test('console.table：表にできない値は null（呼ぶ側が console.log と同じに書く）', () => {
  for (const v of [5, 's', null, undefined, true]) assert.equal(formatTable(v), null);
  assert.equal(formatTable([]), '┌─────────┐\n│ (index) │\n├─────────┤\n└─────────┘');
});

test('toStringTag・ジェネレーター・showHidden のプロトタイプの名前（P3-003。ADR-104 の決定 7）で、util.inspect と同じ', () => {
  const tagged = () => {
    function* gen(a) { yield a; }
    const it = gen(1);
    it.x = 1;
    const fnTag = function f() {};
    Object.defineProperty(fnTag, Symbol.toStringTag, { value: 'FF' });
    const arrTag = [1];
    Object.defineProperty(arrTag, Symbol.toStringTag, { value: 'AA' });
    const nullTag = Object.create(null);
    Object.defineProperty(nullTag, Symbol.toStringTag, { value: 'N' });
    const nullSame = Object.create(null);
    Object.defineProperty(nullSame, Symbol.toStringTag, { value: 'Object' });
    const nullOwn = Object.create(null);
    nullOwn[Symbol.toStringTag] = 'E';
    const nullEmpty = Object.create(null);
    nullEmpty[Symbol.toStringTag] = '';
    const nullGetter = Object.create(null);
    Object.defineProperty(nullGetter, Symbol.toStringTag, { get() { return 'G'; } });
    const nullArr = [];
    Object.setPrototypeOf(nullArr, null);
    Object.defineProperty(nullArr, Symbol.toStringTag, { value: 'AT' });
    class MM extends Map { get [Symbol.toStringTag]() { return 'MM'; } }
    class C { get x() { return 1; } m() {} }
    C.prototype.y = 5;
    class D extends C { get z() { return 2; } }
    const nullFn = function nf() {};
    Object.setPrototypeOf(nullFn, null);
    const arrowAsGen = () => 1;
    Object.setPrototypeOf(arrowAsGen, Object.getPrototypeOf(gen));
    return [
      gen, it, gen(2), gen.prototype, Object.getPrototypeOf(gen), function* () {}, [gen, it], { gen, it }, { a: { b: { c: { it, gen } } } },
      fnTag, arrTag, [], nullTag, nullSame, new MM([[1, 2]]), new MM(), new C(), new D(), nullFn, arrowAsGen, function /* c */ * cg() {}, { *m() {} }.m, async function af() {}, async function* agf() {}, async () => 1,
      { [Symbol.toStringTag]: 'T' }, Object.create({ [Symbol.toStringTag]: 'T' }), { a: { b: { c: nullTag } } }, { a: { b: { c: Object.create(null) } } },
      { a: { b: { c: [arrTag] } } }, { a: { b: { c: new C() } } }, { [Symbol.toStringTag]: 5 }, nullOwn, nullEmpty, nullGetter, nullArr, [nullTag], { a: { b: { c: nullOwn } } }, Object.create({ [Symbol.toStringTag]: '' }),
    ];
  };
  sameAsUtil(tagged());
  sameAsUtil(tagged(), { showHidden: true });
  sameAsUtil(tagged(), { showHidden: true, depth: 0 });
  sameAsUtil(tagged(), { depth: 0 });
});
