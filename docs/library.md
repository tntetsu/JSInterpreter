# js-interpreter：JavaScript のインタープリター単体（ライブラリ・CLI）

> [English](library.en.md)

新しい JS のエンジン（`src/engine/`。作業ブランチ `feature/js-lezer`）を、画面とは別に「JavaScript のインタープリター単体」として配るもの（[ADR-107](adr/ADR-107-feature-parity.md) の B8。ほかの 5 つの言語と同じ形：PyVisualizer の `docs/multilang-plan.md` の 8 節）。JavaScript のプログラムを**ブラウザだけで**実行し、実行の過程（トレース）を**式の評価の単位で**返す。自分の可視化・自動採点・学習ログの分析に組み込める。

- **Promise・async／await・タイマー・ジェネレーターを、本物の Node と同じ順で受け取れる**：タイマーは仮の時計で動く（本当には待たない）ので、同じプログラムはいつも同じトレースになる。どのイベントがどの async 関数・ジェネレーターのものか（`flow`）、それぞれが何を待っているか（`flows`）が分かる
- 中身は JSVisualizer の画面と同じエンジン（本物の Node と出力・変数の状態の変化を比べるテストで確かめている。違いは [differences.md](differences.md)）。英語のエラーは本物の Node と同じ文面
- このリポジトリの master にある今の JS 版とは別のエンジンで、版も別に数える。**npm には出していない**（npm にある `js-interpreter` は、別の人が作った別のパッケージ）
- **0.x の版では、トレースの形式は変わりうる**。研究で結果を再現したいときは、版を固定したファイルを使う

