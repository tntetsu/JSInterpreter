/**
 * debugger.js — 新しいエンジンのステップ実行 API（今の JS 版の JSDebugger と同じ形。ADR-102）
 *
 * コンストラクターでプログラムを最後まで動かして記録し（オムニシエント・デバッグ。ADR-001）、ステップ操作は共通コアの TraceDebugger が行う。
 * 構文エラーは JSSyntaxError（errors.js）をそのまま投げる。実行時に捕まえなかった例外は、共通コアの ExecutionError に包んで投げる
 * （cause が例外の値。日本語の説明は messageJa、出力は partialOutput）。
 *
 * まだ扱わないもの：DOM（options.dom。今の JS 版の仮想 DOM は Phase 5 の後）
 */
import { parse } from './parse.js';
import { Interpreter } from './interpreter.js';
import { errorInfo } from './errors.js';
import { Recorder, TraceDebugger, ExecutionError, finalizePartialTrace, createCloner } from '../core/index.js';

/** humanStep の停止点の計算に使う、JS のノード型の役割（今の JS 版と同じ） */
export const JS_NODE_CATEGORIES = Object.freeze({
  stopOnExit: ['VariableDeclaration', 'AssignmentExpression', 'UpdateExpression', 'ReturnStatement', 'ThrowStatement'],
  call:       ['CallExpression'],
  block:      ['BlockStatement'],
  branch:     ['IfStatement', 'ConditionalExpression'],
  condLoop:   ['WhileStatement', 'DoWhileStatement'],
  forLoop:    ['ForStatement'],
  forInit:    ['VariableDeclaration'],
  exprStmt:   ['ExpressionStatement'],
});

/**
 * 変数の写しの作り方（共通コアの deepClone に足す）：
 * - 配列は穴（empty）と長さを残す（違いの一覧の D-008）
 * - 中身を持たない（[object Object] の）オブジェクトは、プロトタイプを残して写す（関数で作ったインスタンスの名前が見える）
 * - getter・setter は呼ばない（写しが利用者のコードを動かさない）。代わりに { __type__: 'Accessor', get, set } の印を置く
 * - それ以外（Map・Date など、ホストの中身を持つもの）は参照のまま（Phase 2 の項目）
 */
export const snapshotClone = createCloner((val, clone, seen) => {
  if (Array.isArray(val)) {
    const c = new Array(val.length);
    seen.set(val, c);
    for (let i = 0; i < val.length; i++) if (i in val) c[i] = copyProperty(val, i, clone);
    return c;
  }
  const tag = Object.prototype.toString.call(val);
  if (tag !== '[object Object]' && tag !== '[object Arguments]') return undefined;   // arguments も、getter を呼ばずに写す
  const c = Object.create(Object.getPrototypeOf(val));
  seen.set(val, c);
  for (const k of Object.keys(val)) c[k] = copyProperty(val, k, clone);
  return c;
});

function copyProperty(obj, key, clone) {
  const d = Object.getOwnPropertyDescriptor(obj, key);
  if ('value' in d) return clone(d.value);
  return { __type__: 'Accessor', get: d.get !== undefined, set: d.set !== undefined };
}

export class JSDebugger extends TraceDebugger {
  static nodeCategories = JS_NODE_CATEGORIES;

  /**
   * @param {string} source
   * @param {{ maxSteps?: number }} [options] maxSteps：記録するイベントの数の上限（既定 10 万。今の JS 版と同じ）
   */
  constructor(source, options = {}) {
    const maxSteps = options.maxSteps ?? 100_000;
    const ast = parse(source);
    const recorder = new Recorder(maxSteps, { clone: snapshotClone, formatLog: s => s });
    const interp = new Interpreter(ast, source, { recorder });
    try {
      interp.run();
    } catch (err) {
      const tr = finalizePartialTrace(recorder.trace);
      const e = new ExecutionError(err, source, tr, ast, recorder.consoleLogs);
      e.messageJa = errorInfo(err)?.messageJa ?? null;
      e.partialOutput = interp.output;
      throw e;
    }
    super({ source, trace: recorder.trace, ast, consoleLogs: recorder.consoleLogs, maxSteps });
    /** 出力（console の呼び出し・process.stdout.write ごと。比べる道具が使う） */
    this.output = interp.output;
  }
}

export { ExecutionError };
