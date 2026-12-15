/**
 * host-errors.js — ホストの演算・組み込みが投げる例外を、ホストに頼らずに作る（ADR-102 の決定 4。P2-104）
 *
 * 値はホストの値なので、演算（+ や <）・組み込み（JSON.parse）はホストが動かす。ホストが投げる例外の文面はブラウザごとに違う
 * （Firefox・Safari）ので、例外になる場合を評価器がその場で見分けて、V8 と同じ英語の文面と日本語の説明の対の例外を投げる。
 * - 演算子：オブジェクトをプリミティブにする（ToPrimitive）所も自前で動かし（valueOf・toString・Symbol.toPrimitive を本物と同じ順に 1 回ずつ呼ぶ）、
 *   プリミティブどうしになってから、例外になる組み合わせ（BigInt と数を混ぜる・Symbol を数や文字列にするなど）を見分ける。
 *   例外にならないと分かってから、ホストに計算させる
 * - JSON.parse：ホストが失敗したら、自前の読み取りで失敗した所を探し、V8 と同じ文面を作る
 * - そのほか（見分けていない組み込みの例外）は、ホストの文面のまま、日本語の説明は hostErrorJa の決まった形
 * - 関数の文字列（P2-106）：利用者の関数はホストの関数なので、ホストの Function.prototype.toString は評価器のソースを返す。
 *   関数ごとのソースの文字列を表（SOURCES）に持ち、評価器がホストの関数を呼ぶ所（hostApply）と ToPrimitive で、
 *   Function.prototype.toString・String(f) の代わりに表の文字列を返す。関数に自分の toString は足さない（Object.getOwnPropertyNames に出さない）。
 *   配列の join・toString（[f].join()・String([f])・`${[f]}`。P5-008）は評価器が自前で動かし、要素の関数を表のソースにする。
 *   console.log('%s', f) は stringOf（inspect.js の format）。配列の toLocaleString・Object.prototype.toLocaleString も自前で動かし、
 *   引数や this を文字列にする組み込み（'a'.concat(f)・new Error(f)・encodeURIComponent(f) など。STRING_ARGS）は、先に stringOf で文字列にしてから渡す（P5-014）。
 *   評価器が自分で動かす所（計算したプロパティ名 o[f] など）は、まだホストのソースのまま
 */

import { runtimeError } from './errors.js';

const fail = (Ctor, en, ja, loc) => { throw runtimeError(Ctor, en, ja, loc); };

const isObj = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');

/** 利用者の関数 → 本物の Function.prototype.toString が返す文字列（関数・クラス・メソッドのソース） */
const SOURCES = new WeakMap();
const FN_TO_STRING = Function.prototype.toString;
const FN_CALL = Function.prototype.call;
const FN_APPLY = Function.prototype.apply;
const ARRAY_JOIN = Array.prototype.join;
const ARRAY_TO_STRING = Array.prototype.toString;
const ARRAY_TO_LOCALE_STRING = Array.prototype.toLocaleString;
const OBJECT_TO_LOCALE_STRING = Object.prototype.toLocaleString;
/** いま join している配列（本物と同じく、循環した配列は空の文字列にする） */
const JOINING = new Set();

/** getter を呼ばずに、プロトタイプの鎖をたどってデータのプロパティを読む（V8 の GetDataProperty。getter なら undefined） */
function dataProperty(o, key) {
  for (let p = o; p !== null; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, key);
    if (d) return 'value' in d ? d.value : undefined;
  }
  return undefined;
}

/** 関数のソースの文字列（利用者の関数は表から、組み込みはホストの toString） */
function functionText(f) {
  return SOURCES.get(f) ?? FN_TO_STRING.call(f);
}

/**
 * 捕まえなかった例外が関数のとき、本物（String(値)）と同じ文字列（P5-007）。関数のソース（表）を返す。
 * 関数の toString・Symbol.toPrimitive を変えていれば null（呼ぶ側がホストの String で文字列にする。利用者の関数をもう一度呼ばない）
 */
export function thrownFunctionText(v) {
  if (typeof v !== 'function' || !SOURCES.has(v)) return null;
  if (dataProperty(v, Symbol.toPrimitive) !== undefined || dataProperty(v, 'toString') !== FN_TO_STRING) return null;
  return SOURCES.get(v);
}

