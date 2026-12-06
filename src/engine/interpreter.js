/**
 * interpreter.js — 新しいエンジンの評価器（ジェネレーター＋トランポリン。値はホストの JS の値。ADR-102）
 *
 * 形：
 * - ev(node, env) はジェネレーター。子の評価は `yield this.ev(子, env)`（共通コアの drive・Trampoline が JS のスタックを使わずに回す）。
 *   `yield*` は使わない（深い再帰で JS のスタックがあふれる）
 * - 記録は共通コアの Recorder.enter()・exit()。return・break・continue は合図（ReturnSignal など）を投げ、ev が exit を記録してから投げ直す。
 *   例外は exit を記録しない（Recorder の約束。今の JS 版・GoVisualizer と同じ）
 * - 値はホストの値そのもの。利用者の関数は、ホストの関数（FUNCS で AST と閉包の環境を引ける）。評価器から呼ぶときは同じトランポリンに積み、
 *   組み込み（Array.prototype.map など）から呼ばれたときだけ入れ子の drive で動かす（ADR-102 の決定 2）
 * - 例外は、本物（V8）と同じ英語の文面のホストの例外（TypeError など）。日本語の説明と場所は errors.js の errorInfo（決定 4）
 * - strict のモードと strict でないモードを、スコープの印（Env.strict）で分ける（決定 7）
 *
 * まだ扱わないもの（扱うと JSUnsupportedError。違いの一覧の D-013）：クラス・ジェネレーター・async／await・Promise・setTimeout・
 * タグ付きテンプレート・with・import／export など。進捗（docs/progress.md）の項目で足していく。
 */
import { drive, ReturnSignal, BreakSignal, ContinueSignal } from '../core/index.js';
import { Env, TDZ } from './environment.js';
import { format, inspect } from './inspect.js';
import { JSUnsupportedError, runtimeError, attachLoc, setThrowLoc } from './errors.js';

/**
 * 呼び出しの深さの上限（違いの一覧の D-005：本物は約 1 万段。記録が大きくなりすぎないように浅くする。GoVisualizer と同じ 3,000）
 */
export const MAX_CALL_DEPTH = 3000;

/** 利用者の関数（ホストの関数）→ { node, closure, name, strict, kind: 'function'|'arrow'|'method' } */
const FUNCS = new WeakMap();

/** 利用者の関数の種類と名前（inspect が使う。利用者の関数でなければ null） */
export function functionInfo(f) {
  const info = FUNCS.get(f);
  return info ? { kind: 'function', name: f.name } : null;
}

class Break extends BreakSignal { constructor(label) { super(); this.label = label; } }
class Continue extends ContinueSignal { constructor(label) { super(); this.label = label; } }
const isSignal = (e) => e instanceof ReturnSignal || e instanceof BreakSignal || e instanceof ContinueSignal;

/** 利用者の try … catch で捕まえない例外（ステップ数の上限・まだ扱わない構文・評価器の誤り） */
export function isFatal(e) {
  return e instanceof JSUnsupportedError
    || (e instanceof RangeError && e.message.startsWith('[MaxSteps]'))
    || (e instanceof Error && e.message.startsWith('評価器の誤り'));
}

/** 省略可能な連鎖（a?.b）が途中で終わった印。ChainExpression が undefined にする */
const SHORT = Symbol('short-circuit');

/** まだ用意していないグローバルの名前（使うと JSUnsupportedError。ReferenceError にはしない） */
const UNSUPPORTED_GLOBALS = new Set(['Promise', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask',
  'eval', 'Function', 'document', 'window', 'fetch', 'require', 'module', 'exports', 'Intl', 'structuredClone']);

/** ホストからそのまま渡す組み込み */
const HOST_GLOBALS = ['Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Math', 'JSON', 'Date', 'RegExp',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'EvalError', 'URIError',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'Reflect',
  'NaN', 'Infinity', 'undefined'];

const ERROR_CTORS = new Set([Error, TypeError, RangeError, ReferenceError, SyntaxError, EvalError, URIError]);

/** 文の並びの先頭に "use strict" があるか（ESTree の directive） */
const hasUseStrict = (body) => {
  for (const s of body) {
    if (s.type !== 'ExpressionStatement' || s.directive === undefined) return false;
    if (s.directive === 'use strict') return true;
  }
  return false;
};

/** 関数の本体（アロー関数を含み、ふつうの関数の中は除く）で arguments を使うか */
const USES_ARGUMENTS = new WeakMap();
function usesArguments(fnNode) {
  if (USES_ARGUMENTS.has(fnNode)) return USES_ARGUMENTS.get(fnNode);
  let found = false;
  const walk = (n) => {
    if (found || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.type === 'Identifier' && n.name === 'arguments') { found = true; return; }
    if (n !== fnNode && (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression')) return;
    for (const k in n) if (k !== 'loc' && k !== 'end' && k !== 'range') walk(n[k]);
  };
  walk(fnNode.params);
  walk(fnNode.body);
  USES_ARGUMENTS.set(fnNode, found);
  return found;
}

/** 宣言の形（パターン）の名前をすべて */
function patternNames(p, out = []) {
  switch (p.type) {
    case 'Identifier': out.push(p.name); break;
    case 'ArrayPattern': for (const e of p.elements) if (e) patternNames(e, out); break;
    case 'ObjectPattern': for (const q of p.properties) patternNames(q.type === 'RestElement' ? q.argument : q.value, out); break;
    case 'AssignmentPattern': patternNames(p.left, out); break;
    case 'RestElement': patternNames(p.argument, out); break;
  }
  return out;
}

/** 文の中の var の名前（関数の中には入らない）。strict でなければ、ブロックの中の関数の宣言の名前も（Annex B） */
function varNames(stmts, strict, out = []) {
  const walk = (n, topLevel) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x, topLevel); return; }
    switch (n.type) {
      case 'VariableDeclaration':
        if (n.kind === 'var') for (const d of n.declarations) patternNames(d.id, out);
        for (const d of n.declarations) walk(d.init, false);
        return;
      case 'FunctionDeclaration':
        if (!topLevel && !strict) out.push(n.id.name);
        return;
      case 'FunctionExpression': case 'ArrowFunctionExpression': case 'ClassDeclaration': case 'ClassExpression':
        return;
    }
    for (const k in n) if (k !== 'loc' && k !== 'end' && k !== 'range' && k !== 'type') walk(n[k], false);
  };
  for (const s of stmts) walk(s, true);
  return out;
}

