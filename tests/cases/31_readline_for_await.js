// for await で 1 行ずつ読む（ADR-107 の B7 (b)・P7-011）
const readline = require('node:readline');

async function main() {
  const rl = readline.createInterface({ input: process.stdin });
  const words = [];
  for await (const line of rl) {
    if (line === '') continue;
    words.push(line.toUpperCase());
    await null;
  }
  console.log(words.join(','));
}

main().then(() => console.log('おわり'));
console.log('はじめ');
