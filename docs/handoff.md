# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。Phase 1 は済み。次は段階 L）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0 は済み（[phase0-report.md](phase0-report.md)。ADR-101〜103 を採用。push 済み）
- **Phase 1（比べる道具と違いの一覧）は済み**：報告書は [phase1-report.md](phase1-report.md)。コミット済み（191ab9a）・push はまだ（田中さんの許可を取ってから）。台帳 XR-029 も更新した（agentic-coding-notes。push はまだ）
  - 道具：`tests/tools/`（本物 `node-oracle.js`・今の JS 版 `current-js.js`・変数の状態 `state-changes.js`・違いの見分け方 `known-differences.js`）。
    止まる所の合わせ方は [ADR-103](adr/ADR-103-comparison-with-real-node.md) に追記した
  - 194 本＋`tests/cases` 13 本のうち 205 本を比べ、175 本が本物と同じ。違う 30 本は、違いの一覧 [differences.md](differences.md) の 10 件に当たる（一覧にない違いは 0）
  - テスト `tests/compare.test.js`（18 本）。`npm run compare` で 194 本を比べる。わざと壊す確認（mutation）は 42 通り
- 新しい JS 版の列は、評価器ができたら（Phase 2）`scripts/compare-three.mjs` の `ENGINES` と `tests/compare.test.js` に足す

### 次にやること

1. **段階 L（ループを作る）**：GoVisualizer の段階 L（`docs/loops/`・`scripts/loop.mjs`・進捗ファイル）を写す（[development-plan.md](development-plan.md) の 4 節）
2. Phase 2（評価器の作り直し）：ADR-102 の形で `src/engine/` に評価器を作り、3 つで比べる。違いの一覧の「新しい JS 版」の列を埋める
3. 田中さんが選ぶもの（学期後のマージの前でよい）：D-003（`process.stdout.write`。案 (a) で進める）・D-011（`let = 5;`。構文エラーのまま進める）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
