// 檔案格式由 schema/data.json 產生（data/schema.gen.ts）
export type { VAnnual, VScreenFile, VStock, VTransfer } from '../../data/schema.gen';

export const METRIC_KEYS = [
  'roic3', 'roic_last', 'roic_min5', 'peer_roic3', 'roe3', 'margin', 'turnover', 'cash_conv5', 'fcf_conv5', 'nd_ebitda',
  'rev_cagr5', 'incr_roic3', 'reinvest5', 'intrinsic', 'trough_up', 'gm_sd', 'capital_cagr5', 'payout5', 'div_cover5',
  'rec_gap3', 'inv_gap3', 'pledge_pct', 'insider_pct', 'transfer_pct', 'mcap', 'liq', 'pe', 'pb', 'fcf_yield',
  'implied_g', 'norm_margin',
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export interface VRow extends Record<MetricKey, number | null> {
  code: string;
  fin: boolean;
  /** 最新會計年度 */
  fy: number | null;
  /** 近四季用的最新期別（例：2026Q3） */
  period: string | null;
  why: Partial<Record<MetricKey, string>>;
  /** 不適用的指標（例：沒有發股利 → 股利覆蓋） */
  na: string[];
}
