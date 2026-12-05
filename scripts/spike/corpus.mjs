/**
 * corpus.mjs — 比べる対象の JS プログラム（194 本）を集める（Phase 0 のスパイク。Phase 1 で道具に移す）
 *
 * 集め方は PyVisualizer の scripts/compare-js-core.mjs と同じ（JSInterpreter の ADR-015）：
 * JSVisualizer の組み込みサンプル・記事の題材、JSInterpreter の examples、BhvVisualizer の授業の演習、追加ケース。
 * ソースは学期中に書き換えない作業ツリー（../JSVisualizer・../BhvVisualizer・../JSInterpreter）から読むだけ。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PROJECTS = resolve(new URL('../../..', import.meta.url).pathname);

export async function collectCorpus() {
  const programs = [];
  const add = (name, code, options = {}) => programs.push({ name, code, options });

  const { SAMPLES } = await import(join(PROJECTS, 'JSVisualizer/src/components/code-editor.js'));
  for (const [k, v] of Object.entries(SAMPLES)) add(`JSVisualizer sample ${k}`, v.code);

  const articles = join(PROJECTS, 'JSVisualizer/web/samples/articles');
  for (const f of readdirSync(articles).filter(f => f.endsWith('.json') && !f.includes('.en.'))) {
    add(`article ${f}`, JSON.parse(readFileSync(join(articles, f), 'utf8')).code);
  }

  const examples = join(PROJECTS, 'JSInterpreter/examples');
  for (const f of readdirSync(examples).filter(f => f.endsWith('.js'))) add(`example ${f}`, readFileSync(join(examples, f), 'utf8'));

  const exercises = join(PROJECTS, 'BhvVisualizer/its/exercices');
  if (existsSync(exercises)) {
    for (const f of readdirSync(exercises).filter(f => f.endsWith('.json'))) {
      const j = JSON.parse(readFileSync(join(exercises, f), 'utf8'));
      (j.codes ?? []).forEach((c, i) => add(`exercise ${f}#${i}`, c.sourceCode ?? c.code ?? ''));
    }
  }

  add('runtime error', 'let a = [1, 2];\nconsole.log(a[0]);\nnull.x;');
  add('max steps', 'let i = 0;\nwhile (true) { i++; }', { maxSteps: 2000 });
  add('stack overflow', 'function f(n) { return f(n + 1); }\nf(0);');
  add('console levels', 'console.log(1, "a", [1, {b: 2}], null, undefined);\nconsole.warn("w");\nconsole.error("e");\nconsole.info({x: [1]});');
  add('try/catch host error', 'let r = 0;\ntry {\n  r = 1;\n  null.foo;\n  r = 2;\n} catch (e) {\n  r = 3;\n}\nr;');
  add('class', 'class A { constructor(x) { this.x = x; } get2() { return this.x * 2; } }\nclass B extends A { constructor() { super(5); this.y = [1]; } }\nconst b = new B();\nb.get2();');
  add('promise/async', 'async function f() { return 1; }\nasync function g() { const v = await f(); return v + 1; }\ng();');
  add('closure/for-let', 'const fs = [];\nfor (let i = 0; i < 3; i++) { fs.push(() => i); }\nfs.map(f => f());');
  add('sort with guest fn', 'const xs = [3, 1, 2];\nxs.sort((a, b) => a - b);\nxs.map(x => x * 2).filter(x => x > 2);');
  add('syntax error', 'let = ;');
  add('dom mode', 'const b = document.createElement("button");\nb.id = "btn";\nlet n = 0;\nb.addEventListener("click", () => { n++; });\ndocument.body.appendChild(b);',
    { dom: true, events: [{ type: 'click', target: '#btn' }, { type: 'click', target: '#btn' }] });
  return programs;
}
