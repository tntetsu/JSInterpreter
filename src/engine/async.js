/**
 * async.js — 自前の Promise とジョブの列、async 関数（ADR-105。Phase 4 の骨組み）
 *
 * - 利用者に見える Promise は評価器が作った物（決定 1）。ホストの Promise とマイクロタスクは使わない（記録を同期で最後まで作るため。ADR-102 の決定 6）
 * - 状態と反応の列を持ち、ECMAScript の手順（PromiseResolveThenableJob・PromiseReactionJob）で動かす。species は扱わない
 * - ジョブは評価器のマイクロタスクの列（interp.microtasks）に積み、プログラム（同期の部分）を終えた後に評価器が空になるまで動かす（決定 2）
 * - 拒否されて反応のない Promise は、評価器の拒否の一覧（interp.pendingRejections）に入れ、後から反応を付けたら外す
 *   （HostPromiseRejectionTracker。マイクロタスクが空になった所で残っていれば、評価器がプログラムを止める。決定 7）
 * - async 関数は、ジェネレーターと同じく呼び出し 1 つに Trampoline 1 つ。`await v` は合図 AwaitSignal で PAUSE し、
 *   v の決まった後のジョブで再開する（決定 4）。記録器が FlowRecorder なら、呼び出し 1 つを流れ「async: f()」にする（決定 5）
 */
import { Trampoline, PAUSE } from '../core/index.js';
import { runtimeError, attachLoc, JSUnsupportedError } from './errors.js';
import { setSource, noSideEffectsToString } from './host-errors.js';
import { addFlow } from './generators.js';
import { isFatal, defaultSite, jaValue } from './interpreter.js';

/** `await v` の合図（async 関数の Trampoline に渡す） */
export class AwaitSignal {
  /** loc：async ジェネレーターの yield* の中で待つときの yield* の場所（止まった外側の流れの行。ADR-106 の決定 11） */
  constructor(value, loc = null) { this.value = value; this.loc = loc; }
}

const onSignal = (s) => (s instanceof AwaitSignal ? PAUSE : undefined);

/** Promise の物 → 中の状態 { state: 'pending'|'fulfilled'|'rejected', value, reactions, handled, flow? }。
 * flow は、async 関数が返した Promise のとき、その async 関数の実行の流れ（記録するときだけ。画面が Promise と流れを結ぶ。ADR-106 の決定 9） */
const PROMISES = new WeakMap();

const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');

/** 自前の Promise か */
export const isPromise = (v) => PROMISES.has(v);

/**
 * 自前の Promise の状態と値（Promise でなければ null）。表示（inspect.js）と変数の写し（debugger.js）が使う（ADR-105 の決定 8）。
 * then・ゲッターを呼ばずに、中の欄を読むだけ（本物の util.inspect の getPromiseDetails と同じ）
 * @returns {{ state: 'pending'|'fulfilled'|'rejected', value: any }|null}
 */
export function promiseInfo(v) {
  const st = PROMISES.get(v);
  return st ? { state: st.state, value: st.value } : null;
}

/** async 関数が返した Promise（async ジェネレーターの next・return・throw が返した Promise も）なら、それを決める流れの番号（記録しないときや、ほかの Promise は null。ADR-106 の決定 9） */
export function promiseFlowId(v) {
  return PROMISES.get(v)?.flow?.id ?? null;
}

/** Promise を、それを決める流れと結ぶ（async ジェネレーターの next・return・throw が返した Promise。記録しないときは flow が null で何もしない。ADR-106 の決定 9） */
export function linkPromiseFlow(p, flow) {
  if (flow) PROMISES.get(p).flow = flow;
}

/**
 * 自前の %AsyncFunction.prototype%。利用者の async 関数の [[Prototype]]（本物と同じく console.log で [AsyncFunction: f]、
 * Object.prototype.toString で [object AsyncFunction]）。constructor の %AsyncFunction%（文字列から作る）はまだ対応しない
 */
