<!-- 反映済み: Cpp-HAR-044 -->
# ハーネス（エージェントが動く環境）の記録（feature/js-lezer）

JSInterpreter の作業ブランチ `feature/js-lezer`（JS の Lezer 化と評価器の作り直し。台帳 XR-029）のハーネス（テスト・本物との比較・hooks・権限・CI・スクリプト）と、その変更の記録。

**ハーネスの正は CppVisualizer**（[sources-of-truth.md](../sources-of-truth.md) の 1 節）。ここにあるものはその写しで、段階 S（2026-12-06）に写した（対応は [development-plan.md](../development-plan.md) の 5 節）。写したファイルの中の `Cpp-HAR-NNN` は CppVisualizer の `docs/harness/` の記録を指す。先頭の `<!-- 反映済み: Cpp-HAR-NNN -->` は、CppVisualizer のどの HAR まで読んで、こちらに要るかを決めたか（`tests/docs.test.js` が、CppVisualizer が手元にあるときに向こうの最新と比べる）。

Cpp-HAR-001〜035 のうち、画面の道具に付いたもの（Cpp-HAR-004 の画面の比較・012 以外の 013〜015・017・023〜025・033）は、画面に載せる Phase 0・5 で道具と一緒に写す。gcc・gdb に付いたもの（Cpp-HAR-002・018）は、本物の Node との比べ方を決める Phase 0 で考える。マニュアル（Cpp-HAR-019）は、この作業ブランチでは作らない（JSVisualizer のマニュアルへの影響は、違いの一覧に書く）。 Cpp-HAR-037（わざと壊す確認のテストをグループごと止める）は 2026-12-07 に写した（`mutation-check.mjs` の `spawnGroup`・`killGroup`。台帳 XR-035）。 Cpp-HAR-038（画面の作業ブランチの変更で、ほかの言語の画面の JS のエンジンの stub のビルドが落ちる）は、このリポジトリに写すものはない（JS のエンジンを stub にしていない）。原因は 5-2 の画面の a88ca48 なので、Python・Java・Go の画面の分を台帳 XR-036 に載せた。 Cpp-HAR-043（3 つの確認を同時に流すとき、深い再帰の画面のテストだけを単独で流す）は、このリポジトリに写すものはない（ブラウザで画面を開くテスト `ui-deep-recursion.test.js`・`test:dom` がここにはない。深い再帰の例は記録しないで動かして比べる：HAR-003。2026-12-29 に読んだ）。 Cpp-HAR-044（どのテストも届かない行を、カバレッジがふだん「通っている」と数えていた）は、C++ のエンジンの直しと題材は写すものがなく、`coverage:check` の読み方の決まりだけを下の表に写した（2026-12-29）。

## ルールと、それを強制している仕組み

