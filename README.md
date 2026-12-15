# JSInterpreter

[![CI](https://github.com/tntetsu/JSInterpreter/actions/workflows/ci.yml/badge.svg)](https://github.com/tntetsu/JSInterpreter/actions/workflows/ci.yml)

> 🌐 [日本語版](README.ja.md) | 🚀 [Live Demo](https://tntetsu.github.io/JSInterpreter/)

A JavaScript interpreter written in JavaScript. Supports ES6+ syntax including async/await and provides an **expression-level step execution API** — step-in, step-over, step-out, and step-back.

## Features

- **Expression-level stepping** — every AST node evaluation is a separate step, not just statements
- **Step-back (reverse execution)** — all evaluation events are recorded as a snapshot array, allowing O(1) reverse steps; deep-cloned environments accurately restore object and array mutations
- **async/await support** — synchronous simulation lets you step through async code that doesn't involve real I/O
- **Human-friendly step** — `h`/`H` commands skip intermediate sub-expressions and surface only meaningful change points (assignments, conditions, loop iterations, function calls)
- **Programmatic API** — embed `JSDebugger` into IDE integrations or external tools
- **Interactive CLI debugger** — step through code directly in the terminal
- **CodeTrace** — browser-based execution visualizer for learners: step through code and watch variables and condition expressions change in real time
- **ES6+ syntax** — arrow functions, classes, destructuring, template literals, and more

## Installation

```bash
git clone https://github.com/tntetsu/JSInterpreter.git
cd JSInterpreter
npm install
```

## Usage

### REPL (Interactive evaluation)

```bash
node src/index.js
```

```
JS Interpreter REPL  (exit: .exit or Ctrl+D)
> 1 + 2 * 3
7
> const greet = name => `Hello, ${name}!`
> greet("world")
"Hello, world!"
```

### File execution

```bash
node src/index.js examples/fibonacci.js
```

### Interactive debugger

```bash
node src/index.js --debug examples/fibonacci.js
```

```
────────────────────────────────────────────────────────────
JS Debugger started  commands: n=stepIn  v=stepOver  o=stepOut  b=stepBack
                               p=variables  stack=callstack  c=continue  q=quit
────────────────────────────────────────────────────────────
[▶ enter] Program                   line 1:0  (depth=0, callDepth=0)
(debug) > n
[▶ enter] FunctionDeclaration       line 1:0  (depth=1, callDepth=0)
(debug) > c 5
[▶ enter] BinaryExpression          line 5:10  (depth=4, callDepth=1)
(debug) > p
  n = 5
(debug) > v
[◀ exit ] BinaryExpression          line 5:10 → true  (depth=4, callDepth=1)
```

#### Debugger commands

| Command | Action |
|---------|--------|
| `n` or Enter | Step-in (advance to next event) |
| `v` | Step-over (skip current node's children) |
| `o` | Step-out (exit current function) |
| `b` | Step-back (go back one event) |
| `h` | **Human-friendly step** (skip to next meaningful change point) |
| `H` | **Human-friendly step-back** |
| `p` | Print all variables |
| `p <name>` | Print named variable |
| `stack` | Print call stack |
| `c` | Continue to end (or next breakpoint) |
| `q` | Quit |

The `h` command shows a compact one-line summary instead of the raw AST event:

```
[条件  ] line   6  if (arr[j] > arr[j + 1]) {   →  true
[代入  ] line   8  arr[j] = arr[j + 1];           →  1
[更新  ] line   5  for (let j = 0; ...)           →  0
```

### CodeTrace — Execution Visualizer

```bash
# Build the browser bundle (once, or after changing interpreter source)
npm run build:web

# Start dev server — rebuilds automatically on source change
npm run dev:web
# → Open http://localhost:8000
```

The web UI is a two-panel layout:

| Panel | Content |
|-------|---------|
| **Source** (left) | Code editor in edit mode; line-highlighted view in debug mode; the active sub-expression is highlighted in yellow |
| **Controls** (right, top) | Step In / Step Over / Step Out / Step Back / Human Step / Human Back / Continue |
| **Current Step** (right) | phase, nodeType, line:col, depth, callDepth, evaluated value |
| **Variables** (right) | All user-defined variables merged (inner scope wins, built-in globals excluded); toggle "スコープ別" for frame-by-frame view |
| **Call Stack** (right) | Call frames with function name, call site, and argument values (e.g. `fib(5)`) |
| **Console** (right) | `console.log/warn/error` output up to the current step (rolls back with step-back) |

#### Inline Trace Table

Press **`📊 Trace`** (or key `t`) after clicking Run to open an inline trace table aligned with the source code:

- Each **source line** grows extra columns to the right — one column per variable, plus one column per condition expression (`if`/`while`/`for` tests).
- The **last recorded value** for each variable at each line is shown; cells update live as you step.
- **Changed cells flash** yellow (variables) or purple (conditions) on the step that caused the change.
- The table scrolls horizontally; the line-number column stays fixed.

```
 #  │ source                    │ arr         │ n │ i │ j │ i<n-1 │ arr[j]>arr[j+1]
────┼───────────────────────────┼─────────────┼───┼───┼───┼───────┼─────────────────
  3 │   const n = arr.length;   │ [5,3,8,1,2] │ 5 │   │   │       │
▶ 4 │   for (let i = 0; …       │ [5,3,8,1,2] │ 5 │ 0 │   │ true  │
  5 │     for (let j = 0; …     │ [5,3,8,1,2] │ 5 │ 0 │ 0 │       │ true
  6 │     if (arr[j] > …        │ [3,5,8,1,2] │ 5 │ 0 │ 0 │       │ false
```

Keyboard shortcuts (same as CLI, active while in debug mode):

| Key | Action |
|-----|--------|
| `n` / Enter | Step-in |
| `v` | Step-over |
| `o` | Step-out |
| `b` | Step-back |
| `h` | Human step |
| `H` | Human step-back |
| `c` | Continue |
| `r` | Reset |
| `t` | Toggle trace table |

Five built-in example programs are available from a dropdown (fibonacci, factorial, bubble sort, closure, class).

## Programmatic API

```javascript
import { JSDebugger } from './src/interpreter/debugger.js';

const dbg = new JSDebugger(`
  function fib(n) {
    if (n <= 1) return n;
    return fib(n - 1) + fib(n - 2);
  }
  fib(5);
`);

// Step-in
const { event, done } = dbg.stepIn();
console.log(event.nodeType, event.phase, event.loc);

// Step-over (skip children of current node)
dbg.stepOver();

// Step-out (exit current function)
dbg.stepOut();

// Step-back (O(1), always)
dbg.stepBack();

// Run to breakpoint
dbg.continue([{ line: 3 }]);

// Inspect variables
const vars = dbg.getVariables('all');

// Inspect call stack
const stack = dbg.getCallStack();
```

### Shared core (for evaluators of other languages)

`js-interpreter/core` exports the language-independent parts: `Recorder`, `TraceDebugger`, `Scope`, `deepClone`/`createCloner`, the control-flow signals, `ExecutionError`, and `joinConsoleLines`. An evaluator for another language records its own AST with `Recorder.record()` and subclasses `TraceDebugger`, giving its node types to humanStep via `static nodeCategories`. `JSDebugger` itself is such a subclass. See [docs/detailed-design.md §12](docs/detailed-design.md) and [ADR-015](docs/adr/ADR-015-shared-core.md).

```javascript
import { Recorder, Scope, TraceDebugger, EMPTY_CATEGORIES } from 'js-interpreter/core';

class MyDebugger extends TraceDebugger {
  static nodeCategories = { ...EMPTY_CATEGORIES, stopOnExit: ['Assign'] };
  constructor(source) {
    const recorder = new Recorder(100_000);
    myEvaluate(myParse(source), new Scope(null, 'global'), recorder);  // calls recorder.record(node, env, depth, callDepth, fn)
    super({ source, trace: recorder.trace, consoleLogs: recorder.consoleLogs });
  }
}
```

### TraceEvent structure

Each step carries:

```javascript
{
  phase:     'enter' | 'exit',  // evaluation start or completion
  nodeType:  'BinaryExpression',
  loc:       { line: 3, column: 5 },
  depth:     2,                 // AST nesting depth
  callDepth: 1,                 // function call depth
  callStack: [{ name: 'fib', loc: { line: 6, column: 0 } }],
  env:       [{ n: 5 }, { fib: [Function] }],  // deep-cloned scope chain snapshot
  value:     6,                 // evaluation result (exit events only)
}
```

### Step-by-step example

`let x = 1 + 2 * 3;` decomposes into 12 steps:

| cursor | phase | nodeType | value |
|--------|-------|----------|-------|
| 0 | enter | VariableDeclaration | — |
| 1 | enter | BinaryExpression(+) | — |
| 2 | enter | Literal | — |
| 3 | exit | Literal | `1` |
| 4 | enter | BinaryExpression(*) | — |
| 5 | enter | Literal | — |
| 6 | exit | Literal | `2` |
| 7 | enter | Literal | — |
| 8 | exit | Literal | `3` |
| 9 | exit | BinaryExpression(*) | `6` |
| 10 | exit | BinaryExpression(+) | `7` |
| 11 | exit | VariableDeclaration | — |

## Supported Syntax

| Category | Syntax |
|----------|--------|
| Variables | `var` (function-scoped, hoisted), `let` (block-scoped, TDZ, no redecl), `const` (block-scoped, TDZ, immutable), `for (let …)` per-iteration binding, destructuring (object/array), default values |
| Functions | Declarations, expressions, arrow functions, **async functions**, rest params, default params, closures, recursion |
| Async | `async function`, `async () =>`, `await`, `Promise.resolve/reject/all/allSettled/race/any`, `new Promise(executor)` |
| Control flow | `if/else`, `while`, `do...while`, `for`, `for...of`, `for...in`, `break/continue`, `return` |
| Exceptions | `throw`, `try/catch/finally` |
| Classes | `class`, `constructor`, inheritance (`extends/super`), `static`, getters/setters |
| Operators | Arithmetic, comparison, logical, bitwise, assignment, ternary, `typeof`, `instanceof`, `in`, `??`, `?.` |
| Literals | Numbers (hex/octal/binary/separator), template literals (nested interpolation), `null`/`true`/`false` |
| Other | Spread/rest (`...`), shorthand properties, computed property names |

## Architecture

```
source
  │
  ▼
Lexer          source text → Token[]
  │            (src/lexer/lexer.js)
  ▼
Parser         Token[] → AST (nodes include loc)
  │            (src/parser/parser.js)
  ▼
evaluate()     AST → runtime values + records all events in Recorder
  │            (src/interpreter/interpreter.js)
  ▼
JSDebugger     step control via index manipulation on trace[]
               (src/interpreter/debugger.js)

src/errors.js  shared error classes (LexError, ParseError, RuntimeError)
               imported by all pipeline stages — breaks circular dependencies

src/core/      language-independent shared core (Recorder, TraceDebugger, Scope, deepClone, signals)
               the JS Recorder / Environment / JSDebugger are subclasses; also used by other languages
```

The codebase uses **ES Modules** (`"type": "module"` in package.json). All files use `import`/`export` syntax.

Execution is split into two phases:

1. **Recording phase** — the constructor runs the entire program and stores every evaluation event in a `trace` array
2. **Navigation phase** — `stepIn/stepOver/stepOut/stepBack` reduce to pure index operations on `trace[cursor]` (no re-execution)

## Development

```bash
# Run all tests
npm test

# Run a single test file
npx jest src/interpreter/debugger.test.js

# Watch mode
npm run test:watch
```

328 tests across 6 files.

## Standalone interpreter (library and CLI)

The new engine (`src/engine/`) packaged, separately from the UI, as one ES module `js-interpreter.js` (runs in browsers and in Node.js) and a CLI `js-interpreter-cli.mjs` ([ADR-107](docs/adr/ADR-107-feature-parity.md), B8; the same shape as the other five languages). `run(source)` never throws and returns `{ status, source, trace, output, consoleLogs, error }`; the other exports are `createDebugger`, `toJSON`, `repr`, `typeName`, `traceToJSON`, `VERSION` and `BUILD`. It is separate from the current JS version on master and has its own versions. Download it from [GitHub Releases](https://github.com/tntetsu/JSInterpreter/releases) (starting at 0.1.0; it is not on npm: the `js-interpreter` package there is by another author).

```bash
node scripts/build-lib.mjs                    # builds js-interpreter.js and js-interpreter-cli.mjs in dist/
node dist/js-interpreter-cli.mjs main.js      # prints the output (reads main.stdin as standard input if it exists)
```

Usage, API, the trace and JSON value formats, and Known Limitations: [docs/library.en.md](docs/library.en.md) (Japanese: [docs/library.md](docs/library.md)). Example: [lib/example.html](lib/example.html).

## Known Limitations

### Debugger-specific

| Constraint | Detail |
|-----------|--------|
| Infinite loops | The recording phase does not terminate. Use `options.maxSteps` (default: 100,000) to cap execution. |
| Step-back accuracy | Plain objects and arrays are deep-cloned, so mutations are accurately restored. However, native objects (`Map`, `Set`, `Error` instances, etc.) are stored by reference, so their mutation history may be inaccurate. |

### Unsupported syntax

These are the limits of the new engine (`src/engine/`, branch `feature/js-lezer`). When it reaches syntax or a built-in it does not handle yet, it stops with `UnsupportedError` (`… is not supported yet`; the Japanese message is `… はまだ対応していません`). The program's own `try … catch` does not catch it. Everything below is checked against the engine by `tests/docs.test.js`.

| Syntax | Example | Message |
|--------|---------|---------|
| `with` statement | `with ({ a: 1 }) { a; }` | `with statement is not supported yet` |
| `import` declarations, `import()`, `import.meta` | `import x from './x.js';` | `import is not supported yet` |
| `export` declarations | `export const a = 1;` | `export is not supported yet` |

### Supported now (listed as unsupported in the master README)

Each example runs on the new engine and on real Node with the same output (`tests/docs.test.js`).

| Feature | Example | Output |
|---------|---------|--------|
| Regex literals | `console.log('a12b'.match(/\d+/)[0]);` | `12` |
| `switch` statement | `switch (2) { case 1: console.log('one'); break; case 2: console.log('two'); break; }` | `two` |
| Labeled statements | `let n = 0; outer: for (const i of [1, 2, 3]) { for (const j of [1, 2]) { if (j === 2) continue outer; n += i; } } console.log(n);` | `6` |
| `function*` / `yield` | `function* g() { yield 1; yield 2; } console.log([...g()]);` | `[ 1, 2 ]` |
| Tagged template literals | `` console.log(String.raw`a\n${1}`); `` | `a\n1` |
| `for await...of` | `(async () => { for await (const x of [Promise.resolve(1)]) console.log(x); })();` | `1` |
| `.then` / `.catch` / `.finally` | `Promise.reject(new Error('e')).catch(e => e.message).then(console.log).finally(() => console.log('end'));` | `e`<br>`end` |
| Timers | `setTimeout(() => console.log('later'), 100); console.log('now');` | `now`<br>`later` |
| Callbacks to built-in methods | `console.log([1, 2, 3].map(x => x * 2));` | `[ 2, 4, 6 ]` |
| `arguments` | `function f() { return arguments.length; } console.log(f(1, 2));` | `2` |
| `Reflect` | `console.log(Reflect.has({ a: 1 }, 'a'));` | `true` |
| Strict and sloppy mode | `function f() { 'use strict'; return this; } function g() { return typeof this; } console.log(f(), g());` | `undefined object` |
| `structuredClone` (`DataCloneError` for values that cannot be cloned) | `const a = { m: new Map([[1, 2]]) }; const b = structuredClone(a); console.log(b, b.m !== a.m);` | `{ m: Map(1) { 1 => 2 } } true` |
| `Intl` (default locale and time zone are the host's) | `console.log(new Intl.NumberFormat('en-US').format(1234.5), ['b', 'a'].sort(new Intl.Collator('en').compare));` | `1,234.5 [ 'a', 'b' ]` |
| Typed arrays (`Uint8Array` and the others), `ArrayBuffer`, `DataView`, `TextEncoder`/`TextDecoder` | `const u = new TextEncoder().encode('hi'); console.log(u, new DataView(u.buffer).getUint8(1), new Int16Array(3).map((x, i) => i * 2));` | `Uint8Array(2) [ 104, 105 ] 105 Int16Array(3) [ 0, 2, 4 ]` |
| `URL`, `URLSearchParams`, `atob`/`btoa`, `crypto` (`randomUUID`, `getRandomValues`), `performance.now` (virtual clock), `AbortController`, `Iterator` (helpers, `Iterator.from`), `setImmediate` (same order as Node relative to timers) | `const u = new URL('https://a.com/p?x=1'); console.log(u.searchParams.get('x'), btoa('hi'), [1, 2, 3].values().map((n) => n * 2).toArray());` | `1 aGk= [ 2, 4, 6 ]` |

### Runtime limitations

| Limitation | Names | Detail |
|-----------|-------|--------|
| Built-ins not provided yet | `eval`, `Function`, `fetch`, `module`, `exports`, `WeakRef`, `FinalizationRegistry`, `SharedArrayBuffer`, `Atomics`, `Buffer` | Reading one (also `typeof` and `globalThis.X`) stops with `UnsupportedError` instead of `ReferenceError` ([ADR-107](docs/adr/ADR-107-feature-parity.md) A2). Declaring your own variable with the same name works as in Node. `require` returns only `fs` and `readline` (also with `node:`); other modules stop with `UnsupportedError` |
| `process` | `process.exit`, `process.exitCode`, `process.argv`, `process.argv0`, `process.execArgv`, `process.execPath`, `process.env`, `process.nextTick`, `process.platform`, `process.arch`, `process.version`, `process.versions`, `process.release`, `process.pid`, `process.ppid`, `process.title`, `process.cwd`, `process.chdir`, `process.hrtime`, `process.uptime`, `process.memoryUsage`, `process.cpuUsage`, `process.resourceUsage`, `process.kill`, `process.abort`, `process.umask`, `process.on`, `process.once`, `process.off`, `process.emit`, `process.emitWarning`, `process.stderr`, `process.config`, `process.features` | Only `process.stdout.write` and `process.stdin` (to pass to `readline`) are provided. The others stop with `UnsupportedError` |
| `console` | `console.trace` | `log`, `info`, `warn`, `error`, `debug`, `table`, `group`, `count`, `assert`, `dir`, `time`, `timeEnd`, `timeLog` work as in Node (`time` uses the virtual clock) |
| Browser DOM | `document`, `window` | Node does not have them either. Reading one stops with `UnsupportedError`; `typeof document` is `'undefined'` as in Node |
| Asynchronous I/O | — | Timers and promises run in the same order as Node on a virtual clock: `setTimeout` does not really wait ([ADR-105](docs/adr/ADR-105-async-await-and-jobs.md)). There is no real I/O (network, files). Standard input is read only by `require('fs').readFileSync('/dev/stdin', 'utf8')` or `readFileSync(0, 'utf8')` (the text passed as `new JSDebugger(src, { stdin })`), or line by line with `require('readline').createInterface({ input: process.stdin })` (`on('line')`, `on('close')`, `for await`, `question`, `close`; lines arrive in the same order as Node when the input is piped). Other forms, other `fs` functions and the rest of `readline` / `process.stdin` (only `resume` and `setEncoding`) stop with `UnsupportedError` |
| Infinite loops | — | Execution stops after 100,000 steps with `RangeError` ([differences.md](docs/differences.md) D-006) |
| Recursion depth | — | 3,000 nested calls (1,000 when recording with `JSDebugger` or in the UI), then `RangeError: Maximum call stack size exceeded` (D-005) |
| Printing an error | — | `console.log(error)` prints `[TypeError: …]` without the stack trace (D-014) |

## Documentation

- [Functional Specification](docs/functional-specification.md)
- [Detailed Design](docs/detailed-design.md)

## License

MIT  
Copyright (c) 2026 tanaka. Portions generated with AI assistance.
