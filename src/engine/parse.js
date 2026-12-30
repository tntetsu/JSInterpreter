/**
 * parse.js — JS のソースを、`@lezer/javascript` で読み、ESTree の AST に組み直す（ADR-101）
 *
 * AST は acorn（ESTree の基準の実装）と同じ形にする（位置の欄を除いて、tests/engine-parse.test.js が比べる）。
 * 位置は今の JS 版・ほかの言語に合わせる：loc = {line（1 始まり）, column（1 始まり）}、
 * end = {line, column（1 始まりの最後の文字）}、range = [始まり, 終わり)（ソースの添字）。
 *
 * `@lezer/javascript`（1.5.x）の読み違いと、その回避（ADR-101 の表）：
 *   1. 分割代入の左辺の配列・オブジェクトの中に、名前しか書けない（`[a[i], a[j]] = …`・`({x: this.x} = o)`）。
 *      → 左辺の中身を空白にして読み（`[      ] = …` は読める）、左辺は式として別に読んでパターンに直す（cover grammar）
 *   2. 前置の演算子を後置の ++／-- より強く結ぶ（`-x++` を `(-x)++` と読む）。→ 木を組み替える
 *   3. 本物が構文エラーにする所を誤りにしない（`-x ** 2`・`a ?? b || c`・閉じていない文字列・async の外の `await x`・ジェネレーターの外の `yield x`）。→ ここで見つける
 *   4. `yield` を前置の演算子と同じ強さで結ぶ（`yield a + b` を `(yield a) + b` と読む）。→ 木を組み替える
 *   5. 引数のかっこのない `new` を弱く結ぶ（`new A + 1` を `new (A + 1)` と読む）。→ 木を組み替える
 *   6. 演算子の被演算子に、かっこのない代入・アロー関数を認める（`a + b = 1` を `a + (b = 1)` と読む）。→ 構文エラーにする
 *   7. `**` を左から結ぶ（`a ** b ** c` を `(a ** b) ** c` と読む）。
 *   8. `let` をいつもキーワードと読む（strict でないスクリプトでは `let = 5`・`console.log(let)` の `let` は名前）。
 *      → 名前として使った `let` を、読む前に同じ長さの名前に置き換える（letAsName）。名前は元のソースから取るので `let` のまま。
 *      strict のコード（"use strict"・クラスの中）では、本物と同じく構文エラーにする
 *   9. 代入の左辺に、名前・プロパティ・分割代入の形しか書けない（`(a) = 1`・`f() = 1`（本物は通す）・`1 = x` を誤りの印にする）。
 *      → 左辺を名前に置き換えて読み直し、左辺は元のソースから式として読んで、本物と同じ規則で確かめる（assignTarget）
 *  10. `await`・`yield` をどこでも演算子と読む（async の外の `await (1)` は本物では呼び出し、ジェネレーターの外の `yield -1` は二項演算）。
 *      → 本物が名前と読む await・yield を、読む前に同じ長さの名前に置き換える（wordsAsNames）。名前は元のソースから取るので await・yield のまま
 *   2・4・5・7 は、演算子の式を「被演算子（前置の演算子付き）と演算子の並び」に平らにし、JS の優先順位の表で組み直す（opExpr）。
 *   被演算子の中（呼び出し・メンバー・リテラル・関数）は Lezer の木をそのまま使う（GoVisualizer の ADR-001 と同じ考え）
 */
import { parser } from '@lezer/javascript';
import { JSSyntaxError, JSUnsupportedError } from './errors.js';

const exprParser = parser.configure({ top: 'SingleExpression' });
const SKIP = new Set(['LineComment', 'BlockComment']);

/** オフセット → 行・桁 */
function positions(src) {
  const starts = [0];
  // 本物（V8）は、\n・\r 単独・\r\n・\u2028・\u2029 を行の区切りに数える（文字列の中の \u2028 も。P2-015）
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\n' || c === '\u2028' || c === '\u2029' || (c === '\r' && src[i + 1] !== '\n')) starts.push(i + 1);
  }
  const lineOf = off => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
    return lo;
  };
  return {
    loc(off) { const l = lineOf(off); return { line: l + 1, column: off - starts[l] + 1 }; },
    end(to) { const off = Math.max(0, to - 1); const l = lineOf(off); return { line: l + 1, column: off - starts[l] + 1 }; },
  };
}

/** 改行以外を空白にする（行・桁を変えずに消す） */
const blank = s => s.replace(/[^\n\r]/g, ' ');

/** 最初の誤りのノード */
function firstError(tree) {
  let err = null;
  tree.iterate({ enter(n) { if (err) return false; if (n.type.isError) { err = n.node; return false; } } });
  return err;
}

/** source の中にない、長さ len（3 以上）の名前（回避 8・10 の置き換えに使う） */
function placeholder(source, len = 3) {
  const cs = ['$', '_', 'l', 'L'];
  const names = ['$', '_'].flatMap(a => cs.flatMap(b => cs.map(c => (a + b + c).padEnd(len, '_'))));
  return names.find(name => !source.includes(name)) ?? '$'.repeat(len);   // 32 個がすべてソースにあることは、まずない
}

/** let の次の、空白・コメントを飛ばした文字の位置 */
function nextToken(src, p) {
  for (;;) {
    while (p < src.length && /\s/.test(src[p])) p++;
    if (src.startsWith('//', p)) { while (p < src.length && src[p] !== '\n') p++; continue; }
    if (src.startsWith('/*', p)) { const e = src.indexOf('*/', p + 2); p = e < 0 ? src.length : e + 2; continue; }
    return p;
  }
}

/** let の語が、コードでない所（文字列・コメント・正規表現）か、プロパティの名前・ラベルの中にあるか */
const NOT_CODE = new Set(['String', 'TemplateString', 'LineComment', 'BlockComment', 'RegExp', 'PropertyName', 'PropertyDefinition', 'Label']);

/**
 * P2-024：エスケープで書いた `let`（`l\u0065t`）の位置。本物（V8）は、エスケープで書いた let をいつも名前と読む（`l\u0065t x = 1` は x で止める）。
 * identEscapes が名前を `let` に置き換えるので、parse がその位置をここに入れ、letAsName などが名前として扱う（parse は同期なので、呼び出しの間だけ使う）
 */
let escapedLets = new Set();
/** P2-110：エスケープで書いた `static`（`st\u0061tic`）の位置。本物は修飾と読まず、名前と読む（改行の後に要素を続けない） */
let escapedStatics = new Set();
/** P5-005：エスケープで書いた `yield`（`y\u0069eld`）の位置。ジェネレーターの中の式の所では、本物がキーワードのエスケープとして止める */
let escapedYields = new Set();

/** let を宣言のキーワードとして読める所（文の始まり・for の見出し） */
const DECL = new Set(['VariableDeclaration', 'ForSpec', 'ForInSpec', 'ForOfSpec']);

/**
 * 回避 8：名前として使った `let` を、同じ長さの名前に置き換えたソースを返す。
 * Lezer が `let` のキーワードと読んだ所は、次が名前（in・instanceof を除く）・[・{ なら宣言（本物と同じ。`let` と次の
 * 名前の間の改行は関係ない）、そうでなければ名前。Lezer が宣言でない所（誤りの印（⚠）の中など）に置いた `let` も名前
 * （`f(let, 1)` は JSX と読み違える）
 */
function letAsName(source) {
  let src = source;
  const name = placeholder(source);
  for (let round = 0; round < 20; round++) {
    const tree = parser.parse(src);
    const at = [];
    for (const m of src.matchAll(/(?<![\w$.\u0080-\uffff])let(?![\w$\u0080-\uffff])/g)) {
      const n = tree.resolveInner(m.index + 1, 0);
      let code = true;
      for (let a = n; a && a.name !== 'Interpolation'; a = a.parent) {
        if (!NOT_CODE.has(a.name)) continue;
        // `${let}`：Lezer は閉じていない ${ の中を、テンプレートの文字と読むことがある
        const p = m.index;
        if (a.name === 'TemplateString' && a.getChildren('Interpolation').some(c => c.from <= p && (p < c.to || c.lastChild?.name !== 'InterpolationEnd'))) break;
        code = false;
        break;
      }
      if (!code) continue;
      const head = src.slice(0, m.index).replace(/\/\/[^\n]*$/gm, '');
      const before = /([\w$]+|\S)\s*$/.exec(head)?.[1];
      // P2-009：1 つの文の所（if・ループ・with・ラベルの後）と、中身が式のアロー関数（`=>` の後）の let は名前（本物（V8）と同じ）。
      // 宣言を書いた形（`if (a) let x`）は、singleStatement が本物と同じ文面で止める
      if (n.name === 'let' && !escapedLets.has(m.index) && DECL.has(n.parent?.name) && before !== 'extends' && !/=>\s*$/.test(head) && !inSlot(n.parent)) {
        const p = nextToken(src, m.index + 3);
        const word = /^[A-Za-z_$\u0080-\uffff][\w$\u0080-\uffff]*/.exec(src.slice(p))?.[0];
        if ((word && word !== 'in' && word !== 'instanceof') || src[p] === '[' || src[p] === '{') continue;
      }
      at.push(m.index);
    }
    if (!at.length) return src;
    for (const p of at) src = src.slice(0, p) + name + src.slice(p + 3);
  }
  /* c8 ignore next */
  return src;
}

/** 1 つの文だけを書く所（中身）を持つ文 */
const SLOT_PARENT = new Set(['IfStatement', 'WhileStatement', 'DoStatement', 'ForStatement', 'WithStatement', 'LabeledStatement']);

/** 文 s が、if・ループ・with・ラベルの中身（1 つの文の所）か */
const inSlot = s => SLOT_PARENT.has(s.parent?.name) && s.type.is('Statement');

/**
 * P2-009：本物（V8）が、1 つの文の所の `let` の後に来ると宣言と見なす字。`[` は行が変わっても、`{` と名前は同じ行のときだけ。
 * 名前は、V8 が別の字句にする語（予約語・async・await・yield・let・of・get・set・static・using・strict の予約語など）を除く
 * （それらは let を名前と読み、次の字で止める。今はふつうの Unexpected token などにする）
 */
const NOT_IDENT = new Set(['async', 'await', 'yield', 'let', 'of', 'get', 'set', 'static', 'using', 'enum', 'implements', 'interface', 'package', 'private', 'protected', 'public',
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import',
  'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with']);

/** 代入の演算子（`==`・`=>` は除く） */
const ASSIGN_OP = /^(?:=(?![=>])|\+=|-=|\*\*=|\*=|\/=|%=|<<=|>>>=|>>=|&&=|\|\|=|\?\?=|&=|\|=|\^=)/;
/** 代入の左辺を探すとき、そこで上に登るのをやめる式（右の被演算子に代入を書ける） */
const RIGHT_ASSIGN = new Set(['AssignmentExpression', 'ArrowFunction', 'ConditionalExpression', 'YieldExpression']);

/**
 * 回避 9：Lezer が代入の左辺に書けないとして、代入の演算子で誤りにした左辺（`1 = x`・`(a) = 1`・`f() += 1`・`x++ = 1`）の範囲。
 * 本物（V8）は、かっこを外して名前・プロパティ・（論理代入でなければ）呼び出しなら通し、それ以外は `Invalid left-hand side in assignment`
 */
function assignLhs(tree, src, err) {
  let q = err.from;
  while (q < src.length && /\s/.test(src[q])) q++;
  if (!ASSIGN_OP.test(src.slice(q))) return null;
  let p = q;
  while (p > 0 && /\s/.test(src[p - 1])) p--;
  const isLhs = n => n.type.is('Expression') || n.name === 'ArrayPattern' || n.name === 'ObjectPattern';
  let n = tree.resolveInner(p, -1);
  while (n && n.to === p && !isLhs(n)) n = n.parent;
  if (!n || n.to !== p) return null;
  while (n.parent.to === p && n.parent.type.is('Expression') && !RIGHT_ASSIGN.has(n.parent.name)) n = n.parent;
  // `if (x) = 1` などの文の見出しのかっこは、左辺ではない
  if (/Statement$/.test(n.parent.name) && n.parent.name !== 'ExpressionStatement') return null;
  return n;
}

/**
 * 左辺を、同じ長さの名前にする。左辺の中の改行は、名前の後ろ（代入の演算子の前。改行があっても文は続く）に寄せる
 * （Lezer は、かっこで囲んだ左辺も読めない）
 */
function maskLhs(s) {
  const breaks = s.replace(/[^\n\r]/g, '');
  return '$'.repeat(s.length - breaks.length) + breaks;
}

/**
 * 回避 1：分割代入の左辺を空白にして読み直す。左辺の範囲（covers）と、読めた木を返す。
 * 回避 9：Lezer が読めない代入の左辺は名前に置き換えて読み直し、範囲を targets に入れる
 */
function parseWithCovers(source, p = parser) {
  let src = letAsName(source);
  if (p === parser) src = wordsAsNames(src);
  // named：名前と読む await・yield を置き換えたソース（左辺を式として読み直すときに使う。回避 10）
  const named = src;
  const covers = new Map(), targets = new Map(), forLefts = new Set();
  for (;;) {
    const tree = p.parse(src);
    const err = firstError(tree);
    // P2-109：後置の ++／-- の後の呼び出し・メンバー・テンプレート。改行があれば「;」を補って読み直し、なければ次の字句で止める
    const tail = p === parser ? postfixTail(tree, src, err?.from ?? Infinity) ?? dotsAfterValue(src, err) : null;
    if (tail?.semi === null) return { tree, src, named, covers, targets, forLefts, err: { from: tail.next, postfix: true, argEnd: tail.argEnd, templateEnd: tail.templateEnd } };
    if (tail) { src = tail.src; continue; }
    // P2-110：クラスの `static` の後の改行は、要素を終えない。間を空白にして、次の要素の修飾として読み直す
    const st = p === parser ? staticBreak(tree, src, err?.from ?? Infinity) : null;
    if (st !== null) { src = st; continue; }
    if (!err) return { tree, src, named, covers, targets, forLefts };
    const eq = err.firstChild;
    let lhs = null;
    if (eq?.name === 'Equals') {
      let q = eq.from;
      while (q > 0 && /\s/.test(src[q - 1])) q--;
      lhs = tree.resolveInner(q, -1);
      while (lhs && !(lhs.to === q && (lhs.name === 'ArrayExpression' || lhs.name === 'ObjectExpression'))) lhs = lhs.parent;
    }
    if (lhs && !covers.has(lhs.from)) {
      covers.set(lhs.from, lhs.to);
      src = src.slice(0, lhs.from + 1) + blank(src.slice(lhs.from + 1, lhs.to - 1)) + src.slice(lhs.to - 1);
      continue;
    }
    const t = assignLhs(tree, src, err) ?? forLhs(tree, src, err);
    if (!t || targets.has(t.from)) return { tree, src, named, covers, targets, forLefts, err };
    targets.set(t.from, t.to);
    if (t.forLeft) forLefts.add(t.from);
    src = src.slice(0, t.from) + maskLhs(src.slice(t.from, t.to)) + src.slice(t.to);
  }
}

/** P2-109：後置の ++／-- のすぐ後に続けられる形（Lezer は `x++()` を呼び出しと読む） */
const POSTFIX_TAIL = new Set(['CallExpression', 'MemberExpression', 'TaggedTemplateExpression']);
/**
 * XR-073：本文が { } のアロー関数のすぐ後に、Lezer が続けて読む形（呼び出し・メンバー・テンプレートのほか、二項演算子・条件演算子・後置の ++／--）。
 * 本物の文法では、本文が { } のアロー関数は代入式の終わりで、( ) で囲まない限り、どの演算の左にもならない
 */
const ARROW_TAIL = new Set([...POSTFIX_TAIL, 'BinaryExpression', 'ConditionalExpression', 'PostfixExpression']);
const isBlockArrow = n => n?.name === 'ArrowFunction' && n.lastChild?.name === 'Block';
/** P2-109：文の区切り（ここより上は見ない）と、中で自動挿入しないかっこ・見出し */
const STATEMENT_END = /Statement$|Declaration$|^(?:Script|Block|ClassBody)$/;
const BRACKETED = new Set(['ParenthesizedExpression', 'ArrayExpression', 'ObjectExpression', 'ForSpec', 'ForInSpec', 'ForOfSpec', 'TemplateString', 'MemberExpression', 'ParamList']);

/**
 * P2-109：後置の ++／-- の式を、呼び出し・メンバー・タグ付きテンプレートの頭にしている所（limit より前の最初のもの）。
 * 本物（V8）は後置の式の後に (・.・[・?.・テンプレートを続けない：間に改行があれば、そこで文を終える（セミコロンの自動挿入。
 * `x++\n(1)` は `x++; (1)`）。改行がない・for の見出しの中（自動挿入しない）なら、次の字句で止める（`x++()` は Unexpected token '('）。
 * { next, semi: null, argEnd?, templateEnd? } か、「;」を補ったソース { semi, src }。補う所は間の最初の空白（なければ最初のコメントを空白にして、その頭）
 */
function postfixTail(tree, src, limit, within = null) {
  let found = null;
  tree.iterate({
    from: within?.from, to: within?.to,
    enter(n) {
      if (found || n.from >= limit) return false;
      if (within && (n.from < within.from || n.to > within.to)) return;
      // `x => { } = 1`・`x => { } => 1`：Lezer は、アロー関数のすぐ後の代入の演算子・「=>」を誤りの節にする。本物はその字句で止める
      if (isBlockArrow(n.node) && limit >= n.to && limit !== Infinity && !(within && n.from === within.from && n.to === within.to)) {
        const next = nextToken(src, n.to);
        const op = /^(?:=>|=(?!=)|[-+*/%&|^]=|\*\*=|<<=|>>>?=|&&=|\|\|=|\?\?=)/.exec(src.slice(next));
        if (op && limit <= next + op[0].length && nextToken(src, limit) >= next) {
          found = postfixTail(tree, src, limit, n.node) ? null : { head: n.node, next, tail: null };
          if (found) return false;
        }
      }
      const head = n.node.firstChild;
      const arrow = isBlockArrow(head);
      if (arrow ? !ARROW_TAIL.has(n.name) : !POSTFIX_TAIL.has(n.name) || head?.name !== 'PostfixExpression') return;
      const op = head.lastChild;
      if (!arrow && !['++', '--'].includes(src.slice(op.from, op.to))) return;
      const next = nextToken(src, head.to);
      // 本文が { } のアロー関数は、中にも同じ形があるかもしれない（`x => { y++() }(1)` は、本物が中の ( で先に止める）
      const inside = arrow ? postfixTail(tree, src, limit, head) : null;
      if (inside) found = { inside };
      else if (next < limit) found = { head, next, tail: arrow ? ARROW_TAIL : POSTFIX_TAIL };
      return false;
    },
  });
  if (!found) return null;
  if (found.inside) return found.inside;
  const { head, next, tail } = found;
  // 文まで上る。後置の式が式の右の端でない（`a ? x++() : b`）・かっこの中なら、自動挿入しない。
  // 引数の右の端（`f(x++())`・`f(() => x++\n(1))`）なら、本物は引数の終わりの所で missing ) after argument list
  // tail が null（アロー関数のすぐ後の代入の演算子・「=>」）は、後ろの形がない：改行があっても補わず、その字句か、引数・${ } の終わりで止める
  let t = tail ? head.parent : head;
  // `x++\n[0]()` は、呼び出しの並び全体が後ろ。`x++\n[a] = [1]` は、後ろが代入の左辺
  while (tail && (tail.has(t.parent?.name) || t.parent?.name === 'AssignmentExpression') && t.parent.firstChild.from === t.from) t = t.parent;
  const { end, stop } = stopBefore(t, head.to, next);
  if (stop) return stop;
  if (!tail || !end || !NEWLINE.test(src.slice(head.to, next))) return { next, semi: null };
  // 間に改行があるので、空白か、改行を含むコメントに必ず出会う（空白でない字はコメントの頭だけ）
  let at = head.to;
  for (;;) {
    if (/\s/.test(src[at])) break;
    if (src.startsWith('//', at)) { while (!NEWLINE.test(src[at])) at++; break; }
    const end = src.indexOf('*/', at + 2) + 2;
    if (NEWLINE.test(src.slice(at, end))) { src = src.slice(0, at) + blank(src.slice(at, end)) + src.slice(end); break; }
    at = end;
  }
  return { semi: at, src: src.slice(0, at) + ';' + src.slice(at + 1) };
}

