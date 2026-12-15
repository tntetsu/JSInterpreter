# Detailed Design

**Project**: JSInterpreter  
**Version**: 1.2.0  
**Created**: 2026-05-24  
**Updated**: 2026-06-16  
**Audience**: Implementers, code reviewers

> 🌐 [日本語版](detailed-design.ja.md)

---

## 1. System Architecture

### 1.1 Pipeline Overview

```
Source code (string)
      │
      ▼
 ┌──────────┐
 │  Lexer   │  src/lexer/lexer.js
 └──────────┘
      │ Token[]
      ▼
 ┌──────────┐
 │  Parser  │  src/parser/parser.js
 └──────────┘
      │ AST (Program node)
      ▼
 ┌─────────────────────────────────┐
 │  evaluate(node, env, recorder)  │  src/interpreter/interpreter.js
 │                                 │
 │  recorder = null  → plain run   │
 │  recorder = Recorder → record   │
 └─────────────────────────────────┘
      │ TraceEvent[] (when recording)
      ▼
 ┌────────────┐
 │ JSDebugger │  src/interpreter/debugger.js
 │  cursor ops │  Step execution API
 └────────────┘
```

### 1.2 Directory Layout

```
src/
├── errors.js             LexError, ParseError, RuntimeError  (shared — breaks circular deps)
├── core/                 Language-independent shared core (exported as js-interpreter/core; §12)
│   ├── index.js          Re-exports the public names
│   ├── signals.js        ReturnSignal, BreakSignal, ContinueSignal, ThrowSignal
│   ├── clone.js          deepClone, createCloner (per-language clone rules via a hook)
│   ├── scope.js          Scope (bindings, parent, kind, snapshots)
│   ├── recorder.js       Recorder, joinConsoleLines
│   ├── opaque.js         markOpaque, isOpaque (values that must not be probed: JS Proxy)
│   ├── trace-debugger.js TraceDebugger, ExecutionError, finalizePartialTrace
│   └── core.test.js
├── lexer/
│   ├── lexer.js          Lexer, Token, TokenType
│   └── lexer.test.js
├── parser/
│   ├── parser.js         Parser, parse()
│   └── parser.test.js
├── interpreter/
│   ├── environment.js    Environment (extends Scope), deepClone (re-export), TDZ_SENTINEL
│   ├── interpreter.js    evaluate(), run(), record(), Recorder (extends the core Recorder)
│   ├── interpreter.test.js
│   ├── debugger.js       JSDebugger (extends TraceDebugger), ExecutionError (re-export)
│   └── debugger.test.js
├── index.js              Entry point (CLI)
web/
├── index.html            HTML layout — editor pane + debug pane
├── style.css             Dark theme (Catppuccin Mocha)
├── app.js                UI logic — imports interpreter.bundle.js
└── interpreter.bundle.js esbuild bundle of debugger.js (gitignored, built by npm run build:web)
```

The project uses **ES Modules** (`"type": "module"` in `package.json`). All files use `import`/`export`. Jest is run with `node --experimental-vm-modules`.

---

## 2. Lexer

**File**: `src/lexer/lexer.js`

### 2.1 Types

#### `Token`

```
Token {
  type:             string        // TokenType value
  lexeme:           string        // Processed token value
  line:             number        // Line number (1-based)
  column:           number        // Column number (1-based)
  wasNewlineBefore: boolean       // Whether a newline preceded this token (for ASI)
  endColumn:        number        // Inclusive end column of token in source (1-based)
}
```

`lexeme` holds the processed value, not the raw source text.  
Example: the STRING token for `"hello\nworld"` has `lexeme = "hello\nworld"` (actual newline character).

`endColumn` marks the inclusive end position of the token in the source line (including closing quotes for string literals).  
Formula: `column + (this.current - this.start) - 1` (uses source length, not `lexeme.length`).  
Used by the parser's `endLoc()` method to populate the `end` field on AST expression nodes.

#### `TokenType`

Key token types (excerpt):

| Category | Token types |
|----------|-------------|
| Literals | `NUMBER`, `STRING`, `TEMPLATE_NO_SUB`, `TEMPLATE_HEAD`, `TEMPLATE_MIDDLE`, `TEMPLATE_TAIL`, `TRUE`, `FALSE`, `NULL` |
| Identifier | `IDENTIFIER` |
| Keywords | `LET`, `CONST`, `VAR`, `FUNCTION`, `RETURN`, `IF`, `ELSE`, `WHILE`, `FOR`, `CLASS`, `ASYNC`, `AWAIT`, ... |
| Operators | `PLUS`, `MINUS`, `STAR`, `SLASH`, `EQ`, `EQ_EQ_EQ`, `ARROW`, `DOT_DOT_DOT`, `QUESTION_QUESTION`, `QUESTION_DOT`, ... |
| Delimiters | `LPAREN`, `RPAREN`, `LBRACE`, `RBRACE`, `COMMA`, `SEMICOLON`, `COLON`, `DOT`, ... |
| End | `EOF` |

**Note**: `async` has its own `ASYNC` token type but can also serve as an identifier (context-dependent keyword). The parser's `checkIdentifierName()` accepts `ASYNC` tokens in identifier positions.

#### `LexError`

```
LexError extends Error {
  line:   number
  column: number
}
```

### 2.2 Lexer Class

#### Key Fields

```
source:        string      // Source code being scanned
tokens:        Token[]     // Generated token list
start:         number      // Start index of current token
current:       number      // Current scan position
line:          number      // Current line number
lineStart:     number      // Start index of current line (for column calculation)
hadNewline:    boolean     // Whether a newline occurred since last token
templateStack: Array       // Nesting state for template literals
```

`column` is computed as `start - lineStart + 1` (property accessor).

#### Key Methods

```
tokenize()       → Token[]        // Generate the full token list
scanToken()                       // Scan one token
scanString(quote)                 // String literal
scanTemplate()                    // Template literal (head)
scanTemplateContinuation()        // Template literal (after expression)
scanNumber()                      // Numeric literal
scanIdentifier()                  // Identifier or keyword
```

### 2.3 Template Literal Lexing

Template literals containing `${}` interpolation require **stateful lexing**.

```
`A${expr1}B${expr2}C`
 ↓
TEMPLATE_HEAD("A")  <tokens for expr1>  TEMPLATE_MIDDLE("B")  <tokens for expr2>  TEMPLATE_TAIL("C")

`hello`
 ↓
TEMPLATE_NO_SUB("hello")
```

**Mechanism**: A `templateStack` array tracks nesting.

