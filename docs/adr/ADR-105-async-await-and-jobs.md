# ADR-105: async／await と Promise — 自前のジョブの列と仮の時計で、本物の Node と同じ順に動かす

- ステータス: 採用（2026-12-06。★ の 4 点は田中さんが推奨の案に決めた）
- 関係：ADR-102 の決定 6（ホストのマイクロタスクを使わず、自前のジョブの列で本物と同じ順に）、ADR-104（ジェネレーターを流れに。async 関数の作りの手本）、ADR-020（共通コアの FlowRecorder）、
  GoVisualizer の ADR-008（流れ）・ADR-009（ゴルーチンの順・仮の時計）
- 台帳：XR-029

## 背景

開発計画の Phase 4（終わりの条件は「出力の順まで本物と同じ」）。新しい JS 版は今、`async` 関数・`Promise`・`setTimeout` に来ると `UnsupportedError`（違いの一覧の D-013。194 本のうち 1 本と `tests/cases/13_async_order.js`）。
今の JS 版は `Promise` を同期で動かすので順が本物と違う（D-010）。

記録（`JSDebugger`）はコンストラクターの中で最後まで同期で作るので、ホストの `Promise` とマイクロタスクは使えない（ホストのジョブは、記録を作り終えた後に動く）。
評価器はもうジェネレーター＋トランポリンで、Phase 3 で「1 つごとの Trampoline・合図で PAUSE・流れの切り替え」ができた。async 関数は同じ作りで書ける。

本物の Node（v22）で確かめたこと（2026-12-06）：

- 順は ECMAScript の規則どおり：`await v` は 1 回分のジョブの後に続く（`await Promise.resolve()` も 1 回分。ES2019 からの速い道）。
  thenable を `await` すると、`then` を呼ぶジョブの分だけ遅れる。Promise を Promise で解決する（`new Promise(r => r(p))`）と 2 回分遅れる（`Promise.resolve(p)` は p そのもので遅れない）
- 同期の部分 → マイクロタスク（`then`・`await` の続き・`queueMicrotask`）を空になるまで → タイマー（1 つ動かすたびにマイクロタスクを空に）。
  タイマーは「起きる時刻、同じなら作った順」。**Node は 0 ms を 1 ms とする**ので、`setTimeout(a, 1)` の後の `setTimeout(b, 0)` は a が先
- 捕まえなかった拒否：マイクロタスクが空になった所で、**プログラムが止まり**（終了コード 1）、その後のタイマーは動かない。`Error` の拒否は捕まえなかった例外と同じ表示（投げた行）。
  `Error` でない値（`Promise.reject(1)`）は `UnhandledPromiseRejection: … The promise rejected with the reason "1".`。後から `catch` を付けても、その前に止まる
- 表示：`Promise { 1 }`・`Promise { <pending> }`・`Promise { <rejected> 2 }`・`[AsyncFunction: g]`
- 比べる道具の本物の側は、非同期の続きの変数の状態（ADR-103）と、捕まえなかった拒否（`unhandledRejection`）を、もう取れる

## 決定

1. **自前の `Promise`**（ADR-104 の自前の %GeneratorPrototype% と同じ考え）：利用者に見える `Promise` は評価器が作った物（`instanceof Promise`・`Object.prototype.toString` も本物と同じ）。
   状態（pending・fulfilled・rejected）と反応の列を持ち、ECMAScript の手順（`PromiseResolveThenableJob`・`PromiseReactionJob`・`then` の `species` は扱わない）で動かす。
   `then`・`catch`・`finally`、`Promise.resolve`・`reject`・`all`・`allSettled`・`race`・`any`・`withResolvers`。ホストの `Promise` は利用者から見えない
2. **自前のジョブの列**：マイクロタスクの列（`then` の反応・`await` の続き・`queueMicrotask`）と、タイマーの列（`setTimeout`・`setInterval`・`clearTimeout`・`clearInterval`）。
   プログラム（同期の部分）を終えたら、マイクロタスクを空にし、タイマーを 1 つ動かしてはマイクロタスクを空にする、を繰り返す（Node のイベントループの、今使う所だけ）
