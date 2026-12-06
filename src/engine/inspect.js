/**
 * inspect.js — console.log の書き方（Node の util.format・util.inspect の既定の書き方を自前で作る。ADR-102 の決定 5）
 *
 * ブラウザには node:util がないので、Node（v22）の lib/internal/util/inspect.js の既定の設定
 * （depth 2・breakLength 80・compact 3・maxArrayLength 100・色なし）と同じ結果になるように書く。
 * 正解は本物の util.inspect で、tests/engine-inspect.test.js が同じ値を両方で書いて比べる。
 *
 * 利用者の関数（評価器が作るホストの関数）の種類と名前は、fnInfo(f) で評価器に聞く（クラス・ジェネレーターなど）。
 */

const BREAK = 80;
const DEPTH = 2;
const MAX_ARRAY = 100;
const MAX_STRING = 10000;

const META = ['\\x00', '\\x01', '\\x02', '\\x03', '\\x04', '\\x05', '\\x06', '\\x07', '\\b', '\\t', '\\n', '\\x0B', '\\f', '\\r',
  '\\x0E', '\\x0F', '\\x10', '\\x11', '\\x12', '\\x13', '\\x14', '\\x15', '\\x16', '\\x17', '\\x18', '\\x19', '\\x1A', '\\x1B',
  '\\x1C', '\\x1D', '\\x1E', '\\x1F'];

/** 文字列を引用符で囲む（' を含めば "、両方を含めば `。どれも含めば ' で囲み、' を逃がす） */
export function quote(s) {
  let q = "'";
  if (s.includes("'")) {
    if (!s.includes('"')) q = '"';
    else if (!s.includes('`') && !s.includes('${')) q = '`';
  }
  let out = '';
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (ch === q || ch === '\\') out += `\\${ch}`;
    else if (c < 0x20 || c === 0x7f) out += c === 0x7f ? '\\x7F' : META[c];
    else out += ch;
  }
  return `${q}${out}${q}`;
}

const IDENT = /^[a-zA-Z_][a-zA-Z_0-9]*$/;

function formatPrimitive(v) {
  switch (typeof v) {
    case 'string': {
      const s = v.length > MAX_STRING ? v.slice(0, MAX_STRING) : v;
      const rest = v.length - s.length;
      return quote(s) + (rest > 0 ? `... ${rest} more character${rest > 1 ? 's' : ''}` : '');
    }
    case 'number': return Object.is(v, -0) ? '-0' : `${v}`;
    case 'bigint': return `${v}n`;
    case 'symbol': return v.toString();
    default: return `${v}`;   // undefined・boolean
  }
}

/** プロトタイプの鎖をたどって、constructor の名前を探す（なければ null） */
function constructorName(obj) {
  for (let p = obj; p !== null; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, 'constructor');
    if (d && typeof d.value === 'function' && d.value.name !== '') return d.value.name;
  }
  return null;
}

/**
 * util.inspect と同じ書き方にする
 * @param {any} value
 * @param {{ fnInfo?: (f: Function) => ({ kind: 'function'|'class', name: string, extends?: string|null })|null }} [opts]
 */
export function inspect(value, opts = {}) {
  const ctx = { seen: [], circular: new Map(), indentationLvl: 0, currentDepth: 0, fnInfo: opts.fnInfo ?? (() => null) };
  return formatValue(ctx, value, 0);
}

function formatValue(ctx, v, recurseTimes) {
  if (v === null) return 'null';
  if (typeof v !== 'object' && typeof v !== 'function') return formatPrimitive(v);
  if (ctx.seen.includes(v)) {
    let index = ctx.circular.get(v);
    if (index === undefined) { index = ctx.circular.size + 1; ctx.circular.set(v, index); }
    return `[Circular *${index}]`;
  }
  return formatRaw(ctx, v, recurseTimes);
}

function functionBase(ctx, f) {
  const info = ctx.fnInfo(f);
  if (info?.kind === 'class') return `[class ${info.name || '(anonymous)'}${info.extends ? ` extends ${info.extends}` : ''}]`;
  const name = info ? info.name : f.name;
  const type = info?.type ?? constructorName(f) ?? 'Function';
  return name ? `[${type}: ${name}]` : `[${type} (anonymous)]`;
}

