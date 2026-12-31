# ADR-106: 画面への出し方 — 値の見分けはエンジンの関数 `describeValue`・`flowOf` だけを通し、画面はエンジンの中に手を入れない

- ステータス: 採用（2026-12-07。Phase 5 の 5-1。5-2 で決定 6〜8、5-3（流れと Promise の見せ方）で決定 9〜12 を足した）
- 関係：ADR-102 の決定 2（値はホストの JS の値）、ADR-104・105（流れ）、ADR-105 の決定 8（Promise の写しの印）、PyVisualizer の言語プロファイル（`valueModel.flowOf`）、
  段取り [phase5-plan.md](../phase5-plan.md)
- 台帳：XR-029

## 背景

Phase 5 では、JSVisualizer の作業ブランチ（`feature/multilang`）の JS の画面を、新しいエンジンに置き換える（段取りの 3 節の A）。
今の JS 版の値は `__type__` の箱（`JSFunction`・`JSClass`・`__instance__`・`JSPromise`）で、画面は 9 つのファイルでその形を直接見ている。

新しいエンジンの値はホストの JS の値そのもの（ADR-102 の決定 2）なので、形だけでは見分けられない：

- 利用者の関数もクラスもホストの関数。どれが利用者の物か、アロー関数か、ジェネレーター関数かは、評価器の中の表（`WeakMap`）にしかない
- ジェネレーター・async ジェネレーターの物も、その実行の流れの番号も、評価器の中の表にしかない
- Promise は、変数の写しでは `{ __type__: 'Promise', state, value }` の印になる（ADR-105 の決定 8）。利用者が同じ形のオブジェクトを作ると、形では区別できない
- インスタンス・継いだ Map などの名前は、プロトタイプの鎖の `constructor` を読めば分かるが、`name` のゲッター・`Symbol.hasInstance`・差し替えた `forEach` などを
  うっかり呼ぶと、**画面が利用者のコードを動かす**（評価器の関数は評価器を呼ぶので、記録の外で評価が動く）

## 決定

1. **出し口は関数 2 つ**（`src/engine/values.js`。バンドルの入口 `src/engine/debugger.js` から `JSDebugger` と一緒に出す）：
   - `describeValue(v)`：トレースの値の種類と、画面が要る欄を返す。種類は `tdz`・プリミティブ（`undefined`・`null`・`boolean`・`number`・`string`・`bigint`・`symbol`）・
     `function`（`name`・`user`・`form`（`function`・`arrow`・`method`・組み込みは `native`）・`generator`・`async`）・`class`（`name`・`extends`）・
     `generator`（`async`・`flow`）・`promise`（`state`・`value`）・`accessor`（`get`・`set`）・`array`（`length`）・`map`（`className`・`entries`）・`set`（`className`・`values`）・
     `date`・`regexp`・`error`・`object`（`className`）。表は `values.js` の説明に書く
   - `flowOf(v)`：ジェネレーター・async ジェネレーターなら、その実行の流れの番号（トレースの `flows` の `id`）。ほかは `null`。
     画面の言語プロファイルの `valueModel.flowOf` にそのまま渡せる形（PyVisualizer と同じ）
2. **画面はエンジンの中に手を入れない**：画面（JSVisualizer の `src/lang/javascript.js` の `valueModel`）は、この 2 つと、値そのもの（配列の要素・オブジェクトの自分の欄）だけを見る。
   評価器の表を増やしたり形を変えたりしても、この 2 つの答えを保てば画面は変わらない
3. **利用者のコードを動かさない**：ゲッター・`Symbol.hasInstance`・差し替えたメソッドを呼ばない。名前は `f.name` でなくデータの欄から読み、欄がゲッターなら評価器が作ったときに付けた名前を使う。
   Map・Set・Date・正規表現の中身は、読み込んだときに取っておいた組み込みのメソッド・ゲッターで読む
4. **写しの印は、形でなく一覧で見分ける**：写し（`snapshotClone`）が作った Promise と Accessor の印を `values.js` の一覧（`WeakMap`）に入れ、`describeValue` は一覧で見分ける。
   印の形（`{ __type__: 'Promise', state, value }`・`{ __type__: 'Accessor', get, set }`）は ADR-105 の決定 8 のまま（比べる道具 `tests/tools/repr.js` は形で読む）
5. **ブラウザ向けに 1 つにまとめたものでも同じに動く**：画面は esbuild（`--bundle --format=esm --platform=browser`）でまとめた物を読む。
   テストで同じプログラムを両方で動かし、`describeValue`・`flowOf` の答えと、`console.log` の文面（組み込みの名前を含む）が同じことを確かめる（`tests/engine-values.test.js`）。
   esbuild はまとめるときに名前がぶつかる関数を付け替える（`function Promise` → `Promise3`）ので、利用者に見える組み込みの名前は `name` を明示する

