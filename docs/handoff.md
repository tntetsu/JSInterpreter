# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-15。段階 7（XR-060）は済み：機能の項目・タグ・試しの公開・4 つの言語のタグ上げ・画面の入力欄・インタープリター単体 0.1.0 の Release。次は学期後の Phase 6）

### 今の状態

- **12-15 のループの回（P7-009）**：`Proxy`・`Proxy.revocable` を入れた（`src/engine/proxy.js`。wip/p7-009-proxy-2 を取り込み、残りを直した：投げた Proxy・鎖に Proxy がある物の instanceof（`touchesProxy`・コアの `markOpaque`）、new・extends の余計な `get`・`construct`（ホストの関数が作った this を使い回す）、for…in の `has`、`%s`、`structuredClone`、strict の set の罠の文面、`%o` の `Proxy [ もと, ハンドラー ]`、写しと値の種類の判定の鎖のたどり方、投げた Proxy の toJSON）。ついでに strict で伸ばせない物に足す文面（`Cannot add property n, object is not extensible`。Proxy は `define`）も本物に合わせた。捕まえなかった Error でない物の文面が本物（inspect）と違うのは前からのまま。例 `tests/cases/33_proxy.js`・`tests/engine-eval.test.js` の罠を数える比べ。Proxy の Proxy の `console.log` の Node の癖は ADR-107 の B6 に書いた（違いの一覧には足していない。要れば人が選ぶ）。ブランチ `wip/p7-009-proxy-2` は消してよい。push はしていない
- 台帳 XR-029。段階 S・Phase 0〜5・段階 L は済み（ADR-101〜106。Phase 5 は [phase5-report.md](phase5-report.md)）。違いの一覧は [differences.md](differences.md)（D-001〜022）
- **タグと公開**（12-07、田中さんの許可。経緯は [handoff-history.md](handoff-history.md)）：画面 `multilang-2026.12.07.3`（48ea7e0）・エンジン `multilang-lezer-2026.12.07.2`（91da654。
  共通コア `multilang-core-2026.12.07` を取り込んだもの）。試しの公開 <https://tntetsu.github.io/JSVisualizer-preview/>（手元 `../JSVisualizer-preview`。`deploy.yml` の `env` のタグで出す版を決める）は、画面 `.3` とエンジン `multilang-lezer-2026.12.08.3`（共通コア `multilang-core-2026.12.08` を含む）。
  ほかの言語の CI・deploy のエンジン（`INTERP_LEZER_REF`。12-08 に読んだ）：4 つとも `.12.08.2` に上げた（台帳 XR-037）。12-08 に、このセッションが 4 つのセッションへ SendMessage で `.12.08.2` に上げる依頼を送り、4 つとも上げた（Java aaa52df・C++ 07f940d は push 済み、Python 36b627f も push 済み（CI 成功）、Go 3c2db0d も push 済み。4 つとも済み）。
  台帳 XR-037 の 4 行（88c29e3・e6a46f5・7259d07・8751103）は、このセッションが 8751103 を名指しして 1 回で push した（田中さんの許可）
- **ループの項目 P5-001〜009 はすべて済み**（12-08。記録 0047〜0055。[progress.md](progress.md) の「Phase 5 の後の残り」）。
  P5-001・009 はループがコミットできずに人に返し、人のセッションで差分を読んでコミットした（原因はどちらもほかのリポジトリ：台帳の一覧の古さ・CppVisualizer の HAR-039。
  HAR-039 はこちらの HAR-005 の写し戻しで写すものはなく、印を Cpp-HAR-039 に上げた）。
  各回が「気づいた残り（項目にしていない）」は、記録（[loops/runs/](loops/runs/) の 0049〜0054）にある
- **P5 の直しを載せた**（12-08、田中さんの許可）：エンジンのタグ `multilang-lezer-2026.12.08`（1b38bf2）を push。preview の `ENGINE_REF` を上げて push（009383d）、
  Pages のビルド・公開ページ（エラーなし・新しいエンジン）を確かめた。画面の JS の題材 58 本を前のエンジン（91da654）と比べ、出力・変数は同じ、
  humanStep だけが 3 本（`asyncAwait`・`eventLoopOrder`・`promiseAll`）で、ジョブから呼んだコールバックの本体にも止まる（P5-003 のとおり）。
  画面のタグは `.3` のまま（check-siblings は相手にも今のエンジンを入れるので、エンジンの違いは見えない）
  続けて P5-010〜014 も載せた（12-08、田中さんの許可）：エンジンのタグ `multilang-lezer-2026.12.08.2`（838922b）を push、preview の `ENGINE_REF` を上げて push（bb10443）。
  Pages のビルド・公開ページ（エラーなし・新しいエンジン）を確かめた。画面の JS の題材 58 本は前のエンジン（1b38bf2）と出力・変数・humanStep がすべて同じ
