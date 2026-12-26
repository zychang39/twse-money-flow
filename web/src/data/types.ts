/** 與 pipeline/derive 輸出的 JSON 對應的型別。 */

export interface Meta {
  generated_at: string;
  /** M3.4 分段更新：目標交易日與各段狀態（done／late）、完成時間 */
  stages?: ({ date: string } & Partial<Record<'close' | 'insti' | 'credit', { status: string; at: string; waited: number }>>) | null;
  schedule?: Record<'close' | 'insti' | 'credit', { label: string; time: string }>;
  /** 週資料（集保大戶）：資料基準日（每週最後營業日）、公布日（次一日）、涉及的欄位 */
  weekly?: { data_date: string; published: string; fields: string[] } | null;
  market_date: string | null;
  demo: boolean;
  status: 'ok' | 'no_data';
  sources_failed: string[];
  /** 影響最新資料的異常來源（回補歷史失敗不算） */
  sources_affected?: string[];
  stocks?: number;
  /** v3：長歷史股價檔（stocks/{code}.hist.json）的檔數與最早日期；沒有時前端不嘗試載入 */
  long_history?: { files: number; first_date?: string | null };
  /** 興櫃股票（esb.json 與個股檔；2026-11-14）：檔數、資料日、有資料的交易日數 */
  esb?: { stocks: number; date?: string; days?: number };
  /** 有 ANTHROPIC_API_KEY 時產生 ai_summary.json */
  ai_summary?: boolean;
  /** 還原價事件總數（官方＋推估） */
  adjust_events?: number;
  /** 以價格跳空推估的還原事件（沒有任何官方事件可以解釋的跳空） */
  adjust_inferred?: InferredEvent[];
  /** E-02：pipeline 的交易日曆（證交所休市日曆＋臨時休市日）；前端依此判斷休市、落後交易日 */
  calendar?: { closed: string[]; years?: number[] };
  /** 2026-10-02 健檢：各資料集最新資料日（鍵名見 lib/asof.ts） */
  asof?: Partial<Record<string, string | null>>;
  /** M5：這次算不出來、沿用前一版的部分（正常時沒有這個欄位）。asof＝內容是哪一天的；missing＝連前一版都沒有 */
  modules?: StaleModule[];
}

export interface StaleModule { id: string; label: string; status: 'stale' | 'missing'; asof: string | null; error: string }

export interface InferredEvent { date: string; code: string; name: string; factor: number }

export interface AiSummary { date: string; lines: string[]; model: string; generated_at: string }

export interface Factor {
  id: string;
  raw: number | null;
  score: number | null;
  detail?: string;
}
export interface ScoreDetail {
  composite: number | null;
  categories: Record<string, { score: number | null; factors: Factor[] }>;
}

export interface Flag {
  id: string;
  label: string;
  level: 'warn' | 'danger';
  detail?: string;
}

/** summary.json 的一列（轉為物件後）。欄位名稱同 pipeline 的 SUMMARY_COLUMNS。 */
export interface StockRow {
  code: string;
  name: string;
  /** esb＝興櫃（2026-11-14；另外輸出的 esb.json，只有均價、最高、最低、成交量；不在 loadSummary 的 rows 裡） */
  market: 'twse' | 'tpex' | 'esb';
  industry: string | null;
  close: number | null;
  change: number | null;
  change_pct: number | null;
  volume_lots: number | null;
  value_million: number | null;
  foreign_net_lots: number | null;
  trust_net_lots: number | null;
  dealer_net_lots: number | null;
  foreign_streak: number | null;
  trust_streak: number | null;
  foreign_net_5d: number | null;
  trust_net_5d: number | null;
  margin_balance: number | null;
  margin_change: number | null;
  short_balance: number | null;
  pe: number | null;
  pb: number | null;
  dividend_yield: number | null;
  flags: Flag[];
  /** U-02：最新交易日沒有成交時為最後成交日；有成交為 null */
  last_trade_date?: string | null;
  /** U-02：no_trade＝有掛牌但今日無成交；halted＝今日不在行情表（暫停交易、停牌）；正常為 null */
  trade_status?: 'no_trade' | 'halted' | null;
  composite?: number | null;
  chip?: number | null;
  momentum?: number | null;
  fundamental?: number | null;
  valuation?: number | null;
  /** stock 2026-10-03：量比（當日成交量 ÷ 前 20 個交易日平均量，分母不含當日）與 20 日均量（張） */
  vol_ratio?: number | null;
  vol20_lots?: number | null;
  [key: string]: unknown;
}

