# ADR-020: 実行の流れ（ゴルーチン・ジェネレーター）の記録を共通コアに置く

## ステータス

採択済み（2026-12-05、田中さん。GoVisualizer のセッションで「XR-026 を進めてください」）。
共通コアの作業ブランチ（`feature/interp-core`）だけに入れる。master には学期後のマージ（台帳 XR-001）で入る。台帳 XR-026。

## コンテキスト

GoVisualizer の ADR-008（2026-12-04）で、ゴルーチン・ジェネレーター・コルーチンを「流れ」（自分のコールスタックを持つ実行の 1 本）と「切り替わり」で記録すると決めた。
TraceEvent に任意の欄 `flow`（動いている流れの番号）と `flows`（全部の流れの写し）を足し、流れが 1 本のプログラムでは書かない。画面（JSVisualizer の `feature/multilang`）は台帳 XR-027・XR-031 でこの欄を読む。

ADR-019 の決定 3 では「流れの記録は GoVisualizer に残し、Python・JS のジェネレーターが流れを使うときに、共通にするかを決める」とした。
その後、PyVisualizer がジェネレーター関数を流れとして記録し（Py ADR-018、台帳 XR-028）、GoVisualizer の `GoRecorder` の流れの部分を写した。写しが 2 つになり、2 つの中身は同じだった。

| | 流れの記録 | 言語の足し分 |
|---|---|---|
| GoVisualizer（`src/engine/flows.js` の `GoRecorder`） | 流れの足し・切り替え（ゴルーチンは並べる、`iter.Pull` は `next`／`yield` でつなげる）・`flow`・`flows` | チャネルの受け渡し `comm`（XR-027）・データ競合の候補 `races`（Go の ADR-009） |
| PyVisualizer（`src/engine/flows.js` の `PyRecorder`） | 同じ（ゴルーチンの所は使わない） | 記録の深さのずらし `shift`（遅延の `map` など） |

## 決定

1. **`src/core/flows.js` の `FlowRecorder`**（`TrackingRecorder` の派生クラス）に、流れの記録を置く。GoVisualizer の `GoRecorder` の流れの部分を、形を変えずに移す
   - `addFlow(g)`：流れを足す（最初の 1 つは今動いている流れ）。`g` は評価器の物 `{ id（1 から）, name, kind, state, wait?, createdAt? }`
   - `updateFlow()`：`state`・`wait` を変えた（次のイベントで `flows` を作り直す）
   - `switchFlow(next, prev, how)`：`how` なしは並んで動く流れ（ゴルーチン）、`'next'` はジェネレーターを呼んだ流れのスタックの上につなげる、`'yield'` は切り離して止まった時の変数（`vars`）を写す。切り替えた後は、外側のフレームの写しを使い回さない（`invalidate()`）
   - `eventExtras()`：流れが 2 つ以上のとき `{ flow, flows }`。`flows` は凍結し、変わるまで前のイベントと同じ配列を使う
   - `hasFlows`・`currentFlow`：派生クラスが欄を足すとき（Go の `comm`・`races`）に使う
2. **`TrackingRecorder` を継ぐ**。書き込みを追跡しない言語（JS のジェネレーター。台帳 XR-029）は `options.trackWrites: false` で使えば、`Recorder` と同じ写し方になる
3. **言語の足し分は各言語に残す**：Go の `comm`・`races`（`eventExtras()` を上書き）、Python の `shift`（`enter()` を上書き）。切り替わりの理由（ADR-008 の `go`・`block` など）は欄にしない（GoVisualizer でも書いていない。画面は `flows` の状態の変化から読む）
4. **各言語の移し方**：GoVisualizer はこのセッションで移した（下の「結果」）。PyVisualizer は、PyVisualizer のセッションで `PyRecorder extends FlowRecorder` にする（`shift` と `enter()` だけを残す）。移す前と後のトレースを全サンプル・全テストの例で比べる（GoVisualizer の `docs/write-tracking-core-plan.md` の 7 節の手順 2・5 と同じ）

## 確かめ方

- 共通コアのテスト（`src/core/core.test.js` の「実行の流れ」）：流れが 1 つのうちは欄を書かない・ゴルーチンの切り替えでコールスタックが入れ替わる・ジェネレーターをつなげて切り離し、止まった時の変数を持つ・2 回目の `next()` の呼び出した地点・終わった流れは変数を持たない・`updateFlow()` と切り替えのそれぞれで作り直す・写しの共有と書き込みの追跡のあり・なしで同一性の形まで同じ・派生クラスの欄
- わざと壊して（`invalidate()` を外す・呼び出した地点を毎回の `next()` にしない・yield で切り離さない・終わった流れの変数を残す・流れが 1 つでも欄を書く・切り替えと `updateFlow()` で作り直さない・止まった行を覚えない）、どれもテストが見つけることを確かめた
- 各言語：移す前と後のトレースが同一性の形まで同じ

## 結果（2026-12-05、GoVisualizer）

- GoVisualizer の `GoRecorder` は `FlowRecorder` を継ぎ、`comm`・`races` だけになった
- 移す前と後のトレースが、194 本（サンプル 39・テストの例 155。流れのあるもの 43 本）で同一性の形まで同じ
- 流れのない言語（JS・Java・C/C++）は `FlowRecorder` を使わないので、トレースも画面も変わらない
