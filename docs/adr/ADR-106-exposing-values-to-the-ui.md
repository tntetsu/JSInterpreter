# ADR-106: 画面への出し方 — 値の見分けはエンジンの関数 `describeValue`・`flowOf` だけを通し、画面はエンジンの中に手を入れない

- ステータス: 採用（2026-12-07。Phase 5 の 5-1。流れと Promise の見せ方（5-3）はここに足す）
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

