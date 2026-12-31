# 違いの一覧（本物の Node・今の JS 版・新しい JS 版）

台帳 XR-029。比べ方は [ADR-103](adr/ADR-103-comparison-with-real-node.md)。段階は [development-plan.md](development-plan.md) の 4 節（Phase 1 で形を決め、Phase 2 から新しい JS 版の列を埋める）。

学期後のマージの前に、田中さんが 1 件ずつ選ぶ（「田中さんの選択」の欄）。選ぶまでは、方針どおり**本物に合わせる**（新しい JS 版は本物と同じに作る）。

## 1. 読み方

- 1 件に 1 つの番号（D-NNN）。番号は変えない（なくなった違いも消さずに「なくなった」と書く）
- **分け方**は次の 3 つ（台帳 XR-029 の「確かめ方」）。決めかねるものは「田中さんが選ぶ」
  - 今の JS 版の不具合（本物に合わせる）：新しい JS 版では本物と同じにする
  - 意図した違い（残す）：本物と違うままにする。理由を書く
  - 新しく作った所の誤り（直す）：新しい JS 版が本物と違う。Phase 2 から、見つけたら直す
- **見つけ方**：`node scripts/compare-three.mjs` が、`tests/cases/*.js` と兄弟の作業ツリーの 194 本を 3 つで比べ、違いをここの番号に当てる（見分け方は `tests/tools/known-differences.js`）。どの番号にも当たらない違いがあれば失敗する。そのときは、この一覧に書き足して見分け方を足すか、エンジンを直す。`tests/compare.test.js` は、`tests/cases/*.js` で同じことを確かめる（CI でも動く）
- 比べるもの：出力（`console` の種類と文面）、捕まえなかった例外（名前・英語の文面・行）、変数の状態の変化の列（`node:inspector`。ADR-103）
- 「数」は、194 本＋`tests/cases` の 25 本のうち、その違いに当たったプログラムの数（2026-12-06 の `compare-three.mjs`。217 本を比べ、新しい JS 版は 216 本（Phase 4 の骨組みの後）、今の JS 版は 177 本が本物と同じ。DOM を使うもの・わざと終わらないものの 2 本は比べない。見分け方は大まかなので、1 本が複数の番号に当たることがある）

## 2. 一覧

