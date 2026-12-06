/**
 * environment.js — 新しいエンジンのスコープ（ADR-102）
 *
 * 共通コアの Scope に、JS の規則（const・まだ初期化していない let／const（TDZ）・var の行き先・strict のモード・this）を足す。
 * 変数の写し（Recorder）は bindings を見るので、bindings には利用者が宣言した名前だけを置く
 * （組み込み（Math など）と、strict でないモードで宣言せずに代入した名前は、グローバルのオブジェクトの側に置く）。
 */
import { Scope } from '../core/index.js';

/** まだ初期化していない let・const・class（TDZ）の印。比べる道具（tests/tools/repr.js）は説明 'TDZ' で見分ける */
export const TDZ = Symbol('TDZ');

export class Env extends Scope {
  /**
   * @param {Env|null} parent
   * @param {'global'|'function'|'block'} kind
   * @param {{ strict?: boolean, thisValue?: any, arrow?: boolean }} [opts]
   *   関数のスコープ（kind 'function'）は this を持つ。アロー関数は持たない（外の this を使う）
   */
  constructor(parent = null, kind = 'block', opts = {}) {
    super(parent, kind);
    this.strict = opts.strict ?? parent?.strict ?? false;
    this.consts = null;   // Set<string>（const の名前）
    this.hasThis = (kind === 'function' && !opts.arrow) || kind === 'global';
    this.thisValue = opts.thisValue;
  }

  /** 名前を持つスコープ（なければ null） */
  lookup(name) {
    for (let e = this; e; e = e.parent) if (e.bindings.has(name)) return e;
    return null;
  }

  /** var・関数の宣言の行き先（いちばん近い関数かグローバルのスコープ） */
  varScope() {
    let e = this;
    while (e.kind === 'block') e = e.parent;
    return e;
  }

  /** this を持つスコープ（アロー関数・ブロックは外をたどる） */
  thisScope() {
    let e = this;
    while (!e.hasThis) e = e.parent;
    return e;
  }

  declareConst(name, value) {
    this.define(name, value);
    (this.consts ??= new Set()).add(name);
  }

  isConst(name) {
    return this.consts?.has(name) ?? false;
  }
}
