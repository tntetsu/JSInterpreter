let r = 0;
try {
  r = 1;
  null.foo;
  r = 2;
} catch (e) {
  r = 3;
  console.log(e.name);
}
console.log(r);
