/**
 * 使用者資料（只存在本機 IndexedDB）：自選、設定、選股條件、交易日誌。
 * - 結構有版本號（DB_VERSION）；升級時依序執行 MIGRATIONS。
 * - 匯出為單一 JSON（含 schemaVersion）；匯入舊版本時先套用資料層遷移（EXPORT_MIGRATIONS）。
 */
import { normCode } from '../lib/code';
import { prepareTrade } from '../lib/ritual';
import { DEFAULT_PORTFOLIO, riskLimitOf, type PortfolioSettings } from '../lib/settings';
import { DEFAULT_WATCH_PREFS, cleanGroupName, groupsOf, inGroup, normWatchPrefs, normWatchSort, withGroups, type WatchPrefs, type WatchSort } from '../lib/watchGroups';
import { migrateV5 } from './migrations';
import type { Strategy, TrackedSignal } from '../lib/tracking';
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';

export const DB_NAME = 'twse-money-flow';
export const DB_VERSION = 7;

/** 自選的來源：自己加入、歡迎卡的範例（可一鍵清除）、從系統清單「熱門動能」複製或挑選。 */
export type WatchOrigin = 'user' | 'sample' | 'hot';

export interface WatchItem {
  code: string;
  /** 第一個群組（舊資料與舊備份只有這一欄） */
  group: string;
  /** 全部的群組（2026-11-19：一檔可以在多個群組）；沒有這一欄＝只在 group */
  groups?: string[];
  addedAt: string;
  order: number;
  /** 在各群組裡的排序值（後來才加進去的群組）；沒有的用 order */
  orders?: Record<string, number>;
  note?: string;
  /** v3 起；舊資料在升級時補為 'user' */
  origin?: WatchOrigin;
}

export interface SavedScreen {
  id: string;
  name: string;
  conditions: { field: string; op: string; value: number | [number, number] }[];
  createdAt: string;
}

export interface ChecklistAnswers {
  market: string;
  trend: string;
  revenue: string;
  valuation: string;
  /** 2026-10-06 起為選填（可為空字串） */
  reason: string;
}

/**
 * 2026-10-06：新增持倉當下檢查表 1–5 的判定快照（供日後復盤）。選填欄位，舊紀錄沒有，不需要遷移。
 * source：auto＝系統自動判定；manual＝手動調整或資料不足時手動選擇（auto 為當時的自動判定，資料不足為 null）。
 */
export interface ChecklistSnapshotItem {
  source: 'auto' | 'manual';
  /** 採用的答案（同 checklist 的文字）；資料不足且沒有手動選擇時為 null */
  result: string | null;
  /** 自動判定的答案；資料不足為 null */
  auto: string | null;
  /** 依據（例「季線 566 (+8.2%)・年線 531 (+15.3%)」）與主數值（例「612」） */
  basis: string;
  main: string;
  /** 依據數字（例 { close, ma60, ma240, gap60, gap240 }） */
  numbers: Record<string, number | string | null>;
  /** 資料日（YYYY-MM-DD；營收為 YYYY-MM） */
  date: string | null;
  stale: boolean;
}
export interface ChecklistSnapshot {
  /** 存檔時間（ISO） */
  at: string;
  /** 當時的最新交易日（summary 的資料日） */
  dataDate: string | null;
  /** biz（2026-11，選填）：生意類型——只記錄當時的判定，不算進「檢查表完成」（lib/checklistAuto.bizItem） */
  items: Partial<Record<'market' | 'trend' | 'revenue' | 'valuation' | 'reasonType' | 'biz', ChecklistSnapshotItem>>;
  /** 2026-11：存檔當下這檔股票有沒有寫研究筆記（舊紀錄沒有） */
  thesis?: boolean;
}

/** 出場原因（v5）：停損、時間停損、規則出場（含達目標價）屬於「依計畫出場」；其他＝主觀判斷或未列在計畫中的原因。 */
export type ExitReason = 'stop' | 'time_stop' | 'rule' | 'other';