| 番号 | 何が違うか | 分け方 | 数 | 新しい JS 版 | 田中さんの選択 |
|---|---|---|---|---|---|
| D-001 | 実行時の例外の名前と文面（`RuntimeError`・日本語だけ） | 今の JS 版の不具合 | 5 | 本物と同じ（骨組み。ADR-102 の決定 4） | |
| D-002 | 構文エラーの名前と文面 | 今の JS 版の不具合 | 1 | まだ（Phase 2） | |
| D-003 | `process.stdout.write` がない | 今の JS 版の不具合 | 2 | 本物と同じ（骨組み） | 案 (a)：用意する（2026-12-06） |
| D-004 | `console.log` の書き方（長い配列の折り返し・関数の名前・`-0`） | 今の JS 版の不具合 | 1 | 本物と同じ（骨組み。`src/engine/inspect.js`） | |
| D-005 | 呼び出しが深すぎるときの例外に行がない・深さの上限 | 今の JS 版の不具合（行）／意図した違い（上限） | 2 | 行は本物と同じ。上限は 3,000 段（GoVisualizer と同じ）。記録するとき（`JSDebugger`・画面）は 1,000 段 | 記録するときは 1,000 段（2026-12-07。記録の時間が深さの 2 乗で増え、3,000 段では画面が約 27 秒固まるので） |
| D-006 | 終わらないプログラムを、ステップ数の上限で止める | 意図した違い（残す） | 1 | 今の JS 版と同じ（上限 10 万） | |
| D-007 | 関数の宣言を巻き上げない | 今の JS 版の不具合 | 10 | 本物と同じ（骨組み） | |
| D-008 | 配列の穴（`empty`）を `undefined` で埋める | 今の JS 版の不具合 | 11 | 本物と同じ（骨組み。変数の写しも穴を残す） | |
| D-009 | クラス：`constructor` を書かない子クラスが親の `constructor` を呼ばない ほか | 今の JS 版の不具合 | 5 | 本物と同じ（P2-101） | |
| D-010 | `async`／`await`・`Promise` の順、`setTimeout` がない | 今の JS 版の不具合 | 1 | 本物と同じ（Phase 4 の骨組み・P4-001・P4-002・P4-003・P4-005。ADR-105） | |
| D-011 | `let = 5;`（`let` を名前に使う）を構文エラーにする | 今の JS 版の不具合 | 0 | 本物と同じ（ADR-101 の回避 8） | 本物に合わせる（2026-12-06。はじめの「構文エラーのまま」から変更） |
| D-012 | strict でないモードがない（宣言していない変数への代入・関数の `this`） | 今の JS 版の不具合 | 5 | 本物と同じ（残りも P2-102 で） | 本物に合わせる：両方のモードを扱う（2026-12-06） |
| D-013 | 新しい JS 版がまだ扱わない構文・組み込み（`with` など。async ジェネレーターと `for await` は P4-007、タイマーは P4-001、クラスは P2-101、ジェネレーターは Phase 3、async／await と Promise は Phase 4 の骨組みで作った） | 新しく作った所の誤り（直す） | 0 | 進捗（progress.md）の項目で作る | |
| D-014 | `console.log` に例外を渡したときの書き方（本物は呼び出しの場所 `stack` も書く） | 意図した違い（残す） | 0 | `[TypeError: …]`（場所を書かない） | 案 (a)：今の形（2026-12-06） |
| D-015 | ジェネレーター（`function*`・`yield`・`yield*`）と利用者の反復子（`[Symbol.iterator]`）を扱わない | 今の JS 版の不具合 | 1 | 本物と同じ（Phase 3。ADR-104） | |
| D-016 | 読めない構文（`switch`・ラベル・正規表現のリテラル・タグ付きテンプレート・BigInt のリテラル・`new.target`・オブジェクトの `get`／`set`） | 今の JS 版の不具合 | 2 | 本物と同じ（Phase 2） | |
| D-017 | 関数の仕組みと組み込みの足りない所（`arguments`・`call`／`apply`／`bind`・関数の `prototype`・`globalThis`・`BigInt`・`?.()` の短絡） | 今の JS 版の不具合 | 4 | 本物と同じ（Phase 2） | |
| D-023 | 標準入力（`require('fs').readFileSync('/dev/stdin', 'utf8')`）がない | 今の JS 版の不具合 | 1 | 本物と同じ（P7-010。ADR-107 の B7） | |
| D-025 | 本文が `{ }` のアロー関数の後で改行しても文を終えず、次の行の `(`・`[`・`` ` `` とつなげて読む。同じ行の `x => { }(1)` を通す | 今の JS 版の不具合 | 0 | 本物と同じ（台帳 XR-073。まれな形が 3 つ残る） | |
| D-026 | ジェネレーターの中の、値のない `yield` のすぐ後の演算子（`yield ** 2`・`yield.x`）を通す | 新しく作った所の誤り（直す） | 0 | まだ（2026-12-30 に見つけた） | 今は直さない（2026-12-30） |

## 3. 1 件ずつ

### D-001 実行時の例外の名前と文面

- 例：`const o = null;\nconsole.log(o.name);`
  - 本物：`TypeError: Cannot read properties of null (reading 'name')`（2 行）
  - 今の JS 版：`RuntimeError`、`[Runtime] 2:13: null/undefined のプロパティアクセス`
- `try … catch (e)` の `e` も違う：本物は `TypeError` のオブジェクト（`e.name` は `"TypeError"`）、今の JS 版は `RuntimeError`（`e.name` が `"RuntimeError"`、`loc` が見える）
- 学生に見える所：エラーの表示、`catch` で `e.name`・`e.message` を出す演習
- 分け方：今の JS 版の不具合（本物に合わせる）。新しい JS 版は、本物と同じ名前・英語の文面に、初学者向けの日本語の説明を対にする（CLAUDE.md の方針・ADR-102 の決定 4）

### D-002 構文エラーの名前と文面

- 例：`console.log("a";`
  - 本物：`SyntaxError: missing ) after argument list`
  - 今の JS 版：`ParseError`、`',' を期待`
- 学生に見える所：構文エラーの表示
- 分け方：今の JS 版の不具合（本物に合わせる）。新しい JS 版のパーサーは、30 件中 16 件で本物と同じ文面（ADR-101。残りは Phase 2）

### D-003 `process.stdout.write` がない

- 例：`process.stdout.write("a ");\nprocess.stdout.write("b\n");`
  - 本物（Node）：`a b` と 1 行に出る
  - 今の JS 版：`RuntimeError`、`未定義の変数: 'process'`
- 授業の演習（BhvVisualizer の session-08）の 2 本が使う（改行せずに続けて出すため）。ブラウザ（画面が動く所）には `process` はない
- 分け方：今の JS 版の不具合（本物に合わせる）。**田中さんの選択（2026-12-06）：案 (a)**。新しい JS 版に `process.stdout.write` だけを用意する（演習がそのまま動く。本物の Node と同じ）。ほかの `process` の物は用意しない（ブラウザにはない）
- 選ばなかった案：(b) ブラウザと同じく用意しない（演習を書き換える）
- 比べ方：本物の側は `process.stdout.write` の出力を、種類 `write` の出力として残す（`tests/tools/node-oracle.js`）

### D-004 `console.log` の書き方

- 例 1：`console.log([1, 2, 3, 4, 5, 6, 7, 8]);`
  - 本物：7 個以上の数の配列は、列をそろえて折り返す（`[\n  1, 2, 3, 4,\n  5, 6, 7, 8\n]`）
  - 今の JS 版：`[ 1, 2, 3, 4, 5, 6, 7, 8 ]`
- 例 2：`const o = { f() {} };\nconsole.log(o, -0);`
  - 本物：`{ f: [Function: f] } -0`
  - 今の JS 版：`{ f: [Function (anonymous)] } 0`
- 分け方：今の JS 版の不具合（本物に合わせる）。新しい JS 版は `util.inspect` と同じ書き方を自前で作る（ADR-102 の決定 5）

### D-005 呼び出しが深すぎるときの例外

- 例：`function f(n) { return f(n + 1); }\nf(0);`
  - 本物：`RangeError: Maximum call stack size exceeded`（1 行。約 1 万段）
  - 今の JS 版：同じ文面だが、行がない。深さの上限も本物と違う
- 分け方：今の JS 版の不具合（本物に合わせる）：行がない所。深さの上限の値は**意図した違い**（記録が大きくなりすぎないように、本物より浅くする。値は Phase 2 で決める。GoVisualizer は暫定 500 段）
- 比べ方：本物を 1 歩ずつ止めて読むと時間内に終わらないので、このプログラムは変数の状態を比べない
- 記録するときの上限（Phase 5 の 5-2。2026-12-07、田中さんの決定）：記録（`JSDebugger`）はイベントごとにすべての枠の変数を写すので、時間が深さの 2 乗で増える
  （終わらない再帰で、3,000 段は約 27 秒・1,000 段は約 4 秒・500 段は約 1 秒。今の JS 版は 0.1 秒）。そこで記録するときだけ 1,000 段にする（`MAX_RECORDED_CALL_DEPTH`）。
  記録しないで動かすとき（比べるテスト）は 3,000 段のまま。写しを深さに比例しない形にするのは共通コアの仕事で、まだしていない

### D-006 終わらないプログラム

- 例：`while (true) { i++; }`、記事の題材 12-list-bug（わざと終わらないリスト）
  - 本物：終わらない（比べる道具は 10 秒で打ち切る）
  - 今の JS 版：ステップ数の上限（10 万）で止めて、`RangeError`（日本語の説明）
- 分け方：**意図した違い（残す）**。理由：画面はプログラムを最後まで動かして記録するので、どこかで止める必要がある（本物と同じにはできない）。文面は Phase 2 で決める

### D-007 関数の宣言を巻き上げない

- 例：`const total = add(1, 2);\nconsole.log(total);\nfunction add(a, b) { return a + b; }`（`tests/cases/11_hoisting.js`）
  - 本物：`3`。関数の宣言は、プログラムの最初から使える（変数の表示でも、最初から `add` がある）
  - 今の JS 版：`RuntimeError`、`未定義の変数: 'add'`。宣言の所まで来てから `add` ができる
- 学生に見える所：関数を後ろに書くプログラムが動かない。変数の表示に関数が出る時点
- 分け方：今の JS 版の不具合（本物に合わせる）

### D-008 配列の穴を `undefined` で埋める

- 例：`const table = [];\ntable[2] = 5;\ntable[0] = 1;\nconsole.log(table, table.length);`（`tests/cases/12_array_holes.js`）
  - 本物：`[ 1, <1 empty item>, 5 ] 3`。値を入れていない所は「穴」（`empty`）で、`undefined` とは違う
  - 今の JS 版：`[ 1, , 5 ] 3`。変数の表示では `undefined` が入っている
- 授業の演習・記事の題材（ハッシュ表・メモ化・マージの作業用の配列）の 10 本に出る
- 分け方：今の JS 版の不具合（本物に合わせる）。画面で穴をどう見せるかは Phase 5 で JSVisualizer と決める

### D-009 クラス

- 例：`class A { constructor(n) { this.n = n; } }\nclass B extends A {}\nconsole.log(new B(1).n);`
  - 本物：`1`（`constructor` を書かない子クラスは、親の `constructor` を同じ引数で呼ぶ）
  - 今の JS 版：`undefined`
- ほかに：変数の表示に `__super__`・`super` が出る。`constructor` の中が呼び出しの深さ 0 になる（本物は、呼んだ所より 1 つ深い）（`tests/cases/10_class.js`）。今の JS 版はクラスのフィールド（`x = 1`・`static x = 1`・`#x`）を読めない（`tests/cases/16_class_features.js` はフィールドを使わない形にした）
- 今の JS 版が扱わないクラスの書き方（2026-12-06 に足した。`tests/cases/25_class_more.js`）：フィールド・`#private`（字句のエラー）、静的ブロック `static { … }`（構文エラー）、
  ゲッター・セッター（`get x() {}` を読むが、`a.x` が関数を返す）、`super.m()`（`未定義の変数: '__super__'`）、`Error` を継ぐクラス（`super(m)` が動かない）、名前付きのクラス式の中からその名前を使う
