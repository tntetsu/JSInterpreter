# 引継ぎの履歴（feature/js-lezer）

`docs/handoff.md` の「0. 最新」の古い分を、新しいものから順にここへ移す。

## 2026-12-27（「0. 最新」から移した、台帳 XR-063）

- **台帳 XR-063 を直した**（12-27。人のセッション）：`then`・`catch` に渡した普通の関数の `this` が、Promise の反応の記録になっていた（`async.js` の `reactionJob` が `r.handler(arg)` と呼んでいた）。`this` を undefined にして呼ぶ（strict でなければ `globalThis`）。`finally`・`queueMicrotask`・`new Promise` の関数・`Array.fromAsync`・タイマーなどは、前から本物と同じことを確かめた。例は `engine-eval.test.js`。**push・タグ・試しの公開まで済み**（12-27、田中さんの許可）：エンジンのタグ `multilang-lezer-2026.12.27`（8e60ac0。CI 成功）、preview 325bd83（画面は `multilang-2026.12.15` のまま。公開された bundle で直っていることを確かめた）。画面の題材（組み込みのサンプルと `web/samples` の JSON）93 本は `.12.15` とトレース・出力・humanStep がすべて同じ。4 つの言語の `INTERP_LEZER_REF` も `.12.27` に上げた（12-28 に完了。すべて push 済み・CI 成功：Go bb81c9d（run 52122563037）・Python dc2db72（run 52124250993）・Java a075e39（run 52126305113）・C++ 1c5f353（run 52129106098）。台帳 XR-037 も db087de まで push 済み）。この件の残りはない

## 2026-12-15（「0. 最新」から移した、段階 7 のループの項目）

- **P7-004 は済み**（12-15。ループ）：`structuredClone` を自前で写す（`structured-clone.js`。ホストのものは使わない：自前の Promise・ジェネレーターを写してしまう）。Map・Set・Date・RegExp・包み・循環・Error の類（名前で決まる・message・stack・cause）・transfer・写せない物の `DOMException`（`DataCloneError`。文面は V8 の書き方）。`DOMException` をグローバルに足した。README の表から名前を消し、例を足した。例は `engine-eval.test.js`。気づいた残り（項目にしていない）：`console.log(Object(2n))` が本物の `[BigInt: 2n]` でなく `BigInt {}`（inspect.js）。`arguments` の物は本物は写せない（`#<Object> could not be cloned.`）が、写す。`console` のような組み込みの関数を中に持つ物の文面は評価器のソースになる
- **P7-003 は済み**（12-15。ループ）：README（英・日）の「扱えない構文」（`with`・`import`・`export`）・「扱えるようになったもの」（新しい節。例と出力）・「実行時の制限」（名前の表・仮の時計・ステップ・深さ）を新しいエンジンに合わせた。`tests/docs.test.js` が、例をエンジンと本物で動かし、名前の表を `interpreter.js` の `UNSUPPORTED_*`・`BROWSER_GLOBALS` と照らす（B を足して表から名前を消したら README も直す）。人のセッションで：台帳 XR-057 を済みに（ループは台帳を変えない）。README のほかの所（テスト数 324・Features・Architecture など）は master の写しのまま（マージのときに書き換える）
- **P7-002 は済み**（12-15。ループ）：まだ用意していない名前を `UnsupportedError` に（`interpreter.js` の `UNSUPPORTED_GLOBALS`・`UNSUPPORTED_PROCESS`・`UNSUPPORTED_CONSOLE`）。
  本物にある名前はグローバルの物の「読むと投げる」getter（`typeof Proxy` も投げる。`in`・代入・同じ名前の宣言は本物どおり）、`document`・`window` の `typeof` は `'undefined'` のまま。決めたことは ADR-107 の A2。例は `engine-eval.test.js`。気づいた残り：`global`（Node の別名）・`navigator`・`WebAssembly`・`Blob`・`EventTarget` などは、まだ ReferenceError（表になかったので足していない）
- **P7-001 は済み**（12-15。ループ）：`Array.fromAsync` を自前の Promise とジョブの列で動かす（`async-generators.js` の `arrayFromAsync`・`async.js` の `startHostAsync`。`hostApply` の `own` で `.call`・`Reflect.apply` も）。
  本物（V8）は `next()` が投げた・拒否・物でない結果でも取り出し役を閉じてから拒否する（仕様と違う。本物に合わせた）。例は `engine-eval.test.js`。
  気づいた残り：閉じるときの `return()` が投げる・拒否すると、本物（Node 22.23）は返す Promise が決まらない（拒否なら終わらない。V8 の不具合とみられる）。新しいエンジンは仕様どおり元の例外で拒否し、エンジンだけのテストにした（違いの一覧には足していない。田中さんが見る）。ヒアドキュメントの中の `//` をループの hook が外のスクリプトと読んで 2 回止めた（書き込みは Edit で回避）

## 2026-12-15（「0. 最新」から移した、12-08 のループの項目）

- **P5-013 は済み**（12-08。ループ）：`console.log('%s', o)` の物を本物（Node の `hasBuiltInToString`）と同じに（`inspect.js` の `format`）。
  Symbol.toPrimitive・自分の toString・利用者のクラスの toString を持つ物は `stringOf`（String(o)）、組み込みは深さ 0 の inspect（`{ a: [Object] }`）。例は `engine-eval.test.js`
- **P5-012 は済み**（12-08。ループ）：ジェネレーター・async の関数の中のクラスの計算したフィールド名（`[yield 1] = 1`・`[await 1] = 1`）を通す（`parse.js` の `PropertyDeclaration`：
  「=」の後の初期値だけを別の関数の ctx にし、名前の所は外の ctx）。評価器は直さずに本物と同じ値・変数の状態の変化（`engine-eval.test.js`）

## 2026-12-08（Phase 5（画面に載せる）を閉じた。次は Phase 6（学期後）までの間の残り）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜5・段階 L は済み（ADR-101〜106）。違いの一覧は [differences.md](differences.md)（D-001〜022。D-018〜022 は画面で見える違い）
- **Phase 5 は済み**：報告書 [phase5-report.md](phase5-report.md)。5-4 までの経緯は [handoff-history.md](handoff-history.md)
  - 画面の作業ブランチの JS の画面は新しいエンジンで動く。6 つの言語の画面を前のタグと比べ、認めていない違いは 0（印 `.harness/siblings.json`。HAR-005）
  - タグ：画面 `multilang-2026.12.07`（109481c）・エンジン `multilang-lezer-2026.12.07`（9afa0b3）。12-07 に push した（田中さんの許可）。
    2 つのタグだけの作業ツリーで、エンジンの `npm ci` → 画面の `npm ci`・`build:interp` が通ることを確かめた
  - **試しの公開**（12-07、田中さんの許可）：公開リポジトリ `tntetsu/JSVisualizer-preview`（手元は `../JSVisualizer-preview`）を作り、<https://tntetsu.github.io/JSVisualizer-preview/> に出した。
    画面のソースは持たず、`deploy.yml` が 3 つのタグ（画面・エンジン・master `multilang-master-2026.11.25.2`）を取ってビルドする。出す版を変えるときは、その `env` のタグを書き換えて push する。
    授業の JSVisualizer・JSInterpreter の Pages は変えていない。学期後のマージ（XR-001）の後に消すかを決める
  - 台帳 XR-037（ほかの言語の CI がタグを上げるときの手当て）にタグ名を書いた。タグを上げるかは各リポジトリのセッションで
- **画面のサンプル**（12-07、田中さんの依頼）：画面の作業ブランチに、グループ「Generators / Async」の 7 本を足した（ddba05a。push 済み。
  ジェネレーター・`yield*`・async／await・イベントループの順・`Promise.all`／`race`・async の try／catch・async ジェネレーター。どれも本物と出力が同じ。画面のテスト 257 件）。
  エンジンの 34a7cc4（ループの項目）も push 済み
- **サンプルのタグと公開の更新**（12-07、田中さんの許可）：前のタグにないサンプルを比べられるよう `check-siblings` を直した（5adc4a1。HAR-005 に追記）。
  6 つの言語を `multilang-2026.12.07` と比べて違い 0 本（JS 56 本＋新しい題材 7 本はページのエラーなし）で印を書き、画面 ddba05a にタグ `multilang-2026.12.07.2` を付けて push した。
  公開（JSVisualizer-preview 806d613）の `VISUALIZER_REF` を上げて push し、公開されたページで新しいグループが選べて動くことを確かめた（エンジンのタグは `multilang-lezer-2026.12.07` のまま）
- **ヒートマップの直し**（12-07、田中さんの依頼。画面 fd20c7d は push 済み、ef5ce2e・bebc727 は**まだ push していない**。タグはまだ）：
  幅が変わったら連結線を描き直す（ResizeObserver）。流れがあるとき、線と点は実行した所を濃く・まだの所を薄く。1 本の折れ線は試して取りやめ（`JOIN_FLOWS = false`）。
  文の実行が呼び出し・await で途切れて戻ってきたら、その時刻にもドットを置き（`buildExecRows` の区切り）、同じ文の実行のドットを点線で結ぶ（今の位置が左へ戻らない。`heatmapModel`）。
  回数は行の実行のまま（行に書いた関数の本体ごと。行を分けても値が変わらないように。田中さんの決定）。画面のテスト 265 件
- **メモリのビューの流れの箱**（12-07、田中さんの決定。画面 171f24a。**まだ push していない**）：JS・Python のジェネレーター・async 関数の箱を、動いている間も HEAP に置き（「実行中・変数はスタックの枠にある」）、
  スタックのその流れの一番下の枠の見出しから矢印を引く（`runningFlows`。言語プロファイルの `generatorFlows` を持つ言語だけ。Go は変えない）。画面のテスト 269 件。Python は PyVisualizer の手元のビルドで見て確かめた。
  Go のゴルーチン（実際は止まってもスタックがその場に残る）は、台帳 XR-039 で GoVisualizer に回した（e16c520。まだ push していない）
  - **タグと公開の更新の途中**（12-07、田中さんの許可）：画面 171f24a・エンジン a6e0dc9・台帳 e16c520 まで push した。
    `check-siblings`（相手 `multilang-2026.12.07.2`）を流したら、6 つの言語のすべての題材が違った（ヒートマップの戻ってきた所のドットは意図どおり）。
    ところが、画面の作業ツリーに**別のセッション（台帳 XR-039 を進める Go のセッション）のコミットしていない変更**（`../JSVisualizer-multilang/` の `i18n.js`・`memory-view/index.js`・`style.css`。
    ゴルーチンごとのスタックの列）があり、比べに混ざっていた。GoVisualizer にも未コミットの変更がある。**タグは付けずに止めた**（12-07）。ほかのセッションの変更には触っていない。
    **田中さんの決定（12-07）：Go のセッションが画面の変更をコミットするのを待つ**。それまで画面の作業ツリーに触らない。コミットされたら、両方の変更を入れて `check-siblings` → 違いを読んで `--accept` → 流し直して印 → タグ `multilang-2026.12.07.3`（日が変われば、その日の名前）→ preview の `VISUALIZER_REF`
  - **Go のセッションがコミットした**（12-07。画面 48ea7e0（Go のセッションが push した。タグは付けていない）・GoVisualizer 56e0c41。どちらの作業ツリーもきれい）。
    `check-siblings --base multilang-2026.12.07.2` を流し始めた（ログは流したセッションのスクラッチ）。
    結果：6 つの言語のすべての題材が違ったが、中身は予想どおり。ヒートマップはすべての題材の 5 時点（bebc727）。メモリは JS のジェネレーター・async の 6 本と Python の `28_generators`（171f24a）、
    Go のゴルーチン・`iter.Pull` の 7 本（48ea7e0）だけ。言語ごとに `--accept`（理由はそのコミット）で一覧に入れ、流し直して印を書いた（認めていない違い 0。一覧は 2d0ce7d）。
  - **済み（12-07、田中さんの許可）**：画面 48ea7e0 にタグ `multilang-2026.12.07.3` を付けて push した。preview の `VISUALIZER_REF` を `.3` に上げて push し（10d34f4）、
    Pages のビルドが通り、公開ページにエラーがなく、ジェネレーターの題材が選べることを確かめた（エンジンのタグは `multilang-lezer-2026.12.07` のまま）。
    **田中さんから Go のセッションに、タグができたことを伝えてもらう**（向こうは CI の参照を上げて Go と台帳を push する）
  - **Go のセッションは、画面のタグ `multilang-2026.12.07.3` を待っている**：タグができたら、Go の CI の参照（共通コア `multilang-core-2026.12.07`・画面 `.3`）を上げ、
    XR-037 の JS のエンジン（`multilang-lezer-2026.12.07`）の `npm ci` を足して、Go と台帳を push する。**タグを付けたら田中さんに伝え、Go のセッションに知らせてもらう**
  - 共通コアに新しいタグ `multilang-core-2026.12.07`（840f471。flowStacks と、写しの共有の直し：古い写しを共有しない）ができた。
    このリポジトリの `src/core/` は e4655a2 のまま（エンジンのタグも同じ）。**JS でも同じ不具合が起きていた**（12-07 に試した）：
    クロージャが持つ物（`make()` の中の `outer = { inner }`）や止まっていたジェネレーターのローカル変数の物が、見えない間に中の `inner` だけ書き換わると、
    後で見えたとき `outer.inner.v` が古い値で出る（同じイベントの `inner.v` は今の値）。今のコアで 14〜15 イベント、840f471 のコアにすると 0。
    840f471 のコアで `npm test` は、ループの hook のテスト 2 件（作業ツリーをスクラッチに置いたせい。元の場所では通る）のほかは通った。
  - **取り込んだ（12-07、田中さんの決定）**：`multilang-core-2026.12.07` を merge（91da654）。`tests/engine-values.test.js` に、クロージャ・ジェネレーターで
    `outer.inner` と変数 `inner` が同じ写しかの確かめを足した（前のコアで落ちる）。`npm test`・coverage・わざと壊す確認（mutation）は通った。
    画面の JS の題材 58 本は、前のコアと新しいコアで変数の写しがすべて同じ（直しが効く場面が題材にない）なので、check-siblings は流し直していない
    （check-siblings は相手にも今のエンジンを入れるので、エンジンの違いはもともと見えない）。
    エンジンのタグ `multilang-lezer-2026.12.07.2`（91da654）を push。2 つのタグだけの作業ツリーでビルドが通ることを確かめた。
    preview の `ENGINE_REF` を上げて push（532e316）、Pages のビルドと公開ページを確かめた。
    台帳 XR-037 に新しいタグ名を書いてコミットした（5682584。**台帳は push していない**：Go のセッションのまだ push していないコミットがあるので、Go のセッションが一緒に push する）。
    田中さんが Go のセッションに、画面 `.3` とエンジン `multilang-lezer-2026.12.07.2` の両方を伝えた（12-07）。この件でこのセッションに残る作業はない
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼
- **ループ P5-001 は直しができたが、コミットできずに人に返した**（12-08。[loops/inbox.md](loops/inbox.md)。台帳の README が古く、コミットの hook が止めた。作業ツリーに残した）：async ジェネレーターの中の `yield*` を作った（`asyncYieldDelegate`。D-013 から外した）。本物（V8）の癖に合わせた所：取り出せない物は `undefined is not a function`、
  `return(v)` の v の拒否は内側の `next` へ渡す、内側に `return` がなければ v をもう一度待つ、同期の包みの `throw` がなければ閉じずに拒否。外側の止まった行・待つ行は `yield*` の行（`AwaitSignal` にも `loc`）
  - 人とのセッション（12-08）：田中さんの依頼で起動（`--items 1`。記録 0047・コミット 5167150。費用 2.02 ドル）。台帳はきれいで push 済み、古いのは GoVisualizer のセッションの b736fd7（XR-032 を済みにしたが一覧を作り直していない）だけ。
    **田中さんの了承で片付けた**：① 台帳の一覧を作り直してコミットした（6067685。台帳は push していない）② P5-001 の差分を読んで確かめ、inbox の項目を済みにしてコミットした。
    このリポジトリの 5167150 と P5-001 のコミット（6b0b5b4）は 12-08 に push した（田中さんの許可）。台帳の 6067685 は push していない。12-08 に田中さんの依頼で `--items 8 --hours 3` で起動した
  - **ループ（12-08、`--items 8 --hours 3`）**：P5-002〜008 は済み（記録 0048〜0054）。P5-009 は人に返した（CppVisualizer に HAR-039 が増え、文書のテストが落ちた）。
    人のセッションで片付けた：HAR-039 はこちらの HAR-005 の写し戻しで、写すものはない。印を Cpp-HAR-039 に上げ、P5-009（テストだけ）をコミットした。
    **P5 の項目はすべて済み**。ループの 0047〜0055 と P5 のコミットは、まだ push していない（田中さんに聞く）
