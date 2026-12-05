const user = { name: 'Taro', age: 20 };
user.age = user.age + 1;
user.tags = ['a', 'b'];
const keys = Object.keys(user);
console.log(user, keys);
console.log(JSON.stringify(user));
