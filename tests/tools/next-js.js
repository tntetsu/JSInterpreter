/**
 * next-js.js — 新しい JS 版（src/engine/）で動かした結果（違いの一覧の片方。ADR-103）
 *
 * 結果の形は node-oracle.js の runNodeReal と同じ（{ logs, error }）に、トレース（trace）を足したもの。
 * 例外の文面は、本物と同じ英語の文面（messageEn・例外の message）で比べる。
 */
import { JSDebugger, ExecutionError } from '../../src/engine/debugger.js';
import { errorInfo } from '../../src/engine/errors.js';

/** 捕まえなかった例外を、本物の側（node-oracle.js の describe）と同じ形にする */
export function describeError(e) {
  if (e instanceof Error) {
    const line = e.loc?.line ?? errorInfo(e)?.loc?.line ?? null;
    if (e.message.startsWith('[MaxSteps]')) return { name: e.name, message: e.message.replace(/^\[MaxSteps\]\s*/, ''), line: null };
    return { name: e.name, message: e.messageEn ?? e.message, line };
  }
  return { name: null, message: String(e), line: null };
}

/**
 * @param {string} src
 * @param {{ maxSteps?: number }} [opts]
 * @returns {{ logs: {level: string, text: string}[], error: {name: string|null, message: string, line: number|null}|null, trace: object[] }}
 */
export function runNext(src, { maxSteps = 100_000 } = {}) {
  try {
    const d = new JSDebugger(src, { maxSteps });
    return { logs: d.output, error: null, trace: d.trace };
  } catch (e) {
    if (e instanceof ExecutionError) return { logs: e.partialOutput, error: describeError(e.cause), trace: e.partialTrace };
    return { logs: [], error: describeError(e), trace: [] };   // 構文エラー（JSSyntaxError）
  }
}