- 新しい JS 版は P2-101（2026-12-06）で本物と同じにした。本物は、書かない `constructor`・フィールドの初期化・静的な初期化も 1 段深い関数として呼ぶので、新しい JS 版も同じ深さで数える
- 分け方：今の JS 版の不具合（本物に合わせる）

### D-010 `async`／`await`・`Promise` の順と `setTimeout`

- 例：`tests/cases/13_async_order.js`・`tests/cases/26_async.js`（await・then の鎖・try … catch・タイマー。変数の状態の変化まで比べる）
  - 本物：`start`・`end`・`after await`・`then` の順（`await` の後と `then` は、今の処理が終わってから動く）
  - 今の JS 版：`start`・`after await`・`end` の順（`await` でその場で続ける）。`Promise.resolve().then` は `RuntimeError`。`setTimeout` は `未定義の変数`
- 分け方：今の JS 版の不具合（本物に合わせる）。新しい JS 版は Phase 4 で本物と同じ順にする（ADR-102 の決定 6・ADR-105）。
  Phase 4 の骨組み（2026-12-06）で、自前の Promise とマイクロタスクの列・async／await を作り、`tests/cases/13_async_order.js` は本物と同じになった。タイマー（`setTimeout`・`setInterval`・`clearTimeout`・`clearInterval`）は P4-001 で、仮の時計（ADR-105 の決定 3）で作った（2026-12-06）。`console.log` の表示（`Promise { 1 }`・`Promise { <pending> }`・`[AsyncFunction: f]`）は P4-003 で本物と同じにした（2026-12-06）

