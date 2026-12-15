/**
 * readline.js — 標準入力を 1 行ずつ読む readline と process.stdin（ADR-107 の B7 (b)・P7-011）
 *
 * - require('readline')（node:readline も）の createInterface({ input: process.stdin, output: process.stdout })。
 *   Interface は on・once・addListener・off・removeListener・emit・close・question・[Symbol.asyncIterator]（for await）だけ。ほかは「まだ対応していません」
 * - process.stdin は createInterface に渡すための物（resume・setEncoding は通す。ほかは「まだ対応していません」）
 * - 入力はイベントループの I/O の段（タイマーの段の後・チェックの段の前。timers.js の runLoop）で届く。
 *   本物の Node（22）にパイプで渡したときと同じく、改行で終わる行はひとまとまりで続けて 'line' を出し（間にマイクロタスクは動かない）、
 *   マイクロタスクを空にした後、入力の終わりで、改行のない最後の行と 'close' を出す
 * - 本物で、プログラムの本体で作った 0 ms のタイマーと行の順は決まらない（本体を動かす間に 1 ms たったか次第）。
 *   エンジンは ADR-107 のとおり、タイマーを先にする（最初の I/O の段の前に、仮の時計の 1 ms までのタイマーを動かす）
 */
import { JSUnsupportedError } from './errors.js';
import { setSource } from './host-errors.js';
import { withCode } from './timers.js';

/** Interface の、まだ用意していない名前 */
const UNSUPPORTED_INTERFACE = ['prompt', 'setPrompt', 'getPrompt', 'write', 'pause', 'resume', 'line', 'cursor', 'history', 'terminal',
  'input', 'output', 'getCursorPos', 'removeAllListeners', 'listeners', 'listenerCount', 'prependListener', 'eventNames'];

/** readline の、まだ用意していない名前（createInterface のほか） */
const UNSUPPORTED_READLINE = ['Interface', 'clearLine', 'clearScreenDown', 'cursorTo', 'moveCursor', 'emitKeypressEvents', 'promises'];

/** process.stdin の、まだ用意していない名前（resume・setEncoding のほか） */
const UNSUPPORTED_STDIN = ['on', 'once', 'off', 'addListener', 'removeListener', 'read', 'pipe', 'pause', 'isTTY', 'fd', 'setRawMode',
  'readable', 'destroy', 'unpipe'];

/** readline の行の終わり（\r\n・\n・\r） */
const LINE_END = /\r\n|\n|\r/;

/**
 * readline と process.stdin を作る（実行ごと）
 * @param {import('./interpreter.js').Interpreter} interp interp.stdin（まだ読んでいない入力）と emit（出力）を使う
 * @param {{ defineUnsupported: Function, stdout: object, received: (v: any) => string }} opts stdout は process.stdout、received は Node の「Received …」
 * @returns {{ readline: object, stdin: object, io: { pending: () => boolean, poll: (after: () => void) => void } }}
 */
