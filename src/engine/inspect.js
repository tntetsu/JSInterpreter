/**
 * inspect.js — console.log の書き方（Node の util.format・util.inspect の既定の書き方を自前で作る。ADR-102 の決定 5）
 *
 * ブラウザには node:util がないので、Node（v22）の lib/internal/util/inspect.js の既定の設定
 * （depth 2・breakLength 80・compact 3・maxArrayLength 100・色なし）と同じ結果になるように書く。
 * 正解は本物の util.inspect で、tests/engine-inspect.test.js が同じ値を両方で書いて比べる。
 *
 * 利用者の関数（評価器が作るホストの関数）の種類と名前は、fnInfo(f) で評価器に聞く（クラス・ジェネレーター・async など）。
 * 評価器の Promise の状態と値は、promiseInfo(v) で評価器に聞く（ADR-105 の決定 8。then は呼ばない）。
 * 設定（depth・showHidden・maxArrayLength・breakLength）は、console.dir・%o・console.table が変える（Node と同じ値）。
 */

import { stringOf } from './host-errors.js';
import { proxyInfo, proxyDetails } from './proxy.js';

const BREAK = 80;
const DEPTH = 2;
const MAX_ARRAY = 100;
const MAX_STRING = 10000;

const META = ['\\x00', '\\x01', '\\x02', '\\x03', '\\x04', '\\x05', '\\x06', '\\x07', '\\b', '\\t', '\\n', '\\x0B', '\\f', '\\r',
  '\\x0E', '\\x0F', '\\x10', '\\x11', '\\x12', '\\x13', '\\x14', '\\x15', '\\x16', '\\x17', '\\x18', '\\x19', '\\x1A', '\\x1B',
  '\\x1C', '\\x1D', '\\x1E', '\\x1F'];

/** 文字列を引用符で囲む（' を含めば "、両方を含めば `。どれも含めば ' で囲み、' を逃がす） */
export function quote(s) {
  let q = "'";
  if (s.includes("'")) {
    if (!s.includes('"')) q = '"';
    else if (!s.includes('`') && !s.includes('${')) q = '`';
  }
  let out = '';
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (ch === q || ch === '\\') out += `\\${ch}`;
    else if (c < 0x20 || c === 0x7f) out += c === 0x7f ? '\\x7F' : META[c];
    else out += ch;
  }
  return `${q}${out}${q}`;
}

const IDENT = /^[a-zA-Z_][a-zA-Z_0-9]*$/;

function formatPrimitive(v) {
  switch (typeof v) {
    case 'string': {
      const s = v.length > MAX_STRING ? v.slice(0, MAX_STRING) : v;
      const rest = v.length - s.length;
      return quote(s) + (rest > 0 ? `... ${rest} more character${rest > 1 ? 's' : ''}` : '');
    }
    case 'number': return Object.is(v, -0) ? '-0' : `${v}`;
    case 'bigint': return `${v}n`;
    case 'symbol': return v.toString();
    default: return `${v}`;   // undefined・boolean
  }
}

/**
 * プロトタイプの鎖をたどって、constructor の名前を探す（なければ null）。
 * Node と同じく、obj がその constructor のインスタンスであるものだけ（関数の prototype のオブジェクト自身は Object）
 */
function constructorName(obj, ctx = null, recurseTimes = 0, protoProps = undefined) {
  let firstProto;
  for (let p = obj; p !== null; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, 'constructor');
    if (d && typeof d.value === 'function' && d.value.name !== '' && isInstance(obj, d.value)) {
      if (protoProps !== undefined && (firstProto !== p || !BUILTIN_OBJECTS.has(d.value.name))) {
        addPrototypeProperties(ctx, obj, firstProto || obj, recurseTimes, protoProps);
      }
      return d.value.name;
    }
    if (firstProto === undefined) firstProto = Object.getPrototypeOf(p);
  }
  return null;
}

/** 組み込みの物の名前（Node と同じく、グローバルの大文字で始まる名前）。showHidden でプロトタイプの名前を書くのは、ここまで */
const BUILTIN_OBJECTS = new Set(Object.getOwnPropertyNames(globalThis).filter(e => /^[A-Z][a-zA-Z0-9]+$/.test(e)));

/**
 * showHidden のとき、プロトタイプ（3 段まで・組み込みの手前まで）の関数でない名前も書く（Node の addPrototypeProperties）。
 * 例：ジェネレーターの物の %o は、%GeneratorPrototype% の [Symbol(Symbol.toStringTag)]: 'Generator' も書く
 */
