# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。ループで構文エラーを本物にそろえた（P2-001〜024・010。進捗の P2 はすべて済み））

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

1. ループの 4 回目の起動は 7 回で止まった（P2-016〜021 済み、P2-022 は人に返り片付けた。LOOP-001）。a39065e と台帳 XR-032（7162b81）は push 済み
2. **ループの 5 回目の起動（`--items 3`、2026-12-06、田中さんの依頼で人のセッションが起動）**：P2-023・024・010。P2-023 は済み（for の左辺の `[`・`{` を分割の形に直す・かっこの引数の確かめ・「...」が最後でない・for-of の async と let）。
   P2-010 は済み（30 件をテストに移した。エンジンは変えていない）。P2-024 は済み（エスケープの let をいつも名前に（`escapedLets`）・宣言していない private の名前（`privateName`。本物が気づく所で順を比べる）・async の中の宣言の await・with より構文エラーが先）。終わったら報告し、push の許可を取る。
   範囲外の残り（上）は項目にせず、構文エラーの作業を閉じて Phase 2 の本体に進む案を田中さんに出している（返事はまだ）
3. Phase 2（評価器の作り直し）：ADR-102 の形で `src/engine/` に評価器の骨組みを人のセッションで作り、その後の項目を進捗に足す
4. 田中さんが選んだもの（2026-12-06）：D-003 は `process.stdout.write` を新しい JS 版に用意する。D-012 は strict でないモードも本物に合わせる（ADR-102 の決定 7）。
   D-011（`let = 5;`）はパーサーの回避 8 で済み（ADR-101 の決定 9）。どれも評価器の分は Phase 2 で作る

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
