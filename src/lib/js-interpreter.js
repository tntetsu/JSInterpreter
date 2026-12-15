/**
 * js-interpreter.js — インタープリター単体の配布物（js-interpreter）の入口（ADR-107 の B8。PyVisualizer の multilang-plan.md 8 節の決めごと 2〜5・8）
 *
 * ここから export するものだけを約束する（docs/library.md）。export の名前は Python・Java・C/C++・Go と同じ
 * （run・createDebugger・toJSON・repr・typeName・traceToJSON・VERSION・BUILD）。エンジンの内部（JSDebugger・Interpreter・値の表）は
 * 直接は公開しない。画面（JSVisualizer）は今までどおりエンジンを直接使う。
 *
 *   import { run, createDebugger, toJSON } from './js-interpreter.js';
 *   const result = run('const x = 1 + 2;\nconsole.log(x);\n');
 *   result.status   // 'ok'
 *   result.output   // ['3']
 *   result.trace    // ノードの enter・exit のイベントの配列
 *
 * error.type（JS に固有の決めごと）：
 * - 構文エラーは 'SyntaxError'、エンジンがまだ扱わない構文は 'UnsupportedError'（どちらも status は 'syntax-error'）
 * - 捕まえなかった例外は、その例外の名前（'TypeError'・'RangeError'・利用者のクラスの名前など）。
 *   まだ用意していない組み込み（require('http') など）は 'UnsupportedError'（そこまでのトレースを付けて 'runtime-error'）
 * - Error でない値を投げた・拒否したまま（throw 1）は 'Throw'。値は error.value に toJSON の形で
 */
import { joinConsoleLines } from '../core/index.js';
import { JSDebugger, ExecutionError } from '../engine/debugger.js';
import { JSSyntaxError, JSUnsupportedError } from '../engine/errors.js';
import { createEncoder, toJSON } from './to-json.js';
import { touchesProxy } from '../engine/proxy.js';
import { VERSION } from './version.js';

export { VERSION };
export { toJSON, repr, typeName } from './to-json.js';

/* global __JS_INTERPRETER_BUILD__ */
/**
 * 作ったときの情報。配布物では scripts/build-lib.mjs が埋める（共通コアのタグ・コミット、このリポジトリのコミット）。
 * ソースから直接使ったときは source: true
 */
export const BUILD = Object.freeze(typeof __JS_INTERPRETER_BUILD__ !== 'undefined'
  ? __JS_INTERPRETER_BUILD__
  : { version: VERSION, core: null, coreCommit: null, commit: null, source: true });

/** トレース → 流れを動かし始めた・再開した所（JSDebugger の「人」の単位の停止点が使う。結果の形には出さない） */
const RESUMES = new WeakMap();

const getOwn = Object.getOwnPropertyDescriptor;

/** 例外の名前（プロトタイプの鎖の name のデータの欄。ゲッターは呼ばない） */
function errorName(e) {
  for (let p = e; p !== null; p = Object.getPrototypeOf(p)) {
    const d = getOwn(p, 'name');
    if (d) return typeof d.value === 'string' ? d.value : 'Error';
  }
  return 'Error';
}

/** 例外の英語の文面（message のデータの欄。ゲッターは呼ばない） */
function errorMessage(e) {
  const d = getOwn(e, 'message');
  return d && typeof d.value === 'string' ? d.value : '';
}

/**
 * @typedef {Object} RunResult
 * @property {'ok'|'syntax-error'|'runtime-error'|'step-limit'|'internal-error'} status
 * @property {string} source
 * @property {Object[]} trace         イベントの配列（エラーのときは止まるまで）
 * @property {string[]} output        出力の行（console.log・console.error・process.stdout.write）
 * @property {{atIndex: number, level: string, text: string, eol?: boolean}[]} consoleLogs  出力の断片（atIndex は出力したイベントの位置）
 * @property {{type: string|null, message: string, line: number|null, column: number|null, value?: any}|null} error
 */

/**
 * JS のプログラム（ブラウザの <script> と同じスクリプトとして読む）を最後まで（またはエラーで止まるまで）実行し、トレースを返す。
 * JS のエラーでは投げない。
 * @param {string} source
 * @param {{maxSteps?: number, stdin?: string, lang?: 'en'|'ja'}} [options]
 *   maxSteps：記録するイベントの数の上限（既定 100,000）。stdin：require('fs').readFileSync('/dev/stdin', 'utf8')・readline が読む文字列。
 *   lang：エラーメッセージの言語（既定 'en'。本物の Node と同じ文面。'ja' は初学者向けの日本語の説明）
 * @returns {RunResult}
 */