function addPrototypeProperties(ctx, main, obj, recurseTimes, output) {
  let keys;
  let keySet;
  for (let depth = 0; depth < 3; depth++) {
    if (depth !== 0 || main === obj) {
      obj = Object.getPrototypeOf(obj);
      if (obj === null) return;
      const d = Object.getOwnPropertyDescriptor(obj, 'constructor');
      if (d !== undefined && typeof d.value === 'function' && BUILTIN_OBJECTS.has(d.value.name)) return;
    }
    if (depth === 0) keySet = new Set();
    else for (const k of keys) keySet.add(k);
    keys = Reflect.ownKeys(obj);
    ctx.seen.push(main);
    for (const key of keys) {
      if (key === 'constructor' || Object.prototype.hasOwnProperty.call(main, key) || (depth !== 0 && keySet.has(key))) continue;
      const desc = Object.getOwnPropertyDescriptor(obj, key);
      if (typeof desc.value === 'function') continue;
      output.push(formatProperty(ctx, obj, recurseTimes, key, false));
    }
    ctx.seen.pop();
  }
}

/** 名前の前に付ける「constructor の名前 [toStringTag]」（Node の getPrefix） */
function getPrefix(ctor, tag, fallback, size = '') {
  if (ctor === null) {
    if (tag !== '' && fallback !== tag) return `[${fallback}${size}: null prototype] [${tag}] `;
    return `[${fallback}${size}: null prototype] `;
  }
  if (tag !== '' && ctor !== tag) return `${ctor}${size} [${tag}] `;
  return `${ctor}${size} `;
}

/**
 * ホストのジェネレーター関数か（評価器の関数は fnInfo が答える）。継ぎ先は書き換えられるので、ソースの書き出しで見る
 * （function* g・メソッドの *m。async function* は AsyncGeneratorFunction なので含めない）
 */
const GAP = String.raw`(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*`;
const HOST_GENERATOR_SOURCE = new RegExp(`^(?:function${GAP})?\\*`);
const isHostGeneratorFunction = (f) => HOST_GENERATOR_SOURCE.test(Function.prototype.toString.call(f));
/** ホストの async 関数か（評価器の async 関数は fnInfo が答える） */
const HOST_ASYNC_PROTOTYPES = [Object.getPrototypeOf(async function () {}), Object.getPrototypeOf(async function* () {})];
const isHostAsyncFunction = (f) => HOST_ASYNC_PROTOTYPES.some(p => p.isPrototypeOf(f));

function isInstance(obj, ctor) {
  try { return obj instanceof ctor; } catch { return false; }
}

/**
 * 引数の並びのオブジェクト（arguments）か。ホストの arguments と、評価器の strict でない arguments（Proxy。
 * Symbol.toStringTag を自分では持たずに "Arguments" と答える）。toStringTag を持つふつうのオブジェクトは除く
 */
const isArguments = (v) => Object.prototype.toString.call(v) === '[object Arguments]' && !(Symbol.toStringTag in v);

/**
 * util.inspect と同じ書き方にする
 * @param {any} value
 * @param {{ fnInfo?: (f: Function) => ({ kind: 'function'|'class', name: string, extends?: string|null, generator?: boolean, async?: boolean })|null,
 *   promiseInfo?: (v: object) => ({ state: 'pending'|'fulfilled'|'rejected', value: any })|null,
 *   depth?: number|null, showHidden?: boolean, maxArrayLength?: number, breakLength?: number }} [opts]
 *   depth は null か Infinity で限りなし。showHidden は数え上げない名前も [名前] で書く（%o）
 */
export function inspect(value, opts = {}) {
  const ctx = {
    seen: [], circular: new Map(), indentationLvl: 0, currentDepth: 0, fnInfo: opts.fnInfo ?? (() => null),
    promiseInfo: opts.promiseInfo ?? (() => null),
    depth: opts.depth === undefined ? DEPTH : opts.depth === null ? Infinity : opts.depth,
    showHidden: opts.showHidden === true,
    showProxy: opts.showProxy === true,
    maxArrayLength: opts.maxArrayLength ?? MAX_ARRAY,
    breakLength: opts.breakLength ?? BREAK,
  };
  return formatValue(ctx, value, 0);
}

/** 自分のプロパティの名前（showHidden なら数え上げないもの・すべての Symbol も） */
function ownKeys(ctx, v) {
  if (ctx.showHidden) return [...Object.getOwnPropertyNames(v), ...Object.getOwnPropertySymbols(v)];
  const symbols = Object.getOwnPropertySymbols(v).filter(k => Object.prototype.propertyIsEnumerable.call(v, k));
  return [...Object.keys(v), ...symbols];
}

