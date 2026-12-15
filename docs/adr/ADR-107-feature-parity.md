# ADR-107: ほかの言語と機能の水準をそろえる — 何を足し、何を「まだ対応していません」のままにするか

- ステータス: 採用（2026-12-15。田中さん「A，B の順に進めます．C は『まだ対応していません』のままにします．B7 はおすすめの通り両方 (a)+(b) で．ループで回したい」）
- 関係：台帳 XR-060（機能の水準をそろえる）・XR-050（標準入力）・XR-057（README）、[ADR-105](ADR-105-async-await-and-jobs.md)（仮の時計・ジョブ）、[ADR-106](ADR-106-exposing-values-to-the-ui.md)（画面への出し方）、
  違いの一覧の D-003（`process` は `stdout.write` だけ）・D-013（まだ扱わないもの）、PyVisualizer の ADR-044（同じ形の決め方）
- 台帳：XR-060

## 背景

ほかの言語は、12-11 の方針（似た機能をできるだけそろえる）と 12-12 の方針（授業でよく使うものだけでなく、開発でよく使うものも数える）で機能を足してきた。JS の Lezer 版は、まだどちらも当てはめていなかった（台帳 XR-060）。

2026-12-15 に、開発でよく使う書き方を約 90 本、新しいエンジン（7782b30）と本物の Node 22 で動かして比べた。約 60 本は本物と同じだった。違ったものは次のとおり。

| 今の結果 | 機能 |
|---|---|
| 何も出さずに終わる | `Array.fromAsync`（本物は `[ 1, 2 ]`） |
| 「まだ対応していません」 | `structuredClone`・`Intl`・`require`・`module`・`eval`・`new Function` |
| ReferenceError（名前がない） | `Proxy`・`WeakRef`・`FinalizationRegistry`・型付き配列・`ArrayBuffer`・`DataView`・`TextEncoder`・`URL`・`URLSearchParams`・`atob`/`btoa`・`crypto`・`performance`・`AbortController`・`Iterator`・`setImmediate`・`Buffer`・`SharedArrayBuffer` |
| TypeError／undefined | `console.time`・`process.exit`・`process.nextTick`（TypeError）、`process.argv`・`process.env`（undefined） |

## 決定

田中さんが、A（直す）→ B（足す）の順に進め、C は「まだ対応していません」のままにすると決めた。埋めるのはループ（進捗 [progress.md](../progress.md) の P7-001〜）。

### A：直す

- **A1** `Array.fromAsync` を本物と同じに動かす（ホストの関数のままだと、ホストの Promise を返し、エンジンのジョブの列に乗らない）
- **A2** 足さない名前（下の C）は、ReferenceError・TypeError でなく「まだ対応していません」（`UnsupportedError`。`interpreter.js` の `UNSUPPORTED_GLOBALS` と同じ形）にする。
  `process` の `exit`・`argv`・`env`・`nextTick` など、足さないプロパティも同じ。**D-003 の決定（`process` は `stdout.write` だけ）は変えない**（下の B7 の `process.stdin` だけを足す）
  **名前を読むだけの所の扱い（P7-002 で決めた。2026-12-15）**：
  - 本物の Node にある名前（背景の表・C の名前、`Intl`・`require` など）は、グローバルのオブジェクトに「読むと `UnsupportedError` を投げる」getter として置く。
    `typeof Proxy`・`globalThis.Proxy`・`const { Buffer } = globalThis` も `UnsupportedError` にする（本物は `'function'` などを返すので、`'undefined'` を返すと、
    あるかどうかで分かれるプログラムが黙って本物と違う道を通る）。`'Proxy' in globalThis` は本物と同じ `true`、`console.log(globalThis)` には出さない（列挙しない）。
    代入（`URL = 1`）・同じ名前の宣言（`var Buffer = 2`・`let performance = 3`）は本物と同じに通す
  - 本物の Node にもないブラウザの名前（`document`・`window`）は、読むと今までどおり `UnsupportedError`、`typeof` は本物と同じ `'undefined'`
  - `process` の `stdout` 以外（`exit`・`exitCode`・`argv`・`env`・`nextTick`・`platform`・`stdin`・`stderr`・`cwd` など、`interpreter.js` の `UNSUPPORTED_PROCESS`）は、
    読む・書く・分割代入で `UnsupportedError`。`'exit' in process` は `true`、`console.log(process)` は今までどおり `{ stdout: { write: [Function: write] } }`
  - `console.time`・`timeEnd`・`timeLog`・`trace` は、呼ぶと `UnsupportedError`（`typeof console.time` は本物と同じ `'function'`。B5 で `time` の類を足す）
  - 文面は `「名前」はまだ対応していません`／`名前 is not supported yet`（`process.argv`・`console.time` のように、物の名前も付ける）。行は読んだ所・呼んだ所
