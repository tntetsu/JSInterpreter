/**
 * docs.test.js — 文書の約束を機械で調べる（CppVisualizer の tests/docs.test.js を写した。Cpp-HAR-016・021・022）
 *
 * この作業ブランチ（feature/js-lezer）の ADR は 101 番から（docs/adr/ADR-101-*.md〜）。001〜020 は master・共通コアの ADR で、
 * 学期後のマージで番号がぶつからないように分けた（docs/start-plan.md）。ここで調べる ADR は 101 番からのもの。
 *
 * CLAUDE.md・ADR・計画書に文章で書いた約束のうち、機械で確かめられるもの：
 * - 「利用者に見える例」のある ADR には、tests/adr-examples.test.js に同じ番号のテストがある（CLAUDE.md「テスト」）
 * - 開発計画書のフェーズの表で「済み」の Phase には、報告書（docs/phaseN-report.md）がある
 * - CLAUDE.md・docs/ の文書が指す、このリポジトリのファイル（リンク・`…` で書いたパス）が実在する
 * - ハーネスの記録（docs/harness/HAR-*.md）が、索引（docs/harness/README.md）にすべて載っている
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
// 兄弟のリポジトリ（台帳）は、git の本体の作業ツリーの隣で探す。わざと壊す確認（mutation）の一時的な作業ツリー（/tmp の下）から
// ../ で探すと見つからず、台帳を使うテストが飛ばされて、壊したことを見逃す（Cpp-HAR-030、台帳 XR-014。GoVisualizer の HAR-001 で見つかった）
const PROJECTS = dirname(dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).trim()));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
/** この作業ブランチの ADR（101 番から） */
const ownAdrs = () => readdirSync(join(ROOT, 'docs/adr')).filter(f => Number(f.match(/^ADR-(\d+)/)?.[1] ?? 0) >= 101);

test('「利用者に見える例」のある ADR には、同じ番号の例のテストがある', () => {
  const tests = existsSync(join(ROOT, 'tests/adr-examples.test.js')) ? read('tests/adr-examples.test.js') : '';
  const missing = [];
  for (const f of ownAdrs()) {
    const n = f.match(/^(ADR-\d+)/)[1];
    if (read(`docs/adr/${f}`).includes('## 利用者に見える例') && !tests.includes(`'${n} 例`)) missing.push(n);
  }
  assert.deepEqual(missing, []);
});

test('開発計画書で「済み」の Phase には、報告書がある', () => {
  const plan = read('docs/development-plan.md');
  const done = [...plan.matchAll(/^\| \*\*(\d+)\. [^|]*\|.*\| \*\*済み/gm)].map(m => m[1]);
  assert.ok(/^\| \*\*S\. /m.test(plan), '開発計画書の 4 節の表が読めない（表の形が変わった？）');
  for (const n of done) assert.ok(existsSync(join(ROOT, `docs/phase${n}-report.md`)), `docs/phase${n}-report.md がない`);
});

