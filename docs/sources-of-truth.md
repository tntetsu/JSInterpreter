# 正の文書と写し（feature/js-lezer）

同じことを何か所にも書くと、どこかが古くなる（CppVisualizer の HAR-019）。事柄ごとに、どれを正とし、どれが写しかを決めておく。写しを直すときは正を見て直し、正を変えたら写しを追いつかせる（CppVisualizer の `docs/sources-of-truth.md` を写した）。

## 1. 事柄ごとの正と写し

| 事柄 | 正 | 写し | 古くならないようにする仕組み |
|---|---|---|---|
| 設計の決定（この作業ブランチの） | `docs/adr/` の 101 番から（最新の決定は ADR とその追記） | 開発計画書・CLAUDE.md | 2 節の「反映済みの印」（`tests/docs.test.js`） |
| 段階の内容・終わりの条件・済みかどうか | `docs/development-plan.md` の 4 節の表 | 報告書・CLAUDE.md のステータス（表を指すだけ） | CLAUDE.md のステータスは 600 字まで（`tests/docs.test.js`） |
| 今の作業の状態・次にやること | `docs/handoff.md` の「0. 最新」 | なし（過去の分は `docs/handoff-history.md` に移す） | 書く側：Stop の hook `.claude/hooks/handoff-gate.py`。読む側：SessionStart の hook `.claude/hooks/handoff-show.py`。節は 1 つ・80 行まで（`tests/docs.test.js`） |
| ハーネス（hooks・印・わざと壊す確認（mutation）・文書のテスト） | CppVisualizer（写しの元） | このリポジトリの `.claude/hooks/`・`scripts/`・`tests/harness.test.js`・`tests/docs.test.js`。`docs/harness/README.md` の先頭の「反映済み: Cpp-HAR-NNN」 | `tests/docs.test.js`（CppVisualizer が手元にあるとき、向こうの最新の HAR と比べる） |
| 他のリポジトリに回す課題 | 台帳 `../agentic-coding-notes/cross-repo/` | 報告書・ADR（番号で指すだけ） | `tests/docs.test.js`（Cpp-HAR-016） |
| JS の意味（出力・例外の文面・変数の状態） | 本物の Node | 新しいエンジン（`src/engine/`） | 本物と比べるテスト（`tests/compare.test.js`・`npm run compare`。ADR-103） |
| 今の JS 版の動き（違いの一覧の片方） | `../JSInterpreter` の master | 違いの一覧 `docs/differences.md` | 比べる道具が、一覧にない違いを失敗として知らせる（`tests/tools/known-differences.js`） |

## 2. ADR の写しの「反映済みの印」

次の写しには、この作業ブランチのどの ADR まで読んで追いついたかを、`<!-- 反映済み: ADR-NNN -->` の形で書く。`tests/docs.test.js` が、印が最新の ADR（101 番から）の番号と同じことを確かめる。ADR がまだないうちは `ADR-100`。

- `docs/development-plan.md`
- `CLAUDE.md`

限界：印は ADR の番号だけを見るので、既にある ADR の「追記」では失敗しない。
