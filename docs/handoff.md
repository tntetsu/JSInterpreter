# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。段階 S は済み。次は Phase 0）

### 今の状態

- 台帳 XR-029（田中さん「XR-029 を進めてください」、GoVisualizer のセッションから）。決まっていることは [start-plan.md](start-plan.md) の 1 節
- **段階 S（立ち上げ）は済み**：`feature/interp-core` の 939d706（共通コアのタグ multilang-core-2026.12.05 と同じ）から `feature/js-lezer` を切り、worktree `../JSInterpreter-lezer` を作った。
  CppVisualizer のハーネス（hooks 6 つ・印・わざと壊す確認（mutation）・文書のテスト・CI）を写した（対応は [development-plan.md](development-plan.md) の 5 節）
- 段階 S で決めた 6 つ（worktree の名前・ADR は 101 番から・新しいエンジンは `src/engine/`・テストは `node:test`＋jest・CI は `ci-js-lezer.yml`・ループは Phase 1 の後）は、
  田中さんが「OK」（12-06。[start-plan.md](start-plan.md) の 2 節）
- push 済み（12-06、田中さんの許可）：d20fdf6。最初の CI が失敗した（CI の取り出し先 `…/JSInterpreter/JSInterpreter` で、master を守る hook が自分を止めた）。
  [HAR-001](harness/HAR-001-ci-checkout-is-protected-name.md) で直した（取り出し先を `JSInterpreter-lezer` に・hook が自分のリポジトリを守らない）。わざと壊す確認（mutation）は 28 通り

### 次にやること

1. （済み）HAR-001 の修正 c53a8e3 を push し、CI（`ci-js-lezer.yml`）が通った（12-06）
2. Phase 0（スパイク。人とのセッション）：`@lezer/javascript` を入れて評価する（今のパーサーのテスト・194 本を読めるか、エラーの位置）。
   ESTree の名前への組み直し、小さな評価器（共通コアの `drive`）、本物の Node との比べ方（出力・例外の文面・`node:inspector` で変数の状態）を決めて ADR-101〜に書く
3. 台帳 XR-029 の進み具合と地図の worktree の行は書いた（agentic-coding-notes 70a74a4、push 済み）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
