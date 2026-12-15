# js-interpreter: the JavaScript interpreter on its own (library and CLI)

> [日本語](library.md)

The new JS engine (`src/engine/`, branch `feature/js-lezer`) packaged as a standalone JavaScript interpreter, separate from the visualizer UI ([ADR-107](adr/ADR-107-feature-parity.md), B8; the same shape as the other five languages, see PyVisualizer `docs/multilang-plan.md` section 8). It runs JavaScript **in the browser alone** and returns the execution history (the trace) **at the granularity of expression evaluation**, for your own visualizations, automatic grading, or learning-log analysis.

- **Promises, async/await, timers and generators run in the same order as Node.js.** Timers use a virtual clock (nothing really waits), so the same program always gives the same trace. Each event tells which async function or generator it belongs to (`flow`), and what each of them is waiting for (`flows`)
- It is the same engine as the JSVisualizer UI (checked against real Node.js for output and for the sequence of variable changes; the differences are listed in [differences.md](differences.md)). English error messages are the same as Node.js
- It is a different engine from the current JS version on this repository's master, with its own version numbers. **It is not on npm** (the `js-interpreter` package on npm is an unrelated package by another author)
- **In 0.x versions the trace format may change.** To reproduce research results, use a file of a fixed version

**Getting it**: download the library `js-interpreter-X.Y.Z.js` and the CLI `js-interpreter-cli-X.Y.Z.mjs` from [GitHub Releases](https://github.com/tntetsu/JSInterpreter/releases) (tag `js-interpreter-vX.Y.Z`) and put them next to your page or program. The examples below use the names without a version (`js-interpreter.js`, `js-interpreter-cli.mjs`). Unlike the other languages, there is no URL on a public site (`lib/`) to import from yet; it will be added when the branch is merged.

## Usage

### Browser

A single ES module with no dependencies (the shared core and `@lezer/javascript` are bundled in).

```html
<script type="module">
  import { run, createDebugger, toJSON } from './js-interpreter.js';

  const result = run('const x = 1 + 2 * 3;\nconsole.log(x);\n');
  console.log(result.status);        // 'ok'
  console.log(result.output);        // ['7']
  console.log(result.trace.length);  // number of events (expression evaluation steps)
</script>
```

A minimal example is [lib/example.html](../lib/example.html) (runs a program and lists the trace at the stops of `humanStep()`; a single HTML file; open it with the bundle in the same directory).

### Node

Import the bundle `js-interpreter.js` (Node 22 or later).

```js
import { run } from './js-interpreter.js';
const { status, output, error } = run(source, { stdin: '3 4\n' });
```

### CLI

`js-interpreter-cli.mjs` (one file with the library bundled in).

```bash
node js-interpreter-cli.mjs main.js                    # print the output
node js-interpreter-cli.mjs main.js input.txt          # read input.txt as standard input (same as --stdin input.txt)
node js-interpreter-cli.mjs main.js --trace out.json   # write the trace as JSON (the traceToJSON format)
```

| Option | Meaning |
|---|---|
| `--stdin FILE` | Input file read by `require('fs').readFileSync('/dev/stdin', 'utf8')` and `readline` (same as the second argument) |
| `--lang en\|ja` | Language of error messages (default `en`) |
| `--max-steps N` | Maximum number of recorded events (default 2,000,000) |
| `--trace FILE` | Write `{ version, status, output, error, trace }` as JSON |
| `--no-env` | With `--trace`, leave out the variables (`env`) of each event |
| `--no-flows` | With `--trace`, leave out the flow snapshots (`flows`) of each event |
| `--version` | Print the version |

Without an input file, `main.stdin` (same name as the program) is read if it exists. `console.log`, `console.info`, `console.debug` and `process.stdout.write` go to standard output; `console.error`, `console.warn`, errors and the number of events (`[trace N]`) go to standard error (as in Node.js). English errors have the same header as `node` (file:line, the line, a `^` mark, an empty line, `TypeError: …`; no stack; the `^` is at the event where the error happened). The exit code is 0 on success, 1 for syntax errors, uncaught exceptions and the step limit (as `node`), and 2 for usage errors. Inside this repository, `node scripts/run.mjs` is the same.

## API

Only these exports are promised. The engine internals (`JSDebugger`, the internal value representation, the AST) are not.

| Export | Description |
|---|---|
| `run(source, options?)` | Runs the program and returns the result. **Does not throw for errors in the program (syntax errors, uncaught exceptions)** |
| `createDebugger(result)` | Makes a step-execution tool from the result of `run` (also for a trace that stopped with an error) |
| `toJSON(value)` | Converts a trace value to a fixed JSON-ready form (see "JSON form of values") |
| `repr(value)` | The value as `console.log` writes it (`[ 1, 2, 3 ]`, `{ a: 1 }`, `Map(1) { 1 => 2 }`; strings are quoted only inside containers). Never calls user code (getters, `toString`) |
| `typeName(value)` | The type name: `typeof` for primitives (`'number'`, `'string'`, `'undefined'`, `'null'`), the class name for objects (`'Array'`, `'Map'`, a user class name) |
| `traceToJSON(trace, options?)` | Converts the whole trace to a JSON-ready form (for saving learning logs) |
| `VERSION` | The version (`'0.1.0'`) |
| `BUILD` | Build information `{ version, core, coreCommit, commit, source }` (shared-core tag and commit, commit of this repository; when used from source, `source: true` and the rest `null`) |

### run(source, options?)

`source` is the content of one file, read as a script like a browser `<script>` (`import` and `export` are not handled; [ADR-103](adr/ADR-103-comparison-with-real-node.md)). `require` only provides `fs` and `readline` (also with `node:`) to read standard input.

| Option | Default | Meaning |
|---|---|---|
| `maxSteps` | 100,000 | Maximum number of recorded events. Beyond it, the run stops with `status: 'step-limit'` (against infinite loops) |
| `stdin` | `''` | The string read by `require('fs').readFileSync('/dev/stdin', 'utf8')` (also `readFileSync(0, 'utf8')`) and `readline`. The input is not echoed to the output (as when piping into real Node.js) |
| `lang` | `'en'` | Language of error messages: `'en'` is the same text as Node.js, `'ja'` is a Japanese explanation for beginners |

The result is `{ status, source, trace, output, consoleLogs, error }`:

| Field | Description |
|---|---|
| `status` | `'ok'`, `'syntax-error'` (syntax errors, syntax not supported yet), `'runtime-error'` (uncaught exceptions, unhandled rejections, "not supported yet" found while running), `'step-limit'`, `'internal-error'` (a bug in the engine; please report it) |
| `trace` | Array of events (see "Trace format"). On errors, the events up to the stop. Empty for `syntax-error` |
| `output` | Output lines (`console.log` and friends, including `console.error`, and `process.stdout.write`, split at newlines) |
| `consoleLogs` | Output fragments `{ atIndex, level, text, eol? }`. `atIndex` is the event that wrote it; `level` is `'log'`, `'info'`, `'warn'`, `'error'`, `'debug'` and so on. Fragments with `eol` come from `process.stdout.write` (`true` if they end with a newline) |
| `error` | `null`, or `{ type, message, line, column }` (table below). Only when a non-Error value was thrown, it also has `value` (the `toJSON` of the thrown value). `message` is the text without the name (wording may change between versions) |

| What happened | `status` | `error.type` | `error.message` (`'en'`) |
|---|---|---|---|
| Syntax error | `syntax-error` | `'SyntaxError'` | Node.js text (`Unexpected token ';'`) |
| Syntax not supported yet | `syntax-error` | `'UnsupportedError'` | `with statement is not supported yet` |
| Uncaught exception (an Error) | `runtime-error` | The exception's name (`'TypeError'`, `'RangeError'`, a user class name) | Its `message` (`Cannot read properties of null (reading 'x')`) |
| A non-Error value was thrown (`throw 1`, `throw { a: 1 }`) | `runtime-error` | `'Throw'` | `String(value)` (`'1'`, `'[object Object]'`); `line` and `column` are `null` |
| "Not supported yet" found while running | `runtime-error` | `'UnsupportedError'` | `require('http') is not supported yet` and so on |
| Calls nested too deeply | `runtime-error` | `'RangeError'` | `Maximum call stack size exceeded` |
| Step limit | `step-limit` | `null` | `Execution stopped: exceeded the maximum of N steps` |
| Bug in the engine | `internal-error` | `null` | The JavaScript error message |

`error.type` of `'UnsupportedError'` means something this tool cannot handle; anything else is a mistake in the learner's program (so that automatic grading does not count the tool's limits as the learner's mistakes). `UnsupportedError` cannot be caught by `try … catch` in the program. With `'ja'`, `message` is a Japanese explanation for beginners. Only misuse of the API (`source` not a string, a wrong `lang`) throws a `TypeError`.

### createDebugger(result)

Walks through the result of `run`, forwards or backwards (the trace already exists, so going back is instant).

| Operation | Description |
|---|---|
| `stepIn()`, `stepBack()` | One event forward / back |
| `stepOver()`, `stepOut()` | Skip the inside of the current node / run until the current function returns |
| `humanStep()`, `humanStepBack()` | Forward / back by the units a person reads (declarations, assignments, conditions, each loop iteration, calls and returns, resuming after `await`). Stops where the step button of the JSVisualizer UI stops. The stops may change between versions |
| `continue(breakpoints)` | Run until a line such as `[{ line: 3 }]` |
| `getCurrentEvent()` | The current event (`null` at the end) |
| `getVariables('local' \| 'all')` | The current variables (name → value; read values with `toJSON` and `repr`) |
| `getCallStack()` | The current call stack (other paused flows are in `getCurrentEvent().flows`) |
| `getConsoleOutput()` | Output fragments so far |
| `isDone()` | Whether the end was reached |
| `cursor`, `trace` | Current position and the trace (read-only) |

```js
const result = run('let total = 0;\nfor (let i = 0; i < 3; i++) {\n  total += i;\n}\n');
const dbg = createDebugger(result);
for (dbg.humanStep(); !dbg.isDone(); dbg.humanStep()) {
  console.log(dbg.getCurrentEvent().loc.line, repr(dbg.getVariables('all').total));
}
// 1 0 → 2 0 → 2 0 → 3 0 → 2 0 → … (stops at the condition, update and body of each iteration)
```

## Trace format

`trace` is an array of events, one when the evaluation of an expression or statement starts (`enter`) and one when it ends (`exit`). Each event carries a snapshot of the variables at that moment, so you can go back to any point (omniscient debugging).

| Field | Description |
|---|---|
| `phase` | `'enter'` or `'exit'` |
| `nodeType` | The node type, with ESTree names (`Program`, `VariableDeclaration`, `BinaryExpression`, `CallExpression`, `AwaitExpression`, `YieldExpression` and so on; the same as acorn) |
| `loc`, `end` | Source position `{ line, column }` (both 1-based); `end` is the end position |
| `depth` | Nesting depth of the node |
| `callDepth` | Depth of function calls |
| `callStack` | Call stack `[{ name, loc, callId, args }]` (`callId` numbers each call) |
| `env` | Variable snapshot: array of name → value maps from the innermost scope (the last one is the outermost) |
| `value` | Result of the evaluation (only on `exit`; read values with `toJSON` and `repr`) |
| `matchIdx` | Position of the matching `enter`/`exit` |
| `flow`, `flows` | Flows (async functions and generators): `flow` is the number of the flow running this event; `flows` holds `{ id, name, kind, state, wait, createdAt, loc, callStack }` for each flow |

Other fields are for the UI and are not promised (`traceToJSON` does not write them).

## JSON form of values

Values in the trace are internal representations (snapshots) and are not promised. Read them through `toJSON` and `traceToJSON`, which give the following form (this form is promised). `toJSON` never calls user code (getters are written as `{type: 'accessor'}` without calling them).

| JS | JSON |
|---|---|
| `null`, booleans, strings, finite numbers | As they are (`-0` uses the form below) |
| `undefined`; `let`, `const`, `class` before initialization | `{"type": "undefined"}`, `{"type": "tdz"}` |
| `NaN`, `Infinity`, `-Infinity`, `-0` | `{"type": "number", "value": "NaN"}` (`"Infinity"`, `"-Infinity"`, `"-0"`) |
| BigInt | `{"type": "bigint", "value": "12345678901234567890"}` |
| Symbol | `{"type": "symbol", "description": "id"}` |
| Function | `{"type": "function", "name": "f", "user": true, "form": …, "generator": false, "async": false}` |
| User class | `{"type": "class", "name": "P", "extends": null}` |
| Generator object | `{"type": "generator", "async": false, "flow": 2}` |
| Promise | `{"type": "promise", "state": "fulfilled", "value": 1, "flow": null}` |
| Getter / setter | `{"type": "accessor", "get": true, "set": false}` |
| Array | `{"type": "array", "items": [1, 2]}` (holes are `{"type": "empty"}`) |
| Map, Set | `{"type": "map", "class": "Map", "entries": [[1, 2]]}`, `{"type": "set", "class": "Set", "items": [1]}` |
| Date, regular expression | `{"type": "date", "class": "Date", "time": 0}`, `{"type": "regexp", "class": "RegExp", "source": "/a+/g"}` |
| Exception object | `{"type": "error", "class": "TypeError", "message": "…", "attrs": {}}` |
| Other objects | `{"type": "object", "class": "P", "attrs": {"x": 1}}` (`class` is `null` for a null prototype; `attrs` are the own enumerable string-keyed properties) |

- Within one event (one call for `toJSON`), a container reached from two or more places (including cycles) gets an `id` at its first place and is written `{"type": "ref", "id": n}` after that (identity across events is not written)
- `traceToJSON(trace, { env: false, flows: false })` leaves out `env` and `flows` of each event. With `env`, the size grows with the number of events times the amount of variables

## Known Limitations

The following examples run in real Node.js (22) but stop here with "not supported yet" (`error.type` is `'UnsupportedError'`). `tests/library.test.js` checks with the bundle that each example really stops; when one becomes supported, remove it from the table. The scope was decided in [ADR-107](adr/ADR-107-feature-parity.md) (C: stays "not supported yet").

### Syntax and built-ins

| Example | What | `status` |
|---|---|---|
| `with ({ a: 1 }) { a; }` | `with` statement | `syntax-error` |
| `import fs from 'fs';` | `import` declarations (the source is read as a script) | `syntax-error` |
| `import('fs');` | `import()` | `syntax-error` |
| `export const a = 1;` | `export` declarations | `syntax-error` |
| `eval('1 + 1');` | `eval` | `runtime-error` |
| `new Function('return 1');` | `Function` (functions from strings) | `runtime-error` |
| `fetch('https://example.com');` | `fetch` (network) | `runtime-error` |
| `new WeakRef({});` | `WeakRef`, `FinalizationRegistry` (depend on garbage collection) | `runtime-error` |
| `Buffer.from('a');` | `Buffer` | `runtime-error` |
| `new SharedArrayBuffer(8);` | `SharedArrayBuffer`, `Atomics` | `runtime-error` |
| `module.exports = {};` | `module`, `exports` | `runtime-error` |
| `require('http');` | Modules other than `fs` and `readline` | `runtime-error` |
| `require('readline/promises');` | `readline/promises` | `runtime-error` |
| `require('fs').readFileSync('a.txt', 'utf8');` | Files other than standard input (only `readFileSync('/dev/stdin', 'utf8')` and `readFileSync(0, 'utf8')`) | `runtime-error` |
| `require('fs').readFileSync('/dev/stdin');` | `readFileSync` without an encoding (real Node.js returns a Buffer) | `runtime-error` |
| `require('fs').writeFileSync('a.txt', 'x');` | Other `fs` functions | `runtime-error` |
| `process.exit(0);` | Most of `process` (only `stdout.write` and `stdin` for `readline` are provided) | `runtime-error` |
| `process.stdin.on('data', () => {});` | `process.stdin` beyond `resume` and `setEncoding` | `runtime-error` |
| `console.trace('t');` | `console.trace` | `runtime-error` |
| `performance.mark('a');` | `performance` beyond `now` and `timeOrigin` | `runtime-error` |
| `crypto.subtle;` | `crypto.subtle` (`randomUUID` and `getRandomValues` work) | `runtime-error` |
| `document.title;` | The browser DOM (not in real Node.js either; `typeof document` is `'undefined'` as in Node.js) | `runtime-error` |

### Names not provided yet

Reading them (also `typeof` and `globalThis.X`) stops with `UnsupportedError` instead of `ReferenceError` ([ADR-107](adr/ADR-107-feature-parity.md), A2). Declaring your own variable with the same name works as in Node.js. `tests/library.test.js` checks that these are the same as the engine's tables (`src/engine/interpreter.js`).

| Kind | Names |
|---|---|
| Globals | `eval`・`Function`・`fetch`・`module`・`exports`・`WeakRef`・`FinalizationRegistry`・`SharedArrayBuffer`・`Atomics`・`Buffer` |
| `process` | `process.exit`・`process.exitCode`・`process.argv`・`process.argv0`・`process.execArgv`・`process.execPath`・`process.env`・`process.nextTick`・`process.platform`・`process.arch`・`process.version`・`process.versions`・`process.release`・`process.pid`・`process.ppid`・`process.title`・`process.cwd`・`process.chdir`・`process.hrtime`・`process.uptime`・`process.memoryUsage`・`process.cpuUsage`・`process.resourceUsage`・`process.kill`・`process.abort`・`process.umask`・`process.on`・`process.once`・`process.off`・`process.emit`・`process.emitWarning`・`process.stderr`・`process.config`・`process.features` |
| `fs` | `fs.readFile`・`fs.writeFile`・`fs.writeFileSync`・`fs.appendFile`・`fs.appendFileSync`・`fs.exists`・`fs.existsSync`・`fs.readdir`・`fs.readdirSync`・`fs.mkdir`・`fs.mkdirSync`・`fs.stat`・`fs.statSync`・`fs.lstat`・`fs.lstatSync`・`fs.unlink`・`fs.unlinkSync`・`fs.rm`・`fs.rmSync`・`fs.rename`・`fs.renameSync`・`fs.copyFile`・`fs.copyFileSync`・`fs.access`・`fs.accessSync`・`fs.open`・`fs.openSync`・`fs.read`・`fs.readSync`・`fs.write`・`fs.writeSync`・`fs.close`・`fs.closeSync`・`fs.createReadStream`・`fs.createWriteStream`・`fs.watch`・`fs.watchFile`・`fs.promises`・`fs.constants` |
| `console` | `console.trace` |
| `performance` | `performance.mark`・`performance.measure`・`performance.getEntries`・`performance.getEntriesByName`・`performance.getEntriesByType`・`performance.clearMarks`・`performance.clearMeasures`・`performance.clearResourceTimings`・`performance.setResourceTimingBufferSize`・`performance.markResourceTiming`・`performance.toJSON`・`performance.eventLoopUtilization`・`performance.nodeTiming`・`performance.timerify` |
| Browser | `document`・`window` |

### Execution

| Topic | Description |
|---|---|
| Time | Timers (`setTimeout`, `setInterval`, `setImmediate`), `performance.now`, `console.time`, `new Date()` without arguments and `Date.now()` use a virtual clock (nothing really waits; it starts at the real current time and advances the same way for the same program). Promises and timers run in the same order as Node.js |
| Random numbers | `Math.random`, `crypto.randomUUID` and `crypto.getRandomValues` come from the host (different on each run) |
| Locale | The default locale and time zone of `Intl` and `toLocaleString` are those of the environment (browser or Node.js) |
| Call depth | Beyond 1,000 nested calls (lower than the engine's 3,000 when not recording a trace): `RangeError: Maximum call stack size exceeded` (real Node.js goes much deeper) |
| Run length | Stops at `maxSteps` (default 100,000 events). The whole trace is kept in memory, so a larger limit uses much more memory |
| Printing errors | `console.log(error)` writes `[TypeError: …]` without the call site (stack) |
| Concurrency | `run` executes synchronously until the end. To keep a page responsive during long runs, call it in a Web Worker |

All differences from real Node.js are in [differences.md](differences.md).

## Versions and changelog

Versions are `0.MINOR.PATCH`, counted separately from the JSVisualizer UI and from the current JS version on master (`src/lib/version.js`).

- **MINOR**: the promised API, trace fields or JSON form of values changed incompatibly
- **PATCH**: same forms, but the trace of the same program changed (stops, error texts, newly supported syntax or built-ins), including a new shared core

Old versions are not changed (a bug fix is a new PATCH).

### Changelog

| Version | Date | Changes |
|---|---|---|
| 0.1.0 | 2026-12-15 | First version. Shared core `multilang-core-2026.12.15` |

## For developers (inside this repository)

- Build: `node scripts/build-lib.mjs` (`js-interpreter.js` and `js-interpreter-cli.mjs` of the current source in `dist/`, which is not under version control)
- Release a version: update `src/lib/version.js` and the changelog of both documents, commit, then `node scripts/build-lib.mjs --release` (checks: clean working tree, `src/core/` equal to the shared-core tag, no tag `js-interpreter-vX.Y.Z` yet, the version in the changelog)
- Release: check the built files, then tag `js-interpreter-vX.Y.Z` and attach the two files with `gh release create`, in a human session, each time with the owner's permission (ADR-107, B8). Publishing on Pages (`lib/`) waits for the merge. There is no tool comparing with the previous version yet
- Tests: `tests/library.test.js` (the public layer, the bundle compared with the source, the CLI, the example, and the Known Limitations of this document)
