# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。ループで P2-101（クラス）・P2-102（strict でないモードの残り）を済ませた。次は P2-103〜）

### 今の状態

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
- 見つけた残り（項目にしない）：静的な初期化の中の最後の宣言の後に止まる所がないとき、本物は記録しない（新しい JS 版も同じになった）。`extends null` の `inspect` は確かめていない。
  P2-102 で：関数の中でホストの組み込みが投げた例外（`arguments.callee` など）を外で捕まえると、変数の状態の変化の深さが本物と違う（P2-102 の前から。`function f(a = 1) { return arguments.callee; } try { f(); } catch (e) {}` で `0:e` が出ない）。
  組み込みと同じ名前の `var`（`var console;` など）はグローバルのオブジェクトに写さず、本物と違って `undefined` で隠す。strict でない arguments は Proxy なので、P2-103 の `[Arguments]` の書き方は `Object.prototype.toString` で見分ける。
  今の JS 版には `arguments` がない（`未定義の変数: 'arguments'`）が、違いの一覧に番号がない（17・18 の例では、分ける道具の D-007 の当て方が広く、そちらに入る）。番号を足すかは人のセッションで
- 違いの一覧に足した：D-013（新しい JS 版がまだ扱わない構文。直す）・**D-014（`console.log(例外)` の書き方。田中さんが選ぶ）**。新しい JS 版の列を埋めた
- わざと壊す確認（mutation）に ADR-102 の 6 通りを足した。カバレッジの許可リストに、届かない守りの行を 3 つ（理由つき）

### 次にやること

1. **田中さんに選んでもらう**：D-014（`console.log` に例外を渡したときの書き方。(a) 今の `[TypeError: …]`、(b) 1 行目と利用者の場所だけ）
2. 後半の項目 P2-103〜108 は [progress.md](progress.md)。ループの起動は田中さんの依頼で（`node scripts/loop.mjs --items N`）
3. Phase 3（ジェネレーター）・Phase 4（async／await）は設計を人のセッションで（ADR-102 の決定 3・6）
4. 田中さんが選んだもの（2026-12-06）：D-003・D-012 は新しい JS 版で本物に合わせた（D-012 の残りも P2-102 で済み）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