export function makeAsyncFunctionPrototype() {
  const fnProto = Object.create(Function.prototype);
  const AsyncFunction = function AsyncFunction() {
    throw new JSUnsupportedError('AsyncFunction（文字列から async 関数を作る）', null, 'AsyncFunction');
  };
  Object.setPrototypeOf(AsyncFunction, Function);
  Object.defineProperty(AsyncFunction, 'length', { value: 1, configurable: true });
  Object.defineProperty(AsyncFunction, 'prototype', { value: fnProto, writable: false, enumerable: false, configurable: false });
  setSource(AsyncFunction, 'function AsyncFunction() { [native code] }');
  Object.defineProperty(AsyncFunction, 'name', { value: 'AsyncFunction' });   // ブラウザ向けにまとめても AsyncFunction2 などにならない（ADR-106 の決定 5）
  Object.defineProperty(fnProto, 'constructor', { value: AsyncFunction, writable: false, enumerable: false, configurable: true });
  Object.defineProperty(fnProto, Symbol.toStringTag, { value: 'AsyncFunction', writable: false, enumerable: false, configurable: true });
  return fnProto;
}

/**
 * 自前の Promise（コンストラクターと %Promise.prototype%）と、評価器が使う手順を作る
 * @param {import('./interpreter.js').Interpreter} interp
 */
