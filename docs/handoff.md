# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-07。Phase 4（async／await と Promise）を閉じた。次は Phase 5（画面に載せる））

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。Phase 4 の中身は [phase4-report.md](phase4-report.md) と [handoff-history.md](handoff-history.md) の「Phase 4 を閉じた時点」。
  比べる道具は `tests/tools/`・`npm run compare`（**219 本中 218 本が本物と同じ**。残りは D-006。まだ一覧にない違い 0）、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 4 を閉じた**（人のセッション、12-07。田中さんの依頼）：報告書 [phase4-report.md](phase4-report.md)・開発計画の表（4 は済み）・CLAUDE.md のステータス・
  ADR-105 の決定 7 の文言（ジョブから出た例外は作った行。P4-004）と「結果（Phase 4 を閉じた時点）」。**閉じるコミット a686a47 まで push した**（田中さんの許可）
- ループの 11〜13 回目（記録 0040〜0046）で P4-001〜007 を済ませた（約 236 分・約 14.6 ドル。人に返したのは P4-004・P4-005 の 2 回で、どちらも確認の時間が原因）
- **CI が 12-05 の 732539e から 18 回落ち続けていたのを直した**（HAR-004。CppVisualizer のセッションの指摘、12-07）：`tests/.cache/`（生成物）を指す文書のテストと、P2-108。
  P2-108 は、CI の `coverage:check` で本物を動かす子が `NODE_V8_COVERAGE` を受け継ぎ、V8 が文面を変えていた（手元はキャッシュが隠した）。子には空の値で渡す（`node-oracle.js` の `childEnv`）。
  キャッシュを作り直したら出た、本物の時間で揺れる P4-001 の例も直した。本物の Node の版は `.node-version`（22.23.1）で決める（CI・`npm run doctor`・`tests/docs.test.js`）。
  わざと壊す確認（mutation）が SIGKILL で残した `/tmp/jsl-mutation-*` 18 個を片付け、起動のときに前の回の残りを片付けるようにした。**cd2e0ac まで push し、CI は通った**（47736296209。田中さんの許可）
- **わざと壊す確認（mutation）**：HAR-003（比べるテストを記録しないで動かす。`engine-eval.test.js` 500 秒 → 19 秒）と、Cpp-HAR-036 の写し（台帳 XR-034。ふだんは壊すファイルかテストのファイルが変わった通りだけ、
  全部 `-- --all` は高々 1 日 1 回人の手で。1 日たったら SessionStart の hook が知らせる）。P4-006 は 12 分で済んだ（P4-001・P4-002 は 40 分前後）
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. **Phase 5（画面に載せる）は、田中さんが別のセッションで始める**（12-07）。**段取りは [phase5-plan.md](phase5-plan.md)**（12-07 に作った。3 節の A・B は決まった：A は今の JS 版を**置き換える**、B は JS の画面の違いをすべて違いの一覧の D-番号に当てる。次は 5-1（エンジンの出し口））：JSVisualizer の作業ブランチの JS の言語プロファイルを新しいエンジンに替える（`JSDebugger` と同じ API）。人とのセッションで進める（共有の土台）。
   流れ（ジェネレーター・async 関数・async ジェネレーター）を画面に出す所（`valueModel.flowOf`・止まっている流れの箱）と Promise の印の見せ方を決める。終わりの条件は `check-siblings --all`。始める前に、開発計画の Phase 5 の行と JSVisualizer の作業ブランチの今を読む
2. 残り（項目にしていない。報告書の 4 節）：async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・本物の側の道具が async ジェネレーターの中で止まらない所（P4-007）・
   `yield*` で止まった外側の流れの行（Phase 5 の画面の前に決める）・ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る（あれば台帳に XR を立てる）
4. ほかの言語が共通コアのタグを上げるときは、何もしなくてよい（XR-033 の誤りは JS だけに出る）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
