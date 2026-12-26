/**
 * 與 pipeline/derive 輸出的 JSON 對應的型別。
 * 最常用的 16 種檔（schema/data.json 的 files）由 schema 產生（schema.gen.ts，不要手改）；其餘在這裡手寫。
 */
import type { EtfKind, SectorLayer, SectorStats, StyleKey } from './schema.gen';

export * from './schema.gen';

export interface AiSummary { date: string; lines: string[]; model: string; generated_at: string }

export interface HealthSource {
  id: string;
  label: string;
  tier: string;
  market: string;
  frequency: string;
  verified: string;
  last_success: string | null;
  last_status: string | null;
  last_message: string | null;
  last_attempt: string | null;
  rows: number | null;
  lag_days: number | null;
  consecutive_failures: number;
  /** 失敗是否影響最新資料（每日型：落後才算；回補歷史日期失敗不影響） */
  affects_latest?: boolean;
  /** 格式變動警告（欄位改名、缺少選用欄位…）；有值＝相容模式 */
  format_warnings?: string[];
  format_warning_date?: string | null;
  /** M3.4：分段更新實測的公布時間（最近 20 次；5 分鐘粒度） */
  publish?: { median: string; earliest: string; latest: string; days: number } | null;
}
export interface Health {
  market_date: string | null;
  sources: HealthSource[];
  closed_days: string[];
  runs: { task: string; at: string; requests: number; ok: number; failed: string[]; pending: string[] }[];
  trading_days: number;
  first_date: string | null;
  /** 2026-10-02 健檢：各資料集最新資料日（鍵名見 lib/asof.ts） */
  asof?: Partial<Record<string, string | null>>;
  /** 回補範圍（manifest coverage）：來源 id → { start, end } */
  coverage?: Record<string, { start?: string; end?: string }>;
  /** 集保全市場回補進度（manifest holders_backfill） */
  backfill?: { codes?: number; done?: number; total?: number; remaining?: number; eta?: string; oldest_week?: string; weeks?: number; started_at?: string; updated_at?: string; per_query_sec?: number };
  /** 月營收等依月份回補的進度：key → 已回補的月份 */
  backfilled?: Record<string, string[]>;
}

// ---------- lists.json（系統清單，依規則產生，非推薦） ----------
export interface HotItem {
  code: string; name: string | null; rs_percentile: number; value_rank: number; reason: string;
  /** M2（2026-10-03）：實際數值與標記（處置／注意股、20 日乖離 > 20%、漲停、流動性不足） */
  value_million?: number | null; change_pct?: number | null; ma20_gap?: number | null; marks?: string[];
}
export interface Lists {
  date: string;
  hot_momentum: {
    label: string;
    rule: { value_rank_top: number; min_rs_percentile: number; max_warn_flags: number; max_danger_flags: number; size: number; exclude_etf: boolean; mark_bias_above?: number; mark_limit_up_pct?: number; mark_low_value_million?: number };
    items: HotItem[];
  };
}
export const ETF_KIND_LABEL: Record<EtfKind, string> = { new: '新增', add: '加碼', reduce: '減碼', exit: '剔除' };
export const ETF_KINDS: EtfKind[] = ['new', 'add', 'reduce', 'exit'];
/** 首頁 1D（M2，2026-10-03）：最新一天的加權指數盤中走勢（證交所每 5 秒統計，pipeline 降採樣成每分鐘一點）。 */
export interface IntradayData {
  date: string; name: string; prev_close: number | null; prev_date: string | null; source: string; points: { t: string; v: number }[];
  /** 2026-10 改版：備援來源（證交所取不到時） */
  fallback?: boolean;
  /** 用了備援的日期（可能只有 1W 的較早日子） */
  fallback_dates?: string[];
  /** 最近交易日的開高低收 */
  ohlc?: { o: number | null; h: number | null; l: number | null; c: number | null };
  /** 最近 ≤5 個交易日的 5 分鐘走勢（舊→新），1W 用 */
  days?: { date: string; prev_close: number | null; points: { t: string; v: number }[] }[];
}
/** 個股 5 分 K（Yahoo Finance，非官方）：bars＝[時間 HH:MM, 開, 高, 低, 收, 量（股）] */
/** 個股 5 分 K（每檔一個小檔；M1.1：每一檔有個股頁的股票都有，當日無成交 no_trade、資料源缺漏 missing）。 */
export interface StockIntraday { code: string; date: string; source: string; days: { date: string; prev_close: number | null; bars: [string, number | null, number | null, number | null, number | null, number | null][]; no_trade?: boolean; missing?: boolean }[] }
/** missing＝來源無資料、failed＝抓取失敗、not_fetched＝還沒抓到（2026-10-06 分開；舊版只有 missing） */
export interface StockIntradayIndex { date: string; source: string; codes: string[]; no_trade?: string[]; missing?: string[]; failed?: string[]; not_fetched?: string[]; kbar_dates?: string[] }
export interface SectorMember { code: string; name: string; close: number | null; chg: number | null; chg_pct?: number | null; rs: number | null; r1m: number | null; r3m: number | null; stream: string | null; new?: boolean; inst20?: number | null }
export interface SectorDetail {
  id: string; layer: SectorLayer; name: string; path: string[]; parent: string | null; parent_name: string | null;
  basis: string; updated: string; date: string;
  stats: SectorStats;
  members: SectorMember[];
  streams: Record<string, string[]>;
  index: { dates: string[]; values: (number | null)[] };
  history: { dates: string[]; rank?: (number | null)[]; breadth?: (number | null)[]; median3m?: (number | null)[] };
}

