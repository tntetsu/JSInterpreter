/**
 * random-expr.js — 乱数で式を作る（優先順位・結合の向きを acorn と比べるため。ADR-101）
 */
export function exprGenerator(seed = 1) {
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const BIN = ['+', '-', '*', '/', '%', '**', '<<', '>>', '>>>', '<', '>', '<=', '>=', '==', '!=', '===', '!==', '&', '|', '^', '&&', '||', '??', 'in', 'instanceof'];
  const PRE = ['-', '+', '!', '~', 'typeof ', 'void ', 'delete ', 'await '];
  const ASG = ['=', '+=', '-=', '*=', '**=', '??=', '||=', '&&='];

  function gen(d) {
    if (d <= 0) return pick(['a', 'b', 'c', '1', '2', '"s"', 'x.y', 'f()', 'o[k]']);
    switch (Math.floor(rnd() * 14)) {
      case 0: case 1: case 2: case 3: return `${gen(d - 1)} ${pick(BIN)} ${gen(d - 1)}`;
      case 4: return `${pick(PRE)}${gen(d - 1)}`;
      case 5: return `${pick(['a', 'x.y', 'o[k]'])}${pick(['++', '--'])}`;
      case 6: return `${pick(['++', '--'])}${pick(['a', 'x.y'])}`;
      case 7: return `${gen(d - 1)} ? ${gen(d - 1)} : ${gen(d - 1)}`;
      case 8: return `${pick(['a', 'x.y', 'o[k]'])} ${pick(ASG)} ${gen(d - 1)}`;
      case 9: return `(${gen(d - 1)})`;
      case 10: return `${pick(['f', 'x.y', 'g()'])}(${gen(d - 1)})${pick(['', '.z', '[0]', '?.z', '(1)'])}`;
      case 11: return `new ${pick(['A', 'x.B', 'C()'])}${pick(['', '()', '(1).z'])}`;
      case 12: return `-${pick(['a', 'x.y'])}${pick(['++', '--'])}`;
      default: return `(yield ${gen(d - 1)})`;
    }
  }
  return gen;
}
