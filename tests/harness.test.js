/**
 * harness.test.js — ハーネスの仕組み（.claude/hooks/ の PreToolUse フック・設定）が、止めるべきものを止め、
 * 通すべきものを通すことを確かめる（CppVisualizer の docs/harness-plan.md、docs/harness/）
 *
 * フックは、Claude Code と同じ形の JSON（{ tool_name, tool_input, cwd }）を標準入力で受け取り、止めるときは
 * { hookSpecificOutput: { permissionDecision: 'deny' | 'ask', permissionDecisionReason } } を出す。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const PROJECTS = resolve(ROOT, '..');
const HOOKS = join(ROOT, '.claude/hooks');

/** フックを動かし、判定（'deny'・'ask'・null＝何もしない）を返す */
function run(hook, tool_name, tool_input, cwd = ROOT, env = {}) {
  const r = spawnSync('python3', [join(HOOKS, hook)], { input: JSON.stringify({ tool_name, tool_input, cwd }), encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return null;
  return JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
}
const bash = (hook, command, cwd, env) => run(hook, 'Bash', { command }, cwd, env);

/**
 * 名前だけのタグの push（`push origin multilang-x`）の判定は、行き先のリポジトリにそのタグがあるかで決まる（Cpp-HAR-040）。
 * 兄弟の ../JSVisualizer-multilang に頼ると、わざと壊す確認の作業ツリー（/tmp の下）や CI では隣にないので結果が変わる。
 * テストの中で、タグ 1 つだけのリポジトリを置いた親ディレクトリを作り、その中の here を cwd にする（Cpp-HAR-040 の追記を写した）
 */
const TAGGED = (() => {
  const parent = mkdtempSync(join(tmpdir(), 'jsl-harness-'));
  const repo = join(parent, 'JSVisualizer-multilang');
  mkdirSync(join(parent, 'here'));
  mkdirSync(repo);
  const git = (...a) => assert.equal(spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a]).status, 0, a.join(' '));
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'x');
  git('tag', 'multilang-2026.12.07.3');
  process.on('exit', () => rmSync(parent, { recursive: true, force: true }));
  return join(parent, 'here');
})();

// ── 運用中のリポジトリを守る（Cpp-HAR-007） ──

test('運用中のリポジトリのファイルは Edit・Write できない（作業ブランチの worktree はできる）', () => {
  const h = 'protect-production.py';
  assert.equal(run(h, 'Edit', { file_path: join(PROJECTS, 'JSVisualizer/src/app.js') }), 'deny');
  assert.equal(run(h, 'Write', { file_path: join(PROJECTS, 'BhvVisualizer/README.md') }), 'deny');
  assert.equal(run(h, 'Write', { file_path: join(PROJECTS, 'JSInterpreter/src/x.js') }), 'deny');
  assert.equal(run(h, 'NotebookEdit', { notebook_path: join(PROJECTS, 'BhvVisualizer/a.ipynb') }), 'deny');
  assert.equal(run(h, 'Write', { file_path: '../JSVisualizer/web/style.css' }), 'deny');   // 相対パス
  assert.equal(run(h, 'Edit', { file_path: join(PROJECTS, 'JSVisualizer-multilang/src/app.js') }), null);
  assert.equal(run(h, 'Edit', { file_path: join(PROJECTS, 'JSInterpreter-core/src/core/recorder.js') }), null);
  assert.equal(run(h, 'Edit', { file_path: join(PROJECTS, 'JSVisualizer-articles/a.md') }), null);
  assert.equal(run(h, 'Edit', { file_path: join(ROOT, 'src/engine/parse.js') }), null);
});