1. Encounter `` ` `` → call `scanTemplate()`
2. Encounter `${` → emit TEMPLATE_HEAD, push `{ braceDepth: 0 }` onto `templateStack`, resume normal lexing
3. Encounter `{` while `templateStack` is non-empty → `templateStack.top.braceDepth++` (tracks nested `{` inside interpolation)
4. Encounter `}` while `templateStack` is non-empty and `braceDepth === 0` → pop `templateStack`, call `scanTemplateContinuation()`
5. Encounter `}` while `braceDepth > 0` → `braceDepth--`, emit RBRACE (treat as normal `}`)

### 2.4 Numeric Literal Parsing

| Form | Example | Processing |
|------|---------|------------|
| Decimal | `42`, `3.14`, `1e3` | Direct `Number()` |
| Hexadecimal | `0xFF` | `parseInt(raw, 16)` |
| Octal | `0o17` | `parseInt(raw, 8)` |
| Binary | `0b1010` | `parseInt(raw, 2)` |
| Numeric separator | `1_000_000`, `0x1f_ff` | Strip `_`, then convert (also for hex/octal/binary) |
| Leading decimal point | `.5`, `.5e2` | A `.` followed by a digit is scanned by `scanNumber()` |

`lexeme` stores `String(Number(raw))` — the string representation of the parsed number.

**Forms rejected with a LexError** (following strict-mode rules; [ADR-012](adr/ADR-012-strict-mode-numeric-literals.md)):

| Form | Example |
|------|---------|
| Legacy octal literal (leading zero) | `010` |
| Decimal with leading zero | `08`, `019` |
| Missing or invalid digits after prefix | `0x`, `0o9`, `0b12` |
| Octal escape sequence in strings | `"\01"`, `"\7"` (a lone `\0` is allowed) |

---

## 3. Parser

**File**: `src/parser/parser.js`

### 3.1 Overview

A single-pass **recursive descent parser**. Each grammar rule corresponds to one method.  
Input: `Token[]`. Output: AST (`Program` node).

#### `ParseError`

```
ParseError extends Error {
  line:   number
  column: number
}
```

### 3.2 Common AST Node Format

Every AST node has:

```js
{
  type: string,          // Node type (e.g. 'BinaryExpression')
  loc:  { line: number, column: number },  // Node start position (1-based)
  end:  { line: number, column: number } | null,  // Node end position (expression nodes only)
  // + node-type-specific fields
}
```

`end` is populated for expression nodes; statement nodes have `end: null`.  
The parser computes `end` via its `endLoc()` method, which reads the `endColumn` of the most recently consumed token.  
`Recorder.record()` copies this into `TraceEvent.end`, which the Web UI uses for sub-expression column highlighting.

### 3.3 Key AST Node Types

#### Statements

| Node type | Key fields |
|-----------|-----------|
| `Program` | `body: Statement[]` |
| `BlockStatement` | `body: Statement[]` |
| `VariableDeclaration` | `kind: 'let'\|'const'\|'var'`, `declarations: VariableDeclarator[]` |
| `VariableDeclarator` | `id: Pattern`, `init: Expression\|null` |
| `FunctionDeclaration` | `id: Identifier`, `params: Pattern[]`, `body: BlockStatement`, `generator: boolean`, `async: boolean` |
| `ClassDeclaration` | `id: Identifier\|null`, `superClass: Expression\|null`, `body: ClassBody` |
| `ReturnStatement` | `argument: Expression\|null` |
| `IfStatement` | `test: Expression`, `consequent: Statement`, `alternate: Statement\|null` |
| `WhileStatement` | `test: Expression`, `body: Statement` |
| `DoWhileStatement` | `body: Statement`, `test: Expression` |
| `ForStatement` | `init`, `test`, `update`, `body` |
| `ForOfStatement` | `left`, `right: Expression`, `body` |
| `ForInStatement` | `left`, `right: Expression`, `body` |
| `BreakStatement` | — |
| `ContinueStatement` | — |
| `ThrowStatement` | `argument: Expression` |
| `TryStatement` | `block`, `handler: CatchClause\|null`, `finalizer: BlockStatement\|null` |
| `ExpressionStatement` | `expression: Expression` |

#### Expressions

| Node type | Key fields |
|-----------|-----------|
| `Literal` | `value: number\|string\|boolean\|null` |
| `TemplateLiteral` | `quasis: TemplateElement[]`, `expressions: Expression[]` |
| `Identifier` | `name: string` |
| `BinaryExpression` | `operator: string`, `left: Expression`, `right: Expression` |
| `LogicalExpression` | `operator: '&&'\|'\|\|'\|'??'`, `left`, `right` |
| `UnaryExpression` | `operator: string`, `prefix: boolean`, `argument: Expression` |
| `UpdateExpression` | `operator: '++'\|'--'`, `prefix: boolean`, `argument: Expression` |
| `AssignmentExpression` | `operator: string`, `left: Expression`, `right: Expression` |
| `ConditionalExpression` | `test`, `consequent`, `alternate` |
| `CallExpression` | `callee: Expression`, `arguments: (Expression\|SpreadElement)[]` |
| `NewExpression` | `callee: Expression`, `arguments: (Expression\|SpreadElement)[]` |
| `MemberExpression` | `object: Expression`, `property: Expression`, `computed: boolean` |
| `ObjectExpression` | `properties: (Property\|SpreadElement)[]` |
| `ArrayExpression` | `elements: (Expression\|SpreadElement\|null)[]` |
| `FunctionExpression` | `id`, `params`, `body`, `generator`, `async: boolean` |
| `ArrowFunctionExpression` | `params`, `body`, `expression: boolean`, `async: boolean` |
| `AwaitExpression` | `argument: Expression` |
| `ClassExpression` | `id`, `superClass`, `body` |
| `SequenceExpression` | `expressions: Expression[]` |

#### Patterns

| Node type | Key fields |
|-----------|-----------|
| `Identifier` | `name: string` |
| `ObjectPattern` | `properties: (ObjectProperty\|RestElement)[]` |
| `ArrayPattern` | `elements: (Pattern\|null)[]` |
| `AssignmentPattern` | `left: Pattern`, `right: Expression` (default value) |
| `RestElement` | `argument: Pattern` |

### 3.4 Operator Precedence (high → low)

```
1.  Unary: !, -, +, ~, typeof, void, delete
2.  await (produces AwaitExpression, not UnaryExpression)
3.  Prefix ++/--
4.  Postfix ++/--
5.  new / call / member access
6.  Exponentiation: ** (right-associative)
7.  Multiplicative: *, /, %
8.  Additive: +, -
9.  Shift: <<, >>, >>>
10. Relational: <, >, <=, >=, instanceof, in
11. Equality: ==, !=, ===, !==
12. Bitwise AND: &
13. Bitwise XOR: ^
14. Bitwise OR: |
15. Logical AND: &&
16. Logical OR: ||
17. Nullish coalescing: ??
18. Conditional (ternary): ? :
19. Assignment: =, +=, -= ... (right-associative)
20. Comma: ,
```

`await` is parsed as a separate `AwaitExpression` node (branched from `parseUnary`), not as `UnaryExpression`.

### 3.5 Arrow Function Parsing

Arrow functions starting with `(` are ambiguous with parenthesized expressions, so **backtracking** is used.

```
parseParenOrArrow():
  1. Save current position
  2. Attempt to parse as arrow function params (tryParseArrowParams)
  3. If followed by => → produce ArrowFunctionExpression
  4. On failure or no => → restore position and parse as parenthesized expression
```

Single-parameter form (`x => ...`) is handled directly in `parsePrimary` via lookahead.

**Async arrow functions**:

```
parseAssignment():
  On ASYNC token, if next is identifier or '(':
    → parse as: async x => ...  or  async (params) => ...
    → ArrowFunctionExpression { async: true, ... }
```

### 3.6 Automatic Semicolon Insertion (ASI)

`consumeSemicolon()` allows omitting the semicolon when:

1. Next token is `;` → consume it
2. Next token has `wasNewlineBefore === true` → implicit semicolon
3. Next token is `}` or `EOF` → implicit semicolon

---

## 4. Environment (Scope Chain)

**File**: `src/interpreter/environment.js`

### 4.1 Data Structure

```
Environment {
  bindings:   Map<string, any>   // Variable name → value (may contain TDZ_SENTINEL)
  immutables: Set<string>        // Names declared with const
  parent:     Environment | null // Enclosing scope
  kind:       'block' | 'function' | 'global'  // Scope kind
}
```

The scope chain is a singly-linked list:

```
Global environment (parent: null, kind: 'global')
    ↑
