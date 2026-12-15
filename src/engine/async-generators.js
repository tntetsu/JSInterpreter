/**
 * async-generators.js — async ジェネレーターと for await の取り出し役（ADR-105 の田中さんの決定 2。P4-007）
 *
 * - `async function*` を呼ぶと、ジェネレーターと同じく引数を結び巻き上げだけをして、本体を動かさずに async ジェネレーターの物を返す
 * - 1 つに Trampoline 1 つ。`await v` は合図 AwaitSignal、`yield v` は合図 YieldSignal で止まる（どちらも PAUSE）
 * - next・return・throw は、ECMAScript の手順（AsyncGeneratorEnqueue・AsyncGeneratorCompleteStep・AsyncGeneratorAwaitReturn・
 *   AsyncGeneratorDrainQueue）どおりに、頼みを列に積み、自前の Promise を返す。yield で列の先頭の Promise を { value, done } で解決し、
 *   列に次の頼みが残っていれば止まらずに続ける
 * - 記録器が FlowRecorder なら、1 つを流れ「async gen: g(1)」（kind 'async-generator'）にする。yield で suspended、await で waiting
 * - for await の同期の取り出し役は CreateAsyncFromSyncIterator で包む（本物の Node 22 と同じく、値の拒否で同期の取り出し役を閉じない）
 */
import { Trampoline, PAUSE, ReturnSignal } from '../core/index.js';
import { runtimeError, JSUnsupportedError } from './errors.js';
import { setSource, noSideEffectsToString } from './host-errors.js';
import { YieldSignal, addFlow } from './generators.js';
import { AwaitSignal, linkPromiseFlow, startHostAsync } from './async.js';
import { isFatal } from './interpreter.js';

const onSignal = (s) => (s instanceof YieldSignal || s instanceof AwaitSignal ? PAUSE : undefined);

const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');

/** async ジェネレーターの物 → 中の状態 */
const AGENS = new WeakMap();

/** ホストの %AsyncIteratorPrototype%（[Symbol.asyncIterator]() { return this }） */
const ASYNC_ITERATOR_PROTOTYPE = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {}).prototype));

/**
 * 自前の %AsyncGeneratorPrototype% と %AsyncGeneratorFunction.prototype%（ホストのものは内部の欄が要るので使わない）。
 * 本物と同じく console.log で Object [AsyncGenerator] {}・[AsyncGeneratorFunction: g]
 * @param {import('./interpreter.js').Interpreter} interp
 */
export function makeAsyncGeneratorPrototype(interp) {
  const proto = Object.create(ASYNC_ITERATOR_PROTOTYPE);
  const fnProto = Object.create(Function.prototype);
  const AsyncGeneratorFunction = function AsyncGeneratorFunction() {
    throw new JSUnsupportedError('AsyncGeneratorFunction（文字列から async ジェネレーター関数を作る）', null, 'AsyncGeneratorFunction');
  };
  Object.setPrototypeOf(AsyncGeneratorFunction, Function);
  Object.defineProperty(AsyncGeneratorFunction, 'length', { value: 1, configurable: true });
  Object.defineProperty(AsyncGeneratorFunction, 'prototype', { value: fnProto, writable: false, enumerable: false, configurable: false });
  setSource(AsyncGeneratorFunction, 'function AsyncGeneratorFunction() { [native code] }');
  Object.defineProperty(AsyncGeneratorFunction, 'name', { value: 'AsyncGeneratorFunction' });   // ブラウザ向けにまとめても AsyncGeneratorFunction2 などにならない（ADR-106 の決定 5）
  const hidden = (o, k, value) => Object.defineProperty(o, k, { value, writable: false, enumerable: false, configurable: true });
  hidden(fnProto, 'prototype', proto);
  hidden(fnProto, 'constructor', AsyncGeneratorFunction);
  hidden(fnProto, Symbol.toStringTag, 'AsyncGeneratorFunction');
  hidden(proto, 'constructor', fnProto);
  const methods = {
    next(v) { return enqueue(interp, this, 'next', v); },
    return(v) { return enqueue(interp, this, 'return', v); },
    throw(e) { return enqueue(interp, this, 'throw', e); },
  };
  for (const k of Object.keys(methods)) {
    Object.defineProperty(proto, k, { value: methods[k], writable: true, enumerable: false, configurable: true });
    setSource(methods[k], `function ${k}() { [native code] }`);
  }
  hidden(proto, Symbol.toStringTag, 'AsyncGenerator');
  return proto;
}

/** async ジェネレーターの実行の流れの番号（async ジェネレーターでない・記録しないときは null。画面への出し口 values.js の flowOf） */
export function asyncGeneratorFlowId(v) {
  return AGENS.get(v)?.flow?.id ?? null;
}

