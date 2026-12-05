/**
 * errors.js — 新しいエンジンのエラー（Phase 0 のスパイク。ADR-101）
 *
 * 構文エラーは、本物（Node・V8）と同じ英語の文面（messageEn）と、初学者向けの日本語の説明（message）を対にする。
 * loc は 1 始まりの行・桁（今の JS 版と同じ）。
 */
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