### D-011 `let = 5;` を構文エラーにする

- 例：`let = 5;\nconsole.log(let);`
  - 本物：`5`（strict でないスクリプトでは `let` を変数の名前に使える。`"use strict"` のときとクラスの中では `SyntaxError: Unexpected strict mode reserved word`）
  - 今の JS 版：構文エラー（`識別子を期待`）
  - 新しい JS 版：本物と同じ（ADR-101 の回避 8。Lezer の文法は `let` をいつもキーワードと読むので、名前として使った `let` を読む前に置き換える）
- 分け方：今の JS 版の不具合（本物に合わせる）。**田中さんの選択（2026-12-06）：本物に合わせる**。はじめは「構文エラーのまま（学生には誤りのほうが分かりやすいかもしれない）」と選んだが、D-012 で strict でないモードも本物に合わせると決めたのに合わせて変えた

### D-012 strict でないモードがない

- 本物は、プログラム（または関数）の先頭に `"use strict"` があるかで、2 つのモードを切り替える。書かなければ strict でないモード。今の JS 版は区別せず、いつも strict に近い動き
- 例：`tests/cases/14_sloppy_mode.js`（strict でない）・`tests/cases/15_use_strict.js`（strict。こちらは今の JS 版も本物と同じ）・`tests/cases/17_sloppy_details.js`・`tests/cases/18_strict_details.js`（細部。今の JS 版は `arguments` がない）

| 例 | 本物（strict でない） | 本物（`"use strict"`） | 今の JS 版 |
|---|---|---|---|
| `count = 1;`（宣言していない変数への代入） | 通る（グローバルの `count` ができる） | `ReferenceError: count is not defined` | エラー（`未定義の変数への代入`） |
| 関数をふつうに呼んだときの `this` | グローバルのオブジェクト | `undefined` | `undefined` |

- strict のときだけ変わる所はほかにもある（読み取り専用への代入・同じ名前の引数・`arguments` と引数の結び付き・`delete` など）。新しい JS 版は、モードの印を見て Phase 2 で分ける（ADR-102 の決定 7）
- 新しい JS 版（2026-12-06、P2-102）：`arguments` と引数の結び付き（strict でない、単純な引数の関数だけ）・`arguments.callee`・同じ名前の引数・ブロックの中の関数の宣言（Annex B。名前が重なるときは写さない・`if (x) function f() {}`・ラベル付き）・いちばん外の var・関数をグローバルのオブジェクトから見る（strict でない関数の `this.x`）も、本物と同じにした
- 194 本に `"use strict"` を書いたものはない（すべて strict でないモード）
- 分け方：今の JS 版の不具合（本物に合わせる）。**田中さんの選択（2026-12-06）：本物に合わせ、両方のモードを扱う**。宣言していない変数への代入も、strict でないモードでは通す（`let` の付け忘れに学生が気づきにくくなるが、本物と同じにする。選ばなかった案：strict でないモードでもエラーにする）

### D-013 新しい JS 版がまだ扱わない構文・組み込み

