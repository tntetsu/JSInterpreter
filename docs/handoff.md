# 引継ぎ（feature/js-lezer）

この文書は、今の作業の状態だけを書く（過去の分は `docs/handoff-history.md` に移す。80 行まで）。

## 0. 最新（2026-12-07。Phase 5（画面に載せる）を閉じた。次は Phase 6（学期後）までの間の残り）

### 今の状態

- 台帳 XR-029。段階 S・Phase 0〜5・段階 L は済み（ADR-101〜106）。違いの一覧は [differences.md](differences.md)（D-001〜022。D-018〜022 は画面で見える違い）
- **Phase 5 は済み**：報告書 [phase5-report.md](phase5-report.md)。5-4 までの経緯は [handoff-history.md](handoff-history.md)
  - 画面の作業ブランチの JS の画面は新しいエンジンで動く。6 つの言語の画面を前のタグと比べ、認めていない違いは 0（印 `.harness/siblings.json`。HAR-005）
  - タグ：画面 `multilang-2026.12.07`（109481c）・エンジン `multilang-lezer-2026.12.07`（9afa0b3）。12-07 に push した（田中さんの許可）。
    2 つのタグだけの作業ツリーで、エンジンの `npm ci` → 画面の `npm ci`・`build:interp` が通ることを確かめた
  - **試しの公開**（12-07、田中さんの許可）：公開リポジトリ `tntetsu/JSVisualizer-preview`（手元は `../JSVisualizer-preview`）を作り、<https://tntetsu.github.io/JSVisualizer-preview/> に出した。
    画面のソースは持たず、`deploy.yml` が 3 つのタグ（画面・エンジン・master `multilang-master-2026.11.25.2`）を取ってビルドする。出す版を変えるときは、その `env` のタグを書き換えて push する。
    授業の JSVisualizer・JSInterpreter の Pages は変えていない。学期後のマージ（XR-001）の後に消すかを決める
  - 台帳 XR-037（ほかの言語の CI がタグを上げるときの手当て）にタグ名を書いた。タグを上げるかは各リポジトリのセッションで
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼

### 次にやること

1. **Phase 6（違いを選ぶ・マージ）は学期後（2027-02〜）**。田中さんが違いの一覧から 1 件ずつ選ぶ（台帳 XR-001）
2. それまでの残り（報告書の 4 節。ループの項目にするかは田中さんと決める）：async ジェネレーターの `next()` が返した Promise と流れを結ぶか・
   async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・P4-007 の道具・ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の「残り」・
   保存したトレースの値の見分け。記録の写しを深さに比例しない形にする（共通コア）
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る。PyVisualizer の `yield from` で止まった外側の流れの行（決定 11 と同じ抜け）も見る（あれば台帳に XR を立てる）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
