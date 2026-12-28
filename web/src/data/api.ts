/** 讀取 pipeline 產生的衍生資料（./data/*.json）。記憶體快取；離線時由 service worker 提供快取。 */
import type { AiSummary, Health, Meta, StockHistory, StockRow, Summary } from './types';
import { assembleParts } from '../lib/parts';

const BASE = `${import.meta.env.BASE_URL}data/`;
const cache = new Map<string, Promise<unknown>>();
/** 已經載入完成的資料（同步讀取用：個股頁左右滑動時，前後一檔已預先載入，換股不必等待、不出現載入畫面） */
const resolved = new Map<string, unknown>();

export class DataError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

/** 檔案不存在（HTTP 404）：個股檔只輸出近 20 個交易日有成交的證券 */
export const isNotFound = (e: unknown): boolean => e instanceof DataError && e.status === 404;

async function getJson<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    // no-cache：瀏覽器 HTTP 快取（GitHub Pages max-age=600）一律向伺服器確認（304 很便宜），部署後不會再拿到 10 分鐘前的舊檔
    const p = fetch(BASE + path, { cache: 'no-cache' }).then(async (res) => {
      if (!res.ok) throw new DataError(res.status === 404 ? '找不到資料檔' : `資料暫時無法取得（HTTP ${res.status}）`, res.status);
      // 開發伺服器與部分快取對不存在的檔案回傳 index.html（200）：視同不存在
      if ((res.headers.get('content-type') ?? '').includes('text/html')) throw new DataError('找不到資料檔', 404);
      // F 節：超過 300KB 的檔案分檔輸出（主檔 parts＝k），讀回時接起來
      return assembleParts(path, await res.json(), (p) => getJson(p));
    });
    p.then((v) => resolved.set(path, v), () => cache.delete(path));
    cache.set(path, p);
  }
  return cache.get(path) as Promise<T>;
}

export function rowsToObjects<T = StockRow>(summary: Pick<Summary, 'columns' | 'rows'>): T[] {
  return summary.rows.map((r) => {
    const o: Record<string, unknown> = {};
    summary.columns.forEach((c, i) => (o[c] = r[i]));
    return o as T;
  });
}

export const loadMeta = () => getJson<Meta>('meta.json');

/**
 * 資料版本檢查（2026-10-13）：service worker 對 data/*.json 是 stale-while-revalidate，記憶體也會快取到頁面重新載入；
 * PWA 常駐背景時，清單會一直停在舊的一天（個股頁第一次開的檔案沒有快取，反而是新的 → 兩邊不一致）。
 * 啟動與回到前景時，繞過所有快取讀 meta.json，generated_at 和目前用的不同 → 清掉 service worker 的資料快取與記憶體快取，
 * 通知畫面重新讀取（useAsync／useStockData／useHistories 跟著 dataVersion 重跑；重讀期間保留舊資料，畫面不閃）。
 */
export const DATA_CACHE = 'data-v1';
let dataVersion = 0;
const versionListeners = new Set<() => void>();
export const getDataVersion = () => dataVersion;
export function onDataUpdate(fn: () => void): () => void {
  versionListeners.add(fn);
  return () => versionListeners.delete(fn);
}

let summaryIndex: Promise<SummaryIndex> | null = null;
let coreIndex: Promise<SummaryIndex> | null = null;
/**
 * 手機暫存（service worker 的資料快取）是哪一版資料：每次換新時記下 generated_at。
 * 不能拿暫存裡的 meta.json 當依據：service worker 會在背景各自更新每個檔案，meta.json 可能已經是新的、清單卻還是舊的，
 * 比對起來「一樣」就整頁停在舊的一天（2026-12-29 使用者回報：12/28 的資料已上線，畫面還是 12/24）。
 */
const GEN_KEY = 'tmf-data-gen';
const readGen = (): string | null => { try { return localStorage.getItem(GEN_KEY); } catch { return null; } };
let usedGen: string | null = readGen();
const keepGen = (g: string) => { usedGen = g; try { localStorage.setItem(GEN_KEY, g); } catch { /* 無痕模式 */ } };

/** 一次檢查最久等這麼久：手機鎖住時請求會被凍結，沒有上限就永遠不會結束，之後每次回來也不再檢查 */
const CHECK_TIMEOUT = 8_000;
let lastCheck = 0;
let running: { at: number; stop: AbortController; done: Promise<CheckOutcome> } | null = null;
export type CheckOutcome = 'updated' | 'same' | 'failed';