- **ループ P5-002〜004 は済み**（12-08）：P5-002 は async ジェネレーターの `next()`・`return()`・`throw()` が返した Promise の `describeValue` の `flow` が、その流れの番号（`linkPromiseFlow`。ADR-106 の結果（5-3））。
  P5-003 は「人」の単位の停止点の残り：ジョブから呼んだ式本体のコールバック（`p.then(v => console.log(v))`）の本体の始まりと終わり（`addJobBodies`）、流れを再開した所の呼んだ側の callDepth を記録器に残し（`EngineRecorder.resumes`）、流れごとの計算で数え直す（`g(await x)` の g の本体で止まる）。気づいた残り（項目にしていない）：同期の `[1].forEach(v =>\n console.log(v))` は、本体が呼び出しだと共通コアの計算で中に止まらない（共通コアの (A)(B) は内側の呼び出しを先に積む）。P5-004 は比べる道具のエンジンの側（`state-changes.js`。本物の側は直す所がなかった）：本物（V8）は for…of・for…in の見出しで let・const の左を未初期化と見せる・async ジェネレーターの閉じかっこで止まらない・ジョブで再開した呼び出しは次の止まる所までフレームを入れ替えない。P4-007 で外した形を `27_async_generators.js` に戻した（ADR-105 の結果）。気づいた残り（項目にしていない）：ふつうの async 関数を同期で呼び、ジョブで再開した続き（`async function g() { let a = 1; await null; a = 2; } g();`）は、エンジンの側だけが新しいフレームにして `1:a=1` を二度出す（本物は同じフレーム）。V8 は、ループの本体のブロックの const を、再開した後の新しい回でも前の回の値で見せる（例では宣言をループの外に置いた）。**P5-005 も済み**：ジェネレーターの中の名前の `yield`（宣言・引数・分割代入・ラベル・アロー関数の引数・引数の既定値・エスケープ）を本物と同じ構文エラーに（`contextWords` の `generatorYield`・`yieldExpression`）。気づいた残り（項目にしていない）：ジェネレーターの中のクラスの `extends yield`（本物は strict の文面）・計算したフィールド名 `[yield 1] = 1`（本物は通す）。**P5-006 も済み**：constructor にできない修飾（`*`・`async`・`get`・`set`）を、Lezer の誤りがあるときも、それより前なら名前の所で出す（`badConstructor`。本物は名前を読んだ所で止まる）。**P5-007 も済み**：関数を投げた・拒否した値の文字列を関数のソースに（`host-errors.js` の `thrownFunctionText`。toString・Symbol.toPrimitive を変えた関数は除く）、捕まえなかった例外の行を stack に合わせた（`errors.js` の `uncaughtLoc`：同期は stack が書き換えられるデータなら投げた行、ジョブは作ったときの stack のままなら作った行。`delete e.stack` は行なし）。画面（`JSDebugger` の `ExecutionError` の `message`・`loc`）と比べる道具（`next-js.js` の `describeError`）の両方。気づいた残り（項目にしていない）：記録して動かすと、共通コアの `ExecutionError` が `String(cause)` で利用者の toString を呼ぶので、その中の console.log が出力に 1 回多く出る。**P5-008 も済み**：配列の join・toString（`[f].join()`・`String([f])`・`` `${[f]}` ``・`'' + [f]`）を評価器が自前で動かし（`host-errors.js` の `arrayJoin`。循環は空・配列でない物はホストのまま）、`console.log('%s', f)` は `stringOf`（関数のソース）。気づいた残り（項目にしていない）：自分の toString を持つ物の `%s`（本物は `String(o)`。Node の hasBuiltInToString）・`toLocaleString`・`'a'.concat(f)` などほかの組み込みの中はホストのソースのまま。**P5-009 も済み**（直す所はなかった。P2-106 の自分のプロパティで、すでに本物と同じ）：strict でない関数の `%o`・`console.dir(f, { showHidden: true })` の `[arguments]: null, [caller]: null`、`extends null` のクラスとその物・クラスの inspect を、`tests/engine-inspect.test.js`（vm で作った strict でない関数・fnInfo でクラスと答えたホストのクラスを util.inspect と比べる）と `tests/engine-eval.test.js` の `same` に足した。**ただしコミットできずに人に返した**（[loops/inbox.md](loops/inbox.md)。CppVisualizer に HAR-039 が増え、`tests/docs.test.js` の印のテストが落ちる。作業ツリーに残した）。コミットしていない変更：`tests/engine-inspect.test.js`・`tests/engine-eval.test.js`・`docs/progress.md`・`docs/handoff.md`・`docs/loops/inbox.md`。push はしていない。確かめ：node:test は印のテスト 1 本だけ落ちる・jest 321 本と mutation（印 ok）は通った・coverage は同じテストで落ちて印なし。**田中さんの確認待ち**：HAR-039 を読んで写し印を上げる → coverage を流し直す → この変更をコミット（inbox の項目を「済み」に）

### 次にやること

1. **Phase 6（違いを選ぶ・マージ）は学期後（2027-02〜）**。田中さんが違いの一覧から 1 件ずつ選ぶ（台帳 XR-001）
2. **ループの項目 P5-001〜009 を作った**（12-07、田中さんの依頼。[progress.md](progress.md) の「Phase 5 の後の残り」）。起動は田中さんの依頼で（`node scripts/loop.mjs --items N`）。
   P5-002（async ジェネレーターの `next()` の Promise と流れを結ぶ）は、ADR-106 の決定 9 と同じ形にする案で項目にした（田中さんが外すなら起動の前に消す）。
   項目にしなかったもの（共通コア・PyVisualizer・`fromTrace`・`with`／`eval`／`Function`・ブラウザごとの文面）は progress.md のその節の頭
3. **済み（12-07）**：PyVisualizer（main 9934c62）にも、P3-005 の停止点の抜け（ほかの流れのループの範囲で余分に止まる・再開した深さが違うとループの条件に止まらない）と、`yield from` の外側の流れの行（決定 11 と同じ）の 3 つがあった。台帳 XR-040 に立てた（ec113e6。台帳は push していない。直すのは PyVisualizer のセッション。田中さんが 12-08 に伝えた）

## 2026-12-07（Phase 5 の 5-5（タグ）で、画面とエンジンにタグを付けて push した。次は 5-6（閉じる））

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。違いの一覧は [differences.md](differences.md)（D-001〜022。D-018〜022 は画面で見える違い）
- **Phase 5 の段取りは [phase5-plan.md](phase5-plan.md)**、決定は [ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)。5-0〜5-3 は済み（5-3 は [handoff-history.md](handoff-history.md)）。
  エンジン 65e9642・画面 5536974 まで push した（12-07、田中さんの許可）
- **5-4 を比べ終えた**（人のセッション、12-07。ADR-106 の「結果（5-4）」）：
  - Python 28 本は同じ。Java 2 本・Go 4 本は意図した直しの分だけ違う（`<String>` のエスケープ・呼び出しツリーの関数を `ƒ 名前` に）。台帳 XR-037 に書いた
  - JS は相手を今の JS 版のエンジンにして 49 本を比べ、48 本の違いはすべて D-007・D-018〜022 に当たる。比べ方の一時的なスクリプトはリポジトリに入れていない
  - 比べて見つけた誤りを直した：文の全体の強調と Program の行（決定 13）、かっこの式の範囲（`parse.js` の `parenRange`）、メソッドの中の `this`・クラスの中の名前（決定 14）、
    画面の呼び出しツリーの `→ {}`（`fmtArg`）・式のビューの宣言の前の `let`（`varCell`）
  - ほかの言語の手元のビルドは stub の名前が足りず落ちる（台帳 XR-036）ので、一時的な作業ツリーで stub に足して比べた（ほかのリポジトリは変えていない）
  - 確かめたこと：エンジン `npm test`（node:test 248 件・jest 317 件）・`coverage:check`、画面 250 件。わざと壊す確認（mutation）：変わった 32 通りすべてをテストが見つけた
  - エンジン 9125b83・画面 109481c まで push した（12-07、田中さんの許可）。台帳の XR-036・037 も、別のセッションの 0e6f73c ごと push した（田中さんの許可）
- **印の扱い（田中さんが案 1 を選んだ。HAR-005）**：このリポジトリに `scripts/check-siblings.mjs` を作った（CppVisualizer の道具はあちらのセッションで変える決まり。写しは台帳 XR-038）。
  6 つの言語（JS・Python・Java・C・C++・Go）を前のタグと比べ、違いがすべて認めた違いの一覧 `scripts/siblings-accepted.json`（前と後の表示のハッシュと理由）に載っていれば印を書く。
  一覧は JS 48・Go 4・Java 2・C++ 2 本（C++ の `pair<int, string>`・`Stack<int>` はエスケープの直し）。印の対象に、エンジンと一覧も入れた（`harness-stamp.mjs` の `also`）
  - 言語を選ばずに流し直し、認めていない違い 0 で印を書いた（C 26・Python 28 本は同じ）。エンジン 9afa0b3・台帳 2b7469c（XR-038）まで push した（12-07、田中さんの許可）
- **5-5（タグ）**（12-07）：印 siblings が今のソースと合うことを確かめ（`harness-stamp.mjs check siblings`）、2 つのタグを付けた（注釈付き。エンジン a2c1846・台帳 577cf96 と一緒に push した。12-07、田中さんの許可）：
  - 画面 `multilang-2026.12.07`（109481c。hook が印を照らし合わせて通した）
  - エンジン `multilang-lezer-2026.12.07`（9afa0b3。ほかの言語の CI が `../JSInterpreter-lezer` に取る相手。台帳 XR-037。既存の `multilang-core-*`・`multilang-master-*` にそろえた名前）
  - 2 つのタグのきれいな作業ツリーで、エンジンの `npm ci` → 画面の `npm ci`・`build:interp` が通ることを確かめた（XR-037 の手当てのとおり）
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼

