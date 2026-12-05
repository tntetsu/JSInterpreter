/**
 * precedence.mjs — 乱数で作った式を、新しいエンジンと acorn で読み比べる（優先順位・結合の向き）
 *   node scripts/spike/precedence.mjs [個数] [種]
 */
import { compare } from '../../tests/tools/ast-diff.js';
import { exprGenerator } from '../../tests/tools/random-expr.js';

const N = Number(process.argv[2] ?? 3000);
const gen = exprGenerator(Number(process.argv[3] ?? 1));

let same = 0, bothErr = 0;
const bad = [];
for (let i = 0; i < N; i++) {
  const e = gen(3);
  const src = `async function* g() { return ${e}; }`;
  const r = compare(src);
  if (r.ok) { same++; if (r.ref.error) bothErr++; } else bad.push({ e, diff: r.diff });
}
console.log(`${N} 式：${same} 同じ（うち両方とも構文エラー ${bothErr}）、${bad.length} 違う`);
const byKind = new Map();
for (const b of bad) { const k = b.diff.path === 'error' ? `error: mine=${String(b.diff.a).slice(0, 60)} / acorn=${String(b.diff.b).replace(/\(\d+:\d+\)/, '').slice(0, 70)}` : 'ast'; (byKind.get(k) ?? byKind.set(k, []).get(k)).push(b.e); }
for (const [k, v] of byKind) console.log(`  ${v.length} × ${k}\n      例: ${v.slice(0, 2).join('   |   ')}`);
