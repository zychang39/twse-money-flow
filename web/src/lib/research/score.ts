/**
 * 研究流程第一階段 › ③ 排名：QMV（品質 Quality、動能 Momentum、估值 Valuation）名單內排名分數。純函式，可測。
 * 方法來源：Freddy《法人級選股實戰》第 4 則（只取方法，說明自己寫）。定義見 docs/METHODOLOGY.md §4.12.5。
 *
 * - 分數只在「這份名單」裡有意義：每個指標在名單內排名，分數＝10 ×（N − r）÷（N − 1），第一名 r＝1；N＝這個指標有數字的家數。
 * - Q＝三個指標分數的平均、M 與 V＝各兩個的平均；缺資料的指標不算（只平均有的），絕不補估計值。
 * - 綜合＝wQ×Q＋wM×M＋wV×V（預設 40／30／30）；Q、M、V 任一個完全沒有數字 → 不算綜合（資料不足）。
 * - 依規則產生，只排研究順序；不是策略訊號。
 */

export type N = number | null | undefined;
export const ok = (v: N): v is number => typeof v === 'number' && Number.isFinite(v);

export type Dir = 'high' | 'low';
export type Group = 'Q' | 'M' | 'V';
export type MetricKey = 'roic3' | 'gmSd' | 'ndEbitda' | 'rel12' | 'rel6' | 'peRel' | 'fcfYield';

export interface MetricDef { key: MetricKey; group: Group; dir: Dir; label: string; /** 顯示：pct＝小數轉 %、pp＝百分點、x＝倍 */ fmt: 'pct' | 'pp' | 'x' | 'rel'; term: string }

/** 七個計分指標（八個原始數字：本益比與自身 5 年中位數各算一個） */
export const QMV_METRICS: MetricDef[] = [
  { key: 'roic3', group: 'Q', dir: 'high', label: 'ROIC 近 3 年均值', fmt: 'pct', term: 'roic' },
  { key: 'gmSd', group: 'Q', dir: 'low', label: '毛利率標準差', fmt: 'pp', term: 'gm_sd' },
  { key: 'ndEbitda', group: 'Q', dir: 'low', label: '淨負債／EBITDA', fmt: 'x', term: 'nd_ebitda' },
  { key: 'rel12', group: 'M', dir: 'high', label: '12-1M 相對報酬', fmt: 'pct', term: 'rel_12_1' },
  { key: 'rel6', group: 'M', dir: 'high', label: '6-1M 相對報酬', fmt: 'pct', term: 'rel_12_1' },
  { key: 'peRel', group: 'V', dir: 'low', label: '本益比 ÷ 自身 5 年中位數', fmt: 'rel', term: 'pe_rel' },
  { key: 'fcfYield', group: 'V', dir: 'high', label: '自由現金流殖利率', fmt: 'pct', term: 'fcf_yield' },
];
export const GROUPS: Group[] = ['Q', 'M', 'V'];
export const GROUP_NAME: Record<Group, string> = { Q: '品質', M: '動能', V: '估值' };

/** pipeline 匯出的原始數字（research/metrics.json 的一列）。報酬、比率一律小數（0.2＝20%）；gmSd 為百分點。 */
export interface QmvRaw {
  /** 標準化 ROIC 近三個會計年度平均 */
  roic3: N;
  /** 最新一個會計年度的標準化 ROIC（方向不計分，只進備註） */
  roicLast: N;
  /** 近 5 個會計年度年度毛利率的標準差（百分點） */
  gmSd: N;
  /** （有息負債＋租賃負債 − 現金及約當現金）÷ 近四季 EBITDA；EBITDA ≤ 0 → null */
  ndEbitda: N;
  /** 12 個月前到 1 個月前：個股含息報酬 − 同期大盤含息報酬 */
  rel12: N;
  /** 同一段期間個股自己的含息報酬（絕對） */
  abs12: N;
  rel6: N;
  /** 近四季 EPS 的本益比；近四季虧損 → null */
  pe: N;
  /** 近 5 年本益比中位數 */
  peMed5: N;
  /** 近四季（營業現金流 − 資本支出）÷ 市值 */
  fcfYield: N;
  /** 近四季資本支出 ÷ 營收，與自身近 5 年中位數（只進備註：可能在擴產） */
  capexRev: N;
  capexRevMed5: N;
  /** 所屬類股同一段 12-1M 的相對報酬（權值股帶動的類股用排除最大權值股的籃子） */
  sectorRel12: N;
}

