// ジェネレーター（Phase 3。ADR-104）：next(v)・for…of・スプレッド・yield*・return()・throw()・finally
function* count(n) {
  for (let i = 0; i < n; i++) {
    const got = yield i;
    if (got) console.log('got', got);
  }
  return 'end';
}
const it = count(3);
console.log(it.next());
console.log(it.next('a'));
let sum = 0;
for (const v of count(4)) {
  sum += v;
}
console.log(sum, [...count(3)]);

function* inner() {
  const x = yield 1;
  yield x * 2;
  return 'inner done';
}
function* outer() {
  const r = yield* inner();
  console.log('r', r);
  yield* [7, 8];
}
const o = outer();
console.log(o.next(), o.next(5), o.next(), o.next(), o.next());

function* guarded() {
  try {
    yield 'a';
    yield 'b';
  } finally {
    console.log('cleanup');
  }
}
const g = guarded();
g.next();
console.log(g.return(9), g.next());
for (const v of guarded()) {
  if (v === 'a') break;
}

function* catcher() {
  let tries = 0;
  while (true) {
    try {
      yield tries;
    } catch (e) {
      tries++;
      console.log('caught', e);
    }
  }
}
const c = catcher();
c.next();
console.log(c.throw('x1'), c.throw('x2'));
