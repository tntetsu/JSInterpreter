/**
 * trampoline.js — 評価器の駆動役（トランポリン。ADR-019。GoVisualizer の ADR-005 で作り、各言語に写したものをまとめた。台帳 XR-030）
 *
 * 評価器の関数（evaluate など）をジェネレーター関数にし、子の評価を `yield 子のジェネレーター` で駆動役に渡す。
 * 駆動役は、ジェネレーターのスタックを JS の配列で持つので、評価する言語の再帰が深くなっても JS のスタックは深くならない
 * （再帰の深さの上限は、各言語の評価器が決める）。
 *
 * ジェネレーターでない物を yield すると、合図（signal）として onSignal(v) に渡す（Go の 'tick'・チャネルの待ち・iter.Pull の手渡し）。
 * onSignal は CONTINUE（何もせずに続ける）か PAUSE（Trampoline.run から戻る。ゴルーチンの切り替え）を返す。
 * それ以外を返したとき・onSignal がないときは、評価器の誤り（yield の付け過ぎ）として、その場所に例外を投げる。
 * ジェネレーターを値として返した（return f(…) と書いた。yield の付け忘れ）ときも、評価器の誤りとして例外を投げる。
 *
 * 組み込みの側から利用者の関数を呼び戻す所（ソートの比べ方の関数、fmt が String() を呼ぶなど）は、その場で入れ子の
 * drive() を回して最後まで動かす（GoVisualizer の ADR-005 の決定 4）。
 */

import { isOpaque } from './opaque.js';

/** 本物のジェネレーター（ジェネレーター関数が作った物）がみな継ぐプロトタイプ（%GeneratorPrototype%） */
const GENERATOR_PROTOTYPE = Object.getPrototypeOf(function* () {}).prototype;

/**
 * 評価器のジェネレーター（ジェネレーター関数が作った物）か。
 * next と throw を持つかで見分けると、評価する言語の値（JS はホストの値そのもの）の { next() {}, throw() {} } や、
 * 評価器が自前で作ったジェネレーターの物を、評価器の処理と取り違える（JSInterpreter の ADR-104。台帳 XR-033）。
 * 中を調べてはいけない値（opaque.js。JS の Proxy）は、プロトタイプを見ると利用者の罠が動くので、先に除く（台帳 XR-060）
 */
export const isGenerator = (v) => v !== null && typeof v === 'object' && !isOpaque(v) && GENERATOR_PROTOTYPE.isPrototypeOf(v);

/** onSignal の答え：何もせずに続ける */
export const CONTINUE = 'continue';
/** onSignal の答え：run() から戻る（{ op: 合図 } を返す。値を渡して再開するときは resume()） */
export const PAUSE = 'pause';

/**
 * 途中で止めて、あとで続けられる駆動役（ゴルーチン 1 つ分）。drive() はこれを最後まで回す
 */
export class Trampoline {
  /** @param {Generator} gen */
  constructor(gen) {
    this.stack = [gen];
    this.val = undefined;
    this.err = undefined;
    this.hasErr = false;
  }

  /** 次に run() したとき、止まった所の yield に val を返す（待ちが解けた） */
  resume(val) { this.val = val; }

  /**
   * 動かす。終わったら { done: true, value }、onSignal が PAUSE を返したら { done: false, op: 合図 }。
   * 一番下のジェネレーターが投げた例外は、そのまま投げる
   * @param {(signal: any) => string} [onSignal]
   */
  run(onSignal) {
    const stack = this.stack;
    for (;;) {
      const top = stack[stack.length - 1];
      let r;
      try {
        if (this.hasErr) { this.hasErr = false; const e = this.err; this.err = undefined; r = top.throw(e); }
        else { const v = this.val; this.val = undefined; r = top.next(v); }
      } catch (e) {
        stack.pop();
        if (!stack.length) throw e;
        this.hasErr = true; this.err = e;
        continue;
      }
      if (r.done) {
        stack.pop();
        // ジェネレーターを値として返した：呼ぶ所の yield の付け忘れ（return f(…) と書いた）。黙って続けずに止める
        if (isGenerator(r.value)) {
          const e = new Error('評価器の誤り：yield の付け忘れ（ジェネレーターを値として返した）');
          if (!stack.length) throw e;
          this.hasErr = true; this.err = e;
          continue;
        }
        if (!stack.length) return { done: true, value: r.value };
        this.val = r.value;
        continue;
      }
      if (isGenerator(r.value)) { stack.push(r.value); continue; }
      const a = onSignal ? onSignal(r.value) : undefined;
      if (a === CONTINUE) continue;
      if (a === PAUSE) return { done: false, op: r.value };
      // ジェネレーターでない物を yield した（yield の付け過ぎ）
      this.hasErr = true; this.err = new Error('評価器の誤り：ジェネレーターでない物を yield した');
    }
  }
}

/**
 * ジェネレーター gen を最後まで動かして、戻り値を返す。子のジェネレーターが投げた例外は、親のジェネレーターの中へ投げ直す
 * （親の try・catch・finally が普通の関数の呼び出しと同じに働く）。
 * onSignal は Trampoline.run と同じ。PAUSE は返せない（入れ子の駆動役は止まれない。返したら評価器の誤り）
 * @param {Generator} gen
 * @param {(signal: any) => string} [onSignal]
 */
export function drive(gen, onSignal) {
  const t = new Trampoline(gen);
  const r = t.run(onSignal && ((v) => {
    const a = onSignal(v);
    if (a === PAUSE) throw new Error('評価器の誤り：drive() の中では止まれない（PAUSE）');
    return a;
  }));
  return r.value;
}
