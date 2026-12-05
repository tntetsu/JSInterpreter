/**
 * ast-diff.mjs — 新しいエンジンの AST（src/engine/parse.js）と acorn の AST を、位置の欄を除いて比べる
 */
import * as acorn from 'acorn';
import { parse } from '../../src/engine/parse.js';

const DROP = new Set(['loc', 'end', 'start', 'range']);
export function norm(v) {
  if (typeof v === 'bigint') return `${v}n`;
  if (v instanceof RegExp) return String(v);
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) if (!DROP.has(k)) o[k] = norm(v[k]);
    return o;
  }
  return v;
}

/** 最初に違う所の道筋と、両方の値。同じなら null */
export function firstDiff(a, b, path = '') {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) return { path, a, b };
  if (a && typeof a === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) { const d = firstDiff(a[k], b[k], `${path}.${k}${a.type ? `(${a.type})` : ''}`); if (d) return d; }
    return null;
  }
  return a === b ? null : { path, a, b };
}

/** { ok, diff, mine, ref, error } */
export function compare(src) {
  let ref, mine;
  try { ref = norm(acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script' })); } catch (e) { ref = { error: e.message }; }
  try { mine = norm(parse(src)); } catch (e) { mine = { error: `${e.name}: ${e.messageEn ?? e.message}` }; }
  if (ref.error || mine.error) return { ok: !!ref.error && !!mine.error, ref, mine, diff: { path: 'error', a: mine.error, b: ref.error } };
  const diff = firstDiff(mine, ref);
  return { ok: !diff, diff, mine, ref };
}
