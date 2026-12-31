/**
 * mutation-check.mjs — わざと壊す確認（mutation）：テストが誤りを見つけられるかを、わざと壊して確かめる（CppVisualizer の docs/harness-plan.md 2-2、Cpp-HAR-001・Cpp-HAR-010）
 *
 * ミューテーションテストの考え方だが、壊し方は機械的に作らず、見張り続けたい誤りを人が選んで下の表に書く（docs/harness/README.md）
 *
 *   node scripts/mutation-check.mjs                   # ふだん：前に通ってから「壊すファイル・テストのファイル・壊し方」が変わった通りだけ
 *   node scripts/mutation-check.mjs --all             # 全部の通り（高々 1 日 1 回、人の手で。CI には載せない。台帳 XR-034）
 *   node scripts/mutation-check.mjs [名前の一部...]   # 名前にそれを含むものだけ
 *   node scripts/mutation-check.mjs --status [ファイル...]   # 印の確かめ（commit-gate.py・ループの起動スクリプトが使う）：ファイルに関わる通りのうち、まだ流していないもの
 *
 * 一時的な作業ツリー（HEAD に、今の作業中の変更を重ねたもの）で、ソースやハーネスを 1 か所ずつわざと壊し、
 * 対応するテストが**失敗する**ことを確かめる。失敗しなかった（見逃した）ものがあれば終了コード 1。
 * 壊し方を足すときは、下の MUTATIONS に足す（見逃したら、テストを直す）。
 * 本物の処理系の結果（tests/.cache/）は一時的な作業ツリーにも写すので、本物の Node は流し直さない。
 * 作業ツリーを JSL_MUTATION_JOBS（既定は 4 と CPU の数の小さいほう）だけ作り、並べて流す（HAR-034、台帳 XR-022）。
 *
 * 印（.harness/mutation.json）は通りごとに「壊し方＋壊すファイル＋テストのファイル」のハッシュを持つ（Cpp-HAR-036）。
 * テストが読むほかのファイル（tests/cases/・tests/tools/ など）は見ない（利用者の決定。台帳 XR-034）。全部を流して見逃しがなかった日時は fullAt
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { stampDir } from './harness-stamp.mjs';
import { basename, dirname, join, resolve } from 'node:path';
import { overlayFiles } from './lib/worktree-overlay.mjs';

const ROOT = resolve(new URL('..', import.meta.url).pathname);

/** { name, file, from, to, test }：file の from（1 か所だけあること）を to に変えると、test が失敗するはず */
const MUTATIONS = [
  // ハーネス（CppVisualizer の HAR-005・007・010・016・020〜022・026〜035 から写したもの）。評価器の壊し方は、評価器を作ってから足す（ADR ごと）
  { name: 'hook：運用中のリポジトリの Edit を止めない', file: '.claude/hooks/protect-production.py',
    from: '        if name:\n            deny(REASON.format(name=name))\n        return', to: '        return', test: 'tests/harness.test.js' },
  // 評価器・パーサー（ADR ごと）
  { name: 'ADR-101：分割代入の左辺を読み直さない（[a[i], a[j]] = …）', file: 'src/engine/parse.js',
    from: "    covers.set(lhs.from, lhs.to);\n", to: "    return { tree, src, covers, err };\n", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：** を左から結ぶ', file: 'src/engine/parse.js',
    from: "level(it.op === '**' ? prec : prec + 1, false)", to: "level(prec + 1, false)", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：yield を前置の演算子と同じ強さで結ぶ', file: 'src/engine/parse.js',
    from: "      if (p.name === 'YieldExpression') {", to: "      if (false) {", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：a ?? b || c を通す', file: 'src/engine/parse.js',
    from: "if ((it.op === '??' && logic(left))", to: "if ((false && logic(left))", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：a + b = 1 を a + (b = 1) と読む', file: 'src/engine/parse.js',
    from: "    if (c.name === 'AssignmentExpression') throw", to: "    if (false) throw", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：++f() を構文エラーにする（本物は通す）', file: 'src/engine/parse.js',
    from: " && e.type !== 'CallExpression') {", to: ") {", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：閉じていない文字列を、次の行の誤りにする', file: 'src/engine/parse.js',
    from: "    if (open !== null) throw", to: "    if (false) throw", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：引数のない yield を名前と読む', file: 'src/engine/parse.js',
    from: "if (this.inGenerator && this.text(n) === 'yield')", to: "if (false)", test: 'tests/engine-parse.test.js' },
  { name: 'XR-078：const a = ** 2 の ** を、名前の yield と取り違える', file: 'src/engine/parse.js',
    from: "if (n.firstChild.type.isError) return children(ctx);", to: "", test: 'tests/engine-parse.test.js' },
  { name: 'XR-076：フレームに同じ番号（callId）を付ける', file: 'src/engine/interpreter.js',
    from: "frameOf(info, node, args, callNode, callId = ++this.callCount)", to: "frameOf(info, node, args, callNode, callId = 1)", test: 'tests/engine-eval.test.js' },
  { name: 'XR-073：本文が { } のアロー関数の後を、次の行とつなげる', file: 'src/engine/parse.js',
    from: "const isBlockArrow = n => n?.name === 'ArrowFunction' &&", to: "const isBlockArrow = n => false &&", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：** の左の -x を通す', file: 'src/engine/parse.js',
    from: "if (it.op === '**' && (left.type === 'UnaryExpression'", to: "if (false && (left.type === 'UnaryExpression'", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：名前の let を置き換えない（let = 5 を構文エラーにする）', file: 'src/engine/parse.js',
    from: "  let src = letAsName(source);\n", to: "  let src = source;\n", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：strict のコードで名前の let を通す', file: 'src/engine/parse.js',
    from: "if (name === 'let' && this.strict) throw", to: "if (false) throw", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：クラスの中を strict にしない', file: 'src/engine/parse.js',
    from: "return this.withStrict(true, () => this.node(type, n.from, n.to, {", to: "return this.withStrict(false, () => this.node(type, n.from, n.to, {", test: 'tests/engine-parse.test.js' },
  { name: 'ADR-101：let の次の [ を宣言と見ない（let [a] = … を読み違える）', file: 'src/engine/parse.js',
    from: " || src[p] === '[' || src[p] === '{') continue;", to: " || src[p] === '{') continue;", test: 'tests/engine-parse.test.js' },
  // 比べる道具（ADR-103。Phase 1）
  { name: 'ADR-103：エンジンの側で、for の条件で記録しない', file: 'tests/tools/state-changes.js',
    from: "    if (n.type === 'ForStatement') { at(n.test); at(n.update); }\n", to: '', test: 'tests/compare.test.js' },
  { name: 'ADR-103：エンジンの側で、組み込みから続けて呼ばれた関数を同じフレームにする', file: 'tests/tools/state-changes.js',
    from: '    if (frames.length === depth + 1 && i > frames[depth].end) frames.length = depth;\n', to: '', test: 'tests/compare.test.js' },
  { name: 'ADR-103：本物の側で、1 行目のブレークポイントから始める（関数の中で初めて止まる）', file: 'tests/tools/node-oracle.js',
    from: "firstStop = call('Debugger.setInstrumentationBreakpoint', { instrumentation: 'beforeScriptExecution' }).breakpointId;",
    to: "firstStop = call('Debugger.setBreakpointByUrl', { url: 'main.js', lineNumber: 0 }).breakpointId;", test: 'tests/compare.test.js' },
  { name: 'ADR-103：本物の側で、非同期の続きを待たない', file: 'tests/tools/node-oracle.js',
    from: "try { new vm.Script(input.src, { filename: 'main.js' }).runInThisContext(); finish({}); }",
    to: "try { new vm.Script(input.src, { filename: 'main.js' }).runInThisContext(); done({ error: null }); }", test: 'tests/compare.test.js' },
  // async／await と Promise（ADR-105。Phase 4 の骨組み）
  { name: 'ADR-105：マイクロタスクが空になった所で、捕まえなかった拒否で止めない（決定 7）', file: 'src/engine/interpreter.js',
    from: '    for (const p of this.pendingRejections) throw this.promise.reasonOf(p);\n', to: '', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-105：後から反応を付けた拒否を、捕まえなかった拒否の一覧から外さない', file: 'src/engine/async.js',
    from: "      if (st.state === 'rejected' && !st.handled) interp.pendingRejections.delete(p);\n", to: '', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-105：thenable の then を呼ぶジョブを積まない（PromiseResolveThenableJob）', file: 'src/engine/async.js',
    from: '      enqueue(() => {\n        const fns = resolvingFunctions(p);', to: '      (() => {\n        const fns = resolvingFunctions(p);', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-105：await の続きで、async 関数の中で増えた深さを足さない（決定 6）', file: 'src/engine/async.js',
    from: '  interp.callDepth = caller.callDepth + st.callDepth;', to: '  interp.callDepth = caller.callDepth;', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-105：await で止まった流れを切り離さず、止まった時の変数を写さない（決定 5）', file: 'src/engine/async.js',
    from: "      rec.switchFlow(from, st.flow, 'yield');", to: '      rec.switchFlow(from, st.flow);', test: 'tests/engine-eval.test.js' },
  { name: 'わざと壊す確認：テストを止めるとき、node --test の親だけを止める（Cpp-HAR-037）', file: 'scripts/mutation-check.mjs',
    from: "  try { process.kill(-p.pid, " + "'SIGKILL'); }", to: "  try { process.kill(p.pid, 'SIGKILL'); }", test: 'tests/harness.test.js' },
  // 画面への出し口（ADR-106）
  { name: 'ADR-106：写しの印を、一覧でなく形（__type__）で見分ける（利用者の同じ形のオブジェクトを印と取り違える）', file: 'src/engine/values.js',
    from: '  const marker = MARKERS.get(v);', to: "  const marker = v.__type__ === 'Promise' ? 'promise' : v.__type__ === 'Accessor' ? 'accessor' : MARKERS.get(v);", test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：関数の名前を f.name で読む（利用者の static get name() を動かす）', file: 'src/engine/values.js',
    from: "  const d = f == null ? undefined : getOwn(f, 'name');", to: "  const d = f == null ? undefined : { value: f.name };", test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：Map の中身を、利用者が差し替えた forEach で読む', file: 'src/engine/values.js',
    from: "    apply(mapForEach, v, [(val, key) => { entries.push([key, val]); }]);", to: "    v.forEach((val, key) => { entries.push([key, val]); });", test: 'tests/engine-values.test.js' },
  { name: 'P5-016：Error でない値の文字列を、記録を閉じた後に作る（利用者の toString のイベントがトレースの対応を壊す）', file: 'src/engine/debugger.js',
    from: '      const thrown = thrownText(err);\n      const tr = finalizePartialTrace(recorder.trace);', to: '      const tr = finalizePartialTrace(recorder.trace);\n      const thrown = thrownText(err);', test: 'tests/engine-eval.test.js' },
  { name: 'P5-016：Error でない値の ToString が投げた例外を、外へ漏らす', file: 'src/engine/debugger.js',
    from: '  try { return { text: stringOf(v) }; } catch (error) {', to: '  try { return { text: stringOf(v) }; } finally {} if (0) {', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-106：写しが種類を見るときに、ゲッターの Symbol.toStringTag を呼ぶ', file: 'src/engine/debugger.js',
    from: '  const tag = builtinTag(val);', to: '  const tag = Object.prototype.toString.call(val);', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-106：async ジェネレーターの流れの番号を返さない', file: 'src/engine/values.js',
    from: '  return generatorFlowId(v) ?? asyncGeneratorFlowId(v);', to: '  return generatorFlowId(v);', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：共有の後に、Map・Set の写しの中身を正の写しに付け替えない（同じ物が画面で 2 つに見える）', file: 'src/engine/debugger.js',
    from: '    relinkHostCopies(this.#seen, this.sharer);\n', to: '', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：組み込みの Promise の名前を明示しない（ブラウザ向けにまとめると Promise3 になる）', file: 'src/engine/async.js',
    from: "  Object.defineProperty(Promise, 'name', { value: 'Promise' });", to: '', test: 'tests/engine-values.test.js' },
  // 5-3（流れと Promise の見せ方。ADR-106 の決定 9〜12）
  { name: 'ADR-106：async 関数が返した Promise に、それを決める流れを覚えさせない', file: 'src/engine/async.js',
    from: '  if (st.flow) PROMISES.get(c.promise).flow = st.flow;', to: '', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：写しの Promise の印に、元の Promise を決める流れを結ばない', file: 'src/engine/values.js',
    from: '    if (flow !== null) MARKER_FLOWS.set(marker, flow);', to: '', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：比べる道具が、エンジンの出す同期の部分の終わり（syncEnd）を使わない（ジョブの深さを取り違える）', file: 'tests/tools/state-changes.js',
    from: '  const programEnd = trace.syncEnd === undefined || exitIdx === trace.syncEnd + 1 ? exitIdx : trace.syncEnd;', to: '  const programEnd = exitIdx;', test: 'tests/compare.test.js' },
  { name: 'ADR-106：yield* で止まった外側の流れの行を、yield* の行にしない', file: 'src/engine/debugger.js',
    from: '    last.loc = prev.pausedAt;\n', to: '', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-106：ジェネレーターが yield* で止まったときに、yield* の場所を流れに書かない', file: 'src/engine/generators.js',
    from: '      st.flow.pausedAt = r && !r.done && r.op.raw ? r.op.loc : null;', to: '      st.flow.pausedAt = null;', test: 'tests/engine-eval.test.js' },
  // 画面の比べの認めた違いの一覧（HAR-005）
  { name: 'HAR-005：認めた違いの後の表示を見ない（認めた違いに別の変化が混ざっても通す）', file: 'scripts/lib/siblings.mjs',
    from: ' && s.before === d.before && s.after === d.after;', to: ' && s.before === d.before;', test: 'tests/siblings.test.js' },
  { name: 'HAR-005：別の相手（タグ）の一覧も使う', file: 'scripts/lib/siblings.mjs',
    from: '  const entry = accepted?.base === base ? accepted.entries?.[key] : undefined;', to: '  const entry = accepted?.entries?.[key];', test: 'tests/siblings.test.js' },
  { name: 'HAR-005：理由のない一覧の題材も通す', file: 'scripts/lib/siblings.mjs',
    from: '    return Boolean(entry?.why) && s !== undefined', to: '    return s !== undefined', test: 'tests/siblings.test.js' },
  { name: 'HAR-005：印の対象にエンジンと一覧を入れない（エンジンを変えても印が古くならない）', file: 'scripts/harness-stamp.mjs',
    from: '  const { repo, paths, also = [] } = TARGETS[name];', to: '  const { repo, paths } = TARGETS[name]; const also = [];', test: 'tests/siblings.test.js' },
  { name: 'HAR-005：前のタグにあるサンプルも「新しい」に入れる（比べずに通してしまう）', file: 'scripts/lib/siblings.mjs',
    from: "  return { both: now.filter(s => had.has(s)), added: now.filter(s => !had.has(s)) };", to: "  return { both: now.filter(s => had.has(s)), added: now };", test: 'tests/siblings.test.js' },
  { name: 'HAR-005：新しいサンプルのページのエラーを見ない', file: 'scripts/lib/siblings.mjs',
    from: 'export const addedOk = (record) => !record.pageerrors;', to: 'export const addedOk = (record) => true;', test: 'tests/siblings.test.js' },
  { name: 'Cpp-HAR-042：前の回の残りの作業ツリーを、作ったプロセスが生きていても片付ける（ほかのセッションが流している最中の作業ツリーを消す）', file: 'scripts/lib/siblings.mjs',
    from: '    return m[1] ? !alive(Number(m[1])) : ageMs(dir) > 3 * 60 * 60 * 1000;', to: '    return true;', test: 'tests/siblings.test.js' },
  { name: 'Cpp-HAR-042：起動のときに前の回の残りを片付けない', file: 'scripts/check-siblings.mjs',
    from: '  const stale = staleSiblingDirs([...listed.keys(), ...inTmp], isAlive, ageMs);', to: '  const stale = [];', test: 'tests/siblings.test.js' },
  // 5-4（画面を比べて見つけた違い。ADR-106 の決定 13・14）
  { name: 'ADR-106：文のイベントに終わりの位置を残す（画面が文の全体を強調する）', file: 'src/engine/debugger.js',
    from: '    if (NO_END.has(node.type)) ev.end = null;\n', to: '', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：文の exit のイベントの終わりの位置を消さない', file: 'src/engine/debugger.js',
    from: '    this.#trimEvent(this.trace[this.trace[tok.idx].matchIdx], tok.node);\n', to: '', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：Program のイベントの行を、最初の文の行にしない（最初のステップが前のコメントの行を指す）', file: 'src/engine/debugger.js',
    from: "    if (node.type === 'Program' && node.body[0]) ev.loc = node.body[0].loc;\n", to: '', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：メソッドの中の受け手の this を変数の写しに出さない', file: 'src/engine/environment.js',
    from: '    return this.showThis && this.hasThis && v !== null && typeof v === \'object\';', to: '    return false;', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：ふつうの関数の this（グローバルのオブジェクト）も変数の写しに出す', file: 'src/engine/interpreter.js',
    from: "    const showThis = thisArg === TDZ || (thisArg !== null && typeof thisArg === 'object');", to: '    const showThis = true;', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：派生クラスの super(...) の後に this を出さない', file: 'src/engine/interpreter.js',
    from: "    const showThis = thisArg === TDZ || (thisArg !== null && typeof thisArg === 'object');", to: "    const showThis = thisArg !== null && typeof thisArg === 'object';", test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：かっこで囲んだ式を被演算子にする式の範囲を、かっこの内側から始める（式のビューの強調がかっこの途中から）', file: 'src/engine/parse.js',
    from: ' this.parenRange.set(e, [n.from, n.to]);', to: '', test: 'tests/engine-parse.test.js' },
  { name: 'ADR-106：クラスの中の名前のスコープを、変数の写しに出す（メソッドの変数にクラスの名前が混ざる）', file: 'src/engine/interpreter.js',
    from: "    const classScope = new Env(env, 'block', { strict: true, hidden: true });", to: "    const classScope = new Env(env, 'block', { strict: true });", test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：スコープの列の写しに this を出さない', file: 'src/engine/environment.js',
    from: '    return this.shownThis ? { this: clone(this.thisValue, seen), ...own } : own;', to: '    return own;', test: 'tests/engine-values.test.js' },
  { name: 'ADR-106：呼び出し元のフレームの写しに this を出さない', file: 'src/engine/environment.js',
    from: '    return this.shownThis ? { this: clone(this.thisValue, seen), ...frame } : frame;', to: '    return frame;', test: 'tests/engine-values.test.js' },
  // 比べる道具のジェネレーターと、扱わない機能の例で見つけた誤り（ADR-104 の「結果（本物との比べ方）」）
  { name: 'ADR-104：本物の側で、ジェネレーターの中にいる間にブレークポイントを置かない（yield の後の記録が消える）', file: 'tests/tools/node-oracle.js',
    from: 'if (inGenerator && !everywhere) breakEverywhere();', to: 'if (false) breakEverywhere();', test: 'tests/compare.test.js' },
  { name: 'ADR-104：エンジンの側で、配列のスプレッドで動くジェネレーターの中も記録する', file: 'tests/tools/state-changes.js',
    from: "    if (n.type === 'ArrayExpression') for (const e of n.elements) if (e?.type === 'SpreadElement') quiet.add(key(e.argument));\n", to: '', test: 'tests/compare.test.js' },
  { name: 'ADR-104：エンジンの側で、for…of の毎回の見出しで記録しない', file: 'tests/tools/state-changes.js',
    from: "    if (n.type === 'ForOfStatement' || n.type === 'ForInStatement') stops.add(`exit:${key(n.body)}`);\n", to: '', test: 'tests/compare.test.js' },
  { name: 'ADR-104：エンジンの側で、例外で抜けたブロック（matchIdx が -1）をフレームの終わりと読む', file: 'tests/tools/state-changes.js',
    from: 'const end = ev.matchIdx == null || ev.matchIdx < 0 ? Infinity : ev.matchIdx;', to: 'const end = ev.matchIdx ?? Infinity;', test: 'tests/compare.test.js' },
  { name: 'ADR-104：エンジンの側で、プログラムの始まりでも記録する', file: 'tests/tools/state-changes.js',
    from: "&& !(ev.phase === 'exit' && ev.nodeType === 'YieldExpression');", to: "&& !(ev.phase === 'exit' && ev.nodeType === 'YieldExpression') || i === 0;", test: 'tests/compare.test.js' },
  { name: 'ADR-104：値の書き方で getter を呼ぶ', file: 'tests/tools/repr.js',
    from: "d && !('value' in d) ? '<accessor>' : ", to: '', test: 'tests/compare.test.js' },
  { name: 'ADR-104：本物の側で、名前付きのクラス式の中の名前を変数として読む', file: 'tests/tools/node-oracle.js',
    from: " || (sc.type === 'block' && classNames.has(p.name))", to: '', test: 'tests/compare.test.js' },
  { name: 'ADR-103：違いの見分け方で、配列の穴（D-008）を見分けない', file: 'tests/tools/known-differences.js',
    from: "match: ({ diff }) => /empty/.test(", to: "match: ({ diff }) => /never/.test(", test: 'tests/compare.test.js' },
  // 評価器（ADR-102。Phase 2 の骨組み）
  { name: 'ADR-102：引数を本体の enter の前に結ぶ（既定値の式で止まる所が本物とずれる）', file: 'src/engine/interpreter.js',
    from: "BlockStatement が pendingCall を取る）\n      this.pendingCall = { node, args };\n", to: "BlockStatement が pendingCall を取る）\n      yield this.bindParams(node, args, env); this.hoist(node.body.body, env, true);\n", test: 'tests/compare.test.js' },
  { name: 'ADR-102：変数の写しが getter を呼ぶ', file: 'src/engine/debugger.js',
    from: "  if ('value' in d) return clone(d.value);", to: "  if (d) return clone(obj[key]);", test: 'tests/engine-eval.test.js' },
  { name: 'ADR-102：捕まえなかった例外の行を、投げた所でなく作った所にする', file: 'src/engine/interpreter.js',
    from: "    setThrowLoc(v, n.loc);\n", to: '', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-102：変数の写しで配列の穴を undefined にする（D-008）', file: 'src/engine/debugger.js',
    from: "if (i in val) c[i] = copyProperty(val, i, clone);", to: "c[i] = i in val ? copyProperty(val, i, clone) : undefined;", test: 'tests/engine-eval.test.js' },
  { name: 'ADR-102：strict でないモードで、宣言していない変数への代入を誤りにする（D-012）', file: 'src/engine/interpreter.js',
    from: "    if (env.strict && !Object.prototype.hasOwnProperty.call(this.globalObject, id.name)) {", to: "    if (!Object.prototype.hasOwnProperty.call(this.globalObject, id.name)) {", test: 'tests/engine-eval.test.js' },
  { name: 'ADR-102：let の for で回ごとに束縛を作らない', file: 'src/engine/interpreter.js',
    from: "      if (!lexical || n.init.kind === 'const') return loopEnv;", to: "      return loopEnv;", test: 'tests/engine-eval.test.js' },
  // ジェネレーター（ADR-104。Phase 3 の骨組み）
  { name: 'ADR-104：再開したときに深さを next() を呼んだ所に足さない（決定 5）', file: 'src/engine/generators.js',
    from: "  interp.callDepth = caller.callDepth + st.callDepth;", to: "  interp.callDepth = st.callDepth;", test: 'tests/engine-eval.test.js' },
  { name: 'ADR-104：yield で止まった流れを切り離さず、止まった時の変数を写さない（決定 4）', file: 'src/engine/generators.js',
    from: "      rec.switchFlow(from, st.flow, 'yield');", to: "      rec.switchFlow(from, st.flow);", test: 'tests/engine-eval.test.js' },
  { name: 'ADR-104：動いているジェネレーターの next() を止めない（決定 3）', file: 'src/engine/generators.js',
    from: "  if (st.state === 'executing') {", to: "  if (false) {", test: 'tests/engine-eval.test.js' },
  { name: 'ADR-104：始まる前の return()・throw() で本体を動かす（決定 3）', file: 'src/engine/generators.js',
    from: "  if (st.state === 'suspendedStart' && mode !== 'next') st.state = 'completed';", to: '', test: 'tests/engine-eval.test.js' },
  { name: 'ADR-104：引数を、呼んだときでなく最初の next() で結ぶ（決定 1）', file: 'src/engine/interpreter.js',
    from: "      this.pendingCall = { bound: true };", to: "      this.pendingCall = { node: info.node, args };", test: 'tests/engine-eval.test.js' },
  // このリポジトリの HAR（docs/harness/）
  { name: 'hook：自分のリポジトリも、運用中のリポジトリと同じ場所なら守る（HAR-001）', file: '.claude/hooks/protect-production.py',
    from: ' for name in PROTECTED if os.path.realpath(os.path.join(base, name)) != own}', to: ' for name in PROTECTED}', test: 'tests/harness.test.js' },
  { name: 'CI：履歴とタグを取り出さない（配布物の共通コアのタグが読めない。HAR-006）', file: '.github/workflows/ci-js-lezer.yml',
    from: '          fetch-depth: 0\n', to: '', test: 'tests/harness.test.js' },
  { name: 'CI：既定の取り出し先（…/JSInterpreter/JSInterpreter）に戻す（HAR-001）', file: '.github/workflows/ci-js-lezer.yml',
    from: '        with:\n          path: JSInterpreter-lezer\n', to: '', test: 'tests/harness.test.js' },
  { name: 'hook：pkill -f を止めない', file: '.claude/hooks/command-guard.py', from: '           for w in commands_of(command)):', to: '           for w in []):', test: 'tests/harness.test.js' },
  { name: 'hook：タグの一覧の形（--sort・--contains など）も、タグを作る形とみなす（Cpp-HAR-041）', file: '.claude/hooks/commit-gate.py',
    from: '    if any(a.split("=")[0] in TAG_LIST_OPTS or (a.startswith("-n") and a[2:].isdigit()) for a in args):\n        return False\n', to: '', test: 'tests/harness.test.js' },
  { name: 'hook：タグの選択肢の値（-m のメッセージ）を、タグの名前とみなす（Cpp-HAR-041）', file: '.claude/hooks/commit-gate.py',
    from: '        if a in TAG_VALUE_OPTS:\n            skip = True\n            continue\n', to: '', test: 'tests/harness.test.js' },
  { name: 'hook：共有のリポジトリで、名指ししないブランチの push を止めない（Cpp-HAR-040）', file: '.claude/hooks/command-guard.py',
    from: '    if other_push and unpinned_branch_push(other_push[0], other_push[2]):', to: '    if False:', test: 'tests/harness.test.js' },
  { name: 'hook：共有のリポジトリで、行き先だけの push（今のブランチ）を名指しとみなす（Cpp-HAR-040）', file: '.claude/hooks/command-guard.py',
    from: '        return True       # 今のブランチを、その時の先頭まで出す', to: '        return False', test: 'tests/harness.test.js' },
  { name: 'hook：共有のリポジトリで、名前だけのタグの push をタグと見分けない（Cpp-HAR-040 の追記）', file: '.claude/hooks/command-guard.py',
    from: '["git", "-C", target, "rev-parse", "-q", "--verify", f"refs/tags/{r}"], capture_output=True).returncode == 0):', to: '["false"], capture_output=True).returncode == 0):', test: 'tests/harness.test.js' },
  { name: 'hook：共有のリポジトリの git add -A を止めない（Cpp-HAR-029、台帳 XR-013）', file: '.claude/hooks/command-guard.py',
    from: '    bulk = bulk_stage_in_other_repo(command, cwd)\n', to: '    bulk = []\n', test: 'tests/harness.test.js' },
  { name: 'hook：同じコマンドの中の書き換え＋コミットを止めない', file: '.claude/hooks/commit-gate.py',
    from: 'def writes_before_commit(command):\n', to: 'def writes_before_commit(command):\n    return False\n', test: 'tests/harness.test.js' },
  { name: 'hook：コミットの前に印を照らし合わせない', file: '.claude/hooks/commit-gate.py',
    from: '                r = check("coverage")\n                if not r.get("ok"):', to: '                r = check("coverage")\n                if False:', test: 'tests/harness.test.js' },
  { name: '文書：索引にない HAR', file: 'docs/harness/HAR-099-probe.md', from: null, to: '# HAR-099\n', test: 'tests/docs.test.js' },
  { name: '文書：台帳の番号のない、他のリポジトリに回した課題', file: 'docs/adr/ADR-198-probe.md', from: null,
    to: '# ADR-198\n\n## 影響\n\n- 画面の変更になるので、使ってみてから決める\n', test: 'tests/docs.test.js' },
  { name: 'hook：台帳の済みの項目も見せる', file: '.claude/hooks/cross-repo-ledger.py',
    from: 'if not meta or meta.get("status") != "open":', to: 'if not meta:', test: 'tests/harness.test.js' },
  { name: '文書：ADR を足しても、写しの反映済みの印を上げない', file: 'docs/adr/ADR-197-probe.md', from: null, to: '# ADR-197\n', test: 'tests/docs.test.js' },
  { name: '文書：台帳にない番号（XR-NNN）を引継ぎに書く', file: 'docs/handoff.md', from: '\n### 今の状態\n', to: '\n### 今の状態\n\n- 台帳 XR-999 の probe\n', test: 'tests/docs.test.js' },
  { name: '文書：引継ぎに古い「0.」の節を残す', file: 'docs/handoff.md', from: '\n## 0. 最新', to: "\n## 0'. 前のセッション\n\n## 0. 最新", test: 'tests/docs.test.js' },
  { name: 'hook：文書を変えたコミットの前に、文書のテストを流さない', file: '.claude/hooks/commit-gate.py',
    from: 'if any(f.startswith(DOCS_PATHS) for f in files):', to: 'if False:', test: 'tests/harness.test.js' },
  { name: '文書：agentic-coding-notes のファイルを、このリポジトリのファイルとして探す', file: 'tests/docs.test.js',
    from: '|agentic-coding-notes|画面（', to: '|画面（', test: 'tests/docs.test.js' },
  { name: 'hook：heredoc の中身をコマンドと読む', file: '.claude/hooks/protect-production.py',
    from: 'for seg in split_segments(strip_heredocs(command)):', to: 'for seg in split_segments(command):', test: 'tests/harness.test.js' },
  { name: 'hook：引用符の中の文字をリダイレクト・区切りと読む（Cpp-HAR-035、台帳 XR-023）', file: '.claude/hooks/protect-production.py',
    from: '            else:\n                out.append("_")', to: '            else:\n                out.append(ch)', test: 'tests/harness.test.js' },
  { name: 'hook：引用符の中の ; ・ | で区切る（Cpp-HAR-035、台帳 XR-023）', file: '.claude/hooks/protect-production.py',
    from: 'for m in re.finditer(r"&&|\\|\\||;|\\||\\n", masked):', to: 'for m in re.finditer(r"&&|\\|\\||;|\\||\\n", command):', test: 'tests/harness.test.js' },
  { name: 'hook：兄弟のタグの一覧を止める', file: '.claude/hooks/protect-production.py',
    from: 'if sub == "tag" and (not rest', to: 'if False and (not rest', test: 'tests/harness.test.js' },
  { name: 'hook：セッションの始まりに、引継ぎの古い節まで見せる', file: '.claude/hooks/handoff-show.py',
    from: 'if lines[i].startswith("## ")), len(lines))', to: 'if False), len(lines))', test: 'tests/harness.test.js' },
  { name: 'CI：マニュアルの push でも走らせない', file: '.github/workflows/ci-js-lezer.yml',
    from: "      - '*.md'\n", to: "      - '*.md'\n      - 'manual/**'\n", test: 'tests/harness.test.js' },
  { name: 'CI：push の実行が公開の実行を取り消す', file: '.github/workflows/ci-js-lezer.yml',
    from: '-${{ github.ref }}-${{ github.event_name }}', to: '-${{ github.ref }}', test: 'tests/harness.test.js' },
  { name: 'hook：引継ぎより新しい作業中のファイルを見ない', file: '.claude/hooks/handoff-gate.py',
    from: 'if os.path.isfile(full) and os.path.getmtime(full) > handoff_time:', to: 'if False:', test: 'tests/harness.test.js' },
  { name: 'hook：引継ぎに触れないコミットを見ない', file: '.claude/hooks/handoff-gate.py',
    from: 'if HANDOFF not in touched.split("\\n") and int(ct) > handoff_time:', to: 'if False:', test: 'tests/harness.test.js' },
  { name: 'hook：while・until の条件の pgrep -f を止めない', file: '.claude/hooks/command-guard.py',
    from: '    if pgrep_full_in_wait(command):', to: '    if False:', test: 'tests/harness.test.js' },
  { name: 'hook：[ ] で自分に当たらない pgrep -f の待ちも止める', file: '.claude/hooks/command-guard.py',
    from: '            if "[" not in p.group(2):', to: '            if True:', test: 'tests/harness.test.js' },
  { name: 'hook：pgrep -f の結果をそのまま kill に渡す形を止めない', file: '.claude/hooks/command-guard.py',
    from: '    if pgrep_full_into_kill(command):', to: '    if False:', test: 'tests/harness.test.js' },
  { name: 'hook：共有のリポジトリの push を、ほかのコマンドとつないでも止めない', file: '.claude/hooks/command-guard.py',
    from: '    if other_push and other_push[1]:', to: '    if False:', test: 'tests/harness.test.js' },
  // ループ（段階 L。docs/loops/README.md。GoVisualizer の壊し方を写した）
  { name: "ループ：hook が効くかを確かめない（止めた記録がなくても起動する）", file: 'scripts/loop.mjs',
    from: "  if (!r.denials.some(d => d.includes(PROBE))) return", to: "  if (false) return", test: 'tests/loop.test.js' },
  { name: "ループ：設定が loop-guard.py を登録しているかを見ない", file: 'scripts/loop.mjs',
    from: "  if (!JSON.stringify(settings.hooks?.PreToolUse ?? []).includes('loop-guard.py')) return", to: "  if (false) return", test: 'tests/loop.test.js' },
  { name: "ループ：3 回済まなくても人に返さない", file: 'scripts/loop.mjs',
    from: "      if (attempts >= MAX_ATTEMPTS) {", to: "      if (false) {", test: 'tests/loop.test.js' },
  { name: "ループ：hook が同じ理由で 2 回止めても人に返さない", file: 'scripts/loop.mjs',
    from: "    if (!stopReason && repeated.length) {", to: "    if (false) {", test: 'tests/loop.test.js' },
  { name: "ループ：進捗ファイルのほかの行を変えても気づかない", file: 'scripts/loop.mjs',
    from: "    return !!m && m[2] === id && m[1] === ' ' && b[i] === l.replace('- [ ] ', '- [x] ');", to: "    return true;", test: 'tests/loop.test.js' },
  { name: "ループ：確認の印が古くても済みとみなす", file: 'scripts/loop.mjs',
    from: "} else if (checked && commits.length && linesOk && stampsOk) outcome = '済み';", to: "} else if (checked && commits.length && linesOk) outcome = '済み';", test: 'tests/loop.test.js' },
  { name: "ループ：作業ツリーが汚れたまま終わっても人に返さない", file: 'scripts/loop.mjs',
    from: "    } else if (dirty) {", to: "    } else if (false) {", test: 'tests/loop.test.js' },
  { name: "ループ：API が断ったのを確かめの回で言わない（Go-HAR-006）", file: 'scripts/loop.mjs',
    from: "  if (r.apiError) return `claude の呼び出しを API が断った", to: "  if (false) return `claude の呼び出しを API が断った", test: 'tests/loop.test.js' },
  { name: "ループ：API が断った回で試した回数を上げる（Go-HAR-006）", file: 'scripts/loop.mjs',
    from: "    else if (r.apiError && !commits.length && !dirty) {", to: "    else if (false) {", test: 'tests/loop.test.js' },
  { name: "ループ：知らない引数でも起動する（Go-HAR-006）", file: 'scripts/loop.mjs',
    from: "    else if (a[i] !== '--dry-run') return { unknown: a[i] };", to: "    else if (false) return { unknown: a[i] };", test: 'tests/loop.test.js' },
  { name: "ループ：ログを回の途中で書き足さない（Go-HAR-008）", file: 'scripts/loop.mjs',
    from: "out += d; if (log) appendFileSync(log, d); });", to: "out += d; });", test: 'tests/loop.test.js' },
  { name: "ループ：実行中の印を置かない（Go-HAR-008）", file: 'scripts/loop.mjs',
    from: "  writeFileSync(mark, `${process.pid}\\n`);", to: "", test: 'tests/loop.test.js' },
  { name: "ループ：result が 2 回あると時間を最後の区切りだけにする（Go-HAR-008）", file: 'scripts/loop.mjs',
    from: "out.durationMs = (out.durationMs ?? 0) + ev.duration_ms;", to: "out.durationMs = ev.duration_ms;", test: 'tests/loop.test.js' },
  { name: "hook：ループの実行中も、人のセッションに引継ぎを書かせる（Go-HAR-008）", file: '.claude/hooks/handoff-gate.py',
    from: "    if loop_running(root):\n        return 0\n", to: "", test: 'tests/harness.test.js' },
  { name: "hook：ループの古い印（プロセスがない）でも止めない（Go-HAR-008）", file: '.claude/hooks/handoff-gate.py',
    from: "    except ProcessLookupError:\n        return False", to: "    except ProcessLookupError:\n        return True", test: 'tests/harness.test.js' },
  { name: "ループ：時間の上限で止まらない", file: 'scripts/loop.mjs',
    from: "    if (remaining <= 0) { stopReason = '時間の上限'; break; }", to: "    if (false) { stopReason = '時間の上限'; break; }", test: 'tests/loop.test.js' },
  { name: "ループの hook：確認を run_in_background で流すのを止めない（GoVisualizer の LOOP-001）", file: '.claude/hooks/loop-guard.py',
    from: 'if inp.get("run_in_background") and CHECKS.search(command):', to: 'if False:', test: 'tests/loop.test.js' },
  { name: "ループの hook：リポジトリの外のスクリプトを動かすのを止めない（LOOP-002）", file: '.claude/hooks/loop-guard.py',
    from: '            return f"リポジトリの外のスクリプト（{script}）を動かすこと"', to: '            pass', test: 'tests/loop.test.js' },
  { name: "ループの hook：heredoc でファイルに書くデータの中の行をコマンドと読む（LOOP-003）", file: '.claude/hooks/loop-guard.py',
    from: '    return load_protect().strip_heredocs(command)', to: '    return command', test: 'tests/loop.test.js' },
  { name: "ループの hook：シェルに渡す heredoc の中身も除く（LOOP-003）", file: '.claude/hooks/loop-guard.py',
    from: '            return command\n', to: '            pass\n', test: 'tests/loop.test.js' },
  { name: "ループの hook：外のスクリプトで cd をたどらない（LOOP-002）", file: '.claude/hooks/loop-guard.py',
    from: '            cwd = os.path.realpath(target if os.path.isabs(target) else os.path.join(cwd, target))', to: '            pass', test: 'tests/loop.test.js' },
  { name: "ループの hook：git push を止めない", file: '.claude/hooks/loop-guard.py',
    from: "            if sub in (\"push\", \"remote\", \"config\"):", to: "            if sub in (\"remote\", \"config\"):", test: 'tests/loop.test.js' },
  { name: "ループの hook：リポジトリの外への書き込みを止めない", file: '.claude/hooks/loop-guard.py',
    from: "    return f\"このリポジトリの外（{p}）\"", to: "    return None", test: 'tests/loop.test.js' },
  { name: "ループの hook：.claude/ の変更を止めない", file: '.claude/hooks/loop-guard.py',
    from: "GUARDED = (\".claude/\", ", to: "GUARDED = (", test: 'tests/loop.test.js' },
  { name: "ループの hook：人とのセッションでも止める（JSL_LOOP を見ない）", file: '.claude/hooks/loop-guard.py',
    from: "    if os.environ.get(\"JSL_LOOP\") != \"1\":\n        return\n", to: "    pass\n", test: 'tests/loop.test.js' },
  { name: "ループの hook：共通コア（src/core/）の変更を止めない", file: '.claude/hooks/loop-guard.py',
    from: '"src/core/", ', to: '', test: 'tests/loop.test.js' },
  // わざと壊す確認そのものの選び方（Cpp-HAR-036、台帳 XR-034）。壊す場所の文字列は、この表の中に同じ並びで書かない
  // （表もこのファイルにあるので 2 か所になる。' + ' で分ける）
  ...[
    ['テストのファイルが変わっても流し直さない', 'scripts/mutation-check.mjs', 'for (const f of [m.file, ' + 'm.test]) if', 'for (const f of [m.file]) if'],
    ['コミットするテストのファイルに関わる通りを選ばない', 'scripts/mutation-check.mjs', '(f === m.file || ' + 'f === m.test ||', '(f === m.file ||'],
    ['前に通った鍵と比べず、新しい通りだけを流す', 'scripts/mutation-check.mjs', '&& keys[m.name] ' + '!== mutationKey(m, root));', '&& !(m.name in keys));'],
    ['見逃した通りの鍵を印に残す', 'scripts/mutation-check.mjs', ' && !drop.' + 'includes(n)));', '));'],
    ['コミットの前に通りの印を照らし合わせない', '.claude/hooks/commit-gate.py', 'r = mutation_status(files)\n            if not r.get("ok"):', 'r = mutation_status(files)\n            if False:'],
    ['全部を流してから 1 日たっても知らせない', '.claude/hooks/handoff-show.py', 'timedelta(days=1)', 'timedelta(days=7)'],
  ].map(([name, file, from, to]) => ({ name: `わざと壊す確認：${name}`, file, from, to, test: 'tests/harness.test.js' })),
  { name: 'わざと壊す確認：ループの起動スクリプトが、変えたファイルに関わる通りの印を確かめない', file: 'scripts/loop.mjs',
    from: "    if (files.length) stamps.push(['mutation', mutationOk(files)]);", to: '', test: 'tests/loop.test.js' },
];

