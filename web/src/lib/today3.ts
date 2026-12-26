/**
 * 今日流程：今天 3 件事（2026-12-27，M8；METHODOLOGY §4.22、DECISIONS #491）。純函式，可測。
 * 挑選順序：持股與研究中的公司碰到條件 → 營收、財報、處置、法說會這類新事件 → 每月風向、待檢討 → 自選異動 → 猜一題補滿。
 * 每件都能直接在卡片上看完。做過的不再出現；同一類最多 2 件；不會跟前一天完全相同。
 * 不看交易次數、獲利；答對答錯都算完成。
 */
import type { StyleKey, Tailwind, WindState } from '../data/types';
import type { AttrFactors, AttrStock } from '../data/types';
import { STYLE_LABEL, decompose, periodRange } from './attribution';
import type { LatestFile } from '../data/schema.gen';

// 檔案格式由 schema/data.json 產生（data/schema.gen.ts）
export type { LatestFile } from '../data/schema.gen';

export type ItemKind = 'hold' | 'desk' | 'thesis' | 'revenue' | 'report' | 'event' | 'wind' | 'review' | 'weekly' | 'movers' | 'quiz';
export interface TodayItem {
  id: string;
  kind: ItemKind;
  title: string;
  /** 直接在卡片上看的內容 */
  body: string[];
  /** 要深入看時去哪裡 */
  href?: string; go?: string;
  /** 真正的風險（碰到停損、推翻條件）才用琥珀色 */
  risk?: boolean;
  /** 猜一題：依序試的代號，用第一家算得出來的 */
  codes?: string[];
}
/** 今天這一批：依資料日固定下來，看的途中不會換；prev＝上一批的代號 */
export interface Batch { batch: string; items: TodayItem[]; prev: string[] }
export interface Flow2 { v: 1; today: Batch | null }
export const FLOW2_KEY = 'flow2';
export const EMPTY_FLOW2: Flow2 = { v: 1, today: null };
export const ITEM_COUNT = 3;
const SAME_KIND_MAX = 2;

export interface Latest { ym: string | null; yoy: number | null; yoyPrev: number | null; period: string | null; eps: number | null; epsLy: number | null }
export function latestRows(f: LatestFile | null | undefined): Map<string, Latest> {
  const at = Object.fromEntries((f?.columns ?? []).map((c, i) => [c, i]));
  return new Map((f?.rows ?? []).map((r) => [String(r[at.code]), {
    ym: r[at.ym] as string | null, yoy: r[at.yoy] as number | null, yoyPrev: r[at.yoy_prev] as number | null,
    period: r[at.period] as string | null, eps: r[at.eps] as number | null, epsLy: r[at.eps_ly] as number | null,
  }]));
}

export interface TodayInput {
  /** 資料日（這一批的代號） */
  batch: string;
  /** 做過的（活動紀錄） */
  done: ReadonlySet<string>;
  prev: string[];
  nameOf: (code: string) => string;
  /** 觸及或接近停損、新風險旗標的持股 */
  holds: { code: string; items: { label: string; detail: string }[] }[];
  /** 研究桌：碰到推翻條件（hit）或公布新的一季（check） */
  desk: { code: string; state: string; line: string; period: string | null }[];
  /** 研究筆記到期的提醒 */
  thesis: { code: string; name: string; kind: 'breaker' | 'event'; text: string; when: string; key: string }[];
  /** 要注意新事件的公司，依序：持股、研究中、自選 */
  codes: string[];
  latest: ReadonlyMap<string, Latest>;
  /** 確認過的假設裡，營收年成長的底線（小數） */
  floors: ReadonlyMap<string, number>;
  events: { date: string; type: string; code: string | null; text: string }[];
  wind: { month: string; seen: boolean; changed: { name: string; from: WindState | null; to: WindState | null }[]; tails: string[] } | null;
  reviews: { id: string; name: string; closedAt: string }[];
  /** 這一週最後一個交易日、而且還沒做週檢討 → 週一的日期 */
  week: string | null;
  movers: { code: string; name: string; text: string }[];
  /** 猜一題可以出的公司（不含最近問過的） */
  quiz: string[];
  /** 遊戲化關閉：不出猜一題 */
  game: boolean;
}

