# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。Phase 4 の ADR-105 を採用した。次は人のセッションで骨組み）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜3・段階 L は済み（ADR-101〜104）。Phase 3 の中身は [phase3-report.md](phase3-report.md) と [handoff-history.md](handoff-history.md) の「Phase 3 を閉じた時点」。
  比べる道具は `tests/tools/`・`npm run compare`（217 本中、新しい JS 版 214 本が本物と同じ。残りは D-013 の async 2 本・D-006）、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 4（async／await）の設計 [ADR-105](adr/ADR-105-async-await-and-jobs.md) を採用した**（人のセッション。★ の 4 点は田中さんが推奨の案に決めた）：
  自前の `Promise` と自前のジョブの列（マイクロタスク・タイマー）・**仮の時計**（0 ms は 1 ms、同じ時刻は作った順）・async 関数は 1 呼び出し 1 Trampoline で `await` は PAUSE・
  **async 関数の呼び出しを流れ `async: load()` にする**（`await` で `waiting`）・**捕まえなかった拒否は本物の Node と同じくプログラムを止める**・**async ジェネレーターと `for await` も Phase 4 で**（最後の項目）。
  `process.nextTick`・`setImmediate` はまだ対応しない。本物の Node で確かめた順（`await` は 1 回分・thenable と Promise で解決した Promise は遅れる・タイマー）も ADR の背景に書いた
- 開発計画の表（Phase 4 は進行中）・CLAUDE.md のステータス・ADR の索引と写しの印（ADR-105）を直した
- **push**（田中さんの許可。2026-12-06）：feature/js-lezer の 20a4311 まで。ADR-105 のコミットはまだ push していない
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. **Phase 4 の骨組み**（人のセッション。ADR-105 の「進め方」）：自前の Promise の最小・ジョブの列・async 関数の Trampoline と `await`・流れ。`tests/cases/13_async_order.js` が本物と同じ順になること、
   async を使わないプログラムのトレースが変わらないこと（Phase 3 の骨組みと同じ確かめ）。その後で進捗に P4 の項目を作り、ループに回す
2. push は田中さんの許可を取ってから（ADR-105 のコミット）
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜け（全体の計算が、ほかの流れのイベントのはさまったループの範囲で止まる）があるかを見る（あれば台帳に XR を立てる）
4. 残り（項目にしていない）：`yield*` で止まった外側の流れの行（Phase 5 の画面の前に決める）・ジェネレーターの中の名前の `yield` の構文エラー・`*constructor` の誤りの行・
   Phase 2 の「残り」（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）
5. ほかの言語が共通コアのタグを上げるときは、何もしなくてよい（XR-033 の誤りは JS だけに出る）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