### 次にやること

1. 5-6（閉じる）：報告書 `phase5-report.md`・開発計画・CLAUDE.md・引継ぎ
2. 残り（項目にしていない）：async ジェネレーターの `next()` が返した Promise と流れを結ぶか（5-3 の「まだ」）・async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・P4-007 の道具・
   ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」。記録の写しを深さに比例しない形にする（共通コア）
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る。PyVisualizer の `yield from` で止まった外側の流れの行（決定 11 と同じ抜け）も見る（あれば台帳に XR を立てる）

## 2026-12-07（Phase 5 の 5-3（流れと Promise の見せ方）を済ませた時点。エンジン 65e9642・画面 5536974 まで push した）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。比べる道具は `tests/tools/`・`npm run compare`、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 5 の段取りは [phase5-plan.md](phase5-plan.md)**、決定は [ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)。5-0〜5-2 は済み（5-2 と画面を目で見た分は [handoff-history.md](handoff-history.md)）。
  エンジン 3cba075・画面 ccb5ae2 まで push した（12-07、田中さんの許可）
- **5-3 を済ませた**（人のセッション、12-07）。田中さんが画面の下書きを見て選んだ（ADR-106 の決定 9・12）：Promise の箱は本物の console.log 風（`<pending>`）、
  async 関数の Promise と止まっている流れの箱を矢印で結ぶ、await で待ったまま終わった流れは「待ったまま終わった」（リークと書かない）。そのまま直したもの：
  - 流れの箱の言葉は種類ごと（「async 関数 load（5 行目の await で待っている）」）。コールスタックのビューの見出しの二重（「gen: count(3) · gen: count(3)」）
  - **最後のイベントは、いつも main の Program の exit**（決定 10。イベントループを Program の exit の前に回す。それまでは最後のステップが流れの中で、流れの最後の状態が記録されなかった）。
    比べる道具は同期の部分の終わりを `JSDebugger.syncEnd` で見分ける
  - `yield*` で止まった外側の流れの行を `yield*` の行に（決定 11。`EngineRecorder.switchFlow`。共通コアは変えない）
  - 画面（`../JSVisualizer-multilang`）：言語プロファイルの省ける項目 `valueModel.boxCells`・`generatorFlows.words`・`flowEnd`、特別なマスの印 `../JSVisualizer-multilang/src/utils/box-cells.js`（JS だけが使う）。245 件すべて通る
  - 確かめたこと：エンジン `npm test`（node:test 245 件・jest 317 件）・`coverage:check`。わざと壊す確認（mutation）：変わった 39 通りすべてをテストが見つけた。画面は Playwright で目で見た（ADR-106 の「結果（5-3）」）
  - **両方のリポジトリでコミットした（push はまだ）**。コミットの番号は `git log` の最新（エンジン「feat(engine): Phase 5 の 5-3」、画面「feat(view): …5-3」）
- CppVisualizer の HAR-038（5-2 の a88ca48 で、ほかの言語の画面の JS の stub のビルドが落ちる）：Python・Java・Go の分は**台帳 XR-036**（台帳の README は CppVisualizer のセッションの変更と混ざっているので、コミットしていない）
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

## 2026-12-07（Phase 5 の 5-2（画面をつなぐ）と、画面を目で見て直した時点。3cba075・画面の ccb5ae2 まで push した）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。比べる道具は `tests/tools/`・`npm run compare`、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 5 の段取りは [phase5-plan.md](phase5-plan.md)**、決定は [ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)。5-0：今の JS 版は**置き換える**、JS の画面の違いはすべて D-番号に当てる
- **5-1（エンジンの出し口）は済み**：`src/engine/values.js` の `describeValue`・`flowOf`。34bdc83・a6d17e0 まで push した（田中さんの許可）。中身は [handoff-history.md](handoff-history.md) の「5-1 を済ませた時点」
- **5-2（画面をつなぐ）を済ませた**（人のセッション、12-07）：
  - 画面の作業ブランチ `../JSVisualizer-multilang`：**a88ca48 でコミットした（push はまだ）**。`build:interp` は新しいエンジン、JS の言語プロファイルは `describeValue`・`flowOf` で書き直し、
    共有の部品に省ける `valueModel.otherText` を足した（持たない言語は従来どおり）。テストの 6 つは画面と同じバンドルを読む（それまで組み込みサンプルも今の JS 版で確かめていた）。237 件すべて通る
  - このリポジトリ：捕まえなかった実行時エラーの `ExecutionError` に場所 `loc` を付けた（ADR-106 の決定 6）。
    **記録するときの呼び出しの深さの上限を 1,000 段にした**（ADR-106 の決定 7・D-005。田中さんの決定。記録の時間が深さの 2 乗で増え、3,000 段の終わらない再帰で画面が約 27 秒固まった。根本の対策は共通コアの写しで、まだ）
  - Cpp-HAR-037 を写した（わざと壊す確認のテストをプロセスグループごと止める。`spawnGroup`・`killGroup`。台帳 XR-035 に進み具合の 1 行を足した。XR-035 のファイルは CppVisualizer のセッションがまだコミットしていないので、こちらはコミットしていない）
  - 確かめたこと：`npm test` は通る（node:test 239 件・jest 317 件）。`coverage:check` は通る（行 99.9%・分岐 97.9%）。わざと壊す確認（mutation）は変わった 52 通りすべてをテストが見つけた
  - このリポジトリの 5-2 の分は 2a2d83d でコミットした（push はまだ）
- **画面を目で見た**（12-07、田中さんの許可で Playwright の Chromium。中身は ADR-106 の「結果（画面を目で見た）」）。テストで見えていなかった誤りを 3 つ直した：
  - エンジン：ブラウザ向けにまとめると `Promise3 [Promise] { 42 }` と出た（組み込み 4 つの名前を明示。ADR-106 の決定 5）。Set・Map の中の同じ物が別の写しになり、メモリのビューで 2 つの箱に見えた（`EngineRecorder`・`relinkHostCopies`。決定 8）
  - 画面：決まっていない Promise が `Promise { }`（`<pending>` が HTML のタグとして消えた）。共有の部品 `wrapItems`・`elided` に `html` を足した（C++ の `pair<int, int>{…}` も同じだったはず）
  - 3 つの直しはコミットした（エンジン 3380ea1・画面 ccb5ae2。push はまだ。テストは通った：エンジン node:test・jest、画面 239 件。わざと壊す確認（mutation）は変わった 28 通りすべて見つかった）
- CppVisualizer の HAR-038 は 5-2 の a88ca48 が原因（ほかの言語の画面の JS の stub に `describeValue`・`flowOf` がない）。Cpp は直した。Python・Java・Go の分を**台帳 XR-036** に載せた（台帳の README は CppVisualizer のセッションの変更と混ざっているので、コミットしていない）
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. **5-3（流れと Promise の見せ方）**：async 関数・async ジェネレーターの流れの箱と、Promise の印の見せ方を画面の下書きで決めて ADR-106 に足す（async 関数の流れと返した Promise を結ぶか、`yield*` で止まった外側の流れの行、async ジェネレーターが終わりで止まったままのときに「リーク」と書かないか）。画面を見て分かったこと：async 関数の流れが「generator load (paused at yield, …)」と出る・決まっていない Promise のヒープの箱が空
2. **5-4（比べる）**：Map のビューの書き方 `Map(1) { P{…}: 2 }`（本物は `=>`）も D-番号に当てる。CppVisualizer の `check-siblings --all`。この道具は比べる相手にも今のバンドルを使うので、JS の比べは相手を今の JS 版のエンジン（`../JSInterpreter`）で作る手当てが要る。JS の画面の違いはすべて D-番号に当てる
3. 5-5（タグ）の前に：ほかの言語の CI はこの作業ブランチのタグで `npm run build:interp` を動かすので、新しいタグに上げるときは `../JSInterpreter-lezer` も取ってくる必要がある。台帳に XR を立てる
4. 残り（項目にしていない。Phase 4 の報告書の 4 節）：async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・P4-007 の道具・
   ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」。記録の写しを深さに比例しない形にする（共通コア）
5. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る（あれば台帳に XR を立てる）

## 2026-12-07（Phase 5 の 5-1（エンジンの出し口）を済ませた時点。34bdc83・a6d17e0 まで push した）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。Phase 4 までの中身は [phase4-report.md](phase4-report.md) と [handoff-history.md](handoff-history.md)。
  比べる道具は `tests/tools/`・`npm run compare`（219 本中 218 本が本物と同じ。残りは D-006）、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 5 の段取りは [phase5-plan.md](phase5-plan.md)**。5-0（田中さんの決定）：A は今の JS 版を**置き換える**、B は JS の画面の違いをすべて D-番号に当てる
- **5-1 を済ませた**（人のセッション、12-07。田中さんの依頼）：[ADR-106](adr/ADR-106-exposing-values-to-the-ui.md)（画面への出し方）。
  `src/engine/values.js` の `describeValue(v)`（トレースの値の種類と欄：関数・クラス・ジェネレーター・Promise・Accessor・Map・Set など）と `flowOf(v)`（ジェネレーター・async ジェネレーターの流れの番号）を、
  `src/engine/debugger.js`（バンドルの入口）から出す。画面はこの 2 つだけで値を見分け、エンジンの中（`WeakMap`）に手を入れない。写しの印（Promise・Accessor）は形でなく一覧で見分ける。
  ブラウザ向けに esbuild でまとめたものでも同じ答えになることをテストで確かめる（`tests/engine-values.test.js`）
- 「利用者のコードを動かさない」の例で、エンジンの誤りを 3 つ直した（Phase 2 から）：写しが `get [Symbol.toStringTag]()` を呼んでいた・クラスのフィールドの初期化とエラーの文面が `static get name()` を呼んでいた・
  `console.log.name` が空だった（比べる道具の本物の側も差し替えで空にしていたので両方直した。道具が変わったので本物の答えのキャッシュは作り直しになった）。
  キャッシュを作り直して出た、本物の時間で揺れるタイマーの例（3 ms と 2 ms）は、差を広げた
- 確かめたこと：`npm test`・`coverage:check`（行 99.9%・分岐 97.9%）・わざと壊す確認（mutation）（変わった 20 通りと、ADR-106 の約束を壊す 5 通りを足した 9 通り。すべてテストが見つけた）。**34bdc83 でコミットした（push はまだ。するときは田中さんの許可を取る）**
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. **5-2（画面をつなぐ）**：`../JSVisualizer-multilang` で、`build:interp` を新しいエンジン（`src/engine/debugger.js`。このリポジトリの作業ツリー）に向け、画面の言語プロファイル（`../JSVisualizer-multilang/src/lang/javascript.js`）の `valueModel` を
   `describeValue`・`flowOf` で書き直す。`__type__` に頼る画面の 9 つのファイル（一覧は [phase5-plan.md](phase5-plan.md) の 1 節）を言語プロファイルを通す形に直す（ほかの言語の画面を変えない）。
   値の見分けを 1 つずつ（関数 → クラス・インスタンス → Map・Set → ジェネレーター → Promise）通して、画面で確かめながら進める。画面の作業ブランチは共有の土台なので人とのセッションで
2. 5-3（流れと Promise の見せ方。async 関数の流れと返した Promise を結ぶか、`yield*` で止まった外側の流れの行）は、画面の下書きを見てから決めて ADR-106 に足す
3. 残り（項目にしていない。Phase 4 の報告書の 4 節）：async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・本物の側の道具が async ジェネレーターの中で止まらない所（P4-007）・
   ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）
4. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る（あれば台帳に XR を立てる）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）

## 2026-12-07（Phase 4 を閉じ、CI を直した時点。Phase 5 の段取りを作り、5-0 を田中さんが決めた）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜4・段階 L は済み（ADR-101〜105）。Phase 4 の中身は [phase4-report.md](phase4-report.md) と [handoff-history.md](handoff-history.md) の「Phase 4 を閉じた時点」。
  比べる道具は `tests/tools/`・`npm run compare`（**219 本中 218 本が本物と同じ**。残りは D-006。まだ一覧にない違い 0）、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 4 を閉じた**（人のセッション、12-07。田中さんの依頼）：報告書 [phase4-report.md](phase4-report.md)・開発計画の表（4 は済み）・CLAUDE.md のステータス・
  ADR-105 の決定 7 の文言（ジョブから出た例外は作った行。P4-004）と「結果（Phase 4 を閉じた時点）」。**閉じるコミット a686a47 まで push した**（田中さんの許可）