export interface Trade {
  id: string;
  code: string;
  name: string;
  status: 'open' | 'closed';
  openedAt: string;
  entry: number;
  shares: number;
  /** 停損價；2026-10-06 起選填，未設時存 0（hasStop＝false，持股列表標「未設停損」） */
  stop: number;
  /** 目標價；2026-10-06 起選填，未設時存 0 */
  target: number;
  reasonType: string;
  checklist: ChecklistAnswers;
  /** 2026-10-06：檢查表 1–5 的判定快照（舊紀錄沒有） */
  checklistSnapshot?: ChecklistSnapshot;
  closedAt?: string;
  exit?: number;
  review?: string;
  errorTags?: string[];
  fees?: number;
  dividends?: { date: string; cash: number; shares: number }[];
  /** D-01：平倉時計算的還原因子（進場日之後到平倉日的分割、減資、除權息）；平倉價是當時的價格基準。1 或省略＝沒有公司行動 */
  adjFactor?: number;
  /** D-01：平倉時的公司行動說明（例：已依 2025/6/18 分割調整） */
  adjNote?: string;
  // ---- v5（流程頁：合規交易、經驗值）。舊資料由 MIGRATIONS[5]／EXPORT_MIGRATIONS[5] 補上，saveTrade 會為新資料自動填入 ----
  /** 建立這筆持倉紀錄的時間（ISO）。舊交易補為進場日 00:00（台北），且不晚於遷移時間 */
  createdAt?: string;
  /** 進場前檢查表 7 題完成（舊交易依已存的答案推得：lib/checklist.checklistComplete） */
  checklistDone?: boolean;
  /** 計畫風險金額＝(進場價 − 停損價) × 股數；沒有有效停損（停損 ≤ 0 或 ≥ 進場價）時不存 */
  plannedRisk?: number;
  /** 進場當時的每筆風險上限＝本金 × 每筆風險 %（之後改設定不回溯）；舊交易補為遷移當下的設定 */
  riskLimit?: number;
  /** 出場原因；舊交易沒有（未知），不算依計畫出場 */
  exitReason?: ExitReason;
  /** 第一次寫下檢討的時間（ISO）；舊交易補為該筆的 review_done 紀錄時間，沒有紀錄時為平倉日 12:00（台北） */
  reviewedAt?: string;
  /** 記錄平倉的時間（ISO）；舊交易補為平倉日 12:00（台北），且不晚於遷移時間 */
  closedRecordedAt?: string;
  /** v7（研究筆記）：平倉檢討時回答「原本的論點對了嗎」；只有這檔有研究筆記時才會問，選填 */
  thesisVerdict?: ThesisVerdict;
}

// ------------------------------------------------------------------ 研究筆記（v7，2026-11）
export type ThesisVerdict = 'right' | 'wrong' | 'unknown';
/** 驗證事件：calendar＝從個股的近期事件挑的（月營收公布、法說會、除權息…）；custom＝自己輸入 */
export interface ThesisEvent { date: string; label: string; source: 'calendar' | 'custom' }
/** 推翻條件：選股條件的格式（欄位、比較、數值）；「條件成立」＝已觸發 */
export interface ThesisBreaker { field: string; op: '>' | '>=' | '<' | '<=' | '==' | 'between'; value: number | [number, number] }
/** 一條證據與三個標籤（config/quality.yml evidence 的 id；空字串＝還沒選） */
export interface ThesisEvidence { text: string; source: string; directness: string; timing: string }
/**
 * 研究筆記：一檔股票一份（主鍵 code），不綁在某一筆交易上——研究了但沒有進場也留得下來。
 * 所有欄位選填；acks＝已經回頭看過的提醒（lib/thesis.ackKey），看過後簡報不再提醒同一件事。
 */
export interface Thesis {
  code: string;
  name: string;
  /** 一句話判斷 */
  view: string;
  /** 市場可能看錯什麼 */
  gap: string;
  events: ThesisEvent[];
  breakers: ThesisBreaker[];
  evidence: ThesisEvidence[];
  /** 競爭優勢自問的回答：{ 組別 id: 每題的回答 }（config/quality.yml moat；只記錄、不計分） */
  moat: Record<string, string[]>;
  acks?: string[];
  createdAt: string;
  updatedAt: string;
  /** 最近一次按「已回頭看過」的時間（ISO） */
  reviewedAt?: string;
  /** Vincent 選股的手填資料（lib/vincent/case.ts）：追蹤、市場假設、關鍵變數、情境與自問清單 */
  vincent?: import('../lib/vincent/case').VincentCase;
}