/** 文書の中の、このリポジトリのファイルへの参照（マークダウンのリンクと、`…` で書いたパス） */
function referencedPaths(file, { backticks = true } = {}) {
  const text = read(file);
  const out = [];
  // コード（`[](int x) { … }` などのラムダ式）の中の ](…) はリンクではない
  for (const m of text.replace(/`[^`\n]*`/g, '').matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
    const target = m[1];
    if (/^[a-z]+:/.test(target)) continue;   // URL
    const p = resolve(dirname(join(ROOT, file)), target);
    if (p.startsWith(ROOT + '/')) out.push(p.slice(ROOT.length + 1));
  }
  for (const m of backticks ? text.matchAll(/`((?:\.claude|\.github|scripts|src|tests|docs|samples)\/[A-Za-z0-9_./-]+)`/g) : []) {
    if (/[*<>]|NNN|phaseN|\.local\./.test(m[1])) continue;   // 型（tests/*.test.js・HAR-NNN・phaseN）・手元だけのファイル
    // 直前に兄弟リポジトリの名前があるパスは、そのリポジトリのファイル（「PyVisualizer の `scripts/…`」）
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    if (/(Py|Java|Cpp|Go|JS)Visualizer|JSInterpreter-core|BhvVisualizer|agentic-coding-notes|画面（|画面の|共通コアの/.test(before)) continue;   // agentic-coding-notes：Cpp-HAR-022
    out.push(m[1].replace(/\/$/, ''));
  }
  return out;
}

test('CLAUDE.md・docs/ の文書が指す、このリポジトリのファイルが実在する', () => {
  const files = ['CLAUDE.md', 'docs/handoff.md', 'docs/handoff-history.md', 'docs/sources-of-truth.md', 'docs/development-plan.md', 'docs/start-plan.md',
    ...readdirSync(join(ROOT, 'docs/harness')).map(f => `docs/harness/${f}`),
    ...ownAdrs().map(f => `docs/adr/${f}`),
    ...readdirSync(join(ROOT, 'docs')).filter(f => /^phase\d+-report\.md$/.test(f)).map(f => `docs/${f}`)];
  // 段階 C で作るまでの予定のもの（作ったら、ここから外す）
  const planned = new Set([]);   // 予定のもの（作ったら、ここから外す。src/engine は Phase 0 で作った）
  const missing = [];
  for (const f of files.filter(f => existsSync(join(ROOT, f)))) {
    // 引継ぎの文書の古い節は、JavaVisualizer のファイルの対応表を、リポジトリ名なしで並べている（リンクだけ調べる）
    for (const p of referencedPaths(f, { backticks: f !== 'docs/handoff-history.md' })) {
      if (!existsSync(join(ROOT, p)) && !planned.has(p) ) missing.push(`${f} → ${p}`);
    }
  }
  // .gitignore で外した生成物（tests/.cache/ など）は、手元では作られていても、CI の取り出しにはない。在るかどうかでなく、
  // 無視されることを確かめる（手元だけで通り、CI で落ち続けた。HAR-004）。ない場所のディレクトリは末尾の / でしか当たらない
  const ignored = (p) => [p, `${p}/`].some(q => {
    try { execFileSync('git', ['check-ignore', '-q', q], { cwd: ROOT }); return true; } catch { return false; }
  });
  assert.deepEqual(missing.filter(m => !ignored(m.split(' → ')[1])), []);
});

test('HAR-004：本物（比較の正解）の Node の版は .node-version の 1 か所で決め、CI も手元もその版で流す', () => {
  const pinned = read('.node-version').trim();
  assert.match(pinned, /^\d+\.\d+\.\d+$/, '.node-version はパッチ版まで書く（22 だけだと CI が新しいパッチ版になる）');
  assert.match(read('.github/workflows/ci-js-lezer.yml'), /node-version-file: JSInterpreter-lezer\/\.node-version/);
  assert.equal(process.versions.node, pinned, `この Node（${process.versions.node}）は .node-version と違う。V8 の文面が変わり、比べるテストの正解が変わる（npm run doctor）`);
});

test('ハーネスの記録（HAR）は、すべて索引に載っている', () => {
  const index = read('docs/harness/README.md');
  const missing = readdirSync(join(ROOT, 'docs/harness')).filter(f => /^HAR-\d+/.test(f) && !index.includes(`(${f})`));
  assert.deepEqual(missing, []);
});

// ── 正の文書と写し・引継ぎの大きさ（docs/sources-of-truth.md。Cpp-HAR-021） ──

test('Cpp-HAR-021：ADR の写しは、最新の ADR まで反映済みの印がある（ADR を足したら、写しを読んで印を上げる）', () => {
  const latest = Math.max(0, ...ownAdrs().map(f => Number(f.match(/^ADR-(\d+)/)[1])));
  const section = read('docs/sources-of-truth.md').split('## 2.')[1].split('\n## ')[0];
  const copies = [...section.matchAll(/^- `([^`]+)`/gm)].map(m => m[1]);
  assert.ok(copies.length >= 2, '写しの一覧が読めない');
  if (!latest) return;   // この作業ブランチの ADR がまだない（段階 S）
  const stale = [];
  for (const f of copies) {
    const m = read(f).match(/<!-- 反映済み: ADR-(\d+) -->/);
    if (!m || Number(m[1]) !== latest) stale.push(`${f}: ${m ? `ADR-${m[1]}` : '印がない'}（最新は ADR-${String(latest).padStart(3, '0')}）`);
  }
  assert.deepEqual(stale, [], 'docs/sources-of-truth.md の 2 節');
});

