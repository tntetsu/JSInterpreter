# ADR-019: 評価器の駆動役（トランポリン）と書き込みの追跡を共通コアに置き、画面の呼び出しツリーを深さだけ再帰しない形にする

## ステータス

採択済み（2026-12-04、田中さん。GoVisualizer のセッションで論点 4 つに答えた：Go のスケジューラーは Go に残す・言語ごとの小さい足し分はコアに置く・深さの上限を 3,000 段にそろえる・Python・Java・C/C++ はそれぞれのセッションで移す）。
共通コアの作業ブランチ（`feature/interp-core`）と画面の作業ブランチ（JSVisualizer の `feature/multilang`）だけに入れる。master には学期後のマージ（台帳 XR-001）で入る。台帳 XR-030（XR-019・XR-021 もこれで閉じる）。

## コンテキスト

深い再帰のための方式は GoVisualizer で作り（GoVisualizer の ADR-005）、Python・Java・C/C++ に**写した**（台帳 XR-018・XR-019）。

| 部品 | 写しの数 | 中身 |
|---|---|---|
| 評価器の駆動役 `drive()`（`trampoline.js`） | 4 | 評価器の関数をジェネレーターにし、子の評価を `yield` で渡す。ジェネレーターのスタックを配列で持つので、JS のスタックを使わない。Python・Java・C/C++ の版は yield の付け忘れ・付け過ぎを検査する。Go の版は検査がなく、合図（`'tick'`・チャネルの待ち・`iter.Pull` の手渡し）とゴルーチンのスケジューラーを持つ |
| 書き込みの追跡（`write-tracking.js` の `TrackingRecorder`・`TrackedMap`・`noteHeapWrite`） | 4 | 外側のフレームに書き込みがなければ、前のイベントの写しを使い、一番内側だけを写す（記録の時間を深さの 2 乗にしない）。Java は `invalidate()`、C/C++ は `TrackedMap` の `shared`（関数の中の `static`）と写しの使い回し（`CachingSeen`）を足した |
| 画面の呼び出しツリー | — | `trace-builder.js` の `#computeCost` などが深さだけ再帰し、3,000 段ほどで JS のスタックを使い切る（台帳 XR-021。各言語は深さの上限を 1,000〜1,200 段にして避けていた） |

Rust 版（RsVisualizer）を始める前に、写しを 5 つ目に増やさないよう、共通の部品にする（田中さんの判断、2026-12-04）。

## 決定

1. **`src/core/trampoline.js`**：`drive(gen, onSignal)` と、途中で止めて続けられる `Trampoline`（`run(onSignal)`・`resume(val)`）。
   ジェネレーターでない物を yield したら合図として `onSignal` に渡し、`CONTINUE`（続ける）か `PAUSE`（`run` から戻る）を返させる。
   それ以外の答え・`onSignal` がないときは「yield の付け過ぎ」、ジェネレーターを値として返したら「yield の付け忘れ」として、評価器の誤りを投げる（Python・Java・C/C++ の版と同じ検査）。
   `drive` の中で `PAUSE` は返せない（入れ子の駆動役は止まれない）
2. **`src/core/write-tracking.js`**：`TrackingRecorder`（`Recorder` の派生クラス）・`TrackedMap`・`noteHeapWrite`。
   - `options.trackWrites` を渡さないときは `TrackingRecorder.trackWrites`（既定 `true`。追跡あり・なしを比べるテストが `false` にする）。写しの共有（`options.share`）をしないときは追跡しない
   - 言語ごとの小さな足し分はコアに置く：`invalidate()`（トレースの末尾を切り詰めた・流れを切り替えた。Java の try・Go のゴルーチン）、`TrackedMap` の `shared`（C の `static`）、`TrackedMap.owner` の読み出し（private のまま。値を JSON にしても循環にならない）
   - 派生クラスが足せる所：`createSeen()`（写すときの対応表）・`afterSnapshot(seen)`・`TrackedMap.noteWrite(k)`。C/C++ の `CachingSeen`（記録してから書き込みのない物は写し直さない）と、`noteHeapWrite(block)`（一度も写していない箱への書き込みは数えない）・書き込みの通し番号は、C/C++ のリポジトリに残し、これらで足す
   - `Recorder` 本体と `Scope` は変えない（GoVisualizer の `docs/write-tracking-core-plan.md` の手順 2・3 は「`Recorder` に入れ、`Scope` の既定を `TrackedMap` に」としていたが、JS 版に一切影響しない形を選んだ。各言語は `TrackingRecorder` を使い、スコープの `bindings` を `TrackedMap` にする）
3. **Go のゴルーチンのスケジューラー・流れの記録は GoVisualizer に残す**（使う言語が 1 つのうちに形を決めない）。Go は `Trampoline` をゴルーチン 1 つ分の駆動役に使い、`TrackingRecorder` を継いで流れを足す。
   Python・JS のジェネレーター（台帳 XR-028・XR-029）が流れを使うときに、共通にするかを決める
   **追記（2026-12-05）**：PyVisualizer もジェネレーターを流れとして記録し（台帳 XR-028）、写しが 2 つになったので、流れの記録は共通コアの `FlowRecorder` にした（ADR-020、台帳 XR-026）。スケジューラーは GoVisualizer に残す
