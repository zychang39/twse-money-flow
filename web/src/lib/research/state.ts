/**
 * 研究流程第一階段：使用者自己填的東西（能力圈、優勢池、權重紀錄、月／季快照、診斷卡的手填欄位、研究節奏的確認）。純函式，可測。
 * 全部存在 IndexedDB 的設定 `research`（一個鍵；跟著既有的匯出／匯入一起備份，不升資料庫版本）。讀寫在 db/research.ts。
 * 這些欄位只能由使用者填：系統只給表單與完整性檢查，不代寫。
 */
import type { StyleKey, WindState } from '../../data/types';
import type { BizType, Breaker, TypeRule, Verdict } from './roic';
import { DEFAULT_TYPE_RULE } from './roic';
import { DEFAULT_HINT_RULE, DEFAULT_WEIGHTS, type HintRule, type QmvRaw, type Weights } from './score';
import type { WindSnapshot } from './types';

export const RESEARCH_KEY = 'research';

export interface CircleItem { name: string; why: string }
/** 能力圈：不碰的類股／族群（建議 3 個，各一句缺什麼資訊）、有優勢的領域（建議 2 個，各一句優勢從哪裡來） */
export interface Circle2 { skip: CircleItem[]; know: CircleItem[] }

export interface PoolEntry {
  code: string;
  addedAt: string;
  /** 使用者指定的主風格；沒指定＝自動（ETF 權重最高者，否則特徵名次最高者） */
  main?: StyleKey | null;
  /** 兩邊都順風時是不是同一陣風：same 沒填＝沿用系統帶入的結果；note＝使用者寫的一句 */
  sameWind?: { same: boolean | null; note: string };
  /** 在能力圈裡的理由（手填） */
  reason: string;
  /** 風格或類股逆風時必填：逆著風放進來的理由 */
  headReason?: string;
}

export interface WeightLog { at: string; from: Weights; to: Weights; why: string; /** 是不是在已經算過排名之後才改 */ afterRanking: boolean }
export interface RuleLog { at: string; key: string; from: number; to: number; why: string }

export interface QSnapRow { code: string; raw: QmvRaw | null; q: number | null; m: number | null; v: number | null; total: number | null; rank: number | null; hint: number | null }
/** 季快照：名單、八個原始數字、分數、權重、提示 */
export interface QSnapshot { id: string; at: string; date: string; weights: Weights; rows: QSnapRow[] }
/** 月快照：使用者按「已看過本月」時存下當時的風向 */
export interface MSnapshot { month: string; seenAt: string; snap: WindSnapshot }

export type VerdictKey = 'level' | 'direction' | 'expansion';
export interface CardState {
  /** 手動勾選的型態（展店／擴點型、資產負債表型）與主要型態 */
  types?: BizType[];
  primary?: BizType | null;
  mine?: Partial<Record<VerdictKey, { v: Verdict; why: string }>>;
  /** 推翻條件：使用者確認或改寫後才算完成 */
  breaker?: (Partial<Pick<Breaker, 'metric' | 'op' | 'value'>> & { text: string; confirmedAt: string }) | null;
  threshold?: { kind: 'peer' | 'own5' | 'pre_merger' | 'custom'; value: number | null; why: string };
  expect?: string;
  todo?: string;
  unsure?: [string, string];
  /** 附註類資料抓不到時手動輸入（百萬元；有機成長為小數） */
  manual?: { ppe_gross?: number | null; acc_dep?: number | null; cip?: number | null; organic?: number | null };
  rdYears?: 3 | 5;
  /** 此卡使用的規則版本（規則改過幾次） */
  ruleVersion?: number;
}

export interface Rules { hint: HintRule; type: TypeRule; overlapWeak: number; mergerShare: number; ageGap: number; cipIc: number; expansionShare: number; capitalCost: number }
export const DEFAULT_RULES: Rules = { hint: DEFAULT_HINT_RULE, type: DEFAULT_TYPE_RULE, overlapWeak: 0.8, mergerShare: 0.1, ageGap: 0.1, cipIc: 0.2, expansionShare: 0.3, capitalCost: 0.09 };

