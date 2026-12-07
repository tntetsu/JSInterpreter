/**
 * write-tracking.js — 書き込みを数えて、外側のフレームの写しを作らずに済ませる（記録の時間を再帰の深さの 2 乗にしない）
 *
 * GoVisualizer で作り（2026-12-01）、Python・Java・C/C++ に写したものをまとめた（ADR-019。台帳 XR-019・XR-030）。
 * 仕組みと各言語の評価器の約束は GoVisualizer の docs/write-tracking-core-plan.md。
 *
 * Recorder は、イベントごとに見えている全フレームの変数を写して、前のイベントと比べる（ADR-018）。
 * 写して比べる時間は深さに比例するので、深い再帰では全体が深さの 2 乗になる（Go の sum(1000) で 5 秒、sum(3000) で 81 秒）。
 *
 * 外側のフレーム（一番内側でないフレーム）の変数の写しが変わるのは、次のときだけ：
 * - そのフレームのスコープの変数に書き込んだ（スコープの bindings への set・delete。TrackedMap が数える）
 * - 配列・構造体・map などの中身を書き換えた（参照の共有で、外側のフレームからも見える。評価器が noteHeapWrite() で知らせる）
 * - トレースの末尾を切り詰めた・流れ（ゴルーチン）を切り替えた（「前のイベント」が変わる。評価器が invalidate() で知らせる）
 * - フレームを積んだ・降ろした（呼び出した地点の環境が変わる。pushFrame・popFrame が数える）
 * 前のイベントからこれがなければ、外側のフレームの写しとコールスタックは前のイベントのものをそのまま使い、
 * 一番内側のフレームと、今の環境（env）・グローバルのブロックだけを写す。
 *
 * **評価器の約束**：
 * 1. 見えている物の中身を書き換えたら、必ず noteHeapWrite() を呼ぶ
 * 2. スコープの bindings を TrackedMap にする（new TrackedMap(scope)）。別の Map に差し替えない
 * 3. フレームの物（pushFrame に渡す物）は、一番内側でなくなった後は書き換えない
 * 4. トレースの末尾を切り詰めたら invalidate() を呼ぶ
 * 知らせ忘れると、外側のフレームが古い値のまま表示される（落ちないので気づきにくい）。守れているかは、
 * 追跡あり・なしのトレースを全プログラムで比べるテストで確かめる（各言語の tests/）。
 *
 * 回数と書き込んだスコープの集合はモジュールの変数（1 つのプロセスに 1 つ）。1 つのプロセスで記録を 2 つ同時に進めない前提
 * （入れ子の駆動役も同じ記録の中）。
 *
 * 派生クラスが足せる所（C/C++ の写しの使い回し CachingSeen など）：createSeen()・afterSnapshot(seen)、TrackedMap の noteWrite(k)。
 */
import { Recorder } from './recorder.js';
import { shareCallStack } from './snapshot-sharing.js';

let heapWrites = 0;
/** 前のイベントから書き込んだスコープ（多すぎたら諦めて全部を写す） */
const dirty = new Set();
let dirtyOverflow = false;
const DIRTY_MAX = 64;

/** 配列・構造体・map などの中身を書き換えた（評価器が呼ぶ） */
export function noteHeapWrite() { heapWrites++; }

function markDirty(scope) {
  if (dirty.size < DIRTY_MAX) dirty.add(scope);
  else dirtyOverflow = true;
}

/**
 * スコープの変数の表。書き込んだら、どのスコープかを覚える。
 * shared：いくつものフレームから見えるスコープ（C の関数の中の static の変数）。書き込みを中身の書き換えと同じに数える
 */
