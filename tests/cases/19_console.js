// console の残り（P2-103）：table・dir・group／groupEnd・assert・count・%o・arguments・関数に付けたプロパティ
const scores = [
  { name: '太郎', score: 90 },
  { name: 'はなこ', score: 85, extra: true },
];
console.table(scores);
console.table(scores, ['name']);
console.table({ a: [1, 2, 3, 4], b: { x: { y: 1 } } });
console.table(new Map([['k', 1]]));
console.table(5);

console.group('グループ');
console.log('中の行\n2 行目');
console.group();
console.warn('もっと中');
console.groupEnd();
console.groupEnd();
console.log('外');

console.dir({ a: { b: { c: { d: 1 } } } });
console.dir({ a: { b: { c: { d: 1 } } } }, { depth: 0 });

console.assert(1 + 1 === 2, '出ない');
console.assert(false, '%s は 0 ではない', 'x');
console.assert(0, { why: 'zero' });

for (let i = 0; i < 3; i++) console.count();
console.count('label');
console.countReset();
console.count();

console.log('%o', [1, 2]);
console.log('%o', (a, b) => a + b);
console.log('%o and %O', { p: [1] }, { p: [1] });

function args() {
  return arguments;
}
console.log(args(1, 'two'), args());

function tagged() {}
tagged.version = 2;
tagged.meta = { by: 'me' };
console.log(tagged, [tagged]);
