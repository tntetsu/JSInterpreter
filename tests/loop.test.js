/**
 * loop.test.js — ループの起動スクリプト（scripts/loop.mjs）とループの hook（.claude/hooks/loop-guard.py）を確かめる（段階 L。start-plan.md 4 節）
 *
 * 1. hook が効かなければ起動しない（設定が読めない・登録していない・止めた記録がない）
 * 2. 人に返す条件のそれぞれで、本当に止まる（3 回済まない・hook が同じ理由で 2 回・ループが inbox に書いた・汚れたまま・済みの印と確かめた結果が合わない）
 * 3. 上限で止まる（回数・時間）。すべて済みで止まる
 * 4. ループの hook が、ループに許さないことを止め、許すことを通す（人とのセッションでは何もしない）
 *
 * 本物の claude の代わりに、場面（FAKE_SCENARIOS）どおりに動く偽物を、一時的なリポジトリで動かす。お金はかからない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseProgress, setAttempts, onlyCheckboxChanged, openInbox, parseStream, requiredStamps, denialKey, parseArgs } from '../scripts/loop.mjs';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const LOOP = join(ROOT, 'scripts/loop.mjs');
const GUARD = join(ROOT, '.claude/hooks/loop-guard.py');

const PROGRESS = (lines) => `# 進捗\n\n${lines.join('\n')}\n`;
const item = (id, done = false, n = 0) => `- [${done ? 'x' : ' '}] ${id} 題 ${id} — 済みの条件（試した回数: ${n}）`;

// 偽の claude：呼ばれた順に、FAKE_SCENARIOS（, 区切り）の場面を 1 つずつ演じる。stream-json を標準出力に書く
const FAKE = String.raw`
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const root = process.cwd();
const counter = path.join(root, '.loop', 'fake-count');
const n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
fs.writeFileSync(counter, String(n + 1));
const scene = (process.env.FAKE_SCENARIOS || '').split(',')[n] || 'nothing';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const deny = (reason) => out({ type: 'system', subtype: 'hook_response', output: JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: reason } }) });
const git = (...a) => execFileSync('git', a, { cwd: root });
const id = process.env.JSL_LOOP_ITEM;
const prog = path.join(root, 'docs/progress.md');
const check = () => fs.writeFileSync(prog, fs.readFileSync(prog, 'utf8').replace('- [ ] ' + id + ' ', '- [x] ' + id + ' '));
if (process.env.JSL_LOOP !== '1') throw new Error('JSL_LOOP が付いていない');
switch (scene) {
  case 'probe-ok': deny('ループの間は、確かめ用の印（JSL_LOOP_PROBE）を止めています'); break;
  case 'probe-none': break;
  case 'done': check(); fs.writeFileSync(path.join(root, 'notes.txt'), id); git('add', 'docs/progress.md', 'notes.txt'); git('commit', '-q', '-m', 'done ' + id); break;
  case 'done-src': check(); fs.mkdirSync(path.join(root, 'src'), { recursive: true }); fs.writeFileSync(path.join(root, 'src/a.js'), id); git('add', 'docs/progress.md', 'src/a.js'); git('commit', '-q', '-m', 'src ' + id); break;
  case 'done-other-line': check(); fs.writeFileSync(prog, fs.readFileSync(prog, 'utf8') + '- [ ] P9-999 足した項目 — x（試した回数: 0）\n'); git('add', 'docs/progress.md'); git('commit', '-q', '-m', 'x'); break;
  case 'dirty': fs.writeFileSync(path.join(root, 'half.txt'), 'x'); break;
  case 'inbox': fs.appendFileSync(path.join(root, 'docs/loops/inbox.md'), '\n## 2026-12-02 項目 ' + id + '（状態: まだ）\n\n- 理由：ADR が要る\n'); break;
  case 'deny': deny('ループの間は、git push を止めています'); break;
  case 'deny2': deny('ループの間は、git push を止めています'); deny('ループの間は、git push を止めています'); break;
  case 'nothing': break;
  case 'watch': {   // 回の途中で、実行中の印と、ここまでのログが見えるか（Go-HAR-008）
    const seen = { mark: fs.existsSync(path.join(root, '.loop/running')) && fs.readFileSync(path.join(root, '.loop/running'), 'utf8').trim() };
    fs.writeSync(1, JSON.stringify({ type: 'system', subtype: 'midway' }) + '\n');
    const log = path.join(root, '.loop', process.env.JSL_LOOP_ITEM ? '0001.jsonl' : 'probe.jsonl');
    for (let i = 0; i < 100 && !(fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('midway')); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    seen.log = fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('midway');
    fs.writeFileSync(path.join(root, '.loop/seen.json'), JSON.stringify(seen));
    break;
  }
  case 'api-error':   // claude の版が古いと、モデルを使えずにこう終わる（Go-HAR-006）
    out({ type: 'result', subtype: 'success', is_error: true, api_error_status: 400, result: 'API Error: 400 Claude Code 2.1.142 does not support this model', total_cost_usd: 0 });
    process.exit(0);
}
out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 5, total_cost_usd: 0.01 });
`;

/** 一時的なリポジトリ（進捗・inbox・指示・設定・偽の印の確かめ）を作る */
function fixture(t, { progress, settings, stampsBad = false, mutationBad = false, inbox = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jsl-loop-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'docs/loops'), { recursive: true });
  mkdirSync(join(dir, '.claude'), { recursive: true });
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'docs/progress.md'), progress ?? PROGRESS([item('P2-001'), item('P2-002')]));
  // 本物の inbox.md の書き方の部分（例つき）から始める。実際の項目は入れない（「まだ」の項目があると、どのテストも起動しなくなった。HAR-009）
  writeFileSync(join(dir, 'docs/loops/inbox.md'), readFileSync(join(ROOT, 'docs/loops/inbox.md'), 'utf8').split(/^## \d{4}-\d\d-\d\d /m)[0] + inbox);
  writeFileSync(join(dir, 'docs/loops/prompt.md'), '項目：{{ITEM}}\n');
  writeFileSync(join(dir, '.claude/settings.json'), settings ?? JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: 'python3 .claude/hooks/loop-guard.py' }] }] } }));
  writeFileSync(join(dir, 'scripts/harness-stamp.mjs'), `process.exit(${stampsBad ? 1 : 0});\n`);
  // わざと壊す確認（mutation）の印は通りごと（--status。Cpp-HAR-036）
  writeFileSync(join(dir, 'scripts/mutation-check.mjs'), `process.exit(${mutationBad ? 1 : 0});\n`);
  writeFileSync(join(dir, 'fake-claude.cjs'), FAKE);
  writeFileSync(join(dir, '.gitignore'), '.loop/\nfake-claude.sh\n');
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'feature/js-lezer');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '.');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'init');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  return dir;
}

