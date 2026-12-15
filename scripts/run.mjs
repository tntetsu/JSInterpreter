/**
 * run.mjs — JS のファイルを新しいエンジンで実行し、出力を表示する。インタープリター単体の CLI（js-interpreter-cli.mjs）の元（ADR-107 の B8）
 *
 *   node scripts/run.mjs main.js [入力のファイル] [--stdin 入力のファイル] [--lang en|ja] [--max-steps N] [--trace out.json] [--no-env] [--no-flows]
 *
 * 公開用の層（src/lib/js-interpreter.js）の run() を使う。scripts/build-lib.mjs が、ライブラリを中に含めた 1 ファイルにする。
 * - console.log・console.info・console.debug・process.stdout.write は標準出力、console.error・console.warn は標準エラー（本物の Node と同じ）
 * - 捕まえなかった例外・構文エラーは、本物の node と同じ頭の形（ファイル:行、その行、^ の印、空行、名前: 文面）で標準エラーに書く（スタックは書かない）
 * - 入力のファイルは require('fs').readFileSync('/dev/stdin', 'utf8')・readline が読む（第 2 引数か --stdin）。省いても main.js と同じ名前の main.stdin があれば読む
 * - --lang：エラーメッセージの言語（既定 en。ja は初学者向けの日本語の説明）
 * - --max-steps：記録するイベントの数の上限（既定 2,000,000）
 * - --trace：トレースを JSON（traceToJSON の形）でファイルに書く。--no-env で各イベントの変数を、--no-flows で流れの写しを省く
 * - 終了コード：正常に終わったら 0、構文エラー・捕まえなかった例外・上限は 1（本物の node と同じ）、使い方の誤りは 2
 */
import * as JS from '../src/lib/js-interpreter.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/* global __JS_INTERPRETER_BUILD__ */
const NAME = typeof __JS_INTERPRETER_BUILD__ !== 'undefined' ? 'js-interpreter' : 'run.mjs';
const USAGE = `usage: ${NAME} main.js [stdin-file] [--stdin file] [--lang en|ja] [--max-steps N] [--trace out.json] [--no-env] [--no-flows]`;

/** 標準エラーに書く console の類（本物の Node と同じ） */
const STDERR_LEVELS = new Set(['error', 'warn']);

/**
 * 引数を読む
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const opts = { lang: 'en', maxSteps: 2_000_000, trace: null, env: true, flows: true, files: [], stdin: null, version: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--lang') opts.lang = argv[++i];
    else if (a === '--max-steps') opts.maxSteps = Number(argv[++i]);
    else if (a === '--trace') opts.trace = argv[++i];
    else if (a === '--stdin') opts.stdin = argv[++i];
    else if (a === '--no-env') opts.env = false;
    else if (a === '--no-flows') opts.flows = false;
    else if (a === '--version') opts.version = true;
    else if (a.startsWith('--')) return { error: `unknown option: ${a}` };
    else opts.files.push(a);
  }
  if (opts.version) return opts;
  if (!opts.files[0]) return { error: 'no program file' };
  if (!['en', 'ja'].includes(opts.lang)) return { error: `--lang must be en or ja: ${opts.lang}` };
  if (!Number.isInteger(opts.maxSteps) || opts.maxSteps <= 0) return { error: '--max-steps must be a positive integer' };
  if (opts.trace === undefined) return { error: '--trace needs a file name' };
  if (opts.stdin === undefined) return { error: '--stdin needs a file name' };
  return opts;
}

/**
 * エラーの表示（英語は本物の node の頭の形。日本語は説明に行番号）
 * @param {ReturnType<typeof JS.run>} r
 * @param {string} file
 * @param {'en'|'ja'} lang
 */
export function errorText(r, file, lang) {
  const e = r.error;
  if (r.status === 'step-limit' || r.status === 'internal-error') return e.message;
  if (lang === 'ja') {
    const kind = r.status === 'syntax-error' ? '構文エラー' : '実行時エラー';
    return `${kind}${e.line ? `（${e.line}行目）` : ''}: ${e.message}`;
  }
  const body = e.type === 'Throw' ? e.message : `${e.type}: ${e.message}`;
  if (!e.line) return `Uncaught ${body}`;
  const text = r.source.split(/\r\n|\r|\n/)[e.line - 1] ?? '';
  const caret = `${' '.repeat(Math.max(0, (e.column ?? 1) - 1))}^`;
  return `${resolve(file)}:${e.line}\n${text}\n${caret}\n${e.type === 'Throw' ? '' : '\n'}${body}`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    console.error(`${opts.error}\n${USAGE}`);
    process.exit(2);
  }
  if (opts.version) {
    console.log(JS.VERSION);
    return;
  }
  const [file, stdinArg] = opts.files;
  if (!existsSync(file)) {
    console.error(`no such file: ${file}\n${USAGE}`);
    process.exit(2);
  }
  const src = readFileSync(file, 'utf8');
  const stdinFile = opts.stdin ?? stdinArg ?? file.replace(/\.[cm]?js$/, '.stdin');
  if ((opts.stdin ?? stdinArg) && !existsSync(stdinFile)) {
    console.error(`no such file: ${stdinFile}\n${USAGE}`);
    process.exit(2);
  }
  const stdin = existsSync(stdinFile) && stdinFile !== file ? readFileSync(stdinFile, 'utf8') : '';
  const r = JS.run(src, { maxSteps: opts.maxSteps, stdin, lang: opts.lang });
  // 出力の断片を、出した順にそのまま書く（eol が無いものは console.log の 1 行、false は process.stdout.write の途中）
  for (const l of r.consoleLogs) {
    const text = l.eol === undefined || l.eol ? `${l.text}\n` : l.text;
    (STDERR_LEVELS.has(l.level) ? process.stderr : process.stdout).write(text);
  }
  if (opts.trace) {
    writeFileSync(opts.trace, JSON.stringify({ version: JS.VERSION, status: r.status, output: r.output, error: r.error,
      trace: JS.traceToJSON(r.trace, { env: opts.env, flows: opts.flows }) }));
  }
  if (r.error) console.error(errorText(r, file, opts.lang));
  console.error(`[trace ${r.trace.length}]`);
  process.exitCode = r.status === 'ok' ? 0 : 1;
}

if (process.argv[1] && (typeof __JS_INTERPRETER_BUILD__ !== 'undefined' || resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname))) main();
