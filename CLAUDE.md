<!-- 反映済み: ADR-105 -->
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## この作業ブランチ（feature/js-lezer）

この作業ツリー（`../JSInterpreter-lezer`、ブランチ `feature/js-lezer`）では、**JS のパーサーを Lezer にし、評価器をジェネレーター＋トランポリンにして、本物の Node を正解に作り直す**（台帳 XR-029。ジェネレーターと async／await は GoVisualizer の ADR-008 の流れとして動かす）。ほかの 5 つの言語（Python・Java・C/C++・Go）と同じやり方の、6 つ目の言語として進める。
**作業を始めるときは、まず [docs/handoff.md](docs/handoff.md)（引継ぎ）を読む**（「0. 最新」の節は、SessionStart の hook がセッションの始まりに見せる）。計画は [docs/development-plan.md](docs/development-plan.md)、始めた経緯と段階 S の決定は [docs/start-plan.md](docs/start-plan.md)、どの文書が正かは [docs/sources-of-truth.md](docs/sources-of-truth.md)。

**現在のステータス**（2026-12-06）: 段階 S は済み。**Phase 0（スパイク）は済み**：パーサー（`src/engine/parse.js`。Lezer → acorn と同じ ESTree。ADR-101）・評価器の形と値（ジェネレーター＋トランポリン、値はホストの JS の値。ADR-102）・本物との比べ方（ADR-103）。**Phase 1（比べる道具と違いの一覧）は済み**：`npm run compare`・[docs/differences.md](docs/differences.md)。**段階 L（ループ）は済み**：[docs/loops/README.md](docs/loops/README.md)・進捗 [docs/progress.md](docs/progress.md)。**Phase 2（評価器の作り直し）は済み**（`src/engine/interpreter.js`）。**Phase 3（ジェネレーター）は済み**（ADR-104）。**Phase 4（async／await）は進行中**（ADR-105。残りは P4-001〜）。段階ごとの内容は [docs/development-plan.md](docs/development-plan.md) の 4 節の表（経緯はそちらを正とし、ここには書き足さない）。

方針の要点：

- **本物に合わせる**。今の JS 版（`../JSInterpreter` の master。学生が見ているもの）と本物の Node が違うときは本物に合わせ、違いをすべて一覧にする。学期後のマージの前に田中さんが 1 件ずつ選ぶ。エラーメッセージは、英語は本物（Node）と同じ文面、日本語は初学者向けの説明
- **新しいエンジンは `src/engine/`**。今の JS 版（`src/lexer/`・`src/parser/`・`src/interpreter/`）は、マージで入れ替えるまで残して比べる相手にする。外から見える API（`JSDebugger` など）は同じ形で出す
- **AST のノード型名は ESTree の名前**（今の評価器・ほかの言語と同じ）。Lezer の木から組み直す
- **この作業ブランチの ADR は 101 番から**（`docs/adr/` の 001〜020 は master・共通コアのもの。番号がぶつからないように）。設計上の決定は ADR に記録する
- **共通コア（`src/core/`）は変えない**。変える必要が出たら、`../JSInterpreter-core`（`feature/interp-core`）で変えてタグを付け、ここに取り込む（5 つの言語がタグで使っている）
- テストは `node:test`（`tests/*.test.js`）。今の JS 版の jest のテストは `npm run test:jest`（`npm test` は両方）
- ドキュメントは日本語で書く（初学者にも分かる平易な日本語）

### ハーネス（[docs/harness/](docs/harness/README.md)。正は CppVisualizer）

- ルールは、できるだけ文章でなく仕組み（hooks・権限・テスト・CI）で強制する。どのルールをどの仕組みが強制しているかは [docs/harness/README.md](docs/harness/README.md) の表。CppVisualizer に HAR が増えたら読み、要るものを写して「反映済み: Cpp-HAR-NNN」の印を上げる（**テストが強制する**）
- master（`../JSInterpreter`）・JSVisualizer・BhvVisualizer は学期中に書き換えない（**hook が強制する**）。マージは学期後（2027 年 2 月以降。台帳 XR-001）
- push・タグの push・公開は、実行する前に確認を取る（**仕組みが強制する**）
- **引継ぎは、頼まれなくても応答を終える前に今の状態にする**（**hook が強制する**）
- **他のリポジトリに回す課題**は、台帳 `../agentic-coding-notes/cross-repo/` に 1 件 1 ファイルで載せ、番号（`XR-NNN`）で指す（**テストが強制する**）
- **ルーチン**：`src/`・`tests/` を変えたら、コミットの前に `npm run coverage:check`（**hook が強制する**）。テスト・hook・ソースを変えたら `npm run mutation:check`（わざと壊す確認（mutation）。前に通ってから変わった通りだけを流し、関わる通りの印を **hook が強制する**。全部の通り `-- --all` は高々 1 日 1 回、人の手で。Cpp-HAR-036）
- 失敗が起きたら、指示を足すだけで済ませず、ハーネスの側を直して `docs/harness/HAR-NNN-*.md` に記録する

