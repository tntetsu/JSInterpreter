/**
 * debugger.js — 新しいエンジンのステップ実行 API（今の JS 版の JSDebugger と同じ形。ADR-102）
 *
 * コンストラクターでプログラムを最後まで動かして記録し（オムニシエント・デバッグ。ADR-001）、ステップ操作は共通コアの TraceDebugger が行う。
 * 構文エラーは JSSyntaxError（errors.js）をそのまま投げる。実行時に捕まえなかった例外は、共通コアの ExecutionError に包んで投げる
 * （cause が例外の値。日本語の説明は messageJa、場所は loc（分からなければ null）、出力は partialOutput）。
 *
 * まだ扱わないもの：DOM（options.dom。今の JS 版の仮想 DOM は Phase 5 の後）
 */
import { parse } from './parse.js';
import { Interpreter, MAX_RECORDED_CALL_DEPTH } from './interpreter.js';
import { errorInfo, uncaughtLoc, JSSyntaxError } from './errors.js';
import { thrownFunctionText, stringOf } from './host-errors.js';
import { promiseInfo } from './async.js';
import { markSnapshot } from './values.js';
import { proxyInfo, touchesProxy, protoNoTrap, inChainNoTrap, innermostTarget } from './proxy.js';
import { isGeneratorObject } from './generators.js';
import { isAsyncGeneratorObject } from './async-generators.js';
import { FlowRecorder, TraceDebugger, ExecutionError, finalizePartialTrace, createCloner, markOpaque } from '../core/index.js';

/**
 * Error でない値を投げた・拒否したときの文字列（P5-016）。Error（ホストの Error を継ぐ物）は null（共通コアの文面のまま）。
 * 関数はソース（P5-007）、プリミティブは String、ほかは ToString（利用者の toString・Symbol.toPrimitive を呼ぶ。エンジンの関数なので記録される）。
 * ToString が投げたら { error }
 */
function thrownText(v) {
  // 投げた Proxy（と鎖に Proxy がある物）は罠を呼ばずに、もとを文字列にする（取り消した Proxy は中身がない。P7-009）
  if (touchesProxy(v)) {
    const px = proxyInfo(v);
    if (px?.revoked) return { text: '<Revoked Proxy>' };
    v = innermostTarget(v);
    if (touchesProxy(v)) return { text: '[object Object]' };
  }
  if (v instanceof Error) return null;
  const fn = thrownFunctionText(v);
  if (fn !== null) return { text: fn };
  if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return { text: String(v) };
  try { return { text: stringOf(v) }; } catch (error) { return { error: error instanceof Error ? error : new Error(String(error)) }; }
}

/** humanStep の停止点の計算に使う、JS のノード型の役割（今の JS 版と同じ） */
export const JS_NODE_CATEGORIES = Object.freeze({
  stopOnExit: ['VariableDeclaration', 'AssignmentExpression', 'UpdateExpression', 'ReturnStatement', 'ThrowStatement'],
  call:       ['CallExpression'],
  block:      ['BlockStatement'],
  branch:     ['IfStatement', 'ConditionalExpression'],
  condLoop:   ['WhileStatement', 'DoWhileStatement'],
  forLoop:    ['ForStatement'],
  forInit:    ['VariableDeclaration'],
  exprStmt:   ['ExpressionStatement'],
});

