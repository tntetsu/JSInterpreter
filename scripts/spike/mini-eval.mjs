/**
 * mini-eval.mjs — Phase 0 の試作の評価器（ジェネレーター＋トランポリン。捨てる前提。ADR-102 の確かめ）
 *
 * 確かめること：
 *   1. 共通コアの drive・Trampoline と Recorder.enter/exit で、ESTree の AST（src/engine/parse.js）を評価できる
 *   2. 値はホストの JS の値をそのまま使う（配列・オブジェクト・関数）。利用者の関数はホストの関数としても呼べる
 *      （Array.prototype.map などの組み込みから呼ばれたら、入れ子の drive で動かす）
 *   3. ジェネレーターは 1 つごとに Trampoline を持ち、yield で PAUSE して止まる（ホストの for…of・スプレッドからも動く）
 *   4. 再帰が深くても JS のスタックがあふれない
 *
 * 扱うのは小さな部分集合（var・let・const・関数・アロー関数・if・while・for・for…of・return・break・continue・
 * 演算子・配列・オブジェクト・メンバー・呼び出し・テンプレート・function*・yield）。
 */
import { format } from 'node:util';
import { drive, Trampoline, PAUSE, CONTINUE, Recorder, Scope, ReturnSignal, BreakSignal, ContinueSignal } from '../../src/core/index.js';
import { parse } from '../../src/engine/parse.js';

const GUEST = new WeakMap(); // ホストの関数 → { node, closure }

class Env extends Scope {
  lookup(name) {
    for (let e = this; e; e = e.parent) if (e.bindings.has(name)) return e;
    return null;
  }
}

