# ADR-104: ジェネレーター — 1 つごとにトランポリンを持たせ、実行の流れとして記録する

- ステータス: 採用（★ の 3 点は田中さんが推奨の案に決めた）
- 日付: 2026-12-06
- 関係：ADR-102 の決定 3（ジェネレーターは 1 つごとに Trampoline）、ADR-020（共通コアの FlowRecorder）、GoVisualizer の ADR-008（流れと切り替わり）、PyVisualizer の ADR-018（Python のジェネレーター。いちばん近い先行例）
- 台帳：XR-029

## 背景

開発計画の Phase 3。今の新しい JS 版は `function*` を呼ぶと `UnsupportedError`（違いの一覧の D-013）。
評価器はもうジェネレーター＋トランポリンで、試作（Phase 0 の `mini-eval.mjs`）で、ジェネレーター 1 つに Trampoline 1 つ・`yield` を合図（PAUSE）にすると、`next(v)`・`for…of`・スプレッド・`Array.from` のどれから動かしても本物と同じに動くことを確かめた。
記録の形は、Go（iter.Pull）と Python のジェネレーターで決まっている（流れ・`next`／`yield` でつなげる・止まった時の変数 `vars`）。JS はそれに合わせる。

## 決定

1. **ジェネレーターの物**：`function*` を呼ぶと、引数を結び巻き上げだけをして、本体を動かさずにジェネレーターの物を返す。
   物のプロトタイプは本物と同じ鎖（関数の `prototype` → 自前の %GeneratorPrototype%（`next`・`return`・`throw`・`[Symbol.iterator]`・`[Symbol.toStringTag]: 'Generator'`））。
   ホストの %GeneratorPrototype% は内部の欄が要るので使わない。ホストの組み込み（スプレッド・`Array.from`・分割代入）は `[Symbol.iterator]` と `next` を通して動く
2. **動かし方**（ADR-102 の決定 3）：ジェネレーター 1 つに Trampoline 1 つ。`yield v` は合図 `{ yield: v }` で、Trampoline が PAUSE で戻る。
   `next(v)` は `resume(v)`、`throw(e)` は止まった所に例外を投げ入れ、`return(v)` は止まった所に `ReturnSignal(v)` を投げ入れる（`finally` が本物と同じに動く）。
   `yield*` は内側の繰り返しの取り出し役を 1 つずつ進め、値を外へ `yield` する（`next`・`throw`・`return` も内側へ渡す。内側の `return` の値が式の値）
3. **本物と同じ約束**：動いているジェネレーターの `next()` は `TypeError: Generator is already running`、終わったジェネレーターの `next()` は `{ value: undefined, done: true }`、
   始まる前の `return(v)`・`throw(e)` は本体を動かさずに終わる。`for…of` の途中で抜けたら `return()` を呼ぶ（今の closeIterator のまま）
4. **実行の流れとして記録する**（Go の ADR-008 の 2・Python の ADR-018 の 2 と同じ）：`JSDebugger` の記録器を共通コアの `FlowRecorder`（`trackWrites: false`）にする。
   最初のジェネレーターを作ったときに、プログラムを流れ 1（`main`）、各ジェネレーターを流れ（`kind: 'generator'`）にする。`next()` で `switchFlow(gen, 呼んだ流れ, 'next')`、`yield` で `switchFlow(呼んだ流れ, gen, 'yield')`。
   状態は `running`・`suspended`（止まっている行）・`done`。ジェネレーターを使わないプログラムのトレースは変わらない（流れが 1 本のときは欄を書かない。骨組みの 212 本で同一を確かめる）
5. **深さ**：ジェネレーターの中のイベントの呼び出しの深さは「`next()` を呼んだ所の深さ＋1＋ジェネレーターの中の深さ」（本物のデバッガーで、ジェネレーターのフレームが呼んだ側の上に積まれるのと同じ）。
   評価器の `callDepth`・`depth`（AST の深さ）・`pendingLabels` は、再開と一時停止のたびに入れ替える
6. **「人」の単位の停止点**（Python の ADR-018 の 4 と同じ）：流れがあるトレースでは、流れごとに取り出したイベントの列でも停止点を計算して足し、`yield` で止まる直前にも止める（`JSDebugger._getHumanIndices` を上書き）
7. **表示**：`console.log(g)` は本物と同じ `Object [Generator] {}`、ジェネレーター関数は `[GeneratorFunction: g]`（`inspect.js` の `fnInfo`）。言語プロファイルの `valueModel.flowOf` がジェネレーターの物から流れの番号を返す（Phase 5）
8. **本物との比べ方**：出力・例外は今のまま。変数の状態の変化（`node:inspector`）は、本物がジェネレーターの中で止まる所を確かめてから `stateChanges` を合わせる（Python の ADR-018 の「影響と限界」と同じ問題が出るはず。比べる道具の側で直す）

## ★ 田中さんが決めたこと（2026-12-06。3 点とも推奨の案）

1. **流れの名前**：`gen: count(3)`（Python と同じ。関数の名前と、作ったときの引数）。選ばなかった案：`count #1`
2. **`yield*` の内側のジェネレーター**：内側も別の流れにして、外側の上につなげる（本物のデバッガーと同じ見え方）。選ばなかった案：外側の流れの中の呼び出しとして見せる
3. **止まっているジェネレーターの見せ方**：Python と同じく「ジェネレーター count（8 行目の yield で止まっている）」の箱と変数のマス（画面は Phase 5 で言語プロファイルの `generatorFlows` と合わせる）

## 進め方

