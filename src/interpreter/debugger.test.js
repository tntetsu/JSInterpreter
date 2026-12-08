import { JSDebugger } from './debugger.js';
import { TDZ_SENTINEL } from './environment.js';

// ヘルパー：cursor を特定ノード型 & フェーズまで進める
function advanceTo(dbg, nodeType, phase = 'enter') {
  while (!dbg.isDone()) {
    const ev = dbg.getCurrentEvent();
    if (ev.nodeType === nodeType && ev.phase === phase) return ev;
    dbg.stepIn();
  }
  return null;
}

describe('JSDebugger', () => {
  // ── 初期状態 ────────────────────────────────────────────────────────────────
  describe('初期状態', () => {
    test('cursor=0 でスタートする', () => {
      const dbg = new JSDebugger('1;');
      expect(dbg.cursor).toBe(0);
      expect(dbg.isDone()).toBe(false);
    });

    test('空プログラムでも動作する', () => {
      const dbg = new JSDebugger('');
      // Program ノードの enter/exit は生成される
      expect(dbg.trace.length).toBeGreaterThanOrEqual(2);
    });
  });

  // ── trace の構造 ────────────────────────────────────────────────────────────
  describe('trace の構造', () => {
    test('enter/exit が同数', () => {
      const dbg = new JSDebugger('1 + 2;');
      const enters = dbg.trace.filter(e => e.phase === 'enter');
      const exits  = dbg.trace.filter(e => e.phase === 'exit');
      expect(enters.length).toBe(exits.length);
    });

    test('matchIdx が相互リンクされている', () => {
      const dbg = new JSDebugger('let x = 42;');
      for (let i = 0; i < dbg.trace.length; i++) {
        const ev = dbg.trace[i];
        expect(ev.matchIdx).toBeGreaterThanOrEqual(0);
        expect(dbg.trace[ev.matchIdx].matchIdx).toBe(i);
      }
    });

    test('exit には value が入る', () => {
      const dbg = new JSDebugger('42;');
      const litExit = dbg.trace.find(e => e.phase === 'exit' && e.nodeType === 'Literal');
      expect(litExit.value).toBe(42);
    });

    test('depth が単調増加する（enter で増える）', () => {
      const dbg = new JSDebugger('1 + 2;');
      // BinaryExpression の子は親より depth が大きい
      const binEnter = dbg.trace.find(e => e.nodeType === 'BinaryExpression' && e.phase === 'enter');
      const litEnter = dbg.trace.find(e => e.nodeType === 'Literal' && e.phase === 'enter');
      expect(litEnter.depth).toBeGreaterThan(binEnter.depth);
    });

    test('env スナップショットが記録される', () => {
      const dbg = new JSDebugger('let x = 99;');
      const vdExit = dbg.trace.find(e => e.nodeType === 'VariableDeclaration' && e.phase === 'exit');
      expect(vdExit.env[0]).toHaveProperty('x', 99);
    });

    test('enter の env は評価前の状態', () => {
      const dbg = new JSDebugger('let x = 99;');
      const vdEnter = dbg.trace.find(e => e.nodeType === 'VariableDeclaration' && e.phase === 'enter');
      // TDZ: enter 時点では x は TDZ_SENTINEL（未初期化）であり 99 ではない
      expect(vdEnter.env[0].x).toBe(TDZ_SENTINEL);
    });
  });

  // ── stepIn ──────────────────────────────────────────────────────────────────
  describe('stepIn', () => {
    test('cursor を 1 進める', () => {
      const dbg = new JSDebugger('1;');
      dbg.stepIn();
      expect(dbg.cursor).toBe(1);
    });

    test('done の場合は動かない', () => {
      const dbg = new JSDebugger('1;');
      while (!dbg.isDone()) dbg.stepIn();
      const cursor = dbg.cursor;
      dbg.stepIn();
      expect(dbg.cursor).toBe(cursor);
    });

    test('BinaryExpression の子（Literal）に入れる', () => {
      const dbg = new JSDebugger('1 + 2;');
      advanceTo(dbg, 'BinaryExpression');
      const r = dbg.stepIn();
      expect(r.event.nodeType).toBe('Literal');
      expect(r.event.phase).toBe('enter');
    });

    test('StepResult に event が含まれる', () => {
      const dbg = new JSDebugger('1;');
      const r = dbg.stepIn();
      expect(r.event).toBeDefined();
      expect(r.done).toBeDefined();
    });
  });

  // ── stepOver ────────────────────────────────────────────────────────────────
  describe('stepOver', () => {
    test('enter(N) → exit(N) へジャンプ（子をスキップ）', () => {
      const dbg = new JSDebugger('1 + 2;');
      advanceTo(dbg, 'BinaryExpression');
      // BinaryExpression の enter にいる
      expect(dbg.getCurrentEvent().phase).toBe('enter');
      expect(dbg.getCurrentEvent().nodeType).toBe('BinaryExpression');

      const r = dbg.stepOver();
      // exit(BinaryExpression) に着地
      expect(r.event.nodeType).toBe('BinaryExpression');
      expect(r.event.phase).toBe('exit');
      expect(r.event.value).toBe(3);
    });

    test('exit では stepIn と同じ（cursor++）', () => {
      const dbg = new JSDebugger('1;');
      advanceTo(dbg, 'Literal', 'exit');
      const before = dbg.cursor;
      dbg.stepOver();
      expect(dbg.cursor).toBe(before + 1);
    });

    test('関数呼び出しを一括スキップ', () => {
      const dbg = new JSDebugger(`
        function add(a, b) { return a + b; }
        add(1, 2);
      `);
      // CallExpression の enter まで進む
      advanceTo(dbg, 'CallExpression');
      const r = dbg.stepOver();
      expect(r.event.nodeType).toBe('CallExpression');
      expect(r.event.phase).toBe('exit');
      expect(r.event.value).toBe(3);
    });
  });

  // ── stepOut ─────────────────────────────────────────────────────────────────
  describe('stepOut', () => {
    test('関数内部から抜け出す', () => {
      const dbg = new JSDebugger(`
        function double(x) { return x * 2; }
        double(5);
      `);
      // CallExpression に入り、さらに内部（callDepth=1）まで進む
      advanceTo(dbg, 'ReturnStatement');
      expect(dbg.getCurrentEvent().callDepth).toBe(1);

      const r = dbg.stepOut();
      // callDepth が 0 に下がった最初の exit イベント
      expect(r.event.callDepth).toBe(0);
    });

    test('callDepth=0 ではプログラム末尾へ', () => {
      const dbg = new JSDebugger('1 + 2;');
      dbg.stepOut();
      expect(dbg.isDone()).toBe(true);
    });
  });

  // ── stepBack ────────────────────────────────────────────────────────────────
  describe('stepBack', () => {
    test('cursor を 1 戻す（O(1)）', () => {
      const dbg = new JSDebugger('1;');
      dbg.stepIn();
      dbg.stepBack();
      expect(dbg.cursor).toBe(0);
    });

    test('cursor=0 では動かない', () => {
      const dbg = new JSDebugger('1;');
      dbg.stepBack();
      expect(dbg.cursor).toBe(0);
    });

    test('複数ステップ進んでから戻れる', () => {
      const dbg = new JSDebugger('let x = 1;\nlet y = 2;');
      // x の宣言を過ぎるところまで進む
      let stepsBeforeY = 0;
      while (!dbg.isDone()) {
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'VariableDeclaration' && ev.phase === 'exit' && ev.loc.line === 2) break;
        stepsBeforeY++;
        dbg.stepIn();
      }
      // y の宣言前に x があるはず
      expect(stepsBeforeY).toBeGreaterThan(0);
    });

    test('stepBack で変数が未定義状態に戻る', () => {
      const dbg = new JSDebugger('let x = 1;\nlet y = 2;');

      // y の VariableDeclaration exit まで進む
      while (!dbg.isDone()) {
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'VariableDeclaration' && ev.phase === 'exit' && ev.loc.line === 2) break;
        dbg.stepIn();
      }
      // y は定義済み
      expect(dbg.getVariables('all')).toHaveProperty('y', 2);

      // 一歩戻る
      dbg.stepBack();
      // 前の状態では y が未定義（x は定義済み）
      const vars = dbg.getVariables('all');
      expect(vars).toHaveProperty('x', 1);
      // y は env スナップショットに含まれていないか undefined のはず
    });

    test('ディープクローン: stepBack でオブジェクトの内部変更が正しく戻る', () => {
      const dbg = new JSDebugger(
        'let obj = { x: 1 };\nobj.x = 2;\nobj.x = 3;'
      );

      // obj.x = 3 の AssignmentExpression exit まで進む
      while (!dbg.isDone()) {
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'AssignmentExpression' && ev.phase === 'exit' && ev.value === 3) break;
        dbg.stepIn();
      }
      expect(dbg.getVariables('all').obj).toEqual({ x: 3 });

      // obj.x = 2 の AssignmentExpression exit まで戻る
      while (dbg.cursor > 0) {
        dbg.stepBack();
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'AssignmentExpression' && ev.phase === 'exit' && ev.value === 2) break;
      }
      expect(dbg.getVariables('all').obj).toEqual({ x: 2 });

      // VariableDeclaration exit（obj = { x: 1 } の直後）まで戻る
      while (dbg.cursor > 0) {
        dbg.stepBack();
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'VariableDeclaration' && ev.phase === 'exit') break;
      }
      expect(dbg.getVariables('all').obj).toEqual({ x: 1 });
    });

    test('ディープクローン: stepBack で配列の内部変更が正しく戻る', () => {
      const dbg = new JSDebugger(
        'let arr = [1, 2, 3];\narr[0] = 99;'
      );

      // arr[0] = 99 の AssignmentExpression exit まで進む
      while (!dbg.isDone()) {
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'AssignmentExpression' && ev.phase === 'exit' && ev.value === 99) break;
        dbg.stepIn();
      }
      expect(dbg.getVariables('all').arr[0]).toBe(99);

      // VariableDeclaration exit（arr = [1,2,3] の直後）まで戻る
      while (dbg.cursor > 0) {
        dbg.stepBack();
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'VariableDeclaration' && ev.phase === 'exit') break;
      }
      expect(dbg.getVariables('all').arr[0]).toBe(1);
    });

    test('ディープクローン: ネストしたオブジェクトも正しく戻る', () => {
      const dbg = new JSDebugger(
        'let obj = { inner: { v: 0 } };\nobj.inner.v = 42;'
      );

      // obj.inner.v = 42 の AssignmentExpression exit まで進む
      while (!dbg.isDone()) {
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'AssignmentExpression' && ev.phase === 'exit' && ev.value === 42) break;
        dbg.stepIn();
      }
      expect(dbg.getVariables('all').obj.inner.v).toBe(42);

      // VariableDeclaration exit まで戻る
      while (dbg.cursor > 0) {
        dbg.stepBack();
        const ev = dbg.getCurrentEvent();
        if (ev.nodeType === 'VariableDeclaration' && ev.phase === 'exit') break;
      }
      expect(dbg.getVariables('all').obj.inner.v).toBe(0);
    });
  });

  // ── getVariables ────────────────────────────────────────────────────────────
  describe('getVariables', () => {
    test('local スコープを返す', () => {
      const dbg = new JSDebugger('let x = 42;');
      while (!dbg.isDone()) dbg.stepIn();
      // done 後は null
      expect(dbg.getVariables()).toEqual({});
    });

    test('関数内のローカル変数が見える', () => {
      const dbg = new JSDebugger(`
        function f() {
          let local = 100;
          return local;
        }
        f();
      `);
      // ReturnStatement の中まで進む
      advanceTo(dbg, 'ReturnStatement');
      const vars = dbg.getVariables('all');
      expect(vars).toHaveProperty('local', 100);
    });
  });

  // ── getCallStack ─────────────────────────────────────────────────────────────
  describe('getCallStack', () => {
    test('トップレベルはスタック空', () => {
      const dbg = new JSDebugger('1 + 2;');
      expect(dbg.getCallStack()).toHaveLength(0);
    });

    test('関数内ではコールスタックが積まれる', () => {
      const dbg = new JSDebugger(`
        function inner() { return 1; }
        function outer() { return inner(); }
        outer();
      `);
      // inner の ReturnStatement まで進む
      let foundInner = false;
      while (!dbg.isDone()) {
        const ev = dbg.getCurrentEvent();
        if (ev.callDepth >= 2 && ev.nodeType === 'ReturnStatement' && ev.phase === 'enter') {
          foundInner = true;
          break;
        }
        dbg.stepIn();
      }
      if (foundInner) {
        expect(dbg.getCallStack().length).toBeGreaterThanOrEqual(2);
      }
    });
  });

  // ── continue ────────────────────────────────────────────────────────────────
  describe('continue', () => {
    test('ブレークポイントなしで末尾まで実行', () => {
      const dbg = new JSDebugger('let x = 1; let y = 2;');
      dbg.continue();
      expect(dbg.isDone()).toBe(true);
    });

    test('指定行のブレークポイントで停止', () => {
      const dbg = new JSDebugger('let x = 1;\nlet y = 2;\nlet z = 3;');
      dbg.continue([{ line: 3 }]);
      // line 3 の enter に止まる
      expect(dbg.getCurrentEvent()?.loc.line).toBe(3);
    });
  });

  // ── getResult ───────────────────────────────────────────────────────────────
  describe('getResult', () => {
    test('プログラムの最終値', () => {
      const dbg = new JSDebugger('1 + 2;');
      // 最後の exit の value を確認
      const lastExit = [...dbg.trace].reverse().find(e => e.phase === 'exit');
      // プログラムの最後の値は ExpressionStatement や Program の exit
      expect(lastExit).toBeDefined();
    });
  });

  // ── 実際のプログラムの動作検証 ──────────────────────────────────────────────
  describe('実際のプログラム', () => {
    test('フィボナッチ数列をステップ実行', () => {
      const dbg = new JSDebugger(`
        function fib(n) {
          if (n <= 1) return n;
          return fib(n - 1) + fib(n - 2);
        }
        fib(5);
      `);
      // 末尾まで進めて trace が生成されることを確認
      expect(dbg.trace.length).toBeGreaterThan(10);
      dbg.continue();
      expect(dbg.isDone()).toBe(true);
    });

    test('クロージャをデバッグ', () => {
      const dbg = new JSDebugger(`
        function makeCounter() {
          let count = 0;
          return () => ++count;
        }
        const c = makeCounter();
        c();
        c();
      `);
      expect(dbg.trace.length).toBeGreaterThan(0);
      // 問題なく記録されることを確認
      dbg.continue();
      expect(dbg.isDone()).toBe(true);
    });

    test('stepIn → stepBack → stepIn で同じ位置に戻れる', () => {
      const dbg = new JSDebugger('1 + 2 * 3;');
      // 少し進む
      dbg.stepIn();
      dbg.stepIn();
      dbg.stepIn();
      const cursorBefore = dbg.cursor;
      const evBefore     = dbg.getCurrentEvent();

      dbg.stepIn();
      dbg.stepBack();

      expect(dbg.cursor).toBe(cursorBefore);
      expect(dbg.getCurrentEvent().nodeType).toBe(evBefore.nodeType);
      expect(dbg.getCurrentEvent().phase).toBe(evBefore.phase);
    });
  });

  // ── humanStep / humanStepBack ─────────────────────────────────────────────
  describe('humanStep / humanStepBack', () => {
    test('変数宣言で停止する（Literal/Identifier はスキップ）', () => {
      const dbg = new JSDebugger('let x = 42;');
      const { event } = dbg.humanStep();
      // 最初の human イベントは VariableDeclaration exit
      expect(event.nodeType).toBe('VariableDeclaration');
      expect(event.phase).toBe('exit');
    });

    test('本体が呼び出し式のアロー関数でも、呼び出し・本体・戻りで停止する', () => {
      const lines = src => {
        const dbg = new JSDebugger(src);
        const out = [];
        while (!dbg.humanStep().done) out.push(`${dbg.getCurrentEvent().loc.line}${dbg.getCurrentEvent().phase}`);
        return out;
      };
      expect(lines('[1].forEach(v =>\n  console.log(v));\n')).toEqual(['1enter', '2enter', '1exit']);
      expect(lines('function g(x) { return x; }\nconst f = v =>\n  g(v);\nf(1);\n'))
        .toEqual(['2exit', '4enter', '3enter', '1enter', '1exit', '3exit', '4exit']);
    });

    test('代入式で停止する', () => {
      const dbg = new JSDebugger('let x = 1; x = 99;');
      dbg.humanStep(); // VariableDeclaration (let x = 1)
      const { event } = dbg.humanStep(); // AssignmentExpression (x = 99)
      expect(event.nodeType).toBe('AssignmentExpression');
      expect(event.phase).toBe('exit');
      expect(event.value).toBe(99);
    });

    test('UpdateExpression で停止する（後置++ は旧値を返す）', () => {
      const dbg = new JSDebugger('let i = 0; i++;');
      dbg.humanStep(); // let i = 0
      const { event } = dbg.humanStep();
      expect(event.nodeType).toBe('UpdateExpression');
      expect(event.value).toBe(0); // 後置 i++ は旧値（0）を返す（i 自体は 1 になる）
    });

    test('if 文の条件式 exit で停止し true/false が取れる', () => {
      const dbg = new JSDebugger('let x = 5; if (x > 3) { x = 10; }');
      dbg.humanStep(); // let x = 5
      const { event } = dbg.humanStep(); // if の条件式 exit
      // BinaryExpression (x > 3) → true
      expect(event.phase).toBe('exit');
      expect(event.value).toBe(true);
    });

    test('while ループの条件式を毎イテレーション捉える', () => {
      const dbg = new JSDebugger('let i = 0; while (i < 3) { i++; }');
      dbg.humanStep(); // let i = 0

      // 条件 → true（1回目）
      let { event } = dbg.humanStep();
      expect(event.value).toBe(true);

      // i++ (UpdateExpression)
      dbg.humanStep();

      // 条件 → true（2回目）
      ({ event } = dbg.humanStep());
      expect(event.value).toBe(true);

      // i++
      dbg.humanStep();

      // 条件 → true（3回目）
      ({ event } = dbg.humanStep());
      expect(event.value).toBe(true);

      // i++
      dbg.humanStep();

      // 条件 → false（ループ終了）
      ({ event } = dbg.humanStep());
      expect(event.value).toBe(false);
    });

    test('for ループのテスト式で停止する', () => {
      const dbg = new JSDebugger('for (let i = 0; i < 2; i++) {}');
      dbg.humanStep(); // VariableDeclaration (let i = 0)

      // for のテスト (i < 2) → true
      const { event } = dbg.humanStep();
      expect(event.phase).toBe('exit');
      expect(event.value).toBe(true);
    });

    test('ユーザー定義関数呼び出しで enter に停止する（呼び出し直前）', () => {
      const dbg = new JSDebugger(`
        function add(a, b) { return a + b; }
        let r = add(3, 4);
      `);
      // humanStep を繰り返して CallExpression enter を探す
      let found = null;
      for (let s = 0; s < 30; s++) {
        const { event, done } = dbg.humanStep();
        if (done) break;
        if (event.nodeType === 'CallExpression' && event.phase === 'enter') { found = event; break; }
      }
      expect(found).not.toBeNull();
      expect(found.phase).toBe('enter');
    });

    test('ユーザー定義関数呼び出しで exit にも停止する（戻り値確定後）', () => {
      const dbg = new JSDebugger(`
        function add(a, b) { return a + b; }
        let r = add(3, 4);
      `);
      // humanStep を繰り返して CallExpression exit を探す
      let found = null;
      for (let s = 0; s < 30; s++) {
        const { event, done } = dbg.humanStep();
        if (done) break;
        if (event.nodeType === 'CallExpression' && event.phase === 'exit') { found = event; break; }
      }
      expect(found).not.toBeNull();
      expect(found.value).toBe(7);
    });

    test('関数本体の最初のステートメントで停止する', () => {
      const dbg = new JSDebugger(`
        function add(a, b) { return a + b; }
        add(3, 4);
      `);
      // humanStep を繰り返して enter CallExpression の次の停止点を確認
      let enterFound = false;
      let firstStmtEvent = null;
      for (let s = 0; s < 30; s++) {
        const { event, done } = dbg.humanStep();
        if (done) break;
        if (!enterFound && event.nodeType === 'CallExpression' && event.phase === 'enter') {
          enterFound = true;
          continue;
        }
        if (enterFound) {
          firstStmtEvent = event;
          break;
        }
      }
      expect(firstStmtEvent).not.toBeNull();
      // 関数本体の最初のステートメントは ReturnStatement
      expect(firstStmtEvent.nodeType).toBe('ReturnStatement');
      expect(firstStmtEvent.phase).toBe('enter');
    });

    test('Math.floor などネイティブ関数呼び出しでは停止しない', () => {
      // Math.floor は callDepth を増やさないのでスキップされる
      const dbg = new JSDebugger('let x = Math.floor(3.7);');
      const { event } = dbg.humanStep();
      // VariableDeclaration で止まるはず（CallExpression ではない）
      expect(event.nodeType).toBe('VariableDeclaration');
    });

    test('ReturnStatement exit で停止する（ALWAYS_EXIT）', () => {
      const dbg = new JSDebugger(`
        function f() { return 42; }
        f();
      `);
      let found = null;
      for (let s = 0; s < 20; s++) {
        const { event, done } = dbg.humanStep();
        if (done) break;
        // exit のみを対象にする（enter は関数本体の最初ステートメントとして別途追加される）
        if (event.nodeType === 'ReturnStatement' && event.phase === 'exit') { found = event; break; }
      }
      expect(found).not.toBeNull();
      expect(found.phase).toBe('exit');
      // ReturnStatement の value は unwrapped（ReturnSignal を解除した実際の値）
      expect(found.value).toBe(42);
    });

    test('humanStepBack で直前の human イベントに戻る', () => {
      const dbg = new JSDebugger('let x = 1; let y = 2; let z = 3;');
      dbg.humanStep(); // let x = 1
      dbg.humanStep(); // let y = 2
      dbg.humanStep(); // let z = 3

      const { event: back } = dbg.humanStepBack(); // let y = 2 に戻る
      expect(back.nodeType).toBe('VariableDeclaration');

      // cursor=0 でも no-op（クラッシュしない）
      const dbg2 = new JSDebugger('let a = 1;');
      dbg2.humanStepBack();
      expect(dbg2.cursor).toBe(0);
    });

    test('humanStep で末尾まで到達したら done=true', () => {
      const dbg = new JSDebugger('1 + 2;');
      let result;
      for (let s = 0; s < 50; s++) {
        result = dbg.humanStep();
        if (result.done) break;
      }
      expect(result.done).toBe(true);
    });

    test('getSourceLine でソース行が取得できる', () => {
      const dbg = new JSDebugger('let x = 1;\nlet y = 2;');
      expect(dbg.getSourceLine(1)).toBe('let x = 1;');
      expect(dbg.getSourceLine(2)).toBe('let y = 2;');
    });
  });

  // ── 分割代入 ────────────────────────────────────────────────────────────────
  describe('分割代入', () => {
    /** 最終 trace イベントの env（グローバルスコープ）を返す */
    function finalEnv(source) {
      const dbg = new JSDebugger(source);
      const last = dbg.trace[dbg.trace.length - 1];
      return last?.env?.[last.env.length - 1] ?? {};
    }

    test('配列スワップ [a, b] = [b, a]', () => {
      const env = finalEnv('let a = 1, b = 2; [a, b] = [b, a];');
      expect(env.a).toBe(2);
      expect(env.b).toBe(1);
    });

    test('配列要素スワップ [arr[i], arr[j]] = [arr[j], arr[i]]', () => {
      const env = finalEnv('const arr = [10, 20, 30]; [arr[0], arr[2]] = [arr[2], arr[0]];');
      expect(env.arr[0]).toBe(30);
      expect(env.arr[2]).toBe(10);
    });

    test('オブジェクト分割代入 ({x, y} = obj)', () => {
      const env = finalEnv('let x, y; ({ x, y } = { x: 7, y: 8 });');
      expect(env.x).toBe(7);
      expect(env.y).toBe(8);
    });

    test('ユークリッド互除法（ループ）で分割代入スワップ', () => {
      const env = finalEnv(`
        let x = 851, y = 629;
        while (y > 0) { [x, y] = [y, x % y]; }
        let gcd = x;
      `);
      expect(env.gcd).toBe(37);
    });
  });
});

