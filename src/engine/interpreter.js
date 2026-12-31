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
 * クラス：クラスはホストの関数（FUNCS の kind 'class'）。プロトタイプの鎖・静的なメンバーはホストのオブジェクトにそのまま作る。
 *   #private は、クラスごとの名前の表（Env.privateNames）と WeakMap に置く（ホストのオブジェクトのキーにしない。inspect に出ない）。
 *   派生クラスの this は、super(...) を呼ぶまで TDZ（関数のスコープの thisValue）
 *
 * ジェネレーター：generators.js（ADR-104）。1 つごとに Trampoline を持ち、`yield` は合図 YieldSignal（PAUSE で止まる）。
 * async／await と Promise：async.js（ADR-105）。自前の Promise とマイクロタスクの列。async 関数は 1 呼び出し 1 Trampoline で、`await` は合図 AwaitSignal。
 * プログラム（同期の部分）を終えたら、Program の exit の前に runJobs がマイクロタスクを空になるまで動かす（ADR-106 の決定 10）。
 * async ジェネレーターと for await：async-generators.js（P4-007）。
 *
 * まだ扱わないもの（扱うと JSUnsupportedError。違いの一覧の D-013）：
 * with・import／export など。進捗（docs/progress.md）の項目で足していく。
 */
import { makeProxyConstructor, innermostTarget, hasSetTrapOnChain, proxyInfo, touchesProxy, markIfTouchesProxy, protoNoTrap } from './proxy.js';
import { drive, ReturnSignal, BreakSignal, ContinueSignal } from '../core/index.js';
import { Env, TDZ } from './environment.js';
import { format, formatTable, inspect } from './inspect.js';
import { JSUnsupportedError, runtimeError, attachLoc, setThrowLoc, useCreatedLoc } from './errors.js';
import { binaryOp, unaryOp, toNumeric, jsonParse, hostErrorJa, hostApply, hostConstruct, setSource, toPrimitive, noSideEffectsToString, propertyKey } from './host-errors.js';
import { makeGeneratorPrototype, createGenerator, YieldSignal } from './generators.js';
import { structuredClone } from './structured-clone.js';
import { makeIntl } from './intl.js';
import { makePromise, startAsync, AwaitSignal, promiseInfo, makeAsyncFunctionPrototype } from './async.js';
import { makeTimers, withCode } from './timers.js';
import { makeReadline } from './readline.js';
import { makeAsyncGeneratorPrototype, createAsyncGenerator, asyncFromSyncIterator, arrayFromAsync } from './async-generators.js';

/** ホストの組み込み・演算が投げた例外に、場所と日本語の説明を付ける（評価器・利用者が作った例外は変えない） */
const hostFail = (e, loc) => attachLoc(e, loc, e instanceof Error ? hostErrorJa(e) : null);

/**
 * 呼び出しの深さの上限（違いの一覧の D-005：本物は約 1 万段。記録が大きくなりすぎないように浅くする。GoVisualizer と同じ 3,000）
 */
export const MAX_CALL_DEPTH = 3000;

/**
 * 記録するとき（JSDebugger。画面）の呼び出しの深さの上限（D-005。2026-12-07、田中さんの決定）。
 * 記録はイベントごとにすべての枠の変数を写すので、時間が深さの 2 乗で増える（3,000 段の終わらない再帰で約 27 秒、1,000 段で約 4 秒）
 */
export const MAX_RECORDED_CALL_DEPTH = 1000;

/**
 * 利用者の関数（ホストの関数）→ { node, closure, name, strict, kind: 'function'|'arrow'|'method'|'class', home? }
 * home はメソッドの持ち主（super.x の探し始め）。クラスは derived（extends がある）・fields（インスタンスのフィールド）・brand も持つ
 */
const FUNCS = new WeakMap();

/**
 * strict でないホストの関数を作る（本物の strict でない関数と同じく、自分の arguments・caller を持つ。P2-106）。
 * このファイルはモジュール（strict）なので、Function で作る。使えない所（CSP で eval を禁じたページ）では null（strict の関数で作る）
 */
const makeSloppyHost = (() => {
  try {
    return new Function('h', 'return function (...args) { return h(this, args, new.target); };');   // eslint-disable-line no-new-func
  } catch {
    return null;   // CSP で eval を禁じたページ（strict の関数で作る）
  }
})();

/** 利用者の関数の種類と名前（inspect が使う。利用者の関数でなければ null） */
export function functionInfo(f) {
  const info = FUNCS.get(f);
  if (!info) return null;
  if (info.kind === 'class') return { kind: 'class', name: f.name, extends: info.derived ? Object.getPrototypeOf(f)?.name || null : null };
  return { kind: 'function', name: f.name, generator: info.node.generator === true, async: info.node.async === true };
}

/**
 * 利用者の関数の形（画面への出し口 values.js が使う。利用者の関数でなければ null）。
 * f.name は読まない（利用者の static get name() を動かしうる）。name は作ったときに付けた名前
 * @returns {{ name: string, form: 'function'|'arrow'|'method'|'class', generator: boolean, async: boolean, derived: boolean }|null}
 */
export function functionShape(f) {
  const info = FUNCS.get(f);
  if (!info) return null;
  if (info.kind === 'class') return { name: info.name, form: 'class', generator: false, async: false, derived: info.derived === true };
  return { name: info.name, form: info.kind, generator: info.node.generator === true, async: info.node.async === true, derived: info.derived === true };
}

const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');

class Break extends BreakSignal { constructor(label) { super(); this.label = label; } }
class Continue extends ContinueSignal { constructor(label) { super(); this.label = label; } }
// 投げた Proxy（と鎖に Proxy がある物）は、instanceof で getPrototypeOf の罠を呼ばないように先に除く（P7-009）
const isSignal = (e) => !touchesProxy(e) && (e instanceof ReturnSignal || e instanceof BreakSignal || e instanceof ContinueSignal);

/** 利用者の try … catch で捕まえない例外（ステップ数の上限・まだ扱わない構文・評価器の誤り） */
export function isFatal(e) {
  if (touchesProxy(e)) return false;   // 投げた Proxy（罠を呼ばない。P7-009）
  return e instanceof JSUnsupportedError
    || (e instanceof RangeError && e.message.startsWith('[MaxSteps]'))
    || (e instanceof Error && e.message.startsWith('評価器の誤り'));
}

/** 省略可能な連鎖（a?.b）が途中で終わった印。ChainExpression が undefined にする */
const SHORT = Symbol('short-circuit');

/**
 * まだ用意していないグローバルの名前（本物の Node にはある。読むと JSUnsupportedError。ReferenceError にはしない。ADR-107 の A2）。
 * グローバルのオブジェクトに、読むと投げる getter として置く（typeof X・globalThis.X・const { X } = globalThis も投げる。
 * 'X' in globalThis は本物と同じ true。代入すると、ふつうのプロパティに置き換わる）
 */
const UNSUPPORTED_GLOBALS = [
  'eval', 'Function', 'fetch', 'module', 'exports',
  'WeakRef', 'FinalizationRegistry',
  'SharedArrayBuffer', 'Atomics', 'Buffer'];

/** 本物の Node にもない、ブラウザの名前（読むと JSUnsupportedError。typeof は本物と同じ 'undefined'） */
const BROWSER_GLOBALS = new Set(['document', 'window']);

/** process の、まだ用意していないプロパティ（読む・書くと JSUnsupportedError。用意するのは stdout.write と、readline に渡す stdin だけ。違いの一覧の D-003・ADR-107 の A2・B7） */
const UNSUPPORTED_PROCESS = [
  'exit', 'exitCode', 'argv', 'argv0', 'execArgv', 'execPath', 'env', 'nextTick', 'platform', 'arch', 'version', 'versions', 'release',
  'pid', 'ppid', 'title', 'cwd', 'chdir', 'hrtime', 'uptime', 'memoryUsage', 'cpuUsage', 'resourceUsage', 'kill', 'abort', 'umask',
  'on', 'once', 'off', 'emit', 'emitWarning', 'stderr', 'config', 'features'];

/** performance の、まだ用意していない名前（用意するのは now と timeOrigin だけ。P7-007） */
const UNSUPPORTED_PERFORMANCE = ['mark', 'measure', 'getEntries', 'getEntriesByName', 'getEntriesByType', 'clearMarks', 'clearMeasures',
  'clearResourceTimings', 'setResourceTimingBufferSize', 'markResourceTiming', 'toJSON', 'eventLoopUtilization', 'nodeTiming', 'timerify'];

const hostCrypto = globalThis.crypto;
/**
 * crypto（P7-007）：randomUUID・getRandomValues はホストのもの（中身は乱数）。subtle（ホストの Promise を返す）はまだ用意していない。
 * 実行ごとに作る（利用者がプロパティを足しても、次の実行に残らない）。console.log の書き方は本物と同じ Crypto {}
 */
function makeCrypto() {
  function Crypto() {}
  const crypto = new Crypto();
  const check = (self) => {
    if (self !== crypto) {
      throw withCode(runtimeError(TypeError, 'Value of "this" must be of type Crypto', 'crypto のメソッドは crypto.メソッド(…) の形で呼びます', null),
        'ERR_INVALID_THIS');
    }
  };
  const methods = {
    getRandomValues(array) { check(this); return hostCrypto.getRandomValues(array); },
    randomUUID() { check(this); return hostCrypto.randomUUID(); },
  };
  for (const [k, f] of Object.entries(methods)) {
    setSource(f, `function ${k}() { [native code] }`);
    Object.defineProperty(Crypto.prototype, k, { value: f, writable: true, enumerable: true, configurable: true });
  }
  defineUnsupported(Crypto.prototype, ['subtle'], 'crypto.');
  return crypto;
}

/**
 * fs の、まだ用意していない関数（読むと JSUnsupportedError）。用意するのは readFileSync で標準入力を読む形だけ（ADR-107 の B7 (a)・P7-010）。
 * ここにない名前は、本物の fs になければ undefined（本物と同じ）
 */
const UNSUPPORTED_FS = ['readFile', 'writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'exists', 'existsSync', 'readdir', 'readdirSync',
  'mkdir', 'mkdirSync', 'stat', 'statSync', 'lstat', 'lstatSync', 'unlink', 'unlinkSync', 'rm', 'rmSync', 'rename', 'renameSync', 'copyFile', 'copyFileSync',
  'access', 'accessSync', 'open', 'openSync', 'read', 'readSync', 'write', 'writeSync', 'close', 'closeSync', 'createReadStream', 'createWriteStream',
  'watch', 'watchFile', 'promises', 'constants'];


/** console の、まだ用意していないメソッド（呼ぶと JSUnsupportedError） */
const UNSUPPORTED_CONSOLE = ['trace'];

/** console.time の類の警告に書くプロセスの番号（本物は毎回違う。比べるときは数の所を除く） */
const WARNING_PID = 1000;

/** Node の console.timeEnd の時間の書き方（lib/internal/util/debuglog.js の formatTime と同じ） */
export function formatTime(ms) {
  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  if (ms >= 1000) {
    if (ms >= 60000) {
      if (ms >= 3600000) {
        hours = Math.floor(ms / 3600000);
        ms %= 3600000;
      }
      minutes = Math.floor(ms / 60000);
      ms %= 60000;
    }
    seconds = ms / 1000;
  }
  const pad = (v) => `${v}`.padStart(2, '0');
  if (hours !== 0 || minutes !== 0) {
    const [s, frac] = seconds.toFixed(3).split('.', 2);
    const res = hours !== 0 ? `${hours}:${pad(minutes)}` : minutes;
    return `${res}:${pad(s)}.${frac} (${hours !== 0 ? 'h:m' : ''}m:ss.mmm)`;
  }
  if (seconds !== 0) return `${seconds.toFixed(3)}s`;
  return `${Number(ms.toFixed(3))}ms`;
}

/** obj に、読むと JSUnsupportedError を投げる名前を置く（列挙しない。console.log(obj) には出ない） */
function defineUnsupported(obj, names, prefix, onSet) {
  for (const name of names) {
    const fail = () => { throw new JSUnsupportedError(`${prefix}${name}`, null); };
    Object.defineProperty(obj, name, {
      get: fail, set: onSet ? (v) => onSet(name, v) : fail, enumerable: false, configurable: true,
    });
  }
}

/** ホストからそのまま渡す組み込み */
const HOST_GLOBALS = ['Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Math', 'JSON', 'Date', 'RegExp',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'EvalError', 'URIError', 'AggregateError',
  'DOMException',
  // 型付き配列・ArrayBuffer・DataView・TextEncoder・TextDecoder（ADR-107 の B3・P7-006。コールバックは配列と同じく入れ子の drive で動かす）
  'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array',
  'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'ArrayBuffer', 'DataView', 'TextEncoder', 'TextDecoder',
  // URL・atob・btoa・AbortController・Iterator（ADR-107 の B4・P7-007。AbortSignal・crypto・performance は makeGlobalObject で包む）
  'URL', 'URLSearchParams', 'atob', 'btoa', 'AbortController', 'Iterator',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'Reflect',
  'NaN', 'Infinity', 'undefined'];

const ERROR_CTORS = new Set([Error, TypeError, RangeError, ReferenceError, SyntaxError, EvalError, URIError, AggregateError]);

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

/** 文の中の var の名前（関数の中には入らない） */
function varNames(stmts, out = []) {
  const walk = (n, topLevel) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x, topLevel); return; }
    switch (n.type) {
      case 'VariableDeclaration':
        if (n.kind === 'var') for (const d of n.declarations) patternNames(d.id, out);
        for (const d of n.declarations) walk(d.init, false);
        return;
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': case 'ClassDeclaration': case 'ClassExpression':
        return;
    }
    for (const k in n) if (k !== 'loc' && k !== 'end' && k !== 'range' && k !== 'type') walk(n[k]);
  };
  for (const s of stmts) walk(s);
  return out;
}