/** 折溢價＝本益比 ÷ 自身 5 年中位數 − 1（小數） */
export const peRel = (pe: N, med: N): number | null => (ok(pe) && ok(med) && pe > 0 && med > 0 ? pe / med : null);
export const peDiscount = (pe: N, med: N): number | null => { const r = peRel(pe, med); return r === null ? null : r - 1; };

/** 計分用的值（peRel 由兩個原始數字算出） */
export function metricValue(raw: QmvRaw, key: MetricKey): number | null {
  if (key === 'peRel') return peRel(raw.pe, raw.peMed5);
  const v = raw[key];
  return ok(v) ? v : null;
}

/** 名次 r（第一名＝1）→ 分數；只有一家有數字時排不出名次 → null */
export const scoreOfRank = (rank: number, n: number): number | null => (n >= 2 ? (10 * (n - rank)) / (n - 1) : null);

export interface Ranked { rank: number | null; score: number | null }

/**
 * 名單內排名：dir＝high 時數值大的名次在前，low 相反；同值取平均名次；沒有數字的不排（也不算進 N）。
 * 回傳與輸入同順序的名次與分數，以及 N。
 */
export function rankScores(values: N[], dir: Dir): { n: number; rows: Ranked[] } {
  const idx = values.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => ok(x.v));
  idx.sort((a, b) => (dir === 'high' ? b.v - a.v : a.v - b.v));
  const n = idx.length;
  const rows: Ranked[] = values.map(() => ({ rank: null, score: null }));
  let p = 0;
  while (p < n) {
    let q = p;
    while (q + 1 < n && idx[q + 1].v === idx[p].v) q++;
    const rank = (p + 1 + q + 1) / 2;
    for (let k = p; k <= q; k++) rows[idx[k].i] = { rank, score: scoreOfRank(rank, n) };
    p = q + 1;
  }
  return { n, rows };
}

export type Weights = [number, number, number];
export const DEFAULT_WEIGHTS: Weights = [40, 30, 30];
/** 穩健性檢查用的五組權重（Q／M／V） */
export const WEIGHT_SETS: Weights[] = [[40, 30, 30], [33, 33, 33], [50, 25, 25], [30, 30, 40], [30, 40, 30]];

/** 綜合分數；任一個分數沒有 → null */
export function composite(q: N, m: N, v: N, w: Weights = DEFAULT_WEIGHTS): number | null {
  if (!ok(q) || !ok(m) || !ok(v)) return null;
  const s = w[0] + w[1] + w[2];
  return s > 0 ? (w[0] * q + w[1] * m + w[2] * v) / s : null;
}

export interface PoolItem { code: string; raw: QmvRaw | null; sector?: string | null }

export interface QmvRow {
  code: string;
  raw: QmvRaw | null;
  sector: string | null;
  metrics: Record<MetricKey, { v: number | null } & Ranked>;
  /** Q、M、V 各自的分數（有數字的指標的平均）與用了幾個指標 */
  q: number | null; m: number | null; v: number | null;
  legs: Record<Group, number>;
  total: number | null;
  /** 綜合名次（第一名＝1）；沒有綜合分數 → null */
  rank: number | null;
  /** 缺哪些指標（顯示「資料不足」時說明缺哪一項） */
  missing: MetricKey[];
}