export function makePromise(interp) {
  const enqueue = (job) => { interp.microtasks.push(job); };

  function newPromise(proto) {
    const p = Object.create(proto);
    PROMISES.set(p, { state: 'pending', value: undefined, reactions: [], handled: false });
    return p;
  }

  function settle(p, state, value) {
    const st = PROMISES.get(p);
    const reactions = st.reactions;
    Object.assign(st, { state, value, reactions: null });
    if (state === 'rejected' && !st.handled) interp.pendingRejections.add(p);
    for (const r of reactions) if (r.type === state) enqueue(() => reactionJob(r, value));
  }

  /** CreateResolvingFunctions：p を決める resolve・reject（どちらも 1 回だけ効く） */
  function resolvingFunctions(p) {
    let done = false;
    const resolve = (resolution) => {
      if (done) return;
      done = true;
      if (resolution === p) {
        settle(p, 'rejected', runtimeError(TypeError, 'Chaining cycle detected for promise #<Promise>',
          'Promise を自分自身で解決しようとしました', null));
        return;
      }
      if (!isObject(resolution)) { settle(p, 'fulfilled', resolution); return; }
      let then;
      try {
        then = resolution.then;
      } catch (e) {
        if (isFatal(e)) throw e;
        settle(p, 'rejected', e);
        return;
      }
      if (typeof then !== 'function') { settle(p, 'fulfilled', resolution); return; }
      // PromiseResolveThenableJob：then を呼ぶのは、次のジョブ（本物と同じく 1 回分遅れる）
      enqueue(() => {
        const fns = resolvingFunctions(p);
        try {
          Reflect.apply(then, resolution, [fns.resolve, fns.reject]);
        } catch (e) {
          if (isFatal(e)) throw e;
          fns.reject(e);
        }
      });
    };
    const reject = (reason) => {
      if (done) return;
      done = true;
      settle(p, 'rejected', reason);
    };
    // 本物と同じく、名前のない関数（console.log で [Function (anonymous)]）
    for (const f of [resolve, reject]) Object.defineProperty(f, 'name', { value: '' });
    return { resolve, reject };
  }

  /** PromiseReactionJob（capability が null なら、評価器の中の反応（await の続き）で、結果を使わない） */
  function reactionJob(r, arg) {
    let value, failed = false;
    if (r.handler === undefined) {
      value = arg;
      failed = r.type === 'rejected';
    } else {
      try {
        value = Reflect.apply(r.handler, undefined, [arg]);   // this は undefined（r.handler(arg) と呼ぶと、this が反応の記録 r になる。XR-063）
      } catch (e) {
        if (isFatal(e)) throw e;
        value = e;
        failed = true;
      }
    }
    if (!r.capability) return;
    if (failed) r.capability.reject(value);
    else r.capability.resolve(value);
  }

  /** PerformPromiseThen */
  function performThen(p, onFulfilled, onRejected, capability) {
    const st = PROMISES.get(p);
    const reactions = [
      { type: 'fulfilled', handler: typeof onFulfilled === 'function' ? onFulfilled : undefined, capability },
      { type: 'rejected', handler: typeof onRejected === 'function' ? onRejected : undefined, capability },
    ];
    if (st.state === 'pending') st.reactions.push(...reactions);
    else {
      if (st.state === 'rejected' && !st.handled) interp.pendingRejections.delete(p);
      const r = reactions.find(x => x.type === st.state);
      const value = st.value;
      enqueue(() => reactionJob(r, value));
    }
    st.handled = true;
  }

  /** 作る Promise のプロトタイプ（species は扱わない。C が class P extends Promise なら P.prototype。P2 の決定 1） */
  const protoOf = (C) => (isObject(C) && isObject(C.prototype) ? C.prototype : proto);

  /** NewPromiseCapability（C のコンストラクターは呼ばず、プロトタイプだけを使う） */
  function capability(C = Promise) {
    const promise = newPromise(protoOf(C));
    return { promise, ...resolvingFunctions(promise) };
  }

  /** PromiseResolve（C は自前の Promise かその派生クラス） */
  function promiseResolve(x, C = Promise) {
    if (isPromise(x) && x.constructor === C) return x;
    const c = capability(C);
    c.resolve(x);
    return c.promise;
  }

  /** 静的なメソッドの this（C）を確かめる：物でなければ本物と同じ文面で投げる */
  const receiver = (C, name) => {
    if (!isObject(C)) {
      throw runtimeError(TypeError, `${name} called on non-object`, `${name} は Promise（またはその派生クラス）から呼びます`, null);
    }
    return C;
  };
  const constructorOf = (C) => {
    if (typeof C !== 'function') {
      throw runtimeError(TypeError, `${noSideEffectsToString(C)} is not a constructor`, 'Promise の静的なメソッドを、コンストラクターでない物から呼びました', null);
    }
    return C;
  };

  /** Invoke(v, "then", args)：then を読んで呼ぶ（利用者が書き換えた then も呼ぶ） */
  const invokeThen = (v, ...args) => {
    const then = v.then;
    if (typeof then !== 'function') {
      throw runtimeError(TypeError, `${noSideEffectsToString(then)} is not a function`, 'then が関数でない物に then を呼びました', null);
    }
    return Reflect.apply(then, v, args);
  };

  /**
   * Promise.all・allSettled・race・any の共通の手順：C.resolve を読み、反復できる物から 1 つずつ取り出して each(取り出した値の Promise, 番号) を呼ぶ。
   * 途中の例外は、取り出し役を閉じて（IteratorClose。閉じるときの例外は捨てる）、返す Promise の拒否にする（IfAbruptRejectPromise）
   */
  function combinator(thisArg, name, iterable, setup) {
    const C = constructorOf(receiver(thisArg, name));
    const cap = capability(C);
    let iterator, done = true;
    try {
      const resolveFn = C.resolve;
      if (typeof resolveFn !== 'function') {
        throw runtimeError(TypeError, 'resolve is not a function', `${name} を呼んだクラスの resolve が関数ではありません`, null);
      }
      const method = iterable === null || iterable === undefined ? undefined : iterable[Symbol.iterator];
      if (typeof method !== 'function') {
        throw runtimeError(TypeError, `${defaultSite(iterable)} is not iterable (cannot read property Symbol(Symbol.iterator))`,
          `${jaValue(iterable)} は繰り返せないので、${name}() に渡せません（配列などを渡します）`, null);
      }
      iterator = Reflect.apply(method, iterable, []);
      if (!isObject(iterator)) {
        throw runtimeError(TypeError, 'Result of the Symbol.iterator method is not an object', '[Symbol.iterator]() の結果がオブジェクトではありません', null);
      }
      const next = iterator.next;
      done = false;
      const { each, finish } = setup(cap);
      let index = 0;
      for (;;) {
        done = true;
        const r = Reflect.apply(next, iterator, []);
        if (!isObject(r)) {
          throw runtimeError(TypeError, `Iterator result ${noSideEffectsToString(r)} is not an object`, 'next() の結果がオブジェクトではありません', null);
        }
        if (r.done) break;
        const value = r.value;
        done = false;
        each(Reflect.apply(resolveFn, C, [value]), index++);
      }
      finish();
    } catch (e) {
      if (isFatal(e)) throw e;
      if (!done) {
        try {
          const ret = iterator.return;
          if (ret !== undefined && ret !== null) Reflect.apply(ret, iterator, []);
        } catch (e2) {
          if (isFatal(e2)) throw e2;
        }
      }
      cap.reject(attachLoc(e, interp.hostCallLoc));   // 評価器が作った例外は、組み込みを呼んだ行（本物と同じ）
    }
    return cap.promise;
  }

  /** 1 回だけ効く関数（all の要素の resolve など。allSettled では成功と失敗で 1 つの印を共にする） */
  const once = (flag, f) => (x) => {
    if (flag.called) return;
    flag.called = true;
    f(x);
  };

  /** all・allSettled・any：要素ごとの結果を values に入れ、残りが 0 になったら done(values の写し) */
  const collect = (onEach, done) => (cap) => {
    const values = [];
    let remaining = 1;
    const settleOne = (i, x) => {
      values[i] = x;
      if (--remaining === 0) done(cap, [...values]);
    };
    return {
      each(next, i) {
        values.push(undefined);
        remaining++;
        onEach(next, i, settleOne, cap);
      },
      finish() { if (--remaining === 0) done(cap, [...values]); },
    };
  };

  /** SpeciesConstructor（Symbol.species は扱わない：this.constructor。ないときは Promise） */
  const speciesOf = (p) => {
    const C = p.constructor;
    return C === undefined ? Promise : C;
  };

  const notPromise = (method, v) => runtimeError(TypeError, `Method Promise.prototype.${method} called on incompatible receiver ${noSideEffectsToString(v)}`,
    `Promise でない物の ${method}() を呼びました`, null);

  // eslint-disable-next-line no-shadow
  const Promise = function Promise(executor) {
    if (new.target === undefined) {
      throw runtimeError(TypeError, "Promise constructor cannot be invoked without 'new'", 'Promise は new を付けて作ります（new Promise(…)）', null);
    }
    if (typeof executor !== 'function') {
      throw runtimeError(TypeError, `Promise resolver ${noSideEffectsToString(executor)} is not a function`,
        'new Promise(…) には、resolve と reject を受け取る関数を渡します', null);
    }
    const proto2 = isObject(new.target.prototype) ? new.target.prototype : proto;
    const p = newPromise(proto2);
    const fns = resolvingFunctions(p);
    try {
      executor(fns.resolve, fns.reject);
    } catch (e) {
      if (isFatal(e)) throw e;
      fns.reject(e);
    }
    return p;
  };
  const proto = Promise.prototype;
  const methods = {
    then(onFulfilled, onRejected) {
      if (!isPromise(this)) throw notPromise('then', this);
      const c = capability(speciesOf(this));
      performThen(this, onFulfilled, onRejected, c);
      return c.promise;
    },
    catch(onRejected) { return invokeThen(this, undefined, onRejected); },
    /** finally：f の結果を待ってから、元の値・理由をそのまま通す（f が投げる・拒否されたら、それで置き換える） */
    finally(onFinally) {
      const C = speciesOf(receiver(this, 'Promise.prototype.finally'));
      if (typeof onFinally !== 'function') return invokeThen(this, onFinally, onFinally);
      const thenFinally = (value) => invokeThen(promiseResolve(onFinally(), C), () => value);
      const catchFinally = (reason) => invokeThen(promiseResolve(onFinally(), C), () => { throw reason; });
      return invokeThen(this, thenFinally, catchFinally);
    },
  };
  const statics = {
    resolve(x) { return promiseResolve(x, receiver(this, 'PromiseResolve')); },
    reject(r) {
      const c = capability(constructorOf(receiver(this, 'PromiseReject')));
      c.reject(r);
      return c.promise;
    },
    all(iterable) {
      return combinator(this, 'Promise.all', iterable, collect((next, i, settleOne, cap) => {
        invokeThen(next, once({}, (x) => settleOne(i, x)), cap.reject);
      }, (cap, values) => cap.resolve(values)));
    },
    allSettled(iterable) {
      return combinator(this, 'Promise.allSettled', iterable, collect((next, i, settleOne) => {
        const flag = {};
        invokeThen(next, once(flag, (value) => settleOne(i, { status: 'fulfilled', value })),
          once(flag, (reason) => settleOne(i, { status: 'rejected', reason })));
      }, (cap, values) => cap.resolve(values)));
    },
    any(iterable) {
      return combinator(this, 'Promise.any', iterable, collect((next, i, settleOne, cap) => {
        invokeThen(next, cap.resolve, once({}, (reason) => settleOne(i, reason)));
      }, (cap, errors) => {
        const e = attachLoc(new AggregateError(errors, 'All promises were rejected'), null,
          'Promise.any に渡した Promise がすべて拒否されました（理由は errors に入っています）');
        cap.reject(e);
      }));
    },
    race(iterable) {
      return combinator(this, 'Promise.race', iterable, (cap) => ({
        each(next) { invokeThen(next, cap.resolve, cap.reject); },
        finish() {},
      }));
    },
    withResolvers() {
      const c = capability(constructorOf(receiver(this, 'Promise.withResolvers')));
      return { promise: c.promise, resolve: c.resolve, reject: c.reject };
    },
  };
  const define = (obj, table) => {
    for (const k of Object.keys(table)) {
      Object.defineProperty(obj, k, { value: table[k], writable: true, enumerable: false, configurable: true });
      setSource(table[k], `function ${k}() { [native code] }`);
    }
  };
  define(proto, methods);
  define(Promise, statics);
  Object.defineProperty(proto, Symbol.toStringTag, { value: 'Promise', writable: false, enumerable: false, configurable: true });
  Object.defineProperty(Promise, 'prototype', { writable: false, enumerable: false, configurable: false });
  setSource(Promise, 'function Promise() { [native code] }');
  Object.defineProperty(Promise, 'name', { value: 'Promise' });   // ブラウザ向けにまとめても Promise2 などにならない（ADR-106 の決定 5）

  return { Promise, proto, capability, performThen, promiseResolve, reasonOf: (p) => PROMISES.get(p).value };
}