/**
 * 変数の写しの作り方（共通コアの deepClone に足す）：
 * - 配列は穴（empty）と長さを残す（違いの一覧の D-008）
 * - 中身を持たない（[object Object] の）オブジェクトは、プロトタイプを残して写す（関数で作ったインスタンスの名前が見える）
 * - getter・setter は呼ばない（写しが利用者のコードを動かさない）。代わりに { __type__: 'Accessor', get, set } の印を置く。
 *   種類を見るときも、ゲッターの Symbol.toStringTag は呼ばない（builtinTag）
 * - Map・Set・Date は、同じプロトタイプ（継承したクラスも残る）で中身を写す。Map の鍵・値と Set の要素も写す。
 *   中身は組み込みのメソッド（読み込んだときに取っておいたもの）で読み、利用者が差し替えた forEach などを呼ばない。
 *   自分のプロパティ（m.x = 1 など）も写す。
 *   共通コアの写しの共有（SnapshotSharer。ADR-018）は自分のプロパティしか比べないので、Map などの写しを seen に残すと、
 *   中身が変わっても前のイベントの写しを使い回してしまう。そこで写し終えたら seen から外し（共有の対象にしない）、
 *   同じイベントの中で同じ物が同じ写しを指す約束は、seen ごとの別の表（hostCopies）で守る
 * - 評価器の Promise は、状態と値を持つ印 { __type__: 'Promise', state, value }（then・ゲッターを呼ばない。値も写す。ADR-105 の決定 8）。
 *   印（Promise と Accessor）は values.js の一覧に入れる（画面は形でなく一覧で見分ける。ADR-106）
 * - Proxy は罠を呼ばずに、もと（target）を写す（P7-009。proxy.js）
 * - それ以外（WeakMap・RegExp など、ホストの中身を持つもの）は参照のまま
 */
export const snapshotClone = createCloner((val, clone, seen) => {
  // Proxy は罠を呼ばずに、もと（target）を写す。取り消した Proxy は中身のない物（P7-009）
  const proxy = proxyInfo(val);
  if (proxy !== null) {
    const c = proxy.revoked ? Object.create(null) : clone(proxy.target);
    seen.set(val, c);
    return c;
  }
  if (Array.isArray(val)) {
    const c = new Array(val.length);
    seen.set(val, c);
    for (let i = 0; i < val.length; i++) if (i in val) c[i] = copyProperty(val, i, clone);
    return c;
  }
  const promise = promiseInfo(val);
  if (promise !== null) {
    const c = markSnapshot({ __type__: 'Promise', state: promise.state, value: undefined }, 'promise', val);
    seen.set(val, c);
    c.value = clone(promise.value);
    return c;
  }
  const host = cloneHostCollection(val, clone, seen);
  if (host !== undefined) return host;
  const tag = builtinTag(val);
  if (tag !== '[object Object]' && tag !== '[object Arguments]') return undefined;   // arguments も、getter を呼ばずに写す
  const c = Object.create(protoNoTrap(val));   // 写しは鎖の Proxy を継がない（もとを継ぐ。P7-009）
  seen.set(val, c);
  for (const k of Object.keys(val)) c[k] = copyProperty(val, k, clone);
  return c;
});

const { apply } = Reflect;
const mapForEach = Map.prototype.forEach, mapSet = Map.prototype.set, mapHas = Map.prototype.has, mapClear = Map.prototype.clear;
const setForEach = Set.prototype.forEach, setAdd = Set.prototype.add, setHas = Set.prototype.has, setClear = Set.prototype.clear;
const dateGetTime = Date.prototype.getTime;
/** 型付き配列・ArrayBuffer・DataView を読む組み込みのゲッター（利用者の差し替え・ゲッターを動かさない。P7-006） */
const TYPED_PROTO = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayTag = getOwnGetter(TYPED_PROTO, Symbol.toStringTag);
const typedBuffer = getOwnGetter(TYPED_PROTO, 'buffer');
const typedByteOffset = getOwnGetter(TYPED_PROTO, 'byteOffset');
const typedLength = getOwnGetter(TYPED_PROTO, 'length');
const bufferByteLength = getOwnGetter(ArrayBuffer.prototype, 'byteLength');
const bufferSlice = ArrayBuffer.prototype.slice;
const viewBuffer = getOwnGetter(DataView.prototype, 'buffer');
const viewByteOffset = getOwnGetter(DataView.prototype, 'byteOffset');
const viewByteLength = getOwnGetter(DataView.prototype, 'byteLength');
/** URL・URLSearchParams を読む組み込み（P7-007。写しは同じ中身の新しい物） */
const urlHref = getOwnGetter(URL.prototype, 'href');
const paramsToString = URLSearchParams.prototype.toString;
const TYPED_ARRAYS = Object.fromEntries([Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
  Float32Array, Float64Array, BigInt64Array, BigUint64Array].map(C => [C.name, C]));
/** 型付き配列の要素の名前（'0'・'12'。要素は写すときに作り直すので、自分の欄としては写さない） */
const CANONICAL_INDEX = /^(0|[1-9]\d*)$/;
function getOwnGetter(obj, key) {
  return Object.getOwnPropertyDescriptor(obj, key).get;
}

