/**
 * repr.js — 変数の値を、比べるための短い文字列にする（ADR-103 の「変数の状態の変化」）
 *
 * 本物の側（node-oracle.js。node:inspector の Runtime.callFunctionOn で、止まっているプログラムの中で動かす）と、
 * エンジンの側（state-changes.js。トレースの写しの値）で同じ関数を使う。そのため、この関数は外の名前を使わない
 * （関数の文字列を本物の側へ送る）。エンジンの写しの値（今の JS 版の `__type__` の箱）もここで見分ける。
 *
 * 書き方：数・真偽・null・undefined はそのまま、文字列は JSON、関数とクラスは <function>、配列は [ … ]、
 * オブジェクトは { k: v }（クラスのインスタンスは「クラス名 { … }」）、Promise は <Promise>、深さ 3 から先は …。
 * getter・setter のプロパティは呼ばずに <accessor>（エンジンの写しの印 { __type__: 'Accessor' } も同じ。本物のデバッガーも呼ばずに (...) と見せる）
 */
export function repr(v, depth = 0) {
  const MAX = 50;
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  const t = typeof v;
  if (t === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (t === 'string') return JSON.stringify(v);
  if (t === 'boolean') return String(v);
  if (t === 'bigint') return `${v}n`;
  if (t === 'symbol') return v.description === 'TDZ' ? '<TDZ>' : String(v);
  if (t === 'function') return '<function>';
  const box = v.__type__;
  if (box === 'JSFunction' || box === 'JSClass' || box === 'NativeFunction') return '<function>';
  if (box === 'Accessor') return '<accessor>';
  // 新しい JS 版の写しの印は { __type__: 'Promise', state, value }（ADR-105 の決定 8）
  if (box === 'JSPromise' || box === 'Promise' || (typeof Promise === 'function' && v instanceof Promise)) return '<Promise>';
  if (depth >= 3) return '…';
  const items = (list) => {
    const s = list.slice(0, MAX).join(', ');
    return list.length > MAX ? `${s}, …` : s;
  };
  if (Array.isArray(v)) {
    const out = [];
    for (let i = 0; i < Math.min(v.length, MAX + 1); i++) out.push(i in v ? repr(v[i], depth + 1) : 'empty');
    return `[${items(out)}]`;
  }
  if (v instanceof Map) return `Map(${v.size})`;
  if (v instanceof Set) return `Set(${v.size})`;
  let name = '';
  if (box === '__instance__') name = v.__class__?.name ?? '';
  else if (!box) {
    const proto = Object.getPrototypeOf(v);
    if (proto && proto !== Object.prototype) name = proto.constructor?.name ?? '';
  }
  // readline の Interface は中身を比べない（本物は Node の内部の欄を多く持つ。エンジンは持たない。P7-011）
  if (name === 'Interface' && typeof v.question === 'function') return 'Interface {…}';
  // readline のモジュール（require('readline')）も中身を比べない（本物は createInterface のほかの関数も持つ。エンジンはまだ用意していない）
  if (!name && Object.prototype.hasOwnProperty.call(v, 'createInterface') && typeof v.createInterface === 'function') return '<readline>';
  const keys = Object.keys(v).filter(k => k !== '__type__' && k !== '__class__');
  const body = `{${keys.length ? ` ${items(keys.map(k => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    return `${k}: ${d && !('value' in d) ? '<accessor>' : repr(v[k], depth + 1)}`;
  }))} ` : ''}}`;
  return name ? `${name} ${body}` : body;
}
