/**
 * known-differences.js — 本物の Node との違いを、違いの一覧（docs/differences.md）の番号（D-NNN）に当てる（ADR-103）
 *
 * compare.js の結果（out・error・states のそれぞれの違い）が、どの D-NNN で説明できるかを見分ける。
 * 見分け方は大まかでよい（説明は docs/differences.md が正）。どれにも当たらない違いは「まだ一覧にない違い」で、
 * テスト（tests/compare.test.js）と比べる道具（scripts/compare-three.mjs）が知らせる。新しく見つけたら、
 * docs/differences.md に書いて、ここに見分け方を足す。
 *
 * engine：どのエンジンの違いか（current：今の JS 版、next：新しい JS 版）
 */

/** 文面の空白・折り返し・関数の名前を除いた形（D-004 の見分け方） */
const loose = (s) => String(s).replace(/\[Function[^\]]*\]/g, '[Function]').replace(/\s+/g, ' ').replace(/(^|[^\d])-0\b/g, '$10').trim();
const uses = (code, re) => re.test(code);
const fnDecls = (code) => [...code.matchAll(/^\s*function\s+([\w$]+)/gm)].map(m => m[1]);

/**
 * @typedef {{ program: { code: string }, diff: { out: object|null, error: object|null, states: object|null }, real: object, mine: object }} Case
 * @type {{ id: string, engine: 'current'|'next', aspects: string[], match: (c: Case) => boolean }[]}
 */
export const KNOWN = [
  { id: 'D-001', engine: 'current', aspects: ['out', 'error', 'states'],
    match: ({ diff, mine, real }) => (mine.error?.name === 'RuntimeError' && real.error && real.error.name !== 'SyntaxError' && mine.error.line === real.error.line)
      || /RuntimeError/.test(`${diff.out?.mine ?? ''}${diff.states?.mine ?? ''}`) },
  { id: 'D-002', engine: 'current', aspects: ['error'],
    match: ({ mine, real }) => /^(Parse|Lex)Error$/.test(mine.error?.name ?? '') && real.error?.name === 'SyntaxError' },
  { id: 'D-003', engine: 'current', aspects: ['out', 'error', 'states'], match: ({ program }) => uses(program.code, /\bprocess\.stdout\.write\b/) },
  { id: 'D-004', engine: 'current', aspects: ['out'],
    match: ({ mine, real }) => mine.logs.length === real.logs.length && mine.logs.every((l, i) => loose(l.text) === loose(real.logs[i].text)) },
  { id: 'D-005', engine: 'current', aspects: ['error'],
    match: ({ mine, real }) => mine.error?.message === 'Maximum call stack size exceeded' && real.error?.message === mine.error.message },
  { id: 'D-006', engine: 'current', aspects: ['out', 'error'], match: ({ real }) => Boolean(real.timeout) },
  { id: 'D-007', engine: 'current', aspects: ['out', 'error', 'states'],
    match: ({ program, diff, mine }) => fnDecls(program.code).some(f => new RegExp(`'${f}'|^0:${f}=`, 'm').test(`${mine.error?.message ?? ''}\n${diff.states?.real ?? ''}`)) },
  { id: 'D-008', engine: 'current', aspects: ['out', 'states'],
    match: ({ diff }) => /empty/.test(`${diff.states?.real ?? ''}${diff.out?.real ?? ''}`) },
  { id: 'D-009', engine: 'current', aspects: ['out', 'states'], match: ({ program }) => uses(program.code, /\bclass\s+\w+\s+extends\b/) },
  { id: 'D-010', engine: 'current', aspects: ['out', 'error', 'states'], match: ({ program }) => uses(program.code, /\b(async|await|setTimeout|Promise)\b/) },
  { id: 'D-012', engine: 'current', aspects: ['out', 'error', 'states'],
    match: ({ program, mine }) => !/^\s*(['"])use strict\1/.test(program.code)
      // 宣言していない変数への代入、または function の中の this（クラスの中はいつも strict なので除く）
      && (/^未定義の変数への代入/.test(mine.error?.message ?? '') || (/\bfunction\b[^]*?\bthis\b/.test(program.code) && !/\bclass\b/.test(program.code))) },
  // 新しい JS 版（Phase 2〜）
  { id: 'D-006', engine: 'next', aspects: ['out', 'error'], match: ({ real }) => Boolean(real.timeout) },
  { id: 'D-013', engine: 'next', aspects: ['out', 'error', 'states'], match: ({ mine }) => mine.error?.name === 'UnsupportedError' },
];

/**
 * 違いのそれぞれ（out・error・states）に当たる番号
 * @param {Case} c
 * @param {'current'|'next'} engine
 * @returns {{ aspect: string, ids: string[] }[]} 違いのある所ごと。ids が空なら、まだ一覧にない違い
 */
export function classify(c, engine) {
  const out = [];
  for (const aspect of ['out', 'error', 'states']) {
    if (!c.diff[aspect]) continue;
    out.push({ aspect, ids: KNOWN.filter(k => k.engine === engine && k.aspects.includes(aspect) && k.match(c)).map(k => k.id) });
  }
  return out;
}