/**
 * 流程行為紀錄（遊戲化）：只記錄流程行為，不記錄下單次數或損益。day＝該晚流程對應的資料日期。
 * - v5 新增 weekly_review（週報頁按下完成）、legacy_xp（遷移時的「既有經驗值」，id 固定 'legacy-xp'，meta: { xp, level }）。
 * - ritual_done、checklist_done、review_done 是舊版紀錄：保留，不再計經驗值；ritual_done 只用來保留遷移前的連續天數。
 */
export type ActivityType = 'brief_read' | 'checklist_done' | 'review_done' | 'ritual_done' | 'backup' | 'backtest_own' | 'weekly_review' | 'legacy_xp'
  // v7 研究筆記：寫完第一版（meta.code；每檔一次）、提醒出現後回頭看筆記（meta.code；每檔每天一次）
  | 'thesis_done' | 'thesis_review'
  // M6 每日步驟與新手導覽（2026-10）：看大盤、看持倉、看自選異動（meta.codes＝當時的異動代號，逗號分隔）、開個股（meta.code）、
  // 看選股、讀名詞（meta.id；每個名詞只記一次）、新手任務（meta.task；每項只記一次）
  // M8 今天 3 件事（2026-12-27）：meta.id＝哪一件（只記一次）、meta.batch＝哪一批（資料日）；舊版不認得這個類型，讀到時會略過
  | 'today_item'
  | 'market_viewed' | 'holdings_viewed' | 'movers_viewed' | 'stock_viewed' | 'screener_viewed' | 'term_read' | 'onboard';
export interface Activity {
  id: string;
  type: ActivityType;
  day: string;
  at: string;
  meta?: Record<string, string | number | boolean>;
}

export interface Setting {
  key: string;
  value: unknown;
}

/**
 * v6（M4 族群）：使用者的族群資料。
 * - kind='custom'：自訂族群（id 以 u- 開頭），members＝全部成員。
 * - kind='edit'：對內建族群的編輯（id＝edit:{族群 id}），members＝加入的成員、removed＝移除的成員。
 * streams＝分段（上游／中游／下游或自訂名稱）→ 代號；notes＝分段備註（'' 為整個族群的備註）。
 */