function formatValue(ctx, v, recurseTimes) {
  if (v === null) return 'null';
  if (typeof v !== 'object' && typeof v !== 'function') return formatPrimitive(v);
  // Proxy は罠を呼ばずに、もと（target）を書く。取り消した Proxy は <Revoked Proxy>（Node の showProxy なしと同じ。P7-009）
  const proxy = proxyInfo(v);
  if (proxy !== null) {
    if (proxy.revoked) return '<Revoked Proxy>';
    if (ctx.showProxy) return formatProxy(ctx, proxyDetails(v), recurseTimes);
    v = proxy.target;
  }
  if (ctx.seen.includes(v)) {
    let index = ctx.circular.get(v);
    if (index === undefined) { index = ctx.circular.size + 1; ctx.circular.set(v, index); }
    return `[Circular *${index}]`;
  }
  return formatRaw(ctx, v, recurseTimes);
}

/**
 * 関数の書き方（Node の getFunctionBase）。ジェネレーター関数は [GeneratorFunction: g]（ADR-104 の決定 7）。
 * constructor の名前が種類と違えば後ろに書き、toStringTag が constructor の名前と違えば [tag] を書く
 */
function functionBase(ctx, f, ctor, tag) {
  const info = ctx.fnInfo(f);
  if (info?.kind === 'class') return `[class ${info.name || '(anonymous)'}${info.extends ? ` extends ${info.extends}` : ''}]`;
  const name = info ? info.name : f.name;
  const generator = info ? info.generator : isHostGeneratorFunction(f) || Object.getPrototypeOf(f) === HOST_ASYNC_PROTOTYPES[1];
  const async = info ? info.async : isHostAsyncFunction(f);
  const type = `${async ? 'Async' : ''}${generator ? 'Generator' : ''}Function`;
  let base = `[${type}${ctor === null ? ' (null prototype)' : ''}${name ? `: ${name}` : ' (anonymous)'}]`;
  if (ctor !== type && ctor !== null) base += ` ${ctor}`;
  if (tag !== '' && ctor !== tag) base += ` [${tag}]`;
  return base;
}