const dayNo = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
const pct = (v: number) => `${v >= 0 ? '年增' : '年減'} ${Math.abs(v).toFixed(1)}%`;
const mon = (ym: string) => Number(ym.slice(5, 7));
/** 財報公布後多久之內算新（天）：從法定期限起算 */
const REPORT_DAYS = 45;
const DUE: Record<string, string> = { Q1: '-05-15', Q2: '-08-14', Q3: '-11-14', Q4: '-03-31' };
export const reportDue = (period: string): string => `${Number(period.slice(0, 4)) + (period.endsWith('Q4') ? 1 : 0)}${DUE[period.slice(4)]}`;

/** 所有候選，依優先順序 */
export function candidates(a: TodayInput): TodayItem[] {
  const out: TodayItem[] = [];
  const n = a.nameOf;
  const today = dayNo(a.batch);
  const company = (c: string, tab = 'end') => `#/company/${c}?tab=${tab}`;
  for (const h of a.holds) {
    out.push({ id: `hold:${h.code}:${h.items.map((x) => x.label).join('|')}`, kind: 'hold', risk: true, title: `持股 ${n(h.code)}：${h.items[0].label}`, body: h.items.map((x) => x.detail || x.label).slice(0, 3), href: `#/stock/${h.code}`, go: '看個股' });
  }
  for (const d of a.desk.filter((x) => x.state === 'hit')) {
    out.push({ id: `desk:hit:${d.code}:${d.period}`, kind: 'desk', risk: true, title: `${n(d.code)} 碰到推翻條件`, body: [d.line], href: company(d.code, 'mine'), go: '回頭看假設' });
  }
  for (const t of a.thesis) {
    out.push({ id: `thesis:${t.code}:${t.key}`, kind: 'thesis', risk: t.kind === 'breaker', title: `${t.name}：${t.text}`, body: [t.kind === 'breaker' ? `現在 ${t.when}` : t.when], href: `#/discipline/thesis/${t.code}`, go: '看筆記' });
  }
  for (const d of a.desk.filter((x) => x.state === 'check')) {
    out.push({ id: `desk:check:${d.code}:${d.period}`, kind: 'report', title: `${n(d.code)} 公布 ${d.period} 財報`, body: [d.line], href: company(d.code, 'mine'), go: '看假設' });
  }
  const onDesk = new Set(a.desk.map((d) => d.code));
  for (const c of a.codes) {
    const x = a.latest.get(c);
    if (!x) continue;
    // 月營收：次月 10 日前公布；之後半個月內都算新
    if (x.ym && x.yoy !== null && today - dayNo(`${x.ym}-01`) <= 55) {
      const floor = a.floors.get(c);
      const body = [x.yoyPrev === null ? '' : `前一個月${pct(x.yoyPrev)}。`,
        floor === undefined ? '' : x.yoy / 100 < floor ? `低於你定的底線 ${(floor * 100).toFixed(1)}%；要不要推翻看年報，先記著。` : `高於你定的底線 ${(floor * 100).toFixed(1)}%。`].filter(Boolean);
      out.push({ id: `rev:${c}:${x.ym}`, kind: 'revenue', title: `${n(c)} ${mon(x.ym)} 月營收${pct(x.yoy)}`, body: body.length ? body : ['沒有前一個月的年增可以比。'], href: company(c, 'biz'), go: '看生意' });
    }
    const since = x.period ? today - dayNo(reportDue(x.period)) : null;
    if (x.period && x.eps !== null && !onDesk.has(c) && since !== null && since <= REPORT_DAYS) {
      out.push({ id: `rep:${c}:${x.period}`, kind: 'report', title: `${n(c)} ${x.period} 每股盈餘 ${x.eps.toFixed(2)} 元`, body: [x.epsLy === null ? '去年同季沒有資料可以比。' : `去年同季 ${x.epsLy.toFixed(2)} 元。`, '結論、警訊都用新的財報重算過了。'], href: company(c), go: '看結論' });
    }
  }
  const mine = new Set(a.codes);
  for (const e of a.events) {
    if (!e.code || !mine.has(e.code) || !['處置', '法說會', '除權息'].includes(e.type)) continue;
    const d = dayNo(e.date) - today;
    if (d < 0 || d > (e.type === '處置' ? 7 : 3)) continue;
    out.push({ id: `ev:${e.code}:${e.date}:${e.type}`, kind: 'event', title: `${n(e.code)} ${Number(e.date.slice(5, 7))}/${Number(e.date.slice(8, 10))} ${e.type === '處置' ? '開始處置' : e.type}`, body: [e.text], href: `#/stock/${e.code}?seg=e`, go: '看事件' });
  }
  if (a.wind && !a.wind.seen) {
    const w = a.wind;
    const names = (f: (c: (typeof w.changed)[number]) => boolean) => w.changed.filter(f).map((c) => c.name);
    const line = (label: string, xs: string[]) => (xs.length ? `${label}：${xs.slice(0, 5).join('、')}${xs.length > 5 ? `等 ${xs.length} 個` : ''}。` : '');
    out.push({
      id: `wind:${w.month}`, kind: 'wind', title: `${mon(w.month)} 月風向：${w.changed.length ? `${w.changed.length} 個變了` : '跟上個月一樣'}`,
      body: [line('轉順風', names((c) => c.to === 'tail')), line('不再順風', names((c) => c.from === 'tail')), line('轉逆風', names((c) => c.to === 'head')), line('離開逆風', names((c) => c.from === 'head' && c.to !== 'tail')),
        w.tails.length ? `現在順風的類股：${w.tails.join('、')}。` : '現在沒有順風的類股。'].filter(Boolean), href: '#/explore/company?seg=wind', go: '看風向',
    });
  }
  for (const r of a.reviews) out.push({ id: `review:${r.id}`, kind: 'review', title: `${r.name}平倉後還沒檢討`, body: [`${Number(r.closedAt.slice(5, 7))}/${Number(r.closedAt.slice(8, 10))} 平倉。寫一句做對與做錯的地方就好。`], href: `#/discipline/journal?review=${encodeURIComponent(r.id)}`, go: '去寫檢討' });
  if (a.week) out.push({ id: `weekly:${a.week}`, kind: 'weekly', title: '這一週的週檢討', body: ['看本週的完成率與違規標籤，按「完成週檢討」就好。'], href: '#/discipline/weekly', go: '去週檢討' });
  if (a.movers.length) out.push({ id: `movers:${a.batch}`, kind: 'movers', title: `自選有 ${a.movers.length} 檔明顯變化`, body: a.movers.slice(0, 3).map((m) => `${m.name}：${m.text}`), href: '#/?seg=mine', go: '看全部' });
  if (a.game && a.quiz.length) {
    const k = dayNo(a.batch) % a.quiz.length;
    out.push({ id: `quiz:${a.batch}`, kind: 'quiz', title: '猜一題', body: [], codes: [...a.quiz.slice(k), ...a.quiz.slice(0, k)].slice(0, 6) });
  }
  return out;
}

