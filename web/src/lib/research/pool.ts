/**
 * 研究流程第一階段 › ② 優勢池：把使用者的名單配上系統算好的兩個狀態（所屬風格、所屬類股）。純函式，可測。
 * 所屬風格：先看是不是各風格 ETF 的成分，再看有沒有落在各特徵籃子；可以有好幾個，主風格預設取 ETF 權重最高者，否則特徵名次最高者，
 * 使用者可以改。所屬類股：官方產業對應的類股；類股由單一權值股帶動時，狀態看排除最大權值股的籃子並加註記。
 */
import type { StyleKey, Tailwind, WindState } from '../../data/types';
import { type TagRow, sectorEff } from '../tailwind';
import type { QmvRaw } from './score';
import type { PoolEntry, PoolView, ResearchState } from './state';
import type { MetricRow, ResearchMetrics } from './types';

export const FIN_SECTOR = '金融保險';
const RAW_KEYS: (keyof QmvRaw)[] = ['roic3', 'roicLast', 'gmSd', 'ndEbitda', 'rel12', 'abs12', 'rel6', 'pe', 'peMed5', 'fcfYield', 'capexRev', 'capexRevMed5', 'sectorRel12'];
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** research/metrics.json → 代號對應的一列（用 columns 找欄位，不寫死位置） */
export function metricRows(m: ResearchMetrics | null | undefined): Map<string, MetricRow> {
  const out = new Map<string, MetricRow>();
  if (!m) return out;
  const at = (name: string) => m.columns.indexOf(name);
  const ix = Object.fromEntries(['code', 'sector', 'fin', 'period', 'fy', 'baskets', 'basket_pct', 'peYears', ...RAW_KEYS].map((k) => [k, at(k)]));
  for (const r of m.rows) {
    const code = String(r[ix.code]);
    const raw = Object.fromEntries(RAW_KEYS.map((k) => [k, ix[k] >= 0 ? num(r[ix[k]]) : null])) as unknown as QmvRaw;
    out.set(code, {
      ...raw, code,
      sector: typeof r[ix.sector] === 'string' ? (r[ix.sector] as string) : null,
      fin: r[ix.fin] === true,
      period: typeof r[ix.period] === 'string' ? (r[ix.period] as string) : null,
      fy: num(r[ix.fy]),
      baskets: Array.isArray(r[ix.baskets]) ? (r[ix.baskets] as StyleKey[]) : [],
      basket_pct: r[ix.basket_pct] && typeof r[ix.basket_pct] === 'object' ? (r[ix.basket_pct] as MetricRow['basket_pct']) : {},
      peYears: ix.peYears >= 0 ? num(r[ix.peYears]) : null,
    });
  }
  return out;
}

/** 一檔的 QMV 原始數字（沒有這一檔 → null） */
export const rawOf = (m: MetricRow | undefined): QmvRaw | null => (m ? (Object.fromEntries(RAW_KEYS.map((k) => [k, m[k]])) as unknown as QmvRaw) : null);

export interface StyleOption { key: StyleKey; held: number | null; basket: boolean; pct: number | null }

/** 這一檔屬於哪幾種風格：是風格 ETF 的成分（附權重），或落在特徵籃子；依「ETF 權重高 → 特徵名次高」排序，第一個是預設的主風格 */
export function styleOptions(tw: Tailwind, tag: TagRow | undefined, metric: MetricRow | undefined): StyleOption[] {
  const out: StyleOption[] = [];
  for (const st of tw.styles) {
    const held = tag?.held[st.key] ?? null;
    const basket = metric ? metric.baskets.includes(st.key) : false;
    const pct = metric?.basket_pct[st.key] ?? null;
    if (held !== null || basket) out.push({ key: st.key, held, basket, pct });
  }
  // 沒有新版資料（特徵籃子）時，沿用舊的主要風格
  if (!out.length && tag?.main && !metric) out.push({ key: tag.main, held: null, basket: false, pct: null });
  return out.sort((a, b) => (b.held ?? -1) - (a.held ?? -1) || (b.pct ?? -1) - (a.pct ?? -1));
}

export function poolView(tw: Tailwind, entry: PoolEntry, tag: TagRow | undefined, metric: MetricRow | undefined): PoolView {
  const opts = styleOptions(tw, tag, metric);
  const styleKey = entry.main !== undefined && entry.main !== null && opts.some((o) => o.key === entry.main) ? entry.main : opts[0]?.key ?? null;
  const style = styleKey ? tw.styles.find((s) => s.key === styleKey) ?? null : null;
  const sectorName = tag?.sector ?? metric?.sector ?? null;
  const sector = sectorName ? tw.sectors.find((s) => s.key === sectorName) ?? null : null;
  const styleState: WindState | null = style?.state ?? null;
  const sectorState = sector ? sectorEff(sector) : null;
  let sameAuto: boolean | null = null;
  if (style && sector && styleState === 'tail' && sectorState === 'tail' && style.weights) {
    const row = style.weights.rows.find((r) => r.s === sector.key);
    sameAuto = (row?.d ?? -(sector.w ?? 0)) > 0;
  }
  return { entry, sector: sectorName, fin: metric?.fin ?? sectorName === FIN_SECTOR, styleKey, styleState, sectorState, led: !!sector?.led, sameAuto };
}

export function poolViews(s: ResearchState, tw: Tailwind, tags: TagRow[], metrics: Map<string, MetricRow>): PoolView[] {
  const by = new Map(tags.map((t) => [t.code, t] as const));
  return s.pool.map((e) => poolView(tw, e, by.get(e.code), metrics.get(e.code)));
}

/** 名單檢查沒通過時，用一句話說還缺什麼（漏斗頂部的「還缺：…」） */
export function poolLack(c: { n: number; size: 'few' | 'ok' | 'many'; crowded: boolean; incomplete: string[] }): string | null {
  if (c.size === 'few') return `優勢池只有 ${c.n} 家，至少 5 家才排得出高下`;
  if (c.size === 'many') return `優勢池有 ${c.n} 家，超過 12 家看不完`;
  if (c.incomplete.length) return `優勢池還有 ${c.incomplete.length} 家的四欄沒寫完`;
  if (c.crowded) return '優勢池有一半以上在同一個類股';
  return null;
}

/** 加入優勢池（已經在裡面就不動） */
export function addToPool(s: ResearchState, code: string, now: string): ResearchState {
  if (s.pool.some((p) => p.code === code)) return s;
  return { ...s, pool: [...s.pool, { code, addedAt: now, reason: '' }] };
}
export function removeFromPool(s: ResearchState, code: string): ResearchState {
  return { ...s, pool: s.pool.filter((p) => p.code !== code), picks: { ...s.picks, codes: s.picks.codes.filter((c) => c !== code) } };
}
export function patchEntry(s: ResearchState, code: string, patch: Partial<PoolEntry>): ResearchState {
  return { ...s, pool: s.pool.map((p) => (p.code === code ? { ...p, ...patch } : p)) };
}
