/**
 * generators.js — ジェネレーター（ADR-104。Phase 3 の骨組み）
 *
 * - `function*` を呼ぶと、引数を結び巻き上げだけをして、本体を動かさずにジェネレーターの物を返す（決定 1）
 * - ジェネレーター 1 つに Trampoline 1 つ。`yield v` は合図 YieldSignal で、Trampoline が PAUSE で戻る（決定 2。ADR-102 の決定 3）。
 *   `next(v)` は resume(v)、`throw(e)` は止まった所に e を投げ入れ、`return(v)` は ReturnSignal(v) を投げ入れる（finally が動く）
 * - 動いているジェネレーターの `next()` は TypeError、終わったジェネレーターは `{ value: undefined, done: true }`（決定 3）
 * - 記録器が FlowRecorder なら、main とジェネレーターを実行の流れにして、next／yield で切り替える（決定 4。GoVisualizer の ADR-008）
 * - 評価器の callDepth・depth・pendingLabels は、再開と一時停止のたびに入れ替える。ジェネレーターの中の深さは、
 *   next() を呼んだ所の深さに、ジェネレーターの中で増えた分を足したもの（決定 5）
 * - `yield*` は評価器（interpreter.js の yieldDelegate）が内側の取り出し役を 1 つずつ進め、内側の結果の物を raw の合図で外へ渡す
 */
import { Trampoline, PAUSE, ReturnSignal } from '../core/index.js';
import { runtimeError, setThrowLoc, JSUnsupportedError } from './errors.js';
import { inspect } from './inspect.js';
import { noSideEffectsToString, setSource } from './host-errors.js';

/**
 * `yield v` の合図（評価器の Trampoline に渡す）。
 * raw のときは value が内側の結果の物で、next() はそれをそのまま返す（yield* は本物と同じく包み直さない）
 */
export class YieldSignal {
  /** loc：yield* の合図（raw）のときの yield* の式の場所（止まった外側の流れの行。ADR-106 の決定 11） */
  constructor(value, raw = false, loc = null) { this.value = value; this.raw = raw; this.loc = loc; }
}

const onSignal = (s) => (s instanceof YieldSignal ? PAUSE : undefined);

/** ジェネレーターの物 → 中の状態 */
const GENS = new WeakMap();

/** ホストの %IteratorPrototype%（[Symbol.iterator]() { return this }） */
const ITERATOR_PROTOTYPE = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));

/**
 * 自前の %GeneratorPrototype%（決定 1。ホストのものは内部の欄が要るので使わない）
 * @param {import('./interpreter.js').Interpreter} interp
 */
export function makeGeneratorPrototype(interp) {
  const proto = Object.create(ITERATOR_PROTOTYPE);
  // constructor は %GeneratorFunction.prototype%。利用者のジェネレーター関数の [[Prototype]] もこれ（ADR-104 の決定 7。
  // 本物と同じく console.log で [GeneratorFunction: g]、Object.prototype.toString で [object GeneratorFunction]）
  const fnProto = Object.create(Function.prototype);
  Object.defineProperty(fnProto, 'prototype', { value: proto, writable: false, enumerable: false, configurable: true });
  Object.defineProperty(fnProto, 'constructor', { value: makeGeneratorFunction(fnProto), writable: false, enumerable: false, configurable: true });
  Object.defineProperty(fnProto, Symbol.toStringTag, { value: 'GeneratorFunction', writable: false, enumerable: false, configurable: true });
  Object.defineProperty(proto, 'constructor', { value: fnProto, writable: false, enumerable: false, configurable: true });
  const methods = {
    next(v) { return resume(interp, this, 'next', v); },
    return(v) { return resume(interp, this, 'return', v); },
    throw(e) { return resume(interp, this, 'throw', e); },
  };
  for (const k of Object.keys(methods)) {
    Object.defineProperty(proto, k, { value: methods[k], writable: true, enumerable: false, configurable: true });
    setSource(methods[k], `function ${k}() { [native code] }`);   // 本物と同じく組み込みの関数の文字列（評価器のソースを見せない）
  }
  Object.defineProperty(proto, Symbol.toStringTag, { value: 'Generator', writable: false, enumerable: false, configurable: true });
  return proto;
}

/**
 * 自前の %GeneratorFunction%（文字列からジェネレーター関数を作る組み込み。Function と同じく、まだ対応しない）。
 * 本物と同じく Function を継ぎ、prototype は %GeneratorFunction.prototype%（書き換えられない）
 */
function makeGeneratorFunction(fnProto) {
  // eslint-disable-next-line no-unused-vars
  const GeneratorFunction = function GeneratorFunction(...args) {
    throw new JSUnsupportedError('GeneratorFunction（文字列からジェネレーター関数を作る）', null, 'GeneratorFunction');
  };
  Object.setPrototypeOf(GeneratorFunction, Function);
  Object.defineProperty(GeneratorFunction, 'length', { value: 1, configurable: true });
  Object.defineProperty(GeneratorFunction, 'prototype', { value: fnProto, writable: false, enumerable: false, configurable: false });
  setSource(GeneratorFunction, 'function GeneratorFunction() { [native code] }');
  Object.defineProperty(GeneratorFunction, 'name', { value: 'GeneratorFunction' });   // ブラウザ向けにまとめても GeneratorFunction2 などにならない（ADR-106 の決定 5）
  return GeneratorFunction;
}

/**
 * ジェネレーターの物を作る（引数を結び巻き上げた後。本体はまだ動かさない）
 * @param {import('./interpreter.js').Interpreter} interp
 * @param {Function} f 利用者のジェネレーター関数
 * @param {object} env 関数のスコープ（引数を結んだもの）
 * @param {any[]} args
 * @param {object|null} callNode 呼んだ所（組み込みから呼ばれたら null）
 * @param {() => Generator} body 本体を動かす評価器のジェネレーター
 * @param {object|null} fnLoc ジェネレーター関数の場所（始まる前の throw(e) は、本物と同じくここで投げた例外になる）
 */
