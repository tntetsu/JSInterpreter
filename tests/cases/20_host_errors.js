// ホストの演算・組み込みが投げる例外（P2-104）：本物（V8）と同じ英語の文面（BigInt は今の JS 版にないので tests/engine-eval.test.js で比べる）
const tries = [
  () => Symbol('s') + '',
  () => +Symbol('s'),
  () => Object.create(null) + 1,
  () => 1 instanceof 2,
  () => JSON.parse('{"name": "taro",}'),
  () => JSON.parse('[1, 2'),
  () => JSON.parse(''),
  () => JSON.parse('{"a": tru}'),
];
for (const f of tries) {
  try {
    f();
  } catch (e) {
    console.log(e.name + ': ' + e.message);
  }
}
const n = JSON.parse('{"x": [1, 2], "y": "z"}');
console.log(n.x.length + n.x[1], n.y + 1, n.x < 3);