// 表はテストからも読む（壊す場所がソースにあるかを、全体を流す前に確かめる。tests/harness.test.js。HAR-031）
export { MUTATIONS };

// ── 通りごとの印（Cpp-HAR-036、台帳 XR-034） ──

const STAMP = () => join(stampDir(), 'mutation.json');
const contents = (root, f) => existsSync(join(root, f)) ? readFileSync(join(root, f)) : Buffer.from('\0absent\0');

/**
 * 文書（引継ぎ・マニュアル・ADR）は、文書のテストに読ませる材料として壊すだけなので、中身は鍵に入れない
 * （引継ぎはセッションごとに変わり、文書だけのコミットのたびに流すことになる。文書のテストは commit-gate.py がその場で流す。
 * 壊す場所が残っているかは tests/harness.test.js の HAR-031 のテストが見る）
 */
export const isDoc = (f) => /^(docs\/|manual\/|CLAUDE\.md$|README(\.ja)?\.md$)/.test(f);

/** 通りの鍵：壊し方（ファイル・壊す前後・テスト）と、壊すファイル・テストのファイルの中身のハッシュ */
export function mutationKey(m, root = ROOT) {
  const h = createHash('sha256').update(JSON.stringify([m.file, m.from, m.to, m.test])).update('\0');
  for (const f of [m.file, m.test]) if (!isDoc(f)) h.update(f).update('\0').update(contents(root, f)).update('\0');
  return h.digest('hex');
}