export function makeReadline(interp, { defineUnsupported, stdout, received }) {
  /** 入力を待っている Interface（作った順） */
  const open = [];

  const named = (f, name, params) => {
    Object.defineProperty(f, 'name', { value: name });
    setSource(f, `function ${name}(${params}) { [native code] }`);
    return f;
  };

  // process.stdin（Node の ReadStream。コンストラクターは利用者に見せない）
  function ReadStream() {}
  const stdin = new ReadStream();
  const stdinMethods = {
    resume: named(function resume() { return this; }, 'resume', ''),
    setEncoding: named(function setEncoding() { return this; }, 'setEncoding', 'encoding'),
  };
  for (const k of Object.keys(stdinMethods)) {
    Object.defineProperty(ReadStream.prototype, k, { value: stdinMethods[k], writable: true, enumerable: false, configurable: true });
  }
  defineUnsupported(ReadStream.prototype, UNSUPPORTED_STDIN, 'process.stdin.');

  // Interface（readline.Interface。コンストラクターは利用者に見せない）
  function Interface() {}
  const STATE = new WeakMap();
  const state = (self, what) => {
    const st = STATE.get(self);
    if (!st) throw new TypeError(`${what} called on incompatible receiver`);
    return st;
  };

  const addListener = (self, type, listener, once) => {
    const st = state(self, 'on');
    if (typeof listener !== 'function') {
      throw withCode(new TypeError(`The "listener" argument must be of type function. Received ${received(listener)}`), 'ERR_INVALID_ARG_TYPE');
    }
    if (!st.events.has(type)) st.events.set(type, []);
    st.events.get(type).push({ listener, once });
    return self;
  };
  const removeListener = (self, type, listener) => {
    const list = state(self, 'off').events.get(type);
    if (list) {
      const i = list.findLastIndex(e => e.listener === listener);
      if (i >= 0) list.splice(i, 1);
    }
    return self;
  };
  const emit = (self, type, args) => {
    const list = state(self, 'emit').events.get(type);
    if (!list || list.length === 0) return false;
    for (const e of [...list]) {
      if (e.once) {
        const i = list.indexOf(e);
        if (i >= 0) list.splice(i, 1);
      }
      Reflect.apply(e.listener, self, args);
    }
    return true;
  };

  /** 1 行を届ける（question を待っていれば、その関数に。本物の kOnLine） */
  const onLine = (rl, st, line) => {
    if (st.question) {
      const cb = st.question;
      st.question = null;
      cb(line);
    } else {
      emit(rl, 'line', [line]);
    }
  };

  const close = (rl, st) => {
    if (st.closed) return;
    st.closed = true;
    const i = open.indexOf(rl);
    if (i >= 0) open.splice(i, 1);
    emit(rl, 'close', []);
  };

  const methods = {
    on(type, listener) { return addListener(this, type, listener, false); },
    addListener(type, listener) { return addListener(this, type, listener, false); },
    once(type, listener) { return addListener(this, type, listener, true); },
    off(type, listener) { return removeListener(this, type, listener); },
    removeListener(type, listener) { return removeListener(this, type, listener); },
    emit(type, ...args) { return emit(this, type, args); },
    close() { close(this, state(this, 'close')); },
    question(query, options, cb) {
      const st = state(this, 'question');
      const callback = typeof options === 'function' ? options : cb;
      if (typeof callback !== 'function') return;
      if (st.closed) {
        throw withCode(new Error('readline was closed'), 'ERR_USE_AFTER_CLOSE');
      }
      // 本物と同じく、答えを待っている間に聞き直すと、前の問いをもう一度書くだけ（新しい関数は使わない）
      if (!st.question) {
        st.prompt = String(query);
        st.question = callback;
      }
      if (st.output) interp.emit('write', st.prompt);
    },
    [Symbol.asyncIterator]() {
      const st = state(this, '[Symbol.asyncIterator]');
      st.iterator ??= makeIterator(this);
      return st.iterator;
    },
  };
  for (const k of Reflect.ownKeys(methods)) {
    const f = methods[k];
    if (typeof k === 'string') named(f, k, '');
    else setSource(f, 'function [Symbol.asyncIterator]() { [native code] }');
    Object.defineProperty(Interface.prototype, k, { value: f, writable: true, enumerable: false, configurable: true });
  }
  defineUnsupported(Interface.prototype, UNSUPPORTED_INTERFACE, 'readline.Interface.');

  /**
   * for await の取り出し役（本物の events.on(rl, 'line', { close: ['close'] })）：届いた行をためておき、next() のたびに 1 つずつ渡す。
   * 'close' の後は、ためた行を渡し終えたら終わり。return()（for await の break）は行を受け取るのをやめるだけ（Interface は閉じない。本物と同じ）
   */
  function makeIterator(rl) {
    const { Promise: P, capability } = interp.promise;
    const buffered = [];
    const waiting = [];
    let finished = false;
    const result = (value, done) => ({ value, done });
    const resolved = (v) => { const c = capability(P); c.resolve(v); return c.promise; };
    const onLineEvent = (line) => {
      if (waiting.length > 0) waiting.shift().resolve(result(line, false));
      else buffered.push(line);
    };
    const stop = () => {
      finished = true;
      removeListener(rl, 'line', onLineEvent);
      removeListener(rl, 'close', stop);
      for (const c of waiting.splice(0)) c.resolve(result(undefined, true));
    };
    addListener(rl, 'line', onLineEvent, false);
    addListener(rl, 'close', stop, false);
    const iterator = {
      next() {
        if (buffered.length > 0) return resolved(result(buffered.shift(), false));
        if (finished) return resolved(result(undefined, true));
        const c = capability(P);
        waiting.push(c);
        return c.promise;
      },
      return() {
        stop();
        return resolved(result(undefined, true));
      },
      [Symbol.asyncIterator]() { return this; },
    };
    return iterator;
  }

  const createInterface = (input, output) => {
    let opts = input;
    if (input === stdin) opts = { input, output };
    if (opts === null || typeof opts !== 'object' || opts.input !== stdin) {
      throw new JSUnsupportedError('readline.createInterface の input（process.stdin のほか）', null,
        'readline.createInterface with an input other than process.stdin');
    }
    if (opts.output != null && opts.output !== stdout) {
      throw new JSUnsupportedError('readline.createInterface の output（process.stdout のほか）', null,
        'readline.createInterface with an output other than process.stdout');
    }
    const rl = new Interface();
    STATE.set(rl, { events: new Map(), closed: false, question: null, prompt: '> ', output: opts.output != null, rest: '', received: false, iterator: null });
    open.push(rl);
    return rl;
  };
  named(createInterface, 'createInterface', 'input, output, completer, terminal');
  const readline = { createInterface };
  defineUnsupported(readline, UNSUPPORTED_READLINE, 'readline.');

  /**
   * イベントループの I/O の段：まだ入力を受け取っていない Interface に、入力を届ける。
   * 1. 改行で終わる行を続けて届ける（本物の 'data'）→ マイクロタスク
   * 2. 改行のない最後の行と 'close'（本物の 'end'）→ マイクロタスク
   */
  const io = {
    pending: () => open.some(rl => !STATE.get(rl).received),
    poll(after) {
      const targets = open.filter(rl => !STATE.get(rl).received);
      const text = interp.stdin;
      interp.stdin = '';
      for (const rl of targets) {
        const st = STATE.get(rl);
        st.received = true;
        const lines = text.split(LINE_END);
        st.rest = lines.pop();
        // 途中で close しても、同じまとまりの残りの行は届く（本物と同じ）
        for (const line of lines) onLine(rl, st, line);
      }
      after();
      for (const rl of targets) {
        const st = STATE.get(rl);
        if (st.closed) continue;
        if (st.rest !== '') onLine(rl, st, st.rest);
        close(rl, st);
      }
      after();
    },
  };

  return { readline, stdin, io };
}
