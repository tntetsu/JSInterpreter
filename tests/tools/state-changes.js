/**
 * state-changes.js — エンジンのトレースから、変数の状態の変化の列を作る（本物の側は node-oracle.js の nodeStates。ADR-103）
 *
 * 形は本物の側と同じ「深さ:変数名=値」（深さは関数の呼び出しの深さ。いちばん外が 0）。値の書き方は repr.js。
 * 記録する時点は、本物（node:inspector の stepInto）が止まる所に合わせる（stopPoints）：
 *   文の始まり（ブロック・関数とクラスの宣言を除く）、for の条件と更新の式、while・do…while の条件の enter、
 *   strict でないモードで、ブロックの中の関数の宣言を var の側に写す所（Annex B。本物は写す代入で止まる。中かっこのない if の中は止まらない）、
 *   for…of・for…in の毎回の見出し（本物は次の値を取る前に左の変数の所で止まる。エンジンでは本体の exit）、
 *   フレームの最初と最後のイベント（本物は関数の閉じかっこでも止まる。いちばん外の最初のイベントは除く）、トレースの最後。
 * ジェネレーター（ADR-104 の決定 8）：再開したジェネレーターは、呼んだ所の上に積んだフレームとして数え（本物のスタックと同じ）、
 *   再開のたびに新しいフレームにする（本物も、yield の後は呼んだ側で止まり、そのフレームを外す）。再開した所（yield の式の exit）では
 *   記録しない（本物は yield の次の止まる所で初めて止まる）。配列のスプレッド（[...g]）と配列の分割代入（[a] = g）で動くジェネレーターは、
 *   本物（V8）の 1 歩ずつの実行が中に入らないので、その間のイベントは記録しない（stopPoints の返す集合の quiet）。
 * ジョブ（ADR-105。プログラムを終えた後のマイクロタスク・タイマー）：本物はいちばん外のフレームがなく、ジョブから動いた関数
 *   （then の関数・await の続き・タイマーの関数）を深さ 1 から数える。エンジンの await の続きの exit のイベントは、止まる前の深さ（callDepth）を
 *   持つので、ジョブの間の深さは呼び出しの積み重ね（callStack）の長さで数える。フレームは呼び出し（関数の名前・呼んだ所・引数）ごとで、
 *   ほかの呼び出しが動いた後に再開した async 関数は新しいフレーム（本物も、前と違う関数のフレームでは、覚えた値を持ち越さない）。
 *   再開した所（await の式の exit）では記録しない（ジェネレーターの yield と同じ）。本物は止まった所でだけスタックを比べるので、
 *   ジョブで再開した呼び出し（exit のイベントから始まる）は、次の止まる所に来るまでフレームを入れ替えない（P5-004）。
 *   同期の部分（やジョブ）で呼んで await で止まった呼び出しは、await の続きで再開したとき、止まる前のフレーム（覚えた値）に戻す
 *   （本物も同じ呼び出しのフレームのまま。新しいフレームにすると、await の前の値をもう一度出す。P5-010）。
 * 本物（V8）の止まり方の癖（P5-004）：for…of・for…in の見出し（本体の exit）では、let・const の左の変数はまだ初期化していない（次の回のスコープ）。
 *   async ジェネレーターの本体の終わり（閉じかっこ）では止まらない。
 * その時点で、いまのフレームの変数を見て、そのフレームで前に記録した値から変わったものを出す
 * （1 つの文の途中の値（交換の途中など）は記録しない。本物も文の途中では止まらない）。
 * 比べる変数は、そのフレームの物だけ（取り込んだ外の変数・this・arguments・まだ初期化していないもの（TDZ）は除く）。
 * いちばん外では、ブロックの変数と、プログラムが宣言したグローバルの名前（組み込みは除く）。
 */
import { repr } from './repr.js';
import { annexBDeclarations } from '../../src/engine/interpreter.js';

const NOT_STOPS = new Set(['BlockStatement', 'FunctionDeclaration', 'ClassDeclaration', 'EmptyStatement']);

const key = (n) => `${n.type}@${n.loc.line}:${n.loc.column}`;

/**
 * 本物が止まる所（enter で止まる「nodeType@行:桁」と、exit で止まる「exit:nodeType@行:桁」の集合）。ast は ESTree（src/engine/parse.js）。
 * 集合の quiet は、本物がジェネレーターの中に入らない繰り返しの、繰り返す値の式（「nodeType@行:桁」）
 */