6. **エラーの出し方**（5-2 で足した）：捕まえなかった実行時エラーの `ExecutionError` は、日本語の説明 `messageJa` と場所 `loc`（分からなければ `null`）を持つ。
   構文エラー（`JSSyntaxError`）は日本語の `message`・本物の英語の `messageEn`・`loc`。画面は、日本語は説明、英語は本物の Node と同じ文面（`TypeError: …`）を出す
7. **記録するときの呼び出しの深さの上限は 1,000 段**（5-2 で足した。2026-12-07、田中さんの決定。違いの一覧の D-005）：記録はイベントごとにすべての枠の変数を写すので、
   時間が深さの 2 乗で増える（終わらない再帰で、3,000 段は約 27 秒・1,000 段は約 4 秒）。記録しないで動かすときは 3,000 段のまま
8. **同じ物は、Map・Set の中でも同じ写しを指す**（画面を目で見て足した）：共通コアの写しの共有（SnapshotSharer）は、前のイベントと変わらない物を前の写しに差し替え、
   中の参照も付け替えるが、Map・Set の中身までは見ない。エンジンの記録（`debugger.js` の `EngineRecorder`）は、共有の後に、そのイベントで作った Map・Set の写しの中身を
   正の写し（`sharer.canon`）に付け替える（`relinkHostCopies`）。共通コアは変えない

5-3（流れと Promise の見せ方。2026-12-07、田中さんの決定。画面の下書きを見て選んだ。選ばなかった案も書く）：

9. **Promise の箱は本物の console.log 風にし、async 関数が返した Promise はそれを決める流れと結ぶ**：`describeValue` の Promise は `flow`
   （async 関数が返した Promise なら、その async 関数の流れの番号。ほかと、記録しないときは `null`）を持つ。評価器の Promise の中の状態が流れを覚え
   （`async.js` の `promiseFlowId`）、写しの印は形を変えずに別の表で結ぶ（`values.js` の `MARKER_FLOWS`）。画面のメモリのビューは、決まっていない Promise の箱に
   鍵だけの `<pending>` のマスと「決める流れ」のマスを描き、止まっている async 関数の箱へ矢印を引く（流れが止まっていなければ描かない）。
   決まった Promise は `<fulfilled> : 値`・`<rejected> : 理由`。変数の矢印は Promise の箱へ（`flowOf(Promise)` は `null`）。
   選ばなかった案：Promise の箱を状態と値の 2 マスにする・Promise と流れを結ばない
10. **最後のイベントは、いつもプログラムの終わり（main の流れの Program の exit）**：イベントループ（マイクロタスク・タイマー）を、Program の exit の前に回す
    （`interpreter.js` の `HANDLERS.Program`）。それまでは同期の部分の終わりに Program の exit があり、その後のジョブのイベントで終わったので、
    最後のステップが流れの中（running）になり、流れの最後の状態（終わった・待ったまま）が記録されなかった。
    同期の部分の最後のイベントの番号は `JSDebugger.syncEnd`・`ExecutionError.syncEnd`（比べる道具がジョブを見分ける。ジョブの後の Program の exit は本物の止まる所がないので数えない）
11. **`yield*` で内側に任せて止まった外側の流れの止まった行は、`yield*` の行**（本物のデバッガーと同じ。Phase 3 の報告書の残り）：共通コアは止まった流れの行を
    最後のイベントの行から取るので、評価器が `yield*` の合図に場所を持たせ（`YieldSignal` の `loc`）、エンジンの記録（`EngineRecorder.switchFlow`）が切り替える間だけ
    その行を読ませる。共通コアは変えない（PyVisualizer の `yield from` にも同じ抜けがあるかは、Phase 5 の外で見る）
12. **流れの箱の言葉は流れの種類ごと、終わったときに await で待ったままの流れは「待ったまま終わった」**：メモリのビューの止まっている流れの箱は
    「ジェネレーター count（2 行目の yield で止まっている）」「async 関数 load（5 行目の await で待っている）」「async ジェネレーター ticks（…）」。
    コールスタックのビューは、プログラムの終わりで await で待ったままの流れに「待ったまま終わった」の目立たない印を付ける（本物の Node は何も言わずに終わる）。
    yield で止まったままのジェネレーター・async ジェネレーターは印なし（Python と同じ）。選ばなかった案：Go のゴルーチンと同じく「リーク」と書く
