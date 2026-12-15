/**
 * siblings.test.js — 画面の比べ（scripts/check-siblings.mjs）の、認めた違いの一覧との照らし合わせ（HAR-005）
 *
 * - 違いがあっても、すべてが一覧に載っていれば通す。一覧は前と後の表示のハッシュなので、認めた違いに別の変化が混ざれば通さない
 * - 一覧は比べる相手（タグ）ごと。相手が違う一覧は使わない
 * - 前のタグにない（新しく足した）サンプルは比べず、今の画面でページのエラーがないことだけを確かめる
 * - 印の対象は、画面のソースに加えて、エンジンと一覧（エンジンを変えても、一覧を書き換えても、印は古くなる）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { acceptAll, addedOk, diffScenes, judge, parseArgs, sha, splitSamples, staleSiblingDirs } from '../scripts/lib/siblings.mjs';
import { TARGETS, hashOf } from '../scripts/harness-stamp.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const LANGS = ['js', 'py', 'java', 'c', 'cpp', 'go'];
const before = { 'start|state': 'a', 'start|code': 'same', pageerrors: '' };
const after = { 'start|state': 'b', 'start|code': 'same', pageerrors: '', 'end|memory': 'new' };

test('違う場面は、前と後の表示のハッシュで並べる（ない場面は null）', () => {
  assert.deepEqual(diffScenes(before, after), [
    { scene: 'end|memory', before: null, after: sha('new') },
    { scene: 'start|state', before: sha('a'), after: sha('b') },
  ]);
  assert.deepEqual(diffScenes(before, before), []);
});

test('認めた違いだけなら通し、別の変化が混ざれば通さない', () => {
  const diffs = diffScenes(before, after);
  const list = acceptAll(null, 'tag-1', 'js|sample:x', diffs, 'D-018');
  assert.deepEqual(judge('js|sample:x', diffs, list, 'tag-1').unaccepted, []);
  // 後の表示がさらに変わった
  const more = diffScenes(before, { ...after, 'start|state': 'c' });
  assert.deepEqual(judge('js|sample:x', more, list, 'tag-1').unaccepted.map(d => d.scene), ['start|state']);
  // 新しい場面が違う
  const extra = diffScenes(before, { ...after, 'end|code': 'x' });
  assert.deepEqual(judge('js|sample:x', extra, list, 'tag-1').unaccepted.map(d => d.scene), ['end|code']);
  // 別の題材・別の相手・理由のない一覧では通さない
  assert.equal(judge('js|sample:y', diffs, list, 'tag-1').unaccepted.length, 2);
  assert.equal(judge('js|sample:x', diffs, list, 'tag-2').unaccepted.length, 2);
  const noWhy = structuredClone(list);
  noWhy.entries['js|sample:x'].why = '';
  assert.equal(judge('js|sample:x', diffs, noWhy, 'tag-1').unaccepted.length, 2);
});

test('一覧に入れる：相手が違う一覧は捨てる・違いのなくなった題材は消す・理由は要る', () => {
  const diffs = diffScenes(before, after);
  const list = acceptAll(null, 'tag-1', 'go|12_closure', diffs, 'ADR-106 の決定 13');
  assert.deepEqual(Object.keys(list.entries), ['go|12_closure']);
  assert.deepEqual(Object.keys(acceptAll(list, 'tag-2', 'go|40_generics', diffs, 'x').entries), ['go|40_generics']);
  assert.deepEqual(acceptAll(list, 'tag-1', 'go|12_closure', [], 'x').entries, {});
  assert.throws(() => acceptAll(list, 'tag-1', 'go|x', diffs, ''), /理由/);
  assert.equal(list.entries['go|12_closure'].scenes['start|state'].after, sha('b'));
});

test('引数：--accept は <言語>=<理由>。知らない言語・引数は誤り', () => {
  assert.deepEqual(parseArgs(['--base', 't', '--only', 'js,go', '--accept', 'js=D-018〜022'], LANGS),
    { base: 't', only: ['js', 'go'], accept: { js: 'D-018〜022' } });
  assert.throws(() => parseArgs(['--accept', 'js='], LANGS), /言語/);
  assert.throws(() => parseArgs(['--accept', 'ruby=x'], LANGS), /どれか/);
  assert.throws(() => parseArgs(['--only', 'js,kotlin'], LANGS), /どれか/);
  assert.throws(() => parseArgs(['--all'], LANGS), /知らない引数/);
});

test('印の対象は、画面のソースと、エンジン・一覧・比べる道具（どれかを変えたら印は古くなる）', () => {
  const t = TARGETS.siblings;
  assert.deepEqual(t.paths, ['src', 'web/index.html', 'web/style.css']);
  assert.deepEqual(t.also[0].paths, ['src/engine', 'src/core', 'scripts/siblings-accepted.json', 'scripts/check-siblings.mjs', 'scripts/lib/siblings.mjs']);
  // ハッシュは also の分も含む（エンジンだけを変えても印が古くなる）。画面の作業ブランチのない所（わざと壊す確認の作業ツリー）でも確かめられるよう、このリポジトリのファイルで
  TARGETS.__probe = { repo: ROOT, paths: ['package.json'], also: [{ repo: ROOT, paths: ['scripts/lib/siblings.mjs'] }] };
  try {
    const withAlso = hashOf('__probe');
    TARGETS.__probe.also = [];
    assert.notEqual(hashOf('__probe'), withAlso);
  } finally { delete TARGETS.__probe; }
  // タグの前に hook が照らし合わせる名前と、道具が書く名前が同じ
  assert.match(readFileSync(join(ROOT, '.claude/hooks/commit-gate.py'), 'utf8'), /check\("siblings"\)/);
  assert.match(readFileSync(join(ROOT, 'scripts/check-siblings.mjs'), 'utf8'), /writeStamp\('siblings'/);
});

test('前のタグにないサンプルは、比べるものと分け、今の画面でページのエラーがなければ通す', () => {
  assert.deepEqual(splitSamples(['fib', 'gen', 'sort', 'async'], ['sort', 'fib', 'gone']), { both: ['fib', 'sort'], added: ['gen', 'async'] });
  assert.deepEqual(splitSamples(['fib'], ['fib']), { both: ['fib'], added: [] });
  assert.equal(addedOk({ pageerrors: '' }), true);
  assert.equal(addedOk({ pageerrors: 'TypeError: x is undefined' }), false);
});

test('Cpp-HAR-042：前の回が残した作業ツリーのうち、作ったプロセスがもういないもの（番号のない古い名前は 3 時間より古いもの）だけを片付ける', () => {
  const alive = (pid) => pid === 100;
  const hour = 60 * 60 * 1000;
  const age = (dir) => (dir.endsWith('old') ? 5 * hour : 10 * 60 * 1000);
  const dirs = [
    '/tmp/jsl-siblings-100-aaaa',   // 流している最中（番号のプロセスが生きている）
    '/tmp/jsl-siblings-200-bbbb',   // 番号のプロセスがもういない（SIGKILL で止められた）
    '/tmp/jsl-siblings-cCX34old',   // 番号のない古い名前（前の版）で、5 時間前
    '/tmp/jsl-siblings-dDX34q',     // 番号のない古い名前で、10 分前（ほかのセッションの前の版が流している最中かもしれない）
    '/tmp/jsl-mutation-200-eeee',   // ほかの道具の作業ツリー
    '/home/tanaka/projects/JavaVisualizer',   // リポジトリ本体
    '/tmp/jsl-siblings-200-bbbb',   // 同じものを 2 回（git worktree list と /tmp の両方に出る）
  ];
  assert.deepEqual(staleSiblingDirs(dirs, alive, age), ['/tmp/jsl-siblings-200-bbbb', '/tmp/jsl-siblings-cCX34old']);
});

test('Cpp-HAR-042：check-siblings は、作業ツリーの名前に自分のプロセスの番号を入れ、起動のときに兄弟のリポジトリの残りも片付ける', () => {
  const src = readFileSync(join(ROOT, 'scripts/check-siblings.mjs'), 'utf8');
  assert.match(src, /mkdtempSync\(join\(tmpdir\(\), `jsl-siblings-\$\{process\.pid\}-`\)\)/);
  assert.match(src, /staleSiblingDirs\(\[\.\.\.listed\.keys\(\), \.\.\.inTmp\]/);
  assert.match(src, /new Set\(Object\.values\(SITES\)\.map\(s => s\.repo\)\)/);
  assert.match(src, /'SIGHUP'/);
});