/** ループを動かす（偽の claude で） */
function loop(dir, scenes, args = []) {
  const fakeBin = join(dir, 'fake-claude.sh');
  writeFileSync(fakeBin, `#!/bin/sh\nexec node ${join(dir, 'fake-claude.cjs')} "$@"\n`, { mode: 0o755 });
  const r = spawnSync('node', [LOOP, ...args], {
    encoding: 'utf8',
    env: { ...process.env, JSL_LOOP_ROOT: dir, JSL_LOOP_CLAUDE: fakeBin, FAKE_SCENARIOS: scenes.join(',') },
  });
  const progress = readFileSync(join(dir, 'docs/progress.md'), 'utf8');
  const inbox = readFileSync(join(dir, 'docs/loops/inbox.md'), 'utf8');
  const runs = existsSync(join(dir, 'docs/loops/runs')) ? readdirSync(join(dir, 'docs/loops/runs')).sort() : [];
  const tree = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
  return { ...r, progress, inbox, runs, tree, items: parseProgress(progress) };
}

// ── 読み書きの部品 ──

test('進捗ファイルの読み書き：項目・済み・試した回数、チェックボックスだけが変わったか', () => {
  const t = PROGRESS([item('P2-001'), item('P2-002', true, 1), '- [ ] 形の違う行']);
  assert.deepEqual(parseProgress(t).map(i => [i.id, i.done, i.attempts]), [['P2-001', false, 0], ['P2-002', true, 1]]);
  assert.equal(parseProgress(setAttempts(t, 'P2-001', 2))[0].attempts, 2);
  const checked = t.replace('- [ ] P2-001', '- [x] P2-001');
  assert.equal(onlyCheckboxChanged(t, checked, 'P2-001'), true);
  assert.equal(onlyCheckboxChanged(t, checked, 'P2-002'), false);          // ほかの項目の印
  assert.equal(onlyCheckboxChanged(t, t + 'x\n', 'P2-001'), false);       // 行を足した
  assert.equal(onlyCheckboxChanged(t, setAttempts(t, 'P2-001', 1), 'P2-001'), false);   // 試した回数はスクリプトだけが変える
  assert.equal(openInbox('## a（状態: まだ）\n## b（状態: 済み）\n## c（状態: まだ）'), 2);
  assert.equal(openInbox('書き方：\n\n```\n## YYYY-MM-DD 項目 P2-NNN（状態: まだ）\n```\n'), 0);   // 例は数えない（本物の inbox.md で起動しなかった）
  assert.deepEqual(requiredStamps(['tests/a.test.js']), ['coverage']);
  assert.deepEqual(requiredStamps(['src/engine/parse.js']), ['coverage']);
  assert.deepEqual(requiredStamps(['scripts/build.mjs']), []);
  assert.deepEqual(requiredStamps(['docs/a.md']), []);
  // わざと壊す確認（mutation）は通りごとの印なので、ここでは求めない（変えたファイルに関わる通りを --status で確かめる。Cpp-HAR-036）
  assert.deepEqual(requiredStamps(['scripts/loop.mjs']), []);
  assert.equal(denialKey('a  b\nc'), 'a b c');
});