3. **★ 仮の時計**（GoVisualizer の ADR-009 と同じ）：本当には待たない。タイマーは「起きる時刻（0 ms は 1 ms）、同じなら作った順」に動かし、動かすときに時計をその時刻へ進める。
   同期の部分の間は時計が進まないので、**長い計算をはさむと本物と順が変わることがある**（本物は計算の間も時計が進む）。`Date.now()` は始めの時刻＋仮の時計にする。
   `setInterval` を止めないプログラムは、ステップ数の上限で止める（D-006）
4. **async 関数**（宣言・式・アロー・メソッド・クラスのメソッド）は、ジェネレーターと同じく 1 つの呼び出しに 1 つの Trampoline。`await v` は合図で PAUSE し、v の決まった後のジョブで再開する。
   戻り値は自前の Promise。async 関数の中の例外は、その Promise の拒否になる
5. **★ 実行の流れとして記録する**（ADR-104 の決定 4 と同じ）：async 関数の呼び出し 1 つを流れ（`kind: 'async'`、名前は `async: load()`）にし、`await` で止まると `state: 'waiting'`・`wait: 'await'`、
   続きのジョブで `running` に戻す。`then` の関数・タイマーの関数は、流れ 1（`main`。プログラムを終えた後は「イベントループ」として続く）の上で動かす
6. **深さ**：`await` の後の続きは、ジョブから動くので、呼び出しの深さはいちばん外から数える（`async` 関数の中が 1。本物のデバッガーも、続きのスタックには async 関数だけが見える。比べる道具の本物の側もそう数える）
7. **★ 捕まえなかった拒否**：本物の Node と同じく、マイクロタスクが空になった所でプログラムを止め、捕まえなかった例外として見せる（`Error` は行を見せる。同期の部分から出た例外は最後に投げた行、ジョブ（マイクロタスク・タイマー）から出た例外と捕まえなかった拒否は、本物の stack と同じく**例外を作った行**（P4-004 で本物を確かめて直した。2026-12-07）。ほかは `UnhandledPromiseRejection` の文面）。
   その後のタイマーは動かさない
8. **表示**：`Promise { 1 }`・`Promise { <pending> }`・`Promise { <rejected> 2 }`・`[AsyncFunction: f]`（`inspect.js`）。変数の写しは状態と値を持つ印（ゲッターを呼ばない）
9. **「人」の単位の停止点**：`await` で止まる直前にも止める（ADR-104 の決定 6 の `yield` と同じ。P3-005 の作りを使う）
10. **本物との比べ方**：出力の順・捕まえなかった例外・変数の状態の変化（ADR-103）。タイマーの順が計算の速さで変わる例（3 の限界）は比べる例に入れない。
    比べる道具のエンジンの側は、ジェネレーターと同じく、流れが切り替わって入ったフレームを数える（ADR-104 の「結果（本物との比べ方）」の 4）

## ★ 田中さんが決めたこと（2026-12-06。4 点とも推奨の案）

1. **async 関数を流れにする**：呼び出し 1 つを流れ `async: load()`（決定 5）。`await` で待っている関数が画面に残る（ジェネレーター・Go のゴルーチンと同じ見え方）。
   選ばなかった案：流れにせず main の中の呼び出しとして見せる（`await` で止まった関数が画面から消える）
2. **対応する範囲**：基本（`Promise` の全部・`async`／`await`・`setTimeout`／`setInterval`・`queueMicrotask`）に、**async ジェネレーターと `for await`** を加える（Phase 4 の最後のループの項目）。
   Node だけにある `process.nextTick`・`setImmediate` は、まだ対応しない（D-013 のまま）
3. **捕まえなかった拒否**：本物の Node と同じくプログラムを止める（決定 7）。選ばなかった案：ブラウザのように console に出して続ける
4. **時計**：仮の時計（決定 3）。選ばなかった案：本当に待つ