export interface ResearchState {
  v: 1;
  circle: Circle2;
  pool: PoolEntry[];
  weights: Weights;
  weightLog: WeightLog[];
  /** 第一次看到排名表的時間：之後改權重要提醒「定了就不要因為不喜歡排名而改」 */
  rankedAt: string | null;
  /** 圈出來帶進診斷的 2–3 家；圈的不是前三名時要寫一句理由 */
  picks: { codes: string[]; why: string };
  qsnaps: QSnapshot[];
  msnaps: MSnapshot[];
  cards: Record<string, CardState>;
  rules: Rules;
  ruleLog: RuleLog[];
  /** 順風類股的分組（鍵＝成員排序後用｜連起來）→ 共同的驅動變數 */
  drivers: Record<string, string>;
  /** 研究節奏的確認：month:2026-12、qmv:2026Q3、card:2330:2026Q3、year:2026、event:… → 時間 */
  acks: Record<string, string>;
  /**
   * 預留：第 ⑥ 段「成長」（第 6 則 GARP）每家公司的手填欄位（代號 → 欄位）。現在沒有畫面會寫它；
   * 先留在狀態與備份裡，下一階段加欄位時不用搬資料。讀數（隱含成長、有機成長與報表成長的落差）由 diag.growthReadings 提供。
   */
  growth: Record<string, GrowthCard>;
}

/** 預留的成長卡（第 6 則）：欄位下一階段再定，先原樣保存 */
export type GrowthCard = Record<string, unknown>;

export const EMPTY_RESEARCH: ResearchState = {
  v: 1, circle: { skip: [], know: [] }, pool: [], weights: DEFAULT_WEIGHTS, weightLog: [], rankedAt: null, picks: { codes: [], why: '' },
  qsnaps: [], msnaps: [], cards: {}, rules: DEFAULT_RULES, ruleLog: [], drivers: {}, acks: {}, growth: {},
};

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const item = (x: unknown): CircleItem | null => {
  if (typeof x === 'string') return x ? { name: x, why: '' } : null;
  const o = x as Partial<CircleItem> | null;
  return o && typeof o.name === 'string' && o.name ? { name: o.name, why: str(o.why) } : null;
};

/**
 * 讀出來的設定補齊成完整的狀態（舊版、匯入的備份、缺欄位都不會壞）。
 * legacy＝2026-11 的能力圈（設定 `circle`：只有類股名稱，沒有理由）：新版還沒填時帶過來。
 */
export function normResearch(raw: unknown, legacy?: { know?: unknown; skip?: unknown } | null): ResearchState {
  const r = (raw ?? {}) as Partial<ResearchState>;
  const circle: Circle2 = {
    skip: arr<unknown>(r.circle?.skip).map(item).filter((x): x is CircleItem => !!x),
    know: arr<unknown>(r.circle?.know).map(item).filter((x): x is CircleItem => !!x),
  };
  if (!circle.skip.length && !circle.know.length && legacy) {
    circle.skip = arr<unknown>(legacy.skip).map(item).filter((x): x is CircleItem => !!x);
    circle.know = arr<unknown>(legacy.know).map(item).filter((x): x is CircleItem => !!x);
  }
  const w = arr<number>(r.weights);
  const seen = new Set<string>();
  return {
    v: 1,
    circle,
    pool: arr<PoolEntry>(r.pool).filter((p) => p && typeof p.code === 'string' && !seen.has(p.code) && !!seen.add(p.code)).map((p) => ({ ...p, reason: str(p.reason), addedAt: str(p.addedAt) })),
    weights: w.length === 3 && w.every((x) => typeof x === 'number' && x >= 0) && w[0] + w[1] + w[2] > 0 ? [w[0], w[1], w[2]] : DEFAULT_WEIGHTS,
    weightLog: arr<WeightLog>(r.weightLog),
    rankedAt: typeof r.rankedAt === 'string' ? r.rankedAt : null,
    picks: { codes: arr<string>(r.picks?.codes).filter((c) => typeof c === 'string'), why: str(r.picks?.why) },
    qsnaps: arr<QSnapshot>(r.qsnaps),
    msnaps: arr<MSnapshot>(r.msnaps),
    cards: r.cards && typeof r.cards === 'object' ? r.cards : {},
    rules: { ...DEFAULT_RULES, ...(r.rules ?? {}), hint: { ...DEFAULT_HINT_RULE, ...(r.rules?.hint ?? {}) }, type: { ...DEFAULT_TYPE_RULE, ...(r.rules?.type ?? {}) } },
    ruleLog: arr<RuleLog>(r.ruleLog),
    drivers: r.drivers && typeof r.drivers === 'object' ? r.drivers : {},
    acks: r.acks && typeof r.acks === 'object' ? r.acks : {},
    growth: r.growth && typeof r.growth === 'object' ? r.growth : {},
  };
}