export function stopPoints(ast) {
  const stops = new Set();
  const quiet = new Set();
  stops.quiet = quiet;
  // for…of・for…in の見出し（本体の exit）で、本物（V8）は次の回のスコープに入っていて、let・const の左の変数をまだ初期化していない（TDZ）と見せる
  const fresh = new Map();
  stops.fresh = fresh;
  // async ジェネレーターの本体の終わり（閉じかっこ）では、本物（V8）は止まらない（ふつうの関数・async 関数・ジェネレーターは止まる）
  const noEnd = new Set();
  stops.noEnd = noEnd;
  const at = (n) => n && stops.add(key(n));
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
    if (n.type === 'ForOfStatement' || n.type === 'ForInStatement') stops.add(`exit:${key(n.body)}`);
    if ((n.type === 'ForOfStatement' || n.type === 'ForInStatement') && n.left.type === 'VariableDeclaration' && n.left.kind !== 'var') {
      fresh.set(`exit:${key(n.body)}`, new Set(n.left.declarations.flatMap(d => patternNames(d.id))));
    }
    if (n.async && n.generator && n.body?.type === 'BlockStatement') noEnd.add(`exit:${key(n.body)}`);
    if (n.type === 'ArrayExpression') for (const e of n.elements) if (e?.type === 'SpreadElement') quiet.add(key(e.argument));
    if (n.type === 'VariableDeclarator' && n.id.type === 'ArrayPattern' && n.init) quiet.add(key(n.init));
    if (n.type === 'AssignmentExpression' && n.left.type === 'ArrayPattern') quiet.add(key(n.right));
    for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'end' && k !== 'range') walk(n[k]);
  };
  walk(ast);
  return stops;
}