function formatRaw(ctx, v, recurseTimes) {
  let keys = Object.keys(v);
  const symbols = Object.getOwnPropertySymbols(v).filter(k => Object.prototype.propertyIsEnumerable.call(v, k));
  if (symbols.length) keys = [...keys, ...symbols];
  const ctor = constructorName(v);
  let base = '';
  let braces;
  let formatter = formatObjectEntries;
  let isArrayLike = false;

  if (Array.isArray(v)) {
    const prefix = ctor !== 'Array' ? `${ctor ?? '[Array: null prototype]'}(${v.length}) ` : '';
    braces = [`${prefix}[`, ']'];
    if (v.length === 0 && keys.length === 0) return `${braces[0]}]`;
    formatter = formatArray;
    isArrayLike = true;
  } else if (v instanceof Map || v instanceof Set) {
    const isMap = v instanceof Map;
    braces = [`${ctor ?? (isMap ? 'Map' : 'Set')}(${v.size}) {`, '}'];
    if (v.size === 0 && keys.length === 0) return `${braces[0]}}`;
    formatter = isMap ? formatMap : formatSet;
  } else if (typeof v === 'function') {
    base = functionBase(ctx, v);
    if (keys.length === 0) return base;
    braces = ['{', '}'];
  } else if (v instanceof Error) {
    base = formatError(v);
    if (keys.length === 0) return base;
    braces = ['{', '}'];
  } else if (v instanceof RegExp) {
    base = RegExp.prototype.toString.call(v);
    if (keys.length === 0) return base;
    braces = ['{', '}'];
  } else if (v instanceof Date) {
    base = Number.isNaN(v.getTime()) ? 'Invalid Date' : v.toISOString();
    if (keys.length === 0) return base;
    braces = ['{', '}'];
  } else if (v instanceof Number || v instanceof String || v instanceof Boolean) {
    const type = v instanceof Number ? 'Number' : v instanceof String ? 'String' : 'Boolean';
    base = `[${type}: ${formatPrimitive(v.valueOf())}]`;
    if (v instanceof String) keys = keys.filter(k => !isIndex(k, v.length));
    if (keys.length === 0) return base;
    braces = ['{', '}'];
  } else {
    const prefix = ctor === null ? '[Object: null prototype] ' : ctor !== 'Object' ? `${ctor} ` : '';
    braces = [`${prefix}{`, '}'];
    if (keys.length === 0) return `${braces[0]}}`;
  }

  if (recurseTimes > DEPTH) {
    return `[${isArrayLike ? 'Array' : ctor ?? 'Object'}]`;
  }
  recurseTimes += 1;
  ctx.seen.push(v);
  ctx.currentDepth = recurseTimes;
  let output = formatter === formatObjectEntries ? formatObjectEntries(ctx, v, recurseTimes, keys) : formatter(ctx, v, recurseTimes);
  if (formatter !== formatObjectEntries) {
    const extra = isArrayLike ? keys.filter(k => !isIndex(k, v.length)) : keys;
    for (const k of extra) output.push(formatProperty(ctx, v, recurseTimes, k, false));
  }
  ctx.seen.pop();

  const index = ctx.circular.get(v);
  if (index !== undefined) {
    const ref = `<ref *${index}>`;
    if (base === '') braces[0] = `${ref} ${braces[0]}`;
    else base = `${ref} ${base}`;
  }
  output = reduceToSingleString(ctx, output, base, braces, isArrayLike, recurseTimes, v);
  return output;
}

const isIndex = (k, len) => /^(0|[1-9]\d*)$/.test(k) && Number(k) < len && Number(k) < 2 ** 32 - 1;

/** 例外は stack（なければ「名前: 文面」）。呼び出しの場所（at の行）がなければ [ ] で囲む */
function formatError(e) {
  const s = typeof e.stack === 'string' && e.stack !== '' ? e.stack : Error.prototype.toString.call(e);
  return /\n\s+at /.test(s) ? s : `[${s}]`;
}