/** 評価器の async ジェネレーターか */
export const isAsyncGeneratorObject = (v) => AGENS.has(v);

/**
 * async ジェネレーターの物を作る（引数を結び巻き上げた後。本体はまだ動かさない）
 * @param {() => Generator} body 本体を動かす評価器のジェネレーター
 */
export function createAsyncGenerator(interp, f, args, callNode, body) {
  const p = f.prototype;
  const gen = Object.create(isObject(p) ? p : interp.asyncGeneratorPrototype);
  AGENS.set(gen, {
    state: 'suspendedStart',
    tramp: new Trampoline(body()),
    callDepth: 0, depth: 0, pendingLabels: null,
    queue: [],   // 頼みの列 { type: 'next'|'return'|'throw', value, cap }
    flow: addFlow(interp, 'async gen', 'async-generator', 'suspended', f, args, callNode),
  });
  return gen;
}

/** next・return・throw：頼みを列に積み、止まっていれば動かす。返すのは自前の Promise */
function enqueue(interp, gen, type, value) {
  const cap = interp.promise.capability();
  const st = AGENS.get(gen);
  if (!st) {
    cap.reject(runtimeError(TypeError, `Method [AsyncGenerator].prototype.${type} called on incompatible receiver ${noSideEffectsToString(gen)}`,
      `async ジェネレーターでない物の ${type}() を呼びました（next・return・throw は、async ジェネレーター関数が返した物から呼びます）`, interp.hostCallLoc));
    return cap.promise;
  }
  linkPromiseFlow(cap.promise, st.flow);   // 画面が Promise と async ジェネレーターの流れを結ぶ（ADR-106 の決定 9。P5-002）
  let state = st.state;
  if (type === 'throw' && state === 'suspendedStart') st.state = state = 'completed';   // 本体を動かさずに終わる（流れの欄は、ジェネレーターと同じく変えない）
  if (state === 'completed' && type !== 'return') {
    if (type === 'next') cap.resolve({ value: undefined, done: true });
    else cap.reject(value);
    return cap.promise;
  }
  st.queue.push({ type, value, cap });
  if (type === 'return' && (state === 'suspendedStart' || state === 'completed')) {
    st.state = 'awaitingReturn';
    awaitReturn(interp, st);
  } else if (state === 'suspendedStart' || state === 'suspendedYield') {
    resume(interp, st, type, value);
  }
  return cap.promise;
}

/** 頼み（next(v)・throw(e)・return(v)）を Trampoline に入れて動かす */
function resume(interp, st, type, value) {
  const t = st.tramp;
  if (type === 'next') t.resume(value);
  else {
    t.hasErr = true;
    t.err = type === 'throw' ? value : new ReturnSignal(value);
  }
  run(interp, st);
}

/** 列の先頭の頼みを、結果で決める（AsyncGeneratorCompleteStep） */
function completeStep(st, failed, value, done) {
  const { cap } = st.queue.shift();
  if (failed) cap.reject(value);
  else cap.resolve({ value, done });
}

/** 終わった後に残った頼みを片付ける（AsyncGeneratorDrainQueue） */
function drain(interp, st) {
  while (st.queue.length > 0) {
    const next = st.queue[0];
    if (next.type === 'return') {
      st.state = 'awaitingReturn';
      awaitReturn(interp, st);
      return;
    }
    completeStep(st, next.type === 'throw', next.type === 'throw' ? next.value : undefined, true);
  }
}

/** 始まる前・終わった後の return(v)：v を待ってから { value, done: true } で決める（AsyncGeneratorAwaitReturn） */
function awaitReturn(interp, st) {
  const finish = (failed) => (v) => {
    st.state = 'completed';
    completeStep(st, failed, v, true);
    drain(interp, st);
  };
  let p;
  try {
    p = interp.promise.promiseResolve(st.queue[0].value);
  } catch (e) {
    if (isFatal(e)) throw e;
    finish(true)(e);
    return;
  }
  interp.promise.performThen(p, finish(false), finish(true), null);
}