- 新しい JS 版（Phase 2 の骨組み。2026-12-06）は、まだ作っていない構文・組み込みに来ると、`UnsupportedError`（`… is not supported yet`・日本語は「… はまだ対応していません」）で止まる。利用者の `try … catch` では捕まえない
- 今あるもの：`with`、`eval`・`Function`、DOM（`document`・`window`）。
  `async`・`await`・`Promise`・`queueMicrotask` は Phase 4 の骨組み（ADR-105）で、タイマーは P4-001 で、`Promise` の残り（`finally`・`all`・`allSettled`・`race`・`any`・`withResolvers`）と `AggregateError` は P4-002 で作り、なくなった（2026-12-06）。
  タグ付きテンプレート（`String.raw` を含む）と `debugger` 文は P2-107 で作り、なくなった（2026-12-06）。`function*`・`yield` は Phase 3 の骨組み（ADR-104）で、`yield*` は P3-001 で作り、なくなった（2026-12-06）。async ジェネレーター（`async function*`・`next()`／`return()`／`throw()` の頼みの列）と `for await`（同期の取り出し役も）は P4-007 で作り、なくなった（2026-12-07）。async ジェネレーターの中の `yield*` は P5-001 で作り、なくなった（2026-12-08）
- 194 本では、async 2 本（`tests/cases/13_async_order.js` も）は Phase 4 の骨組みで本物と同じになり、今は 0 本。クラス（宣言と式・`extends` と `super`・`static`・getter／setter・フィールド・`#private`・`new.target`）は P2-101 で作り、なくなった（2026-12-06）
- 分け方：新しく作った所の誤り（直す）。進捗（[progress.md](progress.md)）の項目で作り、なくなったら「なくなった」と書く

### D-014 `console.log` に例外を渡したときの書き方

- 例：`try { null.x; } catch (e) { console.log(e); }`
  - 本物（Node）：`TypeError: Cannot read properties of null (reading 'x')` の後に、呼び出しの場所（`at main.js:1:12`）と、Node の中の場所（`at Script.runInThisContext (node:vm:…)` など 10 行ほど）を書く。ブラウザの console は、ブラウザごとに違う形
  - 新しい JS 版：`[TypeError: Cannot read properties of null (reading 'x')]`（`stack` に場所を入れないので、Node の `util.inspect` と同じ規則で [ ] で囲む）
  - 今の JS 版：エラーのオブジェクトの中身（`RuntimeError` の `message`・`loc` など）
- 本物と同じにはできない（Node の中の場所は、動かし方で変わる）。比べる道具の本物の側も、動かし方（`vm`）の場所を書く
- 案：(a) 今の形（場所を書かない）。(b) 1 行目と、利用者のプログラムの場所だけを書く（`TypeError: …\n    at main.js:1:12`。本物の最初の 2 行と同じ）
- 分け方：**意図した違い（残す）**。**田中さんの選択（2026-12-06）：案 (a)**（今の形。場所を書かない）。選ばなかった案：(b)

### D-015 ジェネレーターと利用者の反復子

- 例：`function* count(n) { for (let i = 0; i < n; i++) yield i; }\nconsole.log([...count(3)]);`
  - 本物：`[ 0, 1, 2 ]`
  - 今の JS 版：`ParseError`、`';' を期待しましたが 'i' がありました`（`function*` を読めない）
- ほかに：`yield*`・`next(v)`・`return(v)`・`throw(e)`。利用者が `[Symbol.iterator]() { return { next() { … } }; }` と書いた反復子も、`for…of` で `iter is not iterable` になる
- 学生に見える所：反復子・ジェネレーターの演習（`tests/cases/22_generators.js`）
- 新しい JS 版：Phase 3（ADR-104）で本物と同じにした。出力・例外・変数の状態の変化まで本物と比べる（P3-004）
- 分け方：今の JS 版の不具合（本物に合わせる）（番号と分け方は 2026-12-06 に田中さんが了承）

### D-016 今の JS 版が読めない構文

- 例：`switch (x) { case 1: … }`
  - 本物：ふつうに動く
  - 今の JS 版：`ParseError`、`';' を期待しましたが '{' がありました`
- 同じく読めないもの（`tests/cases/23_syntax_features.js`。1 つ目で止まるので、ほかは 1 つずつ確かめた）：
  - ラベル（`outer: for (…) { … break outer; }`。`';' を期待しましたが ':' がありました`）
  - 正規表現のリテラル（`/\d+/g`。`予期しない文字: "\\"` または `予期しないトークン: '/'`）
  - タグ付きテンプレート（`` tag`a${x}` ``・`` String.raw`…` ``。`',' を期待`）
  - BigInt のリテラル（`10n`。`',' を期待`）
  - `new.target`（`予期しないトークン: '.'`）
  - オブジェクトの `get x() {}`・`set x(v) {}`（読むが、実行で `TypeError: Getter must be a function`）
- 新しい JS 版：本物と同じ（Phase 2。パーサーは Lezer、ADR-101）
- 分け方：今の JS 版の不具合（本物に合わせる）（番号と分け方は 2026-12-06 に田中さんが了承）

### D-017 関数の仕組みと組み込みの足りない所

- 例：`function sum() { let t = 0; for (let i = 0; i < arguments.length; i++) t += arguments[i]; return t; }\nconsole.log(sum(1, 2, 3));`
  - 本物：`6`
  - 今の JS 版：`RuntimeError`、`未定義の変数: 'arguments'`
