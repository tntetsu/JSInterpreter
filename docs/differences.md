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
- 「数」は、194 本＋`tests/cases` の 15 本のうち、その違いに当たったプログラムの数（2026-12-06 の `compare-three.mjs`。207 本を比べ、176 本が本物と同じ。DOM を使うもの・わざと終わらないものの 2 本は比べない）

## 2. 一覧

| 番号 | 何が違うか | 分け方 | 数 | 新しい JS 版 | 田中さんの選択 |
|---|---|---|---|---|---|
| D-001 | 実行時の例外の名前と文面（`RuntimeError`・日本語だけ） | 今の JS 版の不具合 | 4 | 本物と同じ（骨組み。ADR-102 の決定 4） | |
| D-002 | 構文エラーの名前と文面 | 今の JS 版の不具合 | 1 | まだ（Phase 2） | |
| D-003 | `process.stdout.write` がない | 今の JS 版の不具合 | 2 | 本物と同じ（骨組み） | 案 (a)：用意する（2026-12-06） |
| D-004 | `console.log` の書き方（長い配列の折り返し・関数の名前・`-0`） | 今の JS 版の不具合 | 1 | 本物と同じ（骨組み。`src/engine/inspect.js`） | |
| D-005 | 呼び出しが深すぎるときの例外に行がない・深さの上限 | 今の JS 版の不具合（行）／意図した違い（上限） | 2 | 行は本物と同じ。上限は 3,000 段（GoVisualizer と同じ） | |
| D-006 | 終わらないプログラムを、ステップ数の上限で止める | 意図した違い（残す） | 1 | 今の JS 版と同じ（上限 10 万） | |
| D-007 | 関数の宣言を巻き上げない | 今の JS 版の不具合 | 4 | 本物と同じ（骨組み） | |
| D-008 | 配列の穴（`empty`）を `undefined` で埋める | 今の JS 版の不具合 | 11 | 本物と同じ（骨組み。変数の写しも穴を残す） | |
| D-009 | クラス：`constructor` を書かない子クラスが親の `constructor` を呼ばない ほか | 今の JS 版の不具合 | 3 | 本物と同じ（P2-101） | |
| D-010 | `async`／`await`・`Promise` の順、`setTimeout` がない | 今の JS 版の不具合 | 1 | まだ（Phase 4） | |
| D-011 | `let = 5;`（`let` を名前に使う）を構文エラーにする | 今の JS 版の不具合 | 0 | 本物と同じ（ADR-101 の回避 8） | 本物に合わせる（2026-12-06。はじめの「構文エラーのまま」から変更） |
| D-012 | strict でないモードがない（宣言していない変数への代入・関数の `this`） | 今の JS 版の不具合 | 1 | 本物と同じ（残りも P2-102 で） | 本物に合わせる：両方のモードを扱う（2026-12-06） |
| D-013 | 新しい JS 版がまだ扱わない構文・組み込み（`yield*`・async など。クラスは P2-101、ジェネレーターは Phase 3 で作った） | 新しく作った所の誤り（直す） | 2 | 進捗（progress.md）の項目で作る | |
| D-014 | `console.log` に例外を渡したときの書き方（本物は呼び出しの場所 `stack` も書く） | 意図した違い（残す） | 0 | `[TypeError: …]`（場所を書かない） | 案 (a)：今の形（2026-12-06） |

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
- 新しい JS 版は P2-101（2026-12-06）で本物と同じにした。本物は、書かない `constructor`・フィールドの初期化・静的な初期化も 1 段深い関数として呼ぶので、新しい JS 版も同じ深さで数える
- 分け方：今の JS 版の不具合（本物に合わせる）

### D-010 `async`／`await`・`Promise` の順と `setTimeout`

- 例：`tests/cases/13_async_order.js`
  - 本物：`start`・`end`・`after await`・`then` の順（`await` の後と `then` は、今の処理が終わってから動く）
  - 今の JS 版：`start`・`after await`・`end` の順（`await` でその場で続ける）。`Promise.resolve().then` は `RuntimeError`。`setTimeout` は `未定義の変数`
- 分け方：今の JS 版の不具合（本物に合わせる）。新しい JS 版は Phase 4 で本物と同じ順にする（ADR-102 の決定 6）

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
- 今あるもの：`yield*`（Phase 3 の P3-001）、`async`・`await`・`Promise`・`setTimeout`（Phase 4）、`with`、`eval`・`Function`、DOM（`document`・`window`）。
  タグ付きテンプレート（`String.raw` を含む）と `debugger` 文は P2-107 で作り、なくなった（2026-12-06）。`function*`・`yield` は Phase 3 の骨組み（ADR-104）で作り、なくなった（2026-12-06）
- 194 本では、async 2 本（`tests/cases/13_async_order.js` も）。クラス（宣言と式・`extends` と `super`・`static`・getter／setter・フィールド・`#private`・`new.target`）は P2-101 で作り、なくなった（2026-12-06）
- 分け方：新しく作った所の誤り（直す）。進捗（[progress.md](progress.md)）の項目で作り、なくなったら「なくなった」と書く

### D-014 `console.log` に例外を渡したときの書き方

- 例：`try { null.x; } catch (e) { console.log(e); }`
  - 本物（Node）：`TypeError: Cannot read properties of null (reading 'x')` の後に、呼び出しの場所（`at main.js:1:12`）と、Node の中の場所（`at Script.runInThisContext (node:vm:…)` など 10 行ほど）を書く。ブラウザの console は、ブラウザごとに違う形
  - 新しい JS 版：`[TypeError: Cannot read properties of null (reading 'x')]`（`stack` に場所を入れないので、Node の `util.inspect` と同じ規則で [ ] で囲む）
  - 今の JS 版：エラーのオブジェクトの中身（`RuntimeError` の `message`・`loc` など）
- 本物と同じにはできない（Node の中の場所は、動かし方で変わる）。比べる道具の本物の側も、動かし方（`vm`）の場所を書く
- 案：(a) 今の形（場所を書かない）。(b) 1 行目と、利用者のプログラムの場所だけを書く（`TypeError: …\n    at main.js:1:12`。本物の最初の 2 行と同じ）
- 分け方：**意図した違い（残す）**。**田中さんの選択（2026-12-06）：案 (a)**（今の形。場所を書かない）。選ばなかった案：(b)