/** 中身を本当に持っているか（プロトタイプだけを借りた偽物・Symbol.toStringTag の書き換えに惑わされない） */
function hasSlot(method, val, ...args) {
  try {
    apply(method, val, args);
    return true;
  } catch {
    return false;
  }
}

const getOwn = Object.getOwnPropertyDescriptor;
const valueOfs = [Boolean.prototype.valueOf, Number.prototype.valueOf, String.prototype.valueOf];
const regexpSource = getOwn(RegExp.prototype, 'source').get;
const weakHas = [WeakMap.prototype.has, WeakSet.prototype.has];

/**
 * Object.prototype.toString の答え。ただし Symbol.toStringTag がゲッターなら呼ばない（写しが利用者のコードを動かさない。
 * 本物では起きない例外・記録を生まない）。そのときは、ホストの中身を持つ物（例外・正規表現・箱に入れたプリミティブ・WeakMap・
 * WeakSet・ジェネレーター）を '[object Host]'（参照のまま）、ほかを '[object Object]'（写す）とする
 */
function builtinTag(val) {
  for (let p = val; p !== null; p = protoNoTrap(p)) {
    const d = getOwn(p, Symbol.toStringTag);
    if (d === undefined) continue;
    if ('value' in d) {
      // 鎖に Proxy がある物は、toString に罠を呼ばせない（もとの欄の値で決める。P7-009）
      if (touchesProxy(val)) return typeof d.value === 'string' ? `[object ${d.value}]` : '[object Object]';
      break;
    }
    const host = inChainNoTrap(Error.prototype, val) || valueOfs.some(f => hasSlot(f, val)) || hasSlot(regexpSource, val)
      || weakHas.some(f => hasSlot(f, val, {})) || isGeneratorObject(val) || isAsyncGeneratorObject(val);
    return host ? '[object Host]' : '[object Object]';
  }
  if (touchesProxy(val)) return Array.isArray(val) ? '[object Array]' : '[object Object]';   // 罠を呼ばない（P7-009）
  return Object.prototype.toString.call(val);
}

/** seen（1 つのイベントの写し）ごとの、Map・Set・Date の元の物 → 写し */
const hostCopies = new WeakMap();
/** Map・Set の写し → 写したときの元の中身（[鍵, 値] の列。Set は [要素]）。共有の後に付け替えるため（relinkHostCopies） */
const liveEntries = new WeakMap();

/** Map・Set・Date・型付き配列・ArrayBuffer・DataView・URL・URLSearchParams の写し（それ以外は undefined） */
function cloneHostCollection(val, clone, seen) {
  let copies = hostCopies.get(seen);
  const done = copies?.get(val);
  if (done !== undefined) return done;
  let c;
  if (hasSlot(mapHas, val, undefined)) {
    c = new Map();
    seen.set(val, c);
    const entries = [];
    apply(mapForEach, val, [(v, k) => { entries.push([k, v]); apply(mapSet, c, [clone(k), clone(v)]); }]);
    liveEntries.set(c, entries);
  } else if (hasSlot(setHas, val, undefined)) {
    c = new Set();
    seen.set(val, c);
    const entries = [];
    apply(setForEach, val, [(v) => { entries.push([v]); apply(setAdd, c, [clone(v)]); }]);
    liveEntries.set(c, entries);
  } else if (hasSlot(dateGetTime, val)) {
    c = new Date(apply(dateGetTime, val, []));
    seen.set(val, c);
  } else if (apply(typedArrayTag, val, []) !== undefined) {
    // 型付き配列：元の ArrayBuffer の写しの上に、同じ種類・同じ位置で作る（同じ ArrayBuffer を見る型付き配列・DataView は、写しでも同じ写しを見る。P7-006）
    const Ctor = TYPED_ARRAYS[apply(typedArrayTag, val, [])];
    c = new Ctor(clone(apply(typedBuffer, val, [])), apply(typedByteOffset, val, []), apply(typedLength, val, []));
    seen.set(val, c);
  } else if (hasSlot(bufferByteLength, val)) {
    // ArrayBuffer：中身のバイトを写す（切り離した物は空の写し）
    try { c = apply(bufferSlice, val, [0]); } catch { c = new ArrayBuffer(0); }
    seen.set(val, c);
  } else if (hasSlot(viewByteLength, val)) {
    c = new DataView(clone(apply(viewBuffer, val, [])), apply(viewByteOffset, val, []), apply(viewByteLength, val, []));
    seen.set(val, c);
  } else if (hasSlot(urlHref, val)) {
    c = new URL(apply(urlHref, val, []));
    seen.set(val, c);
  } else if (hasSlot(paramsToString, val)) {
    c = new URLSearchParams(apply(paramsToString, val, []));
    seen.set(val, c);
  } else {
    return undefined;
  }
  Object.setPrototypeOf(c, protoNoTrap(val));
  const indexed = ArrayBuffer.isView(c) && !(c instanceof DataView);
  for (const k of Object.keys(val)) if (!indexed || !CANONICAL_INDEX.test(k)) c[k] = copyProperty(val, k, clone);
  seen.delete(val);   // 写している間だけ seen に置く（中から自分を指す循環のため）
  if (!copies) hostCopies.set(seen, copies = new Map());
  copies.set(val, c);
  return c;
}