test('HAR-001：自分のリポジトリは、運用中のリポジトリと同じ名前の場所にあっても守る対象にしない（CI の取り出し先）。兄弟は今までどおり守る', (t) => {
  // CI の既定の取り出し先 …/JSInterpreter/JSInterpreter と同じ形：兄弟の ../JSInterpreter の場所が自分自身になる
  const base = mkdtempSync(join(tmpdir(), 'jsl-own-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const own = join(base, 'JSInterpreter');
  mkdirSync(join(own, '.claude/hooks'), { recursive: true });
  copyFileSync(join(HOOKS, 'protect-production.py'), join(own, '.claude/hooks/protect-production.py'));
  const r = (tool_input, tool_name = 'Edit') => {
    const p = spawnSync('python3', [join(own, '.claude/hooks/protect-production.py')], { input: JSON.stringify({ tool_name, tool_input, cwd: own }), encoding: 'utf8' });
    assert.equal(p.status, 0, p.stderr);
    return p.stdout.trim() ? JSON.parse(p.stdout).hookSpecificOutput.permissionDecision : null;
  };
  assert.equal(r({ file_path: join(own, 'src/engine/parse.js') }), null);
  assert.equal(r({ command: 'git commit -m x' }, 'Bash'), null);
  assert.equal(r({ file_path: join(base, 'JSVisualizer/src/app.js') }), 'deny');
  assert.equal(r({ command: 'cd ../BhvVisualizer && git commit -m x' }, 'Bash'), 'deny');
});

test('運用中のリポジトリを書き換えるコマンドは止める', () => {
  const h = 'protect-production.py';
  for (const c of [
    'cd ../JSVisualizer && git commit -m x',
    'git -C ../JSVisualizer push origin main',
    `git -C ${PROJECTS}/BhvVisualizer checkout -b x`,
    'cd ../JSInterpreter && git pull',
    'echo x > ../JSVisualizer/web/a.txt',
    'cp src/a.js ../JSVisualizer/src/',
    'rm -rf ../BhvVisualizer/web',
    "sed -i 's/a/b/' ../JSVisualizer/README.md",
    'cd ../JSVisualizer && npm install',
    'cat a | tee ../BhvVisualizer/x.txt',
    // タグを作る・消すのは止める（一覧を見るのは通す。Cpp-HAR-026）
    'git -C ../JSInterpreter tag multilang-x',
    'cd ../JSVisualizer && git tag -d v1',
    'cd ../JSVisualizer && git tag -a v2 -m x',
    // heredoc で書く先は止める（中身は調べない。Cpp-HAR-026）
    "cat > ../JSVisualizer/x.txt <<'EOF'\nhello\nEOF",
    "echo hi\ncd ../JSVisualizer && git commit -m x",   // 改行で区切った 2 つ目のコマンド
    'echo x > "../JSVisualizer/a b.txt"',   // 引用符で囲んだ書き込み先（Cpp-HAR-035）
    "echo x > '../BhvVisualizer/c.txt'",
  ]) assert.equal(bash(h, c), 'deny', c);
  // 引用符の中の > ・ ; ・ | は、リダイレクト・区切りではない（GoVisualizer の HAR-010、台帳 XR-023。Cpp-HAR-035）
  for (const c of [
    "grep -n 'a > ../JSVisualizer/x' notes.md",
    'echo "x; cd ../JSVisualizer && git commit -m x; y"',
    'node -e "f(x=>../JSVisualizer/a)"',
    'node -e "c.filter(c=>/^(maybe|run|runN):/.test(c))"',   // GoVisualizer のループで止まったもの（/^(maybe への書き込みと読んだ）
    "echo 'a | tee ../BhvVisualizer/x.txt'",
  ]) assert.equal(bash(h, c), null, c);
  // その中で動いているシェルからの書き換え
  assert.equal(bash(h, 'git commit -am x', join(PROJECTS, 'JSVisualizer')), 'deny');
});

test('運用中のリポジトリを読むだけのコマンド・作業ブランチでの書き換えは通す', () => {
  const h = 'protect-production.py';
  for (const c of [
    'cat ../JSVisualizer/web/index.html',
    'grep -rn foo ../BhvVisualizer/src 2>/dev/null',
    'git -C ../JSVisualizer log --oneline -3',
    'cd ../JSVisualizer && git status --short && git diff',
    'cd ../JSVisualizer && git worktree list',
    'cd ../JSVisualizer && git branch -a',
    'cp ../JSVisualizer/web/style.css /tmp/claude-1000/x/style.css',
    'ls ../JSVisualizer > /tmp/claude-1000/list.txt',
    'cd ../JSVisualizer-multilang && git commit -am x && git tag v1',
    'cd ../JSInterpreter-core && npm test',
    'echo ../JSVisualizer',
    'git commit -m "docs: ../JSVisualizer の main には触らない"',
    // 兄弟のタグを調べる（Cpp-HAR-026）
    'git -C ../JSInterpreter tag -l "multilang-*"',
    'cd ../JSVisualizer && git tag',
    'cd ../JSVisualizer && git tag --list "v*" && git tag --contains HEAD',
    // heredoc の中身（ファイルに書くデータ）はコマンドではない（Cpp-HAR-026）
    "python3 - <<'EOF'\ns = \"cat a | tee ../BhvVisualizer/x.txt\"\nEOF",
    "cat > /tmp/claude-1000/a.sh <<EOF\ncd ../JSVisualizer && git commit -m x\nEOF",
  ]) assert.equal(bash(h, c), null, c);
  // その中で動いているシェルから、外へ書く
  assert.equal(bash(h, 'git log > /tmp/claude-1000/log.txt', join(PROJECTS, 'JSVisualizer')), null);
});

// ── 危ないコマンド（Cpp-HAR-005）・確認を取る操作 ──

test('pkill -f・killall は止める（自分のシェルにも当たる。Cpp-HAR-005）', () => {
  const h = 'command-guard.py';
  assert.equal(bash(h, 'pkill -f "capture-js-dom.mjs /x"'), 'deny');
  assert.equal(bash(h, 'sleep 1; pkill -f node'), 'deny');
  assert.equal(bash(h, 'killall node'), 'deny');
  assert.equal(bash(h, 'pgrep -fa capture-js-dom'), null);
  assert.equal(bash(h, 'kill 12345'), null);
  // コミットのメッセージ・heredoc の中の語は数えない（この記録をコミットするときに止まった。Cpp-HAR-005 追記）
  assert.equal(bash(h, 'git commit -m "pkill -f は使わない（Cpp-HAR-005）"'), null);
  assert.equal(bash(h, "python3 - <<'EOF'\nx = 'pkill -f node'\nEOF"), null);
  // pgrep -f の結果をそのまま kill に渡す形も、自分のシェルに当たる（GoVisualizer の HAR-003。Cpp-HAR-034）
  assert.equal(bash(h, 'for p in $(pgrep -f "cmp-share.mjs.*rest.jsonl"); do kill $p; done'), 'deny');
  assert.equal(bash(h, 'kill $(pgrep -f node)'), 'deny');
  assert.equal(bash(h, 'kill -9 $(pgrep -af "x y")'), 'deny');
  assert.equal(bash(h, 'pgrep -f capture | xargs kill'), 'deny');
  assert.equal(bash(h, 'pgrep -fa capture | xargs -r kill -9'), 'deny');
  assert.equal(bash(h, 'kill $(pgrep -x node)'), null);   // 名前だけで探す（文面で探さない）
  assert.equal(bash(h, 'echo $(pgrep -f node)'), null);
  assert.equal(bash(h, "cat > a.md <<'EOF'\nkill $(pgrep -f node)\nEOF"), null);
});

test('Cpp-HAR-034：while・until の条件の pgrep -f は止める（待っているシェル自身に当たって抜けない。台帳 XR-022）。Monitor にも効く', () => {
  const h = 'command-guard.py';
  // GoVisualizer のループの回（0005・0007）と人のセッションが実際に書いたもの
  for (const c of [
    'while pgrep -f mutation-check.mjs >/dev/null; do sleep 5; done; tail -8 /tmp/x.output',
    'until [ -s /tmp/x.output ] && ! pgrep -f mutation-check >/dev/null; do sleep 5; done; tail -15 /tmp/x.output',
    'cd /x && until ! pgrep -f "mutation-check.mjs|coverage-check.mjs" >/dev/null; do sleep 15; done; cat /tmp/o',
    'while pgrep -af node\ndo sleep 1; done',
  ]) {
    assert.equal(bash(h, c), 'deny', c);
    assert.equal(run(h, 'Monitor', { command: c }), 'deny', c);
  }
  for (const c of [
    "while pgrep -f '[m]utation-check' >/dev/null; do sleep 5; done",   // [ ] で自分に当たらない
    'while pgrep -x node >/dev/null; do sleep 5; done',                  // 名前だけで探す
    'until grep -q "印を書いた" /tmp/x.output; do sleep 5; done',
    'pgrep -fa mutation-check',                                          // 待ちでない
    "cat > a.sh <<'EOF'\nwhile pgrep -f x; do sleep 1; done\nEOF",       // heredoc の中
  ]) assert.equal(bash(h, c), null, c);
  const s = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  const m = s.hooks.PreToolUse.find(e => e.hooks.some(x => x.command.includes('command-guard.py'))).matcher;
  assert.ok(m.split('|').includes('Monitor'), m);
});

test('push・公開につながる gh の操作は、利用者に確かめる（-C の形も）', () => {
  const h = 'command-guard.py';
  for (const c of ['git push origin main', 'cd x && git push', 'git -C ../JSVisualizer-multilang push origin refs/tags/v1',
    'gh workflow run deploy.yml', 'gh release create v1', 'gh repo edit --visibility public']) {
    assert.equal(bash(h, c), 'ask', c);
  }
  for (const c of ['git status', 'git log --oneline', 'gh run list', 'gh pr view 1', 'git commit -m "push the button"']) {
    assert.equal(bash(h, c), null, c);
  }
});

test('共有のリポジトリで、ファイルを名指ししない git add・git commit -a は止める（台帳 XR-013。Cpp-HAR-029）', () => {
  const h = 'command-guard.py';
  for (const c of [
    'git -C ../agentic-coding-notes add -A',
    'cd ../agentic-coding-notes && git add -A && git commit -m x',
    'cd ../agentic-coding-notes && git add .',
    'git -C ../agentic-coding-notes add --all',
    'git -C ../agentic-coding-notes add -u',
    'git -C ../agentic-coding-notes add cross-repo/',         // ディレクトリごと（末尾の / か、実在するディレクトリ）
    'git -C ../agentic-coding-notes commit -am x',
    'git -C ../agentic-coding-notes commit --all -m x',
    'cd ../JSVisualizer-multilang && git commit -am x && git tag v1',
    "echo hi\ncd ../agentic-coding-notes\ngit add -A",          // 改行で区切ったコマンド
  ]) assert.equal(bash(h, c), 'deny', c);
  for (const c of [
    'git -C ../agentic-coding-notes add cross-repo/XR-013-x.md',
    'cd ../agentic-coding-notes && git add cross-repo/XR-013-x.md docs/07.md && git commit -m "add -A を止める"',
    'git -C ../agentic-coding-notes commit --amend -m x',
    'git -C ../agentic-coding-notes status --short',
    // このリポジトリの中は、これまでどおり（コミットの前の印は commit-gate.py が見る）
    'git add -A && git commit -am x',
    `cd ../agentic-coding-notes && cd ${ROOT} && git add .`,
    // heredoc の中身はコマンドではない
    "cat > /tmp/claude-1000/a.sh <<'EOF'\ngit -C ../agentic-coding-notes add -A\nEOF",
  ]) assert.equal(bash(h, c), null, c);
});

test('共有のリポジトリの push は、ほかのコマンドとつなげない。push だけなら、出ていくコミットを見せて確かめる（Cpp-HAR-032）', () => {
  const h = 'command-guard.py';
  for (const c of [
    // 2026-12-02 に実行したもの：出ていくコミットを見る前に push まで進み、ほかのセッションのコミットを push した
    'cd ../agentic-coding-notes && git status -sb | head -1 && git log --oneline -4 && git push 2>&1 | tail -1',
    'cd ../agentic-coding-notes && git pull -q --rebase && git push',
    'git -C ../agentic-coding-notes commit -m x && git -C ../agentic-coding-notes push',
    'git -C ../JSVisualizer-multilang push origin multilang-x && echo done',
  ]) assert.equal(bash(h, c), 'deny', c);
  // push だけで、確かめたコミットを名指ししたもの・タグは、出ていくコミットを見せて確かめる（Cpp-HAR-040）
  for (const c of ['git -C ../agentic-coding-notes push origin 37c160b:main', 'cd ../agentic-coding-notes && git push origin c88ac9d7:refs/heads/main',
    'git -C ../JSVisualizer-multilang push origin refs/tags/multilang-x',
    'git -C ../JSVisualizer-multilang push --tags']) {
    assert.equal(bash(h, c), 'ask', c);
  }
  // 名前だけのタグは、行き先にそのタグがあるときだけ通す（テストの中で作ったリポジトリ。兄弟のリポジトリに頼らない）
  assert.equal(bash(h, 'git -C ../JSVisualizer-multilang push origin multilang-2026.12.07.3', TAGGED), 'ask');
  assert.equal(bash(h, 'git -C ../JSVisualizer-multilang push origin multilang-no-such-tag', TAGGED), 'deny');
  // このリポジトリの push は、これまでどおり確かめるだけ（つないでもよい）
  assert.equal(bash(h, 'git push 2>&1 | tail -1'), 'ask');
});

test('共有のリポジトリのブランチの push は、確かめたコミットを名指しする（確かめたあとに足されたコミットを出さない。Cpp-HAR-040）', () => {
  const h = 'command-guard.py';
  for (const c of [
    // 2026-12-08 に CppVisualizer のセッションが実行したもの：許可を取ったあと、push までに別のセッションが 37c160b を足し、それも出ていった
    'git -C /home/tanaka/projects/agentic-coding-notes push',
    'git -C ../agentic-coding-notes push', 'cd ../agentic-coding-notes && git push',
    'git -C ../agentic-coding-notes push origin main',
    'git -C ../agentic-coding-notes push origin HEAD:main',
    'git -C ../JSVisualizer-multilang push origin feature/multilang',
    'git -C ../agentic-coding-notes push origin 37c160b:main main',
  ]) assert.equal(bash(h, c), 'deny', c);
});

test('リポジトリと一時ディレクトリの外の rm -r は、利用者に確かめる', () => {
  const h = 'command-guard.py';
  assert.equal(bash(h, 'rm -rf ~/projects/JavaVisualizer/web'), 'ask');
  assert.equal(bash(h, `rm -rf ${ROOT}`), 'ask');
  assert.equal(bash(h, 'rm -rf web/c tests/.cache'), null);
  assert.equal(bash(h, 'rm -rf /tmp/claude-1000/abc/scratch'), null);
  assert.equal(bash(h, 'rm a.txt'), null);
});

test('設定（.claude/settings.json）が、フックと確認を取る操作を登録している', () => {
  const s = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  const commands = s.hooks.PreToolUse.flatMap(e => e.hooks.map(h => h.command));
  assert.ok(commands.some(c => c.includes('protect-production.py')));
  assert.ok(commands.some(c => c.includes('command-guard.py')));
  const prot = s.hooks.PreToolUse.find(e => e.hooks.some(h => h.command.includes('protect-production.py')));
  for (const t of ['Edit', 'Write', 'NotebookEdit', 'Bash']) assert.ok(prot.matcher.split('|').includes(t), t);
  assert.ok(s.permissions.ask.includes('Bash(git push:*)'));
});

// ── リポジトリの直下（Cpp-HAR-006） ──

import { readdirSync } from 'node:fs';

test('リポジトリの直下には、決まったものしか置かない（コマンドの途中の失敗で、ファイルが直下に書かれたのを見つける。Cpp-HAR-006）', () => {
  const allowed = new Set([
    '.git', '.github', '.claude', '.gitignore', '.node-version', '.harness', '.loop', 'CLAUDE.md', 'LICENSE', 'README.md', 'README.ja.md',
    'docs', 'examples', 'scripts', 'src', 'tests', 'web', 'node_modules', 'package.json', 'package-lock.json',
    'lib', 'dist',   // インタープリター単体の利用例（lib/example.html）と、scripts/build-lib.mjs の出力（.gitignore。ADR-107 の B8）
  ]);
  const stray = readdirSync(ROOT).filter(f => !allowed.has(f));
  assert.deepEqual(stray, [], `直下に置かないもの：${stray.join(', ')}（置き場所に移すか、ここの一覧に足す）`);
});

// ── コミット・タグの前の印（CppVisualizer の docs/harness-plan.md 3-3〜3-5） ──

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { writeStamp } from '../scripts/harness-stamp.mjs';

test('コミットの前に、変えたものに応じて coverage:check・test:dom の印を求める', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-stamp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const prev = process.env.HARNESS_STAMP_DIR;
  process.env.HARNESS_STAMP_DIR = dir;
  t.after(() => { if (prev === undefined) delete process.env.HARNESS_STAMP_DIR; else process.env.HARNESS_STAMP_DIR = prev; });
  const h = 'commit-gate.py';
  // 文書の確認（Cpp-HAR-022）は下の別のテストで確かめる。ここでは、すぐ通るテストのファイルに差し替える
  const passing = join(dir, 'pass.test.js');
  writeFileSync(passing, "import { test } from 'node:test';\ntest('ok', () => {});\n");
  const env = (files) => ({ HARNESS_STAMP_DIR: dir, HARNESS_CHANGED_FILES: files.join('\n'), HARNESS_DOCS_TESTS: passing, HARNESS_TEST_DOM: '1' });
  const engine = env(['src/engine/parse.js', 'docs/a.md']);

  assert.equal(bash(h, 'git commit -m docs', ROOT, env(['docs/a.md', 'CLAUDE.md'])), null);   // 文書だけ
  assert.equal(bash(h, 'git add -A && git commit -m x', ROOT, engine), 'deny');                 // 印がない
  // coverage の印だけを求める変更（package.json）で、印がなければ止める。ほかの確認（test:dom・mutation）で止まる例では、
  // coverage の確認が働いているかを区別できない（mutation-check で 2 回見つけた）
  assert.equal(bash(h, 'git commit -m x', ROOT, env(['package.json'])), 'deny');
  writeStamp('coverage', {}, 'old-hash');
  assert.equal(bash(h, 'git commit -m x', ROOT, engine), 'deny');                                // 流したあとで変わった
  writeStamp('coverage');
  // わざと壊す確認は、変えたファイルに関わる通りの印だけを照らし合わせる（Cpp-HAR-036、台帳 XR-034）
  assert.equal(bash(h, 'git commit -m x', ROOT, env(['tests/engine-eval.test.js'])), 'deny');     // テスト：わざと壊す確認も要る
  const pp = '.claude/hooks/protect-production.py';
  const keys = Object.fromEntries(MUTATIONS.map(m => [m.name, mutationKey(m)]));
  delete keys[MUTATIONS.find(m => m.file === pp).name];
  writeMutationStamp(keys);
  assert.equal(bash(h, 'git commit -m x', ROOT, env(['tests/engine-eval.test.js'])), null);
  assert.equal(bash(h, 'git commit -m x', ROOT, env([pp])), 'deny');                             // まだ流していない通りが 1 つ
  assert.equal(bash(h, 'git commit -m x', ROOT, env(['.claude/hooks/x.py'])), null);             // どの通りにも関わらない
  assert.equal(bash(h, 'git commit -m x', ROOT, env(['tests/a.test.js'])), null);
  assert.equal(bash(h, 'git commit -m x', ROOT, env(['scripts/mutation-check.mjs'])), 'deny');   // 表そのもの：どの通りにも関わる
  assert.equal(bash(h, 'git commit -m x', ROOT, engine), 'deny');                                // エンジン：test:dom も要る
  writeStamp('test-dom', { changedSamples: 0 });
  assert.equal(bash(h, 'git commit -m x', ROOT, engine), null);
  // 画面の回帰テスト（scripts/capture-dom.mjs）を作るまでは、test:dom の印を求めない
  rmSync(join(dir, 'test-dom.json'));
  assert.equal(bash(h, 'git commit -m x', ROOT, { ...engine, HARNESS_TEST_DOM: '' }), null);
  assert.equal(bash(h, 'git commit -m x', ROOT, engine), 'deny');
  writeStamp('test-dom', { changedSamples: 2 });
  assert.equal(bash(h, 'git commit -m x', ROOT, engine), 'deny');                                // 表示が変わった：理由を書く
  assert.equal(bash(h, 'git commit -m "feat: x（test:dom：意図した違い（2 本））"', ROOT, engine), null);
  // heredoc で書いたメッセージの中の「test:dom」も読む（heredoc を取り除いてから探していて、止めていた。Cpp-HAR-016）
  assert.equal(bash(h, "git commit -q -F - <<'EOF'\nfeat: x\n\ntest:dom：意図した違い（2 本）\nEOF", ROOT, engine), null);
  assert.equal(bash(h, "git commit -q -F - <<'EOF'\nfeat: x\nEOF", ROOT, engine), 'deny');
  // ほかのリポジトリでのコミット・コミットでない git は見ない
  assert.equal(bash(h, 'cd ../JSVisualizer-multilang && git commit -am x', ROOT, engine), null);
  assert.equal(bash(h, 'git status && git log', ROOT, engine), null);
  // 同じコマンドの中で書き換えてからコミットすると、hook には変更が見えない（Cpp-HAR-010）
  const none = env([]);
  assert.equal(bash(h, 'echo "" >> tests/a.test.js && git commit -qam probe', ROOT, none), 'deny');
  assert.equal(bash(h, "sed -i 's/a/b/' src/x.js && git commit -am x", ROOT, none), 'deny');
  assert.equal(bash(h, 'node scripts/gen.mjs; git commit -am x', ROOT, none), 'deny');
  assert.equal(bash(h, 'git add -A && git status --short && git commit -m x', ROOT, none), null);
  assert.equal(bash(h, 'cd /x && git add a b && git commit -F - <<\'EOF\'\nmsg\nEOF', ROOT, none), null);
  assert.equal(bash(h, 'git commit -m x && echo done > /tmp/x', ROOT, none), null);   // コミットの後の書き換えはよい
  // heredoc の中の git commit は、コマンドではない（Cpp-HAR-010 追記）
  assert.equal(bash(h, "cat > docs/h.md <<'EOF'\n`echo x >> a && git commit -qam probe`\nEOF\ngit status", ROOT, none), null);
});

test('Cpp-HAR-022：文書（CLAUDE.md・docs/・README・manual/）を変えたコミットの前に、文書のテストを流し、失敗したら止める', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-docs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const passing = join(dir, 'pass.test.js'), failing = join(dir, 'fail.test.js');
  writeFileSync(passing, "import { test } from 'node:test';\ntest('ok', () => {});\n");
  writeFileSync(failing, "import { test } from 'node:test';\nimport assert from 'node:assert';\ntest('文書の決まり probe', () => assert.fail());\n");
  const h = 'commit-gate.py';
  const env = (files, tests) => ({ HARNESS_STAMP_DIR: dir, HARNESS_CHANGED_FILES: files.join('\n'), HARNESS_DOCS_TESTS: tests });
  for (const f of ['docs/handoff.md', 'CLAUDE.md', 'README.ja.md', 'manual/manual.html']) {
    assert.equal(bash(h, 'git commit -m docs', ROOT, env([f], failing)), 'deny', f);
    assert.equal(bash(h, 'git commit -m docs', ROOT, env([f], passing)), null, f);
  }
  // 文書でない変更（印のいらないもの）では流さない
  assert.equal(bash(h, 'git commit -m x', ROOT, env(['.gitignore'], failing)), null);
  // 止めた理由に、失敗したテストの名前を書く
  const r = spawnSync('python3', [join(HOOKS, h)], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit -m d' }, cwd: ROOT }), encoding: 'utf8', env: { ...process.env, ...env(['docs/a.md'], failing) } });
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /文書の決まり probe/);
});

