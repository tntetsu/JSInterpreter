/**
 * worktree-overlay.mjs — HEAD の作業ツリーに、作業中の変更を重ねるとき、写すファイルと消すファイル（HAR-012）
 *
 * 追跡中のファイルの変更（ステージ済み・未ステージ）と、未追跡のファイル。git mv などでステージした移動・削除は、
 * 古い場所を消し、新しい場所を写す（`git ls-files -mo` はステージした追加を含まず、削除も扱えない）。
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** @returns {{ copy: string[], remove: string[] }} リポジトリの中の相対パス */
export function overlayFiles(root) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const changed = new Set([...git('diff', '--name-only', '--no-renames', 'HEAD'), ...git('ls-files', '-o', '--exclude-standard')]);
  const copy = [], remove = [];
  for (const f of [...changed].sort()) (existsSync(join(root, f)) ? copy : remove).push(f);
  return { copy, remove };
}