- **A3** README（`README.md`・`README.ja.md`）の「Unsupported syntax」「Runtime limitations」を、新しいエンジンの範囲に合わせる（XR-057）。違いの一覧（[differences.md](../differences.md)）と食い違わないこと。B を足すたびに、その項目が README も直す

### B：足す

| # | 足すもの | 決めごと |
|---|---|---|
| B1 | `structuredClone` | 本物と同じ写し方（`Map`・`Set`・`Date`・`RegExp`・循環・エラーの種類）。写せない物（関数・クラスのインスタンスのプロトタイプ）は本物と同じ `DataCloneError`（文面も） |
| B2 | `Intl`（`NumberFormat`・`DateTimeFormat`・`Collator`・`PluralRules`・`RelativeTimeFormat`・`ListFormat` など） | 既定のロケール・時間帯はホストのもの（`toLocaleString` と同じ）。比べる例は、ロケールと時間帯を書いた形にする |
| B3 | 型付き配列（`Uint8Array` など）・`ArrayBuffer`・`DataView`・`TextEncoder`/`TextDecoder` | `console.log` の書き方は本物と同じ（`Uint8Array(3) [ 1, 2, 44 ]`）。コールバックを取るメソッド（`map`・`forEach` など）は配列と同じく評価器の関数を呼ぶ |
| B4 | `URL`・`URLSearchParams`・`atob`/`btoa`・`crypto.randomUUID`（と `getRandomValues`）・`performance.now`・`AbortController`・`Iterator`（`Iterator.from`）・`setImmediate`/`clearImmediate` | `performance.now` は仮の時計（ADR-105 の決定 3）。`setImmediate` は本物と同じ順（タイマーとの順を含む）。`crypto` の値は乱数なので、比べる例は形（`typeof`・長さ）だけを見る |
| B5 | `console.time`・`timeEnd`・`timeLog` | 時間は仮の時計で、書き方は本物と同じ（`t: 0ms` の形。本物と比べるときは数の所を除く） |
| B6 | `Proxy`（と `Reflect` との組み合わせ） | ハンドラーの罠（`get`・`set`・`has`・`deleteProperty`・`ownKeys`・`apply`・`construct` など）は利用者の関数として記録し、本物と同じ順・回数で呼ぶ。罠の約束（invariant）の誤りの文面も本物と同じ。`console.log` の書き方は本物と同じ（中身を見せ、罠を呼ばない。`%o` は `Proxy [ もと, ハンドラー ]`）。済み（P7-009。`src/engine/proxy.js`）。変数の写し・値の種類の判定・評価器の内側の見分け（合図か・例外か）は罠を呼ばない。**本物と違うまま**：Proxy の Proxy を `console.log` すると、本物（Node の util.inspect）は内側の Proxy の罠（`ownKeys` など）を呼ぶが、新しい JS 版は呼ばずに、いちばん内側のもとを書く（Node の癖。罠が何も書かなければ出力は同じ）。捕まえなかった Proxy の文面は、Error でない値と同じく文字列にする（罠を呼ばずに、もとを文字列にする） |
| B7 | 標準入力：(a) `fs.readFileSync`、(b) `readline` | 下の「標準入力」 |
| B8 | インタープリター単体の配布 | 下の「インタープリター単体」 |

### 標準入力（B7。台帳 XR-050）

ほかの言語と同じく、実行の前に入力欄に書いた内容を読む（PyVisualizer の ADR-007・JavaVisualizer の ADR-005）。エンジンは `new JSDebugger(src, { stdin })` で受け取る（画面の作業ブランチが、言語プロファイルが `supportsInput` のときに渡す形。`../JSVisualizer-multilang` の `src/app.js`）。

- **(a)** `require('fs').readFileSync('/dev/stdin', 'utf8')`・`readFileSync(0, 'utf8')`（`require('node:fs')`・`const { readFileSync } = require('fs')` も）は、入力の全部を文字列で返す。
  文字コードを書かない形（本物は `Buffer` を返す）・ほかのファイルの名前・`fs` のほかの関数は「まだ対応していません」
