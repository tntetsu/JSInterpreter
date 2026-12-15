# ループの仕様書（段階 L。2026-12-06）

新しい JS のエンジン（作業ブランチ feature/js-lezer）の Phase 2〜4 の「決まった範囲を埋める作業」を、人の見ていない間に繰り返し進める仕組み（ループ）の仕様。
GoVisualizer の段階 L（2026-12-02）を写した。計画での位置は [development-plan.md](../development-plan.md) の 4 節。ここが今の正で、仕組みを変えたらここを直す。

**ループは、仕組みで縛る**。守ることは、この文書の約束ではなく、起動スクリプト（`scripts/loop.mjs`）・ループの間だけ働く hook（`.claude/hooks/loop-guard.py`）・
テスト（`tests/loop.test.js`）で強制する。

## 1. 人が決めること・ループに任せること

| 人（田中さんとのセッション） | ループ |
|---|---|
| 進捗ファイル（[progress.md](../progress.md)）の項目の一覧を作る・変える | 項目を 1 つずつ取り、埋める |
| 設計の判断（ADR が要るもの）。本物と違うままにするか（違いの一覧の「田中さんが選ぶ」） | ADR・選ぶことが要ると分かったら、`inbox.md` に書いて止まる |
| 共通コア（`src/core/`）・今の JS 版・台帳の変更 | 変えない（hook が止める）。要るなら `inbox.md` |
| push・タグ・公開の許可 | しない（hook が止める）。ローカルのコミットまで |
| ループを起動する。push の前に、コミットの列と `inbox.md`・各回の記録を見る | — |

## 2. 1 回分の作業

起動スクリプトが、まだの項目を 1 つ選び、新しいセッション（`claude -p`。前の回の会話を持ち越さない）に渡す。
セッションへの指示は [prompt.md](prompt.md)。中身の要点：

1. 項目の題と「済みの条件」を読む。必要なら引継ぎ・ADR・関係するソースを読む
2. 本物と比べる例を先に書き、本物の Node で動かす（動くプログラムは `tests/cases/*.js` を `tests/compare.test.js`・`npm run compare` で比べる。構文エラーは `tests/engine-parse.test.js` で `node:vm` と比べる）
3. 新しいエンジン（`src/engine/`）を直す。日本語の説明と英語の本物どおりの文面
4. 確認を流す：`npm test`・`npm run coverage:check`・`npm run mutation:check`（変わった通りだけ。Cpp-HAR-036）・（エンジンの振る舞いを変えたら）`npm run compare`
5. 進捗ファイルの、その項目のチェックボックスだけを `[x]` にし、引継ぎを今の状態にして、自分が変えたファイルを名指しでコミットする
6. 済まなければ、コミットしないで、なぜ済まないかを引継ぎに書いて終わる。人の判断が要るなら `inbox.md` に書く

## 3. 起動（L1）

```bash
node scripts/loop.mjs                 # 既定：10 項目・1 回あたり 5 ドル・全体で 2 時間
node scripts/loop.mjs --items 1       # 最初の起動（1 回だけ回して確かめる。development-plan.md の段階 L）
node scripts/loop.mjs --dry-run       # 選ぶ項目と、起動の前の確かめだけ（claude を呼ばない）
```

田中さんが 1 回起動し、以後は項目ごとにスクリプトが `claude -p` を呼び直す。スケジュール（cron・クラウド）では起動しない（GoVisualizer と同じ）。
モデルは、人とのセッションと同じもの（`--model`。既定は `claude-opus-5-5`）。

**起動の前に確かめること**（どれかが満たされなければ、起動しない）：

- 作業ツリーがきれい（コミットしていない変更がない）で、`feature/js-lezer` にいる
- `inbox.md` に、人がまだ見ていない項目がない
- `.claude/settings.json` が JSON として読め、ループの hook（`loop-guard.py`）を登録している（`-p` は形の誤った設定ファイルを知らせずに読み飛ばすため）
- **hook が本当に効く**：`claude -p` に、ループの hook が必ず止めるコマンド（`echo JSL_LOOP_PROBE`）を実行させ、出力（stream-json）に止めた記録があることを確かめる

## 4. 止まる条件（L2）と上限・人に返す条件（L4）

スクリプトが機械で判定する（Claude の自己申告に頼らない）。

| 条件 | 判定 | 止まり方 |
|---|---|---|
| **すべて済み** | 進捗ファイルにまだの項目がない、かつ確認の印（`.harness/` の coverage・mutation。画面の回帰 test-dom は、画面に載せる Phase 5 まで使わない）が今の中身とそろう | 完了 |
| 回数の上限 | この起動で `--items` 回 | 上限 |
| 時間の上限 | この起動で `--hours` を超えた（走っている回は、残りの時間で打ち切る） | 上限 |
| 1 回の費用の上限 | `claude -p --max-budget-usd`（超えた回は済まなかった回として数える） | その回だけ |
| 同じ項目が 3 回続けて済まない | 進捗ファイルの「試した回数」 | 人に返す |
| hook が同じ理由で 2 回止めた | stream-json の `hook_response` の `deny` の理由（1 回の中でも、続く回をまたいでも） | 人に返す |
| ループが `inbox.md` に書いた | 人がまだ見ていない項目が増えた | 人に返す |
| 作業ツリーが汚れたまま終わった・済みの印を付けたのに確認の印がそろわない・進捗ファイルのほかの行を変えた | git と印 | 人に返す |

