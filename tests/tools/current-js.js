/**
 * current-js.js — 今の JS 版（src/interpreter/。master と同じ）で動かした結果（違いの一覧の片方。ADR-103）
 *
 * 結果の形は node-oracle.js の runNodeReal と同じ（{ logs, error }）に、トレース（trace）を足したもの。
 * 今の JS 版は console.log をホストの console にも出すので、動かす間だけ止める。
 */
import { JSDebugger, ExecutionError } from '../../src/interpreter/debugger.js';

/** 今の JS 版の例外の文面の頭（[Runtime] 3:1: ・[Parser] 1:5: など）を外す */
const stripPrefix = (m) => String(m).replace(/^\[\w+\]\s*(\d+:\d+:\s*)?/, '');

/**
 * @param {string} src
 * @param {{ maxSteps?: number }} [opts]
 * @returns {{ logs: {level: string, text: string}[], error: {name: string|null, message: string, line: number|null}|null, trace: object[] }}
 */
export function runCurrent(src, { maxSteps = 100_000 } = {}) {
  const saved = {};
  for (const k of ['log', 'info', 'debug', 'warn', 'error']) { saved[k] = console[k]; console[k] = () => {}; }
  try {
    const d = new JSDebugger(src, { maxSteps });
    return { logs: d.consoleLogs.map(l => ({ level: l.level, text: l.text })), error: null, trace: d.trace };
  } catch (e) {
    if (e instanceof ExecutionError) {
      const c = e.cause;
      return {
        logs: (e.partialConsoleLogs ?? []).map(l => ({ level: l.level, text: l.text })),
        error: { name: c?.name ?? null, message: stripPrefix(c?.message ?? e.message), line: c?.loc?.line ?? null },
        trace: e.partialTrace ?? [],
      };
    }
    // 構文エラー（ParseError・LexError）はトレースの前に投げられる
    return { logs: [], error: { name: e.name ?? null, message: stripPrefix(e.message), line: e.line ?? null }, trace: [] };
  } finally {
    Object.assign(console, saved);
  }
}