4. **画面**（JSVisualizer の `feature/multilang`）：`src/core/tree-walk.js`（行きがけ順 `walkPre`・帰りがけ順 `walkPost` を明示的なスタックで）。
   `trace-builder.js` の `#computeCost`・再帰ツリーの絞り込み、呼び出しツリー・再帰ツリーのビューの幅と位置の計算・最大の深さ・ノードの走査をこれで書き直す（たどる順・計算の順は前と同じなので、表示は変わらない）
5. **深さの上限を 3,000 段にそろえる**：Go・C/C++・Java（Python は本物と同じ `RecursionError` のまま）。上限の深さの止まらない再帰を、ブラウザで最後まで進めて全タブを開くテスト（各言語の `tests/ui-deep-recursion.test.js`）が通ることを確かめてから上げる
6. **各言語の移し方**：GoVisualizer はこのセッションで移した（下の「結果」）。Python・Java・C/C++ は、それぞれのリポジトリのセッションで移す（手順は GoVisualizer の `docs/write-tracking-core-plan.md` の 7 節。台帳 XR-030）

## 確かめ方

- 共通コアのテスト（`src/core/core.test.js`）：駆動役（10 万段の入れ子・例外が親の try に届く・合図・yield の付け忘れと付け過ぎ・`PAUSE` と `resume`）、
  書き込みの追跡（外側のスコープへの書き込み・中身の書き換え・共有のスコープ・ブロック・フレームの出入りで、追跡あり・なしが同一性の形まで同じ。`noteHeapWrite()` を呼び忘れると違いが出る。深い再帰で写す回数がイベントの数ほど。多すぎる書き込み・`invalidate()` で全部を写し直す。派生クラスのつなぎ口）。
  わざと壊して（子の例外を親へ投げ直さない・スコープの書き込みを覚えない・合図に `CONTINUE` を返さない）、テストが見つけることを確かめた
- 各言語：移す前と後のトレースが、全サンプル・全テストの例で、同一性の形まで同じ。`check-siblings --all`（画面の変更）

## 結果（2026-12-04、GoVisualizer）

- GoVisualizer の `trampoline.js` は合図とスケジューラーだけになり、`write-tracking.js` は消して `flows.js`（`GoRecorder`。流れの記録）にした
- 移す前と後のトレースが、194 本（サンプル 39・テストの例 155）で同一性の形まで同じ。全テスト 789 件が通る
- 画面を直して、Go の深さの上限を 1,000 段から 3,000 段に戻した。止まらない再帰が 3,000 段で止まった後も、全タブがエラーなく開く

## 追記（2026-12-06、JSInterpreter の feature/js-lezer。台帳 XR-033）

- 駆動役の `isGenerator` は、`next` と `throw` を持つかでなく、**本物のジェネレーター（%GeneratorPrototype% を継ぐ物）か**で見分ける。
  値をホストの値そのもので持つ JS のエンジン（ADR-102 は JSInterpreter の `feature/js-lezer` のもの）で、利用者の `{ next() {}, throw() {} }` や自前のジェネレーターの物（同じブランチの ADR-104）を値として返すと、子の処理と取り違えて止まったため。
  評価器の処理はどの言語もジェネレーター関数で作るので、ほかの言語の振る舞いは変わらない。タグ `multilang-core-2026.12.06`

## 追記（2026-12-15、JSInterpreter の feature/js-lezer。台帳 XR-060）

- **中を調べてはいけない値の印**（`src/core/opaque.js` の `markOpaque`・`isOpaque`）を足した。JS のエンジンが `Proxy` を扱うため（ADR-107 は JSInterpreter の `feature/js-lezer` のもの）。
  駆動役の `isGenerator` は値ごとにプロトタイプを見るので、値が Proxy だと利用者の罠 `getPrototypeOf` が本物より多く動き、取り消した Proxy では TypeError が評価器の中から出た。
  素の JS には、罠を呼ばずに Proxy を見分ける方法がないので、Proxy を作る評価器が登録し、共通コアは WeakSet の `has` だけで先に除く（田中さんの決定。駆動役に言語ごとの判定を渡す案は、渡す所が多いので採らない）
- 元の値のプロトタイプを見る所は 3 つで、どれも登録した値には触らない：`isGenerator`、`Recorder.exit` の `instanceof ReturnSignal`／`ThrowSignal`、`ExecutionError` の文面（登録した値は固定の文字列。ADR-015 の追記の「Proxy の罠だけは避けられない」は、登録した Proxy では避けられるようになった）
- 変数の写し（`options.clone`）は、登録した値の代わりになる写しを言語の側で作る。`deepClone`・写しの共有は、登録した値を特別に扱わない
- 登録しない言語（Python・Java・C/C++・Go）の振る舞いは変わらない