**手に入れる**：[GitHub の Release](https://github.com/tntetsu/JSInterpreter/releases)（タグ `js-interpreter-vX.Y.Z`）から、ライブラリ `js-interpreter-X.Y.Z.js` と CLI `js-interpreter-cli-X.Y.Z.mjs` を取ってきて、自分のページやプログラムの隣に置く。下の例は、版を省いた名前（`js-interpreter.js`・`js-interpreter-cli.mjs`）で書いている。ほかの言語のような、公開サイトの `lib/` から直接読み込む URL は、まだない（マージのときに置く）。

## 使い方

### ブラウザ

1 つの ES モジュールで、ほかに何も要らない（共通コアと `@lezer/javascript` を中に含めている）。

```html
<script type="module">
  import { run, createDebugger, toJSON } from './js-interpreter.js';

  const result = run('const x = 1 + 2 * 3;\nconsole.log(x);\n');
  console.log(result.status);        // 'ok'
  console.log(result.output);        // ['7']
  console.log(result.trace.length);  // 式の評価の単位のイベントの数
</script>
```

最小の利用例は [lib/example.html](../lib/example.html)（実行して、トレースを `humanStep()` の止まる所ごとの表にする。HTML 1 枚。配布物を同じディレクトリに置いて開く）。

### Node

配布物 `js-interpreter.js` を import する（Node 22 以上）。

```js
import { run } from './js-interpreter.js';
const { status, output, error } = run(source, { stdin: '3 4\n' });
```

### CLI

`js-interpreter-cli.mjs`（ライブラリを中に含めた 1 ファイル）。

```bash
node js-interpreter-cli.mjs main.js                    # 出力を表示する
node js-interpreter-cli.mjs main.js input.txt          # 標準入力として input.txt を読む（--stdin input.txt も同じ）
node js-interpreter-cli.mjs main.js --trace out.json   # トレースを JSON で書く（traceToJSON の形）
```

| 選択肢 | 意味 |
|---|---|
| `--stdin FILE` | `require('fs').readFileSync('/dev/stdin', 'utf8')`・`readline` が読む入力のファイル（2 つ目の引数と同じ） |
| `--lang en\|ja` | エラーメッセージの言語（既定 `en`） |
| `--max-steps N` | 記録するイベントの数の上限（既定 2,000,000） |
| `--trace FILE` | `{ version, status, output, error, trace }` を JSON で書く |
| `--no-env` | `--trace` で、各イベントの変数（`env`）を省く |
| `--no-flows` | `--trace` で、各イベントの流れの写し（`flows`）を省く |
| `--version` | 版を表示する |

入力のファイルを省くと、`main.stdin`（プログラムと同じ名前）があれば読む。`console.log`・`console.info`・`console.debug`・`process.stdout.write` は標準出力、`console.error`・`console.warn` とエラー・イベントの数（`[trace N]`）は標準エラーに出す（本物の Node と同じ分け方）。英語のエラーは本物の `node` と同じ頭の形（ファイル:行、その行、`^` の印、空行、`TypeError: …`。スタックは書かない。`^` はエラーの起きたイベントの位置）。終了コードは、正常に終わったら 0、構文エラー・捕まえなかった例外・上限は 1（本物の `node` と同じ）、使い方の誤りは 2。リポジトリの中では `node scripts/run.mjs` が同じもの。

## API

約束するのは、次の export だけ。エンジンの内部（`JSDebugger`・値の内部の表現・AST の中身）は約束しない。

| export | 内容 |
|---|---|
| `run(source, options?)` | 実行して結果を返す。**プログラムの誤り（構文エラー・捕まえなかった例外）では投げない** |
| `createDebugger(result)` | `run` の結果からステップ実行の道具を作る（エラーで止まったトレースでも作れる） |
| `toJSON(value)` | トレースの値を、JSON にできる決まった形にする（下の「値の JSON の形」） |
| `repr(value)` | 値の `console.log` と同じ書き方（`[ 1, 2, 3 ]`・`{ a: 1 }`・`Map(1) { 1 => 2 }`・`'abc'` は入れ物の中だけ引用符）。利用者のコード（ゲッター・`toString`）を呼ばない |
| `typeName(value)` | 値の型の名前。プリミティブは `typeof` の名前（`'number'`・`'string'`・`'undefined'`・`'null'`）、オブジェクトはクラスの名前（`'Array'`・`'Map'`・利用者のクラスの名前） |
| `traceToJSON(trace, options?)` | トレース全体を JSON にできる形にする（学習ログの保存用） |
| `VERSION` | 版（`'0.1.0'`） |
| `BUILD` | 作ったときの情報 `{ version, core, coreCommit, commit, source }`（共通コアのタグとコミット、このリポジトリのコミット。ソースから直接使ったときは `source: true` でほかは `null`） |

### run(source, options?)

`source` は 1 つのファイルの中身で、ブラウザの `<script>` と同じ「スクリプト」として読む（`import`・`export` は扱わない。[ADR-103](adr/ADR-103-comparison-with-real-node.md)）。`require` は `fs`・`readline`（`node:` つきも）の標準入力を読む形だけ。

| 選択肢 | 既定 | 意味 |
|---|---|---|
| `maxSteps` | 100,000 | 記録するイベントの数の上限。超えたら `status: 'step-limit'` で止まる（無限ループの対策） |
| `stdin` | `''` | `require('fs').readFileSync('/dev/stdin', 'utf8')`（`readFileSync(0, 'utf8')` も）と `readline` が読む文字列。読んだ入力は出力に入らない（本物に標準入力をパイプで渡したときと同じ） |
| `lang` | `'en'` | エラーメッセージの言語。`'en'` は本物の Node と同じ文面、`'ja'` は初学者向けの日本語の説明 |

結果 `{ status, source, trace, output, consoleLogs, error }`：

| 欄 | 内容 |
|---|---|
| `status` | `'ok'`・`'syntax-error'`（構文エラー・まだ対応していない構文）・`'runtime-error'`（捕まえなかった例外・拒否したままの Promise・実行中に見つけた「まだ対応していません」）・`'step-limit'`・`'internal-error'`（エンジンの誤り。見つけたら知らせてほしい） |
| `trace` | イベントの配列（下の「トレースの形式」）。エラーのときも止まるまでのものを返す。`syntax-error` では空 |
| `output` | 出力の行の配列（`console.log` の類と `process.stdout.write`。`console.error` も入る。改行で分ける） |
| `consoleLogs` | 出力の断片 `{ atIndex, level, text, eol? }`。`atIndex` は出力したイベントの位置、`level` は `'log'`・`'info'`・`'warn'`・`'error'`・`'debug'` など。`eol` があるものは `process.stdout.write` の断片（`true` なら改行で終わる） |
| `error` | `null`、または `{ type, message, line, column }`（下の表）。Error でない値を投げたときだけ `value`（投げた値の `toJSON`）も持つ。`message` は名前を含まない本文（文面は版で変わりうる） |

| 起きたこと | `status` | `error.type` | `error.message`（`'en'`） |
|---|---|---|---|
| 構文エラー | `syntax-error` | `'SyntaxError'` | 本物の Node の文面（`Unexpected token ';'`） |
| まだ対応していない構文 | `syntax-error` | `'UnsupportedError'` | `with statement is not supported yet` |
| 捕まえなかった例外（Error の類） | `runtime-error` | 例外の名前（`'TypeError'`・`'RangeError'`・利用者のクラスの名前） | 例外の `message`（`Cannot read properties of null (reading 'x')`） |
| Error でない値を投げた（`throw 1`・`throw { a: 1 }`） | `runtime-error` | `'Throw'` | `String(値)`（`'1'`・`'[object Object]'`）。`line`・`column` は `null` |
| 実行中に見つけた「まだ対応していません」 | `runtime-error` | `'UnsupportedError'` | `require('http') is not supported yet` など |
| 呼び出しが深すぎる | `runtime-error` | `'RangeError'` | `Maximum call stack size exceeded` |
| ステップ数の上限 | `step-limit` | `null` | `Execution stopped: exceeded the maximum of N steps` |
| エンジンの誤り | `internal-error` | `null` | JavaScript の誤りの文面 |

`error.type` が `'UnsupportedError'` ならこのツールが扱えないもの、それ以外は学習者のプログラムの誤り（自動採点で、ツールの未対応を学習者の誤りとして数えないように分けている）。`UnsupportedError` はプログラムの `try … catch` では捕まえない。`'ja'` の `message` は初学者向けの日本語の説明。使い方の誤り（`source` が文字列でない、`lang` が違う）だけは `TypeError` を投げる。

### createDebugger(result)

`run` の結果を、前にも後ろにも 1 つずつたどる道具（トレースはもうできているので、戻るのも一瞬）。

| 操作 | 内容 |
|---|---|
| `stepIn()`・`stepBack()` | イベントを 1 つ進む・戻る |
| `stepOver()`・`stepOut()` | 今のノードの中を飛ばす・今の関数を出るまで進む |
| `humanStep()`・`humanStepBack()` | 「人」が読む単位（宣言・代入・条件・ループの各回・関数の呼び出しと戻り・`await` からの再開）で進む・戻る。JSVisualizer の画面のステップのボタンと同じ所で止まる。止まる所は版で変わりうる |
| `continue(breakpoints)` | `[{ line: 3 }]` のような行に当たるまで進む |
| `getCurrentEvent()` | 今のイベント（終わっていれば `null`） |
| `getVariables('local' \| 'all')` | 今の変数（名前 → 値。値は `toJSON`・`repr` で読む） |
| `getCallStack()` | 今のコールスタック（止まっているほかの流れは `getCurrentEvent().flows`） |
| `getConsoleOutput()` | 今までの出力の断片 |
| `isDone()` | 最後まで進んだか |
| `cursor`・`trace` | 今の位置・トレース（読むだけ） |

```js
const result = run('let total = 0;\nfor (let i = 0; i < 3; i++) {\n  total += i;\n}\n');
const dbg = createDebugger(result);
for (dbg.humanStep(); !dbg.isDone(); dbg.humanStep()) {
  console.log(dbg.getCurrentEvent().loc.line, repr(dbg.getVariables('all').total));
}
// 1 0 → 2 0 → 2 0 → 3 0 → 2 0 → …（for の条件・更新・本体の各回で止まる）
```

## トレースの形式

`trace` はイベントの配列。式や文の評価を始めるとき（`enter`）と終えたとき（`exit`）に 1 つずつ記録する。各イベントは、その時点の変数の写し（スナップショット）を持つので、どの時点にも戻れる（オムニシェント・デバッグ）。

| 欄 | 内容 |
|---|---|
| `phase` | `'enter'`・`'exit'` |
| `nodeType` | ノードの種類。ESTree の名前（`Program`・`VariableDeclaration`・`BinaryExpression`・`CallExpression`・`AwaitExpression`・`YieldExpression` など。acorn と同じ） |
| `loc`・`end` | ソースの位置 `{ line, column }`（どちらも 1 始まり）。`end` は終わりの位置 |
| `depth` | ノードの入れ子の深さ |
| `callDepth` | 関数の呼び出しの深さ |
| `callStack` | コールスタック `[{ name, loc, callId, args }]`（`callId` は呼び出しごとの通し番号） |
| `env` | 変数の写し。内側のスコープから順の、名前 → 値の配列（最後がいちばん外） |
| `value` | 評価の結果（`exit` のときだけ。値は `toJSON`・`repr` で読む） |
| `matchIdx` | 対になる `enter`／`exit` の位置 |
| `flow`・`flows` | 流れ（async 関数・ジェネレーター）：`flow` はこのイベントを動かしている流れの番号、`flows` は各流れの `{ id, name, kind, state, wait, createdAt, loc, callStack }` |

ほかの欄は画面の都合のもので、約束しない（`traceToJSON` は書かない）。

## 値の JSON の形

トレースの値はエンジンの内部の表現（写し）のままで、それは約束しない。`toJSON`・`traceToJSON` で、次の形にして読む（この形は約束する）。`toJSON` は利用者のコードを呼ばない（ゲッターは呼ばずに `{type: 'accessor'}` と書く）。

| JS | JSON |
|---|---|
| `null`・真偽値・文字列・有限の数 | そのまま（`-0` は下の形） |
| `undefined`・まだ初期化していない `let`・`const`・`class` | `{"type": "undefined"}`・`{"type": "tdz"}` |
| `NaN`・`Infinity`・`-Infinity`・`-0` | `{"type": "number", "value": "NaN"}`（`"Infinity"`・`"-Infinity"`・`"-0"`） |
| BigInt | `{"type": "bigint", "value": "12345678901234567890"}` |
| Symbol | `{"type": "symbol", "description": "id"}` |
| 関数 | `{"type": "function", "name": "f", "user": true, "form": …, "generator": false, "async": false}` |
| 利用者のクラス | `{"type": "class", "name": "P", "extends": null}` |
| ジェネレーターの物 | `{"type": "generator", "async": false, "flow": 2}` |
| Promise | `{"type": "promise", "state": "fulfilled", "value": 1, "flow": null}` |
| ゲッター・セッター | `{"type": "accessor", "get": true, "set": false}` |
| 配列 | `{"type": "array", "items": [1, 2]}`（穴は `{"type": "empty"}`） |
| Map・Set | `{"type": "map", "class": "Map", "entries": [[1, 2]]}`・`{"type": "set", "class": "Set", "items": [1]}` |
| Date・正規表現 | `{"type": "date", "class": "Date", "time": 0}`・`{"type": "regexp", "class": "RegExp", "source": "/a+/g"}` |
| 例外の物 | `{"type": "error", "class": "TypeError", "message": "…", "attrs": {}}` |
| ほかのオブジェクト | `{"type": "object", "class": "P", "attrs": {"x": 1}}`（`class` は null プロトタイプなら `null`、`attrs` は自分の数え上げる文字列の名前のプロパティ） |

- 同じイベント（`toJSON` では同じ呼び出し）の中で 2 か所以上から指される入れ物（循環を含む）は、初めの所に `id` を付け、2 回目からは `{"type": "ref", "id": n}` と書く（イベントをまたいだ同一性は書かない）
- `traceToJSON(trace, { env: false, flows: false })` は各イベントの `env`・`flows` を省く。`env` を含めると、イベントの数 × 変数の量だけ大きくなる

## Known Limitations

次の例は、本物の Node（22）では動くが、このインタープリターでは「まだ対応していません」（`error.type` が `'UnsupportedError'`）で止まる（`tests/library.test.js` が、ここの例が本当に止まることを配布物で確かめる。扱えるようにしたら、この表から外す）。範囲は [ADR-107](adr/ADR-107-feature-parity.md) で決めた（C：「まだ対応していません」のままにする）。

### 構文・組み込み

| 例 | もの | `status` |
|---|---|---|
| `with ({ a: 1 }) { a; }` | `with` 文 | `syntax-error` |
| `import fs from 'fs';` | `import` の宣言（スクリプトとして読むので） | `syntax-error` |
| `import('fs');` | `import()` | `syntax-error` |
| `export const a = 1;` | `export` の宣言 | `syntax-error` |
| `eval('1 + 1');` | `eval` | `runtime-error` |
| `new Function('return 1');` | `Function`（文字列から関数を作る） | `runtime-error` |
| `fetch('https://example.com');` | `fetch`（ネットワーク） | `runtime-error` |
| `new WeakRef({});` | `WeakRef`・`FinalizationRegistry`（ガベージコレクションしだい） | `runtime-error` |
| `Buffer.from('a');` | `Buffer` | `runtime-error` |
| `new SharedArrayBuffer(8);` | `SharedArrayBuffer`・`Atomics` | `runtime-error` |
| `module.exports = {};` | `module`・`exports` | `runtime-error` |
| `require('http');` | `fs`・`readline` のほかのモジュール | `runtime-error` |
| `require('readline/promises');` | `readline/promises` | `runtime-error` |
| `require('fs').readFileSync('a.txt', 'utf8');` | 標準入力でないファイル（`readFileSync('/dev/stdin', 'utf8')`・`readFileSync(0, 'utf8')` だけを扱う） | `runtime-error` |
| `require('fs').readFileSync('/dev/stdin');` | 文字コードを書かない `readFileSync`（本物は Buffer を返す） | `runtime-error` |
| `require('fs').writeFileSync('a.txt', 'x');` | `fs` のほかの関数 | `runtime-error` |
| `process.exit(0);` | `process` の多く（`stdout.write` と、`readline` に渡す `stdin` だけを用意している） | `runtime-error` |
| `process.stdin.on('data', () => {});` | `process.stdin` の `resume`・`setEncoding` のほか | `runtime-error` |
| `console.trace('t');` | `console.trace` | `runtime-error` |
| `performance.mark('a');` | `performance` の `now`・`timeOrigin` のほか | `runtime-error` |
| `crypto.subtle;` | `crypto.subtle`（`randomUUID`・`getRandomValues` は使える） | `runtime-error` |
| `document.title;` | ブラウザの DOM（本物の Node にもない。`typeof document` は本物と同じく `'undefined'`） | `runtime-error` |

### まだ用意していない名前

読むと（`typeof`・`globalThis.X` も）`ReferenceError` ではなく `UnsupportedError` で止まる（[ADR-107](adr/ADR-107-feature-parity.md) の A2）。同じ名前の変数を自分で宣言するのは本物と同じく使える。`tests/library.test.js` が、エンジンの表（`src/engine/interpreter.js`）と同じことを確かめる。

| 種類 | 名前 |
|---|---|
| グローバル | `eval`・`Function`・`fetch`・`module`・`exports`・`WeakRef`・`FinalizationRegistry`・`SharedArrayBuffer`・`Atomics`・`Buffer` |
| `process` | `process.exit`・`process.exitCode`・`process.argv`・`process.argv0`・`process.execArgv`・`process.execPath`・`process.env`・`process.nextTick`・`process.platform`・`process.arch`・`process.version`・`process.versions`・`process.release`・`process.pid`・`process.ppid`・`process.title`・`process.cwd`・`process.chdir`・`process.hrtime`・`process.uptime`・`process.memoryUsage`・`process.cpuUsage`・`process.resourceUsage`・`process.kill`・`process.abort`・`process.umask`・`process.on`・`process.once`・`process.off`・`process.emit`・`process.emitWarning`・`process.stderr`・`process.config`・`process.features` |
| `fs` | `fs.readFile`・`fs.writeFile`・`fs.writeFileSync`・`fs.appendFile`・`fs.appendFileSync`・`fs.exists`・`fs.existsSync`・`fs.readdir`・`fs.readdirSync`・`fs.mkdir`・`fs.mkdirSync`・`fs.stat`・`fs.statSync`・`fs.lstat`・`fs.lstatSync`・`fs.unlink`・`fs.unlinkSync`・`fs.rm`・`fs.rmSync`・`fs.rename`・`fs.renameSync`・`fs.copyFile`・`fs.copyFileSync`・`fs.access`・`fs.accessSync`・`fs.open`・`fs.openSync`・`fs.read`・`fs.readSync`・`fs.write`・`fs.writeSync`・`fs.close`・`fs.closeSync`・`fs.createReadStream`・`fs.createWriteStream`・`fs.watch`・`fs.watchFile`・`fs.promises`・`fs.constants` |
| `console` | `console.trace` |
| `performance` | `performance.mark`・`performance.measure`・`performance.getEntries`・`performance.getEntriesByName`・`performance.getEntriesByType`・`performance.clearMarks`・`performance.clearMeasures`・`performance.clearResourceTimings`・`performance.setResourceTimingBufferSize`・`performance.markResourceTiming`・`performance.toJSON`・`performance.eventLoopUtilization`・`performance.nodeTiming`・`performance.timerify` |
| ブラウザ | `document`・`window` |

### 実行

| 事柄 | 内容 |
|---|---|
| 時間 | タイマー（`setTimeout`・`setInterval`・`setImmediate`）・`performance.now`・`console.time`・引数のない `new Date()`・`Date.now()` は仮の時計（本当には待たない。始まりの時刻は本当の今で、そこからの進み方は同じプログラムならいつも同じ）。Promise とタイマーの順は本物の Node と同じ |
| 乱数 | `Math.random`・`crypto.randomUUID`・`crypto.getRandomValues` はホストのもの（実行のたびに違う） |
| ロケール | `Intl`・`toLocaleString` の既定のロケールと時間帯は、動かしている環境（ブラウザ・Node）のもの |
| 呼び出しの深さ | 1,000 段（トレースを記録するので、エンジンだけで動かすときの 3,000 段より浅い）を超えると `RangeError: Maximum call stack size exceeded`（本物はもっと深くまで動く） |
| 実行の長さ | `maxSteps`（既定 100,000 イベント）で止まる。トレースはすべてメモリに持つので、大きくすると多くのメモリを使う |
| 例外の表示 | `console.log(error)` は `[TypeError: …]` と書き、呼び出しの場所（stack）は書かない |
| 実行の並行 | 実行は同期的に最後まで行う（`run` は返るまで止まる）。長い実行で画面を止めたくないときは、Web Worker の中で呼ぶ |

本物との違いの全部は [differences.md](differences.md)。

## 版と変更の記録

版は `0.MINOR.PATCH`。JSVisualizer の画面の公開・master の今の JS 版とは別に数える（`src/lib/version.js`）。

- **MINOR**：約束した API・トレースの欄・値の JSON の形を、前と合わない形に変えたとき
- **PATCH**：形は同じで、同じプログラムのトレースの中身（止まる所・エラーの文面・新しく扱える構文や組み込み）が変わるとき（共通コアを新しくしたときを含む）

古い版は直さない（バグを直したら新しい PATCH を出す）。

### 変更の記録

| 版 | 日付 | 内容 |
|---|---|---|
| 0.1.0 | 2026-12-15 | 最初の版。共通コア `multilang-core-2026.12.15` |

## 作る人へ（このリポジトリの中の手順）

- 配布物を作る：`node scripts/build-lib.mjs`（`dist/` に今のソースの `js-interpreter.js` と `js-interpreter-cli.mjs`。`dist/` は版管理の外）
- 版を出す：`src/lib/version.js` の版と、この文書の変更の記録（英語版も）を書き、コミットしてから `node scripts/build-lib.mjs --release`（作業ツリーがきれい・`src/core/` が共通コアのタグと同じ・タグ `js-interpreter-vX.Y.Z` がまだない・変更の記録にその版がある、を確かめる）
- Release：配布物を確かめてから、タグ `js-interpreter-vX.Y.Z` を付け、`gh release create` で 2 つのファイルを付ける。人のセッションで、そのたびに田中さんの許可を取る（ADR-107 の B8）。Pages の `lib/` に置くのはマージのとき。前の版と比べる道具はまだない
- テストは `tests/library.test.js`（表の層・配布物をソースと比べる・CLI・利用例・この文書の Known Limitations）