/** 文の並びの let・const・class の名前 */
function lexicalNames(stmts) {
  const out = [];
  for (const s of stmts) {
    if (s.type === 'VariableDeclaration' && s.kind !== 'var') for (const d of s.declarations) patternNames(d.id, out);
    if (s.type === 'ClassDeclaration') out.push(s.id.name);
  }
  return out;
}

/** 値の書き方（例外の文面の中で使う。V8 の %ToString に近いもの） */
const describeValue = (v) => (typeof v === 'string' ? v : typeof v === 'symbol' ? v.toString() : String(v));

export class Interpreter {
  /**
   * @param {object} ast parse.js の ESTree
   * @param {string} source
   * @param {{ recorder?: import('../core/index.js').Recorder|null, maxSteps?: number, maxCallDepth?: number }} [opts]
   *   recorder がなければ記録しない。maxSteps は記録しないときの評価の回数の上限（記録するときは Recorder の上限）
   */
  constructor(ast, source, opts = {}) {
    this.ast = ast;
    this.source = source;
    this.rec = opts.recorder ?? null;
    this.maxSteps = opts.maxSteps ?? 0;
    this.maxCallDepth = opts.maxCallDepth ?? MAX_CALL_DEPTH;
    this.steps = 0;
    this.depth = 0;
    this.callDepth = 0;
    /** 出力（console の呼び出し・process.stdout.write ごとに { level, text }。write は level 'write'） */
    this.output = [];
    this.globalObject = this.makeGlobalObject();
    this.global = new Env(null, 'global', { strict: hasUseStrict(ast.body), thisValue: this.globalObject });
  }

  /** プログラムを最後まで動かす。捕まえなかった例外は、そのまま投げる */
  run() {
    this.hoist(this.ast.body, this.global, true);
    return drive(this.ev(this.ast, this.global));
  }

  // ─── 組み込み ───────────────────────────────────────────────────────────────

  makeGlobalObject() {
    const g = {};
    const def = (name, value) => Object.defineProperty(g, name, { value, writable: true, configurable: true, enumerable: false });
    for (const k of HOST_GLOBALS) def(k, globalThis[k]);
    def('globalThis', g);
    const out = (level) => (...args) => { this.emit(level, format(args, { fnInfo: functionInfo })); };
    def('console', { log: out('log'), info: out('info'), debug: out('debug'), warn: out('warn'), error: out('error') });
    // process.stdout.write だけを用意する（違いの一覧の D-003。田中さんの選択 (a)）
    const write = (chunk) => {
      if (chunk === null) throw new TypeError('May not write null values to stream');
      if (typeof chunk !== 'string') {
        throw new TypeError(`The "chunk" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received type ${typeof chunk} (${describeValue(chunk)})`);
      }
      this.emit('write', chunk);
      return true;
    };
    def('process', { stdout: { write } });
    return g;
  }

  /** 出力を残す（記録するときは Recorder にも。write は改行で区切る） */
  emit(level, text) {
    this.output.push({ level, text });
    if (!this.rec) return;
    if (level === 'write') this.rec.write(text);
    else this.rec.captureLog(level, [text]);
  }

  // ─── 評価の入口 ─────────────────────────────────────────────────────────────

  /** ノードを評価して記録する（すべての評価はここを通る） */
  * ev(node, env) {
    const handler = HANDLERS[node.type];
    if (!handler) throw new JSUnsupportedError(node.type, node.loc);
    if (this.maxSteps > 0 && !this.rec && ++this.steps > this.maxSteps) {
      throw new RangeError(`[MaxSteps] 実行が最大ステップ数 ${this.maxSteps.toLocaleString()} を超えたため停止しました`);
    }
    const depth = this.depth++;
    try {
      const tok = this.rec?.enter(node, env, depth, this.callDepth);
      let v;
      try {
        v = yield handler.call(this, node, env);
      } catch (e) {
        if (tok && isSignal(e)) this.rec.exit(tok, e instanceof ReturnSignal ? e : undefined);
        throw e;
      }
      if (tok) this.rec.exit(tok, v === SHORT ? undefined : v);
      return v;
    } finally {
      this.depth--;
    }
  }

  // ─── 宣言 ───────────────────────────────────────────────────────────────────

  /**
   * 文の並びの宣言を、評価の前に作る（巻き上げ）。varScope が true なら var（関数・グローバルのスコープ）も
   * - var：undefined（もうあれば変えない）
   * - 関数の宣言：関数（いちばん外・関数の本体・ブロックのどこでも、その並びのスコープに）
   * - let・const・class：まだ初期化していない印（TDZ）
   */
  hoist(stmts, env, varScope) {
    if (varScope) {
      for (const name of varNames(stmts, env.strict)) if (!env.bindings.has(name)) env.define(name, undefined);
    }
    for (const name of lexicalNames(stmts)) env.define(name, TDZ);
    for (const s of stmts) {
      if (s.type === 'FunctionDeclaration') env.define(s.id.name, this.makeFunction(s, env, s.id.name));
    }
  }