export function run(source, { maxSteps = 100_000, stdin = '', lang = 'en' } = {}) {
  if (typeof source !== 'string') throw new TypeError('run(source): source must be a string');
  if (lang !== 'en' && lang !== 'ja') throw new TypeError("run(source, { lang }): lang must be 'en' or 'ja'");
  const result = (status, trace, consoleLogs, error) => ({
    status, source, trace, output: joinConsoleLines(consoleLogs).flatMap(l => l.text.split('\n')), consoleLogs, error,
  });
  const err = (type, en, ja, loc) => ({ type, message: lang === 'en' ? en : ja ?? en, line: loc?.line ?? null, column: loc?.column ?? null });
  let d;
  try {
    d = new JSDebugger(source, { maxSteps, stdin });
  } catch (e) {
    if (e instanceof JSSyntaxError) return result('syntax-error', [], [], err(e.name, e.messageEn, e.message, e.loc));
    if (!(e instanceof ExecutionError)) {
      return result('internal-error', [], [], { type: null, message: String(e?.message ?? e), line: null, column: null });
    }
    const cause = e.cause;
    const opaque = touchesProxy(cause);   // 投げた Proxy は instanceof で罠を呼ばない（P7-009）
    const trace = e.partialTrace ?? [];
    const logs = e.partialConsoleLogs ?? [];
    if (!opaque && cause instanceof RangeError && /^\[MaxSteps\]/.test(cause.message)) {
      return result('step-limit', trace, logs,
        err(null, `Execution stopped: exceeded the maximum of ${maxSteps.toLocaleString('en-US')} steps`, e.message, null));
    }
    if (!opaque && cause instanceof JSUnsupportedError) return result('runtime-error', trace, logs, err(cause.name, cause.messageEn, cause.message, e.loc));
    if (!opaque && cause instanceof Error) {
      const en = errorMessage(cause);
      return result('runtime-error', trace, logs, err(errorName(cause), en, e.messageJa ?? en, e.loc));
    }
    // Error でない値：文面はエンジンが記録しながら作った String(値)（P5-016。ここで利用者の toString をもう一度呼ばない）
    const text = e.thrownTextError ? errorMessage(e.thrownTextError) : e.thrownText ?? '';
    const error = err('Throw', text, text, null);
    error.value = toJSON(cause);
    return result('runtime-error', trace, logs, error);
  }
  RESUMES.set(d.trace, d._resumes);
  return result('ok', d.trace, d.consoleLogs, null);
}

/**
 * run() の結果から、ステップ実行の道具を作る（エラーで止まったトレースでも作れる）。
 * 約束する操作：stepIn・stepOver・stepOut・stepBack・humanStep・humanStepBack・continue(breakpoints)・getCurrentEvent・
 * getVariables・getCallStack・getConsoleOutput・isDone、読むだけの cursor・trace（docs/library.md）
 * @param {RunResult} result
 */
export function createDebugger(result) {
  if (!result || !Array.isArray(result.trace)) throw new TypeError('createDebugger(result): pass the result of run()');
  const dbg = JSDebugger.fromTrace(result.source, result.trace, null, result.consoleLogs ?? []);
  dbg._resumes = RESUMES.get(result.trace) ?? [];
  return dbg;
}

/** 呼び出しの欄 */
const frameJSON = (encode) => (f) => ({ name: f.name, loc: f.loc ?? null, callId: f.callId ?? null, args: (f.args ?? []).map(encode) });

/**
 * トレース全体を JSON にできる形にする（学習ログに保存する用）。値は toJSON の形。
 * 同じイベントの中で同じ物を指す所は id と ref でそろえる（イベントをまたいだ同一性は書かない）
 * @param {Object[]} trace
 * @param {{env?: boolean, flows?: boolean}} [options] env：false で各イベントの変数（env）を省く。
 *   flows：false で各イベントの流れの写し（flows）を省く（どちらも既定 true。流れはジェネレーター・async 関数）
 * @returns {Object[]}
 */
export function traceToJSON(trace, { env = true, flows = true } = {}) {
  return trace.map((ev) => {
    const hasValue = ev.phase === 'exit' && ev.value !== undefined;
    const envs = env ? ev.env ?? [] : [];
    const encode = createEncoder([...envs.flatMap(s => Object.values(s)), ...ev.callStack.flatMap(f => f.args ?? []), ...(hasValue ? [ev.value] : [])]);
    const frame = frameJSON(encode);
    const out = {
      phase: ev.phase,
      nodeType: ev.nodeType,
      loc: ev.loc,
      end: ev.end ?? null,
      depth: ev.depth,
      callDepth: ev.callDepth,
      callStack: ev.callStack.map(frame),
      matchIdx: ev.matchIdx,
    };
    if (env) out.env = envs.map(s => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, encode(v)])));
    if (hasValue) out.value = encode(ev.value);
    if (ev.flow != null) out.flow = ev.flow;
    if (flows && ev.flows) {
      out.flows = ev.flows.map(f => ({
        id: f.id, name: f.name, kind: f.kind, state: f.state, wait: f.wait ?? null, createdAt: f.createdAt ?? null,
        loc: f.loc ?? null, callStack: f.callStack ? f.callStack.map(frame) : null,
      }));
    }
    return out;
  });
}