13. **文のイベントには終わりの位置（`end`）を書かない**（5-4 で画面を比べて足した）：画面のコードの表示は、イベントに `end` があると文字の範囲を強調する。
    新しいパーサーはすべてのノードに `end` を付けるので、文（`for`・関数の宣言・Program など）のステップで文の全体が強調されていた。
    今の JS 版・PyVisualizer と同じく、強調するのは式だけにする（`EngineRecorder` の `enter`・`exit` が、文・Program・クラスの本体のイベントの `end` を消す。AST の `end` は残す）。
    Program のイベントの行も、最初の文の行にする（acorn と同じく Program は 1 行目から始まるので、コメントで始まるプログラムの最初のステップがコメントの行を指していた）。
    同じく画面を比べて見つけた、呼び出しツリーで関数を返した呼び出しの戻り値が `→ {}` と出る所（JS の関数はホストの関数で、中身の欄を持たない）は、
    画面の側で、中身の欄のない関数・クラスを `ƒ 名前`・`class 名前` と書くようにした（`../JSVisualizer-multilang/src/views/call-tree/index.js` の `fmtArg`）
14. **メソッド・コンストラクターの中では、受け手の `this` を変数として見せる**（5-4 で画面を比べて足した）：今の JS 版は、オブジェクトを受け手にして呼んだ関数の
    フレームに `this` を変数として出していて、メソッドの中でもオブジェクトの図・メモリのビューに受け手のオブジェクトが描かれた。新しいエンジンは出していなかったので、
    メソッドの中でオブジェクトの図が「オブジェクトがありません」になった。そこで、オブジェクトを受け手にして呼んだ関数（`o.m()`・`new`。派生クラスは `super(...)` の後）の
    スコープだけ、変数の写しの先頭に `this` を足す（`environment.js` の `Env.shownThis`。本物の DevTools もローカルのスコープに `this` を出す）。
    ふつうの関数（strict でないモードの `this` はグローバルのオブジェクト）・アロー関数には出さない。今の JS 版が出していた `super` は出さない（変数ではない）。
    本物との比べ（`npm run compare`）は、もともと `this` を比べない（ADR-103）。
    同じく、クラスの中の名前のスコープ（`class Dog {}` の中で `Dog` を指す、クラスごとのスコープ）は変数の写しに出さない（`Env` の `hidden`）。
    出すと、メソッドの中の変数のビューに `Dog = class Dog` が混ざって見えた（今の JS 版は出していない）

## 結果（5-1。2026-12-07、人のセッション）

- `src/engine/values.js`（`describeValue`・`flowOf`・写しの印の一覧）と、評価器の問い合わせ口（`interpreter.js` の `functionShape`、`generators.js` の `generatorFlowId`・`isGeneratorObject`、
  `async-generators.js` の `asyncGeneratorFlowId`・`isAsyncGeneratorObject`）。テストは `tests/engine-values.test.js`
- 「利用者のコードを動かさない」を確かめる例を書いて、エンジンの側の誤りが 3 つ見つかり、直した（どれも Phase 2 から。本物と比べる例は `tests/engine-eval.test.js` の 5-1 の例）：
  - 変数の写しが種類を見るときに、利用者の `get [Symbol.toStringTag]()` を呼んでいた（記録の途中で利用者のコードが動き、本物では起きない例外になる）。ゲッターなら呼ばずに、ホストの中身を持つかで決める（`debugger.js` の `builtinTag`）
  - クラスのフィールドの初期化（呼び出しの枠の名前）とエラーの文面で `f.name` を読み、利用者の `static get name()` を呼んでいた。本物と同じく、作ったときの名前にした
  - `console.log.name` などが空だった（本物は `'log'`）。比べる道具の本物の側（`node-oracle.js`）も、出力を取るための差し替えで名前が空になっていたので、両方を直した
- わざと壊す確認（mutation）に、この ADR の約束を壊す 5 通りを足した（印を形で見分ける・`f.name` を読む・差し替えた `forEach` で読む・`toStringTag` のゲッターを呼ぶ・async ジェネレーターの流れの番号を返さない）。すべてテストが見つける
- まだ扱わないもの：async 関数の呼び出し（流れ「async: f()」）は、それを指す値がない（返した Promise と流れを結ぶかは 5-3 で決める）。
  保存したトレース（`fromTrace`）から読み直した値は、一覧・評価器の表とつながらない（画面が保存・読み込みを JS で使うようになったら決める）

## 結果（5-2。2026-12-07、人のセッション。画面の作業ブランチ a88ca48）