## 進め方

- 人のセッション：骨組み（自前の Promise の最小・ジョブの列・async 関数の Trampoline と `await`・流れ・`tests/cases/13_async_order.js` が本物と同じ順）。ジェネレーターの骨組みと同じく、async を使わないプログラムのトレースが変わらないことを確かめる
- ループの項目（進捗の P4）：Promise の静的メソッド・`finally`・thenable の順・タイマーと仮の時計・捕まえなかった拒否・表示・本物との比べ方（`tests/cases` の例と状態の変化）・「人」の単位の停止点・（決めたら）async ジェネレーター
- 違いの一覧：D-010（今の JS 版の順）と D-013（新しい JS 版の async）を、作ったら「なくなった」と書く。仮の時計の限界は、意図した違いとして番号を付けるかを、例が出たら決める

## 結果（骨組み。2026-12-06、人のセッション）

- `src/engine/async.js`：自前の Promise（`then`・`catch`・`Promise.resolve`・`reject`。ECMAScript の `PromiseResolveThenableJob`・`PromiseReactionJob`・拒否の一覧）と、async 関数の 1 呼び出し 1 Trampoline（合図 `AwaitSignal`・流れ「async: f()」・`await` で `waiting`／`await`）。
  流れを足す所は `generators.js` の `addFlow` にまとめた（ジェネレーターと同じ）
- `interpreter.js`：`runJobs`（プログラムの後にマイクロタスクを空になるまで・残った拒否で止める）・`asyncBody`・`AwaitExpression`・`queueMicrotask`（Node の `ERR_INVALID_ARG_TYPE` の文面）。async 関数は new できない
- 本物と同じ順・例外の例（`tests/engine-eval.test.js` の「async」）。`tests/cases/13_async_order.js` と 194 本の async の 1 本は本物と同じになり、`npm run compare` は 217 本中 216 本が本物と同じ（残りは D-006）。
  async を使わない 217 本のトレースと出力は、変える前と同じ
- `await` の後の続きの変数の状態の変化も、小さな例では本物と同じだった（比べる道具を変えずに）
- 残りは進捗の P4-001〜007（タイマー・Promise の残り・表示・例外の行・本物との比べ方・停止点・async ジェネレーター）

## 結果（Phase 4 を閉じた時点。2026-12-07）

- 進捗の P4-001〜007 をループで済ませた（タイマーと仮の時計 `src/engine/timers.js`・Promise の残り・表示・例外の行・本物との比べ方・「人」の単位の停止点・async ジェネレーターと `for await` `src/engine/async-generators.js`）。中身は [phase4-report.md](../phase4-report.md)
- `npm run compare`：219 本中 218 本が本物と同じ（残りは D-006）。async の例（`tests/cases/13_async_order.js`・`26_async.js`・`27_async_generators.js`）は変数の状態の変化まで本物と同じ
- 決定 7 の例外の行は、本物を確かめて「ジョブから出た例外は作った行」に直した（P4-004）
- 比べる道具の残り（P4-007 で例から外した形：`next()` を続けて呼ぶ・async ジェネレーターの中の `for await`）は P5-004 で直し、`27_async_generators.js` に戻した。
  本物の側（`node-oracle.js`）は止まっていて、合わせるのはエンジンの側（`state-changes.js`）だった：本物（V8）は for…of・for…in の見出しで let・const の左の変数をまだ初期化していないと見せる・
  async ジェネレーターの本体の閉じかっこでは止まらない・止まった所でだけスタックを比べる（ジョブで再開した呼び出しは、次の止まる所までフレームを入れ替えない）
- 残り：async ジェネレーターの中の `yield*`（D-013）・`process.nextTick`／`setImmediate`（対応しない）・停止点の残り 2 つ（P4-006。P5-003 で済み：ジョブの式本体のコールバック・再開した後の callDepth）・流れを画面に出す所（Phase 5）

