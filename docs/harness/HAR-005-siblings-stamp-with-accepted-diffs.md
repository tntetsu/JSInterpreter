# HAR-005：画面のタグの前の印が、意図した違いがあると書けない。このリポジトリには印を書く道具もなかった

- 日付：2026-12-07（Phase 5 の 5-4。人のセッション。田中さんが案 1（認めた違いの一覧）を選んだ）
- 起きたこと：
  1. 画面の作業ブランチ（`../JSVisualizer-multilang`）にタグを付ける前に、このリポジトリの hook（`.claude/hooks/commit-gate.py`）が印 `.harness/siblings.json` を照らし合わせる。
     ところが、その印を書く `scripts/check-siblings.mjs` は、このリポジトリになかった（CppVisualizer から hook を写したとき、道具を写さなかった）
  2. CppVisualizer の `check-siblings.mjs` は、ほかの言語の画面が前のタグとまったく同じときだけ印を書く。Phase 5 では JS の画面は必ず変わり（エンジンを置き換えた）、
     Java・Go にも意図した直しの違いがあった（ADR-106 の「結果（5-4）」）。意図した違いを認めて通す道がない
  3. しかも CppVisualizer の道具は、JS の比べる相手（前のタグ）にも今の JS のエンジンを入れるので、エンジンを置き換えた違いがそもそも見えない
  4. CppVisualizer の決まりで、あちらの道具はあちらのセッションで変える（このセッションからでは、あちらの hook・テストが効かない）
- 変えた仕組み：
  1. このリポジトリに [`scripts/check-siblings.mjs`](../../scripts/check-siblings.mjs) を作った。6 つの言語（JS・Python・Java・C・C++・Go）を比べる。取り込み・正規化は CppVisualizer の `scripts/lib/dom-capture.mjs` を読んで使う（書き換えない）
  2. **認めた違いの一覧** [`scripts/siblings-accepted.json`](../../scripts/siblings-accepted.json)（判定は [`scripts/lib/siblings.mjs`](../../scripts/lib/siblings.mjs)）：
     言語・題材・場面ごとの前と後の表示のハッシュと、理由（D-番号・ADR）。違いがすべて一覧に載っていれば印を書く。認めた違いに別の変化が混ざれば（後の表示が変われば）通さない。
     一覧は比べる相手（タグ）ごと。人が違いを読んで意図したものと確かめた後に `--accept <言語>=<理由>` で入れ、その回は印を書かない（流し直して一覧どおりかを確かめてから書く）。
     CppVisualizer の `test:dom`（意図した違いをコミットのメッセージに書けば通す）と同じ考え方
  3. JS の比べる相手は、相手の画面の `build:interp` で作ったエンジン（Phase 5 の前のタグなら今の JS 版）
  4. 印の対象（`scripts/harness-stamp.mjs` の `TARGETS.siblings`）に、画面のソースに加えて、エンジン（`src/engine`・`src/core`）・一覧・道具を入れた（`also`）。エンジンだけを変えても印は古くなる
  5. **前のタグにないサンプル**（2026-12-07 に足した。JS のサンプル 7 本を足したら、前の画面で選べずに道具が止まるはずだった）：今のサンプルを前のタグにもあるもの（比べる）と、
     新しく足したもの（`splitSamples`）に分け、新しいものは今の画面だけで取り込み、ページのエラーがないことを確かめる（`addedOk`）。結果の行に「新しい題材 N 本」と書く
- 確かめ方：`tests/siblings.test.js`（照らし合わせ・一覧の作り方・引数・印の対象・新しいサンプルの分け方）。わざと壊す確認（mutation）に 6 通り。`node scripts/check-siblings.mjs` で印が書けること
- 次に写すときの教訓：hook を写すときは、hook が照らし合わせる印を書く道具も一緒に写す（印を書く道具がない hook は、いつか必ず止まる）
- 正の CppVisualizer に戻すか：認めた違いの一覧と、JS の相手のエンジンの作り方は、CppVisualizer の `check-siblings.mjs` にも要る（画面の作業ブランチは共有なので、どのリポジトリからタグを付けても同じ判定がよい）。台帳 XR-038。
  **写し戻された**（2026-12-08、CppVisualizer の Cpp-HAR-039）。向こうはふだん「変えたファイルに関わる言語だけ」を比べ、`--all` で 6 つ。こちらはいつも 6 つを比べる（タグはこのリポジトリからも付けるので、厳しい方のまま。写すものはない）
