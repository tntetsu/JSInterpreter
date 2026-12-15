/**
 * timers.js — タイマーと仮の時計（ADR-105 の決定 2・3。P4-001）
 *
 * - 本当には待たない。タイマーは「起きる時刻、同じなら作った順」に動かし、動かすときに仮の時計をその時刻へ進める（決定 3）
 * - 起きる時刻は、作ったときの仮の時計＋待つ時間。待つ時間は Node と同じく `after * 1` で数にし、1 より小さい・NaN・2^31-1 より大きいものは 1 にする
 *   （Node は 0 ms を 1 ms とする。大きすぎるときの TimeoutOverflowWarning は出さない）
 * - setInterval は、関数を動かした後に、まだ止められていなければ「今の時計＋待つ時間」に作り直す（作った順は、その時の最後）
 * - 戻り値は Node と同じ Timeout の物（ref・unref・hasRef・refresh・close・Symbol.toPrimitive で番号）。clearTimeout は物でも番号でも止める
 * - 関数の this は Timeout の物（Node と同じ）。unref したタイマーだけが残ると、イベントループを終える（Node と同じ）
 * - Date.now()（と、引数のない new Date()・Date()）は、始めの時刻＋仮の時計
 * - setImmediate はチェックの段で動かす（タイマーの段の後。順は runLoop。ADR-107 の B4・P7-007）
 */
import { runtimeError } from './errors.js';
import { setSource } from './host-errors.js';

/** Node の例外の code（ERR_INVALID_ARG_TYPE など）を付ける */
export function withCode(e, code) {
  Object.defineProperty(e, 'code', { value: code, writable: true, enumerable: true, configurable: true });
  return e;
}

/** Node の TIMEOUT_MAX（これより大きい待つ時間は 1 にする） */
const TIMEOUT_MAX = 2 ** 31 - 1;

/**
 * 評価器にタイマーを用意する
 * @param {import('./interpreter.js').Interpreter} interp
 * @param {(v: any) => string} received Node の ERR_INVALID_ARG_TYPE の「Received …」
 */
