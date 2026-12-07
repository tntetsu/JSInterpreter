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
- **画面のサンプル**（12-07、田中さんの依頼）：画面の作業ブランチに、グループ「Generators / Async」の 7 本を足した（ddba05a。push 済み。
  ジェネレーター・`yield*`・async／await・イベントループの順・`Promise.all`／`race`・async の try／catch・async ジェネレーター。どれも本物と出力が同じ。画面のテスト 257 件）。
  エンジンの 34a7cc4（ループの項目）も push 済み
- **サンプルのタグと公開の更新**（12-07、田中さんの許可）：前のタグにないサンプルを比べられるよう `check-siblings` を直した（5adc4a1。HAR-005 に追記）。
  6 つの言語を `multilang-2026.12.07` と比べて違い 0 本（JS 56 本＋新しい題材 7 本はページのエラーなし）で印を書き、画面 ddba05a にタグ `multilang-2026.12.07.2` を付けて push した。
  公開（JSVisualizer-preview 806d613）の `VISUALIZER_REF` を上げて push し、公開されたページで新しいグループが選べて動くことを確かめた（エンジンのタグは `multilang-lezer-2026.12.07` のまま）
- **ヒートマップの直し**（12-07、田中さんの依頼。画面 fd20c7d は push 済み、ef5ce2e・bebc727 は**まだ push していない**。タグはまだ）：
  幅が変わったら連結線を描き直す（ResizeObserver）。流れがあるとき、線と点は実行した所を濃く・まだの所を薄く。1 本の折れ線は試して取りやめ（`JOIN_FLOWS = false`）。
  文の実行が呼び出し・await で途切れて戻ってきたら、その時刻にもドットを置き（`buildExecRows` の区切り）、同じ文の実行のドットを点線で結ぶ（今の位置が左へ戻らない。`heatmapModel`）。
  回数は行の実行のまま（行に書いた関数の本体ごと。行を分けても値が変わらないように。田中さんの決定）。画面のテスト 265 件
