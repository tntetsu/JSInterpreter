# 人に返したこと（inbox）

ループ（[README.md](README.md) の 4 節）が、人の判断が要ると止まったときに書く。人が見て片付けたら、その項目の見出しの「状態」を「済み」にする。
`scripts/loop.mjs` は、状態が「まだ」の項目があると起動しない。

項目の形：

```
## YYYY-MM-DD 項目 P2-NNN（状態: まだ）

- 理由：…
- 人に決めてほしいこと：…
```

<!-- ここから下に、新しいものを足す -->

## 2026-12-15 項目 P7-013（状態: 済み）

- 理由：`tests/harness.test.js` の「リポジトリの直下には、決まったものしか置かない（Cpp-HAR-006）」が、項目の指定どおりに作った `lib/`（`lib/example.html`）で落ちる（`npm test` と `coverage:check` がこの 1 件だけで落ちる）。
  直下に置いてよいものの一覧（`allowed`）に `lib` を足す必要があるが、`tests/harness.test.js` はループが変えないファイル。
  また `node scripts/build-lib.mjs`（既定の出力先 `dist/`。`.gitignore` に足した）を直下で流すと、`dist` でも同じテストが落ちる
- P7-013 の作業自体はできている（**作業ツリーに残した。コミットしていない**）：`scripts/build-lib.mjs`・`scripts/run.mjs`（CLI の元）・`lib/example.html`・`docs/library.md`・`docs/library.en.md`・
  `README.md`／`README.ja.md` の 1 節・`tests/library.test.js`（配布物と CLI のテストを足した）・`.gitignore`（`dist/`）・`docs/handoff.md`・`docs/handoff-history.md`・この inbox。
  `node --test tests/library.test.js tests/docs.test.js`（42 本）は通る。`npm test` は node:test 343 本のうちこの 1 本だけ落ちる。jest 324 本は通る。わざと壊す確認（mutation）は「前に通ってから変わった通りはない」。
  進捗（`docs/progress.md`）の P7-013 は `[ ]` のまま
- 人に決めてほしいこと：
  1. `tests/harness.test.js` の `allowed` に `lib`（と `dist`）を足してよいか（ほかの言語は `lib/example.html` を直下の `lib/` に置いている。PyVisualizer の multilang-plan.md 8 節の決めごと 6）。
     足さないなら、利用例の置き場所（`docs/` の下など）を決めてほしい
  2. 足したあと、差分を読んで確かめ、`npm test`・`coverage:check`・`mutation:check` を流してコミットしてよいか（P7-013 を `[x]` に、この項目を「済み」にして一緒に）
- 片付けた（12-15、人とのセッション）：`allowed` に `lib`・`dist` を足した（Python・Java・C/C++・Go と同じ）。差分を読み、確認を流してコミットした

## 2026-12-08 項目 P5-001（状態: 済み）

- 理由：コミットの hook（`commit-gate.py`）が、`tests/docs.test.js` の「台帳の一覧（README.md）が、項目のファイルと合っている」で止めた。
  台帳 `../agentic-coding-notes` の b736fd7（GoVisualizer のセッション。XR-032 を `status: done` にした）が `cross-repo/README.md` を作り直していない（一覧は XR-032 を「まだ」・「まだ 6 件」のまま）。
  台帳はこのリポジトリの外なので、ループでは直せない
- P5-001 の直し自体はできている（**作業ツリーに残した。コミットしていない**）：`src/engine/interpreter.js`・`async.js`・`async-generators.js`・`tests/engine-eval.test.js`・
  `docs/progress.md`（P5-001 を `[x]`）・`docs/differences.md`・`docs/handoff.md`・この inbox。
  `npm test`（node:test 257 本・jest 321 本）・`npm run compare`（まだ一覧にない違い 0）・`coverage:check`（行 99.9%。印 ok）・わざと壊す確認（mutation。24 通り。印 ok）は通った
- 人に決めてほしいこと：
  1. 台帳で `node cross-repo/index.mjs` を流して README を作り直し、コミットしてよいか（GoVisualizer のセッションに頼むか、ここで直すか）
  2. 直した後、この変更をコミットしてよいか（inbox のこの項目は「済み」にして一緒に）
- 片付けた（12-08、人とのセッション。田中さんが「両方とも進めて」）：1 は台帳で一覧を作り直してコミットした（6067685。台帳は push していない）。
  2 は人のセッションで差分（`asyncYieldDelegate`・テスト・文書）を読んで確かめ、この変更をコミットした

