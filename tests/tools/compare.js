/**
 * compare.js — 1 本のプログラムを、本物の Node と、エンジン（今の JS 版・新しい JS 版）で動かして比べる（ADR-103）
 *
 * 比べるもの：
 * - out：console の出力（level と文面）。process.stdout.write は level 'write'
 * - error：捕まえなかった例外の名前・英語の文面・行（今の JS 版は日本語の文面なので、文面の違いは D-002 にまとめる）
 * - states：変数の状態の変化の列（node-oracle.js の nodeStates と state-changes.js）。本物が止まる回数の上限を
 *   超えたら、短いほうの長さまでを比べる
 */
import { runNodeReal, nodeStates } from './node-oracle.js';
import { stateChanges, stopPoints } from './state-changes.js';
import { parse } from '../../src/engine/parse.js';
import { topLevelNames } from './declared.js';

/** 比べない理由（比べないプログラムなら文字列） */
export function skipReason(program) {
  if (program.options?.dom) return 'DOM を使う（本物は Chrome が要る。後に回す）';
  if (program.options?.maxSteps) return '終わらない（ステップ数の上限の確かめ）';
  return null;
}

/** 2 つの列の最初の違い（同じなら null） */
export function firstDiff(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return { index: i, mine: a[i] ?? '（なし）', real: b[i] ?? '（なし）' };
  }
  return null;
}

const logLine = (l) => (l.level === 'log' ? l.text : `[${l.level}] ${l.text}`);

/**
 * @param {{ name: string, code: string, stdin?: string }} program stdin：標準入力（本物にもエンジンにも渡す。P7-010）
 * @param {(src: string, opts: { stdin?: string }) => { logs: object[], error: object|null, trace: object[] }} run エンジン（current-js.js の runCurrent など）
 * @returns {{ out: object|null, error: object|null, states: object|null, real: object, mine: object }}
 *   それぞれ違いがなければ null。違えば { mine, real }（states は firstDiff の形）
 */
export function compareProgram(program, run) {
  const { stdin } = program;
  const real = runNodeReal(program.code, { stdin });
  const mine = run(program.code, { stdin });
  const outMine = mine.logs.map(logLine), outReal = real.logs.map(logLine);
  const out = firstDiff(outMine, outReal);
  const errKey = (e) => (e ? `${e.name ?? ''}: ${e.message} (${e.line ?? '?'} 行)` : 'なし');
  const error = errKey(mine.error) === errKey(real.error) ? null : { mine: errKey(mine.error), real: errKey(real.error) };
  let states = null;
  const names = topLevelNames(program.code);
  if (names && !real.timeout) {
    const ns = nodeStates(program.code, names.globals, { stdin });
    if (ns.timeout) return { out, error, states: null, statesSkipped: '本物の 1 歩ずつの実行が時間内に終わらない', real, mine };
    const es = stateChanges(mine.trace, names, stopPoints(parse(program.code)));
    const n = ns.truncated ? Math.min(ns.changes.length, es.length) : Infinity;
    states = firstDiff(es.slice(0, n), ns.changes.slice(0, n));
    if (states) states.context = { mine: es.slice(Math.max(0, states.index - 3), states.index + 2), real: ns.changes.slice(Math.max(0, states.index - 3), states.index + 2) };
  }
  return { out, error, states, statesSkipped: names ? null : '構文エラー', real, mine };
}