/** 止まっている async ジェネレーターを、次の yield・await かお終いまで動かす */
function run(interp, st) {
  const caller = { callDepth: interp.callDepth, depth: interp.depth, pendingLabels: interp.pendingLabels };
  interp.callDepth = caller.callDepth + st.callDepth;
  interp.depth = caller.depth + st.depth;
  interp.pendingLabels = st.pendingLabels;
  const rec = interp.rec;
  const from = rec?.currentFlow;
  if (st.flow) {
    st.flow.state = 'running';
    st.flow.wait = null;
    rec.switchFlow(st.flow, from, 'next', caller.callDepth);
  }
  st.state = 'executing';
  let r, failed = false, error;
  try {
    r = st.tramp.run(onSignal);
  } catch (e) {
    if (isFatal(e)) throw e;
    failed = true;
    error = e;
  } finally {
    st.callDepth = interp.callDepth - caller.callDepth;
    st.depth = interp.depth - caller.depth;
    st.pendingLabels = interp.pendingLabels;
    Object.assign(interp, caller);
    if (st.flow) {
      const finished = r === undefined || r.done;   // 投げた（評価器の誤り・まだ扱わない構文も）か、お終いまで動いた
      const awaiting = !finished && r.op instanceof AwaitSignal;
      st.flow.state = finished ? 'done' : awaiting ? 'waiting' : 'suspended';
      st.flow.wait = awaiting ? 'await' : null;
      // yield* で内側に任せて止まった・内側を待っているときは、止まった行は yield* の行（ADR-106 の決定 11）
      st.flow.pausedAt = finished ? null : r.op.loc;
      rec.switchFlow(from, st.flow, 'yield');
    }
  }
  if (failed || r.done) {
    st.state = 'completed';
    completeStep(st, failed, failed ? error : r.value, true);
    drain(interp, st);
    return;
  }
  if (r.op instanceof AwaitSignal) {
    // await v：async 関数と同じく、v を Promise にして決まったら続きを動かす（その間に来た頼みは列に積むだけ）
    let p;
    try {
      p = interp.promise.promiseResolve(r.op.value);
    } catch (e) {
      if (isFatal(e)) throw e;
      st.tramp.hasErr = true;
      st.tramp.err = e;
      run(interp, st);
      return;
    }
    interp.promise.performThen(p,
      (v) => { st.tramp.resume(v); run(interp, st); },
      (e) => { st.tramp.hasErr = true; st.tramp.err = e; run(interp, st); },
      null);
    return;
  }
  // yield v（v は評価器が待った後の値）：列の先頭を決め、次の頼みがあれば止まらずに続ける（AsyncGeneratorYield）
  completeStep(st, false, r.op.value, false);
  if (st.queue.length > 0) {
    const next = st.queue[0];
    resume(interp, st, next.type, next.value);
    return;
  }
  st.state = 'suspendedYield';
}

/**
 * 同期の取り出し役を、for await で使える取り出し役に包む（CreateAsyncFromSyncIterator）。
 * next() は値を Promise にして、決まったら { value, done }。本物の Node 22 と同じく、値の拒否で同期の取り出し役を閉じない
 * @param {import('./interpreter.js').Interpreter} interp
 */
export function asyncFromSyncIterator(interp, syncIt, syncNext) {
  const P = interp.promise;
  const continuation = (call) => {
    const cap = P.capability();
    try {
      const result = call();
      if (!isObject(result)) {
        throw runtimeError(TypeError, `Iterator result ${noSideEffectsToString(result)} is not an object`,
          '取り出し役の next()・return() が返した値がオブジェクトではありません（{ value, done } の形で返します）', null);
      }
      const done = Boolean(result.done);
      const wrapper = P.promiseResolve(result.value);
      P.performThen(wrapper, (v) => ({ value: v, done }), undefined, cap);
    } catch (e) {
      if (isFatal(e)) throw e;
      cap.reject(e);
    }
    return cap.promise;
  };
  return {
    next(v) { return continuation(() => Reflect.apply(syncNext, syncIt, arguments.length > 0 ? [v] : [])); },
    // yield* が使う（for await は使わない）。本物の Node 22 と同じく、同期の取り出し役に throw がなければ、閉じずに v で拒否する
    throw(v) {
      const m = syncIt.throw;
      if (m === undefined || m === null) {
        const cap = P.capability();
        cap.reject(v);
        return cap.promise;
      }
      return continuation(() => Reflect.apply(m, syncIt, arguments.length > 0 ? [v] : []));
    },
    return(v) {
      const m = syncIt.return;
      if (m === undefined || m === null) {
        const cap = P.capability();
        cap.resolve({ value: v, done: true });
        return cap.promise;
      }
      return continuation(() => Reflect.apply(m, syncIt, arguments.length > 0 ? [v] : []));
    },
  };
}

/**
 * Array.fromAsync(items, mapfn, thisArg)（P7-001。ECMAScript の手順どおり）。ホストの Array.fromAsync はホストの Promise を返し、
 * 評価器のジョブの列に乗らないので、自前の Promise と async の仕組み（startHostAsync。await は AwaitSignal）で動かす。
 * - items に [Symbol.asyncIterator] があればその取り出し役、なければ [Symbol.iterator] の取り出し役を包んだもの（値を待つ）、どちらもなければ配列のような物
 * - 配列は C（this）がコンストラクターなら new C()（配列のような物は new C(長さ)）、でなければ配列。作るのは最初の await の前（同期の部分）
 * - mapfn があれば mapfn.call(thisArg, 値, 番号) の結果を待つ。途中の例外は、取り出し役を閉じて（return() を待ち、その誤りは捨てる）返す Promise の拒否にする
 * - 例外の文面は本物の Node 22（V8）と同じ（async の取り出し役の next() が物でない値を返したときの「Iterator result Array.fromAsync is not an object」も V8 のまま）
 * @param {import('./interpreter.js').Interpreter} interp
 */