export interface Summary {
  date: string;
  columns: string[];
  rows: unknown[][];
}

/** 注意／處置（2026-10；只呈現交易所公告的事實與次數） */
export interface StockAttnPeriod { start: string; end: string; interval: string | null }
export interface StockAttn {
  count10: number;
  count30: number;
  /** 近 30 個營業日每次注意（新→舊） */
  days: { date: string; reason: string }[];
  /** 近一年處置（新→舊）；interval 例「5 分鐘」 */
  disposition: (StockAttnPeriod & { reason: string | null; measure?: string | null })[];
  /** 處置期間涵蓋最新資料日 */
  active: StockAttnPeriod | null;
  /** 已公告、尚未開始 */
  upcoming?: StockAttnPeriod | null;
}
export interface StockHistory {
  attn?: StockAttn;
  code: string;
  name: string;
  market: string;
  industry: string | null;
  shares: number | null;
  d: string[];
  o: (number | null)[];
  h: (number | null)[];
  l: (number | null)[];
  c: (number | null)[];
  v: (number | null)[];
  val: (number | null)[];
  af: number[];
  fn: (number | null)[];
  tn: (number | null)[];
  dn: (number | null)[];
  mb: (number | null)[];
  sb: (number | null)[];
  pe: (number | null)[];
  pb: (number | null)[];
  dy: (number | null)[];
  metrics: Record<string, unknown>;
  scores?: ScoreDetail;
  /** M1.2：官方產業 › 細產業 › 題材 */
  sectors?: StockSectors | null;
  /** M1.2：走勢相近（近 60 日日報酬相關係數最高的 10 檔）[代號, 名稱, 相關係數] */
  similar?: [string, string, number][];
  /** M1.3：均線斜率、間距、排列、ATR、52 週、對 0050／細產業 */
  trend?: StockTrend | null;
  [key: string]: unknown;
}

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

// ---------- market.json ----------
export type LightStateT = 'green' | 'yellow' | 'red' | 'gray';
export interface MarketLight { id: string; label: string; state: LightStateT; value: string; basis: string; /** 外資期貨淨未平倉：近 250 個交易日百分位（0–100） */ pct250?: number | null; /** 2026-10：右欄短數值（負號 U+2212；資料不足為「—」） */ short?: string; /** 2026-10：副資訊一行（資料不足時為原因） */ detail?: string;
  /** 2026-10-06（檢查表說明頁）：最新資料日（日資料 YYYY-MM-DD；M1B／M2 為 YYYY-MM）；舊版資料沒有 */
  date?: string | null;
  /** 2026-10-06：近期序列（日資料近 20 個交易日、月資料近 12 個月）。v＝判定用的數值；x、y＝原始數值（匯率、殖利率、指數；M1B、M2 年增率） */
  series?: LightPoint[] }
