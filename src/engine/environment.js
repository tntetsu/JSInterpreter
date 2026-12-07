/**
 * environment.js — 新しいエンジンのスコープ（ADR-102）
 *
 * 共通コアの Scope に、JS の規則（const・まだ初期化していない let／const（TDZ）・var の行き先・strict のモード・this）を足す。
 * 変数の写し（Recorder）は bindings を見るので、bindings には利用者が宣言した名前だけを置く
 * （組み込み（Math など）と、strict でないモードで宣言せずに代入した名前は、グローバルのオブジェクトの側に置く）。
 */
import { Scope, deepClone } from '../core/index.js';

const defaultClone = (v, seen) => deepClone(v, seen);

/** まだ初期化していない let・const・class（TDZ）の印。比べる道具（tests/tools/repr.js）は説明 'TDZ' で見分ける */
export const TDZ = Symbol('TDZ');

export class Env extends Scope {
  /**
   * @param {Env|null} parent
   * @param {'global'|'function'|'block'} kind
   * @param {{ strict?: boolean, thisValue?: any, arrow?: boolean, showThis?: boolean, hidden?: boolean }} [opts]
   *   関数のスコープ（kind 'function'）は this を持つ。アロー関数は持たない（外の this を使う）
   */
  constructor(parent = null, kind = 'block', opts = {}) {
    super(parent, kind);
    this.strict = opts.strict ?? parent?.strict ?? false;
    this.consts = null;   // Set<string>（const の名前）
    this.hasThis = (kind === 'function' && !opts.arrow) || kind === 'global';
    this.thisValue = opts.thisValue;
    this.showThis = opts.showThis ?? false;
    this.hidden = opts.hidden ?? false;   // 変数の写しに名前を出さない（クラスの中の名前のスコープ）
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

  /**
   * 変数の写しに this を見せるか：オブジェクトを受け手にして呼んだ関数（メソッド・コンストラクター。opts.showThis）のスコープだけ。
   * 今の JS 版の画面と同じく、メソッドの中で受け手のオブジェクトを変数のビュー・オブジェクトの図に出す
   * （本物の DevTools もローカルのスコープに this を出す）。ふつうの関数・アロー関数・super(...) の前は出さない（ADR-106 の決定 14）
   */
  get shownThis() {
    const v = this.thisValue;
    return this.showThis && this.hasThis && v !== null && typeof v === 'object';
  }

  snapshotOwn(seen = new WeakMap(), clone = defaultClone) {
    const own = this.hidden ? {} : super.snapshotOwn(seen, clone);
    return this.shownThis ? { this: clone(this.thisValue, seen), ...own } : own;
  }

  snapshotFrom(inner, seen = new WeakMap(), clone = defaultClone) {
    const frame = super.snapshotFrom(inner, seen, clone);
    return this.shownThis ? { this: clone(this.thisValue, seen), ...frame } : frame;
  }

  declareConst(name, value) {
    this.define(name, value);
    (this.consts ??= new Set()).add(name);
  }

  isConst(name) {
    return this.consts?.has(name) ?? false;
  }
}
