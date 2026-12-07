// async ジェネレーターと for await（P4-007。本物と同じ順・例外と変数の状態）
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