export function arrayFromAsync(interp, C, args) {
  const [items, mapfn, thisArg] = args;
  const loc = interp.hostCallLoc;
  const fail = (en, ja) => runtimeError(TypeError, en, ja, loc);
  const make = (ctorArgs) => (interp.isConstructorValue(C) ? interp.constructFromHost(C, ctorArgs) : new Array(...ctorArgs));
  const define = (A, k, v) => {
    if (!Reflect.defineProperty(A, String(k), { value: v, writable: true, enumerable: true, configurable: true })) {
      throw fail(`Cannot define property ${k}, object is not extensible`, `Array.fromAsync が作った物に、${k} 番目の値を入れられません（変えられない物です）`);
    }
  };
  const getMethod = (key, name) => {
    const m = items[key];
    if (m === undefined || m === null) return undefined;
    if (typeof m !== 'function') {
      throw fail(`Array.fromAsync requires that the property of the first argument, items[${name}], when exists, be a function`,
        `Array.fromAsync に渡した物の [${name}] が関数ではありません（${noSideEffectsToString(m)}）`);
    }
    return m;
  };
  const mapping = mapfn !== undefined;

  /** 配列のような物：長さ分の値を 1 つずつ待つ（取り出し役はないので、途中の例外で閉じる物はない） */
  function* fromArrayLike() {
    const o = Object(items);
    const n = Math.trunc(Number(o.length));
    const len = Number.isNaN(n) || n <= 0 ? 0 : Math.min(n, Number.MAX_SAFE_INTEGER);
    const A = make([len]);
    for (let k = 0; k < len; k++) {
      let v = yield new AwaitSignal(o[k]);
      if (mapping) v = yield new AwaitSignal(Reflect.apply(mapfn, thisArg, [v, k]));
      define(A, k, v);
    }
    A.length = len;
    return A;
  }

  return startHostAsync(interp, function* fromAsync() {
    if (mapping && typeof mapfn !== 'function') {
      throw fail(`${noSideEffectsToString(mapfn)} is not a function`, 'Array.fromAsync の 2 つ目の引数（値を写す関数）が関数ではありません');
    }
    if (items === null || items === undefined) {
      throw fail(`Cannot read properties of ${items} (reading 'Symbol(Symbol.asyncIterator)')`,
        `${items} は繰り返せないので、Array.fromAsync に渡せません（配列・async ジェネレーターなどを渡します）`);
    }
    const asyncMethod = getMethod(Symbol.asyncIterator, 'Symbol.asyncIterator');
    const syncMethod = asyncMethod === undefined ? getMethod(Symbol.iterator, 'Symbol.iterator') : undefined;
    if (asyncMethod === undefined && syncMethod === undefined) return yield* fromArrayLike();
    const it = Reflect.apply(asyncMethod ?? syncMethod, items, []);
    if (!isObject(it)) throw fail('Result of the Symbol.iterator method is not an object', '取り出し役を作るメソッドの結果がオブジェクトではありません');
    const iterator = asyncMethod ? it : asyncFromSyncIterator(interp, it, it.next);
    const next = iterator.next;
    const A = make([]);
    try {
      for (let k = 0; ; k++) {
        const r = yield new AwaitSignal(Reflect.apply(next, iterator, []));
        if (!isObject(r)) {
          throw fail('Iterator result Array.fromAsync is not an object',
            `取り出し役の next() の結果（${noSideEffectsToString(r)}）がオブジェクトではありません（{ value, done } の形で返します）`);
        }
        if (r.done) {
          A.length = k;
          return A;
        }
        const v = mapping ? yield new AwaitSignal(Reflect.apply(mapfn, thisArg, [r.value, k])) : r.value;
        define(A, k, v);
      }
    } catch (e) {
      // 本物（V8）は、next() が投げた・拒否された・結果が物でないときも閉じる（仕様の手順では写す関数と値を入れる所だけ）
      if (isFatal(e)) throw e;
      yield* closeIterator(iterator);
      throw e;
    }
  });
}

/** AsyncIteratorClose（元の例外があるとき）：return() があれば呼んで待つ。その誤りは捨てる（呼ぶ側が元の例外を投げ直す） */
function* closeIterator(iterator) {
  try {
    const m = iterator.return;
    if (m !== undefined && m !== null) yield new AwaitSignal(Reflect.apply(m, iterator, []));
  } catch (e) {
    if (isFatal(e)) throw e;
  }
}