function formatRaw(ctx, v, recurseTimes) {
  let protoProps = ctx.showHidden && recurseTimes <= ctx.depth ? [] : undefined;
  const ctor = constructorName(v, ctx, recurseTimes, protoProps);
  if (protoProps !== undefined && protoProps.length === 0) protoProps = undefined;
  // toStringTag は、自分の（showHidden でなければ数え上げる）名前でないときだけ書く（名前の欄と二重にしない。Node と同じ）
  let tag = v[Symbol.toStringTag];
  if (typeof tag !== 'string'
    || (tag !== '' && (ctx.showHidden ? Object.prototype.hasOwnProperty : Object.prototype.propertyIsEnumerable).call(v, Symbol.toStringTag))) tag = '';
  // null プロトタイプの物は、自分の toStringTag（データの欄の文字列）を Object の代わりに書く（本物の V8 の constructor の名前と同じ）
  const ownTag = ctor === null && tag === '' ? Object.getOwnPropertyDescriptor(v, Symbol.toStringTag)?.value : undefined;
  const fallback = typeof ownTag === 'string' && ownTag !== '' ? ownTag : 'Object';
  let keys = ownKeys(ctx, v);
  const empty = () => keys.length === 0 && protoProps === undefined;
  let base = '';
  let braces;
  let formatter = formatObjectEntries;

  if (Array.isArray(v)) {
    const prefix = ctor !== 'Array' || tag !== '' ? getPrefix(ctor, tag, 'Array', `(${v.length})`) : '';
    braces = [`${prefix}[`, ']'];
    keys = keys.filter(k => !isIndex(k, v.length));
    if (v.length === 0 && empty()) return `${braces[0]}]`;
    formatter = formatArray;
  } else if (typedArrayTag(v) !== undefined) {
    // 型付き配列（Node の formatTypedArray）：Uint8Array(3) [ 1, 2, 44 ]。数でない欄（sub.x など）は後ろに書く
    const size = TYPED_LENGTH(v);
    braces = [`${getPrefix(ctor, tag, ctor === null ? typedArrayTag(v) : '', `(${size})`)}[`, ']'];
    keys = keys.filter(k => !isIndex(k, size));
    if (size === 0 && empty()) return `${braces[0]}]`;
    formatter = formatTypedArray;
  } else if (isArrayBuffer(v)) {
    // ArrayBuffer（Node の formatArrayBuffer）：ArrayBuffer { [Uint8Contents]: <00 ff>, [byteLength]: 2 }
    braces = [`${getPrefix(ctor, tag, 'ArrayBuffer')}{`, '}'];
    formatter = formatArrayBuffer;
  } else if (isDataView(v)) {
    braces = [`${getPrefix(ctor, tag, 'DataView')}{`, '}'];
    formatter = formatDataView;
  } else if (isInstance(v, TextEncoder)) {
    // Node の TextEncoder の書き方（[util.inspect.custom]）は、constructor の名前を付けない { encoding: 'utf-8' }
    return formatValue(ctx, { encoding: v.encoding }, recurseTimes);
  } else if (isInstance(v, TextDecoder)) {
    // Node の TextDecoder の書き方：「constructor の名前 { encoding, fatal, ignoreBOM }」（中は既定の深さで書き直す）
    const name = constructorName(v) ?? 'TextDecoder';
    return `${name} ${inspect({ encoding: v.encoding, fatal: v.fatal, ignoreBOM: v.ignoreBOM })}`;
  } else if (isInstance(v, URL)) {
    // Node の URL の書き方（[util.inspect.custom]）：「constructor の名前 { href, origin, …, searchParams, hash }」（P7-007）
    const o = {};
    for (const k of URL_KEYS) o[k] = v[k];
    return `${constructorName(v) ?? 'URL'} ${formatValue(ctx, o, recurseTimes)}`;
  } else if (isInstance(v, URLSearchParams)) {
    // URLSearchParams { 'a' => '1' }（Map と同じ「鍵 => 値」。大きさは書かない）
    braces = [`${getPrefix(ctor, tag, 'URLSearchParams')}{`, '}'];
    if (v.size === 0 && empty()) return `${braces[0]}}`;
    formatter = formatMap;
  } else if (isInstance(v, AbortController)) {
    return `${constructorName(v) ?? 'AbortController'} ${formatValue(ctx, { signal: v.signal }, recurseTimes)}`;
  } else if (isInstance(v, AbortSignal)) {
    return `${constructorName(v) ?? 'AbortSignal'} ${formatValue(ctx, { aborted: v.aborted }, recurseTimes)}`;
  } else if (v instanceof Map || v instanceof Set) {
    const isMap = v instanceof Map;
    braces = [`${getPrefix(ctor, tag, isMap ? 'Map' : 'Set', `(${v.size})`)}{`, '}'];
    if (v.size === 0 && empty()) return `${braces[0]}}`;
    formatter = isMap ? formatMap : formatSet;
  } else if (typeof v === 'function') {
    base = functionBase(ctx, v, ctor, tag);
    if (empty()) return base;
    braces = ['{', '}'];
  } else if (v instanceof Error) {
    base = formatError(v);
    if (empty()) return base;
    braces = ['{', '}'];
  } else if (v instanceof RegExp) {
    base = RegExp.prototype.toString.call(v);
    if (empty()) return base;
    braces = ['{', '}'];
  } else if (v instanceof Date) {
    base = Number.isNaN(v.getTime()) ? 'Invalid Date' : v.toISOString();
    if (empty()) return base;
    braces = ['{', '}'];
  } else if (v instanceof Number || v instanceof String || v instanceof Boolean) {
    const type = v instanceof Number ? 'Number' : v instanceof String ? 'String' : 'Boolean';
    base = `[${type}: ${formatPrimitive(v.valueOf())}]`;
    if (v instanceof String) keys = keys.filter(k => !isIndex(k, v.length));
    if (empty()) return base;
    braces = ['{', '}'];
  } else if (ctx.promiseInfo(v) !== null) {
    // Promise は中身がなくても { } の中に状態を書く（Node の formatPromise）
    braces = [`${getPrefix(ctor, tag, 'Promise')}{`, '}'];
    formatter = formatPromise;
  } else if (ctor === 'Object' && isArguments(v)) {
    braces = ['[Arguments] {', '}'];
    if (empty()) return `${braces[0]}}`;
  } else {
    const prefix = ctor === 'Object' && tag === '' ? '' : getPrefix(ctor, tag, fallback);
    braces = [`${prefix}{`, '}'];
    if (empty()) return `${braces[0]}}`;
  }

  if (recurseTimes > ctx.depth) {
    const name = getPrefix(ctor, tag, fallback).slice(0, -1);
    return ctor !== null ? `[${name}]` : name;
  }
  const isArrayLike = formatter === formatArray || formatter === formatTypedArray;
  recurseTimes += 1;
  ctx.seen.push(v);
  ctx.currentDepth = recurseTimes;
  let output = formatter === formatObjectEntries ? formatObjectEntries(ctx, v, recurseTimes, keys) : formatter(ctx, v, recurseTimes);
  if (formatter !== formatObjectEntries) {
    for (const k of keys) output.push(formatProperty(ctx, v, recurseTimes, k, false));
  }
  if (protoProps !== undefined) output.push(...protoProps);
  ctx.seen.pop();

  const index = ctx.circular.get(v);
  if (index !== undefined) {
    const ref = `<ref *${index}>`;
    if (base === '') braces[0] = `${ref} ${braces[0]}`;
    else base = `${ref} ${base}`;
  }
  output = reduceToSingleString(ctx, output, base, braces, isArrayLike, recurseTimes, v);
  return output;
}

const isIndex = (k, len) => typeof k === 'string' && /^(0|[1-9]\d*)$/.test(k) && Number(k) < len && Number(k) < 2 ** 32 - 1;