async function runCheck(stop: AbortController): Promise<CheckOutcome> {
  const timer = setTimeout(() => stop.abort(), CHECK_TIMEOUT);
  try {
    // no-store：service worker 不攔截（見 build/service-worker.ts），也不經過 HTTP 快取
    const aborted = new Promise<never>((_, no) => stop.signal.addEventListener('abort', () => no(new Error('timeout')), { once: true }));
    aborted.catch(() => undefined);
    const res = await Promise.race([fetch(BASE + 'meta.json', { cache: 'no-store', signal: stop.signal }), aborted]);
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return 'failed';
    const fresh = (await Promise.race([res.json(), aborted])) as Meta;
    if (!fresh.generated_at) return 'failed';
    const current = await Promise.race([loadMeta().catch(() => null), aborted]);
    // 記錄的版本不同，或（還沒有記錄時）手機裡已經有暫存、不知道是哪一版 → 都換新
    const unknown = !usedGen && typeof caches !== 'undefined' && !!(await caches.has?.(DATA_CACHE).catch(() => false));
    if (stop.signal.aborted) return 'failed';
    if ((!usedGen || usedGen === fresh.generated_at) && !unknown && (!current || current.generated_at === fresh.generated_at)) {
      keepGen(fresh.generated_at);
      return 'same';
    }
    if (typeof caches !== 'undefined') await caches.delete(DATA_CACHE).catch(() => false);
    cache.clear(); // resolved 保留：個股頁換股時先顯示舊資料，新資料到了再換
    summaryIndex = null;
    coreIndex = null;
    cache.set('meta.json', Promise.resolve(fresh));
    resolved.set('meta.json', fresh);
    keepGen(fresh.generated_at);
    dataVersion++;
    versionListeners.forEach((fn) => fn());
    return 'updated';
  } catch {
    return 'failed'; // 離線、逾時：沿用快取，watchDataUpdates 會再試
  } finally {
    clearTimeout(timer);
  }
}

/** 檢查一次。minGapMs 內重複呼叫直接略過（回到前景常連續觸發）；上一次卡住超過時限就丟掉重來；失敗的不算間隔 */
export function checkData(minGapMs = 60_000, now = Date.now()): Promise<CheckOutcome> {
  if (running) {
    if (now - running.at <= CHECK_TIMEOUT) return running.done;
    running.stop.abort();
    running = null;
  }
  if (now - lastCheck < minGapMs) return Promise.resolve('same');
  const before = lastCheck;
  lastCheck = now;
  const stop = new AbortController();
  const me = { at: now, stop, done: Promise.resolve<CheckOutcome>('failed') };
  me.done = runCheck(stop).then((r) => {
    if (running === me) running = null;
    if (r === 'failed' && lastCheck === now) lastCheck = before;
    return r;
  });
  running = me;
  return me.done;
}
/** 有新版資料並已切換 → true */
export const checkDataUpdate = (minGapMs = 60_000, now = Date.now()): Promise<boolean> => checkData(minGapMs, now).then((r) => r === 'updated');

/**
 * 啟動、回到前景、網路恢復時檢查；失敗（剛解鎖、網路還沒連上）隔幾秒再試；開著不動也每 5 分鐘看一次。
 */
export function watchDataUpdates(): void {
  const RETRY = [2_000, 5_000, 15_000, 30_000];
  let timer = 0;
  const go = (gap: number, n = 0) => {
    clearTimeout(timer);
    void checkData(gap).then((r) => {
      if (document.visibilityState !== 'visible') return;
      timer = window.setTimeout(() => (r === 'failed' ? go(0, n + 1) : go(60_000)), r === 'failed' ? RETRY[Math.min(n, RETRY.length - 1)] : 300_000);
    });
  };
  go(0);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') go(60_000); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) go(60_000); });
  window.addEventListener('online', () => go(0));
}
/** 這一版資料是否已經向伺服器讀過（false＝沒讀過，或資料更新後還沒重讀）。 */
export const isFresh = (path: string) => cache.has(path);
export const loadHealth = () => getJson<Health>('health.json');
/** S2：最近兩個交易日的選股欄位（切到「今日新觸發」時才下載） */
export const loadScreenDays = () => getJson<import('../lib/screener').ScreenDays>('screen_days.json');
/** S3：內建策略的每日新觸發與價格（訊號追蹤） */
export const loadSignals = () => getJson<import('../lib/tracking').SignalsFile>('signals.json');
/** S3：近期觸發股票的還原價（只有訊號追蹤頁載入） */
export const loadSignalPrices = () => getJson<import('../lib/tracking').SignalPrices>('signals_px.json');
/** 選配 AI 摘要：meta.ai_summary 為 true 才讀取，避免 404。 */
export const loadAiSummary = () => loadMeta().then((m) => (m.ai_summary ? getJson<AiSummary>('ai_summary.json') : null));

