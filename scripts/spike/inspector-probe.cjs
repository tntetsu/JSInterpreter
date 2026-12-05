/**
 * inspector-probe.cjs — node:inspector を同じプロセスでつなぎ、1 行ずつ止めて変数を読めるかの確かめ（Phase 0。ADR-103）
 *   node scripts/spike/inspector-probe.cjs   （変数の状態の列を標準エラーに出す）
 */
const inspector = require('node:inspector');
const vm = require('node:vm');
const src = 'let total = 0;\nfunction add(a, b) {\n  const s = a + b;\n  return s;\n}\nfor (let i = 0; i < 3; i++) {\n  total = add(total, i);\n}\nconsole.log(total);\n';
const s = new inspector.Session(); s.connect();
let scriptId = null; const states = [];
s.on('Debugger.scriptParsed', ({ params }) => { if (params.url === 'main.js') scriptId = params.scriptId; });
s.on('Debugger.paused', ({ params }) => {
  const top = params.callFrames[0];
  if (top.location.scriptId !== scriptId) { s.post('Debugger.stepOut'); return; }
  const vars = {};
  for (const sc of top.scopeChain) {
    if (sc.type === 'global') continue;
    s.post('Runtime.getProperties', { objectId: sc.object.objectId, ownProperties: true }, (e, r) => {
      for (const p of r.result) if (!(p.name in vars)) vars[p.name] = p.value ? (p.value.value ?? p.value.description) : '<TDZ>';
    });
  }
  states.push(`${top.functionName || '(top)'}:${top.location.lineNumber + 1} ${JSON.stringify(vars)}`);
  s.post('Debugger.stepInto');
});
s.post('Debugger.enable');
s.post('Debugger.setBreakpointByUrl', { url: 'main.js', lineNumber: 0 });
new vm.Script(src, { filename: 'main.js' }).runInThisContext();
s.disconnect();
process.stderr.write(states.join('\n') + '\n');