/** 例外は stack（なければ「名前: 文面」）。呼び出しの場所（at の行）がなければ [ ] で囲む */
function formatError(e) {
  const s = typeof e.stack === 'string' && e.stack !== '' ? e.stack : Error.prototype.toString.call(e);
  return /\n\s+at /.test(s) ? s : `[${s}]`;
}

/** Promise の中身：<pending>・値・<rejected> 理由（Node の formatPromise） */
function formatPromise(ctx, v, recurseTimes) {
  const { state, value } = ctx.promiseInfo(v);
  if (state === 'pending') return ['<pending>'];
  ctx.indentationLvl += 2;
  const str = formatValue(ctx, value, recurseTimes);
  ctx.indentationLvl -= 2;
  return [state === 'rejected' ? `<rejected> ${str}` : str];
}

function formatObjectEntries(ctx, v, recurseTimes, keys) {
  return keys.map(k => formatProperty(ctx, v, recurseTimes, k, false));
}

function formatArray(ctx, v, recurseTimes) {
  const out = [];
  const len = v.length;
  let holes = 0;
  let shown = 0;
  let i = 0;
  const flushHoles = () => {
    if (holes > 0) { out.push(`<${holes} empty item${holes > 1 ? 's' : ''}>`); shown++; holes = 0; }
  };
  const max = ctx.maxArrayLength;
  for (; i < len && shown < max; i++) {
    if (!Object.prototype.hasOwnProperty.call(v, i)) { holes++; continue; }
    flushHoles();
    if (shown >= max) break;
    out.push(formatProperty(ctx, v, recurseTimes, i, true));
    shown++;
  }
  if (holes > 0 && shown < max) flushHoles();
  const remaining = len - i + holes;
  if (remaining > 0) out.push(remainingText(remaining));
  return out;
}

/** 型付き配列の種類の名前（Uint8Array など。型付き配列でなければ undefined。ゲッターは組み込みのもの） */
const TYPED_TAG = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
const typedArrayTag = (v) => TYPED_TAG.call(v);
const TYPED_LENGTH = (v) => Reflect.apply(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'length').get, v, []);
const AB_BYTE_LENGTH = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const DV_BYTE_LENGTH = Object.getOwnPropertyDescriptor(DataView.prototype, 'byteLength').get;
const hasGetter = (getter, v) => { try { getter.call(v); return true; } catch { return false; } };
const isArrayBuffer = (v) => hasGetter(AB_BYTE_LENGTH, v);
const isDataView = (v) => hasGetter(DV_BYTE_LENGTH, v);

/** 型付き配列の要素（maxArrayLength まで。数は formatPrimitive。残りは「... n more items」） */
function formatTypedArray(ctx, v) {
  const len = TYPED_LENGTH(v);
  const max = Math.min(Math.max(0, ctx.maxArrayLength), len);
  const out = [];
  for (let i = 0; i < max; i++) out.push(formatPrimitive(v[i]));
  if (len > max) out.push(remainingText(len - max));
  return out;
}

/** ArrayBuffer の中身（16 進の 2 桁ずつ。maxArrayLength バイトまで）と [byteLength] */
function formatArrayBuffer(ctx, v) {
  const bytes = new Uint8Array(v);
  const shown = Math.min(Math.max(0, ctx.maxArrayLength), bytes.length);
  let str = Array.from(bytes.subarray(0, shown), b => b.toString(16).padStart(2, '0')).join(' ');
  const remaining = bytes.length - shown;
  if (remaining > 0) str += ` ... ${remaining} more byte${remaining > 1 ? 's' : ''}`;
  return [`[Uint8Contents]: <${str}>`, `[byteLength]: ${formatPrimitive(AB_BYTE_LENGTH.call(v))}`];
}

/** DataView の [byteLength]・[byteOffset]・[buffer] */
function formatDataView(ctx, v, recurseTimes) {
  ctx.indentationLvl += 2;
  const buffer = formatValue(ctx, v.buffer, recurseTimes);
  ctx.indentationLvl -= 2;
  return [`[byteLength]: ${formatPrimitive(v.byteLength)}`, `[byteOffset]: ${formatPrimitive(v.byteOffset)}`, `[buffer]: ${buffer}`];
}

const remainingText = (n) => `... ${n} more item${n > 1 ? 's' : ''}`;

/** Map・Set の中身（配列と同じく maxArrayLength まで。残りは「... n more items」） */
/** Node が URL を書くときの欄の順 */
const URL_KEYS = ['href', 'origin', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'searchParams', 'hash'];

function formatMap(ctx, v, recurseTimes) {
  return formatEntries(ctx, v, ([k, val]) => `${formatValue(ctx, k, recurseTimes)} => ${formatValue(ctx, val, recurseTimes)}`);
}