- 同じく扱わないもの（`tests/cases/24_functions_builtins.js`）：
  - `f.call(o, …)`・`f.apply(o, [...])`・`f.bind(o, …)`（`呼び出し不能な値: undefined`）
  - 関数の `prototype`（`function P() {}` の `P.prototype` が undefined。`P.prototype.m = …` が `TypeError`、`instanceof P` も動かない）
  - `globalThis`（undefined）・`BigInt`（`未定義の変数: 'BigInt'`）
  - `o?.f()` で `o` が null・undefined のとき、短絡せずに `呼び出し不能な値: undefined`（`o?.a`・`o?.[0]` は動く）
- 新しい JS 版：本物と同じ（Phase 2）
- 分け方：今の JS 版の不具合（本物に合わせる）（番号と分け方は 2026-12-06 に田中さんが了承）

### D-023 標準入力がない

- 例：`tests/cases/29_stdin.js`（同じ名前の `29_stdin.stdin` を標準入力として渡す）。`const input = require('fs').readFileSync('/dev/stdin', 'utf8');`
  - 本物（Node。入力をパイプで渡す）：入力の全部を文字列で返す。2 回目からは空文字列
  - 今の JS 版：`RuntimeError`、`未定義の変数: 'require'`
- 新しい JS 版：本物と同じ（P7-010。`new JSDebugger(src, { stdin })`。`require` は `fs`・`node:fs` だけを返し、`readFileSync` は `'/dev/stdin'`・`0` を `'utf8'` で読む形だけ。ほかの形・関数・モジュールは「まだ対応していません」）
- `readline`（P7-011）：`tests/cases/30_readline_paiza.js`（paiza の雛形）・`31_readline_for_await.js`・`32_readline_question.js`。今の JS 版は同じく `未定義の変数: 'require'`。
  新しい JS 版は本物と同じ（`require('readline')`・`node:readline` の `createInterface({ input: process.stdin, output })`、`on('line')`・`on('close')`・`for await`・`question`・`close`。
  `process.stdin` は `resume`・`setEncoding` だけ。行は本物と同じ順に届く。変数の状態の比べ方では、`Interface` と readline のモジュールの中身は比べない（`tests/tools/repr.js`））
- 分け方：今の JS 版の不具合（本物に合わせる）（標準入力を扱うことは ADR-107 で田中さんが決めた。台帳 XR-050）

### D-025 本文が `{ }` のアロー関数の後の改行

```js
const f = x => { console.log(x); }
[1, 2].forEach(f)
```

