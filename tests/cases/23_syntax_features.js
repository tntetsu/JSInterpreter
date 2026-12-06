// 今の JS 版が読めない構文（D-016）：switch・ラベル・正規表現のリテラル・タグ付きテンプレート・BigInt・new.target・オブジェクトの get／set
function grade(score) {
  let label;
  switch (Math.floor(score / 10)) {
    case 10:
    case 9:
      label = 'A';
      break;
    case 8:
      label = 'B';
      break;
    default:
      label = 'C';
  }
  return label;
}
console.log(grade(95), grade(81), grade(40));

let found = null;
outer: for (let i = 0; i < 3; i++) {
  for (let j = 0; j < 3; j++) {
    if (i * j === 2) {
      found = [i, j];
      break outer;
    }
  }
}
console.log(found);

const digits = /\d+/g;
console.log('a12b345'.match(digits), /^ab/i.test('ABc'));

const tag = (strings, ...values) => strings.raw.join('|') + values.join(',');
const n = 3;
console.log(tag`x${n}y${n + 1}z`, String.raw`a\nb`);

const big = 2n ** 64n;
console.log(big, typeof big);

function Point(x) {
  if (!new.target) return new Point(x);
  this.x = x;
}
console.log(Point(1).x);

const temp = {
  celsius: 20,
  get fahrenheit() {
    return this.celsius * 9 / 5 + 32;
  },
  set fahrenheit(f) {
    this.celsius = (f - 32) * 5 / 9;
  },
};
temp.fahrenheit = 212;
console.log(temp.celsius, temp.fahrenheit);