export interface QmvTable { rows: QmvRow[]; n: Record<MetricKey, number>; median: Record<MetricKey, number | null>; weights: Weights }

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** 整張排名表：每個指標在名單內排名 → Q／M／V → 綜合 → 名次（依綜合由高到低；沒有綜合分數的排最後、照代號） */
export function qmvTable(pool: PoolItem[], weights: Weights = DEFAULT_WEIGHTS): QmvTable {
  const n = {} as Record<MetricKey, number>;
  const med = {} as Record<MetricKey, number | null>;
  const per = {} as Record<MetricKey, ({ v: number | null } & Ranked)[]>;
  for (const d of QMV_METRICS) {
    const vals = pool.map((p) => (p.raw ? metricValue(p.raw, d.key) : null));
    const r = rankScores(vals, d.dir);
    n[d.key] = r.n;
    med[d.key] = median(vals.filter(ok));
    per[d.key] = vals.map((v, i) => ({ v, ...r.rows[i] }));
  }
  const rows: QmvRow[] = pool.map((p, i) => {
    const metrics = {} as QmvRow['metrics'];
    const legs: Record<Group, number> = { Q: 0, M: 0, V: 0 };
    const acc: Record<Group, number[]> = { Q: [], M: [], V: [] };
    const missing: MetricKey[] = [];
    for (const d of QMV_METRICS) {
      const x = per[d.key][i];
      metrics[d.key] = x;
      if (ok(x.score)) { acc[d.group].push(x.score); legs[d.group] += 1; } else missing.push(d.key);
    }
    const q = mean(acc.Q); const m = mean(acc.M); const v = mean(acc.V);
    return { code: p.code, raw: p.raw, sector: p.sector ?? null, metrics, q, m, v, legs, total: composite(q, m, v, weights), rank: null, missing };
  });
  const order = rows.filter((r) => ok(r.total)).sort((a, b) => (b.total as number) - (a.total as number) || a.code.localeCompare(b.code));
  order.forEach((r, i) => { r.rank = i + 1; });
  rows.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.code.localeCompare(b.code));
  return { rows, n, median: med, weights };
}

export interface Robust { sets: { weights: Weights; top: string[]; rank: Record<string, number> }[]; /** 名次在各組權重之間不一樣的公司：實質平手 */ tied: Set<string> }

/** 穩健性檢查：五組權重各排一次；名次會變的公司標「實質平手」 */
export function robustness(pool: PoolItem[], top = 4): Robust {
  const sets = WEIGHT_SETS.map((w) => {
    const t = qmvTable(pool, w);
    const rank: Record<string, number> = {};
    for (const r of t.rows) if (r.rank !== null) rank[r.code] = r.rank;
    return { weights: w, top: t.rows.filter((r) => r.rank !== null).slice(0, top).map((r) => r.code), rank };
  });
  const tied = new Set<string>();
  for (const code of Object.keys(sets[0]?.rank ?? {})) {
    const first = sets[0].rank[code];
    if (sets.some((s) => s.rank[code] !== first)) tied.add(code);
  }
  return { sets, tied };
}

export interface HintRule { hi: number; lo: number; near: number }
export const DEFAULT_HINT_RULE: HintRule = { hi: 6.5, lo: 3.5, near: 0.2 };

/**
 * 研究提示（依序判斷，符合第一條就停；用未四捨五入的分數）。提示是問題，不是結論。
 * 1 三個都高｜2 Q、V 高而 M 低｜3 Q、M 高而 V 低｜4 Q 低 V 高｜5 Q 低 M 高｜6 M 高 V 低｜7 三個都低｜8 Q、V 高
 */
export const HINT_TEXT: Record<number, string> = {
  1: '三個分數都高：市場已經相信了什麼？還有哪一點沒有反映',
  2: '品質與估值的分數高、動能低：市場在擔心什麼？先假設是自己漏看',
  3: '品質與動能的分數高、估值低：成長對不對得起這個價格',
  4: '品質分數低、估值分數高：便宜是不是有道理',
  5: '品質分數低、動能高：基本面跟不跟得上股價',
  6: '動能分數高、估值低：這個價格已經反映了多少',
  7: '三個分數都低：研究順位往後',
  8: '品質與估值的分數都高：先查自己漏看了什麼',
};