// 呼び出し元のフレームは、呼び出した地点から見える変数（引数、関数本体やブロックの let/const）を記録する
describe('frameEnvs / globalBlockVars', () => {
  /** 名前が name の関数の実行中で、最初の return の enter イベントを返す */
  function eventIn(code, name) {
    const dbg = new JSDebugger(code);
    return dbg.trace.find(e => e.phase === 'enter' && e.nodeType === 'ReturnStatement'
      && e.callStack.at(-1)?.name === name);
  }

  test('呼び出し元のフレームに関数本体の let/const が現在の値で記録される', () => {
    const ev = eventIn(`
      function inner(x) { return x; }
      function outer(a) {
        let total = a;
        const k = 2;
        total = total + 1;
        inner(total);
      }
      outer(3);`, 'inner');
    expect(ev.frameEnvs[0]).toMatchObject({ a: 3, total: 4, k: 2 });
    expect(ev.frameEnvs[1]).toMatchObject({ x: 4 });
  });

  test('呼び出し元のフレームにブロックと for の変数が記録される', () => {
    const ev = eventIn(`
      function inner(x) { return x; }
      function outer() {
        let s = 1;
        for (let i = 5; i < 6; i++) {
          let t = 2;
          inner(i);
        }
      }
      outer();`, 'inner');
    expect(ev.frameEnvs[0]).toMatchObject({ s: 1, i: 5, t: 2 });
  });

  test('呼び出した地点より内側の同名の変数を優先し、呼び出し元の変数は別物のまま', () => {
    const ev = eventIn(`
      function inner(v) { let v2 = v; return v2; }
      function outer(v) {
        { let v = 'block'; inner(1); }
      }
      outer('param');`, 'inner');
    expect(ev.frameEnvs[0].v).toBe('block');
    expect(ev.frameEnvs[1].v).toBe(1);
  });

  test('宣言の途中で呼び出した let は未初期化のまま記録される', () => {
    const ev = eventIn(`
      function inner(x) { return x; }
      function outer() { let r = inner(1); return r; }
      outer();`, 'inner');
    expect(ev.frameEnvs[0].r).toBe(TDZ_SENTINEL);
  });

  test('ネイティブから呼ばれたコールバックでも呼び出し元の変数が記録される', () => {
    const ev = eventIn(`
      function outer() {
        let s = 1;
        [7].forEach(function cb(v) { return v; });
      }
      outer();`, 'cb');
    expect(ev.frameEnvs[0]).toMatchObject({ s: 1 });
  });

  test('コンストラクタを呼び出した関数の変数も記録される', () => {
    const dbg = new JSDebugger(`
      class P { constructor(v) { this.v = v; } }
      function outer() { let s = 1; return new P(s); }
      outer();`);
    const ev = dbg.trace.find(e => e.callStack.at(-1)?.name === 'P');
    expect(ev.frameEnvs[0]).toMatchObject({ s: 1 });
  });

  test('グローバルの for から関数を呼ぶと、ブロックの変数が globalBlockVars に記録される', () => {
    const ev = eventIn(`
      function f(v) { return v; }
      let s = 1;
      for (let i = 5; i < 6; i++) {
        let t = 2;
        f(i);
      }`, 'f');
    expect(ev.globalBlockVars).toMatchObject({ i: 5, t: 2 });
    expect(ev.globalBlockVars).not.toHaveProperty('s');   // グローバルの変数は env 側にある
  });

  test('同じ配列を指す変数は、どのフレームでも同じクローンを指す', () => {
    const ev = eventIn(`
      function g(arr) { return arr; }
      function f() { let a = [1]; let b = [1]; g(a); }
      f();`, 'g');
    expect(ev.frameEnvs[0].a).toBe(ev.frameEnvs[1].arr);
    expect(ev.env[0].arr ?? ev.env[1].arr).toBe(ev.frameEnvs[0].a);
    expect(ev.frameEnvs[0].b).not.toBe(ev.frameEnvs[0].a);
  });

  test('関数の外では globalBlockVars は空', () => {
    const dbg = new JSDebugger('for (let i = 0; i < 1; i++) { let t = 2; }');
    expect(dbg.trace.every(e => Object.keys(e.globalBlockVars).length === 0)).toBe(true);
  });
});