Function scope (parent: global, kind: 'function')
    ↑
Block scope (parent: function, kind: 'block')  ← current
```

`TDZ_SENTINEL = Symbol('TDZ')` is a placeholder value pre-installed by `hoistLexicals()` for `let`/`const` identifiers before their declaration is reached. `get()` detects this sentinel and throws a RuntimeError ("cannot access before initialization").

### 4.2 Methods

| Method | Description | Complexity |
|--------|-------------|------------|
| `define(name, value)` | Define a variable in the current scope | O(1) |
| `get(name, loc)` | Walk the chain upward; throws if TDZ_SENTINEL or undefined | O(depth) |
| `set(name, value, loc)` | Walk the chain upward to assign; throws if name is in `immutables` | O(depth) |
| `getFunctionScope()` | Skip `'block'` scopes and return the nearest `'function'` or `'global'` scope (used by `var`) | O(nesting depth) |
| `markConst(name)` | Add name to `immutables` (called after binding a `const` declaration) | O(1) |
| `snapshot()` | Return a deep-cloned snapshot of the full scope chain | O(scopes × bindings) |

### 4.3 Snapshot Format and Deep Clone

```js
// Array ordered [innermost scope, ..., global scope]
[
  { x: 10, y: 20 },          // Local variables
  { add: [Function], ... },   // Outer scope
  { console: ..., Math: ... } // Global
]
```

Each binding is deep-cloned by `deepClone()`. Cloning strategy:

| Value kind | Clone approach |
|------------|---------------|
| Primitives (number, string, boolean, symbol, bigint) | Return as-is |
| `null` / `undefined` | Return as-is |
| `JSFunction` / `JSClass` (with `__type__` marker) | Keep reference (immutable after creation) |
| Arrays | Recursively clone elements |
| Plain objects / `JSPromise` / `__instance__` | Recursively clone own enumerable properties |
| Native built-ins (`Math`, `console`, `Map`, etc.) | Keep reference (detected via prototype check) |
| Circular references | Detected via `WeakMap`; return the existing clone |

**Native object detection**: A value whose `Object.getPrototypeOf(val) !== Object.prototype` and that lacks `__type__` is treated as a native built-in and kept by reference.

---

## 5. Interpreter (Evaluator)

**File**: `src/interpreter/interpreter.js`

### 5.1 Entry Points

```js
// Plain execution (no recording)
run(source: string): any

// Recording execution (for debugging)
record(source: string): { trace: TraceEvent[], result: any }

// Core evaluator (callable directly)
evaluate(node, env, recorder?, depth?, callDepth?): any
```

### 5.2 evaluate Structure

```
evaluate(node, env, recorder, depth, callDepth):
  if recorder is null:
    → _eval(node, env, null, depth, callDepth)
  else:
    → recorder.record(node, env, depth, callDepth,
        () => _eval(node, env, recorder, depth, callDepth))
```

`recorder.record` handles enter/exit event recording and `matchIdx` linking.  
`_eval` dispatches on `node.type` via a `switch` statement.

Child nodes are always evaluated with `depth + 1`:
```js
const d = depth + 1;  // computed at start of _eval
evaluate(node.child, env, recorder, d, callDepth);
```

### 5.3 Control Flow Signals

Control flow is implemented by returning special objects instead of normal values:

```
ReturnSignal  { value: any }       // return statement
BreakSignal   {}                   // break statement
ContinueSignal {}                  // continue statement
ThrowSignal   { value: any }       // throw statement / native exception
```

Signals are checked and consumed at loop/function boundaries:

```js
const result = evaluate(body, env, recorder, d, callDepth);
if (result instanceof BreakSignal)    break;
if (result instanceof ContinueSignal) continue;
if (result instanceof ReturnSignal || result instanceof ThrowSignal) return result;
```

**ThrowSignal propagation**: When a `VariableDeclaration` initializer or a `ReturnStatement` value expression returns a `ThrowSignal`, it is immediately propagated upward:

```js
const val = evaluate(decl.init, env, recorder, d, callDepth);
if (val instanceof ThrowSignal) return val;
```

### 5.4 Function Calls

**Determining callee/thisValue on the CallExpression side** (fixed 2026-08-05):

When `node.callee` is a `MemberExpression`/`OptionalMemberExpression` (`obj.method(...)` form),
`node.callee.object` (the receiver expression) is evaluated **exactly once**, and the result is
reused for both `callee` (the property value) and `thisValue`.

```
if node.callee.type === 'MemberExpression':
  obj = evaluate(node.callee.object, ...)   // evaluated once here
  callee = obj[key]
  thisValue = obj
else:
  callee = evaluate(node.callee, ...)