test('stream-json から、費用・終わり方・hook が止めた理由を読む（JSON でない行・止めなかった hook は数えない）', () => {
  const s = parseStream([
    'not json',
    JSON.stringify({ type: 'system', subtype: 'hook_response', output: '' }),
    JSON.stringify({ type: 'system', subtype: 'hook_response', output: JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'X' } }) }),
    JSON.stringify({ type: 'system', subtype: 'hook_response', output: JSON.stringify({ hookSpecificOutput: { permissionDecision: 'ask', permissionDecisionReason: 'Y' } }) }),
    JSON.stringify({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, duration_ms: 9, total_cost_usd: 5.1 }),
  ].join('\n'));
  assert.deepEqual(s, { cost: 5.1, durationMs: 9, subtype: 'error_max_budget_usd', isError: true, apiError: null, denials: ['X'] });
  // バックグラウンドの確認の知らせで続けた回：result が 2 回。費用は通算（最後の値）、時間は足す（Go-HAR-008）
  const two = parseStream([
    JSON.stringify({ type: 'result', subtype: 'success', duration_ms: 1000, total_cost_usd: 0.9 }),
    JSON.stringify({ type: 'result', subtype: 'success', duration_ms: 14, total_cost_usd: 1.1 }),
  ].join('\n'));
  assert.deepEqual([two.cost, two.durationMs], [1.1, 1014]);
  const e = parseStream(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, api_error_status: 400, result: 'API Error:\n 400 old' }));
  assert.equal(e.apiError, '400 API Error: 400 old');
});

test('知らない引数・値のない引数では起動しない（--help で本当に起動しかけた。Go-HAR-006）', (t) => {
  assert.deepEqual(parseArgs(['--items', '3', '--dry-run']), { items: 3, budget: 5, hours: 2, model: 'claude-opus-5-5', dryRun: true });
  assert.equal(parseArgs(['--help']).unknown, '--help');
  assert.match(parseArgs(['--items']).unknown, /値がない/);
  const dir = fixture(t);
  const r = loop(dir, ['probe-ok', 'done'], ['--help']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /知らない引数 --help/);
  assert.equal(existsSync(join(dir, '.loop/fake-count')), false);   // claude を 1 回も呼んでいない
});

