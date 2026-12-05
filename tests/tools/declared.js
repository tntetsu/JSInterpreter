/**
 * declared.js — いちばん外で宣言した名前（var・function は本物ではグローバルのオブジェクトの物になるので、その名前だけを読む）
 */
import { parse } from '../../src/engine/parse.js';

/** いちばん外の var・function の名前（構文エラーなら null） */
export function topLevelGlobals(src) {
  return topLevelNames(src)?.globals ?? null;
}

/** いちばん外で宣言した名前：globals（var・function）と lexical（let・const・class）。構文エラーなら null */
export function topLevelNames(src) {
  let ast;
  try { ast = parse(src); } catch { return null; }
  const names = new Set();
  const pattern = (p) => {
    if (!p) return;
    if (p.type === 'Identifier') names.add(p.name);
    else if (p.type === 'ArrayPattern') p.elements.forEach(pattern);
    else if (p.type === 'ObjectPattern') p.properties.forEach(q => pattern(q.type === 'RestElement' ? q.argument : q.value));
    else if (p.type === 'AssignmentPattern') pattern(p.left);
    else if (p.type === 'RestElement') pattern(p.argument);
  };
  const walk = (n) => {   // var は関数の中でなければ、ブロック・ループの中でもいちばん外の物
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (/Function/.test(n.type ?? '') || n.type === 'ClassBody') return;
    if (n.type === 'VariableDeclaration' && n.kind === 'var') n.declarations.forEach(d => pattern(d.id));
    for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'end' && k !== 'range') walk(n[k]);
  };
  for (const s of ast.body) if (s.type === 'FunctionDeclaration') names.add(s.id.name);
  walk(ast.body);
  const lexical = new Set();
  for (const s of ast.body) {
    if (s.type === 'ClassDeclaration') lexical.add(s.id.name);
    if (s.type === 'VariableDeclaration' && s.kind !== 'var') {
      const before = new Set(names);
      s.declarations.forEach(d => pattern(d.id));
      for (const n of names) if (!before.has(n)) { lexical.add(n); names.delete(n); }
    }
  }
  return { globals: [...names].sort(), lexical: [...lexical].sort() };
}