/**
 * 例外の文面に値を書く V8 の書き方（Object::NoSideEffectsToString。incompatible receiver・Reflect.construct の「is not a constructor」）。
 * - 関数はソース。128 文字より長いと、始めの 111 文字・「...<omitted>...」・終わりの 2 文字
 * - Error は「名前: 文面」（データのプロパティで、文字列のものだけ。片方が空ならもう片方だけ）。toString が Object.prototype.toString の物は「#<constructor の名前>」。ほかは「[object 種類]」
 * - プリミティブは String と同じ（Symbol は Symbol(説明)）
 */
export function noSideEffectsToString(v) {
  if (typeof v === 'function') {
    const s = functionText(v);
    return s.length > 128 ? `${s.slice(0, 111)}...<omitted>...${s.slice(-2)}` : s;
  }
  if (!isObj(v)) return typeof v === 'symbol' ? v.toString() : String(v);
  const toString = dataProperty(v, 'toString');
  if (v instanceof Error || toString === Error.prototype.toString) {
    const name = dataProperty(v, 'name');
    const message = dataProperty(v, 'message');
    const n = typeof name === 'string' ? name : '';   // 文字列でない名前・文面は、空と同じ
    const m = typeof message === 'string' ? message : '';
    return n === '' ? m : m === '' ? n : `${n}: ${m}`;
  }
  if (toString === Object.prototype.toString) {
    const ctor = dataProperty(v, 'constructor');
    if (typeof ctor === 'function') {
      const name = dataProperty(ctor, 'name');
      if (typeof name === 'string' && name !== '') return `#<${name}>`;
    }
  }
  return Object.prototype.toString.call(v);
}

/** 利用者の関数のソースの文字列を覚える（makeFunction・evalClass が呼ぶ） */
export function setSource(f, text) {
  SOURCES.set(f, text);
}

/**
 * ホストの関数を呼ぶ。関数を文字列にする所だけ、ホストの代わりに利用者の関数のソースを返す：
 * f.toString()・Function.prototype.toString.call(f)／.apply(f)・String(f)（関数の自分の toString・Symbol.toPrimitive は ToPrimitive が先に見る）。
 * 組み込みが引数・this を文字列にする所（STRING_ARGS。'a'.concat(f)・new Error(f) など）は、先に stringOf で文字列にしてから渡す。
 * 配列の join・toString・toLocaleString と Object.prototype.toLocaleString は自前で動かす（P5-008・P5-014）。
 * own（ホストの関数 → (this, 引数) => 結果）にある組み込みは、評価器が自前で動かす（Array.fromAsync。P7-001）
 */
export function hostApply(fn, thisArg, args, own = null) {
  // f.call(t, ...)・f.apply(t, 配列のような物)・Reflect.apply(f, t, 配列のような物) は、f を直に呼んだのと同じにする（中の f も上の置き換えを通す）
  if (fn === FN_CALL && typeof thisArg === 'function') return hostApply(thisArg, args[0], args.slice(1), own);
  if (fn === FN_APPLY && typeof thisArg === 'function' && (args[1] == null || isObj(args[1]))) return hostApply(thisArg, args[0], listOf(args[1]), own);
  if (fn === Reflect.apply && isObj(args[2])) return hostApply(args[0], args[1], listOf(args[2]), own);
  // 評価器が自前で動かす組み込み（Array.fromAsync。P7-001）
  const ownImpl = own?.get(fn);
  if (ownImpl) return ownImpl(thisArg, args);
  if (fn === FN_TO_STRING && SOURCES.has(thisArg)) return SOURCES.get(thisArg);
  if (fn === ARRAY_TO_STRING && Array.isArray(thisArg)) {
    const join = thisArg.join;   // 本物と同じく、join を読んで呼ぶ（関数でなければ Object.prototype.toString）
    return typeof join === 'function' ? hostApply(join, thisArg, []) : Object.prototype.toString.call(thisArg);
  }
  if (fn === ARRAY_JOIN && Array.isArray(thisArg)) return arrayJoin(thisArg, args[0], stringOf);
  // 要素ごとに toLocaleString を呼んで、「,」でつなぐ（引数の locales・options は要素に渡す）
  if (fn === ARRAY_TO_LOCALE_STRING && Array.isArray(thisArg)) return arrayJoin(thisArg, undefined, (v) => stringOf(invoke(v, 'toLocaleString', args)));
  if (fn === OBJECT_TO_LOCALE_STRING && isObj(thisArg)) return invoke(thisArg, 'toString', []);
  const rule = STRING_ARGS.get(fn);
  if (rule) return Reflect.apply(fn, ...stringArgs(rule, thisArg, args));
  return Reflect.apply(fn, thisArg, args);
}

