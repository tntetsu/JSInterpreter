# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-07。ループの 11 回目：P4-001（タイマーと仮の時計）・P4-002（Promise の残り）・P4-003（表示）・P4-004（例外の行）・P4-005（本物との比べ方）・P4-006（await の停止点。ループの 13 回目）・P4-007（async ジェネレーターと for await）が済んだ。Phase 4 の項目はすべて済み）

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

1. **ループの 13 回目**（`--items 2 --hours 5`。P4-006・P4-007）の結果（記録 0045〜と inbox）を見る。Phase 4 を閉じるか（開発計画の表・CLAUDE.md のステータス・ADR-105 の結果）を人のセッションで決める。わざと壊す確認（mutation）が変わった通りだけになって、1 項目の時間がどれだけ縮むかも見る。
   **XR-034・Cpp-HAR-036 の写し（人のセッション、12-07。**bc59ef0 まで push した**（田中さんの許可。台帳も 515cc98 まで））**：わざと壊す確認（mutation）は、ふだんは壊すファイルかテストのファイルが変わった通りだけ、全部（`-- --all`）は高々 1 日 1 回人の手で（田中さんの決定）。
   `mutation-check.mjs`（通りごとの印・`--status`）・`commit-gate.py`・`handoff-show.py`（1 日たったら知らせる）・`harness-stamp.mjs`・`loop.mjs`（関わる通りの印を確かめる）・`tests/harness.test.js`・`tests/loop.test.js`・ループの指示・CLAUDE.md・ハーネスの README（反映済み Cpp-HAR-036）。
   確認：`npm test`（node:test 221 本・jest 317 本）・`coverage:check`・わざと壊す確認（mutation）`--all` 98 通り（6 分 13 秒。印に fullAt）・続けて引数なしは「変わった通りはない」で 1 秒。台帳 XR-034 に JS の写しの済みを書いた
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜け（全体の計算が、ほかの流れのイベントのはさまったループの範囲で止まる）があるかを見る（あれば台帳に XR を立てる）
4. 残り（項目にしていない）：`yield*` で止まった外側の流れの行（Phase 5 の画面の前に決める）・ジェネレーターの中の名前の `yield` の構文エラー・`*constructor` の誤りの行・
   Phase 2 の「残り」（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）
5. ほかの言語が共通コアのタグを上げるときは、何もしなくてよい（XR-033 の誤りは JS だけに出る）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