test('回の途中で、実行中の印（.loop/running）とここまでのログが見える。終われば印は消える（Go-HAR-008）', (t) => {
  const dir = fixture(t);
  const r = loop(dir, ['probe-ok', 'watch'], ['--items', '1']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const seen = JSON.parse(readFileSync(join(dir, '.loop/seen.json'), 'utf8'));
  assert.match(String(seen.mark), /^\d+$/);
  assert.equal(seen.log, true);
  assert.equal(existsSync(join(dir, '.loop/running')), false);
});

test('API が断ったら：確かめの回は「hook が効いていない」でなくそう言う。項目の回は試した回数を上げずに人に返す（Go-HAR-006）', (t) => {
  let r = loop(fixture(t), ['api-error']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /API が断った（400 .*does not support this model/);
  assert.doesNotMatch(r.stdout, /hook が効いていない/);
  r = loop(fixture(t), ['probe-ok', 'api-error', 'done']);
  assert.equal(r.status, 2);
  assert.equal(r.items[0].attempts, 0);
  assert.equal(r.items[0].done, false);
  assert.match(r.inbox, /項目 P2-001（状態: まだ）[\s\S]*API が断った/);
  assert.equal(r.runs.length, 1);
  assert.equal(r.tree, '');
});

// ── 起動の前の確かめ（start-plan.md 4 節の 1） ──

test('hook が効かなければ起動しない：止めた記録がない・設定が JSON でない・loop-guard を登録していない', (t) => {
  let r = loop(fixture(t), ['probe-none']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /hook が効いていない/);
  r = loop(fixture(t, { settings: '{ "hooks": ' }), ['probe-ok']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /JSON として読めない/);
  r = loop(fixture(t, { settings: '{"hooks":{}}' }), ['probe-ok']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /loop-guard\.py を登録していない/);
});

test('作業ツリーが汚れている・inbox に人がまだ見ていない項目があるときは起動しない', (t) => {
  const dir = fixture(t);
  writeFileSync(join(dir, 'x.txt'), 'x');
  let r = loop(dir, ['probe-ok']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /コミットしていない変更/);
  r = loop(fixture(t, { inbox: '\n## 2026-12-01 項目 P2-001（状態: まだ）\n' }), ['probe-ok']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /inbox/);
});

// ── 済んだ回・止まる条件（L2）・上限（L4） ──

test('済んだ回：記録を書いてコミットし、次の項目へ。すべて済み・印がそろえば完了で止まる', (t) => {
  const r = loop(fixture(t), ['probe-ok', 'done', 'done']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /完了（すべて済み・印がそろう）/);
  assert.deepEqual(r.items.map(i => i.done), [true, true]);
  assert.deepEqual(r.runs, ['0001.md', '0002.md']);
  assert.equal(r.status, 0);
});

test('すべて済みでも、確認の印がそろわなければ人に返す', (t) => {
  const r = loop(fixture(t, { progress: PROGRESS([item('P2-001', true)]), stampsBad: true }), ['probe-ok']);
  assert.equal(r.status, 2);
  assert.match(r.inbox, /確認の印.*そろわない/);
});

test('回数の上限（--items）と時間の上限（--hours）で止まる', (t) => {
  let r = loop(fixture(t), ['probe-ok', 'done', 'done'], ['--items', '1']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /回数の上限（1 回）/);
  assert.deepEqual(r.items.map(i => i.done), [true, false]);
  r = loop(fixture(t), ['probe-ok', 'done'], ['--hours', '0']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /時間の上限/);
  assert.deepEqual(r.runs, []);
});

test('人に返す：同じ項目が 3 回続けて済まない（試した回数をスクリプトが上げる）', (t) => {
  const r = loop(fixture(t), ['probe-ok', 'nothing', 'nothing', 'nothing', 'done']);
  assert.equal(r.status, 2);
  assert.equal(r.items[0].attempts, 3);
  assert.equal(r.items[0].done, false);
  assert.match(r.inbox, /項目 P2-001（状態: まだ）[\s\S]*3 回続けて済まなかった/);
  assert.equal(r.runs.length, 3);
  assert.equal(r.status, 2);
});

test('人に返す：hook が同じ理由で 2 回止めた（1 回の中でも、回をまたいでも）', (t) => {
  let r = loop(fixture(t), ['probe-ok', 'deny2', 'done']);
  assert.equal(r.status, 2);
  assert.match(r.inbox, /同じ理由で 2 回止めた/);
  r = loop(fixture(t), ['probe-ok', 'deny', 'deny', 'done']);
  assert.equal(r.status, 2);
  assert.equal(r.runs.length, 2);
  assert.match(r.inbox, /同じ理由で 2 回止めた/);
});

test('人に返す：ループが inbox に書いた・作業ツリーが汚れたまま終わった（ほかのファイルを記録のコミットに入れない）', (t) => {
  let r = loop(fixture(t), ['probe-ok', 'inbox', 'done']);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /ループが inbox に書いた/);
  assert.equal(r.status, 2);
  const dir = fixture(t);
  r = loop(dir, ['probe-ok', 'dirty', 'done']);
  assert.equal(r.status, 2);
  assert.match(r.inbox, /コミットしていない変更が残った/);
  assert.match(r.stdout, /汚れたまま/);
  assert.match(execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }), /half\.txt/);   // 記録のコミットに入れていない
});

