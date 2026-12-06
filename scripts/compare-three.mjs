/**
 * compare-three.mjs — 3 つ（新しい JS 版・今の JS 版・本物の Node）で同じプログラムを動かして比べる（ADR-103。Phase 1）
 *
 *   node scripts/compare-three.mjs [名前の一部]
 *
 * tests/cases/*.js と、兄弟の作業ツリーの 194 本（tests/tools/corpus.js）を、出力・例外・変数の状態の変化で比べ、
 * 違いを違いの一覧（docs/differences.md）の番号（D-NNN）に当てる（tests/tools/known-differences.js）。
 * どの番号にも当たらない違いがあれば、終了コード 1（一覧に書き足すか、エンジンを直す）。
 * 結果の詳しい表は tests/.cache/compare-report.md に書く（授業の演習の中身を含むので、このリポジトリには入れない）。
 * 本物の結果は tests/.cache/ に残すので、2 回目からは速い（初回は 3 分ほど）。
 *
 * 本物と同じだったプログラムの数は、エンジンごとに数える（same:next・same:current）。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { collectCorpus } from '../tests/tools/corpus.js';
import { compareProgram, skipReason } from '../tests/tools/compare.js';
import { classify } from '../tests/tools/known-differences.js';
import { runCurrent } from '../tests/tools/current-js.js';
import { runNext } from '../tests/tools/next-js.js';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const ENGINES = { next: { label: '新しい JS 版', run: runNext }, current: { label: '今の JS 版', run: runCurrent } };

const filter = process.argv[2];
const programs = (await collectCorpus()).filter(p => !filter || p.name.includes(filter));
const counts = {};
const lines = ['# 3 つで比べた結果（scripts/compare-three.mjs が書く）', '', `${new Date().toISOString()}。${programs.length} 本。`, ''];
const unknown = [];
let skipped = 0;
for (const p of programs) {
  const why = skipReason(p);
  if (why) { skipped++; lines.push(`- ${p.name}：比べない（${why}）`); continue; }
  for (const [key, engine] of Object.entries(ENGINES)) {
    const r = compareProgram(p, engine.run);
    const parts = classify({ program: p, diff: r, real: r.real, mine: r.mine }, key);
    if (!parts.length) { counts[`same:${key}`] = (counts[`same:${key}`] ?? 0) + 1; continue; }
    for (const id of new Set(parts.flatMap(x => x.ids))) counts[`${id}:${key}`] = (counts[`${id}:${key}`] ?? 0) + 1;   // プログラムの数
    const desc = parts.map(({ aspect, ids }) => {
      if (!ids.length) unknown.push(`${engine.label}：${p.name}（${aspect}）`);
      const d = r[aspect];
      return `${aspect}=${ids.join('・') || '**まだ一覧にない**'}（${JSON.stringify(d.mine).slice(0, 120)} ／ 本物 ${JSON.stringify(d.real).slice(0, 120)}）`;
    });
    lines.push(`- ${p.name}（${engine.label}）：${desc.join('、')}`);
    if (r.statesSkipped) lines.push(`  - 変数の状態は比べない：${r.statesSkipped}`);
  }
  process.stderr.write('.');
}
const label = (key) => ENGINES[key].label;
const summary = [...Object.keys(ENGINES).map(k => `本物と同じ（${label(k)}）：${counts[`same:${k}`] ?? 0} 本`), `比べない：${skipped} 本`,
  ...Object.keys(counts).filter(k => k.startsWith('D-')).sort().map(k => `${k.split(':')[0]}（${label(k.split(':')[1])}）：${counts[k]} 本`),
  `まだ一覧にない違い：${unknown.length} 件`];
lines.splice(4, 0, ...summary.map(s => `- ${s}`), '');
mkdirSync(join(ROOT, 'tests/.cache'), { recursive: true });
writeFileSync(join(ROOT, 'tests/.cache/compare-report.md'), `${lines.join('\n')}\n`);
console.log(`\n${summary.join('\n')}`);
for (const u of unknown) console.log(`  まだ一覧にない：${u}`);
console.log('詳しくは tests/.cache/compare-report.md');
process.exitCode = unknown.length ? 1 : 0;