test('画面の作業ブランチのタグの前に、兄弟の画面の比較の印を求める', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-stamp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const h = 'commit-gate.py';
  const env = { HARNESS_STAMP_DIR: dir, HARNESS_CHANGED_FILES: '' };
  assert.equal(bash(h, 'cd ../JSVisualizer-multilang && git tag -a multilang-x -m x', ROOT, env), 'deny');
  assert.equal(bash(h, 'git -C ../JSVisualizer-multilang tag multilang-x', ROOT, env), 'deny');
  assert.equal(bash(h, 'cd ../JSVisualizer-multilang && git tag -l "multilang-*"', ROOT, env), null);
  assert.equal(bash(h, 'git tag v1', ROOT, env), null);   // このリポジトリのタグ
});

test('画面の作業ブランチのタグの一覧を見るだけの形（--sort・--contains など）は、タグの前の印を求めない（Cpp-HAR-041。台帳 XR-042）', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-stamp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const h = 'commit-gate.py';
  const env = { HARNESS_STAMP_DIR: dir, HARNESS_CHANGED_FILES: '' };
  // 一覧を見るだけの形は止めない（2026-12-08 に GoVisualizer で止めた形そのもの）
  for (const c of ['git -C JSVisualizer-multilang tag --sort=-creatordate | head -3', 'git -C ../JSVisualizer-multilang tag --contains HEAD',
    'git -C ../JSVisualizer-multilang tag --points-at HEAD', 'git -C ../JSVisualizer-multilang tag -n5', 'git -C ../JSVisualizer-multilang tag']) {
    assert.equal(bash(h, c, c.includes('C JSVisualizer') ? resolve(ROOT, '..') : ROOT, env), null, c);
  }
  // タグを作る形は、選択肢の値をタグの名前と取り違えずに止める
  for (const c of ['git -C ../JSVisualizer-multilang tag -m "x y" multilang-x', 'git -C ../JSVisualizer-multilang tag -a -m x multilang-x HEAD',
    'git -C ../JSVisualizer-multilang tag -f multilang-x']) {
    assert.equal(bash(h, c, ROOT, env), 'deny', c);
  }
});

