const xs = [5, 3, 8, 1];
xs.push(4);
xs.sort((a, b) => a - b);
const doubled = xs.map(x => x * 2);
const big = doubled.filter(x => x > 5);
const sum = xs.reduce((s, x) => s + x, 0);
console.log(xs, doubled, big, sum);
