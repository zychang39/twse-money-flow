/** Vincent 選股（2026-12；DECISIONS #477）的資料格式（pipeline/derive/vincent.py）。比率一律是小數。 */

export interface VScreenFile {
  date: string;
  columns: string[];
  rows: unknown[][];
  /** 「沒有數字」的原因字串表；列裡的 why 是 指標 → 索引 */
  reasons: string[];
  coverage: Record<string, number>;
  total: number;
  params: { r: number; ronic: number; margin_years: number; transfer_window_days: number };
  /** 內部人申報轉讓紀錄從哪一天開始累積 */
  transfers_since: string | null;
}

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

export interface VAnnual {
  y: number;
  rev: number | null;
  ni: number | null;
  eps: number | null;
  roe: number | null;
  /** 該年度盈餘隔年除息的每股現金股利；配息年還沒過完是 null */
  dps: number | null;
  payout: number | null;
}
export interface VTransfer { date: string; role: string; method: string; shares: number | null }
export interface VStock { code: string; annual: VAnnual[]; transfers: VTransfer[] }