/** 通りが、変えたファイルに関わるか（壊すファイル・テストのファイル。表そのものを変えたら、どれも関わる。文書は見ない） */
export function touches(m, files) {
  return files.some(f => !isDoc(f) && (f === m.file || f === m.test || f === 'scripts/mutation-check.mjs'));
}

/** まだ流していない（前に通ってから鍵が変わった）通り。files があれば、それに関わる通りだけ */
export function selectStale(list, keys, { files = null, root = ROOT } = {}) {
  return list.filter(m => (!files || touches(m, files)) && keys[m.name] !== mutationKey(m, root));
}

/**
 * 前の回が残した一時的な作業ツリー（HAR-004）。SIGKILL（裏の時間切れなど）で止められると exit の片付けが動かず、/tmp に残る（18 個残っていた）。
 * 名前に作ったプロセスの番号を入れ、その番号のプロセスがもういない（または番号のない古い名前の）ものを、起動のときに片付ける
 * @param {string} porcelain git worktree list --porcelain の出力
 * @param {(pid: number) => boolean} alive
 */
export function staleMutationDirs(porcelain, alive) {
  return [...porcelain.matchAll(/^worktree (.+)$/gm)].map(m => m[1]).filter(dir => {
    const m = basename(dir).match(/^jsl-mutation-(?:(\d+)-)?/);
    return m && !(m[1] && alive(Number(m[1])));
  });
}
/** テストを自分のプロセスグループで動かす（止めるときにグループごと止められる。Cpp-HAR-037・台帳 XR-035） */
export function spawnGroup(cmd, args, opts) {
  return spawn(cmd, args, { ...opts, detached: true });
}
/**
 * プロセスグループごと止める。node --test の親だけを止めると、子のテストのプロセスが動き続け、
 * 消した後の作業ツリーに本物の結果（tests/.cache/）を書いてディレクトリを作り直す（CppVisualizer で /tmp に 4 つ残っていた。Cpp-HAR-037）
 */
