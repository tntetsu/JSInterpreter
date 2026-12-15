/**
 * version.js — インタープリター単体の配布物（js-interpreter）の版（ADR-107 の B8。PyVisualizer の multilang-plan.md 8 節の決めごと 9）
 *
 * 画面の公開・master の npm の js-interpreter とは別に数える。約束した API・トレースの欄・toJSON の形を前と合わない形に変えたら MINOR、
 * 形は同じで同じプログラムのトレースの中身が変わったら PATCH を上げ、docs/library.md の「変更の記録」に書く。
 */
export const VERSION = '0.1.0';