/**
 * 式 t の後に、続けられない字句（next）が来たときの止め方。headTo は、本物がそこまでを式と読む所の終わり。
 * 引数の右の端（`f(x++())`）・${ } の中の右の端（`${x++()}`）なら stop（本物は、その終わりの所で missing ) after argument list・Missing } in template expression）。
 * end は、t が文の右の端か（かっこの中・式の途中なら false）
 */
function stopBefore(t, headTo, next) {
  let end = true;
  // 右の端か：後ろに兄弟がない（Lezer が後ろに置いた誤りの節は数えない。`x => { }\n(a) => 2` は、補って読み直せば通る）
  // 演算の左・「,」の区切りなら、後ろは続きの字句（`f(a ...b + 1)`・`f(a ...b = 1)`・`x++\n(1) + 2`）なので、右の端と同じ
  const last = c => {
    if (c.parent.name === 'SequenceExpression' || (/^(?:Binary|Conditional|Assignment)Expression$/.test(c.parent.name) && c.parent.firstChild.from === c.from)) return true;
    for (let s = c.nextSibling; s; s = s.nextSibling) if (!s.type.isError) return false;
    return true;
  };
  // for の見出しの中の宣言（`for (let a = x++\n(1);;)`）は文の区切りにしない（見出しの中は自動挿入しない）
  const top = a => STATEMENT_END.test(a.name) && !/^For\w*Spec$/.test(a.parent?.name ?? '');
  for (let c = t, a = t.parent; a && !top(a); c = a, a = a.parent) {
    if (a.name === 'ArgList') return { end, stop: end ? { next, semi: null, argEnd: headTo } : { next, semi: null } };
    if (a.name === 'Interpolation') return { end, stop: end ? { next, semi: null, templateEnd: headTo } : { next, semi: null } };
    if (BRACKETED.has(a.name) || !last(c)) end = false;
  }
  return { end, stop: null };
}

/**
 * XR-078：値の後の `...`（`[1 ...b]`・`f(a ...b)`）。Lezer は `.` が 3 つ続くメンバーと読み、2 つ目の「.」を誤りにする。
 * 本物は `...` を 1 つの字句と読み、その頭で止める。err がその誤りなら postfixTail と同じ形、違えば null
 */
function dotsAfterValue(src, err) {
  const dot = err?.prevSibling;
  if (err?.parent.name !== 'MemberExpression' || dot?.name !== '.' || !src.startsWith('...', dot.from)) return null;
  const head = err.parent.firstChild;
  let t = err.parent;
  while (POSTFIX_TAIL.has(t.parent.name) && t.parent.firstChild.from === t.from) t = t.parent;
  return stopBefore(t, head.to, dot.from).stop ?? { next: dot.from, semi: null };
}

/**
 * P2-110：クラスの中の、`static` だけの要素（Lezer が改行の所で「;」を補って、`static` という名前のフィールドにしたもの）のうち、limit より前の最初のもの。
 * 本物（V8）は `static` の後に改行があっても要素を続ける（`static\n m() {}` は静的なメソッド。`static\n x = 1` は静的なフィールド）。
 * 次の要素がない・「;」なら、本物も `static` という名前のフィールド。`static\n = 1`・`static\n {}`・`static\n () {}` は Lezer も 1 つの要素に読む。
 * 間（空白・コメント）をすべて空白にしたソース（同じ長さ。行・列は変わらない）を返す。なければ null
 */
const COMMENT = new Set(['LineComment', 'BlockComment']);
function staticBreak(tree, src, limit) {
  let found = null;
  tree.iterate({
    enter(n) {
      if (found !== null || n.from >= limit) return false;
      if (n.name !== 'PropertyDeclaration') return;
      // コメントは、Lezer が要素の中にも、要素の間にも置く
      const skip = c => { while (c && COMMENT.has(c.name)) c = c.nextSibling; return c; };
      const key = n.node.firstChild;
      const next = skip(n.node.nextSibling);
      if (key?.name === 'PropertyDefinition' && !skip(key.nextSibling) && src.slice(key.from, key.to) === 'static' && !escapedStatics.has(key.from)
        && next && next.name !== ';' && next.name !== '}' && next.from < limit && NEWLINE.test(src.slice(key.to, next.from))) found = [key.to, next.from];
    },
  });
  if (found === null) return null;
  const [from, to] = found;
  return src.slice(0, from) + ' '.repeat(to - from) + src.slice(to);
}

/**
 * P2-014：Lezer が for の見出しで誤りにした、for-in・for-of の左辺（`for (1 of a)`・`for (f() in a)`・`for ((a) of b)`）の範囲 { from, to, forLeft }。
 * 本物（V8）は、見出しの「(」の後の、かっこの外の最初の in・of までを左辺にする。宣言（let・const・var）は、ここでは扱わない。
 * P2-023：Lezer が分割の形と読めない `[`・`{` の左辺（`for ([1] of b)`・`for ([a.b] of c)`）も、ここで拾う（変換で分割の形に直す）
 */
function forLhs(tree, src, err) {
  let spec = err.parent;
  while (spec && spec.name !== 'ForSpec') spec = spec.parent;
  if (!spec) return null;
  const open = spec.firstChild;
  if (open?.name !== '(' || open.nextSibling?.name === 'VariableDeclaration') return null;
  const leaves = [];
  tree.iterate({
    from: open.to,
    enter(n) {
      if (n.from < open.to) return;
      if (n.name === 'TemplateString' || (!n.node.firstChild && n.to > n.from)) { leaves.push(n.node); return false; }
    },
  });
  let depth = 0;
  for (let i = 0; i < leaves.length; i++) {
    // Lezer は、誤りの近くの葉に後ろの空白を含めることがある
    const t = src.slice(leaves[i].from, leaves[i].to).trimEnd();
    if (t.length === 1 && '([{'.includes(t)) depth++;
    else if (t.length === 1 && ')]}'.includes(t) && --depth < 0) return null;
    else if (depth === 0 && i > 0 && (t === 'in' || t === 'of')) {
      let to = leaves[i].from;
      while (/\s/.test(src[to - 1])) to--;
      return { from: leaves[0].from, to, forLeft: true };
    }
  }
  return null;
}

/**
 * P2-023：for-of（for await でない）の左辺の、かっこのない async（名前そのもの）・let で始まる式（`for (async of a)`・`for (let.x of a)`）。
 * 本物（V8）は左辺の所で誤りにする（for-in・`(async)`・`async.x` は通す）。spec は ForOfSpec の候補、left はその左辺。{ at, ja, en } か null
 */
function forOfLeftWord(spec, left, src) {
  if (spec.name !== 'ForOfSpec' || spec.prevSibling?.name === 'await' || !left || ['let', 'const', 'var'].includes(left.name)) return null;
  if (left.name === 'VariableName' && src.slice(left.from, left.to) === 'async') {
    return { at: left.from, ja: 'for-of の左には、かっこで囲まない async は書けません（名前を変えるか、(async) と書きます）', en: "The left-hand side of a for-of loop may not be 'async'." };
  }
  if (/^let(?![\p{ID_Continue}$\u200c\u200d])/u.test(src.slice(left.from)) && !escapedLets.has(left.from)) {
    return { at: left.from, ja: 'for-of の左には、let で始まる式は書けません（let は宣言と読まれます。名前を変えるか、かっこで囲みます）', en: "The left-hand side of a for-of loop may not start with 'let'." };
  }
  return null;
}

/**
 * P2-023：Lezer が誤りにした所（upTo）より前の、for-of の左辺の async・let と、「...」が最後でない分割の形（最初の 1 つ）。
 * （`for (let.x of a) +;`・`let [...a, b] = c; +;` は、本物が左辺の所で止める）
 */
function forOfLeftWords(tree, src, upTo) {
  let found = null;
  tree.iterate({
    to: upTo,
    enter(n) {
      if (found !== null) return false;
      let bad = null;
      if (n.name === 'ForOfSpec') bad = forOfLeftWord(n.node, n.node.firstChild?.nextSibling, src);
      else if (n.name === 'ArrayPattern' || n.name === 'ObjectPattern') {
        const at = restNotLast(n.node);
        if (at !== null) bad = { at, ja: REST_LAST_JA, en: 'Rest element must be last element' };
      }
      if (bad && bad.at < upTo) found = bad;
    },
  });
  return found;
}

/** P2-023：Lezer の分割の形（ArrayPattern・ObjectPattern）で、「...」の後に要素か「,」があれば、その「...」の位置（なければ null） */
function restNotLast(n) {
  const list = [];
  for (let c = n.firstChild?.nextSibling; c && c.nextSibling; c = c.nextSibling) list.push(c);
  const i = list.findIndex(c => c.name === 'Spread' || (c.name === 'PatternProperty' && c.firstChild?.name === 'Spread'));
  return i >= 0 && list.slice(i).some(c => c.name === ',') ? list[i].from : null;
}

/** P2-023：分割の形の「...」が最後でない */
const REST_LAST_JA = '分割の形の「...」（残りをまとめる所）は、いちばん最後に書きます（後ろに要素も「,」も書けません）';

/** P2-005：値のない const（`for (const x of a)` の名前は、宣言の直下でないので当たらない） */
const CONST_INIT_JA = 'const で宣言する名前には、「=」で値を入れます（const の変数には、後から値を入れられません）';
const CONST_INIT_EN = 'Missing initializer in const declaration';
/** P2-017：値のない分割の宣言（`let [a];`。`for (const [a] of b)` の形は、宣言の直下でないので当たらない） */
const DESTRUCT_INIT_JA = '分割の形（[ ] や { }）で宣言するときは、「=」で分ける元の値を入れます（例：let [a, b] = 配列;）';
const DESTRUCT_INIT_EN = 'Missing initializer in destructuring declaration';

/**
 * P2-005・P2-017：Lezer が誤りにした所（upTo）より前の、値のない const の名前・値のない分割の形（なければ null）。
 * 本物は、const の名前・分割の形の次が `=` でなければ、そこで止める（`const x 1` も Missing initializer in const declaration）。
 * at は誤りを出す所（名前・形の始まり）、cut はそこまでに出会うほかの誤りを先に出す境（分割の形は、形の中の誤り（`let a; let [a]`）が先）
 */
function constWithoutInit(tree, src, upTo) {
  let found = null;
  tree.iterate({
    to: upTo,
    enter(n) {
      if (found !== null) return false;
      if (n.name !== 'VariableDeclaration') return;
      const isConst = n.node.firstChild?.name === 'const';
      for (let c = n.node.firstChild; c; c = c.nextSibling) {
        const pattern = c.name === 'ArrayPattern' || c.name === 'ObjectPattern';
        if (!(pattern || (isConst && c.name === 'VariableDefinition')) || c.to > upTo) continue;
        if (/^=(?![=>])/.test(src.slice(nextToken(src, c.to)))) continue;
        found = pattern ? { at: c.from, cut: c.to, ja: DESTRUCT_INIT_JA, en: DESTRUCT_INIT_EN } : { at: c.from, cut: c.from, ja: CONST_INIT_JA, en: CONST_INIT_EN };
        break;
      }
    },
  });
  return found;
}

/** P2-006：同じ名前の宣言 */
const redeclaredJa = name => `「${name}」は、同じ範囲ですでに宣言されています（let・const・class では、同じ名前を 2 回宣言できません。別の名前にするか、2 回目は「=」で代入します）`;
const redeclaredEn = name => `Identifier '${name}' has already been declared`;
/** P2-018：引数どうしの重なり */
const DUP_PARAM_JA = name => `引数の名前「${name}」が 2 回あります（アロー関数・メソッド・strict の関数・既定値や分割や残りの引数を使う関数では、引数の名前を重ねられません。別の名前にします）`;
const DUP_PARAM_EN = 'Duplicate parameter name not allowed in this context';
/** redeclared の結果の構文エラー */
const redeclaredError = (r, pm) => r.dup ? new JSSyntaxError(DUP_PARAM_JA(r.name), pm.loc(r.at), DUP_PARAM_EN)
  : new JSSyntaxError(redeclaredJa(r.name), pm.loc(r.at), redeclaredEn(r.name));

/** 宣言の名前を集めるときに下りる、分割の形（既定値の式の中の関数の名前などは集めない） */
const BINDING = new Set(['ArrayPattern', 'ObjectPattern', 'PatternProperty']);
/** 宣言のキーワード */
const DECL_KW = new Set(['let', 'const', 'var']);

/** n（名前か分割の形）が宣言する名前のノード */
function bindingNames(n, out = []) {
  if (n.name === 'VariableDefinition') out.push(n);
  else if (BINDING.has(n.name)) for (let c = n.firstChild; c; c = c.nextSibling) bindingNames(c, out);
  return out;
}

/** 文の並びの先頭に "use strict" があるか（Lezer の木。Converter.useStrict と同じ規則） */
function treeUseStrict(first, src) {
  for (let s = first; s; s = s.nextSibling) {
    if (SKIP.has(s.name) || s.name === 'Hashbang' || s.name === '{') continue;
    const str = s.firstChild;
    if (s.name !== 'ExpressionStatement' || str?.name !== 'String' || !(!str.nextSibling || str.nextSibling.name === ';')) return false;
    if (src.slice(str.from + 1, str.to - 1) === 'use strict') return true;
  }
  return false;
}

/**
 * P2-006：Lezer が誤りにした所（upTo）より前の、同じ範囲で 2 回宣言した名前（2 回目の名前の位置と名前。なければ null）。
 * 本物（V8・strict でないスクリプト）の規則：
 *   - 1 つのブロック（関数の中身・スクリプト全体・switch の中身・for の見出し）の中で、let・const・class の名前は、ほかのどの宣言とも重ねられない
 *   - var は、関数の中身まで上がる途中のブロックの let・const・class・ブロックの中の function と重ねられない（var どうしは通す）
 *   - 関数の中身・スクリプトのいちばん外の function は var と同じ（function どうし・var・引数と重ねてよい）。ブロックの中の function は let と同じ
 *     （ただし strict でなければ、ふつうの function どうしは重ねてよい）
 *   - 関数の中身の let・const・class は引数と重ねられない。catch の中身の let などは catch の引数と重ねられない（var は、引数が分割の形のときだけ）
 *   - for (let i …) の見出しの名前は、本体の var と重ねられない（本体のブロックの let は別の範囲）
 * P2-018：引数どうしの重なり（`(a, a) => 1`）も見る（文面は別。dup を付けて返す）。本物（V8）は、アロー関数・メソッド（クラス・オブジェクトの。constructor・get・set も）・
 * strict の関数・単純でない引数の並び（既定値・分割・残りの引数のどれかがある）で、2 回目の名前を誤りにする（strict でない、単純な引数の並びの function・async function・ジェネレーターは通す）
 */
function redeclared(tree, src, upTo = Infinity) {
  const name = n => src.slice(n.from, n.to);
  const scope = (parent, fn, strict) => ({ parent, fn, strict, names: new Map(), vars: new Set() });
  let found = null;
  const report = (n, dup = false) => { if (found === null && n.from < upTo) found = { at: n.from, name: name(n), dup }; };

  /** kind：lex（let・const・class）・fn（関数の中身の function）・blockFn（ブロックの中の function。plain はふつうの function か）・param・catch・catchPattern */
  function declare(s, n, kind, plain = false) {
    const id = name(n);
    if (kind === 'var') {
      for (let t = s; ; t = t.parent) {
        const had = t.names.get(id);
        if (had && (had.kind === 'lex' || had.kind === 'blockFn' || had.kind === 'catchPattern')) return report(n);
        t.vars.add(id);
        if (t.fn) return;
      }
    }
    const had = s.names.get(id);
    if (had) {
      const ok = (kind === 'fn' && (had.kind === 'fn' || had.kind === 'param'))
        || (kind === 'blockFn' && had.kind === 'blockFn' && plain && had.plain && !s.strict)
        || kind === 'param';
      if (!ok) return report(n);
    } else if (s.vars.has(id) && kind !== 'fn') return report(n);
    if (!had || had.kind !== 'param') s.names.set(id, { kind, plain });
  }

  function declareAll(s, n, kind) { for (const d of bindingNames(n)) declare(s, d, kind); }

  /** 関数（引数の並びと中身）。中身の Block の文は、引数と同じ範囲に置く */
  function func(n, s) {
    let body = null, params = null;
    for (let c = n.firstChild; c; c = c.nextSibling) { if (c.name === 'ParamList') params = c; else if (c.name === 'Block') body = c; }
    const f = scope(s, true, s.strict || (body !== null && treeUseStrict(body.firstChild, src)));
    // P2-018：引数の名前を重ねられないか（アロー関数・メソッド・strict・単純でない引数の並び）
    let simple = true;
    for (let c = params?.firstChild; c; c = c.nextSibling) if (c.name === 'Equals' || c.name === 'Spread' || BINDING.has(c.name)) simple = false;
    const unique = f.strict || !simple || n.name !== 'FunctionDeclaration' && n.name !== 'FunctionExpression';
    const seen = new Set();
    for (let c = params?.firstChild; c; c = c.nextSibling) {
      if (c.name === 'VariableDefinition' || BINDING.has(c.name)) {
        for (const d of bindingNames(c)) {
          if (unique && seen.has(name(d))) report(d, true);
          seen.add(name(d));
        }
        declareAll(f, c, 'param');
      }
      walk(c, f);   // 既定値の式
    }
    if (body) children(body, f);
    else for (let c = params?.nextSibling; c; c = c.nextSibling) walk(c, f);   // 式の中身のアロー関数
  }

  function children(n, s) { for (let c = n.firstChild; c; c = c.nextSibling) walk(c, s); }

  function walk(n, s) {
    if (found !== null || n.from >= upTo) return;
    switch (n.name) {
      case 'VariableDeclaration': {
        const kw = n.firstChild;
        if (!DECL_KW.has(kw?.name)) return children(n, s);
        for (let c = kw.nextSibling; c; c = c.nextSibling) {
          if (c.name === 'VariableDefinition' || BINDING.has(c.name)) declareAll(s, c, kw.name === 'var' ? 'var' : 'lex');
          else walk(c, s);
        }
        return;
      }
      case 'ForInSpec': case 'ForOfSpec': {
        let kind = null;
        for (let c = n.firstChild; c; c = c.nextSibling) {
          if (DECL_KW.has(c.name)) kind = c.name === 'var' ? 'var' : 'lex';
          else if (kind && (c.name === 'VariableDefinition' || BINDING.has(c.name))) { declareAll(s, c, kind); kind = null; }
          else walk(c, s);
        }
        return;
      }
      case 'FunctionDeclaration': {
        const id = n.getChild('VariableDefinition');
        const plain = !n.getChild('async') && !n.getChild('Star');
        if (id) declare(s, id, s.fn ? 'fn' : 'blockFn', plain);
        return func(n, s);
      }
      case 'FunctionExpression': case 'ArrowFunction': case 'MethodDeclaration': return func(n, s);
      case 'Property': return n.getChild('ParamList') ? func(n, s) : children(n, s);
      case 'ClassDeclaration': case 'ClassExpression': {
        const id = n.getChild('VariableDefinition');
        if (id && n.name === 'ClassDeclaration') declare(s, id, 'lex');
        return children(n, scope(s, false, true));
      }
      case 'StaticBlock': return children(n.getChild('Block') ?? n, scope(s, true, s.strict));
      case 'Block': return children(n, scope(s, false, s.strict));
      case 'ForStatement': case 'SwitchBody': return children(n, scope(s, false, s.strict));
      case 'CatchClause': {
        const c = scope(s, false, s.strict);
        for (let k = n.firstChild; k; k = k.nextSibling) {
          if (k.name === 'VariableDefinition') declare(c, k, 'catch');
          else if (BINDING.has(k.name)) declareAll(c, k, 'catchPattern');
          else if (k.name === 'Block') children(k, c);
        }
        return;
      }
      default: return children(n, s);
    }
  }

  const top = tree.topNode;
  children(top, scope(null, true, treeUseStrict(top.firstChild, src)));
  return found;
}