/** new でホストの関数を呼ぶ（new Error(f)・new String(f) などの引数の関数は、表のソースにしてから渡す。P5-014） */
export function hostConstruct(fn, args, newTarget) {
  const rule = STRING_ARGS.get(fn);
  return Reflect.construct(fn, rule ? stringArgs(rule, undefined, args)[1] : args, newTarget);
}

/** 配列のような物（穴は undefined）を引数の並びにする */
function listOf(a) {
  return a == null ? [] : Array.from({ length: a.length }, (_, i) => a[i]);
}

/** v[name](...args)（本物の Invoke。関数でなければ V8 と同じ文面の TypeError） */
function invoke(v, name, args) {
  const m = v[name];
  if (typeof m !== 'function') {
    const text = m === undefined ? 'undefined' : m === null ? 'object null' : calleeText(m);
    fail(TypeError, `${text} is not a function`, `${name} が関数ではないので、呼び出せません`, null);
  }
  return hostApply(m, v, args);
}

/** STRING_ARGS の決まりで、this と引数のうちオブジェクトのものを文字列にした [this, 引数] */
function stringArgs(rule, thisArg, args) {
  const t = rule.self && isObj(thisArg) ? stringOf(thisArg) : thisArg;
  return [t, args.map((v, i) => (isObj(v) && rule.args(i)?.(v) ? stringOf(v) : v))];
}

const always = () => true;
/** 正規表現として扱う物（Symbol.match など）でなければ文字列にする */
const unless = (key) => (v) => !(key in v);
/** i 番目の引数の決まり（at(a, b) は 0 番目が a、1 番目が b） */
const at = (...preds) => (i) => preds[i];
const from = (n) => (i) => (i >= n ? always : undefined);

/**
 * 組み込み → 文字列にする所（P5-014）。self は this（String.prototype のメソッド）、args は引数の番号ごとの決まり。
 * 本物の組み込みは、初めに ToString で文字列にするので、先に文字列にして渡しても結果は同じ（利用者の関数はソースの表になる）
 */
const STRING_ARGS = new Map();
{
  const S = String.prototype;
  const regExpLike = unless(Symbol.match);
  const strArgs = {
    concat: from(0), indexOf: at(always), lastIndexOf: at(always), localeCompare: at(always), normalize: at(always),
    includes: at(regExpLike), startsWith: at(regExpLike), endsWith: at(regExpLike), padStart: at(undefined, always), padEnd: at(undefined, always),
    split: at(unless(Symbol.split)), match: at(regExpLike), matchAll: at(regExpLike), search: at(unless(Symbol.search)),
    replace: at(unless(Symbol.replace), (v) => typeof v !== 'function'), replaceAll: at(unless(Symbol.replace), (v) => typeof v !== 'function'),
  };
  for (const k of Object.getOwnPropertyNames(S)) {
    if (k !== 'constructor' && k !== 'toString' && k !== 'valueOf' && typeof S[k] === 'function') STRING_ARGS.set(S[k], { self: true, args: strArgs[k] ?? at() });
  }
  for (const f of [String, Symbol, Symbol.for, encodeURI, encodeURIComponent, decodeURI, decodeURIComponent, Error, TypeError, RangeError, ReferenceError, SyntaxError, EvalError, URIError]) {
    STRING_ARGS.set(f, { self: false, args: at(always) });
  }
  STRING_ARGS.set(AggregateError, { self: false, args: at(undefined, always) });
  STRING_ARGS.set(String.raw, { self: false, args: from(1) });
  STRING_ARGS.set(RegExp, { self: false, args: at(regExpLike, always) });
}

