let total = 0;
var count = 1;
const add = (a, b) => {
  const s = a + b;
  return s;
};
for (let i = 0; i < 3; i++) {
  total = add(total, i);
}
count = count + total;
console.log(total, count);