/**
 * 共通コアの写しの共有（SnapshotSharer）は、前のイベントと変わらない物を前の写しに差し替え、中の参照も付け替えるが、
 * Map・Set の中身までは見ない。そのままだと、Set の中の p と変数 p が別の写しになり、画面のメモリのビューで同じ物が 2 つに見える。
 * そこで共有の後に、このイベントで作った Map・Set の写しの中身を、正の写し（sharer.canon）に付け替える（ADR-106 の決定 8）
 */
function relinkHostCopies(seen, sharer) {
  const copies = hostCopies.get(seen);
  if (!copies || !sharer) return;
  const canonical = (x) => {
    if (x === null || typeof x !== 'object') return x;
    return sharer.canon.get(x) ?? copies.get(x) ?? x;
  };
  for (const c of copies.values()) {
    const entries = liveEntries.get(c);
    if (entries === undefined) continue;   // Date
    if (hasSlot(mapHas, c, undefined)) {
      apply(mapClear, c, []);
      for (const [k, v] of entries) apply(mapSet, c, [canonical(k), canonical(v)]);
    } else {
      apply(setClear, c, []);
      for (const [v] of entries) apply(setAdd, c, [canonical(v)]);
    }
  }
}

/** 終わりの位置を書かないノード（文・Program・クラスの本体。EngineRecorder の enter・exit） */
const NO_END = new Set([
  'Program', 'BlockStatement', 'ExpressionStatement', 'IfStatement', 'WhileStatement', 'DoWhileStatement', 'ForStatement',
  'ForInStatement', 'ForOfStatement', 'FunctionDeclaration', 'ClassDeclaration', 'ClassBody', 'VariableDeclaration',
  'ReturnStatement', 'BreakStatement', 'ContinueStatement', 'ThrowStatement', 'TryStatement', 'CatchClause',
  'SwitchStatement', 'SwitchCase', 'LabeledStatement', 'EmptyStatement', 'DebuggerStatement', 'WithStatement',
]);

/** 新しいエンジンの記録：写しの共有の後に、Map・Set の中身を付け替える（relinkHostCopies） */
class EngineRecorder extends FlowRecorder {
  #seen = null;
  /** @type {{ at: number, flow: number, callBase: number }[]} 流れを動かし始めた・再開した所（トレースの位置）と、呼んだ側の callDepth（流れの中の callDepth はこれに足した値） */
  resumes = [];

  /**
   * 文（と Program・クラスの本体）のイベントには終わりの位置（end）を書かない。画面のコードの表示は end があると文字の範囲を強調するので、
   * 文の全体（for の本体まで）が強調されてしまう。今の JS 版・PyVisualizer と同じく、強調するのは式だけ。
   * Program のイベントの行は、最初の文の行（ADR-106 の決定 13）
   */
  enter(node, ...rest) {
    const tok = super.enter(node, ...rest);
    this.#trimEvent(this.trace[tok.idx], node);
    return tok;
  }