```

Previously, `callee = evaluate(node.callee, ...)` (which internally evaluates `node.callee.object`)
and `thisValue = evaluate(node.callee.object, ...)` evaluated `node.callee.object` independently in
two places. For chained calls with a side-effecting receiver, such as `result.concat(a).concat(b)`,
the receiver expression was executed twice (and JSVisualizer's trace recording was duplicated as a
result, corrupting the step-execution display).

**Wrapping guest functions as native callbacks** (added 2026-08-05):

When `callee` is a native function (`typeof callee === 'function'`, e.g. `Array.prototype.sort`), any
`JSFunction` (a guest-defined function value, a plain object) among the arguments cannot be invoked
directly by native code, so it is wrapped via
`wrapGuestFunction(jsFn, recorder, depth, callDepth, loc)`. The wrapper invokes
`callFunction(jsFn, nativeArgs, undefined, ...)` when called, and re-throws as a host exception if the
result is a `ThrowSignal` (which the native branch of `callFunction` — `try { callee.apply(...) } catch
(e) { return new ThrowSignal(e) }` — catches again, completing the round trip).

```
callFunction(callee, args, thisValue, recorder, depth, callDepth, loc):
  if typeof callee === 'function':
    → Native function: callee.apply(thisValue, args)

  if callee.__type__ === 'JSFunction':
    1. callEnv = new Environment(callee.closure, 'function')
    2. If thisValue, define 'this' in callEnv
    3. Bind parameters (bindParams)
    4. Push frame onto recorder.callStack
    5. hoistVars(callee.body, callEnv)  // hoist var declarations
    6. evaluate body with (depth, callDepth+1)
    7. Pop frame from recorder.callStack
    8. Wrap result for async (see below)
```

**Async return value wrapping**:

```js
// Expression-body arrow function (expression: true)
if (callee.expression) {
  if (result instanceof ThrowSignal) {
    return callee.async ? makeRejectedPromise(result.value) : result;
  }
  const retVal = result instanceof ReturnSignal ? result.value : result;
  return callee.async ? makeFulfilledPromise(retVal) : retVal;
}

// Block body
if (result instanceof ReturnSignal) {
  return callee.async ? makeFulfilledPromise(result.value) : result.value;
}
if (result instanceof ThrowSignal) {
  return callee.async ? makeRejectedPromise(result.value) : result;
}
return callee.async ? makeFulfilledPromise(undefined) : undefined;
```

**Call depth inheritance**:

```
_eval evaluating CallExpression:
  → callFunction(..., d, callDepth, ...)   // pass outer callDepth as-is

Inside callFunction:
  bodyCallDepth = callDepth + 1            // function body gets +1
  evaluate(body, callEnv, recorder, depth, bodyCallDepth)
```

### 5.4b var/let/const Scope Implementation

#### var hoisting and function scope

`hoistVars(node, funcEnv)` pre-scans the function body (or Program) and pre-defines every `var`-declared identifier in `funcEnv` (a `'function'` or `'global'` scope) as `undefined`. It does not recurse into nested function bodies.

At `VariableDeclaration` evaluation time, if `node.kind === 'var'`, the binding target is `env.getFunctionScope()` — skipping any intermediate `'block'` scopes. This makes `var` inside `if`/`for`/`while` blocks escape to the enclosing function scope.

#### let/const TDZ and redeclaration guard

`hoistLexicals(node, env)` scans only the direct children of a block and pre-defines `let`/`const` identifiers as `TDZ_SENTINEL` (without recursing into nested blocks). It is called every time `BlockStatement` creates a new block environment.

```
Enter BlockStatement:
  blockEnv = new Environment(env, 'block')
  hoistLexicals(node, blockEnv)    // register let/const as TDZ_SENTINEL
  for stmt of node.body: evaluate(stmt, blockEnv)
```

When the `VariableDeclaration` for `let`/`const` is reached:
1. `checkNoRedecl(id, targetEnv)` — throws if binding already exists and is not `TDZ_SENTINEL` (redeclaration)
2. `bindPattern(id, val, targetEnv)` — overwrites TDZ_SENTINEL with the real value
3. For `const`: `markConstNames(id, targetEnv)` adds names to `immutables`

#### for (let …) per-iteration binding

For `for (let/const …)` loops, a new `iterEnv` is created at the start of each iteration and the loop variables are copied from `forEnv` (the loop-header scope). Closures inside the body capture `iterEnv` rather than `forEnv`, so each iteration's captured value is independent.

The update expression runs in a separate `updateEnv` (a copy of `iterEnv`), ensuring that the update does not mutate `iterEnv` (and therefore does not affect the closure's captured value). After the update, the new value is written back to `forEnv` for the next iteration's `test`.

```
for (let i = 0; i < n; i++)   // isLexicalFor = true
  forEnv.i = 0   (init)
  loop:
    test → forEnv.i
    iterEnv.i = forEnv.i       // copy (closures capture this)
    body(iterEnv)
    updateEnv.i = iterEnv.i    // copy (keeps iterEnv unchanged)
    i++ in updateEnv → updateEnv.i = 1
    forEnv.i = 1               // write-back for next test
```

### 5.5 Function Object Representation

User-defined functions are plain objects with `__type__: 'JSFunction'`:

```js
{
  __type__:   'JSFunction',
  name:       string,           // Function name, '<anonymous>', or '<arrow>'
  params:     Pattern[],        // AST parameter patterns
  body:       BlockStatement | Expression,
  expression: boolean,          // Whether this is an arrow expression body
  async:      boolean,          // Whether this is an async function (v1.1.0)
  closure:    Environment,      // Captured environment at definition time
}
```

### 5.6 Class Representation

```js
{
  __type__:      'JSClass',
  name:          string,
  superClass:    JSClass | null,
  constructor:   JSFunction | null,
  methods:       { [name]: JSFunction },
  staticMethods: { [name]: JSFunction },
  env:           Environment,   // Environment at class definition
}
```

Instances are plain objects: `{ __type__: '__instance__', __class__: JSClass, ...properties }`.  
Methods are lazily bound as non-enumerable getters via `Object.defineProperty` (for accurate `this` binding).

### 5.7 JSPromise Type (v1.1.0)

An internal type introduced for synchronous async/await simulation:

```js
// Fulfilled state
{ __type__: 'JSPromise', status: 'fulfilled', value: any }

