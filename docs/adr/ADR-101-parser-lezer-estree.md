# ADR-101: パーサー — `@lezer/javascript` で読み、演算子の式は組み直して、acorn と同じ ESTree にする

- ステータス: 採用（Phase 0）。2026-12-06 に決定 9（`let` を名前に使う所）を追記
- 日付: 2026-12-06

## 背景

JS のソースを、ESTree の名前の AST（CLAUDE.md の方針。今の評価器・ほかの言語と同じ）に直す方法を決める（[development-plan.md](../development-plan.md) の 4 節の Phase 0）。
台帳 XR-029 で、パーサーは Lezer（`@lezer/javascript`。CodeMirror の JS の色分けと同じ文法）に決まっている。ほかの言語も Lezer の木を組み直している（GoVisualizer の ADR-001）。

Phase 0 で `@lezer/javascript`（1.5.7）を調べた結果（[phase0-report.md](../phase0-report.md) の 3 節）：

- 194 本（JSVisualizer のサンプル・記事の題材・examples・授業の演習・追加ケース）のうち、**12 本が読めない**。すべて配列の要素の交換 `[a[i], a[j]] = [a[j], a[i]]`（授業の整列の演習でよく使う）。Lezer の文法は、分割代入の左辺の配列・オブジェクトの中に名前しか書けない（`({a: this.x} = o)` も読めない）
- **式の木が、本物と違う結び方をする**（乱数の式で acorn と比べて見つけた）：
  - 前置の演算子を後置の `++`／`--` より強く結ぶ（`-x++` を `(-x)++` と読む。本物は `-(x++)`）
  - `yield` を前置の演算子と同じ強さで結ぶ（`yield a + b` を `(yield a) + b`）
  - 引数のかっこのない `new` を弱く結ぶ（`new A + 1` を `new (A + 1)`）
  - `**` を左から結ぶ（`a ** b ** c` を `(a ** b) ** c`。本物は右から）
- **本物が構文エラーにする所を誤りにしない**：`-x ** 2`・`a ?? b || c`・`a + b = 1`（`a + (b = 1)` と読む）・`a + x => x`・閉じていない文字列（行の終わりで閉じたことにする）・引数のない `yield` を名前と読む
- `let` をいつもキーワードとして読む。strict でないスクリプトでは `let = 5;`・`console.log(let)` の `let` は名前（本物は通す）だが、Lezer は誤りにする（`f(let, 1)` は JSX と読み違える）
- 読む段階で本物が調べる誤り（同じ名前の `let` を 2 回・`const` に値がない・ループの外の `break`・`async` の外の `await` など。V8 の early errors）は、Lezer はもともと調べない

## 利用者に見える例

テストは `tests/adr-examples.test.js`（ADR-101 例 1〜3）。

```js
[data[i], data[min]] = [data[min], data[i]];   // 交換：読める（Lezer のままでは読めない）
console.log(-x++);                              // -(x++)。x は 1 増える
let y = -2 ** 2;                                // 本物と同じ構文エラー：「** の左に -・! などを付けるときは、かっこで囲みます」
                                                //   Unary operator used immediately before exponentiation expression. …
let = 5;                                        // strict でないスクリプトでは、let は名前（本物と同じ。例 4）
                                                //   "use strict" の下では構文エラー：Unexpected strict mode reserved word
```

## 決定

1. **`@lezer/javascript` を使う**。文・宣言・関数・クラス・パターン・リテラルの形は木から作る（`src/engine/parse.js` の `Converter`）
2. **AST は acorn（ESTree の基準の実装）と同じ形にする**。位置の欄を除いて、acorn の AST と同じことをテストで比べる（`tests/engine-parse.test.js`。acorn は開発用の依存）。位置は今の JS 版・ほかの言語に合わせる：`loc`（1 始まりの行・桁）・`end`（最後の文字）・`range`（ソースの添字）
3. **分割代入の左辺は、左辺の中身を空白にして読み直す**（`[      ] = …` は読める）。左辺は元のソースから式として別に読み（Lezer の `SingleExpression`）、パターンに直す（仕様の cover grammar と同じ考え）。空白にするだけなので、行・桁は変わらない
4. **演算子の式は、平らにして JS の優先順位の表で組み直す**（`opExpr`）：二項演算子・条件演算子・前置の演算子（`new`（かっこなし）・単項・`await`・`yield`）・後置の `++`／`--` を「被演算子（前置の演算子付き）と演算子の並び」に平らにし、優先順位（`**` だけ右から）で組み直す。被演算子の中（呼び出し・メンバー・リテラル・関数・かっこの中）は Lezer の木をそのまま使う。GoVisualizer の ADR-001 と同じ考え
5. **Lezer が誤りにしない構文エラー**は、組み直すときに見つけ、本物（V8）と同じ英語の文面（`messageEn`）と初学者向けの日本語の説明（`message`）を対にする（`JSSyntaxError`。`src/engine/errors.js`）
6. `++f()`・`f()--` は、本物（V8）と同じく構文エラーにしない（実行したときの `ReferenceError`。acorn は構文エラーにする。本物に合わせる）
7. **まだ扱わない構文**は「〜はまだ対応していません」と説明する（`JSUnsupportedError`）：`import`・`export`・`with`・`using`・デコレーター・`accessor`
   - 追記（P2-016）：デコレーター（`@dec`）は、本物（Node 22）が読めず `@` の所で `Invalid or unexpected token` にするので、本物に合わせて構文エラーにした（「まだ対応していません」の一覧から外した）