/**
 * ブロックの中の関数の宣言のうち、関数（グローバル）のスコープにも var として名前を作るもの（strict でないモードの Annex B.3.3）。
 * var に置き換えると重なる名前（外のブロック・for の let／const／class・関数の宣言、関数のいちばん外の let／const／class）と、
 * 引数の名前は作らない。巻き上げ（hoist）は、返した宣言を ANNEX_B_FUNCTIONS に入れ、宣言を評価した所で、ブロックの値を var の側に写す
 */
const ANNEX_B_FUNCTIONS = new WeakSet();
function annexBFunctions(stmts, excluded) {
  const out = [];
  const block = (list, blocked) => {
    const fns = list.map(declaredFunction).filter(Boolean);
    const own = [...lexicalNames(list), ...fns.map(fd => fd.id.name)];
    for (const fd of fns) {
      if (!blocked.has(fd.id.name) && !excluded.has(fd.id.name)) out.push(fd);
    }
    const inner = new Set([...blocked, ...own]);
    for (const s of list) if (!declaredFunction(s)) walk(s, inner);
  };
  const walk = (n, blocked) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x, blocked); return; }
    switch (n.type) {
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': case 'ClassDeclaration': case 'ClassExpression':
        return;
      case 'BlockStatement': block(n.body, blocked); return;
      case 'IfStatement':   // if (x) function f() {} は、ブロックに包んだのと同じ（Annex B.3.4）
        walk(n.test, blocked);
        for (const c of [n.consequent, n.alternate]) {
          if (c?.type === 'FunctionDeclaration') block([c], blocked);
          else walk(c, blocked);
        }
        return;
      case 'SwitchStatement': block(n.cases.flatMap(c => c.consequent), blocked); return;
      case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': {
        const head = n.type === 'ForStatement' ? n.init : n.left;
        if (head?.type === 'VariableDeclaration' && head.kind !== 'var') {
          blocked = new Set([...blocked, ...lexicalNames([head])]);
        }
        walk(n.body, blocked);
        return;
      }
    }
    for (const k in n) if (k !== 'loc' && k !== 'end' && k !== 'range' && k !== 'type') walk(n[k], blocked);
  };
  // いちばん外の関数の宣言は var と同じ扱い（ここでは中に入るだけ）
  for (const s of stmts) if (!declaredFunction(s)) walk(s, new Set());
  return out;
}

/**
 * プログラム全体で、Annex B で var の側に写す関数の宣言（strict でない所だけ）。
 * 本物（V8）は、写す宣言の所で止まる（写す代入がある）ので、比べる道具（tests/tools/state-changes.js の stopPoints）が使う
 * @param {object} ast parse.js の ESTree
 * @returns {Set<object>} FunctionDeclaration のノード
 */
export function annexBDeclarations(ast) {
  const out = new Set();
  const scan = (stmts, excluded) => { for (const fd of annexBFunctions(stmts, new Set([...excluded, ...lexicalNames(stmts)]))) out.add(fd); };
  const visit = (n, strict) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) visit(x, strict); return; }
    if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') strict = true;
    if (/Function/.test(n.type) && n.body.type === 'BlockStatement') {
      strict ||= hasUseStrict(n.body.body);
      if (!strict) scan(n.body.body, n.params.flatMap(p => patternNames(p)));
    }
    for (const k in n) if (k !== 'loc' && k !== 'end' && k !== 'range' && k !== 'type') visit(n[k], strict);
  };
  const strict = hasUseStrict(ast.body);
  if (!strict) scan(ast.body, []);
  visit(ast.body, strict);
  return out;
}

/** ラベルを外した関数の宣言（lbl: function f() {} も、strict でないモードでは関数の宣言。なければ null） */
function declaredFunction(s) {
  while (s.type === 'LabeledStatement') s = s.body;
  return s.type === 'FunctionDeclaration' ? s : null;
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
/** Node の引数の型の誤り（ERR_INVALID_ARG_TYPE）の「Received …」（Node の determineSpecificType と同じ書き方） */
const nodeReceived = (v) => {
  if (v === null || v === undefined) return `${v}`;
  if (typeof v === 'function' && v.name) return `function ${v.name}`;
  if (typeof v === 'object') return v.constructor?.name ? `an instance of ${v.constructor.name}` : inspect(v, { depth: -1 });
  // 文字列は中身を 25 字で切ってから引用符を付け、ほかは書いたものを切る
  if (typeof v === 'string') return `type string (${inspect(v.length > 28 ? `${v.slice(0, 25)}...` : v)})`;
  let text = inspect(v);
  if (text.length > 28) text = `${text.slice(0, 25)}...`;
  return `type ${typeof v} (${text})`;
};
const describeValue = (v) => (typeof v === 'string' ? v : typeof v === 'symbol' ? v.toString() : String(v));

/**
 * 式が見つからないときに V8 が書く値（BuildDefaultCallSite。型の名前と、プリミティブなら値）。P2-108
 * 例：null →「object null」、1 →「number 1」、{} →「object」、undefined →「undefined」
 */
export const defaultSite = (v) => {
  if (v === null) return 'object null';
  if (typeof v === 'string') return `string "${v}"`;
  if (typeof v === 'number' || typeof v === 'boolean') return `${typeof v} ${String(v)}`;
  return typeof v;
};

/** 日本語の説明に書く値（関数・オブジェクトはソースを出さず、種類だけ） */
export const jaValue = (v) => {
  if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return `"${v}"`;
  return { object: 'オブジェクト', function: '関数', bigint: 'BigInt の値', symbol: 'Symbol の値' }[typeof v];
};

const NOT_FOLDED = Symbol('not folded');

/** async の yield* で、取り出し役の return() を引数なしで呼ぶ印（AsyncIteratorClose） */
const NO_ARG = Symbol('no argument');

/** yield* の右の式で、V8 が式を見つけて「yield* (intermediate value)」と書く形（ほかは値の型で書く。UnaryExpression は - + ~ だけ） */
const DELEGATE_SITE = new Set(['CallExpression', 'NewExpression', 'MemberExpression', 'TaggedTemplateExpression', 'SequenceExpression',
  'AssignmentExpression', 'UpdateExpression', 'BinaryExpression', 'YieldExpression', 'UnaryExpression']);
const FOLD_BINARY = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b, '**': (a, b) => a ** b,
  '|': (a, b) => a | b, '&': (a, b) => a & b, '^': (a, b) => a ^ b, '<<': (a, b) => a << b, '>>': (a, b) => a >> b, '>>>': (a, b) => a >>> b,
};

/**
 * V8 が読むときに計算してしまう式（数のリテラルどうしの演算・-1・!リテラル）の値。計算しない式は NOT_FOLDED。
 * 例外の文面では、V8 はこの値を書く（(5 % 2)() は「1 is not a function」）
 */
function foldLiteral(n) {
  if (n.type === 'Literal' && typeof n.value === 'number') return n.value;
  if (n.type === 'UnaryExpression') {
    if (n.operator === '!' && n.argument.type === 'Literal' && n.argument.bigint === undefined && !n.argument.regex) return !n.argument.value;
    const v = foldLiteral(n.argument);
    if (typeof v !== 'number') return NOT_FOLDED;
    if (n.operator === '-') return -v;
    if (n.operator === '+') return v;
    if (n.operator === '~') return ~v;
    return NOT_FOLDED;
  }
  if (n.type === 'BinaryExpression' && FOLD_BINARY[n.operator]) {
    const a = foldLiteral(n.left);
    const b = foldLiteral(n.right);
    if (typeof a === 'number' && typeof b === 'number') return FOLD_BINARY[n.operator](a, b);
  }
  return NOT_FOLDED;
}

/** V8 の PrintLiteral（文字列は "" で囲む） */
const printLiteralValue = (v) => (typeof v === 'string' ? `"${v}"` : String(v));

/** o["k"]・o[`k`] のように、プロパティの名前を文字列で書いたもの（V8 は o.k と書く）。ほかは null */
function stringKey(key) {
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  if (key.type === 'TemplateLiteral' && key.expressions.length === 0) return key.quasis[0].value.cooked;
  return null;
}