- ループの 11〜13 回目（記録 0040〜0046）で P4-001〜007 を済ませた（約 236 分・約 14.6 ドル。人に返したのは P4-004・P4-005 の 2 回で、どちらも確認の時間が原因）
- **CI が 12-05 の 732539e から 18 回落ち続けていたのを直した**（HAR-004。CppVisualizer のセッションの指摘、12-07）：`tests/.cache/`（生成物）を指す文書のテストと、P2-108。
  P2-108 は、CI の `coverage:check` で本物を動かす子が `NODE_V8_COVERAGE` を受け継ぎ、V8 が文面を変えていた（手元はキャッシュが隠した）。子には空の値で渡す（`node-oracle.js` の `childEnv`）。
  キャッシュを作り直したら出た、本物の時間で揺れる P4-001 の例も直した。本物の Node の版は `.node-version`（22.23.1）で決める（CI・`npm run doctor`・`tests/docs.test.js`）。
  わざと壊す確認（mutation）が SIGKILL で残した `/tmp/jsl-mutation-*` 18 個を片付け、起動のときに前の回の残りを片付けるようにした。**cd2e0ac まで push し、CI は通った**（47736296209。田中さんの許可）
- **わざと壊す確認（mutation）**：HAR-003（比べるテストを記録しないで動かす。`engine-eval.test.js` 500 秒 → 19 秒）と、Cpp-HAR-036 の写し（台帳 XR-034。ふだんは壊すファイルかテストのファイルが変わった通りだけ、
  全部 `-- --all` は高々 1 日 1 回人の手で。1 日たったら SessionStart の hook が知らせる）。P4-006 は 12 分で済んだ（P4-001・P4-002 は 40 分前後）
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. **Phase 5（画面に載せる）は、田中さんが別のセッションで始める**（12-07）。**段取りは [phase5-plan.md](phase5-plan.md)**（12-07 に作った。3 節の A・B は決まった：A は今の JS 版を**置き換える**、B は JS の画面の違いをすべて違いの一覧の D-番号に当てる。次は 5-1（エンジンの出し口））：JSVisualizer の作業ブランチの JS の言語プロファイルを新しいエンジンに替える（`JSDebugger` と同じ API）。人とのセッションで進める（共有の土台）。
   流れ（ジェネレーター・async 関数・async ジェネレーター）を画面に出す所（`valueModel.flowOf`・止まっている流れの箱）と Promise の印の見せ方を決める。終わりの条件は `check-siblings --all`。始める前に、開発計画の Phase 5 の行と JSVisualizer の作業ブランチの今を読む
2. 残り（項目にしていない。報告書の 4 節）：async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・本物の側の道具が async ジェネレーターの中で止まらない所（P4-007）・
   `yield*` で止まった外側の流れの行（Phase 5 の画面の前に決める）・ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る（あれば台帳に XR を立てる）
4. ほかの言語が共通コアのタグを上げるときは、何もしなくてよい（XR-033 の誤りは JS だけに出る）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）

## 2026-12-07（Phase 4 を閉じた時点。P4-001〜007 は済み。HAR-003・Cpp-HAR-036 の写しで、わざと壊す確認（mutation）を変わった通りだけ流す形にした。次は Phase 5）
### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜3・段階 L は済み（ADR-101〜104）。Phase 3 の中身は [phase3-report.md](phase3-report.md) と [handoff-history.md](handoff-history.md) の「Phase 3 を閉じた時点」。
  比べる道具は `tests/tools/`・`npm run compare`（217 本中、新しい JS 版 214 本が本物と同じ。残りは D-013 の async 2 本・D-006）、違いの一覧は [differences.md](differences.md)（D-001〜017）
- **Phase 4（async／await）の設計 [ADR-105](adr/ADR-105-async-await-and-jobs.md) を採用した**（人のセッション。★ の 4 点は田中さんが推奨の案に決めた）：
  自前の `Promise` と自前のジョブの列（マイクロタスク・タイマー）・**仮の時計**（0 ms は 1 ms、同じ時刻は作った順）・async 関数は 1 呼び出し 1 Trampoline で `await` は PAUSE・
  **async 関数の呼び出しを流れ `async: load()` にする**（`await` で `waiting`）・**捕まえなかった拒否は本物の Node と同じくプログラムを止める**・**async ジェネレーターと `for await` も Phase 4 で**（最後の項目）。
  `process.nextTick`・`setImmediate` はまだ対応しない。本物の Node で確かめた順（`await` は 1 回分・thenable と Promise で解決した Promise は遅れる・タイマー）も ADR の背景に書いた
- 開発計画の表（Phase 4 は進行中）・CLAUDE.md のステータス・ADR の索引と写しの印（ADR-105）を直した。**ADR-105 まで push した**（田中さんの許可。da96dad）
- **Phase 4 の骨組み**（人のセッション。ADR-105 の「結果（骨組み）」）：`src/engine/async.js`（自前の Promise・`then`／`catch`／`resolve`／`reject`・thenable と反応のジョブ・拒否の一覧・
  async 関数の 1 呼び出し 1 Trampoline と合図 `AwaitSignal`・流れ「async: f(1)」で `await` の間は `waiting`／`await`）、`interpreter.js` の `runJobs`・`asyncBody`・`AwaitExpression`・`queueMicrotask`。
  流れを足す所は `generators.js` の `addFlow` にまとめた。本物と同じ順・例外の例とテスト 3 つ（`tests/engine-eval.test.js` の「async」）、わざと壊す確認（mutation）に 5 通り。
  `npm run compare`：217 本中 216 本が本物と同じ（残りは D-006）。async を使わない 217 本のトレースと出力は変える前と同じ（一時的なスクリプトで比べた）。D-010・D-013 の新しい JS 版の欄を直した。
  残りは進捗の **P4-001〜007**（タイマーと仮の時計・Promise の残り・表示・例外の行・本物との比べ方・「人」の単位の停止点・async ジェネレーター）
- 確認：`npm test`（node:test 205 本・jest 317 本）・`coverage:check`（行 99.9%）・わざと壊す確認（mutation。91 通りすべて）が通り、骨組みをコミットし、**43b1145 まで push した**（田中さんの許可。2026-12-06）。**ループの 11 回目の起動**（`--items 7`。P4-001〜007）を田中さんの依頼で起動した。結果は記録 0040〜と inbox を見る
- **P4-001（ループ）**：`src/engine/timers.js`（`setTimeout`・`setInterval`・`clearTimeout`・`clearInterval`・Node の Timeout の物（`ref`／`unref`／`hasRef`／`refresh`／`close`・番号）・
  仮の時計（起きる時刻、同じなら作った順。待つ時間は Node と同じく 1 未満・NaN・2^31-1 超は 1）・`Date.now()`／引数のない `new Date()`／`Date()` は始めの時刻＋仮の時計（ホストの Date の Proxy））。
  `interpreter.js` の `runJobs` は、マイクロタスクを空に → タイマーを 1 つ → マイクロタスクを空に（捕まえなかった拒否もそこで止める）。止めない `setInterval` は、動かしたタイマーの数でもステップ数の上限で止める（D-006）。
  本物と同じ例 34 本とテスト（`tests/engine-eval.test.js` の「タイマー」）。D-010・D-013 の欄を直した。大きすぎる待つ時間の TimeoutOverflowWarning（stderr。プロセス番号入り）は出さない
  確認：`npm test`（node:test 207 本・jest 317 本）・`npm run compare`（まだ一覧にない違い 0）・`coverage:check`（行 99.9%）・わざと壊す確認（mutation。91 通りすべて）が通り、コミットした。push はしていない。
  わざと壊す確認は 4 つ並べると 20 分を超えて止められた（`JSL_MUTATION_JOBS=12` で流し直すと通った。ループの前景の上限 600 秒を超えて裏に回る。仕組みの見直しは人のセッションで）
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す
- **P4-002（ループ）**：`src/engine/async.js` に `finally`（`then` を Invoke で呼ぶ。本物と同じジョブの回数）・`Promise.all`・`allSettled`・`race`・`any`（ホストの `AggregateError`。`All promises were rejected`）・`withResolvers`、
  静的なメソッドの this の誤り（`PromiseResolve called on non-object` など）、反復できない物（`number 1 is not iterable …`。取り出し役の誤りは IteratorClose の後に拒否）、
  `class P extends Promise`（species は扱わず、`this.constructor.prototype` で作る）。resolve・reject は名前のない関数。`AggregateError` をグローバルに足した。
  組み込みの中で作って拒否に使う例外の行は、組み込みを呼んだ行（`interpreter.js` の `hostCallLoc`）。本物と同じ例 25 本（`tests/engine-eval.test.js` の「Promise の残り」）。
  `tests/cases/` には足していない（async の例を `npm run compare` で比べるのは P4-005）。確認：`npm test`（node:test 209 本・jest 317 本）・`npm run compare`（まだ一覧にない違い 0）・`coverage:check`（行 99.9%）は通った。
  わざと壊す確認（mutation。91 通りすべて。`JSL_MUTATION_JOBS=12` でも 600 秒を超えて裏に回った）も通り、コミットした。push はしていない
- **P4-003（ループ）**：`inspect.js` に Promise の書き方（`Promise { 1 }`・`<pending>`・`<rejected> 2`・`P [Promise] { 1 }`・深さを超えると `[Promise]`。状態は評価器が `promiseInfo` で答える。then は呼ばない）、
  async 関数は `fnInfo` の `async` で `[AsyncFunction: f]`。`async.js` に自前の %AsyncFunction.prototype%（toStringTag・constructor の AsyncFunction はまだ対応しない）を作り、利用者の async 関数の継ぎ先にした。
  変数の写し（`snapshotClone`）は Promise を印 `{ __type__: 'Promise', state, value }`（値も写す）にした。async ジェネレーター関数の表示は P4-007 で（今は `[GeneratorFunction: g]`）。
  本物と同じ例（`tests/engine-eval.test.js` の「P4-003」）と `tests/engine-inspect.test.js` の 2 本。D-010 の欄を直した。
  確認：`npm test`（node:test 214 本・jest 317 本）・`npm run compare`（まだ一覧にない違い 0）・`coverage:check`（行 99.9%）・わざと壊す確認（mutation。91 通りすべて。600 秒を超えて裏に回った）が通り、コミットした。push はしていない
- **P4-004（ループ）**：本物の Node は、同期の部分から出た例外は最後に投げた行、ジョブ（マイクロタスク・タイマー・捕まえなかった拒否）から出た例外は stack の行（**例外を作った行**）を見せる。
  `errors.js` の場所に作った場所（`created`）を足し、`interpreter.js` の `runJobs` から出た例外は `useCreatedLoc` で作った行にした（`await` で受けて投げ直した例外・前に作っておいた例外。組み込みの中で作った AggregateError は行なし）。
  ADR-105 の決定 7 の「`Error` は投げた行」は、ジョブから出た例外では「作った行」になる（ADR の文言を直すかは人のセッションで）。本物と同じ例 40 本（`tests/engine-eval.test.js` の「P4-004」）。
  残る違い（同期でも同じ。Phase 2 の残り）：関数を投げた・拒否した値の文字列（本物は関数のソース）、`delete e.stack` した例外の行（本物は行なし）
  **コミットしていない**：ループは確認の途中で時間の上限（既定の 2 時間）に当たって止まり、inbox に P4-004（まだ）を書いた（記録 0043。変更は作業ツリーに残る 5 件）。
  人のセッションで確認を流し直し、すべて通った（node:test 215 本・jest 317 本・まだ一覧にない違い 0・行 99.9%・わざと壊す確認（mutation）91 通り）。田中さんの了承を得てコミットし、inbox を済みにした。**P4-004 までを push した**（田中さんの許可。12-07）。ループの 12 回目（`--hours 5`。P4-005〜007）を起動した

- **P4-005（ループ）**：`tests/cases/26_async.js`（await・then の鎖・try … catch・タイマー 10 ms／20 ms）を足し、出力・例外・変数の状態の変化まで本物と同じ（今の JS 版は D-010）。
  比べる道具 `tests/tools/state-changes.js` を直した：ジョブ（プログラムの exit より後）の深さは callStack の長さで数える（await の続きの exit は止まる前の callDepth を持つ。
  記録器は共通コアなのでエンジンの側は変えていない）、フレームは呼び出し（名前・呼んだ所・引数）ごと、await の式の exit（再開した所）では記録しない。`node-oracle.js` は直す所がなかった。
  確認：`npm test`（node:test 217 本・jest 317 本）・`npm run compare`（まだ一覧にない違い 0）は通った。`coverage:check`（行 99.9%。印は ok）も通った。わざと壊す確認（mutation）は 3 回流して 3 回とも裏の上限（合わせて 20 分）で止められ、印が付かなかった（落ちた通りはなく、時間切れだけ）。
  **人に返した**（inbox の P4-005。コミットしていない。変更は作業ツリーに残した 6 件＋inbox）。人のセッションでわざと壊す確認を流し、通ればコミットする。push はしていない
- **HAR-003（人のセッション、12-07。コミットした）**：わざと壊す確認（mutation）が遅いのは、`compareTest` が毎回記録して動かし、深い再帰の 3 例で `engine-eval.test.js` が 8 分かかるため（田中さんの提案で直した）。
  `tests/tools/next-js.js` に `runPlain`（記録しないで比べる）、小さな例（評価 2 万回未満）は記録しても同じことを確かめる。`engine-eval.test.js` は 500 秒 → 19 秒。記録 `docs/harness/HAR-003-*.md`・索引。全体の確認がすべて通った（`npm test` 23 秒・わざと壊す確認（mutation）91 通りが 4 並べで 6 分。前は 20 分超）。HAR-003 と P4-005 を分けてコミットし、inbox の P4-005 を済みにした。push はしていない
  わざと壊す確認（mutation）の新しい通りは足していない（`scripts/mutation-check.mjs` はループで変えられない。足すなら人のセッションで：ジョブの深さを callDepth に戻す・await の再開で記録する）