test('Cpp-HAR-021：引継ぎは今の状態だけ（「0.」の節が 1 つ・80 行まで）。CLAUDE.md のステータスに経緯を書き足さない', () => {
  const handoff = read('docs/handoff.md');
  assert.equal(handoff.match(/^## 0/gm)?.length, 1, '古い「0. 最新」は docs/handoff-history.md の先頭へ移す');
  assert.ok(handoff.split('\n').length <= 80, `docs/handoff.md が ${handoff.split('\n').length} 行（80 行まで）`);
  const status = read('CLAUDE.md').split('\n').find(l => l.startsWith('**現在のステータス**'));
  assert.ok(status.length <= 600, `CLAUDE.md のステータスが ${status.length} 字（600 字まで。経緯は開発計画書の表に）`);
});

// ── 他のリポジトリに関わる課題の台帳（../agentic-coding-notes/cross-repo/。Cpp-HAR-016） ──

/** 他のリポジトリ（画面・共通コア・兄弟）に触れる書き方 */
const OTHER_REPO = /画面（|画面の変更|画面の側|JSVisualizer|共通コア|PyVisualizer|JavaVisualizer|CppVisualizer|GoVisualizer|BhvVisualizer|Heap の側/;
const LEDGER = join(PROJECTS, 'agentic-coding-notes/cross-repo');
const reportsAndAdrs = () => [
  ...readdirSync(join(ROOT, 'docs')).filter(f => /^phase\d+-report\.md$/.test(f)).map(f => `docs/${f}`),
  ...ownAdrs().map(f => `docs/adr/${f}`),
];

test('報告書・ADR の「残った課題」「影響」で他のリポジトリに触れる行は、台帳の番号（XR-NNN）か「このリポジトリで直す」を書く', () => {
  const missing = [];
  for (const f of reportsAndAdrs()) {
    let section = '';
    read(f).split('\n').forEach((line, i) => {
      if (line.startsWith('## ')) section = line;
      if (!/残った課題|影響/.test(section) || !line.startsWith('- ') || !OTHER_REPO.test(line)) return;
      if (/XR-\d{3}|このリポジトリで直す|変わらない/.test(line)) return;
      missing.push(`${f}:${i + 1}: ${line.slice(0, 60)}…`);
    });
  }
  assert.deepEqual(missing, [], '台帳（../agentic-coding-notes/cross-repo/）に 1 件 1 ファイルで載せ、その番号を書く');
});

test('文書が参照する台帳の番号（XR-NNN）は、台帳にある', { skip: !existsSync(LEDGER) && '台帳が手元にない（CI・ほかの PC）' }, () => {
  const have = new Set(readdirSync(LEDGER).map(f => f.match(/^(XR-\d{3})-/)?.[1]).filter(Boolean));
  const docs = ['CLAUDE.md', ...reportsAndAdrs(), 'docs/handoff.md'];
  const missing = new Set();
  for (const f of docs) for (const [id] of read(f).matchAll(/XR-\d{3}/g)) if (!have.has(id)) missing.add(`${f}: ${id}`);
  assert.deepEqual([...missing], []);
});

test('台帳の一覧（README.md）が、項目のファイルと合っている（古ければ node cross-repo/index.mjs で作り直す）', { skip: !existsSync(join(LEDGER, 'index.mjs')) && '台帳が手元にない（CI・ほかの PC）' }, async () => {
  const { updatedReadme } = await import(join(LEDGER, 'index.mjs'));
  assert.equal(readFileSync(join(LEDGER, 'README.md'), 'utf8'), updatedReadme(LEDGER), '../agentic-coding-notes で node cross-repo/index.mjs を流す');
});

// ── ハーネスの写し（正は CppVisualizer。docs/sources-of-truth.md。GoVisualizer と同じ） ──

const CPP_HARNESS = join(PROJECTS, 'CppVisualizer/docs/harness');

test('ハーネスの写しは、CppVisualizer の最新の HAR まで読んだ印がある（向こうに HAR が増えたら、要るかを読んで印を上げる）',
  { skip: !existsSync(CPP_HARNESS) && 'CppVisualizer が手元にない（CI・ほかの PC）' }, () => {
    const m = read('docs/harness/README.md').match(/<!-- 反映済み: Cpp-HAR-(\d+) -->/);
    assert.ok(m, 'docs/harness/README.md の先頭に <!-- 反映済み: Cpp-HAR-NNN --> がない');
    const latest = Math.max(...readdirSync(CPP_HARNESS).map(f => Number(f.match(/^HAR-(\d+)/)?.[1] ?? 0)));
    assert.equal(Number(m[1]), latest, `CppVisualizer の HAR-${String(latest).padStart(3, '0')} まで読み、こちらに要るものを写してから印を上げる`);
  });
