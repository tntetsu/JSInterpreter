'use strict';
function isUndefinedThis() {
  return this === undefined;
}
console.log(isUndefinedThis());
let total = 0;
total = total + 1;
console.log(total);
