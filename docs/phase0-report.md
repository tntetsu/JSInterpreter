# Phase 0（スパイク）報告書（2026-12-06）

台帳 XR-029。段階は [development-plan.md](development-plan.md) の 4 節。決めたことは ADR-101〜103（[docs/adr/](adr/)）。

## 1. 結論

- **パーサーは `@lezer/javascript` で作れる**。ただし Lezer の JS の文法には、授業でよく使う形が読めない所（配列の要素の交換）と、式の結び方が本物と違う所が 5 つある。分割代入の左辺の読み直しと、演算子の式の組み直しで回避し、**194 本・構文の例・乱数の式 15,000 個で、acorn（ESTree の基準の実装）と同じ AST になった**（ADR-101。`src/engine/parse.js`）
- **評価器は、ジェネレーター＋トランポリンで、値をホストの JS の値にする形が有望**。試作が扱える 168 本のうち 164 本で、出力と例外が本物と同じ（残り 4 本は試作の手抜き）。ジェネレーターは 1 つごとに `Trampoline` を持たせる形で、本物と同じに動いた（ADR-102。採用。2026-12-06 に田中さんが了承）
- **本物の側の道具は Node だけで作れる**：スクリプトとして動かす（`vm.Script`）・構文だけ調べる（同）・`node:inspector` で 1 行ずつ止めて変数を読む（ADR-103）

## 2. 作ったもの

| ファイル | 中身 |
|---|---|
| `src/engine/parse.js`・`src/engine/errors.js` | Lezer の木 → ESTree（acorn と同じ形）。回避 7 つ（ADR-101 の表）と、構文エラーの日本語・英語の対 |
| `tests/engine-parse.test.js`・`tests/adr-examples.test.js` | acorn と同じ AST か（構文の例・回避ごとの例・乱数の式 2,000 個）、構文エラーが本物と同じ行・文面か |
| `tests/tools/` | acorn との比べ方（`ast-diff.js`）・乱数の式（`random-expr.js`）・本物の構文の調べ方（`node-check.js`） |
| `scripts/spike/` | 試作（捨てる前提）：試作の評価器（`mini-eval.mjs`）・比べる（`compare-mini-eval.mjs`・`corpus-ast.mjs`・`precedence.mjs`・`syntax-errors.mjs`）・`node:inspector` の確かめ（`inspector-probe.cjs`）・Lezer の木を見る（`lezer-tree.mjs`）。194 本を集める所と本物で動かす所は、Phase 1 で `tests/tools/corpus.js`・`tests/tools/node-oracle.js` に移した |

依存を 3 つ足した：`@lezer/javascript`・`@lezer/common`（実行に使う）、`acorn`（開発用。AST の正解）。

## 3. `@lezer/javascript`（1.5.7）の評価

### 3.1 読めない形・読み違い

| # | 何が起きるか | 例 | 回避（ADR-101） |
|---|---|---|---|
| 1 | 分割代入の左辺の配列・オブジェクトの中に、名前しか書けない | `[a[i], a[j]] = [a[j], a[i]]`（194 本のうち 12 本）・`({a: this.x} = o)` | 左辺の中身を空白にして読み、左辺は式として別に読んでパターンに直す |
| 2 | 前置の演算子を後置の `++` より強く結ぶ | `-x++` を `(-x)++` | 演算子の式を平らにして組み直す |
| 3 | 本物が構文エラーにする所を誤りにしない | `-x ** 2`・`a ?? b \|\| c`・閉じていない文字列 | 組み直すときに見つける |
| 4 | `yield` を前置の演算子と同じ強さで結ぶ／引数のない `yield` を名前と読む | `yield a + b` を `(yield a) + b` | 組み直す／ジェネレーターの中の名前 `yield` を `YieldExpression` に |
| 5 | 引数のかっこのない `new` を弱く結ぶ | `new A + 1` を `new (A + 1)` | 組み直す |
| 6 | 被演算子に、かっこのない代入・アロー関数を認める | `a + b = 1` を `a + (b = 1)` | 構文エラーにする |
| 7 | `**` を左から結ぶ | `a ** b ** c` を `(a ** b) ** c` | 組み直す |

2・4・5・7 は、1 つずつ木を組み替える方法では互いに絡んだ（`1 / new A * 2`）。GoVisualizer の ADR-001 と同じく、演算子の式を平らにして優先順位の表で組み直す方法にしたら、乱数の式で違いがなくなった。

### 3.2 acorn との比較

| 対象 | 結果 |
|---|---|
| 194 本 | 194 本とも同じ AST（直す前は、12 本が読めない） |
| 構文の例 45 個（クラス・オブジェクト・`?.`・テンプレート・パターン・ジェネレーター・async・ASI など） | 43 個が同じ。違う 2 個は early errors（`new A?.b`・関数の外の `new.target`） |
| 乱数の式（3 つの種で 5,000 個ずつ） | 15,000 個とも同じ（構文エラーになるかも含めて。両方とも構文エラーが約 7%） |

### 3.3 構文エラー（初学者のよくある誤り 30 件、本物の Node と比べる）

誤りの有無が同じ 23 件・行も同じ 21 件・文面も同じ 16 件（`node scripts/spike/syntax-errors.mjs`）。違うもの：