### コマンド（この作業ブランチ）

```bash
npm test                 # 全テスト（node:test と、今の JS 版の jest）
npm run test:jest        # 今の JS 版のテストだけ
npm run coverage:check   # カバレッジの抜けの確認（通ると印を書く）
npm run mutation:check   # わざと壊す確認（mutation）。変わった通りだけ（-- --all で全部）
npm run compare          # 3 つ（新しい JS 版・今の JS 版・本物）で比べ、違いの一覧に当てる
node scripts/loop.mjs --dry-run   # ループの選ぶ項目と起動の前の確かめ（起動は田中さん）
npm run doctor           # 開発環境の点検（Node 22・node:inspector・hooks）
node main.js             # 本物で実行（比較の正解）
```

以下は、master から引き継いだ、今の JS 版の説明（マージのときに新しいエンジンの説明に書き換える）。

## プロジェクト概要

JavaScript で書かれた JavaScript インタープリターです。モダンな ES6+ 構文をターゲットとし、**ツリーウォーク** 実行戦略を採用しています。ソーステキストをトークンにスキャンし、AST に解析した後、AST ノードを直接評価します（バイトコードコンパイルステップなし）。

## コマンド

```bash
# 依存関係のインストール
npm install

# 全テストの実行（ES modules のため npx jest は直接使用不可）
npm test

# 単一テストファイルの実行
node --experimental-vm-modules node_modules/.bin/jest src/parser/parser.test.js

# 名前パターンに一致するテストの実行
node --experimental-vm-modules node_modules/.bin/jest -t "binary expression"

# ウォッチモードでテストを実行
npm run test:watch

# JS ファイルでインタープリターを実行
node src/index.js <file.js>

# REPL の起動
node src/index.js

# 対話型デバッガーを起動（ステップ実行）
node src/index.js --debug <file.js>

# Web UI（CodeTrace）用バンドルのビルド
npm run build:web

# Web UI 開発サーバーの起動（ファイル変更を監視）
npm run dev:web
```

> **注意**：プロジェクトは `"type": "module"` で ES modules を使用しているため、テストは必ず `npm test` 経由で実行すること（`npx jest` 単体では `Cannot use import statement outside a module` エラーになる）。

## アーキテクチャ

パイプラインは4つのステージで構成され、それぞれ独自のディレクトリに収められています：

```
src/
  errors.js   → 共通エラークラス（循環依存回避のため独立）
  core/       → 言語非依存の共通コア（Recorder・TraceDebugger・Scope・deepClone・シグナル）。js-interpreter/core として公開
  lexer/      → レキサー（ソース文字列 → トークンストリーム）
  parser/     → パーサー（トークンストリーム → AST）
  interpreter/→ 評価器（AST → ランタイム値）、デバッガー、環境
  index.js    → エントリポイント：REPL・ファイル実行・デバッガー UI
web/
  app.js              → CodeTrace UI（ブラウザ向けステップ実行 UI）
  interpreter.bundle.js → esbuild でバンドルした debugger.js（git 管理外）
```

### 共通コア（`src/core/`）

他の言語（PyVisualizer の Python など）の評価器と共有する、言語に依存しない部品。`package.json` の `exports` で `js-interpreter/core` として公開している。JS の `Recorder`（interpreter.js）・`Environment`（environment.js）・`JSDebugger`（debugger.js）はこれらの派生クラスで、外から見える名前・import 先・挙動は従来と同じ（ADR-015）。humanStep の停止点は nodeType 名ではなく `static nodeCategories`（役割ごとの nodeType の一覧）で決まり、JS の一覧は `JS_NODE_CATEGORIES`（debugger.js）。

コアを変更したら、JS の挙動が変わっていないことを PyVisualizer の `scripts/compare-js-core.mjs`（master と作業ブランチのトレースを 1 件ずつ比べる）でも確かめる。

### エラークラス（`src/errors.js`）

`LexError`・`ParseError`・`RuntimeError` の3クラスを定義する独立モジュール。レキサー・パーサー・インタープリターが相互に参照すると循環依存が発生するため、このファイルに集約している。各クラスはプレフィックス付きメッセージと位置情報（`line`/`column` または `loc`）を持つ。

### レキサー（`src/lexer/`）

生のソーステキストを `Token` オブジェクトのフラットなリストに変換します。各トークンは `type`（`TokenType` 列挙型から）、`lexeme` 文字列、ソース `line` 番号を持ちます。

### パーサー（`src/parser/`）

トークンリストを消費して AST を生成する再帰下降パーサーです。各文法規則はメソッドに対応します（例：`parseExpression`、`parseStatement`）。AST ノードは `type` フィールドを持つプレーンな JS オブジェクトです（例：`{ type: 'BinaryExpression', operator, left, right }`）。