- 画面（`../JSVisualizer-multilang`）の `build:interp` を新しいエンジンに向け、JS の言語プロファイル（`../JSVisualizer-multilang/src/lang/javascript.js`）を `describeValue`・`flowOf` で書き直した。
  インスタンスは `P { x: 1 }`、Map・Set・Promise・Date・ジェネレーター・ゲッターは本物の console.log に近い書き方。ジェネレーターは Python と同じ形（`flowOf`・`generatorFlows`）、流れの見出しはエンジンが付けた名前
- 画面の共有の部品に、省ける項目 `valueModel.otherText`（種類 other の値の書き方）を足した。持たない言語は従来どおり `String(v)` なので、ほかの言語の画面は変わらないはず（5-4 で確かめる）
- 画面のテストの 6 つは、それまで今の JS 版のエンジンを直接読んでいた（組み込みサンプルも今の JS 版で確かめていた）。画面と同じバンドルを読むようにし、237 件すべて通る
- 新しいエンジンで置換のビューのテストが 2 分かかったことから、記録の時間が深さの 2 乗で増えることが分かり、決定 7 にした
- まだ：画面を目で見ること（ブラウザで開く操作が権限で止まった）、ほかの言語の画面との比べ（5-4）。画面を比べる道具（CppVisualizer の `check-siblings`）は、比べる相手にも今のバンドルを使うので、JS の比べには手当てが要る

## 結果（画面を目で見た。2026-12-07、人のセッション）

- 画面をブラウザ（Playwright の Chromium）で開き、組み込みサンプル・自作の例（Map・Set・Promise・Date・正規表現・ジェネレーター・async 関数・実行時エラー）でビューごとに見た。
  ページのエラーはない。日本語の表示ではエラーの欄に初学者向けの説明、英語では本物と同じ文面が出る
- 見つけて直した誤り（どれもテストでは見えていなかった）：
  - ブラウザ向けにまとめたものだけ、`console.log(Promise.resolve(42))` が `Promise3 [Promise] { 42 }` になった（`Promise`・`GeneratorFunction`・`AsyncFunction`・`AsyncGeneratorFunction` の名前。決定 5 に足した）
  - メモリのビューで、Set の中の `p` と変数の `p` が別の箱になった（決定 8）
  - 決まっていない Promise が `Promise { }` と出た。画面の共有の部品が、言語プロファイルの書き方（`Promise { <pending> }`）を HTML にそのまま入れていた。
    画面の `wrapItems`・`elided` に `html` を足し、HTML に入れる所ではかっこをエスケープする（C++ の `pair<int, int>{…}` のような型名も同じく消えていたはず。5-4 で確かめる）
- 5-3 で決めること（見えたもの）：async 関数の止まった流れが、メモリのビューで「generator load (paused at yield, line 5)」と出る（await で止まった async 関数）。
  決まっていない Promise のヒープの箱は中身が空。Map のビューの書き方は `Map(1) { P{…}: 2 }`（本物は `=>`。5-4 で D-番号に当てる）

## 結果（5-3。2026-12-07、人のセッション）

- 画面の下書き（今の画面の写真と、案ごとの文字の下書き）を見て、田中さんが 3 つ（Promise の箱・Promise と流れを結ぶか・待ったままの書き方）を選んだ（決定 9・12）。
  直し方のはっきりした 3 つ（流れの箱の言葉・`yield*` の行・コールスタックの見出しの二重）は、そのまま直した
- 画面の側（`../JSVisualizer-multilang`）：言語プロファイルに省ける項目を 3 つ足した（`valueModel.boxCells`・`generatorFlows.words`・`flowEnd`）。
  特別なマスの印（鍵だけのマス・流れへの矢印のマス）は `../JSVisualizer-multilang/src/utils/box-cells.js`。どれも JS のプロファイルだけが使うので、ほかの言語の画面は変わらないはず（5-4 で確かめる）。
  コールスタックのビューの流れの見出しは、見出しと名前が同じなら重ねない（JS の流れは見出しが名前そのもの。「gen: count(3) · gen: count(3)」と出ていた）
- 画面を見て分かった、トレースの終わりの抜け（決定 10）と、`yield*` の行（決定 11）は、エンジンの側で直した。比べる道具は同期の部分の終わりを `syncEnd` で見分ける
- 例は `tests/adr-examples.test.js` の ADR-106 例 1〜3・`tests/engine-values.test.js`・`tests/engine-eval.test.js`、画面は `../JSVisualizer-multilang/tests/utils/js-flows.test.js`
- ~~まだ：async ジェネレーターの `next()` が返した Promise と流れは結んでいない~~ → **直した**（2026-12-08。ループの P5-002）：async ジェネレーターの `next()`・`return()`・`throw()` が返した Promise も、
  async 関数と同じく `describeValue` の `flow` がその async ジェネレーターの流れの番号（記録しないとき・async ジェネレーターでない物から呼んだときは `null`）。
  評価器は `async.js` の `linkPromiseFlow` で結ぶ（`async-generators.js` の `enqueue`）。例は `tests/engine-values.test.js`


