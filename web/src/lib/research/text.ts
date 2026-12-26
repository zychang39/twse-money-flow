/** 研究流程共用的數字寫法：比率（小數 → %）、百分點、金額（百萬元 → 億元）、倍數。沒有數字一律寫「資料不足」。 */
import { fmtNum } from '../format';
import { type N, ok } from './score';

export const NO_DATA = '資料不足';
export const p1 = (v: N): string => (ok(v) ? `${v < 0 ? '−' : ''}${fmtNum(Math.abs(v * 100), 1)}%` : NO_DATA);
export const p0 = (v: N): string => (ok(v) ? `${v < 0 ? '−' : ''}${fmtNum(Math.abs(v * 100), 0)}%` : NO_DATA);
/** 結論用的三個判定：三個都一樣時寫「三項都……」 */
export const same3 = (xs: string[]): string => (xs.length > 1 && xs.every((x) => x === xs[0]) ? `${xs.length === 3 ? '三項' : '每項'}都${xs[0]}` : xs.join('・'));
/** 區間：「5.6%–7.7%」；有負數時用「到」，否則「−17.3%–−16.4%」會看成兩個減號 */
export const span1 = (lo: number, hi: number): string => (lo < 0 ? `${p1(lo)} 到 ${p1(hi)}` : `${p1(lo)}–${p1(hi)}`);
export const pp = (v: N): string => (ok(v) ? `${v >= 0 ? '+' : '−'}${fmtNum(Math.abs(v * 100), 1)} 個百分點` : NO_DATA);
/** 百萬元 → 億元 */
export const yi = (v: N): string => (ok(v) ? `${v < 0 ? '−' : ''}${fmtNum(Math.abs(v) / 100, Math.abs(v) < 1000 ? 2 : 1)} 億` : NO_DATA);
export const x1 = (v: N): string => (ok(v) ? `${fmtNum(v, 1)} 倍` : NO_DATA);
export const x2 = (v: N): string => (ok(v) ? `${fmtNum(v, 2)} 次` : NO_DATA);