- **P4-006（ループの 13 回目）**：`src/engine/debugger.js` の `_getHumanIndices` に、async 関数が await で止まる直前（await のオペランドの exit。ほかに動くものがないと続きのジョブがすぐ動き、トレースでは流れが切り替わらないので、切り替わりでなくオペランドの exit で見る）を足した。流れごとの計算の深さは、その流れのイベントの入れ子で数え直す（再開した所の深さは再開した側で決まり、await の後の for の条件で止まらなかった）。
  テスト `tests/engine-eval.test.js` の「P4-006」。エンジンの振る舞い（出力）は変えていない。残り（項目にしていない）：ジョブから呼んだ `then` の式本体のアロー関数（`v => console.log(v)`）の中では止まらない（同期の `forEach` の中では止まる）。`g(await x)` のように呼び出しの途中で await したときの callDepth は数え直していない（今は g の本体の最初の文で止まる）

- **P4-007（ループの 13 回目）**：`src/engine/async-generators.js`（自前の %AsyncGeneratorPrototype%・頼みの列（AsyncGeneratorEnqueue・CompleteStep・AwaitReturn・DrainQueue）・流れ「async gen: g(1)」（kind `async-generator`。yield で suspended、await で waiting）・
  for await の同期の取り出し役の包み（本物の Node 22 と同じく、値の拒否で同期の取り出し役を閉じない））。`interpreter.js`：yield と `return v` は値を待つ・return(v) の再開も v を待つ・`for await`（`FOR_AWAIT`）。
  表示 `Object [AsyncGenerator] {}`・`[AsyncGeneratorFunction: g]`。例 `tests/cases/27_async_generators.js`（変数の状態まで本物と同じ）とテスト（`engine-eval.test.js` の「P4-007」）。`tests/tools/repr.js` は新しい版の Promise の印も `<Promise>` にした。
  残り（項目にしていない）：async ジェネレーターの中の `yield*`（今は UnsupportedError。D-013）。本物の側の道具は、ジョブで再開した async ジェネレーターの中で止まらない所がある（例から外した。変数の状態の比べ方を直すなら人のセッションで）。
  確認：`npm test`（node:test 227 本・jest 317 本）・`npm run compare`（218 本が本物と同じ・まだ一覧にない違い 0）・`coverage:check`（行 99.9%）・わざと壊す確認（mutation。変わった 15 通り）が通り、コミットした。push はしていない

### 次にやること

1. **ループの 13 回目は済んだ**（P4-006 12 分・1.21 ドル、P4-007 33 分・4.15 ドル。inbox に人に返ったものなし。**P4-001〜007 はすべて済み**。2ca56a4 まで、push していない）。人のセッションで `npm run compare` を流し、219 本中 218 本が本物と同じ（残りは D-006）・まだ一覧にない違い 0 で、Phase 4 の終わりの条件（出力の順まで本物と同じ）を満たした。**Phase 4 を閉じるか**（報告書・開発計画の表・CLAUDE.md のステータス・ADR-105 の文言（決定 7 の「作った行」）・async ジェネレーターの `yield*` を残りに）を田中さんに聞いている
   **XR-034・Cpp-HAR-036 の写し（人のセッション、12-07。**bc59ef0 まで push した**（田中さんの許可。台帳も 515cc98 まで））**：わざと壊す確認（mutation）は、ふだんは壊すファイルかテストのファイルが変わった通りだけ、全部（`-- --all`）は高々 1 日 1 回人の手で（田中さんの決定）。
   `mutation-check.mjs`（通りごとの印・`--status`）・`commit-gate.py`・`handoff-show.py`（1 日たったら知らせる）・`harness-stamp.mjs`・`loop.mjs`（関わる通りの印を確かめる）・`tests/harness.test.js`・`tests/loop.test.js`・ループの指示・CLAUDE.md・ハーネスの README（反映済み Cpp-HAR-036）。
   確認：`npm test`（node:test 221 本・jest 317 本）・`coverage:check`・わざと壊す確認（mutation）`--all` 98 通り（6 分 13 秒。印に fullAt）・続けて引数なしは「変わった通りはない」で 1 秒。台帳 XR-034 に JS の写しの済みを書いた
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜け（全体の計算が、ほかの流れのイベントのはさまったループの範囲で止まる）があるかを見る（あれば台帳に XR を立てる）
4. 残り（項目にしていない）：`yield*` で止まった外側の流れの行（Phase 5 の画面の前に決める）・ジェネレーターの中の名前の `yield` の構文エラー・`*constructor` の誤りの行・
   Phase 2 の「残り」（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）
5. ほかの言語が共通コアのタグを上げるときは、何もしなくてよい（XR-033 の誤りは JS だけに出る）

## 2026-12-06（Phase 3 を閉じた時点。P3-001〜005 は済み。今の JS 版が扱わない機能を D-015〜017 にした。次は Phase 4）
### 今の状態

- 台帳 XR-029。段階 S・Phase 0・Phase 1・段階 L・Phase 2 は済み（ADR-101〜103。Phase 2 の中身は [handoff-history.md](handoff-history.md) の「Phase 2 を閉じた時点」と [progress.md](progress.md) の P2）。
  比べる道具は `tests/tools/`・`npm run compare`、違いの一覧は [differences.md](differences.md)。D-014 は田中さんが (a) を選んだ
- **Phase 3 の骨組み**（人のセッション。[ADR-104](adr/ADR-104-generators-as-flows.md) の決定 1〜5。「結果」の節）：`src/engine/generators.js`（ジェネレーターの物・自前の %GeneratorPrototype%・
  1 つごとの Trampoline と合図 `YieldSignal`・`next`／`return`／`throw`・「already running」・流れの切り替え・`callDepth`／`depth`／`pendingLabels` の入れ替え）と、
  `interpreter.js` の `startGenerator`（引数を呼んだときに結ぶ）・`generatorBody`・`YieldExpression`（`yield*` はまだ JSUnsupportedError）。ジェネレーター関数は `new` できない。
  `JSDebugger` の記録器は `FlowRecorder`（`trackWrites: false`）。流れの名前は `gen: count(2)`（引数は inspect の書き方）
- 確かめたこと：テストは `tests/engine-eval.test.js` の「ジェネレーター」の 3 つ（本物と同じ出力・例外の例 約 35・流れと深さ・記録しないとき）。`npm test`・`coverage:check`（行 99.9%）・
  `npm run compare`（213 本中 210 本が本物と同じ。まだ一覧にない違い 0）。**ジェネレーターを使わない 215 本のトレースと出力は、変える前（80c5f0e）と同じ**（一時的なスクリプトで比べた）。
  わざと壊す確認（mutation）に ADR-104 の 5 通りを足した
- **共通コアの誤りを直した**（田中さんの了承）：駆動役の `isGenerator` が `next` と `throw` を持つ物を評価器の処理と取り違え、ジェネレーターの物や利用者の `{ next() {}, throw() {} }` を返すと止まった（Phase 2 から）。
  `../JSInterpreter-core`（feature/interp-core）の e4655a2 で「本物のジェネレーターか」にし（ADR-019 の追記）、**ローカルのタグ `multilang-core-2026.12.06`** を付けて、ここにマージした（80c5f0e）。台帳 XR-033（done。台帳のコミット 0e5d6d7）
- 確認：わざと壊す確認（mutation）は 79 通りすべてを見つけた（1 回目に見逃した「動いているジェネレーターの next() を止めない」は、ジェネレーターの中で捕まえて続ける例 self2 を足して見つけるようにした）
- **push した**（田中さんの許可。2026-12-06）：feature/interp-core の e4655a2 とタグ `multilang-core-2026.12.06`、feature/js-lezer の 3b17497 まで、台帳の 0e5d6d7
- **ループの 9 回目の起動**（`--items 5`。P3-001〜005）を田中さんの依頼で起動した。結果は記録 0035〜と inbox を見る
- **P3-001（`yield*`）は済み**（ループ）：`interpreter.js` の `yieldDelegate`（内側の結果の物を包み直さずに raw の合図 `YieldSignal(…, true)` で外へ渡す・next は始めに 1 回読む・throw／return を内側へ）。
  本物と同じ文面（`yield* (intermediate value) is not iterable` と値の型の書き方・`Iterator result … is not an object`・`The iterator does not provide a 'throw' method.`）。例は `tests/engine-eval.test.js` の「yield*」、流れのテストに内側が外側につながる確かめ。
  残り：内側も外側も止まっているとき、**外側の流れの止まった行（`loc`）が内側の yield の行になる**（共通コアの `switchFlow` が最後のイベントの行を使い、yield* は外側でイベントを書かない。Phase 5 の画面の前に人のセッションで決める）。`tests/cases` の yield* の例は P3-004 で足す（変数の状態の比べ方がまだ）
- **P3-002（決定 3 の約束の残り）は済み**（ループ）：`closeIterator`（ECMAScript の IteratorClose。例外で抜けたら return() の誤りを捨てて元の例外、ふつうに抜けたら `number 5 is not a function`・`Iterator result 5 is not an object`）。
  投げ入れた例外の行（yield の行・始まる前はジェネレーター関数の行・終わった後は throw() を呼んだ行）。`host-errors.js` の `noSideEffectsToString`（V8 の値の書き方。関数はソースで 128 字を超えると `...<omitted>...`）を
  incompatible receiver・`Reflect.construct`（`checkReflectConstruct`）・`class extends 関数` に使う。自前の next／return／throw の文字列は `[native code]`。constructor をジェネレーター・アクセサー・async にする構文エラー。
  例は `tests/engine-eval.test.js`・`tests/engine-parse.test.js` の「P3-002」。
  残り（項目にしていない）：**ジェネレーターの中の名前の yield**（`const yield = 1`・`function* g(yield)`・`yield = 1`・`(yield) => 1`・`yield\n* 2`）を本物は構文エラーにするが、新しいエンジンは通す。
  **Lezer の誤りより前の** `*constructor` の誤り（`class A { *constructor() {}\n y = 2 +; }` は本物が constructor の行、新しいエンジンは後の行。parse.js の早い誤りの順の仕組みに入れる）
- **P3-003（決定 7 の表示）は済み**（ループ）：利用者のジェネレーター関数の [[Prototype]] は自前の %GeneratorFunction.prototype%（`generators.js` の `fnProto`。constructor は自前の
  `GeneratorFunction`。呼ぶと Function と同じく JSUnsupportedError で、行は呼んだ所）。`inspect.js` を Node の `getPrefix`・`getFunctionBase`・`addPrototypeProperties` に合わせた
  （toStringTag の `Object [Generator] {}`・`[GeneratorFunction: g]`・showHidden でプロトタイプの関数でない名前・null プロトタイプの名前）。例は `tests/engine-inspect.test.js`・`tests/engine-eval.test.js` の「P3-003」。
  残り（項目にしていない）：null プロトタイプの Map・Set（`instanceof` で見分けるので Object と書く）。利用者の async 関数は Phase 4 まで `[Function: f]`（本物は `[AsyncFunction: f]`）
- **P3-004（本物との比べ方）は済み**（ループが人に返し、人のセッションで仕上げた。田中さんが「おすすめの通りに」）：今の JS 版がジェネレーターを扱わない違いを **D-015** にし、
  田中さんの依頼で、今の JS 版が扱わないほかの機能も番号にした：**D-016**（`switch`・ラベル・正規表現・タグ付きテンプレート・`10n`・`new.target`・オブジェクトの get／set）・
  **D-017**（`arguments`・`call`／`apply`／`bind`・関数の `prototype`・`globalThis`・`BigInt`・`?.()`）・D-009 にクラスの残り。例は `tests/cases/22〜25`（新しい JS 版は 4 本とも本物と同じ）。
  比べる道具の規則と、例で見つけた道具の誤り 4 つ（Phase 2 から）は [ADR-104](adr/ADR-104-generators-as-flows.md) の「結果（本物との比べ方）」。わざと壊す確認（mutation）に 7 通り足した。
  `npm run compare`：217 本中、新しい JS 版 214 本・今の JS 版 177 本が本物と同じ、まだ一覧にない違い 0
