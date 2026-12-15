<!-- 反映済み: ADR-107 -->
# JS の Lezer 化と評価器の作り直し：開発計画（feature/js-lezer）

台帳 XR-029。始めた経緯と、段階 S で決めたことは [start-plan.md](start-plan.md)。今の作業の状態は [handoff.md](handoff.md)。

## 1. 目的

- JS のパーサーを Lezer（`@lezer/javascript`）にし、評価器をジェネレーター＋トランポリン（共通コアの `drive`）にする
- 本物の Node を正解にして、出力・例外の文面・変数の状態の変化を比べる（ほかの 5 つの言語と同じやり方）
- ジェネレーターと async／await を、GoVisualizer の ADR-008 の流れ（共通コアの `FlowRecorder`）として動かす。async／await の出力の順を本物と同じにする
- 今の JS 版との違いをすべて一覧にし、学期後のマージの前に田中さんが選ぶ

## 2. やらないこと（この作業ブランチでは）

- master・JSVisualizer の公開版を学期中に変えること（マージは 2027-01-20 以降。台帳 XR-001）
- 仮想 DOM（`document.*`）を使うプログラムの本物との比較（Chrome が要る。後に回す）
- TypeScript（この作り直しの後に、型を取り除いて同じ評価器で動かす）

## 3. 比べ方

| 比べる相手 | 何を比べるか | 何のため |
|---|---|---|
| 本物の Node（22） | 出力・終了のしかた・例外の文面（英語）・変数の状態の変化の列（`node:inspector`） | 正しさ |
| 今の JS 版（`../JSInterpreter` の master） | 同じ 194 本以上のプログラムの出力・トレース | 違いを一覧にする（学生に見える変化を田中さんが選ぶため） |

## 4. 段階