// ---------------------------------------------------------------- M1.5 策略期間檢視（strategy/{id}.json）
export type BenchKey = 'ew' | '0050' | 'tr' | '00631L';
export interface CardBench { excess: number | null; t: number | null; win: number | null; median: number | null; n: number }
export type PeriodCard = { n: number } & Record<BenchKey, CardBench>;
export interface PerfBrief { cagr: number | null; sharpe: number | null; mdd: number | null; total: number | null }
export interface Quant { p5: number | null; p50: number | null; p95: number | null }
export interface PeriodView {
  from: string; to: string; days: number;
  card: PeriodCard;
  multi: Record<string, PeriodCard>;
  port: PerfBrief;
  bench: Partial<Record<'tr' | '0050' | '00631L', PerfBrief>>;
  random: { cagr?: Quant; sharpe?: Quant; mdd?: Quant; runs?: number; band?: { p5: number[]; p50: number[]; p95: number[] }; dates?: string[] };
  weekly?: { dates: string[]; port: number[]; tr?: (number | null)[]; '0050'?: (number | null)[]; '00631L'?: (number | null)[]; held?: string[][]; drawdown?: number[] };
  curve?: Partial<Record<BenchKey, { mean: (number | null)[]; lo: (number | null)[]; hi: (number | null)[] }>>;
}
export interface YearRow { year: string; n: number; excess: Record<BenchKey, number | null>; port: number | null; bench: Partial<Record<'tr' | '0050' | '00631L', number | null>> }
export interface StrategyPack {
  start: string; end: string; horizon: number; slots: number;
  periods: Record<string, PeriodView>;
  years: YearRow[];
  signals: { n: number; signal?: string[]; entry?: (string | null)[]; code?: string[]; name?: string[] } & Record<string, unknown>;
  monthly: { month?: string[]; n?: number[] } & Partial<Record<BenchKey, (number | null)[]>>;
  rolling3y: { month?: string[] } & Partial<Record<BenchKey, { mean: (number | null)[]; lo: (number | null)[]; hi: (number | null)[] }>>;
  screen: { date: string; cols: string[]; rows: [string, string, number, number | null][]; new: string[] };
  exits?: Record<string, { date: string[]; code: string[]; net: (number | null)[]; exc_0050: (number | null)[] }>;
}
export const TAIEX = '發行量加權股價指數';
export const TAIEX_TR = '發行量加權股價報酬指數';
export const TPEX = '櫃買指數';

/** v3：長歷史股價（收盤回補 10 年；日期、收盤、還原因子），5Y／10Y／ALL 才載入。 */
export interface LongHistory {
  code: string;
  d: string[];
  c: (number | null)[];
  af: number[];
}

