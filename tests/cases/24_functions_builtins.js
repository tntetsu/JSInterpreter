// 今の JS 版が扱わない関数の仕組みと組み込み（D-017）：arguments・call／apply／bind・関数の prototype・globalThis・BigInt・?. の呼び出し
function sum() {
  let total = 0;
  for (let i = 0; i < arguments.length; i++) {
    total += arguments[i];
  }
  return total;
}
console.log(sum(1, 2, 3));

function greet(greeting, mark) {
  return greeting + ', ' + this.name + mark;
}
const alice = { name: 'Alice' };
console.log(greet.call(alice, 'Hi', '!'));
console.log(greet.apply(alice, ['Hello', '?']));
const hey = greet.bind(alice, 'Hey');
console.log(hey('.'));

function Counter(start) {
  this.count = start;
}
Counter.prototype.up = function () {
  this.count++;
  return this.count;
};
const c = new Counter(5);
c.up();
console.log(c.up(), c instanceof Counter);

console.log(typeof globalThis, typeof BigInt, BigInt(7) * BigInt(3));

const user = { profile: null };
console.log(user.profile?.getName(), user.missing?.());
