/**
 * 公司研究的使用者資料（2026-12-27，M3；METHODOLOGY §4.21）：熟悉／不碰的類股、每月名單、研究桌。純函式，可測。
 * 存在 IndexedDB 設定 `desk`（新的鍵；跟著備份匯出／匯入，不升資料庫版本）。舊版程式不讀它，退回後原樣留著。
 * 既有的 `research`（優勢池、診斷卡…）只在第一次打開時複製進來，不搬移、不改寫。
 */
import type { ResearchState } from '../research/state';

export const DESK_KEY = 'desk';
export const DESK_CAP = 5;

export type Status = 'active' | 'watch' | 'done';
export const STATUS_TEXT: Record<Status, string> = { active: '研究中', watch: '觀察', done: '已結束' };
export const DONE_REASONS = [['proved', '假設得到驗證'], ['broken', '碰到推翻條件'], ['unclear', '查不到答案'], ['swap', '換成別家研究'], ['other', '其他']] as const;
export type DoneReason = (typeof DONE_REASONS)[number][0];

export type RuleMetric = 'growth' | 'turnover' | 'roic' | 'gm' | 'roe';
/** 推翻條件：數字＋期限；系統可以自動判斷的才有 metric。period：從這一期開始判斷（2027 年報 → 2027） */
export interface Rule { metric: RuleMetric; op: '<' | '>='; value: number; fromY: number }

/** 可以改寫的文字：沒有改寫過（undefined）就顯示規則草稿；改寫後以使用者的為準，不會被下次更新蓋掉 */
export interface DeskTexts { market?: string; mine?: string; wrong?: string; unsure?: string; q1?: string; q2?: string; q3?: string }
export type TextKey = keyof DeskTexts;

/** 確認當時的一份（之後資料更新，這份不變）：假設的文字、推翻條件、當時的數字 */
export interface Snapshot { at: string; period: string | null; texts: Required<DeskTexts>; rules: Rule[]; facts: Record<string, string> }

export interface DeskItem {
  code: string;
  status: Status;
  addedAt: string;
  texts: DeskTexts;
  /** 按下「確認假設」時存的一份；沒有＝還沒確認 */
  confirmed?: Snapshot;
  done?: { reason: DoneReason; note: string; at: string };
  /** 看過的提醒：hit:2026Q4、check:2026Q4 → 時間 */
  acks: Record<string, string>;
}

export interface ListPick { code: string; from: 'month' | 'mine'; month?: string; at: string }
export interface DeskState {
  v: 1;
  /** 熟悉、不碰的類股 */
  know: string[]; skip: string[];
  /** 目前的名單；空的＝還沒有自己的名單，直接顯示這個月的 */
  list: ListPick[];
  /** 已經處理過（採用或略過）建議的月份 */
  month: string | null;
  /** 這個月自己移除的：改了熟悉／不碰、重挑名單時不再放回來；換月後不算 */
  gone?: string[];
  /** 目前的名單是依哪個月的候選挑的（第一次看到、照建議更新時記下；按「這個月不動」不算） */
  picked?: string;
  items: DeskItem[];
  cap: number;
  /** 從優勢池、診斷卡複製過的時間（只做一次） */
  importedAt: string | null;
}
export const EMPTY_DESK: DeskState = { v: 1, know: [], skip: [], list: [], month: null, gone: [], items: [], cap: DESK_CAP, importedAt: null };

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const strs = (v: unknown): string[] => [...new Set(arr<unknown>(v).filter((x): x is string => typeof x === 'string' && x.length > 0))];
const TEXT_KEYS: TextKey[] = ['market', 'mine', 'wrong', 'unsure', 'q1', 'q2', 'q3'];
const texts = (v: unknown): DeskTexts => Object.fromEntries(TEXT_KEYS.flatMap((k) => { const s = (v as DeskTexts | null)?.[k]; return typeof s === 'string' ? [[k, s]] : []; }));

