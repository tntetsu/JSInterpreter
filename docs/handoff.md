# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。Phase 2 は済み。Phase 3 の設計 ADR-104 を採用。次は Phase 3 の骨組み。a32d3f8 の後のコミットは push の許可待ち）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0・Phase 1・段階 L・**Phase 2** は済み（[phase0-report.md](phase0-report.md)・[phase1-report.md](phase1-report.md)。ADR-101〜104）。
  比べる道具は `tests/tools/`・`npm run compare`、違いの一覧は [differences.md](differences.md)
- **Phase 2 の結果**：評価器 `src/engine/interpreter.js`（ジェネレーター＋トランポリン、値はホストの値。ADR-102）・`environment.js`・`inspect.js`・`debugger.js`（`JSDebugger`）・`host-errors.js`。
  `npm run compare` で、新しい JS 版は 212 本中 209 本が本物と同じ（残りは async の D-013 が 2 本（Phase 4）・意図した違い D-006）。まだ一覧にない違いは 0。
  項目ごとの中身と「残り（項目にしない）」は [handoff-history.md](handoff-history.md) の「Phase 2 を閉じた時点」の節と [progress.md](progress.md)（P2-101〜110）
- **ループの 8 回目の起動**（`--items 2`。記録 0033・0034）：P2-109（`x++()` を構文エラーに。`parse.js` の `postfixTail`）・P2-110（`static` の後の改行。`staticBreak`）の 2 回とも済み・
  約 53 分・約 4.0 ドル・人に返したものなし。進捗の「まだ」はない
- **push していない**：a32d3f8 の後の 14 コミットと、この引継ぎのコミット
- D-014 は田中さんが (a) を選んだ（今の `[TypeError: …]`。意図した違い）
- **ADR-104（ジェネレーター）を採用**（[adr/ADR-104-generators-as-flows.md](adr/ADR-104-generators-as-flows.md)）：ジェネレーター 1 つに Trampoline 1 つ・`yield` は PAUSE の合図・
  共通コアの `FlowRecorder`（`trackWrites: false`）で main とジェネレーターを流れにし、`next`／`yield` で `switchFlow`。
  田中さんが決めた 3 点：流れの名前は `gen: count(3)`（Python と同じ）・`yield*` の内側も別の流れにして外側の上につなげる・止まっているジェネレーターは Python と同じ「止まっている行と変数の箱」
- ループ：仕様 [loops/README.md](loops/README.md)・指示 [loops/prompt.md](loops/prompt.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼で、人のセッションが `node scripts/loop.mjs --items N` を裏で流す

### 次にやること

1. a32d3f8 の後のコミットの push は、田中さんの許可を取ってから
2. **Phase 3 の骨組み**（人のセッション。ADR-104 の決定 1〜5）：ジェネレーターの物（自前の %GeneratorPrototype%）・1 つごとの Trampoline・`next`／`yield`・`FlowRecorder`・深さの入れ替え。
  今は `function*` を呼ぶと `interpreter.js` が JSUnsupportedError を投げる所を置き換える。ジェネレーターを使わない 212 本のトレースが変わらないことを確かめる
3. 骨組みの後、ADR-104 の「進め方」の残り（`yield*`・`return`／`throw`・決定 3 の約束・ジェネレーターのメソッド・決定 6〜8・`tests/cases` の例）を進捗の P3-NNN にしてループに回す
4. Phase 2 の「残り（項目にしない）」から項目を作るか、違いの一覧に番号を足すか（今の JS 版の `arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行）は人のセッションで
5. Phase 4（async／await）は、ADR-104 の後に別の ADR で（ADR-102 の決定 6）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