## 2026-12-07 項目 P4-005（状態: 済み）

- 理由：わざと壊す確認（mutation）が、ループの中では終わらない。前景の上限 600 秒で裏に回り、裏の上限 10 分（合わせて 20 分）で止められる。3 回流して 3 回とも印が付かなかった：
  - 1 回目（並べる数 12・`coverage:check` と同時）：76 通り通り、12 通りが `tests/engine-eval.test.js` の時間切れ（今回は変えていないテスト。重さのため）
  - 2 回目（8・単独）：90 通り通り、落ちたものなし。最後の 1 通りが終わる前に止められた
  - 3 回目（12・単独）：76 通り通り、1 回目と同じ時間切れ
- P4-005 の直し自体はできている（**作業ツリーに残した。コミットしていない**）：`tests/cases/26_async.js`・`tests/compare.test.js`・`tests/tools/state-changes.js`・
  `docs/progress.md`（P4-005 を `[x]`）・`docs/differences.md`・`docs/handoff.md`。`npm test`（node:test 217 本・jest 317 本）・`npm run compare`（まだ一覧にない違い 0）・
  `coverage:check`（行 99.9%。印は ok）は通った
- 人に決めてほしいこと：
  1. 人のセッションで `npm run mutation:check` を流し（20 分を超えてよい所で）、通ればこの変更をコミットしてよいか
  2. わざと壊す確認（mutation）がループの時間の上限に収まらない仕組みの直し（P4-001〜004 でも 600 秒を超えて裏に回っていた。`tests/engine-eval.test.js` が重い・並べる数の既定・裏の上限）
- 片付けた（12-07、人とのセッション）：2 は原因を調べて直した（HAR-003）：`compareTest` が毎回記録して動かし、深い再帰の 3 例で `tests/engine-eval.test.js` が 8 分かかっていた。記録しないで比べる（`runPlain`）ようにし、19 秒になった（田中さんの提案）。
  1 は、その後に全体の確認を流し直してすべて通った（node:test 217 本・jest 317 本・まだ一覧にない違い 0・行 99.9%・わざと壊す確認（mutation）91 通りが 4 並べで 6 分）ので、HAR-003 と分けてコミットし、P4-005 を済みにした

## 2026-12-06 項目 P2-001（状態: 済み）

- 理由：ループの間は `npm test` が必ず 1 本落ちる。`tests/harness.test.js` の「リポジトリの直下には、決まったものしか置かない（Cpp-HAR-006）」が、
  ループの起動スクリプトが作る `.loop/`（生のログ・実行中の印。`.gitignore` 済み）を許す一覧に入れていない。ループは `tests/harness.test.js` を変えられない（hook が止める）
- P2-001 の直し自体はできていた：`npm test` のうち、この 1 本のほかはすべて通った（node:test 90 本）。差分は `.loop/P2-001.patch`（版管理の外）に残し、作業ツリーは戻した
  - `src/engine/parse.js` に `unclosedArgumentEnd` を足す：引数の後に `,`・`)` でないものが来たら `missing ) after argument list`。行は本物と同じく、次の字ではなく引数の最後の字の行。
    Lezer が名前の中に誤りを入れる形（`f(a b)`・`f(a = b c)`）も扱う
  - `tests/engine-parse.test.js` に本物と比べる例（同じ文面になる 50 件余り・別の文面のままの 11 件）。日本語の説明と位置の確かめの `f(1` は、本物が `missing )` にするので `f(1,` に替えた
- 人に決めてほしいこと：
  1. `tests/harness.test.js` の許す一覧に `.loop` を足してよいか（足せば、`git apply .loop/P2-001.patch` の後、`coverage:check`・わざと壊す確認（mutation）を流してコミットできる。進捗の P2-001 の `[x]` も差分に入っている）
  2. 見つけたが P2-001 の範囲外として直していないもの（進捗に項目を足すか）：`f(1,,2)` で変換が TypeError で落ちる（Lezer が誤りにしない。本物は `Unexpected token ','`）。
     `f(1 =>` は本物が `Malformed arrow function parameter list`。関数の外の `super(1;` は本物が `'super' keyword unexpected here`
- 片付けた（12-06、人とのセッション）：1 は人のセッションの誤り（段階 L で写すときに、GoVisualizer の許す一覧の `.loop` を写さなかった）。`.loop` を足した（HAR-002）。
  ループの差分（`.loop/P2-001.patch`）を当て、確認を流してコミットし、P2-001 を済みにした。P2-001 の試した回数は上がっていない（0 のまま）。
  2 は、本物と比べる例を付けて進捗の P2-011 にした