export interface LightPoint { d: string; v: number | null; x?: number | null; y?: number | null }
export interface Sector { industry: string; count: number; up: number; down: number; foreign_1: number | null; trust_1: number | null; [k: string]: string | number | null }
/** 主動式 ETF 持股日變動分類（M2 2026-10-03）：new 新增（前次沒有）、add 加碼、reduce 減碼、exit 剔除（本次 0 股） */
export type EtfKind = 'new' | 'add' | 'reduce' | 'exit';
export const ETF_KIND_LABEL: Record<EtfKind, string> = { new: '新增', add: '加碼', reduce: '減碼', exit: '剔除' };
export const ETF_KINDS: EtfKind[] = ['new', 'add', 'reduce', 'exit'];
export interface EtfMove { code: string; name: string; etfs: number; net_shares: number; net_value: number | null; detail: string; /** 兩檔以上同向才算跨檔 */ cross?: boolean; /** 同向的 ETF 全是新增 → new、全是剔除 → exit，否則 add／reduce；舊版資料沒有 */ kind?: EtfKind }
/** §7（etf 2026-10-03）：主動式 ETF 跨檔排行的新契約 */
export type EtfSortMetric = 'value' | 'pct_avg20' | 'pct_mcap';
export interface EtfCoverage { covered: number; total: number; holdings_date: string | null; issuers: number; issuer_names?: string[]; etf_codes?: string[]; implemented_issuers?: number; implemented_etfs?: number; lagging?: { code: string; date: string }[]; units_missing?: string[]; /** 官網擋本工具自動抓取、未涵蓋的投信（2026-10-09） */ skipped_issuers?: string[] }
export interface EtfItemEtf { code: string; name: string; /** 扣除申購買回後的超額股數 */ d_shares: number | null; d_shares_raw?: number | null; /** 權重變化（百分點） */ d_weight: number | null; kind?: EtfKind; date?: string; value_yi?: number | null }
/** value_yi／pct_avg20／pct_mcap 帶正負號（減碼為負）；已過濾 |value_yi| < 0.3 */
export interface EtfItem { code: string; name: string; dir: 'add' | 'reduce'; kind: EtfKind; value_yi: number | null; pct_avg20: number | null; pct_mcap: number | null; etfs_same_dir: number; etfs: EtfItemEtf[] }
export interface EtfValidationRow { metric: EtfSortMetric; h: number; vs: '0050' | 'ew'; excess: number | null; t: number | null; n: number; days?: number }
export interface EtfValidation { verified: boolean; metric: EtfSortMetric | null; n: number; period: [string | null, string | null]; rows: EtfValidationRow[]; reason?: string; rule?: string; holdings_days?: number }
export interface TurnoverCell { value: number | null; ma20_ratio: number | null }
export interface TurnoverDay { date: string; total: TurnoverCell; twse: TurnoverCell; tpex: TurnoverCell }
export interface MarketData {
  date: string;
  taiex: { close: number | null; change: number | null; ma240: number | null };
  /** 市場寬度（M2，2026-10-03）：漲跌家數（官方漲跌）；站上 20／60／240 日線比例（普通股、還原價，分母 n_maN）；創 60 日新高／新低家數 */
  breadth: { up: number; down: number; flat: number; n?: number; /** 2026-10 改版：52 週（250 日）收盤新高／新低家數與差 */ high52?: number | null; low52?: number | null; net52?: number | null; n52?: number; above_ma20_pct?: number | null; above_ma60_pct?: number | null; above_ma240_pct?: number | null; n_ma20?: number; n_ma60?: number; n_ma240?: number; high60?: number | null; low60?: number | null };
  /** M2：最近 120 個交易日的站上 60 日線比例（%）與 52 週新高 − 新低家數 */
  breadth_hist?: { dates: string[]; above_ma60: (number | null)[]; net52: (number | null)[] };
  /** 三大法人買賣超金額（上市＋上櫃）；est＝當日取不到官方金額、以張數×收盤估算 */
  flows: { date: string; foreign: number | null; trust: number | null; dealer: number | null; est?: boolean }[];
  flows_source?: string;
  /** M2（2026-10-03）：上市＋上櫃每日成交金額（億元）與 ÷ 前 20 日平均倍數（分母不含當日；不足 20 日為 null） */
  turnover?: TurnoverDay[];
  sectors: Sector[];
  /** futures_series（M2 2026-10-03）：外資台指期淨未平倉（大台約當口數），近 60 個交易日 */
  env?: { summary: string; lights: MarketLight[]; futures_series?: { date: string; net: number | null }[]; validation?: import('../lib/envState').EnvValidation | null };
  /** retail：小台（mtx）與微台（tmf）散戶多空比 %；pc_series（M2 2026-10-03）：臺指選擇權 P/C 比 %（pc＝未平倉量比、vol＝成交量比），只呈現不判定 */
  temperature?: { lights: MarketLight[]; retail?: { date: string; mtx: number | null; tmf: number | null }[]; pc_series?: { date: string; pc: number | null; vol: number | null }[] };
  etf_ranking?: { date: string | null; add: EtfMove[]; reduce: EtfMove[]; status?: string; /** §7 起為物件；舊資料為字串 */ coverage?: string | EtfCoverage; coverage_text?: string; covered?: number; total?: number; /** 變動分類筆數（ETF × 股票；M2 2026-10-03；§7 起為扣除申購買回後的判定） */ kinds?: Partial<Record<EtfKind, number>>; /** 修正前（只看股數增減）的筆數 */ kinds_raw?: Partial<Record<EtfKind, number>>; items?: EtfItem[]; sort_default?: EtfSortMetric; validation?: EtfValidation; unverified_label?: string | null; method?: string };
  active_etfs?: ActiveEtf[];
}