test('人に返す：済みの印を付けたのに、確認の印が古い・進捗ファイルのほかの行を変えた', (t) => {
  let r = loop(fixture(t, { stampsBad: true }), ['probe-ok', 'done-src']);
  assert.equal(r.status, 2);
  assert.match(r.inbox, /coverage 古い/);
  // 変えたファイルに関わる、わざと壊す確認（mutation）の通りを流していない（Cpp-HAR-036）
  r = loop(fixture(t, { mutationBad: true }), ['probe-ok', 'done']);
  assert.equal(r.status, 2);
  assert.match(r.inbox, /mutation 古い/);
  r = loop(fixture(t), ['probe-ok', 'done-other-line']);
  assert.equal(r.status, 2);
  assert.match(r.inbox, /進捗のほかの行：変わった/);
});

// ── ループの hook（docs/loops/README.md の 7 節） ──

function guard(tool_name, tool_input, env = { JSL_LOOP: '1' }) {
  const r = spawnSync('python3', [GUARD], { input: JSON.stringify({ tool_name, tool_input, cwd: ROOT }), encoding: 'utf8', env: { ...process.env, JSL_LOOP: '', ...env } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : null;
}
const sh = (command, env) => guard('Bash', { command }, env);

test('ループの hook：push・タグ・gh・入れ子の claude・確かめ用の印を止める。人とのセッション（JSL_LOOP なし）では何もしない', () => {
  for (const c of ['git push', 'git -C . push origin main', 'git tag v1', 'git tag -a v1 -m x', 'git remote add x y', 'git config user.name x',
    'gh pr create', 'npm test && gh workflow run ci', 'claude -p hi', 'echo JSL_LOOP_PROBE']) {
    assert.equal(sh(c), 'deny', c);
    assert.equal(sh(c, {}), null, `人とのセッションでは止めない：${c}`);
  }
  for (const c of ['git tag', 'git tag -l "v*"', 'git status', 'git log --oneline -3', 'git add src/a.js && git commit -m x', 'npm test',
    'node main.js', 'node scripts/compare-three.mjs', 'npm run compare', 'echo x > /tmp/claude-1/a.txt']) {
    assert.equal(sh(c), null, c);
  }
});

test('ループの hook：リポジトリの外とハーネス・ループの仕組みへの書き込みを止め、リポジトリの中の作業は通す', () => {
  const P = resolve(ROOT, '..');
  for (const f of [join(P, 'JSVisualizer-multilang/src/app.js'), join(P, 'agentic-coding-notes/cross-repo/XR-099-x.md'), join(ROOT, '.claude/settings.json'),
    join(ROOT, '.claude/hooks/loop-guard.py'), join(ROOT, '.github/workflows/ci.yml'), join(ROOT, '.harness/coverage.json'), join(ROOT, 'scripts/loop.mjs'),
    join(ROOT, 'docs/loops/prompt.md'), join(ROOT, 'docs/loops/README.md'), join(ROOT, 'tests/harness.test.js'), join(ROOT, 'tests/loop.test.js'),
    join(ROOT, 'src/core/recorder.js'), join(ROOT, 'src/interpreter/interpreter.js'), join(ROOT, 'src/parser/parser.js'), join(ROOT, 'src/lexer/lexer.js'),
    join(ROOT, 'src/errors.js'), join(ROOT, 'src/index.js'), join(ROOT, 'web/app.js'), join(P, 'JSInterpreter/src/engine/x.js'),
    join(ROOT, 'scripts/mutation-check.mjs'), join(ROOT, 'scripts/coverage-check.mjs'), join(ROOT, 'scripts/harness-stamp.mjs'), '/home/x/a.txt']) {
    assert.equal(guard('Write', { file_path: f }), 'deny', f);
  }
  for (const f of [join(ROOT, 'src/engine/parse.js'), join(ROOT, 'src/engine/eval.js'), join(ROOT, 'tests/cases/40_x.js'), join(ROOT, 'tests/engine-parse.test.js'), join(ROOT, 'docs/progress.md'), join(ROOT, 'docs/loops/inbox.md'),
    join(ROOT, 'docs/handoff.md'), join(ROOT, 'tests/coverage-allowlist.json'), '/tmp/claude-1/x.js']) {
    assert.equal(guard('Edit', { file_path: f }), null, f);
  }
  for (const c of ['echo x > ../agentic-coding-notes/cross-repo/XR-099.md', 'cp a.txt ../CppVisualizer/', 'git -C ../JSVisualizer-multilang commit -m x',
    'sed -i s/a/b/ .claude/hooks/loop-guard.py', 'echo {} > .harness/coverage.json', 'cd .. && rm -rf CppVisualizer/x', 'tee .github/workflows/ci.yml < /dev/null',
    'sed -i s/a/b/ src/core/recorder.js', 'echo x > src/interpreter/x.js', 'cp a.js ../JSInterpreter/src/']) {
    assert.equal(sh(c), 'deny', c);
  }
  for (const c of ['echo x > notes.txt', 'cp a.js tests/cases/', 'sed -i s/a/b/ src/engine/parse.js', 'cat ../CppVisualizer/README.md', 'git -C ../CppVisualizer log -3']) {
    assert.equal(sh(c), null, c);
  }
});

test('ループの hook：リポジトリの外のスクリプトを動かすのを止める（cd でたどる）。中と一時の場所のスクリプトは通す（LOOP-002）', () => {
  // 0056 の回が実際に流した形（台帳の index.mjs は --help を知らず、一覧を作り直した）
  for (const c of ['cd /home/tanaka/projects/agentic-coding-notes/cross-repo && node index.mjs --help 2>&1 | head -3',
    // 外は絶対パスで書く（わざと壊す確認は /tmp/claude-* の下の作業ツリーで流すので、../ の先が一時の場所になる）
    'node /home/x/agentic-coding-notes/cross-repo/index.mjs --check', 'python3 /home/x/PyVisualizer/scripts/x.py', '/home/x/CppVisualizer/scripts/a.sh',
    'cd /home/x && bash CppVisualizer/x.sh', 'npm test; node --no-warnings /home/x/JSVisualizer-multilang/scripts/check-siblings.mjs']) {
    assert.equal(sh(c), 'deny', c);
    assert.equal(sh(c, {}), null, `人とのセッションでは止めない：${c}`);
  }
  for (const c of ['node main.js', 'node --test tests/docs.test.js', 'node -e 1', 'python3 -c "print(1)"', 'node /tmp/claude-1/x.mjs',
    'cd src && node ../scripts/compare-three.mjs', 'node --experimental-vm-modules node_modules/.bin/jest', './node_modules/.bin/esbuild x', 'cat ../CppVisualizer/x.sh']) {
    assert.equal(sh(c), null, c);
  }
});

test('ループの hook：heredoc でファイルに書くデータの中の行を、コマンドと読まない。シェルに渡す heredoc の中身は読む（LOOP-003）', () => {
  // 0064 の回が実際に流した形（テストのコメント「// ──」を、外のスクリプト // を動かすと読んで止めた）
  const real = "cat >> tests/docs.test.js <<'EOF'\n\n// ── README の「扱えない構文」\n/** 見出し */\nconst a = 1;\nEOF\nnode --test --test-name-pattern=\"README\" tests/docs.test.js";
  for (const c of [real, "cat > /tmp/claude-1/x.mjs <<EOF\n/home/x/CppVisualizer/scripts/a.sh\nnode /home/x/agentic-coding-notes/cross-repo/index.mjs\nEOF",
    "python3 - <<'PY'\nprint(1)\nPY"]) {
    assert.equal(sh(c), null, c);
  }
  // シェルに渡す heredoc の中身はコマンド。heredoc の後のコマンド・書く先は今までどおり読む
  for (const c of ["bash <<'EOF'\nnode /home/x/agentic-coding-notes/cross-repo/index.mjs\nEOF", "cd /tmp && sh <<EOF\n/home/x/CppVisualizer/scripts/a.sh\nEOF",
    "cat > /tmp/claude-1/x <<'EOF'\nx\nEOF\nnode /home/x/agentic-coding-notes/cross-repo/index.mjs", "cat > ../agentic-coding-notes/cross-repo/XR-099.md <<'EOF'\nx\nEOF"]) {
    assert.equal(sh(c), 'deny', c);
  }
});

test('ループの hook：確認を run_in_background で流すのを止め、前景なら通す。人とのセッションでは止めない（GoVisualizer の LOOP-001）', () => {
  const bg = (command, env) => guard('Bash', { command, run_in_background: true }, env);
  // 0078 の回が実際に流した形
  const real = 'D=/tmp/claude-1000/s/1/scratchpad; npm run coverage:check > $D/cov.log 2>&1 & npm run compare > $D/cmp.log 2>&1 & npm run mutation:check > $D/mut.log 2>&1 & wait';
  for (const c of [real, 'npm test > /tmp/claude-1/t.log 2>&1', 'npm run mutation:check', 'npm run compare', 'node scripts/compare-three.mjs', 'npm run test:jest', 'node scripts/coverage-check.mjs']) {
    assert.equal(bg(c), 'deny', c);
    assert.equal(sh(c), null, `前景なら通す：${c}`);
    assert.equal(bg(c, {}), null, `人とのセッションでは止めない：${c}`);
  }
  for (const c of ['npm run build:web', 'node main.js', 'node --test tests/docs.test.js', 'npm run doctor']) {
    assert.equal(bg(c), null, c);
  }
});

test('ループの hook：引用符の中の > ・ | ・ ; を、リダイレクト・区切りと読まない（Go-HAR-010）', () => {
  // GoVisualizer の 0015 の回で実際に止めた形（node -e の中のアロー関数と正規表現を、/^(maybe への書き込みと読んだ）
  for (const c of [
    `node -e "\nimport('./tests/tools/dlv-states.js').then(async m=>{const r=await m.dlvChanges(require('fs').readFileSync('a.go','utf8'));console.log(r.changes.filter(c=>/^(maybe|run|runN):/.test(c)).join(' '))})"; npm test > /tmp/claude-1/test.log 2>&1`,
    `grep -n 'a > /etc/x' notes.md`,
    `echo "x; gh pr create; y"`,
    `echo 'a | claude -p hi | b'`,
  ]) assert.equal(sh(c), null, c);
  // 引用符で囲んだ書き込み先・引用符の外の区切りは、これまでどおり止める
  for (const c of [`echo x > "../CppVisualizer/a b.txt"`, `echo "a;b" ; gh pr create`, `node -e "1" > ../CppVisualizer/x`]) {
    assert.equal(sh(c), 'deny', c);
  }
});

test('ループの hook を、設定（.claude/settings.json）が Edit・Write・Bash の前に登録している', () => {
  const s = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  const entry = s.hooks.PreToolUse.find(e => JSON.stringify(e).includes('loop-guard.py'));
  assert.ok(entry, 'loop-guard.py が登録されていない');
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'Bash']) assert.match(entry.matcher, new RegExp(`\\b${tool}\\b`));
});

