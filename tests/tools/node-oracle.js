/**
 * node-oracle.js — 本物の Node で動かした結果（比べるテストの正解。ADR-103）
 *
 * - runNodeReal(src)：出力と、捕まえなかった例外
 * - nodeStates(src)：変数の状態の変化の列（node:inspector で 1 歩ずつ止めて読む）
 *
 * どちらも、子プロセスの Node で、ブラウザの <script> と同じ「スクリプト」として動かす
 * （vm.Script(…, { filename: 'main.js' }).runInThisContext()。`node main.js` は CommonJS なので使わない）。
 * 結果は tests/.cache/ に、Node の版・道具の版・ソースのハッシュで残す（GoVisualizer の go-oracle.js と同じ）。
 *
 * 出力は console の呼び出しごとに { level, text }（text は本物の util.format の書き方）。
 * process.stdout.write は level 'write' として残す（ブラウザにはない Node の API。違いの一覧の D-003）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repr } from './repr.js';
import { parse } from '../../src/engine/parse.js';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const CACHE = join(ROOT, 'tests/.cache');
/** 道具の版。結果の形を変えたら上げる（動かし方（下の RUNNER の文字列）を変えたときは、キャッシュの鍵が自然に変わる） */
const VERSION = 'node-oracle-11';   // 10：カバレッジを測る設定を子に渡さない（HAR-004）。11：標準入力（P7-010）
/** 状態を読むとき、止まる回数の上限（超えたら、そこまでの列を truncated として返す） */
export const MAX_PAUSES = 20000;

const PRELUDE = `
const vm = require('node:vm');
const { writeSync } = require('node:fs');
// 標準入力の頭に、道具への入力（JSON。前に 12 けたでバイトの長さ）を載せてある。その後ろは利用者の標準入力として残す（child の feed）
const input = (() => {
  const { readSync } = require('node:fs');
  const take = (n) => { const b = Buffer.alloc(n); for (let at = 0; at < n;) { const k = readSync(0, b, at, n - at, null); if (k === 0) throw new Error('input ended'); at += k; } return b; };
  return JSON.parse(take(Number(take(12).toString())).toString('utf8'));
})();
const logs = [];
// 出力を受け取る関数は node: の名前のスクリプトに置く（状態を読むとき、1 歩ずつの流れが入らない。setBlackboxPatterns）
new vm.Script(${JSON.stringify(`(${captureConsole.toString()})`)}, { filename: 'node:jsl-capture' }).runInThisContext()(logs);
const done = (extra) => { writeSync(1, JSON.stringify({ logs, ...extra })); process.exit(0); };
// スクリプトの後の非同期の続き（Promise・await・setTimeout）も待つ。そこで捕まえなかった例外も、例外として返す
const finish = (extra) => {
  process.once('beforeExit', () => done({ ...extra, error: null }));
  process.on('uncaughtException', (e) => done({ ...extra, error: describe(e) }));
  process.on('unhandledRejection', (e) => done({ ...extra, error: describe(e) }));
};
function describe(e) {
  const at = /main\\.js:(\\d+)/.exec(String(e?.stack))?.[1];
  return e instanceof Error ? { name: e.name, message: e.message, line: at ? Number(at) : null }
    : { name: null, message: String(e), line: null };
}
`;

/**
 * 本物の console の出力を受け取る（子プロセスの中で動かす）。
 * console は本物のまま動かし、書き出す所（Console の kWriteToConsole。group の字下げを付けた後）で 1 回ずつ受け取る。
 * 種類（level）は、呼んだ log・info・debug・warn・error（table・count・group は log、assert は warn を通る）。
 * どれも通らないもの（dir）は、標準出力なら log、標準エラーなら error。process.stdout.write は level 'write'
 */
function captureConsole(logs) {
  const sym = (name) => Object.getOwnPropertySymbols(console).find(s => s.description === name);
  console[sym('kColorMode')] = false;
  let level = null;
  let capturing = null;
  for (const l of ['log', 'info', 'debug', 'warn', 'error']) {
    const orig = console[l];
    console[l] = (...a) => { const outer = level; level = level ?? l; try { return orig(...a); } finally { level = outer; } };
    Object.defineProperty(console[l], 'name', { value: l, configurable: true });   // 本物と同じ名前（console.log.name は 'log'）
  }
  const kWrite = sym('kWriteToConsole');
  const writeToConsole = console[kWrite];
  console[kWrite] = function (stream, string) {
    capturing = level ?? (stream.description === 'kUseStdout' ? 'log' : 'error');
    try { return writeToConsole.call(this, stream, string); } finally { capturing = null; }
  };
  const capture = (chunk) => {
    if (capturing) logs.push({ level: capturing, text: String(chunk).replace(/\n$/, '') });
    else logs.push({ level: 'write', text: String(chunk) });
    return true;
  };
  process.stdout.write = capture;
  process.stderr.write = capture;
}

