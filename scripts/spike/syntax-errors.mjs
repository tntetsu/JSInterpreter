/**
 * syntax-errors.mjs — 初学者のよくある構文の誤りを、新しいエンジンと本物の Node（node --check）で比べる（行・文面）
 */
import { nodeCheck } from '../../tests/tools/node-check.js';
import { parse } from '../../src/engine/parse.js';

export const CASES = [
  ['閉じかっこ忘れ（呼び出し）', 'console.log("a";\nlet x = 1;'],
  ['閉じかっこ忘れ（if）', 'let x = 1;\nif (x > 0 {\n  x = 2;\n}'],
  ['波かっこ忘れ（末尾）', 'function f() {\n  return 1;\n\nf();'],
  ['波かっこが多い', 'let x = 1;\n}\n'],
  ['文字列が閉じていない', 'let s = "abc;\nconsole.log(s);'],
  ['let の後に名前がない', 'let = 5;'],
  ['予約語を名前に', 'let class = 1;'],
  ['= を 2 回', 'let x = = 1;'],
  ['演算子の後に何もない', 'let x = 1 +;\n'],
  ['for の ; を , に', 'for (let i = 0, i < 3, i++) {\n}'],
  ['else の前に ;', 'if (a) {\n} ;else {\n}'],
  ['関数の引数の , 忘れ', 'function f(a b) {\n  return a;\n}'],
  ['配列の , 忘れ', 'let a = [1 2, 3];'],
  ['オブジェクトの : 忘れ', 'let o = { a 1 };'],
  ['const に値なし', 'const x;\nx = 1;'],
  ['同じ名前の let を 2 回', 'let x = 1;\nlet x = 2;'],
  ['ループの外の break', 'let x = 1;\nbreak;'],
  ['関数の外の return', 'let x = 1;\nreturn x;'],
  ['数に代入', 'let x = 1;\n1 = x;'],
  ['++ を式に', 'let x = 1;\n(x + 1)++;'],
  ['アロー関数の { 忘れ', 'const f = (a) => \n  let y = a;\n'],
  ['テンプレートが閉じていない', 'let s = `abc${1};\n'],
  ['?? と || を混ぜる', 'let x = a ?? b || c;'],
  ['-x ** 2', 'let x = -2 ** 2;'],
  ['分割代入の左辺に呼び出し', '[f()] = [1];'],
  ['不正な文字', 'let x = 1 # 2;'],
  ['全角の空白', 'let　x = 1;'],
  ['全角のかっこ', 'console.log（"a"）;'],
  ['await を async の外で', 'function f() { await g(); }'],
  ['yield を generator の外で', 'function f() { yield 1; }'],
];

if (import.meta.url === `file://${process.argv[1]}`) {
  let line = 0, msg = 0, detect = 0;
  for (const [name, src] of CASES) {
    const real = nodeCheck(src);
    let mine = null;
    try { parse(src); } catch (e) { mine = { line: e.loc?.line, message: e.messageEn, ja: e.message }; }
    const sameDetect = !!real === !!mine;
    if (sameDetect) detect++;
    if (real && mine && real.line === mine.line) line++;
    if (real && mine && real.message === mine.message) msg++;
    console.log(`${sameDetect ? (real?.line === mine?.line && real?.message === mine?.message ? '◎' : real?.line === mine?.line ? '○' : '△') : '×'} ${name}\n    本物: ${real ? `${real.line} 行 ${real.message}` : '（誤りなし）'}\n    新  : ${mine ? `${mine.line} 行 ${mine.message}` : '（誤りなし）'}`);
  }
  console.log(`\n${CASES.length} 件：誤りの有無が同じ ${detect}、行も同じ ${line}、文面も同じ ${msg}`);
}
