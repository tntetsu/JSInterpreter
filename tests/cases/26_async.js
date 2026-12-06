// async／await・Promise の then の鎖・try … catch・タイマー（ADR-105。本物と同じ順と変数の状態）
async function double(x) {
  const y = x * 2;
  await null;
  return y;
}

async function main() {
  let total = 0;
  for (let i = 1; i <= 3; i++) {
    const d = await double(i);
    total += d;
    console.log('step', i, d, total);
  }
  try {
    await Promise.reject(new Error('boom'));
  } catch (e) {
    console.log('caught', e.message);
    total = -total;
  }
  return total;
}

const order = [];
Promise.resolve(1)
  .then((v) => { order.push('then ' + v); return v + 1; })
  .then((v) => { order.push('then ' + v); throw new TypeError('bad ' + v); })
  .catch((e) => { order.push(e.name); return 'recovered'; })
  .then((v) => order.push(v));

setTimeout(() => {
  const late = 'timer 20';
  order.push(late);
  console.log(order.join(', '));
}, 20);
setTimeout(() => order.push('timer 10'), 10);

main().then((t) => {
  order.push('main ' + t);
  console.log('main done', t);
});
console.log('sync end');
