# Phase 5（画面に載せる）の段取り

- 作った日：2026-12-07（Phase 4 を閉じた後の人のセッション）
- 台帳：XR-029（このリポジトリ）。画面の側は JSVisualizer の作業ブランチ `feature/multilang`（`../JSVisualizer-multilang`）
- 進め方：**人とのセッション**（画面の作業ブランチは、Python・Java・C/C++・Go の画面がタグで使う共有の土台なので、ループにはしない）
- 終わりの条件：JS の画面が新しいエンジンで動き、**ほかの言語の画面が変わらない**（CppVisualizer の `node scripts/check-siblings.mjs --all`・GoVisualizer の `test:dom`）。
  JS の画面で変わった所は、すべて違いの一覧（[differences.md](differences.md)）に載っている

## 1. 今の様子（2026-12-07 に調べた）

| 所 | 今 |
|---|---|
| 画面が読むエンジン | `../JSVisualizer-multilang/src/lang/javascript.js` が `web/interpreter.bundle.js` を読む。作るのは `npm run build:interp`（`../JSInterpreter/src/interpreter/debugger.js`、つまり master の今の JS 版） |
| 新しいエンジンをまとめられるか | `src/engine/debugger.js` を esbuild（`--platform=browser`）で 1 つにまとめられる（530 KB。`node:` の読み込みはない） |
| トレースの形 | 1 つのイベントの項目は今の JS 版と同じ形（`env`・`callStack`・`frameEnvs`・`globalBlockVars` など）に、流れの `flow`・`flows`（ADR-104・105）が加わる |
| 値の形 | 違う（ADR-102 の決定 2）。利用者の関数・クラスはホストの関数、インスタンスはホストのオブジェクト（`P { x: 1 }`）、Map・Set・ジェネレーターはホストの物、Promise は写しで `{ __type__: 'Promise', state, value }` |
| 画面が今の値の箱に頼っている所 | `__type__`・`JSFunction`・`JSClass`・`__instance__`・`JSPromise` を見ているファイルが 9 つ（`src/lang/javascript.js`・`src/utils/format.js`・`src/core/trace-builder.js`・ビューが 6 つ） |
| 流れの見せ方 | メモリのビューの「止まっている流れの箱」と言語プロファイルの `valueModel.flowOf`・`generatorFlows`・`flowLabel` は、Go・Python のためにもうある（タグ `multilang-2026.12.05.2`）。JS の非同期の流れ（`async`・`async-generator`）と Promise の見せ方は、まだどの言語にもない |

## 2. 段取り

| 段 | 中身 | どこで | 終わりの印 |
|---|---|---|---|
| **5-0 決める**（済み） | 3 節の A・B を田中さんが決める | 人のセッション | この文書の 3 節に答えを書く（A は置き換える、B は勧めのとおり） |
| **5-1 エンジンの出し口**（済み。2026-12-07） | 画面が値を見分けるのに要る物を、`src/engine/` から関数として出す（利用者の関数か・クラスか・関数の名前と種類・流れの番号（`flowOf`）・Promise の状態）。画面の側がエンジンの中（`WeakMap` など）に手を入れないようにする。ブラウザ向けにまとめたものでも同じに動くことをテストで確かめる。ADR-106（画面への出し方）を書く | このリポジトリ | `npm test`・`coverage:check`・わざと壊す確認（mutation）。ADR-106。**結果**：`src/engine/values.js` の `describeValue`・`flowOf`（`debugger.js` から出す）。例を書いて見つかったエンジンの誤り 3 つも直した（ADR-106 の「結果」） |
| **5-2 画面をつなぐ**（済み。2026-12-07。画面の作業ブランチ a88ca48。ADR-106 の「結果（5-2）」） | `build:interp` を新しいエンジンに向ける（A の答えによる）。`javascript.js` の `valueModel` を新しい値の形に書き直す（`kind`・`entries`・`label` など）。9 つのファイルの `__type__` に頼る所を、言語プロファイルを通す形に直す（ほかの言語の画面を変えないように） | `../JSVisualizer-multilang` | 組み込みサンプルがすべて動く。画面のテスト（`npm test`）が通る |
| **5-3 流れと Promise**（済み。2026-12-07。ADR-106 の決定 9〜12・「結果（5-3）」） | ジェネレーターは Python と同じ形で載せる（`flowOf`・`generatorFlows: { word: ジェネレーター, leak: false }`）。async 関数・async ジェネレーターの流れの箱と、Promise の印（待っている・済み・拒否）の見せ方を、画面の下書きを見ながら決める。`yield*` で止まった外側の流れの行（Phase 4 の報告書の 4 節）もここで決める。5-2 で画面を見て分かったこと：async 関数の止まった流れが「generator load (paused at yield, …)」と出る・決まっていない Promise のヒープの箱が空（ADR-106 の「画面を目で見た」） | 両方 | 決めたことを ADR-106 に書き、利用者に見える例とテストを付ける（`tests/adr-examples.test.js`） |
| **5-4 比べる**（済み。2026-12-07。ADR-106 の「結果（5-4）」。印は認めた違いの一覧で書く（HAR-005）） | `check-siblings --all` で Python・Java の画面が変わらないこと、GoVisualizer の `test:dom` で Go の画面が変わらないことを確かめる。JS の画面の違いは B の答えに沿って一覧にする | CppVisualizer・GoVisualizer の道具 | 印（`.harness/siblings.json`）。JS の違いがすべて D-番号に当たる |
| **5-5 タグ**（済み。2026-12-07。画面 `multilang-2026.12.07`・エンジン `multilang-lezer-2026.12.07`。台帳 XR-037） | 画面の作業ブランチにタグ `multilang-YYYY.MM.DD[.N]` を付ける（印を照らし合わせる hook がある）。ほかの言語の CI のタグを上げるかは、画面が変わらないので上げなくてよい | `../JSVisualizer-multilang` | タグ（push は田中さんの確認を取る） |
| **5-6 閉じる**（済み。2026-12-07。[phase5-report.md](phase5-report.md)） | 報告書 `phase5-report.md`・開発計画の 4 節の表・CLAUDE.md のステータス・引継ぎ（両方のリポジトリ） | 両方 | `tests/docs.test.js`（済みの Phase には報告書がある） |