  /**
   * 宣言の形（パターン）に値を結ぶ
   * @param {'var'|'let'|'const'|'param'|'assign'} mode
   * @param {{ text?: string, param?: boolean, nested?: boolean, outerKey?: string, outerText?: string }|null} [src]
   *   値の出どころ（例外の文面に使う）：text は右の式のソース、param は引数、nested は入れ子の形（outerKey は外のプロパティの名前）
   */
  * bind(p, value, env, mode, src = null) {
    switch (p.type) {
      case 'Identifier':
        if (mode === 'assign') return yield this.assignName(p, value, env);
        if (mode === 'const') env.declareConst(p.name, value);
        else if (mode === 'var') this.setVar(p.name, value, env);
        else env.define(p.name, value);
        return undefined;
      case 'MemberExpression': {
        const obj = yield this.ev(p.object, env);
        const key = p.computed ? yield this.ev(p.property, env) : p.property.name;
        this.setMember(obj, key, value, p, env);
        return undefined;
      }
      case 'AssignmentPattern':
        if (value === undefined) value = yield this.evNamed(p.right, env, p.left.type === 'Identifier' ? p.left.name : null);
        return yield this.bind(p.left, value, env, mode, src);
      case 'ArrayPattern': {
        // 引数に null・undefined を渡したときは、本物は読もうとしたプロパティも書く
        const suffix = src?.param && (value === null || value === undefined) ? ' (cannot read property Symbol(Symbol.iterator))' : '';
        const it = this.getIterator(value, p, this.sourceText(value, src), suffix);
        let done = false;
        const next = () => {
          if (done) return undefined;
          const r = it.next();
          if (r.done) { done = true; return undefined; }
          return r.value;
        };
        try {
          for (const el of p.elements) {
            if (el === null) { next(); continue; }
            if (el.type === 'RestElement') {
              const rest = [];
              for (let r = done ? { done: true } : it.next(); !r.done; r = it.next()) rest.push(r.value);
              done = true;
              yield this.bind(el.argument, rest, env, mode, { nested: true });
              continue;
            }
            yield this.bind(el, next(), env, mode, { nested: true });
          }
        } catch (e) {
          if (!done && !isFatal(e)) closeIterator(it);
          throw e;
        }
        if (!done) closeIterator(it);
        return undefined;
      }
      case 'ObjectPattern': {
        if (value === null || value === undefined) throw this.destructureError(p, value, src);
        const used = [];
        for (const q of p.properties) {
          if (q.type === 'RestElement') {
            const rest = {};
            for (const k of Reflect.ownKeys(Object(value))) {
              if (used.includes(k) || !Object.prototype.propertyIsEnumerable.call(value, k)) continue;
              rest[k] = value[k];
            }
            yield this.bind(q.argument, rest, env, mode, { nested: true });
            continue;
          }
          const key = q.computed ? toPropertyKey(yield this.ev(q.key, env)) : q.key.type === 'Identifier' ? q.key.name : String(q.key.value);
          used.push(key);
          const outerText = this.sourceText(value, src);
          yield this.bind(q.value, this.getMember(value, key, q), env, mode, { nested: true, outerKey: typeof key === 'symbol' ? key.toString() : key, outerText });
        }
        return undefined;
      }
    }
    throw new JSUnsupportedError(p.type, p.loc);
  }

  /** 分割代入の右の書き方（例外の文面に使う。本物は右の式のソース。引数は「object null」・「undefined」） */
  sourceText(value, src) {
    if (src?.text !== undefined) return src.text;
    if (src?.param) return value === null ? 'object null' : String(value);
    return describeValue(value);
  }

  /** null・undefined を { … } の形で分割代入したときの例外（本物と同じ文面） */
  destructureError(p, value, src) {
    const first = p.properties[0];
    const firstKey = first && first.type !== 'RestElement' && !first.computed
      ? (first.key.type === 'Identifier' ? first.key.name : String(first.key.value)) : null;
    if (src?.nested && firstKey !== null) return this.readError(value, firstKey, p);
    if (src?.nested && src.outerKey !== undefined) {
      return runtimeError(TypeError, `Cannot destructure property '${src.outerKey}' of '${src.outerText}' as it is ${value}.`,
        `${src.outerText} の「${src.outerKey}」は ${value} なので、分割代入できません`, p.loc);
    }
    const text = this.sourceText(value, src);
    if (firstKey !== null) {
      return runtimeError(TypeError, `Cannot destructure property '${firstKey}' of '${text}' as it is ${value}.`,
        `${text} は ${value} なので、「${firstKey}」を取り出せません（分割代入の右に、オブジェクトが入っているか確かめます）`, p.loc);
    }
    return runtimeError(TypeError, `Cannot destructure '${text}' as it is ${value}.`, `${text} は ${value} なので、分割代入できません`, p.loc);
  }

  /** var の名前に値を入れる（巻き上げで作ったスコープを探す） */
  setVar(name, value, env) {
    (env.lookup(name) ?? env.varScope()).bindings.set(name, value);
  }

  /** 名前への代入（宣言のない名前は、strict でなければグローバルのオブジェクトに作る） */
  * assignName(id, value, env) {
    const scope = env.lookup(id.name);
    if (scope) {
      if (scope.bindings.get(id.name) === TDZ) throw tdzError(id);
      if (scope.isConst(id.name)) {
        throw runtimeError(TypeError, 'Assignment to constant variable.', `const で宣言した「${id.name}」には、値を入れ直せません（入れ直すなら let で宣言します）`, id.loc);
      }
      scope.bindings.set(id.name, value);
      return value;
    }
    if (env.strict && !Object.prototype.hasOwnProperty.call(this.globalObject, id.name)) {
      throw runtimeError(ReferenceError, `${id.name} is not defined`,
        `「${id.name}」は宣言されていません（strict のモードでは、宣言していない変数に代入できません。let などで宣言します）`, id.loc);
    }
    this.globalObject[id.name] = value;
    return value;
  }

  // ─── 関数 ───────────────────────────────────────────────────────────────────

  /** 名前のない関数の式なら名前を付けて評価する（const f = () => … の f） */
  * evNamed(node, env, name) {
    if (name !== null && (node.type === 'ArrowFunctionExpression' || (node.type === 'FunctionExpression' && !node.id))) {
      const depth = this.depth;
      const tok = this.rec?.enter(node, env, depth, this.callDepth);
      const f = this.makeFunction(node, env, name);
      if (tok) this.rec.exit(tok, f);
      return f;
    }
    return yield this.ev(node, env);
  }

