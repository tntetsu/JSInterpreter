/**
 * node-oracle.mjs — 本物の Node でプログラムを動かし、出力と、捕まえなかった例外を返す（ADR-103 の試作）
 *
 * `node main.js`（CommonJS。関数で包まれ、関数の外の return・let を名前にするなどを通す）ではなく、
 * ブラウザの <script> と同じ「スクリプト」として動かす：vm.Script(…, { filename: 'main.js' }).runInThisContext()
 */
import { execFileSync } from 'node:child_process';

const RUNNER = `
const vm = require('node:vm');
const src = require('node:fs').readFileSync(0, 'utf8');
try { new vm.Script(src, { filename: 'main.js' }).runInThisContext(); }
catch (e) {
  const at = /main\\.js:(\\d+)/.exec(String(e.stack))?.[1];
  process.stdout.write('\\u0000' + JSON.stringify({ name: e?.name, message: e?.message, line: at ? Number(at) : null }));
}`;

export function runNode(src) {
  const stdout = execFileSync(process.execPath, ['-e', RUNNER], { input: src, encoding: 'utf8', timeout: 10000 });
  const [out, err] = stdout.split('\u0000');
  return { out: out.split('\n').slice(0, -1), error: err ? JSON.parse(err) : null };
}