/**
 * 全市場清單。rows＝上市櫃（排行、選股、橫斷面比較都用它）；
 * all＝上市櫃＋興櫃（搜尋、加入自選、截圖匯入用）；byCode 含興櫃（自選與持股找得到）。
 * 興櫃（esb.json；2026-11-14）另外輸出，meta.esb 有檔數才讀（避免 404）；沒有就只有上市櫃。
 */
export type SummaryIndex = Awaited<ReturnType<typeof readSummary>>;
async function readSummary(name: 'summary' | 'summary_core', esbName: 'esb' | 'esb_core') {
  const esbJson = loadMeta().then((m) => (m.esb?.stocks ? getJson<Summary>(`${esbName}.json`) : null)).catch(() => null);
  const [s, e] = await Promise.all([getJson<Summary>(`${name}.json`), esbJson]);
  const rows = rowsToObjects<StockRow>(s);
  const listed = new Set(rows.map((r) => r.code));
  const esb = e ? rowsToObjects<StockRow>(e).filter((r) => !listed.has(r.code)) : [];
  const all = esb.length ? [...rows, ...esb] : rows;
  return { date: s.date, rows, all, esbDate: e?.date ?? null, byCode: new Map(all.map((r) => [r.code, r])) };
}
export function loadSummary(): Promise<SummaryIndex> {
  if (!summaryIndex) {
    summaryIndex = readSummary('summary', 'esb');
    summaryIndex.catch(() => (summaryIndex = null));
  }
  return summaryIndex;
}
/**
 * 簡報與今日流程用的精簡清單（M10；pipeline/derive/light.CORE_COLUMNS）：約 110 KB，完整的約 290 KB。
 * 已經讀過完整的就直接用；舊版部署沒有精簡檔時退回完整的。用到其他欄位的頁面一律用 loadSummary。
 */
export function loadSummaryCore(): Promise<SummaryIndex> {
  if (summaryIndex) return summaryIndex;
  if (!coreIndex) {
    coreIndex = readSummary('summary_core', 'esb_core').catch(() => loadSummary());
    coreIndex.catch(() => (coreIndex = null));
  }
  return coreIndex;
}
/** 只有分級與今日觸發的策略清單（簡報、探索）；舊版部署沒有時退回完整的 */
export const loadStrategiesLite = () => getJson<import('../lib/strategies').StrategiesFile>('strategies_lite.json').catch(() => getJson<import('../lib/strategies').StrategiesFile>('strategies.json')).catch(() => null);

const stockPath = (code: string) => `stocks/${encodeURIComponent(code)}.json`;
export const loadStock = (code: string) => getJson<StockHistory>(stockPath(code));
/** 已載入的個股檔（沒有則為 undefined，不發出請求）。 */
export const peekStock = (code: string) => resolved.get(stockPath(code)) as StockHistory | undefined;
export const isStockFresh = (code: string) => isFresh(stockPath(code));
/** 長歷史股價（沒有輸出長歷史檔的部署、或這一檔沒有 → null，不影響其他畫面）。 */
export const loadLongHistory = (code: string) =>
  loadMeta().then((m) => (m.long_history?.files ? getJson<import('./types').LongHistory>(`stocks/${encodeURIComponent(code)}.hist.json`).catch(() => null) : null));
export const loadJson = <T>(path: string) => getJson<T>(path);
export const loadMarket = () => getJson<import('./types').MarketData>('market.json');
/** 主動式 ETF 詳細頁（2026-10-08）：持股歷史；投信尚未涵蓋（沒有這個檔案）→ null。 */
export const loadEtfDetail = (code: string) =>
  getJson<import('../lib/etfDetail').EtfDetail>(`etf/${encodeURIComponent(code)}.json`).catch((e: unknown) => {
    if (isNotFound(e)) return null;
    throw e;
  });
/** 系統清單（熱門動能）；舊版部署沒有這個檔案時回傳 null，不影響其他畫面。 */
export const loadLists = () => getJson<import('./types').Lists>('lists.json').catch(() => null);
/** U-01：近 20 個交易日沒有成交、沒有個股檔的證券（下市、長期停牌）；舊版部署沒有這個檔案時為空。 */
export const loadInactive = () =>
  getJson<import('./types').InactiveList>('inactive.json')
    .then((x) => new Map(x.rows.map((r) => [r.code, r])))
    .catch(() => new Map<string, import('./types').InactiveRow>());
