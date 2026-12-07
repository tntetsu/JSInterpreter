# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-07。Phase 5 の 5-2（画面をつなぐ）を済ませた。次は 5-3（流れと Promise の見せ方）・5-4（比べる））

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。比べる道具は `tests/tools/`・`npm run compare`、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 5 の段取りは [phase5-plan.md](phase5-plan.md)**、決定は [ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)。5-0：今の JS 版は**置き換える**、JS の画面の違いはすべて D-番号に当てる
- **5-1（エンジンの出し口）は済み**：`src/engine/values.js` の `describeValue`・`flowOf`。34bdc83・a6d17e0 まで push した（田中さんの許可）。中身は [handoff-history.md](handoff-history.md) の「5-1 を済ませた時点」
- **5-2（画面をつなぐ）を済ませた**（人のセッション、12-07）：
  - 画面の作業ブランチ `../JSVisualizer-multilang`：**a88ca48 でコミットした（push はまだ）**。`build:interp` は新しいエンジン、JS の言語プロファイルは `describeValue`・`flowOf` で書き直し、
    共有の部品に省ける `valueModel.otherText` を足した（持たない言語は従来どおり）。テストの 6 つは画面と同じバンドルを読む（それまで組み込みサンプルも今の JS 版で確かめていた）。237 件すべて通る
  - このリポジトリ：捕まえなかった実行時エラーの `ExecutionError` に場所 `loc` を付けた（ADR-106 の決定 6）。
    **記録するときの呼び出しの深さの上限を 1,000 段にした**（ADR-106 の決定 7・D-005。田中さんの決定。記録の時間が深さの 2 乗で増え、3,000 段の終わらない再帰で画面が約 27 秒固まった。根本の対策は共通コアの写しで、まだ）
  - Cpp-HAR-037 を写した（わざと壊す確認のテストをプロセスグループごと止める。`spawnGroup`・`killGroup`。台帳 XR-035 に進み具合の 1 行を足した。XR-035 のファイルは CppVisualizer のセッションがまだコミットしていないので、こちらはコミットしていない）
  - 確かめたこと：`npm test` は通る（node:test 239 件・jest 317 件）。`coverage:check` は通る（行 99.9%・分岐 97.9%）。わざと壊す確認（mutation）は変わった 52 通りすべてをテストが見つけた
  - このリポジトリの 5-2 の分は 2a2d83d でコミットした（push はまだ）
- **画面を目で見た**（12-07、田中さんの許可で Playwright の Chromium。中身は ADR-106 の「結果（画面を目で見た）」）。テストで見えていなかった誤りを 3 つ直した：
  - エンジン：ブラウザ向けにまとめると `Promise3 [Promise] { 42 }` と出た（組み込み 4 つの名前を明示。ADR-106 の決定 5）。Set・Map の中の同じ物が別の写しになり、メモリのビューで 2 つの箱に見えた（`EngineRecorder`・`relinkHostCopies`。決定 8）
  - 画面：決まっていない Promise が `Promise { }`（`<pending>` が HTML のタグとして消えた）。共有の部品 `wrapItems`・`elided` に `html` を足した（C++ の `pair<int, int>{…}` も同じだったはず）
  - 3 つの直しはコミットした（エンジン 3380ea1・画面 ccb5ae2。push はまだ。テストは通った：エンジン node:test・jest、画面 239 件。わざと壊す確認（mutation）は変わった 28 通りすべて見つかった）
- CppVisualizer の HAR-038 は 5-2 の a88ca48 が原因（ほかの言語の画面の JS の stub に `describeValue`・`flowOf` がない）。Cpp は直した。Python・Java・Go の分を**台帳 XR-036** に載せた（台帳の README は CppVisualizer のセッションの変更と混ざっているので、コミットしていない）
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. **5-3（流れと Promise の見せ方）**：async 関数・async ジェネレーターの流れの箱と、Promise の印の見せ方を画面の下書きで決めて ADR-106 に足す（async 関数の流れと返した Promise を結ぶか、`yield*` で止まった外側の流れの行、async ジェネレーターが終わりで止まったままのときに「リーク」と書かないか）。画面を見て分かったこと：async 関数の流れが「generator load (paused at yield, …)」と出る・決まっていない Promise のヒープの箱が空
2. **5-4（比べる）**：Map のビューの書き方 `Map(1) { P{…}: 2 }`（本物は `=>`）も D-番号に当てる。CppVisualizer の `check-siblings --all`。この道具は比べる相手にも今のバンドルを使うので、JS の比べは相手を今の JS 版のエンジン（`../JSInterpreter`）で作る手当てが要る。JS の画面の違いはすべて D-番号に当てる
3. 5-5（タグ）の前に：ほかの言語の CI はこの作業ブランチのタグで `npm run build:interp` を動かすので、新しいタグに上げるときは `../JSInterpreter-lezer` も取ってくる必要がある。台帳に XR を立てる
4. 残り（項目にしていない。Phase 4 の報告書の 4 節）：async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・P4-007 の道具・
   ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」。記録の写しを深さに比例しない形にする（共通コア）
5. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る（あれば台帳に XR を立てる）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
