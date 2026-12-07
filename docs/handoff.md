# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-07。Phase 5 の 5-3（流れと Promise の見せ方）を済ませた。次は 5-4（比べる））

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。比べる道具は `tests/tools/`・`npm run compare`、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 5 の段取りは [phase5-plan.md](phase5-plan.md)**、決定は [ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)。5-0〜5-2 は済み（5-2 と画面を目で見た分は [handoff-history.md](handoff-history.md)）。
  エンジン 3cba075・画面 ccb5ae2 まで push した（12-07、田中さんの許可）
- **5-3 を済ませた**（人のセッション、12-07）。田中さんが画面の下書きを見て選んだ（ADR-106 の決定 9・12）：Promise の箱は本物の console.log 風（`<pending>`）、
  async 関数の Promise と止まっている流れの箱を矢印で結ぶ、await で待ったまま終わった流れは「待ったまま終わった」（リークと書かない）。そのまま直したもの：
  - 流れの箱の言葉は種類ごと（「async 関数 load（5 行目の await で待っている）」）。コールスタックのビューの見出しの二重（「gen: count(3) · gen: count(3)」）
  - **最後のイベントは、いつも main の Program の exit**（決定 10。イベントループを Program の exit の前に回す。それまでは最後のステップが流れの中で、流れの最後の状態が記録されなかった）。
    比べる道具は同期の部分の終わりを `JSDebugger.syncEnd` で見分ける
  - `yield*` で止まった外側の流れの行を `yield*` の行に（決定 11。`EngineRecorder.switchFlow`。共通コアは変えない）
  - 画面（`../JSVisualizer-multilang`）：言語プロファイルの省ける項目 `valueModel.boxCells`・`generatorFlows.words`・`flowEnd`、特別なマスの印 `../JSVisualizer-multilang/src/utils/box-cells.js`（JS だけが使う）。245 件すべて通る
  - 確かめたこと：エンジン `npm test`（node:test 245 件・jest 317 件）・`coverage:check`。わざと壊す確認（mutation）：変わった 39 通りすべてをテストが見つけた。画面は Playwright で目で見た（ADR-106 の「結果（5-3）」）
  - **両方のリポジトリでコミットした（push はまだ）**。コミットの番号は `git log` の最新（エンジン「feat(engine): Phase 5 の 5-3」、画面「feat(view): …5-3」）
- CppVisualizer の HAR-038（5-2 の a88ca48 で、ほかの言語の画面の JS の stub のビルドが落ちる）：Python・Java・Go の分は**台帳 XR-036**（台帳の README は CppVisualizer のセッションの変更と混ざっているので、コミットしていない）
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. **5-4（比べる）**：CppVisualizer の `check-siblings --all` で Python・Java の画面が変わらないこと、GoVisualizer の `test:dom` で Go の画面が変わらないことを確かめる。
   この道具は比べる相手にも今のバンドルを使うので、JS の比べは相手を今の JS 版のエンジン（`../JSInterpreter`）で作る手当てが要る。JS の画面の違いはすべて D-番号に当てる
   （Map のビューの書き方 `Map(1) { P{…}: 2 }`（本物は `=>`）・C++ の `pair<int, int>{…}` のエスケープ・最後のステップが Program の exit になったことも）
2. 5-5（タグ）の前に：ほかの言語の CI はこの作業ブランチのタグで `npm run build:interp` を動かすので、新しいタグに上げるときは `../JSInterpreter-lezer` も取ってくる必要がある。台帳に XR を立てる
3. 残り（項目にしていない）：async ジェネレーターの `next()` が返した Promise と流れを結ぶか（5-3 の「まだ」）・async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・P4-007 の道具・
   ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」。記録の写しを深さに比例しない形にする（共通コア）
4. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る。PyVisualizer の `yield from` で止まった外側の流れの行（決定 11 と同じ抜け）も見る（あれば台帳に XR を立てる）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