export class Interpreter {
  /**
   * @param {object} ast parse.js の ESTree
   * @param {string} source
   * @param {{ recorder?: import('../core/index.js').Recorder|null, maxSteps?: number, maxCallDepth?: number, stdin?: string }} [opts]
   *   recorder がなければ記録しない。maxSteps は記録しないときの評価の回数の上限（記録するときは Recorder の上限）。
   *   stdin は標準入力の内容（require('fs').readFileSync('/dev/stdin', 'utf8') が返す。ADR-107 の B7）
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
    /** 記録した呼び出しの数（フレームの callId） */
    this.callCount = 0;
    /** 出力（console の呼び出し・process.stdout.write ごとに { level, text }。write は level 'write'） */
    this.output = [];
    /** タグ付きテンプレートの文字列の配列（書いた場所 → 配列。同じ場所なら同じ物） */
    this.templateObjects = new WeakMap();
    /** 自前の %GeneratorPrototype%（ADR-104 の決定 1） */
    this.generatorPrototype = makeGeneratorPrototype(this);
    this.asyncFunctionPrototype = makeAsyncFunctionPrototype();
    /** 自前の %AsyncGeneratorPrototype%（P4-007） */
    this.asyncGeneratorPrototype = makeAsyncGeneratorPrototype(this);
    /** マイクロタスクの列（Promise の反応・await の続き・queueMicrotask。ADR-105 の決定 2） */
    this.microtasks = [];
    /** Node の process.nextTick の列（利用者は積めない。console.time の類の警告だけ。P7-008） */
    this.ticks = [];
    /** 標準入力のまだ読んでいない残り（new JSDebugger(src, { stdin })。本物にパイプで渡したときと同じく、1 回目の readFileSync で全部、2 回目からは空。P7-010） */
    this.stdin = String(opts.stdin ?? '');
    /** 拒否されて反応のない Promise（マイクロタスクが空になった所で残っていれば、プログラムを止める。ADR-105 の決定 7） */
    this.pendingRejections = new Set();
    /** 自前の Promise（ADR-105 の決定 1） */
    this.promise = makePromise(this);
    /** タイマーと仮の時計（ADR-105 の決定 2・3） */
    this.timers = makeTimers(this, nodeReceived);
    /** 動かしたタイマーの数（関数がほとんど評価しない setInterval も、ステップ数の上限で止める。D-006） */
    this.timerRuns = 0;
    /** いま呼んでいる組み込みを呼んだ所（組み込みの中で作る例外の行） */
    this.hostCallLoc = null;
    /** 評価器が自前で動かす組み込み（ホストの関数 → (this, 引数) => 結果）。Array.fromAsync は自前の Promise とジョブの列に乗せる（P7-001） */
    this.ownBuiltins = new Map([[Array.fromAsync, (C, args) => arrayFromAsync(this, C, args)]]);
    this.globalObject = this.makeGlobalObject();
    this.global = new Env(null, 'global', { strict: hasUseStrict(ast.body), thisValue: this.globalObject });
  }

  /** プログラムを最後まで動かす（同期の部分の後に、ジョブの列も）。捕まえなかった例外は、そのまま投げる */
  run() {
    this.hoist(this.ast.body, this.global, true);
    this.mirrorGlobalVars();
    return drive(this.ev(this.ast, this.global));   // イベントループは Program の終わりで回す（HANDLERS.Program）
  }

  /**
   * イベントループ（ADR-105 の決定 2・3・7）：マイクロタスクを空になるまで動かし、その後はタイマーを 1 つ動かしてはマイクロタスクを空にする、を繰り返す。
   * マイクロタスクが空になった所で、拒否されて反応のない Promise が残っていれば、本物の Node と同じくプログラムを止める
   * （その理由を捕まえなかった例外として投げる。その後のタイマーは動かさない）。
   * マイクロタスク・タイマーの関数の中の例外は、捕まえなかった例外になる（場所は例外を作った所。本物と同じ。P4-004）
   */
  runJobs() {
    try {
      this.loopJobs();
    } catch (e) {
      useCreatedLoc(e);
      throw e;
    }
  }

  loopJobs() {
    this.runMicrotasks();
    this.timers.runLoop(() => {
      this.runMicrotasks();
      const limit = this.maxSteps || this.rec?.maxSteps || 0;
      if (limit > 0 && ++this.timerRuns >= limit) {
        throw new RangeError(`[MaxSteps] 実行が最大ステップ数 ${limit.toLocaleString()} を超えたため停止しました`);
      }
    }, this.readline.io);
  }

  /** マイクロタスクを空になるまで動かし、拒否されて反応のない Promise が残っていれば、プログラムを止める */
  runMicrotasks() {
    // Node の process.nextTick の列（console.time の類の警告）は、マイクロタスクより先。マイクロタスクの中で積んだものは、列が空になった後（Node と同じ）
    do {
      while (this.ticks.length > 0) this.ticks.shift()();
      while (this.microtasks.length > 0) this.microtasks.shift()();
    } while (this.ticks.length > 0);
    for (const p of this.pendingRejections) throw this.promise.reasonOf(p);
  }

  /**
   * いちばん外の var・関数の宣言の名前を、グローバルのオブジェクトからも読み書きできるようにする
   * （本物はグローバルのオブジェクトのプロパティ。strict でない関数の this.x・globalThis.x で見える）。
   * 値はグローバルのスコープに置いたまま（変数の写しに出す。ADR-102 の決定 8）、プロパティは読み書きを渡す getter／setter にする。
   * 本物と同じく、delete では消えない（configurable: false）。組み込みと同じ名前（var console など）は今までどおり
   */
  mirrorGlobalVars() {
    const scope = this.global;
    for (const name of scope.bindings.keys()) {
      if (scope.bindings.get(name) === TDZ || Object.prototype.hasOwnProperty.call(this.globalObject, name)) continue;
      Object.defineProperty(this.globalObject, name, {
        get: () => scope.bindings.get(name),
        set: (v) => { scope.bindings.set(name, v); },
        enumerable: true, configurable: false,
      });
    }
  }

  // ─── 組み込み ───────────────────────────────────────────────────────────────

  makeGlobalObject() {
    const g = {};
    const def = (name, value) => Object.defineProperty(g, name, { value, writable: true, configurable: true, enumerable: false });
    for (const k of HOST_GLOBALS) def(k, globalThis[k]);
    def('globalThis', g);
    def('Promise', this.promise.Promise);
    def('Proxy', makeProxyConstructor());   // 罠は利用者の関数としてホストが呼ぶ（proxy.js。ADR-107 の B6・P7-009）
    for (const k of ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'setImmediate', 'clearImmediate', 'Date']) def(k, this.timers[k]);
    const queueMicrotask = (callback) => {
      if (typeof callback !== 'function') {
        throw new TypeError(`The "callback" argument must be of type function. Received ${nodeReceived(callback)}`);
      }
      this.microtasks.push(() => { callback(); });
    };
    setSource(queueMicrotask, 'function queueMicrotask(callback) { [native code] }');
    Object.defineProperty(queueMicrotask, 'name', { value: 'queueMicrotask' });
    def('queueMicrotask', queueMicrotask);
    // structuredClone は自前で写す（structured-clone.js。ADR-107 の B1・P7-004）
    // 実行ごとに別の関数（利用者がプロパティを足しても、次の実行に残らない）。length は本物の (value, options) と同じ 2
    const clone = (...args) => structuredClone(...args);
    Object.defineProperties(clone, { name: { value: 'structuredClone' }, length: { value: 2 } });
    setSource(clone, 'function structuredClone(value, options) { [native code] }');
    def('structuredClone', clone);
    // Intl はホストのもの。DateTimeFormat の format()・formatToParts() の「今」だけ仮の時計にする（intl.js。ADR-107 の B2・P7-005）
    def('Intl', makeIntl(this.timers.now));
    // AbortSignal.timeout・performance は仮の時計（timers.js）、crypto は randomUUID・getRandomValues だけ（ADR-107 の B4・P7-007）
    def('AbortSignal', this.timers.AbortSignal);
    defineUnsupported(this.timers.Performance.prototype, UNSUPPORTED_PERFORMANCE, 'performance.');
    def('performance', this.timers.performance);
    def('crypto', makeCrypto());
    def('console', this.makeConsole());
    // process.stdout.write だけを用意する（違いの一覧の D-003。田中さんの選択 (a)）
    const write = (chunk) => {
      if (chunk === null) throw new TypeError('May not write null values to stream');
      if (typeof chunk !== 'string') {
        throw new TypeError(`The "chunk" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received type ${typeof chunk} (${describeValue(chunk)})`);
      }
      this.emit('write', chunk);
      return true;
    };
    const process = { stdout: { write } };
    // process.stdin は readline に渡すための物（列挙しない：console.log(process) は今までどおり。ADR-107 の B7 (b)・P7-011）
    this.readline = makeReadline(this, { defineUnsupported, stdout: process.stdout, received: nodeReceived });
    Object.defineProperty(process, 'stdin', { value: this.readline.stdin, writable: true, enumerable: false, configurable: true });
    defineUnsupported(process, UNSUPPORTED_PROCESS, 'process.');
    def('process', process);
    def('require', this.makeRequire());
    defineUnsupported(g, UNSUPPORTED_GLOBALS, '', (name, v) => def(name, v));
    return g;
  }

  /**
   * require（ADR-107 の「標準入力」・P7-010・P7-011）：fs と readline（node: つきも同じ物）だけを返す。ほかのモジュールは JSUnsupportedError。
   * fs は readFileSync で標準入力を読む形（'/dev/stdin' か 0 を 'utf8' で）だけ。実行ごとに作る
   */
  makeRequire() {
    const readFileSync = (path, options) => {
      const encoding = typeof options === 'string' ? options : options?.encoding;
      if ((path === 0 || path === '/dev/stdin') && typeof encoding === 'string' && /^utf-?8$/i.test(encoding)) {
        const text = this.stdin;
        this.stdin = '';
        return text;
      }
      throw new JSUnsupportedError("fs.readFileSync（標準入力を読む readFileSync('/dev/stdin', 'utf8')・readFileSync(0, 'utf8') のほかの形）", null,
        "fs.readFileSync (other than readFileSync('/dev/stdin', 'utf8') and readFileSync(0, 'utf8'))");
    };
    setSource(readFileSync, 'function readFileSync(path, options) { [native code] }');
    const fs = { readFileSync };
    defineUnsupported(fs, UNSUPPORTED_FS, 'fs.');
    const modules = new Map([['fs', fs], ['readline', this.readline.readline]]);
    const require = (id) => {
      if (typeof id !== 'string') {
        throw withCode(runtimeError(TypeError, `The "id" argument must be of type string. Received ${nodeReceived(id)}`,
          "require にはモジュールの名前を文字列で渡します（例：require('fs')）", null), 'ERR_INVALID_ARG_TYPE');
      }
      const mod = modules.get(id.replace(/^node:/, ''));
      if (!mod) throw new JSUnsupportedError(`require('${id}')`, null);
      return mod;
    };
    setSource(require, 'function require(id) { [native code] }');
    return require;
  }

  /**
   * console（Node の Console と同じ書き方）。table・count・group の見出しは log、assert は warn、dir は log として残す。
   * group の字下げ（2 文字ずつ）は、console のすべての出力の各行に付く（process.stdout.write には付かない）
   */
  makeConsole() {
    const opts = { fnInfo: functionInfo, promiseInfo };
    const out = (level) => (...args) => { this.emit(level, format(args, opts)); };
    const log = out('log');
    const counts = new Map();
    const times = new Map();
    // ないラベル・同じラベルは、Node と同じく process.emitWarning の警告（標準エラー。process.nextTick で出すので、同期の部分の後・マイクロタスクの前）。
    // 番号（node:…）は本物ではプロセスの番号。エンジンは決まった数にする。初めての警告だけ、2 行目の案内を付ける（Node と同じ）
    let warned = false;
    const warning = (message) => {
      this.ticks.push(() => {
        const hint = warned ? '' : '\n(Use `node --trace-warnings ...` to show where the warning was created)';
        warned = true;
        this.emit('error', `(node:${WARNING_PID}) Warning: ${message}${hint}`);
      });
    };
    const timeLog = (name, label, data) => {
      if (!times.has(label)) {
        warning(`No such label '${label}' for console.${name}()`);
        return false;
      }
      log('%s: %s', label, formatTime(this.timers.elapsed() - times.get(label)), ...data);
      return true;
    };
    let indent = '';
    this.groupIndent = () => indent;
    const group = (...data) => { if (data.length > 0) log(...data); indent += '  '; };
    const methods = {
      log, info: out('info'), debug: out('debug'), warn: out('warn'), error: out('error'),
      dirxml: (...data) => log(...data),
      dir: (value, options) => {
        const o = isObject(options) ? options : {};
        this.emit('log', inspect(value, { ...opts, depth: o.depth, showHidden: o.showHidden === true }));
      },
      table: (data, properties) => {
        const text = formatTable(data, properties, opts);
        if (text === null) log(data);
        else log(text);
      },
      assert: (expression, ...args) => {
        if (expression) return;
        if (args.length > 0 && typeof args[0] === 'string') args[0] = `Assertion failed: ${args[0]}`;
        else args.unshift('Assertion failed');
        out('warn')(...args);
      },
      count: (label = 'default') => {
        label = `${label}`;
        const n = (counts.get(label) ?? 0) + 1;
        counts.set(label, n);
        log(`${label}: ${n}`);
      },
      countReset: (label = 'default') => { counts.delete(`${label}`); },
      // console.time の類（ADR-107 の B5・P7-008）。時間は仮の時計（timers.js の elapsed）、書き方は Node の formatTime
      time: (label = 'default') => {
        label = `${label}`;
        if (times.has(label)) warning(`Label '${label}' already exists for console.time()`);
        else times.set(label, this.timers.elapsed());
      },
      timeEnd: (label = 'default') => {
        label = `${label}`;
        if (timeLog('timeEnd', label, [])) times.delete(label);
      },
      timeLog: (label = 'default', ...data) => { timeLog('timeLog', `${label}`, data); },
      group,
      groupCollapsed: group,
      groupEnd: () => { indent = indent.slice(0, -2); },
    };
    for (const k of UNSUPPORTED_CONSOLE) methods[k] = () => { throw new JSUnsupportedError(`console.${k}`, null); };
    // 本物と同じく、それぞれの名前（console.log.name は 'log'。log・group は 2 つの名前で使うので、包んで別の関数にする）
    for (const k of Object.keys(methods)) {
      const fn = methods[k];
      methods[k] = (...args) => fn(...args);
      Object.defineProperty(methods[k], 'name', { value: k, configurable: true });
    }
    return methods;
  }

  /** 出力を残す（記録するときは Recorder にも。write は改行で区切る。console の出力には group の字下げを付ける） */
  emit(level, text) {
    const indent = level === 'write' ? '' : this.groupIndent();
    if (indent !== '') text = indent + text.replaceAll('\n', `\n${indent}`);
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
  hoist(stmts, env, varScope, paramNames = []) {
    if (varScope) {
      const names = varNames(stmts);
      if (!env.strict) {
        for (const fd of annexBFunctions(stmts, new Set([...paramNames, ...lexicalNames(stmts)]))) {
          ANNEX_B_FUNCTIONS.add(fd);
          names.push(fd.id.name);
        }
      }
      for (const name of names) if (!env.bindings.has(name)) env.define(name, undefined);
    }
    for (const name of lexicalNames(stmts)) env.define(name, TDZ);
    for (const s of stmts) {
      const fd = declaredFunction(s);
      if (fd) env.define(fd.id.name, this.makeFunction(fd, env, fd.id.name));
    }
  }

  /**
   * 宣言の形（パターン）に値を結ぶ
   * @param {'var'|'let'|'const'|'param'|'assign'} mode
   * @param {{ top?: boolean, iterNode?: object, iter?: string, objText?: string, depth1?: boolean, outerKey?: string|null, outerText?: string }|null} [src]
   *   値の出どころ（例外の文面に使う。V8 の CallPrinter に合わせる。P2-108）：
   *   top はいちばん外の形（iterNode は const [a] = 右 の右の式、iter は [ … ] の例外に書く名前、objText は { … } の例外に書く右の書き方。無ければ値の型で書く）。depth1 はいちばん外の { … } のプロパティの値の形
   *   （outerKey はそのプロパティの名前、計算した名前なら null。outerText は外の右の書き方）。どれでもなければ、それより深い入れ子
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
        const ref = yield this.evRef(p, env);
        yield this.refSet(ref, value, p, env);
        return undefined;
      }
      case 'AssignmentPattern':
        if (value === undefined) {
          value = yield this.evNamed(p.right, env, p.left.type === 'Identifier' ? p.left.name : null);
          // 入れ子で既定値を使ったときは、本物は既定値の式をいちばん外の右と同じに書く
          if (!src?.top) src = { top: true, objText: this.callPrinter(p.right) };
        }
        return yield this.bind(p.left, value, env, mode, src);
      case 'ArrayPattern': {
        const it = this.getIterator(value, p, () => this.patternIterMessage(value, src));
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
              yield this.bind(el.argument, rest, env, mode, {});
              continue;
            }
            yield this.bind(el, next(), env, mode, {});
          }
        } catch (e) {
          if (!done && !isFatal(e)) closeIterator(it, p.loc, e);
          throw e;
        }
        if (!done) closeIterator(it, p.loc);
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
            yield this.bind(q.argument, rest, env, mode, {});
            continue;
          }
          const key = q.computed ? toPropertyKey(yield this.ev(q.key, env)) : q.key.type === 'Identifier' ? q.key.name : String(q.key.value);
          used.push(key);
          const inner = src?.top
            ? { depth1: true, outerKey: q.computed ? null : String(key), outerText: src.objText } : {};
          yield this.bind(q.value, this.getMember(value, key, q), env, mode, inner);
        }
        return undefined;
      }
    }
    throw new JSUnsupportedError(p.type, p.loc);
  }

  /** [ … ] の形に繰り返せない値を入れたときの文面（V8 と同じ。P2-108） */
  patternIterMessage(value, src) {
    const ja = `${jaValue(value)} は繰り返せないので、配列の形 [ … ] で分割代入できません（配列・文字列などではありません）`;
    const noLoad = ' is not iterable (cannot read property Symbol(Symbol.iterator))';
    if (src?.top && src.iterNode) {
      const m = this.declIterMessage(src.iterNode);
      if (m) return m;
    }
    if (src?.top && src.iter) return [`${src.iter} is not iterable`, ja];
    if (src?.depth1) {
      const outer = src.outerText ?? defaultSite(value);
      if (value === null || value === undefined) {
        return [`Cannot destructure property 'Symbol(Symbol.iterator)' of '${outer}' as it is ${value}.`,
          `${outer} の中の値が ${value} なので、配列の形 [ … ] で分割代入できません`];
      }
      return [outer + noLoad, ja];
    }
    return [defaultSite(value) + noLoad, ja];
  }

  /** null・undefined を { … } の形で分割代入したときの例外（本物と同じ文面） */
  destructureError(p, value, src) {
    const first = p.properties[0];
    const firstKey = first && first.type !== 'RestElement' && !first.computed
      ? (first.key.type === 'Identifier' ? first.key.name : String(first.key.value)) : null;
    const top = !src || src.top;
    if (!top && firstKey !== null) return this.readError(value, firstKey, p);
    if (src?.depth1 && first?.type !== 'RestElement') {
      const outer = src.outerText ?? defaultSite(value);
      if (src.outerKey !== null) {
        return runtimeError(TypeError, `Cannot destructure property '${src.outerKey}' of '${outer}' as it is ${value}.`,
          `${outer} の「${src.outerKey}」は ${value} なので、分割代入できません`, p.loc);
      }
      return runtimeError(TypeError, `Cannot destructure '${outer}' as it is ${value}.`, `${outer} の中の値が ${value} なので、分割代入できません`, p.loc);
    }
    if (!top) {
      return runtimeError(TypeError, `Cannot read properties of ${value}`,
        `${value} は分割代入できません（{ … } の形で取り出す値が ${value} です）`, p.loc);
    }
    const text = src?.objText ?? defaultSite(value);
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
    if (name !== null && node.type === 'ClassExpression' && !node.id) this.pendingClassName = name;
    return yield this.ev(node, env);
  }

  /**
   * 利用者の関数を、ホストの関数として作る
   * @param {string} [text] 本物の f.toString() の文字列（既定は node のソース。メソッドは呼ぶ側がキーから渡す）
   */
  makeFunction(node, closure, name = '', kind = node.type === 'ArrowFunctionExpression' ? 'arrow' : 'function', home = undefined,
    text = this.source.slice(node.range[0], node.range[1])) {
    const interp = this;
    const strict = closure.strict || (node.body.type === 'BlockStatement' && hasUseStrict(node.body.body));
    let f;
    if (kind === 'arrow') f = (...args) => interp.callFromHost(f, undefined, args);
    // メソッド・ジェネレーター関数・async 関数は new で呼べない（本物と同じく、ホストの関数も constructor を持たない）
    else if (kind === 'method' || node.generator || node.async) f = { m(...args) { return interp.callFromHost(f, this, args); } }.m;
    else if (!strict && makeSloppyHost) {
      // strict でない関数は、本物と同じく自分の arguments・caller（null）を持つ（ホストの strict でない関数として作る。
      // ホストが this の undefined をホストのグローバルに変えるので、元に戻す。プリミティブの箱詰めは call と同じ）
      f = makeSloppyHost((thisArg, args, newTarget) => (newTarget ? interp.constructFromHost(f, args, newTarget, thisArg)
        : interp.callFromHost(f, thisArg === globalThis ? undefined : thisArg, args)));
    } else f = function (...args) { return new.target ? interp.constructFromHost(f, args, new.target, this) : interp.callFromHost(f, this, args); };
    let length = 0;
    for (const p of node.params) { if (p.type === 'AssignmentPattern' || p.type === 'RestElement') break; length++; }
    Object.defineProperty(f, 'name', { value: name, configurable: true });
    Object.defineProperty(f, 'length', { value: length, configurable: true });
    // ジェネレーター関数の prototype：作るジェネレーターの物のプロトタイプ（%GeneratorPrototype% を継ぐ。ADR-104 の決定 1）
    if (node.generator) {
      // async ジェネレーター関数は %AsyncGeneratorPrototype%・%AsyncGeneratorFunction.prototype%（P4-007）
      const genProto = node.async ? this.asyncGeneratorPrototype : this.generatorPrototype;
      Object.defineProperty(f, 'prototype', { value: Object.create(genProto), writable: true, enumerable: false, configurable: false });
      Object.setPrototypeOf(f, genProto.constructor);   // %GeneratorFunction.prototype%（ADR-104 の決定 7）
    } else if (node.async) Object.setPrototypeOf(f, this.asyncFunctionPrototype);   // %AsyncFunction.prototype%（ADR-105 の決定 8）
    // 名前のある関数の式は、自分の名前で自分を指せる
    let scope = closure;
    if (node.type === 'FunctionExpression' && node.id) {
      scope = new Env(closure, 'block');
      scope.declareConst(node.id.name, f);
    }
    if (node.body.type === 'BlockStatement') FUNCTION_BODIES.add(node.body);
    FUNCS.set(f, { node, closure: scope, name, strict, kind, home });
    setSource(f, text);
    return f;
  }

  /** メソッドの toString の文字列：キー（get・set を含む）から本体の終わりまで。static は付けない（本物と同じ） */
  methodSource(m) {
    const text = this.source.slice(m.range[0], m.value.range[1]);
    return m.static ? text.replace(/^static(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*/, '') : text;
  }

  /** 組み込み（ホスト）から呼ばれた：入れ子の drive で最後まで動かす */
  callFromHost(f, thisArg, args) {
    return drive(this.call(f, thisArg, args, null));
  }

  /**
   * Reflect.construct(target, args, newTarget) の、利用者の関数で new で呼べない物（アロー関数・メソッド・ジェネレーター関数）。
   * ホストに任せると、文面がホストの評価器のソースになるので、本物と同じく利用者の関数のソースで書く（target を先に見る）
   */
  checkReflectConstruct(args, loc) {
    for (const v of args.length > 2 ? [args[0], args[2]] : [args[0]]) {
      if (FUNCS.has(v) && !this.isConstructorValue(v)) {
        throw runtimeError(TypeError, `${noSideEffectsToString(v)} is not a constructor`,
          'Reflect.construct に渡した関数は、new で呼び出せません（アロー関数・メソッド・ジェネレーター関数は new で呼べません）', loc);
      }
    }
  }

  /**
   * @param {object} [made] ホストの関数が new で作った this（new.target.prototype を読んで作った物）。
   *   本物は prototype を 1 回だけ読むので、作り直さずに使う（new.target が Proxy のとき get の罠を 2 回呼ばない。P7-009）
   */
  constructFromHost(f, args, newTarget = f, made = undefined) {
    return drive(this.construct(f, args, null, newTarget, made));
  }

  /**
   * 関数を呼ぶ（利用者の関数は同じトランポリンに積む。ホストの関数はそのまま呼ぶ）
   * @param {Function|undefined} [newTarget] new で呼んだときの new.target
   * @param {{ thisValue: any }|null} [ctorCtx] クラスの constructor の this（派生クラスは super(...) が入れる）
   */
  * call(f, thisArg, args, callNode, newTarget = undefined, ctorCtx = null) {
    const info = FUNCS.get(f);
    if (!info) {
      const outerLoc = this.hostCallLoc;
      try {
        if (f === JSON.parse) return jsonParse(args[0], args[1], callNode?.loc ?? null);
        if (f === Reflect.construct) this.checkReflectConstruct(args, callNode?.loc ?? null);
        // 組み込みを呼んだ所（Promise.all(1) のように、組み込みが作って拒否に使う例外の行。P4-002）
        this.hostCallLoc = callNode?.loc ?? this.hostCallLoc;
        return markIfTouchesProxy(hostApply(f, thisArg, args, this.ownBuiltins));   // 鎖に Proxy がある答えに印（P7-009）。f.toString()・String(f) は利用者の関数のソース（P2-106）
      } catch (e) {
        if (callNode && !isFatal(e)) hostFail(e, callNode.loc);
        if (callNode && e instanceof JSUnsupportedError) e.loc ??= callNode.loc;   // 組み込みがまだ扱わない（GeneratorFunction など）
        throw e;
      } finally {
        this.hostCallLoc = outerLoc;
      }
    }
    if (info.kind === 'class' && newTarget === undefined) {
      throw runtimeError(TypeError, `Class constructor ${info.name} cannot be invoked without 'new'`,
        `クラス「${info.name}」は new を付けて呼び出します（new ${info.name}(…)）`, callNode?.loc ?? null);   // 組み込みから呼ばれたときは、組み込みを呼んだ所
    }
    if (this.callDepth >= this.maxCallDepth) {
      throw runtimeError(RangeError, 'Maximum call stack size exceeded',
        `関数の呼び出しが深くなりすぎました（${this.maxCallDepth.toLocaleString()} 段）。再帰が止まっていないかもしれません（止める条件を確かめます）`,
        (callNode ?? info.node).loc);
    }
    let thisValue;
    if (info.kind !== 'arrow') thisValue = info.strict ? thisArg : thisArg === null || thisArg === undefined ? this.globalObject : Object(thisArg);
    const { node } = info;
    // 変数の写しに this を見せるのは、オブジェクトを受け手にして呼んだとき（派生クラスの constructor は super(...) の後）だけ（Env の shownThis）
    const showThis = thisArg === TDZ || (thisArg !== null && typeof thisArg === 'object');
    const env = new Env(info.closure, 'function', { strict: info.strict, arrow: info.kind === 'arrow', thisValue, showThis });
    if (info.kind !== 'arrow') Object.assign(env, { home: info.home, newTarget, funcObj: f, ctorCtx });
    if (info.kind !== 'arrow' && usesArguments(node)) {
      // 単純でない引数（既定値・分割・残り）を持つ関数は、strict でなくても strict の形（本物と同じ）
      const simple = node.params.every(p => p.type === 'Identifier');
      env.define('arguments', info.strict || !simple ? makeArguments(args) : makeSloppyArguments(args, f, env, node.params));
    }
    if (node.generator) return yield this.startGenerator(f, info, env, args, callNode);
    if (node.async) return startAsync(this, f, args, callNode, () => this.asyncBody(info, env, args, callNode));
    this.rec?.pushFrame(this.frameOf(info, node, args, callNode), env);
    this.callDepth++;
    try {
      // 親のないクラスの constructor：フィールドは、引数を結ぶ前に作る（本物は constructor の中から初期化の関数を呼ぶ）
      if (ctorCtx?.initBase) yield this.initFields(f, info, ctorCtx.thisValue);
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

  /**
   * 呼び出しのフレーム（Recorder のコールスタックに積むもの）。callId は呼び出しの番号（1 から。ほかの言語のエンジンと同じ名前）。
   * 組み込みから続けて呼ばれた呼び出し（map・sort のコールバック）は、間に浅いイベントがなく、画面は番号でしか見分けられない（台帳 XR-076）
   */
  frameOf(info, node, args, callNode, callId = ++this.callCount) {
    return { name: info.name || '(anonymous)', loc: (callNode ?? node).loc, args: args.map(a => this.rec.clone(a)), callId };
  }

  /**
   * ジェネレーター関数を呼ぶ：引数を結び巻き上げてから、本体を動かさずにジェネレーターの物を返す（ADR-104 の決定 1）。
   * 本物と同じく、引数の既定値の式は呼んだときに動く（例外もそこで投げる）
   */
  * startGenerator(f, info, env, args, callNode) {
    const { node } = info;
    const callId = ++this.callCount;   // 引数を結ぶときと本体のフレームは、同じ呼び出し
    this.rec?.pushFrame(this.frameOf(info, node, args, callNode, callId), env);
    this.callDepth++;
    try {
      yield this.bindParams(node, args, env);
      this.hoist(node.body.body, env, true, node.params.flatMap(p => patternNames(p)));
    } finally {
      this.callDepth--;
      this.rec?.popFrame();
    }
    const body = () => this.generatorBody(info, env, args, callNode, callId);
    if (node.async) return createAsyncGenerator(this, f, args, callNode, body);
    return createGenerator(this, f, env, args, callNode, body, node.loc);
  }

  /** async 関数の本体（async.js の Trampoline が動かす。呼んだときに始まり、await で止まる。ADR-105 の決定 4） */
  * asyncBody(info, env, args, callNode) {
    const { node } = info;
    this.rec?.pushFrame(this.frameOf(info, node, args, callNode), env);
    this.callDepth++;
    try {
      if (node.body.type !== 'BlockStatement') {
        yield this.bindParams(node, args, env);
        return yield this.ev(node.body, env);
      }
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

  /** ジェネレーターの本体（generators.js の Trampoline が動かす。最初の next() で始まる） */
  * generatorBody(info, env, args, callNode, callId) {
    const { node } = info;
    this.rec?.pushFrame(this.frameOf(info, node, args, callNode, callId), env);
    this.callDepth++;
    try {
      this.pendingCall = { bound: true };   // 引数は呼んだときに結んだ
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

  /**
   * yield*（ADR-104 の決定 2。ECMAScript の YieldExpression : yield* AssignmentExpression）。
   * 内側の取り出し役を 1 つずつ進め、内側の結果の物をそのまま外へ渡す（本物と同じく value を読まない）。
   * 外の next(v)・throw(e)・return(v) は内側へ渡す。内側に throw がなければ return() を呼んでから TypeError。
   * 内側の return の値（done: true の value）が式の値。内側がジェネレーターなら、next() で外側の流れの上につながる（田中さんの決定 2）
   */
  * yieldDelegate(n, env) {
    const value = yield this.ev(n.argument, env);
    const method = value === null || value === undefined ? undefined : value[Symbol.iterator];
    if (typeof method !== 'function') {
      const site = DELEGATE_SITE.has(n.argument.type) && foldLiteral(n.argument) === NOT_FOLDED
        && !(n.argument.type === 'UnaryExpression' && !['-', '+', '~'].includes(n.argument.operator));
      throw runtimeError(TypeError, site ? 'yield* (intermediate value) is not iterable'
        : `${defaultSite(value)} is not iterable (cannot read property Symbol(Symbol.iterator))`,
      `${jaValue(value)} は繰り返せないので、yield* で 1 つずつ取り出せません（配列・文字列・ジェネレーターなどではありません）`, n.loc);
    }
    const iterator = method.call(value);
    if (!isObject(iterator)) {
      throw runtimeError(TypeError, 'Result of the Symbol.iterator method is not an object',
        '[Symbol.iterator]() が返した値がオブジェクトではないので、yield* で取り出せません', n.loc);
    }
    const nextMethod = iterator.next;   // 本物と同じく、next は始めに 1 回だけ読む
    const check = (r) => {
      if (!isObject(r)) {
        throw runtimeError(TypeError, `Iterator result ${describeValue(r)} is not an object`,
          `取り出し役の next()・throw()・return() が返した値（${jaValue(r)}）がオブジェクトではありません（{ value, done } の形で返します）`, n.loc);
      }
      return r;
    };
    const callMethod = (m, name, arg) => {
      if (typeof m !== 'function') {
        throw runtimeError(TypeError, `${defaultSite(m)} is not a function`,
          `取り出し役の ${name} が関数ではありません（${jaValue(m)}）`, n.loc);
      }
      return check(m.call(iterator, arg));
    };
    let mode = 'next';
    let received;
    for (;;) {
      let inner;
      if (mode === 'next') {
        inner = callMethod(nextMethod, 'next', received);
        if (inner.done) return inner.value;
      } else if (mode === 'throw') {
        const t = iterator.throw;
        if (t === null || t === undefined) {
          // 内側を閉じてから（return() があれば呼ぶ）、throw がないことを知らせる
          const r = iterator.return;
          if (r !== null && r !== undefined) callMethod(r, 'return');
          throw runtimeError(TypeError, "The iterator does not provide a 'throw' method.",
            '取り出し役に throw() がないので、yield* の中へ例外を渡せません（取り出し役は閉じました）', n.loc);
        }
        inner = callMethod(t, 'throw', received);
        if (inner.done) return inner.value;
      } else {
        const r = iterator.return;
        if (r === null || r === undefined) throw new ReturnSignal(received);
        inner = callMethod(r, 'return', received);
        if (inner.done) throw new ReturnSignal(inner.value);
      }
      try {
        received = yield new YieldSignal(inner, true, n.loc);
        mode = 'next';
      } catch (e) {
        if (isFatal(e)) throw e;
        if (e instanceof ReturnSignal) { mode = 'return'; received = e.value; } else { mode = 'throw'; received = e; }
      }
    }
  }

  /**
   * async ジェネレーターの中の yield*（P5-001。ECMAScript の YieldExpression : yield* AssignmentExpression の async の場合）。
   * 内側は async の取り出し役（[Symbol.asyncIterator]()。なければ同期の取り出し役を包む）。next(v)・throw(e)・return(v) の結果を待ち、
   * 内側の結果の value を取り出して外へ渡す（AsyncGeneratorYield。値は待たない）。外の return(v) は v を待ってから内側へ渡す。
   * 内側に throw がなければ return() を待ってから TypeError。内側が async ジェネレーターなら、next() で外側の流れの上につながる。
   * 待つ・止まる合図に yield* の場所を付ける（止まった外側の流れの行。ADR-106 の決定 11）
   */
  * asyncYieldDelegate(n, env) {
    const value = yield this.ev(n.argument, env);
    const iterator = FOR_AWAIT.getAsyncIterator.call(this, value, n, true);
    const nextMethod = iterator.next;   // 本物と同じく、next は始めに 1 回だけ読む
    const check = (r) => {
      if (!isObject(r)) {
        throw runtimeError(TypeError, `Iterator result ${describeValue(r)} is not an object`,
          `取り出し役の next()・throw()・return() の結果（${jaValue(r)}）がオブジェクトではありません（{ value, done } の形で返します）`, n.loc);
      }
      return r;
    };
    const callMethod = function* (m, name, arg) {
      if (typeof m !== 'function') {
        throw runtimeError(TypeError, `${defaultSite(m)} is not a function`,
          `取り出し役の ${name} が関数ではありません（${jaValue(m)}）`, n.loc);
      }
      return check(yield new AwaitSignal(arg === NO_ARG ? m.call(iterator) : m.call(iterator, arg), n.loc));
    };
    let mode = 'next';
    let received;
    for (;;) {
      let inner;
      if (mode === 'next') {
        inner = yield callMethod(nextMethod, 'next', received);
        if (inner.done) return inner.value;
      } else if (mode === 'throw') {
        const t = iterator.throw;
        if (t === null || t === undefined) {
          // 内側を閉じてから（return() があれば呼んで待つ）、throw がないことを知らせる（AsyncIteratorClose）
          const r = iterator.return;
          if (r !== null && r !== undefined) yield callMethod(r, 'return', NO_ARG);
          throw runtimeError(TypeError, "The iterator does not provide a 'throw' method.",
            '取り出し役に throw() がないので、yield* の中へ例外を渡せません（取り出し役は閉じました）', n.loc);
        }
        inner = yield callMethod(t, 'throw', received);
        if (inner.done) return inner.value;
      } else {
        const r = iterator.return;
        // return がなければ、v をもう一度待ってから終わる（本物と同じ。内側の return() の結果の value は待たない）
        if (r === null || r === undefined) throw new ReturnSignal(yield new AwaitSignal(received, n.loc));
        inner = yield callMethod(r, 'return', received);
        if (inner.done) throw new ReturnSignal(inner.value);
      }
      try {
        received = yield new YieldSignal(inner.value, false, n.loc);
        mode = 'next';
      } catch (e) {
        if (isFatal(e)) throw e;
        if (!(e instanceof ReturnSignal)) { mode = 'throw'; received = e; continue; }
        // 外の return(v) は、v を待ってから内側の return へ渡す（AsyncGeneratorUnwrapYieldResumption）。
        // v が拒否されたとき、本物（Node 22 の V8）は拒否の理由を内側の next へ渡す（仕様では throw。本物に合わせる）
        try {
          received = yield new AwaitSignal(e.value, n.loc);
          mode = 'return';
        } catch (err) {
          if (isFatal(err)) throw err;
          mode = 'next';
          received = err;
        }
      }
    }
  }

  /** 引数を結ぶ（既定値・分割・残りの引数） */
  * bindParams(node, args, env) {
    for (let i = 0; i < node.params.length; i++) {
      const p = node.params[i];
      if (p.type === 'RestElement') yield this.bind(p.argument, args.slice(i), env, 'param', { top: true });
      else yield this.bind(p, args[i], env, 'param', { top: true });
    }
  }

  /** new で呼ぶ（newTarget は new.target。super(...) は子のクラスを渡す） */
  * construct(f, args, newNode, newTarget = f, made = undefined) {
    const info = FUNCS.get(f);
    if (!info) {
      let obj;
      try {
        obj = hostConstruct(f, args, newTarget);   // new Error(f)・new String(f) の関数は表のソース（P5-014）
      } catch (e) {
        if (newNode && !isFatal(e)) hostFail(e, newNode.loc);
        if (newNode && e instanceof JSUnsupportedError) e.loc ??= newNode.loc;
        throw e;
      }
      if (newNode && ERROR_CTORS.has(f)) attachLoc(obj, newNode.loc);
      return obj;
    }
    if (info.kind === 'class') return yield this.constructClass(f, info, args, newNode, newTarget, made);
    const obj = made ?? Object.create(protoOf(newTarget));
    const r = yield this.call(f, obj, args, newNode, newTarget);
    return isObject(r) ? r : obj;
  }

  // ─── クラス ─────────────────────────────────────────────────────────────────

  /** クラスを new で呼ぶ */
  * constructClass(f, info, args, newNode, newTarget, made) {
    if (!info.derived) {
      const obj = made ?? Object.create(protoOf(newTarget));
      if (!info.node) {
        yield this.inFrame(info.name, info.classNode.body, this.memberEnv(info.closure, obj, info.home), () => this.initFields(f, info, obj));
        return obj;
      }
      const r = yield this.call(f, obj, args, newNode, newTarget, { thisValue: obj, initBase: true });
      return isObject(r) ? r : obj;
    }
    // constructor を書かない子クラスは、親の constructor を同じ引数で呼ぶ（D-009）。本物は、書かなくても constructor の関数があり、呼び出しが 1 段深くなる
    if (!info.node) {
      return yield this.inFrame(info.name, info.classNode.body, this.memberEnv(info.closure, undefined, info.home),
        () => this.superConstruct(f, info, args, newNode, newTarget, null));
    }
    const ctx = { thisValue: TDZ };
    const r = yield this.call(f, TDZ, args, newNode, newTarget, ctx);
    if (isObject(r)) return r;
    if (r !== undefined) {
      throw runtimeError(TypeError, 'Derived constructors may only return object or undefined',
        '子のクラスの constructor が返せるのは、オブジェクトか undefined だけです', (newNode ?? info.node).loc);
    }
    if (ctx.thisValue === TDZ) throw superFirstError(newNode ?? info.node);
    return ctx.thisValue;
  }

  /** 親のクラスの constructor を呼び、this を結んでフィールドを作る（super(...)）。fenv は constructor のスコープ */
  * superConstruct(f, info, args, node, newTarget, fenv) {
    const parent = Object.getPrototypeOf(f);
    if (!this.isConstructorValue(parent)) {
      // extends null のクラスの親は Function.prototype（本物の文面は null）
      const what = parent === Function.prototype ? 'null' : describeValue(parent);
      throw runtimeError(TypeError, `Super constructor ${what} of ${info.name || 'anonymous class'} is not a constructor`,
        `親のクラス（${what}）は new で呼び出せません`, (node ?? info.classNode).loc);
    }
    const obj = yield this.construct(parent, args, node, newTarget);
    if (fenv) {
      if (fenv.thisValue !== TDZ) {
        throw runtimeError(ReferenceError, 'Super constructor may only be called once', 'super(…) は 1 回だけ呼び出せます', node.loc);
      }
      fenv.thisValue = obj;
      fenv.ctorCtx.thisValue = obj;
    }
    yield this.initFields(f, info, obj);
    return obj;
  }

  /** 値が new で呼べるか（利用者の関数・クラスと、ホストのコンストラクター） */
  isConstructorValue(v) {
    if (typeof v !== 'function') return false;
    v = innermostTarget(v);   // Proxy は、もとで決まる（罠を呼ばない。P7-009）
    const info = FUNCS.get(v);
    return info ? (info.kind === 'function' && !info.node.generator && !info.node.async) || info.kind === 'class' : isConstructor(v);
  }

  /** フィールドの初期化の式・静的なブロックを動かすスコープ（this と super の探し始めを持つ） */
  memberEnv(classScope, thisValue, home) {
    const e = new Env(classScope, 'function', { strict: true, thisValue });
    Object.assign(e, { home, newTarget: undefined });
    return e;
  }

  /**
   * 利用者の関数の呼び出しと同じように、1 段深いフレームで動かす（本物が作る関数：書かない constructor・フィールドの初期化・静的な初期化）
   * @param {() => Generator} body
   */
  * inFrame(name, node, env, body) {
    if (this.callDepth >= this.maxCallDepth) {
      throw runtimeError(RangeError, 'Maximum call stack size exceeded',
        `関数の呼び出しが深くなりすぎました（${this.maxCallDepth.toLocaleString()} 段）。再帰が止まっていないかもしれません（止める条件を確かめます）`, node.loc);
    }
    this.rec?.pushFrame({ name, loc: node.loc, args: [], callId: ++this.callCount }, env);
    this.callDepth++;
    try {
      // フレームの始まりから終わりまでを 1 つのイベントの組にする（比べる道具は、フレームの最初のイベントの組をフレームの範囲とみなす）
      const tok = this.rec?.enter(node, env, this.depth, this.callDepth);
      const v = yield body();
      if (tok) this.rec.exit(tok, undefined);
      return v;
    } finally {
      this.callDepth--;
      this.rec?.popFrame();
    }
  }

  /** インスタンスに #private のメソッドの印と、フィールドを作る（書いた順に。フィールドがあれば、本物と同じく初期化の関数のフレームで） */
  * initFields(f, info, obj) {
    if (info.hasPrivateMethods) {
      if (info.brand.has(obj)) {
        throw runtimeError(TypeError, `Cannot initialize private methods of class ${info.name} twice on the same object`,
          `同じオブジェクトに、クラス「${info.name}」の #private のメソッドを 2 回は作れません`, info.classNode.loc);
      }
      info.brand.add(obj);
    }
    if (!info.fields.length) return;
    const env = this.memberEnv(info.closure, obj, info.home);
    yield this.inFrame('<instance_members_initializer>', info.classNode.body, env, function* () {
      for (const fd of info.fields) yield this.defineField(fd, obj, env);
    }.bind(this));
  }

  /** フィールドを 1 つ作る（fd：{ key, entry, node }。entry は #private のとき。env は this を持つスコープ） */
  * defineField(fd, obj, env) {
    let v;
    if (fd.node.value) v = yield this.evNamed(fd.node.value, env, fd.fnName);
    if (fd.entry) {
      if (fd.entry.values.has(obj)) {
        throw runtimeError(TypeError, `Cannot initialize #${fd.entry.name} twice on the same object`,
          `同じオブジェクトに #${fd.entry.name} を 2 回は作れません`, fd.node.loc);
      }
      fd.entry.values.set(obj, v);
      return;
    }
    Object.defineProperty(obj, fd.key, { value: v, writable: true, enumerable: true, configurable: true });
  }

  /** クラスを作る（宣言と式。name は名前のないクラスの式に付ける名前） */
  * evalClass(n, env, name) {
    // クラスの中の名前のスコープは、変数の写しに出さない（メソッドの中で、外のクラスの名前がメソッドの変数に混ざって見えないように。ADR-106 の決定 14）
    const classScope = new Env(env, 'block', { strict: true, hidden: true });
    if (n.id) classScope.declareConst(n.id.name, TDZ);
    const privateNames = new Map();
    classScope.privateNames = privateNames;
    let protoParent = Object.prototype;
    let ctorParent = Function.prototype;
    if (n.superClass) {
      const sup = yield this.ev(n.superClass, classScope);
      if (sup === null) {
        protoParent = null;
      } else {
        if (!this.isConstructorValue(sup)) {
          // 関数（アロー関数・ジェネレーター関数など）は、本物と同じくソースで書く
          const what = typeof sup === 'function' ? noSideEffectsToString(sup)
            : isObject(sup) ? objectLabel(sup).replace(/^object '(.*)'$/, '$1') : describeValue(sup);
          throw runtimeError(TypeError, `Class extends value ${what} is not a constructor or null`,
            `extends の後には、クラス（new で呼び出せる関数）か null を書きます（${what} は違います）`, n.superClass.loc);
        }
        const pp = sup.prototype;
        if (pp !== null && !isObject(pp)) {
          throw runtimeError(TypeError, `Class extends value does not have valid prototype property ${describeValue(pp)}`,
            `extends の後の関数の prototype が、オブジェクトでも null でもありません`, n.superClass.loc);
        }
        protoParent = pp;
        ctorParent = sup;
      }
    }
    const proto = Object.create(protoParent);
    const members = n.body.body;
    const ctorDef = members.find(m => m.type === 'MethodDefinition' && m.kind === 'constructor');
    const interp = this;
    const F = function (...args) {
      if (!new.target) return interp.callFromHost(F, this, args);   // 例外（new なしでは呼べない）
      return interp.constructFromHost(F, args, new.target, this);
    };
    Object.setPrototypeOf(F, ctorParent);
    let length = 0;
    for (const p of ctorDef?.value.params ?? []) { if (p.type === 'AssignmentPattern' || p.type === 'RestElement') break; length++; }
    Object.defineProperty(F, 'length', { value: length, configurable: true });
    Object.defineProperty(F, 'name', { value: n.id?.name ?? name ?? '', configurable: true });
    Object.defineProperty(F, 'prototype', { value: proto, writable: false, enumerable: false, configurable: false });
    Object.defineProperty(proto, 'constructor', { value: F, writable: true, enumerable: false, configurable: true });
    if (ctorDef) FUNCTION_BODIES.add(ctorDef.value.body);
    setSource(F, this.source.slice(n.range[0], n.range[1]));
    const info = {
      kind: 'class', node: ctorDef?.value ?? null, classNode: n, closure: classScope, name: F.name, strict: true,
      derived: n.superClass !== null && n.superClass !== undefined, home: proto, fields: [], brand: new WeakSet(), hasPrivateMethods: false,
    };
    FUNCS.set(F, info);

    // #private の名前を先に作る（メソッドの中から、後で書いた名前も使える）
    for (const m of members) {
      if (m.type === 'StaticBlock' || m.key.type !== 'PrivateIdentifier') continue;
      const pname = m.key.name;
      if (privateNames.has(pname)) continue;
      const kind = m.type === 'PropertyDefinition' ? 'field' : m.kind === 'method' ? 'method' : 'accessor';
      const entry = { name: pname, kind, className: F.name, values: new WeakMap(), fn: null, get: null, set: null };
      entry.has = kind === 'field' ? (o) => entry.values.has(o) : m.static ? (o) => o === F : (o) => info.brand.has(o);
      entry.isStatic = m.static;
      if (kind !== 'field' && !m.static) info.hasPrivateMethods = true;
      privateNames.set(pname, entry);
    }

    const statics = [];
    for (const m of members) {
      if (m.type === 'StaticBlock') { statics.push({ block: m }); continue; }
      if (m.type === 'MethodDefinition' && m.kind === 'constructor') continue;
      let key;
      let fnName;
      if (m.key.type === 'PrivateIdentifier') {
        key = null;
        fnName = `#${m.key.name}`;
      } else {
        key = m.computed ? toPropertyKey(yield this.ev(m.key, classScope)) : m.key.type === 'Identifier' ? m.key.name : String(m.key.value);
        fnName = typeof key === 'symbol' ? (key.description ? `[${key.description}]` : '') : key;
      }
      const target = m.static ? F : proto;
      if (m.type === 'PropertyDefinition') {
        const fd = { key, node: m, fnName, entry: key === null ? privateNames.get(m.key.name) : null };
        if (m.static) statics.push({ field: fd });
        else info.fields.push(fd);
        continue;
      }
      const fname = m.kind === 'get' || m.kind === 'set' ? `${m.kind} ${fnName}` : fnName;
      const fn = this.makeFunction(m.value, classScope, fname, 'method', target, this.methodSource(m));
      if (key === null) {
        const entry = privateNames.get(m.key.name);
        if (m.kind === 'method') entry.fn = fn;
        else entry[m.kind] = fn;
        continue;
      }
      if (m.kind === 'method') {
        Object.defineProperty(target, key, { value: fn, writable: true, enumerable: false, configurable: true });
      } else {
        const prev = Object.getOwnPropertyDescriptor(target, key);
        const other = m.kind === 'get' ? 'set' : 'get';
        Object.defineProperty(target, key, { [m.kind]: fn, [other]: prev?.[other], enumerable: false, configurable: true });
      }
    }
    if (n.id) classScope.bindings.set(n.id.name, F);
    // 静的なフィールドとブロック（this はクラス。書いた順に。本物と同じく、まとめて 1 つの初期化の関数のフレームで）
    if (statics.length) {
      const senv = this.memberEnv(classScope, F, F);
      yield this.inFrame('<static_initializer>', n.body, senv, function* () {
        for (const st of statics) {
          if (st.field) { yield this.defineField(st.field, F, senv); continue; }
          const benv = new Env(senv, 'function', { strict: true, thisValue: F });
          Object.assign(benv, { home: F, newTarget: undefined });
          this.hoist(st.block.body, benv, true);
          for (const s of st.block.body) yield this.ev(s, benv);
        }
      }.bind(this));
    }
    return F;
  }

  /** #name を、外側のクラスの名前の表から探す（宣言していない #name は構文エラーなので、必ずある） */
  privateEntry(id, env) {
    let e = env;
    while (!e.privateNames?.has(id.name)) e = e.parent;
    return e.privateNames.get(id.name);
  }

  /** 派生クラスの constructor で super(...) より前の this（本物と同じ文面） */
  thisValueOf(env, node) {
    const v = env.thisScope().thisValue;
    if (v === TDZ) throw superFirstError(node);
    return v;
  }

  /**
   * a.b・a[b]・super.b・a.#b の参照を作る（読む・書く・呼ぶの前に、左と名前を評価する）
   * @returns {{ kind: 'normal'|'super'|'private', obj: any, key?: any, home?: object, entry?: object }|typeof SHORT}
   */
  * evRef(m, env) {
    if (m.object.type === 'Super') {
      const s = env.thisScope();
      const obj = this.thisValueOf(env, m);
      const key = m.computed ? toPropertyKey(yield this.ev(m.property, env)) : m.property.name;
      return { kind: 'super', obj, key, home: s.home };
    }
    const obj = yield this.ev(m.object, env);
    if (obj === SHORT) return SHORT;
    if (m.optional && (obj === null || obj === undefined)) return SHORT;
    if (m.property.type === 'PrivateIdentifier') return { kind: 'private', obj, entry: this.privateEntry(m.property, env) };
    const key = m.computed ? toPropertyKey(yield this.ev(m.property, env)) : m.property.name;
    return { kind: 'normal', obj, key };
  }

  /** 参照から読む */
  * refGet(ref, node) {
    if (ref.kind === 'normal') return this.getMember(ref.obj, ref.key, node);
    if (ref.kind === 'super') {
      const proto = Object.getPrototypeOf(ref.home);
      if (proto === null) throw this.readError(proto, ref.key, node);
      try {
        return Reflect.get(proto, ref.key, ref.obj);
      } catch (e) {
        if (!isFatal(e)) hostFail(e, node.loc);
        throw e;
      }
    }
    const { obj, entry } = ref;
    if (obj === null || obj === undefined) throw this.readError(obj, `#${entry.name}`, node);
    if (!entry.has(obj)) throw this.privateBrandError(entry, obj, node, 'read');
    if (entry.kind === 'field') return entry.values.get(obj);
    if (entry.kind === 'method') return entry.fn;
    if (!entry.get) {
      throw runtimeError(TypeError, `'#${entry.name}' was defined without a getter`, `#${entry.name} には getter がないので、読めません`, node.loc);
    }
    return yield this.call(entry.get, obj, [], node);
  }

  /** 参照に書く */
  * refSet(ref, value, node, env) {
    if (ref.kind === 'normal') { this.setMember(ref.obj, ref.key, value, node, env); return; }
    if (ref.kind === 'super') {
      try {
        Reflect.set(Object.getPrototypeOf(ref.home) ?? {}, ref.key, value, ref.obj);
      } catch (e) {
        if (!isFatal(e)) hostFail(e, node.loc);
        throw e;
      }
      return;
    }
    const { obj, entry } = ref;
    if (obj === null || obj === undefined) {
      throw runtimeError(TypeError, `Cannot set properties of ${obj} (setting '#${entry.name}')`,
        `${obj} のプロパティ「#${entry.name}」には書けません（${obj} にはプロパティがありません）`, node.loc);
    }
    if (!entry.has(obj)) throw this.privateBrandError(entry, obj, node, 'write');
    if (entry.kind === 'field') { entry.values.set(obj, value); return; }
    if (entry.kind === 'method') {
      throw runtimeError(TypeError, `Private method '#${entry.name}' is not writable`, `#private のメソッド #${entry.name} には、値を入れられません`, node.loc);
    }
    if (!entry.set) {
      throw runtimeError(TypeError, `'#${entry.name}' was defined without a setter`, `#${entry.name} には setter がないので、書けません`, node.loc);
    }
    yield this.call(entry.set, obj, [value], node);
  }

  /** #private を持たないオブジェクトに使ったときの例外（本物と同じ文面） */
  privateBrandError(entry, obj, node, mode) {
    if (entry.kind !== 'field') {
      const en = entry.isStatic ? `Receiver must be class ${entry.className}` : `Receiver must be an instance of class ${entry.className}`;
      return runtimeError(TypeError, en, `#${entry.name} は、クラス「${entry.className}」の${entry.isStatic ? '' : 'インスタンスの'}中でだけ使えます`, node.loc);
    }
    const en = mode === 'read' ? `Cannot read private member #${entry.name} from an object whose class did not declare it`
      : `Cannot write private member #${entry.name} to an object whose class did not declare it`;
    return runtimeError(TypeError, en, `このオブジェクトは #${entry.name} を持っていません（#${entry.name} を宣言したクラスのインスタンスだけが持ちます）`, node.loc);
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
      if (!isFatal(e)) hostFail(e, node.loc);
      if (e instanceof JSUnsupportedError) e.loc ??= node.loc;   // まだ用意していないプロパティ（process.argv など）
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
      if (!isFatal(e)) hostFail(e, node.loc);
      if (e instanceof JSUnsupportedError) e.loc ??= node.loc;   // まだ用意していないプロパティ（process.exitCode = 1）
      throw e;
    }
    if (ok || !env.strict) return;
    // set の罠が false を返した（罠のない Proxy は、もとの決まりで書く。P7-009）
    if (isObject(obj) && hasSetTrapOnChain(obj, key)) {
      throw runtimeError(TypeError, `'set' on proxy: trap returned falsish for property '${k()}'`,
        `Proxy の set の罠が false を返したので、プロパティ「${k()}」に書けません`, node.loc);
    }
    if (typeof obj !== 'object' && typeof obj !== 'function') {
      throw runtimeError(TypeError, `Cannot create property '${k()}' on ${typeof obj} '${describeValue(obj)}'`,
        `${typeof obj} の値にはプロパティを作れません`, node.loc);
    }
    // 鎖を罠を呼ばずにたどる（Proxy は、もとで見る。P7-009）
    const self = innermostTarget(obj);
    let found = false;
    for (let o = self; o !== null; o = protoNoTrap(o)) {
      const d = Object.getOwnPropertyDescriptor(o, key);
      if (d?.get && !d.set) {
        throw runtimeError(TypeError, `Cannot set property ${k()} of ${objectLabel(obj).replace(/^object '(.*)'$/, '$1')} which has only a getter`,
          `プロパティ「${k()}」には getter しかないので、書けません`, node.loc);
      }
      if (d) { found = true; break; }
    }
    // どこにもないプロパティを、伸ばせない物に足そうとした（Proxy は、もとに定義する文面）
    if (!found && !Object.isExtensible(self)) {
      throw runtimeError(TypeError, `Cannot ${self === obj ? 'add' : 'define'} property ${k()}, object is not extensible`,
        `伸ばせない物（Object.preventExtensions・seal・freeze した物）には、新しいプロパティ「${k()}」を足せません`, node.loc);
    }
    throw runtimeError(TypeError, `Cannot assign to read only property '${k()}' of ${objectLabel(obj)}`,
      `読み取り専用のプロパティ「${k()}」には書けません`, node.loc);
  }

  /**
   * 繰り返しの取り出し役（for…of・分割代入・スプレッド）。繰り返せない値は本物と同じ TypeError
   * @param {() => [string, string]} message 繰り返せないときの文面（英語・日本語）を作る。失敗したときだけ呼ぶ
   */
  getIterator(value, node, message) {
    const method = value === null || value === undefined ? undefined : value[Symbol.iterator];
    if (typeof method !== 'function') {
      const [en, ja] = message();
      throw runtimeError(TypeError, en, ja, node.loc);
    }
    const it = method.call(value);
    return it;
  }


  /**
   * V8 が例外の文面に書く式（V8 の CallPrinter と同じ書き方。P2-108）。
   * 呼び出しは「f(...)」、o["k"] は「o.k」、演算は「(a + b)」、{ … } はプロパティごとに (intermediate value)、
   * 数のリテラルどうしの演算は V8 が読むときに計算するので、その値。書けない式は (intermediate value)
   */
  callPrinter(n) {
    const folded = foldLiteral(n);
    if (folded !== NOT_FOLDED) return printLiteralValue(folded);
    switch (n.type) {
      case 'Identifier': return n.name;
      case 'ThisExpression': return 'this';
      case 'ChainExpression': return this.callPrinter(n.expression);
      case 'MemberExpression': {
        const obj = this.callPrinter(n.object);
        if (n.property.type === 'PrivateIdentifier') return `${obj}[#${n.property.name}]`;
        const name = !n.computed ? n.property.name : stringKey(n.property);
        if (name !== null) return `${obj}${n.optional ? '?' : ''}.${name}`;
        return `${obj}${n.optional ? '?.' : ''}[${this.callPrinter(n.property)}]`;
      }
      case 'CallExpression': return `${this.callPrinter(n.callee)}(...)`;
      case 'Literal':
        if (n.regex) return `/${n.regex.pattern}/${n.regex.flags}`;
        return n.bigint !== undefined ? '(intermediate value)' : printLiteralValue(n.value);
      case 'TemplateLiteral':
        if (n.expressions.length === 0) return printLiteralValue(n.quasis[0].value.cooked);
        return n.expressions.map((e) => this.callPrinter(e)).join('');
      case 'ObjectExpression': return `{${'(intermediate value)'.repeat(n.properties.length)}}`;
      case 'ArrayExpression':
        return `[${n.elements.map((e) => (e === null ? '(intermediate value)'
          : e.type === 'SpreadElement' ? `(...${this.callPrinter(e.argument)})` : this.callPrinter(e))).join(',')}]`;
      case 'BinaryExpression': case 'LogicalExpression': {
        // 同じ演算子の左結合の並び（a + b + c）は、V8 は 1 つのかっこにまとめる（** は右結合なので別）
        const parts = [n.right];
        let left = n.left;
        while (n.operator !== '**' && left.type === n.type && left.operator === n.operator && foldLiteral(left) === NOT_FOLDED) {
          parts.unshift(left.right);
          left = left.left;
        }
        parts.unshift(left);
        return `(${parts.map((e) => this.callPrinter(e)).join(` ${n.operator} `)})`;
      }
      case 'SequenceExpression': return `(${n.expressions.map((e) => this.callPrinter(e)).join(' , ')})`;
      case 'UnaryExpression': {
        const space = n.operator === 'typeof' || n.operator === 'void' || n.operator === 'delete' ? ' ' : '';
        return `(${n.operator}${space}${this.callPrinter(n.argument)})`;
      }
      case 'UpdateExpression':
        return n.prefix ? `(${n.operator}${this.callPrinter(n.argument)})` : `(${this.callPrinter(n.argument)}${n.operator})`;
      case 'AssignmentExpression': return this.callPrinter(n.left);
      case 'ConditionalExpression': return '(intermediate value)'.repeat(3);
      default: return '(intermediate value)';
    }
  }

  /**
   * for…of・[...x] の右が繰り返せないときの文面（P2-108）。呼び出し・new は、本物は「f is not a function or its return value is not iterable」
   * @returns {[string, string]} 英語と日本語
   */
  iterSiteMessage(expr, spread = false) {
    const e = expr.type === 'ChainExpression' ? expr.expression : expr;
    if (e !== expr && e.type === 'CallExpression') {
      // o?.f() は、本物は呼び出しを見つけない（for…of は読もうとしたプロパティも書き、[...x] は (intermediate value)）
      if (spread) return ['(intermediate value) is not iterable', '呼んだ結果は繰り返せません（配列・文字列などではありません）'];
      const c = this.callPrinter(e.callee);
      return [`${c} is not iterable (cannot read property Symbol(Symbol.iterator))`, `${c} を呼んだ結果は繰り返せません（配列・文字列などではありません）`];
    }
    if (e.type === 'CallExpression' || e.type === 'NewExpression') {
      const c = this.callPrinter(e.callee);
      return [`${c} is not a function or its return value is not iterable`,
        `${c} は関数でないか、呼んだ結果が繰り返せません（配列・文字列などではありません）`];
    }
    const w = this.callPrinter(e);
    return [`${w} is not iterable`, `${w} は繰り返せません（配列・文字列などではありません）`];
  }

  /**
   * const [a] = 右 で、右が繰り返せないときの文面（P2-108）。本物は右の式の始まりの位置で式を探すので、
   * 位置が式の始まりにない式（o.k・o.f()・a + b・(0, x) など）は見つからず、値の型で書く（null を返す）
   */
  declIterMessage(init) {
    switch (init.type) {
      case 'Identifier': case 'Literal': case 'ThisExpression': case 'ObjectExpression': case 'ArrayExpression':
      case 'UnaryExpression': case 'TemplateLiteral': case 'FunctionExpression': case 'ArrowFunctionExpression':
      case 'ClassExpression': case 'ConditionalExpression': case 'NewExpression':
        return this.iterSiteMessage(init);
      case 'CallExpression': return init.callee.type === 'Identifier' ? this.iterSiteMessage(init) : null;
      default: return null;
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

/** 派生クラスで super(...) より前に this を使った・super(...) を呼ばずに終わった（本物と同じ文面） */
function superFirstError(node) {
  return runtimeError(ReferenceError, "Must call super constructor in derived class before accessing 'this' or returning from derived constructor",
    '子のクラスの constructor では、this を使う前に super(…) を呼び出します', node.loc);
}

/** new.target の prototype（オブジェクトでなければ Object.prototype） */
function protoOf(newTarget) {
  const p = newTarget.prototype;
  return isObject(p) ? p : Object.prototype;
}

function tdzError(id) {
  return runtimeError(ReferenceError, `Cannot access '${id.name}' before initialization`,
    `「${id.name}」は、宣言の行より前では使えません（let・const は、宣言した後で使います）`, id.loc);
}

/** 計算したプロパティ名（ToPropertyKey。関数・クラスは表のソース。P5-015） */
function toPropertyKey(v) {
  return propertyKey(v);
}

/**
 * 繰り返しを途中で閉じる（ECMAScript の IteratorClose）。return() があれば呼ぶ。
 * - 例外で抜けたとき（cause が return・break・continue の合図でない）：return() の誤り・投げた例外は捨て、元の例外を呼ぶ側が投げ直す
 * - それ以外（break・return・分割代入の終わり）：return が関数でない・結果がオブジェクトでないと TypeError（本物と同じ文面）
 * @param {object} it 取り出し役
 * @param {object|null} loc 例外の場所（for…of・分割代入のパターン）
 * @param {unknown} [cause] 抜けた理由の例外（ないときは、ふつうに抜けた）
 */
/** env が async ジェネレーターの本体の中か（yield・return が値を待つ。P4-007） */
function inAsyncGenerator(env) {
  const info = FUNCS.get(env.varScope().funcObj);
  return info !== undefined && info.node.async && info.node.generator;
}

function closeIterator(it, loc, cause = undefined) {
  const abrupt = cause !== undefined && !(cause instanceof ReturnSignal || cause instanceof BreakSignal || cause instanceof ContinueSignal);
  let r;
  try {
    const m = it.return;
    if (m === undefined || m === null) return;
    if (typeof m !== 'function') {
      throw runtimeError(TypeError, `${defaultSite(m)} is not a function`,
        `取り出し役の return が関数ではないので、繰り返しを閉じられません（${jaValue(m)}）`, loc);
    }
    r = m.call(it);
  } catch (e) {
    if (abrupt && !isFatal(e)) return;
    throw e;
  }
  if (!abrupt && !isObject(r)) {
    throw runtimeError(TypeError, `Iterator result ${describeValue(r)} is not an object`,
      `取り出し役の return() が返した値（${jaValue(r)}）がオブジェクトではありません（{ value, done } の形で返します）`, loc);
  }
}

/** 引数の並びのオブジェクト（arguments。strict の形：引数の変数とは結び付かない） */
function makeArguments(args) {
  return (function () { return arguments; }).apply(undefined, args);   // eslint-disable-line prefer-rest-params
}

/**
 * strict でないモードの arguments（本物の「結び付いた」形。ECMAScript の CreateMappedArgumentsObject）
 * - callee は呼ばれた関数（strict の形は読むと TypeError）
 * - 引数がすべて単純な名前のときだけ使う（呼ぶ側が確かめる）。渡された番号の要素と引数の変数が結び付く（片方に入れると、もう片方も変わる）。
 *   同じ名前の引数は、後ろのものだけが結び付く。delete・書けない／getter の定義で、その番号の結び付きは切れる
 * - 結び付いた番号の値は引数の変数（スコープ）の側に持ち、Proxy で読み書きを渡す（変数の写しはスコープを見るので、いつも今の値になる）
 * - Object.prototype.toString は "[object Arguments]"（Proxy なので、Symbol.toStringTag を答える）
 */
function makeSloppyArguments(args, callee, env, params) {
  const target = {};
  args.forEach((v, i) => { target[i] = v; });
  const hidden = (value) => ({ value, writable: true, enumerable: false, configurable: true });
  Object.defineProperty(target, 'length', hidden(args.length));
  Object.defineProperty(target, 'callee', hidden(callee));
  Object.defineProperty(target, Symbol.iterator, hidden(Array.prototype.values));
  const mapped = new Map();   // 番号の文字列 → 引数の名前
  for (let i = Math.min(params.length, args.length) - 1; i >= 0; i--) {
    if (![...mapped.values()].includes(params[i].name)) mapped.set(String(i), params[i].name);
  }
  const handler = {
    // 書き込み（set）は既定の動きのまま：値のプロパティは defineProperty（下）を通るので、引数の変数にも入る
    get(t, k, r) {
      if (mapped.has(k)) return env.bindings.get(mapped.get(k));
      if (k === Symbol.toStringTag && !(k in t)) return 'Arguments';
      return Reflect.get(t, k, r);
    },
    getOwnPropertyDescriptor(t, k) {
      const d = Reflect.getOwnPropertyDescriptor(t, k);
      if (d && mapped.has(k)) d.value = env.bindings.get(mapped.get(k));
      return d;
    },
    defineProperty(t, k, desc) {
      if (!mapped.has(k)) return Reflect.defineProperty(t, k, desc);
      const d = { ...desc };
      const accessor = 'get' in d || 'set' in d;
      if (!accessor && !('value' in d) && d.writable === false) d.value = env.bindings.get(mapped.get(k));
      if (!Reflect.defineProperty(t, k, d)) return false;
      if (!accessor && 'value' in d) env.bindings.set(mapped.get(k), d.value);
      if (accessor || d.writable === false) mapped.delete(k);
      return true;
    },
    deleteProperty(t, k) {
      if (!Reflect.deleteProperty(t, k)) return false;
      mapped.delete(k);
      return true;
    },
  };
  return new Proxy(target, handler);
}

/** 例外の文面の中のオブジェクトの書き方（V8 の #<Object> など） */
function objectLabel(obj) {
  if (Array.isArray(obj)) return 'object \'[object Array]\'';
  return `object '#<${obj.constructor?.name ?? 'Object'}>'`;
}



// ─── ノードごとの評価（this は Interpreter） ─────────────────────────────────────

/** for await（P4-007）の手順（HANDLERS と同じく評価器を this にして呼ぶ） */
const FOR_AWAIT = {
  /**
   * for await (… of …)（P4-007）：[Symbol.asyncIterator]() の取り出し役（なければ同期の取り出し役を包む）の next() の結果を待って 1 つずつ取り出す。
   * break・return・例外で抜けたら return() を呼んで結果を待つ（AsyncIteratorClose。例外で抜けたときは return() の誤りを捨てる）
   */
  * forAwait(n, env) {
    const labels = this.takeLabels();
    const right = yield this.ev(n.right, env);
    const it = FOR_AWAIT.getAsyncIterator.call(this, right, n.right);
    const next = it.next;
    for (;;) {
      const r = yield new AwaitSignal(Reflect.apply(next, it, []));
      if (!isObject(r)) {
        throw runtimeError(TypeError, `Iterator result ${describeValue(r)} is not an object`,
          `取り出し役の next() が返した値（${jaValue(r)}）を待った結果がオブジェクトではありません（{ value, done } の形で返します）`, n.loc);
      }
      if (r.done) break;
      let cont;
      try {
        cont = yield this.forTarget(n, r.value, env, labels);
      } catch (e) {
        if (!isFatal(e)) yield FOR_AWAIT.closeAsyncIterator.call(this, it, n.loc, e);
        throw e;
      }
      if (!cont) { yield FOR_AWAIT.closeAsyncIterator.call(this, it, n.loc); break; }
    }
    return undefined;
  },

  /** for await の取り出し役（GetIterator(obj, async)） */
  getAsyncIterator(value, node, delegate = false) {
    const what = delegate ? 'yield*' : 'for await';
    if (value === null || value === undefined) {
      throw runtimeError(TypeError, `Cannot read properties of ${value} (reading 'Symbol(Symbol.asyncIterator)')`,
        `${value} は繰り返せないので、${what} で 1 つずつ取り出せません`, node.loc);
    }
    const method = value[Symbol.asyncIterator];
    const sync = method === undefined || method === null;
    const m = sync ? value[Symbol.iterator] : method;
    if (sync && (m === undefined || m === null)) {
      // async ジェネレーターの中の yield* は、本物（V8）では「undefined is not a function」
      if (delegate) {
        throw runtimeError(TypeError, `${defaultSite(m)} is not a function`,
          `${jaValue(value)} は繰り返せないので、yield* で 1 つずつ取り出せません（配列・async ジェネレーターなどではありません）`, node.loc);
      }
      const site = this.callPrinter(node);
      throw runtimeError(TypeError, `${site} is not async iterable`,
        `${site} は繰り返せないので、for await で 1 つずつ取り出せません（配列・async ジェネレーターなどではありません）`, node.loc);
    }
    if (typeof m !== 'function') {
      throw runtimeError(TypeError, `${defaultSite(m)} is not a function`,
        `[Symbol.asyncIterator]（または [Symbol.iterator]）が関数ではありません（${jaValue(m)}）`, node.loc);
    }
    const it = m.call(value);
    if (!isObject(it)) {
      throw runtimeError(TypeError, `Result of the Symbol.${sync ? 'iterator' : 'asyncIterator'} method is not an object`,
        '取り出し役を作るメソッドの結果がオブジェクトではありません', node.loc);
    }
    return sync ? asyncFromSyncIterator(this, it, it.next) : it;
  },

  /** AsyncIteratorClose：return() を呼んで結果を待つ（cause が例外なら、return() の誤りを捨てて元の例外を投げ直す） */
  * closeAsyncIterator(it, loc, cause = undefined) {
    const abrupt = cause !== undefined && !(cause instanceof ReturnSignal || cause instanceof BreakSignal || cause instanceof ContinueSignal);
    let r;
    try {
      const m = it.return;
      if (m === undefined || m === null) return undefined;
      if (typeof m !== 'function') {
        throw runtimeError(TypeError, `${defaultSite(m)} is not a function`,
          `取り出し役の return が関数ではないので、繰り返しを閉じられません（${jaValue(m)}）`, loc);
      }
      r = yield new AwaitSignal(m.call(it));
    } catch (e) {
      if (abrupt && !isFatal(e)) return undefined;
      throw e;
    }
    if (!abrupt && !isObject(r)) {
      throw runtimeError(TypeError, `Iterator result ${describeValue(r)} is not an object`,
        `取り出し役の return() を待った結果（${jaValue(r)}）がオブジェクトではありません（{ value, done } の形で返します）`, loc);
    }
    return undefined;
  },
};

const HANDLERS = {
  * Program(n, env) {
    let last;
    for (const s of n.body) {
      const v = yield this.ev(s, env);
      if (s.type === 'ExpressionStatement') last = v;
    }
    // 同期の部分を終えたら、イベントループ（マイクロタスク・タイマー）を回す。Program の exit の前に回すので、トレースの最後のイベントは
    // いつも main の流れの Program の exit になり、すべての流れの最後の状態（終わった・待ったまま）を持つ（ADR-106 の決定 10）
    if (n === this.ast) {
      this.syncEnd = this.rec ? this.rec.trace.length - 1 : null;   // 同期の部分の最後のイベント（比べる道具がジョブを見分ける。JSDebugger.syncEnd）
      this.runJobs();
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
      yield this.bind(d.id, v, env, n.kind, { top: true, iterNode: d.init, objText: this.callPrinter(d.init) });
    }
    return undefined;
  },

  * FunctionDeclaration(n, env) {
    // 巻き上げで作った。strict でないモードのブロックの中の宣言は、ここで var のスコープにも写す（Annex B。annexBNames）
    if (ANNEX_B_FUNCTIONS.has(n) && !env.strict) env.varScope().bindings.set(n.id.name, env.bindings.get(n.id.name));
    return undefined;
  },

  * EmptyStatement() { return undefined; },

  /** yield：値を合図にして、ジェネレーターの Trampoline を止める。next(v) の v が式の値（ADR-104 の決定 2） */
  * YieldExpression(n, env) {
    const isAsync = inAsyncGenerator(env);
    if (n.delegate) {
      return yield (isAsync ? this.asyncYieldDelegate(n, env) : this.yieldDelegate(n, env));
    }
    let v = n.argument ? yield this.ev(n.argument, env) : undefined;
    // async ジェネレーターは、値を待ってから渡す（AsyncGeneratorYield の前の Await。P4-007）
    if (isAsync) v = yield new AwaitSignal(v);
    try {
      return yield new YieldSignal(v);
    } catch (e) {
      // async ジェネレーターの return(v) は、v を待ってから終わる（AsyncGeneratorUnwrapYieldResumption）
      if (isAsync && e instanceof ReturnSignal) throw new ReturnSignal(yield new AwaitSignal(e.value));
      // throw(e) で投げ入れた例外は、本物と同じくこの yield で投げた物（捕まえなかったときの行）
      if (!(e instanceof ReturnSignal) && !isFatal(e)) setThrowLoc(e, n.loc);
      throw e;
    }
  },

  /** await：値を合図にして、async 関数の Trampoline を止める。決まった値が式の値、拒否はここで投げた例外（ADR-105 の決定 4） */
  * AwaitExpression(n, env) {
    const v = yield this.ev(n.argument, env);
    return yield new AwaitSignal(v);
  },

  * BlockStatement(n, env) {
    let scope = env;
    if (FUNCTION_BODIES.has(n)) {
      const { node, args, bound } = this.pendingCall;
      this.pendingCall = null;
      if (!bound) {
        yield this.bindParams(node, args, env);
        this.hoist(n.body, env, true, node.params.flatMap(p => patternNames(p)));
      }
    } else {
      scope = new Env(env, 'block');
      this.hoist(n.body, scope, false);
    }
    for (const s of n.body) yield this.ev(s, scope);
    return undefined;
  },

  * IfStatement(n, env) {
    const branch = (yield this.ev(n.test, env)) ? n.consequent : n.alternate;
    if (branch?.type === 'FunctionDeclaration') {
      // if (x) function f() {}（strict でないモード）：ブロックに包んだのと同じ（Annex B.3.4）
      const scope = new Env(env, 'block');
      this.hoist([branch], scope, false);
      yield this.ev(branch, scope);
    } else if (branch) {
      yield this.ev(branch, env);
    }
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
    if (n.await) return yield FOR_AWAIT.forAwait.call(this, n, env);
    const labels = this.takeLabels();
    const right = yield this.ev(n.right, env);
    const it = this.getIterator(right, n.right, () => this.iterSiteMessage(n.right));
    for (;;) {
      const r = it.next();
      if (r.done) break;
      let cont;
      try {
        cont = yield this.forTarget(n, r.value, env, labels);
      } catch (e) {
        if (!isFatal(e)) closeIterator(it, n.loc, e);
        throw e;
      }
      if (!cont) { closeIterator(it, n.loc); break; }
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
      // 途中で消したプロパティは飛ばす。Proxy は本物と同じく has の罠を呼ばない（P7-009）
      if (proxyInfo(right) === null && !(k in Object(right))) continue;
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

  /** debugger 文（本物は、デバッガーをつないでいなければ何もしない） */
  * DebuggerStatement() { return undefined; },

  * ReturnStatement(n, env) {
    if (!n.argument) throw new ReturnSignal(undefined);
    const v = yield this.ev(n.argument, env);
    // async ジェネレーターの return v は、v を待ってから終わる（P4-007）
    throw new ReturnSignal(inAsyncGenerator(env) ? yield new AwaitSignal(v) : v);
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
      if (n.handler.param) yield this.bind(n.handler.param, e, scope, 'let', { top: true, objText: '.catch' });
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
      s += String(toPrimitive(v, 'string', n.expressions[i].loc)) + n.quasis[i + 1].value.cooked;   // 関数はソース（P2-106）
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
    if (n.name in this.globalObject) {
      try {
        return this.globalObject[n.name];
      } catch (e) {
        if (e instanceof JSUnsupportedError) e.loc ??= n.loc;   // まだ用意していない名前（UNSUPPORTED_GLOBALS）
        throw e;
      }
    }
    if (BROWSER_GLOBALS.has(n.name)) throw new JSUnsupportedError(n.name, n.loc);
    throw runtimeError(ReferenceError, `${n.name} is not defined`,
      `「${n.name}」は宣言されていません（名前の書き間違いか、宣言（let・const・function など）を忘れていないか確かめます）`, n.loc);
  },

  * ThisExpression(n, env) {
    return this.thisValueOf(env, n);
  },

  * MetaProperty(n, env) {
    // スクリプトで書けるのは new.target だけ（import.meta は構文エラー）
    return env.thisScope().newTarget;
  },

  * ClassDeclaration(n, env) {
    const F = yield this.evalClass(n, env, n.id.name);
    env.bindings.set(n.id.name, F);
    return undefined;
  },

  * ClassExpression(n, env) {
    const name = this.pendingClassName ?? '';
    this.pendingClassName = null;
    return yield this.evalClass(n, env, name);
  },

  * ArrayExpression(n, env) {
    const a = [];
    for (const e of n.elements) {
      if (e === null) { a.length++; continue; }   // 穴（empty）のまま
      if (e.type !== 'SpreadElement') { a.push(yield this.ev(e, env)); continue; }
      const v = yield this.ev(e.argument, env);
      const it = this.getIterator(v, e, () => this.iterSiteMessage(e.argument, true));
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
        const f = this.makeFunction(p.value, env, `${p.kind} ${fnName}`, 'method', o, this.methodSource(p));
        const prev = Object.getOwnPropertyDescriptor(o, key);
        Object.defineProperty(o, key, { [p.kind]: f, ...(prev?.get || prev?.set ? { [p.kind === 'get' ? 'set' : 'get']: prev[p.kind === 'get' ? 'set' : 'get'] } : {}), enumerable: true, configurable: true });
        continue;
      }
      if (!p.computed && !p.shorthand && !p.method && key === '__proto__') {
        const v = yield this.ev(p.value, env);
        if (v === null || typeof v === 'object' || typeof v === 'function') markIfTouchesProxy(Object.setPrototypeOf(o, v));   // P7-009
        continue;
      }
      const v = p.method ? this.makeFunction(p.value, env, fnName, 'method', o, this.methodSource(p)) : yield this.evNamed(p.value, env, fnName);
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
      case '-': case '+': case '~':
        try {
          return unaryOp(n.operator, v, n.loc);
        } catch (e) {
          if (!isFatal(e)) hostFail(e, n.loc);
          throw e;
        }
      case '!': return !v;
      case 'typeof': return typeof v;
      case 'void': return undefined;
    }
    throw new Error(`評価器の誤り：単項演算子 ${n.operator}`);
  },

  * UpdateExpression(n, env) {
    const a = n.argument;
    let ref, old;
    if (a.type === 'Identifier') {
      old = yield this.ev(a, env);
    } else {
      ref = yield this.evRef(a, env);
      old = yield this.refGet(ref, a);
    }
    try {
      old = toNumeric(old, n.loc);
    } catch (e) {
      if (!isFatal(e)) hostFail(e, n.loc);
      throw e;
    }
    const one = typeof old === 'bigint' ? 1n : 1;
    const next = n.operator === '++' ? old + one : old - one;
    if (a.type === 'Identifier') yield this.assignName(a, next, env);
    else yield this.refSet(ref, next, a, env);
    return n.prefix ? next : old;
  },

  * BinaryExpression(n, env) {
    if (n.left.type === 'PrivateIdentifier') {
      const entry = this.privateEntry(n.left, env);
      const o = yield this.ev(n.right, env);
      if (!isObject(o)) {
        throw runtimeError(TypeError, `Cannot use 'in' operator to search for '#${entry.name}' in ${describeValue(o)}`,
          'in の右は、オブジェクトにします', n.loc);
      }
      return entry.has(o);
    }
    const a = yield this.ev(n.left, env);
    const b = yield this.ev(n.right, env);
    if (n.operator === 'in' && (b === null || (typeof b !== 'object' && typeof b !== 'function'))) {
      throw runtimeError(TypeError, `Cannot use 'in' operator to search for '${describeValue(a)}' in ${describeValue(b)}`,
        'in の右は、オブジェクトにします', n.loc);
    }
    try {
      return binaryOp(n.operator, a, b, n.loc);
    } catch (e) {
      if (!isFatal(e)) hostFail(e, n.loc);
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
      yield this.bind(left, v, env, 'assign', { top: true, objText: this.callPrinter(n.right) });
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
    const ref = yield this.evRef(left, env);
    let v;
    if (op === '=') {
      v = yield this.ev(n.right, env);
    } else {
      const cur = yield this.refGet(ref, left);
      if (op === '&&=' ? !cur : op === '||=' ? cur : op === '??=' ? cur !== null && cur !== undefined : false) return cur;
      const r = yield this.ev(n.right, env);
      v = /^(&&|\|\||\?\?)=$/.test(op) ? r : this.compound(op, cur, r, n);
    }
    yield this.refSet(ref, v, left, env);
    return v;
  },

  * ChainExpression(n, env) {
    const v = yield this.ev(n.expression, env);
    return v === SHORT ? undefined : v;
  },

  * MemberExpression(n, env) {
    const ref = yield this.evRef(n, env);
    if (ref === SHORT) return SHORT;
    return yield this.refGet(ref, n);
  },

  * CallExpression(n, env) {
    const callee = n.callee;
    if (callee.type === 'Super') {
      const fenv = env.thisScope();
      const args = yield this.evArgs(n.arguments, env);
      return yield this.superConstruct(fenv.funcObj, FUNCS.get(fenv.funcObj), args, n, fenv.newTarget, fenv);
    }
    let thisArg, fn;
    if (callee.type === 'MemberExpression') {
      const ref = yield this.evRef(callee, env);
      if (ref === SHORT) return SHORT;
      thisArg = ref.obj;
      fn = yield this.refGet(ref, callee);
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

  /**
   * タグ付きテンプレート（tag`a${x}b`）。タグを呼び出しと同じに読み（o.m`…` の this は o）、文字列の配列と式の値を渡す。
   * 文字列の配列（raw を持ち、どちらも凍らせる）は、書いた場所ごとに 1 つ（同じ場所を何度通っても同じ物。本物と同じ）
   */
  * TaggedTemplateExpression(n, env) {
    const tag = n.tag;
    let thisArg, fn;
    if (tag.type === 'MemberExpression') {
      const ref = yield this.evRef(tag, env);
      thisArg = ref.obj;
      fn = yield this.refGet(ref, tag);
    } else {
      fn = yield this.ev(tag, env);
    }
    let strings = this.templateObjects.get(n.quasi);
    if (!strings) {
      strings = n.quasi.quasis.map(q => q.value.cooked ?? undefined);   // 誤ったエスケープは undefined
      const raw = Object.freeze(n.quasi.quasis.map(q => q.value.raw));
      Object.defineProperty(strings, 'raw', { value: raw });
      Object.freeze(strings);
      this.templateObjects.set(n.quasi, strings);
    }
    const args = [strings];
    for (const e of n.quasi.expressions) args.push(yield this.ev(e, env));
    if (typeof fn !== 'function') {
      const what = this.callPrinter(tag);
      throw runtimeError(TypeError, `${what} is not a function`, `${what} は関数ではないので、タグ（${what}\`…\`）にできません`, n.loc);
    }
    return yield this.call(fn, thisArg, args, n);
  },

  * NewExpression(n, env) {
    const fn = yield this.ev(n.callee, env);
    const args = yield this.evArgs(n.arguments, env);
    if (!this.isConstructorValue(fn)) {
      const what = this.callPrinter(n.callee);
      throw runtimeError(TypeError, `${what} is not a constructor`, `${what} は new で呼び出せません`, n.loc);
    }
    return yield this.construct(fn, args, n);
  },
};

/** 複合代入（+= など）の演算 */
Interpreter.prototype.compound = function (op, cur, r, n) {
  try {
    return binaryOp(op.slice(0, -1), cur, r, n.loc);
  } catch (e) {
    if (!isFatal(e)) hostFail(e, n.loc);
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
    // 本物は for の右の値を内側の変数「.for」に入れてから分割代入するので、例外の文面にその名前が出る
    yield this.bind(left.declarations[0].id, value, scope, left.kind, { top: true, iter: '.for', objText: '.for' });
  } else {
    // 代入の先（for ([a] of …)）は、本物はいちばん外の形も入れ子と同じ文面にする
    yield this.bind(left, value, env, 'assign', {});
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