| 段階 | 内容 | 誰が回すか | 終わりの条件 | 状態 |
|---|---|---|---|---|
| **S. 立ち上げ** | worktree（`../JSInterpreter-lezer`）を切る。CppVisualizer のハーネス（hooks・印・わざと壊す確認（mutation）・文書のテスト・CI）を写す。この計画を書く | 人とのセッション | `npm test`・`doctor` が通り、hooks が効くことを `tests/harness.test.js` で確かめた | 済み（2026-12-06） |
| **0. スパイク** | `@lezer/javascript` の評価と、ESTree の名前への組み直し。小さな評価器（ジェネレーター＋トランポリン）。本物の Node との比べ方（出力・例外・`node:inspector` で変数の状態）と、今の JS 版との比べ方を決める | 人とのセッション | ADR-101〜（パーサー・評価器の形・比べ方） | 済み（2026-12-06。[phase0-report.md](phase0-report.md)。ADR-101〜103 を採用） |
| **1. 比べる道具と違いの一覧** | 194 本を、新しい JS 版・今の JS 版・Node の 3 つで比べる道具。違いの一覧（3 つに分ける） | 人とのセッション | 道具がテストになり、一覧の形が決まる | 済み（2026-12-06。[phase1-report.md](phase1-report.md)。[differences.md](differences.md)。ADR-103 に追記） |
| **L. ループを作る** | GoVisualizer の段階 L（`docs/loops/`・`scripts/loop.mjs`・進捗ファイル）を写す | 人とのセッション | ループのテストが通る。1 回だけ回して確かめる | 済み（2026-12-06。[loops/README.md](loops/README.md)・[progress.md](progress.md)。1〜5 回目の起動で P2-001〜024 を済ませた） |
| **2. 評価器の作り直し（同期の範囲）** | 今の JS 版が扱う範囲を新しい評価器で動かす。項目ごとに本物と比べる | ループ。人は返ってきた判断 | 194 本で「新しく作った所の誤り」が 0 | 済み（2026-12-06）。前半（構文エラーを本物にそろえる。P2-001〜024）と、評価器の骨組み（人のセッション。ADR-102 の決定 8）、後半の項目 P2-101〜110（ループ）。212 本のうち 209 本が本物と同じ（残りは async の D-013 が 2 本（Phase 4）・意図した違い D-006 が 1 本）。まだ一覧にない違いは 0 |
| **3. ジェネレーター** | `function*`・`yield`・`yield*`・`for…of`。ADR-008 の流れ（`FlowRecorder` を `trackWrites: false` で） | 設計は人、埋めるのはループ | 本物との比較が通る | **済み**（2026-12-06。[phase3-report.md](phase3-report.md)。`npm run compare`：217 本中 214 本が本物と同じ、残りは D-013 の async 2 本と D-006、まだ一覧にない違い 0）。設計は [ADR-104](adr/ADR-104-generators-as-flows.md)（採用。流れの名前・`yield*`・止まっている時の見せ方は田中さんが決めた）。骨組み（決定 1〜5。`src/engine/generators.js`）は人のセッションで作った：ジェネレーターを使わない 215 本のトレースは変わらない。途中で見つけた共通コアの誤り（`isGenerator`）は共通コアで直した（タグ multilang-core-2026.12.06。台帳 XR-033）。P3-001〜004（`yield*`・約束の残り・表示・本物との比べ方）は済み：新しい JS 版は、ジェネレーターの例（`tests/cases/22_generators.js`）で変数の状態の変化まで本物と同じ。今の JS 版がジェネレーターなどを扱わない違いは D-015〜017。P3-005（「人」の単位の停止点）もループで済んだ |
| **4. async／await と Promise** | Promise のジョブ（マイクロタスク）と `setTimeout`（マクロタスク）の順。`await` で止まって再開する流れ | 設計は人、埋めるのはループ | 出力の順まで本物と同じ | **済み**（2026-12-07。[phase4-report.md](phase4-report.md)。`npm run compare`：219 本中 218 本が本物と同じ、残りは D-006、まだ一覧にない違い 0。async の例は変数の状態の変化まで本物と同じ）。設計は [ADR-105](adr/ADR-105-async-await-and-jobs.md)（採用。async 関数を流れにする・async ジェネレーターも含める・捕まえなかった拒否で止める・仮の時計は田中さんが決めた）。骨組み（自前の Promise・マイクロタスクの列・async／await・流れ。`src/engine/async.js`）は人のセッション、タイマー・Promise の残り・表示・例外の行・比べ方・停止点・async ジェネレーターは P4-001〜007 でループ。途中で、わざと壊す確認（mutation）を変わった通りだけ流す形にした（HAR-003・台帳 XR-034）。残りは報告書の 4 節 |
| **5. 画面に載せる** | JSVisualizer の作業ブランチの JS の言語プロファイルを新しいエンジンに替える（`JSDebugger` と同じ API）。段取りは [phase5-plan.md](phase5-plan.md) | 人とのセッション（共有の土台なので） | ほかの言語の画面が変わらない（`check-siblings --all`） | **済み**（2026-12-07。[phase5-report.md](phase5-report.md)。[ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)。JS の画面を新しいエンジンに置き換え、6 つの言語の画面を前のタグと比べて認めていない違いは 0（HAR-005）。タグは画面 `multilang-2026.12.07`・エンジン `multilang-lezer-2026.12.07`） |
| **7. 機能の水準をそろえる**（台帳 XR-060） | ほかの言語と同じく、開発でよく使う組み込み・標準入力・インタープリター単体を足し、足さないものは「まだ対応していません」にする（[ADR-107](adr/ADR-107-feature-parity.md)） | 設計は人、埋めるのはループ（P7-001〜013） | 項目がすべて済み、台帳 XR-050・057・060 を済みにできる。期限の目安は授業後の公開の前（2027-01-20 ごろ） | 項目 P7-001〜013 は済み（2026-12-15。ループ。記録 0062〜0075）：開発でよく使う書き方 93 本のうち、本物と同じものが増え、残りは C（「まだ対応していません」）と、本物でも決まらないもの（時間・タイマーと `setImmediate` の順）だけ。途中で共通コアに印の口を足した（タグ `multilang-core-2026.12.15`）。エンジンのタグ `multilang-lezer-2026.12.15` と試しの公開も済み（2026-12-15）。ほかの言語の共通コア・エンジンのタグ上げ、画面の入力欄（タグ `multilang-2026.12.15`）も済み（2026-12-15）。インタープリター単体 0.1.0 の Release（`js-interpreter-v0.1.0`）と台帳も済み。**段階 7 は済み**（2026-12-15） |
| **6. 違いを選ぶ・マージ** | 田中さんが一覧から 1 件ずつ選ぶ。演習のヒント・マニュアル・連載への影響を確かめる | 田中さん | 学期後（2027-01-20〜）に master へ | まだ |

## 5. ハーネス（CppVisualizer から写したもの）

段階 S（2026-12-06）に写した。正は CppVisualizer（[harness/README.md](harness/README.md) の先頭の印）。

| CppVisualizer | ここ | 直したこと |
|---|---|---|
| `.claude/settings.json`・`.claude/hooks/*.py`（6 つ） | 同じ場所 | 台帳の hook の名前（JSInterpreter）。commit-gate：test:dom は画面の回帰テストを作るまで求めない、文書に `README.ja.md` |
| `scripts/harness-stamp.mjs`・`coverage-check.mjs`・`mutation-check.mjs`・`lib/worktree-overlay.mjs` | 同じ場所 | カバレッジは新しいエンジン（`src/engine/`）だけを測る。わざと壊す確認（mutation）は、ハーネス・文書の 28 通り（HAR-001 の 2 通りを含む）と、ADR-101（パーサー）の 9 通り、ADR-103（比べる道具）の 5 通り、ADR-102（評価器）の 6 通り（評価器の骨組みを作ったときに足した。項目を足したら、その壊し方も足す） |
| `scripts/doctor.mjs` | 同じ場所 | 書き直した（Node 22・`node:inspector`・jest・hooks） |
| `tests/harness.test.js`・`tests/docs.test.js` | 同じ場所 | 画面の道具のテストは外した（Phase 0・5 で写す）。ADR は 101 番から調べる。ハーネスの写しの印のテスト（GoVisualizer から） |
| `.github/workflows/ci.yml` | `.github/workflows/ci-js-lezer.yml` | この作業ブランチの push だけ。jest のテストも流す。公開しない |
