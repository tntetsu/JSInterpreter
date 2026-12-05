# ADR-103: 本物との比べ方 — Node でスクリプトとして動かし、`node:inspector` で変数の状態の変化を読む

- ステータス: 採用（Phase 0）。Phase 1 で、道具の場所・止まる所の合わせ方・違いの一覧を追記（2026-12-06）
- 日付: 2026-12-06

## 背景

新しいエンジンの正しさは、本物の Node（22）と比べるテストで確かめる（[development-plan.md](../development-plan.md) の 3 節）。比べるのは (1) 出力と、捕まえなかった例外、(2) 構文エラーの行と文面、(3) 変数の状態の変化の列（出力には出ない途中の値の誤りを見つけるため。GoVisualizer の ADR-004 では Delve、CppVisualizer では gdb）。

Phase 0 で分かったこと（[phase0-report.md](../phase0-report.md) の 5 節）：

- `node main.js` は、ファイルを **CommonJS のモジュール**として動かす（関数で包む）。そのため、関数の外の `return` を通し、関数の外の `this` が `{}`、`var` がグローバルの物にならない。学生のプログラムが動くのはブラウザ（JSVisualizer）の `<script>` で、こちらは **スクリプト**として動く。`node --check` も CommonJS として調べる
- `node:vm` の `vm.Script(ソース, { filename: 'main.js' })` で動かすと、スクリプトとして動き、例外の位置も `main.js:行` で取れる
- `node:inspector` の `Session` を同じプロセスでつなぐと、`Debugger.paused` の中から同期で `Runtime.getProperties`・`Debugger.stepInto` を呼べる。1 行ずつ止めて、フレームのスコープの変数（まだ初期化していない `let` は値がない＝TDZ と分かる）を読めた（`scripts/spike/inspector-probe.cjs`）
- 授業の演習に `process.stdout.write` を使うものがある（Node の API。ブラウザにはない）

## 決定

### 出力と、捕まえなかった例外

- 本物は、子プロセスの Node で `vm.Script(…, { filename: 'main.js' }).runInThisContext()` として動かす（スクリプトとして。`node main.js` は使わない）。`console` の呼び出しごとの種類と文面（本物の `util.format`）と、捕まえなかった例外の名前・文面・行を比べる（`tests/tools/node-oracle.js` の `runNodeReal`。結果は `tests/.cache/` に、Node の版・動かし方・ソースのハッシュで残す）
- スクリプトの後の非同期の続き（`await` の後・`then`・`setTimeout`）も、Node が終わる直前（`beforeExit`）まで待って取る。そこで捕まえなかった例外も例外として返す
- 終わらないプログラムは 10 秒で打ち切る（D-006）
- `process.stdout.write` は、種類 `write` の出力として残す（ブラウザにはない。扱いは違いの一覧の D-003 で田中さんが選ぶ）

### 構文エラー

- 本物は、テストを動かしている Node の `vm.Script` で読むだけ（動かさない）。最初の構文エラーの行と文面を比べる（`tests/tools/node-check.js`）

### 変数の状態の変化

- 本物は、子プロセスの Node の中で `node:inspector` の `Session` をつなぎ、`main.js` の 1 行目にブレークポイントを置いて `Debugger.stepInto` で進める。`main.js` の外（`console.log` の中など）で止まったら `Debugger.stepOut` で戻る。止まるたびに、いちばん上のフレームのスコープの列（グローバルを除く）の変数を読み、前回から変わったものを「関数名:変数名=値」として記録する（GoVisualizer の ADR-004 と同じ形）
- エンジンの側は、トレースの同じ時点で同じように記録する（`tests/tools/state-changes.js`）

Phase 1 で決めた止まり方の合わせ方（`tests/tools/node-oracle.js` の `nodeStates`・`tests/tools/state-changes.js`。テストは `tests/compare.test.js`）：

