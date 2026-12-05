let n = 27;
let steps = 0;
while (true) {
  if (n === 1) {
    break;
  }
  n = n % 2 === 0 ? n / 2 : 3 * n + 1;
  steps++;
}
console.log(steps);
