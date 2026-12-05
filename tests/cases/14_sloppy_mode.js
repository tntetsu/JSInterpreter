function isUndefinedThis() {
  return this === undefined;
}
count = 1;
count = count + 1;
console.log(count, isUndefinedThis());