// ---------------------------------------------------------------- 能力圈

export const CIRCLE_MAX_CHARS = 200;
const VAGUE = ['不熟', '沒興趣', '不懂', '看不懂', '不了解', '沒研究'];
/** 不碰的理由：少於 6 個字或只寫「不熟」「沒興趣」→ 要寫具體缺少的資訊 */
export function skipWhyIssue(why: string): string | null {
  const t = why.trim();
  if (!t) return '寫一句：缺什麼資訊';
  if (t.length < 6 || VAGUE.some((v) => t.replace(/[，。、\s]/g, '') === v)) return '要寫具體缺少的資訊（例：看不懂它的定價方式）';
  return null;
}
export const circleChars = (c: Circle2): number => [...c.skip, ...c.know].reduce((n, x) => n + x.why.trim().length, 0);

export function circleIssues(c: Circle2): string[] {
  const out: string[] = [];
  if (!c.skip.length) out.push('不碰清單是空的：還沒開始做選擇');
  for (const x of c.skip) { const i = skipWhyIssue(x.why); if (i) out.push(`不碰「${x.name}」：${i}`); }
  for (const x of c.know) if (x.why.trim().length < 6) out.push(`優勢「${x.name}」：寫一句優勢從哪裡來`);
  if (circleChars(c) > CIRCLE_MAX_CHARS) out.push(`理由合計 ${circleChars(c)} 字，上限 ${CIRCLE_MAX_CHARS} 字`);
  return out;
}
export const circleSide = (c: Circle2, sector: string | null): 'know' | 'skip' | null => (!sector ? null : c.know.some((x) => x.name === sector) ? 'know' : c.skip.some((x) => x.name === sector) ? 'skip' : null);

// ---------------------------------------------------------------- 優勢池

const WEAK_REASON = ['用過產品', '用過它的產品', '常用它的產品', '看新聞', '看了很多新聞', '朋友介紹', '聽說'];
/** 能力圈理由：少於 10 個字、或只含「用過產品」「看新聞」這類字眼 → 要寫比一般投資人多知道什麼 */
export function reasonIssue(reason: string): string | null {
  const t = reason.trim();
  if (!t) return '還沒寫在能力圈裡的理由';
  if (t.length < 10 || WEAK_REASON.some((w) => t.replace(/[，。、\s]/g, '') === w)) return '要寫你比一般投資人多知道什麼';
  if (WEAK_REASON.some((w) => t.includes(w)) && t.length < 16) return '「用過產品」「看新聞」不算理由：要寫你比一般投資人多知道什麼';
  return null;
}

/** 池內一檔算好的兩個狀態（由 tags、tailwind 帶入） */
export interface PoolView {
  entry: PoolEntry;
  sector: string | null;
  fin: boolean;
  styleKey: StyleKey | null;
  styleState: WindState | null;
  sectorState: WindState | null;
  /** 類股由單一權值股帶動 */
  led: boolean;
  /** 兩邊都順風時系統帶入的結果：風格 ETF 超配這個類股＝同一陣風；沒有持股資料 → null */
  sameAuto: boolean | null;
}