- **push**：このリポジトリは、この行を書いたコミットまで push した（12-08、田中さんの許可。push していないものは `git log --oneline @{u}..HEAD` で見る。push のたびにこの行を書き換えない）。
  台帳は、CppVisualizer のセッションの push で、こちらの 6067685・56015aa・37c160b もまとめて出た（その件が Cpp-HAR-040。手元に push していないコミットはない）
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼。
  **P5-013・014 も済み。まだの項目はない**（12-08。記録 0050・0051・0054 の「気づいた残り」から田中さんが選んだ。[progress.md](progress.md) の最後の節）
- **P5-014 は済み**（12-08。ループ）：組み込みの中で関数を文字列にする所も表のソースに（`host-errors.js`）。配列の `toLocaleString`・`Object.prototype.toLocaleString` は自前で動かし、
  引数・this を文字列にする組み込み（文字列のメソッド・`String.raw`・`Error` の類・`RegExp`・`encodeURI` の類・`Symbol`・`new String`）は表 `STRING_ARGS` で先に `stringOf`。
  `f.call`・`f.apply`・`Reflect.apply` は中の f を直に呼んだのと同じに通す。new は `hostConstruct`。例は `engine-eval.test.js`。
  気づいた残り（項目にしていない）：評価器が自分で動かす計算したプロパティ名（`o[f] = 1`・`{ [g]: 1 }`）は、まだ評価器の中のソースが出る
- **P5-011 は済み**（12-08。ループ（記録 0057）が `tests/docs.test.js` の Cpp-HAR-040 の印で落ちて人に返し、人のセッションで片付けた）：ジェネレーターの中のクラスの
  `extends yield` を本物と同じ strict の文面に（`parse.js` の `heritageYield`）。Cpp-HAR-040（共有のリポジトリのブランチの push は、確かめたコミットを名指しした
  `push origin <コミット>:main` だけ）を `command-guard.py` に写し、印を Cpp-HAR-040 に上げた。HAR-040 の追記（名前だけのタグの判定を、テストの中で作ったリポジトリで確かめる）も写した
- **P5-010 は済み**（12-08。ループが人に返し、人のセッションで片付けた。[loops/inbox.md](loops/inbox.md)）：比べる道具のエンジンの側（`tests/tools/state-changes.js`）が、await で止まって外したフレームを覚え、再開したら戻す。
  台帳の一覧の作り直し（ループが外のスクリプトで書いた）は台帳でコミットした（56015aa。push していない）。
  ループの hook が、リポジトリの外のスクリプトを動かすのを止めるようにした（[LOOP-002](loops/LOOP-002-outside-script-wrote-ledger.md)。hook を変えたら `TMPDIR=/tmp npm run mutation:check`）。
  気づいた残り（本物の側 `node-oracle.js` の癖。項目にしていない）：同期で呼んだ async 関数が await すると、V8 の 1 歩ずつの実行は続き（ジョブ）を追い、同期の部分の残りの止まる所を飛ばす

- **共通コア `multilang-core-2026.12.08`（b5d2906。共通コアのセッションが push 済み）を取り込み、P5-016 を直した**（12-08、田中さんの了承）：件 A（式の本体が呼び出しの関数の呼び出しにも止まる。記録 0049）・
  件 B（`ExecutionError` は利用者のコードを呼ばない。記録 0053）。エンジンの側は `debugger.js` の `thrownText`（Error でない値の文字列を記録を閉じる前に 1 回だけ作る）と、比べる道具 `next-js.js`。
  画面の JS の題材 58 本を `.12.08.2` と比べ、変わったのは `sortByStringKey` の humanStep だけ（3 → 6。`sort(` の呼び出しと式の本体のコールバックに止まる。件 A のとおり）。
  取り込みと P5-016 は 4bf89d8 にコミットした（ブランチは push していない。タグの push でコミットはリモートにある）。田中さんの許可を取って、下のとおりタグと preview に載せた：
  エンジンのタグ `multilang-lezer-2026.12.08.3`（4bf89d8）を push、preview の `ENGINE_REF` を上げて push（d925387）、Pages のビルド・公開ページ（エラーなし・新しいエンジン）を確かめた（12-08、田中さんの許可）。
  4 つの言語が、共通コア `.12.08` とエンジン `.12.08.3` に上げて push した（12-08。C++ bb9229b・Java d0aec68・Go 9646b74・Python 3c8c40d。Python は式の本体が呼び出しのラムダで止まる所が増えた。題材の画面は 4 つとも変わらない）。
  台帳 XR-037 の 4 行と XR-042 の 1 行は、このセッションが 2a94b2e を名指しして push した（田中さんの許可）。
  途中で CppVisualizer に HAR-041（タグの一覧の形を、タグを作る形と取り違えない。台帳 XR-042）が増え、こちらにも写した（`commit-gate.py` の `tag_creates`。印は Cpp-HAR-041）
