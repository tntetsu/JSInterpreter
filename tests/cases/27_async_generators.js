// async ジェネレーターと for await（P4-007。本物と同じ順・例外と変数の状態）
// next() を続けて呼ぶ・async ジェネレーターの中の for await（P5-004。比べる道具を直して戻した）
async function* countdown(n) {
  let got;
  try {
    while (n > 0) {
      await null;
      got = yield n;
      if (got) console.log('got', got);
      n--;
    }
    return 'liftoff';
  } finally {
    console.log('countdown closed');
  }
}

async function* running(source) {
  let total = 0;
  for await (const v of source) {
    total += v;
    yield total;
  }
  total = -1;
}

async function main() {
  const it = countdown(3);
  console.log(it, countdown);
  const a = await it.next();
  const b = await it.next('hello');
  console.log(a, b);
  let sum = 0;
  for await (const v of countdown(4)) {
    sum += v;
    if (v === 2) break;
  }
  console.log('sum', sum);
  for await (const x of [1, Promise.resolve(2), 3]) {
    console.log('item', x);
  }
  console.log(await it.return('stop'), await it.next());
  const again = countdown(2);
  const p1 = again.next();
  const p2 = again.next('again');
  console.log(await p1, await p2);
  let last;
  for await (const t of running(countdown(3))) {
    last = t;
  }
  console.log('last', last);
  async function* broken() {
    yield 'ok';
    throw new Error('broken');
  }
  try {
    for await (const v of broken()) console.log('broken', v);
  } catch (e) {
    console.log('caught', e.message);
  }
}

Promise.resolve().then(() => console.log('tick 1')).then(() => console.log('tick 2'));
main().then(() => console.log('done'));
