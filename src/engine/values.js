/**
 * values.js — 画面への出し口：トレースの値を見分ける（ADR-106）
 *
 * 新しいエンジンの値はホストの JS の値そのもの（ADR-102 の決定 2）で、利用者の関数か・クラスか・ジェネレーターの流れの番号などは、
 * エンジンの中の表（WeakMap）にしかない。画面（JSVisualizer の言語プロファイルの valueModel）は、ここの関数だけを通して値を見分け、
 * エンジンの中に手を入れない。バンドルの入口（debugger.js）から出す。
 *
 * 約束：
 * - 渡すのはトレースの値（変数の写し。debugger.js の snapshotClone が作ったもの）。写していない値（評価器の生きた値）も同じに答える
 * - **利用者のコードを動かさない**：ゲッター・プロキシ・利用者が差し替えたメソッドを呼ばない。名前は f.name を読まず、持ち主の欄（データの欄）
 *   から読む（static get name() を動かさない）。Map・Set の中身は、読み込んだときに取っておいた組み込みのメソッドで読む
 * - 写しの中の印（Promise の { __type__: 'Promise', state, value }・ゲッターの { __type__: 'Accessor', get, set }）は、
 *   形ではなく「写しが作った物の一覧」で見分ける（利用者が同じ形のオブジェクトを作っても印と取り違えない）
 */
import { TDZ } from './environment.js';
import { proxyInfo, protoNoTrap, inChainNoTrap } from './proxy.js';
import { functionShape } from './interpreter.js';
import { promiseInfo, promiseFlowId } from './async.js';
import { generatorFlowId, isGeneratorObject } from './generators.js';
import { asyncGeneratorFlowId, isAsyncGeneratorObject } from './async-generators.js';

/** 写し（snapshotClone）が作った印 → 種類（'promise'・'accessor'） */
const MARKERS = new WeakMap();
/** Promise の印 → 元の Promise を決める async 関数の流れの番号（印の形は変えない。ADR-106 の決定 9） */
const MARKER_FLOWS = new WeakMap();

/**
 * 写しの印を一覧に入れる（debugger.js の snapshotClone が使う）
 * @param {object} marker
 * @param {'promise'|'accessor'} kind
 * @param {any} [original] Promise の印のときは元の Promise（それを決める async 関数の流れを覚える）
 */
export function markSnapshot(marker, kind, original) {
  MARKERS.set(marker, kind);
  if (kind === 'promise') {
    const flow = promiseFlowId(original);
    if (flow !== null) MARKER_FLOWS.set(marker, flow);
  }
  return marker;
}

const { apply } = Reflect;
const getOwn = Object.getOwnPropertyDescriptor;
const mapForEach = Map.prototype.forEach, mapHas = Map.prototype.has;
const setForEach = Set.prototype.forEach, setHas = Set.prototype.has;
const dateGetTime = Date.prototype.getTime;
const regexpSource = getOwn(RegExp.prototype, 'source').get;
/** 正規表現のフラグ（flags のゲッターは this.global などを読むので、利用者の差し替えを避けて 1 つずつの組み込みのゲッターで読む） */
const REGEXP_FLAGS = [['hasIndices', 'd'], ['global', 'g'], ['ignoreCase', 'i'], ['multiline', 'm'], ['dotAll', 's'],
  ['unicode', 'u'], ['unicodeSets', 'v'], ['sticky', 'y']]
  .map(([k, c]) => [getOwn(RegExp.prototype, k)?.get, c]).filter(([g]) => g !== undefined);
const regexpFlags = (re) => REGEXP_FLAGS.map(([g, c]) => (apply(g, re, []) ? c : '')).join('');
const isPrototypeOf = Object.prototype.isPrototypeOf;

/** 組み込みのメソッドを val に当てて呼べるか（中身を本当に持っているか。偽物・toStringTag の書き換えに惑わされない） */
function hasSlot(method, val, ...args) {
  try {
    apply(method, val, args);
    return true;
  } catch {
    return false;
  }
}

/**
 * 関数の名前：持ち主の name の欄（データの欄の文字列だけ。ゲッターは呼ばない）。欄がゲッターなどで読めなければ、
 * 利用者の関数は評価器が作ったときに付けた名前（static get name() を持つクラスも、本物の console.log と同じく [class P]）
 */
function ownName(f) {
  const d = f == null ? undefined : getOwn(f, 'name');
  if (d !== undefined && typeof d.value === 'string') return d.value;
  return d !== undefined && !('value' in d) && typeof f === 'function' ? functionShape(f)?.name ?? '' : '';
}

/**
 * インスタンスのクラス（constructor）の名前（inspect と同じく、プロトタイプの鎖で constructor の欄を探し、
 * obj がその constructor のインスタンスであるものだけ）。null プロトタイプなどで見つからなければ null。
 * instanceof は使わない（利用者の static [Symbol.hasInstance] を動かさない）
 */