  exit(tok, rawValue) {
    // 鎖に Proxy がある物（class B extends P の B・Object.create(p)）は、共通コアが instanceof で罠を呼ばないように印を付ける（P7-009）
    if (rawValue !== null && typeof rawValue === 'object' || typeof rawValue === 'function') {
      if (touchesProxy(rawValue)) markOpaque(rawValue);
    }
    const r = super.exit(tok, rawValue);
    this.#trimEvent(this.trace[this.trace[tok.idx].matchIdx], tok.node);
    return r;
  }

  /** 文の end を消す。Program の行は、最初の文の行（前にコメントがあっても、最初のステップがコメントの行を指さない。今の JS 版と同じ） */
  #trimEvent(ev, node) {
    if (NO_END.has(node.type)) ev.end = null;
    if (node.type === 'Program' && node.body[0]) ev.loc = node.body[0].loc;
  }

  snapshotVars(env, seen) {
    this.#seen = seen;
    return super.snapshotVars(env, seen);
  }

  snapshotEvent(env, withValue, rawValue) {
    const r = super.snapshotEvent(env, withValue, rawValue);
    relinkHostCopies(this.#seen, this.sharer);
    this.#seen = null;
    return r;
  }

  /**
   * 共通コアは、止まった流れの行を最後のイベントの行から取る。yield* で内側に任せて止まった外側の流れは、最後のイベントが内側の yield なので、
   * 評価器が書いた yield* の行（流れの物の pausedAt）を、切り替える間だけ最後のイベントの行として読ませる（ADR-106 の決定 11。共通コアは変えない）
   */
  switchFlow(next, prev, how, callBase) {
    // 流れを動かし始めた・再開した所と、そのときの呼んだ側の callDepth（「人」の単位の停止点が、流れの中の深さを数え直すのに使う。P5-003）
    if (how === 'next' && callBase != null) this.resumes.push({ at: this.trace.length, flow: next.id, callBase });
    const last = this.trace[this.trace.length - 1];
    if (how !== 'yield' || !prev?.pausedAt || !last) return super.switchFlow(next, prev, how);
    const loc = last.loc;
    last.loc = prev.pausedAt;
    try {
      return super.switchFlow(next, prev, how);
    } finally {
      last.loc = loc;
    }
  }
}

function copyProperty(obj, key, clone) {
  const d = Object.getOwnPropertyDescriptor(obj, key);
  if ('value' in d) return clone(d.value);
  return markSnapshot({ __type__: 'Accessor', get: d.get !== undefined, set: d.set !== undefined }, 'accessor');
}

export class JSDebugger extends TraceDebugger {
  static nodeCategories = JS_NODE_CATEGORIES;