| 種類 | 例 | 本物 | 新しいエンジン | どうするか |
|---|---|---|---|---|
| early errors（読む段階で本物が調べる） | `const x;`・同じ名前の `let`・ループの外の `break`・関数の外の `return`・`async` の外の `await`・ジェネレーターの外の `yield` | 構文エラー | 通す | Phase 2：名前の表を作る所で調べる |
| 文面が V8 と違う | `console.log("a";` | `missing ) after argument list` | `Unexpected token ';'` | Phase 2：よくある形から本物の文面にそろえる |
| 同 | `let x = 1 # 2;`・全角のかっこ | `Invalid or unexpected token` | `Unexpected token '#'`・`Unexpected string` | 同 |
| 同 | `1 = x;` | `Invalid left-hand side in assignment` | `Unexpected token '='` | 同 |
| 行が違う | テンプレートが閉じていない | 2 行（ソースの終わり） | 1 行 | 同 |
| 本物が通す | `let = 5;`（スクリプトでは `let` を名前に使える） | 誤りなし | 構文エラー | 違いの一覧 D-011。田中さんが本物に合わせると選び、ADR-101 の回避 8 で本物と同じにした（2026-12-06） |

## 4. 評価器の試作（ADR-102）

`scripts/spike/mini-eval.mjs`（約 250 行）。共通コアの `drive`・`Trampoline`・`Recorder`・`Scope` を使い、値はホストの JS の値。

| 確かめたこと | 結果 |
|---|---|
| 194 本（DOM・無限ループを除く 192 本）の出力と例外 | 試作が扱える 168 本のうち 164 本が本物と同じ（試作が扱わない分割代入・クラスなどを含む 24 本は数えるだけ）。違う 4 本は `process.stdout.write` がない（2 本）・`console.warn` がない（1 本）・複数行の出力の比べ方（1 本） |
| 試作用に足した 5 本（ジェネレーター・深い再帰・組み込みからの呼び戻し・実行時の例外 2 本） | 5 本とも本物と同じ |
| 組み込みから利用者の関数を呼ぶ（`sort`・`map`・`filter`・`reduce`・`Array.from`） | 本物と同じ（ホストの関数としても呼べる物にした） |
| ジェネレーター（`next(v)`・`for…of`・`Array.from` から） | 本物と同じ（1 つごとに `Trampoline`、`yield` で `PAUSE`） |
| 深い再帰 `sum(5000)` | JS のスタックはあふれない（本物は約 1 万段で `Maximum call stack size exceeded`） |
| 終わらない再帰（記録あり） | 深さの上限がないと、記録が大きくなりすぎて止まらない。試作は 1,000 段で `RangeError` にした（GoVisualizer は暫定 500 段） |
| 例外の文面 | Node ではホストの文面が V8 と同じになる。ブラウザが Firefox・Safari だと違うので、自前で作る（ADR-102 の決定 4） |

## 5. 本物との比べ方（ADR-103）

- `node main.js` は CommonJS として動かす（関数の外の `return` を通す・`this` が `{}`）。ブラウザの `<script>` と同じにするため、`vm.Script` でスクリプトとして動かす
- `node:inspector` は、同じプロセスの中からでも、止まっている間に同期で変数を読み、次の 1 歩を指示できる（`scripts/spike/inspector-probe.cjs`。まだ初期化していない `let` も分かる）
- 授業の演習に `process.stdout.write` を使うものが 2 本ある

## 6. 決めたこと（ADR）

| ADR | 内容 | 状態 |
|---|---|---|
| [ADR-101](adr/ADR-101-parser-lezer-estree.md) | パーサー：Lezer で読み、演算子の式は組み直して、acorn と同じ ESTree に | 採用 |
| [ADR-102](adr/ADR-102-evaluator-and-values.md) | 評価器の形と値：ジェネレーター＋トランポリン、値はホストの JS の値、例外の文面と `console.log` の書き方は自前 | 採用 |
| [ADR-103](adr/ADR-103-comparison-with-real-node.md) | 本物との比べ方：スクリプトとして動かす・`node:inspector` | 採用 |

## 7. テスト

`npm test`（node:test の側）：`tests/engine-parse.test.js`（9 本）・`tests/adr-examples.test.js`（3 本）を足した。カバレッジは `src/engine/` の行の 100%。

## 8. 残った課題

- early errors と、構文エラーの文面を本物にそろえる残り（Phase 2。このリポジトリで直す）
- 深さの上限の値と、終わらない再帰の止め方（Phase 2。GoVisualizer の暫定 500 段と合わせるかは台帳 XR-029 で決める）
- `process.stdout.write` など Node の API を使う演習の扱い（Phase 1 の違いの一覧）

## 9. 計画への反映

- Phase 1（比べる道具）は、本物で動かす所と 194 本を集める所を `tests/tools/` に移すところから始める。変数の状態の比べ方（止まり方の合わせ方）は Phase 1 で ADR-103 に追記する（[phase1-report.md](phase1-report.md)）

## 10. 再現方法

```bash
node scripts/spike/corpus-ast.mjs            # 194 本の AST を acorn と比べる（兄弟のリポジトリが手元にあるとき）
node scripts/spike/precedence.mjs 5000 1     # 乱数の式を acorn と比べる
node scripts/spike/syntax-errors.mjs         # 構文エラーを本物と比べる
node scripts/spike/compare-mini-eval.mjs     # 試作の評価器を本物と比べる（3〜4 分）
node scripts/spike/inspector-probe.cjs       # node:inspector で変数の状態を読む
```
