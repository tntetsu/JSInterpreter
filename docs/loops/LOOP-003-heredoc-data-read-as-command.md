# LOOP-003：heredoc でテストに書き足したコメントを、外のスクリプトを動かすコマンドと読んで止めた

- 日付：2026-12-15（記録 0064、項目 P7-003）
- 起きたこと：回のセッションが、テストを `cat >> tests/docs.test.js <<'EOF' … EOF` で書き足し、続けて `node --test` を流した。
  ループの hook（`.claude/hooks/loop-guard.py`）は、heredoc の中身の行（`// ── README の…`・`/** … */`）も 1 行ずつコマンドと読み、
  `//` を「パスで直接動かす、リポジトリの外のスクリプト」と判定して止めた（LOOP-002 で足した判定）。同じ理由で 2 回止めたので、ループは人に返した。
  項目そのもの（P7-003）は、別の書き方で済ませてコミットしていた
- 原因：書き込む先の判定（protect-production.py の `bash_target`）は heredoc の中身を除いていた（Cpp-HAR-026）が、LOOP-002 で足した「外のスクリプト」の判定（`command_words`）は除いていなかった
- 変えた仕組み：`loop-guard.py` の `without_data_heredocs`：コマンドを区切る前に、heredoc の中身（ファイルに書くデータ）を除く（protect-production.py の `strip_heredocs`）。
  ただし、heredoc をシェル（`bash`・`sh`・`zsh`）に渡すときは中身がコマンドなので、何も除かない。`python3 - <<EOF` などの中身は、`-e`・`-c` と同じく止めきれないもの（[README.md](README.md) の 7 節）
- 確かめ方：`tests/loop.test.js` の「heredoc でファイルに書くデータの中の行を、コマンドと読まない」（0064 の回が流した形そのものを含む）と、わざと壊す確認（mutation）の 2 通り
- GoVisualizer：loop-guard.py は GoVisualizer から写したもので、LOOP-002 の判定は GoVisualizer にも台帳 XR-041 で知らせた。同じ穴があるかは向こうの作りしだい
