# 進捗（ループが取る項目）

ループ（[loops/README.md](loops/README.md)）が上から順に、まだの項目を 1 つずつ取る。**項目の一覧を作る・変えるのは人とのセッション**（ループは、取った項目のチェックボックスしか変えない。スクリプトが確かめる）。
行の形：`- [ ] P2-NNN 題 — 済みの条件（試した回数: N）`。試した回数は、済まなかった回にスクリプトが上げ、3 回で人に返す。

## Phase 2（前半）：構文エラーを本物にそろえる（2026-12-06。人のセッションが作った）

評価器の骨組みは人のセッションで作る（ADR-102 の形）。それまでは、パーサー（`src/engine/parse.js`。ADR-101）の残りを埋める。
Phase 0 の 30 件（`scripts/spike/syntax-errors.mjs`）のうち、本物（Node 22 の V8）と行・文面がそろわない 13 件から作った。
どれも、`tests/engine-parse.test.js` に本物（`nodeCheck`）と行・英語の文面が同じことを確かめる例を足し、日本語の説明を付けて済みとする。
本物が誤りにしない形（今通っている書き方）を誤りにしないことも、同じテストで確かめる。

- [x] P2-001 呼び出しの閉じかっこ忘れ（`console.log("a";`）を、本物と同じ `missing ) after argument list` にする — 引数の並びの途中で終わる形・別の字が来る形の例が、本物と同じ行・文面（試した回数: 0）
- [x] P2-002 書けない文字（`#`・全角のかっこ `（`・全角の記号）を、本物と同じ `Invalid or unexpected token` にする（全角の空白は本物も通す）— 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-003 代入できない左辺（`1 = x;`・`f() = 1;`・`a + b = c;`・`x++ = 1`）を、本物と同じ `Invalid left-hand side in assignment` にする（`++f()` は本物も構文エラーにしない。ADR-101）— 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-004 閉じていないテンプレート文字列（`` `a ``）の行を本物と同じにする（本物はファイルの終わりの行）— 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-005 値のない const（`const x;`・`for (const x; ;)`）を、本物と同じ `Missing initializer in const declaration` にする（`for (const x of a)` は通す）— 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-006 同じ名前の宣言（`let x` を 2 回・`let` と `var`・`const` と `function`・関数の引数と `let`・for の `,` の書き間違い `for (let i = 0, i < 3, i++)`）を、本物と同じ `Identifier 'x' has already been declared` にする（`var` を 2 回・別のブロックは通す）— 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-007 ループ・switch の外の `break`・`continue`、ないラベル、関数の外の `return` を、本物と同じ文面（`Illegal break statement`・`Illegal continue statement: no surrounding iteration statement`・`Undefined label 'a'`・`Illegal return statement`）にする — 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-008 async の外の `await`（`await f();`）・ジェネレーターの外の `yield`（strict でなければ名前。`yield 1` は `Unexpected number`）を本物と同じにする（strict のときの `yield` も）— 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-009 アロー関数の `{` 忘れ（`const f = (x) =>\n  let y = x;`）など、文が来る所に宣言を書いた形の文面を本物（`Unexpected identifier 'y'`）と同じにする — 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-011 引数の並びの残り（P2-001 でループが見つけた）：`f(1,,2)` で変換が TypeError で落ちる（本物は `Unexpected token ','`）・`f(1 =>` は本物が `Malformed arrow function parameter list`・関数の外の `super(1;` は本物が `'super' keyword unexpected here` — 例が本物と同じ行・文面。変換が落ちない（試した回数: 0）
- [x] P2-012 テンプレート文字列の中の誤り：誤ったエスケープ（`` `\u{` `` で変換が RangeError で落ちる。`` `\x` `` は本物が `Invalid hexadecimal escape sequence`・`` `\u{` `` は `Invalid Unicode escape sequence`。今は通すか落ちる）と、閉じていない `${`（`` x = `a${b ``・`` `${ a b }` `` は本物が `Missing } in template expression`）— 例が本物と同じ行・文面。変換が落ちない（P2-002〜004 でループが見つけた）（試した回数: 0）
- [x] P2-013 名前の中の `\u` エスケープ（`a\u0062 = 1;`・`var \u0061 = 1;`。本物は通し、`ab`・`a` という名前になる）— 本物が通す例を通し、名前が acorn と同じ。誤ったエスケープは本物と同じ行・文面（試した回数: 0）
- [x] P2-014 for の左辺（`for (1 of a)` は本物が `Invalid left-hand side in for-loop`。`for (f() in a)` は本物が通す。今はどちらも `Unexpected token`）— 例が本物と同じ行・文面（P2-003 の続き）（試した回数: 0）
- [x] P2-015 閉じていない `/*`（本物は `/*` の行で `Invalid or unexpected token`）と、行の区切り（`\r` 単独・`\u2028`・`\u2029` を本物は行に数える。今は `\n` だけ）— 例が本物と同じ行・文面（試した回数: 0）
- [ ] P2-016 `#` で始まる名前（`a #b` は本物が `Unexpected identifier '#b'`）と、デコレーター（`@dec class A {}` は本物（Node 22）が `Invalid or unexpected token`。今は誤りにしない）— 例が本物と同じ行・文面（試した回数: 0）
- [ ] P2-010 Phase 0 の 30 件（`scripts/spike/syntax-errors.mjs`）をテスト（`tests/engine-parse.test.js`）に移し、30 件すべてで本物と誤りの有無・行・文面が同じことを確かめる（P2-001〜009・011〜016 の後に取る）— 30 件が同じ。スパイクのスクリプトは、テストを指すだけにする（試した回数: 0）