- 確認：`npm test`（node:test 201 本・jest 317 本）・`coverage:check`（行 99.9%）・わざと壊す確認（mutation。86 通りすべて）が通り、P3-004 の仕上げをコミットした。**2a8911d まで push した**（田中さんの許可。2026-12-06）。**ループの 10 回目の起動**（`--items 1`。P3-005）を田中さんの依頼で起動した。結果は記録 0039 と inbox を見る
- **P3-005（決定 6。humanStep）は済み**（ループの 10 回目）：`src/engine/debugger.js` の `JSDebugger._getHumanIndices` を上書き（PyVisualizer の `PyDebugger` と同じ形）。流れのあるトレースでは、流れごとのイベントの列でも停止点を計算して足し、ジェネレーターが `yield` で止まる直前（切り替わった後にその流れが suspended）にも止める。
  **Python と違う所**：全体の計算からループの条件（④⑤）を外し、流れごとの計算に任せた（全体の計算は、ほかの流れのイベントがはさまった while の範囲で同じ深さの exit を拾い、main の `console.log(v)` の呼び出しにも止まっていた）。終わって戻るときは足さない（ADR の「yield で止まる直前」の通り。Python は足す）。流れのないプログラムは共通コアの計算のまま。テストは `tests/engine-eval.test.js` の「P3-005」（止まる所の並び・humanStepBack も同じ所）。PyVisualizer にも同じ抜けがあるかは人のセッションで見る
- **Phase 3 を閉じた**（人のセッション）：`npm run compare` で 217 本中 214 本が本物と同じ（残りは D-013 の async 2 本・D-006）、まだ一覧にない違い 0。開発計画の表と CLAUDE.md を「済み」にし、報告書 [phase3-report.md](phase3-report.md) を書いた。
  ループの 10 回目（P3-005）は 19 分・1.73 ドル。851a243 から後は push していない
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

## 2026-12-06（Phase 2 を閉じた時点。ループで P2-101〜110 を済ませた。次は Phase 3）
### 今の状態

- ループの 6 回目の起動（記録 0025〜0028）：P2-101〜103 は済み。P2-104 は全体の時間の上限（2 時間）で打ち切られ、変更が残った。人のセッションで確かめ（`npm test`・`coverage:check`・わざと壊す確認（mutation）74 通り・`npm run compare`）、
  田中さんの了承を得てコミットした（inbox の P2-104 は済み）。新しい JS 版は 212 本中 209 本で本物と同じ（残り D-013 の async 2 本・D-006）。ここまでを push した（田中さんの許可。2026-12-06）
- **D-014 は田中さんが (a) を選んだ**（今の `[TypeError: …]`。意図した違い。differences.md に書いた）
- **ループの 7 回目の起動**（`--items 10 --hours 3`。記録 0029〜0032）：P2-105〜108 の 4 回すべて済み・約 1 時間 40 分・約 8.1 ドル・人に返したものなし。「完了（すべて済み・印がそろう）」で止まった。**push していない**（a32d3f8 の後の 8 コミット）
- 台帳 XR-029。段階 S・Phase 0・Phase 1・段階 L は済み（[phase0-report.md](phase0-report.md)・[phase1-report.md](phase1-report.md)。ADR-101〜103）。比べる道具は `tests/tools/`・`npm run compare`、違いの一覧は [differences.md](differences.md)
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）・進捗 [progress.md](progress.md)。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す
- Phase 2 の前半（構文エラーを本物にそろえる。P2-001〜024）は済み。範囲外で見つけた残りは `docs/handoff-history.md` の 2026-12-06 の節（項目にしない）
- **評価器の骨組みを作った**（人のセッション。ADR-102 に決定 8 を追記）：`src/engine/interpreter.js`（ジェネレーター＋トランポリン、値はホストの値）・`environment.js`・`inspect.js`（`util.inspect` の自前の部分集合）・`debugger.js`（`JSDebugger`。今の JS 版と同じ API）。
  テストは `tests/engine-eval.test.js`（小さなプログラムを本物と比べる）。比べる道具に新しい JS 版の列を足した（`tests/tools/next-js.js`・`compare-three.mjs` の `ENGINES`・`tests/compare.test.js` の `EXPECTED_NEXT`）
- **P2-101（クラス）済み**（ループ）：`interpreter.js` の `evalClass`・`constructClass`・`superConstruct`・`evRef`／`refGet`／`refSet`（`super.x`・`a.#x` も同じ参照で読み書き）。
  #private はクラスごとの名前の表（`Env.privateNames`）と WeakMap。本物は、書かない `constructor`・フィールドの初期化・静的な初期化も 1 段深い関数なので、`inFrame` で同じ深さにした（D-009 に追記）。
  テストは `tests/engine-eval.test.js` のクラスの 2 つ（出力・例外の文面 67 本、状態の深さ 7 本、深さの上限 1 本）。`errors.js` の `attachLoc` は、場所のない例外（組み込みから呼ばれたクラス）に、組み込みを呼んだ所を後から付けると `tests/cases/16_class_features.js`（今の JS 版はフィールドを読めないので、フィールドなしの形）
- **P2-102（strict でないモードの残り）済み**（ループ）：`interpreter.js` の `makeSloppyArguments`（strict でない・単純な引数の関数の arguments。Proxy で引数の変数と結び付け、`callee` を持つ。
  単純でない引数・strict は今までの strict の形）・`annexBFunctions`（Annex B で var の側に写す宣言。外のブロック・for の let・関数のいちばん外の let／const／class・引数と重なる名前は写さない。
  `lbl: function`・中かっこのない `if (x) function f() {}` も）・`mirrorGlobalVars`（いちばん外の var・関数を、グローバルのオブジェクトの getter／setter から読み書きできる。値はスコープのまま）。
  本物は Annex B で写す宣言の所で止まるので、比べる道具の `stopPoints` に足した（`annexBDeclarations`）。`debugger.js` の写しは arguments の getter を呼ばない。
  テストは `tests/engine-eval.test.js` の P2-102 の 4 つ、例は `tests/cases/17_sloppy_details.js`・`18_strict_details.js`
- `npm run compare`：新しい JS 版は、残りが D-013（async 2 本）と D-006（意図した違い）。まだ一覧にない違いは 0
- **P2-103（console の残り）済み**（ループ）：`interpreter.js` の `makeConsole`（`table`・`dir`・`dirxml`・`group`／`groupCollapsed`／`groupEnd`・`assert`・`count`／`countReset`。
  group の字下げは `emit` が console の出力の各行に付ける。`process.stdout.write` には付けない）。`inspect.js` に設定（`depth`・`showHidden`・`maxArrayLength`・`breakLength`）・`%o`（showHidden・深さ 4）・
  `[Arguments] {`・`formatTable`（Node の cli_table。全角の幅は `stringWidth`）。Node と同じく、関数の `prototype` のオブジェクトは `Object`（`constructorName` に instanceof の確かめ）、
  長い配列の並べ方は幅（全角 2）で数え、Map・Set にも `maxArrayLength` が効く。**本物（Node 22）の arguments は `[Arguments] { '0': 1 }`**（項目の題の `[Arguments] [ 1 ]` は古い Node の形。本物に合わせた）。
  **比べる道具の本物の側を変えた**：`node-oracle.js` の `captureConsole`（console を差し替えず、Console の `kWriteToConsole` で字下げの後の文字列を受け取る。`node:jsl-capture` の名前で読み飛ばしの対象にし、状態を読む 1 歩ずつの流れを切らない）。
  テストは `tests/engine-inspect.test.js`（新規。`util.inspect`・`util.format` と直接比べる）と `tests/engine-eval.test.js` の P2-103、例は `tests/cases/19_console.js`（今の JS 版は console.table がなく、分ける道具の D-007 に入る）
- P2-103 で見つけた残り（項目にしない）：strict でない関数を `%o` で書くと、本物は `[arguments]: null, [caller]: null` も出す（関数の自分のプロパティ。P2-106 の範囲）。
  `countReset` に無い名前を渡すと本物は警告（プロセス番号つき）を出すが、新しい JS 版は何も出さない。`console.table` の 2 つ目の引数が配列でないときの TypeError、Map・Set の反復子、`console.trace`・`time` は作っていない
- 見つけた残り（項目にしない）：静的な初期化の中の最後の宣言の後に止まる所がないとき、本物は記録しない（新しい JS 版も同じになった）。`extends null` の `inspect` は確かめていない。
  P2-102 で：関数の中でホストの組み込みが投げた例外（`arguments.callee` など）を外で捕まえると、変数の状態の変化の深さが本物と違う（P2-102 の前から。`function f(a = 1) { return arguments.callee; } try { f(); } catch (e) {}` で `0:e` が出ない）。
  組み込みと同じ名前の `var`（`var console;` など）はグローバルのオブジェクトに写さず、本物と違って `undefined` で隠す。strict でない arguments は Proxy なので、P2-103 の `[Arguments]` の書き方は `Object.prototype.toString` で見分ける。
  今の JS 版には `arguments` がない（`未定義の変数: 'arguments'`）が、違いの一覧に番号がない（17・18 の例では、分ける道具の D-007 の当て方が広く、そちらに入る）。番号を足すかは人のセッションで
- **P2-104（ホストの例外の文面）済み**（ループ・人のセッションで確かめてコミット）：新しいファイル `src/engine/host-errors.js`。演算子（二項・単項・`++`・複合代入）は ToPrimitive（valueOf・toString・`Symbol.toPrimitive`）を自前で本物と同じ順に呼び、
  プリミティブになってから例外の組み合わせ（BigInt と数を混ぜる・Symbol を数や文字列に・`>>>`・0n で割る・負の指数・`instanceof` の右）を見分けて、V8 の文面と日本語の対を投げる。
  `JSON.parse` は、ホストが失敗したら自前の読み取り（`jsonError`）で V8 と同じ文面を作る（でたらめな JSON 18 万本で本物と同じを確かめた。行・桁は \r も改行に数える）。
  見分けていない組み込みの例外（`JSON.stringify` の BigInt・循環、`new Array(-1)` など）は英語はホストの文面のまま、日本語は `hostErrorJa`（文面で見分ける。ほかは「組み込みの処理が TypeError を投げました」）。
  テストは `tests/engine-eval.test.js` の P2-104 の 3 つ、例は `tests/cases/20_host_errors.js`（今の JS 版に BigInt・valueOf・アロー関数の instanceof がないので、それらは engine-eval の側だけ）
- P2-104 の残り（項目にしない）：`JSON.stringify`（BigInt・循環の複数行の文面）と、そのほかの組み込みの引数の確かめ（`repeat`・`toFixed`・`BigInt(…)` など）はホストに頼ったまま（Firefox・Safari では英語の文面が変わる）。
  今の JS 版には `BigInt` も `1n` もない（`未定義の変数: 'BigInt'`・構文エラー）が、違いの一覧に番号がない。CLAUDE.md の `node main.js`（本物で実行）は、このブランチに `main.js` がない
- 違いの一覧に足した：D-013（新しい JS 版がまだ扱わない構文。直す）・**D-014（`console.log(例外)` の書き方。田中さんが選ぶ）**。新しい JS 版の列を埋めた
- わざと壊す確認（mutation）に ADR-102 の 6 通りを足した。カバレッジの許可リストに、届かない守りの行を 3 つ（理由つき）

- **P2-105（変数の写しの Map・Set・Date）済み**（ループの 7 回目の起動）：`src/engine/debugger.js` の `cloneHostCollection`。同じプロトタイプで中身（鍵・値・要素・時刻）と自分のプロパティを写し、
  読み込み時に取っておいた組み込みのメソッドで読む（利用者の `forEach` は呼ばない。本物かは `has`／`getTime` を呼べるかで見分ける）。
  **共通コアの写しの共有（SnapshotSharer。ADR-018）は自分のプロパティしか比べず、中身の違う Map の写しを前のイベントと使い回す**ので、写し終えたら seen から外し、
  同じイベントの中の同じ物は別の表（`hostCopies`）で同じ写しにした。そのため Map などを含む物は共有されず、毎回新しく写す（メモリが増える）。
  共有の側で Map・Set・Date の中身を比べるようにするなら、共通コア（`../JSInterpreter-core`）の課題（人のセッションで台帳に）。
  テストは `tests/engine-eval.test.js` の P2-105 の 2 つ（変数の状態の変化を本物と比べる・継承・循環・偽物）。**`tests/cases` には足していない**：
  今の JS 版も Map を参照のまま写して本物と違うが、違いの一覧に番号がない（番号を足すかは人のセッションで）
- **P2-106（関数の文字列）済み**（ループの 7 回目の起動）：`host-errors.js` の `setSource`／`hostApply`（関数ごとのソースの表。評価器がホストの関数を呼ぶ所・ToPrimitive・テンプレートで、
  `Function.prototype.toString`（`.call`・`.apply` も）・`String(f)` の代わりに表の文字列を返す。関数に自分の toString は足さない）。メソッドはキーから（`static` は除く。`methodSource`）。
  strict でない関数は、本物と同じく自分の `arguments`・`caller`（null）を持つよう、`new Function` で作ったホストの strict でない関数にした（`makeSloppyHost`。CSP で使えなければ今までの形。ホストのグローバルの this は undefined に戻す）。
  テストは `tests/engine-eval.test.js` の P2-106。`tests/cases` には足していない（今の JS 版の `String(f)` は評価器のソースだが、違いの一覧に番号がない）。
  残り（項目にしない）：ホストの組み込みの中の文字列化（`[f].join()`・`console.log('%s', f)` など）はホストのソースのまま。**パーサーの誤り**：`static` の後に改行してメソッドを書くと
  （`class K { static\n m() {} }`）、静的でなくプロトタイプのメソッドになる。変数の写しは getter を呼ばず `{ get: true, set: false }` と書く（本物は呼んだ値）
