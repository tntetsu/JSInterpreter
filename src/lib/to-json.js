/**
 * to-json.js — トレースの値を、JSON にできる決まった形にする（ADR-107 の B8。PyVisualizer の multilang-plan.md 8 節の決めごと 3・5）
 *
 * 新しいエンジンの値はホストの JS の値そのもの（ADR-102 の決定 2）で、トレースの変数は写し（debugger.js の snapshotClone）。
 * 種類は画面への出し口（values.js の describeValue）だけで見分け、エンジンの中の表に手を入れない。ここで作る形は約束する（変えたら MINOR）。
 *
 * - 利用者のコードを呼ばない：ゲッターは呼ばず {type: 'accessor'} と書く。toString・Symbol.toPrimitive も呼ばない
 * - repr は console.log と同じ書き方（inspect.js）。本物の console.log も利用者のコードを呼ばないので、使い捨ての記録器は要らない（決めごと 5）
 *
 * | type | 値 | ほかの欄 |
 * |---|---|---|
 * | （なし） | null・真偽・文字列・有限の数 | JSON の値そのまま（-0 は下の number） |
 * | 'undefined'・'tdz' | undefined・まだ初期化していない let・const・class | |
 * | 'number' | NaN・Infinity・-Infinity・-0 | value（'NaN'・'Infinity'・'-Infinity'・'-0'） |
 * | 'bigint' | BigInt | value（10 進の文字列） |
 * | 'symbol' | Symbol | description（なければ null） |
 * | 'function' | 関数 | name・user・form・generator・async |
 * | 'class' | 利用者のクラス | name・extends |
 * | 'generator' | ジェネレーター・async ジェネレーターの物 | async・flow |
 * | 'promise' | Promise | state・value・flow |
 * | 'accessor' | ゲッター・セッター | get・set（真偽） |
 * | 'array' | 配列 | items（穴は {type: 'empty'}） |
 * | 'map'・'set' | Map・Set | class・entries（[鍵, 値] の並び）・items |
 * | 'date' | Date | class・time（getTime() の値。不正な日付は null） |
 * | 'regexp' | 正規表現 | class・source（/a+/g の形） |
 * | 'error' | 例外の物 | class・message・attrs |
 * | 'object' | それ以外のオブジェクト | class（null プロトタイプは null）・attrs（自分の数え上げる文字列の名前のプロパティ） |
 * | 'ref' | 2 回目からの同じ物 | id（初めの所に付けた id） |
 */
import { describeValue } from '../engine/values.js';
import { inspect } from '../engine/inspect.js';
import { touchesProxy, proxyInfo } from '../engine/proxy.js';

/** 値の欄の印か（Proxy は instanceof で罠を呼ばないように先に除く。P7-009） */
const isAccessor = (v) => !touchesProxy(v) && v instanceof AccessorSlot;

/** 取り消した Proxy の代わり（中身のない物） */
const REVOKED = Object.freeze(Object.create(null));

/** Proxy は罠を呼ばずに、もと（取り消した Proxy は中身のない物）を書く（投げた Proxy・P7-009） */
const unproxy = (v) => {
  const px = proxyInfo(v);
  return px === null ? v : px.revoked ? REVOKED : px.target;
};

const getOwn = Object.getOwnPropertyDescriptor;
const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');

/** 生きた物（写していない値）のゲッター・セッターの欄（呼ばずに、欄のまま書く） */
class AccessorSlot {
  constructor(d) { this.get = d.get !== undefined; this.set = d.set !== undefined; }
}
const slotOf = (d) => ('value' in d ? d.value : new AccessorSlot(d));

/** 中を書く物（2 か所から指されたら id と ref） */
const CONTAINERS = new Set(['array', 'map', 'set', 'error', 'object', 'promise']);

/** 自分の数え上げる、文字列の名前のプロパティ（ゲッターは呼ばない） */
function ownEntries(v) {
  const out = [];
  for (const k of Object.keys(v)) {
    const d = getOwn(v, k);
    if (d) out.push([k, slotOf(d)]);
  }
  return out;
}

/** 入れ物の子の値（数えるため） */
function children(v, info) {
  switch (info.type) {
    case 'array': return ownEntries(v).filter(([k]) => /^\d+$/.test(k)).map(([, x]) => x);
    case 'map': return info.entries.flat();
    case 'set': return info.values;
    case 'promise': return [info.value];
    default: return ownEntries(v).map(([, x]) => x);
  }
}