## 結果（5-4。2026-12-07、人のセッション）

- **比べ方**：CppVisualizer の `check-siblings` は、比べる相手（前のタグ）にも今の JS のエンジンのバンドルを入れて比べるので、JS の画面の違い（エンジンの置き換え）は見えない。
  そこで JS は、相手をタグ `multilang-2026.12.05.2` の画面＋今の JS 版のエンジン（`../JSInterpreter` の master でバンドルを作る）にして、
  同じ取り込み（CppVisualizer の `scripts/lib/dom-capture.mjs`）で、組み込みサンプル・記事の題材の 49 本 × 5 つの時点 × 全タブを比べた（一時的なスクリプト。リポジトリには入れていない）。
  Python・Java・Go は `site-dom-compare.mjs` で比べた。ほかの言語の手元のビルドは stub に `describeValue`・`flowOf` がなくて落ちる（台帳 XR-036）ので、
  各リポジトリの HEAD の一時的な作業ツリーで stub に 2 つを足してビルドした（ほかのリポジトリのファイルは変えていない）
- **Python**：28 本すべて同じ
- **Java**：31 本のうち 2 本が違う。どれも意図した直し：`34_generics` の `Box<String>{…}` が、これまで HTML のタグとして `<String>` が消えていたのが正しく出る
  （5-2 の後に画面の `wrapItems`・`elided` を HTML でエスケープした、ccb5ae2。C++ の `pair<int, int>` と同じ）、`32_lambdas` の呼び出しツリーの引数が `{}` から `ƒ (a, b) -> a + b` に（決定 13 の `fmtArg`）
- **Go**：39 本のうち 4 本（`12_closure`・`40_generics`・`47_iterators`・`48_iter_pull`）が違う。どれも呼び出しツリーで、関数の引数・戻り値が `{}` から `ƒ counter.func1` などに（決定 13 の `fmtArg`）
- **JS**：49 本のうち 48 本が違い、すべて違いの一覧の D-007（関数の巻き上げ）・D-018〜D-022（画面で見える違い。differences.md の 3 節）に当たる。ブラウザのエラーはない。
  比べて見つけた新しく作った所の誤りは直した：文の全体の強調・Program の行（決定 13）、かっこで囲んだ式から始まる式の範囲が acorn と違い、式のビューの強調がかっこの途中から始まる
  （`parse.js` の `parenRange`。`tests/engine-parse.test.js` で acorn と範囲を比べる）、メソッドの中の `this`・クラスの中の名前（決定 14）、
  呼び出しツリーの `→ {}`（決定 13）、式のビューの宣言の前の `let` の欄が空（`../JSVisualizer-multilang/src/views/expr-trace/index.js` の `varCell`。「—」にした）
- **印の扱い**（田中さんが案 1 を選んだ）：CppVisualizer の印は、ほかの言語の画面が前のタグとまったく同じときだけ書けるので、意図した違いがあると書けない。
  そこで、このリポジトリに `scripts/check-siblings.mjs` を作り、**認めた違いの一覧**（`scripts/siblings-accepted.json`。前と後の表示のハッシュと理由）に
  載った違いだけなら印を書くようにした（HAR-005。CppVisualizer への写しは台帳 XR-038）。C++ も比べ、`36_map`・`43_templates` の `pair<int, string>`・`Stack<int>` が
  正しく出るようになった違い（Java と同じエスケープの直し）を一覧に入れた。一覧は JS 48 本・Go 4 本・Java 2 本・C++ 2 本

## 追記（2026-12-31、台帳 XR-076）：フレームに呼び出しの番号を付ける

- コールスタックのフレームに `callId`（呼び出しの番号。1 から）を足した。Python・Java・C/C++・Go・Rust のエンジンと同じ名前で、公開 API の JSON（`docs/library.md`）の `callId` も、JS だけ `null` だったのが番号になる
- 理由：組み込みから続けて呼ばれた呼び出し（`map`・`sort` のコールバック）は、間に浅いイベントがないので、深さだけでは画面が 1 つの呼び出しと数えていた
- ジェネレーターは、呼んだとき（引数を結ぶ）と本体（`next()` のたび）で同じ番号。本物が作る関数（書かない constructor・フィールドの初期化）にも番号を付ける
- 画面で変わる所は違いの一覧の D-027。例は `tests/engine-eval.test.js` の「XR-076」