export function makeTimers(interp, received) {
  const HostDate = globalThis.Date;
  const start = HostDate.now();
  let clock = 0;      // 仮の時計（始めからの ms）
  let seq = 0;        // 作った順
  let nextId = 1;
  /** 動くのを待っているタイマー（Timeout の物 → 中の状態） */
  const queue = new Set();
  const STATE = new WeakMap();
  const byId = new Map();

  const now = () => start + clock;

  const schedule = (st) => {
    st.time = clock + st.delay;
    st.seq = ++seq;
    queue.add(st);
  };

  const clear = (timer) => {
    let st;
    if (typeof timer === 'number' || typeof timer === 'string') st = byId.get(Number(timer));
    else if (timer !== null && typeof timer === 'object') st = STATE.get(timer);
    if (!st) return;
    st.cleared = true;
    queue.delete(st);
    byId.delete(st.id);
  };

  // Node の Timeout（コンストラクターは利用者に見せない）
  function Timeout() {}
  const methods = {
    ref() { const st = STATE.get(this); if (st) st.ref = true; return this; },
    unref() { const st = STATE.get(this); if (st) st.ref = false; return this; },
    hasRef() { return STATE.get(this)?.ref ?? false; },
    refresh() {
      const st = STATE.get(this);
      if (st && !st.cleared) {
        queue.delete(st);
        schedule(st);
      }
      return this;
    },
    close() { clear(this); return this; },
    [Symbol.toPrimitive]() { return STATE.get(this)?.id ?? NaN; },
  };
  for (const k of Reflect.ownKeys(methods)) {
    Object.defineProperty(Timeout.prototype, k, { value: methods[k], writable: true, enumerable: false, configurable: true });
  }

  const create = (repeat) => (callback, after, ...args) => {
    if (typeof callback !== 'function') {
      throw runtimeError(TypeError, `The "callback" argument must be of type function. Received ${received(callback)}`,
        `${repeat ? 'setInterval' : 'setTimeout'} の最初の引数には、あとで呼ぶ関数を渡します`, null);
    }
    let delay = after * 1;
    if (!(delay >= 1 && delay <= TIMEOUT_MAX)) delay = 1;
    const timer = new Timeout();
    const st = { id: nextId++, timer, callback, args, delay, repeat, ref: true, cleared: false, time: 0, seq: 0 };
    STATE.set(timer, st);
    byId.set(st.id, st);
    schedule(st);
    return timer;
  };

  const setTimeout = create(false);
  const setInterval = create(true);
  const clearTimeout = (timer) => { clear(timer); };
  const clearInterval = (timer) => { clear(timer); };
  setSource(setTimeout, 'function setTimeout(callback, after, arg1, arg2, arg3) { [native code] }');
  setSource(setInterval, 'function setInterval(callback, repeat, arg1, arg2, arg3) { [native code] }');
  setSource(clearTimeout, 'function clearTimeout(timer) { [native code] }');
  setSource(clearInterval, 'function clearInterval(timer) { [native code] }');
  for (const [f, name] of [[setTimeout, 'setTimeout'], [setInterval, 'setInterval'], [clearTimeout, 'clearTimeout'], [clearInterval, 'clearInterval']]) {
    Object.defineProperty(f, 'name', { value: name });
  }

  // setImmediate（ADR-107 の B4・P7-007）：Node の Immediate（コンストラクターは利用者に見せない）。チェックの段で、作った順に動かす
  const immediates = [];
  function Immediate() {}
  const immMethods = {
    ref() { const st = STATE.get(this); if (st) st.ref = true; return this; },
    unref() { const st = STATE.get(this); if (st) st.ref = false; return this; },
    hasRef() { return STATE.get(this)?.ref ?? false; },
  };
  for (const k of Object.keys(immMethods)) {
    Object.defineProperty(Immediate.prototype, k, { value: immMethods[k], writable: true, enumerable: false, configurable: true });
  }
  const setImmediate = (callback, ...args) => {
    if (typeof callback !== 'function') {
      throw withCode(runtimeError(TypeError, `The "callback" argument must be of type function. Received ${received(callback)}`,
        'setImmediate の最初の引数には、あとで呼ぶ関数を渡します', null), 'ERR_INVALID_ARG_TYPE');
    }
    const immediate = new Immediate();
    const st = { immediate, callback, args, ref: true, cleared: false };
    STATE.set(immediate, st);
    immediates.push(st);
    return immediate;
  };
  const clearImmediate = (immediate) => {
    const st = immediate !== null && typeof immediate === 'object' ? STATE.get(immediate) : undefined;
    if (st && 'immediate' in st) { st.cleared = true; st.ref = false; }
  };
  setSource(setImmediate, 'function setImmediate(callback, arg1, arg2, arg3) { [native code] }');
  setSource(clearImmediate, 'function clearImmediate(immediate) { [native code] }');
  Object.defineProperty(setImmediate, 'name', { value: 'setImmediate' });
  Object.defineProperty(clearImmediate, 'name', { value: 'clearImmediate' });

  /** 起きる時刻が limit までのタイマーのうち、次に動くもの（起きる時刻、同じなら作った順） */
  const nextDue = (limit) => {
    let best = null;
    for (const st of queue) {
      if (st.time <= limit && (!best || st.time < best.time || (st.time === best.time && st.seq < best.seq))) best = st;
    }
    return best;
  };

  /** タイマーを 1 つ動かす（仮の時計を進め、関数を呼ぶ）。関数の中の例外は、そのまま投げる（捕まえなかった例外。その後は動かない） */
  const runTimer = (st) => {
    queue.delete(st);
    if (st.time > clock) clock = st.time;
    if (!st.repeat) byId.delete(st.id);
    try {
      Reflect.apply(st.callback, st.timer, st.args);
    } finally {
      if (st.repeat && !st.cleared && !queue.has(st)) schedule(st);
    }
  };

  /**
   * イベントループ（Node の段の順）：タイマーの段（起きる時刻が来たタイマーをすべて）→ チェックの段（その段の前に作った setImmediate をすべて）を繰り返す。
   * 関数を 1 つ動かすたびに after()（マイクロタスクを空にする）。仮の時計は、関数を動かす間は進まない（ADR-105 の決定 3）。
   * 動かすものがなければ、次のタイマーの時刻へ仮の時計を進める。ref したタイマー・Immediate が 1 つもなくなれば終わる（Node と同じ）。
   * プログラムの本体で作った setTimeout(f, 0) と setImmediate の順は、本物では決まらない（本体を動かす間に 1 ms たったか次第。Node の文書）。
   * 仮の時計は進まないので、エンジンでは setImmediate が先（タイマー・setImmediate の関数の中で作ったものの順は、本物と同じ）。
   * io（readline.js）があれば、タイマーの段とチェックの段の間の I/O の段（Node の poll）で標準入力を届ける。入力を待つ物がある間は終わらない。
   * 本体で作った 0 ms のタイマーと入力の順も本物では決まらない。エンジンは ADR-107 のとおりタイマーを先にする（入力を待つ物があれば、最初のタイマーの段で 1 ms までのタイマーを動かす）
   * @param {() => void} after
   * @param {{ pending: () => boolean, poll: (after: () => void) => void }} [io]
   */
  const runLoop = (after, io) => {
    let limit = clock;
    for (;;) {
      const input = io?.pending() ?? false;
      let alive = input || immediates.some((st) => st.ref && !st.cleared);
      for (const st of queue) if (st.ref) alive = true;
      if (!alive) return;
      if (input && limit < 1) limit = 1;
      let ran = false;
      for (let st; (st = nextDue(limit)); ran = true) { runTimer(st); after(); }
      if (io?.pending()) { io.poll(after); ran = true; }
      const batch = immediates.splice(0);
      for (const st of batch) {
        if (st.cleared) continue;
        st.cleared = true;
        st.ref = false;   // 動いている間の hasRef() は false（Node と同じ）
        ran = true;
        Reflect.apply(st.callback, st.immediate, st.args);
        after();
      }
      if (!ran && immediates.length === 0) {
        let best = null;
        for (const st of queue) if (!best || st.time < best.time) best = st;
        limit = best.time;
      } else limit = clock;
    }
  };

  // Date：Date.now()・引数のない new Date()・Date() を仮の時計にする（ほかはホストの Date のまま）
  const Date = new Proxy(HostDate, {
    get(target, key) { return key === 'now' ? dateNow : Reflect.get(target, key); },
    apply() { return new HostDate(now()).toString(); },
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget === Date ? target : newTarget);
    },
  });
  const dateNow = () => now();
  Object.defineProperty(dateNow, 'name', { value: 'now' });
  setSource(dateNow, 'function now() { [native code] }');
  setSource(Date, 'function Date() { [native code] }');

    // AbortSignal.timeout(ms)：仮の時計のタイマー（unref）で、時間が来たら TimeoutError で止める（ホストのタイマーは使わない。P7-007）
  const HostAbortSignal = globalThis.AbortSignal;
  const abortTimeout = (delay) => {
    if (typeof delay !== 'number') {
      throw withCode(runtimeError(TypeError, `The "delay" argument must be of type number. Received ${received(delay)}`,
        'AbortSignal.timeout には、待つ時間（ミリ秒）を数で渡します', null), 'ERR_INVALID_ARG_TYPE');
    }
    if (!Number.isInteger(delay) || delay < 0 || delay > 4294967295) {
      const shown = Number.isInteger(delay) ? `${delay}` : String(delay);
      throw withCode(runtimeError(RangeError, `The value of "delay" is out of range. It must be >= 0 && <= 4294967295. Received ${shown}`,
        'AbortSignal.timeout の待つ時間は、0 から 4294967295 までの整数です', null), 'ERR_OUT_OF_RANGE');
    }
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), delay).unref();
    return controller.signal;
  };
  Object.defineProperty(abortTimeout, 'name', { value: 'timeout' });
  setSource(abortTimeout, 'function timeout(delay) { [native code] }');
  const AbortSignal = new Proxy(HostAbortSignal, {
    get(target, key) { return key === 'timeout' ? abortTimeout : Reflect.get(target, key); },
  });
  setSource(AbortSignal, 'function AbortSignal() { [native code] }');

  // performance：now() は仮の時計（始めからの ms。ADR-105 の決定 3）、timeOrigin は始めの時刻。ほかはまだ用意していない
  function Performance() {}
  const performanceNow = () => clock;
  Object.defineProperty(performanceNow, 'name', { value: 'now' });
  setSource(performanceNow, 'function now() { [native code] }');
  Object.defineProperty(Performance.prototype, 'now', { value: performanceNow, writable: true, enumerable: true, configurable: true });
  const timeOrigin = () => start;
  Object.defineProperty(timeOrigin, 'name', { value: 'get timeOrigin' });
  Object.defineProperty(Performance.prototype, 'timeOrigin', { get: timeOrigin, enumerable: true, configurable: true });
  const performance = new Performance();

  return { setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate, Date, runLoop, now, elapsed: performanceNow, AbortSignal, performance, Performance };
}