function className(obj) {
  for (let p = obj; p !== null; p = protoNoTrap(p)) {   // 鎖の Proxy の罠を呼ばない（P7-009）
    const c = getOwn(p, 'constructor')?.value;
    if (typeof c !== 'function') continue;
    const name = ownName(c);
    const proto = getOwn(c, 'prototype')?.value;
    if (name !== '' && proto != null && inChainNoTrap(proto, obj)) return name;
  }
  return null;
}

/**
 * トレースの値を見分ける。画面の valueModel（kind・label・entries）はこれだけを見る。
 *
 * | type | 値 | ほかの欄 |
 * |---|---|---|
 * | 'tdz' | まだ初期化していない let・const・class | |
 * | 'undefined'・'null'・'boolean'・'number'・'string'・'bigint'・'symbol' | プリミティブ | |
 * | 'function' | 関数 | name・user（利用者の関数か）・form（'function'・'arrow'・'method'・組み込みは 'native'）・generator・async |
 * | 'class' | 利用者のクラス | name・extends（継いだクラスの名前。なければ null） |
 * | 'generator' | ジェネレーター・async ジェネレーターの物 | async・flow（実行の流れの番号。記録しないときは null） |
 * | 'promise' | Promise（写しの印も） | state（'pending'・'fulfilled'・'rejected'）・value・flow（async 関数・async ジェネレーターの next・return・throw が返した Promise なら、それを決める流れの番号。ほかは null） |
 * | 'accessor' | 写しの中のゲッター・セッターの印 | get・set（真偽） |
 * | 'array' | 配列 | length |
 * | 'map' | Map | className・entries（[鍵, 値] の並び） |
 * | 'set' | Set | className・values |
 * | 'date' | Date | className・time（getTime() の値） |
 * | 'regexp' | 正規表現 | className・text（/a+/g の形） |
 * | 'error' | 例外の物（Error を継ぐ） | className・message（データの欄の文字列。なければ ''） |
 * | 'object' | それ以外のオブジェクト（インスタンス・ふつうのオブジェクト） | className（Object・P など。null プロトタイプは null） |
 *
 * @param {any} v
 * @returns {object}
 */
export function describeValue(v) {
  if (v === TDZ) return { type: 'tdz' };
  if (v === null) return { type: 'null' };
  // Proxy は罠を呼ばずに、もと（target）の種類。取り消した Proxy は中身のないオブジェクト（P7-009）
  const proxy = proxyInfo(v);
  if (proxy !== null) return proxy.revoked ? { type: 'object', className: null } : describeValue(proxy.target);
  if (typeof v !== 'object' && typeof v !== 'function') return { type: typeof v };
  if (typeof v === 'function') {
    const shape = functionShape(v);
    const name = ownName(v);
    if (shape?.form === 'class') {
      return { type: 'class', name, extends: shape.derived ? ownName(Object.getPrototypeOf(v)) || null : null };
    }
    if (shape) return { type: 'function', name, user: true, form: shape.form, generator: shape.generator, async: shape.async };
    return { type: 'function', name, user: false, form: 'native', generator: false, async: false };
  }
  const marker = MARKERS.get(v);
  if (marker === 'promise') return { type: 'promise', state: v.state, value: v.value, flow: MARKER_FLOWS.get(v) ?? null };
  if (marker === 'accessor') return { type: 'accessor', get: v.get, set: v.set };
  const promise = promiseInfo(v);
  if (promise !== null) return { type: 'promise', state: promise.state, value: promise.value, flow: promiseFlowId(v) };
  if (isGeneratorObject(v)) return { type: 'generator', async: false, flow: generatorFlowId(v) };
  if (isAsyncGeneratorObject(v)) return { type: 'generator', async: true, flow: asyncGeneratorFlowId(v) };
  if (Array.isArray(v)) return { type: 'array', length: v.length };
  if (hasSlot(mapHas, v, undefined)) {
    const entries = [];
    apply(mapForEach, v, [(val, key) => { entries.push([key, val]); }]);
    return { type: 'map', className: className(v), entries };
  }
  if (hasSlot(setHas, v, undefined)) {
    const values = [];
    apply(setForEach, v, [(val) => { values.push(val); }]);
    return { type: 'set', className: className(v), values };
  }
  if (hasSlot(dateGetTime, v)) return { type: 'date', className: className(v), time: apply(dateGetTime, v, []) };
  if (hasSlot(regexpSource, v) && v !== RegExp.prototype) {
    return { type: 'regexp', className: className(v), text: `/${apply(regexpSource, v, [])}/${regexpFlags(v)}` };
  }
  if (inChainNoTrap(Error.prototype, v)) {
    const m = getOwn(v, 'message');
    return { type: 'error', className: className(v), message: m !== undefined && typeof m.value === 'string' ? m.value : '' };
  }
  return { type: 'object', className: className(v) };
}

/**
 * 値がジェネレーター・async ジェネレーターなら、その実行の流れの番号（TraceEvent の flows の id）。ほかは null。
 * 画面の言語プロファイルの valueModel.flowOf（メモリのビューの止まっている流れの箱。PyVisualizer と同じ形）
 */
export function flowOf(v) {
  return generatorFlowId(v) ?? asyncGeneratorFlowId(v);
}
