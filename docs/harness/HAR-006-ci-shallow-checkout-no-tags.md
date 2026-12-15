# HAR-006：配布物のテストが CI だけで落ちた（浅い取り出しには、共通コアのタグがない）

- 日付：2026-12-15（段階 7 の 35 コミットを push した後の CI。run 49464910762）
- 起きたこと：P7-013 で足した `tests/library.test.js` の「配布物：名前・export の一覧・BUILD」が、CI だけで落ちた。
  配布物に埋める `BUILD.core`（共通コアのタグ）は、`scripts/build-lib.mjs` が `src/core/` を最後に変えたコミットと、そこに付いた `multilang-core-*` のタグを git の履歴から読む。
  `actions/checkout` の既定は最後のコミット 1 つだけを取り出し、タグも取り出さないので、`null` になった。手元には履歴もタグもあるので通っていた（「手元で通ることは CI で通ることの代わりにならない」の 3 つ目の例。HAR-001・004）
- ほかの言語で起きない理由：共通コアを、タグを指定して別に取り出して使う（このリポジトリだけが、履歴に取り込んでいる）
- 変えた仕組み：`.github/workflows/ci-js-lezer.yml` の取り出しに `fetch-depth: 0`（履歴とタグのすべて）を足した。`tests/harness.test.js` がそれを確かめる（わざと壊す確認（mutation）に 1 通り）
- 確かめ方：手元で、浅い複製（`git clone --depth 1 --no-tags`）では同じ 1 件が落ち、履歴つきの複製では `tests/library.test.js` がすべて通ることを確かめた。push の後の CI の結果
- 気をつけること：共通コアを取り込んだら、**共通コアのタグも push する**（タグがリモートになければ、CI の `BUILD.core` は `null` のまま）
