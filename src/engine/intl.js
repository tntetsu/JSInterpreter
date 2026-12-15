/**
 * intl.js — Intl（ADR-107 の B2。P7-005）
 *
 * 中身はホストの Intl（NumberFormat・DateTimeFormat・Collator・PluralRules・RelativeTimeFormat・ListFormat・Segmenter・Locale・DisplayNames など）。
 * 既定のロケール・時間帯はホストのもの（toLocaleString と同じ）。利用者の関数を呼ぶ所はないので、ホストのまま動かしてよい。
 * 違うのは 1 つだけ：DateTimeFormat の format()・formatToParts() に日時を渡さないと、本物は「今」（Date.now()）を書く。
 * 評価器の「今」は仮の時計（ADR-105 の決定 3。timers.js）なので、引数のない new Date() と同じ時刻を書くように包む。
 * Intl の物は実行ごとに作る（利用者がプロパティを足しても、次の実行に残らない）
 */
import { setSource } from './host-errors.js';

const HostIntl = globalThis.Intl;
const HostDTF = HostIntl.DateTimeFormat;
const hostFormat = Object.getOwnPropertyDescriptor(HostDTF.prototype, 'format').get;
const hostFormatToParts = HostDTF.prototype.formatToParts;

/**
 * 評価器の Intl を作る
 * @param {() => number} now 仮の時計の「今」（ms。timers.js の now）
 */
export function makeIntl(now) {
  const intl = Object.create(Object.getPrototypeOf(HostIntl), Object.getOwnPropertyDescriptors(HostIntl));

  // DateTimeFormat：ホストの物を作り、プロトタイプだけを、ホストのプロトタイプの写しで format・formatToParts を包んだ物にする
  // （ホストのプロトタイプを継ぐと、console.log(Intl.DateTimeFormat.prototype) の書き方が本物と変わる。ほかのメソッドはホストのまま）
  function DateTimeFormat(locales, options) {
    return Reflect.construct(HostDTF, [locales, options], new.target ?? DateTimeFormat);
  }
  Object.defineProperty(DateTimeFormat, 'supportedLocalesOf', Object.getOwnPropertyDescriptor(HostDTF, 'supportedLocalesOf'));
  Object.defineProperty(DateTimeFormat, 'length', { value: 0 });
  setSource(DateTimeFormat, 'function DateTimeFormat() { [native code] }');
  const bound = new WeakMap();
  const getFormat = function () {
    const f = hostFormat.call(this);   // 物が DateTimeFormat でなければ、ホストと同じ TypeError
    if (!bound.has(this)) {
      const g = (date) => f(date === undefined ? now() : date);
      Object.defineProperty(g, 'name', { value: '' });
      bound.set(this, g);
    }
    return bound.get(this);
  };
  Object.defineProperty(getFormat, 'name', { value: 'get format' });
  setSource(getFormat, 'function get format() { [native code] }');
  const formatToParts = function (date) {
    return hostFormatToParts.call(this, date === undefined ? now() : date);
  };
  Object.defineProperty(formatToParts, 'name', { value: 'formatToParts' });
  setSource(formatToParts, 'function formatToParts() { [native code] }');
  const proto = Object.create(Object.getPrototypeOf(HostDTF.prototype), {
    ...Object.getOwnPropertyDescriptors(HostDTF.prototype),
    constructor: { value: DateTimeFormat, writable: true, configurable: true },
    format: { get: getFormat, configurable: true },
    formatToParts: { value: formatToParts, writable: true, configurable: true },
  });
  Object.defineProperty(DateTimeFormat, 'prototype', { value: proto, writable: false });
  Object.defineProperty(intl, 'DateTimeFormat', { value: DateTimeFormat, writable: true, configurable: true, enumerable: false });
  return intl;
}
