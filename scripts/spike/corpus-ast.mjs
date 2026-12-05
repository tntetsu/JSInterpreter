/** corpus-ast.mjs — 194 本の AST を acorn と比べる（ADR-101）：node scripts/spike/corpus-ast.mjs */
import { collectCorpus } from './corpus.mjs';
import { compare } from '../../tests/tools/ast-diff.js';
const ps = await collectCorpus();
let ok = 0;
for (const p of ps) { const r = compare(p.code); if (r.ok) ok++; else console.log('DIFF', p.name, JSON.stringify(r.diff).slice(0, 300)); }
console.log(`${ok}/${ps.length} same`);
