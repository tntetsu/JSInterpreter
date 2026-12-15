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
 */
import { runtimeError } from './errors.js';
import { setSource } from './host-errors.js';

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

  /** 次に動くタイマー（起きる時刻、同じなら作った順）。ref したタイマーが 1 つもなければ null（イベントループを終える） */
  const next = () => {
    let best = null, refed = false;
    for (const st of queue) {
      if (st.ref) refed = true;
      if (!best || st.time < best.time || (st.time === best.time && st.seq < best.seq)) best = st;
    }
    return refed ? best : null;
  };

  /**
   * タイマーを 1 つ動かす（仮の時計を進め、関数を呼ぶ）。動かすものがなければ false
   * 関数の中の例外は、そのまま投げる（捕まえなかった例外。その後のタイマーは動かない）
   */
  const runOne = () => {
    const st = next();
    if (!st) return false;
    queue.delete(st);
    if (st.time > clock) clock = st.time;
    if (!st.repeat) byId.delete(st.id);
    try {
      Reflect.apply(st.callback, st.timer, st.args);
    } finally {
      if (st.repeat && !st.cleared && !queue.has(st)) schedule(st);
    }
    return true;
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

  return { setTimeout, setInterval, clearTimeout, clearInterval, Date, runOne, now };
}
