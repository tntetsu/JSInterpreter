# JS の Lezer 化と評価器の作り直しを始める計画（2026-12-06、GoVisualizer のセッションで作成）

> 台帳 XR-029（`../agentic-coding-notes/cross-repo/XR-029-js-generators-async.md`）の「範囲を広げた」の節（2026-12-05、田中さん「案のとおりで進めてください」）を出発点にする。
> 経緯は agentic-coding-notes の `docs/agentic-coding/06-multilang-development.md` の 9 節（「JS の Lezer 化を、評価器の作り直しと一緒に前倒しする」）。
> 段階と終わりの条件は [development-plan.md](development-plan.md) の 4 節の表を正とする。この文書は、決めたときの記録として残す（書き換えない。決め直したら追記する）。

JSInterpreter の JS を、ほかの 5 つの言語（Python・Java・C/C++・Go）と同じやり方で作り直す：パーサーは Lezer（`@lezer/javascript`）、評価器はジェネレーター＋トランポリン（共通コアの `drive`。JSInterpreter の ADR-019）、正解は本物の Node。
そのうえで、ジェネレーターと async／await を、GoVisualizer の ADR-008 の「流れ」（共通コアの `FlowRecorder`。ADR-020）として動かす。

## 1. 決まっていること（台帳 XR-029。2026-12-05、田中さん）

1. **本物に合わせる**。今の JS 版（学生が見ているもの）と本物の Node が違うときは本物に合わせ、違いをすべて一覧にする。学期後に main へマージする前に、田中さんが 1 件ずつ選ぶ。
   エラーの文面（ほかの言語は「本物と同じ英語の文面＋日本語の説明」）は、BhvVisualizer の演習のヒント・マニュアル・紹介連載の画面に及ぶので、一覧にその影響も書く
2. **作業場所は共通コアから分ける**。`feature/interp-core` から切った `feature/js-lezer`。最初に CppVisualizer のハーネス（正）を写し、6 つ目の言語として 3 層（プロンプト・コンテキスト・ハーネス）をそろえてから始める
3. **本物はまず Node**。変数の状態は Node のインスペクター（`node:inspector`）で読む。仮想 DOM（`document.*`。JSInterpreter の ADR-010）を使うプログラムの Chrome は後
4. **順**：XR-026 の後（12-05 に済み）に `feature/interp-core` から切る。RsVisualizer より先

## 2. 段階 S で決めたこと（2026-12-06。Claude の既定の案で進め、同日に田中さんが「OK」）

| # | 論点 | 案（このとおりに作った） | 理由 |
|---|---|---|---|
| 1 | worktree の名前 | `../JSInterpreter-lezer`（ブランチ名にそろえる） | 地図（projects-map.md）は「名前は作るときに決める」としていた |
| 2 | この作業ブランチの ADR の番号 | **101 番から**（`docs/adr/ADR-101-*.md`〜）。001〜020 は master・共通コアのもの | 共通コアは 3 日で ADR-018〜020 を足した。同じ番号の続きにすると、学期後のマージでぶつかる |
| 3 | 新しいエンジンの置き場所 | `src/engine/`（Go・C/C++ と同じ名前）。今の JS 版（`src/lexer/`・`src/parser/`・`src/interpreter/`）は、マージで入れ替えるまで残す | 今の JS 版と新しい JS 版を同じ作業ツリーで並べて比べられる。外から見える API（`JSDebugger` など。JSVisualizer が使う）は、新しいエンジンも同じ形で出す |
| 4 | テストの道具 | 新しいテストは `tests/*.test.js`（`node:test`。ほかの 5 つの言語と同じ）。今の JS 版の jest のテスト（`src/**/*.test.js`）は `npm run test:jest` で残す（`npm test` は両方を流す） | ハーネスの道具（`coverage:check`・`mutation:check`）が `node:test` を前提にしている |
| 5 | CI | `.github/workflows/ci-js-lezer.yml` を足す（この作業ブランチの push だけで走る。公開はしない）。master の `ci.yml`・`deploy.yml` には触らない | 学期後のマージでぶつからないように。master の CI は master への push でしか走らない |
| 6 | ループ | GoVisualizer と同じく、比べる道具ができてから（Phase 1 の後）段階 L で作る。決まった範囲を「本物と比べる → 直す → 確認を流す」で埋める所をループに任せる | GoVisualizer の段階 L の仕組み（`scripts/loop.mjs`・進捗ファイル・inbox）を写す |

## 3. 進め方の要点

- **比べる相手は 2 つ**：本物の Node（正解）と今の JS 版（違いを一覧にするため）。対象は、PyVisualizer の `scripts/compare-js-core.mjs` が集める 194 本（JSVisualizer のサンプル・記事の題材・examples・授業の演習・追加ケース。JSInterpreter の ADR-015）から始め、Go の Phase 2〜3 のように項目ごとに足す
- **違いの分け方**（台帳 XR-029 の「確かめ方」）：「今の JS 版の不具合（本物に合わせる）」「意図した違い（残す。理由を書く）」「新しく作った所の誤り（直す）」
- **AST のノード型名**は、今の評価器と同じ ESTree の名前（ほかの言語もこれにそろえている）。Lezer の木から組み直す（GoVisualizer の ADR-001 と同じ）
- **画面**は、JSVisualizer の作業ブランチ（`feature/multilang`）の JS の言語プロファイルが、今は `../JSInterpreter`（master）の bundle を読む。新しいエンジンに替えるのは Phase 5（ほかの言語の画面が変わらないこと：`check-siblings --all`）
- 学期中は、main（master）・JSVisualizer の公開版を変えない（hook `protect-production.py` が止める）
