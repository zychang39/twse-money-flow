/**
 * Freddy 選股 › ① 風向：穩健性檢查的欄位、風格與類股的重疊判定。純函式，可測。
 * 方法來源：Freddy《法人級選股實戰》第 2、3 則（只取方法，說明自己寫）。定義見 docs/METHODOLOGY.md §4.12.2。
 * 順風規則、穩健性檢查、權值股帶動由 pipeline（pipeline/derive/tailwind.py）算好，前端只讀結果。
 */
import type { WindState } from '../../data/types';
import { type N, ok } from './score';

/** 穩健性檢查的一次重算：a＝期間終點改成前一個月底、b＝換另一個溫度計、c＝形成期改成 6 個月 */
export interface WindCheck { key: 'a' | 'b' | 'c'; r: number | null; m: number | null; state: WindState | null }
export const CHECK_LABEL: Record<WindCheck['key'], string> = { a: '終點改成前一個月底', b: '換另一個溫度計', c: '形成期改成 6 個月' };

export interface Overlap { sectors: string[]; share: number | null; weak: boolean }

/**
 * 風格與類股是不是同一陣風：超配前三名裡有順風類股 → 與那些類股有重疊（不能相加）；
 * 配置貢獻 ≥ 風格領先幅度的 80%（可調）→ 風格這一軸偏弱，領先幾乎都來自類股配置。
 */
export function overlapOf(top3: { s: string; state: WindState | null }[], alloc: N, lead: N, weakShare = 0.8): Overlap {
  const sectors = top3.filter((o) => o.state === 'tail').map((o) => o.s);
  const share = ok(alloc) && ok(lead) && lead > 0 ? alloc / lead : null;
  return { sectors, share, weak: share !== null && share >= weakShare };
}
