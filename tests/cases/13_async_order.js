async function load() {
  console.log('start');
  await null;
  console.log('after await');
}
load();
Promise.resolve().then(() => console.log('then'));
console.log('end');
