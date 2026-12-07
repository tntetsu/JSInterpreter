# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-07。Phase 5 の 5-5（タグ）で、画面とエンジンにタグを付けた（手元。push は田中さんの確認待ち）。次は 5-6（閉じる））

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。違いの一覧は [differences.md](differences.md)（D-001〜022。D-018〜022 は画面で見える違い）
- **Phase 5 の段取りは [phase5-plan.md](phase5-plan.md)**、決定は [ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)。5-0〜5-3 は済み（5-3 は [handoff-history.md](handoff-history.md)）。
  エンジン 65e9642・画面 5536974 まで push した（12-07、田中さんの許可）
- **5-4 を比べ終えた**（人のセッション、12-07。ADR-106 の「結果（5-4）」）：
  - Python 28 本は同じ。Java 2 本・Go 4 本は意図した直しの分だけ違う（`<String>` のエスケープ・呼び出しツリーの関数を `ƒ 名前` に）。台帳 XR-037 に書いた
  - JS は相手を今の JS 版のエンジンにして 49 本を比べ、48 本の違いはすべて D-007・D-018〜022 に当たる。比べ方の一時的なスクリプトはリポジトリに入れていない
  - 比べて見つけた誤りを直した：文の全体の強調と Program の行（決定 13）、かっこの式の範囲（`parse.js` の `parenRange`）、メソッドの中の `this`・クラスの中の名前（決定 14）、
    画面の呼び出しツリーの `→ {}`（`fmtArg`）・式のビューの宣言の前の `let`（`varCell`）
  - ほかの言語の手元のビルドは stub の名前が足りず落ちる（台帳 XR-036）ので、一時的な作業ツリーで stub に足して比べた（ほかのリポジトリは変えていない）
  - 確かめたこと：エンジン `npm test`（node:test 248 件・jest 317 件）・`coverage:check`、画面 250 件。わざと壊す確認（mutation）：変わった 32 通りすべてをテストが見つけた
  - エンジン 9125b83・画面 109481c まで push した（12-07、田中さんの許可）。台帳の XR-036・037 も、別のセッションの 0e6f73c ごと push した（田中さんの許可）
- **印の扱い（田中さんが案 1 を選んだ。HAR-005）**：このリポジトリに `scripts/check-siblings.mjs` を作った（CppVisualizer の道具はあちらのセッションで変える決まり。写しは台帳 XR-038）。
  6 つの言語（JS・Python・Java・C・C++・Go）を前のタグと比べ、違いがすべて認めた違いの一覧 `scripts/siblings-accepted.json`（前と後の表示のハッシュと理由）に載っていれば印を書く。
  一覧は JS 48・Go 4・Java 2・C++ 2 本（C++ の `pair<int, string>`・`Stack<int>` はエスケープの直し）。印の対象に、エンジンと一覧も入れた（`harness-stamp.mjs` の `also`）
  - 言語を選ばずに流し直し、認めていない違い 0 で印を書いた（C 26・Python 28 本は同じ）。エンジン 9afa0b3・台帳 2b7469c（XR-038）まで push した（12-07、田中さんの許可）
- **5-5（タグ）**（12-07）：印 siblings が今のソースと合うことを確かめ（`harness-stamp.mjs check siblings`）、手元に 2 つのタグを付けた（注釈付き。**まだ push していない**）：
  - 画面 `multilang-2026.12.07`（109481c。hook が印を照らし合わせて通した）
  - エンジン `multilang-lezer-2026.12.07`（9afa0b3。ほかの言語の CI が `../JSInterpreter-lezer` に取る相手。台帳 XR-037。既存の `multilang-core-*`・`multilang-master-*` にそろえた名前）
  - 2 つのタグのきれいな作業ツリーで、エンジンの `npm ci` → 画面の `npm ci`・`build:interp` が通ることを確かめた（XR-037 の手当てのとおり）
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼

### 次にやること

1. **タグの push**（田中さんの確認を取る）：画面 `git -C ../JSVisualizer-multilang push origin multilang-2026.12.07`、エンジン `git push origin multilang-lezer-2026.12.07`（ブランチの bbe25b2 以降の push も一緒に）。
   push したら台帳 XR-037 の「各リポジトリの今」を直す（ほかの言語の CI がタグを上げるかは、あちらのセッションで）
2. 5-6（閉じる）：報告書 `phase5-report.md`・開発計画・CLAUDE.md・引継ぎ
3. 残り（項目にしていない）：async ジェネレーターの `next()` が返した Promise と流れを結ぶか（5-3 の「まだ」）・async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・P4-007 の道具・
   ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」。記録の写しを深さに比例しない形にする（共通コア）
4. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る。PyVisualizer の `yield from` で止まった外側の流れの行（決定 11 と同じ抜け）も見る（あれば台帳に XR を立てる）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
