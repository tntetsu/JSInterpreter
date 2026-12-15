// question で問いを書いて答えを読む（ADR-107 の B7 (b)・P7-011）
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

rl.question('名前は？ ', (name) => {
  rl.question('年は？ ', (age) => {
    console.log(`${name}さんは ${Number(age) + 1} 歳になります`);
    rl.close();
  });
});
rl.on('close', () => {
  console.log('close');
  try {
    rl.question('もう一度？ ', () => {});
  } catch (e) {
    console.log(e.name, e.code, e.message);
  }
});