const numberJSON = (x) => (Number.isFinite(x) && !Object.is(x, -0) ? x : { type: 'number', value: Object.is(x, -0) ? '-0' : String(x) });

/**
 * 複数の値を、同じ物の番号をそろえて JSON の形にする道具を作る。
 * 2 か所以上から指される（循環を含む）入れ物には、初めの所に id を付け、2 回目からは { type: 'ref', id } にする
 * @param {any[]} roots この道具で書くすべての値（同じ物を数えるため、先に渡す）
 */
export function createEncoder(roots) {
  const seen = new Map();   // 入れ物 → 出会った回数
  const infos = new Map();
  const info = (v) => {
    if (!infos.has(v)) infos.set(v, describeValue(v));
    return infos.get(v);
  };
  const count = (v) => {
    v = unproxy(v);
    if (!isObject(v) || isAccessor(v) || !CONTAINERS.has(info(v).type)) return;
    const n = (seen.get(v) ?? 0) + 1;
    seen.set(v, n);
    if (n === 1) for (const c of children(v, info(v))) count(c);
  };
  for (const r of roots) count(r);
  const ids = new Map();
  const done = new Set();
  const encode = (v) => {
    v = unproxy(v);
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
    if (v === undefined) return { type: 'undefined' };
    if (typeof v === 'number') return numberJSON(v);
    if (typeof v === 'bigint') return { type: 'bigint', value: String(v) };
    if (typeof v === 'symbol') return describeValue(v).type === 'tdz' ? { type: 'tdz' } : { type: 'symbol', description: v.description ?? null };
    if (isAccessor(v)) return { type: 'accessor', get: v.get, set: v.set };
    const d = info(v);
    if (!CONTAINERS.has(d.type)) return leaf(d);
    if (done.has(v)) return { type: 'ref', id: ids.get(v) };
    done.add(v);
    const out = { type: d.type };
    if (seen.get(v) > 1) { ids.set(v, ids.size + 1); out.id = ids.get(v); }
    if (d.type === 'promise') {
      out.state = d.state;
      out.value = d.state === 'pending' ? null : encode(d.value);
      out.flow = d.flow;
      return out;
    }
    if (d.type !== 'array') out.class = d.className;
    if (d.type === 'array') {
      out.items = [];
      for (let i = 0; i < d.length; i++) {
        const p = getOwn(v, i);
        out.items.push(p === undefined ? { type: 'empty' } : encode(slotOf(p)));
      }
    } else if (d.type === 'map') {
      out.entries = d.entries.map(([k, x]) => [encode(k), encode(x)]);
    } else if (d.type === 'set') {
      out.items = d.values.map(encode);
    } else {
      if (d.type === 'error') out.message = d.message;
      out.attrs = Object.fromEntries(ownEntries(v).map(([k, x]) => [k, encode(x)]));
    }
    return out;
  };
  return encode;
}

/** 中を書かない値 */
function leaf(d) {
  switch (d.type) {
    case 'date': return { type: 'date', class: d.className, time: Number.isNaN(d.time) ? null : d.time };
    case 'regexp': return { type: 'regexp', class: d.className, source: d.text };
    case 'function': return { type: 'function', name: d.name, user: d.user, form: d.form, generator: d.generator, async: d.async };
    case 'class': return { type: 'class', name: d.name, extends: d.extends };
    case 'generator': return { type: 'generator', async: d.async, flow: d.flow };
    default: return { type: 'accessor', get: d.get, set: d.set };   // 写しの中のゲッター・セッターの印
  }
}

/**
 * トレースの値を、JSON にできる決まった形にする
 * @param {any} value
 */
export const toJSON = (value) => createEncoder([value])(value);

/** inspect に渡す、利用者の関数の種類と名前（describeValue から。f.name のゲッターを呼ばない） */
function fnInfo(f) {
  const d = describeValue(f);
  if (d.type === 'class') return { kind: 'class', name: d.name, extends: d.extends };
  if (d.type === 'function' && d.user) return { kind: 'function', name: d.name, generator: d.generator, async: d.async };
  return null;
}

/** inspect に渡す、Promise（写しの印も）の状態と値 */
function promiseInfo(v) {
  if (STANDINS.has(v)) return STANDINS.get(v);
  const d = describeValue(v);
  return d.type === 'promise' ? { state: d.state, value: d.value } : null;
}