export function killGroup(p) {
  try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch { /* もう終わった */ } }
}
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

export function readMutationStamp() {
  try { return JSON.parse(readFileSync(STAMP(), 'utf8')); } catch { return { keys: {} }; }
}

/** 通った通りの鍵を印に足し、見逃した通り（drop）と表にない名前は消す。full なら、全部を流して見逃しがなかった日時も書く */
export function writeMutationStamp(passed, { full = false, drop = [], list = MUTATIONS } = {}) {
  const old = readMutationStamp();
  const names = new Set(list.map(m => m.name));
  const keys = Object.fromEntries(Object.entries({ ...old.keys, ...passed }).filter(([n]) => names.has(n) && !drop.includes(n)));
  const stamp = { name: 'mutation', at: new Date().toISOString(), fullAt: full ? new Date().toISOString() : old.fullAt ?? null, keys };
  mkdirSync(stampDir(), { recursive: true });
  writeFileSync(STAMP(), JSON.stringify(stamp, null, 2));
  return stamp;
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) main();

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--status') {
    // commit-gate.py・ループの起動スクリプトが使う：変えたファイル（引数）に関わる通りのうち、まだ流していないもの
    const stale = selectStale(MUTATIONS, readMutationStamp().keys ?? {}, { files: args.slice(1) });
    console.log(JSON.stringify({ ok: !stale.length, stale: stale.map(m => m.name) }));
    process.exit(stale.length ? 1 : 0);
  }
  const all = args.includes('--all');
  const only = args.filter(a => a !== '--all');
  const keysAtStart = new Map(MUTATIONS.map(m => [m.name, mutationKey(m)]));   // 確かめる中身（途中で変わった通りは印に書かない。HAR-004）
  const targets = all ? MUTATIONS
    : only.length ? MUTATIONS.filter(m => only.some(o => m.name.includes(o)))
    : selectStale(MUTATIONS, readMutationStamp().keys ?? {});
  if (!targets.length) {
    console.log(only.length ? '名前に合う通りがない' : `前に通ってから変わった通りはない（${MUTATIONS.length} 通り。全部を流すときは --all）`);
    process.exit(only.length ? 1 : 0);
  }
  if (!all && !only.length) console.log(`前に通ってから変わった ${targets.length} 通り（${MUTATIONS.length} 通りのうち）を流す（全部は --all）`);
  // 並べる数（HAR-034。GoVisualizer の HAR-009 を写した。台帳 XR-022）：作業ツリーを 1 つずつ作り、それぞれで 1 通りずつ流す。
  // 1 つずつ順に流すと時間がかかり、1 回分の作業の待ちのいちばん長い所だった。画面のテストは空いたポートを探し、本物の結果のキャッシュは作業ツリーごとなので、並べてもぶつからない
  const jobs = Math.max(1, Math.min(Number(process.env.JSL_MUTATION_JOBS) || Math.min(4, cpus().length), targets.length));

  // 一時的な作業ツリー：HEAD に、今の作業中の変更（追跡中・未追跡）を重ねる
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  const overlay = overlayFiles(ROOT);
  for (const dir of staleMutationDirs(git('worktree', 'list', '--porcelain'), isAlive)) {
    try { git('worktree', 'remove', '--force', dir); } catch { rmSync(dir, { recursive: true, force: true }); }
  }
  git('worktree', 'prune');
  const dirs = [];
  process.on('exit', () => {
    for (const p of running) killGroup(p);
    for (const dir of dirs) { try { git('worktree', 'remove', '--force', dir); } catch { rmSync(dir, { recursive: true, force: true }); } }
  });
  // 止められたときも片付ける（止めた後に一時的な作業ツリーが残った。GoVisualizer の HAR-009。HAR-034）
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(130));
  const running = new Set();
  for (let w = 0; w < jobs; w++) {
    const dir = mkdtempSync(join(tmpdir(), `jsl-mutation-${process.pid}-`));
    git('worktree', 'add', '--detach', dir, 'HEAD');
    dirs.push(dir);
    for (const f of overlay.copy) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      cpSync(join(ROOT, f), join(dir, f));
    }
    for (const f of overlay.remove) rmSync(join(dir, f), { force: true });
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
    if (existsSync(join(ROOT, 'tests/.cache'))) cpSync(join(ROOT, 'tests/.cache'), join(dir, 'tests/.cache'), { recursive: true });
  }

  /**
   * テストを流し、通ったか。時間切れは 'timeout'（見つけたことにしない。GoVisualizer の HAR-002）。
   * node --test は SIGTERM を自分で受け止めるので、忙しいと止まらない（40 分以上止まらなかった）。SIGKILL で止める
   */
  function passes(dir, test) {
    return new Promise((res) => {
      const p = spawnGroup('node', ['--test', test], { cwd: dir, stdio: 'ignore' });
      running.add(p);
      const timer = setTimeout(() => killGroup(p), 600_000);
      p.on('close', (code, signal) => { clearTimeout(timer); running.delete(p); res(signal === 'SIGKILL' ? 'timeout' : code === 0); });
    });
  }
  /** 仕事の列を、作業ツリーの数だけ並べて片付ける（作業ツリーごとに 1 つずつ） */
  async function pool(items, work) {
    const queue = [...items];
    await Promise.all(dirs.map(async (dir) => { while (queue.length) await work(dir, queue.shift()); }));
  }

  // 壊す前に、使うテストがすべて通ることを確かめる（もともと失敗していたら、見つけたことにならない）
  const broken = [];
  await pool([...new Set(targets.map(m => m.test))], async (dir, t) => { if (await passes(dir, t) !== true) broken.push(t); });
  if (broken.length) { console.log(`✗ 壊す前から ${broken.join('・')} が失敗している（先に直す）`); process.exit(1); }

  let missed = 0;
  const passed = {}, failed = [];
  await pool(targets, async (dir, m) => {
    const p = join(dir, m.file);
    const orig = m.from === null ? null : readFileSync(p, 'utf8');
    if (orig !== null && orig.split(m.from).length !== 2) {
      console.log(`? ${m.name}：壊す場所が見つからない（${m.file}。ソースが変わったら、ここを直す）`);
      missed++;
      failed.push(m.name);
      return;
    }
    writeFileSync(p, orig === null ? m.to : orig.replace(m.from, m.to));
    const r = await passes(dir, m.test);
    const caught = r === false;
    if (orig === null) rmSync(p); else writeFileSync(p, orig);
    console.log(`${caught ? '✓' : '✗'} ${m.name}${caught ? '' : r === 'timeout' ? `：${m.test} が 10 分で終わらない（時間切れ。テストの書き方を直す）` : `：${m.test} が見逃した`}`);
    if (!caught) { missed++; failed.push(m.name); }
    else if (mutationKey(m) === keysAtStart.get(m.name)) passed[m.name] = keysAtStart.get(m.name);
  });
  console.log(missed ? `\n${targets.length} 通りのうち ${missed} 通りを見逃した（テストを直す）` : `\n${targets.length} 通りすべてを、テストが見つけた（${jobs} つ並べて流した）`);
  // 見つけた通りの鍵を印に書く（コミットの前に、hook・ループの起動スクリプトがコミットするファイルに関わる通りを照らし合わせる）
  const changed = targets.filter(m => keysAtStart.get(m.name) !== mutationKey(m)).length;
  writeMutationStamp(passed, { full: all && !missed && !changed, drop: failed });
  console.log(`印を書いた（.harness/mutation.json。${Object.keys(passed).length} 通り${all && !missed && !changed ? '。全部の通りを流した日時も' : ''}）`);
  if (changed) console.log(`確かめている途中で ${changed} 通りのファイルが変わったので、その通りは印に書かない（もう一度流す）`);
  process.exit(missed ? 1 : 0);
}