## 2026-12-06 項目 P2-022（状態: 済み）

- 理由：済みの印：true・コミット：1・進捗のほかの行：変わらない・確認の印：coverage OK・mutation 古い
- 人に決めてほしいこと：コミットを見て、項目を済みにするか戻すかを決める
- 片付けた（12-06、人とのセッション）：コミット 550fee8 の中身で mutation:check を流し直し、68 通りすべて通った（印を書いた）。P2-022 は済みのまま。
  原因は 1 回分の指示の「落ちたものだけを流し直す」（coverage を直した後に mutation を流し直さなかった）。指示を直した（LOOP-001、台帳 XR-032）

## 2026-12-06 項目 P2-104（状態: 済み）

- 理由：作業ツリーにコミットしていない変更が残った（8 件）。時間の上限で打ち切った
- 人に決めてほしいこと：残った変更を見て、続けるか戻すかを決める
- 片付けた（12-06、人とのセッション）：残った変更は作業を書き終えていた（確認を流す途中で時間切れ）。`npm test`・`coverage:check`・わざと壊す確認（mutation。74 通り）・`npm run compare`（まだ一覧にない違い 0）を流し直してすべて通ったので、田中さんの了承を得てコミットし、P2-104 を済みにした。
  次の起動は `--hours 3`（田中さんの指定）

## 2026-12-06 項目 P3-004（状態: 済み）

- 理由：今の JS 版は `function*`・`yield` を扱わない（`yield` で `ParseError: ';' を期待しましたが 'i' がありました`）。`tests/cases/22_generators.js` の今の JS 版の違い（出力・例外・変数の状態の変化）に当たる番号が、違いの一覧にない
  （D-002 は本物も構文エラーのときだけ、D-013 は新しい JS 版の物）。項目の決まり「番号がなければ人に返す」で止めた。差分は `.loop/P3-004.patch`（版管理の外）に残し、作業ツリーは戻した
- 直しはできていた（`npm run compare`：新しい JS 版は 211 本が本物と同じ。まだ一覧にない違いは今の JS 版の 22_generators.js の 3 件だけ。`node --test tests/compare.test.js tests/engine-eval.test.js` はその 1 本のほか 90 本が通った。`coverage:check`・わざと壊す確認（mutation）はまだ流していない）
  - 本物の側（`tests/tools/node-oracle.js`。版を `node-oracle-9`）：V8 の 1 歩ずつの実行は、`yield` の後は呼んだ側で止まらずジェネレーターの再開を追う（そのままだと 2 回目の yield から先の記録がすべて消える）。
    いま止まったフレームがジェネレーター関数（構文木から求めた functionLocation の位置。`generatorLocations`）の間は、すべての止まれる所にブレークポイントを置き、外で止まったら外す
  - エンジンの側（`tests/tools/state-changes.js`）：流れが切り替わって入ったフレームは深さが下がるまで同じフレーム・再開した所（yield の式の exit）では記録しない・
    **配列のスプレッド `[...g]` と配列の分割代入 `[a] = g` では本物がジェネレーターの中で止まらない**（`f(...g)`・`Array.from`・`new Set`・`for…of`・`next()` では止まる）ので、その間のイベントを飛ばす（`stopPoints` の集合の `quiet`）
  - **ジェネレーターに限らない道具の抜け**：本物は `for…of`・`for…in` の毎回の見出し（左の変数の所）で止まるが、`stopPoints` が数えていなかった（`for (const a of [1, 2]) { total += a; }` で `a`・`total` の順が本物と違う。
    今までは変数の名前の順でたまたま合っていた）。本体の exit を止まる所にした。ほかの 213 本の結果は変わらない
  - 限界（patch のコメントに書いた）：ジェネレーターの中にいる間に、さらに配列のスプレッドで別のジェネレーターを動かすと、ブレークポイントで本物が中に止まる
