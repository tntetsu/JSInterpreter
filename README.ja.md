# JSInterpreter

[![CI](https://github.com/tntetsu/JSInterpreter/actions/workflows/ci.yml/badge.svg)](https://github.com/tntetsu/JSInterpreter/actions/workflows/ci.yml)

> 🌐 [English version (main)](README.md) | 🚀 [ライブデモ](https://tntetsu.github.io/JSInterpreter/)

JavaScript で書かれた JavaScript インタープリターです。ES6+ 構文をサポートし、**式単位のステップ実行 API**（ステップイン・ステップオーバー・ステップアウト・ステップバック）を提供します。

## 特徴

- **式単位のステップ実行** — 文単位ではなく、すべての AST ノードの評価を個別のステップとして扱います
- **ステップバック（逆方向実行）** — 全評価ステップをスナップショット配列として記録するため、O(1) で過去の状態に戻れます。環境のディープクローンにより、オブジェクト・配列の内部変更も正確に復元されます
- **async/await のサポート** — 同期シミュレーションにより、ネイティブ I/O を含まない非同期コードをステップ実行できます
- **ヒューマンフレンドリーステップ** — `h`/`H` コマンドで中間式をスキップし、代入・条件・ループ・関数呼び出しなど「意味のある変化点」だけを追跡できます
- **プログラム的 API** — `JSDebugger` クラスを使えば、IDE・外部ツールへの組み込みが可能です
- **対話型デバッガー** — CLI から直接ステップ実行できます
- **CodeTrace** — 初学者向けの実行可視化ツール。ステップを進めるたびに変数の値と条件式の結果がリアルタイムで変化する様子をブラウザ上で確認できます
- **ES6+ 対応** — アロー関数・クラス・分割代入・テンプレートリテラルなど主要な構文をサポート

## インストール

```bash
git clone https://github.com/tntetsu/JSInterpreter.git
cd JSInterpreter
npm install
```

## 使い方

### REPL（対話型実行）

```bash
node src/index.js
```

```
JS インタープリター REPL  （終了: .exit または Ctrl+D）
> 1 + 2 * 3
7
> const greet = name => `Hello, ${name}!`
> greet("world")
"Hello, world!"
```

### ファイル実行

```bash
node src/index.js examples/fibonacci.js
```

### 対話型デバッガー

```bash
node src/index.js --debug examples/fibonacci.js
```

```
────────────────────────────────────────────────────────────
JS デバッガー起動  コマンド: n=stepIn  v=stepOver  o=stepOut  b=stepBack
                           p=変数表示  stack=スタック  c=continue  q=終了
────────────────────────────────────────────────────────────
[▶ enter] Program                   line 1:0  (depth=0, callDepth=0)
(debug) > n
[▶ enter] FunctionDeclaration       line 1:0  (depth=1, callDepth=0)
(debug) > c 5
[▶ enter] BinaryExpression          line 5:10  (depth=4, callDepth=1)
(debug) > p
  n = 5
(debug) > v
[◀ exit ] BinaryExpression          line 5:10 → true  (depth=4, callDepth=1)
```

#### デバッガーコマンド

| コマンド | 操作 |
|---------|------|
| `n` または Enter | ステップイン（次のイベントへ） |
| `v` | ステップオーバー（現在ノードをまとめてスキップ） |
| `o` | ステップアウト（現在の関数から抜ける） |
| `b` | ステップバック（1つ前へ戻る） |
| `h` | **ヒューマンステップ**（次の意味のある変化点へ） |
| `H` | **ヒューマンステップバック** |
| `p` | 全変数を表示 |
| `p <変数名>` | 指定変数を表示 |
| `stack` | コールスタックを表示 |
| `c` | 末尾まで実行（continue） |
| `q` | 終了 |

`h` コマンドは AST の生のイベントの代わりに、簡潔な1行サマリーを表示します:

```
[条件  ] line   6  if (arr[j] > arr[j + 1]) {   →  true
[代入  ] line   8  arr[j] = arr[j + 1];           →  1
[更新  ] line   5  for (let j = 0; ...)           →  0
```

### CodeTrace — 実行可視化ツール

```bash
# ブラウザ向けバンドルをビルド（初回、またはソース変更後）
npm run build:web

# 開発サーバーを起動（ソース変更時に自動リビルド）
npm run dev:web
# → http://localhost:8000 をブラウザで開く
```

Web UI は2カラムレイアウトです：

| パネル | 内容 |
|-------|------|
| **Source**（左） | 編集モード: コードエディター／デバッグモード: 現在行をハイライト表示、評価中の部分式を黄色でハイライト |
| **Controls**（右上） | Step In / Step Over / Step Out / Step Back / Human Step / Human Back / Continue |
| **Current Step**（右） | phase・nodeType・行:列・depth・callDepth・評価値 |
| **Variables**（右） | 全スコープをマージして表示（内側優先・組み込みグローバル除外）、「スコープ別」チェックでフレームごとの表示に切り替え |
| **Call Stack**（右） | 呼び出しフレームの一覧（関数名・位置・引数の実際の値を表示、例: `fib(5)`） |
| **Console**（右） | `console.log/warn/error` の出力（現在ステップまでの分のみ表示、ステップバック時に遡る） |

#### インライントレース表

Run 後に **`📊 Trace`** ボタン（またはキー `t`）を押すと、ソースコードと行を揃えたインライントレース表が表示されます：

- 各**ソース行の右側**に変数の列と条件式の列が並ぶ（変数は青、条件式は紫）
- **各行を最後に実行した時点の値**が表示され、ステップを進めるたびにリアルタイム更新
- **値が変化したセルがフラッシュ**（変数: 黄、条件式: 紫）してアニメーション
- テーブルは横スクロール可能で、行番号列は固定

```
 #  │ ソースコード               │ arr         │ n │ i │ j │ i<n-1 │ arr[j]>arr[j+1]
────┼────────────────────────────┼─────────────┼───┼───┼───┼───────┼─────────────────
  3 │   const n = arr.length;    │ [5,3,8,1,2] │ 5 │   │   │       │
▶ 4 │   for (let i = 0; …        │ [5,3,8,1,2] │ 5 │ 0 │   │ true  │
  5 │     for (let j = 0; …      │ [5,3,8,1,2] │ 5 │ 0 │ 0 │       │ true
  6 │     if (arr[j] > …         │ [3,5,8,1,2] │ 5 │ 0 │ 0 │       │ false
```

キーボードショートカット（デバッグ中のみ有効、CLI デバッガーと共通）：

| キー | 操作 |
|------|------|
| `n` / Enter | ステップイン |
| `v` | ステップオーバー |
| `o` | ステップアウト |
| `b` | ステップバック |
| `h` | ヒューマンステップ |
| `H` | ヒューマンステップバック |
| `c` | Continue |
| `r` | Reset |
| `t` | トレース表のON/OFF |

ドロップダウンから5種類のサンプルプログラム（フィボナッチ・階乗・バブルソート・クロージャ・クラス）を選択できます。

## プログラム的 API

```javascript
import { JSDebugger } from './src/interpreter/debugger.js';

const dbg = new JSDebugger(`
  function fib(n) {
    if (n <= 1) return n;
    return fib(n - 1) + fib(n - 2);
  }
  fib(5);
`);

// ステップイン
const { event, done } = dbg.stepIn();
console.log(event.nodeType, event.phase, event.loc);

// ステップオーバー（子ノードをまとめてスキップ）
dbg.stepOver();

// ステップアウト（現在の関数を抜ける）
dbg.stepOut();

// ステップバック（O(1) で1つ前へ）
dbg.stepBack();

// ブレークポイント実行
dbg.continue([{ line: 3 }]);

// 現在の変数を取得
const vars = dbg.getVariables('all');

// コールスタックを取得
const stack = dbg.getCallStack();
```

### 共通コア（他の言語の評価器向け）

`js-interpreter/core` は、言語に依存しない部品（`Recorder`・`TraceDebugger`・`Scope`・`deepClone`/`createCloner`・制御シグナル・`ExecutionError`・`joinConsoleLines`）を公開します。他の言語の評価器は、自分の AST を `Recorder.record()` で記録し、`TraceDebugger` の派生クラスを作って、humanStep に使うノード型を `static nodeCategories` で与えます。`JSDebugger` 自身もこの派生クラスです。詳しくは [docs/detailed-design.ja.md §12](docs/detailed-design.ja.md) と [ADR-015](docs/adr/ADR-015-shared-core.md)。

```javascript
import { Recorder, Scope, TraceDebugger, EMPTY_CATEGORIES } from 'js-interpreter/core';

class MyDebugger extends TraceDebugger {
  static nodeCategories = { ...EMPTY_CATEGORIES, stopOnExit: ['Assign'] };
  constructor(source) {
    const recorder = new Recorder(100_000);
    myEvaluate(myParse(source), new Scope(null, 'global'), recorder);  // 中で recorder.record(node, env, depth, callDepth, fn) を呼ぶ
    super({ source, trace: recorder.trace, consoleLogs: recorder.consoleLogs });
  }
}
```

### TraceEvent の構造

各ステップは以下の情報を持ちます。

```javascript
{
  phase:     'enter' | 'exit',  // 評価開始 or 評価完了
  nodeType:  'BinaryExpression',
  loc:       { line: 3, column: 5 },
  depth:     2,                 // AST ネスト深さ
  callDepth: 1,                 // 関数呼び出し深さ
  callStack: [{ name: 'fib', loc: { line: 6, column: 0 } }],
  env:       [{ n: 5 }, { fib: [Function] }],  // スコープチェーンのディープクローン
  value:     6,                 // phase === 'exit' のときの評価結果
}
```

### ステップ実行の例

`let x = 1 + 2 * 3;` は以下の 12 ステップに分解されます。

| cursor | phase | nodeType | value |
|--------|-------|----------|-------|
| 0 | enter | VariableDeclaration | — |
| 1 | enter | BinaryExpression(+) | — |
| 2 | enter | Literal | — |
| 3 | exit | Literal | `1` |
| 4 | enter | BinaryExpression(*) | — |
| 5 | enter | Literal | — |
| 6 | exit | Literal | `2` |
| 7 | enter | Literal | — |
| 8 | exit | Literal | `3` |
| 9 | exit | BinaryExpression(*) | `6` |
| 10 | exit | BinaryExpression(+) | `7` |
| 11 | exit | VariableDeclaration | — |

## 対応構文

| カテゴリ | 構文 |
|---------|------|
| 変数 | `var`（関数スコープ・巻き上げ）`let`（ブロックスコープ・TDZ・再宣言禁止）`const`（ブロックスコープ・TDZ・再代入禁止）、`for (let …)` イテレーション独立バインディング、分割代入（オブジェクト・配列）、デフォルト値 |
| 関数 | 関数宣言・式・アロー関数・**async 関数**、レスト引数、デフォルト引数、クロージャ、再帰 |
| 非同期 | `async function`、`async () =>`、`await`、`Promise.resolve/reject/all/allSettled/race/any`、`new Promise(executor)` |
| 制御フロー | `if/else`、`while`、`do...while`、`for`、`for...of`、`for...in`、`break/continue`、`return` |
| 例外 | `throw`、`try/catch/finally` |
| クラス | `class`、`constructor`、継承（`extends/super`）、`static`、ゲッター・セッター |
| 演算子 | 算術・比較・論理・ビット・代入・三項・`typeof`・`instanceof`・`in`・`??`・`?.` |
| リテラル | 数値（16進・8進・2進・セパレーター）、テンプレートリテラル（ネスト補間）、`null`・`true`・`false` |
| その他 | スプレッド/レスト（`...`）、短縮プロパティ、計算プロパティ名 |

## アーキテクチャ

```
source
  │
  ▼
Lexer          ソーステキスト → Token[]
  │            (src/lexer/lexer.js)
  ▼
Parser         Token[] → AST（各ノードに loc 付き）
  │            (src/parser/parser.js)
  ▼
evaluate()     AST → ランタイム値 ＋ Recorder へ全イベントを記録
  │            (src/interpreter/interpreter.js)
  ▼
JSDebugger     trace[] のインデックス操作でステップ制御
               (src/interpreter/debugger.js)

src/errors.js  共通エラークラス（LexError, ParseError, RuntimeError）
               全パイプラインステージからインポート — 循環依存を解消

src/core/      言語非依存の共通コア（Recorder, TraceDebugger, Scope, deepClone, シグナル）
               JS の Recorder / Environment / JSDebugger はこれらの派生クラス。他の言語の評価器も使う
```

コードベースは **ES Modules**（package.json の `"type": "module"`）を採用し、全ファイルで `import`/`export` 構文を使用します。

実行は2フェーズに分かれます。

1. **記録フェーズ** — コンストラクターでプログラムを最後まで実行し、全評価イベントを `trace` 配列に保存
2. **ナビゲーションフェーズ** — `stepIn/stepOver/stepOut/stepBack` は `trace[cursor]` のインデックス操作に還元される（再実行なし）

## 開発

```bash
# 全テストを実行
npm test

# 単一テストファイル
npx jest src/interpreter/debugger.test.js

# ウォッチモード
npm run test:watch
```

テストは 6 ファイル・328 件です。

## インタープリター単体（ライブラリ・CLI）

新しいエンジン（`src/engine/`）を、画面とは別に 1 つの ES モジュール `js-interpreter.js`（ブラウザでも Node でも動く）と CLI `js-interpreter-cli.mjs` にしたもの（[ADR-107](docs/adr/ADR-107-feature-parity.md) の B8。ほかの 5 つの言語と同じ形）。`run(source)` は投げずに `{ status, source, trace, output, consoleLogs, error }` を返し、`createDebugger`・`toJSON`・`repr`・`typeName`・`traceToJSON`・`VERSION`・`BUILD` を export する。master の今の JS 版とは別のもので、版も別に数える。[GitHub の Release](https://github.com/tntetsu/JSInterpreter/releases) から取ってくる（0.1.0 から。npm には出していない。npm の `js-interpreter` は別の人のパッケージ）。

```bash
node scripts/build-lib.mjs                    # dist/ に js-interpreter.js と js-interpreter-cli.mjs を作る
node dist/js-interpreter-cli.mjs main.js      # 出力を表示する（main.stdin があれば標準入力として読む）
```

使い方・API・トレースと値の JSON の形・扱えないもの（Known Limitations）は [docs/library.md](docs/library.md)（英語は [docs/library.en.md](docs/library.en.md)）、利用例は [lib/example.html](lib/example.html)。

## 既知の制限・未実装機能

### デバッガー固有の制限

| 制約 | 内容 |
|------|------|
| 無限ループ | プログラムが終了しない場合、記録フェーズが止まらない。`options.maxSteps`（デフォルト: 100,000 ステップ）で上限設定可 |
| ステップバックの精度 | オブジェクト・配列はディープクローンで記録されるため内部変更も正確に再現される。ただし `Map`・`Set`・`Error` 等のネイティブオブジェクトは参照保持のため変更履歴が不正確になる場合がある |

### 未対応の構文

新しいエンジン（`src/engine/`。ブランチ `feature/js-lezer`）の範囲です。まだ扱わない構文・組み込みに来ると、`UnsupportedError`（日本語は「… はまだ対応していません」、英語は `… is not supported yet`）で止まります。プログラムの `try … catch` では捕まえません。ここの表は、`tests/docs.test.js` がエンジンで動かして確かめています。

| 構文 | 例 | 英語の文面 |
|------|----|------------|
| `with` 文 | `with ({ a: 1 }) { a; }` | `with statement is not supported yet` |
| `import` の宣言・`import()`・`import.meta` | `import x from './x.js';` | `import is not supported yet` |
| `export` の宣言 | `export const a = 1;` | `export is not supported yet` |

### 扱えるようになったもの（master の README では未対応）

どの例も、新しいエンジンと本物の Node で同じ出力になります（`tests/docs.test.js`）。

| 機能 | 例 | 出力 |
|------|----|------|
| 正規表現リテラル | `console.log('a12b'.match(/\d+/)[0]);` | `12` |
| `switch` 文 | `switch (2) { case 1: console.log('one'); break; case 2: console.log('two'); break; }` | `two` |
| ラベル付き文 | `let n = 0; outer: for (const i of [1, 2, 3]) { for (const j of [1, 2]) { if (j === 2) continue outer; n += i; } } console.log(n);` | `6` |
| `function*` / `yield` | `function* g() { yield 1; yield 2; } console.log([...g()]);` | `[ 1, 2 ]` |
| タグ付きテンプレートリテラル | `` console.log(String.raw`a\n${1}`); `` | `a\n1` |
| `for await...of` | `(async () => { for await (const x of [Promise.resolve(1)]) console.log(x); })();` | `1` |
| `.then`・`.catch`・`.finally` | `Promise.reject(new Error('e')).catch(e => e.message).then(console.log).finally(() => console.log('end'));` | `e`<br>`end` |
| タイマー | `setTimeout(() => console.log('later'), 100); console.log('now');` | `now`<br>`later` |
| 組み込みのメソッドに渡すコールバック | `console.log([1, 2, 3].map(x => x * 2));` | `[ 2, 4, 6 ]` |
| `arguments` | `function f() { return arguments.length; } console.log(f(1, 2));` | `2` |
| `Reflect` | `console.log(Reflect.has({ a: 1 }, 'a'));` | `true` |
| strict モードと strict でないモード | `function f() { 'use strict'; return this; } function g() { return typeof this; } console.log(f(), g());` | `undefined object` |
| `structuredClone`（写せない物は `DataCloneError`） | `const a = { m: new Map([[1, 2]]) }; const b = structuredClone(a); console.log(b, b.m !== a.m);` | `{ m: Map(1) { 1 => 2 } } true` |
| `Intl`（既定のロケールと時間帯はホストのもの） | `console.log(new Intl.NumberFormat('en-US').format(1234.5), ['b', 'a'].sort(new Intl.Collator('en').compare));` | `1,234.5 [ 'a', 'b' ]` |
| 型付き配列（`Uint8Array` ほか）・`ArrayBuffer`・`DataView`・`TextEncoder`/`TextDecoder` | `const u = new TextEncoder().encode('hi'); console.log(u, new DataView(u.buffer).getUint8(1), new Int16Array(3).map((x, i) => i * 2));` | `Uint8Array(2) [ 104, 105 ] 105 Int16Array(3) [ 0, 2, 4 ]` |
| `URL`・`URLSearchParams`・`atob`/`btoa`・`crypto`（`randomUUID`・`getRandomValues`）・`performance.now`（仮の時計）・`AbortController`・`Iterator`（ヘルパー・`Iterator.from`）・`setImmediate`（タイマーとの順は本物と同じ） | `const u = new URL('https://a.com/p?x=1'); console.log(u.searchParams.get('x'), btoa('hi'), [1, 2, 3].values().map((n) => n * 2).toArray());` | `1 aGk= [ 2, 4, 6 ]` |

### ランタイムの制限

| 制限 | 名前 | 内容 |
|------|------|------|
| まだ用意していない組み込み | `eval`, `Function`, `fetch`, `module`, `exports`, `WeakRef`, `FinalizationRegistry`, `SharedArrayBuffer`, `Atomics`, `Buffer` | 読むと（`typeof`・`globalThis.X` も）`ReferenceError` ではなく `UnsupportedError` で止まる（[ADR-107](docs/adr/ADR-107-feature-parity.md) の A2）。同じ名前の変数を自分で宣言するのは本物と同じく使える。`require` は `fs` と `readline`（`node:` つきも）だけを返し、ほかのモジュールは `UnsupportedError` で止まる |
| `process` | `process.exit`, `process.exitCode`, `process.argv`, `process.argv0`, `process.execArgv`, `process.execPath`, `process.env`, `process.nextTick`, `process.platform`, `process.arch`, `process.version`, `process.versions`, `process.release`, `process.pid`, `process.ppid`, `process.title`, `process.cwd`, `process.chdir`, `process.hrtime`, `process.uptime`, `process.memoryUsage`, `process.cpuUsage`, `process.resourceUsage`, `process.kill`, `process.abort`, `process.umask`, `process.on`, `process.once`, `process.off`, `process.emit`, `process.emitWarning`, `process.stderr`, `process.config`, `process.features` | 用意しているのは `process.stdout.write` と、`readline` に渡す `process.stdin` だけ。ほかは `UnsupportedError` で止まる |
| `console` | `console.trace` | `log`・`info`・`warn`・`error`・`debug`・`table`・`group`・`count`・`assert`・`dir`・`time`・`timeEnd`・`timeLog` は本物と同じに動く（`time` の時間は仮の時計） |
| ブラウザの DOM | `document`, `window` | 本物の Node にもない。読むと `UnsupportedError` で止まる。`typeof document` は本物と同じく `'undefined'` |
| 非同期の入出力 | — | タイマーと Promise は、仮の時計で本物と同じ順に動く（`setTimeout` は本当には待たない。[ADR-105](docs/adr/ADR-105-async-await-and-jobs.md)）。本物の入出力（ネットワーク・ファイル）はない。標準入力は `require('fs').readFileSync('/dev/stdin', 'utf8')`・`readFileSync(0, 'utf8')` だけで読める（`new JSDebugger(src, { stdin })` で渡した内容）か、`require('readline').createInterface({ input: process.stdin })` で 1 行ずつ（`on('line')`・`on('close')`・`for await`・`question`・`close`。行は本物にパイプで渡したときと同じ順に届く）。ほかの形・`fs` のほかの関数・`readline` と `process.stdin` のほかの物（`process.stdin` は `resume`・`setEncoding` だけ）は `UnsupportedError` で止まる |
| 終わらないプログラム | — | 10 万ステップで `RangeError` で止める（[differences.md](docs/differences.md) の D-006） |
| 再帰の深さ | — | 呼び出しが 3,000 段（`JSDebugger`・画面で記録するときは 1,000 段）を超えると `RangeError: Maximum call stack size exceeded`（D-005） |
| 例外の表示 | — | `console.log(error)` は `[TypeError: …]` と書き、呼び出しの場所（stack）は書かない（D-014） |

## ドキュメント

- [機能仕様書](docs/functional-specification.ja.md)
- [詳細設計書](docs/detailed-design.ja.md)

## ライセンス

MIT
