// strict でないモードの細部（D-012・P2-102）
function link(a, b) {
  arguments[0] = 10;
  b = 20;
  return [a, arguments[1], arguments.length];
}
console.log(link(1, 2));
function withDefault(a = 0) {
  arguments[0] = 99;
  return a;
}
console.log(withDefault(1));
function factorial(n) {
  return n <= 1 ? 1 : n * arguments.callee(n - 1);
}
console.log(factorial(5));
function dup(x, x) {
  return x;
}
console.log(dup(1, 2), dup.length);
console.log(typeof inner);
{
  function inner() {
    return 'inner';
  }
}
console.log(inner());
if (false) {
  function never() {}
}
console.log(typeof never);
function shadowed(g) {
  {
    function g() {}
  }
  return typeof g;
}
console.log(shadowed(1));
var answer = 42;
function readThis() {
  return this.answer;
}
function setThis() {
  this.created = 'yes';
}
setThis();
console.log(readThis(), created, delete answer);
