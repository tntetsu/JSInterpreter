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
/** 行のコメントを除いたコード（D-015〜017 の見分け方。コメントに書いた名前で当てない） */
const codeOnly = (code) => code.replace(/(^|[^:\\])\/\/.*$/gm, '$1');
/** タグ付きテンプレート（名前・閉じかっこの直後の、開く側の ` 。前にある ` の数が偶数なら開く側） */
const tagged = (code) => [...code.matchAll(/[\w$)\]]`/g)].some(m => (code.slice(0, m.index + 1).match(/`/g) ?? []).length % 2 === 0);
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
  // クラスの読めない・扱わない書き方（フィールド・#private・ゲッター／セッター・静的ブロック・super.m()・Error を継ぐ・名前付きのクラス式）
  { id: 'D-009', engine: 'current', aspects: ['out', 'error', 'states'],
    match: ({ program }) => uses(program.code, /\bclass\b/)
      && uses(program.code, /#[A-Za-z_$]|\b(get|set)\s+[\w$]+\s*\(|\bstatic\s*\{|\bsuper\.|\bextends\s+Error\b|=\s*class\s+[\w$]+|^\s*(static\s+)?[\w$]+\s*(=(?![=>])|;)/m) },
  { id: 'D-010', engine: 'current', aspects: ['out', 'error', 'states'], match: ({ program }) => uses(program.code, /\b(async|await|setTimeout|Promise)\b/) },
  { id: 'D-012', engine: 'current', aspects: ['out', 'error', 'states'],
    match: ({ program, mine }) => !/^\s*(['"])use strict\1/.test(program.code)
      // 宣言していない変数への代入、または function の中の this（クラスの中はいつも strict なので除く）
      && (/^未定義の変数への代入/.test(mine.error?.message ?? '') || (/\bfunction\b[^]*?\bthis\b/.test(program.code) && !/\bclass\b/.test(program.code))) },
  // ジェネレーター（function*・yield・yield*）と、利用者の書いた反復子（[Symbol.iterator]）
  { id: 'D-015', engine: 'current', aspects: ['out', 'error', 'states'], match: ({ program }) => uses(codeOnly(program.code), /\bfunction\s*\*|\byield\b|\bSymbol\.iterator\b/) },
  // 読めない構文：switch・ラベル・正規表現のリテラル・タグ付きテンプレート・BigInt のリテラル・new.target・オブジェクトの get／set（クラスのものは D-009）
  // （構文は、今の JS 版が字句・構文のエラーで止まったときだけ。オブジェクトの get／set は読めるが実行で TypeError になる）
  { id: 'D-016', engine: 'current', aspects: ['out', 'error', 'states'],
    match: ({ program, mine, real }) => {
      const code = codeOnly(program.code);
      const syntax = /^(Parse|Lex)Error$/.test(mine.error?.name ?? '') && real.error?.name !== 'SyntaxError'
        && (uses(code, /\bswitch\s*\(|^\s*[A-Za-z_$][\w$]*\s*:\s*(for|while|do)\b|\b\d+n\b|\bnew\.target\b|(^|[=(,:;!&|?{}[]|\breturn)\s*\/(?![/*])/m) || tagged(code));
      return syntax || (!uses(code, /\bclass\b/) && uses(code, /\b(get|set)\s+[\w$]+\s*\(/));
    } },
  // 関数の仕組みと組み込みの足りない所：arguments・call／apply／bind・関数の prototype・globalThis・BigInt・?. の呼び出しの短絡
  { id: 'D-017', engine: 'current', aspects: ['out', 'error', 'states'],
    match: ({ program }) => uses(codeOnly(program.code), /\barguments\b|\.(call|apply|bind)\(|\.prototype\.[\w$]+\s*=|\bglobalThis\b|\bBigInt\b|\?\.\s*[\w$]*\s*\(/) },
  // 標準入力（require('fs')・require('readline')。今の JS 版には require がない。P7-010・P7-011）
  { id: 'D-023', engine: 'current', aspects: ['out', 'error', 'states'], match: ({ program }) => uses(codeOnly(program.code), /\brequire\s*\(\s*['"](node:)?(fs|readline)['"]/) },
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
