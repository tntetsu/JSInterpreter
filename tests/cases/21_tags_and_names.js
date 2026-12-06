// タグ付きテンプレート・new.target・ラベルの付いた関数・名前の推論（D-013・P2-107）
function tag(strings, ...values) {
  return strings.join('|') + ' / ' + strings.raw.join('|') + ' / ' + values.join(',');
}
const n = 2;
console.log(tag`a${n}b\n${n * 3}c`);
console.log(String.raw`C:\new${n}\table`);
function frozen(strings) {
  return Object.isFrozen(strings) && Object.isFrozen(strings.raw);
}
console.log(frozen`x${1}y`, typeof tag``);
function site(s) {
  return s;
}
function again() {
  return site`same`;
}
console.log(again() === again(), site`same` === site`same`);
const shop = {
  rate: 10,
  price(strings, yen) {
    return strings[0] + yen * this.rate + strings[1];
  },
};
console.log(shop.price`合計 ${3} 円`);
console.log(tag`\unicode and ${1}`);
function Who() {
  return new.target === Who ? 'new' : typeof new.target;
}
const made = new Who();
console.log(Who(), made instanceof Who);
function Outer() {
  const arrow = () => new.target;
  this.ok = arrow() === Outer;
}
console.log(new Outer().ok);
first: function labeled() {
  return 'labeled';
}
console.log(labeled());
const viaComma = (0, function () {});
const viaParen = (function () {});
const arrowParen = (() => {});
let later;
later = (1, () => {});
console.log(JSON.stringify(viaComma.name), viaParen.name, arrowParen.name, JSON.stringify(later.name));
debugger;
const notFn = 5;
notFn`x`;