- **(b)** `require('readline')`（`node:readline` も）の `createInterface({ input: process.stdin, output: process.stdout })`、`rl.on('line')`・`rl.on('close')`・`for await (const line of rl)`・`rl.question(問い, コールバック)`・`rl.close()`。
  `process.stdin` は `createInterface` に渡すための物として足す（paiza の雛形の `process.stdin.resume()`・`setEncoding('utf8')` も通す）。`readline/promises`・`process.stdin.on('data')` などは「まだ対応していません」
- **順は本物と同じ**：本物の Node（22）に入力をパイプで渡すと、5 回とも「同期の部分 → マイクロタスク → 0 ms のタイマー → 行を 1 行ずつ（行ごとにマイクロタスク）→ `close` → 後のタイマー」だった（2026-12-15。`setTimeout(…, 5)` は `close` の後）。
  `rl.question` は `output` を渡したときだけ問いを書く。読んだ行は出力に書かない（パイプで渡した本物と同じ。Java・C・Go と同じで、Python の `input()` のエコーとは違う）
- **本物と比べる**：例と同じ名前の `.stdin`（`tests/cases/*.stdin`）を、本物にも新しいエンジンにも渡す（RsVisualizer の ADR-038 と同じ）。比べる道具（`tests/tools/node-oracle.js`・`next-js.js`・`compare.js`）を直す
- `require` は、`fs`・`readline`（`node:` つきも）だけを返す。ほかのモジュール・`module.exports` は今までどおり「まだ対応していません」
- **画面の入力欄**（`../JSVisualizer-multilang` の JS の言語プロファイルに `supportsInput: true` を足し、`{ stdin }` を渡す）は、ループではなく人のセッションで行う（ほかのリポジトリ。画面のタグと check-siblings が要る）

### インタープリター単体（B8）

ほかの 5 つの言語と同じ形（PyVisualizer の `docs/multilang-plan.md` の 8 節の決めごと 1〜10）で、新しいエンジンを単体のライブラリと CLI にする：表の層 src/lib/js-interpreter.js（`run`（投げない。`{ status, source, trace, output, consoleLogs, error }`）・`createDebugger`・`toJSON`・`repr`・`typeName`・`traceToJSON`・`VERSION`・`BUILD`）、
scripts/build-lib.mjs、CLI（js-interpreter-cli.mjs）、tests/library.test.js、docs/library.md・docs/library.en.md（どれもこれから作る）。版は 0.1.0 から。
**Release・Pages への公開・ワークフロー（`.github/`）は、ループでなく人のセッションで、そのたびに田中さんの許可を取る**（配布物の置き場所はそのときに決める）。

**置き場所と名前（2026-12-15 追記。田中さんの決定）**：0.1.0 は GitHub の Release（タグ `js-interpreter-vX.Y.Z`）だけに置く。Pages の `lib/` はマージのときに置く（このリポジトリの Pages は master から出ていて学期中は変えない。試しの公開は仮のサイトなので URL が切れうる）。
名前は `js-interpreter` のまま（ほかの言語とそろえる）。npm の `js-interpreter` は別の人のパッケージ（2016 年から）で、こちらは npm に出していない。npm に出すときは別の名前が要る（前に「master の npm の `js-interpreter`」と書いていたのは誤り）。

### C：「まだ対応していません」のままにする

`WeakRef`・`FinalizationRegistry`（ガベージコレクションしだいで、まれ）、`eval`・`new Function`（開発で避ける）、`Buffer`・`SharedArrayBuffer`・`Atomics`、`process` の残り（`exit`・`argv`・`env`・`nextTick` など）、`fetch`、
`require` の `fs`・`readline` 以外・`module`・`import`。A2 のとおり、どれも「まだ対応していません」にする。

## 守ること（ループの各項目）

- 本物と比べる例を先に書く（`tests/engine-eval.test.js` の `same`、または `tests/cases/`）。「まだ対応していません」は `UnsupportedError` の文面のテスト
- 画面の出し口（`src/engine/values.js` の `describeValue`・`flowOf`）の答えの形（`type` の名前の集まり）は変えない（ADR-106 の決定 1・2）。新しい組み込みの物は、今ある種類（`array`・`object` など）のどれかとして出す。画面に新しい見せ方が要るなら人に返す
- 今の JS 版・共通コア・画面は変えない
- 足したものは違いの一覧の D-013 から外し、README（A3）も直す

## 結果

- 進捗ファイルの P7-001〜（A1→A2→A3→B1→…→B8 の順）
- 済んだら、人のセッションが台帳 XR-050・057・060 と比較表（`../agentic-coding-notes/docs/feature-parity.md`）を直す