- **P2-107（残りの構文）済み**（ループの 7 回目の起動）：`interpreter.js` の `TaggedTemplateExpression`（タグを呼び出しと同じに読み、o.m`…` の this は o。文字列の配列は raw を持ち、どちらも凍らせ、書いた場所ごとに 1 つ（`templateObjects`）。
  誤ったエスケープは undefined）・`DebuggerStatement`（何もしない）。`new.target`・`label: function`・かっこ／カンマの中の名前の推論は、試したら本物と同じだった（テストで固めた）。テストは `tests/engine-eval.test.js` の P2-107 の 2 つ、例は `tests/cases/21_tags_and_names.js`
  （今の JS 版はタグ付きテンプレートを構文エラーにするが、違いの一覧に番号がなく、分ける道具の D-007・D-012 に入る）。残り（項目にしない）：`with`・`eval`・`Function`・`import()` はまだ JSUnsupportedError
- **P2-108（例外の文面の残り）済み**（ループの 7 回目の起動）：`interpreter.js` の `callPrinter` を V8 の CallPrinter と同じ書き方にした（`o["k"]`→`o.k`・`(a + b)`・`{(intermediate value)}`・数のリテラルの演算は計算した値 `foldLiteral`）。分割代入の例外は `bind` の `src`（`top`・`depth1`）で深さと出どころ（宣言・代入・引数・`.for`・`.catch`）を分け、`patternIterMessage`・`destructureError`・`defaultSite`（「object null」「number 1」）で V8 と同じ文面。テストは `tests/engine-eval.test.js` の P2-108 の 3 つ（約 150 例）。残り（項目にしない）：**パーサーの誤り** `x++()` を構文エラーにしない。引数の既定値の `{ a: [b] } = { a: null }` の文面（本物は `(intermediate value)` が 3 つ）は合わせていない
- 人のセッションで、ループが見つけたパーサーの誤り 2 件を項目にした（3f6c4cb。P2-109・P2-110）。**P2-109（後置の ++／-- の後の呼び出し）済み**（ループ）：`parse.js` の `postfixTail`（`parseWithCovers` が読むたびに探す）。後置の式の後の `(`・`.`・`[`・`?.`・テンプレートは、改行がなければ次の字句で止め、改行があり文の右の端なら「;」を補って読み直す（元のソースでは空白なので、文の終わりは `stmtEnd` で x++ の終わり）。かっこ・for の見出し・式の途中は自動挿入しない。引数・`${ }` の右の端は本物と同じ missing ) after argument list・Missing } in template expression。テストは `tests/engine-parse.test.js` の P2-109（約 70 例）。残り（項目にしない）：`();`（空のかっこ。`x++\n();` も）は、本物が `Unexpected token ')'`、新しい JS 版は `';'`（P2-109 の前から）。**P2-110（クラスの `static` の後の改行）済み**（ループ）：`parse.js` の `staticBreak`（`parseWithCovers` が読むたびに探す）。Lezer が改行の所で要素を終えて `static` という名前のフィールドにしたものに次の要素（「;」・`}` でない）が続けば、間（空白・コメント）を空白にして読み直す。エスケープで書いた `st\u0061tic` は名前のまま（`escapedStatics`）。テストは `tests/engine-parse.test.js` と `tests/engine-eval.test.js` の P2-110。今の JS 版はこの形を構文エラーにするが、違いの一覧に番号がないので `tests/cases` には足していない（番号を足すかは人のセッションで）。残り（項目にしない。改行がなくても同じ）：`static static m() {}`（本物は Unexpected identifier 'm'）・`static prototype() {}`（Classes may not have a static property named 'prototype'）・静的な #p の重なり・フィールドの初期化の `arguments` を、新しい JS 版は構文エラーにしない。`get\n x() {}`（本物はゲッター）は Lezer がフィールド get とメソッドに分ける

### 次にやること

1. a32d3f8 の後のコミットの push は、田中さんの許可を取ってから
2. 進捗の「まだ」はない。「残り（項目にしない）」から次の項目を作るかは人のセッションで決める。ループの起動は田中さんの依頼で（`node scripts/loop.mjs --items N`）
3. Phase 3（ジェネレーター）・Phase 4（async／await）は設計を人のセッションで（ADR-102 の決定 3・6）
4. 田中さんが選んだもの（2026-12-06）：D-003・D-012 は新しい JS 版で本物に合わせた（D-012 の残りも P2-102 で済み）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）

## 2026-12-06（構文エラーの作業を閉じた時点。構文エラーを本物にそろえた（P2 はすべて済み）。次は Phase 2 の本体（評価器の骨組み））

### 今の状態

- 台帳 XR-029。段階 S・Phase 0・Phase 1 は済み（[phase0-report.md](phase0-report.md)・[phase1-report.md](phase1-report.md)。ADR-101〜103）。比べる道具は `tests/tools/`・`npm run compare`、違いの一覧は [differences.md](differences.md)
- **段階 L（ループ）**：仕様 [loops/README.md](loops/README.md)・1 回分の指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）・進捗 [progress.md](progress.md)。
  起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す。ループの失敗の記録は [LOOP-001](loops/LOOP-001-stale-stamp-after-fix.md)、ハーネスの記録は [HAR-002](harness/HAR-002-loop-dir-not-allowed-at-root.md)
- **パーサーの構文エラーを本物にそろえた**（P2-001〜024。記録 0001〜0021。各回の中身は `docs/handoff-history.md` の「段階 L・ループの 1〜4 回目」、コミットのメッセージ）。
  Phase 0 の 30 件は、誤りの有無・行・文面がすべて本物と同じ（P2-010 で `tests/engine-parse.test.js` の「P2-010」のテストに移した。`scripts/spike/syntax-errors.mjs` はそのテストを流すだけ）。ADR-101 に決定 10（回避 9：代入・for の左辺）・決定 11（回避 10：名前と読む await・yield）を追記した
- 各回が範囲外で見つけ、まだ項目にしていないもの（どれも本物は誤り、今は通すか文面が違う）：
  `"use strict"; with (a) {}`（本物は Strict mode code may not include a with statement）・`await\n=> 1`・`x = a /*\n*/ f`（Lezer が改行を含むコメントで文を終えない）・
  ジェネレーターの中の `var yield`・async の中の `label: await`・`await: ;`・`({await})`、static ブロック・引数の中の `await`・`async function g(){ await }`・`if (a) let let`・`let await` など V8 が別の字句にする語・
  `f(!a =>`・`x = a +\nb =>`・`x = (1 =>`（本物は Malformed）・`continue /*\n*/ a;` の AST の label・
  P2-023 が見つけた：`(a)\n=> 1`（今は通す）・`(1)\n=> 1`・`((a) = 1) => 1`・`async ((a)) => 1`（Invalid destructuring assignment target）・`for (let[0] of a)`（同じ）・
  `(a, {b: [c.d]}) => 1`（Illegal property in declaration context）・`(...a, b) => 1`（Rest parameter must be last formal parameter）・
  P2-024 が見つけた：`l\u0065t let = 1`（本物は Unexpected identifier 'let'、今は Unexpected token 'let'）・with の後の構文エラーは、まだ扱わない with の文面が先に出る（with の前と中身は本物が先）
- 新しい JS 版の列は、評価器ができたら（Phase 2）`scripts/compare-three.mjs` の `ENGINES` と `tests/compare.test.js` に足す

### 次にやること

1. **次のセッションで Phase 2 の本体を始める**（2026-12-06、田中さん「次のセッションで phase2 を進めます」）。構文エラーの作業は閉じた（範囲外の残り（上）は項目にしない）。
   まず人のセッションで、ADR-102 の形（ジェネレーター＋トランポリン、値はホストの JS の値）の評価器の骨組みを `src/engine/` に作る。
   骨組みができたら、評価器の項目を [progress.md](progress.md) に足してループに回す（起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す）
2. 評価器ができたら、新しい JS 版の列を `scripts/compare-three.mjs` の `ENGINES` と `tests/compare.test.js` に足し、違いの一覧の「新しい JS 版」の列を埋める
3. 田中さんが選んだもの（2026-12-06）：D-003 は `process.stdout.write` を新しい JS 版に用意する。D-012 は strict でないモードも本物に合わせる（ADR-102 の決定 7）。
   D-011（`let = 5;`）はパーサーの回避 8 で済み（ADR-101 の決定 9）。どれも評価器の分は Phase 2 で作る
4. ループの 1〜5 回目の起動（記録 0001〜0024）：24 回・約 34.6 ドル・約 2 時間 20 分。人に返ったのは 2 回（HAR-002・LOOP-001。どちらも仕組みを直した）。すべて push 済み

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く

## 2026-12-06（段階 L・ループの 1〜4 回目の起動。P2-001〜022 の各回の中身）

### 状態（このときの）

- 台帳 XR-029。段階 S・Phase 0・Phase 1 は済み（[phase0-report.md](phase0-report.md)・[phase1-report.md](phase1-report.md)。ADR-101〜103。push 済み。45ff43c まで）
  - 比べる道具は `tests/tools/`・`npm run compare`。207 本を比べ 176 本が本物と同じ、違いはすべて [differences.md](differences.md) の番号に当たる
- **段階 L（ループ）の仕組みを作った**（GoVisualizer の段階 L を写した。コミット f2e2d6e・c27237f、push 済み。台帳 XR-029 にも書いた（1e43159、push 済み））
  - 仕様 [loops/README.md](loops/README.md)・1 回分の指示 [loops/prompt.md](loops/prompt.md)・人に返したこと [loops/inbox.md](loops/inbox.md)（まだ空）
  - 起動スクリプト `scripts/loop.mjs`（作業ブランチは `feature/js-lezer`。環境変数は `JSL_LOOP`）・ループの間だけ働く hook `.claude/hooks/loop-guard.py`
    （共通コア `src/core/`・今の JS 版 `src/lexer/`・`src/parser/`・`src/interpreter/`・`web/` なども止める）・テスト `tests/loop.test.js`（20 本）
  - `handoff-gate.py` は、ループの実行中（`.loop/running`）は人のセッションを止めない。確認の印の対象に `scripts/loop.mjs` を足した
  - 進捗 [progress.md](progress.md)：最初の項目は、評価器がまだないので、パーサーの構文エラーの残り（P2-001〜010。Phase 0 の 30 件のうち本物とそろわない 13 件から）
  - 確認：`npm test`（node:test 90・jest 316）・`coverage:check`（行 100%）・わざと壊す確認（mutation）68 通りすべて通った
- **ループの 1 回目（P2-001）は人に返った**（記録 0001。227 秒・1.5 ドル。[loops/inbox.md](loops/inbox.md) の 2026-12-06 の項目）
  - 原因は人のセッションの誤り：直下に置くもののテスト（Cpp-HAR-006）が `.loop/` を許さず、ループの間は `npm test` が必ず落ちた → `.loop` を足した（[HAR-002](harness/HAR-002-loop-dir-not-allowed-at-root.md)）
  - ループの差分（`.loop/P2-001.patch`。`missing ) after argument list`）を当てて確認を流し、人のセッションでコミットした。P2-001 は済み。inbox の項目は「済み」。範囲外の 3 つは P2-011 にした（済み）
- **ループで P2-002 を済ませた**：書けない文字（`#`・全角のかっこ・全角の記号・絵文字など）を本物と同じ `Invalid or unexpected token` にした（`src/engine/parse.js` の `invalidChar`）
  - 書けない文字の前で切って読み直し、その前に誤りがあればそれを出す（本物は前から読んで先に出会う誤りで止まる）。`f(1 #` は本物も missing )。閉じていない文字列のすぐ次が書けない文字なら、その字の行（V8 が 1 つ先まで読むため）
  - 範囲外で見つけたもの：名前の中の `\u`（P2-013 で済み）。`a #b`・デコレーター（`@dec`）は P2-016
- **ループで P2-003 を済ませた**：代入できない左辺（`1 = x`・`x++ = 1`・`a?.b = 1`・`f() &&= 1` など）を本物と同じ `Invalid left-hand side in assignment`（左辺の行）にした
  - 回避 9（ADR-101 の決定 10 に追記）：Lezer は `(a) = 1`・`f() = 1` も読めないので、左辺を同じ長さの名前に置き換えて読み直し、左辺は別に読んで確かめる（`assignTarget`）。
    `f() = 1`・`(a) = 1` は本物と同じく通す（項目の題の `f() = 1` は、本物の Node 22 が通すので本物に合わせた）
  - 範囲外で見つけたもの（直していない）：for の左辺（`for (1 of a)` は本物が `Invalid left-hand side in for-loop`、`for (f() in a)` は本物が通す。今は `Unexpected token`）
