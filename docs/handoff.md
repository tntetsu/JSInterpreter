# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。段階 L の仕組みは済み。最初の 1 回は田中さんの起動を待つ）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0・Phase 1 は済み（[phase0-report.md](phase0-report.md)・[phase1-report.md](phase1-report.md)。ADR-101〜103。push 済み。45ff43c まで）
  - 比べる道具は `tests/tools/`・`npm run compare`。207 本を比べ 176 本が本物と同じ、違いはすべて [differences.md](differences.md) の番号に当たる
- **段階 L（ループ）の仕組みを作った**（GoVisualizer の段階 L を写した。コミット f2e2d6e、push はまだ。台帳 XR-029 にも書いた（コミット済み・push はまだ））
  - 仕様 [loops/README.md](loops/README.md)・1 回分の指示 [loops/prompt.md](loops/prompt.md)・人に返したこと [loops/inbox.md](loops/inbox.md)（まだ空）
  - 起動スクリプト `scripts/loop.mjs`（作業ブランチは `feature/js-lezer`。環境変数は `JSL_LOOP`）・ループの間だけ働く hook `.claude/hooks/loop-guard.py`
    （共通コア `src/core/`・今の JS 版 `src/lexer/`・`src/parser/`・`src/interpreter/`・`web/` なども止める）・テスト `tests/loop.test.js`（20 本）
  - `handoff-gate.py` は、ループの実行中（`.loop/running`）は人のセッションを止めない。確認の印の対象に `scripts/loop.mjs` を足した
  - 進捗 [progress.md](progress.md)：最初の項目は、評価器がまだないので、パーサーの構文エラーの残り（P2-001〜010。Phase 0 の 30 件のうち本物とそろわない 13 件から）
  - 確認：`npm test`（node:test 90・jest 316）・`coverage:check`（行 100%）・わざと壊す確認（mutation）68 通りすべて通った
- 新しい JS 版の列は、評価器ができたら（Phase 2）`scripts/compare-three.mjs` の `ENGINES` と `tests/compare.test.js` に足す

### 次にやること

1. push の許可を田中さんに尋ねている（このリポジトリの f2e2d6e 以降と、台帳 agentic-coding-notes の XR-029 の追記）
2. **田中さんにループの最初の 1 回を起動してもらう**：`node scripts/loop.mjs --items 1`（費用がかかるので起動は田中さん。`--dry-run` は通った：次の項目は P2-001）。
   終わったら、各回の記録（loops/README.md の 6 節）・`git log`・`inbox.md` を見て、仕組みの直す所を探す
3. Phase 2（評価器の作り直し）：ADR-102 の形で `src/engine/` に評価器の骨組みを人のセッションで作り、その後の項目を進捗に足す
4. 田中さんが選んだもの（2026-12-06）：D-003 は `process.stdout.write` を新しい JS 版に用意する。D-012 は strict でないモードも本物に合わせる（ADR-102 の決定 7）。
   D-011（`let = 5;`）はパーサーの回避 8 で済み（ADR-101 の決定 9）。どれも評価器の分は Phase 2 で作る

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
