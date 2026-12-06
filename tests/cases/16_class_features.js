class Shape {
  constructor(name) {
    this.name = name;
    Shape.count++;
    this.id = Shape.count;
  }
  area() {
    return 0;
  }
  describe() {
    return `${this.name}#${this.id}: ${this.area()}`;
  }
}
Shape.count = 0;
class Rect extends Shape {
  constructor(w, h) {
    super('rect');
    this.w = w;
    this.h = h;
  }
  area() {
    return this.w * this.h;
  }
}
class Square extends Rect {
  describe() {
    const base = super.describe();
    return base + ' (square)';
  }
}
const shapes = [new Rect(2, 3), new Square(4, 4)];
for (const s of shapes) {
  console.log(s.describe());
}
console.log(Shape.count, shapes[1], Square);
try {
  Shape();
} catch (e) {
  console.log(e.message);
}