test('設定が commit-gate を登録している', () => {
  const s = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  assert.ok(s.hooks.PreToolUse.some(e => e.matcher === 'Bash' && e.hooks.some(x => x.command.includes('commit-gate.py'))));
});

// ── わざと壊す確認の作業ツリー（Cpp-HAR-012） ──

test('作業ツリーに重ねるファイル：ステージした移動・削除・追加、未ステージの変更、未追跡のファイルをすべて拾う', async () => {
  const { overlayFiles } = await import('../scripts/lib/worktree-overlay.mjs');
  const { mkdtempSync, writeFileSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'jsl-overlay-'));
  try {
    const git = (...a) => { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
    git('init', '-q');
    mkdirSync(join(dir, 'a'));
    for (const f of ['a/moved.c', 'a/deleted.c', 'a/edited.c', 'a/same.c']) writeFileSync(join(dir, f), f);
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'base');
    mkdirSync(join(dir, 'b'));
    git('mv', 'a/moved.c', 'b/moved.c');          // ステージした移動（ls-files -mo では新しい場所が出ない）
    git('rm', '-q', 'a/deleted.c');               // ステージした削除
    writeFileSync(join(dir, 'a/edited.c'), 'x');  // 未ステージの変更
    writeFileSync(join(dir, 'b/added.c'), 'y');
    git('add', 'b/added.c');                      // ステージした追加
    writeFileSync(join(dir, 'b/new.c'), 'z');     // 未追跡
    assert.deepEqual(overlayFiles(dir), {
      copy: ['a/edited.c', 'b/added.c', 'b/moved.c', 'b/new.c'],
      remove: ['a/deleted.c', 'a/moved.c'],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── 他のリポジトリに関わる課題の台帳（Cpp-HAR-016） ──

import { mkdtempSync as mkdtemp2, rmSync as rm2, writeFileSync as write2, utimesSync as utimes2, mkdirSync as mkdir2 } from 'node:fs';
import { tmpdir as tmp2 } from 'node:os';

test('セッションの始まりに、台帳から、このリポジトリに関係する「まだ」の項目だけを見せる', (t) => {
  const dir = mkdtemp2(join(tmp2(), 'jsl-ledger-'));
  t.after(() => rm2(dir, { recursive: true, force: true }));
  const item = (id, status, repos) => write2(join(dir, `${id}-x.md`),
    `---\nid: ${id}\ntitle: 題 ${id}\nowner: JSVisualizer (feature/multilang)\nrepos: ${repos}\nstatus: ${status}   # 注釈\n---\n本文\n`);
  item('XR-001', 'open', 'JSInterpreter, JSVisualizer');
  item('XR-002', 'done', 'JSInterpreter');
  item('XR-003', 'open', 'PyVisualizer');
  const run = (ledger) => spawnSync('python3', [join(ROOT, '.claude/hooks/cross-repo-ledger.py')],
    { env: { ...process.env, CROSS_REPO_LEDGER: ledger, CLAUDE_PROJECT_DIR: ROOT }, encoding: 'utf8' });
  const r = run(dir);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /1 件/);
  assert.match(r.stdout, /XR-001（直す先：JSVisualizer \(feature\/multilang\)）題 XR-001/);
  assert.doesNotMatch(r.stdout, /XR-002|XR-003/);
  // 台帳がなければ何も出さない（CI・ほかの PC）
  const none = run(join(dir, 'nothing'));
  assert.equal(none.status, 0);
  assert.equal(none.stdout, '');
});

// Cpp-HAR-020：セッションの終わりに引継ぎを書かずに終わると、次のセッションで続きができない
test('Cpp-HAR-020：応答を終える所で、引継ぎが最後の変更（引継ぎに触れないコミット・作業中のファイル）より古ければ止める', (t) => {
  const dir = mkdtemp2(join(tmp2(), 'jsl-handoff-'));
  t.after(() => rm2(dir, { recursive: true, force: true }));
  const g = (...args) => { const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  const at = (rel, sec) => utimes2(join(dir, rel), sec, sec);
  const stop = (input = {}) => {
    const r = spawnSync('python3', [join(HOOKS, 'handoff-gate.py')], { input: JSON.stringify({ cwd: dir, ...input }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, JSL_LOOP: '' } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };
  const now = Math.floor(Date.now() / 1000);
  mkdir2(join(dir, 'docs'));
  mkdir2(join(dir, 'src'));
  write2(join(dir, 'docs/handoff.md'), '# 引継ぎ\n');
  write2(join(dir, 'src/a.js'), '1\n');
  g('init', '-q'); g('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '.');
  g('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'init');
  // 引継ぎに触れたコミットが最新・作業ツリーがきれい：止めない
  assert.equal(stop(), null);
  // 作業中のファイルが引継ぎより新しい：止める
  at('docs/handoff.md', now - 100);
  write2(join(dir, 'src/a.js'), '2\n'); at('src/a.js', now - 50);
  const b = stop();
  assert.equal(b.decision, 'block');
  assert.match(b.reason, /src\/a\.js/);
  assert.match(b.reason, /docs\/handoff\.md/);
  // 止めたあとの 2 度目は止めない（回り続けない）
  assert.equal(stop({ stop_hook_active: true }), null);
  // 未追跡のファイルも見る。.harness/ の印は見ない
  at('docs/handoff.md', now - 10);
  assert.equal(stop(), null);
  mkdir2(join(dir, '.harness'));
  write2(join(dir, '.harness/x.json'), '{}');
  assert.equal(stop(), null);
  write2(join(dir, 'src/b.js'), '3\n');
  assert.match(stop().reason, /src\/b\.js/);
  // 引継ぎに触れないコミットが、引継ぎより新しい：止める
  g('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', 'src');
  g('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'feat: x');
  at('docs/handoff.md', now - 1000);
  assert.match(stop().reason, /コミット（.*feat: x）/);
  // GoVisualizer の HAR-008：ループの実行中（印のプロセスが生きている）は、人のセッションでは止めない。ループのセッション・古い印では止める
  mkdir2(join(dir, '.loop'));
  write2(join(dir, '.loop/running'), `${process.pid}\n`);
  assert.equal(stop(), null);
  const inLoop = spawnSync('python3', [join(HOOKS, 'handoff-gate.py')], { input: JSON.stringify({ cwd: dir }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, JSL_LOOP: '1' } });
  assert.match(JSON.parse(inLoop.stdout).reason, /feat: x/);
  write2(join(dir, '.loop/running'), '999999999\n');
  assert.match(stop().reason, /feat: x/);
  write2(join(dir, '.loop/running'), 'x\n');
  assert.match(stop().reason, /feat: x/);
  rm2(join(dir, '.loop'), { recursive: true, force: true });
  // 引継ぎを書き直せば通る
  at('docs/handoff.md', now + 10);
  assert.equal(stop(), null);
  // git のリポジトリでなければ何もしない
  const plain = mkdtemp2(join(tmp2(), 'jsl-plain-'));
  t.after(() => rm2(plain, { recursive: true, force: true }));
  const r = spawnSync('python3', [join(HOOKS, 'handoff-gate.py')], { input: '{}', encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: plain } });
  assert.equal(r.stdout, '');
});

test('設定が handoff-gate を応答を終える所（Stop）に登録している', () => {
  const s = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  assert.ok(s.hooks.Stop.flatMap(e => e.hooks.map(h => h.command)).some(c => c.includes('handoff-gate.py')));
});
// Cpp-HAR-027：引継ぎを書く側は hook が強制する（Cpp-HAR-020）が、読む側は CLAUDE.md の文章頼みだった（JavaVisualizer の HAR-007 を写した）
test('Cpp-HAR-027：セッションの始まりに、引継ぎの「0. 最新」の節だけを見せる', (t) => {
  const dir = mkdtemp2(join(tmp2(), 'jsl-handoff-show-'));
  t.after(() => rm2(dir, { recursive: true, force: true }));
  const show = () => spawnSync('python3', [join(HOOKS, 'handoff-show.py')], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  assert.equal(show().stdout, '');   // 引継ぎがなければ何も出さない
  mkdir2(join(dir, 'docs'));
  write2(join(dir, 'docs/handoff.md'), '# 引継ぎ\n\n前書き\n\n## 0. 最新（x）\n\n### 今の状態\n\n- 作業中 probe\n\n## 1. 古い節\n\n- 出さない\n');
  const r = show();
  assert.equal(r.status, 0);
  assert.match(r.stdout, /## 0\. 最新（x）/);
  assert.match(r.stdout, /作業中 probe/);
  assert.doesNotMatch(r.stdout, /前書き|古い節|出さない/);
  const s = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  assert.ok(s.hooks.SessionStart.flatMap(e => e.hooks.map(h => h.command)).some(c => c.includes('handoff-show.py')));
});

// Cpp-HAR-028：文書だけの push のたびに CI が走り、公開の実行と重なると取り消すこともあった（利用者の指摘）
test('Cpp-HAR-028：CI は、文書だけ（docs/・直下の *.md）の push では走らない。マニュアル・ソース・テスト・CI の設定の push では走る', () => {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci-js-lezer.yml'), 'utf8');
  const push = ci.split(/\n  pull_request:/)[0].split(/\n  push:\n/)[1];
  assert.ok(push, 'on.push が読めない');
  const ignored = [...push.matchAll(/^\s+- '([^']+)'$/gm)].map(m => m[1]);
  assert.deepEqual(ignored.sort(), ['*.md', 'docs/**']);
  // GitHub の paths-ignore の照らし合わせ（* は / をまたがない、** はまたぐ）で、どれを飛ばすか
  const re = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*') + '$');
  const skipped = (files) => files.every(f => ignored.some(g => re(g).test(f)));
  assert.equal(skipped(['docs/handoff.md', 'docs/phase10-report.md']), true);
  assert.equal(skipped(['CLAUDE.md', 'README.ja.md']), true);
  for (const f of ['manual/manual.html', 'src/engine/parse.js', 'src/core/flows.js', 'tests/docs.test.js', '.github/workflows/ci-js-lezer.yml', 'examples/fibonacci.js']) {
    assert.equal(skipped(['docs/handoff.md', f]), false, f);
  }
});

test('CI は、作業ブランチの push で、カバレッジを測りながら全テストを流し、今の JS 版の jest のテストも流す。master の CI・公開には触らない', () => {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci-js-lezer.yml'), 'utf8');
  assert.match(ci, /branches: \[feature\/js-lezer\]/);
  assert.match(ci, /npm run coverage:check/);
  assert.match(ci, /npm run test:jest/);
  // 手元と同じ名前のディレクトリに取り出す（HAR-001）
  assert.match(ci, /path: JSInterpreter-lezer/);
  assert.match(ci, /working-directory: JSInterpreter-lezer/);
  // 履歴とタグも取り出す（配布物の BUILD.core は git の履歴から読む。HAR-006）
  assert.match(ci, /^ +fetch-depth: 0$/m);
  assert.doesNotMatch(ci, /pages: write|deploy-pages/);
});

test('Cpp-HAR-028 の追記：push の実行が、公開の手動の実行を取り消さない（取り消すまとまりを、イベントの種類で分ける）', () => {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci-js-lezer.yml'), 'utf8');
  const group = ci.match(/\nconcurrency:\n\s+group: (.+)\n/)?.[1];
  assert.ok(group, 'concurrency の group が読めない');
  assert.match(group, /github\.event_name/);
});

// ── わざと壊す確認の表（Cpp-HAR-031） ──

import { MUTATIONS, killGroup, mutationKey, readMutationStamp, selectStale, spawnGroup, staleMutationDirs, touches, writeMutationStamp } from '../scripts/mutation-check.mjs';

test('Cpp-HAR-031：わざと壊す確認の、どの壊し方も、壊す場所がファイルにちょうど 1 か所ある（ソースを変えて古くなったら、全体を流す前にここで分かる）', () => {
  const stale = [];
  for (const m of MUTATIONS) {
    if (m.from === null) continue;   // ファイルを新しく作る壊し方
    let text;
    try { text = readFileSync(join(ROOT, m.file), 'utf8'); } catch { stale.push(`${m.name}：${m.file} がない`); continue; }
    const n = text.split(m.from).length - 1;
    if (n !== 1) stale.push(`${m.name}：${m.file} に ${n} か所`);
  }
  assert.deepEqual(stale, []);
});

// ── わざと壊す確認を、変わった通りだけ流す（Cpp-HAR-036、台帳 XR-034） ──

test('Cpp-HAR-036：わざと壊す確認の通りの名前は重ならない（印は名前ごとに鍵を持つ）', () => {
  const names = MUTATIONS.map(m => m.name);
  assert.equal(new Set(names).size, names.length);
});

test('Cpp-HAR-036：前に通ってから「壊し方・壊すファイル・テストのファイル」のどれかが変わった通りだけを選ぶ', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-mutsel-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'a.js'), 'x = 1;\n');
  writeFileSync(join(dir, 'a.test.js'), 'test 1\n');
  writeFileSync(join(dir, 'other.js'), 'y\n');
  const m = { name: 'm', file: 'a.js', from: 'x = 1', to: 'x = 2', test: 'a.test.js' };
  const n = { name: 'n', file: 'other.js', from: 'y', to: 'z', test: 'a.test.js' };
  const keys = { m: mutationKey(m, dir), n: mutationKey(n, dir) };
  const pick = (list, files) => selectStale(list, keys, { root: dir, files }).map(x => x.name);
  assert.deepEqual(pick([m, n]), []);                                         // 何も変わっていない
  writeFileSync(join(dir, 'a.js'), 'x = 1;\n// 変えた\n');
  assert.deepEqual(pick([m, n]), ['m']);                                      // 壊すファイルが変わった
  writeFileSync(join(dir, 'a.js'), 'x = 1;\n');
  writeFileSync(join(dir, 'a.test.js'), 'test 2\n');
  assert.deepEqual(pick([m, n]), ['m', 'n']);                                 // テストのファイルが変わった
  writeFileSync(join(dir, 'a.test.js'), 'test 1\n');
  assert.deepEqual(pick([{ ...m, to: 'x = 3' }, n]), ['m']);                  // 壊し方を変えた
  assert.deepEqual(pick([m, n, { ...m, name: 'new' }]), ['new']);             // 壊し方を足した
  // 変えたファイルに関わる通りだけ（コミットの前の hook）
  assert.ok(touches(m, ['a.test.js']) && touches(m, ['a.js']) && touches(m, ['scripts/mutation-check.mjs']));
  assert.ok(!touches(m, ['other.js', 'b.test.js']));
  writeFileSync(join(dir, 'other.js'), 'y\n// 変えた\n');
  assert.deepEqual(pick([m, n], ['other.js']), ['n']);
  assert.deepEqual(pick([m, n], ['a.js']), []);                               // m は関わるが、鍵は合う。n は関わらない
  assert.deepEqual(pick([m, n], ['a.test.js']), ['n']);                       // テストのファイルを通じて n も関わる
  // 文書は、文書のテストに読ませる材料なので、中身が変わっても流し直さない（引継ぎはセッションごとに変わる）
  const d = { name: 'd', file: 'docs/handoff.md', from: 'a', to: 'b', test: 'a.test.js' };
  mkdirSync(join(dir, 'docs'));
  writeFileSync(join(dir, 'docs/handoff.md'), 'a\n');
  const kd = mutationKey(d, dir);
  writeFileSync(join(dir, 'docs/handoff.md'), 'a\n変えた\n');
  assert.equal(mutationKey(d, dir), kd);
  assert.ok(!touches(d, ['docs/handoff.md']) && touches(d, ['a.test.js']));
});

test('Cpp-HAR-036：印は、通った通りの鍵を足し、見逃した通りと表にない名前を消す。全部を流したときだけ fullAt を書く', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-mutstamp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const prev = process.env.HARNESS_STAMP_DIR;
  process.env.HARNESS_STAMP_DIR = dir;
  t.after(() => { if (prev === undefined) delete process.env.HARNESS_STAMP_DIR; else process.env.HARNESS_STAMP_DIR = prev; });
  const list = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
  assert.deepEqual(readMutationStamp().keys, {});
  writeMutationStamp({ a: '1', b: '2', gone: '9' }, { list });
  assert.deepEqual(readMutationStamp().keys, { a: '1', b: '2' });
  assert.equal(readMutationStamp().fullAt, null);
  writeMutationStamp({ c: '3' }, { list, drop: ['a'] });
  assert.deepEqual(readMutationStamp().keys, { b: '2', c: '3' });
  writeMutationStamp({ a: '1' }, { list, full: true });
  const full = readMutationStamp().fullAt;
  assert.ok(full);
  writeMutationStamp({}, { list });
  assert.equal(readMutationStamp().fullAt, full);                             // 一部だけ流しても、全部の日時は残す
});

test('Cpp-HAR-036：全部の通りを流してから 1 日以上たっていたら、セッションの始まりに知らせる', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-mutnotice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const show = () => spawnSync('python3', [join(HOOKS, 'handoff-show.py')], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, HARNESS_STAMP_DIR: dir } }).stdout;
  assert.equal(show(), '');                                                   // 印がなければ何も出さない
  const stamp = (fullAt) => writeFileSync(join(dir, 'mutation.json'), JSON.stringify({ keys: {}, fullAt }));
  stamp(null);
  assert.match(show(), /全部の通りは、まだ流した記録がない.*--all/);
  stamp(new Date(Date.now() - 2 * 86400_000).toISOString());
  assert.match(show(), /2 日前/);
  stamp(new Date(Date.now() - 3600_000).toISOString());
  assert.equal(show(), '');                                                   // 1 日以内
});

test('HAR-004：わざと壊す確認（mutation）は、起動のときに、作ったプロセスがもういない一時的な作業ツリーを片付ける', () => {
  const list = [
    'worktree /home/x/JSInterpreter-lezer', 'HEAD abc', 'branch refs/heads/feature/js-lezer', '',
    'worktree /tmp/jsl-mutation-111-AbCdEf', 'HEAD abc', 'detached', '',      // 動いている回（残す）
    'worktree /tmp/jsl-mutation-222-GhIjKl', 'HEAD abc', 'detached', '',      // SIGKILL で止まった回（片付ける）
    'worktree /tmp/jsl-mutation-282mGl', 'HEAD abc', 'detached', '',          // 番号のない古い名前（片付ける）
    'worktree /tmp/other-123-x', 'HEAD abc', 'detached', '',                  // ほかの作業ツリー（触らない）
  ].join('\n');
  assert.deepEqual(staleMutationDirs(list, (pid) => pid === 111), ['/tmp/jsl-mutation-222-GhIjKl', '/tmp/jsl-mutation-282mGl']);
});

test('Cpp-HAR-037：わざと壊す確認でテストを止めるときは、node --test の子のプロセスまで止める（親だけ止めると、子が消した作業ツリーに書き込む）', async () => {
  const script = "const { spawn } = require('node:child_process'); const c = spawn('sleep', ['30'], { stdio: 'ignore' }); console.log(c.pid); setInterval(() => {}, 1000);";
  const p = spawnGroup('node', ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] });
  const child = await new Promise((res) => p.stdout.once('data', d => res(Number(String(d).trim()))));
  const closed = new Promise((res) => p.on('close', res));
  killGroup(p);
  await closed;
  const alive = () => { try { process.kill(child, 0); return true; } catch { return false; } };
  for (let i = 0; i < 50 && alive(); i++) await new Promise(r => setTimeout(r, 20));
  const still = alive();
  if (still) process.kill(child, 'SIGKILL');
  assert.equal(still, false, '子のプロセスが残った');
});