/** 今天的 3 件；不夠時就少於 3 件，不湊無關的 */
export function pickToday(a: TodayInput): TodayItem[] {
  const all = candidates(a).filter((x) => !a.done.has(x.id));
  const count = new Map<ItemKind, number>();
  const out: TodayItem[] = [];
  for (const x of all) {
    if (out.length >= ITEM_COUNT) break;
    const k = count.get(x.kind) ?? 0;
    if (k >= SAME_KIND_MAX) continue;
    count.set(x.kind, k + 1);
    out.push(x);
  }
  // 跟前一天完全相同（都還沒看）：最後一件換成下一個候選，讓每天至少有一件新的
  const same = out.length > 0 && out.length === a.prev.length && out.every((x) => a.prev.includes(x.id));
  if (same) {
    const alt = all.find((x) => !out.includes(x) && !a.prev.includes(x.id));
    if (alt) out[out.length - 1] = alt;
  }
  return out;
}

export function normFlow2(raw: unknown): Flow2 {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Flow2>;
  const t = r.today;
  const good = t && typeof t.batch === 'string' && Array.isArray(t.items) && t.items.every((x) => x && typeof x.id === 'string' && typeof x.title === 'string' && Array.isArray(x.body));
  return { ...r, v: 1, today: good ? { batch: t.batch, items: t.items, prev: Array.isArray(t.prev) ? t.prev : [] } : null };
}
/** 新的資料日 → 換一批；同一天沿用（內容固定，看的途中不會變）。空的那一天，資料多了再補 */
export function nextBatch(f: Flow2, a: Omit<TodayInput, 'prev'>): Flow2 {
  if (f.today && f.today.batch >= a.batch && f.today.items.length) return f;
  const prev = f.today && f.today.batch < a.batch ? f.today.items.map((x) => x.id) : f.today?.prev ?? [];
  return { ...f, today: { batch: a.batch, items: pickToday({ ...a, prev }), prev } };
}

