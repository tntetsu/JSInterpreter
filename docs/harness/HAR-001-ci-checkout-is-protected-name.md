# HAR-001：CI の取り出し先が「JSInterpreter」で、運用中の master を守る hook が自分自身を止めた

- 日付：2026-12-06（段階 S の最初の push）
- 起きたこと：最初の CI（`ci-js-lezer.yml`）で、hook のテスト 2 件が失敗した。GitHub Actions は既定でリポジトリを `/home/runner/work/JSInterpreter/JSInterpreter` に取り出す。
  hook `protect-production.py` は「1 つ上のディレクトリの `JSInterpreter`」を運用中の master として守るので、CI では自分自身が master になり、自分のファイルの Edit・コミットを止めた。
  手元では worktree の名前が `JSInterpreter-lezer` なので起きない。CppVisualizer・GoVisualizer などはリポジトリの名前が守る名前と違うので起きない（写したときに見えなかった、このリポジトリだけの穴）
- 変えた仕組み：
  1. CI は手元と同じ名前のディレクトリ（`JSInterpreter-lezer`）に取り出す（`actions/checkout` の `path` と `working-directory`）
  2. hook は、自分のリポジトリ（`.claude/hooks/` の 2 つ上）を守る対象に入れない。どこに取り出されても自分を止めない。兄弟（JSVisualizer・BhvVisualizer）は今までどおり守る
- 確かめ方：`tests/harness.test.js` の「HAR-001」（一時ディレクトリに `JSInterpreter/.claude/hooks/` を作って hook を置き、自分の中は通し、兄弟は止める）と、CI のテストの `path: JSInterpreter-lezer`。
  わざと壊す確認（mutation）に 2 通り（hook の除外を外す・CI の取り出し先を既定に戻す）
- 正の CppVisualizer に戻すか：戻さない（リポジトリの名前が守る名前と同じになるのは、JSInterpreter の作業ブランチだけ）
