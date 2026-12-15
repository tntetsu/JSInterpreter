// 標準入力を読む（ADR-107 の B7 (a)・P7-010）。同じ名前の 29_stdin.stdin を、本物にもエンジンにも渡す
const input = require('fs').readFileSync('/dev/stdin', 'utf8');
const lines = input.trim().split('\n');
const n = Number(lines[0]);
const nums = lines[1].split(' ').map(Number);
let sum = 0;
for (const x of nums) {
  sum += x;
}
console.log(n, sum, lines[2]);
// 2 回目からは空（パイプで渡したときと同じ）
const { readFileSync } = require('node:fs');
const rest = readFileSync(0, { encoding: 'utf-8' });
console.log(JSON.stringify(rest), require('fs') === require('node:fs'), typeof require);