// Rejected state
{ __type__: 'JSPromise', status: 'rejected', reason: any }
```

**Helper functions**:

```js
makeFulfilledPromise(value)  // Create a fulfilled JSPromise
makeRejectedPromise(reason)  // Create a rejected JSPromise
resolveJSPromise(val)        // Resolve a JSPromise; returns { ok, value/reason }
```

**`AwaitExpression` evaluation**:

```js
case 'AwaitExpression': {
  const val = evaluate(node.argument, env, recorder, d, callDepth);
  if (val instanceof ThrowSignal) return val;
  // Native Promise is not supported
  if (val && typeof val.then === 'function' && val.__type__ !== 'JSPromise') {
    return new ThrowSignal(new RuntimeError('Native Promise await is not supported'));
  }
  const resolved = resolveJSPromise(val);
  if (resolved.ok) return resolved.value;
  return new ThrowSignal(resolved.reason);
}
```

**`new Promise(executor)` handling**: `callNew` detects the `__isJSPromiseConstructor` flag and delegates to `createJSPromiseFromExecutor()`:

```js
function createJSPromiseFromExecutor(executor, recorder, depth, callDepth, loc) {
  let status = 'pending', value, reason;
  const resolve = v => { if (status === 'pending') { status = 'fulfilled'; value = v; } };
  const reject  = r => { if (status === 'pending') { status = 'rejected';  reason = r; } };
  // Run executor synchronously (JSFunction: via callFunction; native fn: direct call)
  // ...
  return { __type__: 'JSPromise', status, value, reason };
}
```

### 5.8 Built-in Globals

`createGlobalEnv()` defines the following in the global environment:

```
undefined, NaN, Infinity
Math, JSON, Date
parseInt, parseFloat, isNaN, isFinite
Number, String, Boolean, Array, Object, Symbol
JSPromiseConstructor (registered as Promise, __isJSPromiseConstructor: true)
Map, Set, WeakMap, WeakSet
Error, TypeError, RangeError, RegExp
console
```

**Note**: The native `Promise` is replaced by `JSPromiseConstructor`, which implements `Promise.resolve`, `Promise.reject`, `Promise.all`, `Promise.allSettled`, `Promise.race`, `Promise.any`, and `new Promise(executor)` — all synchronously.

### 5.9 console.log Argument Formatting

`formatLogArg(v, depth = 0)` converts runtime values to strings for `console.log` / `console.warn` / `console.error` output.  
This function is used both for direct terminal output (CLI mode) and for populating `Recorder.consoleLogs` (CodeTrace / JSVisualizer).

The format follows Node.js conventions:

| Value type | `depth === 0` (top-level arg) | `depth > 0` (nested in array/object) |
|------------|-------------------------------|--------------------------------------|
| `string` | No quotes: `hello` | Single quotes: `'hello'` |
| `number` / `boolean` / `null` | `String(v)` | `String(v)` |
| Array | `[ e1, e2, ... ]` | `[ e1, e2, ... ]` |
| Plain object | `{ k: v, ... }` | `{ k: v, ... }` |
| `JSPromise` (fulfilled) | `Promise { value }` | `Promise { value }` |
| `JSPromise` (rejected) | `Promise { <rejected> reason }` | `Promise { <rejected> reason }` |

Every top-level argument, whatever its position, is formatted with `depth === 0` (the JS `Recorder` passes `formatLog: (v) => formatLogArg(v)` to the core; the core calls `formatLog(value, index)`, so passing `formatLogArg` directly would pass the index as depth. See [ADR-016](adr/ADR-016-console-log-top-level-strings.md)).

Keys starting with `__` are excluded from object output (internal markers).

```js
console.log('hello');           // → hello
console.log(['aaa', 'bbb']);    // → [ 'aaa', 'bbb' ]
console.log({ x: 'foo' });     // → { x: 'foo' }
console.log(Promise.resolve(42)); // → Promise { 42 }
```

This function is distinct from `formatValue()` (§9.4), which generates CSS-annotated HTML for the CodeTrace web UI.

---

## 6. Recorder

**File**: `src/interpreter/interpreter.js` (`Recorder` class)

### 6.1 TraceEvent Structure

```ts
interface TraceEvent {
  phase:     'enter' | 'exit'
  nodeType:  string                    // AST node type
  loc:       { line: number, column: number }   // Node start position
  end:       { line: number, column: number } | null  // Node end position (expressions only)
  depth:     number                    // AST nesting depth (Program = 0)
  callDepth: number                    // Function call depth (0 = top level)
  callStack: Frame[]                   // Snapshot of the call stack
  env:       Array<Record<string,any>> // Deep-cloned environment snapshot
  value?:    any                       // exit only: evaluation result
  matchIdx:  number                    // Index of the matching exit/enter event
}

interface Frame {
  name: string                         // Function name
  loc:  { line: number, column: number }
  args: any[]                          // Argument values at call time (deep-cloned)
}
```

### 6.2 matchIdx Linking

```
trace = [ ..., ev_enter(i), ..., ev_exit(j), ... ]
         ev_enter.matchIdx = j
         ev_exit.matchIdx  = i
```

The `enterIdx` is saved when the enter event is pushed, then once the exit index is known the link is established in both directions.

```js
record(node, env, depth, callDepth, fn) {
  const enterIdx = this.trace.length;
  this.trace.push({ phase: 'enter', ..., matchIdx: -1 });

  const value = fn();   // child node recording happens here

  const exitIdx = this.trace.length;
  this.trace.push({ phase: 'exit', ..., value, matchIdx: enterIdx });
  this.trace[enterIdx].matchIdx = exitIdx;   // back-patch

  return value;
}
```

### 6.3 depth vs. callDepth

```
Program: let x = f();

trace:
  [0] enter Program       depth=0  callDepth=0
  [1] enter ExprStmt      depth=1  callDepth=0
  [2] enter VarDecl       depth=2  callDepth=0
  [3] enter CallExpr      depth=3  callDepth=0
  [4] enter Identifier(f) depth=4  callDepth=0
  [5] exit  Identifier(f) depth=4  callDepth=0
  [6] enter BlockStmt (body of f)  depth=4  callDepth=1  ← callDepth increases
  [7] enter ReturnStmt    depth=5  callDepth=1
  ...
  [N] exit  CallExpr      depth=3  callDepth=0  ← callDepth returns to 0
```

`depth` is the absolute nesting depth from the root; `callDepth` counts how many function boundaries have been crossed.

---

## 7. JSDebugger (Step Execution API)

**File**: `src/interpreter/debugger.js`

### 7.1 Internal State

```
JSDebugger {
  source:   string        // Original source code
  maxSteps: number        // Maximum recorded steps
  trace:    TraceEvent[]  // All evaluation events (immutable after construction)
  cursor:   number        // Current position (0 … trace.length)
}
```

`isDone() === true` when `cursor === trace.length`.

### 7.2 Step Operation Algorithms

#### stepIn

```
if cursor !== trace.length: cursor++
```

#### stepOver

```
ev = trace[cursor]
if ev.phase === 'enter':
  cursor = ev.matchIdx       // jump to exit(N)
else:
  cursor++                   // exit: advance normally
```

O(1) because `matchIdx` is pre-computed.

#### stepOut

```
currentCallDepth = trace[cursor].callDepth
if currentCallDepth === 0:
  cursor = trace.length      // at top level, jump to end
  return