/** P2-007：使えない所の break・continue・return、ないラベル */
const JUMP = {
  break: ['break は、ループ（for・while・do）か switch の中でだけ使えます（関数の中から、外のループは抜けられません）', 'Illegal break statement'],
  continue: ['continue は、ループ（for・while・do）の中でだけ使えます（関数の中から、外のループには戻れません）', 'Illegal continue statement: no surrounding iteration statement'],
  return: ['return は、関数の中でだけ使えます', 'Illegal return statement'],
  undefinedLabel: name => [`ラベル「${name}」が見つかりません（break・continue に書けるのは、その文を囲む文に付けたラベルだけです）`, `Undefined label '${name}'`],
  notLoop: name => [`ラベル「${name}」はループに付いていません（continue に書けるのは、for・while・do に付けたラベルだけです）`,
    `Illegal continue statement: '${name}' does not denote an iteration statement`],
  duplicateLabel: name => [`ラベル「${name}」は、この文を囲む文にもう付いています（入れ子の文には、別の名前のラベルを付けます）`, `Label '${name}' has already been declared`],
};
/** 繰り返しの文（continue の行き先） */
const LOOP = new Set(['WhileStatement', 'DoStatement', 'ForStatement']);

/**
 * P2-007：Lezer が誤りにした所（upTo）より前の、使えない所の break・continue・return（キーワードの位置と、日本語・英語の文面。なければ null）。
 * 本物（V8）の規則：
 *   - 関数（アロー関数・メソッドも）・クラスの static ブロックの中では、外のループ・switch・ラベルは見えない。return は関数の中だけ（static ブロックの中も使えない）
 *   - ラベルのない break はループか switch の中、ラベルのない continue はループの中だけ
 *   - ラベルは、ブロック・ループ・switch・try に付けると、その中から break で指せる（V8 は、ラベルの付いた try をブロックで包む）。
 *     if・with に付けたラベルは中の文に渡る（`a: if (1) break a;` は通す）。ほかの文（式・宣言・空の文）に付けたラベルは、その文の中でだけ使える
 *   - ラベルのある continue は、そのラベルが直接付いたループ（`a: b: while` の a・b）だけを指す。ほかの文のラベルなら「ループでない」、どこにもなければ「ないラベル」
 *   - キーワードとラベルの間で行が変わると（コメントの中の改行も）、ラベルのない文になる（Lezer はラベルと読むので、ここで直す）
 *   - P2-019：囲む文（関数・static ブロックの外は見ない）と同じ名前のラベルは `Label 'a' has already been declared`（内側のラベルの位置）。
 *     並べた同じラベル（`a: ; a: ;`）は通す
 */
function illegalJump(tree, src, upTo = Infinity) {
  let found = null;
  const report = (n, [ja, en]) => { if (found === null && n.from < upTo) found = { at: n.from, ja, en }; };

  /** ctx：ret（return を使えるか）・targets（囲むブロック・ループ・switch。内側が後）・active（囲む文に付いたラベルの名前）。labels・own：この文に付いたラベル（own はループに直接付いたもの） */
  function walk(n, ctx, labels = [], own = []) {
    if (found !== null || n.from >= upTo) return;
    const children = (c, l = [], o = []) => { for (let k = n.firstChild; k; k = k.nextSibling) walk(k, c, l, o); };
    const inside = target => ({ ret: ctx.ret, targets: [...ctx.targets, target], active: ctx.active });
    switch (n.name) {
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunction': case 'MethodDeclaration':
        return children({ ret: true, targets: [], active: [] });
      case 'Property': return children(n.getChild('ParamList') ? { ret: true, targets: [], active: [] } : ctx);
      case 'StaticBlock': return children({ ret: false, targets: [], active: [] });
      case 'LabeledStatement': {
        const name = src.slice(n.firstChild.from, n.firstChild.to);
        if (ctx.active.includes(name)) report(n.firstChild, JUMP.duplicateLabel(name));
        const inner = { ...ctx, active: [...ctx.active, name] };
        for (let k = n.firstChild.nextSibling; k; k = k.nextSibling) walk(k, inner, [...labels, name], [...own, name]);
        return;
      }
      case 'Block': return children(inside({ labels }));
      case 'IfStatement': case 'WithStatement': return children(ctx, labels);
      case 'SwitchStatement': return children(inside({ labels, anon: true }));
      case 'TryStatement': return children(labels.length ? inside({ labels }) : ctx);
      case 'BreakStatement': case 'ContinueStatement': {
        const kw = n.firstChild;
        let label = n.getChild('Label');
        if (label && /[\n\r\u2028\u2029]/.test(src.slice(kw.to, label.from))) label = null;
        const name = label && src.slice(label.from, label.to);
        const has = t => t.labels.includes(name);
        if (n.name === 'BreakStatement') {
          if (!label) { if (!ctx.targets.some(t => t.anon)) report(kw, JUMP.break); }
          else if (!labels.includes(name) && !ctx.targets.some(has)) report(kw, JUMP.undefinedLabel(name));
        } else if (!label) { if (!ctx.targets.some(t => t.loop)) report(kw, JUMP.continue); }
        else if (!ctx.targets.some(t => t.loop && t.own.includes(name))) report(kw, ctx.targets.some(has) ? JUMP.notLoop(name) : JUMP.undefinedLabel(name));
        return;
      }
      case 'ReturnStatement':
        if (!ctx.ret) report(n.firstChild, JUMP.return);
        return children(ctx);
      default:
        return children(LOOP.has(n.name) ? inside({ labels, own, anon: true, loop: true }) : ctx);
    }
  }
  walk(tree.topNode, { ret: false, targets: [], active: [] });
  return found;
}

const AWAIT_EN = 'await is only valid in async functions and the top level bodies of modules';
const AWAIT_JA = 'await は、async の付いた関数の中でだけ使えます（関数に async を付けます）';
const STRICT_WORD_EN = 'Unexpected strict mode reserved word';
const AWAIT_NAME_JA = 'async の関数の中では、await を名前に使えません（await はキーワードです。名前を変えます）';
const YIELD_STRICT_JA = 'strict モードでは、yield を名前に使えません';
const LET_STRICT_JA = 'strict モードでは、let を名前に使えません';
const YIELD_GEN_JA = 'ジェネレーター（function*）の中では、yield を名前に使えません（yield はキーワードです。名前を変えます）';
const YIELD_FORMAL_EN = 'Yield expression not allowed in formal parameter';
const YIELD_FORMAL_JA = 'ジェネレーターの引数（既定値・分割代入の形）の中には、yield を書けません';
const YIELD_HERITAGE_JA = 'クラスの extends の後には、かっこなしで yield を書けません（クラスの中は strict モードです。yield の式は、かっこで囲みます）';
const YIELD_TARGET_JA = 'ジェネレーターの中の yield は式なので、分割代入・アロー関数の引数の名前の所には書けません（名前を変えます）';
/** strict のコードの名前の let の [日本語, 英語]。エスケープで書いたもの（`l\u0065t`）は、本物がキーワードのエスケープとして止める（P2-024） */
const letStrict = at => (escapedLets.has(at)
  ? ['キーワード「let」は、「\\u」のエスケープを使って書けません（strict モードでは、let を名前にも使えません）', 'Keyword must not contain escaped characters']
  : [LET_STRICT_JA, STRICT_WORD_EN]);
const NEWLINE = /[\n\r\u2028\u2029]/;

/**
 * 名前と読んだ await・yield の次の字の位置 at（そこが本物の誤りの位置）。誤りにならないなら null。
 * 行が変わると、名前で文が終わる（`x = await\nf` は通す）。呼び出し・メンバー・テンプレート・二項演算子（+・-・*・/）が続くなら名前の式
 * （`await (1)`・`yield -1`。`/` は、本物（V8）が正規表現と読む癖があるが、ここでは扱わない）。
 * `++`・`--` は、本物が名前の後置の ++ と読み、その次の字で止まる（incr。`await ++x` も `Unexpected identifier 'x'`）
 */
function wordAfter(src, kwEnd) {
  const p = nextToken(src, kwEnd);
  if (NEWLINE.test(src.slice(kwEnd, p))) return null;
  if (src.startsWith('++', p) || src.startsWith('--', p)) {
    const q = nextToken(src, p + 2);
    return NEWLINE.test(src.slice(p + 2, q)) ? null : { at: q, incr: true };
  }
  return '([`+-*/'.includes(src[p]) ? null : { at: p, incr: false };
}

/**
 * async の外の await・ジェネレーターの外の yield・strict のコードの名前の yield を見つける（本物（V8）の文面・位置。最初の 1 つ）。
 * Lezer は await・yield をどこでも演算子と読むので、ここで本物の規則に直す（回避 3）。
 *   - async の外の `await x` は `await is only valid in async functions …`（await の位置）。
 *     ただし、async の関数のすぐ中の、中身が式のアロー関数（`async () => { () => await 1 }`）・クラスのフィールドの値では、
 *     本物は await を名前と読み、次の字で止める（`Unexpected number` など）
 *   - ジェネレーターの外の `yield x` は、strict でなければ yield を名前と読み、次の字で止める（`yield 1` は `Unexpected number`）。
 *     strict のコード（"use strict"・クラスの中）では、yield の名前（式・宣言・ラベル・省略したプロパティ）は `Unexpected strict mode reserved word`
 *   - 関数の名前は、関数の中の strict に従う（`function yield() { "use strict"; }` は誤り）
 *   - ジェネレーターの中の名前の yield（P5-005）は、generatorYield（宣言の名前・引数・分割代入・ラベル・アロー関数の引数・引数の既定値）
 *   - static ブロックの中の await・アロー関数の引数の中の await・yield は、本物が別の文面にするので、ここでは扱わない
 * 返すのは { at, ja, en }（at は誤りの位置）
 */
function contextWords(tree, src, upTo = Infinity, names = null) {
  let found = null;
  const report = (at, ja, en) => { if (names === null && found === null && at < upTo) found = { at, ja, en }; };
  const asName = at => {
    const e = errorAt(src, { from: at }, positions(src));
    report(at, e.message, e.messageEn);
  };
  const strictBody = (ctx, body) => ctx.strict || (body?.name === 'Block' && treeUseStrict(body.firstChild, src));

  /** ctx：async・generator（その中か）・strict・awaitName（await を名前と読む所）・formal（ジェネレーターの引数の並び。アロー関数はジェネレーターの中のもの） */
  function walk(n, ctx) {
    if (found !== null || n.from >= upTo) return;
    const children = (c, pick = () => c) => { for (let k = n.firstChild; k; k = k.nextSibling) walk(k, pick(k)); };
    const fn = body => ({ async: !!n.getChild('async'), generator: !!n.getChild('Star'), strict: strictBody(ctx, body), awaitName: false });
    switch (n.name) {
      case 'FunctionDeclaration': {
        // 宣言の名前は、外の async に従う（`async function f() { function await() {} }` は誤り、`async function await() {}` は通す）
        // ジェネレーターも同じ（`function* g() { function yield() {} }` は誤り、`function* yield() {}` は通す）
        const inner = fn(n.getChild('Block'));
        return children(inner, k => (k.name === 'VariableDefinition' ? { ...inner, async: ctx.async, generator: ctx.generator } : params(k, inner)));
      }
      case 'FunctionExpression': { const inner = fn(n.getChild('Block')); return children(inner, k => params(k, inner)); }
      case 'MethodDeclaration': case 'Property': {
        if (!n.getChild('ParamList')) {
          // 省略したプロパティ（`{yield}`）
          const k = n.firstChild;
          if (k?.name === 'PropertyDefinition' && !k.nextSibling && src.slice(k.from, k.to) === 'yield') {
            if (ctx.generator) yieldBinding(k, ctx); else if (ctx.strict) report(k.from, YIELD_STRICT_JA, STRICT_WORD_EN);
          }
          return children(ctx);
        }
        const inner = fn(n.getChild('Block'));
        return children(ctx, k => (k.name === 'ParamList' || k.name === 'Block' ? params(k, inner) : ctx));
      }
      case 'ArrowFunction': {
        const body = n.lastChild;
        const async = n.firstChild.name === 'async';
        const inner = { async, generator: false, strict: strictBody(ctx, body), awaitName: !async && body.name !== 'Block' && ctx.async };
        // P2-024：async のアロー関数の引数の await（`async (await) => 1`）
        const param = async ? n.getChild('ParamList')?.getChildren('VariableDefinition').find(k => src.slice(k.from, k.to) === 'await') : null;
        if (param) report(param.from, AWAIT_NAME_JA, "'await' is not a valid identifier name in an async function");
        return children(ctx, k => (k.name === 'ParamList' ? { ...ctx, formal: ctx.generator } : inner));
      }
      case 'ClassDeclaration': case 'ClassExpression': {
        // ジェネレーターの中のクラスの名前の yield は、外の strict に従う（`function* g() { class yield {} }` は Unexpected identifier）
        const cls = { ...ctx, strict: true };
        return children(cls, k => {
          if (ctx.generator && k.prevSibling?.name === 'extends') heritageYield(k);
          return k.name === 'VariableDefinition' && ctx.generator ? ctx : cls;
        });
      }
      case 'PropertyDeclaration': {
        // P5-012：計算した名前（`[yield 1] = 1`）はクラスを書いた所で計算するので、外の ctx（ジェネレーターの中なら yield の式）。「=」の後の初期値だけが別の関数
        const field = { async: false, generator: false, strict: true, awaitName: ctx.async };
        let init = false;
        return children(ctx, k => (init ||= k.name === 'Equals') ? field : ctx);
      }
      case 'StaticBlock': return children({ async: true, generator: false, strict: true, awaitName: false });
      case 'AwaitExpression':
        if (!ctx.async) {
          const w = wordAfter(src, n.firstChild.to);
          if (w !== null) { if (ctx.awaitName || w.incr) asName(w.at); else report(n.from, AWAIT_JA, AWAIT_EN); } else names?.push(n.firstChild.from);
        }
        return children(ctx);
      case 'YieldExpression':
        // XR-078：`const a = ** 2` は、Lezer が yield の字のない「yield の式」（頭が幅 0 の誤りの節）と読む。名前の yield ではないので、置き換えずに誤りのまま残す
        if (n.firstChild.type.isError) return children(ctx);
        if (ctx.formal) report(n.from, YIELD_FORMAL_JA, YIELD_FORMAL_EN);
        if (!ctx.generator) {
          if (ctx.strict) report(n.from, YIELD_STRICT_JA, STRICT_WORD_EN);
          else { const w = wordAfter(src, n.firstChild.to); if (w !== null) asName(w.at); else names?.push(n.firstChild.from); }
        }
        return children(ctx);
      case 'VariableName':
        // strict のコードの名前の let（Lezer は、名前の後の誤りの前の空白を、名前のノードに入れることがある。`"use strict"; f = x => let y` は、本物が y より先に let で止める。誤りのない木では Converter も同じ所で止める）
        if (ctx.strict && /^let(?![\w$\u0080-\uffff])/.test(src.slice(n.from, n.to))) return report(n.from, ...letStrict(n.from));
        if (ctx.generator) { if (src.slice(n.from, n.to) === 'yield') yieldExpression(n, ctx); return; }
      // fall through
      case 'VariableDefinition': case 'Label':
        if (n.name === 'VariableDefinition' && ctx.async && !ctx.awaitName && src.slice(n.from, n.to) === 'await') return awaitBinding(n);
        if (src.slice(n.from, n.to) !== 'yield') return;
        if (ctx.generator) return generatorYield(n, ctx);
        if (ctx.strict) report(n.from, YIELD_STRICT_JA, STRICT_WORD_EN);
        return;
      default: return children(ctx);
    }
  }
  /**
   * P2-024：async の関数・static ブロックの中で、宣言する名前に書いた await（`var await`・`var \u0061wait`・`function await() {}`・`catch (await)`）。
   * 本物（V8）は `Unexpected reserved word`。配列の形・「名前: 」の後・アロー関数のかっこの中は、本物が await を演算子と読み、次の字で止める（`var [await] = 1` は `]`）
   */
  function awaitBinding(n) {
    const p = n.parent;
    if (p.name === 'ArrayPattern' || (p.name === 'PatternProperty' && n.prevSibling?.name === ':') || (p.name === 'ParamList' && p.parent?.name === 'ArrowFunction')) asName(nextToken(src, n.to));
    else report(n.from, AWAIT_NAME_JA, 'Unexpected reserved word');
  }
  /**
   * P5-011：ジェネレーターの中のクラスの extends の後の、かっこのない yield（`extends yield`・`extends yield 1`・`extends yield.x`・`extends yield => 1`・`extends yield`）。
   * 本物（V8）は extends の後を左辺の式として読むので yield の式にならず、strict（クラスの中）の名前の yield として `Unexpected strict mode reserved word`
   * （ジェネレーターの引数の中・エスケープで書いたものも同じ）。かっこの中（`extends (yield)`・`extends f(yield)`）は yield の式なので通す
   */
  function heritageYield(h) {
    while (h.firstChild && !['VariableName', 'ParenthesizedExpression'].includes(h.name)) h = h.firstChild;
    if (src.slice(h.from, h.to) === 'yield' || escapedYields.has(h.from)) report(h.from, YIELD_HERITAGE_JA, STRICT_WORD_EN);
  }
  /** 関数の引数の並びの ctx（ジェネレーターの引数なら formal） */
  function params(k, inner) { return k.name === 'ParamList' ? { ...inner, formal: inner.generator } : inner; }
  /** ジェネレーターの中の、宣言する名前の yield（本物（V8）は yield をキーワードと読み、名前の所で止める。文面は strict かどうかで変わる） */
  function yieldBinding(k, ctx) { report(k.from, YIELD_GEN_JA, ctx.strict ? STRICT_WORD_EN : "Unexpected identifier 'yield'"); }
  /**
   * P5-005：ジェネレーターの中の、Lezer が名前と読んだ yield（宣言・引数・分割代入・ラベル）。
   * 本物は yield を式と読むので、分割代入・かっこの付いたアロー関数の引数の所は `Invalid destructuring assignment target`（ジェネレーターの引数の中は
   * `Yield expression not allowed in formal parameter`）、ラベルは「:」、かっこのないアロー関数の引数は「=>」で止める。そのほか（`var yield`・`{yield}`・`...yield`）は名前の所
   */
  function generatorYield(n, ctx) {
    const p = n.parent;
    if (n.name === 'Label' && escapedYields.has(n.from)) return yieldExpression(n, ctx);
    if (n.name === 'Label') return report(n.nextSibling.from, 'ジェネレーターの中では、yield をラベルに使えません（yield はキーワードです。ラベルの名前を変えます）', "Unexpected token ':'");
    if (p.name === 'ParamList' && p.parent?.name === 'ArrowFunction' && n.prevSibling?.name !== 'Spread') {
      if (p.firstChild.name === '(') return report(n.from, YIELD_TARGET_JA, 'Invalid destructuring assignment target');
      if (!p.parent.getChild('async')) return report(p.nextSibling.from, YIELD_TARGET_JA, "Unexpected token '=>'");
    }
    if (p.name === 'ArrayPattern' || (p.name === 'PatternProperty' && n.prevSibling?.name === ':')) {
      return ctx.formal ? report(n.from, YIELD_FORMAL_JA, YIELD_FORMAL_EN) : report(n.from, YIELD_TARGET_JA, 'Invalid destructuring assignment target');
    }
    return yieldBinding(n, ctx);
  }
  /** P5-005：ジェネレーターの中の、引数のない yield の式（Lezer は名前と読む） */
  function yieldExpression(n, ctx) {
    if (escapedYields.has(n.from)) return report(n.from, 'キーワード「yield」は、「\\u」のエスケープを使って書けません', 'Keyword must not contain escaped characters');
    if (ctx.formal) return report(n.from, YIELD_FORMAL_JA, YIELD_FORMAL_EN);
    const next = n.nextSibling;
    // for の左の yield（本物は yield の式と読む。`for (yield of a)` は of を yield の値と読み、次の字で止める）
    if (n.parent.name === 'ForOfSpec' && next?.name === 'of') return asName(nextToken(src, next.to));
    if (n.parent.name === 'ForInSpec' && next?.name === 'in') report(n.from, 'for の「in」の左には、変数か、代入できる所（o.x など）を書きます（ジェネレーターの中の yield は式です）', 'Invalid left-hand side in for-loop');
  }
  walk(tree.topNode, { async: false, generator: false, strict: treeUseStrict(tree.topNode.firstChild, src), awaitName: false });
  return found;
}