function formatSet(ctx, v, recurseTimes) {
  return formatEntries(ctx, v, (val) => formatValue(ctx, val, recurseTimes));
}

function formatEntries(ctx, v, one) {
  const max = Math.min(Math.max(0, ctx.maxArrayLength), v.size);
  const out = [];
  ctx.indentationLvl += 2;
  for (const e of v) {
    if (out.length >= max) break;
    out.push(one(e));
  }
  if (v.size > max) out.push(remainingText(v.size - max));
  ctx.indentationLvl -= 2;
  return out;
}

function formatProperty(ctx, obj, recurseTimes, key, arrayItem) {
  const desc = Object.getOwnPropertyDescriptor(obj, key) ?? { value: obj[key], enumerable: true };
  let str;
  if (desc.value !== undefined) {
    ctx.indentationLvl += 2;
    str = formatValue(ctx, desc.value, recurseTimes);
    ctx.indentationLvl -= 2;
  } else if (desc.get !== undefined) {
    str = desc.set !== undefined ? '[Getter/Setter]' : '[Getter]';
  } else if (desc.set !== undefined) {
    str = '[Setter]';
  } else {
    str = 'undefined';
  }
  if (arrayItem) return str;
  let name;
  if (typeof key === 'symbol') name = `[${key.toString()}]`;
  else if (key === '__proto__') name = "['__proto__']";
  else if (desc.enumerable === false) name = `[${key}]`;
  else if (IDENT.test(key)) name = key;
  else name = quote(key);
  return `${name}: ${str}`;
}

/**
 * 長い配列の要素を、列にそろえて並べる（Node の groupArrayElements）。
 * 幅は端末の幅（全角は 2）。showHidden の [length] なども要素と同じに並べる。「... n more items」は外して最後に足す
 */
function groupArrayElements(ctx, output, value) {
  let totalLength = 0;
  let maxLength = 0;
  let outputLength = output.length;
  if (ctx.maxArrayLength < output.length) outputLength--;
  const separatorSpace = 2;
  const dataLen = new Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const len = stringWidth(output[i]);
    dataLen[i] = len;
    totalLength += len + separatorSpace;
    if (maxLength < len) maxLength = len;
  }
  const actualMax = maxLength + separatorSpace;
  if (actualMax * 3 + ctx.indentationLvl < ctx.breakLength && (totalLength / actualMax > 5 || maxLength <= 6)) {
    const averageBias = Math.sqrt(actualMax - totalLength / output.length);
    const biasedMax = Math.max(actualMax - 3 - averageBias, 1);
    const columns = Math.min(
      Math.round(Math.sqrt(2.5 * biasedMax * outputLength) / biasedMax),
      Math.floor((ctx.breakLength - ctx.indentationLvl) / actualMax),
      3 * 4,
      15,
    );
    if (columns <= 1) return output;
    const tmp = [];
    const maxLineLength = [];
    for (let i = 0; i < columns; i++) {
      let lineLength = 0;
      for (let j = i; j < output.length; j += columns) if (dataLen[j] > lineLength) lineLength = dataLen[j];
      maxLineLength.push(lineLength + separatorSpace);
    }
    let padStart = true;
    for (let i = 0; i < output.length; i++) {
      if (typeof value[i] !== 'number' && typeof value[i] !== 'bigint') { padStart = false; break; }
    }
    for (let i = 0; i < outputLength; i += columns) {
      const max = Math.min(i + columns, outputLength);
      let str = '';
      let j = i;
      for (; j < max - 1; j++) {
        const padding = maxLineLength[j - i] + output[j].length - dataLen[j];
        const cell = `${output[j]}, `;
        str += padStart ? cell.padStart(padding, ' ') : cell.padEnd(padding, ' ');
      }
      str += padStart ? output[j].padStart(maxLineLength[j - i] + output[j].length - dataLen[j] - separatorSpace, ' ') : output[j];
      tmp.push(str);
    }
    if (ctx.maxArrayLength < output.length) tmp.push(output[outputLength]);
    output = tmp;
  }
  return output;
}

/** %o（showProxy）の Proxy：Proxy [ もと, ハンドラー ]（Node の formatProxy と同じ。P7-009） */
function formatProxy(ctx, details, recurseTimes) {
  if (recurseTimes > ctx.depth) return 'Proxy [Array]';
  recurseTimes += 1;
  ctx.indentationLvl += 2;
  const res = [formatValue(ctx, details.target, recurseTimes), formatValue(ctx, details.handler, recurseTimes)];
  ctx.indentationLvl -= 2;
  return reduceToSingleString(ctx, res, '', ['Proxy [', ']'], true, recurseTimes);
}