  /**
   * @param {string} source
   * @param {{ maxSteps?: number, maxCallDepth?: number, stdin?: string }} [options] maxSteps：記録するイベントの数の上限（既定 10 万。今の JS 版と同じ）。
   *   maxCallDepth：呼び出しの深さの上限（既定 1,000 段。記録しないときの 3,000 段より浅い。D-005）。
   *   stdin：標準入力の内容（画面の入力欄。require('fs').readFileSync('/dev/stdin', 'utf8') が返す。ADR-107 の B7）
   */
  constructor(source, options = {}) {
    const maxSteps = options.maxSteps ?? 100_000;
    const ast = parse(source);
    // ジェネレーターを実行の流れとして記録する（ADR-104 の決定 4。流れを使わないプログラムのトレースは Recorder と同じ）
    const recorder = new EngineRecorder(maxSteps, { clone: snapshotClone, formatLog: s => s, trackWrites: false });
    const interp = new Interpreter(ast, source, { recorder, maxCallDepth: options.maxCallDepth ?? MAX_RECORDED_CALL_DEPTH, stdin: options.stdin });
    try {
      interp.run();
    } catch (err) {
      // Error でない値を投げた・拒否した：本物（の比べる道具の String(e)）と同じ文字列を、記録を閉じる前にエンジンの中で作る（P5-016）。
      // 共通コア（multilang-core-2026.12.08）の ExecutionError は利用者のコードを呼ばない（toString は '[object Function]' などにする）ので、
      // 利用者の toString・Symbol.toPrimitive はここで 1 回だけ、記録しながら呼ぶ（その中の console.log・例外も記録に入る）
      const thrown = thrownText(err);
      const tr = finalizePartialTrace(recorder.trace);
      const e = new ExecutionError(err, source, tr, ast, recorder.consoleLogs);
      e.messageJa = errorInfo(err)?.messageJa ?? null;
      e.loc = uncaughtLoc(err) ?? (!touchesProxy(err) && err instanceof JSSyntaxError ? err.loc : null) ?? null;   // 画面がエラーの行を示す（ADR-106 の決定 6。まだ扱わない構文・組み込みも。stack を消した例外は行なし。P5-007）
      if (thrown) {
        e.message = thrown.text ?? thrown.error.message;
        e.thrownText = thrown.text ?? null;   // Error でない値の文字列（比べる道具が使う。String(e) を二度呼ばない）
        e.thrownTextError = thrown.error ?? null;   // その文字列を作る所で出た例外（Object.create(null) など。本物の String(e) も同じ例外を投げる）
      }
      e.partialOutput = interp.output;
      e.syncEnd = interp.syncEnd ?? null;
      throw e;
    }
    super({ source, trace: recorder.trace, ast, consoleLogs: recorder.consoleLogs, maxSteps });
    /** 出力（console の呼び出し・process.stdout.write ごと。比べる道具が使う） */
    this.output = interp.output;
    /**
     * 同期の部分（プログラムの文）の最後のイベントの番号。この後はジョブ（マイクロタスク・タイマー）で、最後のイベントが Program の exit
     * （イベントループは Program の exit の前に回す。ADR-106 の決定 10）。比べる道具（tests/tools/state-changes.js）が使う
     */
    this.syncEnd = interp.syncEnd ?? null;
    /** 流れを動かし始めた・再開した所と、呼んだ側の callDepth（「人」の単位の停止点が使う。P5-003） */
    this._resumes = recorder.resumes;
  }