- 人のセッション：決定 1〜5 の骨組み（ジェネレーターの物・Trampoline・`next`／`yield`・FlowRecorder）と、トレースが流れのないプログラムで変わらない確かめ
- ループの項目：`yield*`・`return`／`throw`・決定 3 の約束・ジェネレーターのメソッド（`*m() {}`・クラスの中）・決定 6・決定 7・決定 8 の比べ方・`tests/cases` の例
- Phase 4（async／await）は、async 関数も同じ「流れ」にするかを、この ADR の後で別の ADR に（自前のジョブの列。ADR-102 の決定 6）

## 結果（骨組み。2026-12-06、人のセッション）

- `src/engine/generators.js`（ジェネレーターの物・自前の %GeneratorPrototype%・1 つごとの Trampoline・`next`／`return`／`throw`・流れの切り替え・深さの入れ替え）と、`interpreter.js` の `startGenerator`・`generatorBody`・`YieldExpression`。`JSDebugger` の記録器は `FlowRecorder`（`trackWrites: false`）
- 本物と同じ出力・例外の例 約 35（`tests/engine-eval.test.js`）。ジェネレーターを使わない 215 本のトレースと出力は、変える前と同じ
- 共通コアの駆動役の `isGenerator` が、`next` と `throw` を持つ物を評価器の処理と取り違えていた（Phase 2 からの誤り。値をホストの値で持つ JS だけに出る）。
  共通コアで「本物のジェネレーターか」にして、タグ `multilang-core-2026.12.06` を取り込んだ（台帳 XR-033。ほかの言語は変わらない）
- `yield*`（P3-001。ループ）：`interpreter.js` の `yieldDelegate`。内側の結果の物を包み直さずに外へ渡す（合図 `YieldSignal` の raw）
- 残りは進捗の P3-001〜005（`yield*`・約束の残り・表示・本物との比べ方・停止点）

## 結果（本物との比べ方。P3-004、2026-12-06。ループの差分を人のセッションで仕上げた）

変数の状態の変化（`node:inspector`）まで本物と比べるために、比べる道具（`tests/tools/`）に次の規則を足した。例は `tests/cases/22_generators.js`。

1. **本物は `yield` の後に呼んだ側で止まらない**：V8 の 1 歩ずつの実行（stepInto）は、`yield` の後もジェネレーターの再開を追う。
   そこで本物の側（`node-oracle.js`）は、ジェネレーター関数の中で止まっている間だけ、すべての止まれる所にブレークポイントを置き、外で止まったら外す
2. **配列のスプレッド `[...g]` と配列の分割代入 `[a] = g` では、本物はジェネレーターの中で止まらない**（V8 が組み込みの中で回す）。
   `f(...g)`・`Array.from`・`new Set`・`for…of`・`next()` では止まる。エンジンの側（`state-changes.js`）は、その間のイベントを記録しない（`stopPoints` の集合の `quiet`）。
   限界：ジェネレーターの中にいる間に、さらに配列のスプレッドで別のジェネレーターを動かすと、ブレークポイントのために本物も中で止まる
3. **`for…of`・`for…in` は回るたびに見出し（左の変数）で止まる**：ジェネレーターに限らない道具の抜けだった（今までは、変数の名前の順でたまたま合っていた）。エンジンの側は本体の exit を止まる所にした
4. 再開したジェネレーターは、呼んだ所の上に積んだフレームとして数え、再開のたびに新しいフレームにする。再開した所（`yield` の式の exit）では記録しない

同じときに、今の JS 版が扱わない機能の例（`tests/cases/23〜25`）を足して見つかった、ジェネレーターに限らない比べる道具の誤りも直した（どれも Phase 2 から）：

- 例外で抜けたブロックは閉じるイベントがない（`matchIdx` が -1）のに、それをフレームの終わりと読み、同じ変数を何度も記録していた（`throw f(x)` など）
- エンジンの側はプログラムの始まりでも記録していた。本物は、スクリプトを動かす前に止まるが変数はまだ見えず、クラスの宣言でも止まらない。いちばん外は最初の止まる所で初めて記録するようにした（クラスと関数の宣言の順が本物とずれていた）
- 本物の側の値の書き方（`repr.js`）が getter を呼んでいた。エンジンの写しは呼ばない（ADR-102）ので、両方とも `<accessor>` と書く（本物のデバッガーも呼ばずに `(...)` と見せる）
- 名前付きのクラス式（`const A = class N { … N … }`）で、V8 がクラスの中の `N` のために作るブロックのスコープを、本物の側が変数として読んでいた（`N=undefined`）。読まないようにした

今の JS 版がジェネレーターを扱わない違いは、違いの一覧の D-015 にした（田中さんの了承）。ほかの扱わない機能も D-016（構文）・D-017（関数の仕組みと組み込み）・D-009（クラス）に入れた。

## 結果（「人」の単位の停止点。P3-005、2026-12-06。ループ）

- `JSDebugger._getHumanIndices`（`src/engine/debugger.js`）を上書きした。流れのあるトレースでは、流れごとのイベントの列でも共通コアの計算をして足し、ジェネレーターが `yield` で止まる直前（切り替わった後にその流れが suspended）にも止める。直前の停止点が同じ流れの同じ行なら足さない（終わらない yield の式文の enter）
- PyVisualizer の形から 2 つ変えた：全体の計算からループの条件（④⑤）を外して流れごとの計算に任せる（ほかの流れのイベントがはさまった while の範囲で、main の式に止まっていた）。ジェネレーターが終わって戻るときは足さない
- 流れのないプログラムの停止点は共通コアの計算のまま。テストは `tests/engine-eval.test.js` の「P3-005」
