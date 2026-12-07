/**
 * engine-inspect.test.js — console の書き方（src/engine/inspect.js。ADR-102 の決定 5）を、本物の util.inspect・util.format と直接比べる
 *
 * 評価器を通さずに、ホストの値を両方で書く（同じ設定で）。利用者のプログラムで比べるのは engine-eval.test.js。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import util from 'node:util';
import vm from 'node:vm';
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

test('Promise（ADR-105 の決定 8。P4-003）：promiseInfo の答える状態と値で、本物の Promise の util.inspect と同じ', async () => {
  // 評価器の Promise の代わりに、%Promise.prototype% を継ぐ物と、状態の表（promiseInfo）を使う
  const states = new WeakMap();
  const promiseInfo = (v) => states.get(v) ?? null;
  const fake = (state, value, proto = Promise.prototype) => {
    const p = Object.create(proto);
    states.set(p, { state, value });
    return p;
  };
  class P extends Promise {}
  const rejected = (v) => { const p = Promise.reject(v); p.catch(() => {}); return p; };
  const pairs = () => {
    const circFake = fake('fulfilled', undefined);
    states.set(circFake, { state: 'fulfilled', value: { c: circFake } });
    const withPropReal = Object.assign(Promise.resolve(1), { x: 2 });
    const withPropFake = Object.assign(fake('fulfilled', 1), { x: 2 });
    return [
      [Promise.resolve(1), fake('fulfilled', 1)], [new Promise(() => {}), fake('pending', undefined)], [rejected(2), fake('rejected', 2)],
      [Promise.resolve(), fake('fulfilled', undefined)], [Promise.resolve({ a: 1, b: [1, 2] }), fake('fulfilled', { a: 1, b: [1, 2] })],
      [{ p: Promise.resolve('s') }, { p: fake('fulfilled', 's') }], [[Promise.resolve(1), rejected('r')], [fake('fulfilled', 1), fake('rejected', 'r')]],
      [P.resolve(1), fake('fulfilled', 1, P.prototype)], [new P(() => {}), fake('pending', undefined, P.prototype)],
      [withPropReal, withPropFake], [Promise.resolve('x'.repeat(90)), fake('fulfilled', 'x'.repeat(90))],
      [Promise.resolve({ a: { b: { c: { d: 1 } } } }), fake('fulfilled', { a: { b: { c: { d: 1 } } } })],
      [null, circFake],
    ].map(([real, mine]) => ({ real, mine }));
  };
  const list = pairs();
  await new Promise(r => setTimeout(r, 0));   // 本物の Promise が決まるのを待つ
  // 循環：本物は「自分を値に持つ Promise」を作れないので、値の中から自分を指す物で比べる
  const circ = list.at(-1);
  const box = { c: null };
  const circReal = Promise.resolve(box);
  box.c = circReal;
  await null;
  circ.real = circReal;
  // テストの走らせ役（node:test）は async_hooks を使うので、本物の Promise に印（Symbol(async_id_symbol) など）が付く。外して比べる
  const strip = (v) => {
    if (v instanceof Promise) for (const k of Object.getOwnPropertySymbols(v)) delete v[k];
    else if (v !== null && typeof v === 'object') Object.values(v).forEach(strip);
  };
  list.forEach(({ real }) => strip(real));
  strip(box);
  const diffs = [];
  for (const opts of [{}, { depth: 0 }, { showHidden: true }, { showHidden: true, depth: 4 }, { breakLength: 40 }]) {
    for (const { real, mine } of list) {
      const r = util.inspect(real, opts);
      const m = inspect(mine, { ...opts, promiseInfo });
      if (r !== m) diffs.push(`${JSON.stringify(opts)}\n${r}\n≠\n${m}`);
    }
  }
  assert.deepEqual(diffs, [], diffs.join('\n\n'));
  // promiseInfo を渡さなければ、ふつうの物と同じ（Promise とは分からない）
  assert.equal(inspect(fake('fulfilled', 1)), 'Promise {}');
  const pending = new Promise(() => {});
  strip(pending);
  assert.equal(format(['%o', fake('pending')], { promiseInfo }), util.format('%o', pending));
});

test('async 関数（ADR-105 の決定 8。P4-003）：fnInfo の async で [AsyncFunction: f]、ホストの async 関数と同じ', () => {
  const info = new Map();
  const mineOf = (name, async = true) => {
    const f = { [name]() {} }[name];   // prototype を持たない（本物の async 関数と同じ）
    Object.setPrototypeOf(f, Object.getPrototypeOf(async function () {}));
    info.set(f, { kind: 'function', name, generator: false, async });
    return f;
  };
  const fnInfo = (f) => info.get(f) ?? null;
  for (const opts of [{}, { showHidden: true }, { depth: 0 }]) {
    assert.equal(inspect(mineOf('f'), { ...opts, fnInfo }), util.inspect(async function f() {}, opts));
    assert.equal(inspect([mineOf('')], { ...opts, fnInfo }), util.inspect([async function () {}], opts));
  }
  // async でない（fnInfo が async: false と答える）なら、継ぎ先の名前を後ろに書く（ふつうの関数と同じ扱い）
  assert.equal(inspect(mineOf('g', false), { fnInfo }), '[Function: g] AsyncFunction');
});

test('strict でない関数（P5-009）：showHidden（%o・console.dir の showHidden）で [arguments]: null, [caller]: null も書き、util.inspect と同じ', () => {
  // このファイル（モジュール）の関数は strict なので、strict でない関数は vm と Function で作る
  const sloppy = () => {
    const f = vm.runInNewContext('(function f(a, b) { return a; })');
    const g = new Function('a', 'return a');   // eslint-disable-line no-new-func
    const withProp = vm.runInNewContext('(function h() {})');
    withProp.x = { y: [1] };
    return [f, g, withProp, [f], { f }, Object.create(f.prototype)];
  };
  for (const opts of [{}, { showHidden: true }, { showHidden: true, depth: 4 }, { showHidden: true, depth: 0 }, { showHidden: true, breakLength: 40 }]) {
    sameAsUtil(sloppy(), opts);
  }
  const f = vm.runInNewContext('(function f() {})');
  assert.equal(format(['%o', f]), util.format('%o', f));
  assert.match(format(['%o', f]), /\[arguments\]: null,\n {2}\[caller\]: null/);
});

test('クラス（P5-009）：fnInfo の kind \'class\' で [class A]・[class B extends A]、extends null の物・prototype も util.inspect と同じ', () => {
  // 評価器のクラスは fnInfo が種類と継いだ名前を答える。ここではホストのクラスに同じ答えを返して、本物の util.inspect と比べる
  class A {}
  class B extends A { static s = 1; m() {} }
  class N extends null { constructor() { return Object.create(N.prototype); } }   // eslint-disable-line constructor-super
  const Anon = (() => class {})();
  class E extends Error {}
  const info = new Map([[A, null], [B, 'A'], [N, null], [Anon, null], [E, 'Error']]);
  const fnInfo = (f) => info.has(f) ? { kind: 'class', name: f.name, extends: info.get(f) } : null;
  const n = new N();
  n.x = 1;
  const values = [A, B, N, Anon, E, [A, B], { N }, n, [n], { n: { n } }, Object.create(N.prototype), N.prototype, A.prototype, new A(), new B()];
  const diffs = [];
  for (const opts of [{}, { showHidden: true }, { showHidden: true, depth: 4 }, { depth: 0 }, { breakLength: 40 }]) {
    for (const v of values) {
      const real = util.inspect(v, opts);
      const mine = inspect(v, { ...opts, fnInfo });
      if (real !== mine) diffs.push(`${JSON.stringify(opts)}\n${real}\n≠\n${mine}`);
    }
  }
  assert.deepEqual(diffs, [], diffs.join('\n\n'));
  assert.equal(format(['%o', N], { fnInfo }), util.format('%o', N));
  assert.equal(format(['%o %O', n, B], { fnInfo }), util.format('%o %O', n, B));
});