- **形**は「深さ:変数名=値」。深さは呼び出しの深さ（いちばん外が 0）。関数の名前は使わない（本物は `const f = () => …` に `f` と名前を付け、今の JS 版は `<arrow>` と書くなど、名前の付け方は値の誤りと関係がないので）
- **値の書き方**は 1 つの関数（`tests/tools/repr.js`）を両方で使う。本物の側は、止まっている間に `Runtime.callFunctionOn` でその関数を動かす。配列の穴は `empty`、関数とクラスは `<function>`、深さ 3 から先は `…`
- **本物の始め方**：1 行目にブレークポイントを置くと、1 行目が関数の宣言のとき関数の中で初めて止まる。スクリプトを動かす直前に止まる仕組み（`setInstrumentationBreakpoint` の `beforeScriptExecution`）で始める
- **本物の止まる所**：`stepInto` で文ごとに止まる。`main.js` の外（`console.log` の中など）では `stepOut` で戻る（`node:` の中は飛ばす）。スクリプトを終えたら、`main.js` の止まれる所すべてにブレークポイントを置いて、非同期の続きで止まる（同期の部分の止まり方を変えないように、終えてから置く）
- **エンジンの記録する所**は、本物の止まる所に合わせる：文の始まり（ブロック・関数とクラスの宣言を除く）、`for` の条件と更新の式、`while`・`do…while` の条件の enter、フレームの最初と最後のイベント（本物は関数の戻る所でも止まる）。文の途中の値（分割代入の交換の途中など）は、本物も止まらないので記録しない
- **読む変数**は、そのフレームの物だけ：関数は、内側のブロックから関数自身のスコープ（`local`）まで（取り込んだ外の変数・`this`・`arguments` は除く）。いちばん外は、ブロック・`let`／`const`（スクリプトのスコープ）と、プログラムが宣言した `var`・`function` の名前（グローバルのオブジェクトから。組み込みは除く）。まだ初期化していない変数（TDZ）は記録しない
- **フレーム**：本物は、`main.js` のフレームの並び（関数の位置）が前と同じなら同じフレームとみなす。ただし戻る所（`returnValue` がある）で止まった次は、同じ関数でも別の呼び出し（`sort` の比較の関数を続けて呼ぶなど）。エンジンは、深くなったら新しいフレーム、関数の本体の exit を過ぎて同じ深さに来たら別の呼び出し。どちらも、前に記録した値から変わったものだけを出す（新しいフレームでは全部出る）
- **非同期の続き**（`await` の後・`setTimeout` の中）は、本物ではいちばん外のフレームがない。いちばん外から呼ばれたものとして深さ 1 から数える（いちばん外のフレームの覚えた値はそのまま）。エンジンの側の形は Phase 4 で合わせる
- 本物が止まる回数が 2 万回を超えたら、そこまでの列を返し（`truncated`）、両方の短いほうの長さまでを比べる。本物を 1 歩ずつ動かすと 60 秒で終わらないもの（深すぎる再帰）は、変数の状態を比べない
- 1 つの文の中で、呼び出しの前に同じフレームの変数を変える所（`f(x = 1)`）は、本物では呼び出しの後に見える。まだ例がないので合わせていない（出たら違いの一覧で扱う）

### 今の JS 版との比べ方と、違いの一覧

- 同じプログラムを今の JS 版（`src/interpreter/`。master と同じ。`tests/tools/current-js.js`）でも動かし、本物と同じ形で比べる（今の JS 版を正解にはしない）
- 比べるプログラムは、`tests/cases/*.js`（このリポジトリ。CI でも動く）と、兄弟の作業ツリーの 194 本（`tests/tools/corpus.js`。手元にあるときだけ。授業の演習は非公開のリポジトリの物なので、このリポジトリに写さない）
- 違いは、違いの一覧（[differences.md](../differences.md)）の番号（D-NNN）に当てる（`tests/tools/known-differences.js`）。どの番号にも当たらない違いは、`scripts/compare-three.mjs`（194 本）と `tests/compare.test.js`（`tests/cases`）が失敗として知らせる。詳しい結果は `tests/.cache/compare-report.md`（演習の中身を含むので、リポジトリには入れない）
- 新しい JS 版は、評価器ができたら（Phase 2）同じ道具に足し、3 つで比べる

## 影響

- 本物の側はすべて Node だけで済む（ほかの道具は要らない）。CI でも動く
- 仮想 DOM（`document.*`）を使うプログラムは、本物（Chrome）が要るので比べない（台帳 XR-029 の決定。後に回す）
- 本物と違う所（深さの上限など）は、違いの一覧に「意図した違い」として理由を書き、比べるテストケースから除く