/**
 * 回避 10（P2-022）：本物が名前と読む await・yield（async の外の `await (1)`・ジェネレーターの外の `yield -1`・行の変わる `x = await\nf`）を、
 * 同じ長さの名前に置き換えたソースを返す（wordAfter が null のもの。誤りにするものは、contextWords が本物の文面で止める）。
 * Lezer は改行を含むブロックのコメントを行の変わり目と見ないので、名前の後の空白・コメントに改行があれば、改行を残して空白にする（`await /*（改行）*\/ f`）
 */
function wordsAsNames(source) {
  let src = source;
  const name = placeholder(source, 5);
  // 1 回ごとに await・yield が 1 つ以上名前になるので、いつか終わる（入れ子の `await(await(1))` は、木が変わるので読み直す）
  for (;;) {
    const at = [];
    contextWords(parser.parse(src), src, Infinity, at);
    if (!at.length) return src;
    for (const p of at) {
      const q = nextToken(src, p + 5);
      const gap = src.slice(p + 5, q);
      src = src.slice(0, p) + name + (NEWLINE.test(gap) ? gap.replace(/[^\n\r\u2028\u2029]/g, ' ') : gap) + src.slice(q);
    }
  }
}

/** P2-011：使えない所の super の文面 */
const SUPER_EN = "'super' keyword unexpected here";
const SUPER_CALL_JA = 'super(…) は、extends の付いたクラスの constructor の中でだけ呼べます';
const SUPER_PROP_JA = 'super は、メソッド（クラス・オブジェクトの中で「名前() { }」と書いた関数）の中で、「super.名前」の形でだけ使えます';
const CONSTRUCTOR = new Set(['constructor', '"constructor"', "'constructor'"]);

/**
 * P2-011：使えない所の super（super の位置と文面。最初の 1 つ。なければ null）。本物（V8）の規則：
 *   - super.x・super[x] は、メソッド（クラスのメソッド・オブジェクトのメソッドと get・set）・クラスのフィールドの値・static ブロックの中だけ
 *   - super(…) は、extends の付いたクラスの constructor（static でないもの）の中だけ
 *   - アロー関数は外のものを受け継ぐ。function の関数は、どちらも使えなくする。メソッドの名前（`[super.x]() {}`）・extends の式は外のもの
 *   - そのほかの形（`super` だけ・`super?.x`）は、どこでも誤り
 */
function superWord(tree, src, upTo = Infinity) {
  let found = null;
  const NONE = { prop: false, call: false };

  /** メソッドの中身（引数と本体）だけを inner で、名前は外の ctx で見る */
  function method(n, ctx, inner) {
    for (let k = n.firstChild; k; k = k.nextSibling) walk(k, k.name === 'ParamList' || k.name === 'Block' ? inner : ctx);
  }

  function walk(n, ctx) {
    if (found !== null || n.from >= upTo) return;
    const children = c => { for (let k = n.firstChild; k; k = k.nextSibling) walk(k, c); };
    switch (n.name) {
      case 'FunctionDeclaration': case 'FunctionExpression': return children(NONE);
      case 'Property': return n.getChild('ParamList') ? method(n, ctx, { prop: true, call: false }) : children(ctx);
      case 'ClassBody': {
        const derived = !!n.parent.getChild('extends');
        for (let m = n.firstChild; m; m = m.nextSibling) {
          if (m.name === 'MethodDeclaration') {
            const key = m.getChild('PropertyDefinition') ?? m.getChild('String');
            const ctor = derived && !m.getChild('static') && key !== null && CONSTRUCTOR.has(src.slice(key.from, key.to));
            method(m, ctx, { prop: true, call: ctor });
          } else if (m.name === 'PropertyDeclaration') {
            let value = false;
            for (let k = m.firstChild; k; k = k.nextSibling) { if (k.name === 'Equals') value = true; walk(k, value ? { prop: true, call: false } : ctx); }
          } else if (m.name === 'StaticBlock') walk(m, { prop: true, call: false });
          else walk(m, ctx);
        }
        return;
      }
      case 'super': {
        const p = n.parent;
        const first = p.firstChild.from === n.from;
        const after = n.nextSibling?.name;
        const ok = first && p.name === 'MemberExpression' && (after === '.' || after === '[') ? ctx.prop
          : first && p.name === 'CallExpression' ? ctx.call : false;
        if (!ok) found = { at: n.from, ja: first && p.name === 'CallExpression' ? SUPER_CALL_JA : SUPER_PROP_JA, en: SUPER_EN };
        return;
      }
      default: return children(ctx);
    }
  }
  walk(tree.topNode, NONE);
  return found;
}

/**
 * P5-006：constructor にできない修飾（`*constructor`・`async constructor`・`get constructor`・`set constructor`）。本物（V8）は名前を読んだ所で止まるので、
 * 名前より後の Lezer の誤り（引数・本体・後の行）より先に出す。名前の位置と文面（最初の 1 つ。名前が upTo より前のもの。なければ null）。
 * static の付いたもの・計算した名前（`[ 'constructor' ]`）は constructor ではない。文面は Converter の classItem と同じ
 */
function badConstructor(tree, src, upTo = Infinity) {
  let found = null;
  tree.iterate({
    to: upTo,
    enter(n) {
      if (found !== null) return false;
      if (n.name !== 'MethodDeclaration') return;
      const mods = new Set();
      let key = n.node.firstChild;
      while (key && ['static', 'async', 'get', 'set', 'Star'].includes(key.name)) { mods.add(key.name); key = key.nextSibling; }
      if (!key || mods.has('static') || key.from >= upTo || !(key.name === 'PropertyDefinition' || key.name === 'String') || !CONSTRUCTOR.has(src.slice(key.from, key.to))) return;
      if (mods.has('Star')) found = { at: key.from, ja: 'クラスの constructor は、ジェネレーター（*constructor）にできません', en: 'Class constructor may not be a generator' };
      else if (mods.has('get') || mods.has('set')) found = { at: key.from, ja: 'クラスの constructor は、get・set（アクセサー）にできません', en: 'Class constructor may not be an accessor' };
      else if (mods.has('async')) found = { at: key.from, ja: 'クラスの constructor は、async にできません', en: 'Class constructor may not be an async method' };
    },
  });
  return found;
}

/**
 * P2-024：宣言していない private の名前（`o.#a`・`#a in o`）。本物（V8）は `Private field '#a' must be declared in an enclosing class`（使った所の行）。
 * 本物が気づく所（order）：クラスの外で使ったものは、使った所。クラスの中で使ったものは、いちばん外のクラスの終わり
 * （後に宣言した名前・外のクラスで宣言した名前も使えるので、クラスを読み終えてから、まだ見つからない最初のものを出す）。
 * order が upTo より前の、order がいちばん前のもの { at, order, ja, en } か null
 */
function privateName(tree, src, upTo = Infinity) {
  let found = null;
  const report = (use, order) => { if (order < upTo && (found === null || order < found.order)) found = { at: use.at, order, ...privateMessage(use.name) }; };
  /** n の中の、まだ見つからない使い方 [{ at, name }]。inClass：クラスの中か */
  function scan(n, inClass) {
    const out = [];
    for (let k = n.firstChild; k; k = k.nextSibling) {
      if (k.name === 'PrivatePropertyName') out.push({ at: k.from, name: src.slice(k.from, k.to) });
      else if (k.name === 'ClassBody') {
        const declared = new Set();
        for (let m = k.firstChild; m; m = m.nextSibling) { const d = m.getChild('PrivatePropertyDefinition'); if (d) declared.add(src.slice(d.from, d.to)); }
        const left = scan(k, true).filter(u => !declared.has(u.name));
        if (inClass) out.push(...left);
        else if (left.length) report(left.reduce((a, b) => (b.at < a.at ? b : a)), k.to - 1);
      } else out.push(...scan(k, inClass));
    }
    return out;
  }
  for (const use of scan(tree.topNode, false)) report(use, use.at);
  return found;
}

/** 宣言していない private の名前の文面 */
const privateMessage = name => ({
  ja: `private の名前「${name}」は、それを宣言したクラスの中でだけ使えます（クラスの中に「${name}」を宣言します）`,
  en: `Private field '${name}' must be declared in an enclosing class`,
});

/**
 * P2-011：引数の並びの空の所（`f(1,,2)`・`f(1, /* c *\/ ,2)`。本物は 2 つ目の「,」で `Unexpected token ','`）。2 つ目の「,」の位置。なければ null。
 * Lezer は誤りにせず、組み直すときに落ちる
 */
function argumentHole(tree, upTo = Infinity) {
  let found = null;
  tree.iterate({
    to: upTo,
    enter(n) {
      if (found !== null) return false;
      if (n.name !== 'ArgList') return;
      let prev = null;
      for (let k = n.node.firstChild; k; k = k.nextSibling) {
        if (SKIP.has(k.name)) continue;
        if (k.name === ',' && (prev === '(' || prev === ',') && k.from < upTo) { found = k.from; return false; }
        prev = k.name;
      }
    },
  });
  return found;
}

/**
 * P2-011：アロー関数の「=>」の前が、引数の名前でもかっこの並びでもない（`f(1 =>`・`f(a.b => 1)`・`x = 1 =>`）。
 * 本物（V8）は `Malformed arrow function parameter list` を、「=>」の左の式の始まりの行で出す（`f(a +\n1 =>` は a の行）。
 * 左の式の始まりを返す。違う誤りなら null（かっこの式 `f((1) =>` は、本物が別の文面にする）
 */
const OPERATOR = new Set(['BinaryExpression', 'UnaryExpression']);
function malformedArrow(err) {
  if (err.firstChild?.name !== 'Arrow') return null;
  let head = err.prevSibling;
  while (head && SKIP.has(head.name)) head = head.prevSibling;
  if (!head || head.name === '(' || head.name === ',' || head.name === 'Equals' || head.name === 'ParenthesizedExpression') return null;
  // 演算の式の右の端の「=>」は、演算の式全体が左の式（`=>` の左は、代入の式の右辺と同じく、いちばん弱く結ぶ。`f(a +\n1 =>`・`f(-1 =>`）
  let n = err.parent;
  if (OPERATOR.has(n.name)) {
    while (OPERATOR.has(n.parent.name) && n.parent.to === n.to) n = n.parent;
    return n.from;
  }
  return n.name === 'ArgList' || n.name === 'AssignmentExpression' ? head.from : null;
}

/**
 * P2-023：「=>」の前のかっこの中に、引数に書けないもの（`(1) =>`・`((a)) =>`・`(a, [1]) =>`）があって、Lezer が「=>」で誤りにした。
 * かっこの式（ParenthesizedExpression）を返す（違う誤りなら null）
 */
function parenArrow(err) {
  if (err.firstChild?.name !== 'Arrow') return null;
  let head = err.prevSibling;
  while (head && SKIP.has(head.name)) head = head.prevSibling;
  return head?.name === 'ParenthesizedExpression' ? head : null;
}

/** P2-009：1 つの文の所に書けない宣言の文面（[日本語, 英語]） */
const SLOT_WHERE = 'if・else・ループ（while・for・do）・with・ラベルの後の、1 つの文の所';
const SINGLE = {
  lexical: [`${SLOT_WHERE}には、let の宣言を書けません（{ } のブロックで囲み、その中に書きます）`, 'Lexical declaration cannot appear in a single-statement context'],
  const: [`${SLOT_WHERE}には、const の宣言を書けません（{ } のブロックで囲み、その中に書きます）`, "Unexpected token 'const'"],
  class: [`${SLOT_WHERE}には、クラスの宣言を書けません（{ } のブロックで囲み、その中に書きます）`, "Unexpected token 'class'"],
  async: [`${SLOT_WHERE}には、async の関数の宣言を書けません（{ } のブロックで囲み、その中に書きます）`, 'Async functions can only be declared at the top level or inside a block.'],
  generator: [`${SLOT_WHERE}には、ジェネレーターの宣言を書けません（{ } のブロックで囲み、その中に書きます）`, 'Generators can only be declared at the top level or inside a block.'],
  strict: ['strict モードでは、関数の宣言は、いちばん外か { } のブロックの中にだけ書けます（{ } のブロックで囲みます）', 'In strict mode code, functions can only be declared at top level or inside a block.'],
  sloppy: ['関数の宣言は、いちばん外・{ } のブロックの中・if の後にだけ書けます（{ } のブロックで囲みます）', 'In non-strict mode code, functions can only be declared at top level, inside a block, or as the body of an if statement.'],
};

/**
 * P2-009：Lezer が誤りにした所（upTo）より前の、1 つの文の所（if・else・ループ・with・ラベルの中身）に書いた宣言（最初の 1 つ。{ at, ja, en }。なければ null）。
 * Lezer は宣言として読むが、本物（V8）は誤りにする：
 *   - `let` の後に宣言の形（NOT_IDENT の説明）が続く → Lexical declaration cannot appear in a single-statement context（let の位置）。続かなければ let は名前（`if (a) let\nx = 1` は通す）
 *   - const・class → Unexpected token 'const'・'class'
 *   - 関数：async → Async functions …、strict のコード → In strict mode code …、ジェネレーター → Generators …、
 *     if の中身・文の並びに置いたラベルの中身でなければ → In non-strict mode code …（`label: function f() {}` と `if (a) function f() {}` は通す）
 */
function singleStatement(tree, src, upTo = Infinity) {
  let found = null;
  const report = (at, [ja, en]) => { if (found === null && at < upTo) found = { at, ja, en }; };

  /** 1 つの文の所の文 s を確かめる。kind：if（if の中身）・label（文の並びのラベルの中身）・other */
  function slot(s, kind, strict) {
    if (s.name === 'LabeledStatement') {
      const body = s.lastChild;
      if (body.type.is('Statement')) slot(body, kind === 'label' ? 'label' : 'other', strict);
      return;
    }
    if (/^let(?![\w$\u0080-￿])/.test(src.slice(s.from)) && !escapedLets.has(s.from)) {
      const p = nextToken(src, s.from + 3);
      const word = /^[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*/u.exec(src.slice(p))?.[0];
      const sameLine = !NEWLINE.test(src.slice(s.from + 3, p));
      if (src[p] === '[' || (sameLine && (src[p] === '{' || (word && !NOT_IDENT.has(word))))) report(s.from, SINGLE.lexical);
    } else if (s.name === 'VariableDeclaration' && s.firstChild.name === 'const') report(s.from, SINGLE.const);
    else if (s.name === 'ClassDeclaration') report(s.from, SINGLE.class);
    else if (s.name === 'FunctionDeclaration') {
      if (s.getChild('async')) report(s.from, SINGLE.async);
      else if (strict) report(s.from, SINGLE.strict);
      else if (s.getChild('Star')) report(s.from, SINGLE.generator);
      else if (kind === 'other') report(s.from, SINGLE.sloppy);
    }
  }

  function walk(n, strict) {
    if (found !== null || n.from >= upTo) return;
    if (n.name === 'ClassDeclaration' || n.name === 'ClassExpression') strict = true;
    else if (/^(Function|Method)/.test(n.name) || n.name === 'ArrowFunction' || n.name === 'Property') {
      const body = n.getChild('Block');
      if (body && n.getChild('ParamList')) strict ||= treeUseStrict(body.firstChild, src);
    }
    if (SLOT_PARENT.has(n.name) && !(n.name === 'LabeledStatement' && SLOT_PARENT.has(n.parent?.name))) {
      const kind = n.name === 'IfStatement' ? 'if' : n.name === 'LabeledStatement' ? 'label' : 'other';
      for (let c = n.firstChild; c; c = c.nextSibling) if (c.type.is('Statement')) slot(c, kind, strict);
    }
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c, strict);
  }
  walk(tree.topNode, treeUseStrict(tree.topNode.firstChild, src));
  return found;
}

/** 文字列・テンプレートのエスケープを解く */
function cook(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\') { out += c; continue; }
    const d = s[++i];
    switch (d) {
      case 'n': out += '\n'; break;
      case 't': out += '\t'; break;
      case 'r': out += '\r'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'v': out += '\v'; break;
      case '0': out += '\0'; break;
      case 'x': out += String.fromCharCode(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; break;
      case 'u':
        // 誤ったエスケープは、ここに来ない（文字列は Lezer が、テンプレートは badEscape が先に誤りにする。タグ付きは cooked を null にする）
        if (s[i + 1] === '{') { const j = s.indexOf('}', i); out += String.fromCodePoint(parseInt(s.slice(i + 2, j), 16)); i = j; }
        else { out += String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16)); i += 4; }
        break;
      case '\r': if (s[i + 1] === '\n') i++; break;
      case '\n': case '\u2028': case '\u2029': break;
      default: out += d;
    }
  }
  return out;
}

/**
 * P2-012：テンプレート文字列の中の誤ったエスケープ。最初のものの { at（s の中の「\」の位置）, en, ja } か null。
 * 本物（V8）は、タグの付かないテンプレートでこれらを構文エラーにする（タグ付きは通し、cooked を undefined にする）：
 * `\x` の後に 16 進が 2 つない・`\u` の後に 16 進が 4 つも `{16 進}` もない・`\u{ }` が 10FFFF より大きい・`\0` の後の数字と `\1`〜`\7`（8 進）・`\8`・`\9`
 */