- **P5-015 は済み**（12-08。ループ）：計算したプロパティ名（ToPropertyKey）を `host-errors.js` の `propertyKey`（toPrimitive の string。関数・クラスは表のソース）に。`o[f]`・`{ [g]: 1 }`・クラスの `[f]() {}`・分割代入・`delete o[f]`・`f in o`（`binaryOp` の `in`）も。例は `engine-eval.test.js`
- **P7-013 は済み**（12-15。ループが人に返し、人のセッションで `allowed` に `lib`・`dist` を足してコミットした。[loops/inbox.md](loops/inbox.md)）：インタープリター単体の配布物（ADR-107 の B8 後半）。`scripts/build-lib.mjs`（Go の写し。`dist/` に `js-interpreter.js`（ブラウザでも動く ES モジュール 1 つ。先頭にライセンスの表示）・`js-interpreter-cli.mjs`。`BUILD.core` は `src/core/` を最後に変えたコミットに付いた `multilang-core-*` のタグ。`--release` の確かめ。タグ名は `js-interpreter-vX.Y.Z`）・`scripts/run.mjs`（CLI の元。console.error・warn は標準エラー、エラーは本物の node と同じ頭の形、終了コード 0／1／2）・`lib/example.html`・`docs/library.md`／`.en.md`（Known Limitations の例と名前の表をテストがエンジンの表と照らす）・README の 1 節。テストは `tests/library.test.js`（配布物を import して全部の例でソースと同じトレース・CLI・利用例を本物と比べる）。分かったこと：esbuild でまとめると名前のぶつかる `require` が `require2` になり `require.name` が変わるので `keepNames: true` にした（**画面（`../JSVisualizer-multilang`）のまとめ方も同じことが起きていないか、人のセッションで確かめる**）。残り（人のセッション）：Release・公開・前の版と比べる道具・doctor の知らせ・`coverage:check`／`mutation:check` が `src/lib/`・`scripts/run.mjs` を測らないこと
- **P7-012 は済み**（12-15。ループ）：インタープリター単体の表の層（ADR-107 の B8 前半）。`src/lib/js-interpreter.js`（`run`（投げない）・`createDebugger`・`traceToJSON`（`flows` も。Go と同じ欄）・`BUILD`）・`to-json.js`（`toJSON`・`repr`・`typeName`）・`version.js`（0.1.0）。種類は `values.js` の `describeValue` だけで見分け、ゲッター・toString を呼ばない。`repr` は `inspect.js`（console.log と同じ。写しの印のゲッター・Promise は本物と同じ書き方に戻す）。JS に固有の決めごと：`error.type` は例外の名前（data の `name` の欄）、まだ扱わないものは `UnsupportedError`（構文は syntax-error、実行中は runtime-error）、Error でない値を投げたら `Throw`（`error.value` に toJSON）。数は有限ならそのまま、NaN・±Infinity・-0 は `{type: 'number', value}`、undefined は `{type: 'undefined'}`、配列の穴は `{type: 'empty'}`。`createDebugger` は流れの再開の表（`_resumes`）をトレースに結んだ WeakMap から渡す（人の単位の停止点が JSDebugger と同じ）。テストは `tests/library.test.js`（repr を本物の util.inspect と比べる・全部の例で決めた形でない値が出ない）。気づいた残り：エラーの `type` の決めごと（`Throw` など）と値の JSON の形は、P7-013 で作るライブラリの説明（日本語・英語）に書く（田中さんが見て直すなら版を上げる前に）。`coverage:check`（行 8821 = `src/engine/` だけ）と `mutation:check` は `src/lib/` を測らない（ハーネスの変更なので人のセッションで）
- **P7-011 は済み**（12-15。ループ）：`readline`（ADR-107 の B7 (b)。`src/engine/readline.js`）。`require('readline')`・`node:readline` の `createInterface`（input は `process.stdin` だけ、output は `process.stdout` か無し）、Interface の `on`・`once`・`addListener`・`off`・`removeListener`・`emit`・`close`・`question`・`[Symbol.asyncIterator]`。`process.stdin`（列挙しない。`resume`・`setEncoding` だけ）。ほかは UnsupportedError。入力はイベントループの I/O の段（`timers.js` の `runLoop` の `io`。タイマーの段とチェックの段の間）で、改行で終わる行をまとめて → マイクロタスク → 最後の行と close。例は `tests/cases/30〜32`（.stdin つき）・`engine-eval.test.js`。比べる道具の `repr.js` は Interface と readline のモジュールの中身を比べない。本物で確かめたこと（ADR-107 の書き方と違う所）：本体の 0 ms のタイマーと行の順は本物では決まらない（行が先のこともある。エンジンは ADR のとおりタイマーが先）、`on('line')` はまとまりの行の間にマイクロタスクを動かさない（for await は行ごと）。途中で close しても同じまとまりの残りの行は届く（本物と同じ）。気づいた残り：`const fs = require('fs')` の変数の比べ方（P7-010 の残り）は直していない。`console.log(rl)` の書き方は本物と違う
- **P7-010 は済み**（12-15。ループ）：標準入力の土台（ADR-107 の B7 (a)）。`new JSDebugger(src, { stdin })`・`Interpreter` の `opts.stdin`。`require`（`interpreter.js` の `makeRequire`）は `fs`・`node:fs`（同じ物）だけ、`readFileSync('/dev/stdin' か 0, 'utf8')` は 1 回目に全部・2 回目から空（本物にパイプで渡したときと同じ）。ほかの形・`fs` のほかの関数（`UNSUPPORTED_FS`）・ほかのモジュールは UnsupportedError、`require(1)` は本物と同じ TypeError。比べる道具：例と同じ名前の `tests/cases/*.stdin`（`corpus.js`）を本物（`node-oracle.js`。道具への JSON を頭に載せ、bash の `< <(cat …)` で本物のパイプにする。spawnSync の標準入力はソケットで `/dev/stdin` が開けない）とエンジン（`next-js.js`）に渡す。例は `tests/cases/29_stdin.js`・`engine-eval.test.js`。今の JS 版の違いを D-023（今の JS 版の不具合）として一覧に足した。README の表を直した。気づいた残り：`const fs = require('fs')` と変数に入れると、比べる道具の変数の書き方が本物（fs の全部の関数）と合わない（例では避けた）。README の「扱えるようになったもの」に例はない（表の例は標準入力を渡さない）
- **P7-008 は済み**（12-15。ループ）：`console.time`・`timeEnd`・`timeLog`（`interpreter.js` の `makeConsole`）。時間は仮の時計（`timers.js` の `elapsed`）、書き方は Node の `formatTime`（`1.500s`・`1:01.000 (m:ss.mmm)`）。ないラベル・同じラベルは本物と同じ警告（level `error`、初めてだけ `--trace-warnings` の案内の行、group の字下げ付き）。本物と同じく process.nextTick の列（`this.ticks`。利用者は積めない）に積み、同期の部分の後・マイクロタスクの前に出す。プロセスの番号は決まった `(node:1000)`（本物は毎回違う）。README の表から名前を消した。例は `engine-eval.test.js`（数の所を除いて本物と比べる）。気づいた残り：README の「扱えるようになったもの」の表には例を足していない（時間の数が本物と合わないので、表の例のテストに載らない）
- **P7-007 は済み**（12-15。ループ）：`URL`・`URLSearchParams`・`atob`/`btoa`・`AbortController`・`Iterator` はホストのもの（`HOST_GLOBALS`）。`AbortSignal.timeout`・`performance`（`now` は仮の時計、ほかは UnsupportedError）・`setImmediate` は `timers.js`、`crypto` は `randomUUID`・`getRandomValues` だけ（`subtle` は UnsupportedError）。イベントループは Node の段（タイマーの段 → チェックの段。`timers.js` の `runLoop`）。本体で作った `setTimeout(f, 0)` と `setImmediate` の順、`setImmediate` の中で作ったものとタイマーの順は本物でも決まらない（エンジンは仮の時計が進まないので setImmediate が先）。`console.log` の書き方（URL・URLSearchParams・AbortController・AbortSignal）は `inspect.js`、変数の写し（URL・URLSearchParams）は `debugger.js`。例は `tests/cases/28_web_apis.js`・`engine-eval.test.js`。気づいた残り：比べる道具（`state-changes.js`）が、ジェネレーターに使った反復子のヘルパーのコールバック（`gen().map(f)` の f）の変数を落とす（エンジンは記録している）。本物の 1 歩ずつの実行は Node の内部から呼ぶコールバック（`URLSearchParams.forEach`）に止まらない。`console.log(performance)` は `Performance {}`（本物は中身を書く）。Immediate の物の Node の中の欄（`_idleNext` など）はない。`setTimeout` の引数の誤りに `code`（ERR_INVALID_ARG_TYPE）がない
- **P7-006 は済み**（12-15。ループ）：型付き配列（11 種類）・`ArrayBuffer`・`DataView`・`TextEncoder`/`TextDecoder` をホストのものとして渡す（`interpreter.js` の `HOST_GLOBALS`。コールバックは配列と同じく入れ子の drive）。`console.log` の書き方は `inspect.js`（`Uint8Array(3) [ … ]`・`[Uint8Contents]`・DataView の `[buffer]`・TextEncoder は本物どおり `{ encoding }`）。変数の写し（`debugger.js` の `cloneHostCollection`）は中身を写し、同じ ArrayBuffer を見る物は写しでも同じ写しを見る。describeValue は `object`。`structuredClone` も型付き配列・ArrayBuffer・DataView を写す。よくある 2 つの例外に日本語。README の表を直した。例は `engine-eval.test.js`・`engine-values.test.js`。気づいた残り：`structuredClone` の `transfer`（ArrayBuffer を切り離す）は、まだ DataCloneError のまま。`TextEncoder` を深さの外に書くときの本物の形は確かめていない
- **P7-005 は済み**（12-15。ループ）：`Intl` を足した（`intl.js`。中身はホストの Intl を実行ごとに写した物。既定のロケール・時間帯はホストのもの）。DateTimeFormat だけ包み、`format()`・`formatToParts()` に日時を渡さないときは仮の時計の「今」を書く（`timers.js` の `now`）。プロトタイプはホストのものの写し（継ぐと `console.log(Intl.DateTimeFormat.prototype)` の書き方が変わる）。README の表から名前を消し、例を足した。例は `engine-eval.test.js`。気づいた残り（項目にしていない）：本物（V8）は `format` と `formatToParts` を結んだ文字列で、AM の前の空白が違う（U+0020 と U+202F。本物どおり）
- **P7-004 は済み**（12-15。ループ）：`structuredClone` を自前で写す（`structured-clone.js`。ホストのものは使わない：自前の Promise・ジェネレーターを写してしまう）。Map・Set・Date・RegExp・包み・循環・Error の類（名前で決まる・message・stack・cause）・transfer・写せない物の `DOMException`（`DataCloneError`。文面は V8 の書き方）。`DOMException` をグローバルに足した。README の表から名前を消し、例を足した。例は `engine-eval.test.js`。気づいた残り（項目にしていない）：`console.log(Object(2n))` が本物の `[BigInt: 2n]` でなく `BigInt {}`（inspect.js）。`arguments` の物は本物は写せない（`#<Object> could not be cloned.`）が、写す。`console` のような組み込みの関数を中に持つ物の文面は評価器のソースになる
- **P7-003 は済み**（12-15。ループ）：README（英・日）の「扱えない構文」（`with`・`import`・`export`）・「扱えるようになったもの」（新しい節。例と出力）・「実行時の制限」（名前の表・仮の時計・ステップ・深さ）を新しいエンジンに合わせた。`tests/docs.test.js` が、例をエンジンと本物で動かし、名前の表を `interpreter.js` の `UNSUPPORTED_*`・`BROWSER_GLOBALS` と照らす（B を足して表から名前を消したら README も直す）。人のセッションで：台帳 XR-057 を済みに（ループは台帳を変えない）。README のほかの所（テスト数 324・Features・Architecture など）は master の写しのまま（マージのときに書き換える）