/**
 * プロパティの名前にする（ECMAScript の ToPropertyKey。hint は string）。関数・クラスは表のソース（P5-015）。
 * 自分の toString・Symbol.toPrimitive を持つ物はそれを呼ぶ。Symbol はそのまま
 */
export function propertyKey(v) {
  const p = toPrimitive(v, 'string', null);
  return typeof p === 'symbol' ? p : String(p);
}

/** 値を文字列にする（ECMAScript の ToString。関数は表のソース。Symbol は例外） */
export function stringOf(v) {
  const p = toPrimitive(v, 'string', null);
  if (typeof p === 'symbol') fail(TypeError, ...SYMBOL_STRING, null);
  return String(p);
}

/** Array.prototype.join・toLocaleString（配列だけ。要素を text で文字列にし、区切り（既定は「,」）でつなぐ。null・undefined は空。循環した配列は空） */
function arrayJoin(a, separator, text) {
  if (JOINING.has(a)) return '';
  const len = a.length;
  const sep = separator === undefined ? ',' : stringOf(separator);
  JOINING.add(a);
  try {
    let s = '';
    for (let i = 0; i < len; i++) {
      if (i > 0) s += sep;
      const v = a[i];
      if (v !== undefined && v !== null) s += text(v);
    }
    return s;
  } finally {
    JOINING.delete(a);
  }
}

/** V8 の「関数ではない」の値の書き方（Symbol.toPrimitive などが関数でないとき。number 1・string "x"・object など） */
function calleeText(v) {
  if (typeof v === 'string') return `string "${v}"`;
  if (typeof v === 'number' || typeof v === 'boolean') return `${typeof v} ${v}`;
  return typeof v;   // object・bigint・symbol（null・undefined は呼ぶ側で除く）
}

/** ECMAScript の ToPrimitive（hint は 'default'・'number'・'string'） */
export function toPrimitive(v, hint, loc) {
  if (!isObj(v)) return v;
  const exotic = v[Symbol.toPrimitive];
  if (exotic !== undefined && exotic !== null) {
    if (typeof exotic !== 'function') fail(TypeError, `${calleeText(exotic)} is not a function`, 'Symbol.toPrimitive は関数にします', loc);
    const r = exotic.call(v, hint);
    if (isObj(r)) fail(TypeError, 'Cannot convert object to primitive value', CONVERT_JA, loc);
    return r;
  }
  for (const name of hint === 'string' ? ['toString', 'valueOf'] : ['valueOf', 'toString']) {
    const m = v[name];
    if (typeof m === 'function') {
      const r = hostApply(m, v, []);
      if (!isObj(r)) return r;
    }
  }
  return fail(TypeError, 'Cannot convert object to primitive value', CONVERT_JA, loc);
}

const CONVERT_JA = 'オブジェクトを、数や文字列（プリミティブ）に変えられません（valueOf・toString がない、またはオブジェクトを返します）';
const SYMBOL_NUMBER = ['Cannot convert a Symbol value to a number', 'Symbol の値は数にできません'];
const SYMBOL_STRING = ['Cannot convert a Symbol value to a string', 'Symbol の値は文字列にできません（String(s) か s.description で文字列にします）'];
const MIX = ['Cannot mix BigInt and other types, use explicit conversions',
  'BigInt（1n などの n の付いた数）と、ふつうの数は混ぜて計算できません（BigInt(x) か Number(x) で、どちらかにそろえます）'];

/** ToNumeric（プリミティブになった後） */
function toNumericPrim(p, loc) {
  if (typeof p === 'symbol') fail(TypeError, ...SYMBOL_NUMBER, loc);
  return typeof p === 'bigint' ? p : Number(p);
}

const ARITH = new Set(['-', '*', '/', '%', '**', '&', '|', '^', '<<', '>>', '>>>']);
const RELATIONAL = new Set(['<', '>', '<=', '>=']);

