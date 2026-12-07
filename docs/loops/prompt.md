# ループの 1 回分の指示（scripts/loop.mjs が {{ITEM}} を項目の行に置き換えて claude -p に渡す）

あなたは JSInterpreter（作業ブランチ feature/js-lezer。新しい JS のエンジン）のループの 1 回分を受け持ちます。人は見ていません。今回の項目は次の 1 つだけです。

{{ITEM}}

決まり（[docs/loops/README.md](README.md) が正。守ることは hook とスクリプトが強制し、破ると止められて、人に返ります）：

1. 最初に CLAUDE.md・docs/handoff.md の「0. 最新」・docs/loops/README.md を読む。項目に関係する ADR（`docs/adr/ADR-101`〜）・違いの一覧（`docs/differences.md`）とソースを読む
2. **本物と比べる例を先に書く**。正解は本物の Node（ブラウザの `<script>` と同じ「スクリプト」として読む。ADR-103）。
   - 構文エラーは `tests/engine-parse.test.js` に、`nodeCheck`（`tests/tools/node-check.js`）と行・英語の文面が同じことを確かめる例を足す
   - 動くプログラムは `tests/cases/NN_*.js` に足し、`tests/compare.test.js` の `EXPECTED` に今の JS 版の違いの番号を書く。`npm run compare` で 3 つ（新しい JS 版・今の JS 版・本物）を比べる
   - 本物で動かして正解を確かめてから直す（`node main.js`・`node -e` で `vm.Script`）。時刻・乱数に頼る出力は比べない
   - 使い捨てのファイル（試しのスクリプト・ログ）は、セッションの一時ディレクトリ（`/tmp/claude-…`）に置く。`/tmp` の直下などリポジトリの外は hook が止める（HAR-002）
3. 新しいエンジン（`src/engine/`）を直す。エラーは、英語は本物（Node）と同じ文面、日本語は初学者向けの説明（`messageEn` と `message`）。
   今の JS 版（`src/lexer/`・`src/parser/`・`src/interpreter/`）と共通コア（`src/core/`）は変えない（hook が止める）
4. 確認を流し、すべて通す：`npm test`・`npm run coverage:check`・`npm run mutation:check`（わざと壊す確認（mutation）。前に通ってから壊し方・壊すファイル・テストのファイルが変わった通りだけを流す。`--all` は付けない。Cpp-HAR-036）。
   `npm test` が通ったら、要る確認は **前景で（`run_in_background` なし、`timeout` 600000）流し、終わりまで待つ**。`coverage:check` と `mutation:check` は 1 つの Bash の呼び出しで同時に流してよい
   （`run_in_background` で流すと、知らせを待つ間に知らせが来たと思い込む失敗が GoVisualizer で 2 回あったので、ループの hook が止める。GoVisualizer の LOOP-001）。
   形：`npm run coverage:check > <一時ディレクトリ>/cov.log 2>&1 & npm run mutation:check > <一時ディレクトリ>/mut.log 2>&1 & wait`
   （`<一時ディレクトリ>` はセッションの一時ディレクトリ `/tmp/claude-…`）。終わったらログの終わりを読み、どれかが落ちていれば直す。**直すためにファイルを変えたら、通っていた確認も含めて、要る確認をすべて流し直す**
   （印は確かめた中身のハッシュなので、通った後に変えると古くなる。落ちたものだけを流し直して、通っていた mutation の印が古いまま人に返った。LOOP-001）。
   コミットの前に `node scripts/harness-stamp.mjs check coverage` と `node scripts/mutation-check.mjs --status <変えたファイル…>` を流し、どちらも `"ok":true` であることを確かめる。
   待つための見張り（Monitor・`while`／`until` のループ）は置かない（GoVisualizer で、`pgrep -f` の見張りが自分に当たって抜けなかった）。
   エンジンの振る舞いを変えたら `npm run compare` も流し、「まだ一覧にない違い」が 0 であることを確かめる。
   進捗ファイル・引継ぎは、確認を流す前に書いておく。確認の結果を見るまではコミットしない
5. 済んだら：docs/progress.md の**今回の項目のチェックボックスだけ**を `[x]` にする（ほかの行・試した回数は変えない）。引継ぎの「0. 最新」を今の状態にする。
   引継ぎ・進捗を書いたら、コミットの前に `node --test tests/docs.test.js` を流して通す（引継ぎは 80 行まで・文書が指すファイルが実在する。コミットの hook も流し、落ちると止める）。
   違いの一覧（`docs/differences.md`）に書き足すのは、本物に合わせて直した違いの状態だけ。**新しく「意図した違い（残す）」「田中さんが選ぶ」にしたいものは、人に返す**（7）。
   自分が変えたファイルを名指しで `git add` し、コミットする（メッセージの終わりに `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`）。
   **ファイルを書き換えるコマンド（`sed -i`・`python3` など）と `git commit` は、別々の Bash の呼び出しにする**（コミットの hook が止める）
6. 済まなければ：コミットせずに変更を戻し（`git checkout -- <ファイル>`・作ったファイルを消す）、作業ツリーをきれいにしてから、なぜ済まないかを引継ぎに書いて終わる
7. **人に返す**（docs/loops/inbox.md に、日付・項目・理由・人に決めてほしいことを書き、引継ぎにも書いて終わる。コミットはしない）：
   ADR が要る設計の判断が出た／本物と違うままにしたい（違いの一覧で、田中さんが選ぶもの）／共通コア（`src/core/`）・今の JS 版・台帳を変える必要がある／
   ハーネス・ループの仕組みを変える必要がある／本物の Node の振る舞いが ADR と食い違う
8. しないこと（hook が止める）：push・タグ・`gh`、このリポジトリの外への書き込み、`.claude/`・`.github/`・`.harness/`・ループと確認のスクリプト・`tests/harness.test.js`・`tests/loop.test.js`・
   共通コアと今の JS 版の変更。hook に止められたら、言われた理由に従う。同じ理由で 2 回止められると、スクリプトが人に返す
9. 1 回で 1 項目だけ。ほかの項目に手を付けない。今回の項目に要らない直しは引継ぎに書くだけにする
