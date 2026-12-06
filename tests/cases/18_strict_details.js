'use strict';
// strict のモードの細部（D-012・P2-102）
function link(a, b) {
  arguments[0] = 10;
  b = 20;
  return [a, arguments[1], arguments.length];
}
console.log(link(1, 2));
{
  function inner() {
    return 'inner';
  }
  console.log(inner());
}
console.log(typeof inner);
var answer = 42;
function readThis() {
  return this;
}
console.log(readThis(), globalThis.answer);
function factorial(n) {
  return n <= 1 ? 1 : n * arguments.callee(n - 1);
}
console.log(factorial(5));
