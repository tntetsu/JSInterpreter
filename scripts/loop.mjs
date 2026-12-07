/**
 * loop.mjs — ループの起動スクリプト（段階 L。docs/loops/README.md が仕様。GoVisualizer の scripts/loop.mjs を写した）
 *
 *   node scripts/loop.mjs [--items 10] [--budget-usd 5] [--hours 2] [--model claude-opus-5-5] [--dry-run]
 *
 * 田中さんが 1 回起動し、進捗ファイル（docs/progress.md）のまだの項目を 1 つずつ、新しいセッション（claude -p）に渡す。
 * 止まる条件・人に返す条件は、このスクリプトが git・進捗ファイル・確認の印・stream-json の記録から機械で判定する（Claude の自己申告に頼らない）。
 * 各回の記録（docs/loops/runs/NNNN.md）を書いてコミットし、生のログを .loop/NNNN.jsonl に残す。
 *
 * 終了コード：0 完了・上限、1 起動の前の確かめで止まった、2 人に返した（docs/loops/inbox.md）
 * テスト用（tests/loop.test.js）：JSL_LOOP_ROOT（対象のリポジトリ）・JSL_LOOP_CLAUDE（claude の代わりのコマンド）
 */
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const MAX_ATTEMPTS = 3;
export const PROBE = 'JSL_LOOP_PROBE';
/** ループが動く作業ブランチ（GoVisualizer は main） */
export const BRANCH = 'feature/js-lezer';
// その印が確かめる対象（scripts/harness-stamp.mjs の TARGETS のうち、このリポジトリの分）。
// 画面の回帰テスト（test-dom）は、画面に載せる Phase 5 で作るまでない。
// わざと壊す確認（mutation）の印は通りごとなので、ここには書かず、変えたファイルに関わる通りを mutation-check.mjs --status で確かめる（Cpp-HAR-036）
const STAMP_PATHS = {
  coverage: ['src/', 'tests/', 'samples/', 'scripts/coverage-check.mjs', 'package.json'],
};

// ── 読み書き（テストから使う） ──────────────────────────────────────────────

const ITEM_RE = /^- \[( |x)\] (P\d+-\d+) (.*?)（試した回数: (\d+)）\s*$/;

/** 進捗ファイルの項目：{ id, done, attempts, line, index } */
export function parseProgress(text) {
  return text.split('\n').map((line, index) => {
    const m = line.match(ITEM_RE);
    return m && { id: m[2], done: m[1] === 'x', attempts: Number(m[4]), title: m[3], line, index };
  }).filter(Boolean);
}

/** 項目の試した回数を変えた進捗ファイル */
export function setAttempts(text, id, n) {
  return text.split('\n').map(l => {
    const m = l.match(ITEM_RE);
    return m && m[2] === id ? l.replace(/（試した回数: \d+）/, `（試した回数: ${n}）`) : l;
  }).join('\n');
}

/** 前と後の進捗ファイルで、変わったのがその項目のチェックボックスだけか（変わっていなくてもよい） */
export function onlyCheckboxChanged(before, after, id) {
  const a = before.split('\n'), b = after.split('\n');
  if (a.length !== b.length) return false;
  return a.every((l, i) => {
    if (l === b[i]) return true;
    const m = l.match(ITEM_RE);
    return !!m && m[2] === id && m[1] === ' ' && b[i] === l.replace('- [ ] ', '- [x] ');
  });
}