for i = cursor+1 to trace.length-1:
  if trace[i].phase === 'exit' && trace[i].callDepth < currentCallDepth:
    cursor = i
    return

cursor = trace.length        // not found → jump to end
```

Worst case O(n); in practice bounded by the span of the current function call.

#### stepBack

```
if cursor > 0: cursor--
```

O(1) — the primary advantage of the snapshot array approach.  
Deep-cloned environments ensure that object and array mutations are accurately restored.

### 7.3 Phase 1 / Phase 2 Separation

```
Constructor (Phase 1 — Recording):
  source → parse → AST
  evaluate(AST, globalEnv, recorder, 0, 0)
  this.trace = recorder.trace  // all events finalized

Step operations (Phase 2 — Navigation):
  Pure index manipulation on trace
  No re-execution or re-evaluation
```

### 7.4 getVariables Implementation

```
getVariables(scope):
  ev = trace[cursor]
  if ev === null: return {}

  if scope === 'local':
    return { ...ev.env[0] }           // innermost scope only

  if scope === 'all':
    result = {}
    for i from env.length-1 to 0:    // global → inner (inner wins)
      Object.assign(result, ev.env[i])
    return result
```

### 7.5 Human-Friendly Step (F-12)

#### _getHumanIndices() — Pre-computation

Called once (lazily) and cached in `this._humanIndices` as a `Set<number>`. Runs in O(n) time using a single pass through the trace.

```
For each event at index i:

  ① ALWAYS_EXIT types (VariableDeclaration, AssignmentExpression,
      UpdateExpression, ReturnStatement, ThrowStatement):
       if phase === 'exit' → add i to set

  ② CallExpression — user-defined functions only (3 stops):
       Stack entry: { baseCallDepth, enterIdx, state, innerDepth }
         state 0: waiting for callDepth to increase
         state 1: callDepth increase detected; searching for first statement in body
         state 2: first statement enter already added

       (A) On enter CallExpression: push entry (state=0), *after* the
           "ev.callDepth > baseCallDepth" check below has run for the outer call.
           Pushing first would make a body whose first node is itself a call
           (`v => g(v)`) hide that node from the outer call, losing its (A)(B)(C)
       When ev.callDepth > baseCallDepth:
         state 0 → 1: add enterIdx (enter CallExpression) to set
         state 1 and phase=enter:
           nodeType is BlockStatement → record innerDepth = ev.depth + 1
           innerDepth not yet set (expression-body arrow) → add i, state 2
           ev.depth === innerDepth → add i (first statement), state 2
       (C) On exit CallExpression: if state > 0 → add i to set
       (Native calls never increase callDepth → skipped.)

  ③ IfStatement / ConditionalExpression condition test (once):
       On enter: add trace[i+1].matchIdx to set
       (trace[i+1] = the test child's enter; matchIdx = the test's exit index)

  ④ WhileStatement / DoWhileStatement condition test (every iteration):
       On enter: scan from i+1 to matchIdx (the loop's exit).
       Add every exit at depth+1 where nodeType ≠ 'BlockStatement'.

  ⑤ ForStatement test expression (every iteration):
       On enter: scan from i+1 to matchIdx.
       Add every exit at depth+1 where nodeType ∉ {'VariableDeclaration', 'BlockStatement'}.
```

#### humanStep()

```
humanSet = _getHumanIndices()
for i = cursor+1 to trace.length-1:
  if humanSet.has(i): cursor = i; return
cursor = trace.length   // no more human events → done
```

#### humanStepBack()

```
humanSet = _getHumanIndices()
for i = cursor-1 downto 0:
  if humanSet.has(i): cursor = i; return
// not found → no-op (stay at cursor)
```

Both operations are O(n) in the worst case, O(1) amortized when human events are dense.

#### getSourceLine(line)

Splits `this.source` on `'\n'` once (cached in `this._sourceLines`), then returns `_sourceLines[line - 1]` trimmed. Used by `showHuman()` in the CLI.

#### CLI Display (showHuman)

```
[label ] line NNN  <source line padded to 45 chars>  →  value
```

| Label | Shown for |
|-------|-----------|
| `宣言` | VariableDeclaration |
| `代入` | AssignmentExpression |
| `更新` | UpdateExpression |
| `return` | ReturnStatement |
| `throw` | ThrowStatement |
| `呼出` | CallExpression (user-defined) |
| `条件` | Condition test exits |

Value is displayed for `AssignmentExpression`, `UpdateExpression`, `CallExpression`, and condition tests. Other node types omit the value (source line is self-explanatory).

### 7.7 continue Breakpoint Matching

```
for i = cursor+1 to trace.length-1:
  ev = trace[i]
  if ev.phase === 'enter' &&
     breakpoints.some(bp => bp.line === ev.loc.line &&
                            (bp.column === undefined || bp.column === ev.loc.column)):
    cursor = i
    return
cursor = trace.length   // no match → jump to end
```

---

## 8. Entry Point

**File**: `src/index.js`

### 8.1 Launch Mode Detection

```
Parse argv:
  Contains --debug or -d    → runDebugger(source)
  Non-option argument       → runFile(filePath)
  Otherwise                 → runREPL()
```

### 8.2 Interactive Debugger

```
runDebugger(source):
  1. Construct JSDebugger
  2. Create readline interface
  3. Command loop (on 'line' event):
     'n' / Enter → dbg.stepIn()
     'v'         → dbg.stepOver()
     'o'         → dbg.stepOut()
     'b'         → dbg.stepBack()
     'p'         → display getVariables('all')
     'p <name>'  → display named variable
     'stack'     → display getCallStack()
     'c'         → dbg.continue()
     'q'         → process.exit(0)
  4. After each operation, call showCurrent() to display the current event
```

### 8.3 REPL Environment Sharing

The REPL maintains a single `Environment` instance across the entire session:

```js
const replEnv = createGlobalEnv();  // created once
// On each line input:
const ast = parse(line);
evaluate(ast, replEnv, null, 0, 0);  // reuse the same replEnv
```

### 8.4 JSPromise Display Format

```js
// formatValue() for JSPromise values
if (val && val.__type__ === 'JSPromise') {
  if (val.status === 'fulfilled') return `Promise { ${formatValue(val.value)} }`;
  if (val.status === 'rejected')  return `Promise { <rejected> ${val.reason} }`;
  return 'Promise { <pending> }';
}
```

---

## 9. CodeTrace — Execution Visualizer

**Files**: `web/index.html`, `web/style.css`, `web/app.js`

### 9.1 Build Process

```
src/interpreter/debugger.js
  + src/interpreter/interpreter.js
  + src/interpreter/environment.js
  + src/parser/parser.js
  + src/lexer/lexer.js
  + src/errors.js
        │
        │  esbuild --bundle --format=esm
        ▼
web/interpreter.bundle.js   (~99 KB ESM, gitignored)
        │
        │  import { JSDebugger }
        ▼
web/app.js  (UI logic)
```

```bash
npm run build:web   # one-off build
npm run dev:web     # watch + built-in HTTP server (localhost:8000)
```

No Node.js shims are required: `createGlobalEnv()` registers only browser-compatible globals (`Math`, `JSON`, `console`, `Promise`, `Map`, `Set`, etc.).

### 9.2 UI State Machine

```
┌─────────────────────────────────────────────────────┐
│ Edit mode                                           │
│   <textarea> visible, source-display hidden         │
│   [▶ Run] visible, [⟳ Reset] / [📊 Trace] hidden  │
│   All step buttons disabled                         │
│              │                                      │
│              │ click [▶ Run]                        │
│              │   new JSDebugger(source)             │
│              │   buildCondEventMap() called once    │
│              ▼                                      │
│ Debug mode                                          │
│   source-display visible (line highlighting)        │
│   [⟳ Reset] / [📊 Trace] visible, [▶ Run] hidden  │
│   Step buttons enabled; Back buttons enabled        │
│   when cursor > 0                                   │
│              │ ◀─── [📊 Trace] / key 't'           │
│              │       toggle traceEnabled            │
│              │       add/remove .trace-on class     │
│              │                                      │
│              │ click [⟳ Reset] or key 'r'          │
│              └──────────────────────────────────────┘
```

### 9.3 Panel Architecture

| Panel | DOM element | Updated by |
|-------|-------------|------------|
| Source display | `#source-lines` | `renderSource(source, line, event)` |
| Current Step | `#current-event` | `renderCurrentEvent(event)` |
| Variables | `#variables` | `renderVariables(event)` |
| Call Stack | `#callstack` | `renderCallStack(event)` |
| Console output | `#console-output` | `renderConsole(event)` |
| Step counter | `#step-counter` | `updateUI()` |

All five render functions are called together inside `updateUI()`, which is invoked after every step operation and after the "スコープ別" checkbox changes.

#### renderSource — Sub-expression Highlight

When the current event is an expression node with `event.end` set on the same line:

```js
const s = event.loc.column - 1;    // 0-based start
const e = event.end.column;        // 0-based exclusive end
// Split source line into 3 parts; wrap middle in <span class="src-expr">
```

#### renderVariables — Display Modes

- **Default (scope-all unchecked)**: Traverse the scope chain from innermost outward, merging all variables into one Map (inner wins). Filter out `BUILTIN_NAMES` (23 built-in global names registered by `createGlobalEnv()`) and internal markers (`__type__`, etc.). Displays only user-defined variables.
- **Scope-by-scope (scope-all checked)**: Render each scope frame separately with a header label, including built-in globals.

#### renderCallStack — Argument Values

For each frame, up to 3 arguments are formatted via `formatValue()` and appended as `(arg1, arg2, …)` after the function name. A `…` suffix is shown when there are more than 3 arguments.

### 9.4 formatValue

`formatValue(v, depth)` converts runtime values to HTML with CSS class colour-coding:

| CSS class | Types |
|-----------|-------|
| `.v-num` | number |
| `.v-str` | string (JSON-escaped) |
| `.v-bool` | boolean |
| `.v-null` / `.v-undef` | null / undefined |
| `.v-fn` | JSFunction, JSClass, native function |
| `.v-arr` | Array — shows items up to depth 1, then `Array(n)` |
| `.v-obj` | plain object / JSPromise / `__instance__` |

Depth guard: at depth ≥ 2 objects/arrays are collapsed to `{…}` / `Array(n)` to prevent unbounded output.

### 9.5 Keyboard Shortcuts

Active when `document.activeElement !== sourceEditor` and `dbg !== null`:

| Key | Method |
|-----|--------|
| `n` / Enter | `dbg.stepIn()` |
| `v` | `dbg.stepOver()` |
| `o` | `dbg.stepOut()` |
| `b` | `dbg.stepBack()` |
| `h` (no shift) | `dbg.humanStep()` |
| `H` (shift+h) | `dbg.humanStepBack()` |
| `c` | `dbg.continue()` |
| `r` | `resetDebugger()` |
| `t` | Toggle `traceEnabled` → `updateUI()` |

### 9.6 Inline Trace Table

#### Overview

When `traceEnabled === true`, `renderSource()` appends variable cells and condition cells to each source-line `<div>`, and adds the `.trace-on` class to `#source-display` to switch it into table layout (`display: table`).

#### Pre-computation: `buildCondEventMap()`

Called once in `startDebugger()`. Iterates the human-step index set returned by `dbg._getHumanIndices()` and identifies **condition exit events** as those satisfying all three:

1. `ev.phase === 'exit'`
2. `ev.nodeType` is not in `ALWAYS_EXIT` (VariableDeclaration / AssignmentExpression / UpdateExpression / ReturnStatement / ThrowStatement)
3. `ev.nodeType !== 'CallExpression'`

The condition expression text is extracted by `extractCondText(source, ev.loc, ev.end)`, which slices the source string using the 1-based column fields. Result stored in `condEventMap: Map<traceIndex, condText>`.

#### Per-step State Update: `buildTraceData(cursor)`

Called from `updateUI()`. Performs a single pass over `trace[0..cursor]` and returns:

| Return value | Type | Content |
|-------------|------|---------|
| `lineStates` | `Map<line, {vars, conds}>` | Last snapshot for each line |
| `varNames` | `string[]` | Variable names in order of appearance |
| `condTexts` | `string[]` | Condition texts in order of appearance |
| `changedVars` | `Set<string>` | Names changed from step `cursor-1` → `cursor`; conditions keyed as `'cond:' + condText` |

Variable snapshots are obtained via `getMergedVars(event)` (same logic as `renderVariables` default mode). Values are compared with `JSON.stringify`; on serialisation errors the variable is treated as changed.

#### HTML structure (trace ON)

```html
<!-- Header row -->
<div class="src-line src-trace-hdr">
  <span class="src-num"></span>
  <span class="src-text"></span>
  <span class="trace-vsep"></span>
  <span class="trace-cell-hd">n</span>
  <span class="trace-cell-hd trace-cond-hd">i &lt; n-1</span>
  ...
</div>

<!-- Source line -->
<div class="src-line [active]" data-line="N">
  <span class="src-num">N</span>
  <span class="src-text">...</span>
  <span class="trace-vsep"></span>
  <span class="trace-cell [flash]">5</span>
  <span class="trace-cell cond-cell [flash]">true</span>
  ...
</div>
```

#### CSS Architecture

- `.source-display.trace-on` → `overflow-x: auto`; `#source-lines` set to `display: table`
- `.src-num` → `position: sticky; left: 0` so the line-number column stays visible during horizontal scroll
- `.src-trace-hdr` → `position: sticky; top: 0` so the header row stays visible during vertical scroll
- `.trace-cell.flash` → `@keyframes trace-flash` (yellow → transparent, 0.9 s)
- `.trace-cell.cond-cell.flash` → `@keyframes trace-flash-cond` (purple → transparent, 0.9 s)

---

## 10. Test Design

### 9.1 Test File Layout

| Test file | Subject | Count |
|-----------|---------|-------|
| `src/lexer/lexer.test.js` | Lexer | 50 |
| `src/parser/parser.test.js` | Parser | 42 |
| `src/interpreter/interpreter.test.js` | Interpreter / Recorder | 55 |
| `src/interpreter/debugger.test.js` | JSDebugger | 69 |
| `src/interpreter/virtual-dom.test.js` | VirtualDOM | 58 |
| `src/core/core.test.js` | Shared core (used from another language's evaluator) | 54 |

**Total: 328 tests**

### 9.2 Debugger Test Policy

| Target | What is verified |
|--------|-----------------|
| trace structure | enter/exit count matches, matchIdx cross-linked, value/env correct |
| stepIn | cursor advances by 1, stops at done, enters child nodes |
| stepOver | enter → exit in O(1), skips function body entirely |
| stepOut | jumps to exit where callDepth drops, goes to end at top level |
| stepBack | cursor retreats by 1, no-op at cursor=0, past env is accessible |
| stepBack (deep clone) | object/array mutations are accurately restored |
| getVariables | local vs. all, function-local variable visibility |
| getCallStack | empty at top level, frames accumulate in nested calls |
| continue | runs to end without breakpoints, stops at correct line |
| async/await | async functions return JSPromise, await resolves synchronously |
| humanStep | VariableDeclaration/AssignmentExpression/UpdateExpression surfaced; Literal/Identifier/BinaryExpression skipped |
| humanStep (conditions) | if/while/for condition exits captured with true/false values; all loop iterations captured |
| humanStep (calls) | 3 stops per user-defined call: enter CallExpression (before call), first statement enter (entering body), exit CallExpression (after return); native calls (Math.floor) skipped |
| humanStepBack | retreats to previous human event; no-op at cursor=0 |
| getSourceLine | returns trimmed source text for given line number |

---

## 11. Extension Points

| Feature | Where to extend |
|---------|----------------|
| Regex literals | Add `/pattern/flags` handling to `scanToken()` in Lexer |
| `switch` statement | Add `parseSwitchStatement()` to Parser; add `SwitchStatement` case to `_eval` |
| Module resolution | Add a loader to `import` evaluation that reads and `parse()`s external files |
| Conditional breakpoints | Add `condition: string` to `continue()` argument and evaluate to decide whether to stop |
| Watch expressions | Add `watch(expr: string)` to `JSDebugger` and append evaluated values at each step |
| Generators | Add `function*` / `yield` execution support to interpreter |

---

## 12. Shared Core (src/core/)

Language-independent parts shared with evaluators for other languages (e.g. Python in PyVisualizer). Exported as `js-interpreter/core` (`exports` in `package.json`). The JS parts are subclasses of these; their public names and behavior are unchanged. Background: [ADR-015](adr/ADR-015-shared-core.md).

### 12.1 Parts and their JS subclasses

| Core | Role | JS subclass (what it adds) |
|---|---|---|
| `Recorder(maxSteps, { clone, formatLog, echo })` | Records enter/exit, variable snapshots, call stack, output | `Recorder` (interpreter.js): formatting with `formatLogArg`, echo to the host console, `domSnapshot` via `eventExtras()` |
| `Scope(parent, kind)` | `bindings`, `parent`, `kind`, `define`, snapshots (`snapshot`, `snapshotOwn`, `snapshotFrom`, `snapshotBlocks`; all take a `clone`) | `Environment` (environment.js): `immutables`, `markConst`, `getFunctionScope`, `get`/`set` with TDZ and undefined-variable errors |
| `TraceDebugger({ source, trace, ast, consoleLogs, maxSteps })` | State queries, stepping, humanStep, `static fromTrace()` | `JSDebugger` (debugger.js): runs JS (including DOM mode), `static nodeCategories = JS_NODE_CATEGORIES`, `getEventSequenceSkeleton()` |
| `deepClone(val, seen, hook)` / `createCloner(hook)` | Cloning for snapshots (rules in §4.3) | — |
| `ExecutionError`, `finalizePartialTrace(trace)` | Partial trace on runtime errors | Used by the `JSDebugger` constructor |

`TraceDebugger.fromTrace()` returns an instance of the class it is called on (`JSDebugger.fromTrace()` returns a `JSDebugger`).

### 12.2 Node categories for humanStep (nodeCategories)

The stop rules ①–⑥b of §7.5 are expressed with per-role lists instead of nodeType names.

| Role | Rule | JS (`JS_NODE_CATEGORIES`) |
|---|---|---|
| `stopOnExit` | ① always stop at exit | VariableDeclaration, AssignmentExpression, UpdateExpression, ReturnStatement, ThrowStatement |
| `call` | ② user-defined calls (3 stops) | CallExpression |
| `block` | ② first statement of a function body; excluded in ④⑤ | BlockStatement |
| `branch` | ③ exit of the condition | IfStatement, ConditionalExpression |
| `condLoop` | ④ exit of the condition on every iteration | WhileStatement, DoWhileStatement |
| `forLoop` / `forInit` | ⑤ exits of test/update (excluding init) | ForStatement / VariableDeclaration |
| `exprStmt` | ⑥ exit of an expression statement with no inner stop; ⑥b enter of a failed one | ExpressionStatement |

Other languages give their own nodeTypes via `static nodeCategories` on a subclass. A node the evaluator records on its own (e.g. Python records each loop-variable assignment of `for` as `LoopBinding`) also becomes a stop when listed in `stopOnExit`.

### 12.3 Output fragments (write)

`captureLog(level, args)` still records one entry per line (`{ atIndex, level, text }`). `write(text, level)` records output that may contain newlines as fragments split at each newline, `{ atIndex, level, text, eol }` (a fragment ending mid-line has `eol: false`). `joinConsoleLines(logs)` merges a mixed array into one entry per line (each line's `atIndex` is where the line was completed).

### 12.4 Clone hook

`deepClone(val, seen, hook)` uses the result of `hook(val, clone, seen)` when it is not `undefined`. Use it to keep the markers of per-language mutable values (e.g. arrays with a non-enumerable marker). The hook must call `seen.set(val, newClone)` before cloning children (for cycles). Passing `createCloner(hook)` as the `clone` option of `Recorder` applies it to every snapshot.