/** 主動式 ETF 清單列（market.json active_etfs；2026-10-09 加市值、各期間報酬、持股摘要）。 */
export interface ActiveEtf {
  code: string;
  name: string;
  close: number;
  value_million_20d: number | null;
  has_holdings?: boolean;
  change_pct?: number | null;
  /** 市值（億元）＝受益權單位數 × 收盤價；沒有單位數時＝投信揭露的基金淨資產 */
  mcap_yi?: number | null;
  mcap_basis?: 'units' | 'aum' | null;
  /** 各期間報酬（%，還原價）：1d 5d 20d 60d 120d ytd 1y；上市天數不足＝null */
  ret?: Partial<Record<string, number | null>>;
  listed?: string;
  days?: number;
  issuer?: string | null;
  holdings_date?: string | null;
  holdings_n?: number | null;
  holdings_foreign?: number | null;
  /** 沒有持股資料的原因（投信擋自動抓取、資料累積中） */
  holdings_note?: string;
}

// ---------- index.json ----------
export interface IndexData { dates: string[]; series: Record<string, (number | null)[]> }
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

// ---------------------------------------------------------------- M1.2 族群三層
export type SectorLayer = 'official' | 'fine' | 'theme' | 'chain';
export interface SectorStats {
  members: number;
  live: number;
  med: Record<'1M' | '3M' | '6M' | '12M', number | null>;
  rank: number | null;
  of: number | null;
  rank_prev: number | null;
  /** 成員不足 5 檔：名次以這個上層計算 */
  merged: string | null;
  above60: number | null;
  high60: number;
  insti5: number | null;
  insti20: number | null;
  new: number | null;
}
export interface SectorRow extends SectorStats { id: string; layer: SectorLayer; name: string; path: string[]; parent: string | null; streams: boolean }
export interface SectorsIndex {
  date: string;
  min_ranked: number;
  rank_window: string;
  unassigned: string[];
  /** 2026-10-06 族群整理後的舊 id → 新 id（舊網址、自訂族群編輯沿用） */
  aliases?: Record<string, string>;
  groups: SectorRow[];
  stock_cols: string[];
  /** 代號 → [細產業 id[], 官方產業 id, 題材 id[], r1m, r3m, r6m, rs, above60, high60, inst20（法人 20 日買超 ÷ 成交金額 %，M4 起）] */
  stocks: Record<string, [string[], string | null, string[], number | null, number | null, number | null, number | null, number | null, number | null, (number | null)?]>;
}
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
export interface StockSectorItem {
  id: string; name: string; path: string[]; layer: SectorLayer; stream: string | null;
  rank: number | null; of: number | null; rank_prev: number | null; merged: string | null; merged_name: string | null;
  med3m: number | null; members: number | null; pos: number | null; pos_of: number;
}
export interface StockSectors { date: string; official: StockSectorItem | null; fine: StockSectorItem[]; themes: StockSectorItem[] }