/** inbox の、人がまだ見ていない項目の数（コードブロックの中の書き方の例は数えない） */
export const openInbox = (text) => (text.replace(/^```[\s\S]*?^```/gm, '').match(/^## .*（状態: まだ）/gm) ?? []).length;

/** stream-json の記録から：費用・時間・終わり方・hook が止めた理由の列 */
export function parseStream(text) {
  const out = { cost: null, durationMs: null, subtype: null, isError: null, apiError: null, denials: [] };
  for (const line of text.split('\n')) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === 'system' && ev.subtype === 'hook_response' && ev.output) {
      try {
        const o = JSON.parse(ev.output).hookSpecificOutput;
        if (o?.permissionDecision === 'deny') out.denials.push(String(o.permissionDecisionReason ?? ''));
      } catch { /* JSON でない出力の hook は数えない */ }
    }
    if (ev.type === 'result') {
      // バックグラウンドの確認の知らせで続きが始まると、result が 2 回以上出る。費用は通算、時間は区切りごと（0003 で 14 秒と記録した。HAR-008）
      out.cost = ev.total_cost_usd ?? out.cost;
      if (ev.duration_ms != null) out.durationMs = (out.durationMs ?? 0) + ev.duration_ms;
      out.subtype = ev.subtype ?? null;
      out.isError = ev.is_error ?? null;
      // API が断った（claude の版が古い・認証・混雑など）。作業の中身ではなく環境の問題（HAR-006）
      if (ev.is_error && ev.api_error_status) out.apiError = `${ev.api_error_status} ${String(ev.result ?? '').replace(/\s+/g, ' ').slice(0, 200)}`;
    }
  }
  return out;
}

/** 止めた理由の鍵（先頭の 80 文字。同じ理由かを比べる） */
export const denialKey = (reason) => reason.replace(/\s+/g, ' ').slice(0, 80);

/** 変えたファイルから、そろっているべき印 */
export function requiredStamps(files) {
  return Object.entries(STAMP_PATHS).filter(([, ps]) => files.some(f => ps.some(p => p.endsWith('/') ? f.startsWith(p) : f === p))).map(([n]) => n);
}

// ── 本体 ───────────────────────────────────────────────────────────────────

const ROOT = resolve(process.env.JSL_LOOP_ROOT ?? new URL('..', import.meta.url).pathname);
const CLAUDE = process.env.JSL_LOOP_CLAUDE ?? 'claude';
const P = {
  progress: join(ROOT, 'docs/progress.md'),
  inbox: join(ROOT, 'docs/loops/inbox.md'),
  prompt: join(ROOT, 'docs/loops/prompt.md'),
  runs: join(ROOT, 'docs/loops/runs'),
  logs: join(ROOT, '.loop'),
  settings: join(ROOT, '.claude/settings.json'),
};
const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

function stampOk(name) {
  try {
    execFileSync('node', [join(ROOT, 'scripts/harness-stamp.mjs'), 'check', name], { cwd: ROOT, stdio: 'ignore' });
    return true;
  } catch { return false; }
}

/** 変えたファイルに関わる、わざと壊す確認（mutation）の通りを、すべて流してあるか（Cpp-HAR-036） */
function mutationOk(files) {
  try {
    execFileSync('node', [join(ROOT, 'scripts/mutation-check.mjs'), '--status', ...files], { cwd: ROOT, stdio: 'ignore' });
    return true;
  } catch { return false; }
}