export interface UserGroup {
  id: string;
  kind: 'custom' | 'edit';
  base?: string;
  name: string;
  members: string[];
  removed?: string[];
  streams?: Record<string, string[]>;
  notes?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

interface Schema extends DBSchema {
  watchlist: { key: string; value: WatchItem; indexes: { group: string; origin: string } };
  settings: { key: string; value: Setting };
  screens: { key: string; value: SavedScreen };
  trades: { key: string; value: Trade; indexes: { status: string; code: string } };
  activity: { key: string; value: Activity; indexes: { type: string; day: string } };
  strategies: { key: string; value: Strategy };
  tracked: { key: string; value: TrackedSignal; indexes: { strategyId: string } };
  groups: { key: string; value: UserGroup };
  theses: { key: string; value: Thesis };
}

export type StoreName = 'watchlist' | 'settings' | 'screens' | 'trades' | 'activity' | 'strategies' | 'tracked' | 'groups' | 'theses';
export const STORES: StoreName[] = ['watchlist', 'settings', 'screens', 'trades', 'activity', 'strategies', 'tracked', 'groups', 'theses'];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type UpgradeTx = IDBPTransaction<Schema, any, 'versionchange'>;
type Migration = (db: IDBPDatabase<Schema>, tx: UpgradeTx) => void | Promise<void>;

/** 結構遷移：key 為升級後的版本號。新增版本時只能往後加，不改舊的。 */
export const MIGRATIONS: Record<number, Migration> = {
  1: (db) => {
    const w = db.createObjectStore('watchlist', { keyPath: 'code' });
    w.createIndex('group', 'group');
    db.createObjectStore('settings', { keyPath: 'key' });
    db.createObjectStore('screens', { keyPath: 'id' });
    const t = db.createObjectStore('trades', { keyPath: 'id' });
    t.createIndex('status', 'status');
    t.createIndex('code', 'code');
  },
  2: (db) => {
    const a = db.createObjectStore('activity', { keyPath: 'id' });
    a.createIndex('type', 'type');
    a.createIndex('day', 'day');
  },
  // v3：自選加上來源（origin）與索引；既有自選一律視為使用者自己加入的，資料原樣保留
  3: async (_db, tx) => {
    const store = tx.objectStore('watchlist');
    store.createIndex('origin' as never, 'origin');
    let cursor = await store.openCursor();
    while (cursor) {
      if (!cursor.value.origin) await cursor.update({ ...cursor.value, origin: 'user' });
      cursor = await cursor.continue();
    }
  },
  // v4：訊號追蹤（S3）：追蹤策略與已記錄的觸發
  4: (db) => {
    db.createObjectStore('strategies', { keyPath: 'id' });
    const t = db.createObjectStore('tracked', { keyPath: 'key' });
    t.createIndex('strategyId', 'strategyId');
  },
  // v5：流程頁（合規交易、經驗值）。交易補上 v5 欄位、既有經驗值與等級原樣寫成一筆 legacy_xp；不刪除、不改動任何既有值
  5: async (_db, tx) => {
    const trades = await tx.objectStore('trades').getAll();
    const activity = await tx.objectStore('activity').getAll();
    const portfolio = (await tx.objectStore('settings').get('portfolio'))?.value as PortfolioSettings | undefined;
    const out = migrateV5({ trades, activity, portfolio }, new Date().toISOString());
    for (const t of out.trades) await tx.objectStore('trades').put(t);
    for (const a of out.addedActivity) await tx.objectStore('activity').put(a);
  },
  // v6：自訂族群與內建族群的編輯（M4）
  6: (db) => {
    db.createObjectStore('groups', { keyPath: 'id' });
  },
  // v7：研究筆記（一檔一份；2026-11）。只新增 store，既有資料不動
  7: (db) => {
    db.createObjectStore('theses', { keyPath: 'code' });
  },
};

let dbPromise: Promise<IDBPDatabase<Schema>> | null = null;

export function getDb(name = DB_NAME): Promise<IDBPDatabase<Schema>> {
  if (!dbPromise) {
    dbPromise = openDB<Schema>(name, DB_VERSION, {
      async upgrade(db, oldVersion, newVersion, tx) {
        for (let v = oldVersion + 1; v <= (newVersion ?? DB_VERSION); v++) await MIGRATIONS[v]?.(db, tx);
      },
    });
  }
  return dbPromise;
}

/** 測試用：關閉並重設連線。 */
export async function resetDbConnection(): Promise<void> {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
}

// ------------------------------------------------------------------ 自選
export async function listWatch(): Promise<WatchItem[]> {
  const items = await (await getDb()).getAll('watchlist');
  return items.sort((a, b) => a.order - b.order);
}

export async function addWatch(rawCode: string, group = '預設', origin: WatchOrigin = 'user'): Promise<boolean> {
  const code = normCode(rawCode);
  const db = await getDb();
  if (await db.get('watchlist', code)) return false;
  const count = await db.count('watchlist');
  await db.put('watchlist', { code, group, addedAt: new Date().toISOString(), order: count, origin });
  notify();
  return true;
}

/** 一次加入多檔（同一個交易）；已在自選的略過。回傳實際加入的檔數。 */
export async function addWatchMany(codes: string[], group: string, origin: WatchOrigin = 'user'): Promise<number> {
  const db = await getDb();
  const tx = db.transaction('watchlist', 'readwrite');
  let order = await tx.store.count();
  let added = 0;
  const now = new Date().toISOString();
  for (const code of [...new Set(codes.map(normCode))]) {
    if (await tx.store.get(code)) continue;
    await tx.store.put({ code, group, addedAt: now, order: order++, origin });
    added++;
  }
  await tx.done;
  if (added) notify();
  return added;
}

/** 清除歡迎卡加入的範例自選（使用者自己加入或移到其他群組的不受影響）。 */
export async function clearSampleWatch(): Promise<number> {
  const db = await getDb();
  const items = await db.getAllFromIndex('watchlist', 'origin', 'sample');
  const tx = db.transaction('watchlist', 'readwrite');
  for (const w of items) await tx.store.delete(w.code);
  await tx.done;
  if (items.length) notify();
  return items.length;
}

export async function removeWatch(code: string): Promise<void> {
  await (await getDb()).delete('watchlist', normCode(code));
  notify();
}

export async function updateWatch(item: WatchItem): Promise<void> {
  await (await getDb()).put('watchlist', item);
  notify();
}

export async function isWatched(code: string): Promise<boolean> {
  return !!(await (await getDb()).get('watchlist', normCode(code)));
}

// ------------------------------------------------------------------ 設定
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await (await getDb()).get('settings', key);
  return row ? (row.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await (await getDb()).put('settings', { key, value });
  notify();
}

// ------------------------------------------------------------------ 最近搜尋（存在設定；最多 8 筆，最新在前）
export const RECENT_MAX = 8;
export async function listRecentSearches(): Promise<string[]> {
  return getSetting<string[]>('recentSearches', []);
}
export async function pushRecentSearch(code: string): Promise<void> {
  const cur = await listRecentSearches();
  await setSetting('recentSearches', [code, ...cur.filter((c) => c !== code)].slice(0, RECENT_MAX));
}
export async function clearRecentSearches(): Promise<void> {
  await setSetting('recentSearches', []);
}

// ------------------------------------------------------------------ 選股條件
export async function listScreens(): Promise<SavedScreen[]> {
  return (await getDb()).getAll('screens');
}
export async function saveScreen(s: SavedScreen): Promise<void> {
  await (await getDb()).put('screens', s);
  notify();
}
export async function deleteScreen(id: string): Promise<void> {
  await (await getDb()).delete('screens', id);
  notify();
}

// ------------------------------------------------------------------ 交易日誌
export async function listTrades(): Promise<Trade[]> {
  const all = await (await getDb()).getAll('trades');
  return all.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}
/** 儲存交易；v5 欄位（建立時間、檢查表完成、計畫風險、風險上限快照、檢討時間、平倉紀錄時間）缺少時自動補上（lib/ritual.prepareTrade）。 */
export async function saveTrade(t: Trade): Promise<void> {
  const db = await getDb();
  const prev = await db.get('trades', t.id);
  const portfolio = ((await db.get('settings', 'portfolio'))?.value as PortfolioSettings | undefined) ?? DEFAULT_PORTFOLIO;
  await db.put('trades', prepareTrade(prev, { ...t, code: normCode(t.code) }, riskLimitOf(portfolio), new Date().toISOString()));
  notify();
}
export async function deleteTrade(id: string): Promise<void> {
  await (await getDb()).delete('trades', id);
  notify();
}

// ------------------------------------------------------------------ 紀律行為紀錄（遊戲化）
export async function listActivity(): Promise<Activity[]> {
  return (await getDb()).getAll('activity');
}
export async function logActivity(type: ActivityType, day: string, meta?: Activity['meta']): Promise<Activity> {
  const a: Activity = { id: uid(), type, day, at: new Date().toISOString(), ...(meta ? { meta } : {}) };
  await (await getDb()).put('activity', a);
  notify();
  return a;
}
/** 同類型、同一個鍵只記一次（day＝null 表示不分日期；例：同一天同一檔個股、同一個名詞、同一項新手任務）。 */
export async function logActivityKey(type: ActivityType, day: string, key: string, meta: Activity['meta'], perDay = true): Promise<boolean> {
  const db = await getDb();
  const pool = perDay ? await db.getAllFromIndex('activity', 'day', day) : await db.getAll('activity');
  const k = (a: Activity) => String(a.meta?.code ?? a.meta?.id ?? a.meta?.task ?? a.meta?.codes ?? '');
  if (pool.some((a) => a.type === type && k(a) === key)) return false;
  await logActivity(type, day, meta);
  return true;
}
/** 同一天同類型只記一次（例如「看完今晚簡報」）。 */
export async function logActivityOnce(type: ActivityType, day: string, meta?: Activity['meta']): Promise<boolean> {
  const db = await getDb();
  const existing = await db.getAllFromIndex('activity', 'day', day);
  if (existing.some((a) => a.type === type)) return false;
  await logActivity(type, day, meta);
  return true;
}

// ------------------------------------------------------------------ 訊號追蹤（S3）
export async function listStrategies(): Promise<Strategy[]> {
  return (await getDb()).getAll('strategies');
}
export async function saveStrategy(st: Strategy): Promise<void> {
  await (await getDb()).put('strategies', st);
  notify();
}
/** 刪除追蹤策略與它的全部紀錄。 */
export async function deleteStrategy(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['strategies', 'tracked'], 'readwrite');
  await tx.objectStore('strategies').delete(id);
  const keys = await tx.objectStore('tracked').index('strategyId').getAllKeys(id);
  for (const k of keys) await tx.objectStore('tracked').delete(k);
  await tx.done;
  notify();
}
export async function listTracked(): Promise<TrackedSignal[]> {
  return (await getDb()).getAll('tracked');
}
/** 下一個排序值：比現有的都大 */
const nextOrder = (items: WatchItem[]): number => items.reduce((m, w) => Math.max(m, w.order, ...Object.values(w.orders ?? {})), -1) + 1;
const asUser = (w: WatchItem): WatchItem => (w.origin === 'sample' ? { ...w, origin: 'user' } : w);

