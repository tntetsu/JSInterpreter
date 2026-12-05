const word = 'hello';
let rev = '';
for (let i = word.length - 1; i >= 0; i--) {
  rev = rev + word[i];
}
const msg = `${word} -> ${rev}`;
console.log(msg, msg.length, word.toUpperCase());