// ---------------------------------------------------------------- 猜一題

export type QuizKey = 'market' | 'sector' | 'own';
export const QUIZ_LABEL: Record<QuizKey, string> = { market: '大盤', sector: '類股與風格', own: '公司自己' };
export interface Quiz { code: string; name: string; total: number; parts: Record<QuizKey, number>; answer: QuizKey; up: boolean; start: string; end: string }
/** 近 12 個月的報酬主要來自哪裡；沒有第二層模型、或三塊差不多大（差不到 2 個百分點）→ null，換下一家 */
export function quizOf(f: AttrFactors, s: AttrStock | null, tw: Tailwind | null, name: string): Quiz | null {
  if (!s) return null;
  const idx = periodRange(f, 12);
  const d = decompose(f, s, tw, idx);
  if (!d || d.ind === null || d.missing.length) return null;
  const parts: Record<QuizKey, number> = { market: d.market + d.rf, sector: d.ind + Object.values(d.factors).reduce((x, y) => x + (y ?? 0), 0), own: d.alpha };
  const up = d.total >= 0;
  const rank = (Object.keys(parts) as QuizKey[]).sort((x, y) => (up ? parts[y] - parts[x] : parts[x] - parts[y]));
  if (Math.abs(parts[rank[0]] - parts[rank[1]]) < 0.02) return null;
  return { code: s.code, name, total: d.total, parts, answer: rank[0], up, start: f.months[idx[0]], end: f.months[idx[idx.length - 1]] };
}

/** 風向換月的資料（挑選用） */
export function windNews(tw: Tailwind | null, seen: (month: string) => boolean): TodayInput['wind'] {
  if (!tw) return null;
  const month = (tw.snapshot_date ?? tw.date).slice(0, 7);
  const name = (k: string, style: boolean) => (style ? `${STYLE_LABEL[k as StyleKey] ?? k}風格` : k);
  const changed = [...tw.styles.map((x) => ({ ...x, st: true })), ...tw.sectors.map((x) => ({ ...x, st: false }))]
    .filter((x) => x.prev !== null && x.state !== null && x.prev !== x.state).map((x) => ({ name: name(x.key, x.st), from: x.prev, to: x.state }))
    // 轉順風的先列，再來是離開順風的
    .sort((a, b) => (a.to === 'tail' ? 0 : a.from === 'tail' ? 1 : 2) - (b.to === 'tail' ? 0 : b.from === 'tail' ? 1 : 2));
  return { month, seen: seen(month), changed, tails: tw.sectors.filter((x) => x.state === 'tail' && !x.led).map((x) => x.key) };
}