export const bothTail = (v: PoolView): boolean => v.styleState === 'tail' && v.sectorState === 'tail' && !v.led;
export const hasHead = (v: PoolView): boolean => v.styleState === 'head' || v.sectorState === 'head';
/** 兩邊都順風的那一題有沒有回答：使用者寫了一句，或明確選了是／不是 */
export const sameAnswered = (v: PoolView): boolean => !!v.entry.sameWind && (v.entry.sameWind.note.trim().length > 0 || v.entry.sameWind.same !== null);

/** 這一檔的四欄還缺什麼（空陣列＝填完） */
export function entryMissing(v: PoolView): string[] {
  const out: string[] = [];
  if (!v.styleKey && !v.sector) out.push('沒有風格與類股的資料');
  if (bothTail(v) && !sameAnswered(v)) out.push('兩邊都順風：還沒回答是不是同一陣風');
  const r = reasonIssue(v.entry.reason);
  if (r) out.push(r);
  if (hasHead(v) && !(v.entry.headReason ?? '').trim()) out.push('有逆風：還沒寫逆著風放進來的理由');
  return out;
}

export interface PoolCheck2 {
  n: number;
  size: 'few' | 'ok' | 'many';
  /** 最多的類股與檔數；crowded＝占一半以上（至少 2 檔） */
  top: [string, number] | null;
  crowded: boolean;
  allSame: boolean;
  /** 四欄沒填完的代號 */
  incomplete: string[];
  /** 兩邊順風卻沒回答同一陣風 */
  unanswered: string[];
  /** 金融保險：另外比，不進 QMV 排名 */
  fin: string[];
  /** 全部通過（家數 5–12、不集中、四欄填完） */
  done: boolean;
}