### 次にやること

0. **台帳 XR-060（機能の水準をそろえる）の項目 P7-001〜013 は済み**（12-15。ループ 4 回の起動。記録 0062〜0075。[ADR-107](adr/ADR-107-feature-parity.md)・[progress.md](progress.md)）。止まった 3 回は片付けた（[loops/inbox.md](loops/inbox.md)：hook の読み違い [LOOP-003](loops/LOOP-003-heredoc-data-read-as-command.md)・共通コア・直下の `lib/`）。
   共通コア（81c7ef2）とタグ `multilang-core-2026.12.15`・このブランチは push した（12-15、田中さんの許可）。CI だけで落ちた 1 件は直した（[HAR-006](harness/HAR-006-ci-shallow-checkout-no-tags.md)）。残り（人のセッション。順に。push・タグの push・公開はそのたびに田中さんの許可）：(1) 済み、(2) エンジンのタグ `multilang-lezer-2026.12.15`（7621bec）と試しの公開（preview 37819be。公開ページをブラウザで確かめた。画面の JS の題材 58 本は `.12.08.3` と出力・humanStep が同じ、変数は `console` に `time` などが増えただけ）は済み。4 つの言語も共通コア・エンジンを `.12.15` に上げた（古い共通コアとの違いは 4 つとも 0。push 済み：Python b31f67d・Java 63a4795・C++ 8fb72ec・Go 52156d2。CI の結果は各セッションに返す）、(3) 画面の入力欄は済み（JSVisualizer の feature/multilang 285af83・タグ `multilang-2026.12.15`。6 つの言語の check-siblings は違い 0。preview 804e987 で公開し、公開ページで入力欄を確かめた。`require.name` も直した）。欄をいつも出すことは D-024 として田中さんが選ぶ、(4) インタープリター単体 0.1.0 は済み：GitHub の Release <https://github.com/tntetsu/JSInterpreter/releases/tag/js-interpreter-v0.1.0>（7f3622a。取ってきたファイルで動くことも確かめた）。Pages の `lib/` に置くのはマージのとき。npm の `js-interpreter` は別の人のパッケージ（ADR-107 の追記）、(5) 台帳 XR-050・057・060 は済みに、比較表も直した
