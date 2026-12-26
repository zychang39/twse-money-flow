/** 全市場摘要 + 使用者權重（設定頁可調）→ 重新計算綜合分。 */
import { useMemo } from 'preact/hooks';
import { useAsync, useDb } from '../hooks';
import { loadSummary, loadSummaryCore } from './api';
import { getSetting } from '../db/db';
import { DEFAULT_WEIGHTS, composite, sameWeights, type Weights } from '../lib/scores';
import type { StockRow } from './types';

export function useWeights(): Weights {
  return useDb(() => getSetting<Weights>('weights', DEFAULT_WEIGHTS)) ?? DEFAULT_WEIGHTS;
}

/** core：只要清單、簡報用得到的欄位（下載量約三分之一）；null＝還不知道要哪一種，先等 */
export function useScoredSummary(core: boolean | null = false) {
  const summary = useAsync<Awaited<ReturnType<typeof loadSummary>> | null>(() => (core === null ? Promise.resolve(null) : core ? loadSummaryCore() : loadSummary()), [core]);
  const weights = useWeights();
  const data = useMemo(() => {
    if (!summary.data) return null;
    if (sameWeights(weights, DEFAULT_WEIGHTS)) return summary.data;
    const rows: StockRow[] = summary.data.rows.map((r) => ({
      ...r,
      composite: composite({ chip: r.chip, momentum: r.momentum, fundamental: r.fundamental, valuation: r.valuation }, weights),
    }));
    const all = [...rows, ...summary.data.all.slice(rows.length)]; // 興櫃沒有分數，原樣接在後面
    return { ...summary.data, rows, all, byCode: new Map(all.map((r) => [r.code, r])) };
  }, [summary.data, weights]);
  return { ...summary, data };
}
