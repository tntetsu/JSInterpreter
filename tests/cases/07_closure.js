function makeCounter() {
  let c = 0;
  return () => {
    c++;
    return c;
  };
}
const next = makeCounter();
next();
next();
const last = next();
console.log(last);