  /** 利用者の関数を、ホストの関数として作る */
  makeFunction(node, closure, name = '', kind = node.type === 'ArrowFunctionExpression' ? 'arrow' : 'function') {
    const interp = this;
    let f;
    if (kind === 'arrow') f = (...args) => interp.callFromHost(f, undefined, args);
    else if (kind === 'method') f = { m(...args) { return interp.callFromHost(f, this, args); } }.m;
    else f = function (...args) { return new.target ? interp.constructFromHost(f, args) : interp.callFromHost(f, this, args); };
    let length = 0;
    for (const p of node.params) { if (p.type === 'AssignmentPattern' || p.type === 'RestElement') break; length++; }
    Object.defineProperty(f, 'name', { value: name, configurable: true });
    Object.defineProperty(f, 'length', { value: length, configurable: true });
    // 名前のある関数の式は、自分の名前で自分を指せる
    let scope = closure;
    if (node.type === 'FunctionExpression' && node.id) {
      scope = new Env(closure, 'block');
      scope.declareConst(node.id.name, f);
    }
    const strict = closure.strict || (node.body.type === 'BlockStatement' && hasUseStrict(node.body.body));
    if (node.body.type === 'BlockStatement') FUNCTION_BODIES.add(node.body);
    FUNCS.set(f, { node, closure: scope, name, strict, kind });
    return f;
  }

  /** 組み込み（ホスト）から呼ばれた：入れ子の drive で最後まで動かす */
  callFromHost(f, thisArg, args) {
    return drive(this.call(f, thisArg, args, null));
  }

  constructFromHost(f, args) {
    return drive(this.construct(f, args, null));
  }

  /** 関数を呼ぶ（利用者の関数は同じトランポリンに積む。ホストの関数はそのまま呼ぶ） */
  * call(f, thisArg, args, callNode) {
    const info = FUNCS.get(f);
    if (!info) {
      try {
        return Reflect.apply(f, thisArg, args);
      } catch (e) {
        if (callNode && !isFatal(e)) attachLoc(e, callNode.loc);
        throw e;
      }
    }
    if (info.node.generator || info.node.async) {
      throw new JSUnsupportedError(info.node.async ? 'async function' : 'function*', (callNode ?? info.node).loc);
    }
    if (this.callDepth >= this.maxCallDepth) {
      throw runtimeError(RangeError, 'Maximum call stack size exceeded',
        `関数の呼び出しが深くなりすぎました（${this.maxCallDepth.toLocaleString()} 段）。再帰が止まっていないかもしれません（止める条件を確かめます）`,
        (callNode ?? info.node).loc);
    }
    let thisValue;
    if (info.kind !== 'arrow') thisValue = info.strict ? thisArg : thisArg === null || thisArg === undefined ? this.globalObject : Object(thisArg);
    const { node } = info;
    const env = new Env(info.closure, 'function', { strict: info.strict, arrow: info.kind === 'arrow', thisValue });
    if (info.kind !== 'arrow' && usesArguments(node)) env.define('arguments', makeArguments(args));
    this.rec?.pushFrame({ name: info.name || '(anonymous)', loc: (callNode ?? node).loc, args: args.map(a => this.rec.clone(a)) }, env);
    this.callDepth++;
    try {
      if (node.body.type !== 'BlockStatement') {
        yield this.bindParams(node, args, env);
        return yield this.ev(node.body, env);
      }
      // 引数を結ぶ・巻き上げるのは、本体のブロックの enter を記録した後（本物は引数の既定値の式では止まらず、
      // 本体の最初の文で、すべての引数が見える。BlockStatement が pendingCall を取る）
      this.pendingCall = { node, args };
      yield this.ev(node.body, env);
      return undefined;
    } catch (e) {
      if (e instanceof ReturnSignal) return e.value;
      throw e;
    } finally {
      this.callDepth--;
      this.rec?.popFrame();
    }
  }

  /** 引数を結ぶ（既定値・分割・残りの引数） */
  * bindParams(node, args, env) {
    for (let i = 0; i < node.params.length; i++) {
      const p = node.params[i];
      if (p.type === 'RestElement') yield this.bind(p.argument, args.slice(i), env, 'param');
      else yield this.bind(p, args[i], env, 'param', { param: true });
    }
  }

  /** new で呼ぶ */
  * construct(f, args, newNode) {
    const info = FUNCS.get(f);
    if (!info) {
      let obj;
      try {
        obj = Reflect.construct(f, args);
      } catch (e) {
        if (newNode && !isFatal(e)) attachLoc(e, newNode.loc);
        throw e;
      }
      if (newNode && ERROR_CTORS.has(f)) attachLoc(obj, newNode.loc);
      return obj;
    }
    const proto = f.prototype !== null && (typeof f.prototype === 'object' || typeof f.prototype === 'function') ? f.prototype : Object.prototype;
    const obj = Object.create(proto);
    const r = yield this.call(f, obj, args, newNode);
    return r !== null && (typeof r === 'object' || typeof r === 'function') ? r : obj;
  }

  // ─── 値の読み書き ───────────────────────────────────────────────────────────

  /** null・undefined のプロパティを読んだときの例外（本物と同じ文面） */
  readError(obj, key, node) {
    const k = typeof key === 'symbol' ? key.toString() : String(key);
    return runtimeError(TypeError, `Cannot read properties of ${obj} (reading '${k}')`,
      `${obj} のプロパティ「${k}」は読めません（${obj} にはプロパティがありません。値が入っているか確かめます）`, node.loc);
  }

  /** obj[key] を読む（null・undefined なら本物と同じ TypeError） */
  getMember(obj, key, node) {
    if (obj === null || obj === undefined) throw this.readError(obj, key, node);
    try {
      return obj[key];
    } catch (e) {
      if (!isFatal(e)) attachLoc(e, node.loc);
      throw e;
    }
  }