/**
 * 把股票放進指定的群組（2026-11-19；DECISIONS #473：一檔可以在多個群組）：不在自選的加入（added）；
 * 已在別的群組的**也**加進這個群組、原本的群組不動（joined；範例自選算使用者自己的）；已在這個群組的不動（same）。
 * 群組不用另外建立——有股票在裡面就存在。
 */
export async function putWatchInGroup(codes: string[], group: string): Promise<{ added: number; joined: number; same: number }> {
  const db = await getDb();
  const tx = db.transaction('watchlist', 'readwrite');
  let order = nextOrder(await tx.store.getAll());
  const res = { added: 0, joined: 0, same: 0 };
  const now = new Date().toISOString();
  for (const code of [...new Set(codes.map(normCode))]) {
    const cur = await tx.store.get(code);
    if (!cur) {
      await tx.store.put({ code, group, groups: [group], addedAt: now, order: order++, origin: 'user' });
      res.added++;
    } else if (!inGroup(cur, group)) {
      await tx.store.put(asUser({ ...cur, groups: [...groupsOf(cur), group], orders: { ...cur.orders, [group]: order++ } }));
      res.joined++;
    } else {
      res.same++;
    }
  }
  await tx.done;
  if (res.added || res.joined) notify();
  return res;
}

/**
 * 從一個群組移除（可一次多檔）：還在別的群組的只離開這個群組；只在這個群組的從自選移除。
 * 回傳移除前的項目，交給 restoreWatchItems 可以復原。
 */
