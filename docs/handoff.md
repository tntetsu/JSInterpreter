# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-06。構文エラーを本物にそろえた（P2 はすべて済み）。次は Phase 2 の本体（評価器の骨組み））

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