  /** obj[key] = value（strict なら、書けないときに本物と同じ TypeError） */
  setMember(obj, key, value, node, env) {
    const k = () => (typeof key === 'symbol' ? key.toString() : String(key));
    if (obj === null || obj === undefined) {
      throw runtimeError(TypeError, `Cannot set properties of ${obj} (setting '${k()}')`,
        `${obj} のプロパティ「${k()}」には書けません（${obj} にはプロパティがありません）`, node.loc);
    }
    let ok;
    try {
      ok = Reflect.set(Object(obj), key, value, obj);
    } catch (e) {
      if (!isFatal(e)) attachLoc(e, node.loc);
      throw e;
    }
    if (ok || !env.strict) return;
    if (typeof obj !== 'object' && typeof obj !== 'function') {
      throw runtimeError(TypeError, `Cannot create property '${k()}' on ${typeof obj} '${describeValue(obj)}'`,
        `${typeof obj} の値にはプロパティを作れません`, node.loc);
    }
    for (let o = obj; o !== null; o = Object.getPrototypeOf(o)) {
      const d = Object.getOwnPropertyDescriptor(o, key);
      if (d?.get && !d.set) {
        throw runtimeError(TypeError, `Cannot set property ${k()} of ${objectLabel(obj).replace(/^object '(.*)'$/, '$1')} which has only a getter`,
          `プロパティ「${k()}」には getter しかないので、書けません`, node.loc);
      }
      if (d) break;
    }
    throw runtimeError(TypeError, `Cannot assign to read only property '${k()}' of ${objectLabel(obj)}`,
      `読み取り専用のプロパティ「${k()}」には書けません`, node.loc);
  }

  /**
   * 繰り返しの取り出し役（for…of・分割代入・スプレッド）。繰り返せない値は本物と同じ TypeError
   * @param {string} what 例外の文面に書く値の書き方（本物は式のソース）
   * @param {string} [suffix] 文面の終わりに足すもの
   */
  getIterator(value, node, what, suffix = '') {
    const method = value === null || value === undefined ? undefined : value[Symbol.iterator];
    if (typeof method !== 'function') {
      throw runtimeError(TypeError, `${what} is not iterable${suffix}`, `${what} は繰り返せません（配列・文字列などではありません）`, node.loc);
    }
    const it = method.call(value);
    return it;
  }

  /** V8 が例外の文面に書く式（呼び出しは「f(...)」、そのほかはソースのまま） */
  callPrinter(n) {
    switch (n.type) {
      case 'Identifier': return n.name;
      case 'ThisExpression': return 'this';
      case 'MemberExpression':
        return n.computed ? `${this.callPrinter(n.object)}[${this.callPrinter(n.property)}]` : `${this.callPrinter(n.object)}.${n.property.name}`;
      case 'CallExpression': return `${this.callPrinter(n.callee)}(...)`;
      case 'Literal': return typeof n.value === 'string' ? `"${n.value}"` : this.source.slice(n.range[0], n.range[1]);
      case 'ObjectExpression': case 'ArrayExpression':
        return this.source.slice(n.range[0], n.range[1]);
      default: return '(intermediate value)';
    }
  }

  /** 引数の並び（... を広げる） */
  * evArgs(nodes, env) {
    const args = [];
    for (const a of nodes) {
      if (a.type !== 'SpreadElement') { args.push(yield this.ev(a, env)); continue; }
      const v = yield this.ev(a.argument, env);
      if (v === null || v === undefined || typeof v[Symbol.iterator] !== 'function') {
        throw runtimeError(TypeError, 'Spread syntax requires ...iterable[Symbol.iterator] to be a function',
          '... で広げられるのは、配列・文字列などの繰り返せる値だけです', a.loc);
      }
      for (const x of v) args.push(x);
    }
    return args;
  }

  /** ループの本体を 1 回動かす。続けるなら true、抜けるなら false */
  * loopBody(body, env, labels) {
    try {
      yield this.ev(body, env);
    } catch (e) {
      if (e instanceof Break && e.label === null) return false;
      if (e instanceof Continue && (e.label === null || labels.includes(e.label))) return true;
      throw e;
    }
    return true;
  }

  /** LabeledStatement が付けたラベル（ループ・switch が取る） */
  takeLabels() {
    const l = this.pendingLabels ?? [];
    this.pendingLabels = null;
    return l;
  }
}

/** 関数の本体のブロック（呼び出しが巻き上げを済ませるので、ブロックはスコープを作らない） */
const FUNCTION_BODIES = new WeakSet();

function tdzError(id) {
  return runtimeError(ReferenceError, `Cannot access '${id.name}' before initialization`,
    `「${id.name}」は、宣言の行より前では使えません（let・const は、宣言した後で使います）`, id.loc);
}

function toPropertyKey(v) {
  return typeof v === 'symbol' ? v : String(v);
}

function closeIterator(it) {
  if (typeof it.return === 'function') it.return();
}

/** 引数の並びのオブジェクト（arguments。strict の形：引数の変数とは結び付かない） */
function makeArguments(args) {
  return (function () { return arguments; }).apply(undefined, args);   // eslint-disable-line prefer-rest-params
}

/** 例外の文面の中のオブジェクトの書き方（V8 の #<Object> など） */
function objectLabel(obj) {
  if (Array.isArray(obj)) return 'object \'[object Array]\'';
  return `object '#<${obj.constructor?.name ?? 'Object'}>'`;
}

const toNumeric = (v) => (typeof v === 'bigint' ? v : Number(v));

function binary(op, a, b) {
  switch (op) {
    case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b; case '**': return a ** b;
    case '<': return a < b; case '>': return a > b; case '<=': return a <= b; case '>=': return a >= b;
    case '==': return a == b; case '!=': return a != b; case '===': return a === b; case '!==': return a !== b; // eslint-disable-line eqeqeq
    case '&': return a & b; case '|': return a | b; case '^': return a ^ b; case '<<': return a << b; case '>>': return a >> b; case '>>>': return a >>> b;
    case 'in': return a in b;
    case 'instanceof': return a instanceof b;
  }
  throw new Error(`評価器の誤り：二項演算子 ${op}`);
}

// ─── ノードごとの評価（this は Interpreter） ─────────────────────────────────────

