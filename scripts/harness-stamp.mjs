/**
 * harness-stamp.mjs — 重い確認の「印」（docs/harness-plan.md 3-3〜3-5、docs/harness/README.md）
 *
 * 確認（coverage:check・test:dom・兄弟の画面の比較）が通ったら、確かめた対象のファイルの中身のハッシュを
 * .harness/<名前>.json に書く。コミット・タグの前に hook（.claude/hooks/commit-gate.py）が、印のハッシュと
 * 今の中身のハッシュを照らし合わせ、合わなければ止める（確かめていないソースを入れない）。
 *
 *   node scripts/harness-stamp.mjs check <名前>   印が今の中身と合うか（合えば終了コード 0。結果を JSON で表示）
 *   node scripts/harness-stamp.mjs hash <名前>    今の中身のハッシュ
 *
 * 対象のファイルは、git が知っているもの（追跡中と、.gitignore にない未追跡のもの）。印の置き場所は
 * 環境変数 HARNESS_STAMP_DIR で変えられる（テスト用）。わざと壊す確認（mutation）の印は通りごとなので、
 * scripts/mutation-check.mjs が自分で書き、自分で確かめる（--status。Cpp-HAR-036）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const JSV = resolve(ROOT, '../JSVisualizer-multilang');

/** 印の名前 → 確かめる対象（リポジトリと、その中のパス） */
export const TARGETS = {
  // npm run coverage:check：テストとカバレッジの抜け
  coverage: { repo: ROOT, paths: ['src', 'tests', 'samples', 'scripts/coverage-check.mjs', 'package.json'] },
  // npm run test:dom：画面の回帰（エンジン・言語プロファイル・サンプルの表示）
  'test-dom': { repo: ROOT, paths: ['src', 'samples', 'scripts/build.mjs'] },
  // scripts/check-siblings.mjs：画面（JSVisualizer の作業ブランチ）を変えても、JS・Python・Java の画面が変わらない
  // scripts/check-siblings.mjs：画面（JSVisualizer の作業ブランチ）にタグを付ける前に、6 つの言語の画面の違いがすべて認めた違い（HAR-005）。
  // JS の画面は新しいエンジンでも変わるので、エンジン（src/engine・src/core）と認めた違いの一覧も対象（also）
  siblings: { repo: JSV, paths: ['src', 'web/index.html', 'web/style.css'],
    also: [{ repo: ROOT, paths: ['src/engine', 'src/core', 'scripts/siblings-accepted.json', 'scripts/check-siblings.mjs', 'scripts/lib/siblings.mjs'] }] },
};

export const stampDir = () => process.env.HARNESS_STAMP_DIR ?? join(ROOT, '.harness');

/** 対象のファイルの中身のハッシュ */
export function hashOf(name) {
  const { repo, paths, also = [] } = TARGETS[name];
  const h = createHash('sha256');
  for (const [i, part] of [{ repo, paths }, ...also].entries()) {
    const files = execFileSync('git', ['-C', part.repo, 'ls-files', '-co', '--exclude-standard', '--', ...part.paths], { encoding: 'utf8' })
      .split('\n').filter(Boolean).sort();
    if (i > 0) h.update(`\0part${i}\0`);
    for (const f of [...new Set(files)]) {
      const p = join(part.repo, f);
      if (!existsSync(p)) continue;   // 消したが git にまだ記録していないファイル
      h.update(f).update('\0').update(readFileSync(p)).update('\0');
    }
  }
  return h.digest('hex');
}

/** 印を書く。extra は結果の要約（test:dom の違いの数など） */
export function writeStamp(name, extra = {}, hash = hashOf(name)) {
  mkdirSync(stampDir(), { recursive: true });
  const stamp = { name, hash, at: new Date().toISOString(), ...extra };
  writeFileSync(join(stampDir(), `${name}.json`), JSON.stringify(stamp, null, 2));
  return stamp;
}

/** 印が今の中身と合うか */
export function checkStamp(name) {
  const file = join(stampDir(), `${name}.json`);
  const hash = hashOf(name);
  if (!existsSync(file)) return { ok: false, reason: 'missing', hash };
  const stamp = JSON.parse(readFileSync(file, 'utf8'));
  return { ok: stamp.hash === hash, reason: stamp.hash === hash ? null : 'changed', stamp, hash };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, name] = process.argv.slice(2);
  if (!TARGETS[name]) {
    console.error(`印の名前は ${Object.keys(TARGETS).join('・')} のどれか`);
    process.exit(2);
  }
  if (cmd === 'hash') {
    console.log(hashOf(name));
  } else if (cmd === 'check') {
    const r = checkStamp(name);
    console.log(JSON.stringify(r));
    process.exit(r.ok ? 0 : 1);
  } else {
    console.error('使い方：node scripts/harness-stamp.mjs check|hash <名前>');
    process.exit(2);
  }
}