/** 二項演算子（== と === はホストに任せる。in は呼ぶ側が確かめる） */
export function binaryOp(op, a, b, loc) {
  if (op === '+') {
    const pa = toPrimitive(a, 'default', loc);
    const pb = toPrimitive(b, 'default', loc);
    if (typeof pa === 'string' || typeof pb === 'string') {
      if (typeof pa === 'symbol' || typeof pb === 'symbol') fail(TypeError, ...SYMBOL_STRING, loc);
      return pa + pb;
    }
    return numeric('+', toNumericPrim(pa, loc), toNumericPrim(pb, loc), loc);
  }
  if (ARITH.has(op)) {
    const pa = toPrimitive(a, 'number', loc);
    const pb = toPrimitive(b, 'number', loc);
    return numeric(op, toNumericPrim(pa, loc), toNumericPrim(pb, loc), loc);
  }
  if (RELATIONAL.has(op)) {
    // > と <= は右から比べる（LeftFirst が偽）が、ToPrimitive は左から
    const pa = toPrimitive(a, 'number', loc);
    const pb = toPrimitive(b, 'number', loc);
    if (typeof pa === 'symbol' || typeof pb === 'symbol') fail(TypeError, ...SYMBOL_NUMBER, loc);
    switch (op) { case '<': return pa < pb; case '>': return pa > pb; case '<=': return pa <= pb; default: return pa >= pb; }
  }
  if (op === 'instanceof') return instanceOf(a, b, loc);
  switch (op) {
    case '==': return a == b; case '!=': return a != b; case '===': return a === b; case '!==': return a !== b; // eslint-disable-line eqeqeq
    case 'in': return propertyKey(a) in b;
  }
  throw new Error(`評価器の誤り：二項演算子 ${op}`);
}

/** 数どうし（どちらも number か bigint） */
function numeric(op, x, y, loc) {
  if (typeof x !== typeof y) fail(TypeError, ...MIX, loc);
  if (typeof x === 'bigint') {
    if (op === '>>>') fail(TypeError, 'BigInts have no unsigned right shift, use >> instead', 'BigInt には >>> が使えません（>> を使います）', loc);
    if ((op === '/' || op === '%') && y === 0n) fail(RangeError, 'Division by zero', 'BigInt は 0n で割れません', loc);
    if (op === '**' && y < 0n) fail(RangeError, 'undefined must be positive', 'BigInt の ** の右（指数）は、0n 以上にします', loc);
  }
  switch (op) {
    case '+': return x + y; case '-': return x - y; case '*': return x * y; case '/': return x / y; case '%': return x % y; case '**': return x ** y;
    case '&': return x & y; case '|': return x | y; case '^': return x ^ y; case '<<': return x << y; case '>>': return x >> y; default: return x >>> y;
  }
}

/** 単項の - + ~ */
export function unaryOp(op, v, loc) {
  const p = toPrimitive(v, 'number', loc);
  if (op === '+') {
    if (typeof p === 'bigint') fail(TypeError, 'Cannot convert a BigInt value to a number', 'BigInt に単項の + は使えません（Number(x) で数にします）', loc);
    if (typeof p === 'symbol') fail(TypeError, ...SYMBOL_NUMBER, loc);
    return +p;
  }
  const x = toNumericPrim(p, loc);
  return op === '-' ? -x : ~x;
}

/** ++ と -- の前の値（ToNumeric） */
export function toNumeric(v, loc) {
  return toNumericPrim(toPrimitive(v, 'number', loc), loc);
}

const HAS_INSTANCE = Function.prototype[Symbol.hasInstance];

/** instanceof（ECMAScript の InstanceofOperator） */
function instanceOf(a, b, loc) {
  if (!isObj(b)) fail(TypeError, "Right-hand side of 'instanceof' is not an object", 'instanceof の右は、クラスか関数にします', loc);
  const h = b[Symbol.hasInstance];
  if (h !== undefined && h !== null && h !== HAS_INSTANCE) {
    if (typeof h !== 'function') fail(TypeError, `${calleeText(h)} is not a function`, 'Symbol.hasInstance は関数にします', loc);
    return Boolean(h.call(b, a));
  }
  if (typeof b !== 'function') fail(TypeError, "Right-hand side of 'instanceof' is not callable", 'instanceof の右は、クラスか関数にします', loc);
  if (!isObj(a)) return false;
  try {
    return a instanceof b;
  } catch (e) {
    // 残りの例外は、関数（bind した関数は元の関数）の prototype がオブジェクトでないときだけ
    if (!(e instanceof TypeError)) throw e;
    return fail(TypeError, `Function has non-object prototype '${String(b.prototype)}' in instanceof check`,
      'instanceof の右の関数には prototype がありません（アロー関数・メソッドは instanceof の右に使えません）', loc);
  }
}