- 人に決めてほしいこと：
  1. 今の JS 版が「ジェネレーター（`function*`・`yield`・`yield*`）を扱わない」違いに番号を付けるか（例：D-015、分け方は「今の JS 版の不具合（本物に合わせる）」、新しい JS 版は「本物と同じ（Phase 3）」）。
     付けるなら `docs/differences.md` に節を書き、`tests/tools/known-differences.js` に見分け方（今の JS 版で、例外が ParseError で、プログラムが `function*` を使う など）を足し、
     `git apply .loop/P3-004.patch` の後に `EXPECTED` に `'22_generators.js': ['D-015']` を足して確認を流せば、P3-004 を済みにできる
  2. 道具の 2 つの規則（配列のスプレッド・分割代入では本物が中に入らない。`for…of` の見出し）を ADR-104 の「結果」か ADR-103 に書くか
- 片付けた（12-06、人とのセッション。田中さんが「おすすめの通りに」）：1 は D-015 を付けた（今の JS 版の不具合）。2 は ADR-104 の「結果（本物との比べ方）」に書いた。
  田中さんの依頼で、今の JS 版が扱わないほかの機能も同じように番号にした（D-016 構文・D-017 関数の仕組みと組み込み・D-009 にクラスの残り。例は `tests/cases/23〜25`）。
  例を足して見つかった比べる道具の誤り 4 つ（例外で抜けたブロックの matchIdx・プログラムの始まりの記録・getter を呼ぶ値の書き方・名前付きのクラス式）も直した。
  差分を当て、`npm run compare` は「まだ一覧にない違い」0。P3-004 を済みにした（試した回数は 0 のまま）

## 2026-12-06 項目 P4-004（状態: 済み）

- 理由：作業ツリーにコミットしていない変更が残った（5 件）。時間の上限で打ち切った
- 人に決めてほしいこと：残った変更を見て、続けるか戻すかを決める
- 片付けた（12-07、人とのセッション）：残った変更は作業を書き終えていた（確認の途中で、ループ全体の時間の上限（既定の 2 時間）に当たった）。`npm test`・`npm run compare`（まだ一覧にない違い 0）・`coverage:check`・わざと壊す確認（mutation。91 通り）を流し直してすべて通ったので、田中さんの了承を得てコミットし、P4-004 を済みにした。
  次の起動は `--hours 5`（田中さんの指定）

## 2026-12-08 項目 P5-009（状態: 済み）

- 理由：`tests/docs.test.js` の「ハーネスの写しは、CppVisualizer の最新の HAR まで読んだ印がある」が落ちる（38 !== 39）。
  CppVisualizer に HAR-039（2026-12-08。兄弟の画面の比べで意図した違いを認める。台帳 XR-038。このリポジトリの HAR-005 を写し戻したもの）が増えた。
  写すかを読んで印を上げるのはハーネスの変更なので、ループではしない。このテストはコミットの hook も流すので、コミットできない
- P5-009 の作業自体はできている（**作業ツリーに残した。コミットしていない**）。エンジンに直す所はなかった（P2-106 の自分のプロパティで、すでに本物と同じ）。
  変えたのは `tests/engine-inspect.test.js`（strict でない関数の showHidden・fnInfo でクラスと答えたホストのクラス・extends null の物を util.inspect と比べる 2 件）・
  `tests/engine-eval.test.js`（P5-009 の `same` の例 7 本）・`docs/progress.md`（P5-009 を `[x]`）・`docs/handoff.md`・この inbox。
  確認：`npm test` は node:test 268 本のうちこの 1 本だけ落ちる（P5-009 の例は通る）・jest 321 本は通る・わざと壊す確認（mutation。18 通り。印 ok）は通った。
  `coverage:check` は同じテストが落ちるので通らない（印は書けていない。HAR-039 の印を上げた後に流し直す）
- 人に決めてほしいこと：
  1. CppVisualizer の HAR-039 を読み、こちらに要るものを写して印を上げる（人のセッションで）
  2. その後、この変更をコミットしてよいか（inbox のこの項目は「済み」にして一緒に）
- 片付けた（12-08、人とのセッション）：1 は HAR-039 を読んだ。こちらの HAR-005 を写し戻したもので、写すものはない（こちらはいつも 6 つの言語を比べる）。
  印を Cpp-HAR-039 に上げ、HAR-005 に写し戻されたことを書いた。2 は差分（テストだけ）を読み、`npm test`・`coverage:check` を流し直して通ったのでコミットした

## 2026-12-08 項目 P5-010（状態: 済み）

- 理由：`coverage:check` が、台帳のテスト「台帳の一覧（README.md）が、項目のファイルと合っている」で落ちる。
  ほかのセッションが XR-038 を「済み」にした（台帳 d76c0f9）のに、一覧（`../agentic-coding-notes/cross-repo/README.md`）を作り直していなかった（P5-001 と同じ形）。
  このテストはコミットの前の確認なので、コミットできない
