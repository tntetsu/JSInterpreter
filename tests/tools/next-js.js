/**
 * next-js.js — 新しい JS 版（src/engine/）で動かした結果（違いの一覧の片方。ADR-103）
 *
 * 結果の形は node-oracle.js の runNodeReal と同じ（{ logs, error }）に、トレース（trace）を足したもの。
 * 例外の文面は、本物と同じ英語の文面（messageEn・例外の message）で比べる。
 */
import { JSDebugger, ExecutionError } from '../../src/engine/debugger.js';
import { uncaughtLoc } from '../../src/engine/errors.js';
import { thrownFunctionText } from '../../src/engine/host-errors.js';
import { Interpreter } from '../../src/engine/interpreter.js';
import { parse } from '../../src/engine/parse.js';

/** 捕まえなかった例外を、本物の側（node-oracle.js の describe）と同じ形にする */
export function describeError(e) {
  if (e instanceof Error) {
    const line = e.loc?.line ?? uncaughtLoc(e)?.line ?? null;
    if (e.message.startsWith('[MaxSteps]')) return { name: e.name, message: e.message.replace(/^\[MaxSteps\]\s*/, ''), line: null };
    return { name: e.name, message: e.messageEn ?? e.message, line };
  }
  return { name: null, message: thrownFunctionText(e) ?? String(e), line: null };
}

/** トレースに、同期の部分の最後のイベントの番号を添える（state-changes.js がジョブを見分ける。数えない欄にする） */
function withSyncEnd(trace, syncEnd) {
  if (trace && syncEnd !== null && syncEnd !== undefined) Object.defineProperty(trace, 'syncEnd', { value: syncEnd });
  return trace;
}

/**
 * @param {string} src
 * @param {{ maxSteps?: number, stdin?: string }} [opts] stdin：標準入力（例と同じ名前の tests/cases/*.stdin）
 * @returns {{ logs: {level: string, text: string}[], error: {name: string|null, message: string, line: number|null}|null, trace: object[] }}
 */
export function runNext(src, { maxSteps = 100_000, stdin } = {}) {
  try {
    const d = new JSDebugger(src, { maxSteps, stdin });
    return { logs: d.output, error: null, trace: withSyncEnd(d.trace, d.syncEnd) };
  } catch (e) {
    if (e instanceof ExecutionError) {
      // Error でない値の文字列は、エンジンが記録しながら作ったもの（P5-016。ここで String(e) をもう一度呼ぶと、利用者の toString が 2 度動く）
      const error = e.thrownTextError ? describeError(e.thrownTextError) : e.thrownText != null ? { name: null, message: e.thrownText, line: null } : describeError(e.cause);
      return { logs: e.partialOutput, error, trace: withSyncEnd(e.partialTrace, e.syncEnd) };
    }
    return { logs: [], error: describeError(e), trace: [] };   // 構文エラー（JSSyntaxError）
  }
}

/**
 * 記録しないで動かす（HAR-003）。出力と例外だけを比べるテスト（engine-eval の compareTest）が使う。
 * 記録（JSDebugger）はイベントごとにスコープを写すので、深い再帰（呼び出しの深さの上限 3000）では写す量が深さの 2 乗で増え、
 * 1 例に 1 分かかる。記録しなければ 1 秒足らず。
 * steps は評価の回数。limited は評価の回数の上限（maxSteps）で止まったこと（呼んだ側は、記録して動かし直す）
 * @param {string} src
 * @param {{ maxSteps?: number, stdin?: string }} [opts]
 * @returns {{ logs: {level: string, text: string}[], error: object|null, steps: number, limited: boolean }}
 */
export function runPlain(src, { maxSteps = 10_000_000, stdin } = {}) {
  let interp;
  try {
    interp = new Interpreter(parse(src), src, { maxSteps, stdin });
  } catch (e) {
    return { logs: [], error: describeError(e), steps: 0, limited: false };   // 構文エラー（JSSyntaxError）
  }
  try {
    interp.run();
    return { logs: interp.output, error: null, steps: interp.steps, limited: false };
  } catch (e) {
    const limited = e instanceof Error && e.message.startsWith('[MaxSteps]');
    let error;
    // 文字列にできない値（Object.create(null)）の拒否は、文字列にする所の TypeError を結果にする（runNext の ExecutionError と同じ。本物もこの文面）
    try { error = describeError(e); } catch (e2) { error = describeError(e2); }
    return { logs: interp.output, error, steps: interp.steps, limited };
  }
}