/** U-01：沒有個股檔的證券（近 20 個交易日無成交） */
export interface InactiveRow { code: string; name: string; market: 'twse' | 'tpex' | null; last_trade_date: string | null; status: 'halted' | 'inactive' }
export interface InactiveList { date: string; rows: InactiveRow[] }
/** 某一天的排行：lists 的鍵＝`${期間}_${down|up}_${lots|pct}`，列依 columns 排列 */
export interface MarginDay {
  date: string;
  counts: { down: number; up: number; flat: number };
  columns: string[];
  lists: Record<string, (string | number | null)[][]>;
}

/** 報酬拆解（2026-10-27；pipeline/derive/attribution.py）：月因子與個股迴歸。報酬一律為小數（0.05＝5%）。 */
export type AttrFactorKey = 'smb' | 'hml' | 'umd' | 'rmw' | 'lv';
export interface AttrFactors {
  months: string[];
  end_dates: string[];
  partial: boolean;
  rf_annual: number;
  rf: (number | null)[];
  /** 2026-12：無風險利率的來源。kind＝cbc（央行貨幣市場利率，照各月天數折算）或 fixed（抓不到利率，退回固定假設） */
  rf_source?: { kind: 'cbc' | 'fixed'; series: string | null; month: string | null; annual: number | null };
  mkt: (number | null)[];
  /** 台股自建的多空因子（只作對照；第二層 2026-11-13 起改用同業籃子與風格 ETF） */
  f: Record<AttrFactorKey, (number | null)[]>;
  start: Record<AttrFactorKey, string | null>;
  labels: Record<string, string>;
  universe: number[];
  window_months: number;
  min_months: number;
  exposure_weeks: number;
  exposure_min_weeks: number;
  peer_min: number;
  peer_max: number;
  peer_min_corr: number;
  peer_weeks: number;
  liquidity_pctile: number;
}
export interface AttrModel {
  alpha: number | null;
  alpha_t: number | null;
  b: Record<string, number | null>;
  t: Record<string, number | null>;
  r2: number | null;
  resid_sd: number | null;
  n: number;
  /** 第二層：曝險用了幾週的週報酬、週報酬的期間、月 Alpha 的期間 */
  weeks?: number;
  wwindow?: [string, string];
  window?: [string, string] | null;
}
export interface AttrStock {
  code: string;
  r: (number | null)[];
  peer: (number | null)[];
  /** 同業籃子的月報酬扣掉它自己的市場 Beta（第二層的「產業」） */
  ind: (number | null)[];
  /** 所屬類股（官方產業 → 證交所類股報酬指數）；沒有對應的類股指數 → null */
  sector: string | null;
  peers: { kind: 'peer' | 'weak'; codes: string[]; corr: number[]; cross: boolean[] } | null;
  fit: Record<string, { r2: number | null; n: number } | null>;
  window: [string, string] | null;
  capm: AttrModel | null;
  /** 市場＋同業籃子＋風格 ETF；b 的鍵：ind 與風格 key */
  full: AttrModel | null;
  /** 資料太短而沒放進模型的風格 ETF */
  dropped: StyleKey[];
  /** 五種特徵在樣本內的百分位（0–100；越高越屬於那一種風格） */
  styles: Partial<Record<StyleKey, number | null>>;
  /** 出現在哪幾檔風格 ETF 的持股裡（權重 %） */
  held: Partial<Record<StyleKey, number>>;
  /** 主要風格；五種特徵都不突出、也不在任何一檔風格 ETF 裡 → null */
  main: StyleKey | null;
}
/**
 * 每檔的風格與類股（順風選股 › 找股票）：列＝[代號, 主要風格, 類股, 屬於的風格, 在風格 ETF 的權重 %, 市值（億元）, 近 12 個月報酬]。
 * 2026-11-19 以前的資料只有前三欄。
 */
export type AttrTagRow = [string, StyleKey | null, string | null, StyleKey[]?, (Partial<Record<StyleKey, number>> | null)?, (number | null)?, (number | null)?];
export interface AttrTags { date: string; columns: string[]; rows: AttrTagRow[] }
