/**
 * proxy.js — Proxy と Proxy.revocable（ADR-107 の B6・P7-009）
 *
 * 中身はホストの Proxy。罠（ハンドラーのメソッド）は利用者の関数（評価器が作るホストの関数）なので、
 * ホストが本物と同じ順・回数で呼び、呼ばれた罠は入れ子の drive で記録される。罠の約束（invariant）の誤りもホストが投げる（文面は本物と同じ）。
 *
 * 作った Proxy は表（PROXIES）に、もと（target）と取り消したかを覚える。console.log の書き方（inspect.js）・
 * 変数の写し（debugger.js）・値の種類（values.js）は、表でもとを見て、罠を呼ばない（本物の util.inspect も showProxy なしでは、もとを書く）。
 * ブラウザには util.types.isProxy がないので、表で見分ける。
 */

import { markOpaque } from '../core/index.js';

const HostProxy = globalThis.Proxy;

/** Proxy → { target, revoked } */
const PROXIES = new WeakMap();

/**
 * 値が Proxy なら、罠を呼ばずに見る物：取り消した Proxy は { revoked: true }、ほかは { revoked: false, target }（Proxy の Proxy はたどる）。
 * Proxy でなければ null
 * @param {any} v
 */
export function proxyInfo(v) {
  let rec = PROXIES.get(v);
  if (rec === undefined) return null;
  for (;;) {
    if (rec.revoked) return { revoked: true };
    const inner = PROXIES.get(rec.target);
    if (inner === undefined) return { revoked: false, target: rec.target };
    rec = inner;
  }
}

/**
 * 罠を呼ばずに、Proxy のじかのもと（target）とハンドラー（%o の Proxy [ もと, ハンドラー ]）。取り消した Proxy は { revoked: true }。Proxy でなければ null
 * @param {any} v
 */
export function proxyDetails(v) {
  const rec = PROXIES.get(v);
  if (rec === undefined) return null;
  return rec.revoked ? { revoked: true } : { revoked: false, target: rec.target, handler: rec.handler };
}

/**
 * 罠を呼ばずに、Proxy のいちばん内側のもと（取り消しても覚えている）。Proxy でなければ v のまま。
 * Proxy が new・呼び出しできるかは、もとで決まる（本物の [[Construct]]・[[Call]] も、作ったときのもとで決まる）
 * @param {any} v
 */
export function innermostTarget(v) {
  for (let rec = PROXIES.get(v); rec !== undefined; rec = PROXIES.get(v)) v = rec.target;
  return v;
}

/**
 * プロトタイプの鎖を罠を呼ばずにたどり、key への代入を決める最初の set の罠を持つ Proxy があるか（strict で代入が false になったときの文面を決める）。
 * 罠のない Proxy は、もとに進む。データ・アクセサーのプロパティを持つ物で止まる
 * @param {any} obj
 * @param {PropertyKey} key
 */
export function hasSetTrapOnChain(obj, key) {
  for (let o = obj; o !== null;) {
    const rec = PROXIES.get(o);
    if (rec !== undefined) {
      if (rec.handler.set !== undefined && rec.handler.set !== null) return true;
      o = rec.target;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(o, key)) return false;
    o = Object.getPrototypeOf(o);
  }
  return false;
}

/**
 * 値が Proxy か、プロトタイプの鎖に Proxy がある物か（罠を呼ばずにたどる）。instanceof・isPrototypeOf は鎖の Proxy の
 * getPrototypeOf の罠を呼ぶので、評価器の内側の見分け（合図か・例外か）の前にこれで除く（P7-009）
 * @param {any} v
 */
export function touchesProxy(v) {
  for (let o = v; o !== null && (typeof o === 'object' || typeof o === 'function'); o = Object.getPrototypeOf(o)) {
    if (PROXIES.has(o)) return true;
  }
  return false;
}

/**
 * 罠を呼ばない Object.getPrototypeOf（o は Proxy でない物）。鎖の次が Proxy なら、そのもと（取り消した Proxy は null）を代わりに返す。
 * 変数の写し・値の種類の判定が、鎖に Proxy がある物（Object.create(p)）で罠を呼ばないようにする（P7-009）
 * @param {object} o
 */
export function protoNoTrap(o) {
  const p = Object.getPrototypeOf(o);
  const proxy = proxyInfo(p);
  if (proxy === null) return p;
  return proxy.revoked ? null : proxy.target;
}

/**
 * proto が v のプロトタイプの鎖にあるか（Object.prototype.isPrototypeOf と同じ。鎖の Proxy は、もとに置き換えてたどり、罠を呼ばない）
 * @param {object} proto
 * @param {any} v
 */
export function inChainNoTrap(proto, v) {
  if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return false;
  for (let p = protoNoTrap(v); p !== null; p = protoNoTrap(p)) if (p === proto) return true;
  return false;
}

/**
 * 鎖に Proxy がある物に、共通コアの「中を調べてはいけない値」の印を付ける（駆動役・記録役が instanceof・isPrototypeOf で罠を呼ばない）。
 * 印のない値を返す所（ホストの関数の答え・__proto__ のあるオブジェクトのリテラル）で呼ぶ（P7-009）
 * @param {any} v
 * @returns {any} v
 */
export function markIfTouchesProxy(v) {
  if (v !== null && (typeof v === 'object' || typeof v === 'function') && touchesProxy(v)) markOpaque(v);
  return v;
}

/** 評価器のグローバルの Proxy（実行ごとに作る。表はモジュールで 1 つ） */
export function makeProxyConstructor() {
  const remember = (proxy, target, handler) => {
    const rec = { target, handler, revoked: false };
    PROXIES.set(proxy, rec);
    markOpaque(proxy);   // 共通コアにプロトタイプを見させない
    return rec;
  };
  const revocable = {
    revocable(target, handler) {
      const r = HostProxy.revocable(target, handler);
      const rec = remember(r.proxy, target, handler);
      const hostRevoke = r.revoke;
      // 本物の revoke と同じく、名前のない、new で呼べない関数
      r.revoke = (() => () => { rec.revoked = true; hostRevoke(); })();
      return r;
    },
  }.revocable;
  return new HostProxy(HostProxy, {
    construct(T, args, newTarget) {
      const proxy = Reflect.construct(T, args, newTarget);
      remember(proxy, args[0], args[1]);
      return proxy;
    },
    get(T, key, receiver) {
      return key === 'revocable' ? revocable : Reflect.get(T, key, receiver);
    },
  });
}