export function run(source, { record = true, maxDepth = record ? 1000 : 100000 } = {}) {
  const ast = parse(source);
  const out = [];
  const rec = record ? new Recorder(0) : null;
  const global = new Env(null, 'global');
  global.define('console', { log: (...a) => { out.push(format(...a)); } });
  for (const k of ['Math', 'Object', 'Array', 'JSON', 'String', 'Number', 'Error', 'TypeError']) global.define(k, globalThis[k]);
  global.define('undefined', undefined);
  let callDepth = 0, steps = 0;

  function* ev(node, env) {
    if (++steps > 3e6) throw new RangeError('[MaxSteps]');
    const tok = rec?.enter(node, env, 0, callDepth);
    const v = yield evInner(node, env);
    if (tok) rec.exit(tok, v);
    return v;
  }

  function hoist(body, env) {
    for (const s of body) {
      if (s.type === 'FunctionDeclaration') env.define(s.id.name, makeFunction(s, env));
      if (s.type === 'VariableDeclaration' && s.kind === 'var') for (const d of s.declarations) if (!env.bindings.has(d.id.name)) env.define(d.id.name, undefined);
    }
  }

  function* block(body, env) {
    hoist(body, env);
    for (const s of body) yield ev(s, env);
  }

  function makeFunction(node, closure, thisVal) {
    const f = function (...args) { return drive(call(f, this, args)); }; // ホストから呼ばれたとき
    Object.defineProperty(f, 'name', { value: node.id?.name ?? '' });
    GUEST.set(f, { node, closure, thisVal });
    return f;
  }

  function* call(f, thisArg, args) {
    const { node, closure, thisVal } = GUEST.get(f);
    if (node.generator) return makeGenerator(f, thisArg, args);
    return yield invoke(f, node, closure, node.type === 'ArrowFunctionExpression' ? thisVal : thisArg, args);
  }

  function* invoke(f, node, closure, thisArg, args) {
    if (callDepth >= maxDepth) throw new RangeError('Maximum call stack size exceeded');
    const env = new Env(closure, 'function');
    node.params.forEach((p, i) => env.define(p.name, args[i]));
    env.define('this', thisArg);
    rec?.pushFrame({ name: f.name || '(anonymous)', loc: node.loc, args }, env);
    callDepth++;
    try {
      if (node.expression) return yield ev(node.body, env);
      yield block(node.body.body, env);
      return undefined;
    } catch (e) {
      if (e instanceof ReturnSignal) return e.value;
      throw e;
    } finally { callDepth--; rec?.popFrame(); }
  }

  /** ジェネレーター 1 つ = Trampoline 1 つ。yield は合図 { yield: 値 } で止まる */
  function makeGenerator(f, thisArg, args) {
    const { node, closure } = GUEST.get(f);
    const t = new Trampoline(invoke(f, node, closure, thisArg, args));
    let done = false;
    const step = () => {
      if (done) return { value: undefined, done: true };
      const r = t.run(sig => (sig && 'yield' in sig ? PAUSE : CONTINUE));
      if (r.done) { done = true; return { value: r.value, done: true }; }
      return { value: r.op.yield, done: false };
    };
    return { next(v) { t.resume(v); return step(); }, [Symbol.iterator]() { return this; }, [Symbol.toStringTag]: 'Generator' };
  }

  function* assign(target, value, env) {
    if (target.type === 'Identifier') {
      const e = env.lookup(target.name);
      if (!e) throw new ReferenceError(`${target.name} is not defined`);
      e.bindings.set(target.name, value);
    } else {
      const obj = yield ev(target.object, env);
      const key = target.computed ? yield ev(target.property, env) : target.property.name;
      obj[key] = value;
    }
    return value;
  }

  function* evInner(n, env) {
    switch (n.type) {
      case 'Program': yield block(n.body, env); return undefined;
      case 'ExpressionStatement': return yield ev(n.expression, env);
      case 'VariableDeclaration':
        for (const d of n.declarations) {
          const v = d.init ? yield ev(d.init, env) : undefined;
          if (n.kind === 'var') env.lookup(d.id.name).bindings.set(d.id.name, v); else env.define(d.id.name, v);
        }
        return undefined;
      case 'FunctionDeclaration': return undefined;
      case 'BlockStatement': yield block(n.body, new Env(env)); return undefined;
      case 'IfStatement':
        if (yield ev(n.test, env)) yield ev(n.consequent, env); else if (n.alternate) yield ev(n.alternate, env);
        return undefined;
      case 'WhileStatement':
        while (yield ev(n.test, env)) {
          try { yield ev(n.body, env); } catch (e) { if (e instanceof BreakSignal) break; if (!(e instanceof ContinueSignal)) throw e; }
        }
        return undefined;
      case 'ForStatement': {
        let loopEnv = new Env(env);
        if (n.init) yield ev(n.init, loopEnv);
        for (;;) {
          if (n.test && !(yield ev(n.test, loopEnv))) break;
          try { yield ev(n.body, loopEnv); } catch (e) { if (e instanceof BreakSignal) break; if (!(e instanceof ContinueSignal)) throw e; }
          const next = new Env(env); // let の回ごとの束縛
          for (const [k, v] of loopEnv.bindings) next.define(k, v);
          loopEnv = next;
          if (n.update) yield ev(n.update, loopEnv);
        }
        return undefined;
      }
      case 'ForOfStatement': {
        const it = (yield ev(n.right, env))[Symbol.iterator]();
        for (let r = it.next(); !r.done; r = it.next()) {
          const e = new Env(env);
          e.define(n.left.declarations[0].id.name, r.value);
          try { yield ev(n.body, e); } catch (x) { if (x instanceof BreakSignal) break; if (!(x instanceof ContinueSignal)) throw x; }
        }
        return undefined;
      }
      case 'ReturnStatement': throw new ReturnSignal(n.argument ? yield ev(n.argument, env) : undefined);
      case 'BreakStatement': throw new BreakSignal();
      case 'ContinueStatement': throw new ContinueSignal();
      case 'Literal': return n.value;
      case 'TemplateLiteral': {
        let s = n.quasis[0].value.cooked;
        for (let i = 0; i < n.expressions.length; i++) s += String(yield ev(n.expressions[i], env)) + n.quasis[i + 1].value.cooked;
        return s;
      }
      case 'Identifier': {
        const e = env.lookup(n.name);
        if (!e) throw new ReferenceError(`${n.name} is not defined`);
        return e.bindings.get(n.name);
      }
      case 'ThisExpression': return env.lookup('this')?.bindings.get('this');
      case 'ArrayExpression': { const a = []; for (const e of n.elements) a.push(yield ev(e, env)); return a; }
      case 'ObjectExpression': {
        const o = {};
        for (const p of n.properties) o[p.computed ? yield ev(p.key, env) : (p.key.name ?? p.key.value)] = yield ev(p.value, env);
        return o;
      }
      case 'FunctionExpression': case 'ArrowFunctionExpression': return makeFunction(n, env, env.lookup('this')?.bindings.get('this'));
      case 'MemberExpression': {
        const obj = yield ev(n.object, env);
        const key = n.computed ? yield ev(n.property, env) : n.property.name;
        return obj[key]; // null・undefined なら、ホストが V8 と同じ文面の TypeError を投げる
      }
      case 'CallExpression': {
        let thisArg, fn;
        if (n.callee.type === 'MemberExpression') {
          thisArg = yield ev(n.callee.object, env);
          fn = thisArg[n.callee.computed ? yield ev(n.callee.property, env) : n.callee.property.name];
        } else fn = yield ev(n.callee, env);
        const args = [];
        for (const a of n.arguments) args.push(yield ev(a, env));
        if (typeof fn !== 'function') throw new TypeError(`${sourceOf(n.callee)} is not a function`);
        if (GUEST.has(fn)) return yield call(fn, thisArg, args);
        return fn.apply(thisArg, args);
      }
      case 'YieldExpression': return yield { yield: n.argument ? yield ev(n.argument, env) : undefined };
      case 'UnaryExpression': {
        const v = yield ev(n.argument, env);
        switch (n.operator) { case '-': return -v; case '+': return +v; case '!': return !v; case '~': return ~v; case 'typeof': return typeof v; case 'void': return undefined; }
        throw new Error(n.operator);
      }
      case 'UpdateExpression': {
        const old = Number(yield ev(n.argument, env));
        yield assign(n.argument, n.operator === '++' ? old + 1 : old - 1, env);
        return n.prefix ? (n.operator === '++' ? old + 1 : old - 1) : old;
      }
      case 'AssignmentExpression': {
        let v = yield ev(n.right, env);
        if (n.operator !== '=') v = binop(n.operator.slice(0, -1), yield ev(n.left, env), v);
        return yield assign(n.left, v, env);
      }
      case 'LogicalExpression': {
        const l = yield ev(n.left, env);
        if (n.operator === '&&' ? !l : n.operator === '||' ? l : l != null) return l;
        return yield ev(n.right, env);
      }
      case 'BinaryExpression': return binop(n.operator, yield ev(n.left, env), yield ev(n.right, env));
      case 'ConditionalExpression': return (yield ev(n.test, env)) ? yield ev(n.consequent, env) : yield ev(n.alternate, env);
      default: throw new Error(`mini-eval: ${n.type} は扱わない`);
    }
  }

  const sourceOf = n => source.slice(n.range[0], n.range[1]);
  let error = null;
  try { drive(ev(ast, global)); } catch (e) { error = e; }
  return { out, error, events: rec?.trace.length ?? 0 };
}

function binop(op, a, b) {
  switch (op) {
    case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b; case '**': return a ** b;
    case '<': return a < b; case '>': return a > b; case '<=': return a <= b; case '>=': return a >= b;
    case '==': return a == b; case '!=': return a != b; case '===': return a === b; case '!==': return a !== b; // eslint-disable-line eqeqeq
    case '&': return a & b; case '|': return a | b; case '^': return a ^ b; case '<<': return a << b; case '>>': return a >> b; case '>>>': return a >>> b;
    case 'in': return a in b; case 'instanceof': return a instanceof b;
  }
  throw new Error(op);
}