// ---------------------------------------------------------------- M1.3 個股衍生指標
export interface TrendMa { v: number | null; bias: number | null; slope: number | null; slope_prev: number | null }
export interface StockTrend {
  date: string;
  close: number | null;
  ma: Record<'20' | '60' | '240', TrendMa>;
  gap: { now: number | null; prev: number | null };
  align: { state: 'bull' | 'bear' | 'mixed' | null; days: number };
  atr: { v: number | null; pct: number | null; rank: number | null };
  bias_atr: number | null;
  y52?: { hi: number | null; hi_date: string; lo: number | null; lo_date: string; from_hi: number | null; from_lo: number | null; at_high: boolean; days: number };
  d60?: { hi: number | null; lo: number | null };
  new_high60_20d: number;
  vs?: Record<'1M' | '3M' | '6M' | '12M', { ret: number | null; bench: number | null; fine: number | null; vs_bench: number | null; vs_fine: number | null }>;
  series: { dates: string[]; close: (number | null)[]; ma20: (number | null)[]; ma60: (number | null)[]; ma240: (number | null)[]; gap: (number | null)[] };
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

/** 融資增減（2026-10-20；pipeline/derive/margin.py）：可回看的日期與每日上市／上櫃融資金額（億元）。 */
export interface MarginTotal { amt: number; chg: number | null }
export interface MarginIndexDay { date: string; down: number; up: number; flat: number; twse?: MarginTotal; tpex?: MarginTotal }
export interface MarginIndex {
  date: string;
  dates: string[];
  days: MarginIndexDay[];
  periods: number[];
  top: number;
  min_base_lots: number;
  min_base_lots_pct: number;
  source: string;
}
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
  rf_source?: { kind: 'cbc' | 'fixed'; name: string; month: string | null; annual: number | null };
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
/** 順風檢查的五種風格（單元 2）：價值、品質、動能、規模、低波動 */
export type StyleKey = 'value' | 'quality' | 'momentum' | 'size' | 'lowvol';
/** 順風＝自己賺錢且贏大盤；中性＝自己賺錢但輸大盤；逆風＝自己賠錢 */
export type WindState = 'tail' | 'neutral' | 'head';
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
type PeriodR = Record<string, number | null>;
export interface WindThermo {
  r: PeriodR; state: WindState | null; prev: WindState | null; m: (number | null)[]; x: (number | null)[] | null; beta: number | null;
  // 2026-12（研究流程第一階段 R1）：舊資料沒有這幾欄
  /** 只用規則初判（還沒做穩健性檢查）的狀態 */
  raw_state?: WindState | null;
  /** 穩健性檢查的三次重算：a＝終點改成前一個月底、b＝換另一個溫度計、c＝形成期改成 6 個月 */
  checks?: { key: 'a' | 'b' | 'c'; r: number | null; m: number | null; state: WindState | null }[];
  /** 最後的狀態為什麼跟初判不同：margin＝差距在誤差內、disagree＝兩把溫度計不一致 */
  why?: 'margin' | 'disagree' | null;
  /** 相對強勢但絕對為負（r ≤ 0 但贏過大盤）：只是註記 */
  rel_strong?: boolean;
}
export interface WindStyle extends WindThermo {
  key: StyleKey;
  label: string;
  etf: string;
  name: string | null;
  index: string | null;
  mix: string | null;
  char: string | null;
  note: string | null;
  /** etf＝全程 ETF 還原價；spliced＝掛牌前以追蹤指數補；index＝行情裡沒有這檔 ETF（示範資料）；null＝沒有資料 */
  source: 'etf' | 'spliced' | 'index' | null;
  listed: string | null;
  start: string | null;
  /** 未滿 12 個月：有資料以來的同一段期間（暫定） */
  since?: { start: string; r: number | null; rm: number | null; state: WindState | null; /** 已有幾個月的資料 */ months?: number; /** 哪一天滿 12 個月 */ full?: string };
  alt?: { code: string; name: string; r: PeriodR };
  /** 類股權重（投信公布的持股）：w＝ETF、wm＝大盤、d＝超配（百分點）；alloc＝類股配置效果（小數） */
  weights?: { date: string | null; rows: { s: string; w: number; wm: number; d: number }[]; alloc: number | null };
  /** 2026-12：ETF 的說明（追蹤指數、選股條件一句話、掛牌日、混了哪些條件） */
  etf_info?: { index: string | null; rule: string | null; listed: string | null; mix: string | null };
  /** 2026-12：第二個溫度計——特徵籃子（延伸做法）；n＝成分檔數 */
  basket?: { r: PeriodR; state: WindState | null; n: number; rule: string | null } | null;
  /** 2026-12：風格領先大盤的幅度（r − m）、配置貢獻占領先幅度的比例（領先 ≤ 0 時為 null） */
  lead?: number | null;
  alloc_share?: number | null;
}
export interface WindSector extends WindThermo {
  key: string;
  index: string;
  /** 占大盤（上市）的權重 % */
  w: number | null;
  n: number;
  top?: { code: string; name: string; w: number };
  /** 排除最大權值股的等權籃子（至少 5 家）；state＝這個籃子自己的狀態（2026-12） */
  ex_top?: { r12: number | null; n: number; state?: WindState | null };
  /** 2026-12：兩個數字的狀態不同＝權值股帶動（不計入順風數） */
  led?: boolean;
}
/** 順風檢查（2026-11-13；pipeline/derive/tailwind.py；attribution/tailwind.json） */
export interface Tailwind {
  date: string;
  prev_date: string | null;
  months: number[];
  near_pp: number;
  style_pct: number;
  top_weight_warn: number;
  same_wind_corr: number;
  market: { name: string; r: PeriodR; etf: { code: string; name: string; r: PeriodR } | null };
  styles: WindStyle[];
  sectors: WindSector[];
  // 2026-12（研究流程第一階段 R1）：舊資料沒有這幾欄
  /** 本月快照日（每月第一個交易日）：主要數字與狀態以這一天為準；live_date＝最新交易日 */
  snapshot_date?: string;
  live_date?: string;
  /** 近 13 個月的月快照 */
  snapshots?: import('../lib/research/types').WindSnapshot[];
  /** 順風類股之間：近 12 個月月報酬相關 ≥ 門檻的分組（連通分量）、各組合的相關係數、用了哪一段月份 */
  sector_groups?: { groups: string[][]; pairs: { a: string; b: string; corr: number }[]; months?: string[] };
  sector_tail_count?: number;
  /** 穩健性檢查的設定；close_pp＝差距幾個百分點以內才重算（舊資料沒有＝一律重算） */
  robust?: { a_month_ends_back: number; c_months: number; close_pp?: number | null };
  sector_led_count?: number;
  /** 配置貢獻占風格領先幅度達這個比例 → 風格這一軸偏弱 */
  overlap_weak_share?: number;
}
/**
 * 每檔的風格與類股（順風選股 › 找股票）：列＝[代號, 主要風格, 類股, 屬於的風格, 在風格 ETF 的權重 %, 市值（億元）, 近 12 個月報酬]。
 * 2026-11-19 以前的資料只有前三欄。
 */
export type AttrTagRow = [string, StyleKey | null, string | null, StyleKey[]?, (Partial<Record<StyleKey, number>> | null)?, (number | null)?, (number | null)?];
export interface AttrTags { date: string; columns: string[]; rows: AttrTagRow[] }