function formatObjectEntries(ctx, v, recurseTimes, keys) {
  return keys.map(k => formatProperty(ctx, v, recurseTimes, k, false));
}

function formatArray(ctx, v, recurseTimes) {
  const out = [];
  const len = v.length;
  let holes = 0;
  let shown = 0;
  let i = 0;
  const flushHoles = () => {
    if (holes > 0) { out.push(`<${holes} empty item${holes > 1 ? 's' : ''}>`); shown++; holes = 0; }
  };
  for (; i < len && shown < MAX_ARRAY; i++) {
    if (!Object.prototype.hasOwnProperty.call(v, i)) { holes++; continue; }
    flushHoles();
    if (shown >= MAX_ARRAY) break;
    out.push(formatProperty(ctx, v, recurseTimes, i, true));
    shown++;
  }
  if (holes > 0 && shown < MAX_ARRAY) flushHoles();
  const remaining = len - i + holes;
  if (remaining > 0) out.push(`... ${remaining} more item${remaining > 1 ? 's' : ''}`);
  return out;
}

function formatMap(ctx, v, recurseTimes) {
  const out = [];
  ctx.indentationLvl += 2;
  for (const [k, val] of v) out.push(`${formatValue(ctx, k, recurseTimes)} => ${formatValue(ctx, val, recurseTimes)}`);
  ctx.indentationLvl -= 2;
  return out;
}

function formatSet(ctx, v, recurseTimes) {
  const out = [];
  ctx.indentationLvl += 2;
  for (const val of v) out.push(formatValue(ctx, val, recurseTimes));
  ctx.indentationLvl -= 2;
  return out;
}

function formatProperty(ctx, obj, recurseTimes, key, arrayItem) {
  const desc = Object.getOwnPropertyDescriptor(obj, key) ?? { value: obj[key], enumerable: true };
  let str;
  if (desc.value !== undefined) {
    ctx.indentationLvl += 2;
    str = formatValue(ctx, desc.value, recurseTimes);
    ctx.indentationLvl -= 2;
  } else if (desc.get !== undefined) {
    str = desc.set !== undefined ? '[Getter/Setter]' : '[Getter]';
  } else if (desc.set !== undefined) {
    str = '[Setter]';
  } else {
    str = 'undefined';
  }
  if (arrayItem) return str;
  let name;
  if (typeof key === 'symbol') name = `[${key.toString()}]`;
  else if (key === '__proto__') name = "['__proto__']";
  else if (IDENT.test(key)) name = key;
  else name = quote(key);
  return `${name}: ${str}`;
}

/** 長い配列の要素を、列にそろえて並べる（Node の groupArrayElements） */
function groupArrayElements(ctx, output, value) {
  let totalLength = 0;
  let maxLength = 0;
  let outputLength = output.length;
  if (/^\.\.\. \d+ more item/.test(output[outputLength - 1]) && value.length > MAX_ARRAY) outputLength--;
  const separatorSpace = 2;
  const dataLen = new Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const len = output[i].length;
    dataLen[i] = len;
    totalLength += len + separatorSpace;
    if (maxLength < len) maxLength = len;
  }
  const actualMax = maxLength + separatorSpace;
  if (actualMax * 3 + ctx.indentationLvl < BREAK && (totalLength / actualMax > 5 || maxLength <= 6)) {
    const averageBias = Math.sqrt(actualMax - totalLength / output.length);
    const biasedMax = Math.max(actualMax - 3 - averageBias, 1);
    const columns = Math.min(
      Math.round(Math.sqrt(2.5 * biasedMax * outputLength) / biasedMax),
      Math.floor((BREAK - ctx.indentationLvl) / actualMax),
      3 * 4,
      15,
    );
    if (columns <= 1) return output;
    const tmp = [];
    const maxLineLength = [];
    for (let i = 0; i < columns; i++) {
      let lineLength = 0;
      for (let j = i; j < output.length; j += columns) if (dataLen[j] > lineLength) lineLength = dataLen[j];
      maxLineLength.push(lineLength + separatorSpace);
    }
    let padStart = true;
    for (let i = 0; i < output.length; i++) {
      if (typeof value[i] !== 'number' && typeof value[i] !== 'bigint') { padStart = false; break; }
    }
    for (let i = 0; i < outputLength; i += columns) {
      const max = Math.min(i + columns, outputLength);
      let str = '';
      let j = i;
      for (; j < max - 1; j++) {
        const cell = `${output[j]}, `;
        str += padStart ? cell.padStart(maxLineLength[j - i], ' ') : cell.padEnd(maxLineLength[j - i], ' ');
      }
      str += padStart ? output[j].padStart(maxLineLength[j - i] - separatorSpace, ' ') : output[j];
      tmp.push(str);
    }
    if (outputLength < output.length) tmp.push(output[outputLength]);
    output = tmp;
  }
  return output;
}