/** 分割代入の形（宣言の左）が作る名前 */
function patternNames(p) {
  if (!p) return [];
  switch (p.type) {
    case 'Identifier': return [p.name];
    case 'ObjectPattern': return p.properties.flatMap(q => patternNames(q.type === 'RestElement' ? q.argument : q.value));
    case 'ArrayPattern': return p.elements.flatMap(patternNames);
    case 'AssignmentPattern': return patternNames(p.left);
    case 'RestElement': return patternNames(p.argument);
    default: return [];
  }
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
  // プログラム（同期の部分）の終わりのイベント。これより後はジョブ。新しい JS 版はイベントループを Program の exit の前に回すので、
  // エンジンが出す番号（runNext が添える trace.syncEnd。ADR-106 の決定 10）。今の JS 版は Program の exit
  // ジョブが 1 つも動かなかった（同期の部分のすぐ後が Program の exit の）ときは、今の JS 版と同じく Program の exit が終わり
  const exitIdx = trace[0]?.nodeType === 'Program' && trace[0].matchIdx >= 0 ? trace[0].matchIdx : Infinity;
  const programEnd = trace.syncEnd === undefined || exitIdx === trace.syncEnd + 1 ? exitIdx : trace.syncEnd;
  const depthOf = (j) => (j > programEnd ? trace[j].callStack.length : trace[j].callDepth);
  const callId = (c) => `${c.name}@${c.loc?.line}:${c.loc?.column}(${JSON.stringify(c.args)})`;
  let quietAbove = null;   // 本物が中に入らないジェネレーターの再開の間：この深さより深いイベントは飛ばす
  let resumed = null;   // ジョブで再開して、まだ止まる所に来ていない呼び出し（callStack の呼び出しの列）
  // 外したフレーム（呼び出しの列 → フレーム）。await で止まって外したフレームは、その呼び出しが await の続きで再開したときに
  // 同じフレームに戻す（本物（V8）は await の後も同じ呼び出しのフレームのまま止まり、覚えた値を持ち越す。P5-010）
  const suspended = new Map();
  const cut = (n) => {
    for (let j = n; j < frames.length; j++) if (frames[j].path) suspended.set(frames[j].path, frames[j]);
    frames.length = Math.min(frames.length, n);
  };
  for (let i = 0; i < trace.length; i++) {
    const ev = trace[i];
    // ジョブの後の Program の exit（新しい JS 版。ADR-106 の決定 10）は、本物の止まる所がない（本物はジョブの後にいちばん外のフレームに戻らない）
    if (i > programEnd && ev.nodeType === 'Program') continue;
    const depth = depthOf(i);
    if (quietAbove !== null) {
      if (depth > quietAbove) continue;
      quietAbove = null;
    }
    const before = trace[i - 1];
    if (stops?.quiet && before && depth > before.callDepth && (ev.flow ?? 1) !== (before.flow ?? 1)
      && before.phase === 'exit' && stops.quiet.has(key({ type: before.nodeType, loc: before.loc }))) {
      quietAbove = before.callDepth;
      continue;
    }
    cut(depth + 1);
    if (frames.length === depth + 1 && i > frames[depth].end) frames.length = depth;
    const job = i > programEnd;
    const stopKey = `${ev.phase === 'exit' ? 'exit:' : ''}${ev.nodeType}@${ev.loc.line}:${ev.loc.column}`;
    if (job) {   // ジョブの間：呼び出しが前と違う深さから上のフレームは、新しいフレーム
      const ids = ev.callStack.map(callId);
      let k = 1;
      while (k < frames.length && frames[k].id === ids[k - 1]) k++;
      // 本物は止まった所でだけスタックを比べる。再開した呼び出し（exit のイベントから始まる。新しく呼んだ関数は enter から始まり、
      // 本物も入った所で止まる）は、次の止まる所までフレームを入れ替えない（再開してすぐ終わった async ジェネレーターの for await の
      // 終わり、await の続きでほかの await に進んだ所など、本物が止まらない間に前のフレームが消えないように）
      const resumedKey = ids.join('>');
      if (k < frames.length && stops && !stops.has(stopKey) && trace[i + 1] && depthOf(i + 1) >= depth
        && (ev.phase === 'exit' || resumed === resumedKey)) {
        resumed = resumedKey;
        continue;
      }
      resumed = null;
      cut(k);
    }
    // ジェネレーターの再開（yield の式の exit から続く）は、本物では yield の次の止まる所で初めて止まる。入った所では記録しない
    // いちばん外は、本物と同じく最初の止まる所で初めて記録する（プログラムの始まりでは記録しない。本物はスクリプトを動かす前に
    // 止まるが、変数はまだ見えない。クラスの宣言では止まらないので、関数とクラスの宣言だけが続くと、まとめて記録する）
    // await の続き（await の式の exit から続く）も同じ（本物は、await の次の止まる所で初めて止まる）
    const awaited = ev.phase === 'exit' && ev.nodeType === 'AwaitExpression';
    const entered = frames.length < depth + 1 && !awaited && !(ev.phase === 'exit' && ev.nodeType === 'YieldExpression');
    // 流れが切り替わって入った（ジェネレーターを始めた・再開した）フレームは、深さが下がるまで同じフレーム
    // （next()・throw() で再開した所の最初のイベントは、yield の式の exit や catch の本体の enter で、関数の本体ではない）
    const switched = before && (ev.flow ?? 1) !== (before.flow ?? 1);
    // 例外で抜けたブロックは閉じるイベントがない（matchIdx が -1）。そのフレームは深さが下がるまで同じフレーム
    const end = ev.matchIdx == null || ev.matchIdx < 0 ? Infinity : ev.matchIdx;
    while (frames.length < depth + 1) {
      const path = frames.length > 0 && ev.callStack ? ev.callStack.slice(0, frames.length).map(callId).join('>') : null;
      // await の続きで再開した呼び出し（いまの深さのフレーム）は、await で外した同じ呼び出しのフレームの覚えた値を持ち越す
      const kept = awaited && frames.length === depth ? suspended.get(path) : undefined;
      frames.push({ prev: kept?.prev ?? new Map(), end: switched || job ? Infinity : end, id: job ? callId(ev.callStack[frames.length - 1]) : null, path });
    }
    const next = trace[i + 1];
    const leaving = !next || depthOf(i + 1) < depth || i === frames[depth].end;
    if (stops?.noEnd?.has(stopKey)) continue;
    if (stops && !entered && !leaving && !stops.has(stopKey)) continue;
    const tdz = stops?.fresh?.get(stopKey);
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
      if (name === 'this' || name === 'arguments' || tdz?.has(name)) continue;
      const v = repr(vars[name]);
      if (v === '<TDZ>') continue;
      if (p.get(name) !== v) out.push(`${depth}:${name}=${v}`);
      p.set(name, v);
    }
  }
  return out;
}
