/**
 * core — 言語非依存の共通コア
 *
 * 言語ごとの評価器（JS は src/interpreter/、Python は PyVisualizer）がこれらを使ってトレースを作り、
 * TraceDebugger の派生クラスでステップ実行 API を提供する。詳細は docs/detailed-design.md「共通コア」節。
 *
 *   import { Recorder, TraceDebugger, Scope, ... } from 'js-interpreter/core';
 *
 * 深い再帰のための部品（ADR-019）：評価器の駆動役（drive・Trampoline）と、書き込みの追跡（TrackingRecorder・TrackedMap・noteHeapWrite）
 * 実行の流れ（ADR-020）：FlowRecorder（ゴルーチン・ジェネレーターの流れごとのコールスタックと、TraceEvent の flow・flows）
 */
export { ReturnSignal, BreakSignal, ContinueSignal, ThrowSignal } from './signals.js';
export { deepClone, createCloner } from './clone.js';
export { Scope, snapshotChain } from './scope.js';
export { Recorder, joinConsoleLines } from './recorder.js';
export { SnapshotSharer, shareCallStack } from './snapshot-sharing.js';
export { TrackingRecorder, TrackedMap, noteHeapWrite } from './write-tracking.js';
export { FlowRecorder } from './flows.js';
export { markOpaque, isOpaque } from './opaque.js';
export { drive, Trampoline, isGenerator, CONTINUE, PAUSE } from './trampoline.js';
export { TraceDebugger, ExecutionError, finalizePartialTrace, EMPTY_CATEGORIES } from './trace-debugger.js';