/** 中に写しの印を持ちうる物（写しの copyProperty がゲッターの印を置くのは、オブジェクト・配列の欄。Promise の印は値の所ならどこでも） */
const isPlain = (v) => isObject(v) && typeof v !== 'function' && ['object', 'array'].includes(describeValue(v).type);
const markerKind = (v) => (isObject(v) ? describeValue(v).type : null);
const isPromiseMarker = (v) => markerKind(v) === 'promise' && promiseInfo(v) !== null && !(v instanceof Promise);
const noop = () => {};
/** 写しの Promise の印の代わりに置く物 → 状態と値（inspect は promiseInfo で読み、Promise { 値 } と書く） */
const STANDINS = new WeakMap();

/**
 * 写しの印を、本物と同じに書ける物に戻した物を作る：ゲッター・セッターの印は get・set を持つ欄に（inspect が [Getter] と書く）、
 * Promise の印は Promise のプロトタイプを持つ代わりの物に。印がなければ元の値のまま。オブジェクトと配列だけを作り直す（プロトタイプは同じ）
 */
function forDisplay(value) {
  const walked = new Set();
  const has = (v) => {
    if (isPromiseMarker(v)) return true;
    if (!isPlain(v) || walked.has(v)) return false;
    walked.add(v);
    return Reflect.ownKeys(v).some((k) => {
      const d = getOwn(v, k);
      return 'value' in d && (markerKind(d.value) === 'accessor' || has(d.value));
    });
  };
  if (!has(value)) return value;
  const made = new Map();
  const rebuild = (v) => {
    if (made.has(v)) return made.get(v);
    if (isPromiseMarker(v)) {
      const out = Object.create(Promise.prototype);
      made.set(v, out);
      const info = describeValue(v);
      STANDINS.set(out, { state: info.state, value: rebuild(info.value) });
      return out;
    }
    if (!isPlain(v)) return v;
    const out = Array.isArray(v) ? [] : Object.create(Object.getPrototypeOf(v));
    made.set(v, out);
    for (const k of Reflect.ownKeys(v)) {
      const d = getOwn(v, k);
      if (!('value' in d)) Object.defineProperty(out, k, d);
      else if (markerKind(d.value) === 'accessor') {
        const m = describeValue(d.value);
        Object.defineProperty(out, k, { get: m.get ? noop : undefined, set: m.set ? noop : undefined, enumerable: d.enumerable, configurable: true });
      } else Object.defineProperty(out, k, { ...d, value: rebuild(d.value) });
    }
    return out;
  };
  return rebuild(value);
}

/**
 * console.log と同じ文字列（Node の util.inspect の既定の書き方。文字列は引用符で囲む）。利用者のコードは呼ばない。
 * まだ初期化していない変数は '<uninitialized>'、写しの中のゲッター・セッターの印は '[Getter]'・'[Setter]'・'[Getter/Setter]'
 * @param {any} value トレースの値
 * @returns {string}
 */
export function repr(value) {
  const d = isObject(value) || typeof value === 'symbol' ? describeValue(value) : null;
  if (d?.type === 'tdz') return '<uninitialized>';
  if (d?.type === 'accessor') return d.get && d.set ? '[Getter/Setter]' : d.get ? '[Getter]' : '[Setter]';
  return inspect(forDisplay(value), { fnInfo, promiseInfo });
}

/** 組み込みの種類の名前（クラスの名前の分からない物） */
const KIND_NAMES = { function: 'Function', class: 'Function', promise: 'Promise', array: 'Array' };

/**
 * 値の種類の名前：プリミティブは typeof（null は 'null'）、オブジェクトはクラス（constructor）の名前
 * （配列は 'Array'、関数とクラスは 'Function'、ジェネレーターの物は 'Generator'・'AsyncGenerator'、null プロトタイプは 'Object'）。
 * まだ初期化していない変数と、写しの中のゲッター・セッターの印は null（値ではない）
 * @param {any} value
 * @returns {string|null}
 */
export function typeName(value) {
  if (value === null) return 'null';
  if (!isObject(value)) return describeValue(value).type === 'tdz' ? null : typeof value;
  const d = describeValue(value);
  if (d.type === 'accessor') return null;
  if (d.type === 'generator') return d.async ? 'AsyncGenerator' : 'Generator';
  return KIND_NAMES[d.type] ?? d.className ?? 'Object';
}
