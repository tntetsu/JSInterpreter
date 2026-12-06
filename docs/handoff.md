# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。Phase 3 は済み（P3-001〜005）。今の JS 版が扱わない機能を D-015〜017 にした。次は Phase 4 の ADR）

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

### 次にやること

1. push は田中さんの許可を取ってから（851a243・記録 0039・Phase 3 を閉じたコミット）
2. **Phase 4（async／await）の ADR** を人のセッションで書く（ADR-102 の決定 6。async 関数も流れにするか・自前のジョブの列。D-010・D-013）
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜け（全体の計算が、ほかの流れのイベントのはさまったループの範囲で止まる）があるかを見る（あれば台帳に XR を立てる）
4. 残り（項目にしていない）：`yield*` で止まった外側の流れの行（Phase 5 の画面の前に決める）・ジェネレーターの中の名前の `yield` の構文エラー・`*constructor` の誤りの行・
   Phase 2 の「残り」（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）
5. ほかの言語が共通コアのタグを上げるときは、何もしなくてよい（XR-033 の誤りは JS だけに出る）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