- **ループが台帳を書き換えてしまった**：`node cross-repo/index.mjs --help` で使い方を見ようとしたら、`--help` を知らないスクリプトが一覧を作り直した（書き込みは hook の外の `node` だったので止まらなかった）。
  元に戻す `git checkout` は hook が止めた。差分は一覧の作り直しだけ（「まだ 5 件」→「まだ 4 件」・XR-038 の行を「済み」の並びに移す）で、`--check` が求める形そのもの。
  台帳のその変更は**コミットしていない**
- P5-010 の作業自体はできている（**作業ツリーに残した。コミットしていない**）。エンジンには直す所はなく、比べる道具のエンジンの側（`tests/tools/state-changes.js`）が、
  await で止まって外したフレームを覚え、await の続きで再開したら戻すようにした。変えたのは `tests/tools/state-changes.js`・`tests/compare.test.js`（P5-010 の `same` の例 2 本）・
  `docs/progress.md`（P5-010 を `[x]`）・`docs/handoff.md`・この inbox。
  確認：`npm test`（node:test 269 本・jest 321 本）は通った（台帳のテストは、流した時点ではまだ通っていた）・`npm run compare` は「まだ一覧にない違い」0・
  わざと壊す確認（mutation。14 通り。印 ok）は通った。`coverage:check` は台帳のテストが落ちるので通らない（印は書けていない）
- 人に決めてほしいこと：
  1. 台帳の一覧の作り直し（ループが書き換えたもの）をそのままコミットするか、作り直した XR-038 のセッションに任せるか
  2. その後、`coverage:check` を流し直し、この変更をコミットしてよいか（inbox のこの項目は「済み」にして一緒に）
  3. ループの hook が `node <リポジトリの外のスクリプト>` を止めない穴を、ハーネスの側で塞ぐか（LOOP-NNN に記録するか）
- 片付けた（12-08、人とのセッション。田中さんが「3 つとも進めて」）：1 は台帳でループが書いた一覧をそのままコミットした（56015aa。`--check` は合う。台帳は push していない）。
  2 は人のセッションで差分（`tests/tools/state-changes.js` の `suspended`・`compare.test.js` の例 2 本）を読み、`coverage:check` を流し直してコミットした。
  3 はループの hook が外のスクリプトを動かすのを止めるようにし、[LOOP-002](LOOP-002-outside-script-wrote-ledger.md) に記録した

## 2026-12-08 項目 P5-011（状態: 済み）

- 理由：`npm test` が `tests/docs.test.js` の「ハーネスの写しは、CppVisualizer の最新の HAR まで読んだ印がある」で落ちる（印は Cpp-HAR-039、向こうは HAR-040）。
  HAR-040（共有のリポジトリの push は、確かめたコミットを名指しした形 `git -C <リポジトリ> push origin <コミット>:main` だけを通す。`command-guard.py`）を写すかどうかはハーネスの判断で、ループは変えられない。
  このテストはコミットの前の確認（`coverage:check` も同じテストを流す）なので、コミットできない
- P5-011 の作業自体はできている（**作業ツリーに残した。コミットしていない**）：`src/engine/parse.js` の contextWords に heritageYield を足し、ジェネレーターの中のクラスの
  extends の後のかっこのない yield（`extends yield`・`yield 1`・`yield.x`・`yield()`・`yield => 1`・`yield`・引数の既定値の中のクラス）を `Unexpected strict mode reserved word` にした。
  かっこの中（`extends (yield)`・`f(yield)`）は通す。例は `tests/engine-parse.test.js` の「P5-011」（本物と行・文面が同じ 12 本、通す 5 本、日本語の説明と位置）。`docs/progress.md`（P5-011 を `[x]`）・`docs/handoff.md` も変えた。
  確認：`npm test` は上の 1 本だけが落ちる（ほかは通る）・`npm run compare` は「まだ一覧にない違い」0・わざと壊す確認（mutation。14 通り。印 ok）は通った。`coverage:check` は流していない（同じテストで落ちる）
- 人に決めてほしいこと：
  1. Cpp-HAR-040 を写すか（こちらのハーネスにも共有のリポジトリへの push を名指しの形に限る hook が要るか）を決め、`docs/harness/README.md` の印を Cpp-HAR-040 に上げる
  2. その後、`coverage:check` を流し、P5-011 の差分を読んでコミットしてよいか（inbox のこの項目は「済み」にして一緒に）