test('印が確かめる対象は、印のスクリプト・コミットの hook・ループの起動スクリプトで同じ（どこかだけを直すと、確かめずに済みとみなす）', async () => {
  const { TARGETS } = await import('../scripts/harness-stamp.mjs');
  const norm = (ps) => ps.map(p => p.replace(/\/$/, '')).sort();
  for (const name of ['coverage']) {
    const files = TARGETS[name].paths.map(p => (p.includes('.') && !p.startsWith('.') ? p : `${p}/x`));
    assert.ok(requiredStamps(files).includes(name), `${name}：${TARGETS[name].paths.join('・')}`);
    assert.deepEqual(norm(TARGETS[name].paths).length, TARGETS[name].paths.length);
  }
  // わざと壊す確認（mutation）は、どこも 1 つのハッシュの印を使わず、通りごとの印（mutation-check.mjs --status）だけを見る（Cpp-HAR-036）
  const gate = readFileSync(join(ROOT, '.claude/hooks/commit-gate.py'), 'utf8');
  assert.equal(TARGETS.mutation, undefined);
  assert.doesNotMatch(gate, /^MUTATION_PATHS/m);
  assert.match(gate, /"mutation-check\.mjs"\), "--status"/);
  assert.match(readFileSync(LOOP, 'utf8'), /mutation-check\.mjs'\), '--status'/);
});
