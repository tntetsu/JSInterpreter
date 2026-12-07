# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-07。Phase 5（画面に載せる）の 5-1（エンジンの出し口）を済ませた。次は 5-2（画面をつなぐ））

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。Phase 4 までの中身は [phase4-report.md](phase4-report.md) と [handoff-history.md](handoff-history.md)。
  比べる道具は `tests/tools/`・`npm run compare`（219 本中 218 本が本物と同じ。残りは D-006）、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 5 の段取りは [phase5-plan.md](phase5-plan.md)**。5-0（田中さんの決定）：A は今の JS 版を**置き換える**、B は JS の画面の違いをすべて D-番号に当てる
- **5-1 を済ませた**（人のセッション、12-07。田中さんの依頼）：[ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)（画面への出し方）。
  `src/engine/values.js` の `describeValue(v)`（トレースの値の種類と欄：関数・クラス・ジェネレーター・Promise・Accessor・Map・Set など）と `flowOf(v)`（ジェネレーター・async ジェネレーターの流れの番号）を、
  `src/engine/debugger.js`（バンドルの入口）から出す。画面はこの 2 つだけで値を見分け、エンジンの中（`WeakMap`）に手を入れない。写しの印（Promise・Accessor）は形でなく一覧で見分ける。
  ブラウザ向けに esbuild でまとめたものでも同じ答えになることをテストで確かめる（`tests/engine-values.test.js`）
- 「利用者のコードを動かさない」の例で、エンジンの誤りを 3 つ直した（Phase 2 から）：写しが `get [Symbol.toStringTag]()` を呼んでいた・クラスのフィールドの初期化とエラーの文面が `static get name()` を呼んでいた・
  `console.log.name` が空だった（比べる道具の本物の側も差し替えで空にしていたので両方直した。道具が変わったので本物の答えのキャッシュは作り直しになった）。
  キャッシュを作り直して出た、本物の時間で揺れるタイマーの例（3 ms と 2 ms）は、差を広げた
- 確かめたこと：`npm test`・`coverage:check`（行 99.9%・分岐 97.9%）・わざと壊す確認（mutation）（変わった 20 通りと、ADR-106 の約束を壊す 5 通りを足した 9 通り。すべてテストが見つけた）。**34bdc83 でコミットした（push はまだ。するときは田中さんの許可を取る）**
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. **5-2（画面をつなぐ）**：`../JSVisualizer-multilang` で、`build:interp` を新しいエンジン（`src/engine/debugger.js`。このリポジトリの作業ツリー）に向け、画面の言語プロファイル（`../JSVisualizer-multilang/src/lang/javascript.js`）の `valueModel` を
   `describeValue`・`flowOf` で書き直す。`__type__` に頼る画面の 9 つのファイル（一覧は [phase5-plan.md](phase5-plan.md) の 1 節）を言語プロファイルを通す形に直す（ほかの言語の画面を変えない）。
   値の見分けを 1 つずつ（関数 → クラス・インスタンス → Map・Set → ジェネレーター → Promise）通して、画面で確かめながら進める。画面の作業ブランチは共有の土台なので人とのセッションで
2. 5-3（流れと Promise の見せ方。async 関数の流れと返した Promise を結ぶか、`yield*` で止まった外側の流れの行）は、画面の下書きを見てから決めて ADR-106 に足す
3. 残り（項目にしていない。Phase 4 の報告書の 4 節）：async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・本物の側の道具が async ジェネレーターの中で止まらない所（P4-007）・
   ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）
4. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る（あれば台帳に XR を立てる）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