/** 名單檢查：家數、集中、是否經過規則、同一陣風、金融保險 */
export function poolCheck2(views: PoolView[]): PoolCheck2 {
  const n = views.length;
  const count = new Map<string, number>();
  for (const v of views) if (v.sector) count.set(v.sector, (count.get(v.sector) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;
  const crowded = !!top && n >= 2 && top[1] >= n / 2 && top[1] >= 2;
  const incomplete = views.filter((v) => entryMissing(v).length).map((v) => v.entry.code);
  const size = n < 5 ? 'few' : n > 12 ? 'many' : 'ok';
  return {
    n, size, top, crowded, allSame: !!top && n >= 2 && top[1] === n,
    incomplete,
    unanswered: views.filter((v) => bothTail(v) && !sameAnswered(v)).map((v) => v.entry.code),
    fin: views.filter((v) => v.fin).map((v) => v.entry.code),
    done: size === 'ok' && !crowded && !incomplete.length,
  };
}

/** 九宮格：風格狀態（列）× 類股狀態（欄）；只有一邊有狀態的放在 one */
export function nineGrid(views: PoolView[]): { cells: Record<string, string[]>; one: string[] } {
  const cells: Record<string, string[]> = {};
  const one: string[] = [];
  for (const v of views) {
    if (v.styleState && v.sectorState) (cells[`${v.styleState}-${v.sectorState}`] ??= []).push(v.entry.code);
    else one.push(v.entry.code);
  }
  return { cells, one };
}

// ---------------------------------------------------------------- 權重、圈選、快照

const sameW = (a: Weights, b: Weights) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** 改權重：必填理由；回傳新的狀態，或錯誤訊息 */
export function changeWeights(s: ResearchState, to: Weights, why: string, now: string): ResearchState | string {
  if (to.some((x) => !Number.isFinite(x) || x < 0) || to[0] + to[1] + to[2] !== 100) return '三個權重要加起來等於 100';
  if (sameW(s.weights, to)) return '權重沒有變';
  if (why.trim().length < 4) return '寫一句理由（之後回頭看才知道為什麼改）';
  return { ...s, weights: to, weightLog: [...s.weightLog, { at: now, from: s.weights, to, why: why.trim(), afterRanking: !!s.rankedAt }] };
}

/** 圈 2–3 家帶進診斷；圈的不是綜合前三名時要寫一句理由 */
export function picksIssue(codes: string[], top3: string[], why: string): string | null {
  if (codes.length < 2) return '圈 2–3 家帶進診斷';
  if (codes.length > 3) return '最多圈 3 家：診斷一家要花不少時間';
  if (codes.some((c) => !top3.includes(c)) && why.trim().length < 4) return '圈的不是前三名：寫一句理由';
  return null;
}

/** 財報期別的季度標籤（2026Q3）；季快照的 id */
export const quarterOf = (date: string): string => `${date.slice(0, 4)}Q${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`;
export const monthOf = (date: string): string => date.slice(0, 7);

/** 存一份季快照（同一季再存就取代） */
export function saveQSnapshot(s: ResearchState, snap: QSnapshot): ResearchState {
  return { ...s, qsnaps: [...s.qsnaps.filter((x) => x.id !== snap.id), snap].sort((a, b) => a.id.localeCompare(b.id)).slice(-12) };
}
/** 存一份月快照（最多留 24 個月） */
export function saveMSnapshot(s: ResearchState, snap: MSnapshot): ResearchState {
  return { ...s, msnaps: [...s.msnaps.filter((x) => x.month !== snap.month), snap].sort((a, b) => a.month.localeCompare(b.month)).slice(-24), acks: { ...s.acks, [`month:${snap.month}`]: snap.seenAt } };
}

/** 跟上一季快照比：哪個分數變了、因為哪個原始數字 */
export function snapDiff(prev: QSnapshot | null, cur: QSnapRow[]): { code: string; dTotal: number | null; dRank: number | null; changed: (keyof QmvRaw)[] }[] {
  if (!prev) return [];
  const by = new Map(prev.rows.map((r) => [r.code, r] as const));
  return cur.flatMap((r) => {
    const p = by.get(r.code);
    if (!p) return [];
    const changed = (Object.keys(r.raw ?? {}) as (keyof QmvRaw)[]).filter((k) => {
      const a = p.raw?.[k]; const b = r.raw?.[k];
      return (a ?? null) !== (b ?? null) && !(typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);
    });
    return [{ code: r.code, dTotal: p.total !== null && r.total !== null ? r.total - p.total : null, dRank: p.rank !== null && r.rank !== null ? r.rank - p.rank : null, changed }];
  });
}

// ---------------------------------------------------------------- 漏斗的進度

export type StepKey = 'wind' | 'pool' | 'rank' | 'diag' | 'stock';
export const STEPS: { key: StepKey; n: string; name: string; gives: string }[] = [
  { key: 'wind', n: '①', name: '風向', gives: '本月的風格與類股狀態' },
  { key: 'pool', n: '②', name: '優勢池', gives: '5–12 家、每家四欄寫完的名單' },
  { key: 'rank', n: '③', name: '排名', gives: 'QMV 排名表，圈出 2–3 家' },
  { key: 'diag', n: '④', name: '診斷', gives: '每家一張 ROIC 診斷卡' },
  { key: 'stock', n: '⑤', name: '拆解', gives: '這一檔的報酬有多少是它自己的' },
];

/** 預留：第 ⑥ 段（第 6 則 GARP）。路由 seg=growth 已保留（pages/Attribution），分段控制先不顯示。 */
export const RESERVED_STEPS: { key: 'growth'; n: string; name: string; gives: string }[] = [
  { key: 'growth', n: '⑥', name: '成長', gives: '（第二階段）成長與價格的對照' },
];

export interface Progress { done: Record<StepKey, boolean>; next: StepKey | null; lacks: Record<StepKey, string | null> }

/** 各步驟完成了沒、下一步是哪一步、還缺什麼（上一步沒完成，下一步照樣可以進去，只多一行「還缺」） */
export function progressOf(s: ResearchState, a: { month: string | null; quarter: string | null; poolDone: boolean; poolLack: string | null }): Progress {
  const wind = !!a.month && !!s.acks[`month:${a.month}`];
  const pool = a.poolDone;
  const picked = s.picks.codes.length >= 2 && s.picks.codes.length <= 3;
  const rank = picked && !!a.quarter && s.qsnaps.some((q) => q.id === a.quarter);
  const diag = picked && s.picks.codes.every((c) => !!s.cards[c]?.breaker?.confirmedAt);
  const done: Record<StepKey, boolean> = { wind, pool, rank, diag, stock: false };
  const lacks: Record<StepKey, string | null> = {
    wind: null,
    pool: wind ? null : '本月的風向還沒看過',
    rank: pool ? null : a.poolLack ?? '優勢池還沒完成',
    diag: rank ? null : !picked ? '排名還沒圈出 2–3 家' : '這一季的排名還沒存快照',
    stock: null,
  };
  const next = (['wind', 'pool', 'rank', 'diag'] as StepKey[]).find((k) => !done[k]) ?? null;
  return { done, next, lacks };
}

// ---------------------------------------------------------------- 規則與門檻（可調；改動要寫理由並留紀錄）

export interface RuleItem { key: string; label: string; unit: '分' | '%' | '點'; where: string }
/** 可以調整的規則數字（實作預設門檻）。key 用「.」表示巢狀（hint.hi） */
export const RULE_ITEMS: RuleItem[] = [
  { key: 'hint.hi', label: '研究提示：「高」的門檻', unit: '分', where: '③ 排名' },
  { key: 'hint.lo', label: '研究提示：「低」的門檻', unit: '分', where: '③ 排名' },
  { key: 'hint.near', label: '研究提示：接近門檻的距離', unit: '分', where: '③ 排名' },
  { key: 'overlapWeak', label: '配置貢獻占風格領先幅度（風格這一軸偏弱）', unit: '%', where: '① 風向' },
  { key: 'type.goodwillIc', label: '併購型：商譽與併購無形資產占投入資本', unit: '%', where: '④ 診斷' },
  { key: 'type.rdRev', label: '無形資產密集型：研發費用占營收', unit: '%', where: '④ 診斷' },
  { key: 'type.sellRev', label: '無形資產密集型：推銷費用占營收', unit: '%', where: '④ 診斷' },
  { key: 'type.marginRange', label: '景氣循環型：營業利益率最高與最低的差', unit: '點', where: '④ 診斷' },
  { key: 'ageGap', label: '設備老舊：累計折舊占毛額高於同業中位數', unit: '點', where: '④ 診斷' },
  { key: 'cipIc', label: '在建工程：未完工程占投入資本', unit: '%', where: '④ 診斷' },
  { key: 'mergerShare', label: '大型併購年度：商譽年增額占期初投入資本', unit: '%', where: '④ 診斷' },
  { key: 'expansionShare', label: '低效擴張：資本成長在同業最快的比例', unit: '%', where: '④ 診斷' },
  { key: 'capitalCost', label: '資本成本（只是讀數，也是隱含成長的折現率）', unit: '%', where: '④ 診斷' },
];

const getPath = (o: unknown, key: string): number => key.split('.').reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], o) as number;
/** 規則目前的數字（畫面用的單位：分照原值，% 與點＝小數 × 100） */
export function ruleValue(rules: Rules, item: RuleItem): number {
  const v = getPath(rules, item.key);
  return item.unit === '分' ? v : Math.round(v * 1000) / 10;
}

/** 改一個規則數字：必填理由，並留下紀錄（時間、改前改後、理由）；回傳新的狀態或錯誤訊息 */
export function changeRule(s: ResearchState, item: RuleItem, shown: number, why: string, now: string): ResearchState | string {
  if (!Number.isFinite(shown) || shown < 0) return '填一個不小於 0 的數字';
  const to = item.unit === '分' ? shown : shown / 100;
  const from = getPath(s.rules, item.key);
  if (Math.abs(from - to) < 1e-9) return '數字沒有變';
  if (why.trim().length < 4) return '寫一句理由（規則先定、看到結果不回頭改；要改就留下紀錄）';
  const [a, b] = item.key.split('.');
  const rules = b ? { ...s.rules, [a]: { ...(s.rules as unknown as Record<string, Record<string, number>>)[a], [b]: to } } : { ...s.rules, [a]: to };
  return { ...s, rules: rules as Rules, ruleLog: [...s.ruleLog, { at: now, key: item.key, from, to, why: why.trim() }] };
}
