/**
 * Vincent 選股 › 估值（純函式，可測）。定義見 docs/METHODOLOGY.md §4.20。
 * 反推沿用研究流程的永續成長公式：企業價值＝NOPAT ×（1＋g）×（1 − g ÷ RONIC）÷（r − g）。
 * 只把目前價格翻成假設，或把使用者給的假設翻成價格；不產生目標價或任何下單建議。缺資料回傳 null。
 */
import { type FinYear, enterpriseValue, impliedGrowth, roicSeries } from '../research/roic';
import type { ResearchStock } from '../research/types';
import type { Scenario } from './case';
import type { VRow } from './types';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const h = Math.floor(s.length / 2); return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

export type MarginKey = 'low' | 'mid' | 'now';
export const MARGIN_LABEL: Record<MarginKey, string> = { low: '最低年', mid: '中位數', now: '最新年' };

export interface ReverseInputs {
  /** 百萬元 */
  ev: number; mcap: number; rev: number; netDebt: number;
  /** 常態 NOPAT 利潤率：近 n 年的最低、中位數、最新一年 */
  margins: Record<MarginKey, number>;
  years: number;
}
/** 反推要的輸入；缺任何一項回傳缺的原因 */
export function reverseInputs(research: ResearchStock | null, n: number): ReverseInputs | string {
  if (!research || research.status !== 'ok') return '沒有完整的年度財報科目';
  const t = research.ttm;
  if (!t || !isNum(t.rev)) return '缺近四季營收';
  const ev = enterpriseValue(research.mcap, t.debt, t.lease, t.cash);
  if (ev === null || !isNum(research.mcap)) return '缺市值、負債或現金';
  const ms = roicSeries(research.years).slice(-n).map((p) => p.margin);
  if (ms.length < n || ms.some((m) => !isNum(m))) return `近 ${n} 年的 NOPAT 利潤率不齊`;
  const xs = ms as number[];
  return { ev, mcap: research.mcap, rev: t.rev, netDebt: ev - research.mcap, margins: { low: Math.min(...xs), mid: median(xs), now: xs[xs.length - 1] }, years: n };
}

/** 一格反推：在這個利潤率與折現率下，價格要求的長期成長率（超出模型範圍 → null） */
export const impliedAt = (x: ReverseInputs, margin: MarginKey, r: number, ronic: number): number | null => impliedGrowth(x.ev, x.margins[margin] * x.rev, r, ronic);

/** 由成長率算企業價值（百萬元）；g ≥ r 或超出公式範圍 → null */
export function valueAt(nopat: number, g: number, r: number, ronic: number): number | null {
  if (!isNum(nopat) || nopat <= 0 || g >= r || g >= ronic || ronic <= 0) return null;
  return (nopat * (1 + g) * (1 - g / ronic)) / (r - g);
}

export interface Scenarios { sum: number; expected: number | null; worst: number | null; best: number | null; ready: boolean }
/** 情境期望值：機率（%）× 報酬（%）加總；機率合計要是 100 才算 */
export function expectedValue(list: Scenario[]): Scenarios {
  const full = list.filter((s) => isNum(s.prob) && isNum(s.ret));
  const sum = full.reduce((a, s) => a + (s.prob as number), 0);
  const ready = full.length >= 2 && full.length === list.length && Math.abs(sum - 100) < 0.5 && full.every((s) => (s.prob as number) >= 0);
  const rets = full.map((s) => s.ret as number);
  return {
    sum,
    expected: ready ? full.reduce((a, s) => a + (s.prob as number) * (s.ret as number), 0) / 100 : null,
    worst: rets.length ? Math.min(...rets) : null,
    best: rets.length ? Math.max(...rets) : null,
    ready,
  };
}

export interface PriceMove { total: number; fromEps: number; fromMultiple: number }
/** 股價變動拆成「獲利變多少」和「本益比變多少」兩半（不含股利） */
export function priceMove(epsGrowth: number, years: number, pe0: number, pe1: number): PriceMove | null {
  if (!isNum(epsGrowth) || !isNum(years) || !(pe0 > 0) || !(pe1 > 0) || years <= 0 || epsGrowth <= -1) return null;
  const eps = (1 + epsGrowth) ** years;
  const mult = pe1 / pe0;
  return { total: eps * mult - 1, fromEps: eps - 1, fromMultiple: mult - 1 };
}

/** 股價淨值比隱含的 ROE：P/B＝(ROE − g) ÷ (r − g) */
export const impliedRoe = (pb: number | null, r: number, g: number): number | null => (isNum(pb) && pb > 0 && r > g ? g + pb * (r - g) : null);
export const justifiedPb = (roe: number | null, r: number, g: number): number | null => (isNum(roe) && r > g ? (roe - g) / (r - g) : null);

export type ToolId = 'pb' | 'sales' | 'cycle' | 'reverse';
export interface Tool { id: ToolId; name: string; why: string }
/** 依這家公司的數字，先用哪一個估值工具（只是起點） */
export function suggestTool(row: VRow): Tool {
  if (row.fin) return { id: 'pb', name: '股價淨值比配 ROE', why: '金融保險業靠淨值做生意，看淨值賺多少，比看本益比穩定。' };
  if (row.norm_margin !== null && row.norm_margin <= 0) return { id: 'sales', name: '營收倍數與情境', why: '近年利潤率中位數不是正數，本益比與反推都沒有意義。' };
  if (row.pe === null) return { id: 'sales', name: '營收倍數與情境', why: '近四季虧損或沒有本益比。' };
  if (row.gm_sd !== null && row.gm_sd > 5) return { id: 'cycle', name: '中週期利潤', why: `毛利率標準差 ${row.gm_sd.toFixed(1)} 個百分點，景氣循環明顯；用多年中位數的利潤看，不用當年的本益比。` };
  return { id: 'reverse', name: '反推市場預期', why: '獲利相對穩定，可以直接問：目前的價格要求公司長期成長多少。' };
}

export type { FinYear };
