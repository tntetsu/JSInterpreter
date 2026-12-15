// URL・URLSearchParams・atob/btoa・crypto・AbortController・Iterator・setImmediate（ADR-107 の B4・P7-007）
const url = new URL('https://example.com:8080/a/b/../c?x=1&y=two#top');
console.log(url.host, url.pathname, url.search, url.hash);
url.searchParams.append('z', 'a b');
console.log(url.href);
console.log(url);
const params = new URLSearchParams({ a: '1', b: 'x&y' });
for (const [key, value] of params) console.log(key, value);
console.log(params, params.toString());

const encoded = btoa('hello');
console.log(encoded, atob(encoded));

// 乱数は変数に置かない（変数の状態の変化を比べるため）。形だけを書く
console.log(typeof crypto.randomUUID(), crypto.randomUUID().length, crypto.getRandomValues(new Uint8Array(4)).length);


const controller = new AbortController();
controller.signal.addEventListener('abort', () => console.log('abort:', controller.signal.reason));
controller.abort('stop');
console.log(controller);
const timeout = AbortSignal.timeout(50);
timeout.onabort = () => console.log(timeout.reason.name, timeout.reason.message);

// 反復子のヘルパー（ジェネレーターに使う例は engine-eval.test.js。比べる道具が、ジェネレーターの再開とコールバックを分けられない）
const doubled = [1, 2, 3, 4].values().map((n) => n * 2).filter((n) => n > 2).toArray();
console.log(doubled, [1, 2, 3].values().take(2).toArray(), [1, 2, 3, 4].values().reduce((a, b) => a + b));
class Countdown extends Iterator {
  constructor(n) { super(); this.n = n; }
  next() { return this.n > 0 ? { value: this.n--, done: false } : { value: undefined, done: true }; }
}
console.log(new Countdown(3).toArray(), Iterator.from({ next: () => ({ done: true }) }).toArray());

// 本体で作った setTimeout(f, 0) と setImmediate の順・setImmediate の中で作ったものとタイマーの順は、本物でも決まらないので並べない
// （決まるのは、タイマーの関数の中で作った setImmediate が、同じ所で作った setTimeout(f, 0) より先なこと）
setImmediate((x) => console.log('immediate', x), 'arg');
Promise.resolve().then(() => console.log('microtask'));
clearImmediate(setImmediate(() => console.log('cancelled')));   // Immediate の物は Node の中の欄を持つので、変数に置かない
setTimeout(() => {
  setTimeout(() => console.log('inner timeout'), 0);
  setImmediate(() => {
    console.log('inner immediate');
    Promise.resolve().then(() => console.log('microtask after immediate'));
  });
  setImmediate(() => console.log('second immediate'));
}, 10);
console.log('sync end');