export class TrackedMap extends Map {
  // owner・shared は private にする（スコープは値の写しから参照のまま指されることがあるので、画面が値を JSON にするときに循環にならないように）
  #owner;
  #shared;
  constructor(owner, shared = false) { super(); this.#owner = owner; this.#shared = shared; }
  /** 持ち主のスコープ */
  get owner() { return this.#owner; }
  /** 書き込みを数える（派生クラスが足せる。k は変数の名前、clear のときは undefined） */
  noteWrite(k) {   // eslint-disable-line no-unused-vars
    if (this.#shared) heapWrites++;
    else if (this.#owner) markDirty(this.#owner);
  }
  set(k, v) { this.noteWrite(k); return super.set(k, v); }
  delete(k) { this.noteWrite(k); return super.delete(k); }
  clear() { this.noteWrite(); super.clear(); }
}

/**
 * 書き込みを数えて、外側のフレームの写しを前のイベントと共有する Recorder。
 * options.trackWrites が false なら Recorder と同じ（追跡なし。比べるテストに使う）。渡さないときは TrackingRecorder.trackWrites。
 * 写しの共有（options.share）をしないときも追跡しない
 */
export class TrackingRecorder extends Recorder {
  /** options.trackWrites を渡さないときの既定（追跡あり・なしを比べるテストが false にする） */
  static trackWrites = true;

  #track;
  /** 前のイベントの後に、積んだ・降ろしたフレームの一番下の位置（これより下のフレームは変わっていない） */
  #minTouched = Infinity;
  #heapAt = -1;
  /** 深さ（フレームの数）ごとに、最後に使ったフレームの写しの配列とコールスタックの配列（降ろした後に使い回す） */
  #byDepth = [];

  constructor(maxSteps = 0, options = {}) {
    super(maxSteps, options);
    this.#track = (options.trackWrites ?? TrackingRecorder.trackWrites) && this.sharer !== null;
  }

  /** 追跡しているか */
  get trackingWrites() { return this.#track; }

  /** 次のイベントでは全部のフレームを写す（トレースの末尾を切り詰めた・流れを切り替えたとき） */
  invalidate() { this.#heapAt = -1; }

  /** 写すときの対応表（元の物 → 写し）を作る（派生クラスが差し替えられる。C の CachingSeen） */
  createSeen() { return new Map(); }

  /** 写し終わった後に、対応表を見る（派生クラスが足せる。C の CachingSeen の印付け） */
  afterSnapshot(seen) {}   // eslint-disable-line no-unused-vars

  pushFrame(frame, callEnv) {
    // 今の一番内側は、呼び出した地点の環境で写し直す
    this.#minTouched = Math.min(this.#minTouched, this.frameEnvStack.length - 1);
    super.pushFrame(frame, callEnv);
  }

  popFrame() {
    super.popFrame();
    this.#minTouched = Math.min(this.#minTouched, this.frameEnvStack.length - 1);
  }

  snapshotEvent(env, withValue, rawValue) {
    if (!this.#track) return super.snapshotEvent(env, withValue, rawValue);
    const prev = this.trace[this.trace.length - 1];
    const n = this.frameEnvStack.length;
    // 外側のフレームのうち、前のイベントのものをそのまま使えるもの（位置 0〜keep-1）
    let keep = 0;
    // 前のイベントから、一番内側のフレームとグローバルのほかは何も書き換わっていない（止まっている流れのフレームの写しも使い回せる）
    let reusable = false;
    if (prev && heapWrites === this.#heapAt && !dirtyOverflow) {
      const inner = this.#innermostChain(env, n);
      reusable = [...dirty].every(s => inner.has(s) || !s.parent);
      if (reusable && n > 1) keep = Math.max(0, Math.min(this.#minTouched, n - 1, prev.frameEnvs.length - 1));
    }
    this.#heapAt = heapWrites;
    this.#minTouched = Infinity;
    dirty.clear();
    dirtyOverflow = false;
    const seen = this.createSeen();
    if (keep === 0) {
      // Recorder.snapshotEvent と同じ手順（対応表だけ createSeen() のものにする）
      const vars = this.snapshotVars(env, seen, reusable ? prev : undefined);
      const value = withValue ? this.clone(rawValue, seen) : undefined;
      const r = { callStack: shareCallStack(this.callStack, prev?.callStack), ...this.sharer.share(seen, vars, prev, value) };
      this.afterSnapshot(seen);
      return this.#reuseByDepth(r, prev);
    }

    // 一番内側（と、積んだ・降ろした所から上）だけを写す
    const fresh = {
      env: env.snapshot(seen, this.clone),
      frameEnvs: [],
      globalBlockVars: this.callSiteEnvs[0]?.snapshotBlocks(seen, this.clone) ?? {},
    };
    for (let i = keep; i < n; i++) fresh.frameEnvs.push(this.frameEnvStack[i].snapshotFrom(this.callSiteEnvs[i + 1] ?? env, seen, this.clone));
    const flowFrames = this.snapshotFlowFrames(seen, prev);
    if (flowFrames !== undefined) fresh.flowFrames = flowFrames;
    const value = withValue ? this.clone(rawValue, seen) : undefined;
    const tailPrev = { env: prev.env, frameEnvs: prev.frameEnvs.slice(keep), globalBlockVars: prev.globalBlockVars, flowFrames: prev.flowFrames };
    const shared = this.sharer.share(seen, fresh, tailPrev, value);
    this.afterSnapshot(seen);
    const sameTail = shared.frameEnvs === tailPrev.frameEnvs && prev.frameEnvs.length === n;
    return this.#reuseByDepth({
      callStack: this.#callStack(prev.callStack, keep),
      env: shared.env,
      frameEnvs: sameTail ? prev.frameEnvs : prev.frameEnvs.slice(0, keep).concat(shared.frameEnvs),
      globalBlockVars: shared.globalBlockVars,
      value: shared.value,
      ...(shared.flowFrames !== undefined ? { flowFrames: shared.flowFrames } : {}),
    }, prev);
  }

  /**
   * フレームを降ろした後の配列は、積む前と同じ中身になることが多い。深さごとに最後に使った配列を覚えておき、
   * 要素がすべて同じ物なら使い回す（新しい配列を作ったときだけ比べる）
   */
  #reuseByDepth(r, prev) {
    const n = r.frameEnvs.length;
    const c = this.#byDepth[n];
    const sameArr = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    if (c) {
      if (r.frameEnvs !== prev?.frameEnvs && r.frameEnvs !== c.frameEnvs && sameArr(r.frameEnvs, c.frameEnvs)) r.frameEnvs = c.frameEnvs;
      if (r.callStack !== prev?.callStack && r.callStack !== c.callStack && sameArr(r.callStack, c.callStack)) r.callStack = c.callStack;
    }
    this.#byDepth[n] = { frameEnvs: r.frameEnvs, callStack: r.callStack };
    return r;
  }

  /** 今の環境から、一番内側のフレームの呼び出しの環境までのスコープ */
  #innermostChain(env, n) {
    const top = this.frameEnvStack[n - 1];
    const set = new Set();
    for (let e = env; e; e = e.parent) { set.add(e); if (e === top) break; }
    return set;
  }

  /** コールスタックの写し：位置 keep より下は前のイベントのものを使う */
  #callStack(prev, keep) {
    const n = this.callStack.length;
    const same = (f, p) => {
      const ka = Object.keys(f), kb = Object.keys(p);
      return ka.length === kb.length && ka.every((k, j) => k === kb[j] && Object.is(f[k], p[k]));
    };
    const tail = [];
    let changed = prev.length !== n;
    for (let i = keep; i < n; i++) {
      const p = prev[i];
      if (p && same(this.callStack[i], p)) tail.push(p);
      else { tail.push({ ...this.callStack[i] }); changed = true; }
    }
    return changed ? prev.slice(0, keep).concat(tail) : prev;
  }
}
