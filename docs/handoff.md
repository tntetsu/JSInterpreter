# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。Phase 0 はほぼ済み。ADR-102 の判断待ち）

### 今の状態

- 台帳 XR-029。段階 S（立ち上げ）は済み（前の分は [handoff-history.md](handoff-history.md)）
- **Phase 0（スパイク）**：報告書は [phase0-report.md](phase0-report.md)。コミット済み（326d3a1）・push はまだ（田中さんの許可を取ってから）
  - パーサー（[ADR-101](adr/ADR-101-parser-lezer-estree.md)、採用）：`src/engine/parse.js`。`@lezer/javascript` の読み違い 7 つを回避し、194 本・乱数の式 15,000 個で acorn と同じ AST。
    構文エラーは 30 件中 23 件で誤りの有無、16 件で文面が本物と同じ（残りは early errors と V8 の文面。Phase 2）
  - 本物との比べ方（[ADR-103](adr/ADR-103-comparison-with-real-node.md)、採用）：`vm.Script` でスクリプトとして動かす（`node main.js` は CommonJS なので使わない）・`node:inspector` で変数を読む
  - 評価器の形と値（[ADR-102](adr/ADR-102-evaluator-and-values.md)、**提案**）：試作 `scripts/spike/mini-eval.mjs` で、扱える 168 本のうち 164 本が本物と同じ
- 足した依存：`@lezer/javascript`・`@lezer/common`・`acorn`（開発用）。わざと壊す確認（mutation）は 37 通り（ADR-101 の 9 通りを足した）

### 次にやること

1. **田中さんに ADR-102 の判断をもらう**：値をホストの JS の値にするか・例外の文面と `console.log` の書き方を自前で作るか。了承されたら「採用」にして Phase 0 を済みにする
2. Phase 1（比べる道具と違いの一覧）：`scripts/spike/node-oracle.mjs`・`corpus.mjs` を `tests/tools/` に移し、新しい JS 版・今の JS 版・本物の 3 つで比べる。変数の状態の比べ方（止まり方の合わせ方）を ADR-103 に追記する
3. 台帳 XR-029 に Phase 0 の進み具合を書いた（agentic-coding-notes f651cea。push はまだ。田中さんの許可を取ってから）
4. 授業の演習 2 本が `process.stdout.write` を使う（Node の API）。扱いを Phase 1 の違いの一覧で決める

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