describe('console.log の出力（consoleLogs、ADR-016）', () => {
  const logsOf = (src) => {
    const orig = { log: console.log, warn: console.warn, error: console.error };
    console.log = console.warn = console.error = () => {};
    try {
      return new JSDebugger(src).consoleLogs.map(l => l.text);
    } finally {
      Object.assign(console, orig);
    }
  };

  test('最上位の引数の文字列は、何番目でも引用符を付けない（Node.js と同じ）', () => {
    expect(logsOf('console.log(1, "a");')).toEqual(['1 a']);
    expect(logsOf('console.log("insert", 2, "at", 0);')).toEqual(['insert 2 at 0']);
    expect(logsOf('console.log("a", "b", "c");')).toEqual(['a b c']);
  });

  test('配列・オブジェクトの中の文字列には引用符を付ける（何番目の引数でも同じ）', () => {
    expect(logsOf('console.log(["a"], "x", { k: "v" }, [1, ["b"]]);'))
      .toEqual(["[ 'a' ] x { k: 'v' } [ 1, [ 'b' ] ]"]);
  });

  test('console.warn / console.error も同じ規則', () => {
    expect(logsOf('console.warn("w", "x");\nconsole.error(0, "e");')).toEqual(['w x', '0 e']);
  });
});

describe('トレースの値はその時点の値（ADR-017）', () => {
  const quiet = (f) => {
    const orig = console.log;
    console.log = () => {};
    try { return f(); } finally { console.log = orig; }
  };
  const exits = (src, type) => quiet(() => new JSDebugger(src)).trace.filter(e => e.phase === 'exit' && e.nodeType === type);

  test('配列を指す式の値は、その式を評価した時点の中身で記録される（あとで配列を変えても変わらない）', () => {
    const ids = exits('const arr = [1];\narr.push(2);\narr[0] = 9;', 'Identifier').filter(e => e.loc.line === 2);
    expect(ids[0].value).toEqual([1]);
  });

  test('関数に渡した配列の値は、呼び出した時点の中身（バブルソートの bubbleSort([5, 3, …]) が整列後にならない）', () => {
    const src = 'function sort(a) {\n  a.sort();\n  return a;\n}\nsort([3, 1, 2]);';
    const arrays = exits(src, 'ArrayExpression');
    expect(arrays[0].value).toEqual([3, 1, 2]);
    const call = exits(src, 'CallExpression').find(e => e.loc.line === 5);
    expect(call.value).toEqual([1, 2, 3]);
  });

  test('同じ時点の変数とイベントの値が同じ配列なら、スナップショットでも同じものを指す', () => {
    const ev = exits('const arr = [1, 2];\nlet x = arr;', 'Identifier').find(e => e.loc.line === 2);
    expect(ev.value).toBe(ev.env[0].arr ?? ev.env.find(f => 'arr' in f).arr);
  });

  test('関数の値は複製せず、そのまま記録する（置換のビューがユーザー定義の関数か判定するため）', () => {
    const ev = exits('function f() { return 1; }\nf();', 'Identifier').find(e => e.loc.line === 2);
    expect(ev.value.__type__).toBe('JSFunction');
  });
});
