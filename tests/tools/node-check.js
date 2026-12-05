/**
 * node-check.js — 本物の Node（このテストを動かしている Node 22 の V8）で構文だけを調べ、最初の構文エラーの行と文面を返す
 * （誤りがなければ null）。ADR-103：ブラウザの <script> と同じ「スクリプト」として読む（vm.Script。動かさない）。
 * `node --check` は CommonJS（関数で包む）として読むので、関数の外の return を通してしまう
 */
import vm from 'node:vm';

export function nodeCheck(src) {
  try {
    new vm.Script(src, { filename: 'main.js' });
    return null;
  } catch (e) {
    if (!(e instanceof SyntaxError) && e?.name !== 'SyntaxError') throw e;
    return { line: Number(/main\.js:(\d+)/.exec(e.stack)?.[1]), message: e.message };
  }
}