5-1 と 5-2 は、値の見分け方を 1 つずつ（関数 → クラス・インスタンス → Map・Set → ジェネレーター → Promise）通して進めると、画面で確かめながら進められる。

## 3. 田中さんに決めてもらうこと

- **A. 画面の作業ブランチで、今の JS 版をどう扱うか**
  - 案 1（勧める）：**置き換える**。`build:interp` を新しいエンジンに向ける。学生の見ている JS 版（JSVisualizer の main）は学期中は変わらず、画面の作業ブランチのタグを使うのはほかの言語だけなので、置き換えても学生には影響しない。マージ（学期後、XR-001）の形とも同じ
  - 案 2：**並べる**。言語の選択に「JavaScript（新）」を足し、両方を画面で見比べられるようにする。違いの一覧を 1 件ずつ選ぶときに見比べやすいが、マージの前に片方を消す手間と、比べる道具（`check-siblings`）を 2 つ分にする手間が増える
- **B. JS の画面で変わった所の扱い**
  - 案（勧める）：`check-siblings` の JS の比べで出た違いを、すべて違いの一覧（differences.md）の D-番号に当てる（新しく作った所の誤りなら直し、本物に合わせた所なら一覧に書く）。学期後のマージの前に、ほかの違いと一緒に 1 件ずつ選ぶ
- **答え（2026-12-07、田中さん）**：A は**案 1（置き換える）**、B は**勧めのとおり**（JS の画面の違いはすべて D-番号に当てる）。5-0 は済み
- **C. 流れと Promise の見せ方**は、5-3 で画面の下書きを見てから決める。**答え（2026-12-07、田中さん）**：Promise の箱は本物の console.log 風、async 関数の Promise と流れを結ぶ、await で待ったまま終わった流れは「待ったまま終わった」（ADR-106 の決定 9・12）

## 4. 残りの項目（Phase 4 の報告書の 4 節から。Phase 5 で扱うか）

- `yield*` で止まった外側の流れの行：**5-3 で直した**（`yield*` の行。ADR-106 の決定 11）
- async ジェネレーターの中の `yield*`（D-013）・停止点の残り 2 つ（P4-006）・本物の側の道具が async ジェネレーターの中で止まらない所（P4-007）・
  ジェネレーターの中の名前の `yield`・`*constructor` の誤りの行・Phase 2 の残り（`arguments`・`BigInt`・Map の写し・関数の文字列・`static` の改行の残り）：
  画面には直接関わらないので、Phase 5 の外（ループの項目）にする。ただし **Map の写し**は、5-2 でメモリのビューに Map を描くときに要るなら先に済ませる
