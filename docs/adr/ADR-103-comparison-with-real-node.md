# ADR-103: 本物との比べ方 — Node でスクリプトとして動かし、`node:inspector` で変数の状態の変化を読む

- ステータス: 採用（Phase 0）
- 日付: 2026-12-06

## 背景

新しいエンジンの正しさは、本物の Node（22）と比べるテストで確かめる（[development-plan.md](../development-plan.md) の 3 節）。比べるのは (1) 出力と、捕まえなかった例外、(2) 構文エラーの行と文面、(3) 変数の状態の変化の列（出力には出ない途中の値の誤りを見つけるため。GoVisualizer の ADR-004 では Delve、CppVisualizer では gdb）。

Phase 0 で分かったこと（[phase0-report.md](../phase0-report.md) の 5 節）：

- `node main.js` は、ファイルを **CommonJS のモジュール**として動かす（関数で包む）。そのため、関数の外の `return` を通し、関数の外の `this` が `{}`、`var` がグローバルの物にならない。学生のプログラムが動くのはブラウザ（JSVisualizer）の `<script>` で、こちらは **スクリプト**として動く。`node --check` も CommonJS として調べる
- `node:vm` の `vm.Script(ソース, { filename: 'main.js' })` で動かすと、スクリプトとして動き、例外の位置も `main.js:行` で取れる
- `node:inspector` の `Session` を同じプロセスでつなぐと、`Debugger.paused` の中から同期で `Runtime.getProperties`・`Debugger.stepInto` を呼べる。1 行ずつ止めて、フレームのスコープの変数（まだ初期化していない `let` は値がない＝TDZ と分かる）を読めた（`scripts/spike/inspector-probe.cjs`）
- 授業の演習に `process.stdout.write` を使うものがある（Node の API。ブラウザにはない）

## 決定

### 出力と、捕まえなかった例外

- 本物は、子プロセスの Node で `vm.Script(…, { filename: 'main.js' }).runInThisContext()` として動かす（スクリプトとして。`node main.js` は使わない）。標準出力の行と、捕まえなかった例外の名前・文面・行を比べる（`scripts/spike/node-oracle.mjs`。Phase 1 で `tests/tools/` に移し、結果をソースのハッシュで残す）
- `process.stdout.write`・`require` など Node の API を使うプログラムの扱いは、Phase 1 の違いの一覧で決める（今の JS 版が扱うものは同じに扱う）

### 構文エラー

- 本物は、テストを動かしている Node の `vm.Script` で読むだけ（動かさない）。最初の構文エラーの行と文面を比べる（`tests/tools/node-check.js`）

### 変数の状態の変化

- 本物は、子プロセスの Node の中で `node:inspector` の `Session` をつなぎ、`main.js` の 1 行目にブレークポイントを置いて `Debugger.stepInto` で進める。`main.js` の外（`console.log` の中など）で止まったら `Debugger.stepOut` で戻る。止まるたびに、いちばん上のフレームのスコープの列（グローバルを除く）の変数を読み、前回から変わったものを「関数名:変数名=値」として記録する（GoVisualizer の ADR-004 と同じ形）
- エンジンの側は、トレースの同じ時点で同じように記録する。止まり方の違い（本物は `for` の見出しで 2 回止まるなど）の合わせ方は、Phase 1 で道具を作るときに決めて、この ADR に追記する

### 今の JS 版との比べ方

- 同じプログラムを今の JS 版（`src/interpreter/`。master と同じ）でも動かし、出力・例外・トレースの違いを一覧にする（Phase 1。今の JS 版を正解にはしない）

## 影響

- 本物の側はすべて Node だけで済む（ほかの道具は要らない）。CI でも動く
- 仮想 DOM（`document.*`）を使うプログラムは、本物（Chrome）が要るので比べない（台帳 XR-029 の決定。後に回す）
- 本物と違う所（深さの上限など）は、違いの一覧に「意図した違い」として理由を書き、比べるテストケースから除く