- **メモリのビューの流れの箱**（12-07、田中さんの決定。画面 171f24a。**まだ push していない**）：JS・Python のジェネレーター・async 関数の箱を、動いている間も HEAP に置き（「実行中・変数はスタックの枠にある」）、
  スタックのその流れの一番下の枠の見出しから矢印を引く（`runningFlows`。言語プロファイルの `generatorFlows` を持つ言語だけ。Go は変えない）。画面のテスト 269 件。Python は PyVisualizer の手元のビルドで見て確かめた。
  Go のゴルーチン（実際は止まってもスタックがその場に残る）は、台帳 XR-039 で GoVisualizer に回した（e16c520。まだ push していない）
  - **タグと公開の更新の途中**（12-07、田中さんの許可）：画面 171f24a・エンジン a6e0dc9・台帳 e16c520 まで push した。
    `check-siblings`（相手 `multilang-2026.12.07.2`）を流したら、6 つの言語のすべての題材が違った（ヒートマップの戻ってきた所のドットは意図どおり）。
    ところが、画面の作業ツリーに**別のセッション（台帳 XR-039 を進める Go のセッション）のコミットしていない変更**（`../JSVisualizer-multilang/` の `i18n.js`・`memory-view/index.js`・`style.css`。
    ゴルーチンごとのスタックの列）があり、比べに混ざっていた。GoVisualizer にも未コミットの変更がある。**タグは付けずに止めた**（12-07）。ほかのセッションの変更には触っていない。
    **田中さんの決定（12-07）：Go のセッションが画面の変更をコミットするのを待つ**。それまで画面の作業ツリーに触らない。コミットされたら、両方の変更を入れて `check-siblings` → 違いを読んで `--accept` → 流し直して印 → タグ `multilang-2026.12.07.3`（日が変われば、その日の名前）→ preview の `VISUALIZER_REF`
  - **Go のセッションがコミットした**（12-07。画面 48ea7e0（Go のセッションが push した。タグは付けていない）・GoVisualizer 56e0c41。どちらの作業ツリーもきれい）。
    `check-siblings --base multilang-2026.12.07.2` を流し始めた（ログは流したセッションのスクラッチ）。
    結果：6 つの言語のすべての題材が違ったが、中身は予想どおり。ヒートマップはすべての題材の 5 時点（bebc727）。メモリは JS のジェネレーター・async の 6 本と Python の `28_generators`（171f24a）、
    Go のゴルーチン・`iter.Pull` の 7 本（48ea7e0）だけ。言語ごとに `--accept`（理由はそのコミット）で一覧に入れ、流し直して印を書いた（認めていない違い 0。一覧は 2d0ce7d）。
  - **済み（12-07、田中さんの許可）**：画面 48ea7e0 にタグ `multilang-2026.12.07.3` を付けて push した。preview の `VISUALIZER_REF` を `.3` に上げて push し（10d34f4）、
    Pages のビルドが通り、公開ページにエラーがなく、ジェネレーターの題材が選べることを確かめた（エンジンのタグは `multilang-lezer-2026.12.07` のまま）。
    **田中さんから Go のセッションに、タグができたことを伝えてもらう**（向こうは CI の参照を上げて Go と台帳を push する）
  - **Go のセッションは、画面のタグ `multilang-2026.12.07.3` を待っている**：タグができたら、Go の CI の参照（共通コア `multilang-core-2026.12.07`・画面 `.3`）を上げ、
    XR-037 の JS のエンジン（`multilang-lezer-2026.12.07`）の `npm ci` を足して、Go と台帳を push する。**タグを付けたら田中さんに伝え、Go のセッションに知らせてもらう**
  - 共通コアに新しいタグ `multilang-core-2026.12.07`（840f471。flowStacks と、写しの共有の直し：古い写しを共有しない）ができた。
    このリポジトリの `src/core/` は e4655a2 のまま（エンジンのタグも同じ）。**JS でも同じ不具合が起きていた**（12-07 に試した）：
    クロージャが持つ物（`make()` の中の `outer = { inner }`）や止まっていたジェネレーターのローカル変数の物が、見えない間に中の `inner` だけ書き換わると、
    後で見えたとき `outer.inner.v` が古い値で出る（同じイベントの `inner.v` は今の値）。今のコアで 14〜15 イベント、840f471 のコアにすると 0。
    840f471 のコアで `npm test` は、ループの hook のテスト 2 件（作業ツリーをスクラッチに置いたせい。元の場所では通る）のほかは通った。
    **取り込むか（エンジンのタグ・check-siblings・preview の `ENGINE_REF` もやり直しになる）は田中さんの決定待ち**
- ループ：仕様 [loops/README.md](loops/README.md)・[loops/inbox.md](loops/inbox.md)（「まだ」はない）。起動は田中さんの依頼

### 次にやること

1. **Phase 6（違いを選ぶ・マージ）は学期後（2027-02〜）**。田中さんが違いの一覧から 1 件ずつ選ぶ（台帳 XR-001）
2. **ループの項目 P5-001〜009 を作った**（12-07、田中さんの依頼。[progress.md](progress.md) の「Phase 5 の後の残り」）。起動は田中さんの依頼で（`node scripts/loop.mjs --items N`）。
   P5-002（async ジェネレーターの `next()` の Promise と流れを結ぶ）は、ADR-106 の決定 9 と同じ形にする案で項目にした（田中さんが外すなら起動の前に消す）。
   項目にしなかったもの（共通コア・PyVisualizer・`fromTrace`・`with`／`eval`／`Function`・ブラウザごとの文面）は progress.md のその節の頭
3. P3-005 で分かった、PyVisualizer の humanStep にも同じ抜けがあるかを見る。PyVisualizer の `yield from` で止まった外側の流れの行（決定 11 と同じ抜け）も見る（あれば台帳に XR を立てる）

### 利用者とのやり取りで決まっていること

- push・タグの push・公開は、その回ごとに利用者の許可を取る
- 説明では `mutation:check` を「わざと壊す確認（mutation）」と両方書く
- 開発計画（development-plan.md の 4 節の表）の状態も、段階が進んだら引継ぎと一緒に直す（2026-12-06、田中さんの指摘）