- 本物：`1`・`2`。本文が `{ }` のアロー関数は、`( )` で囲まない限り、呼び出し・添字・メンバー・テンプレート・演算子の左にならない。次の行が `(`・`[`・`` ` `` で始まれば、改行の所で文を終える（セミコロンの自動挿入）。同じ行の `x => { }(1)`・`x => { }[0]` は構文エラー（`Unexpected token '('`）。次の行が `.foo`・`* 2` でも構文エラー
- 今の JS 版：続けて読む。上の例は `{ … }[1, 2]` と読んで実行時のエラー、`const f = () => { … }` の次の行の `(1 + 2)` は `f` を呼んで `f` が `undefined` になる（エラーなしで違う答え）。`x => { }(1)` も通す（2026-12-29 に、この作業ツリーの `src/interpreter/` で確かめた）
- 新しい JS 版：本物と同じ（2026-12-29。台帳 XR-073。直す前は今の JS 版と同じく続けて読んでいた）。行・文面も本物と同じ（引数の中は `missing ) after argument list`、`${ }` の中は `Missing } in template expression`）。引数と `=>` の間の改行（`x\n=> 1`）も、本物と同じ構文エラーにした。例は `tests/engine-parse.test.js`・`tests/engine-eval.test.js` の「XR-073」
- 続けて読むのが正しい形は変わらない：`const f = function (x) { … }` の次の行の `[0]`、`const a = b` の次の行の `(c)`、本文が式のアロー関数 `x => y` の次の行の `(z)`、`( )` で囲んだアロー関数
- 新しい JS 版に残る、まれな形（どれも、わざと書かない限り出会わない。直していない）：
  - `x => { } /= 1`：本物は `Unexpected token '/='`、新しい JS 版は `Invalid regular expression: missing /`（どちらも 1 行目の構文エラー。文面だけが違う）
  - `async` の後で改行したアロー関数（`async\nx => 1`）：本物は `async` という名前の文と、async でないアロー関数に分ける。新しい JS 版は async のアロー関数と読む
  - `async\n(x) => 1`：本物は `Malformed arrow function parameter list`、新しい JS 版は async のアロー関数と読む
- 分け方：今の JS 版の不具合（本物に合わせる）。残りの 3 つは、新しく作った所の誤り（まれなので、直すかは田中さんが選ぶ）

### D-026 ジェネレーターの中の、値のない `yield` の後の演算子

- 本物：`function* g() { yield ** 2 }` は `Unexpected token '**'`。`&&`・`||`・`??`・`==`・`<`・`%`・`in`・`instanceof`・`?`・`.x`・`=` も、その字句で止める。`yield / 2` は `/` から正規表現と読む。`yield` の次の行の `+ 2` は、別の文と読む
- 新しい JS 版：どれも `yield` を名前のように読み、`(yield) ** 2` と同じに通す。次の行の `+ 2` もつなげる
- 正しく書いた `(yield) + 1`・`yield + 2`（同じ行）・`yield`・`yield* x` は本物と同じ
- 分け方：新しく作った所の誤り（直す）。台帳 XR-078 を直すときに見つけた。XR-078 の 2 つ（`const a = ** 2;`・`[1 ...b]`）は直した

## 3. 画面で見える違い（Phase 5 の 5-4 で、画面を今の JS 版と比べて見つけた分）

Phase 5 で、画面（JSVisualizer の作業ブランチ）を新しいエンジンに置き換えた（ADR-106）。今の JS 版のエンジンで作った画面（タグ `multilang-2026.12.05.2`）と、
組み込みサンプル・記事の題材の全部（49 本）× 5 つの時点 × 全タブで比べ、違いを次の番号に当てた（比べ方は ADR-106 の「結果（5-4）」）。
上の D-007（関数の宣言を巻き上げる：最初のステップから変数のビューに関数が出る）・D-008・D-010・D-015 なども画面に出る。
比べて見つけた新しく作った所の誤り（文の全体の強調・かっこの途中から始まる式の強調・メソッドの中の `this`・呼び出しツリーの `→ {}` など）は直した（ADR-106 の決定 13・14）。

| 番号 | 何が違うか | 分け方 | 新しい JS 版 | 田中さんの選択 |
|---|---|---|---|---|
| D-018 | 宣言の前の `let`・`const`・`class` を、ブロックに入った所から「—」で見せる | 今の JS 版の不具合 | 本物と同じ | |
| D-019 | 代入の左辺（`a[i] = …`・`o.x = …`）を右辺より先に評価する | 今の JS 版の不具合 | 本物と同じ | |
| D-020 | 画面の値の書き方（インスタンス・Map・Set・Promise・関数の名前） | 今の JS 版の不具合 | 本物の `console.log` 風（Map の矢印だけ残り） | |
| D-021 | 変数のビューの `this`・`super` | 今の JS 版の不具合（`super`） | `super` は出さない。`this` は今の JS 版と同じ所に出す | |
| D-022 | ステップの区切りと数（止まる所・呼び出しツリーのコンストラクター・最後のステップ） | 田中さんが選ぶ | 新しい評価器のイベントのとおり | |
| D-024 | ソースの下の入力欄（標準入力。いつも出る） | 田中さんが選ぶ | 欄がある（ほかの言語の画面と同じ） | |
| D-027 | 組み込みから続けて呼ばれた関数（`map`・`sort` のコールバックなど）の、呼び出しツリーの箱・ライフタイムの帯・「関数」の単位のステップ | 今の JS 版の不具合 | 呼び出しごとに 1 つ（台帳 XR-076） | |

### D-018 宣言の前の `let`・`const`・`class` を「—」で見せる

- 例：`for (let j = 0; j < n; j++)` の行に来た所、`const x = …` の行の手前
  - 本物：ブロック（関数の本体・`for` の見出し）に入った所で `let`・`const`・`class` の名前ができ、宣言を実行するまでは使えない（TDZ。使うと `ReferenceError`）。
    DevTools も、そのスコープに値のない名前として出す
  - 今の JS 版：宣言を実行した所で初めて変数のビューに出る
  - 新しい JS 版：ブロックに入った所から、変数のビュー・メモリのビュー・行ごとの表に「—」で出る。式のビューの欄も「—」（値のない変数と同じ。
    今の JS 版は、プログラムの直下の `let` を宣言の前に空の欄で、`for` の見出しの `let` を「—」で見せていた）
- 学生に見える所：ほぼすべてのサンプル（最初のステップで `const` の変数が「—」で並ぶ）
- 分け方：今の JS 版の不具合（本物に合わせる）

### D-019 代入の左辺を右辺より先に評価する

- 例：`arr[0] = arr[0] + 1;`・`memo[n] = fib(n - 1) + fib(n - 2);`・`node.next = prev.next;`（記事の題材 `11-param`・`09-fib-memo`・連結リスト）
  - 本物：左辺の `arr`・`0`（`memo`・`n`）を先に評価してから、右辺を評価して入れる（仕様の順）。`a()[b()] = c()` は a・b・c の順に呼ぶ
  - 今の JS 版：右辺を先に評価する
  - 新しい JS 版：本物と同じ。式のビューの行が、左辺の `arr` を `[10, 20]` に置き換える所から始まる
- 学生に見える所：式のビューの途中の行の並び（出力は、左辺と右辺の両方に副作用がない限り変わらない）
- 分け方：今の JS 版の不具合（本物に合わせる）

### D-020 画面の値の書き方

- インスタンスに名前を付ける：`Dog { name: "Rex", tricks: [] }`（今の JS 版は `{ name: "Rex", tricks: [] }`。実行の表では中の印 `{ __type__: "__instance__", __class__: class Dog }` が見えていた）
- Map・Set は `Map(1) { … }`・`Set(2) { … }`、決まっていない Promise は `Promise { <pending> }`（ADR-106 の決定 9）
- 名前のない関数（アロー関数など）の呼び出しの名前は `(anonymous)`（今の JS 版は `<arrow>`。DevTools と同じ）
- 呼び出しツリーで関数を返した呼び出しの戻り値は `→ ƒ increment`（今の JS 版は、関数の中の欄を見せて `→ {name:…}`）
- 残り：メモリのビューの Map の行は `P{…}: 2` と書く（本物の `console.log` は `P {…} => 2`）。画面のほかの言語と同じ書き方なので、そのままにしている
- 分け方：今の JS 版の不具合（本物に合わせる）。本物の `console.log` の書き方に合わせる。Map の矢印だけは田中さんが選ぶ

### D-021 変数のビューの `this`・`super`

- 今の JS 版：メソッド・コンストラクターの中で、`this` と `super` を変数として出す（実行の表の列にも `this`・`super` が並ぶ）
- 新しい JS 版：`this` は、オブジェクトを受け手にして呼んだ関数（メソッド・`new`）の中でだけ出す（今の JS 版と同じ所。DevTools もローカルに出す）。
  `super` は変数ではないので出さない（ADR-106 の決定 14）
- 分け方：今の JS 版の不具合（本物に合わせる）。`super` を変数として出していた

### D-022 ステップの区切りと数

- 新しい評価器は、ESTree のノードごとに enter・exit を記録する（ADR-102）。今の JS 版と記録するノードと順が違うので、同じプログラムでも次の所が変わる：
  - ステップの数と、「人」の 1 歩（humanStep）・式の 1 歩で止まる所（例：記事 `09-fib-memo` の「人」で 20 歩目が 167 → 183 ステップ目）
  - 呼び出しツリー・生きている期間のビューに、`new Dog('Rex')` のコンストラクターと `super(name)` で呼んだ親のコンストラクターが呼び出しとして出る（今の JS 版は出さない）
  - 制御の流れのビューの回数（行に入った回数を数えるので、呼び出しから戻ってまた同じ行に入る数が変わる。例：`09-fib-memo` の else の行が ×6 → ×5）
  - メモリのビューのヒープの番号の付け方（変数の並びの順。例：マージソートで `arr` が #2 → #0）
  - 最後のステップは、いつもプログラムの終わり（非同期のジョブの後。ADR-106 の決定 10）
- 本物：DevTools の止まる所は、文の単位で、どちらとも違う
- 分け方：田中さんが選ぶ（新しい評価器のイベントのとおりにする案を勧める。今の JS 版に合わせるには、評価器の記録の仕方を作り直すことになる）

### D-024 ソースの下の入力欄

- 今の JS 版：入力欄はない（標準入力を読む書き方がない。D-023）
- 新しい JS 版：ソースの下に「入力」の欄がいつも出る。実行すると、その内容を `readline`・`fs.readFileSync('/dev/stdin', 'utf8')` で読める（ADR-107 の B7。JSVisualizer の ADR-055 の 2026-12-15 の追記）
- 学生に見える所：編集・実行のどちらのときも、入力を読まないプログラムでも欄が見える。ソースの見える行が、その高さの分だけ減る
- 分け方：田中さんが選ぶ（ほかの 5 つの言語の画面と同じく、いつも出す案を勧める。ほかの案は、プログラムが標準入力を読むときだけ出す）

### D-027 組み込みから続けて呼ばれた関数の見せ方

- 今の JS 版：`[3, 1, 2].map(f)` の呼び出しツリーの箱は 1 つで、引数は最初の呼び出しのもの、戻り値は `map` の結果（`f(3) → [30, 10, 20]`）。ライフタイムの帯も 1 本で、「関数」の単位のステップは 2 回目からの呼び出しに止まらない
- 新しい JS 版：呼び出しごとに箱・帯が 1 つで、戻り値はその呼び出しのもの（`f(3) → 30`・`f(1) → 10`・`f(2) → 20`）。値を返さないコールバックと、例外で抜けた呼び出しには戻り値を出さない。`super(...)` で動いた親のコンストラクターの箱にも出さない（今の JS 版は、作った物を出す）
- 仕組み：フレームに呼び出しの番号 `callId` を付け（`interpreter.js` の `frameOf`）、画面が番号で見分ける（JSVisualizer の ADR-027 の追記）