| ルール | 仕組み | 確かめているテスト |
|---|---|---|
| JSInterpreter（master）・JSVisualizer・BhvVisualizer（運用中）を書き換えない | PreToolUse の hook [`.claude/hooks/protect-production.py`](../../.claude/hooks/protect-production.py)：そのファイルの Edit・Write と、書き換えるコマンドを止める（Cpp-HAR-007・026・035）。この worktree（`../JSInterpreter-lezer`）と、共通コア・画面の作業ブランチの worktree は止めない | `tests/harness.test.js` |
| push・タグの push・公開につながる操作は、確認を取る | `.claude/settings.json` の `permissions.ask` と、hook [`.claude/hooks/command-guard.py`](../../.claude/hooks/command-guard.py) | `tests/harness.test.js` |
| `pkill -f`・`killall`・待ちの条件の `pgrep -f` を使わない（自分のシェルに当たる） | hook `command-guard.py` が止める（Cpp-HAR-005・034） | `tests/harness.test.js` |
| 共有のリポジトリ（agentic-coding-notes・ほかの worktree）で、ほかのセッションの変更を自分のコミット・push に入れない | hook `command-guard.py`（Cpp-HAR-029・032。ブランチの push は確かめたコミットを名指しした `push origin <コミット>:main` だけ：Cpp-HAR-040） | `tests/harness.test.js` |
| リポジトリの直下に、決まったもの以外を置かない | テスト（Cpp-HAR-006） | `tests/harness.test.js` |
| テストが通り、通っていない行に理由がある状態で push する | CI（[`.github/workflows/ci-js-lezer.yml`](../../.github/workflows/ci-js-lezer.yml)。この作業ブランチの push で `npm run coverage:check` と今の JS 版の jest のテスト。文書だけの push では走らない。Cpp-HAR-028） | `tests/harness.test.js` |
| `src/`・`tests/` を変えたら、コミットの前に `npm run coverage:check` を通す。「理由のない行」と言われたら、流し直して通っても「測り方のぶれ」で済ませず、その行に届くテストがあるかを確かめる（届く例を書いて動かす。届かない守りの行なら理由を登録する。Cpp-HAR-044。これは読み方の決まりで、仕組みはない） | 印（`.harness/coverage.json`）と hook [`.claude/hooks/commit-gate.py`](../../.claude/hooks/commit-gate.py) | `tests/harness.test.js` |
| 新しいエンジンを変えたら、コミットの前に画面の回帰テスト（`test:dom`）を流す | `commit-gate.py`。画面の回帰テストの道具を作る（Phase 0）までは求めない | `tests/harness.test.js` |
| テスト・hook・ソースを変えたら、わざと壊したコードをテストが見つけることを確かめる（わざと壊す確認（mutation）） | [`scripts/mutation-check.mjs`](../../scripts/mutation-check.mjs)（`npm run mutation:check`。2026-12-07 の時点で 98 通り）が、前に通ってから壊し方・壊すファイル・テストのファイルが変わった通りだけを流し、見つけた通りの鍵を印（`.harness/mutation.json`）に書く。`commit-gate.py` とループの起動スクリプトが、変えたファイルに関わる通りの印を `--status` で照らし合わせる。全部の通り（`--all`）は高々 1 日 1 回、人の手で流し、1 日以上たったら SessionStart の hook が知らせる（Cpp-HAR-001・010・031・036、台帳 XR-034） | `tests/harness.test.js`・`tests/loop.test.js` |
| 画面（JSVisualizer の作業ブランチ）にタグを付ける前に、6 つの言語の画面の違いがすべて意図したものだと確かめる | [`scripts/check-siblings.mjs`](../../scripts/check-siblings.mjs) が JS・Python・Java・C・C++・Go を前のタグと比べ、違いがすべて認めた違いの一覧（[`scripts/siblings-accepted.json`](../../scripts/siblings-accepted.json)。前と後の表示のハッシュと理由）に載っていれば印（`.harness/siblings.json`）を書く。`commit-gate.py` が `../JSVisualizer-multilang` での `git tag`（タグを作る形だけ。`--sort`・`--contains` などの一覧の形は通す：Cpp-HAR-041）の前に照らし合わせる（HAR-005。Cpp-HAR-004・015）。作業ツリーの名前に作ったプロセスの番号を入れ、起動のときに前の回の残り（SIGKILL で止められたもの）を、兄弟のリポジトリの分も片付ける（Cpp-HAR-042） | `tests/siblings.test.js` |
| 文書が指すファイルは実在する。HAR は索引にある。他のリポジトリに回す課題は台帳の番号で指す | テスト。文書を変えたコミットの前に、`commit-gate.py` がその場で流す（Cpp-HAR-016・022） | [`tests/docs.test.js`](../../tests/docs.test.js) |
| 他のリポジトリに回した課題を見落とさない | SessionStart の hook [`.claude/hooks/cross-repo-ledger.py`](../../.claude/hooks/cross-repo-ledger.py)（台帳の、JSInterpreter に関係する「まだ」の項目を見せる） | `tests/harness.test.js` |
| 利用者が頼まずにセッションを終えても、次のセッションで続きができる | Stop の hook [`.claude/hooks/handoff-gate.py`](../../.claude/hooks/handoff-gate.py)（Cpp-HAR-020）と SessionStart の hook [`.claude/hooks/handoff-show.py`](../../.claude/hooks/handoff-show.py)（Cpp-HAR-027） | `tests/harness.test.js` |
| 引継ぎ・CLAUDE.md を今のことだけに保つ。ADR の写しを古くしない | [`docs/sources-of-truth.md`](../sources-of-truth.md)・反映済みの印・長さの上限（Cpp-HAR-021） | `tests/docs.test.js` |
| 本物の Node と同じに動く。違いはすべて一覧にある | 本物と比べるテスト（ADR-103。`tests/compare.test.js`・`tests/engine-parse.test.js`・`npm run compare`） | `tests/compare.test.js` |
| ループ（人の見ていない間の作業）は、決めた範囲から出ない：push・タグ・`gh`・リポジトリの外・共通コアと今の JS 版・ハーネスとループ自身を変えない。確認を前景で流す | 環境変数 `JSL_LOOP=1` のときだけ働く hook [`.claude/hooks/loop-guard.py`](../../.claude/hooks/loop-guard.py) と、起動スクリプト [`scripts/loop.mjs`](../../scripts/loop.mjs)（hook が効くかを起動の前に確かめる・済んだ回を機械で判定する・人に返す）。仕様は [loops/README.md](../loops/README.md)（GoVisualizer の段階 L を写した） | [`tests/loop.test.js`](../../tests/loop.test.js) |
| ループの実行中に、人のセッションが作業ツリーを汚さない | `handoff-gate.py` が、実行中の印（`.loop/running`）がある間は人のセッションに引継ぎを書かせない（GoVisualizer の HAR-008） | `tests/harness.test.js` |