8. **early errors**（読む段階で本物が調べる誤り）は、Phase 2 で、名前の表（スコープ）を作る所で調べる。それまでは、本物が構文エラーにするプログラムを通すことがある（[phase0-report.md](../phase0-report.md) の 3.3 節の表）
9. **`let` を名前に使う所（回避 8。2026-12-06 追記。違いの一覧の D-011・D-012 で、田中さんが本物に合わせると選んだ）**：
   読む前に、名前として使った `let` を同じ長さの名前（ソースにない `$$l` など）に置き換える（`letAsName`）。名前は元のソースから取るので、AST では `let` のまま。
   見分け方：Lezer が宣言のキーワードと読んだ所（文の始まり・`for` の見出し）で、次が名前（`in`・`instanceof` を除く）・`[`・`{` なら宣言（`let` と次の名前の間の改行・コメントは関係ない）。
   `)`・`extends`・`else`・`do` の次は宣言にならない（1 つの文しか書けない所）。それ以外の `let` は名前（文字列・コメント・正規表現・プロパティの名前の中は除く）。
   strict のコード（プログラム・関数の先頭の `"use strict"`、クラスの中。内側へ引き継ぐ）で名前の `let` を使ったら、本物と同じ構文エラー（`Unexpected strict mode reserved word`）。`let let = 1;`・`const let = 1;` も本物と同じ構文エラー（`let is disallowed as a lexically bound name`）
10. **代入の左辺（回避 9。2026-12-06 追記。進捗の P2-003）**：Lezer は代入の左辺に名前・プロパティ・分割代入の形しか書けず、`(a) = 1`・`f() = 1`・`1 = x` を、代入の演算子の所で誤りの印にする。
   誤りの印が代入の演算子（`=`・`+=`・`&&=` など）なら、その前の式（代入・アロー関数・条件演算子・`yield` の右の被演算子より上には登らない）を、同じ長さの名前に置き換えて読み直す（中の改行は名前の後ろに寄せ、行を変えない）。
   左辺は元のソースから式として別に読み、本物（V8）と同じ規則で確かめる（`assignTarget`）：かっこを外して、名前・プロパティ（`?.` を含まない）・（論理代入 `&&=`・`||=`・`??=` でなければ）呼び出しなら通し、それ以外は `Invalid left-hand side in assignment`（左辺の始まりの位置）。
   `f() = 1` は、決定 6 の `++f()` と同じく構文エラーにしない（実行したときの `ReferenceError`。acorn は構文エラーにする）。
   for-in・for-of の左辺（P2-014）も同じ形で扱う：誤りの印が for の見出しの中なら、「(」の後の、かっこの外の最初の `in`・`of` までを名前に置き換えて読み直し（`forLhs`）、
   左辺を同じ規則（論理代入の区別はない）で確かめて、それ以外は `Invalid left-hand side in for-loop`（`forLeft`）。`for (f() in a)`・`for ((a) of b)` は本物と同じく通す
11. **名前と読む `await`・`yield`（回避 10。2026-12-06 追記。進捗の P2-022）**：Lezer は `await`・`yield` をどこでも演算子と読み、async の外の `await (1)`・ジェネレーターの外（strict でない）の `yield -1` を AwaitExpression・YieldExpression にする（本物は呼び出し・二項演算）。
   回避 8 の `let` と同じく、本物が名前と読む `await`・`yield`（次の字が `(`・`[`・`` ` ``・`+`・`-`・`*`・`/` か、行が変わる）を、読む前に同じ長さの名前に置き換える（`wordsAsNames`。名前は元のソースから取る）。
   名前の後の空白・コメントに改行があれば、改行を残して空白にする（Lezer は改行を含むブロックのコメントを行の変わり目と見ない）。左辺を式として読み直すとき（回避 1・9）も、置き換えたソースから読む

## 影響

- 確かめ方：194 本と、構文の例 45 個（2 個は early errors で違う）と、乱数で作った式 15,000 個が acorn と同じ（テストでは 2,000 個）。初学者のよくある構文の誤り 30 件のうち、24 件で誤りの有無、21 件で行、16 件で文面が本物と同じ（回避 8 で `let = 5;` が本物と同じになった）
- `@lezer/javascript` の版を上げたら、`tests/engine-parse.test.js`（乱数の式・回避ごとの例）が、回避が要るかを教える
- 構文エラーの文面を本物にそろえる残り（`missing ) after argument list`・`Invalid or unexpected token`・`Invalid left-hand side in assignment` など）は Phase 2 で広げる（このリポジトリで直す）