  /**
   * 「人」の単位の停止点（ADR-104 の決定 6。PyVisualizer の ADR-018 の 4 と同じ）。
   * ジェネレーター（流れ）のあるトレースでは、共通コアの計算に、流れごとに取り出したイベントの列で計算したものと、
   * ジェネレーターが yield で止まる（ほかの流れに切り替わる）直前を足す。
   * 共通コアの計算は、enter と対の exit の間のイベントを 1 つの流れのものとして見るので、ほかの流れのイベントがはさまると
   * 止まる所が抜ける（まだ終わっていないジェネレーターの while の条件、yield の式文）
   */
  _getHumanIndices() {
    if (this._humanIndices) return this._humanIndices;
    const trace = this.trace;
    if (!trace.some(ev => ev.flow != null)) return addJobBodies(trace, this.nodeCategories, super._getHumanIndices());
    // 全体の計算は、関数の呼び出し（ジェネレーターを動かす next() など）の停止点のため。ループの条件（④⑤）は、ループの範囲の
    // 同じ深さの exit を拾うので、ほかの流れのイベントがはさまると、その流れの式（main の console.log(v) など）にも止まる。
    // そこでループは全体の計算から外し、流れごとの計算に任せる
    const cat = this.nodeCategories;
    const set = addJobBodies(trace, cat, humanIndicesOf(trace, { ...cat, condLoop: [], forLoop: [] }));
    this._humanIndices = set;
    const byFlow = new Map();   // 流れ → その流れのイベントのトレースでの位置
    trace.forEach((ev, i) => {
      const f = ev.flow ?? 1;
      if (!byFlow.has(f)) byFlow.set(f, []);
      byFlow.get(f).push(i);
    });
    for (const idx of byFlow.values()) {
      const local = new Map(idx.map((g, l) => [g, l]));
      // 対のイベントがこの流れにない（まだ終わっていない）enter は、流れの終わりまで続くとする
      const sub = idx.map(g => ({ ...trace[g], matchIdx: local.get(trace[g].matchIdx) ?? -1 }));
      for (const ev of sub) if (ev.matchIdx === -1 && ev.phase === 'enter') ev.matchIdx = sub.length;
      // 深さは、この流れのイベントの入れ子で数え直す。流れを再開した所（next() の呼び出し・await の続きのジョブ）の深さは、
      // 再開した側で決まり、止まる前と違う（await の後の for の条件が、for の深さ＋1 にならない）
      // callDepth も、呼んだ側を 0 として数え直す。再開した側の callDepth は止まる前と違い、exit は enter のときの値を持つので、
      // 再開した後の g(await x) の g の本体が、g の呼び出しより深くならない（P5-003）
      const bases = (this._resumes ?? []).filter(r => r.flow === trace[idx[0]].flow);
      let open = 0, b = -1;
      for (let l = 0; l < sub.length; l++) {
        const ev = sub[l];
        while (b + 1 < bases.length && bases[b + 1].at <= idx[l]) b++;
        if (ev.phase === 'enter') {
          ev.depth = open++;
          if (b >= 0) ev.callDepth -= bases[b].callBase;
        } else {
          ev.depth = --open;
          const m = sub[ev.matchIdx];
          ev.callDepth = m ? m.callDepth : ev.callDepth - (b >= 0 ? bases[b].callBase : 0);
        }
      }
      const part = humanIndicesOf(sub, cat);
      for (const l of part) if (l < idx.length) set.add(idx[l]);
    }
    // async 関数が await で止まる直前（ADR-105 の決定 9）：await の式の値（オペランド）を求め終えた所。await は必ず止まるが、
    // ほかに動くものがないと、すぐ続きのジョブが動いて、トレースではほかの流れに切り替わらない。そこで、切り替わりでなく
    // オペランドの exit で見る（オペランドの途中で例外が出たときは exit がなく、止まらない）
    const awaitPauses = new Set();
    trace.forEach((ev, i) => {
      if (ev.phase === 'enter' && ev.nodeType === 'AwaitExpression' && trace[i + 1]?.phase === 'enter') {
        const m = trace[i + 1].matchIdx;
        if (m > i) awaitPauses.add(m);
      }
    });
    // ジェネレーターが yield で止まる直前（切り替わった後にその流れが suspended。終わって戻るとき・例外で抜けるときは足さない）。
    // その前の停止点が同じ流れの同じ行なら（yield・await の式文の enter など）、足さない
    let last = -1;
    for (let i = 0; i + 1 < trace.length; i++) {
      const ev = trace[i];
      const next = trace[i + 1];
      if (awaitPauses.has(i) || (ev.flow != null && ev.flow !== 1 && next.flow !== ev.flow
          && next.flows?.find(f => f.id === ev.flow)?.state === 'suspended')) {
        const p = trace[last];
        if (!(p && p.flow === ev.flow && p.loc?.line === ev.loc?.line)) set.add(i);
      }
      if (set.has(i)) last = i;
    }
    return set;
  }
}

/**
 * ジョブ（マイクロタスク・タイマー）から呼んだ、式本体のコールバック（`p.then(v => console.log(v))`・`setTimeout(() => n++)`）の
 * 本体の始まりと終わり（コールバックから戻る所。出力が見える）を停止点に足す（P5-003）。同期の `[1].map(v => v * 2)` の中で、共通コアが式本体に止まる（(B)）のと同じ。
 * ジョブはプログラムの文の外（Program のすぐ下、callDepth は 1 以上）で動くので、共通コアの計算では止まる所がない。
 * ブロックの本体は、中の文で止まるので足さない。async のコールバックの本体は別の流れなので、流れごとの計算に任せる
 */
function addJobBodies(trace, nodeCategories, set) {
  trace.forEach((ev, i) => {
    if (ev.phase === 'enter' && ev.depth === 1 && ev.callDepth > 0 && (ev.flow ?? 1) === 1 && !nodeCategories.block.includes(ev.nodeType)) {
      set.add(i);
      if (ev.matchIdx > i + 1) set.add(ev.matchIdx);   // 中にイベントのない本体（e => 0）は、始まりだけ
    }
  });
  return set;
}

/** 共通コアの停止点の計算を、与えたトレースと分類で行う */
function humanIndicesOf(trace, nodeCategories) {
  return TraceDebugger.prototype._getHumanIndices.call({ trace, nodeCategories, _humanIndices: null });
}

export { ExecutionError };
/** 画面への出し口（ADR-106）：トレースの値の見分け方と、ジェネレーターの流れの番号 */
export { describeValue, flowOf } from './values.js';
