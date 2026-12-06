/**
 * syntax-errors.mjs — Phase 0 の試作（初学者のよくある構文の誤り 30 件を、新しいエンジンと本物の Node で比べる）。
 * 30 件はテスト（tests/engine-parse.test.js の「P2-010」）に移した（P2-010）。このスクリプトは、そのテストを指すだけにする。
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const test = fileURLToPath(new URL('../../tests/engine-parse.test.js', import.meta.url));
console.log('30 件は tests/engine-parse.test.js の「P2-010」のテストに移しました。そのテストを流します。');
const r = spawnSync(process.execPath, ['--test', '--test-name-pattern', 'P2-010', test], { stdio: 'inherit' });
process.exit(r.status ?? 1);