export function hintOf(q: N, m: N, v: N, rule: HintRule = DEFAULT_HINT_RULE): { id: number | null; near: string[] } {
  if (!ok(q) || !ok(m) || !ok(v)) return { id: null, near: [] };
  const hi = (x: number) => x >= rule.hi;
  const lo = (x: number) => x <= rule.lo;
  let id: number | null = null;
  if (hi(q) && hi(m) && hi(v)) id = 1;
  else if (hi(q) && hi(v) && lo(m)) id = 2;
  else if (hi(q) && hi(m) && lo(v)) id = 3;
  else if (lo(q) && hi(v)) id = 4;
  else if (lo(q) && hi(m)) id = 5;
  else if (hi(m) && lo(v)) id = 6;
  else if (lo(q) && lo(m) && lo(v)) id = 7;
  else if (hi(q) && hi(v)) id = 8;
  // 差一點沒過門檻（距離門檻 near 分內）：另外標出來
  const near: string[] = [];
  for (const [g, x] of [['Q', q], ['M', m], ['V', v]] as const) {
    if (x < rule.hi && x >= rule.hi - rule.near) near.push(`${g} 接近「高」的門檻`);
    if (x > rule.lo && x <= rule.lo + rule.near) near.push(`${g} 接近「低」的門檻`);
  }
  return { id, near };
}

/** 自動產生的備註（只描述數字；方向不計分） */
export function remarks(row: QmvRow, table: QmvTable, rule: HintRule = DEFAULT_HINT_RULE): string[] {
  const out: string[] = [];
  const raw = row.raw;
  if (!raw) return out;
  if (ok(raw.roicLast) && ok(raw.roic3) && raw.roicLast !== raw.roic3) out.push(`最新一年 ROIC ${raw.roicLast > raw.roic3 ? '高於' : '低於'}三年均值`);
  if (ok(raw.abs12) && ok(raw.rel12) && raw.abs12 < 0 && raw.rel12 > 0) out.push('相對強勢但絕對為負');
  const med = table.median.roic3;
  if (ok(raw.roic3) && ok(med) && med > 0 && raw.roic3 > 2 * med) out.push('ROIC 高於名單中位數的 2 倍：分母可能偏小，診斷時檢查設備年齡');
  if (row.legs.V === 1 && !ok(row.metrics.peRel.v)) out.push('估值只有一條腿（近四季虧損，沒有本益比）');
  else if (row.legs.V === 1) out.push('估值只有一條腿');
  if (row.legs.Q === 1) out.push('品質只有一條腿');
  if (row.legs.M === 1) out.push('動能只有一條腿');
  const fs = row.metrics.fcfYield.score;
  if (ok(fs) && fs <= rule.lo && ok(raw.capexRev) && ok(raw.capexRevMed5) && raw.capexRev > raw.capexRevMed5) out.push('自由現金流殖利率偏低，資本支出占營收高於自身 5 年中位數：可能在擴產');
  return out;
}

/** 12-1M 扣掉類股＝個股相對報酬 − 所屬類股同期相對報酬（刻意做粗的減法） */
export const momentumNet = (stockRel: N, sectorRel: N): number | null => (ok(stockRel) && ok(sectorRel) ? stockRel - sectorRel : null);

/** 動能高分的公司有半數以上在同一個類股 → 這幾家的動能是同一陣風；回傳那個類股與代號 */
export function sameWindMomentum(rows: QmvRow[], rule: HintRule = DEFAULT_HINT_RULE): { sector: string; codes: string[] } | null {
  const high = rows.filter((r) => ok(r.m) && r.m >= rule.hi);
  if (high.length < 2) return null;
  const by = new Map<string, string[]>();
  for (const r of high) if (r.sector) by.set(r.sector, [...(by.get(r.sector) ?? []), r.code]);
  const top = [...by.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  return top && top[1].length >= 2 && top[1].length >= high.length / 2 ? { sector: top[0], codes: top[1] } : null;
}
