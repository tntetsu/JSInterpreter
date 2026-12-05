/**
 * compare-mini-eval.mjs — 試作の評価器（mini-eval.mjs）と本物の Node（Phase 1 で tests/tools/node-oracle.js に移した）で、出力と例外を比べる（ADR-102・103）
 *   node scripts/spike/compare-mini-eval.mjs   （3〜4 分。試作が扱わない構文を含むプログラムは数えるだけ）
 */
import { siblingCorpus as collectCorpus } from '../../tests/tools/corpus.js';
import { run } from './mini-eval.mjs';
import { runNodeReal } from '../../tests/tools/node-oracle.js';
const runNode = (src) => { const r = runNodeReal(src); return { out: r.logs.filter(l => l.level === 'log').flatMap(l => l.text.split('\n')), error: r.error }; };
import { parse } from '../../src/engine/parse.js';
const OK = new Set('Program ExpressionStatement VariableDeclaration VariableDeclarator FunctionDeclaration BlockStatement IfStatement WhileStatement ForStatement ForOfStatement ReturnStatement BreakStatement ContinueStatement Literal TemplateLiteral TemplateElement Identifier ThisExpression ArrayExpression ObjectExpression Property FunctionExpression ArrowFunctionExpression MemberExpression CallExpression YieldExpression UnaryExpression UpdateExpression AssignmentExpression LogicalExpression BinaryExpression ConditionalExpression'.split(' '));
function supported(code) {
  let ok = true;
  const walk = (n, parent, key) => {
    if (!ok || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(x => (x === null && key === 'elements' ? (ok = false) : walk(x, parent, key))); return; }
    if (!n.type) return;
    if (!OK.has(n.type)) { ok = false; return; }
    if ((key === 'params' || key === 'id') && n.type !== 'Identifier') ok = false;
    if (n.type === 'Property' && (n.kind !== 'init' || n.method)) ok = false;
    if (n.type === 'ForStatement' && n.init?.type === 'VariableDeclaration' && n.init.kind === 'var') ok = false;
    if (n.type === 'BlockStatement' && parent?.type !== 'Program' && n.body.some(s => s.type === 'FunctionDeclaration')) ok = false;
    for (const k of Object.keys(n)) if (!['loc', 'end', 'range'].includes(k)) walk(n[k], n, k);
  };
  try { walk(parse(code), null, null); } catch { return false; }
  return ok;
}
const extra = [
  ['generator', 'function* range(n) {\n  for (let i = 0; i < n; i++) {\n    const got = yield i * 10;\n    if (got) console.log("got", got);\n  }\n  return "end";\n}\nconst g = range(3);\nconsole.log(g.next());\nconsole.log(g.next("x"));\nfor (const v of range(4)) console.log(v);\nconsole.log(Array.from(range(2), x => x + 1));'],
  ['deep recursion', 'function sum(n) { return n === 0 ? 0 : n + sum(n - 1); }\nconsole.log(sum(5000));'],
  ['host callbacks', 'const xs = [5, 3, 8, 1];\nxs.sort((a, b) => a - b);\nconsole.log(xs, xs.map(x => x * 2).filter(x => x > 5), xs.reduce((s, x) => s + x, 0));\nconsole.log({ a: 1, b: [1, { c: "s" }] }, function foo() {}, x => x, null, undefined, "str");'],
  ['runtime error', 'let o = null;\nconsole.log("before");\nconsole.log(o.name);'],
  ['not a function', 'const o = {};\no.run();'],
];
const corpus = (await collectCorpus()).filter(p => !p.options.maxSteps && !p.options.dom).map(p => [p.name, p.code]);
let same = 0, differ = 0, unsupported = 0;
for (const [name, code] of [...extra, ...corpus]) {
  if (!supported(code)) { unsupported++; continue; }
  process.stderr.write(`[${name}] `);
  const mine = run(code, { record: !name.startsWith('deep') });
  if (mine.error?.message === '[MaxSteps]' || mine.error?.message?.startsWith('mini-eval') || /is not supported|まだ対応/.test(mine.error?.message ?? '')) { unsupported++; continue; }
  const real = runNode(code);
  const ok = JSON.stringify(mine.out) === JSON.stringify(real.out) && (mine.error?.message ?? null) === (real.error?.message ?? null);
  if (ok) same++; else { differ++; console.log('DIFF', name, '\n  mine', JSON.stringify(mine.out).slice(0, 200), mine.error?.name, mine.error?.message, '\n  real', JSON.stringify(real.out).slice(0, 200), real.error?.message); }
  if (extra.some(e => e[0] === name)) console.log(ok ? 'same' : 'DIFF', name, `(${mine.events} events)`);
}
console.log(`same ${same} / differ ${differ} / 試作が扱わない ${unsupported}`);
