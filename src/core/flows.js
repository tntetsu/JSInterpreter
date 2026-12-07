/**
 * flows.js — 実行の流れ（ゴルーチン・ジェネレーター・コルーチン）を記録する Recorder（ADR-020。GoVisualizer の ADR-008）
 *
 * 流れ：自分のコールスタックを持つ実行の 1 本。流れごとに、コールスタック・フレームの環境・呼び出した地点の環境・今の環境の組を持ち、
 * 切り替えるときに入れ替える。Recorder の callStack などは、いつも「いま動いている流れ」のもの。
 *
 * 流れが 2 つ以上になってから（最初の流れを足しただけでは書かない）、各イベントに 2 つの欄を足す：
 * - flow：動いている流れの番号
 * - flows：全部の流れの写し（凍結。変わるまで前のイベントと同じ配列を使う）
 *   { id, name, kind, state, wait, createdAt, loc, callStack, joinedTo?, base?, vars? }
 *   動いている流れの loc・callStack は null（イベントの callStack がその流れのもの）。動いていない流れは、止まっている行と
 *   コールスタック（関数の名前と引数）だけを持つ（変数は、その流れが動くときに見せる）
 * 流れを使わないプログラムのトレースは変わらない（どの言語の画面も変わらない）。
 *
 * 評価器が渡す流れの物 g：{ id（1 からの整数）, name, kind（'main'・'goroutine'・'generator' など）, state, wait?, createdAt? }。
 * state・wait は評価器が書き換え、変えたら updateFlow() を呼ぶ（次のイベントで写し直す）。
 *
 * 切り替え方（switchFlow の how）：
 * - 省略：並んで動く流れ（ゴルーチン）。前の流れの組をしまい、次の流れの組を出す
 * - 'next'：次の流れはジェネレーター。そのフレームを、前の流れ（next() を呼んだ流れ）のスタックの上につなげる（本物のデバッガーと同じ見え方）。
 *   ジェネレーターの一番下のフレームの「呼び出した地点」は、毎回 next() を呼んだ地点（前の流れの今の環境）にする
 * - 'yield'：前の流れはつながっていたジェネレーター。つなげた所（base）から上を、ジェネレーター自身のスタックとして切り離し、
 *   止まった時の変数をフレームごとに写す（vars。メモリのビューが止まっているジェネレーターの箱に描く）
 *
 * options.flowStacks（GoVisualizer の台帳 XR-039。Go だけ）：止まっている流れ（ゴルーチン・yield で止まったコルーチン）のフレームの変数も、
 * 各イベントで写して flowFrames（流れの番号 → フレームごとの写し。外→内の順で、flows のその流れの callStack と同じ並び）に入れる。
 * 本物の Go では、止まったゴルーチンのスタックはその場に残り、ほかのゴルーチンがポインタやクロージャで書き換えた値も見えるので、
 * 止まった時の 1 回でなく、今の値を写す。写しの対応表はイベントと同じなので、動いている流れの変数と同じ物（チャネルなど）は同じ写しを指す。
 * 前のイベントから見えている物が何も書き換わっていなければ、前のイベントの flowFrames を使う（書き込みの追跡）。
 * next() でつながって動いている流れの下の流れ（呼んだ側）のフレームは、イベントの frameEnvs にあるので入れない。
 * flowStacks のときは、止まったコルーチンの vars（止まった時の 1 回の写し）は作らない（flowFrames が代わる）
 *
 * 書き込みの追跡（TrackingRecorder。ADR-019）を継ぐ。切り替えた後のイベントは前のイベントとほかの流れのものなので、全部のフレームを写す
 * （invalidate()）。書き込みを追跡しない言語（JS など）は options.trackWrites: false で使う。
 * 派生クラスは eventExtras() を上書きして欄を足せる（super.eventExtras() の flows があるときだけ流れが 2 つ以上。Go のチャネルの comm など）。
 */
import { TrackingRecorder } from './write-tracking.js';

const emptyStacks = () => ({ callStack: [], frameEnvStack: [], callSiteEnvs: [], curEnv: null });

export class FlowRecorder extends TrackingRecorder {
  /** @type {Map<number, { g: object, saved: object|null, frozen: object[]|null, loc: object|null, base?: number|null, joinedTo?: number|null, vars?: object[]|null }>|null} */
  #flows = null;
  #curFlow = null;
  #flowList = null;
  /** 止まっている流れのフレームの変数も写すか（options.flowStacks） */
  #flowStacks;
  /** 今のイベントの flowFrames（snapshotEvent で作り、eventExtras で足す） */
  #flowFrames = undefined;

  constructor(maxSteps = 0, options = {}) {
    super(maxSteps, options);
    this.#flowStacks = !!options.flowStacks;
  }

