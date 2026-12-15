/**
 * structured-clone.js — structuredClone を自前で動かす（ADR-107 の B1。P7-004）
 *
 * ホストの structuredClone は使わない：利用者の Promise・ジェネレーターは評価器が作ったふつうの物なので、ホストは写してしまう
 * （本物は DataCloneError）。写せない物の文面もブラウザごとに違う。本物（V8 の ValueSerializer）と同じ順・同じ文面で写す。
 * - 写す物：プリミティブ（Symbol を除く）・配列（穴・配列でないキーも）・ふつうの物（自分の列挙できる文字列のキーを [[Get]] で読む。
 *   プロトタイプは Object.prototype になる。クラスのインスタンスも）・Map・Set（派生クラスも Map・Set になる）・Date・RegExp（lastIndex は 0）・
 *   Boolean・Number・String・BigInt の包み・Error の類（名前が組み込みの 7 つでなければ Error。message・stack・cause だけ）
 * - 同じ物を 2 回指す・循環は、写した物の表で同じ写しを指す
 * - 写せない物（関数・クラス・Symbol・Promise・ジェネレーター・WeakMap・WeakSet・WeakRef など）は、
 *   本物と同じ DOMException の DataCloneError（「〈V8 の書き方〉 could not be cloned.」。code は 25）
 * - 第 2 引数 options は transfer だけを見る。評価器には写して渡せる物（ArrayBuffer など）がないので、空でない transfer は本物と同じ例外
 */
import { runtimeError, attachLoc } from './errors.js';
import { noSideEffectsToString } from './host-errors.js';
import { isPromise } from './async.js';
import { isGeneratorObject } from './generators.js';
import { isAsyncGeneratorObject } from './async-generators.js';

import { proxyInfo } from './proxy.js';

const isObj = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');

/** f.call(v) が投げなければ true（組み込みの内部の欄を持つか。Map・Date などの見分け） */
const brand = (f, v) => { try { f.call(v); return true; } catch { return false; } };

/** 名前で写し先を決める Error の類（V8 の WriteJSError。ほかの名前は Error） */
const ERRORS = { EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };

/** Node の引数の誤り（code 付きの TypeError） */
function nodeTypeError(en, ja, code) {
  const e = runtimeError(TypeError, en, ja, null);
  Object.defineProperty(e, 'code', { value: code, writable: true, enumerable: true, configurable: true });
  return e;
}

/** 本物と同じ DataCloneError（DOMException） */
function dataCloneError(en, ja) {
  return attachLoc(new DOMException(en, 'DataCloneError'), null, ja);
}

function cannotClone(v) {
  const what = typeof v === 'function' ? '関数・クラス' : typeof v === 'symbol' ? 'Symbol' : 'この種類の物';
  return dataCloneError(`${noSideEffectsToString(v)} could not be cloned.`,
    `${what}は structuredClone で写せません（写せるのは、ふつうの物・配列・Map・Set・Date・RegExp・Error・型付き配列・ArrayBuffer と、関数・Symbol でない値です）`);
}

/**
 * structuredClone(value, options)。Date は評価器の Date（timers.js。ホストの Date の Proxy なので、写しもホストの Date で instanceof Date が通る）
 */
export function structuredClone(...args) {
  if (args.length === 0) {
    throw nodeTypeError('The "The value argument must be specified" argument must be specified',
      'structuredClone には、写す値を渡します', 'ERR_MISSING_ARGS');
  }
  const [value, options] = args;
  if (options !== undefined && options !== null) {
    if (!isObj(options)) {
      throw nodeTypeError("Failed to execute 'structuredClone': Options cannot be converted to a dictionary",
        'structuredClone の 2 つ目の引数は、{ transfer: [...] } の形の物にします', 'ERR_INVALID_ARG_TYPE');
    }
    const transfer = options.transfer;
    if (transfer !== undefined) {
      if (!isObj(transfer) || typeof transfer[Symbol.iterator] !== 'function') {
        throw nodeTypeError("Failed to execute 'structuredClone': transfer in Options can not be converted to sequence.",
          'transfer には、配列（反復できる物）を渡します', 'ERR_INVALID_ARG_TYPE');
      }
      for (const t of Array.from(transfer)) {
        if (!isObj(t)) throw nodeTypeError('Value is not an object', 'transfer の配列には、物を入れます', 'ERR_INVALID_ARG_TYPE');
        throw dataCloneError('Found invalid value in transferList.', 'transfer に渡せる物（ArrayBuffer など）は、まだ用意していません');
      }
    }
  }
  return cloneValue(value, new Map());
}