const BACKSLASH_JA = '（「\\」そのものは「\\\\」と書きます）';
function badEscape(s, template = true) {
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') continue;
    const d = s[i + 1] ?? '', rest = s.slice(i + 2);
    if (d === 'x' && !/^[0-9a-fA-F]{2}/.test(rest)) {
      return { at: i, en: 'Invalid hexadecimal escape sequence', ja: `「\\x」の後には、16 進の数字を 2 つ書きます（例：\\x41）${BACKSLASH_JA}` };
    }
    if (d === 'u') {
      const m = /^\{([0-9a-fA-F]+)\}/.exec(rest);
      if (!m && !/^[0-9a-fA-F]{4}/.test(rest)) {
        return { at: i, en: 'Invalid Unicode escape sequence', ja: `「\\u」の後には、16 進の数字を 4 つか、{ } で囲んだ 16 進の数字を書きます（例：\\u0041・\\u{1F600}）${BACKSLASH_JA}` };
      }
      if (m && parseInt(m[1], 16) > 0x10ffff) return { at: i, en: 'Undefined Unicode code-point', ja: '「\\u{ }」の中の数が大きすぎます（10FFFF までです）' };
    }
    if (!template) { i++; continue; }
    if ((d === '0' && /^\d/.test(rest)) || (d >= '1' && d <= '7')) {
      return { at: i, en: 'Octal escape sequences are not allowed in template strings.', ja: `テンプレート文字列には、「\\」の後に数字（8 進のエスケープ）は書けません（\\0 だけは書けます）${BACKSLASH_JA}` };
    }
    if (d === '8' || d === '9') return { at: i, en: '\\8 and \\9 are not allowed in template strings.', ja: `テンプレート文字列には、「\\8」「\\9」は書けません${BACKSLASH_JA}` };
    i++;
  }
  return null;
}

/**
 * P2-020：文字列（"…"・'…'）の中の、最初の誤ったエスケープ（`\x` の後に 16 進が 2 つない・`\u` の誤り・`\u{ }` が 10FFFF 超え）。
 * 本物（V8）は字句を読むときに、文字列の始まりより前の誤りがなければ、「\」の行でこれを出す（8 進の `\1` は strict でなければ通す）。
 * 返すもの：{ cut（文字列の始まり）, at（「\」）, en, ja } か null。Lezer は誤ったエスケープを String の中の誤りにして、文字列は続けて読む
 */