export function createGenerator(interp, f, env, args, callNode, body, fnLoc = null) {
  const p = f.prototype;
  const gen = Object.create(p !== null && (typeof p === 'object' || typeof p === 'function') ? p : interp.generatorPrototype);
  const st = {
    state: 'suspendedStart',
    tramp: new Trampoline(body()),
    // 再開したときに使う、ジェネレーターの中で増えた深さ（呼び出しの深さ・AST の深さ）とラベル
    callDepth: 0, depth: 0, pendingLabels: null,
    flow: null,
    fnLoc,
  };
  st.flow = addFlow(interp, 'gen', 'generator', 'suspended', f, args, callNode);
  GENS.set(gen, st);
  return gen;
}

/** ジェネレーターの実行の流れの番号（ジェネレーターでない・記録しないときは null。画面への出し口 values.js の flowOf） */
export function generatorFlowId(v) {
  return GENS.get(v)?.flow?.id ?? null;
}

/** 評価器のジェネレーターか */
export const isGeneratorObject = (v) => GENS.has(v);

/**
 * 実行の流れを足す（記録しないときは null）。最初の 1 つのときは、プログラムを流れ 1（main）にする（ADR-104 の決定 4・ADR-105 の決定 5）。
 * 名前は「gen: count(3)」「async: load()」（関数の名前と、作ったときの引数を inspect の書き方で）
 * @param {string} prefix 'gen'・'async'
 */
export function addFlow(interp, prefix, kind, state, f, args, callNode) {
  const rec = interp.rec;
  if (!rec) return null;
  if (!rec.switchFlow) throw new Error(`評価器の誤り：${kind === 'generator' ? 'ジェネレーター' : 'async 関数'}を記録するには FlowRecorder が要る`);
  if (!rec.currentFlow) {
    interp.mainFlow = { id: 1, name: 'main', kind: 'main', state: 'running' };
    rec.addFlow(interp.mainFlow);
    rec.switchFlow(interp.mainFlow, null);
  }
  interp.flowCount = (interp.flowCount ?? 1) + 1;
  const argText = args.map(a => inspect(a, { depth: 0, breakLength: Infinity })).join(', ');
  const flow = { id: interp.flowCount, name: `${prefix}: ${f.name || '(anonymous)'}(${argText})`, kind, state, createdAt: callNode?.loc ?? null };
  rec.addFlow(flow);
  return flow;
}

/** next・return・throw（mode）でジェネレーターを進める */
function resume(interp, gen, mode, value) {
  const st = GENS.get(gen);
  if (!st) {
    throw runtimeError(TypeError, `Method [Generator].prototype.${mode} called on incompatible receiver ${noSideEffectsToString(gen)}`,
      `ジェネレーターでない物の ${mode}() を呼びました（next・return・throw は、ジェネレーター関数が返した物から呼びます）`, null);
  }
  if (st.state === 'executing') {
    throw runtimeError(TypeError, 'Generator is already running',
      'ジェネレーターが動いている間に、同じジェネレーターの next()・return()・throw() は呼べません', null);
  }
  const unstarted = st.state === 'suspendedStart';
  if (st.state === 'suspendedStart' && mode !== 'next') st.state = 'completed';   // 始まる前の return・throw は、本体を動かさずに終わる
  if (st.state === 'completed') {
    if (mode === 'throw') {
      // 本物と同じく、始まる前はジェネレーター関数の所、終わった後は throw() を呼んだ所で投げた例外（場所を消し、呼んだ所が付ける）
      setThrowLoc(value, unstarted ? st.fnLoc : null);
      throw value;
    }
    return { value: mode === 'return' ? value : undefined, done: true };
  }
  const t = st.tramp;
  if (mode === 'next') t.resume(value);
  else {
    t.hasErr = true;
    t.err = mode === 'throw' ? value : new ReturnSignal(value);
  }
  return run(interp, st);
}

/** 止まっているジェネレーターを、次の yield か終わりまで動かす */
function run(interp, st) {
  const caller = { callDepth: interp.callDepth, depth: interp.depth, pendingLabels: interp.pendingLabels };
  interp.callDepth = caller.callDepth + st.callDepth;
  interp.depth = caller.depth + st.depth;
  interp.pendingLabels = st.pendingLabels;
  const rec = interp.rec;
  const from = rec?.currentFlow;
  if (rec) {
    st.flow.state = 'running';
    rec.switchFlow(st.flow, from, 'next', caller.callDepth);
  }
  st.state = 'executing';
  let r;
  try {
    r = st.tramp.run(onSignal);
  } catch (e) {
    st.state = 'completed';
    throw e;
  } finally {
    st.callDepth = interp.callDepth - caller.callDepth;
    st.depth = interp.depth - caller.depth;
    st.pendingLabels = interp.pendingLabels;
    Object.assign(interp, caller);
    if (st.state === 'executing') st.state = r?.done ? 'completed' : 'suspendedYield';
    if (rec) {
      st.flow.state = st.state === 'completed' ? 'done' : 'suspended';
      // yield* で内側に任せて止まったときは、止まった行は yield* の行（最後のイベントは内側の yield。ADR-106 の決定 11）
      st.flow.pausedAt = r && !r.done && r.op.raw ? r.op.loc : null;
      rec.switchFlow(from, st.flow, 'yield');
    }
  }
  if (r.done) return { value: r.value, done: true };
  return r.op.raw ? r.op.value : { value: r.op.value, done: false };
}

