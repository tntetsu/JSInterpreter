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
- [x] P2-016 `#` で始まる名前（`a #b` は本物が `Unexpected identifier '#b'`）と、デコレーター（`@dec class A {}` は本物（Node 22）が `Invalid or unexpected token`。今は誤りにしない）— 例が本物と同じ行・文面（試した回数: 0）
- [x] P2-017 値のない分割の宣言（`const {a};`・`let [a];`。`var [a];` も）を、本物と同じ `Missing initializer in destructuring declaration` にする（`for (const [a] of b)` は通す）— 例が本物と同じ行・文面（P2-005 でループが見つけた）（試した回数: 0）
- [x] P2-018 引数の名前の重なり（`(a, a) => 1`・`function f(a = 1, a) {}`・`"use strict"; function f(a, a) {}`。分割・残りの引数・メソッドも）を、本物と同じ `Duplicate parameter name not allowed in this context` にする（strict でない単純な引数の関数 `function f(a, a) {}` は本物も通す）— 例が本物と同じ行・文面（P2-006 でループが見つけた）（試した回数: 0）
- [x] P2-019 同じラベルの入れ子（`a: a: ;`・`a: { a: ; }`）を、本物と同じ `Label 'a' has already been declared` にする（並べた同じラベル `a: ; a: ;` は通す）— 例が本物と同じ行・文面（P2-007 でループが見つけた）（試した回数: 0）
- [x] P2-020 文字列の誤ったエスケープ（`"a\x"` は本物が `Invalid hexadecimal escape sequence`。`\u` も）と、テンプレートの `${ }` の中の誤り（`` `${\x}` `` は本物が `Invalid or unexpected token`・`` `${{` `` は `Unexpected template string`）— 例が本物と同じ行・文面（P2-012 でループが見つけた）（試した回数: 0）
- [x] P2-021 閉じていない正規表現（`x = /a\n/;` は本物が `/a` の行の `Invalid regular expression: missing /`。今は次の行の `Unexpected token`）— 例が本物と同じ行・文面（P2-015 でループが見つけた）（試した回数: 0）
- [x] P2-022 名前と読む `await`・`yield`（async・ジェネレーターの外。strict でない）の後に `(`・`[`・`-` などが続く形（`x = await (1);`・`x = yield -1;`）の AST を、本物と同じ呼び出し・メンバー・二項演算にする（今は AwaitExpression・YieldExpression。構文の誤りの有無は本物と同じ）— AST が acorn（`ecmaVersion: 'latest'`・スクリプト）と同じ（P2-008 でループが見つけた）（試した回数: 0）
- [x] P2-023 for・アロー関数の左辺の残り（`for ([1] of b)`・`f((1) => 1)` は本物が `Invalid destructuring assignment target`、`for (async of a)` は `The left-hand side of a for-of loop may not be 'async'.`、`for (let.x of a)` は `… may not start with 'let'.`、`for ([...a, b] of c)` は `Rest element must be last element`）— 例が本物と同じ行・文面（P2-011・014 でループが見つけた）（試した回数: 0）
- [x] P2-024 名前まわりの残り：エスケープで書いた `let`（`l\u0065t x = 1;` は本物が `Unexpected identifier 'x'`）・クラスの外の private（`o.#a;` は `Private field '#a' must be declared in an enclosing class`）・async の中の `var \u0061wait`（`Unexpected reserved word`）・`with (a) function f() {}`（本物は `In non-strict mode code, functions can only be declared at top level, inside a block, or as the body of an if statement.`。今は with を扱わない文面が先に出る）— 例が本物と同じ行・文面（P2-009・013 でループが見つけた）（試した回数: 0）
- [x] P2-010 Phase 0 の 30 件（`scripts/spike/syntax-errors.mjs`）をテスト（`tests/engine-parse.test.js`）に移し、30 件すべてで本物と誤りの有無・行・文面が同じことを確かめる（P2-001〜009・011〜024 の後に取る）— 30 件が同じ。スパイクのスクリプトは、テストを指すだけにする（試した回数: 0）

## Phase 2（後半）：評価器を本物にそろえる（2026-12-06。人のセッションが作った）