export async function removeWatchFromGroup(codes: string[], group: string): Promise<WatchItem[]> {
  const db = await getDb();
  const tx = db.transaction('watchlist', 'readwrite');
  const before: WatchItem[] = [];
  for (const code of [...new Set(codes.map(normCode))]) {
    const cur = await tx.store.get(code);
    if (!cur || !inGroup(cur, group)) continue;
    before.push(cur);
    const next = withGroups(cur, groupsOf(cur).filter((g) => g !== group));
    if (next) await tx.store.put(next);
    else await tx.store.delete(code);
  }
  await tx.done;
  if (before.length) notify();
  return before;
}

/** 復原剛移除的自選：照移除前的樣子放回去（群組、順序、加入日期都照舊）。 */
export async function restoreWatchItems(items: WatchItem[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('watchlist', 'readwrite');
  for (const w of items) await tx.store.put(w);
  await tx.done;
  notify();
}

/** 設定一檔股票在哪些群組（勾選群組用）；新加入的群組排在那個群組的最後。清單不能是空的（要移除請用 removeWatch）。 */
export async function setWatchGroups(rawCode: string, groups: string[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('watchlist', 'readwrite');
  const cur = await tx.store.get(normCode(rawCode));
  const next = cur ? withGroups(cur, groups.map(cleanGroupName)) : null;
  if (cur && next) {
    let order = nextOrder(await tx.store.getAll());
    for (const g of next.groups ?? []) if (!inGroup(cur, g)) next.orders = { ...next.orders, [g]: order++ };
    await tx.store.put(asUser(next));
  }
  await tx.done;
  if (next) notify();
}

// ------------------------------------------------------------------ 自選群組的管理（2026-11-15；DECISIONS #466）
const WATCH_PREFS_KEY = 'watchPrefs';

export async function getWatchPrefs(): Promise<WatchPrefs> {
  return normWatchPrefs(await getSetting<Partial<WatchPrefs>>(WATCH_PREFS_KEY, DEFAULT_WATCH_PREFS));
}

/** 改群組設定：讀和寫在同一筆交易，連續操作（建群組、換順序、開關系統清單）不會互相蓋掉。fn 回傳 null＝不用改 */
async function editWatchPrefs(fn: (p: WatchPrefs) => WatchPrefs | null): Promise<void> {
  const tx = (await getDb()).transaction('settings', 'readwrite');
  const next = fn(normWatchPrefs((await tx.store.get(WATCH_PREFS_KEY))?.value as Partial<WatchPrefs> | undefined));
  if (next) await tx.store.put({ key: WATCH_PREFS_KEY, value: next });
  await tx.done;
  if (next) notify();
}

/** 建立一個還沒有股票的群組（已存在就不動）。回傳整理後的名稱。 */
export async function createWatchGroup(raw: string): Promise<string> {
  const name = cleanGroupName(raw);
  if (name) await editWatchPrefs((p) => (p.groups.includes(name) ? null : { ...p, groups: [...p.groups, name] }));
  return name;
}

/** 記下拖曳排好的群組順序（整份清單，依畫面由左到右）。 */
export async function setWatchGroupOrder(order: string[]): Promise<void> {
  await editWatchPrefs((p) => ({ ...p, order: order.filter((g, i, a) => a.indexOf(g) === i) }));
}

const WATCH_SORT_KEY = 'watchSort';
/** 群組裡自己排的股票順序（跟著備份；舊版程式不讀，退回後原樣留著） */
export const getWatchSort = async (): Promise<WatchSort> => normWatchSort(await getSetting<unknown>(WATCH_SORT_KEY, null));
export async function setWatchSort(group: string, codes: string[]): Promise<void> {
  // 讀和寫在同一筆交易：連續搬好幾次不會互相蓋掉，搬完馬上關掉 App 也來得及
  const tx = (await getDb()).transaction('settings', 'readwrite');
  await tx.store.put({ key: WATCH_SORT_KEY, value: { ...normWatchSort((await tx.store.get(WATCH_SORT_KEY))?.value), [group]: codes } });
  await tx.done;
  notify();
}

/** 把一檔的群組 from 換成 to（已經在 to 的話只是離開 from）；排序值跟著走 */
function swapGroup(w: WatchItem, from: string, to: string): WatchItem {
  const orders = { ...w.orders };
  if (from in orders && !(to in orders) && !inGroup(w, to)) orders[to] = orders[from];
  return withGroups({ ...w, orders }, groupsOf(w).map((g) => (g === from ? to : g)))!;
}

/** 群組改名；新名稱已經有群組時＝合併（股票都移過去）。回傳移動的檔數。 */
export async function renameWatchGroup(from: string, rawTo: string): Promise<number> {
  const to = cleanGroupName(rawTo);
  if (!to || to === from) return 0;
  const db = await getDb();
  const tx = db.transaction(['watchlist', 'settings'], 'readwrite');
  const items = (await tx.objectStore('watchlist').getAll()).filter((w) => inGroup(w, from));
  for (const w of items) await tx.objectStore('watchlist').put(asUser(swapGroup(w, from, to)));
  const prefs = normWatchPrefs((await tx.objectStore('settings').get(WATCH_PREFS_KEY))?.value as Partial<WatchPrefs> | undefined);
  const swap = (list: string[]) => list.map((g) => (g === from ? to : g)).filter((g, i, a) => a.indexOf(g) === i);
  const groups = swap(prefs.groups);
  // 改名後即使沒有股票也保留（使用者剛替它取了名字）；排好的位置跟著新名稱（合併時留在較前面的那一個位置）
  await tx.objectStore('settings').put({
    key: WATCH_PREFS_KEY,
    value: { ...prefs, groups: groups.includes(to) || items.length ? groups : [...groups, to], order: swap(prefs.order) },
  });
  // 自己排的股票順序跟著新名稱；合併時接在原本那一組後面
  const { [from]: moved, ...sorts } = normWatchSort((await tx.objectStore('settings').get(WATCH_SORT_KEY))?.value);
  if (moved) await tx.objectStore('settings').put({ key: WATCH_SORT_KEY, value: { ...sorts, [to]: [...new Set([...(sorts[to] ?? []), ...moved])] } });
  await tx.done;
  notify();
  return items.length;
}

/** 刪除群組前的狀態（復原用）：這個群組的股票與群組設定 */
export interface WatchGroupUndo { name: string; items: WatchItem[]; prefs: WatchPrefs; movedTo: string | null }

/**
 * 刪除群組。moveTo＝把股票移到哪個群組（只刪群組）；null＝股票一起從自選移除。
 * 回傳刪除前的狀態，交給 restoreWatchGroup 可以完整復原。
 */
export async function deleteWatchGroup(name: string, moveTo: string | null): Promise<WatchGroupUndo> {
  const db = await getDb();
  const tx = db.transaction(['watchlist', 'settings'], 'readwrite');
  const store = tx.objectStore('watchlist');
  const items = (await store.getAll()).filter((w) => inGroup(w, name)).sort((a, b) => a.order - b.order);
  const prefs = normWatchPrefs((await tx.objectStore('settings').get(WATCH_PREFS_KEY))?.value as Partial<WatchPrefs> | undefined);
  for (const w of items) {
    // 還在別的群組的股票只離開這個群組；只在這個群組的才整檔移除
    const next = moveTo && moveTo !== name ? asUser(swapGroup(w, name, moveTo)) : withGroups(w, groupsOf(w).filter((g) => g !== name));
    if (next) await store.put(next);
    else await store.delete(w.code);
  }
  await tx.objectStore('settings').put({
    key: WATCH_PREFS_KEY,
    value: { ...prefs, groups: prefs.groups.filter((g) => g !== name), order: prefs.order.filter((g) => g !== name) },
  });
  await tx.done;
  notify();
  return { name, items, prefs, movedTo: moveTo && moveTo !== name ? moveTo : null };
}

/** 復原剛刪除的群組：股票放回原本的群組（順序、加入日期、來源都照舊），群組設定還原。 */
export async function restoreWatchGroup(u: WatchGroupUndo): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['watchlist', 'settings'], 'readwrite');
  for (const w of u.items) await tx.objectStore('watchlist').put(w);
  const cur = normWatchPrefs((await tx.objectStore('settings').get(WATCH_PREFS_KEY))?.value as Partial<WatchPrefs> | undefined);
  // 只把這個群組放回去：刪除之後使用者做的其他變更（建立別的群組、隱藏清單、重新排序）不動
  if (u.prefs.groups.includes(u.name) && !cur.groups.includes(u.name)) cur.groups.push(u.name);
  const at = u.prefs.order.indexOf(u.name);
  if (at >= 0 && !cur.order.includes(u.name)) cur.order.splice(Math.min(at, cur.order.length), 0, u.name); // 回到原本排的位置
  await tx.objectStore('settings').put({ key: WATCH_PREFS_KEY, value: cur });
  await tx.done;
  notify();
}

