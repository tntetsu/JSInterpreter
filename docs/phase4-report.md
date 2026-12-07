# Phase 4（async／await と Promise）報告書（2026-12-07）

台帳 XR-029。段階は [development-plan.md](development-plan.md) の 4 節。設計と結果は [ADR-105](adr/ADR-105-async-await-and-jobs.md)。進捗は [progress.md](progress.md) の P4。違いの一覧は [differences.md](differences.md)。

## 1. 結論

- **新しい JS 版は、async／await・Promise・タイマーを、本物の Node と同じ順に動かす**。自前の `Promise` と自前のジョブの列（マイクロタスク・タイマー）、仮の時計（0 ms は 1 ms、同じ時刻は作った順）。
  `then`・`catch`・`finally`、`Promise.resolve`・`reject`・`all`・`allSettled`・`race`・`any`・`withResolvers`、`setTimeout`・`setInterval`・`clearTimeout`・`clearInterval`・`queueMicrotask`、async ジェネレーターと `for await` まで
- **async 関数の呼び出しは「実行の流れ」として記録する**（ジェネレーター・Go のゴルーチンと同じ形。田中さんの決定）。流れの名前は `async: load()`、`await` で待つ間は `waiting`。async ジェネレーターは `async gen: g(1)`
- **捕まえなかった拒否は、本物の Node と同じくプログラムを止める**（田中さんの決定）。ジョブから出た例外の行は、本物と同じく例外を作った行
- **終わりの条件（出力の順まで本物と同じ）を満たした**：`npm run compare` で 219 本中 218 本が本物と同じ。残りは D-006（意図した違い）。まだ一覧にない違いは 0。
  async の例（`tests/cases/13_async_order.js`・`26_async.js`・`27_async_generators.js`）は、変数の状態の変化（`node:inspector`）まで本物と同じ
- async を使わないプログラムのトレースと出力は、Phase 4 の前と同じ（骨組みのときに 217 本で確かめた）

## 2. 進め方

| 部分 | だれが | 中身 |
|---|---|---|
| 設計（ADR-105） | 人のセッション | 決定 1〜10。★ の 4 点は田中さんが推奨の案に決めた（流れにする・async ジェネレーターも含める・捕まえなかった拒否で止める・仮の時計） |
| 骨組み | 人のセッション | `src/engine/async.js`（自前の Promise の最小・ジョブの列・async 関数の 1 呼び出し 1 Trampoline と合図 `AwaitSignal`・流れ） |
| P4-001 タイマーと仮の時計 | ループ | `src/engine/timers.js`。Node の Timeout の物・`Date.now()` は始めの時刻＋仮の時計 |
| P4-002 Promise の残り | ループ | `finally`・静的なメソッド・`AggregateError`・`class P extends Promise`・Node と同じ文面 |
| P4-003 表示 | ループ | `Promise { 1 }`・`<pending>`・`<rejected>`・`[AsyncFunction: f]`・変数の写しは状態と値の印（then を呼ばない） |
| P4-004 例外の行 | ループ → 人 | ジョブから出た例外は作った行。ループは時間の上限で確認の途中に止まり、人のセッションで確認を流し直してコミット |
| P4-005 本物との比べ方 | ループ → 人 | `tests/cases/26_async.js` と比べる道具の直し。わざと壊す確認（mutation）が時間切れで人に返り、HAR-003 の後にコミット |
| P4-006 「人」の単位の停止点 | ループ | `await` で止まる直前にも止める |
| P4-007 async ジェネレーターと `for await` | ループ | `src/engine/async-generators.js`（頼みの列・流れ・同期の取り出し役の包み） |

ループは 3 回の起動（記録 0040〜0046）で、合わせて約 236 分・約 14.6 ドル（P4-004 の打ち切られた回は費用の記録がない）。人に返したのは P4-004・P4-005 の 2 回で、どちらも作業はできていて、確認の時間が原因だった。

## 3. 途中で分かったこと

- **わざと壊す確認（mutation）が遅すぎた**：1 回 20 分を超え、ループの 1 項目の半分以上を占め、時間切れで人に返った。原因は、本物と比べるテスト（`compareTest`）が毎回記録して動かし、深い再帰の 3 例で `engine-eval.test.js` が 8 分かかっていたこと（Phase 2 から同じ作り）。
  記録しないで比べるようにして 19 秒になった（HAR-003。田中さんの提案）
- **わざと壊す確認の有効さを 5 つの言語で調べた**（台帳 XR-034）：約 380 回流して、本当のテストの穴は約 17 件、ほぼすべて壊し方を足したときに見つかった。
  田中さんの決定で、ふだんは壊すファイルかテストのファイルが変わった通りだけを流し、全部は高々 1 日 1 回、人の手で流す形にした（CppVisualizer の HAR-036 を写した）。P4-006 は 12 分で済んだ（P4-001・P4-002 は 40 分前後）
- **本物の Node の例外の行**：同期の部分から出た例外は最後に投げた行、ジョブから出た例外は stack の行（例外を作った行）。ADR-105 の決定 7 の文言を直した
- **比べる道具**：ジョブ（プログラムの終わりより後）の呼び出しの深さは呼び出しの列の長さで数え、`await` の再開した所では記録しない（P4-005）

## 4. 残したこと（項目にしていない）

- async ジェネレーターの中の `yield*`（今は「まだ対応していません」。D-013）
- `process.nextTick`・`setImmediate`（Node だけにあるもの。田中さんの決定で対応しない。D-013）、`AsyncFunction` のコンストラクター
- 「人」の単位の停止点：ジョブから呼んだ `then` の式本体のアロー関数（`v => console.log(v)`）の中では止まらない。`g(await x)` のように呼び出しの途中で `await` したときの深さ（P4-006）
- 本物の側の比べる道具は、ジョブで再開した async ジェネレーターの中で止まらない所がある（例から外した。P4-007）
- 仮の時計の限界：同期の部分の長い計算の間は時計が進まないので、本物と順が変わることがある（ADR-105 の決定 3。比べる例には入れない）
- 関数を投げた・拒否した値の文字列（本物は関数のソース）、`delete e.stack` した例外の行（同期でも同じ。Phase 2 の残り）
- Phase 3 から：`yield*` で止まった外側の流れの行・ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・PyVisualizer の humanStep の同じ抜け

## 5. 次の段階

Phase 5（画面に載せる）。JSVisualizer の作業ブランチの JS の言語プロファイルを新しいエンジンに替える（`JSDebugger` と同じ API）。人とのセッションで進める（共有の土台なので）。
流れ（ジェネレーター・async 関数・async ジェネレーター）を画面に出す所（言語プロファイルの `valueModel.flowOf`・止まっている流れの箱）、Promise の印の見せ方もここで決める。
終わりの条件は、ほかの言語の画面が変わらないこと（`check-siblings --all`）。