評価器の骨組み（ADR-102 の決定 8）は人のセッションで作った。207 本のうち 201 本が本物と同じ。残りと、骨組みが手を付けていない所を埋める。
どの項目も、本物と比べる例を先に書く（動くプログラムは `tests/engine-eval.test.js` の `same(…)` か `tests/cases/*.js`）。済んだら `npm run compare` の「まだ一覧にない違い」が 0 で、`tests/compare.test.js` の `EXPECTED_NEXT` を今の状態にする。
今の JS 版（`src/interpreter/` など）と共通コアは変えない。

- [x] P2-101 クラス：宣言と式・`constructor`・メソッド・`extends` と `super`（`super(...)`・`super.m()`）・`static`・getter／setter・フィールド・`#private`・`new.target`・クラスの中は strict。`constructor` を書かない子クラスは親を同じ引数で呼ぶ（D-009）。`inspect` は `[class A extends B]`・インスタンスは `A { … }`（`functionInfo` に kind 'class'）。クラスを `new` なしで呼ぶと `Class constructor A cannot be invoked without 'new'` — `tests/cases/10_class.js` と 194 本のクラスの 3 本が本物と同じ（出力・例外・変数の状態の変化）（試した回数: 0）
- [x] P2-102 strict でないモードの残り（D-012・ADR-102 の決定 7）：`arguments` と引数の結び付き（strict でない、単純な引数の関数だけ）・同じ名前の引数・ブロックの中の関数の宣言（Annex B）の細部・`this` を書いたグローバルの関数。両方のモードの例を足す — 例が本物と同じ（試した回数: 0）
- [x] P2-103 console の残り：`console.table`・`console.dir`・`console.group`／`groupEnd`（字下げ）・`console.assert`・`console.count`・`%o`（showHidden の書き方）・`arguments` の書き方（`[Arguments] [ 1 ]`）・関数に付けたプロパティ — 例が本物と同じ（`inspect` は本物の `util.inspect` とも比べる）（試した回数: 0）
- [x] P2-104 ホストの例外の文面をホストに頼らない（ADR-102 の決定 4）：評価器のホストの演算・組み込みが投げる例外（BigInt と数を混ぜる・Symbol を数や文字列にする・`JSON.parse` など）を見分けて、V8 と同じ英語の文面と日本語の説明の対に作り直す（Firefox・Safari で動いても同じ文面になる）。よく出るものから。日本語の説明（`errorInfo`）を付ける — 例の英語の文面が本物と同じで、日本語の説明がある（試した回数: 0）
- [x] P2-105 変数の写しの残り：`Map`・`Set`・`Date` を写す（今は参照のまま。後で中身を変えると、前のイベントの写しも変わる）。`snapshotClone`（`src/engine/debugger.js`）— 後で変えても前の写しが変わらないことをテストで確かめ、`tests/tools/repr.js` の書き方で本物と同じ（試した回数: 0）
- [x] P2-106 関数の文字列：`String(f)`・`f.toString()`・テンプレートの中の関数が、本物と同じく関数のソースになる（今はホストの評価器の関数のソース）。`Object.getOwnPropertyNames(f)` に余計な名前を出さない — 例が本物と同じ（試した回数: 0）
- [x] P2-107 残りの構文：タグ付きテンプレート（`String.raw` を含む）・`new.target`（関数）・`label: function`・カンマの中の名前の推論など、D-013 の残り（クラス・ジェネレーター・async を除く）— 例が本物と同じ（試した回数: 0）
- [x] P2-108 例外の文面の残り：入れ子の分割代入の V8 の文面（`const [{ c }, ...[{}]] = [{ c: 1 }, null]` は `Cannot read properties of null`、`const { a: [b] } = { a: null }` は `{(intermediate value)}` を使う文面）・呼び出しの文面（`callPrinter`。`(intermediate value)` の出し方）— 例が本物と同じ（試した回数: 0）

## Phase 2（後半の続き）：ループが見つけたパーサーの誤り（2026-12-06。人のセッションが作った）