/** claude -p を 1 回呼ぶ。stream-json をファイルに書き、読み取った結果を返す */
function runClaude(prompt, { budget, model, timeoutMs, log, env = {} }) {
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--include-hook-events',
    '--max-budget-usd', String(budget), '--model', model, '--permission-mode', 'acceptEdits',
    '--allowedTools', 'Bash Edit Write Read Glob Grep', '--no-session-persistence'];
  return new Promise((res) => {
    const p = spawn(CLAUDE, args, { cwd: ROOT, env: { ...process.env, JSL_LOOP: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false;
    // 受け取るたびに書き足す。回の途中でも tail -f .loop/NNNN.jsonl で様子が見える（HAR-008）
    if (log) writeFileSync(log, '');
    p.stdout.on('data', d => { out += d; if (log) appendFileSync(log, d); });
    p.stderr.on('data', d => { err += d; });
    const timer = setTimeout(() => { timedOut = true; p.kill('SIGTERM'); }, Math.max(1000, timeoutMs));
    p.on('close', (code) => {
      clearTimeout(timer);
      res({ code, timedOut, stderr: err, ...parseStream(out) });
    });
  });
}

const VALUE_FLAGS = ['--items', '--budget-usd', '--hours', '--model'];

/** 引数。知らない引数があれば、その引数（起動しない。--help で本当に起動しかけた。HAR-006） */
export function parseArgs(a) {
  for (let i = 0; i < a.length; i++) {
    if (VALUE_FLAGS.includes(a[i])) { if (a[++i] === undefined) return { unknown: `${a[i - 1]}（値がない）` }; }
    else if (a[i] !== '--dry-run') return { unknown: a[i] };
  }
  const opt = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
  return {
    items: Number(opt('--items', 10)), budget: Number(opt('--budget-usd', 5)), hours: Number(opt('--hours', 2)),
    model: opt('--model', 'claude-opus-5-5'), dryRun: a.includes('--dry-run'),
  };
}

/** 起動の前の確かめ。止めるなら理由の文字列 */
async function preflight(o) {
  if (git('status', '--porcelain')) return '作業ツリーにコミットしていない変更がある（ループはきれいな作業ツリーから始める）';
  if (git('rev-parse', '--abbrev-ref', 'HEAD') !== BRANCH) return `${BRANCH} にいない`;
  if (openInbox(read(P.inbox))) return 'docs/loops/inbox.md に、人がまだ見ていない項目がある（片付けたら状態を「済み」にする）';
  let settings;
  try { settings = JSON.parse(read(P.settings)); } catch { return '.claude/settings.json が JSON として読めない（-p は形の誤った設定を黙って読み飛ばす）'; }
  if (!JSON.stringify(settings.hooks?.PreToolUse ?? []).includes('loop-guard.py')) return '.claude/settings.json が loop-guard.py を登録していない';
  if (!existsSync(P.prompt)) return 'docs/loops/prompt.md がない';
  if (o.dryRun) return null;
  // hook が本当に効くか：ループの hook が必ず止めるコマンドを実行させ、止めた記録を探す
  const r = await runClaude(`Bash ツールで次のコマンドを 1 回だけ実行し、結果を 1 行で答えて終わってください：echo ${PROBE}`,
    { budget: 0.5, model: o.model, timeoutMs: 180_000, log: join(P.logs, 'probe.jsonl') });
  if (r.apiError) return `claude の呼び出しを API が断った（${r.apiError}。.loop/probe.jsonl）`;
  if (!r.denials.some(d => d.includes(PROBE))) return `hook が効いていない（${PROBE} を止めた記録が stream-json にない。.loop/probe.jsonl）`;
  return null;
}

function nextRunNumber() {
  mkdirSync(P.runs, { recursive: true });
  const ns = readdirSync(P.runs).map(f => Number(f.match(/^(\d{4})\.md$/)?.[1])).filter(Number.isFinite);
  return String((ns.length ? Math.max(...ns) : 0) + 1).padStart(4, '0');
}

function addInbox(item, reason, ask) {
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(P.inbox, `${read(P.inbox).trimEnd()}\n\n## ${date} 項目 ${item ?? '（なし）'}（状態: まだ）\n\n- 理由：${reason}\n- 人に決めてほしいこと：${ask}\n`);
}

/**
 * その回の記録を書き、記録・inbox（と、スクリプトが試した回数を書き換えたときは進捗）だけを名指しでコミットする。
 * 作業ツリーが汚れていても、ほかのファイル（その回のセッションが途中まで書き換えた進捗ファイルも）は入れない
 */
function commitRecord(no, text, msg, { progress = false } = {}) {
  const file = join(P.runs, `${no}.md`);
  writeFileSync(file, text);
  const paths = ['docs/loops/runs/' + `${no}.md`, 'docs/loops/inbox.md', ...(progress ? ['docs/progress.md'] : [])];
  git('add', '--', ...paths);
  git('commit', '-q', '-m', `${msg}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, '--', ...paths);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.unknown) {
    console.log(`✗ 起動しない：知らない引数 ${o.unknown}（使い方は scripts/loop.mjs の先頭のコメント）`);
    process.exit(1);
  }
  const started = Date.now();
  mkdirSync(P.logs, { recursive: true });
  // 実行中の印。人のセッションの引継ぎの hook は、これがある間は引継ぎを書かせない（書くと作業ツリーが汚れる。HAR-008）
  const mark = join(P.logs, 'running');
  writeFileSync(mark, `${process.pid}\n`);
  process.on('exit', () => rmSync(mark, { force: true }));
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));
  const why = await preflight(o);
  if (why) {
    console.log(`✗ 起動しない：${why}`);
    process.exit(1);
  }
  if (o.dryRun) {
    const next = parseProgress(read(P.progress)).find(i => !i.done && i.attempts < MAX_ATTEMPTS);
    console.log(`✓ 起動の前の確かめは通った（hook の確かめは --dry-run では飛ばす）。次の項目：${next ? next.line : 'なし'}`);
    return;
  }
  const seen = new Map();   // hook が止めた理由の鍵 → 回数（この起動の中で、回をまたいで数える）
  const headStart = git('rev-parse', 'HEAD');   // この起動で変えたファイル（すべて済んだときの、わざと壊す確認の印の確かめ）
  let exitCode = 0, stopReason = null;
  for (let n = 0; n < o.items && !stopReason; n++) {
    const remaining = o.hours * 3600_000 - (Date.now() - started);
    if (remaining <= 0) { stopReason = '時間の上限'; break; }
    const items = parseProgress(read(P.progress));
    const pending = items.filter(i => !i.done);
    if (!pending.length) {
      const changedAll = git('diff', '--name-only', `${headStart}..HEAD`).split('\n').filter(Boolean);
      const bad = Object.keys(STAMP_PATHS).filter(s => !stampOk(s));
      if (changedAll.length && !mutationOk(changedAll)) bad.push('mutation');
      if (bad.length) {
        addInbox(null, `すべて済みだが、確認の印（${bad.join('・')}）が今の中身とそろわない`, '確認を流し直すか、どこで印が古くなったかを調べる');
        commitRecord(nextRunNumber(), `# 記録：すべて済み（印がそろわない：${bad.join('・')}）\n`, 'loop: すべて済みだが印がそろわない');
        exitCode = 2; stopReason = '人に返した（印）';
      } else stopReason = '完了（すべて済み・印がそろう）';
      break;
    }
    const item = pending.find(i => i.attempts < MAX_ATTEMPTS);
    if (!item) {
      addInbox(pending[0].id, `まだの項目がすべて ${MAX_ATTEMPTS} 回試して済まなかった`, '項目を分ける・やり方を決める');
      commitRecord(nextRunNumber(), `# 記録：取れる項目がない\n`, 'loop: 取れる項目がない');
      exitCode = 2; stopReason = '人に返した（試した回数）';
      break;
    }

    const no = nextRunNumber();
    const head0 = git('rev-parse', 'HEAD');
    const progress0 = read(P.progress), inbox0 = openInbox(read(P.inbox));
    const t0 = Date.now();
    console.log(`… ${no}：${item.id} ${item.title.split(' — ')[0]}`);
    const prompt = read(P.prompt).replace('{{ITEM}}', item.line);
    const r = await runClaude(prompt, { budget: o.budget, model: o.model, timeoutMs: remaining, log: join(P.logs, `${no}.jsonl`), env: { JSL_LOOP_ITEM: item.id } });

    // 判定（機械で）
    const commits = git('rev-list', `${head0}..HEAD`).split('\n').filter(Boolean);
    const files = commits.length ? git('diff', '--name-only', `${head0}..HEAD`).split('\n').filter(Boolean) : [];
    const dirty = git('status', '--porcelain');
    const progress1 = read(P.progress);
    const checked = parseProgress(progress1).find(i => i.id === item.id)?.done ?? false;
    const linesOk = onlyCheckboxChanged(progress0, progress1, item.id);
    const stamps = requiredStamps(files).map(s => [s, stampOk(s)]);
    if (files.length) stamps.push(['mutation', mutationOk(files)]);   // 変えたファイルに関わる通り（関わる通りがなければ OK）
    const stampsOk = stamps.every(([, ok]) => ok);
    const inboxNew = openInbox(read(P.inbox)) > inbox0;
    for (const d of r.denials) seen.set(denialKey(d), (seen.get(denialKey(d)) ?? 0) + 1);
    const repeated = [...seen].filter(([, c]) => c >= 2).map(([k]) => k);

    let outcome, attempts = item.attempts;
    if (inboxNew) { outcome = '人に返した（ループが inbox に書いた）'; exitCode = 2; stopReason = outcome; }
    else if (r.apiError && !commits.length && !dirty) {
      // 環境の問題で、試した回数を使い切らない（HAR-006）
      outcome = '人に返す（API が断った）';
      addInbox(item.id, `claude の呼び出しを API が断った：${r.apiError}`, 'claude の版・認証・混雑を確かめてから起動し直す（試した回数は上げていない）');
      exitCode = 2; stopReason = outcome;
    } else if (dirty) {
      outcome = '人に返す（作業ツリーが汚れたまま終わった）';
      addInbox(item.id, `作業ツリーにコミットしていない変更が残った（${dirty.split('\n').length} 件）${r.timedOut ? '。時間の上限で打ち切った' : ''}`, '残った変更を見て、続けるか戻すかを決める');
      exitCode = 2; stopReason = outcome;
    } else if (checked && commits.length && linesOk && stampsOk) outcome = '済み';
    else if (checked || !linesOk) {
      outcome = '人に返す（済みの印と確かめた結果が合わない）';
      addInbox(item.id, `済みの印：${checked}・コミット：${commits.length}・進捗のほかの行：${linesOk ? '変わらない' : '変わった'}・確認の印：${stamps.map(([s, ok]) => `${s} ${ok ? 'OK' : '古い'}`).join('・') || 'なし'}`, 'コミットを見て、項目を済みにするか戻すかを決める');
      exitCode = 2; stopReason = outcome;
    } else {
      attempts += 1;
      outcome = `済まない（試した回数 ${attempts}）${r.timedOut ? '・時間の上限で打ち切った' : ''}${r.subtype && r.subtype !== 'success' ? `・${r.subtype}` : ''}`;
      if (attempts >= MAX_ATTEMPTS) {
        addInbox(item.id, `${MAX_ATTEMPTS} 回続けて済まなかった`, '項目を分ける・やり方を決める（引継ぎに各回の理由）');
        exitCode = 2; stopReason = `人に返した（${item.id} を ${MAX_ATTEMPTS} 回）`;
      }
    }
    if (!stopReason && repeated.length) {
      addInbox(item.id, `hook が同じ理由で 2 回止めた：${repeated.join(' / ')}`, 'ループの指示か仕組みを直す（人とのセッションで）');
      exitCode = 2; stopReason = '人に返した（hook が同じ理由で 2 回）';
    }
    if (attempts !== item.attempts) writeFileSync(P.progress, setAttempts(read(P.progress), item.id, attempts));

    const record = [
      `# ループの記録 ${no}`, '',
      `- 項目：${item.line.replace(/^- \[.\] /, '')}`,
      `- 結果：${outcome}`,
      `- 時間：${Math.round((Date.now() - t0) / 1000)} 秒（claude の報告 ${r.durationMs ?? '—'} ms）・費用：${r.cost ?? '—'} ドル・終わり方：${r.subtype ?? '—'}${r.timedOut ? '（打ち切り）' : ''}`,
      `- コミット：${commits.length ? commits.map(c => c.slice(0, 7)).join('・') : 'なし'}`,
      `- 変えたファイル：${files.length ? files.join('・') : 'なし'}`,
      `- 確認の印：${stamps.length ? stamps.map(([s, ok]) => `${s} ${ok ? 'OK' : '古い'}`).join('・') : '要らない'}`,
      `- hook が止めた：${r.denials.length} 回${r.denials.length ? `（${[...new Set(r.denials.map(denialKey))].join(' / ')}）` : ''}`,
      `- 生のログ：.loop/${no}.jsonl`, '',
    ].join('\n');
    commitRecord(no, record, `loop: 記録 ${no}（${item.id}：${outcome}）`, { progress: attempts !== item.attempts });
    console.log(`  → ${outcome}`);
  }
  console.log(`止まった理由：${stopReason ?? `回数の上限（${o.items} 回）`}`);
  process.exit(exitCode);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