- **ループで P2-004 を済ませた**：閉じていないテンプレート（`` `a ``）を、本物と同じくファイルの終わりの行の `Unexpected end of input` にした（`src/engine/parse.js` の `errorAt`・`openTemplate`）
  - 本物は終わりの改行の後の空の行も数える。テンプレートでない `Unexpected end of input`（`x = 1 +\n` など）も同じ行に直した。日本語はテンプレートなら「「`」で閉じます」
  - 範囲外で見つけたもの（直していない）：閉じていない `${`（`` x = `a${b ``・`` `${ a b }` ``）は本物が `Missing } in template expression`。
    テンプレートの誤ったエスケープ（P2-012 で済み）。閉じていない `/*`・行の区切り（P2-015 で済み）。終わりが `\` のテンプレート（`` `a\ ``）は本物が行 0 を出す（V8 の癖。合わせない）
- **ループ（3 回目の起動）で P2-005 を済ませた**：値のない const（`const x;`・`for (const x; ;)`・`const x 1`）を、本物と同じ名前の行の
  `Missing initializer in const declaration` にした（`src/engine/parse.js` の `varDecl`・`constWithoutInit`。Lezer が後で誤りにしたときも、その前の const を先に出す）
  - 範囲外で見つけたもの：値のない分割の宣言（`const {a};`・`let [a];`・`var [a];`・`for (let [a]; ;)`）は **P2-017 で済み**：形の始まりの行の `Missing initializer in destructuring declaration`（`constWithoutInit` が形も見る。形の中の誤り（`let a; let [a];`）を先に出すため、境 `cut` は形の終わり）
- **ループ（3 回目の起動）で P2-006 を済ませた**：同じ名前の宣言（`let x; let x;`・`let` と `var`・`const` と `function`・引数と `let`・`for (let i = 0, i < 3, i++)`）を、
  本物と同じ 2 回目の名前の行の `Identifier 'x' has already been declared` にした（`src/engine/parse.js` の `redeclared`。Lezer の木で範囲を追う。誤りの前のものも先に出す）
  - 引数どうしの重なりは **P2-018 で済み**：アロー関数・メソッド・strict・単純でない引数の並び（既定値・分割・残り）で、2 回目の名前の行の `Duplicate parameter name not allowed in this context`（`redeclared` の `func` が見て `dup` を付けて返す。`redeclaredError`）。範囲外（直していない）：単純でない引数の並びの関数の中身の `"use strict"` は本物が `Illegal 'use strict' directive …`
- **ループ（3 回目の起動）で P2-007 を済ませた**：ループ・switch の外の `break`・`continue`、ないラベル、ループでないラベルへの `continue`、関数の外（static ブロックも）の `return` を、
  本物と同じキーワードの行の `Illegal break statement` などにした（`src/engine/parse.js` の `illegalJump`。V8 のラベルの規則：if・with はラベルを中に渡す、ラベル付きの try はブロック扱い。誤りの前のものも先に出す）
  - 同じラベルの入れ子（`a: a: ;`・`a: { a: ; }`）は **P2-019 で済み**：内側のラベルの行の `Label 'a' has already been declared`（`illegalJump` の `active`。関数・static ブロックで空にする。並べた `a: ; a: ;` は通す）。範囲外（直していない）：
    `continue /*\n*/ a;` は本物が行の変わり目でラベルのない文にするが、Lezer はラベルと読み、AST も label を持つ（誤りの判定だけ直した）。
    `with` の中の誤った `continue` は、本物は構文エラーだが、今は「with 文はまだ対応していません」が先に出る
- **ループ（3 回目の起動）で P2-008 を済ませた**：async の外の `await x`（`await is only valid in async functions …`）・ジェネレーターの外の `yield x`（名前と読み、次の字で止まる。`yield 1` は `Unexpected number`）・
  strict のコードの名前の `yield`（`Unexpected strict mode reserved word`）を本物と同じにした（`src/engine/parse.js` の `contextWords`。V8 の癖：async の関数のすぐ中の、中身が式のアロー関数・クラスのフィールドでは await も名前。誤りの前のものも先に出す）。
  変換器のアロー関数は、ジェネレーターの中でも `yield` を名前にした
  - 名前と読む `await`・`yield` の後に `(`・`[`・`` ` ``・`-` などが続く形（`await (1)`・`yield -1`・`x = await\nf`）は **P2-022 で済み**：読む前に同じ長さの名前に置き換える（回避 10。`wordsAsNames`。ADR-101 の決定 11）。
    範囲外（直していない）：`await\n=> 1` は本物が `Unexpected token '=>'`、今は通す。Lezer は改行を含む `/* */` の後で文を終えない（`x = a /*\n*/ f` が誤り。await・yield の後だけ直した）。`` `${await f()}` `` は本物が `Missing } in template expression`（今は await の文面）。
    async・ジェネレーターの中の宣言の名前（`var await`・`var yield`）、static ブロックの `await`（`Unexpected reserved word`）、引数の中の await、`async function g(){ await }` は、本物が誤りにするが今は通す
- **ループ（3 回目の起動）で P2-009 を済ませた**：アロー関数の `{` 忘れ（`f = x =>\n  let y;` は let が名前で `Unexpected identifier 'y'`。strict は `Unexpected strict mode reserved word`）と、1 つの文の所（if・else・ループ・with・ラベルの後）の宣言
  （let は `Lexical declaration cannot appear in a single-statement context`・const・class は `Unexpected token`・関数は async・ジェネレーター・strict・非 strict の 4 つの文面）を本物と同じにした（`src/engine/parse.js` の `singleStatement`・`letAsName`）。
  `letAsName` の「`)`・`else`・`do` の後の let は名前」を木で見る形にし、`foo()\nlet x = 1;` が誤りになっていたのも直した
  - 範囲外で見つけたもの（直していない）：`with (a) function f() {}` は「with 文はまだ対応していません」が先に出る。`if (a) let let`・`let await`・`let get`・`let async` など V8 が別の字句にする語の後は、本物の文面（`Unexpected identifier 'let'`・`Unexpected reserved word` など）とずれるものがある
- **ループ（4 回目の起動）で P2-011 を済ませた**：引数の並びの空の所（`f(1,,2)`・`f(...,1)`。変換が落ちていた）を `Unexpected token ','`、「=>」の前の誤り（`f(1 =>`・`f(a +\n1 =>`・`x = 1 =>`・`f(-1 =>`）を左の式の始まりの行の
  `Malformed arrow function parameter list`、使えない所の super（関数の外・function の中・constructor でない所の `super(…)`・`super` だけ）を `'super' keyword unexpected here` にした（`src/engine/parse.js` の `argumentHole`・`malformedArrow`・`superWord`）。文字列の名前の `"constructor"` を constructor に組み直す（kind）のも直した
  - 範囲外で見つけたもの（直していない）：`f((1) =>` は本物が `Invalid destructuring assignment target`。`f(!a =>`・`x = a +\nb =>` は Lezer が名前のアロー関数と読み、本物の Malformed とずれる。かっこの中の `x = (1 =>` も同じ（本物は Malformed）
- **ループ（4 回目の起動）で P2-012 を済ませた**：タグの付かないテンプレートの誤ったエスケープ（`\x`・`\u`・`\u{` が 10FFFF 超え・8 進・`\8 \9`。`\u{` で変換が落ちていた）を本物と同じ文面（「\」の行）、
  ${ } の中の式の後に「}」が来ない（`` `${ a b }` ``・`` x = `a${b ``）を式の始まりの行の `Missing } in template expression` にした（`src/engine/parse.js` の `badEscape`・`templateEscape`・`missingBrace`）。タグ付きは通し cooked を null にする（acorn と同じ）
  - 範囲外で見つけたものは **P2-020 で済み**：文字列の誤ったエスケープ（`"a\x"`・`\u`）を「\」の行の本物の文面（`stringEscape`。書けない文字と同じく文字列の始まりで切って前を読む）、`` `${\x}` ``・名前のすぐ後の `\`（`a\x`。名前ごと書けない字句）を `Invalid or unexpected token`、書けない所の「`」（`` `${{` ``・`` {`a`: 1} ``）を `Unexpected template string`（`errorAt`）にした。範囲外（直していない）：strict の文字列の 8 進（`"use strict"; "\1"` は本物が `Octal escape sequences are not allowed in strict mode.`、今は通す）・文字列の値の 8 進のエスケープ（`'\1'` の値が `\x01` でなく `1`）
- **ループで P2-013 を済ませた**：名前の中の `\u`（`a\u0062`・`${\u0062}` の中も）を読み解いた名前と空白に置き換えて読み（行・列は同じ。`identEscapes`）、誤ったエスケープ・名前に使えない字・エスケープで書いたキーワード（`\u0069f`。プロパティの名前は通す。`escapedKeyword`）を本物と同じ文面にした
  - 範囲外（直していない）：`l\u0065t x = 1`（本物は誤り）・`o.#a`（クラスの外の private）・async の中の `var \u0061wait` は、今は通す
- **ループで P2-014 を済ませた**：for-in・for-of の書けない左辺（`for (1 of a)`・`for (a?.b in c)`・`for (a, b in c)`）を本物と同じ左辺の行の `Invalid left-hand side in for-loop` にし、`for (f() in a)`・`for ((a) of b)` は通す（回避 9 を広げた。`forLhs`・`forLeft`。ADR-101 の決定 10 に追記）。本体は見出しの後で組み直す
  - 範囲外（直していない）：`for ([1] of b)`（本物は `Invalid destructuring assignment target`）・`for (async of a)`・`for (let.x of a)`・`for ([...a, b] of c)` は本物が誤り、今は通すか別の文面。`x\n++\n;` は本物が `'++'`、今は `'+'`
- **ループで P2-015 を済ませた**：閉じていない `/*` を本物と同じ `/*` の行の `Invalid or unexpected token`（書けない文字と同じく前で切って読む。`f(1 /*` は missing )。`codeSkips` の `unclosed`）、`\r` 単独・`\u2028`・`\u2029` を行の区切りに数えた（`positions`。文字列の中も数える）。Lezer の 1 行のコメントは `\n` でしか終わらないので、Lezer に渡す前に、文字列・テンプレートの文字の所の外の区切りを `\n` にする（`lineBreaks`。同じ長さ）
  - 範囲外で見つけたもの：閉じていない正規表現（`x = /a\n/;`）は **P2-021 で済み**：始まりの「/」の行の `Invalid regular expression: missing /`（`unclosedRegExp`。Lezer の RegExp と、「/」の所の誤りの両方を見る。書けない文字と同じく前で切って読む）。範囲外（直していない）：中身の誤った正規表現の文面（`/a/gg` は本物が `Invalid regular expression flags`、`/(/` は `…: /(/: Unterminated group`。今は `Invalid regular expression: /(/` だけ）
- **ループ（5 回目の起動）で P2-016 を済ませた**：場所の違う private の名前（`a #b`・`{ #b: 1 }`）を本物と同じ `Unexpected identifier '#b'`（`errorAt`）、デコレーター（`@dec`。どこでも）を本物（Node 22）と同じ `@` の行の `Invalid or unexpected token` にした（`invalidChar` が `@` をいつも書けない字にする。ADR-101 の決定 7 に追記）。範囲外（直していない）：クラスの外の private の名前（`#b`・`x = #b;`・`a.#b`・`f(#b)`）は本物が `Private field '#b' must be declared in an enclosing class`（行 1 を出す）、今は別の文面か通す。`export @dec class A {}` は本物が `Unexpected token 'export'`
- 新しい JS 版の列は、評価器ができたら（Phase 2）`scripts/compare-three.mjs` の `ENGINES` と `tests/compare.test.js` に足す


## 2026-12-06（段階 S は済み。次は Phase 0）

### 今の状態

- 台帳 XR-029（田中さん「XR-029 を進めてください」、GoVisualizer のセッションから）。決まっていることは [start-plan.md](start-plan.md) の 1 節
- **段階 S（立ち上げ）は済み**：`feature/interp-core` の 939d706（共通コアのタグ multilang-core-2026.12.05 と同じ）から `feature/js-lezer` を切り、worktree `../JSInterpreter-lezer` を作った。
  CppVisualizer のハーネス（hooks 6 つ・印・わざと壊す確認（mutation）・文書のテスト・CI）を写した（対応は [development-plan.md](development-plan.md) の 5 節）
- 段階 S で決めた 6 つ（worktree の名前・ADR は 101 番から・新しいエンジンは `src/engine/`・テストは `node:test`＋jest・CI は `ci-js-lezer.yml`・ループは Phase 1 の後）は、
  田中さんが「OK」（12-06。[start-plan.md](start-plan.md) の 2 節）
- push 済み（12-06、田中さんの許可）：d20fdf6。最初の CI が失敗した（CI の取り出し先 `…/JSInterpreter/JSInterpreter` で、master を守る hook が自分を止めた）。
  [HAR-001](harness/HAR-001-ci-checkout-is-protected-name.md) で直した（取り出し先を `JSInterpreter-lezer` に・hook が自分のリポジトリを守らない）。わざと壊す確認（mutation）は 28 通り

### 次にやること

1. （済み）HAR-001 の修正 c53a8e3 を push し、CI（`ci-js-lezer.yml`）が通った（12-06）
2. Phase 0（スパイク。人とのセッション）：`@lezer/javascript` を入れて評価する（今のパーサーのテスト・194 本を読めるか、エラーの位置）。
   ESTree の名前への組み直し、小さな評価器（共通コアの `drive`）、本物の Node との比べ方（出力・例外の文面・`node:inspector` で変数の状態）を決めて ADR-101〜に書く
3. 台帳 XR-029 の進み具合と地図の worktree の行は書いた（agentic-coding-notes 70a74a4、push 済み）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く