// 道具の名前が、利用者のプログラムのいちばん外の名前（スクリプトのスコープ）と混ざらないように、関数で包む
const OUTPUT_RUNNER = `(function () {${PRELUDE}
try { new vm.Script(input.src, { filename: 'main.js' }).runInThisContext(); finish({}); }
catch (e) { done({ error: describe(e) }); }
})();`;

const STATES_RUNNER = `(function () {${PRELUDE}
const inspector = require('node:inspector');
const REPR = ${JSON.stringify(`function () { return (${repr.toString()})(this); }`)};
const GLOBAL_REPR = ${JSON.stringify(`function (names) { const repr = ${repr.toString()}; return names.map(n => [n, repr(this[n])]); }`)};
const s = new inspector.Session(); s.connect();
const call = (method, params) => { let out; s.post(method, params, (err, r) => { if (err) throw new Error(err.message); out = r; }); return out; };
let scriptId = null, pauses = 0, started = false, firstStop = null, finished = false;
// ジェネレーター関数の位置（V8 の functionLocation。引数の開きかっこ）
const generators = new Set(input.generators);
// 名前付きのクラス式の名前（const A = class N { … N … }）。V8 はクラスの中から N を使うと N だけのブロックのスコープを作り、
// クラスを作っている途中で止まると、まだ値のない N を undefined と見せる。利用者の宣言した変数ではないので読まない
const classNames = new Set(input.classNames);
// すべての止まれる所に置いたブレークポイント（ジェネレーターの中にいる間と、スクリプトを終えた後）
let everywhere = null;
const changes = [];
const stack = [];   // main.js のフレーム（下から）：{ at: 関数の位置, prev: 変数名 → 最後に記録した値 }
function primitive(v) {
  if ('unserializableValue' in v) {
    const u = v.unserializableValue;
    return u.endsWith('n') ? u : u === '-0' ? '-0' : u;   // NaN・Infinity・-Infinity・-0・1n
  }
  return v.type === 'undefined' ? 'undefined' : v.type === 'string' ? JSON.stringify(v.value) : String(v.value);
}
function valueRepr(v) {
  if (v.objectId) return call('Runtime.callFunctionOn', { objectId: v.objectId, functionDeclaration: REPR, returnByValue: true }).result.value;
  return primitive(v);
}
function frameVars(frame, top) {
  const vars = new Map();
  // 関数のフレームは、内側のブロックから関数自身のスコープ（local）まで。その外（for の let の回ごとのスコープなど）は
  // V8 が block と書くことがあるが、取り込んだ外の変数なので除く
  let own = frame.scopeChain;
  if (!top) { const k = own.findIndex(sc => sc.type === 'local'); if (k >= 0) own = own.slice(0, k + 1); }
  for (const sc of own) {
    if (sc.type === 'closure' || sc.type === 'with' || sc.type === 'module' || sc.type === 'eval') continue;
    if (!top && (sc.type === 'script' || sc.type === 'global')) continue;
    if (sc.type === 'global') {
      const r = call('Runtime.callFunctionOn', { objectId: sc.object.objectId, functionDeclaration: GLOBAL_REPR, arguments: [{ value: input.globals }], returnByValue: true });
      for (const [n, v] of r.result.value) if (!vars.has(n)) vars.set(n, v);
      continue;
    }
    for (const p of call('Runtime.getProperties', { objectId: sc.object.objectId, ownProperties: true }).result) {
      if (vars.has(p.name) || (sc.type === 'block' && classNames.has(p.name))) continue;
      vars.set(p.name, p.value ? valueRepr(p.value) : null);   // 値がない = まだ初期化していない（TDZ）
    }
  }
  return vars;
}
s.on('Debugger.scriptParsed', ({ params }) => { if (params.url === 'main.js') scriptId = params.scriptId; });
s.on('Debugger.paused', ({ params }) => {
  const frames = params.callFrames;
  if (frames[0].location.scriptId !== scriptId) {
    // main.js から呼ばれた先（console.log の中など）なら戻る。まだ main.js に入っていなければ、入るまで進む
    if (frames.some(f => f.location.scriptId === scriptId)) s.post('Debugger.stepOut');
    // main.js を終えたら、道具の側は 1 歩ずつ進めない（非同期の続きは、各行のブレークポイントで止まる）
    else s.post(started ? 'Debugger.resume' : 'Debugger.stepInto');
    return;
  }
  started = true;
  // ジェネレーターの中で yield すると、V8 の 1 歩ずつの実行はジェネレーターの再開を追い、呼んだ側では止まらない。
  // ジェネレーターの中にいる間は、すべての止まれる所にブレークポイントを置いて、yield の後に呼んだ側で止める
  // （ふつうの関数から戻るときと同じく、呼び出しの後の止まれる所で止まる）。ジェネレーターの外で止まったら外す
  if (!finished) {
    const fl = frames[0].functionLocation;
    const inGenerator = Boolean(fl) && generators.has(\`\${fl.lineNumber}:\${fl.columnNumber}\`);
    if (inGenerator && !everywhere) breakEverywhere();
    else if (!inGenerator && everywhere) { for (const id of everywhere) call('Debugger.removeBreakpoint', { breakpointId: id }); everywhere = null; }
  }
  if (firstStop) { call('Debugger.removeBreakpoint', { breakpointId: firstStop }); firstStop = null; }
  if (++pauses > ${MAX_PAUSES}) done({ changes, truncated: true, error: null });
  const mine = frames.filter(f => f.location.scriptId === scriptId).reverse();   // 下（いちばん外）から
  // 非同期の続き（await の後・setTimeout の中）は、いちばん外のフレームがない。いちばん外から呼ばれたものとして数える
  // （深さ 1 から。いちばん外のフレームの覚えた値もそのまま使う）
  if (mine[0].scopeChain.some(sc => sc.type === 'local')) mine.unshift(null);
  const at = mine.map(f => (f ? \`\${f.functionLocation?.lineNumber}:\${f.functionLocation?.columnNumber}\` : 'top'));
  at[0] = 'top';
  let k = 0;
  // 戻る所（returnValue がある）で止まったフレームの次は、同じ関数でも別の呼び出し（sort の比較の関数を続けて呼ぶなど）
  while (k < stack.length && k < at.length && stack[k].at === at[k] && !stack[k].returned) k++;
  stack.length = k;
  for (; stack.length < at.length;) stack.push({ at: at[stack.length], prev: new Map() });
  const depth = at.length - 1;
  const frame = stack[depth];
  frame.returned = depth > 0 && 'returnValue' in mine[depth];
  const vars = frameVars(mine[depth], depth === 0);
  for (const name of [...vars.keys()].sort()) {
    const v = vars.get(name);
    if (v === null || name === 'this' || name === 'arguments') continue;
    if (frame.prev.get(name) !== v) changes.push(\`\${depth}:\${name}=\${v}\`);
    frame.prev.set(name, v);
  }
  s.post('Debugger.stepInto');
});
call('Debugger.enable');
call('Debugger.setBlackboxPatterns', { patterns: ['^node:', '^internal'] });
// 1 行目にブレークポイントを置くと、1 行目が関数の宣言のとき、関数の中で初めて止まる。
// スクリプトを動かす直前に止まる仕組み（beforeScriptExecution）で、main.js の最初で止める
const script = new vm.Script(input.src, { filename: 'main.js' });
firstStop = call('Debugger.setInstrumentationBreakpoint', { instrumentation: 'beforeScriptExecution' }).breakpointId;
// スクリプトを終えた後の非同期の続き（await の後・setTimeout の中）は、1 歩ずつの流れが切れるので、止まれる所すべてに
// ブレークポイントを置いて止める（同期の部分の止まり方を変えないように、スクリプトを終えてから置く）
function breakEverywhere() {
  if (everywhere) return;
  everywhere = [];
  const { locations } = call('Debugger.getPossibleBreakpoints', { start: { scriptId, lineNumber: 0, columnNumber: 0 } });
  for (const l of locations) everywhere.push(call('Debugger.setBreakpoint', { location: { scriptId, lineNumber: l.lineNumber, columnNumber: l.columnNumber } }).breakpointId);
}
try { script.runInThisContext(); finished = true; breakEverywhere(); finish({ changes, truncated: false }); }
catch (e) { s.disconnect(); done({ changes, truncated: false, error: describe(e) }); }
})();`;

