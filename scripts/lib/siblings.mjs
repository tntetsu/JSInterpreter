/**
 * siblings.mjs — 画面の比べ（scripts/check-siblings.mjs）の、違いと「認めた違いの一覧」の照らし合わせ（HAR-005）
 *
 * 一覧（scripts/siblings-accepted.json）の形：
 *   { "base": "multilang-2026.12.05.2",
 *     "entries": { "<言語>|<題材>": { "why": "理由（D-番号・ADR）", "scenes": { "<場面>": { "before": "<sha256>", "after": "<sha256>" } } } } }
 * 場面は取り込みの記録の鍵（"start|state"・"pageerrors" など）。前と後の表示のハッシュで照らし合わせるので、
 * 認めた違いに別の変化が混ざったら（後の表示が変わったら）、認めていない違いになる。
 * 一覧は比べる相手（base）ごと。相手が違う一覧は使わない（新しいタグを付けたら、次は空から始まる）
 */
import { createHash } from 'node:crypto';
import { basename } from 'node:path';

/**
 * 前の回が残した一時的な作業ツリー・ディレクトリ（Cpp-HAR-042 を写した。mutation-check の片付けと同じ形）。
 * 名前に作ったプロセスの番号を入れ（jsl-siblings-<pid>-…）、その番号のプロセスがもういないものを返す。SIGKILL で止められると
 * exit の片付けが動かず、兄弟のリポジトリに作業ツリーが登録されたまま残る。
 * 番号のない古い名前（この直しの前の版が作ったもの）は、ほかのセッションの前の版が流している最中かもしれないので、
 * 3 時間より古いものだけを返す
 * @param {string[]} dirs 候補（/tmp の jsl-siblings-* と、各リポジトリの git worktree list の作業ツリー）
 * @param {(pid: number) => boolean} alive
 * @param {(dir: string) => number} ageMs 作ってからの時間（ミリ秒。分からなければ Infinity）
 */
export function staleSiblingDirs(dirs, alive, ageMs) {
  return [...new Set(dirs)].filter(dir => {
    const m = basename(dir).match(/^jsl-siblings-(?:(\d+)-)?/);
    if (!m) return false;
    return m[1] ? !alive(Number(m[1])) : ageMs(dir) > 3 * 60 * 60 * 1000;
  });
}

export const sha = (s) => createHash('sha256').update(s ?? '').digest('hex');

/** 2 つの取り込みの記録の、違う場面：[{ scene, before, after }]（before・after は表示のハッシュ。ない場面は null） */
export function diffScenes(a, b) {
  const out = [];
  for (const scene of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (a[scene] === b[scene]) continue;
    out.push({ scene, before: scene in a ? sha(a[scene]) : null, after: scene in b ? sha(b[scene]) : null });
  }
  return out;
}

/**
 * 違う場面を、認めた違いの一覧と照らし合わせる
 * @returns {{ accepted: object[], unaccepted: object[] }}
 */
export function judge(key, diffs, accepted, base) {
  const entry = accepted?.base === base ? accepted.entries?.[key] : undefined;
  const ok = (d) => {
    const s = entry?.scenes?.[d.scene];
    return Boolean(entry?.why) && s !== undefined && s.before === d.before && s.after === d.after;
  };
  return { accepted: diffs.filter(ok), unaccepted: diffs.filter(d => !ok(d)) };
}

/**
 * 今の違いを、理由を付けて一覧に入れる（人が違いを読んで意図したものと確かめた後に、--accept で使う）。
 * 相手が違う一覧は捨てて、新しく作る。違いのない題材は一覧から消す
 */
export function acceptAll(accepted, base, key, diffs, why) {
  const out = accepted?.base === base ? structuredClone(accepted) : { base, entries: {} };
  if (!diffs.length) {
    delete out.entries[key];
    return out;
  }
  if (!why) throw new Error(`${key}：認める理由（--accept の値）がない`);
  out.entries[key] = { why, scenes: Object.fromEntries(diffs.map(d => [d.scene, { before: d.before, after: d.after }])) };
  return out;
}

/**
 * 今の組み込みサンプルを、前のタグにもあるもの（比べる）と、新しく足したもの（前と比べられない）に分ける。
 * 新しいものは、今の画面だけで取り込み、ページのエラーがないことを確かめる（addedOk）
 */
export function splitSamples(now, before) {
  const had = new Set(before);
  return { both: now.filter(s => had.has(s)), added: now.filter(s => !had.has(s)) };
}

/** 新しく足した題材は、今の画面でページのエラーがなければ通す */
export const addedOk = (record) => !record.pageerrors;

/** 引数：--base <タグ>・--only js,py,…・--accept <言語>=<理由>（くり返せる） */
export function parseArgs(argv, langs) {
  const opts = { base: null, only: null, accept: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') opts.base = argv[++i];
    else if (a === '--only') opts.only = argv[++i].split(',');
    else if (a === '--accept') {
      const v = argv[++i] ?? '';
      const eq = v.indexOf('=');
      if (eq <= 0 || !v.slice(eq + 1).trim()) throw new Error('--accept は <言語>=<理由>（例：js="D-018〜022"）');
      opts.accept[v.slice(0, eq)] = v.slice(eq + 1).trim();
    } else throw new Error(`知らない引数：${a}`);
  }
  for (const l of [...(opts.only ?? []), ...Object.keys(opts.accept)]) {
    if (!langs.includes(l)) throw new Error(`言語は ${langs.join('・')} のどれか：${l}`);
  }
  return opts;
}