/** 讀出來的內容補齊；不認得的欄位原樣留在該筆裡，不丟掉 */
export function normDesk(raw: unknown): DeskState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<DeskState>;
  const seen = new Set<string>(); const seen2 = new Set<string>();
  const know = strs(r.know);
  return {
    ...r, v: 1, know, skip: strs(r.skip).filter((x) => !know.includes(x)),
    list: arr<ListPick>(r.list).filter((x) => x && typeof x.code === 'string' && !seen.has(x.code) && !!seen.add(x.code)),
    month: typeof r.month === 'string' ? r.month : null, gone: strs(r.gone),
    items: arr<DeskItem>(r.items).filter((x) => x && typeof x.code === 'string' && !seen2.has(x.code) && !!seen2.add(x.code))
      .map((x) => ({ ...x, status: x.status in STATUS_TEXT ? x.status : 'watch', addedAt: typeof x.addedAt === 'string' ? x.addedAt : '', texts: texts(x.texts), acks: x.acks && typeof x.acks === 'object' ? x.acks : {} })),
    cap: typeof r.cap === 'number' && r.cap >= 1 && r.cap <= 20 ? Math.round(r.cap) : DESK_CAP,
    importedAt: typeof r.importedAt === 'string' ? r.importedAt : null,
  };
}

/** 第一次打開：能力圈、優勢池、圈出來診斷的公司複製進來。已經複製過、或沒有東西 → 原樣 */
export function importResearch(d: DeskState, r: ResearchState, now: string): DeskState {
  if (d.importedAt) return d;
  const have = new Set(d.items.map((x) => x.code));
  const items = r.picks.codes.filter((c) => !have.has(c)).map((code): DeskItem => {
    const card = r.cards[code];
    const t: DeskTexts = {};
    if (card?.breaker?.text) t.wrong = card.breaker.text;
    if (card?.expect) t.market = card.expect;
    if (card?.unsure?.[0]) t.unsure = card.unsure[0];
    return { code, status: 'active', addedAt: now, texts: t, acks: {} };
  });
  const inList = new Set(d.list.map((x) => x.code));
  const list = r.pool.filter((p) => !inList.has(p.code)).map((p): ListPick => ({ code: p.code, from: 'mine', at: p.addedAt || now }));
  const know = d.know.length ? d.know : r.circle.know.map((x) => x.name);
  return { ...d, importedAt: now, know, skip: (d.skip.length ? d.skip : r.circle.skip.map((x) => x.name)).filter((x) => !know.includes(x)), items: [...d.items, ...items], list: [...d.list, ...list] };
}

export const itemOf = (d: DeskState, code: string): DeskItem | undefined => d.items.find((x) => x.code === code);
export const countOf = (d: DeskState, s: Status): number => d.items.filter((x) => x.status === s).length;
export const patchItem = (d: DeskState, code: string, fn: (x: DeskItem) => DeskItem): DeskState => ({ ...d, items: d.items.map((x) => (x.code === code ? fn(x) : x)) });

/** 加入研究桌；已經在裡面 → 改回研究中（內容保留） */
export function addItem(d: DeskState, code: string, now: string): DeskState {
  if (itemOf(d, code)) return patchItem(d, code, (x) => ({ ...x, status: 'active' }));
  return { ...d, items: [...d.items, { code, status: 'active', addedAt: now, texts: {}, acks: {} }] };
}
/** 超過上限只提醒、不擋 */
export const overCap = (d: DeskState): boolean => countOf(d, 'active') > d.cap;

/** 類股點一下：沒選 → 熟悉 → 不碰 → 沒選 */
export function cycleSector(d: DeskState, name: string): DeskState {
  if (d.know.includes(name)) return { ...d, know: d.know.filter((x) => x !== name), skip: [...d.skip, name] };
  if (d.skip.includes(name)) return { ...d, skip: d.skip.filter((x) => x !== name) };
  return { ...d, know: [...d.know, name] };
}
