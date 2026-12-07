/**
 * snapshot-sharing.js — 変わっていない変数の写しを、前のイベントと共有する（言語非依存の共通コア。ADR-018）
 *
 * Recorder はイベントごとに、見えている全フレームの変数を写す。再帰が深いと、写しの量が深さの 2 乗で増える
 * （GoVisualizer の sum(1000) で 1.9 GB）。ここでは、今までどおり新しく写したうえで、元の物（変数が指す配列・構造体など）ごとに
 * 前のイベントの写しと中身を比べ、同じなら前の写しを使う（新しい写しは捨てる）。フレームの変数の表・配列も同じ。
 *
 * 守ること：
 * - 写しの中身（JSON にしたときの形）は、共有しないときとまったく同じ
 * - 1 つのイベントの中で、同じ元の物を指す変数は同じ写しを指す（共通コアの seen の約束）。中の物が変わったら、
 *   それを含む物も「変わった」として新しい写しを使う（入れ子・循環も、依存をたどって決める）
 * - 写しは書き換えない前提（TraceDebugger・画面は読むだけ）。共有した写しは、いくつものイベントから指される
 * - clone が参照のまま残す値（関数の値・__type__ のないクラスの物。deepClone と同じ判定）は、同じ物かどうかだけで比べ、
 *   中には入らない（中身が同じ別の物を「同じ」としない。元の物を書き換えない）
 * - 凍結された写し（Python の tuple など）は付け替えられないので、新しく使うときは中の物も新しい写しのままにする
 *
 * 使い方：seen に Map を渡して写し（元の物 → 写し が Map に残る）、share() に渡す。Recorder が使う（options.share）。
 * GoVisualizer で作って確かめた（GoVisualizer の ADR-005「書き換えの結果」、台帳 XR-016）
 */
/** clone が写さずに参照のまま残す値か（clone.js の deepClone と同じ判定。配列は写す） */
function keptByReference(v) {
  if (Array.isArray(v)) return false;
  if (v.__type__ === 'JSFunction' || v.__type__ === 'JSClass') return true;
  const proto = Object.getPrototypeOf(v);
  return proto !== Object.prototype && proto !== null && !('__type__' in v);
}

export class SnapshotSharer {
  constructor() {
    /** 元の物 → 正の写し（最後に記録したもの） */
    this.canon = new WeakMap();
    /** 正の写し → 元の物 */
    this.origin = new WeakMap();
  }