- [x] P2-109 後置の `++`・`--` の後の呼び出し（`x++();`・`x--();`）を、本物と同じ `Unexpected token '('` の構文エラーにする（`(x++)();`・`++x();` は本物も構文エラーにしない。ADR-101）— 例（後置の後の `(`・`` ` ``・`.`・`[` も試す）が本物と同じ行・文面（`tests/engine-parse.test.js` の `nodeCheck`）（試した回数: 0）
- [x] P2-110 クラスの `static` の後で改行した要素（`class K { static\n m() {} }` は本物では静的なメソッド。今はプロトタイプのメソッド）を本物と同じにする。`static\n = 1`（`static` という名前のフィールド）・`static\n x = 1`・`static\n {}`・`static\n async m() {}`・`static\n *g() {}` も — AST が acorn と同じで、動かした結果が本物と同じ（試した回数: 0）

## Phase 3：ジェネレーター（2026-12-06。人のセッションが作った）

骨組み（[ADR-104](adr/ADR-104-generators-as-flows.md) の決定 1〜5）は人のセッションで作った：`src/engine/generators.js`（ジェネレーターの物・自前の %GeneratorPrototype%・1 つごとの Trampoline・`next`／`return`／`throw`・流れの切り替え・深さの入れ替え）と、`interpreter.js` の `startGenerator`・`generatorBody`・`YieldExpression`。`JSDebugger` の記録器は `FlowRecorder`（`trackWrites: false`）。
テストは `tests/engine-eval.test.js` の「ジェネレーター」の 3 つ。ジェネレーターを使わない 215 本のトレースは、変える前と同じ（人のセッションで確かめた）。
どの項目も、本物と比べる例を先に書く。流れ・深さの約束（決定 4・5）を壊さない（`tests/engine-eval.test.js` の「実行の流れとして記録する」）。今の JS 版と共通コアは変えない。

- [x] P3-001 `yield*`（ADR-104 の決定 2）：内側の繰り返し（ジェネレーター・配列・文字列・利用者の反復子）を 1 つずつ進めて値を外へ渡し、`next(v)`・`throw(e)`・`return(v)` を内側へ渡す（内側に `throw` がなければ `return()` を呼んでから TypeError）。内側の `return` の値が式の値。内側のジェネレーターは別の流れにして、外側の流れの上につなげる（田中さんの決定 2） — 例が本物と同じ出力・例外で（`tests/engine-eval.test.js` の `same`）、流れの欄で内側が外側につながる（試した回数: 0）
- [x] P3-002 決定 3 の約束の残り：`finally` の中の `yield`・`return()` のあとの `finally` での `yield`／`return`・`throw()` を `catch` で受けて続ける・`for…of` を `break`／`return`／例外で抜けたときの `return()`・終わった後の `throw()`、`incompatible receiver` の受け手が関数のとき（本物はソースで、長いと `...<omitted>...`）、`Reflect.construct(ジェネレーター関数)` の文面（今はホストの評価器のソース）、ジェネレーターのメソッド（計算したキー・`static`・getter と組み合わせた誤り） — 例が本物と同じ出力・例外（試した回数: 0）
- [x] P3-003 表示（ADR-104 の決定 7）：`console.log(g)` は `Object [Generator] {}`、ジェネレーター関数は `[GeneratorFunction: g]`（`inspect.js` の `fnInfo`）。ジェネレーター関数の [[Prototype]] を自前の %GeneratorFunction.prototype%（`generators.js` の `fnProto`）にする。`%o`・`console.dir`・`util.inspect` と同じ書き方 — `tests/engine-inspect.test.js` と `same` の例が本物と同じ（試した回数: 0）
- [x] P3-004 本物との比べ方（ADR-104 の決定 8）：ジェネレーターを使う例を `tests/cases/22_generators.js` に足し、`npm run compare` で変数の状態の変化（`node:inspector`）まで本物と比べる。本物がジェネレーターの中で止まる所・深さに合わせて、比べる道具（`tests/tools/state-changes.js`・`node-oracle.js`）を直す（PyVisualizer の ADR-018 の「影響と限界」と同じ問題が出るはず）。今の JS 版との違いは `tests/compare.test.js` の `EXPECTED` に番号で書く（番号がなければ人に返す） — `npm run compare` の「まだ一覧にない違い」が 0（試した回数: 0）
- [x] P3-005 「人」の単位の停止点（ADR-104 の決定 6。PyVisualizer の ADR-018 の 4）：流れのあるトレースでは、流れごとに取り出したイベントの列でも停止点を計算して足し、`yield` で止まる直前にも止める（`JSDebugger._getHumanIndices` を上書き） — `humanStep` がジェネレーターの中の文と `yield` で止まるテスト（試した回数: 0）

## Phase 4：async／await と Promise（2026-12-06。人のセッションが作った）

骨組み（[ADR-105](adr/ADR-105-async-await-and-jobs.md) の決定 1・2・4〜7）は人のセッションで作った：`src/engine/async.js`（自前の Promise と %Promise.prototype%（`then`・`catch`・`Promise.resolve`・`reject`）・`PromiseResolveThenableJob`・`PromiseReactionJob`・
拒否の一覧・async 関数の 1 呼び出し 1 Trampoline と合図 `AwaitSignal`・流れ「async: f()」）と、`interpreter.js` の `runJobs`（マイクロタスクを空になるまで・捕まえなかった拒否で止める）・`asyncBody`・`AwaitExpression`・`queueMicrotask`。
テストは `tests/engine-eval.test.js` の「async」の 3 つ。async を使わない 217 本のトレースと出力は、変える前と同じ（人のセッションで確かめた）。
どの項目も、本物と比べる例を先に書く。流れ・深さの約束（決定 5・6）を壊さない（`tests/engine-eval.test.js` の「async 関数を実行の流れとして記録する」）。今の JS 版と共通コアは変えない。

- [x] P4-001 タイマーと仮の時計（ADR-105 の決定 2・3）：`setTimeout`・`setInterval`・`clearTimeout`・`clearInterval`（引数を渡す形・戻り値の物・Node の文面）。起きる時刻（0 ms は 1 ms）、同じなら作った順。タイマーを 1 つ動かすたびにマイクロタスクを空にし、捕まえなかった拒否もそこで見る（その後のタイマーは動かさない）。`Date.now()` は始めの時刻＋仮の時計。止めない `setInterval` はステップ数の上限（D-006） — 例が本物と同じ出力・例外（`same`。順が計算の速さで変わる例は入れない）（試した回数: 0）
- [x] P4-002 Promise の残り（ADR-105 の決定 1）：`finally`（値を通す・例外で置き換える・then の回数が本物と同じ）、`Promise.all`・`allSettled`・`race`・`any`（`AggregateError` の文面）・`withResolvers`、反復できない物を渡したときの文面、`class P extends Promise`（species は扱わないが、作る物のプロトタイプは P） — 例が本物と同じ出力・例外（順を含む）（試した回数: 0）
- [x] P4-003 表示（ADR-105 の決定 8）：`console.log(p)` は `Promise { 1 }`・`Promise { <pending> }`・`Promise { <rejected> 2 }`、async 関数は `[AsyncFunction: f]`（`inspect.js`。`%o`・`console.dir` も）。変数の写し（`debugger.js` の `snapshotClone`）は状態と値を持つ印にする（then を呼ばない） — `tests/engine-inspect.test.js` と `same` の例が本物と同じ（試した回数: 0）
- [x] P4-004 例外の行と文面の残り（ADR-105 の決定 7）：捕まえなかった拒否の行（`Promise.reject(new Error())` は作った行、async 関数の中の `throw` は投げた行、`await` で受けて投げ直した例外）、`Error` でない値の拒否、`then` の関数の中の例外、マイクロタスクの中の例外の行 — 例が本物と同じ例外（名前・英語の文面・行）（試した回数: 0）
- [x] P4-005 本物との比べ方（ADR-105 の決定 10）：async を使う例を `tests/cases/26_async.js` に足し（`await`・`then` の鎖・`try … catch`・タイマー）、`npm run compare` で変数の状態の変化まで本物と比べる。ジョブから動いた関数・await の続きのフレームに合わせて比べる道具（`tests/tools/state-changes.js`・`node-oracle.js`）を直す。今の JS 版との違いは D-010 — `npm run compare` の「まだ一覧にない違い」が 0（試した回数: 0）
- [x] P4-006 「人」の単位の停止点（ADR-105 の決定 9）：`await` で止まる直前にも止める（P3-005 の `JSDebugger._getHumanIndices` の流れごとの計算を、`waiting` の流れにも使う） — `humanStep` が async 関数の中の文と `await` で止まるテスト（試した回数: 0）
- [x] P4-007 async ジェネレーターと `for await`（田中さんの決定 2）：`async function*`・`yield`／`await` の両方・`next()` が Promise を返す・`for await (… of …)`（同期の反復子も）・`Symbol.asyncIterator`・流れ（`kind: 'async-generator'`）。表示は `Object [AsyncGenerator] {}`・`[AsyncGeneratorFunction: g]` — 例が本物と同じ出力・例外（順を含む）、流れの欄（試した回数: 0）

## Phase 5 の後の残り（2026-12-07。人のセッションが作った）

[phase5-report.md](phase5-report.md) の 4 節（Phase 3・4 の報告書の残りを含む）から、このリポジトリの中で済み、本物と比べて確かめられるものを項目にした。
どの項目も、本物と比べる例を先に書く。今の JS 版・共通コア・画面（`../JSVisualizer-multilang`）は変えない。画面の出し口（`src/engine/values.js` の `describeValue`・`flowOf`）の答えの形は変えない（ADR-106 の決定 1・2）。
項目にしなかったもの：記録の写しを深さに比例しない形にする（共通コア）、PyVisualizer の同じ抜けを見る（ほかのリポジトリ。12-07 に見て、あったので台帳 XR-040）、保存したトレース（`fromTrace`）の値の見分け（画面が使うようになったら決める）、
`with`・`eval`・`Function`・`import()`（D-013。作るかを田中さんと決める）、組み込みの引数の確かめの文面（ブラウザごとに違い、Node では確かめられない）。

- [x] P5-001 async ジェネレーターの中の `yield*`（D-013。今は UnsupportedError）：内側の async 反復子（async ジェネレーター・`Symbol.asyncIterator` を持つ物・同期の反復子の包み）を 1 つずつ待って進め、`next(v)`・`throw(e)`・`return(v)` を内側へ渡す（内側に `throw` がなければ `return()` を待ってから TypeError）。内側の async ジェネレーターは別の流れにして外側の流れの上につなげる（P3-001 と同じ）。止まった外側の流れの行は `yield*` の行（ADR-106 の決定 11）。D-013 から「async ジェネレーターの中の `yield*`」を外す — 例が本物と同じ出力・例外（順を含む。`tests/engine-eval.test.js` の `same`）、流れの欄で内側が外側につながる（試した回数: 0）
- [x] P5-002 async ジェネレーターの `next()`・`return()`・`throw()` が返した Promise を、その async ジェネレーターの流れと結ぶ（ADR-106 の決定 9 の async 関数と同じ形：`describeValue` の Promise の `flow` が async ジェネレーターの流れの番号、記録しないときは `null`）。ADR-106 の「結果（5-3）」の「まだ」を直したと書く — `tests/engine-values.test.js` に、決まっていない・決まった Promise と、記録しないときの例（試した回数: 0）
- [x] P5-003 「人」の単位の停止点の残り（P4-006）：ジョブから呼んだ `then` の式本体のアロー関数（`p.then(v => console.log(v))`）の中でも止まる（同期の `forEach` の中と同じ）。`g(await x)` のように呼び出しの途中で await したとき、再開した後の深さを数え直し、g の本体で正しく止まる — `humanStep` のテスト（`tests/engine-eval.test.js` の P4-006 の隣）（試した回数: 0）
- [x] P5-004 比べる道具の本物の側（`tests/tools/node-oracle.js`・`state-changes.js`）が、ジョブで再開した async ジェネレーターの中で止まらない所を直し、P4-007 で例から外した形を `tests/cases/27_async_generators.js` に戻す。直せない所は理由を ADR-105 に書いて人に返す — `npm run compare` の「まだ一覧にない違い」が 0（試した回数: 0）
- [x] P5-005 ジェネレーターの中の名前の `yield`（`function* g() { const yield = 1; }`・引数・分割代入・ラベル `yield:`・ジェネレーターの中の関数の引数の既定値など）と、strict のときの名前の `yield` を、本物と同じ構文エラーにする（ジェネレーターの外・strict でないときの名前の `yield` は通す） — 例が本物と同じ行・文面（`tests/engine-parse.test.js` の `nodeCheck`）（試した回数: 0）
- [x] P5-006 クラスの `*constructor`・`async constructor`・`get constructor` などの構文エラーの行を本物と同じにする（今は Lezer の誤りより後の行になることがある。Phase 3 の報告書） — 例が本物と同じ行・文面（`nodeCheck`）（試した回数: 0）
- [x] P5-007 関数を投げた・拒否した値の文字列（`throw function f() {}`・`Promise.reject(() => 1)` の捕まえなかった例外。本物は関数のソース）と、`delete e.stack` した例外の行（本物は行なし）を本物と同じにする（同期・ジョブの両方） — 例が本物と同じ例外（名前・英語の文面・行）（試した回数: 0）
- [x] P5-008 関数の文字列の残り（P2-106）：ホストの組み込みの中での文字列化（`[f].join()`・`String([f])`・`console.log('%s', f)`・`` `${[f]}` ``）も表のソース（`host-errors.js` の `setSource`）にする — 例が本物と同じ出力（`same`）（試した回数: 0）
- [x] P5-009 表示の残り（P2-103・P2-101）：strict でない関数を `%o`・`console.dir(f, { showHidden: true })` で書いたときの `[arguments]: null, [caller]: null`、`class A extends null` の物・クラスの `inspect` — `tests/engine-inspect.test.js` と `same` の例が本物と同じ（試した回数: 0）

## ループの「気づいた残り」から（2026-12-08。人のセッションが作った）

ループの回 0050・0051・0054 の報告の「気づいた残り」から、田中さんが選んだもの（12-08）。ほかの決まりは上の「Phase 5 の後の残り」と同じ（本物と比べる例を先に書く。今の JS 版・共通コア・画面は変えない）。
選ばなかったもの：本体が呼び出しだけの同期の `forEach` の中で止まらない（0049。共通コアの計算）、関数の `toString` の中の `console.log` が 1 回多く出る（0053。共通コアの `ExecutionError` と比べる道具）、
直すものでないもの（0049 の `g(yield 1)` の例・0050 の V8 のループの本体の `const`）。

- [x] P5-010 ふつうの async 関数を同期で呼び、await の後にジョブで再開した続き（`async function g() { let a = 1; await null; a = 2; } g();`）を、本物と同じく同じフレームのままにする（今はエンジンだけが新しいフレームにし、`1:a=1` を二度出す。ループの記録 0050） — `npm run compare` の状態の変化が本物と同じ例（`tests/cases/` か `same`）・フレームの欄のテスト（試した回数: 0）
- [x] P5-011 ジェネレーターの中のクラスの `extends yield` を本物と同じ構文エラー（strict の文面）にする（ループの記録 0051） — 例が本物と同じ行・文面（`tests/engine-parse.test.js` の `nodeCheck`）（試した回数: 0）
- [x] P5-012 ジェネレーターの中のクラスの計算したフィールド名 `[yield 1] = 1` を、本物と同じく通す（今は新しいエンジンが誤りにする。ループの記録 0051）。動かしたときの値も本物と同じにする — 例が本物と同じ（`nodeCheck` と `same`）（試した回数: 0）
- [x] P5-013 自分の `toString` を持つ物を `console.log('%s', o)` で出したとき、本物と同じ文字列にする（本物は `T`、今は `{ toString: [Function: toString] }`。ループの記録 0054） — 例が本物と同じ出力（`same`）（試した回数: 0）
- [x] P5-014 関数の文字列の残り（P5-008 の続き）：`[f].toLocaleString()`・`'a'.concat(f)` など、ほかのホストの組み込みの中で関数を文字列にする所も、表のソース（`host-errors.js` の `setSource`）にする（今は評価器の中のソースが出る。ループの記録 0054） — 例が本物と同じ出力（`same`）（試した回数: 0）
- [x] P5-015 計算したプロパティ名の中の関数・クラス（ループの記録 0060 の残り）：`o[f] = 1`・`o[f]` を読む・`{ [g]: 1 }`・クラスの `[f]() {}`・`[f] = 1`、配列に入れた `r[[f]]`、`f in o`・`delete o[f]`・分割代入の `{ [f]: x } = o` で、名前（ToPropertyKey）を本物と同じく関数・クラスのソースにする（今は評価器の中のソース `function (...args) { return h(this, args, new.target); }` などになる。P5-008・014 の表のソース `host-errors.js` の `setSource` と同じ考え）。自分の toString・Symbol.toPrimitive を持つ物は今までどおりそれを呼ぶ — 例が本物と同じ出力（`same`。`Object.keys`・`JSON.stringify` で名前を出す）（試した回数: 0）
- [x] P5-016 共通コア `multilang-core-2026.12.08` の取り込み（件 A：式の本体が呼び出しの関数の呼び出しにも止まる。件 B：`ExecutionError` は利用者のコードを呼ばない）と、そのエンジンの側：Error でない値を投げた・拒否したときの文字列を、記録を閉じる前にエンジンが 1 回だけ作る（`debugger.js` の `thrownText`。利用者の toString・Symbol.toPrimitive は記録され、投げても `ExecutionError` のまま）。比べる道具（`next-js.js`）は、その文字列を使い `String(e)` を二度呼ばない（ループの記録 0053 の残り）。人のセッションで行った（ループは `src/core/` を変えられない） — `engine-eval.test.js` の P5-016（試した回数: 0）

## 機能の水準をそろえる（2026-12-15。台帳 XR-060。人のセッションが作った）

[ADR-107](adr/ADR-107-feature-parity.md) の A（直す）→ B（足す）の順。C（`WeakRef`・`eval`・`Buffer`・`process` の残りなど）は「まだ対応していません」のまま（田中さんの決定、12-15）。
どの項目も、本物と比べる例を先に書く。今の JS 版・共通コア・画面（`../JSVisualizer-multilang`）は変えない。画面の出し口（`describeValue`・`flowOf`）の答えの種類は増やさない（ADR-106）。
足したものは違いの一覧の D-013 から外し、README（`README.md`・`README.ja.md`）の「Unsupported syntax」「Runtime limitations」も直す。

- [x] P7-001 A1：`Array.fromAsync` を本物と同じに動かす（今は何も出さずに終わる。エンジンの Promise とジョブの列に乗せる。反復子・async 反復子・マップの関数・拒否） — 例が本物と同じ出力・例外（順を含む。`tests/engine-eval.test.js` の `same`）（試した回数: 0）
- [x] P7-002 A2：ReferenceError・TypeError・undefined になる、まだ用意していない名前を「まだ対応していません」（`UnsupportedError`）にする：ADR-107 の背景の表の ReferenceError の名前すべて（B で後から足すものも、今は一度ここに入れる）と、`process` の `stdout.write` 以外のプロパティ（`exit`・`argv`・`env`・`nextTick` など。D-003 は変えない）、`console.time`。`typeof Proxy` など、名前を読むだけの所の扱いも決めて ADR-107 に書く — `UnsupportedError` の文面のテスト（日本語・英語）（試した回数: 0）
- [x] P7-003 A3：README（`README.md`・`README.ja.md`）の「Unsupported syntax」「Runtime limitations」を新しいエンジンの範囲に合わせる（台帳 XR-057。master の写しのまま「`switch` は未実装」などと書いてある）。エンジンが出す「まだ対応していません」の一覧と食い違わないことをテスト（`tests/docs.test.js`）にする — README の例が本当に動く・本当に扱えないテスト（試した回数: 0）
- [x] P7-004 B1：`structuredClone`（`Map`・`Set`・`Date`・`RegExp`・循環・エラー・`transfer` の扱い、写せない物は本物と同じ `DataCloneError` の文面） — 例が本物と同じ出力・例外（`same`）（試した回数: 0）
- [x] P7-005 B2：`Intl`（`NumberFormat`・`DateTimeFormat`・`Collator`・`PluralRules`・`RelativeTimeFormat`・`ListFormat`・`Segmenter` など）。`format` の書き方・`Collator#compare` を `sort` に渡す形、`console.log(new Intl.NumberFormat())` の書き方 — 例が本物と同じ出力（ロケールと時間帯を書いた形。`same`）（試した回数: 0）
- [x] P7-006 B3：型付き配列（`Uint8Array` ほか全種類・`BigInt64Array`）・`ArrayBuffer`・`DataView`・`TextEncoder`/`TextDecoder`。コールバックを取るメソッドは評価器の関数を呼ぶ（配列と同じく記録する）。`console.log` の書き方、変数の写し（`snapshotClone`）、`describeValue` は今ある種類で — 例が本物と同じ出力・例外（`same`）、`tests/engine-values.test.js` に写しと見分けの例（試した回数: 0）
- [x] P7-007 B4：`URL`・`URLSearchParams`・`atob`/`btoa`・`crypto.randomUUID`/`getRandomValues`・`performance.now`（仮の時計）・`AbortController`/`AbortSignal`・`Iterator`（`Iterator.from` と利用者の反復子）・`setImmediate`/`clearImmediate`（タイマー・マイクロタスクとの順も本物と同じ） — 例が本物と同じ出力・例外（`same`。乱数は形だけ）（試した回数: 0）
- [x] P7-008 B5：`console.time`・`timeEnd`・`timeLog`（仮の時計。ラベルの既定値・ないラベルの警告の文面も本物と同じ） — 例が本物と同じ出力（数の所を除いて比べる。`same` か専用のテスト）（試した回数: 0）
- [x] P7-010 B7 (a)：標準入力の土台と `fs.readFileSync`。`new JSDebugger(src, { stdin })`・`runNext`／比べる道具が例と同じ名前の `tests/cases/*.stdin` を本物にも渡す（`node-oracle.js`・`next-js.js`・`compare.js`）。`require('fs')`・`require('node:fs')` の `readFileSync('/dev/stdin', 'utf8')`・`readFileSync(0, 'utf8')`、ほかの形・関数は「まだ対応していません」（ADR-107 の「標準入力」） — `.stdin` つきの例が `npm run compare` で本物と同じ（変数の状態の変化まで）（試した回数: 0）
- [x] P7-011 B7 (b)：`readline`（`node:readline` も）の `createInterface`・`on('line')`・`on('close')`・`for await`・`question`・`close` と `process.stdin`（`resume`・`setEncoding` を通す）。行は本物と同じ順に届ける（同期 → マイクロタスク → 0 ms のタイマー → 行ごと → close → 後のタイマー。ADR-107） — `.stdin` つきの例（paiza の雛形の形・`for await` の形・`question` の形）が `npm run compare` で本物と同じ（試した回数: 0）
- [x] P7-012 B8 前半：インタープリター単体の表の層 `src/lib/js-interpreter.js`（PyVisualizer の `docs/multilang-plan.md` 8 節の決めごと 2〜5・8：`run`（投げない）・`createDebugger`・`toJSON`・`repr`・`typeName`・`traceToJSON`・`VERSION`・`BUILD`。`error.type` は JS の例外の名前と `UnsupportedError`）と `tests/library.test.js`（export の一覧・結果の形・値の JSON の形・`unknown` が出ない） — `tests/library.test.js` が通る（試した回数: 0）
- [x] P7-013 B8 後半：`scripts/build-lib.mjs`（ES モジュール 1 つ・CLI `js-interpreter-cli.mjs`・`lib/example.html`）、`docs/library.md`・`docs/library.en.md`（Known Limitations は「まだ対応していません」の一覧から）、README の 1 節。Release・公開・`.github/` はしない（人のセッション） — 配布物を Node で import するテストと CLI のテストが通る（試した回数: 0）
- [ ] P7-009 B6：`Proxy`（と `Proxy.revocable`）。罠は利用者の関数として記録し、本物と同じ順・回数で呼ぶ。罠の約束（invariant）の誤りの文面、`console.log` の書き方（罠を呼ばない）、変数の写しで罠を呼ばない。共通コアの直しは取り込み済み（タグ `multilang-core-2026.12.15` の `markOpaque`・`isOpaque`）。作った Proxy を `markOpaque` で登録する。途中の作業はブランチ `wip/p7-009-proxy-2`（今の作業ブランチに載せ直し、登録を足したもの。`git diff HEAD...wip/p7-009-proxy-2` で読む。確認は流していない）。人のセッションで、すべての罠を数える Proxy で比べて分かったエンジンの側の残り：`isSignal`・`isFatal`（interpreter.js）・`setThrowLoc`（errors.js）・`thrownText` と `JSDebugger` の `instanceof`（debugger.js）が投げた Proxy の `getPrototypeOf` を呼ぶ（`isOpaque` で先に除く）、`isConstructor`・`new`・`extends` が `get`・`construct` を余計に呼ぶ、for…in が `has` を呼ぶ、`%s`（`hasBuiltInToString`）、`structuredClone`（本物は罠を呼ばずに `DataCloneError: #<Object> could not be cloned.`）、strict で `set` の罠が false を返したときの文面（`'set' on proxy: trap returned falsish for property 'x'`）、`%o` は本物では `Proxy [ もと, ハンドラー ]`。Proxy の Proxy を `console.log` したときに本物が罠を呼ぶのは Node の癖なので、合わせにくければ違いとして ADR-107 に書く。README と `docs/library.md`・`.en.md` の表からも Proxy を外す — 例が本物と同じ出力・例外（`same`）、写しで罠が呼ばれないテスト（試した回数: 0）