**わざと壊す確認（mutation）について**：テストされる側のコードをわざと壊し、テストが失敗する（誤りを見つける）ことを確かめる。見張り続けたい誤りを人が選んで表（`scripts/mutation-check.mjs` の `MUTATIONS`）に書く（CppVisualizer の `docs/harness/README.md` と同じ）。

## ハーネスの変更の記録（HAR）

失敗が起きたら、指示を足すだけで済ませず、ハーネスの側を直し、ここに `HAR-NNN-*.md` として記録する。

| HAR | 失敗・きっかけ | 仕組み | 状態 |
|---|---|---|---|
| [001](HAR-001-ci-checkout-is-protected-name.md) | CI の取り出し先が `…/JSInterpreter/JSInterpreter` で、運用中の master を守る hook が自分自身を止めた（最初の CI） | `ci-js-lezer.yml` の取り出し先・`protect-production.py` が自分のリポジトリを守る対象に入れない・`tests/harness.test.js`・わざと壊す確認（mutation）に 2 通り | 済み |
| [002](HAR-002-loop-dir-not-allowed-at-root.md) | ループの 1 回目：直下に置くもののテストが `.loop/` を許さず、`npm test` が必ず落ちて人に返った（写すときに GoVisualizer との差を見なかった） | `tests/harness.test.js` の許す一覧に `.loop`・1 回分の指示に一時ファイルの置き場所 | 済み |
| [003](HAR-003-recorded-compare-too-slow-for-mutation.md) | 本物と比べるテスト（`compareTest`）が毎回記録して動かし、深い再帰の例で `engine-eval.test.js` が 8 分。わざと壊す確認（mutation）がループの時間に収まらず、P4-005 が人に返った | `tests/tools/next-js.js` の `runPlain`（記録しないで比べる）・小さな例は記録しても同じことを確かめる | 済み |
| [004](HAR-004-ci-failed-only-on-ci.md) | 手元では通るのに CI だけで 18 回落ち続けた（`.gitignore` の生成物を指す文書・本物を動かす子がカバレッジの設定を受け継ぎ V8 の文面が変わった。手元はキャッシュが隠した）。わざと壊す確認（mutation）の一時的な作業ツリーが SIGKILL で /tmp に 18 個残った | `tests/docs.test.js`（無視されるパスを除く・`.node-version` の版で流す）・`node-oracle.js` の `childEnv`・`.node-version` と CI の `node-version-file`・`npm run doctor`・`mutation-check.mjs` の `staleMutationDirs` | 済み |
| [005](HAR-005-siblings-stamp-with-accepted-diffs.md) | 画面のタグの前の印が、意図した違い（Phase 5 の JS・Java・Go）があると書けない。このリポジトリには印を書く道具もなかった | `scripts/check-siblings.mjs`・認めた違いの一覧 `scripts/siblings-accepted.json`（`scripts/lib/siblings.mjs`）・印の対象にエンジンと一覧（`harness-stamp.mjs` の `also`）・`tests/siblings.test.js`・わざと壊す確認（mutation）に 4 通り | 済み |
| [006](HAR-006-ci-shallow-checkout-no-tags.md) | 配布物のテストが CI だけで落ちた（浅い取り出しには共通コアのタグがなく、`BUILD.core` が `null`）。CI で履歴とタグも取り出す |

## エージェントが使う道具

| 道具 | 使い方 |
|---|---|
| 全テスト | `npm test`（`node:test` の `tests/*.test.js` と、今の JS 版の jest のテスト） |
| 今の JS 版のテストだけ | `npm run test:jest` |
| カバレッジの抜け | `npm run coverage:check`（新しいエンジン `src/engine/` を測る） |
| 印の確認 | `node scripts/harness-stamp.mjs check coverage｜siblings` |
| 画面のタグの前の比べ | `node scripts/check-siblings.mjs`（6 つの言語。1 時間ほど）。意図した違いは `--accept <言語>=<理由>` で一覧に入れてから流し直す（HAR-005） |
| 環境の点検 | `npm run doctor` |
| わざと壊す確認（mutation） | `npm run mutation:check`（前に通ってから変わった通りだけ）・`-- --all`（全部。約 6 分。高々 1 日 1 回、人の手で）・`-- 名前の一部`・`node scripts/mutation-check.mjs --status [ファイル…]`（関わる通りの印の確かめ） |
| 本物との比較 | `npm run compare`（3 つで比べ、違いの一覧に当てる） |
| ループ | `node scripts/loop.mjs --dry-run`（選ぶ項目と起動の前の確かめだけ）。起動は田中さん（[loops/README.md](../loops/README.md) の 3 節） |
