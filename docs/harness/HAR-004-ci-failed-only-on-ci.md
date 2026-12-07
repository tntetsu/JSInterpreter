# HAR-004：手元では通るのに CI だけで落ち続け、気づかなかった。わざと壊す確認（mutation）の一時的な作業ツリーが /tmp に残った

- 日付：2026-12-07（Phase 4 を閉じた後。CppVisualizer のセッションが XR-034 の写しを確かめていて見つけた）
- 起きたこと：
  1. この作業ブランチの CI が、2026-12-05 の 732539e から 18 回続けて落ちていた（最後に通ったのは e2100d9）。手元の `npm test` は通っていたので、誰も気づかなかった。落ちていたのは 2 つ：
     - 文書が指すファイルが実在するかのテスト：ADR-103・Phase 1 の報告書が `tests/.cache/`（本物の結果のキャッシュ。`.gitignore` で外した生成物）を指していた。手元には作られているが、CI の新しい取り出しにはない
     - 入れ子の分割代入の例外の文面（P2-108）：CI の Node の版を `'22'` と書いていたので、CI は v22.23.5、手元は v22.23.1 で動いていた。
       パッチ版の違いで V8 の文面が変わり（`const { a: [b] } = { a: null }` が、手元は `Cannot destructure property 'Symbol(Symbol.iterator)' of … as it is null.`、CI は `… is not iterable (cannot read property Symbol(Symbol.iterator))`）、正解（本物）が手元と CI で違った
  2. わざと壊す確認（mutation）の一時的な作業ツリー（`/tmp/jsl-mutation-*`）が 18 個（4 回分）残っていた。片付けは `exit` と SIGINT・SIGTERM・SIGHUP でしか動かないので、SIGKILL（裏の時間切れなど）で止められた回の分が残った
- 変えた仕組み：
  1. `tests/docs.test.js`：指すファイルがなくても、`git check-ignore` で無視されるパス（生成物）は誤りにしない
  2. 本物の Node の版を `.node-version`（パッチ版まで）の 1 か所で決める。CI は `node-version-file` で読み、`npm run doctor` は手元の版が違えば知らせる。
     `tests/docs.test.js` が、`.node-version` がパッチ版まであること・CI がそれを読むこと・テストを流している Node がその版であることを確かめる（手元の Node を上げたら、テストが落ちて分かる）
  3. `scripts/mutation-check.mjs`：一時的な作業ツリーの名前に作ったプロセスの番号を入れ（`jsl-mutation-<pid>-…`）、起動のときに、そのプロセスがもういない（または番号のない古い名前の）作業ツリーを片付ける（`staleMutationDirs`。`tests/harness.test.js`）
- 確かめ方：`tests/.cache/` のない新しい取り出しで `node --test tests/docs.test.js` が通る。push の後の CI の結果
- 次に写すときの教訓：CI の結果は push の後に見る（手元で通ることは CI で通ることの代わりにならない）。本物を正解にする比べ方では、正解の道具の版をパッチ版まで固定する
- 正の CppVisualizer に戻すか：2 と 3 は、ほかの言語にも同じ形がありうる（CI の Node・gcc などの版の書き方、わざと壊す確認（mutation）の片付け）。台帳 XR-034 に書いて、それぞれのセッションに見てもらう
