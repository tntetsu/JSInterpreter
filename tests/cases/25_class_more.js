// 今の JS 版が扱わないクラスの書き方（D-009）：フィールド・#private・ゲッター／セッター・静的ブロック・super.m()・Error を継ぐ・名前付きのクラス式
class Account {
  static count = 0;
  #balance = 0;
  owner;
  static {
    Account.bank = 'JS Bank';
  }
  constructor(owner) {
    this.owner = owner;
    Account.count++;
  }
  get balance() {
    return this.#balance;
  }
  set balance(v) {
    if (v < 0) throw new InsufficientFunds(this.owner);
    this.#balance = v;
  }
  describe() {
    return `${this.owner}: ${this.#balance}`;
  }
}

class Savings extends Account {
  describe() {
    return super.describe() + ' (savings)';
  }
}

class InsufficientFunds extends Error {
  constructor(who) {
    super(`${who} has not enough money`);
    this.name = 'InsufficientFunds';
  }
}

function open(owner) {
  return new Savings(owner);
}

const a = open('Bob');
a.balance = 100;
console.log(a.balance, a.describe(), Account.count, Account.bank);
try {
  a.balance = -1;
} catch (e) {
  console.log(e.name, e.message, e instanceof Error);
}

const Shape = class Named {
  who() {
    return Named.name;
  }
};
console.log(new Shape().who());