/**
 * async 関数を呼ぶ：本体を最初の await まで（またはお終いまで）動かし、結果の Promise を返す（ADR-105 の決定 4）
 * @param {import('./interpreter.js').Interpreter} interp
 * @param {Function} f 利用者の async 関数
 * @param {any[]} args
 * @param {object|null} callNode
 * @param {() => Generator} body 本体を動かす評価器のジェネレーター（フレームを積み、引数を結ぶ）
 */
export function startAsync(interp, f, args, callNode, body) {
  return begin(interp, body, addFlow(interp, 'async', 'async', 'running', f, args, callNode));
}

/**
 * 組み込みの async の手順（Array.fromAsync など）を、async 関数と同じ仕組み（await は AwaitSignal）で動かし、結果の Promise を返す。
 * 利用者の関数ではないので、実行の流れは作らない
 * @param {() => Generator} body
 */
export function startHostAsync(interp, body) {
  return begin(interp, body, null);
}

function begin(interp, body, flow) {
  const c = interp.promise.capability();
  const st = {
    tramp: new Trampoline(body()),
    // 再開したときに使う、async 関数の中で増えた深さとラベル（ADR-104 の決定 5 と同じ）
    callDepth: 0, depth: 0, pendingLabels: null,
    flow,
    resolve: c.resolve, reject: c.reject,
  };
  if (st.flow) PROMISES.get(c.promise).flow = st.flow;   // 画面が Promise と流れを結ぶ（ADR-106 の決定 9）
  step(interp, st);
  return c.promise;
}

/** 止まっている async 関数を、次の await かお終いまで動かす（再開の値・例外は、呼ぶ前に Trampoline に入れておく） */
function step(interp, st) {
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
      const waiting = !failed && r && !r.done;
      st.flow.state = waiting ? 'waiting' : 'done';
      st.flow.wait = waiting ? 'await' : null;
      rec.switchFlow(from, st.flow, 'yield');
    }
  }
  if (failed) { st.reject(error); return; }
  if (r.done) { st.resolve(r.value); return; }
  // await v：v を Promise にして、決まったら続きを動かす（本物と同じく、v が自前の Promise ならそのまま。1 回分のジョブの後）
  let p;
  try {
    p = interp.promise.promiseResolve(r.op.value);   // v.constructor の getter が投げたら、その例外を await の所へ投げ入れる
  } catch (e) {
    if (isFatal(e)) throw e;
    st.tramp.hasErr = true;
    st.tramp.err = e;
    step(interp, st);
    return;
  }
  interp.promise.performThen(p,
    (v) => { st.tramp.resume(v); step(interp, st); },
    (e) => { st.tramp.hasErr = true; st.tramp.err = e; step(interp, st); },
    null);
}