function reduceToSingleString(ctx, output, base, braces, isArrayLike, recurseTimes, value) {
  const entries = output.length;
  if (isArrayLike && entries > 6) output = groupArrayElements(ctx, output, value);
  if (ctx.currentDepth - recurseTimes < 3 && entries === output.length) {
    const start = output.length + ctx.indentationLvl + braces[0].length + base.length + 10;
    if (isBelowBreakLength(output, start, base)) {
      const joined = output.join(', ');
      if (!joined.includes('\n')) return `${base ? `${base} ` : ''}${braces[0]} ${joined} ${braces[1]}`;
    }
  }
  const indentation = `\n${' '.repeat(ctx.indentationLvl)}`;
  return `${base ? `${base} ` : ''}${braces[0]}${indentation}  ${output.join(`,${indentation}  `)}${indentation}${braces[1]}`;
}

function isBelowBreakLength(output, start, base) {
  let totalLength = output.length + start;
  if (totalLength + output.length > BREAK) return false;
  for (const s of output) {
    totalLength += s.length;
    if (totalLength > BREAK) return false;
  }
  return base === '' || !base.includes('\n');
}

/**
 * util.format と同じ（console.log の引数の並べ方）。文字列の最初の引数の %s・%d・%i・%f・%j・%o・%O・%c・%% を置き換える
 * @param {any[]} args
 * @param {object} [opts] inspect に渡す
 */
export function format(args, opts = {}) {
  const first = args[0];
  let a = 0;
  let str = '';
  let join = '';
  if (typeof first === 'string') {
    join = ' ';
    if (args.length === 1) return first;
    a = 1;
    let last = 0;
    for (let i = 0; i < first.length - 1; i++) {
      if (first[i] !== '%') continue;
      const c = first[++i];
      if (c === '%') { str += first.slice(last, i); last = i + 1; continue; }
      if (a >= args.length || !'sdifjoOc'.includes(c)) continue;
      const arg = args[a];
      let rep;
      switch (c) {
        case 's':
          rep = typeof arg === 'string' ? arg
            : typeof arg === 'bigint' ? `${arg}n`
              : typeof arg === 'number' ? formatPrimitive(arg)
                : arg === null || (typeof arg !== 'object' && typeof arg !== 'function') ? String(arg)
                  : inspect(arg, opts);
          break;
        case 'd': rep = typeof arg === 'bigint' ? `${arg}n` : typeof arg === 'symbol' || (typeof arg === 'object' && arg !== null) ? 'NaN' : formatPrimitive(Number(arg)); break;
        case 'i': rep = typeof arg === 'bigint' ? `${arg}n` : typeof arg === 'symbol' ? 'NaN' : formatPrimitive(parseInt(arg)); break;
        case 'f': rep = typeof arg === 'symbol' ? 'NaN' : formatPrimitive(parseFloat(arg)); break;
        case 'j': try { rep = JSON.stringify(arg); } catch { rep = '[Circular]'; } break;
        case 'o': case 'O': rep = inspect(arg, opts); break;
        default: rep = '';   // %c
      }
      str += first.slice(last, i - 1) + rep;
      last = i + 1;
      a++;
    }
    str += first.slice(last);
  }
  for (; a < args.length; a++) {
    const v = args[a];
    str += join + (typeof v === 'string' ? v : inspect(v, opts));
    join = ' ';
  }
  return str;
}