// ─── JSON.parse ──────────────────────────────────────────────────────────────

const SPECIAL = new Set(['NaN', 'Infinity', 'undefined', '[object Object]']);
const JSON_JA = 'JSON の書き方が正しくありません';

/** JSON.parse の代わり（ホストが失敗したときだけ、自前で V8 と同じ文面を作る） */
export function jsonParse(text, reviver, loc) {
  if (typeof text === 'symbol') fail(TypeError, ...SYMBOL_STRING, loc);
  const src = String(toPrimitive(text, 'string', loc));
  let value;
  try {
    value = JSON.parse(src);
  } catch {
    const [en, ja] = jsonError(src);
    fail(SyntaxError, en, `${JSON_JA}：${ja}`, loc);
  }
  return typeof reviver === 'function' ? JSON.parse(src, reviver) : value;
}

/** 読めない JSON の、V8 と同じ英語の文面と日本語の説明 */
export function jsonError(s) {
  let i = 0;
  const at = (p, en, ja, where = ' in JSON') => {
    const before = s.slice(0, p).split(/\r\n|\r|\n/);
    return { en: `${en}${where} at position ${p} (line ${before.length} column ${before[before.length - 1].length + 1})`, ja: `${ja}（${before.length} 行目の ${before[before.length - 1].length + 1} 文字目）` };
  };
  const stop = (r) => { throw r; };
  const ws = () => { while (i < s.length && ' \t\n\r'.includes(s[i])) i++; };
  const isDigit = (c) => c >= '0' && c <= '9';
  const unexpected = (expected = null) => {
    if (expected) stop(at(i, ...expected));
    if (i >= s.length) stop({ en: 'Unexpected end of JSON input', ja: 'JSON が途中で終わっています' });
    const c = s[i];
    if (isDigit(c) || c === '-') stop(at(i, 'Unexpected number', '思いがけない所に数があります'));
    if (c === '"') stop(at(i, 'Unexpected string', '思いがけない所に文字列があります'));
    if (SPECIAL.has(s)) stop({ en: `"${s}" is not valid JSON`, ja: `「${s}」は JSON ではありません` });
    const N = 10;
    let ctx;
    if (s.length <= 2 * N) ctx = `"${s}"`;
    else if (i < N) ctx = `"${s.slice(0, i + N)}"...`;
    else if (i >= s.length - N) ctx = `..."${s.slice(i - N)}"`;
    else ctx = `..."${s.slice(i - N, i + N)}"...`;
    stop({ en: `Unexpected token '${c}', ${ctx} is not valid JSON`, ja: `思いがけない文字「${c}」があります` });
  };
  const string = () => {
    i++;
    for (;;) {
      if (i >= s.length) stop(at(i, 'Unterminated string', '文字列が " で閉じていません'));
      const c = s[i];
      if (c === '"') { i++; return; }
      if (c < ' ') stop(at(i, 'Bad control character in string literal', '文字列の中に、改行・タブなどの文字をそのまま書けません（\\n・\\t と書きます）'));
      if (c === '\\') {
        i++;
        const e = s[i];
        if (e === 'u') {
          for (let k = 1; k <= 4; k++) {
            if (!/[0-9a-fA-F]/.test(s[i + k] ?? '')) { i += k; stop(at(i, 'Bad Unicode escape', '\\u の後は 16 進数の 4 桁にします')); }
          }
          i += 5;
          continue;
        }
        if (e === undefined) unexpected();
        if (!'"\\/bfnrt'.includes(e)) stop(at(i, 'Bad escaped character', '\\ の後に書けない文字があります'));
      }
      i++;
    }
  };
  const number = () => {
    if (s[i] === '-') {
      i++;
      if (!isDigit(s[i] ?? '')) stop(at(i, 'No number after minus sign', '- の後に数がありません'));
    }
    if (s[i] === '0') {
      i++;
      if (isDigit(s[i] ?? '')) unexpected();
    } else {
      while (isDigit(s[i] ?? '')) i++;
    }
    if (s[i] === '.') {
      i++;
      if (!isDigit(s[i] ?? '')) stop(at(i, 'Unterminated fractional number', '. の後に数がありません'));
      while (isDigit(s[i] ?? '')) i++;
    }
    if (s[i] === 'e' || s[i] === 'E') {
      i++;
      if (s[i] === '+' || s[i] === '-') i++;
      if (!isDigit(s[i] ?? '')) stop(at(i, 'Exponent part is missing a number', 'e の後に数がありません'));
      while (isDigit(s[i] ?? '')) i++;
    }
  };
  const value = () => {
    ws();
    const c = s[i];
    if (c === '"') return string();
    if (c === '-' || isDigit(c ?? '')) return number();
    if (c === '{') {
      i++; ws();
      if (s[i] === '}') { i++; return; }
      for (let first = true; ; first = false) {
        if (s[i] !== '"') {
          unexpected(first ? ['Expected property name or \'}\'', 'プロパティの名前（" で囲む）か } を書きます']
            : ['Expected double-quoted property name', 'プロパティの名前は " で囲みます（最後の , の後には書けません）']);
        }
        string(); ws();
        if (s[i] !== ':') unexpected(["Expected ':' after property name", 'プロパティの名前の後に : を書きます']);
        i++;
        value(); ws();
        if (s[i] === '}') { i++; return; }
        if (s[i] !== ',') unexpected(["Expected ',' or '}' after property value", '値の後に , か } を書きます']);
        i++; ws();
      }
    }
    if (c === '[') {
      i++; ws();
      if (s[i] === ']') { i++; return; }
      for (;;) {
        value(); ws();
        if (s[i] === ']') { i++; return; }
        if (s[i] !== ',') unexpected(["Expected ',' or ']' after array element", '要素の後に , か ] を書きます']);
        i++;
      }
    }
    for (const word of ['true', 'false', 'null']) {
      if (c === word[0]) {
        for (const ch of word) {
          if (s[i] !== ch) unexpected();
          i++;
        }
        return;
      }
    }
    return unexpected();
  };
  try {
    value(); ws();
    // 値が最後まで読めたのにホストが失敗したのは、後ろに余計な文字があるとき
    stop(at(i, 'Unexpected non-whitespace character after JSON', 'JSON の後に、余計な文字があります', ''));
  } catch (r) {
    return [r.en, r.ja];   // stop が投げたもの（読み取りは利用者のコードを呼ばないので、ほかの例外は出ない）
  }
}