- 片付けた（12-08、人とのセッション。田中さんが「ループを進めて」）：1 は Cpp-HAR-040 を写した（`command-guard.py` の `unpinned_branch_push`。共有のリポジトリのブランチの push は、確かめたコミットを名指しした `push origin <コミット>:main` だけを通す。
  CppVisualizer のセッションの台帳の push で、こちらの 56015aa・37c160b も出ていった件そのもの）。印を Cpp-HAR-040 に上げた。
  2 は差分を読み（`heritageYield`。空白の抜け 1 か所を直した）、`coverage:check`・わざと壊す確認（mutation。47 通り）を流してコミットした

## 2026-12-15 項目 P7-003（状態: 済み）

- 理由：hook が同じ理由で 2 回止めた：ループの間は、リポジトリの外のスクリプト（//）を動かすことを止めています（docs/loops/README.md の 7 節。.claude/hooks/l
- 人に決めてほしいこと：ループの指示か仕組みを直す（人とのセッションで）
- 片付けた（12-15、人とのセッション）：hook の誤り（heredoc の中身のコメント `// ──` を、外のスクリプト `//` を動かすコマンドと読んだ）。hook を直した（[LOOP-003](LOOP-003-heredoc-data-read-as-command.md)）。P7-003 は済んでコミットしてあった（8c99bb3）

## 2026-12-15 項目 P7-009（状態: 済み）

- 理由：**共通コア（`src/core/`）を変える必要がある**。共通コアのトランポリン（`src/core/trampoline.js` の `isGenerator`）が、ジェネレーターが返した・yield した値ごとに
  `GENERATOR_PROTOTYPE.isPrototypeOf(v)` を呼ぶ。値が Proxy だと、これがハンドラーの `getPrototypeOf` の罠を呼ぶ（利用者の罠が本物より多く呼ばれる。
  `Object.getPrototypeOf(q)` を 1 回書いた例で、罠が 16 回呼ばれた。エンジンの側の `instanceof`・`isPrototypeOf` の見分けの分も混じっている）。
  取り消した Proxy（`Proxy.revocable` の `revoke()` の後）は値として流れるだけで `TypeError: Cannot perform 'getPrototypeOf' on a proxy that has been revoked` が評価器の中から出て、実行が止まる。
  ジェネレーターの物を、罠を呼ばず・副作用なしに見分ける方法はホストにないので、共通コアに手を入れる設計の判断（ADR）が要る
  （例：共通コアが「Proxy か」の判定を言語から受け取る口を持つ・評価器のジェネレーターを WeakSet に登録して見分ける、など）
- 作業の途中（**作業ツリーに残した。コミットしていない。`npm test` などの確認は流していない**）：
  `src/engine/proxy.js`（新しい。ホストの Proxy を包み、作った Proxy を表に覚える。`proxyInfo`）、`interpreter.js`（`UNSUPPORTED_GLOBALS` から外し、グローバルに `Proxy`）、
  `inspect.js`・`values.js`（`describeValue`）・`debugger.js`（`snapshotClone`）は表でもと（target）を見て罠を呼ばない、
  例 `tests/cases/29_proxy.js`（本物の出力は確かめた。取り消しの前までは、新しいエンジンの出力が本物と同じ）、`tests/engine-eval.test.js` と README（英・日）の表から Proxy を外した。
  `tests/compare.test.js` の `EXPECTED` に 29 の行はまだ足していない（今の JS 版は構文エラーで D-017）
- 人に決めてほしいこと：
  1. 共通コアの `isGenerator` を、Proxy の罠を呼ばない形にするか（`../JSInterpreter-core` で直してタグ。5 つの言語に関わる）。その形（ADR）
  2. 共通コアが直るまで、P7-009 を止めておくか（ほかの項目 P7-010〜 を先に回す）
- 片付けた（12-15、人とのセッション。田中さんの決定）：1 は、共通コアに「中を調べない値」の WeakSet と登録の関数を足し、`isGenerator` はそれに入った値を先に除く（WeakSet の has は罠を呼ばない。ほかの言語は登録しないので変わらない）。`../JSInterpreter-core` で直してタグを付ける。
  2 は、P7-010〜 を先に回す。途中の作業はブランチ `wip/p7-009-proxy`（1 つのコミット。確認は流していない）に残して作業ツリーを戻し、P7-009 を進捗の最後に移した