**済んだ回**とは：新しいコミットがあり、作業ツリーがきれいで、進捗ファイルのその項目が `[x]` になり（ほかの行は変わらない）、確認の印が今の中身とそろうこと。

人に返すときは、スクリプトが `inbox.md` に理由を書いて止まる（終了コード 2）。

## 5. 状態（L3）

- [progress.md](../progress.md)：項目の一覧。行の形は `- [ ] P2-001 題 — 済みの条件（試した回数: 0）`。
  チェックボックスは、済ませた回のセッションが付ける。試した回数は、スクリプトが済まなかった回に上げる
- 引継ぎ（[handoff.md](../handoff.md) の「0. 最新」）：各回のセッションが終わる前に書く（Stop の hook が強制する）。次の回のセッションは、SessionStart の hook でこれを見る
- [inbox.md](inbox.md)：人に返したこと。人が見て片付けたら、その項目を「済み」にする

## 6. 監査（L5）

- **各回の記録** `docs/loops/runs/NNNN.md`（スクリプトが書いてコミットする）：取った項目・結果（済み／済まない／人に返す）・その回のコミット・変えたファイル・確認の印・hook が止めた回数と理由・費用・時間
- **生のログ** `.loop/NNNN.jsonl`（`claude -p --output-format stream-json --include-hook-events`。版管理の外）。受け取るたびに書き足すので、回の途中でも `tail -f .loop/NNNN.jsonl` で様子が見える（GoVisualizer の HAR-008）
- **実行中の印** `.loop/running`（ループのプロセス番号。終われば消える）。ループの実行中は、人のセッションはこのリポジトリのファイルに触らない（触ると、その回を「人に返す」になる）。引継ぎの hook はこの印がある間、人のセッションに引継ぎを書かせない（GoVisualizer の HAR-008）
- 田中さんは、push の前に `git log`・`inbox.md`・各回の記録を見る

## 7. 許すこと・許さないこと

ループの間（スクリプトが環境変数 `JSL_LOOP=1` を付けて `claude -p` を呼ぶ）だけ、hook `loop-guard.py` が次を止める。

- 許す：このリポジトリのファイルの編集（下の「止める」を除く）、ローカルのコミット（ループの起動を、田中さんのコミットの許可とみなす。GoVisualizer と同じ）
- 止める：
  - `git push`・`git tag`（一覧を見るのは通す）・`git remote`・`git config`・`gh`・入れ子の `claude`
  - このリポジトリとセッションの一時ディレクトリ（`/tmp/claude-*`）の外への書き込み（master の `../JSInterpreter`・兄弟のリポジトリ・台帳も）
  - 共通コアと今の JS 版：`src/core/`・`src/lexer/`・`src/parser/`・`src/interpreter/`・`src/errors.js`・`src/index.js`・`web/`（共通コアは `../JSInterpreter-core` で変えてタグで取り込む。今の JS 版はマージまで比べる相手として残す）
  - ハーネスとループ自身の変更：`.claude/`・`.github/`・`.harness/`（確認の印）・`scripts/loop.mjs`・`docs/loops/README.md`・`docs/loops/prompt.md`・
    `tests/loop.test.js`・`tests/harness.test.js`・確認のスクリプト（`scripts/coverage-check.mjs`・`scripts/mutation-check.mjs`・`scripts/harness-stamp.mjs`）
  - 確かめ用の印のコマンド（`JSL_LOOP_PROBE`）
  - このリポジトリとセッションの一時ディレクトリの外のスクリプトを動かすこと（`node`・`python3`・`bash` などに渡す・直接動かす。`cd` でたどる。[LOOP-002](LOOP-002-outside-script-wrote-ledger.md)）
  - 確認（`npm test`・`test:jest`・`coverage:check`・`mutation:check`・`compare`）を `run_in_background` で流すこと（前景で終わりまで待たせる。GoVisualizer の LOOP-001）
- push・公開の確認（`.claude/settings.json` の `ask`）は、`-p` では人に尋ねられないので通らない。ループの hook は、それより前に理由を付けて止める
- **止めきれないもの**：hook はコマンドの文面を読むので、`node -e`・`python3 -c` の中で直接ファイルを書くこと（確認の印 `.harness/` を書き換えるなど）や、`npm --prefix <外>` のように外のスクリプトを間接に動かすことまでは読めない。
  スクリプトが済んだ回を判定するときに、確認の印を自分で照らし合わせ、人が push の前に各回の記録とコミットを見ることで補う

## 8. ループで起きた失敗

HAR と分けて `docs/loops/LOOP-NNN-*.md` に記録する（GoVisualizer と同じ）。形は HAR と同じ（起きた失敗・変えた仕組み・確かめ方）。
ループの仕組みを直すのは、人とのセッションで行う（ループは自分の仕組みを変えられない）。

- [LOOP-001](LOOP-001-stale-stamp-after-fix.md)：落ちた確認だけを流し直し、通っていた確認の印が古いまま、済みの回が人に返った
- [LOOP-002](LOOP-002-outside-script-wrote-ledger.md)：外のスクリプトを `node` で動かし、台帳の一覧を書き換えた
- [LOOP-003](LOOP-003-heredoc-data-read-as-command.md)：heredoc でテストに書き足したコメント（`// ──`）を、外のスクリプトを動かすコマンドと読んで止めた

## 9. 比べるために残すもの

各回の記録から、回数・費用・時間・止まった理由・hook が止めた回数を数える。比べる相手は GoVisualizer のループ（Phase 2〜7）。
