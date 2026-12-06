/**
 * state-changes.js — エンジンのトレースから、変数の状態の変化の列を作る（本物の側は node-oracle.js の nodeStates。ADR-103）
 *
 * 形は本物の側と同じ「深さ:変数名=値」（深さは関数の呼び出しの深さ。いちばん外が 0）。値の書き方は repr.js。
 * 記録する時点は、本物（node:inspector の stepInto）が止まる所に合わせる（stopPoints）：
 *   文の始まり（ブロック・関数とクラスの宣言を除く）、for の条件と更新の式、while・do…while の条件の enter、
 *   strict でないモードで、ブロックの中の関数の宣言を var の側に写す所（Annex B。本物は写す代入で止まる。中かっこのない if の中は止まらない）、
 *   フレームの最初と最後のイベント（本物は関数の閉じかっこでも止まる）、トレースの最後。
 * その時点で、いまのフレームの変数を見て、そのフレームで前に記録した値から変わったものを出す
 * （1 つの文の途中の値（交換の途中など）は記録しない。本物も文の途中では止まらない）。
 * 比べる変数は、そのフレームの物だけ（取り込んだ外の変数・this・arguments・まだ初期化していないもの（TDZ）は除く）。
 * いちばん外では、ブロックの変数と、プログラムが宣言したグローバルの名前（組み込みは除く）。
 */
import { repr } from './repr.js';
import { annexBDeclarations } from '../../src/engine/interpreter.js';

const NOT_STOPS = new Set(['BlockStatement', 'FunctionDeclaration', 'ClassDeclaration', 'EmptyStatement']);

/** 本物が止まる所（「nodeType@行:桁」の集合）。ast は ESTree（src/engine/parse.js） */
export function stopPoints(ast) {
  const stops = new Set();
  const at = (n) => n && stops.add(`${n.type}@${n.loc.line}:${n.loc.column}`);
  const annexB = annexBDeclarations(ast);
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (typeof n.type !== 'string') return;
    if ((/Statement$/.test(n.type) || n.type === 'VariableDeclaration') && !NOT_STOPS.has(n.type)) at(n);
    if (annexB.has(n)) at(n);
    if (n.type === 'IfStatement') {   // if (x) function f() {} は、写しても本物は止まらない
      for (const c of [n.consequent, n.alternate]) if (c?.type === 'FunctionDeclaration') annexB.delete(c);
    }
    if (n.type === 'ForStatement') { at(n.test); at(n.update); }
    if (n.type === 'WhileStatement' || n.type === 'DoWhileStatement') at(n.test);
    for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'end' && k !== 'range') walk(n[k]);
  };
  walk(ast);
  return stops;
}

/**
 * @param {object[]} trace 今の JS 版（JSDebugger）と同じ形のトレース
 * @param {{ globals: string[], lexical: string[] }} names いちばん外で宣言した名前（declared.js の topLevelNames）
 * @param {Set<string>} [stops] 記録する時点（stopPoints）。省くと、すべてのイベントで記録する
 * @returns {string[]}
 */
export function stateChanges(trace, names, stops = null) {
  const top = new Set([...names.globals, ...names.lexical]);
  // 呼び出しの深さごとのフレーム：{ prev: 変数名 → 最後に記録した値, end: 関数の本体の exit のイベントの番号 }
  // 深くなったら新しいフレーム。本体の exit を過ぎて同じ深さに来たら、別の呼び出し（組み込みから続けて呼ばれた関数）
  const frames = [{ prev: new Map(), end: Infinity }];
  const out = [];
  for (let i = 0; i < trace.length; i++) {
    const ev = trace[i];
    const depth = ev.callDepth;
    frames.length = Math.min(frames.length, depth + 1);
    if (frames.length === depth + 1 && i > frames[depth].end) frames.length = depth;
    const entered = frames.length < depth + 1 || i === 0;
    while (frames.length < depth + 1) frames.push({ prev: new Map(), end: ev.matchIdx ?? Infinity });
    const next = trace[i + 1];
    const leaving = !next || next.callDepth < depth || i === frames[depth].end;
    if (stops && !entered && !leaving && !(ev.phase === 'enter' && stops.has(`${ev.nodeType}@${ev.loc.line}:${ev.loc.column}`))) continue;
    let vars;
    if (depth === 0) {
      vars = {};
      const scopes = ev.env ?? [];
      scopes.forEach((sc, i) => {
        for (const [k, v] of Object.entries(sc ?? {})) {
          if (k in vars) continue;
          if (i === scopes.length - 1 && !top.has(k)) continue;   // グローバル：プログラムが宣言した名前だけ
          vars[k] = v;
        }
      });
    } else {
      vars = ev.frameEnvs?.at(-1) ?? {};
    }
    const p = frames[depth].prev;
    for (const name of Object.keys(vars).sort()) {
      if (name === 'this' || name === 'arguments') continue;
      const v = repr(vars[name]);
      if (v === '<TDZ>') continue;
      if (p.get(name) !== v) out.push(`${depth}:${name}=${v}`);
      p.set(name, v);
    }
  }
  return out;
}
