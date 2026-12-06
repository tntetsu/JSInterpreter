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
import { runtimeError } from './errors.js';
import { setSource, noSideEffectsToString } from './host-errors.js';
import { addFlow } from './generators.js';
import { isFatal } from './interpreter.js';

/** `await v` の合図（async 関数の Trampoline に渡す） */
export class AwaitSignal {
  constructor(value) { this.value = value; }
}

const onSignal = (s) => (s instanceof AwaitSignal ? PAUSE : undefined);

/** Promise の物 → 中の状態 { state: 'pending'|'fulfilled'|'rejected', value, reactions, handled } */
const PROMISES = new WeakMap();

const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');

/** 自前の Promise か */
export const isPromise = (v) => PROMISES.has(v);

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
        value = r.handler(arg);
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

  function capability() {
    const promise = newPromise(proto);
    return { promise, ...resolvingFunctions(promise) };
  }

  /** PromiseResolve（C は自前の Promise だけを扱う） */
  function promiseResolve(x) {
    if (isPromise(x) && x.constructor === Promise) return x;
    const c = capability();
    c.resolve(x);
    return c.promise;
  }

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
      const c = capability();
      performThen(this, onFulfilled, onRejected, c);
      return c.promise;
    },
    catch(onRejected) { return this.then(undefined, onRejected); },
  };
  const statics = {
    resolve(x) { return promiseResolve(x); },
    reject(r) {
      const c = capability();
      c.reject(r);
      return c.promise;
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
  const c = interp.promise.capability();
  const st = {
    tramp: new Trampoline(body()),
    // 再開したときに使う、async 関数の中で増えた深さとラベル（ADR-104 の決定 5 と同じ）
    callDepth: 0, depth: 0, pendingLabels: null,
    flow: addFlow(interp, 'async', 'async', 'running', f, args, callNode),
    resolve: c.resolve, reject: c.reject,
  };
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
    rec.switchFlow(st.flow, from, 'next');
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