function stringEscape(text) {
  let found = null;
  parser.parse(text).iterate({
    enter(n) {
      if (found !== null) return false;
      // Lezer は、名前の後の誤ったエスケープの文字列（`a "\x"`）を JSXAttributeValue と読む
      if (n.name !== 'String' && !(n.name === 'JSXAttributeValue' && /["']/.test(text[n.from]))) return;
      const e = badEscape(text.slice(n.from + 1, n.to), false);
      if (e) found = { ...e, cut: n.from, at: n.from + 1 + e.at };
      return false;
    },
  });
  return found;
}

/** 正規表現の始まりの「/」から、本物（V8）と同じく閉じる「/」を探す（`\` の次の字と `[ ]` の中の「/」は飛ばす）。行の終わり・ソースの終わりまでになければ true */
function regExpUnclosed(text, from) {
  let inClass = false;
  for (let i = from + 1; ; i++) {
    const c = text[i];
    if (c === undefined || c === '\n') return true;
    if (c === '\\') { i++; if (text[i] === undefined || text[i] === '\n') return true; } else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return false;
  }
}

/**
 * P2-021：閉じていない正規表現（`x = /a\n/;`）。本物は始まりの「/」の行で `Invalid regular expression: missing /`。
 * Lezer は、閉じていない正規表現を行の終わり・「\」の前で切って RegExp と読むか（`/a`）、読めずに「/」の所を誤りにする（`/[a\n]/`）ので、両方を見る。
 * 最初のものの { cut, at, en, ja } か null（書けない文字と同じく、前から読んで先に出会う誤りを出す）
 */
function unclosedRegExp(text) {
  let found = null;
  parser.parse(text).iterate({
    enter(n) {
      if (found !== null) return false;
      const start = n.name === 'RegExp' || (n.name === '⚠' && text[n.from] === '/' && text[n.from + 1] !== '/' && text[n.from + 1] !== '*');
      if (!start) return;
      if (regExpUnclosed(text, n.from)) found = { cut: n.from, at: n.from, en: 'Invalid regular expression: missing /', ja: '正規表現が閉じていません（「/」で始めた正規表現は、同じ行のうちに「/」で閉じます）' };
      // 閉じていても中身の正しくない正規表現（`/(/`）が先にあれば、本物はそこで止まるので、その後は見ない（その誤りは組み直すときに出る）
      else if (n.name === 'RegExp' && !regExpValid(text.slice(n.from, n.to))) found = false;
    },
  });
  return found || null;
}

/** 閉じた正規表現の字句（`/a/g`）が、ホストの RegExp で作れるか */
function regExpValid(t) {
  const end = t.lastIndexOf('/');
  try { new RegExp(t.slice(1, end), t.slice(end + 1)); return true; } catch { return false; }
}

/** テンプレートの文字の所（${ } の外）の [from, to] の並び。閉じていなくてもよい */
function templateTexts(n) {
  const out = [];
  let p = n.from + 1;
  for (let c = n.firstChild; c; c = c.nextSibling) if (c.name === 'Interpolation') { out.push([p, c.from]); p = c.to; }
  out.push([p, n.to]);
  return out;
}

/** 誤りより前の、タグの付かないテンプレートの誤ったエスケープ（Lezer は誤りにしない）。{ at, en, ja } か null */
function templateEscape(tree, src, upTo = Infinity) {
  let found = null;
  tree.iterate({
    to: upTo,
    enter(n) {
      if (found !== null) return false;
      if (n.name !== 'TemplateString' || (n.node.parent?.name === 'TaggedTemplateExpression' && n.node.prevSibling)) return;
      for (const [from, to] of templateTexts(n.node)) {
        const e = badEscape(src.slice(from, to));
        if (e) { if (from + e.at < upTo) found = { ...e, at: from + e.at }; return false; }
      }
    },
  });
  return found;
}

/**
 * P2-012：${ } の中の式の後に「}」が来ない（`` `${ a b }` ``・`` x = `a${b ``）。Lezer は、式の次の誤りを Interpolation のすぐ中に置く。
 * 本物（V8）は `Missing } in template expression` を、式の始まりの行で出す。式の始まりを返す。違う誤りなら null
 * （式が途中の `` `${a +` ``・式のない `` `${` `` は、本物も Unexpected end of input など）
 */
function missingBrace(err) {
  if (err.parent?.name !== 'Interpolation') return null;
  let prev = err.prevSibling;
  while (prev && SKIP.has(prev.name)) prev = prev.prevSibling;
  return prev && prev.name !== 'InterpolationStart' ? prev.from : null;
}

const PREFIX = new Set(['UnaryExpression', 'AwaitExpression', 'YieldExpression']);
/** 二項演算子・条件演算子の強さ（大きいほど強く結ぶ）。** だけ右から結ぶ */
const PREC = {
  '?': 1, '??': 2, '||': 3, '&&': 4, '|': 5, '^': 6, '&': 7,
  '==': 8, '!=': 8, '===': 8, '!==': 8,
  '<': 9, '>': 9, '<=': 9, '>=': 9, instanceof: 9, in: 9,
  '<<': 10, '>>': 10, '>>>': 10, '+': 11, '-': 11, '*': 12, '/': 12, '%': 12, '**': 13,
};

class Converter {
  constructor(source, tree, covers, targets = new Map(), forLefts = new Set()) {
    this.src = source;
    this.named = source;          // 回避 10：名前と読む await・yield を置き換えたソース（左辺を読み直すときに使う）
    this.tree = tree;
    this.covers = covers;
    this.targets = targets;
    this.forLefts = forLefts;   // P2-014：targets のうち、for-in・for-of の左辺のもの
    this.pm = positions(source);
    this.parens = new WeakSet(); // かっこで囲んだ式（組み直さない・?? の混ぜ方を調べない）
    this.parenRange = new WeakMap(); // かっこで囲んだ式 → かっこを含めた範囲（それを被演算子にする式は、acorn と同じくかっこから始まる）
    this.opAt = new WeakMap();   // 二項演算子の式 → 演算子の位置（構文エラーの位置）
    this.strict = false;         // strict のコードの中か（"use strict"・クラスの中）
  }

  /** 文の並びの先頭に "use strict" があるか（ディレクティブ） */
  useStrict(list) {
    for (const s of list) {
      if (s.name === 'Hashbang') continue;
      const k = this.kids(s);
      if (s.name !== 'ExpressionStatement' || k[0]?.name !== 'String' || !(k.length === 1 || k[1].name === ';')) return false;
      if (this.text(k[0]).slice(1, -1) === 'use strict') return true;
    }
    return false;
  }

  /** strict のコードの中で f を動かす（strict は内側へ引き継ぐ） */
  withStrict(on, f) {
    const outer = this.strict;
    this.strict = outer || on;
    try { return f(); } finally { this.strict = outer; }
  }

  kids(n) {
    const out = [];
    for (let c = n.firstChild; c; c = c.nextSibling) if (!SKIP.has(c.name)) out.push(c);
    return out;
  }
  text(n) { return this.src.slice(n.from, n.to); }
  /** 子の式の始まり・終わり（かっこで囲んだ式は、かっこを含めた所。親の式の範囲に使う） */
  from(e) { return this.parenRange.get(e)?.[0] ?? e.range[0]; }
  to(e) { return this.parenRange.get(e)?.[1] ?? e.range[1]; }
  node(type, from, to, props) {
    return { type, ...props, loc: this.pm.loc(from), end: this.pm.end(to), range: [from, to] };
  }
  /** 文の終わり。P2-109 で補った「;」（元のソースでは空白・コメント）は含めない（本物と同じく、その前の字句で終わる） */
  stmtEnd(n, k) {
    const semi = k[k.length - 1];
    return semi.name === ';' && this.src[semi.from] !== ';' ? k[k.length - 2].to : n.to;
  }
  syntax(ja, at, en) { return new JSSyntaxError(ja, this.pm.loc(at), en); }
  unsupported(what, n, en) { return new JSUnsupportedError(what, this.pm.loc(n.from), en); }

  /** 開き・閉じのかっこの間を、"," で区切った組にする（空の組は穴） */
  groups(list) {
    const out = [[]];
    for (const c of list) {
      if (c.name === ',') out.push([]);
      else out[out.length - 1].push(c);
    }
    if (out.length === 1 && out[0].length === 0) return [];
    if (out.length > 1 && out[out.length - 1].length === 0) out.pop();
    return out;
  }
  inner(n) { const k = this.kids(n); return k.slice(1, -1); }

  /** 回避 6：演算子の被演算子が、かっこのない代入・アロー関数なら構文エラー */
  operand(c) {
    if (c.name === 'AssignmentExpression') throw this.syntax('代入の左辺には、変数かプロパティを書きます', c.from, 'Invalid left-hand side in assignment');
    if (c.name === 'ArrowFunction') throw this.syntax('アロー関数を式の途中に書くときは、かっこで囲みます', c.from, 'Malformed arrow function parameter list');
    return c;
  }

  // ── 演算子の式：平らにして、JS の優先順位で組み直す（回避 4・5・7） ─────────
  /**
   * Lezer の木の二項演算子・条件演算子・（引数のかっこのない）new・前置の演算子を、
   * 被演算子（前に付いた前置の演算子の並び）と演算子の並びに平らにする。かっこの中は 1 つの被演算子
   */
  flatten(n, out = []) {
    const k = this.kids(n);
    const isPrefix = (n.name === 'NewExpression' && !k[2]) || (PREFIX.has(n.name) && k.length > 1 && k.at(-1).name !== 'Star');
    if (n.name === 'BinaryExpression') {
      this.flatten(this.operand(k[0]), out);
      out.push({ op: this.text(k[1]), at: k[1].from });
      this.flatten(this.operand(k[2]), out);
    } else if (n.name === 'ConditionalExpression') {
      this.flatten(this.operand(k[0]), out);
      out.push({ op: '?', at: k[1].from, middle: k[2] });
      this.flatten(k[4], out);
    } else if (n.name === 'YieldExpression' && isPrefix && ['AssignmentExpression', 'ArrowFunction'].includes(k.at(-1).name)) {
      out.push({ node: k.at(-1), prefixes: [n] }); // yield a = b
    } else if (isPrefix) {
      const start = out.length;
      this.flatten(this.operand(k.at(-1)), out);
      out[start].prefixes.unshift(n);
    } else if (n.name === 'PostfixExpression' && PREFIX.has(k[0].name)) {
      // 回避 2：-x++ → -(x++)。後置の ++／-- は、前置の演算子より強く結ぶ
      this.flatten(k[0], out);
      out[out.length - 1].postfix = n;
    } else out.push({ node: n, prefixes: [] });
    return out;
  }

  opExpr(n) {
    const items = this.flatten(n);
    let i = 0;
    const self = this;
    function operand(allowYield) {
      const it = items[i++];
      return prefixed(it, 0, allowYield);
    }
    function prefixed(it, j, allowYield) {
      if (j === it.prefixes.length) return it.postfix ? self.postfix(it.postfix, self.kids(it.postfix), self.expr(it.node)) : self.expr(it.node);
      const p = it.prefixes[j];
      const pk = self.kids(p);
      if (p.name === 'YieldExpression') {
        if (!allowYield || j > 0) throw self.syntax('yield は、式の始めに書きます（途中に書くときは、かっこで囲みます）', p.from, 'Unexpected identifier \'yield\'');
        // yield は代入と同じ弱さ：この後の並び全部を受け取る
        it.prefixes = it.prefixes.slice(1);
        i--;
        const arg = level(1, true);
        return self.node('YieldExpression', p.from, self.to(arg), { delegate: pk[1]?.name === 'Star', argument: arg });
      }
      const arg = prefixed(it, j + 1, false);
      if (p.name === 'NewExpression') return self.node('NewExpression', p.from, self.to(arg), { callee: arg, arguments: [] });
      return self.unary(p, pk, arg, self.to(arg));
    }
    function level(min, allowYield) {
      let left = operand(allowYield);
      for (;;) {
        const it = items[i];
        if (!it) return left;
        const prec = PREC[it.op];
        if (prec < min) return left;
        i++;
        if (it.op === '?') {
          const consequent = self.expr(it.middle);
          const alternate = level(1, true);
          left = self.node('ConditionalExpression', self.from(left), self.to(alternate), { test: left, consequent, alternate });
          continue;
        }
        const right = level(it.op === '**' ? prec : prec + 1, false);
        if (it.op === '**' && (left.type === 'UnaryExpression' || left.type === 'AwaitExpression') && !self.parens.has(left)) {
          throw self.syntax('** の左に -・! などを付けるときは、かっこで囲みます（例：(-x) ** 2）', it.at,
            'Unary operator used immediately before exponentiation expression. Parenthesis must be used to disambiguate operator precedence');
        }
        const logic = e => e.type === 'LogicalExpression' && !self.parens.has(e) && (e.operator === '||' || e.operator === '&&');
        const nullish = e => e.type === 'LogicalExpression' && !self.parens.has(e) && e.operator === '??';
        // 本物（V8）は、混ぜたうちの後に書いた演算子の所で止める
        if ((it.op === '??' && logic(left)) || ((it.op === '||' || it.op === '&&') && nullish(left))) {
          throw self.syntax('?? と ||・&& を混ぜるときは、かっこで囲みます', it.at, `Unexpected token '${it.op}'`);
        }
        if ((it.op === '??' && logic(right)) || ((it.op === '||' || it.op === '&&') && nullish(right))) {
          throw self.syntax('?? と ||・&& を混ぜるときは、かっこで囲みます', self.opAt.get(right), `Unexpected token '${right.operator}'`);
        }
        const type = it.op === '||' || it.op === '&&' || it.op === '??' ? 'LogicalExpression' : 'BinaryExpression';
        left = self.node(type, self.from(left), self.to(right), { left, operator: it.op, right });
        self.opAt.set(left, it.at);
      }
    }
    return level(0, true);
  }

  // ── プログラム・文 ─────────────────────────────────────────────
  program() {
    const top = this.tree.topNode;
    const list = this.kids(top);
    return this.withStrict(this.useStrict(list), () => this.node('Program', 0, this.src.length, { body: this.body(list), sourceType: 'script' }));
  }

  body(list) {
    const out = [];
    let prologue = true;
    for (const s of list) {
      if (s.name === 'Hashbang') continue;
      const st = this.stmt(s);
      if (prologue && st.type === 'ExpressionStatement' && this.kids(s)[0]?.name === 'String') {
        st.directive = this.text(this.kids(s)[0]).slice(1, -1);
      } else prologue = false;
      out.push(st);
    }
    return out;
  }

  stmt(n) {
    const k = this.kids(n);
    switch (n.name) {
      case 'ExpressionStatement': return this.node('ExpressionStatement', n.from, this.stmtEnd(n, k), { expression: this.expr(k[0]) });
      case 'VariableDeclaration': return this.varDecl(n);
      case 'FunctionDeclaration': return this.func(n, 'FunctionDeclaration');
      case 'ClassDeclaration': return this.cls(n, 'ClassDeclaration');
      case 'IfStatement': {
        const elseAt = k.findIndex(c => c.name === 'else');
        return this.node('IfStatement', n.from, n.to, {
          test: this.paren(k[1]), consequent: this.stmt(k[2]), alternate: elseAt >= 0 ? this.stmt(k[elseAt + 1]) : null,
        });
      }
      case 'WhileStatement': return this.node('WhileStatement', n.from, n.to, { test: this.paren(k[1]), body: this.stmt(k[2]) });
      case 'DoStatement': return this.node('DoWhileStatement', n.from, n.to, { body: this.stmt(k[1]), test: this.paren(k[3]) });
      case 'ForStatement': return this.forStmt(n, k);
      case 'SwitchStatement': return this.switchStmt(n, k);
      case 'TryStatement': return this.tryStmt(n, k);
      case 'ReturnStatement': {
        const arg = k[1] && k[1].name !== ';' ? this.expr(k[1]) : null;
        return this.node('ReturnStatement', n.from, n.to, { argument: arg });
      }
      case 'ThrowStatement': return this.node('ThrowStatement', n.from, n.to, { argument: this.expr(k[1]) });
      case 'BreakStatement': case 'ContinueStatement': {
        const label = k[1]?.name === 'Label' ? this.ident(k[1]) : null;
        return this.node(n.name, n.from, n.to, { label });
      }
      case 'DebuggerStatement': return this.node('DebuggerStatement', n.from, n.to, {});
      case 'Block': return this.block(n);
      case 'LabeledStatement': return this.node('LabeledStatement', n.from, n.to, { body: this.stmt(k[2]), label: this.ident(k[0]) });
      case ';': return this.node('EmptyStatement', n.from, n.to, {});
      case 'ImportDeclaration': throw this.unsupported('import', n);
      case 'ExportDeclaration': throw this.unsupported('export', n);
      case 'WithStatement': throw this.unsupported('with 文', n, 'with statement');
      default: throw this.unsupported(n.name, n);
    }
  }

  block(n) { return this.node('BlockStatement', n.from, n.to, { body: this.inner(n).map(s => this.stmt(s)) }); }
  paren(n) { return this.expr(this.kids(n)[1]); }

  varDecl(n, withSemi = true) {
    const k = this.kids(n);
    const kind = this.text(k[0]);
    if (!['let', 'const', 'var'].includes(kind)) throw this.unsupported(kind, k[0]);
    const rest = k.slice(1).filter(c => c.name !== ';');
    const declarations = this.groups(rest).map(g => {
      const id = this.pattern(g[0]);
      if (kind !== 'var' && id.type === 'Identifier' && id.name === 'let') {
        throw this.syntax('let・const で宣言する名前に let は使えません', g[0].from, 'let is disallowed as a lexically bound name');
      }
      const init = g[1]?.name === 'Equals' ? this.expr(g[2]) : null;
      if (kind === 'const' && !init && id.type === 'Identifier') throw this.syntax(CONST_INIT_JA, g[0].from, CONST_INIT_EN);
      // 本物は形を読み終えてから止めるので、形の中の誤り（`let a; let [a];`）が先（cut）
      if (!init && id.type !== 'Identifier') throw Object.assign(this.syntax(DESTRUCT_INIT_JA, g[0].from, DESTRUCT_INIT_EN), { cut: this.pm.loc(g[0].to) });
      const last = g[g.length - 1];
      return this.node('VariableDeclarator', g[0].from, last.to, { id, init });
    });
    const semi = k[k.length - 1];
    const to = !withSemi && semi.name === ';' ? semi.from : this.stmtEnd(n, k);
    return this.node('VariableDeclaration', n.from, to, { declarations, kind });
  }

  forStmt(n, k) {
    const isAwait = k[1].name === 'await';
    const spec = k[isAwait ? 2 : 1];
    // 本体は見出しの後で組み直す（本物は前から読み、見出しの誤り（`for (1 of a) { 2 = 3 }`）で先に止まる）
    const body = () => this.stmt(k[isAwait ? 3 : 2]);
    const s = this.inner(spec);
    if (spec.name === 'ForSpec') {
      let i = 0, init = null, test = null, update = null;
      if (s[i]?.name === 'VariableDeclaration') init = this.varDecl(s[i++], false);
      else if (s[i]?.name === ';') i++;
      else { init = this.expr(s[i++]); i++; }
      if (s[i] && s[i].name !== ';') test = this.expr(s[i++]);
      i++;
      if (s[i]) update = this.expr(s[i]);
      return this.node('ForStatement', n.from, n.to, { init, test, update, body: body() });
    }
    // ForInSpec・ForOfSpec
    let left;
    if (['let', 'const', 'var'].includes(s[0].name)) {
      const id = this.pattern(s[1]);
      left = this.node('VariableDeclaration', s[0].from, s[1].to, {
        declarations: [this.node('VariableDeclarator', s[1].from, s[1].to, { id, init: null })], kind: s[0].name,
      });
      s.splice(0, 1);
    } else {
      // P2-023：for-of の左辺の、かっこのない async（名前そのもの）・let で始まる式は、本物（V8）が誤りにする（for-in は通す）
      const bad = forOfLeftWord(spec, s[0], this.src);
      if (bad) throw this.syntax(bad.ja, bad.at, bad.en);
      left = this.forLeft(s[0]);
    }
    const right = this.expr(s[2]);
    if (spec.name === 'ForOfSpec') return this.node('ForOfStatement', n.from, n.to, { await: isAwait, left, right, body: body() });
    return this.node('ForInStatement', n.from, n.to, { left, right, body: body() });
  }

  switchStmt(n, k) {
    const cases = [];
    for (const c of this.inner(k[2])) {
      if (c.name === 'CaseLabel' || c.name === 'DefaultLabel') {
        const ck = this.kids(c);
        cases.push(this.node('SwitchCase', c.from, c.to, { consequent: [], test: c.name === 'CaseLabel' ? this.expr(ck[1]) : null }));
      } else {
        const cur = cases[cases.length - 1];
        const st = this.stmt(c);
        cur.consequent.push(st);
        cur.end = st.end; cur.range = [cur.range[0], st.range[1]];
      }
    }
    return this.node('SwitchStatement', n.from, n.to, { discriminant: this.paren(k[1]), cases });
  }

  tryStmt(n, k) {
    let handler = null, finalizer = null;
    for (const c of k.slice(2)) {
      const ck = this.kids(c);
      if (c.name === 'CatchClause') {
        const param = ck[1]?.name === '(' ? this.pattern(ck[2]) : null;
        handler = this.node('CatchClause', c.from, c.to, { param, body: this.block(ck[ck.length - 1]) });
      } else if (c.name === 'FinallyClause') finalizer = this.block(ck[1]);
    }
    return this.node('TryStatement', n.from, n.to, { block: this.block(k[1]), handler, finalizer });
  }

  // ── 関数・クラス ─────────────────────────────────────────────
  func(n, type) {
    const k = this.kids(n);
    const async = k.some(c => c.name === 'async');
    const generator = k.some(c => c.name === 'Star');
    const idNode = k.find(c => c.name === 'VariableDefinition');
    const params = k.find(c => c.name === 'ParamList');
    const body = k.find(c => c.name === 'Block');
    const outer = this.inGenerator;
    this.inGenerator = generator;
    try {
      const id = idNode ? this.ident(idNode) : null;   // 関数の名前は、関数の外の strict に従う
      return this.withStrict(this.useStrict(this.inner(body)), () => this.node(type, n.from, n.to, {
        id, expression: false, generator, async, params: this.params(params), body: this.funcBody(body),
      }));
    } finally { this.inGenerator = outer; }
  }

  funcBody(b) { return this.node('BlockStatement', b.from, b.to, { body: this.body(this.inner(b)) }); }

  params(pl) {
    const k = this.kids(pl);
    if (k[0]?.name !== '(') return k.map(c => this.ident(c));
    return this.groups(k.slice(1, -1)).map(g => this.patternElem(g));
  }

  /** [...]? pattern (= 既定値)? の組 */
  patternElem(g) {
    if (g[0].name === 'Spread') {
      return this.node('RestElement', g[0].from, g[1].to, { argument: this.pattern(g[1]) });
    }
    const p = this.pattern(g[0]);
    if (g[1]?.name === 'Equals') return this.node('AssignmentPattern', g[0].from, g[2].to, { left: p, right: this.expr(g[2]) });
    return p;
  }

  arrow(n) {
    const k = this.kids(n);
    const async = k[0].name === 'async';
    const b = k[k.length - 1];
    const isBlock = b.name === 'Block';
    // 引数と「=>」の間では改行できない（本物は「=>」で止める。Lezer は続けて読む）
    const ai = k.findIndex(c => c.name === 'Arrow');
    if (NEWLINE.test(this.src.slice(k[ai - 1].to, k[ai].from))) {
      // 引数の並びの中なら、本物は引数の終わりの所で missing ) after argument list
      if (n.parent?.name === 'ArgList') throw new JSSyntaxError('「=>」は、引数と同じ行に書きます', this.pm.end(k[ai - 1].to), 'missing ) after argument list');
      throw this.syntax('「=>」は、引数と同じ行に書きます', k[ai].from, "Unexpected token '=>'");
    }
    return this.withStrict(isBlock && this.useStrict(this.inner(b)), () => {
      const params = this.params(k.find(c => c.name === 'ParamList'));
      // アロー関数の中身は、ジェネレーターの中ではない（`function* g() { () => { yield; } }` の yield は名前）
      const outer = this.inGenerator;
      this.inGenerator = false;
      try {
        return this.node('ArrowFunctionExpression', n.from, n.to, {
          id: null, expression: !isBlock, generator: false, async, params, body: isBlock ? this.funcBody(b) : this.expr(b),
        });
      } finally { this.inGenerator = outer; }
    });
  }

  cls(n, type) {
    const k = this.kids(n);
    const idNode = k.find(c => c.name === 'VariableDefinition');
    const ext = k.findIndex(c => c.name === 'extends');
    const bodyNode = k[k.length - 1];
    // クラスは、名前・extends の式・中身のすべてが strict のコード
    return this.withStrict(true, () => this.node(type, n.from, n.to, {
      id: idNode ? this.ident(idNode) : null,
      superClass: ext >= 0 ? this.expr(k[ext + 1]) : null,
      body: this.node('ClassBody', bodyNode.from, bodyNode.to, { body: this.inner(bodyNode).filter(c => c.name !== ';').map(c => this.classItem(c)) }),
    }));
  }

  /** 修飾（static・async・get・set・*）と名前を読む */
  member(k) {
    const mods = new Set();
    let i = 0;
    while (['static', 'async', 'get', 'set', 'Star'].includes(k[i]?.name)) mods.add(k[i++].name);
    let key, computed = false;
    if (k[i].name === '[') { key = this.expr(k[i + 1]); computed = true; i += 3; }
    else { key = this.propKey(k[i]); i++; }
    return { mods, key, computed, rest: k.slice(i) };
  }

  propKey(c) {
    switch (c.name) {
      case 'PropertyDefinition': case 'PropertyName': case 'VariableDefinition': return this.node('Identifier', c.from, c.to, { name: this.text(c) });
      case 'PrivatePropertyDefinition': case 'PrivatePropertyName':
        return this.node('PrivateIdentifier', c.from, c.to, { name: this.text(c).slice(1) });
      case 'Number': case 'String': return this.expr(c);
      default: throw this.unsupported(c.name, c);
    }
  }

  method(mods, rest) {
    const params = rest.find(c => c.name === 'ParamList');
    const body = rest.find(c => c.name === 'Block');
    const outer = this.inGenerator;
    this.inGenerator = mods.has('Star');
    try {
      return this.withStrict(this.useStrict(this.inner(body)), () => this.node('FunctionExpression', params.from, body.to, {
        id: null, expression: false, generator: mods.has('Star'), async: mods.has('async'),
        params: this.params(params), body: this.funcBody(body),
      }));
    } finally { this.inGenerator = outer; }
  }

  classItem(c) {
    const k = this.kids(c);
    if (c.name === 'StaticBlock') {
      return this.node('StaticBlock', c.from, c.to, { body: this.inner(k[1]).map(s => this.stmt(s)) });
    }
    const { mods, key, computed, rest } = this.member(k);
    if (c.name === 'MethodDeclaration') {
      const isCtor = !computed && !mods.has('static') && (key.type === 'Identifier' ? key.name : key.value) === 'constructor'; // 文字列の名前 "constructor" も constructor
      // constructor は、ジェネレーター・getter／setter・async にできない（本物と同じ文面。名前の所）
      if (isCtor && mods.has('Star')) throw this.syntax('クラスの constructor は、ジェネレーター（*constructor）にできません', key.range[0], 'Class constructor may not be a generator');
      if (isCtor && (mods.has('get') || mods.has('set'))) throw this.syntax('クラスの constructor は、get・set（アクセサー）にできません', key.range[0], 'Class constructor may not be an accessor');
      if (isCtor && mods.has('async')) throw this.syntax('クラスの constructor は、async にできません', key.range[0], 'Class constructor may not be an async method');
      const kind = isCtor ? 'constructor' : mods.has('get') ? 'get' : mods.has('set') ? 'set' : 'method';
      return this.node('MethodDefinition', c.from, c.to, { static: mods.has('static'), computed, key, kind, value: this.method(mods, rest) });
    }
    // 残りは PropertyDeclaration（ClassBody の中身は、この 3 種類と ";" だけ）
    const eq = rest.findIndex(r => r.name === 'Equals');
    const semi = k[k.length - 1];
    return this.node('PropertyDefinition', c.from, semi.name === ';' ? semi.from : c.to, {
      static: mods.has('static'), computed, key, value: eq >= 0 ? this.expr(rest[eq + 1]) : null,
    });
  }

  // ── パターン ───────────────────────────────────────────────
  ident(n) {
    const name = this.text(n);
    // 回避 8：名前の let（置き換えた所）。strict のコードでは使えない
    if (name === 'let' && this.strict) throw this.syntax(letStrict(n.from)[0], n.from, letStrict(n.from)[1]);
    return this.node('Identifier', n.from, n.to, { name });
  }

  pattern(n) {
    if ((n.name === 'ArrayPattern' || n.name === 'ObjectPattern') && this.covers.has(n.from)) return this.coverPattern(n.from);
    switch (n.name) {
      case 'VariableDefinition': case 'VariableName': return this.ident(n);
      case 'MemberExpression': return this.expr(n);
      case 'ArrayPattern':
        this.restLastPattern(n);
        return this.node('ArrayPattern', n.from, n.to, {
          elements: this.groups(this.inner(n)).map(g => (g.length ? this.patternElem(g) : null)),
        });
      case 'ObjectPattern':
        this.restLastPattern(n);
        return this.node('ObjectPattern', n.from, n.to, {
          properties: this.groups(this.inner(n)).map(g => this.patternProp(g[0])),
        });
      default: throw this.syntax('ここには、変数の名前か分割代入の形を書きます', n.from, 'Invalid destructuring assignment target');
    }
  }

  patternProp(p) {
    const k = this.kids(p);
    if (k[0].name === 'Spread') return this.node('RestElement', p.from, p.to, { argument: this.pattern(k[1]) });
    if (k[0].name === 'VariableDefinition') {
      const key = this.ident(k[0]);
      const value = k[1]?.name === 'Equals'
        ? this.node('AssignmentPattern', p.from, p.to, { left: this.ident(k[0]), right: this.expr(k[2]) })
        : this.ident(k[0]);
      return this.node('Property', p.from, p.to, { method: false, shorthand: true, computed: false, key, kind: 'init', value });
    }
    let i = 0, key, computed = false;
    if (k[0].name === '[') { key = this.expr(k[1]); computed = true; i = 3; } else { key = this.propKey(k[0]); i = 1; }
    const pat = this.pattern(k[i + 1]);
    const value = k[i + 2]?.name === 'Equals'
      ? this.node('AssignmentPattern', k[i + 1].from, k[i + 3].to, { left: pat, right: this.expr(k[i + 3]) })
      : pat;
    return this.node('Property', p.from, p.to, { method: false, shorthand: false, computed, key, kind: 'init', value });
  }

  /** 回避 1：空白にした左辺を、元のソースから式として読み、パターンに直す */
  coverPattern(from) {
    const to = this.covers.get(from);
    const src = letAsName(this.named);
    const masked = blank(src.slice(0, from)) + src.slice(from, to) + blank(src.slice(to));
    const tree = exprParser.parse(masked);
    const err = firstError(tree);
    if (err) throw this.syntax('分割代入の左辺が読めません', err.from, 'Invalid destructuring assignment target');
    const sub = new Converter(this.src, tree, new Map());
    sub.strict = this.strict;
    sub.named = this.named;
    return sub.toPattern(sub.expr(this.kids(tree.topNode)[0]));
  }

  /**
   * P2-023：分割の形の「...」の後に、要素か「,」がある（`[...a, b] = c`・`[...a,] = c`）。本物（V8）は「...」の所で `Rest element must be last element`。
   * e は配列・オブジェクトの式、items はその要素（穴は null）
   */
  restLast(e, items) {
    const i = items.findIndex(x => x?.type === 'SpreadElement');
    if (i < 0) return;
    const rest = items[i];
    if (i === items.length - 1 && !this.src.slice(rest.range[1], e.range[1] - 1).includes(',')) return;
    throw this.syntax(REST_LAST_JA, rest.range[0], 'Rest element must be last element');
  }

  /** P2-023：Lezer の分割の形（ArrayPattern・ObjectPattern）で、「...」の後に要素か「,」がある */
  restLastPattern(n) {
    const at = restNotLast(n);
    if (at !== null) throw this.syntax(REST_LAST_JA, at, 'Rest element must be last element');
  }

  /**
   * P2-023：Lezer がアロー関数の引数と読めなかった、かっこの中（paren）の引数を 1 つずつ確かめる。本物（V8）は、名前・分割の形・その「= 既定値」でない
   * 引数（数・プロパティ・かっこで囲んだ名前など）の所で `Invalid destructuring assignment target`。どれも書ける形なら、ほかの誤り（何もしない）
   */
  arrowParams(paren) {
    const inner = this.inner(paren);
    const list = inner.length === 1 && inner[0].name === 'SequenceExpression' ? this.kids(inner[0]).filter(c => c.name !== ',') : inner;
    const check = c => {
      if (c.name === 'VariableName') return;
      if (c.name === 'ArrayPattern' || c.name === 'ObjectPattern') { this.pattern(c); return; }
      if (c.name === 'ArrayExpression' || c.name === 'ObjectExpression') { this.toPattern(this.expr(c)); return; }
      if (c.name === 'AssignmentExpression' && c.firstChild.nextSibling?.name === 'Equals') { check(c.firstChild); return; }
      throw this.syntax('アロー関数の引数には、名前か分割の形（[ ]・{ }）を書きます（かっこで囲んだ名前や、数・プロパティは書けません）', c.from, 'Invalid destructuring assignment target');
    };
    list.forEach(check);
  }

  /** 式（cover grammar）→ パターン */
  toPattern(e) {
    switch (e.type) {
      case 'Identifier': case 'MemberExpression': return e;
      case 'ArrayExpression':
        this.restLast(e, e.elements);
        return { ...e, type: 'ArrayPattern', elements: e.elements.map(x => (x === null ? null : this.toPattern(x))) };
      case 'ObjectExpression':
        this.restLast(e, e.properties);
        return { ...e, type: 'ObjectPattern', properties: e.properties.map(p => (p.type === 'SpreadElement' ? this.toPattern(p) : { ...p, value: this.toPattern(p.value) })) };
      case 'SpreadElement': return { ...e, type: 'RestElement', argument: this.toPattern(e.argument) };
      case 'AssignmentExpression':
        if (e.operator === '=') return { type: 'AssignmentPattern', left: this.toPattern(e.left), right: e.right, loc: e.loc, end: e.end, range: e.range };
      // fallthrough
      default:
        throw new JSSyntaxError('ここには、変数か、配列・オブジェクトの要素を書きます', e.loc, 'Invalid destructuring assignment target');
    }
  }

  /**
   * 代入の左辺。本物（V8）は、かっこを外して名前・プロパティ（?. を含まない）・（論理代入でなければ）呼び出しなら通す
   * （呼び出し（`f() = 1`）は、実行したときの ReferenceError。++f() と同じ）。それ以外は `Invalid left-hand side in assignment`
   */
  assignTarget(n, op) {
    const e = this.targets.has(n.from) ? this.coverTarget(n.from) : this.target(n);
    if (op === '=' && (e.type === 'ArrayPattern' || e.type === 'ObjectPattern')) return e;
    if (e.type === 'Identifier' || e.type === 'MemberExpression' || (e.type === 'CallExpression' && !['&&=', '||=', '??='].includes(op))) return e;
    throw this.syntax('代入の左辺には、変数かプロパティを書きます', n.from, 'Invalid left-hand side in assignment');
  }

  /**
   * P2-014：for-in・for-of の左辺。本物（V8）は、かっこを外して名前・プロパティ（?. を含まない）・呼び出しなら通し
   * （呼び出しは、実行したときの ReferenceError）、それ以外は `Invalid left-hand side in for-loop`
   */
  forLeft(n) {
    const e = this.forLefts.has(n.from) ? this.coverTarget(n.from) : this.target(n);
    // P2-023：かっこのない `[`・`{` は分割の形（`for ([1] of b)` は Invalid destructuring assignment target）
    if (e.type === 'ArrayExpression' || e.type === 'ObjectExpression') return this.toPattern(e);
    if (['Identifier', 'MemberExpression', 'CallExpression', 'ArrayPattern', 'ObjectPattern'].includes(e.type)) return e;
    throw this.syntax('for の in・of の左には、変数かプロパティを書きます（値を 1 つずつ入れる所です）', n.from, 'Invalid left-hand side in for-loop');
  }

  /** 回避 9：名前に置き換えた左辺を、元のソースから式として読む */
  coverTarget(from) {
    const to = this.targets.get(from);
    const masked = blank(this.named.slice(0, from)) + this.named.slice(from, to) + blank(this.named.slice(to));
    const { tree, covers, targets, forLefts, err } = parseWithCovers(masked, exprParser);
    if (err) throw errorAt(this.src, err, this.pm);
    const sub = new Converter(this.src, tree, covers, targets, forLefts);
    sub.strict = this.strict;
    sub.named = this.named;
    return sub.expr(this.kids(tree.topNode)[0]);
  }

  /** 代入・for…in／of の左辺 */
  target(n) {
    if (n.name === 'VariableName') return this.ident(n);
    if (n.name === 'MemberExpression') return this.expr(n);
    return this.pattern(n);
  }

  // ── 式 ─────────────────────────────────────────────────────
  expr(n) {
    const k = this.kids(n);
    switch (n.name) {
      case 'Number': {
        const t = this.text(n);
        if (t.endsWith('n')) return this.node('Literal', n.from, n.to, { value: BigInt(t.slice(0, -1).replace(/_/g, '')), raw: t, bigint: t.slice(0, -1).replace(/_/g, '') });
        return this.node('Literal', n.from, n.to, { value: Number(t.replace(/_/g, '')), raw: t });
      }
      case 'String': {
        const t = this.text(n);
        if (t.length < 2 || t[t.length - 1] !== t[0]) throw Object.assign(this.syntax('文字列が閉じていません（同じ行のうちに、引用符で閉じます）', n.from, 'Invalid or unexpected token'), { openString: n.from });
        return this.node('Literal', n.from, n.to, { value: cook(t.slice(1, -1)), raw: t });
      }
      case 'BooleanLiteral': return this.node('Literal', n.from, n.to, { value: this.text(n) === 'true', raw: this.text(n) });
      case 'null': return this.node('Literal', n.from, n.to, { value: null, raw: 'null' });
      case 'RegExp': {
        const t = this.text(n);
        const i = t.lastIndexOf('/');
        const pattern = t.slice(1, i), flags = t.slice(i + 1);
        let value = null;
        // 補った「;」の後で初めて正規表現と読めたもの（`x => { }\n/ 2`）は、閉じていない正規表現（P2-021 と同じ文面）
        if (regExpUnclosed(this.src, n.from)) throw this.syntax('正規表現が閉じていません（「/」で始めた正規表現は、同じ行のうちに「/」で閉じます）', n.from, 'Invalid regular expression: missing /');
        try { value = new RegExp(pattern, flags); } catch { throw this.syntax('正規表現が正しくありません', n.from, `Invalid regular expression: /${pattern}/${flags}`); }
        return this.node('Literal', n.from, n.to, { value, raw: t, regex: { pattern, flags } });
      }
      case 'TemplateString': return this.template(n);
      case 'PrivatePropertyName': return this.propKey(n); // #x in obj
      case 'VariableName':
        // 引数のない yield を、Lezer は名前と読む
        if (this.inGenerator && this.text(n) === 'yield') return this.node('YieldExpression', n.from, n.to, { delegate: false, argument: null });
        return this.ident(n);
      case 'this': return this.node('ThisExpression', n.from, n.to, {});
      case 'super': return this.node('Super', n.from, n.to, {});
      case 'ParenthesizedExpression': { const e = this.expr(k[1]); this.parens.add(e); this.parenRange.set(e, [n.from, n.to]); return e; }
      case 'SequenceExpression':
        return this.node('SequenceExpression', n.from, n.to, { expressions: k.filter(c => c.name !== ',').map(c => this.expr(c)) });
      case 'ArrayExpression':
        return this.node('ArrayExpression', n.from, n.to, { elements: this.groups(this.inner(n)).map(g => (g.length ? this.spreadable(g) : null)) });
      case 'ObjectExpression': return this.node('ObjectExpression', n.from, n.to, { properties: this.inner(n).filter(c => c.name !== ',').map(p => this.prop(p)) });
      case 'MemberExpression': case 'CallExpression': {
        const { node, optional } = this.chain(n);
        return optional ? this.node('ChainExpression', n.from, n.to, { expression: node }) : node;
      }
      case 'NewExpression':
        if (!k[2]) return this.opExpr(n);
        return this.node('NewExpression', n.from, n.to, { callee: this.expr(k[1]), arguments: this.args(k[2]) });
      case 'NewTarget':
        return this.node('MetaProperty', n.from, n.to, { meta: this.ident(k[0]), property: this.ident(k[2]) });
      case 'UnaryExpression': return this.opExpr(n);
      case 'PostfixExpression': return PREFIX.has(k[0].name) ? this.opExpr(n) : this.postfix(n, k);
      case 'AwaitExpression': return this.opExpr(n);
      case 'YieldExpression': {
        if (k.length > 1 && k.at(-1).name !== 'Star') return this.opExpr(n);
        return this.node('YieldExpression', n.from, n.to, { delegate: k[1]?.name === 'Star', argument: null });
      }
      case 'BinaryExpression': case 'ConditionalExpression': return this.opExpr(n);
      case 'AssignmentExpression':
        {
        const operator = this.text(k[1]);
        return this.node('AssignmentExpression', n.from, n.to, { operator, left: this.assignTarget(k[0], operator), right: this.expr(k[2]) });
      }
      case 'ArrowFunction': return this.arrow(n);
      case 'FunctionExpression': return this.func(n, 'FunctionExpression');
      case 'ClassExpression': return this.cls(n, 'ClassExpression');
      case 'TaggedTemplateExpression':
        return this.node('TaggedTemplateExpression', n.from, n.to, { tag: this.expr(k[0]), quasi: this.template(k[1], true) });
      case 'DynamicImport': case 'ImportMeta': throw this.unsupported('import', n);
      default: throw this.unsupported(n.name, n);
    }
  }

  spreadable(g) {
    if (g[0].name === 'Spread') return this.node('SpreadElement', g[0].from, g[1].to, { argument: this.expr(g[1]) });
    return this.expr(g[0]);
  }
  args(argList) { return this.groups(this.inner(argList)).map(g => this.spreadable(g)); }

  prop(p) {
    const k = this.kids(p);
    if (k[0].name === 'Spread') return this.node('SpreadElement', p.from, p.to, { argument: this.expr(k[1]) });
    const { mods, key, computed, rest } = this.member(k);
    if (rest.some(r => r.name === 'ParamList')) {
      const kind = mods.has('get') ? 'get' : mods.has('set') ? 'set' : 'init';
      return this.node('Property', p.from, p.to, { method: kind === 'init', shorthand: false, computed, key, kind, value: this.method(mods, rest) });
    }
    if (rest.length === 0) {
      return this.node('Property', p.from, p.to, { method: false, shorthand: true, computed: false, key, kind: 'init', value: this.ident(k[0]) });
    }
    return this.node('Property', p.from, p.to, { method: false, shorthand: false, computed, key, kind: 'init', value: this.expr(rest[1]) });
  }

  /** 呼び出し・メンバーの並び。?. があれば ChainExpression で包む（ESTree） */
  chain(n) {
    const k = this.kids(n);
    const head = k[0];
    const inner = head.name === 'MemberExpression' || head.name === 'CallExpression' ? this.chain(head) : { node: this.expr(head), optional: false };
    const opt = k[1].name === '?.';
    if (n.name === 'CallExpression') {
      const node = this.node('CallExpression', n.from, n.to, { callee: inner.node, arguments: this.args(k[k.length - 1]), optional: opt });
      return { node, optional: inner.optional || opt };
    }
    const br = k.findIndex(c => c.name === '[');
    const node = br >= 0
      ? this.node('MemberExpression', n.from, n.to, { object: inner.node, property: this.expr(k[br + 1]), computed: true, optional: opt })
      : this.node('MemberExpression', n.from, n.to, { object: inner.node, property: this.propKey(k[2]), computed: false, optional: opt });
    return { node, optional: inner.optional || opt };
  }

  unary(n, k, argument, to) {
    if (n.name === 'YieldExpression') return this.node('YieldExpression', n.from, to, { delegate: k[1]?.name === 'Star', argument });
    const op = this.text(k[0]);
    if (op === '++' || op === '--') { this.updateTarget(argument, 'prefix'); return this.node('UpdateExpression', n.from, to, { operator: op, prefix: true, argument }); }
    if (n.name === 'AwaitExpression') return this.node('AwaitExpression', n.from, to, { argument });
    return this.node('UnaryExpression', n.from, to, { operator: op, prefix: true, argument });
  }

  /** 後置の ++／--（argument は、前置の演算子を外した被演算子を組み直したもの） */
  postfix(n, k, argument = this.expr(k[0])) {
    const op = this.text(k[1]);
    if (op === '!') throw this.unsupported('TypeScript の !', k[1]);
    this.updateTarget(argument, 'postfix');
    return this.node('UpdateExpression', this.from(argument), n.to, { operator: op, prefix: false, argument });
  }

  /** ++・-- の対象。呼び出し（++f()）は、本物（V8）が構文エラーにせず、実行したときに ReferenceError にする（acorn は構文エラー） */
  updateTarget(e, where) {
    if (e.type !== 'Identifier' && e.type !== 'MemberExpression' && e.type !== 'CallExpression') {
      throw new JSSyntaxError('++・-- は、変数かプロパティに付けます', e.loc, `Invalid left-hand side expression in ${where} operation`);
    }
  }

  /** テンプレート。誤ったエスケープは、タグがなければ構文エラー、タグ付きなら cooked を null にする（ESTree・acorn と同じ） */
  template(n, tagged = false) {
    const quasis = [], expressions = [];
    let start = n.from + 1;
    const pieces = this.kids(n).filter(c => c.name === 'Interpolation');
    const quasi = (from, to, tail) => {
      const bad = badEscape(this.src.slice(from, to));
      if (bad && !tagged) throw this.syntax(bad.ja, from + bad.at, bad.en);
      const raw = this.src.slice(from, to).replace(/\r\n?/g, '\n');
      return this.node('TemplateElement', from, to, { value: { raw, cooked: bad ? null : cook(raw) }, tail });
    };
    for (const p of pieces) {
      quasis.push(quasi(start, p.from, false));
      const pk = this.kids(p);
      if (pk.length !== 3) throw this.syntax('${ } の中に式を書きます', p.from, 'Unexpected token \'}\'');
      expressions.push(this.expr(pk[1]));
      start = p.to;
    }
    // 守り（閉じていないテンプレートは、先に errorAt がファイルの終わりの行の Unexpected end of input にする。本物と同じ）
    if (this.src[n.to - 1] !== '`' || n.to - 1 < start) throw this.syntax('テンプレート文字列が閉じていません（「`」で閉じます）', this.src.length, 'Unexpected end of input');
    quasis.push(quasi(start, n.to - 1, true));
    return this.node('TemplateLiteral', n.from, n.to, { expressions, quasis });
  }
}

/**
 * 閉じていないテンプレート（`` `a ``）があるか。${ } はどれも閉じていて、終わりの「`」だけがないもの
 * （`\``（エスケープした「`」）は閉じる印にならない。閉じていない ${ は、本物が別の文面 Missing } in template expression にする）
 */
function openTemplate(tree, source) {
  let open = false;
  tree.iterate({
    enter(n) {
      if (open || n.name !== 'TemplateString') return;
      let start = n.from + 1;
      for (let c = n.node.firstChild; c; c = c.nextSibling) {
        if (c.name !== 'Interpolation') continue;
        if (c.lastChild?.name !== 'InterpolationEnd') return;
        start = c.to;
      }
      let slashes = 0;
      while (source[n.to - 2 - slashes] === '\\' && n.to - 2 - slashes >= start) slashes++;
      open = n.to - 1 < start || source[n.to - 1] !== '`' || slashes % 2 === 1;
    },
  });
  return open;
}

/** 構文エラーの文面（V8 に近づける。Phase 0 は大まかに） */
function errorAt(source, err, pm, template = false) {
  let p = err.from;
  while (p < source.length && /\s/.test(source[p])) p++;
  // 本物（V8）は、ファイルの終わりの行を出す（終わりの改行の後の、空の行も数える）。閉じていないテンプレートも同じ
  if (p >= source.length) {
    const ja = template ? 'テンプレート文字列が閉じていません（「`」で閉じます）' : 'プログラムが途中で終わっています（かっこの閉じ忘れなど）';
    return new JSSyntaxError(ja, pm.loc(source.length), 'Unexpected end of input');
  }
  // `#b`（private の名前）は、本物が 1 つの名前の字句と読む（`a #b` は Unexpected identifier '#b'。P2-016）
  const m = /^#[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/u.exec(source.slice(p))
    ?? /^(?:[A-Za-z_$][\w$]*|\d[\w.]*|"[^"\n]*"?|'[^'\n]*'?|=>|\?\.(?!\d)|\.\.\.|>>>=|(?:\*\*|&&|\|\||\?\?|<<|>>>?)=?|[!=]==?|[-+*%&|^<>]=|\+\+|--|\S)/.exec(source.slice(p));
  const tok = m[0];
  let en;
  if (tok[0] === '#') en = `Unexpected identifier '${tok}'`;
  // 書けない所のテンプレート（`` `${{` `` は、{ の後の「`」が、オブジェクトのプロパティの名前の所に来る）。P2-020
  else if (tok === '`') return new JSSyntaxError('ここにテンプレート文字列（「`」で囲んだもの）は書けません', pm.loc(p), 'Unexpected template string');
  else if (/^\d/.test(tok)) en = 'Unexpected number';
  else if (/^["']/.test(tok)) en = 'Unexpected string';
  else if (/^[A-Za-z_$]/.test(tok)) en = /^(?:let|const|var|if|else|for|while|do|return|function|class|new|this|null|true|false|typeof|switch|case|default|break|continue|try|catch|finally|throw|in|of|instanceof|delete|void)$/.test(tok) ? `Unexpected token '${tok}'` : `Unexpected identifier '${tok}'`;
  else en = `Unexpected token '${tok}'`;
  return new JSSyntaxError(`ここで「${tok}」は書けません`, pm.loc(p), en);
}

/**
 * 呼び出しの引数の並びで、引数の後に「,」でも「)」でもないものが来た（閉じかっこ忘れ・「,」の書き忘れ）なら、引数の終わりの位置を返す。
 * 本物（V8）は `missing ) after argument list` を、引数の最後の字の行で出す（次の字の行ではない）。
 * `f(1 =>`（矢印）は本物が別の文面にするので、ここでは扱わない
 */
function unclosedArgumentEnd(source, err) {
  let first = err, prev = err.prevSibling;
  while (prev && SKIP.has(prev.name)) { first = prev; prev = prev.prevSibling; }
  // Lezer は、名前の後の誤りを、名前のノードの中に入れる（`f(a b)` は VariableName(⚠)、`f(a /* x */ b)` は VariableName(BlockComment, ⚠)）。
  // 名前が引数の右の端（`f(a = b c)`・`f(x => y z)` など）なら、引数はそこで終わっている
  if (!prev && err.parent.name === 'VariableName') {
    let n = err.parent;
    while (n.parent.name !== 'ArgList' && n.parent.to === n.to) n = n.parent;
    if (n.parent.name !== 'ArgList') return null;
    let end = first.from;
    while (/\s/.test(source[end - 1])) end--;
    return end;
  }
  if (err.parent.name !== 'ArgList' || err.firstChild?.name === 'Arrow') return null;
  // `f(...,1)`：中身のない「...」の次の「,」は、本物が `Unexpected token ','`
  return prev.name === '(' || prev.name === ',' || prev.name === 'Spread' ? null : prev.to;
}

/** コードでない所（中の文字を調べない）。テンプレートは ${ } の中だけコード */
const TEXT = new Set(['String', 'LineComment', 'BlockComment', 'RegExp']);
const ID_START = /[\p{ID_Start}$_]/u;
const ID_PART = /[\p{ID_Continue}$‌‍]/u;
const SPACE = /[\s\p{Zs}﻿]/u;

/**
 * コードの中で、最初の書けない文字（本物は `Invalid or unexpected token`）の位置。なければ null。
 * Lezer は 0xA1 以上の文字をすべて名前の文字と読み（`f（1）` は 1 つの名前）、`#`・`@`・`\` を誤りの印にするので、ここで見る。
 * 書ける：空白（全角の空白も）・名前の文字（全角の英字も）・ASCII の記号。`#` は `#x`（private の名前）と先頭の `#!` だけ、
 * `\` は名前の中の `\u` だけ。`@`（デコレーター）は、本物（Node 22）がまだ読めないので、いつも書けない（P2-016）
 */
function invalidChar(source) {
  const { skip, unclosed } = codeSkips(source);
  let k = 0;
  for (let i = 0; i < source.length;) {
    while (k < skip.length && skip[k][1] <= i) k++;
    if (k < skip.length && skip[k][0] <= i) {
      if (unclosed.has(skip[k][0])) return skip[k][0];
      i = skip[k][1];
      continue;
    }
    const ch = String.fromCodePoint(source.codePointAt(i));
    const prev = i > 0 ? source[i - 1] : '';
    const ok = ch < '\x80'
      ? (ch >= ' ' && ch < '\x7f' && !'#@\\'.includes(ch)) || '\t\n\v\f\r'.includes(ch)
        || (ch === '#' && (ID_START.test(source[i + 1] ?? '') || source.startsWith('\\u', i + 1))) || (ch === '\\' && source[i + 1] === 'u')
      : SPACE.test(ch) || ID_START.test(ch) || (ID_PART.test(ch) && ID_PART.test(prev));
    if (!ok) return i;
    i += ch.length;
  }
  return null;
}

/**
 * コードでない所（文字列・コメント・正規表現・テンプレートの文字の所・先頭の #!）の [from, to] の並びと、
 * 閉じていない `/*` の位置の集まり（本物は `/*` の所で `Invalid or unexpected token`。P2-015）
 */
function codeSkips(source) {
  const skip = [];
  const unclosed = new Set();
  parser.parse(source).iterate({
    enter(n) {
      if (n.name === 'BlockComment' && (n.to - n.from < 4 || !source.startsWith('*/', n.to - 2))) unclosed.add(n.from);
      if (TEXT.has(n.name) || (n.name === 'Hashbang' && n.from === 0)) { skip.push([n.from, n.to]); return false; }
      if (n.name === 'TemplateString') {
        let p = n.from;
        for (let c = n.node.firstChild; c; c = c.nextSibling) {
          if (c.name !== 'Interpolation') continue;
          skip.push([p, c.from]);
          p = c.to;
          // Lezer は、${ } の中の名前の \u（`${b}`・`${ab}`）で ${ } を閉じ、その後をテンプレートの文字と読むので、その名前まではコードとする
          if (c.lastChild?.name !== 'InterpolationEnd') p += /^(?:\\u(?:\{[^}]*\}?|[0-9a-fA-F]{0,4})|[\p{ID_Continue}$])*/u.exec(source.slice(p))[0].length;
          // その後の、\u でない「\」（`${\x}`）は、本物が書けない文字にする（P2-020）。そこから後をコードとする（書けない文字は、そこが最初）
          if (c.lastChild?.name !== 'InterpolationEnd' && source[p] === '\\') return false;
        }
        skip.push([p, n.to]);
      }
    },
  });
  skip.sort((a, b) => a[0] - b[0]);
  return { skip, unclosed };
}

/** 名前の中のエスケープの誤りの日本語 */
const NAME_ESCAPE_JA = '名前の中の「\\u」の後には、16 進の数字を 4 つか、{ } で囲んだ 16 進の数字を書きます（例：\\u0041・\\u{41}）';

/**
 * P2-013：名前の中の `\u` エスケープ（`a\u0062` は名前 ab。本物は通す）。Lezer は `\` を読めないので、
 * エスケープを含む名前を、読み解いた名前と、残りを空白で埋めたもの（同じ長さ。行・列は変わらない）に置き換える。
 * 返すもの：{ text（置き換えたソース）, runs（[{ from, to, name }]）, bad（最初の誤ったエスケープ { cut（名前の始まり）, at（「\」）, en, ja } か null） }。
 * 誤り：`\u` の後に 16 進が 4 つも `{16 進}` もない（Invalid Unicode escape sequence）・`\u{ }` が 10FFFF より大きい（Undefined Unicode code-point）・
 * 表す文字が名前に使えない（`\u0031x`・`a\u0020b`。Invalid or unexpected token）
 */
function identEscapes(source) {
  // Lezer は `${\u0062}` の `\u` をテンプレートの文字と読むので、置き換えた後のソースで、もう一度探す
  const runs = [];
  let text = source;
  for (;;) {
    const found = escapeRuns(text);
    runs.push(...found.runs);
    let out = '';
    let q = 0;
    for (const r of found.runs) { out += text.slice(q, r.from) + r.name + ' '.repeat(r.to - r.from - r.name.length); q = r.to; }
    text = out + text.slice(q);
    if (found.bad || found.runs.length === 0) return { text, runs: runs.sort((a, b) => a.from - b.from), bad: found.bad };
  }
}

/** identEscapes の 1 回分：コードの所の、エスケープを含む名前の並びと、最初の誤り */
function escapeRuns(source) {
  const runs = [];
  let bad = null;
  if (!source.includes('\\u')) return { runs, bad };
  const { skip } = codeSkips(source);
  let k = 0;
  const isPart = (i) => { const c = source.codePointAt(i); return c !== undefined && (ID_PART.test(String.fromCodePoint(c)) || source[i] === '$'); };
  for (let i = 0; i < source.length && !bad; i++) {
    while (k < skip.length && skip[k][1] <= i) k++;
    if (k < skip.length && skip[k][0] <= i) { i = skip[k][1] - 1; continue; }
    if (source[i] !== '\\' || source[i + 1] !== 'u') continue;
    let from = i;
    while (from > 0 && isPart(from - 1)) from--;
    if (from > 0 && /[\uDC00-\uDFFF]/.test(source[from]) && isPart(from - 2)) from -= 2;
    let name = source.slice(from, i);
    let p = i;
    for (;;) {
      if (source[p] === '\\' && source[p + 1] === 'u') {
        const m = /^\{([0-9a-fA-F]+)\}|^[0-9a-fA-F]{4}/.exec(source.slice(p + 2));
        if (!m) { bad = { cut: from, at: p, en: 'Invalid Unicode escape sequence', ja: NAME_ESCAPE_JA }; break; }
        const code = parseInt(m[1] ?? m[0], 16);
        if (code > 0x10ffff) { bad = { cut: from, at: p, en: 'Undefined Unicode code-point', ja: '名前の中の「\\u{ }」の数が大きすぎます（10FFFF までです）' }; break; }
        const ch = String.fromCodePoint(code);
        if (!(name === '' ? ID_START.test(ch) || ch === '$' : ID_PART.test(ch) || ch === '$')) {
          bad = { cut: from, at: p, en: 'Invalid or unexpected token', ja: `「${source.slice(p, p + 2 + m[0].length)}」が表す文字は、名前には使えません` };
          break;
        }
        name += ch;
        p += 2 + m[0].length;
      } else if (isPart(p)) {
        const c = String.fromCodePoint(source.codePointAt(p));
        name += c;
        p += c.length;
      } else break;
    }
    if (bad) break;
    runs.push({ from, to: p, name });
    i = p - 1;
  }
  return { runs, bad };
}

/** いつも予約されている語（エスケープで書くと、名前の所でも本物は誤りにする） */
const RESERVED = new Set(('break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof '
  + 'new null return super switch this throw true try typeof var void while with').split(' '));
/** 場所によってキーワードになる語（キーワードとして使った所だけ誤り） */
const CONTEXTUAL = new Set(['async', 'await', 'yield', 'get', 'set', 'static', 'of', 'target']);

/**
 * P2-013：エスケープで書いたキーワード（`\u0069f (1)`・`x = \u0074rue`・`\u0061sync function f() {}`）。本物は `Keyword must not contain escaped characters`。
 * プロパティの名前（`o.\u0069f`・`{ \u0069f: 1 }`・`class A { \u0069f() {} }`）は通す。最初のものの { cut, at, en, ja } か null
 */
function escapedKeyword(text, runs) {
  const words = runs.filter(r => RESERVED.has(r.name) || CONTEXTUAL.has(r.name));
  if (words.length === 0) return null;
  const tree = parser.parse(text);
  for (const r of words) {
    const n = tree.resolveInner(r.from, 1);
    const ja = `キーワード「${r.name}」は、「\\u」のエスケープを使って書けません（そのまま「${r.name}」と書きます）`;
    if (n.parent?.name === 'NewTarget') return { cut: r.from, at: r.from, en: "'new.target' must not contain escaped characters", ja };
    const prop = n.name === 'PropertyName' || (n.name === 'PropertyDefinition' && n.nextSibling !== null);
    const ok = RESERVED.has(r.name) ? prop : prop || ['VariableName', 'VariableDefinition', 'PropertyDefinition', 'Label'].includes(n.name);
    if (!ok) return { cut: r.from, at: r.from, en: 'Keyword must not contain escaped characters', ja };
  }
  return null;
}

/** 書けない文字の構文エラー。全角の英数字・記号は、半角で書くことを勧める */
function invalidCharError(source, at, pm) {
  if (source.startsWith('/*', at)) return new JSSyntaxError('コメントが閉じていません（「/*」で始めたコメントは、「*/」で閉じます）', pm.loc(at), 'Invalid or unexpected token');
  const ch = String.fromCodePoint(source.codePointAt(at));
  const c = ch.codePointAt(0);
  const half = c >= 0xff01 && c <= 0xff5e ? String.fromCharCode(c - 0xfee0) : null;
  const ja = half ? `全角の「${ch}」は書けません（半角の「${half}」で書きます）`
    : ch === '@' ? '「@」（デコレーター）は、まだ JavaScript（Node 22）では書けません' : `「${ch}」は、文字列・コメントの外には書けません`;
  return new JSSyntaxError(ja, pm.loc(at), 'Invalid or unexpected token');
}

/** ソース（書けない文字のないもの）→ ESTree の Program */
function parseSource(source) {
  const { tree, named, covers, targets, forLefts, err: lezerErr } = parseWithCovers(source);
  // 引数の並びの空の所（`f(1,,2)`）は、Lezer が誤りにしないので、ここで誤りの所にする
  const hole = argumentHole(tree, lezerErr?.from);
  const err = hole !== null ? { from: hole, hole: true } : lezerErr;
  if (err) {
    // 誤りより前の、書けない代入の左辺（本物は、左辺の次の代入の演算子で止める）
    const conv = new Converter(source, tree, covers, targets, forLefts);
    conv.named = named;
    // 誤りより前の、値のない const（本物は、そこで止める）
    // 誤りより前の、1 つの文の所の宣言（`if (a) let x = 1` は、Lezer が x で誤りにするが、本物は let で止める）
    const single = singleStatement(tree, source, err.from);
    const noInit = constWithoutInit(tree, source, single?.at ?? err.from);
    const limit = noInit?.cut ?? single?.at ?? err.from;
    // 誤りより前の、同じ名前の宣言（for の「;」を「,」と書き間違えた `for (let i = 0, i < 3, i++)` は、本物がここで止める）
    const redecl = redeclared(tree, source, limit);
    // 誤りより前の、使えない所の break・continue・return（`return\n1 +;` は、本物が return で止める）
    const jump = illegalJump(tree, source, redecl?.at ?? limit);
    // 誤りより前の、async の外の await・ジェネレーターの外の yield（`await f();\n)` は、本物が await で止める）
    const word = contextWords(tree, source, jump?.at ?? redecl?.at ?? limit);
    // 誤りより前の、使えない所の super（`super(1;` は、本物が super で止める）
    const sup = superWord(tree, source, word?.at ?? jump?.at ?? redecl?.at ?? limit);
    // 誤りより前の、テンプレートの誤ったエスケープ（`` `\x` +; `` は、本物がテンプレートで止める）
    const esc = templateEscape(tree, source, sup?.at ?? word?.at ?? jump?.at ?? redecl?.at ?? limit);
    // 誤りより前の、for-of の左辺の async・let（`for (let.x of a) +;` は、本物が let で止める）
    const ofWord = forOfLeftWords(tree, source, esc?.at ?? sup?.at ?? word?.at ?? jump?.at ?? redecl?.at ?? limit);
    // 誤りより前の、constructor にできない修飾（`*constructor( }` は、本物が名前で止める）
    const ctor = badConstructor(tree, source, ofWord?.at ?? esc?.at ?? sup?.at ?? word?.at ?? jump?.at ?? redecl?.at ?? limit);
    const stop = ctor?.at ?? ofWord?.at ?? esc?.at ?? sup?.at ?? word?.at ?? jump?.at ?? redecl?.at ?? limit;
    // 誤りより前に本物が気づく、宣言していない private の名前（`o.#a; 1 +;` は、本物が #a で止める）
    const priv = privateName(tree, source, stop);
    for (const [from] of [...targets].sort((a, b) => a[0] - b[0])) {
      if (from >= (priv?.order ?? stop)) break;
      if (forLefts.has(from)) { conv.forLeft({ name: 'VariableName', from }); continue; }
      const op = ASSIGN_OP.exec(source.slice(nextToken(source, targets.get(from))))[0];
      conv.assignTarget({ name: 'VariableName', from }, op);
    }
    // 閉じていない文字列は、Lezer が行の終わりで閉じて次の行で誤りにするので、先に見る（本物は文字列の行で止める）
    let open = null;
    tree.iterate({ to: stop, enter(n) { if (open !== null) return false; if (n.name === 'String' && source[n.from] !== '`') { const t = source.slice(n.from, n.to); if (t.length < 2 || t.at(-1) !== t[0]) open = n.from; } } });
    const pm = positions(source);
    if (open !== null) throw Object.assign(new JSSyntaxError('文字列が閉じていません（同じ行のうちに、引用符で閉じます）', pm.loc(open), 'Invalid or unexpected token'), { openString: open });
    if (priv !== null) throw new JSSyntaxError(priv.ja, pm.loc(priv.at), priv.en);
    if (ctor !== null) throw new JSSyntaxError(ctor.ja, pm.loc(ctor.at), ctor.en);
    if (ofWord !== null) throw new JSSyntaxError(ofWord.ja, pm.loc(ofWord.at), ofWord.en);
    if (esc !== null) throw new JSSyntaxError(esc.ja, pm.loc(esc.at), esc.en);
    if (sup !== null) throw new JSSyntaxError(sup.ja, pm.loc(sup.at), sup.en);
    if (word !== null) throw new JSSyntaxError(word.ja, pm.loc(word.at), word.en);
    if (jump !== null) throw new JSSyntaxError(jump.ja, pm.loc(jump.at), jump.en);
    if (redecl !== null) throw redeclaredError(redecl, pm);
    if (noInit !== null) throw new JSSyntaxError(noInit.ja, pm.loc(noInit.at), noInit.en);
    if (single !== null) throw new JSSyntaxError(single.ja, pm.loc(single.at), single.en);
    if (err.argEnd !== undefined) throw new JSSyntaxError('関数を呼ぶときの引数の並びが閉じていません（「)」の閉じ忘れか、引数の間の「,」の書き忘れ）', pm.end(err.argEnd), 'missing ) after argument list');
    if (err.templateEnd !== undefined) throw new JSSyntaxError('${ } の中には式を 1 つだけ書き、「}」で閉じます', pm.end(err.templateEnd), 'Missing } in template expression');
    if (err.postfix) throw errorAt(source, err, pm);
    if (err.hole) throw new JSSyntaxError('引数の並びに、空の所があります（「,」と「,」の間に引数を書くか、「,」を 1 つ消します）', pm.loc(err.from), "Unexpected token ','");
    const arrow = malformedArrow(err);
    if (arrow !== null) throw new JSSyntaxError('「=>」の前に書けるのは、引数の名前か、かっこで囲んだ引数の並び（`(a, b) =>`）だけです', pm.loc(arrow), 'Malformed arrow function parameter list');
    const paren = parenArrow(err);
    if (paren !== null) conv.arrowParams(paren);
    const brace = missingBrace(err);
    if (brace !== null) throw new JSSyntaxError('${ } の中には式を 1 つだけ書き、「}」で閉じます', pm.loc(brace), 'Missing } in template expression');
    const argEnd = unclosedArgumentEnd(source, err);
    if (argEnd !== null) throw new JSSyntaxError('関数を呼ぶときの引数の並びが閉じていません（「)」の閉じ忘れか、引数の間の「,」の書き忘れ）', pm.end(argEnd), 'missing ) after argument list');
    throw errorAt(source, err, pm, openTemplate(tree, source));
  }
  // 同じ名前の宣言・使えない所の break・async の外の await などは、組み直すときに出る構文エラー（値のない const など）のうち、それより前のものの後で出す（本物は前から読んで先に出会う誤りで止まる）
  const single = singleStatement(tree, source);
  const redecl = redeclared(tree, source, single?.at);
  const jump = illegalJump(tree, source, redecl?.at ?? single?.at);
  const word = contextWords(tree, source, jump?.at ?? redecl?.at ?? single?.at);
  const sup = superWord(tree, source, word?.at ?? jump?.at ?? redecl?.at ?? single?.at);
  const pm = positions(source);
  // 宣言していない private の名前は、本物が気づく所（order）で比べる。クラスの外のものは使った所、クラスの中のものはクラスの終わり
  const priv = privateName(tree, source, sup?.at ?? word?.at ?? jump?.at ?? redecl?.at ?? single?.at);
  const earlyErr = priv ? new JSSyntaxError(priv.ja, pm.loc(priv.at), priv.en)
    : sup ? new JSSyntaxError(sup.ja, pm.loc(sup.at), sup.en)
    : word ? new JSSyntaxError(word.ja, pm.loc(word.at), word.en)
    : jump ? new JSSyntaxError(jump.ja, pm.loc(jump.at), jump.en)
    : redecl ? redeclaredError(redecl, pm)
    : single && new JSSyntaxError(single.ja, pm.loc(single.at), single.en);
  const earlyLoc = priv ? pm.loc(priv.order) : earlyErr?.loc;
  let program;
  try {
    const conv = new Converter(source, tree, covers, targets, forLefts);
    conv.named = named;
    program = conv.program();
  } catch (e) {
    const before = (a, b) => a.line < b.line || (a.line === b.line && a.column < b.column);
    if (earlyErr && e instanceof JSSyntaxError && !before(e.cut ?? e.loc, earlyLoc)) throw earlyErr;
    // まだ扱わない文（with など）より、本物が出す構文エラーが先（P2-024。`with (a) function f() {}`）
    if (earlyErr && e instanceof JSUnsupportedError) throw earlyErr;
    throw e;
  }
  if (earlyErr) throw earlyErr;
  return program;
}

/** p の行の終わり */
const lineEnd = (source, p) => { const n = source.indexOf('\n', p); return n < 0 ? source.length : n; };

/** 文字列・テンプレートの文字の所の [from, to] の並びと、中に \u2028・\u2029 のある最初の 1 行のコメントの、その字の位置 */
function literalRanges(text) {
  const ranges = [];
  let comment = null;
  parser.parse(text).iterate({
    enter(n) {
      if (n.name === 'String') { ranges.push([n.from, n.to]); return false; }
      if (n.name === 'LineComment') {
        const m = /[\u2028\u2029]/.exec(text.slice(n.from, n.to));
        if (m && (comment === null || n.from + m.index < comment)) comment = n.from + m.index;
        return false;
      }
      if (n.name === 'TemplateString') {
        let p = n.from;
        for (let c = n.node.firstChild; c; c = c.nextSibling) if (c.name === 'Interpolation') { ranges.push([p, c.from]); p = c.to; }
        ranges.push([p, n.to]);
      }
    },
  });
  return { ranges, comment };
}

/**
 * P2-015：行の区切り。本物（V8）は \r 単独・\u2028・\u2029 も行の区切りにする（1 行のコメントもそこで終わる）。
 * Lezer は 1 行のコメントを \n でしか終えないので、Lezer に渡す前に、行の区切りを \n にする（同じ長さ。行・列は変わらない）。
 * \r 単独はどこでも \n にする（文字列の中では本物も誤り。テンプレートの中では、本物も \n と読む）。
 * \u2028・\u2029 は、文字列・テンプレートの文字の所では文字のまま（本物も通す）。1 行のコメントの中のものはコメントを終えるので、そこまでを置き換えて読み直す
 */
function lineBreaks(source) {
  let text = source.replace(/\r(?!\n)/g, '\n');
  for (let from = 0; ;) {
    const re = /[\u2028\u2029]/g;
    re.lastIndex = from;
    if (!re.test(text)) return text;
    const { ranges, comment } = literalRanges(text);
    const stop = comment ?? text.length;
    const chars = text.split('');
    let changed = false;
    for (let i = from; i <= Math.min(stop, text.length - 1); i++) {
      if (text[i] !== '\u2028' && text[i] !== '\u2029') continue;
      if (i !== comment && ranges.some(([a, b]) => a <= i && i < b)) continue;
      chars[i] = '\n';
      changed = true;
    }
    text = chars.join('');
    if (!changed || comment === null) return text;
    from = comment + 1;
  }
}

/** 書けない文字の前で切ったために出る誤り（本物はその前に、書けない文字に出会う） */
const CUT = new Set(['Unexpected end of input']);

/**
 * ソース → ESTree の Program。
 * 書けない文字があれば、本物と同じく前から読み、その字より前に誤りがあればそれを、なければ書けない文字の誤りを出す。
 * その字より前を、字の所で切って読んで確かめる（引数の後の書けない文字（`f(1 #`）は、本物も missing ) after argument list）
 */
export function parse(original) {
  try {
    return parseScript(original);
  } finally {
    escapedLets = new Set();
    escapedStatics = new Set();
    escapedYields = new Set();
  }
}

/** parse の本体 */
function parseScript(original) {
  const source = lineBreaks(original);
  const at = invalidChar(source);
  // 名前の中の \u は、読み解いた名前に置き換えて読む（P2-013）。誤ったエスケープ・エスケープで書いたキーワードは、書けない文字と同じく前から読んで先に出会う誤りを出す
  const esc = identEscapes(source);
  escapedLets = new Set(esc.runs.filter(r => r.name === 'let').map(r => r.from));
  escapedStatics = new Set(esc.runs.filter(r => r.name === 'static').map(r => r.from));
  escapedYields = new Set(esc.runs.filter(r => r.name === 'yield').map(r => r.from));
  const kw = !esc.bad ? escapedKeyword(esc.text, esc.runs) : null;
  // 文字列の中の誤ったエスケープ（P2-020）も、前から読んで先に出会う誤りを出す
  const str = stringEscape(esc.text);
  // 閉じていない正規表現（P2-021）も同じ
  const re = unclosedRegExp(esc.text);
  const escBad = [esc.bad ?? kw, str, re].filter(Boolean).sort((a, b) => a.cut - b.cut)[0];
  if (at === null && !escBad) return parseSource(esc.text);
  // 名前のすぐ後の「\」（`a\x`）は、本物が名前ごと 1 つの書けない字句と読む（`x = 1 a\x` は、Unexpected identifier より先にこれを出す）
  let atCut = at;
  if (at !== null && source[at] === '\\') while (atCut > 0 && ID_PART.test(source[atCut - 1])) atCut--;
  const useEsc = escBad && (at === null || escBad.cut < atCut);
  const cut = useEsc ? escBad.cut : atCut;
  const bad = useEsc ? new JSSyntaxError(escBad.ja, positions(source).loc(escBad.at), escBad.en) : invalidCharError(source, at, positions(source));
  try {
    parseSource(esc.text.slice(0, cut));
  } catch (e) {
    if (!(e instanceof JSSyntaxError) || CUT.has(e.messageEn)) throw bad;
    // 本物は、閉じていない文字列のすぐ次が書けない文字なら、その字の位置を出す（どちらも同じ文面。V8 は 1 つ先まで読んでいる）
    // 「\」の後が u でないもの（`"a\n\x`）は、文字列の行（P2-020）
    if (e.openString !== undefined && nextToken(source, lineEnd(source, e.openString)) === cut && !(source[cut] === '\\' && source[cut + 1] !== 'u')) throw bad;
    throw e;
  }
  throw bad;
}