/**
 * ジェネレーター関数の、V8 の functionLocation（引数の開きかっこ。行・桁は 0 から）の「行:桁」の一覧。
 * 宣言・式は名前（なければ function*）の後の最初の「(」、メソッドは ESTree の FunctionExpression の始まり（「(」）。
 * 構文エラーなら空（本物も動かない）
 */
export function generatorLocations(src) {
  let ast;
  try { ast = parse(src); } catch { return []; }
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.generator && n.range) {
      const at = src.indexOf('(', n.id ? n.id.range[1] : n.range[0]);
      const before = src.slice(0, at).split('\n');
      out.push(`${before.length - 1}:${before.at(-1).length}`);
    }
    for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'end' && k !== 'range') walk(n[k]);
  };
  walk(ast);
  return out;
}

/** 名前付きのクラス式の名前の一覧（構文エラーなら空） */
export function classExpressionNames(src) {
  let ast;
  try { ast = parse(src); } catch { return []; }
  const out = new Set();
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.type === 'ClassExpression' && n.id) out.add(n.id.name);
    for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'end' && k !== 'range') walk(n[k]);
  };
  walk(ast);
  return [...out];
}

function cached(kind, runner, src, extra, run) {
  const key = createHash('sha256').update(`${VERSION}\0${kind}\0${process.version}\0${JSON.stringify(extra)}\0${runner}\0`).update(src).digest('hex').slice(0, 24);
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `node-${kind}-${key}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const result = run();
  writeFileSync(file, JSON.stringify(result));
  return result;
}

/**
 * 本物を動かす子の環境。カバレッジを測る設定（NODE_V8_COVERAGE）を受け継ぐと、V8 が例外の文面を変える
 * （`const { a: [b] } = { a: null }` が `Cannot destructure property …` でなく `… is not iterable (…)` になる）。
 * coverage:check（CI）の中でだけ正解が変わり、手元はキャッシュが当たって隠れた（HAR-004）。
 * 環境から消すだけでは、親がカバレッジを測っているとき Node の child_process が入れ直すので、空の値で上書きする（空なら測らない）
 */
export function childEnv(env = process.env) {
  return { ...env, NODE_V8_COVERAGE: '' };
}

/**
 * 子の標準入力に流すもの：12 けたのバイトの長さ・道具への入力（JSON）・利用者の標準入力（P7-010）
 */
export function feed(input, stdin = '') {
  const json = Buffer.from(JSON.stringify(input), 'utf8');
  return Buffer.concat([Buffer.from(String(json.length).padStart(12)), json, Buffer.from(stdin, 'utf8')]);
}

/**
 * 子を動かす。標準入力（stdin）があるときは、本物のパイプで渡す（spawnSync の標準入力はソケットで、'/dev/stdin' を開けない（ENXIO）。
 * 授業・paiza のようにパイプで渡したときと同じく、1 回目の readFileSync で全部、2 回目からは空になる）。
 * bash が exec で Node に入れ替わるので、時間切れで止めるのは Node のプロセス
 */
function child(runner, input, timeout, stdin) {
  const options = { encoding: 'utf8', timeout, maxBuffer: 256 * 1024 * 1024, env: childEnv() };
  let fed = null;
  try {
    if (stdin == null) return JSON.parse(execFileSync(process.execPath, ['-e', runner], { ...options, input: feed(input) }));
    mkdirSync(CACHE, { recursive: true });
    fed = join(CACHE, `feed-${process.pid}-${Date.now()}.bin`);
    writeFileSync(fed, feed(input, stdin));
    return JSON.parse(execFileSync('/bin/bash', ['-c', 'exec "$1" -e "$2" < <(cat "$3")', 'bash', process.execPath, runner, fed], options));
  } catch (e) {
    if (e.code === 'ETIMEDOUT' || e.signal) return { logs: [], error: { name: 'Timeout', message: `本物が ${timeout} ms で終わらない`, line: null }, timeout: true };
    throw e;
  } finally {
    if (fed) rmSync(fed, { force: true });
  }
}

/**
 * 本物の Node で動かした出力と、捕まえなかった例外
 * @param {string} src
 * @param {{ stdin?: string }} [opts] stdin：標準入力（例と同じ名前の tests/cases/*.stdin。P7-010）
 * @returns {{ logs: {level: string, text: string}[], error: {name: string|null, message: string, line: number|null}|null, timeout?: boolean }}
 */
export function runNodeReal(src, { stdin } = {}) {
  return cached('out', OUTPUT_RUNNER, src, stdin ?? null, () => child(OUTPUT_RUNNER, { src }, 10_000, stdin));
}

/**
 * 本物の Node で 1 歩ずつ止めて読んだ、変数の状態の変化の列（「深さ:変数名=値」。深さは main.js のフレームの数 - 1）
 * @param {string} src
 * @param {string[]} globals いちばん外の var・function の名前（グローバルのオブジェクトから読む名前）
 * @param {{ stdin?: string }} [opts] stdin：標準入力
 * @returns {{ changes: string[], truncated: boolean, error: object|null, timeout?: boolean }}
 */
export function nodeStates(src, globals, { stdin } = {}) {
  return cached('states', STATES_RUNNER, src, stdin == null ? globals : { globals, stdin },
    () => child(STATES_RUNNER, { src, globals, generators: generatorLocations(src), classNames: classExpressionNames(src) }, 60_000, stdin));
}