  /** 流れを足す（最初の 1 つは今動いている流れ。今の組をそのまま使う） */
  addFlow(g) {
    if (!this.#flows) this.#flows = new Map();
    const first = this.#flows.size === 0;
    this.#flows.set(g.id, { g, saved: first ? null : emptyStacks(), frozen: first ? null : [], loc: g.createdAt ?? null });
    this.#flowList = null;
  }

  /** 流れの状態（state・wait）が変わった */
  updateFlow() { this.#flowList = null; }

  /** 流れが 2 つ以上あるか（各イベントに flow・flows を書くか） */
  get hasFlows() { return !!this.#flows && this.#flows.size >= 2; }

  /** 動いている流れ（流れを足していなければ null） */
  get currentFlow() { return this.#curFlow; }

  /**
   * 動く流れを next に切り替える（prev は今まで動いていた流れ。最初の切り替えは null）。how は上の説明
   * @param {object} next
   * @param {object|null} prev
   * @param {'next'|'yield'} [how]
   */
  switchFlow(next, prev, how) {
    if (prev) {
      const e = this.#flows.get(prev.id);
      const base = how === 'yield' ? (e.base ?? 0) : 0;
      e.saved = base
        ? { callStack: this.callStack.slice(base), frameEnvStack: this.frameEnvStack.slice(base), callSiteEnvs: this.callSiteEnvs.slice(base), curEnv: this.curEnv }
        : { callStack: this.callStack, frameEnvStack: this.frameEnvStack, callSiteEnvs: this.callSiteEnvs, curEnv: this.curEnv };
      e.frozen = e.saved.callStack.map(f => ({ ...f }));
      e.loc = this.trace[this.trace.length - 1]?.loc ?? e.loc;
      if (how === 'yield') {
        e.base = null; e.joinedTo = null;
      }
      if (how === 'yield' && !this.#flowStacks) {
        // 止まっている間、自分の変数は変わらないので、止まった時に 1 回だけ写す（写しの対応表は別。中の配列などは、STACK の物と同じ箱にならない）
        const sv = e.saved, seen = new Map();
        e.vars = Object.freeze(sv.frameEnvStack.map((fe, i) => Object.freeze(fe.snapshotFrom(sv.callSiteEnvs[i + 1] ?? sv.curEnv, seen, this.clone))));
      }
    }
    const n = this.#flows.get(next.id);
    n.vars = null;
    if (how === 'next') {
      const own = n.saved ?? emptyStacks();
      const site = this.curEnv;
      n.base = this.callStack.length;
      n.joinedTo = prev.id;
      this.callStack = this.callStack.concat(own.callStack);
      this.frameEnvStack = this.frameEnvStack.concat(own.frameEnvStack);
      this.callSiteEnvs = this.callSiteEnvs.concat(own.callSiteEnvs.length ? [site, ...own.callSiteEnvs.slice(1)] : []);
      this.curEnv = own.curEnv ?? site;
      n.saved = null;
    } else if (n.saved) {
      ({ callStack: this.callStack, frameEnvStack: this.frameEnvStack, callSiteEnvs: this.callSiteEnvs, curEnv: this.curEnv } = n.saved);
      n.saved = null;
    }
    this.#curFlow = next;
    this.#flowList = null;
    // 前のイベントはほかの流れのものなので、外側のフレームの写しを使い回さない
    this.invalidate();
  }

  snapshotFlowFrames(seen, reusable) {
    if (!this.#flowStacks || !this.hasFlows) return undefined;
    if (reusable && 'flowFrames' in reusable) return reusable.flowFrames;
    // 動いている流れと、それが next() でつながっている下の流れ（そのフレームはイベントの frameEnvs にある）
    const live = new Set();
    for (let id = this.#curFlow?.id; id && !live.has(id); id = this.#flows.get(id)?.joinedTo) live.add(id);
    let out;
    for (const [id, e] of this.#flows) {
      if (live.has(id) || e.g.state === 'done' || !e.saved?.callStack.length) continue;
      const sv = e.saved;
      (out ??= {})[id] = sv.frameEnvStack.map((fe, i) => fe.snapshotFrom(sv.callSiteEnvs[i + 1] ?? sv.curEnv, seen, this.clone));
    }
    return out;
  }

  snapshotEvent(env, withValue, rawValue) {
    const r = super.snapshotEvent(env, withValue, rawValue);
    this.#flowFrames = r.flowFrames;
    return r;
  }

  eventExtras() {
    if (!this.hasFlows) return {};
    if (!this.#flowList) {
      this.#flowList = Object.freeze([...this.#flows.values()].map(({ g, frozen, loc, base, joinedTo, vars }) => Object.freeze({
        id: g.id, name: g.name, kind: g.kind, state: g.state, wait: g.wait ?? null, createdAt: g.createdAt ?? null,
        // 動いている流れのコールスタックは、イベントの callStack
        loc: g === this.#curFlow ? null : loc, callStack: g === this.#curFlow ? null : frozen,
        // next() でつながっているジェネレーター：イベントの callStack の base から上が自分のフレーム、下は joinedTo の流れ
        ...(joinedTo ? { joinedTo, base } : {}),
        // yield で止まっているジェネレーターの変数（フレームごと。終わったら持たない）
        ...(vars && g !== this.#curFlow && g.state !== 'done' ? { vars } : {}),
      })));
    }
    const flowFrames = this.#flowFrames;
    this.#flowFrames = undefined;
    return { flow: this.#curFlow.id, flows: this.#flowList, ...(flowFrames ? { flowFrames } : {}) };
  }
}
