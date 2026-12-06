# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。ループで P2-101〜110 を済ませた。進捗の「まだ」はない。a32d3f8 の後のコミットは push の許可待ち）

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