export const loadIndex = () => getJson<import('./types').IndexData>('index.json');
/** 首頁 1D 盤中走勢；舊版部署或當天尚未取得時為 null。 */
export const loadIntraday = () => getJson<import('./types').IntradayData>('intraday.json').catch(() => null);
/** 個股 5 分 K：涵蓋清單與每檔一個小檔（M1.1：每一檔有個股頁的股票都有檔案）；取不到時回傳 null（頁面顯示原因）。 */
export const loadStockIntradayIndex = () => getJson<import('./types').StockIntradayIndex>('intraday/index.json').catch(() => null);
export const loadStockIntraday = (code: string) => getJson<import('./types').StockIntraday>(`intraday/${encodeURIComponent(code)}.json`).catch(() => null);

/** 融資增減（2026-10-20）：日期索引與每日排行（換日期時才下載）；舊版部署沒有這些檔案時為 null。 */
export const loadMarginIndex = () => getJson<import('./types').MarginIndex>('margin/index.json').catch(() => null);
export const loadMarginDay = (date: string) => getJson<import('./types').MarginDay>(`margin/${encodeURIComponent(date)}.json`);

/** 報酬拆解（2026-10-27）：月因子與個股檔（只有報酬拆解頁載入）；舊版部署或該股沒有檔案時為 null。 */
export const loadAttrFactors = () => getJson<import('./types').AttrFactors>('attribution/factors.json').catch(() => null);
/** 順風檢查（風格 ETF 與類股的狀態）；舊版資料沒有這個檔 → null */
export const loadAttrTailwind = () => getJson<import('./types').Tailwind>('attribution/tailwind.json').catch(() => null);
export const loadAttrTags = () => getJson<import('./types').AttrTags>('attribution/tags.json').catch(() => null);
/** 研究流程第一階段（2026-12）：全市場的 QMV 原始數字；舊版部署沒有這個檔 → null */
export const loadResearchMetrics = () => getJson<import('../lib/research/types').ResearchMetrics>('research/metrics.json').catch(() => null);
/** 研究流程第一階段：診斷卡用的年度科目與同業；這一檔沒有檔案 → null */
/** 第 6 則：成長對不對得起價格（全市場一份）；還沒有這個檔 → null */
/** 公司研究的警訊（全市場一份） */
/** 公司研究的每月名單（候選；挑選在 lib/desk/list） */
export const loadShortlist = () => getJson<import('../lib/desk/list').ShortFile>('company/shortlist.json').catch(() => null);
/** 每檔最新的月營收與季報（今天 3 件事用） */
export const loadLatest = () => getJson<import('../lib/today3').LatestFile>('company/latest.json').catch(() => null);
export const loadCompanyFlags = () => getJson<import('../lib/company/flags').FlagsFile>('company/flags.json').catch(() => null);
export const loadGarp = () => getJson<import('../lib/research/garp').GarpFile>('research/garp.json').catch(() => null);
export const loadResearchStock = (code: string) => getJson<import('../lib/research/types').ResearchStock>(`research/${encodeURIComponent(code)}.json`).catch((e: unknown) => {
  if (isNotFound(e)) return null;
  throw e;
});
/** Vincent 選股（2026-12）：全市場指標；舊版部署沒有這個檔 → null */
export const loadVincentScreen = () => getJson<import('../lib/vincent/types').VScreenFile>('vincent/screen.json').catch((e: unknown) => {
  if (isNotFound(e)) return null;
  throw e;
});
/** Vincent 選股：一檔的年度淨利／股利與申報轉讓紀錄；沒有檔案 → null */
export const loadVincentStock = (code: string) => getJson<import('../lib/vincent/types').VStock>(`vincent/${encodeURIComponent(code)}.json`).catch((e: unknown) => {
  if (isNotFound(e)) return null;
  throw e;
});
export const loadAttrStock = (code: string) => getJson<import('./types').AttrStock>(`attribution/${encodeURIComponent(code)}.json`).catch((e: unknown) => {
  if (isNotFound(e)) return null;
  throw e;
});

/** M1.2 族群三層：清單與統計（含每檔的細產業、題材與報酬，自訂族群在前端計算）。 */
/** 2026-10-10：主動式 ETF 資金流向（1 日～1 季；只有主動式 ETF 頁載入） */
export const loadEtfFlows = () => getJson<import('../lib/etfFlows').EtfFlows>('etf_flows.json');
export const loadSectors = () => getJson<import('./types').SectorsIndex>('sectors.json');
/** 2026-10-10：族群大戶週流向（族群輪動 › 大戶流向） */
export const loadSectorFlows = () => getJson<import('../lib/sectorFlows').SectorFlows>('sector_flows.json');
export const loadSector = (id: string) => getJson<import('./types').SectorDetail>(`sectors/${encodeURIComponent(id)}.json`);
/** M1.5 策略期間檢視（逐筆訊號、期間判定與組合、篩出與新觸發）。 */
export const loadStrategyPack = (id: string) => getJson<import('./types').StrategyPack>(`strategy/${encodeURIComponent(id)}.json`);