function reduceToSingleString(ctx, output, base, braces, isArrayLike, recurseTimes, value) {
  const entries = output.length;
  if (isArrayLike && entries > 6) output = groupArrayElements(ctx, output, value);
  if (ctx.currentDepth - recurseTimes < 3 && entries === output.length) {
    const start = output.length + ctx.indentationLvl + braces[0].length + base.length + 10;
    if (isBelowBreakLength(output, start, base, ctx.breakLength)) {
      const joined = output.join(', ');
      if (!joined.includes('\n')) return `${base ? `${base} ` : ''}${braces[0]} ${joined} ${braces[1]}`;
    }
  }
  const indentation = `\n${' '.repeat(ctx.indentationLvl)}`;
  return `${base ? `${base} ` : ''}${braces[0]}${indentation}  ${output.join(`,${indentation}  `)}${indentation}${braces[1]}`;
}

function isBelowBreakLength(output, start, base, breakLength) {
  let totalLength = output.length + start;
  if (totalLength + output.length > breakLength) return false;
  for (const s of output) {
    totalLength += s.length;
    if (totalLength > breakLength) return false;
  }
  return base === '' || !base.includes('\n');
}

/** 組み込みのコンストラクター（Node の builtInObjects：グローバルの、大文字で始まる名前） */
const BUILT_IN_OBJECTS = new Set(Object.getOwnPropertyNames(globalThis).filter(n => /^[A-Z][a-zA-Z0-9]+$/.test(n)));

/**
 * %s で、物を inspect で書くか（Node の hasBuiltInToString）。Symbol.toPrimitive・自分の toString を持つ物、
 * toString を持つプロトタイプの constructor が組み込みでない物（利用者のクラスの toString）は false（String(o) で書く）
 */
function hasBuiltInToString(v) {
  // Proxy は罠を呼ばずに、もとで決める。取り消した Proxy は inspect で書く（Node と同じ。P7-009）
  const proxy = proxyInfo(v);
  if (proxy !== null) {
    if (proxy.revoked) return true;
    v = proxy.target;
  }
  if (typeof v[Symbol.toPrimitive] === 'function') return false;
  if (typeof v.toString !== 'function') return true;
  if (Object.prototype.hasOwnProperty.call(v, 'toString')) return false;
  let p = v;
  do { p = Object.getPrototypeOf(p); } while (!Object.prototype.hasOwnProperty.call(p, 'toString'));
  const d = Object.getOwnPropertyDescriptor(p, 'constructor');
  return d !== undefined && typeof d.value === 'function' && BUILT_IN_OBJECTS.has(d.value.name);
}

/**
 * util.format と同じ（console.log の引数の並べ方）。文字列の最初の引数の %s・%d・%i・%f・%j・%o・%O・%c・%% を置き換える
 * @param {any[]} args
 * @param {object} [opts] inspect に渡す
 */
export function format(args, opts = {}) {
  const first = args[0];
  let a = 0;
  let str = '';
  let join = '';
  if (typeof first === 'string') {
    join = ' ';
    if (args.length === 1) return first;
    a = 1;
    let last = 0;
    for (let i = 0; i < first.length - 1; i++) {
      if (first[i] !== '%') continue;
      const c = first[++i];
      if (c === '%') { str += first.slice(last, i); last = i + 1; continue; }
      if (a >= args.length || !'sdifjoOc'.includes(c)) continue;
      const arg = args[a];
      let rep;
      switch (c) {
        case 's':
          rep = typeof arg === 'string' ? arg
            : typeof arg === 'bigint' ? `${arg}n`
              : typeof arg === 'number' ? formatPrimitive(arg)
                : typeof arg === 'function' ? stringOf(arg)   // 本物（Node）は String(f)：関数のソース（P5-008）
                  : arg === null || typeof arg !== 'object' ? String(arg)
                    : hasBuiltInToString(arg) ? inspect(arg, { ...opts, depth: 0 })
                      : stringOf(arg);   // 自分の toString・Symbol.toPrimitive を持つ物は String(o)（P5-013）
          break;
        case 'd': rep = typeof arg === 'bigint' ? `${arg}n` : typeof arg === 'symbol' || (typeof arg === 'object' && arg !== null) ? 'NaN' : formatPrimitive(Number(arg)); break;
        case 'i': rep = typeof arg === 'bigint' ? `${arg}n` : typeof arg === 'symbol' ? 'NaN' : formatPrimitive(parseInt(arg)); break;
        case 'f': rep = typeof arg === 'symbol' ? 'NaN' : formatPrimitive(parseFloat(arg)); break;
        case 'j': try { rep = JSON.stringify(arg); } catch { rep = '[Circular]'; } break;
        case 'o': rep = inspect(arg, { ...opts, showHidden: true, showProxy: true, depth: 4 }); break;
        case 'O': rep = inspect(arg, opts); break;
        default: rep = '';   // %c
      }
      str += first.slice(last, i - 1) + rep;
      last = i + 1;
      a++;
    }
    str += first.slice(last);
  }
  for (; a < args.length; a++) {
    const v = args[a];
    str += join + (typeof v === 'string' ? v : inspect(v, opts));
    join = ' ';
  }
  return str;
}

