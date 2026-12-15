// 標準入力を 1 行ずつ読む（paiza の雛形の形。ADR-107 の B7 (b)・P7-011）。同じ名前の .stdin を、本物にもエンジンにも渡す
process.stdin.resume();
process.stdin.setEncoding('utf8');
var lines = [];
var reader = require('readline').createInterface({
  input: process.stdin,
  output: process.stdout
});
reader.on('line', (line) => {
  lines.push(line);
});
reader.on('close', () => {
  const n = Number(lines[0]);
  let sum = 0;
  for (let i = 1; i <= n; i++) {
    sum += Number(lines[i]);
  }
  console.log(sum);
});
// 行の届く順：同期の部分 → マイクロタスク → 行 → close → 後のタイマー
console.log('同期');
Promise.resolve().then(() => console.log('マイクロタスク'));
setTimeout(() => console.log('タイマー', lines.length), 5);