const HANDLERS = {
  * Program(n, env) {
    let last;
    for (const s of n.body) {
      const v = yield this.ev(s, env);
      if (s.type === 'ExpressionStatement') last = v;
    }
    return last;
  },

  * ExpressionStatement(n, env) {
    return yield this.ev(n.expression, env);
  },

  * VariableDeclaration(n, env) {
    for (const d of n.declarations) {
      if (!d.init) {
        if (n.kind !== 'var') yield this.bind(d.id, undefined, env, n.kind);
        continue;
      }
      const v = yield this.evNamed(d.init, env, d.id.type === 'Identifier' ? d.id.name : null);
      yield this.bind(d.id, v, env, n.kind, { text: this.callPrinter(d.init) });
    }
    return undefined;
  },

  * FunctionDeclaration(n, env) {
    // 巻き上げで作った。strict でないモードのブロックの中の宣言は、ここで var のスコープにも入れる（Annex B）
    if (!env.strict && env.kind === 'block') {
      const outer = env.varScope();
      if (outer.bindings.has(n.id.name)) outer.bindings.set(n.id.name, env.bindings.get(n.id.name));
    }
    return undefined;
  },

  * EmptyStatement() { return undefined; },

  * BlockStatement(n, env) {
    let scope = env;
    if (FUNCTION_BODIES.has(n)) {
      const { node, args } = this.pendingCall;
      this.pendingCall = null;
      yield this.bindParams(node, args, env);
      this.hoist(n.body, env, true);
    } else {
      scope = new Env(env, 'block');
      this.hoist(n.body, scope, false);
    }
    for (const s of n.body) yield this.ev(s, scope);
    return undefined;
  },

  * IfStatement(n, env) {
    if (yield this.ev(n.test, env)) yield this.ev(n.consequent, env);
    else if (n.alternate) yield this.ev(n.alternate, env);
    return undefined;
  },

  * WhileStatement(n, env) {
    const labels = this.takeLabels();
    while (yield this.ev(n.test, env)) {
      if (!(yield this.loopBody(n.body, env, labels))) break;
    }
    return undefined;
  },

  * DoWhileStatement(n, env) {
    const labels = this.takeLabels();
    do {
      if (!(yield this.loopBody(n.body, env, labels))) break;
    } while (yield this.ev(n.test, env));
    return undefined;
  },

  * ForStatement(n, env) {
    const labels = this.takeLabels();
    const lexical = n.init?.type === 'VariableDeclaration' && n.init.kind !== 'var';
    let loopEnv = env;
    if (lexical) {
      loopEnv = new Env(env, 'block');
      this.hoist([n.init], loopEnv, false);
    }
    if (n.init) yield this.ev(n.init, loopEnv);
    // let の変数は、回ごとに新しい束縛（閉包が回ごとの値を持つ）
    const copy = () => {
      if (!lexical || n.init.kind === 'const') return loopEnv;
      const next = new Env(env, 'block');
      for (const [k, v] of loopEnv.bindings) next.define(k, v);
      return next;
    };
    loopEnv = copy();
    for (;;) {
      if (n.test && !(yield this.ev(n.test, loopEnv))) break;
      if (!(yield this.loopBody(n.body, loopEnv, labels))) break;
      loopEnv = copy();
      if (n.update) yield this.ev(n.update, loopEnv);
    }
    return undefined;
  },

  * ForOfStatement(n, env) {
    if (n.await) throw new JSUnsupportedError('for await', n.loc);
    const labels = this.takeLabels();
    const right = yield this.ev(n.right, env);
    const it = this.getIterator(right, n.right, this.callPrinter(n.right));
    for (;;) {
      const r = it.next();
      if (r.done) break;
      let cont;
      try {
        cont = yield this.forTarget(n, r.value, env, labels);
      } catch (e) {
        if (!isFatal(e)) closeIterator(it);
        throw e;
      }
      if (!cont) { closeIterator(it); break; }
    }
    return undefined;
  },

  * ForInStatement(n, env) {
    const labels = this.takeLabels();
    const right = yield this.ev(n.right, env);
    if (right === null || right === undefined) return undefined;
    const keys = [];
    for (const k in Object(right)) keys.push(k);
    for (const k of keys) {
      if (!(k in Object(right))) continue;   // 途中で消したプロパティは飛ばす
      if (!(yield this.forTarget(n, k, env, labels))) break;
    }
    return undefined;
  },

  * SwitchStatement(n, env) {
    const labels = this.takeLabels();
    void labels;
    const d = yield this.ev(n.discriminant, env);
    const scope = new Env(env, 'block');
    this.hoist(n.cases.flatMap(c => c.consequent), scope, false);
    let start = -1;
    for (let i = 0; i < n.cases.length && start < 0; i++) {
      const c = n.cases[i];
      if (c.test && (yield this.ev(c.test, scope)) === d) start = i;
    }
    if (start < 0) start = n.cases.findIndex(c => !c.test);
    if (start < 0) return undefined;
    try {
      for (let i = start; i < n.cases.length; i++) {
        for (const s of n.cases[i].consequent) yield this.ev(s, scope);
      }
    } catch (e) {
      if (e instanceof Break && e.label === null) return undefined;
      throw e;
    }
    return undefined;
  },

  * LabeledStatement(n, env) {
    const labels = [...(this.pendingLabels ?? []), n.label.name];
    const loop = /^(For|ForIn|ForOf|While|DoWhile)Statement$/.test(n.body.type) || n.body.type === 'LabeledStatement';
    this.pendingLabels = loop ? labels : null;
    try {
      yield this.ev(n.body, env);
    } catch (e) {
      if (e instanceof Break && e.label === n.label.name) return undefined;
      throw e;
    } finally {
      this.pendingLabels = null;
    }
    return undefined;
  },

  * ReturnStatement(n, env) {
    throw new ReturnSignal(n.argument ? yield this.ev(n.argument, env) : undefined);
  },

  * BreakStatement(n) { throw new Break(n.label?.name ?? null); },

  * ContinueStatement(n) { throw new Continue(n.label?.name ?? null); },

  * ThrowStatement(n, env) {
    const v = yield this.ev(n.argument, env);
    setThrowLoc(v, n.loc);
    throw v;
  },

  * TryStatement(n, env) {
    try {
      yield this.ev(n.block, env);
    } catch (e) {
      if (!n.handler || isSignal(e) || isFatal(e)) throw e;
      const scope = new Env(env, 'block');
      if (n.handler.param) yield this.bind(n.handler.param, e, scope, 'let');
      yield this.ev(n.handler.body, scope);
    } finally {
      if (n.finalizer) yield this.ev(n.finalizer, env);
    }
    return undefined;
  },

  // ─── 式 ───

  * Literal(n) {
    if (n.regex) return new RegExp(n.regex.pattern, n.regex.flags);
    if (n.bigint !== undefined) return BigInt(n.bigint);
    return n.value;
  },

  * TemplateLiteral(n, env) {
    let s = n.quasis[0].value.cooked;
    for (let i = 0; i < n.expressions.length; i++) {
      const v = yield this.ev(n.expressions[i], env);
      if (typeof v === 'symbol') {
        throw runtimeError(TypeError, 'Cannot convert a Symbol value to a string', 'Symbol の値は文字列にできません', n.expressions[i].loc);
      }
      s += String(v) + n.quasis[i + 1].value.cooked;
    }
    return s;
  },

  * Identifier(n, env) {
    const scope = env.lookup(n.name);
    if (scope) {
      const v = scope.bindings.get(n.name);
      if (v === TDZ) throw tdzError(n);
      return v;
    }
    if (n.name in this.globalObject) return this.globalObject[n.name];
    if (UNSUPPORTED_GLOBALS.has(n.name)) throw new JSUnsupportedError(n.name, n.loc);
    throw runtimeError(ReferenceError, `${n.name} is not defined`,
      `「${n.name}」は宣言されていません（名前の書き間違いか、宣言（let・const・function など）を忘れていないか確かめます）`, n.loc);
  },

  * ThisExpression(n, env) {
    return env.thisScope().thisValue;
  },

  * ArrayExpression(n, env) {
    const a = [];
    for (const e of n.elements) {
      if (e === null) { a.length++; continue; }   // 穴（empty）のまま
      if (e.type !== 'SpreadElement') { a.push(yield this.ev(e, env)); continue; }
      const v = yield this.ev(e.argument, env);
      const it = this.getIterator(v, e, this.callPrinter(e.argument));
      for (let r = it.next(); !r.done; r = it.next()) a.push(r.value);
    }
    return a;
  },

  * ObjectExpression(n, env) {
    const o = {};
    for (const p of n.properties) {
      if (p.type === 'SpreadElement') {
        const v = yield this.ev(p.argument, env);
        if (v !== null && v !== undefined) Object.assign(o, v);
        continue;
      }
      const key = p.computed ? toPropertyKey(yield this.ev(p.key, env)) : p.key.type === 'Identifier' ? p.key.name : String(p.key.value);
      const fnName = typeof key === 'symbol' ? (key.description ? `[${key.description}]` : '') : key;
      if (p.kind === 'get' || p.kind === 'set') {
        const f = this.makeFunction(p.value, env, `${p.kind} ${fnName}`, 'method');
        const prev = Object.getOwnPropertyDescriptor(o, key);
        Object.defineProperty(o, key, { [p.kind]: f, ...(prev?.get || prev?.set ? { [p.kind === 'get' ? 'set' : 'get']: prev[p.kind === 'get' ? 'set' : 'get'] } : {}), enumerable: true, configurable: true });
        continue;
      }
      if (!p.computed && !p.shorthand && !p.method && key === '__proto__') {
        const v = yield this.ev(p.value, env);
        if (v === null || typeof v === 'object' || typeof v === 'function') Object.setPrototypeOf(o, v);
        continue;
      }
      const v = p.method ? this.makeFunction(p.value, env, fnName, 'method') : yield this.evNamed(p.value, env, fnName);
      Object.defineProperty(o, key, { value: v, writable: true, enumerable: true, configurable: true });
    }
    return o;
  },

  * FunctionExpression(n, env) {
    return this.makeFunction(n, env, n.id?.name ?? '');
  },

  * ArrowFunctionExpression(n, env) {
    return this.makeFunction(n, env, '');
  },

  * UnaryExpression(n, env) {
    if (n.operator === 'typeof' && n.argument.type === 'Identifier' && !env.lookup(n.argument.name) && !(n.argument.name in this.globalObject)) {
      return 'undefined';
    }
    if (n.operator === 'delete') {
      const a = n.argument;
      if (a.type === 'MemberExpression') {
        const obj = yield this.ev(a.object, env);
        const key = a.computed ? toPropertyKey(yield this.ev(a.property, env)) : a.property.name;
        if (obj === null || obj === undefined) {
          throw runtimeError(TypeError, `Cannot convert undefined or null to object`, `${obj} のプロパティは消せません`, a.loc);
        }
        const ok = Reflect.deleteProperty(Object(obj), key);
        if (!ok && env.strict) {
          throw runtimeError(TypeError, `Cannot delete property '${String(key)}' of ${objectLabel(obj).replace(/^object '(.*)'$/, '$1')}`,
            `プロパティ「${String(key)}」は消せません`, n.loc);
        }
        return ok;
      }
      if (a.type === 'Identifier') {
        if (env.lookup(a.name)) return false;
        return Reflect.deleteProperty(this.globalObject, a.name);
      }
      yield this.ev(a, env);
      return true;
    }
    const v = yield this.ev(n.argument, env);
    switch (n.operator) {
      case '-': return -v;
      case '+': return +v;
      case '!': return !v;
      case '~': return ~v;
      case 'typeof': return typeof v;
      case 'void': return undefined;
    }
    throw new Error(`評価器の誤り：単項演算子 ${n.operator}`);
  },

  * UpdateExpression(n, env) {
    const a = n.argument;
    let obj, key, old;
    if (a.type === 'Identifier') {
      old = yield this.ev(a, env);
    } else {
      obj = yield this.ev(a.object, env);
      key = a.computed ? toPropertyKey(yield this.ev(a.property, env)) : a.property.name;
      old = this.getMember(obj, key, a);
    }
    old = toNumeric(old);
    const one = typeof old === 'bigint' ? 1n : 1;
    const next = n.operator === '++' ? old + one : old - one;
    if (a.type === 'Identifier') yield this.assignName(a, next, env);
    else this.setMember(obj, key, next, a, env);
    return n.prefix ? next : old;
  },

  * BinaryExpression(n, env) {
    const a = yield this.ev(n.left, env);
    const b = yield this.ev(n.right, env);
    if (n.operator === 'in' && (b === null || (typeof b !== 'object' && typeof b !== 'function'))) {
      throw runtimeError(TypeError, `Cannot use 'in' operator to search for '${describeValue(a)}' in ${describeValue(b)}`,
        'in の右は、オブジェクトにします', n.loc);
    }
    try {
      return binary(n.operator, a, b);
    } catch (e) {
      if (!isFatal(e)) attachLoc(e, n.loc);
      throw e;
    }
  },

  * LogicalExpression(n, env) {
    const l = yield this.ev(n.left, env);
    if (n.operator === '&&' ? !l : n.operator === '||' ? l : l !== null && l !== undefined) return l;
    return yield this.ev(n.right, env);
  },

  * ConditionalExpression(n, env) {
    return (yield this.ev(n.test, env)) ? yield this.ev(n.consequent, env) : yield this.ev(n.alternate, env);
  },

  * SequenceExpression(n, env) {
    let v;
    for (const e of n.expressions) v = yield this.ev(e, env);
    return v;
  },

  * AssignmentExpression(n, env) {
    const op = n.operator;
    const left = n.left;
    const name = left.type === 'Identifier' ? left.name : null;
    if (left.type === 'ObjectPattern' || left.type === 'ArrayPattern') {
      const v = yield this.ev(n.right, env);
      yield this.bind(left, v, env, 'assign', { text: this.callPrinter(n.right) });
      return v;
    }
    if (left.type === 'Identifier') {
      if (op === '=') return yield this.assignName(left, yield this.evNamed(n.right, env, name), env);
      const cur = yield this.ev(left, env);
      if (op === '&&=' ? !cur : op === '||=' ? cur : op === '??=' ? cur !== null && cur !== undefined : false) return cur;
      const r = /^(&&|\|\||\?\?)=$/.test(op) ? yield this.evNamed(n.right, env, name) : yield this.ev(n.right, env);
      return yield this.assignName(left, /^(&&|\|\||\?\?)=$/.test(op) ? r : this.compound(op, cur, r, n), env);
    }
    if (left.type !== 'MemberExpression') throw new JSUnsupportedError(left.type, left.loc);
    const obj = yield this.ev(left.object, env);
    const key = left.computed ? toPropertyKey(yield this.ev(left.property, env)) : left.property.name;
    let v;
    if (op === '=') {
      v = yield this.ev(n.right, env);
    } else {
      const cur = this.getMember(obj, key, left);
      if (op === '&&=' ? !cur : op === '||=' ? cur : op === '??=' ? cur !== null && cur !== undefined : false) return cur;
      const r = yield this.ev(n.right, env);
      v = /^(&&|\|\||\?\?)=$/.test(op) ? r : this.compound(op, cur, r, n);
    }
    this.setMember(obj, key, v, left, env);
    return v;
  },

  * ChainExpression(n, env) {
    const v = yield this.ev(n.expression, env);
    return v === SHORT ? undefined : v;
  },

  * MemberExpression(n, env) {
    if (n.object.type === 'Super') throw new JSUnsupportedError('super', n.loc);
    const obj = yield this.ev(n.object, env);
    if (obj === SHORT) return SHORT;
    if (n.optional && (obj === null || obj === undefined)) return SHORT;
    if (n.property.type === 'PrivateIdentifier') throw new JSUnsupportedError('#private', n.property.loc);
    const key = n.computed ? toPropertyKey(yield this.ev(n.property, env)) : n.property.name;
    return this.getMember(obj, key, n);
  },

  * CallExpression(n, env) {
    const callee = n.callee;
    if (callee.type === 'Super') throw new JSUnsupportedError('super', callee.loc);
    let thisArg, fn;
    if (callee.type === 'MemberExpression') {
      if (callee.object.type === 'Super') throw new JSUnsupportedError('super', callee.loc);
      thisArg = yield this.ev(callee.object, env);
      if (thisArg === SHORT) return SHORT;
      if (callee.optional && (thisArg === null || thisArg === undefined)) return SHORT;
      const key = callee.computed ? toPropertyKey(yield this.ev(callee.property, env)) : callee.property.name;
      fn = this.getMember(thisArg, key, callee);
    } else {
      fn = yield this.ev(callee, env);
      if (fn === SHORT) return SHORT;
    }
    if (n.optional && (fn === null || fn === undefined)) return SHORT;
    const args = yield this.evArgs(n.arguments, env);
    if (typeof fn !== 'function') {
      const what = this.callPrinter(callee);
      throw runtimeError(TypeError, `${what} is not a function`, `${what} は関数ではないので、呼び出せません`, n.loc);
    }
    const r = yield this.call(fn, thisArg, args, n);
    if (ERROR_CTORS.has(fn)) attachLoc(r, n.loc);
    return r;
  },

  * NewExpression(n, env) {
    const fn = yield this.ev(n.callee, env);
    const args = yield this.evArgs(n.arguments, env);
    const info = FUNCS.get(fn);
    if (typeof fn !== 'function' || (info && info.kind !== 'function') || (!info && !isConstructor(fn))) {
      const what = this.callPrinter(n.callee);
      throw runtimeError(TypeError, `${what} is not a constructor`, `${what} は new で呼び出せません`, n.loc);
    }
    return yield this.construct(fn, args, n);
  },
};

/** 複合代入（+= など）の演算 */
Interpreter.prototype.compound = function (op, cur, r, n) {
  try {
    return binary(op.slice(0, -1), cur, r);
  } catch (e) {
    if (!isFatal(e)) attachLoc(e, n.loc);
    throw e;
  }
};

/** for…in・for…of の左（宣言か代入の先）に値を入れて、本体を 1 回動かす */
Interpreter.prototype.forTarget = function* (n, value, env, labels) {
  let scope = env;
  const left = n.left;
  if (left.type === 'VariableDeclaration') {
    if (left.kind !== 'var') {
      scope = new Env(env, 'block');
      this.hoist([left], scope, false);
    }
    yield this.bind(left.declarations[0].id, value, scope, left.kind);
  } else {
    yield this.bind(left, value, env, 'assign');
  }
  return yield this.loopBody(n.body, scope, labels);
};

/** ホストの関数が new で呼べるか */
function isConstructor(f) {
  try {
    Reflect.construct(String, [], f);
    return true;
  } catch {
    return false;
  }
}