/** 全角（端末で 2 文字分）の文字か（Node の isFullWidthCodePoint） */
const isFullWidth = (c) => c >= 0x1100 && (c <= 0x115f || c === 0x2329 || c === 0x232a
  || (c >= 0x2e80 && c <= 0x3247 && c !== 0x303f) || (c >= 0x3250 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0xa4c6)
  || (c >= 0xa960 && c <= 0xa97c) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff)
  || (c >= 0xfe10 && c <= 0xfe19) || (c >= 0xfe30 && c <= 0xfe6b) || (c >= 0xff01 && c <= 0xff60)
  || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1b000 && c <= 0x1b001) || (c >= 0x1f200 && c <= 0x1f251)
  || (c >= 0x1f300 && c <= 0x1f64f) || (c >= 0x20000 && c <= 0x3fffd));

/** 幅のない文字か（Node の isZeroWidthCodePoint） */
const isZeroWidth = (c) => c <= 0x1f || (c >= 0x7f && c <= 0x9f) || (c >= 0x300 && c <= 0x36f) || (c >= 0x200b && c <= 0x200f)
  || (c >= 0x20d0 && c <= 0x20ff) || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xfe20 && c <= 0xfe2f) || (c >= 0xe0100 && c <= 0xe01ef);

/** 端末で並べたときの文字列の幅（Node の getStringWidth。全角は 2） */
export function stringWidth(s) {
  let width = 0;
  for (const ch of s.normalize('NFC')) {
    const c = ch.codePointAt(0);
    if (isFullWidth(c)) width += 2;
    else if (!isZeroWidth(c)) width++;
  }
  return width;
}

/** 表を罫線で書く（Node の internal/cli_table。左にそろえる） */
function renderTable(head, columns) {
  const widths = head.map(stringWidth);
  const longest = Math.max(...columns.map(c => c.length));
  const rows = [];
  for (let i = 0; i < head.length; i++) {
    for (let j = 0; j < longest; j++) {
      rows[j] ??= [];
      const cell = rows[j][i] = Object.prototype.hasOwnProperty.call(columns[i], j) ? columns[i][j] : '';
      widths[i] = Math.max(widths[i], stringWidth(cell));
    }
  }
  const row = (r) => `│ ${r.map((cell, i) => cell + ' '.repeat(widths[i] - stringWidth(cell))).join(' │ ')} │`;
  const divider = widths.map(w => '─'.repeat(w + 2));
  return [`┌${divider.join('┬')}┐`, row(head), `├${divider.join('┼')}┤`, ...rows.map(row), `└${divider.join('┴')}┘`].join('\n');
}

/**
 * console.table の書き方（Node の Console の table）。表にできない値（プリミティブ）なら null（呼ぶ側が console.log と同じに書く）
 * @param {any} data
 * @param {string[]|undefined} properties 列にする名前（省けば、すべての行の名前）
 * @param {object} [opts] inspect に渡す
 */
export function formatTable(data, properties, opts = {}) {
  if (data === null || (typeof data !== 'object' && typeof data !== 'function')) return null;
  const cell = (v) => inspect(v, {
    ...opts, maxArrayLength: 3, breakLength: Infinity,
    depth: v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 2 ? -1 : 0,
  });
  const indexes = (n) => Array.from({ length: n }, (_, i) => cell(i));
  if (data instanceof Map) {
    const keys = [];
    const values = [];
    for (const [k, v] of data) { keys.push(cell(k)); values.push(cell(v)); }
    return renderTable(['(iteration index)', 'Key', 'Values'], [indexes(keys.length), keys, values]);
  }
  if (data instanceof Set) {
    const values = [...data].map(cell);
    return renderTable(['(iteration index)', 'Values'], [indexes(values.length), values]);
  }
  const map = Object.create(null);
  let hasPrimitives = false;
  const primitives = [];
  const rowNames = Object.keys(data);
  rowNames.forEach((name, i) => {
    const item = data[name];
    const primitive = item === null || (typeof item !== 'function' && typeof item !== 'object');
    if (properties === undefined && primitive) {
      hasPrimitives = true;
      primitives[i] = cell(item);
      return;
    }
    for (const key of properties ?? Object.keys(item)) {
      map[key] ??= [];
      map[key][i] = (primitive && properties) || !Object.prototype.hasOwnProperty.call(item, key) ? '' : cell(item[key]);
    }
  });
  const head = ['(index)', ...Object.keys(map)];
  const columns = [rowNames, ...Object.values(map)];
  if (hasPrimitives) { head.push('Values'); columns.push(primitives); }
  return renderTable(head, columns);
}
