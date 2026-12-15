/**
 * opaque.js — 中を調べてはいけない値の印（言語非依存の共通コア）
 *
 * 値をホストの値そのもので持つ言語（JS）の Proxy は、プロトタイプを見る・instanceof で調べるだけで利用者の罠（getPrototypeOf など）が動き、
 * 取り消した Proxy では TypeError が出る。素の JS には、罠を呼ばずに Proxy を見分ける方法がないので、作った側（評価器）が登録する。
 * 登録を見るのは WeakSet の has だけなので、罠は動かない。登録しない言語の振る舞いは変わらない。
 * 変数の写し（Recorder の options.clone）は言語の側で、登録した値の代わりになる写しを作ること（共通の写し・写しの共有は、登録した値を特別に扱わない）。
 */
const OPAQUE = new WeakSet();

/**
 * 中を調べてはいけない値として登録する
 * @template T
 * @param {T} v オブジェクトか関数
 * @returns {T} 渡した値
 */
function markOpaque(v) {
  OPAQUE.add(v);
  return v;
}

/** 中を調べてはいけない値か（値には触らない） */
const isOpaque = (v) => OPAQUE.has(v);

export { markOpaque, isOpaque };
