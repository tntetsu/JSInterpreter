// Proxy と Proxy.revocable（ADR-107 の B6・P7-009）。罠は利用者の関数として、本物と同じ順・回数で呼ぶ
const log = [];
const target = { a: 1, b: 2 };
const handler = {
  get(t, key, receiver) {
    log.push(`get ${String(key)}`);
    return key in t ? Reflect.get(t, key, receiver) : `no ${String(key)}`;
  },
  set(t, key, value) {
    log.push(`set ${String(key)}=${value}`);
    t[key] = value * 10;
    return true;
  },
  has(t, key) {
    log.push(`has ${String(key)}`);
    return key.startsWith('a');
  },
  deleteProperty(t, key) {
    log.push(`delete ${String(key)}`);
    return delete t[key];
  },
  ownKeys(t) {
    log.push('ownKeys');
    return Reflect.ownKeys(t);
  },
};
const p = new Proxy(target, handler);
console.log(p.a, p.zzz);
p.c = 3;
console.log(target.c, 'a' in p, 'b' in p);
delete p.b;
console.log(Object.keys(p), JSON.stringify(p));
console.log(log.length);
for (const entry of log) console.log(entry);

// console.log は罠を呼ばずに中身を書く
console.log(p);
console.log([p], { inner: p });

// 関数の Proxy：apply と construct
function add(x, y) { return x + y; }
const traced = new Proxy(add, {
  apply(fn, thisArg, args) {
    console.log('apply', args);
    return Reflect.apply(fn, thisArg, args) * 2;
  },
});
console.log(traced(2, 3), typeof traced);
class Point {
  constructor(x) { this.x = x; }
}
const P = new Proxy(Point, {
  construct(C, args) {
    console.log('construct', args);
    return new C(args[0] + 100);
  },
});
const pt = new P(1);
console.log(pt.x, pt instanceof Point);

// 既定の値（検証つきのオブジェクト）
const validated = new Proxy({}, {
  set(t, key, value) {
    if (typeof value !== 'number') throw new TypeError(`${key} は数です`);
    t[key] = value;
    return true;
  },
});
validated.age = 20;
try {
  validated.age = 'twenty';
} catch (e) {
  console.log(e.name, e.message);
}
console.log(validated.age);

// 罠の約束（invariant）の誤り
const frozen = Object.freeze({ k: 1 });
const liar = new Proxy(frozen, { get() { return 2; } });
try {
  console.log(liar.k);
} catch (e) {
  console.log(e.name, e.message);
}
const strictSet = new Proxy({}, { set() { return false; } });
try {
  (() => { 'use strict'; strictSet.x = 1; })();
} catch (e) {
  console.log(e.name, e.message);
}

// Proxy.revocable
const { proxy, revoke } = Proxy.revocable({ v: 1 }, {});
console.log(proxy.v);
revoke();
try {
  console.log(proxy.v);
} catch (e) {
  console.log(e.name, e.message);
}
console.log(proxy);
try {
  new Proxy(1, {});
} catch (e) {
  console.log(e.name, e.message);
}
try {
  Proxy({}, {});
} catch (e) {
  console.log(e.name, e.message);
}

// for…in・extends・%o
const keyed = new Proxy({ x: 1, y: 2 }, {
  ownKeys(t) {
    console.log('ownKeys');
    return Reflect.ownKeys(t);
  },
});
for (const k in keyed) console.log(k);
class Base {
  hello() { return 'hello'; }
}
const Traced = new Proxy(Base, {
  construct(C, args, newTarget) {
    console.log('construct', newTarget.name);
    return Reflect.construct(C, args, newTarget);
  },
});
class Child extends Traced {}
console.log(new Child().hello());
console.log('%o', new Proxy({ v: 1 }, {}));