// ─── 見分けていない組み込みの例外 ──────────────────────────────────────────────

/** 組み込みが投げた例外の日本語の説明（よく出るものは文面から。ほかは決まった形） */
export function hostErrorJa(e) {
  const m = e.message;
  const table = [
    [/^Do not know how to serialize a BigInt/, 'BigInt は JSON にできません'],
    [/^Converting circular structure to JSON/, '自分自身を中に持つ（循環する）オブジェクトは JSON にできません'],
    [/^Invalid array length/, '配列の長さは 0 以上の整数にします'],
    [/^Invalid count value/, 'repeat の回数は 0 以上の有限の数にします'],
    [/cannot be converted to a BigInt because it is not an integer/, '整数でない数は BigInt にできません'],
    [/^Cannot convert .* to a BigInt/, 'この値は BigInt にできません'],
    [/^Cannot convert a BigInt value to a number/, 'BigInt は、ここでは数として使えません（Number(x) で数にします）'],
    [/^Cannot convert a Symbol value to a (number|string)/, 'Symbol の値は、数や文字列にできません'],
    [/^Cannot convert undefined or null to object/, 'undefined・null は、オブジェクトとして使えません'],
    [/digits argument must be between/, '桁の数が、使える範囲の外です'],
    [/^Invalid typed array length/, '型付き配列の長さは 0 以上の整数にします（ArrayBuffer に収まる長さ）'],
    [/^Offset is outside the bounds of the DataView/, 'DataView の範囲の外を読み書きしようとしました'],
    [/is not a function/, '関数ではない値を、関数として呼び出しました'],
  ];
  for (const [re, ja] of table) if (re.test(m)) return ja;
  return `組み込みの処理が ${e.name} を投げました`;
}