処理すべき主要な ES6+ 構文：`let`/`const`/`var`、アロー関数、クラス、分割代入、テンプレートリテラル、スプレッド/レスト、`for…of`、`import`/`export`（モジュールがスコープに入っていない場合は静的解析のみ）。

### インタープリター / 評価器（`src/interpreter/interpreter.js`）

AST を再帰的にウォークします。主要な概念：

- **`run(source)`** — ソース文字列を受け取り最終値を返す便利関数。
- **`evaluate(node, env, recorder, depth, callDepth)`** — 中央のディスパッチ関数が `node.type` で分岐し、JS ランタイム値を返します。`recorder` が `null` の場合は通常実行（記録なし）。
- **`createGlobalEnv(recorder?)`** — `console` などの組み込みを持つグローバル環境を生成。`recorder` を渡すと `console.log` が横取りされ `Recorder.consoleLogs` に記録される。
- **制御フローシグナル** — `return`/`break`/`continue`/`throw` は例外ではなく専用クラス（`ReturnSignal`・`BreakSignal`・`ContinueSignal`・`ThrowSignal`）として throw され、適切なノードでキャッチされます。
- **`Recorder`** — `evaluate` に渡すと全ノードの `enter`/`exit` イベントを `trace` 配列に記録します。`JSDebugger` のオムニシェント・デバッグ基盤。

### 環境（`src/interpreter/environment.js`）

- **`Environment`** — スコープの連結リスト。各インスタンスは `Map<string, value>` と外側スコープへのポインターを持ちます。変数ルックアップはチェーンをたどります。`snapshot()` でスコープ全体のディープクローンを返し、ステップバック時の状態再現に使用されます。
- **`deepClone(val)`** — スナップショット用ディープクローン。`JSFunction`/`JSClass` は参照保持、ネイティブ組み込みオブジェクトも参照保持、循環参照は `WeakMap` で検出します。

### デバッガー（`src/interpreter/debugger.js`）

**スナップショット配列方式（オムニシェント・デバッグ）**：コンストラクターでプログラムを末尾まで実行し、全ノードの `TraceEvent` を `trace` 配列に収録。ステップ操作は配列 `cursor` の操作に還元され、stepBack が O(1) で実現されます。

| メソッド | 動作 |
|---------|------|
| `stepIn()` | 次のイベントへ（深さ問わず） |
| `stepOver()` | 現在の enter → 対応する exit へジャンプ |
| `stepOut()` | callDepth が下がる最初の exit へジャンプ |
| `stepBack()` | cursor-- |
| `humanStep()` | 宣言・代入・関数呼び出し等「意味のある変化点」へジャンプ |
| `continue(breakpoints)` | ブレークポイントまたは末尾まで実行 |

### ランタイム値の表現

- **プリミティブ**：ネイティブ JS 値（`number`/`string`/`boolean`/`null`）そのまま。
- **ボックス型**：`__type__` マーカーを持つプレーンオブジェクト。
  - `{ __type__: 'JSFunction', name, params, body, closure }` — ユーザー定義関数（定義時の `Environment` をクロージャとして保持）
  - `{ __type__: 'JSClass', name, methods, superClass }` — クラスディスクリプター
  - `{ __type__: '__instance__', __class__, ...props }` — クラスインスタンス
  - `{ __type__: 'JSPromise', status, value/reason }` — 同期シミュレーションの Promise

### CodeTrace Web UI（`web/`）

`JSDebugger` API を使ったブラウザ向けステップ実行ビジュアライザー。`npm run build:web` で `src/interpreter/debugger.js` を esbuild でバンドルし `web/interpreter.bundle.js` を生成、`web/index.html` から読み込む。

## 主要な慣習

- AST ノードはプレーンオブジェクト（クラスインスタンスではない）— シリアライズを簡単にするため。
- テストはカバー対象のソースファイルと同じ場所に配置（`lexer.test.js` は `lexer.js` の隣など）。
- スナップショットテストは避け、明示的な `expect(result).toBe(...)` アサーションを優先。

## コード変更時の必須手順

ソースコード（`src/` 以下）を変更した場合は、**必ず以下を両方実施すること**。

### 1. 回帰テストの実行

```bash
npm test
```

全 287 テストがパスすることを確認してからコミットする。テストが失敗した場合はコミットしない。

### 2. ドキュメントの更新

変更内容に応じて、以下のドキュメントを同じコミットで更新する：

| 変更の種類 | 更新対象 |
|-----------|---------|
| 新機能・API 変更 | `README.md` / `README.ja.md`（Features・Usage・API セクション） |
| 動作仕様の変更 | `docs/functional-specification.md` / `.ja.md` |
| 内部設計の変更 | `docs/detailed-design.md` / `.ja.md` |
| Web UI の変更 | `web/` ファイルと上記ドキュメントの § 6.4 / § 9 |
| テスト数の変更 | `README.md` のテスト数、`docs/detailed-design.md` の § 10 テスト設計、**このファイルのテスト数** |

ドキュメントは英語版と日本語版（`.ja.md`）を常にセットで更新する。
