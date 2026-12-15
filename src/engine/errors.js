/**
 * errors.js — 新しいエンジンのエラー（Phase 0 のスパイク。ADR-101）
 *
 * 構文エラーは、本物（Node・V8）と同じ英語の文面（messageEn）と、初学者向けの日本語の説明（message）を対にする。
 * loc は 1 始まりの行・桁（今の JS 版と同じ）。
 */
import { touchesProxy } from './proxy.js';

export class JSSyntaxError extends Error {
  constructor(message, loc, messageEn) {
    super(message);
    this.name = 'SyntaxError';
    this.loc = loc;
    this.messageEn = messageEn;
  }
}

/** Lezer の文法では読めるが、このエンジンがまだ扱わない構文 */
export class JSUnsupportedError extends JSSyntaxError {
  constructor(what, loc, whatEn = what) {
    super(`${what} はまだ対応していません`, loc, `${whatEn} is not supported yet`);
    this.name = 'UnsupportedError';
  }
}

/**
 * 実行時の例外（ADR-102 の決定 4）。利用者の try … catch が受け取る値はホストの例外（TypeError など）そのもの
 * （e.name・e.message は本物と同じ英語）。日本語の説明と場所は、利用者に見えないように WeakMap に置く。
 */
const INFO = new WeakMap();   // 例外 → { messageJa, loc, created, stack, job }（created は作った場所。ADR-105 の決定 7・P4-004。stack・job は P5-007）

/** 例外の日本語の説明と場所（評価器が作った例外・利用者が new Error で作った例外。ほかは null） */
export function errorInfo(e) {
  return (e !== null && typeof e === 'object' && INFO.get(e)) || null;
}

/**
 * 例外に場所を付ける（もう付いていれば変えない。場所のないもの（組み込みから呼ばれて、呼んだ所がまだ分からない）には付ける）。
 * stack も「名前: 文面」と場所にする（ホストの評価器の場所を見せない）
 */
export function attachLoc(e, loc, messageJa = null) {
  if (!(e instanceof Error)) return e;
  const info = INFO.get(e);
  if (info) {
    info.loc ??= loc;
    info.created ??= loc;
    return e;
  }
  const stack = `${e.name}: ${e.message}`;
  INFO.set(e, { messageJa, loc, created: loc, stack, job: false });
  Object.defineProperty(e, 'stack', { value: stack, writable: true, configurable: true, enumerable: false });
  return e;
}

/** 例外を投げた場所を覚える（本物は、捕まえなかった例外の行を、最後に投げた所にする） */
export function setThrowLoc(e, loc) {
  if (touchesProxy(e) || !(e instanceof Error)) return;   // 投げた Proxy は罠を呼ばない（P7-009）
  const info = INFO.get(e);
  if (info) info.loc = loc;
  else attachLoc(e, loc);
}

/**
 * ジョブ（マイクロタスク・タイマー）から出た例外・捕まえなかった拒否の場所を、作った場所にする（ADR-105 の決定 7・P4-004）。
 * 本物の Node は、同期の部分から出た例外は最後に投げた行を見せるが、ジョブから出た例外は stack の行（例外を作った行）を見せる
 * （await で受けて投げ直した例外・前に作っておいた例外を投げたときに違う）
 */
export function useCreatedLoc(e) {
  const info = errorInfo(e);
  if (!info) return;
  info.loc = info.created;   // 組み込みの中で作った例外（Promise.any の AggregateError）は、行がない
  info.job = true;
}

/**
 * 捕まえなかった例外の、画面に見せる場所（P5-007）。本物の Node の行は stack から出る：
 * - 同期の部分：Node が stack の頭に投げた所（main.js:行）を書き足す。stack が書き換えられるデータのプロパティでなければ
 *   （delete e.stack・getter にした）書き足せず、行がない
 * - ジョブ：stack の中の行（作った所）。stack を作ったときのものから変えた（消した・別の文字列にした）ら、行がない
 */
export function uncaughtLoc(e) {
  const info = errorInfo(e);
  if (!info) return null;
  const d = Object.getOwnPropertyDescriptor(e, 'stack');
  const ok = d !== undefined && 'value' in d && (info.job ? d.value === info.stack : d.writable);
  return ok ? info.loc : null;
}

/**
 * 評価器が投げる例外を作る
 * @param {ErrorConstructor} Ctor TypeError・ReferenceError・RangeError など
 * @param {string} en 本物（V8）と同じ英語の文面
 * @param {string} ja 初学者向けの日本語の説明
 * @param {{line: number, column: number}} loc
 */
export function runtimeError(Ctor, en, ja, loc) {
  return attachLoc(new Ctor(en), loc, ja);
}