  /**
   * 新しく作った写しを、前のイベントと共有できる所は共有した形にする
   * @param {Map} seen   元の物 → 新しい写し（このイベントのために clone が作ったもの）
   * @param {{ env: object[], frameEnvs: object[], globalBlockVars: object }} fresh  新しい写し
   * @param {object|undefined} prev  前のイベント（TraceEvent）
   * @param {any} [value]  exit の値の写し（同じ seen で作ったもの）
   * @returns {{ env, frameEnvs, globalBlockVars, value }}
   */
  share(seen, fresh, prev, value) {
    const freshOrigin = new Map();
    for (const [live, c] of seen) if (c !== live && c && typeof c === 'object') freshOrigin.set(c, live);

    // 1. 元の物ごとに、前の写しと浅く比べる（中の物は「同じ元の物か」だけ見て、依存として覚える）
    const cand = new Map();   // 元の物 → 依存する元の物の列
    for (const [live, c] of seen) {
      const p = this.canon.get(live);
      if (p === undefined || p === c || !freshOrigin.has(c)) continue;
      const deps = [];
      if (this.#sameShape(c, p, deps, freshOrigin)) cand.set(live, deps);
    }
    // 2. 依存する物が 1 つでも変わっていたら、それも変わった（変わらなかった物の集まりの最大を求める）
    const same = new Set(cand.keys());
    const users = new Map();
    for (const [live, deps] of cand) for (const d of deps) { if (!users.has(d)) users.set(d, []); users.get(d).push(live); }
    const bad = [];
    const settle = () => {
      while (bad.length) {
        const live = bad.pop();
        if (!same.delete(live)) continue;
        for (const u of users.get(live) ?? []) if (same.has(u)) bad.push(u);
      }
    };
    for (const [live, deps] of cand) if (deps.some(d => !cand.has(d))) bad.push(live);
    settle();
    // 凍結された写しを新しく使うときは、中の物を付け替えられないので、中の物も新しい写しのまま（変わったことにする）
    for (let again = true; again;) {
      again = false;
      for (const [live, c] of seen) {
        if (same.has(live) || !freshOrigin.has(c) || !Object.isFrozen(c)) continue;
        for (const k of Object.keys(c)) {
          const l2 = c[k] && typeof c[k] === 'object' ? freshOrigin.get(c[k]) : undefined;
          if (l2 !== undefined && same.has(l2)) { bad.push(l2); again = true; }
        }
      }
      settle();
    }
    const result = (live) => (same.has(live) ? this.canon.get(live) : seen.get(live));
    // 3. 新しい写しを使う物は、中の物への参照を正の写しに付け替える
    const relink = (obj, visited = new Set()) => {
      if (visited.has(obj) || Object.isFrozen(obj) || keptByReference(obj)) return;
      visited.add(obj);
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        if (!v || typeof v !== 'object') continue;
        const live = freshOrigin.get(v);
        if (live !== undefined) obj[k] = result(live);
        else if (!this.origin.has(v)) relink(v, visited);
      }
    };
    for (const [live, c] of seen) if (freshOrigin.has(c) && !same.has(live)) relink(c);
    for (const [live, c] of seen) {
      if (!freshOrigin.has(c)) continue;
      const r = result(live);
      this.canon.set(live, r);
      this.origin.set(r, live);
    }

    // 4. 変数の表（スコープ・フレームごとの { 名前: 値 }）と、その配列
    const root = (f, p) => {
      if (p !== undefined && p !== null && typeof p === 'object') {
        const deps = [];
        if (this.#sameShape(f, p, deps, freshOrigin) && deps.every(d => same.has(d))) return p;
      }
      relink(f);
      return f;
    };
    const list = (fs, ps) => {
      const out = fs.map((f, i) => root(f, ps?.[i]));
      return ps && ps.length === out.length && out.every((x, i) => x === ps[i]) ? ps : out;
    };
    let v = value;
    if (v && typeof v === 'object') {
      const live = freshOrigin.get(v);
      if (live !== undefined) v = result(live);
      else relink(v);
    }
    return {
      env: list(fresh.env, prev?.env),
      frameEnvs: list(fresh.frameEnvs, prev?.frameEnvs),
      globalBlockVars: root(fresh.globalBlockVars, prev?.globalBlockVars),
      value: v,
      ...(fresh.flowFrames !== undefined ? { flowFrames: this.#flowFrames(fresh.flowFrames, prev?.flowFrames, list) } : {}),
    };
  }

  /**
   * 止まっている流れのフレームの変数（流れの番号 → フレームの写しの配列。Recorder.snapshotFlowFrames）を、流れごとに前のイベントと共有する。
   * 前のイベントのものをそのまま渡されたら（書き込みの追跡が使い回した）、そのまま返す
   */
  #flowFrames(fresh, prev, list) {
    if (fresh === prev) return prev;
    const out = {};
    for (const id of Object.keys(fresh)) out[id] = list(fresh[id], prev?.[id]);
    const ids = Object.keys(out);
    return prev && Object.keys(prev).length === ids.length && ids.every(id => out[id] === prev[id]) ? prev : out;
  }

  /**
   * a（新しい写しの側）と b（前の正の写しの側）が、同じ形・同じ値か。中の物で元の物があるものは、
   * 同じ元の物かだけを見て deps に足す（その物が変わっていないかは呼んだ側が決める）
   */
  #sameShape(a, b, deps, freshOrigin) {
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i]) return false;
      if (!this.#same(a[ka[i]], b[kb[i]], deps, freshOrigin)) return false;
    }
    return true;
  }

  #same(a, b, deps, freshOrigin) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b);
    const la = freshOrigin.get(a), lb = this.origin.get(b);
    if (la !== undefined || lb !== undefined) {
      if (la !== lb) return false;
      // 前の写しの中の物が、その元の物の今の正の写しでない（前の写しを作った後に、中の物だけが別のイベントで写し直された）なら、
      // 前の写しは古い中身を指しているので使わない。しばらくどのイベントにも見えなかった物（Go の go 文の引数のポインタは、
      // ゴルーチンが動き始めるまで見えない）が、指す先が変わった後に見えたとき（GoVisualizer の台帳 XR-039 で見つけた）
      if (this.canon.get(lb) !== b) return false;
      deps.push(la);
      return true;
    }
    if (keptByReference(a) || keptByReference(b)) return false;   // 参照のまま残す値は、同じ物のときだけ同じ
    // 元の物のない写し（言語の hook が作る付属の物など）：中身を比べる
    return this.#sameShape(a, b, deps, freshOrigin);
  }
}

/**
 * コールスタックの写し（フレームの浅い写しの配列）を、前のイベントと共有する
 * @param {object[]} frames  今のフレーム（Recorder.callStack）
 * @param {object[]|undefined} prev  前のイベントの callStack
 */
export function shareCallStack(frames, prev) {
  const out = frames.map((f, i) => {
    const p = prev?.[i];
    if (p) {
      const ka = Object.keys(f), kb = Object.keys(p);
      if (ka.length === kb.length && ka.every((k, j) => k === kb[j] && Object.is(f[k], p[k]))) return p;
    }
    return { ...f };
  });
  return prev && prev.length === out.length && out.every((x, i) => x === prev[i]) ? prev : out;
}