/** 顯示或隱藏系統清單（熱門動能）。 */
export async function setWatchListHidden(id: string, hidden: boolean): Promise<void> {
  await editWatchPrefs((p) => ({ ...p, hidden: [...p.hidden.filter((x) => x !== id), ...(hidden ? [id] : [])] }));
}

/** 寫入新觸發或出場後的價格；不通知（避免畫面重複計算），由呼叫端決定何時重新讀取。 */
export async function putTracked(rows: TrackedSignal[]): Promise<void> {
  if (!rows.length) return;
  const db = await getDb();
  const tx = db.transaction('tracked', 'readwrite');
  for (const r of rows) await tx.store.put(r);
  await tx.done;
}

// ------------------------------------------------------------------ 族群（v6）
export async function listGroups(): Promise<UserGroup[]> {
  return (await getDb()).getAll('groups');
}
export async function getGroup(id: string): Promise<UserGroup | undefined> {
  return (await getDb()).get('groups', id);
}
export async function saveGroup(g: UserGroup): Promise<void> {
  await (await getDb()).put('groups', { ...g, updatedAt: new Date().toISOString() });
  notify();
}
export async function deleteGroup(id: string): Promise<void> {
  await (await getDb()).delete('groups', id);
  notify();
}

// ------------------------------------------------------------------ 研究筆記（v7）
export async function listTheses(): Promise<Thesis[]> {
  const all = await (await getDb()).getAll('theses');
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export async function getThesis(code: string): Promise<Thesis | undefined> {
  return (await getDb()).get('theses', normCode(code));
}
/** 儲存研究筆記（代號正規化、更新時間自動帶入；第一次儲存時補上建立時間）。 */
export async function saveThesis(t: Thesis): Promise<Thesis> {
  const now = new Date().toISOString();
  const next: Thesis = { ...t, code: normCode(t.code), createdAt: t.createdAt || now, updatedAt: now };
  await (await getDb()).put('theses', next);
  notify();
  return next;
}
export async function deleteThesis(code: string): Promise<void> {
  await (await getDb()).delete('theses', normCode(code));
  notify();
}

// ------------------------------------------------------------------ 變更通知（讓畫面重新讀取）
type Listener = () => void;
const listeners = new Set<Listener>();
export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify(): void {
  listeners.forEach((fn) => fn());
}
export function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
