# 人に返したこと（inbox）

ループ（[README.md](README.md) の 4 節）が、人の判断が要ると止まったときに書く。人が見て片付けたら、その項目の見出しの「状態」を「済み」にする。
`scripts/loop.mjs` は、状態が「まだ」の項目があると起動しない。

項目の形：

```
## YYYY-MM-DD 項目 P2-NNN（状態: まだ）

- 理由：…
- 人に決めてほしいこと：…
```

<!-- ここから下に、新しいものを足す -->

## 2026-12-06 項目 P2-001（状態: 済み）

- 理由：ループの間は `npm test` が必ず 1 本落ちる。`tests/harness.test.js` の「リポジトリの直下には、決まったものしか置かない（Cpp-HAR-006）」が、
  ループの起動スクリプトが作る `.loop/`（生のログ・実行中の印。`.gitignore` 済み）を許す一覧に入れていない。ループは `tests/harness.test.js` を変えられない（hook が止める）
- P2-001 の直し自体はできていた：`npm test` のうち、この 1 本のほかはすべて通った（node:test 90 本）。差分は `.loop/P2-001.patch`（版管理の外）に残し、作業ツリーは戻した
  - `src/engine/parse.js` に `unclosedArgumentEnd` を足す：引数の後に `,`・`)` でないものが来たら `missing ) after argument list`。行は本物と同じく、次の字ではなく引数の最後の字の行。
    Lezer が名前の中に誤りを入れる形（`f(a b)`・`f(a = b c)`）も扱う
  - `tests/engine-parse.test.js` に本物と比べる例（同じ文面になる 50 件余り・別の文面のままの 11 件）。日本語の説明と位置の確かめの `f(1` は、本物が `missing )` にするので `f(1,` に替えた
- 人に決めてほしいこと：
  1. `tests/harness.test.js` の許す一覧に `.loop` を足してよいか（足せば、`git apply .loop/P2-001.patch` の後、`coverage:check`・わざと壊す確認（mutation）を流してコミットできる。進捗の P2-001 の `[x]` も差分に入っている）
  2. 見つけたが P2-001 の範囲外として直していないもの（進捗に項目を足すか）：`f(1,,2)` で変換が TypeError で落ちる（Lezer が誤りにしない。本物は `Unexpected token ','`）。
     `f(1 =>` は本物が `Malformed arrow function parameter list`。関数の外の `super(1;` は本物が `'super' keyword unexpected here`
- 片付けた（12-06、人とのセッション）：1 は人のセッションの誤り（段階 L で写すときに、GoVisualizer の許す一覧の `.loop` を写さなかった）。`.loop` を足した（HAR-002）。
  ループの差分（`.loop/P2-001.patch`）を当て、確認を流してコミットし、P2-001 を済みにした。P2-001 の試した回数は上がっていない（0 のまま）。
  2 は、本物と比べる例を付けて進捗の P2-011 にした

## 2026-12-06 項目 P2-022（状態: まだ）

- 理由：済みの印：true・コミット：1・進捗のほかの行：変わらない・確認の印：coverage OK・mutation 古い
- 人に決めてほしいこと：コミットを見て、項目を済みにするか戻すかを決める