function cloneValue(v, memo) {
  // Proxy は罠を呼ばずに写せない物とする。文面は、もとを書く（取り消した Proxy は null。本物の V8 と同じ。P7-009）
  const proxy = proxyInfo(v);
  if (proxy !== null) {
    throw dataCloneError(`${proxy.revoked ? 'null' : noSideEffectsToString(proxy.target)} could not be cloned.`,
      'Proxy は structuredClone で写せません');
  }
  if (typeof v === 'symbol' || typeof v === 'function') throw cannotClone(v);
  if (!isObj(v)) return v;
  if (memo.has(v)) return memo.get(v);
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    memo.set(v, out);
    for (const k of Object.keys(v)) out[k] = cloneValue(v[k], memo);
    return out;
  }
  if (isPromise(v) || isGeneratorObject(v) || isAsyncGeneratorObject(v)) throw cannotClone(v);
  if (brand(Date.prototype.getTime, v)) return keep(memo, v, new Date(Date.prototype.getTime.call(v)));
  if (v !== RegExp.prototype && brand(SOURCE, v)) return keep(memo, v, new RegExp(v.source, v.flags));
  for (const W of [Boolean, Number, String, BigInt]) {
    if (brand(W.prototype.valueOf, v)) return keep(memo, v, Object(W.prototype.valueOf.call(v)));
  }
  // ArrayBuffer はバイトを写す。型付き配列・DataView は写した ArrayBuffer の上に作る（同じ ArrayBuffer を見る物は、写しでも同じ物を見る。P7-006）
  if (brand(AB_BYTE_LENGTH, v)) return keep(memo, v, ArrayBuffer.prototype.slice.call(v, 0));
  if (ArrayBuffer.isView(v)) {
    const tag = TYPED_TAG.call(v);
    const View = tag === undefined ? DataView : globalThis[tag];
    const get = (k) => Object.getOwnPropertyDescriptor(tag === undefined ? DataView.prototype : TYPED_PROTO, k).get.call(v);
    const buffer = cloneValue(get('buffer'), memo);
    return keep(memo, v, new View(buffer, get('byteOffset'), get(tag === undefined ? 'byteLength' : 'length')));
  }
  if (brand(Map.prototype.has, v)) {
    const out = new Map();
    memo.set(v, out);
    const entries = [...Map.prototype.entries.call(v)];
    for (const [k, x] of entries) out.set(cloneValue(k, memo), cloneValue(x, memo));
    return out;
  }
  if (brand(Set.prototype.has, v)) {
    const out = new Set();
    memo.set(v, out);
    for (const x of [...Set.prototype.values.call(v)]) out.add(cloneValue(x, memo));
    return out;
  }
  if (brand(WeakMap.prototype.has, v) || brand(WeakSet.prototype.has, v) || brand(WeakRef.prototype.deref, v)) throw cannotClone(v);
  if (Object.prototype.toString.call(v) === '[object Error]' && v instanceof Error) return cloneError(v, memo);
  const out = {};
  memo.set(v, out);
  for (const k of Object.keys(v)) out[k] = cloneValue(v[k], memo);
  return out;
}

const keep = (memo, v, out) => { memo.set(v, out); return out; };

/** RegExp.prototype.source の getter（正規表現でない物では投げる。RegExp.prototype 自身は投げないので除く） */
const AB_BYTE_LENGTH = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const TYPED_PROTO = Object.getPrototypeOf(Uint8Array.prototype);
const TYPED_TAG = Object.getOwnPropertyDescriptor(TYPED_PROTO, Symbol.toStringTag).get;

const SOURCE = Object.getOwnPropertyDescriptor(RegExp.prototype, 'source').get;

/** Error の類（名前・自分の message・stack・cause。ほかのプロパティは写さない） */
function cloneError(v, memo) {
  const name = v.name;
  const Ctor = Object.hasOwn(ERRORS, name) ? ERRORS[name] : Error;
  const md = Object.getOwnPropertyDescriptor(v, 'message');
  const out = md && 'value' in md ? new Ctor(String(md.value)) : new Ctor();
  memo.set(v, out);
  const sd = Object.getOwnPropertyDescriptor(v, 'stack');
  if (sd && 'value' in sd && typeof sd.value === 'string') {
    attachLoc(out, null);
    Object.defineProperty(out, 'stack', { value: sd.value, writable: true, configurable: true, enumerable: false });
  }
  if (Object.hasOwn(v, 'cause')) {
    Object.defineProperty(out, 'cause', { value: cloneValue(v.cause, memo), writable: true, configurable: true, enumerable: false });
  }
  return out;
}
