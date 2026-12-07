/**
 * doctor.mjs — 開発環境の点検（CppVisualizer の scripts/doctor.mjs を写した。Cpp-HAR-009）
 *
 *   npm run doctor
 *
 * テスト・本物（Node）との比較・画面の確認に要るものがそろっているかを調べ、足りなければ直し方を表示する。
 * 足りないものがあれば終了コード 1。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const PROJECTS = resolve(ROOT, '..');
const sh = (cmd, args, opts = {}) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim(); } catch { return null; }
};

let bad = 0;
const check = (label, ok, fix = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${ok || !fix ? '' : `\n    → ${fix}`}`);
  if (!ok) bad++;
};

// 本物（比較の正解。docs/start-plan.md）：Node と、変数の状態を読むインスペクター（node:inspector）
// 版は .node-version の 1 か所で決め、CI も同じ版で流す。パッチ版が違うだけで V8 の例外の文面が変わる（HAR-004）
const pinned = readFileSync(join(ROOT, '.node-version'), 'utf8').trim();
check(`Node.js ${process.versions.node}（.node-version の ${pinned} と同じ。CI と同じ。比較の正解もこの Node）`, process.versions.node === pinned,
  `Node.js ${pinned} を入れる（nvm install ${pinned}）。版を上げるなら .node-version を変え、比べるテストを流し直す`);
let inspectorOk = false;
try { inspectorOk = typeof (await import('node:inspector')).Session === 'function'; } catch { /* ない */ }
check('node:inspector（本物の変数の状態を読む。Delve・gdb・JDI に当たる）', inspectorOk, 'インスペクターつきの Node を入れる');
check('python3（hooks）', !!sh('python3', ['--version']), 'sudo apt install -y python3');

// 依存
check('node_modules（このリポジトリの依存）', existsSync(join(ROOT, 'node_modules')), 'npm install');
check('jest（今の JS 版のテスト。npm run test:jest）', existsSync(join(ROOT, 'node_modules/.bin/jest')), 'npm install');
check('git の作業ブランチが feature/js-lezer', sh('git', ['-C', ROOT, 'branch', '--show-current']) === 'feature/js-lezer',
  'このディレクトリは ../JSInterpreter-lezer（git worktree）。CLAUDE.md の「この作業ブランチ」');
check('../JSInterpreter（今の JS 版。master。比べる相手の 1 つ）', existsSync(join(PROJECTS, 'JSInterpreter/src/interpreter/interpreter.js')));

// ハーネス
check('hooks の設定（.claude/settings.json）', existsSync(join(ROOT, '.claude/settings.json')));
for (const h of ['protect-production.py', 'command-guard.py', 'commit-gate.py', 'handoff-gate.py', 'handoff-show.py', 'cross-repo-ledger.py']) {
  check(`  hook ${h}`, existsSync(join(ROOT, '.claude/hooks', h)));
}

console.log(bad ? `\n${bad} 個が足りない（→ の直し方を見る）` : '\nすべてそろっている');
process.exit(bad ? 1 : 0);