1. **Phase 6（違いを選ぶ・マージ）は学期後（2027-01-20〜）**。田中さんが違いの一覧から 1 件ずつ選ぶ（台帳 XR-001）。違いの一覧を今の状態に直すこと・演習のヒントやマニュアルへの影響を調べること・マージの手順書も、授業が終わってから（2027-01-20〜）始める（2026-12-16、田中さんの決定。それまでは勧めない）
2. ループの項目はすべて済み（P5-001〜016）。**残りは問題が出たときに対応する**（12-08、田中さんがクローズ）：message が getter の Error を投げたときの画面の文面（`[object Object]`）、
   ネイティブが同じコールバックを何度も呼ぶとき本体の最初の文に止まるのは 1 回目だけ（共通コアの humanStep の制限）、本物の側（V8）の await の後の止まり方の癖（記録 0056）
3. **TypeScript は Phase 6 のマージの後**（台帳 XR-061。2026-12-27、田中さんの決定）：エンジンは JSInterpreter の中（このブランチではやらない。マージの後の master から TS 用のブランチを切る）、画面とサイトは新しい薄いリポジトリ `TSVisualizer`。型エラーを見せるかは未定

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
- 新しいエンジンのタグを付けたら、ほかの言語のセッション（Go・Python・C++・Java）には、このセッションが SendMessage で直接依頼する（`ListAgents` で探す。2026-12-08、田中さんの依頼）
  12-08 に、各リポジトリの CLAUDE.md に「この依頼は、タグの書き換え・確認・コミット・台帳 XR-037 のコミットまで尋ねずに進めてよい。push は依頼元が行う」決まりを入れた（4 つとも同じ文面。C++ 35ab202・Go a3397d6・Java 606766a・Python 2deab62。このセッションが田中さんの許可で push した。文書だけで CI は走らない）。
  文面は田中さんが決めた（提案＋Go の (1) 古い共通コアと新しい共通コアで止まり方を直接比べる・(2) CI の結果を依頼元が見て各セッションに返す＋Python の 2 報告に振る舞いの変化を確かめた結果を入れる）。
  このセッションの役目：依頼に、変わるはずの振る舞いを書く。各セッションのコミットの後、田中さんの許可を取って `git -C ../<リポジトリ> push origin <コミット>:main` で push（公開も同じ）し、CI の結果（run の番号か、落ちた知らせ）を各セッションに返す。
  CI の結果を返すことは文章の決まりだけ（hook はない）。田中さんは今のままで様子を見ると決めた（12-08）。漏れが起きたら hook にする（他のリポジトリへの push の後、CI の結果を返すまで応答を終えられないようにする）
