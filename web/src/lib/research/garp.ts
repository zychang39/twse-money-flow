/**
 * 成長對不對得起價格（2026-12-27，M1；METHODOLOGY §4.12.8）。純函式，可測。
 * 跟 pipeline/derive/garp.py 同一套公式與規則：共用設定 config/garp.yml、驗收數字 tests/fixtures/golden/garp_example.json。
 * 三層（資產、護城河、成長）、三個成長率（付了多少、做到多少、養得起多少）、三項判定；沒有數字就寫原因，不估。
 */
import cfg from '../../../../config/garp.yml';
import { type DiagModel } from './diag';
import { cagr, incremental, investedCapital, nopatOf } from './roic';
import { type N, ok } from './score';
import { p0, p1 } from './text';
import type { ResearchStock } from './types';

export interface Assume { k: number; years: number; g2: number; r2: number; altR1: number }
interface GarpCfg {
  assume: { k: number; years: number; g2: number; r2: number; alt_r1: number };
  verdict: { near: number; organic_share: number };
  growth_years: number; max_hold_years: number; acq_rev: number; cycle_years: number; margin_range: number; cycle_swing: number; cycle_min_years: number;
}
export const GARP = cfg as unknown as GarpCfg;
export const DEFAULT_ASSUME: Assume = { k: GARP.assume.k, years: GARP.assume.years, g2: GARP.assume.g2, r2: GARP.assume.r2, altR1: GARP.assume.alt_r1 };

// ---------------------------------------------------------------- 公式

/** 兩段式價值：前 n 年成長 g1（再投資率 g1 ÷ r1），之後永遠成長 g2（再投資率 g2 ÷ r2），用 k 折現 */
export function twoStage(nopat: number, g1: number, r1: number, n: number, a: Assume): number {
  const q = (1 + g1) / (1 + a.k);
  let s = 0;
  for (let t = 1; t <= n; t++) s += q ** t;
  const tail = (nopat * (1 + g1) ** n * (1 + a.g2) * (1 - a.g2 / a.r2)) / (a.k - a.g2);
  return nopat * (1 - g1 / r1) * s + tail / (1 + a.k) ** n;
}

export interface Implied { g: number | null; /** 再高的成長也撐不起現在的價格 */ over: boolean }
/** 十年隱含成長：找最小的 g1 讓價值等於企業價值 */
export function impliedTen(ev: N, nopat: N, r1: N, a: Assume): Implied {
  const none: Implied = { g: null, over: false };
  if (!ok(ev) || !ok(nopat) || !ok(r1) || ev <= 0 || nopat <= 0 || r1 <= 0 || a.k <= a.g2 || a.r2 <= a.g2) return none;
  const lo = -0.5; const hi = Math.min(r1, 1); const steps = 300;
  const f = (g: number) => twoStage(nopat, g, r1, a.years, a) >= ev;
  if (f(lo)) return none;
  let prev = lo;
  for (let i = 1; i <= steps; i++) {
    const g = lo + ((hi - lo) * i) / steps;
    if (f(g)) {
      let x = prev; let y = g;
      for (let k = 0; k < 80; k++) { const mid = (x + y) / 2; if (f(mid)) y = mid; else x = mid; }
      return { g: (x + y) / 2, over: false };
    }
    prev = g;
  }
  return { g: null, over: true };
}

/** 成長 g 要維持幾年價值才等於企業價值：0＝不需要、Infinity＝limit 年還不夠、null＝不比長期成長高或缺數字 */
export function holdYears(ev: N, nopat: N, g: N, r1: N, a: Assume, limit = GARP.max_hold_years): number | null {
  if (!ok(ev) || !ok(nopat) || !ok(g) || !ok(r1) || nopat <= 0 || r1 <= 0 || g <= a.g2) return null;
  let prev = twoStage(nopat, g, r1, 0, a);
  if (prev >= ev) return 0;
  for (let n = 1; n <= limit; n++) {
    const cur = twoStage(nopat, g, r1, n, a);
    if (cur >= ev) return n - 1 + (ev - prev) / (cur - prev);
    prev = cur;
  }
  return Infinity;
}

export interface Layers { asset: number; moat: number; growth: number }
/** 三層占企業價值的比例（可以是負的：護城河為負＝賺不到資本成本；成長為負＝價格低於不成長的價值） */
export function layersOf(ev: N, ic: N, nopat: N, k: number): Layers | null {
  if (!ok(ev) || !ok(ic) || !ok(nopat) || ev <= 0) return null;
  const epv = nopat / k;
  return { asset: ic / ev, moat: (epv - ic) / ev, growth: (ev - epv) / ev };
}

// ---------------------------------------------------------------- 判定

export type GV = 'yes' | 'near' | 'no' | 'na';
export const GV_TEXT: Record<GV, string> = { yes: '過', near: '邊界', no: '不過', na: '資料不足' };

/** 一、付的沒有超過做到的。拆不出有機成長時，總成長是上限：連總成長都不到才能判定不過 */
export function verdictPaid(lo: number | null, hi: number | null, over: boolean, organic: N, total: N, near: number): GV {
  if (lo === null) return over && (ok(organic) || ok(total)) ? 'no' : 'na';
  const top = over || hi === null ? Infinity : hi;
  if (ok(organic)) return top <= organic - near ? 'yes' : lo > organic + near ? 'no' : 'near';
  return ok(total) && lo > total + near ? 'no' : 'na';
}
/** 二、做到的沒有超過養得起的。noCapital＝投入資本沒有增加：成長沒有用到外部資金 */
export function verdictAfford(organic: N, total: N, sustain: N, noCapital: boolean): GV {
  if (noCapital) return ok(organic) || ok(total) ? 'yes' : 'na';
  if (!ok(sustain)) return 'na';
  if (ok(organic)) return organic <= sustain ? 'yes' : 'no';
  return ok(total) && total <= sustain ? 'yes' : 'na';
}
/** 三、成長的品質：有機占總成長七成以上，而且低效擴張旗標沒亮 */
export function verdictQuality(organic: N, total: N, flag: boolean | null, share: number): GV {
  if (ok(total) && total <= 0) return 'na';
  if (flag) return 'no';
  if (!ok(organic) || !ok(total)) return 'na';
  if (organic / total < share) return 'no';
  return flag === null ? 'na' : 'yes';
}

// ---------------------------------------------------------------- 一家公司

export interface GarpInputs {
  ev: number | null; ic: number | null;
  nopat: number | null;
  /** latest＝最新年度；cycle＝近年平均 NOPAT 率 × 最新營收（景氣循環型） */
  nopatKind: 'latest' | 'cycle';
  nopatLatest: number | null;
  /** 前十年新資本的報酬：最新年度不含商譽的 ROIC（主表沒有單獨列商譽時用標準化 ROIC） */
  r1: number | null; r1Kind: 'ex_goodwill' | 'std';
  total: number | null; organic: number | null;
  /** none＝期間沒有併購；acq＝含併購、拆不出來；unknown＝財報補抓中；manual＝自己查了手填 */
  organicKind: 'none' | 'acq' | 'unknown' | 'manual' | null;
  /** 期間內併購支出合計（百萬元） */
  acq: number | null;
  sustain: number | null; incr: number | null; reinvest: number | null; noCapital: boolean;
  flag: boolean | null;
  why: Partial<Record<'all' | 'ev' | 'paid' | 'organic' | 'sustain', string>>;
  /** 研發資本化口徑的三層（無形資產密集型才有） */
  rd: { ic: number; nopat: number } | null;
}

/** 營業利益率高低差夠大，而且來回過：一路變好或一路變差不是循環，用平均反而失真 */
export function isCyclical(xs: number[]): boolean {
  if (xs.length < GARP.cycle_min_years) return false;
  const span = Math.max(...xs) - Math.min(...xs);
  let lo = xs[0]; let hi = xs[0]; let up = 0; let down = 0;
  for (const x of xs) { lo = Math.min(lo, x); hi = Math.max(hi, x); up = Math.max(up, x - lo); down = Math.max(down, hi - x); }
  return span >= GARP.margin_range && Math.min(up, down) >= span * GARP.cycle_swing;
}

/** 由診斷卡的模型組成計算要的數字；缺的寫原因 */
export function garpInputs(stock: ResearchStock, m: DiagModel, manualOrganic?: number | null): GarpInputs {
  const pt = m.latest;
  const out: GarpInputs = {
    ev: m.ev, ic: pt?.ic ?? null, nopat: pt?.nopat ?? null, nopatKind: 'latest', nopatLatest: pt?.nopat ?? null, r1: null, r1Kind: 'std',
    total: null, organic: null, organicKind: null, acq: null, sustain: null, incr: null, reinvest: null, noCapital: false, flag: m.flag.on, why: {}, rd: null,
  };
  if (!pt) { out.why.all = '沒有可以計算 ROIC 的完整年度財報'; return out; }
  if (!ok(m.ev)) out.why.ev = '缺市值、有息負債或現金';
  const at = (y: number) => m.series.find((p) => p.y === y);
  const margins = m.years.slice(-GARP.cycle_years).map((y) => (ok(y.oi) && ok(y.rev) && y.rev > 0 ? y.oi / y.rev : null)).filter(ok);
  if (m.cyclical && isCyclical(margins) && ok(pt.rev)) {
    const ms = m.series.slice(-GARP.cycle_years).map((p) => p.margin).filter(ok);
    if (ms.length) { out.nopat = (ms.reduce((a, b) => a + b, 0) / ms.length) * pt.rev; out.nopatKind = 'cycle'; }
  }
  if (!ok(out.nopat) || out.nopat <= 0) out.why.paid = '獲利能力不是正數，算不出價格要求的成長';
  const exg = m.versions.find((v) => v.key === 'ex_goodwill');
  if (exg?.applies && ok(exg.roic)) { out.r1 = exg.roic; out.r1Kind = 'ex_goodwill'; } else out.r1 = pt.roic;
  const n = GARP.growth_years;
  out.total = cagr(at(pt.y - n)?.rev, pt.rev, n);
  if (out.total === null) out.why.organic = `缺 ${n} 年前或最新年度的營收`;
  else {
    const xs = m.years.filter((y) => y.y > pt.y - n && y.y <= pt.y).map((y) => y.acq);
    if (xs.length < n || xs.some((x) => !ok(x))) { out.organicKind = 'unknown'; out.why.organic = '資料補抓中：還不知道期間內有沒有併購'; }
    else {
      out.acq = (xs as number[]).reduce((a, b) => a + b, 0);
      if (out.acq / (pt.rev as number) >= GARP.acq_rev) { out.organicKind = 'acq'; out.why.organic = '期間內有併購支出，報表拆不出併購貢獻'; }
      else { out.organicKind = 'none'; out.organic = out.total; }
    }
  }
  if (ok(manualOrganic)) { out.organic = manualOrganic; out.organicKind = 'manual'; delete out.why.organic; }
  // 養得起多少＝增量 ROIC × 再投資率（資本比獲利早一年）
  const inc = incremental(m.series, n);
  const span = Array.from({ length: n }, (_, i) => at(pt.y - n + i));
  const earned = span.every((p) => ok(p?.nopat)) ? span.reduce((a, p) => a + (p!.nopat as number), 0) : null;
  if (inc.dIc === null || inc.dNopat === null) out.why.sustain = `投入資本或獲利不足連續 ${n + 2} 年`;
  else if (inc.dIc <= 0) { out.noCapital = true; out.why.sustain = '投入資本沒有增加，成長沒有用到新的資金'; }
  else if (earned === null || earned <= 0) out.why.sustain = '同期稅後營業利益合計不是正數，算不出再投資率';
  else { out.incr = inc.value; out.reinvest = inc.dIc / earned; out.sustain = (inc.value as number) * out.reinvest; }
  if (m.intangible) {
    const i = m.years.findIndex((y) => y.y === pt.y);
    const ic = investedCapital(m.years, i, { key: 'rd_cap' });
    const np = nopatOf(m.years, i, { key: 'rd_cap' }).nopat;
    if (ok(ic) && ok(np)) out.rd = { ic, nopat: np };
  }
  void stock;
  return out;
}

export interface PaidRow { key: 'base' | 'alt_r1' | 'fade'; label: string; r1: number | null; r2: number; g: number | null; over: boolean; years: number | null }
export interface GarpResult {
  assume: Assume;
  layers: Layers | null; rdLayers: Layers | null;
  paid: PaidRow[];
  lo: number | null; hi: number | null; over: boolean;
  /** 照現在的成長要維持幾年：[最少, 最多]；最多是 null＝超過上限 */
  years: [number, number | null] | null;
  verdicts: { paid: GV; afford: GV; quality: GV };
}

export function garp(x: GarpInputs, a: Assume = DEFAULT_ASSUME): GarpResult {
  const sets: { key: PaidRow['key']; label: string; r1: number | null; a: Assume }[] = [
    { key: 'base', label: `新資本賺 ${p1(x.r1)}`, r1: x.r1, a },
    { key: 'alt_r1', label: `新資本只賺 ${p1(a.altR1)}`, r1: a.altR1, a },
    { key: 'fade', label: `${a.years} 年後優勢消失`, r1: x.r1, a: { ...a, r2: a.k } },
  ];
  const actual = x.organic ?? x.total;
  const paid = sets.map((s) => ({ key: s.key, label: s.label, r1: s.r1, r2: s.a.r2, ...impliedTen(x.ev, x.nopat, s.r1, s.a), years: holdYears(x.ev, x.nopat, actual, s.r1, s.a) }));
  const gs = paid.map((p) => p.g).filter(ok);
  const lo = gs.length ? Math.min(...gs) : null; const hi = gs.length ? Math.max(...gs) : null;
  const over = paid.some((p) => p.over);
  const ys = paid.map((p) => p.years).filter((y): y is number => y !== null);
  const first = ys.length ? Math.min(...ys) : null; const top = ys.length ? Math.max(...ys) : null;
  const v = GARP.verdict;
  return {
    assume: a,
    layers: layersOf(x.ev, x.ic, x.nopat, a.k),
    rdLayers: x.rd ? layersOf(x.ev, x.rd.ic, x.rd.nopat, a.k) : null,
    paid, lo, hi, over,
    years: first === null || top === null ? null : [Number.isFinite(first) ? Math.floor(first) : GARP.max_hold_years, Number.isFinite(top) ? Math.floor(top + 0.5) : null],
    verdicts: {
      paid: verdictPaid(lo, hi, over, x.organic, x.total, v.near),
      afford: verdictAfford(x.organic, x.total, x.sustain, x.noCapital),
      quality: verdictQuality(x.organic, x.total, x.flag, v.organic_share),
    },
  };
}

// ---------------------------------------------------------------- 使用者自己的假設與判定（存在 research.growth[代號]）

export type GarpKey = 'paid' | 'afford' | 'quality';
export interface GrowthMine {
  /** 換掉的假設（沒換的用預設）；看到結果之後不回頭改，所以改一次就留下理由與日期 */
  assume?: Partial<Assume> & { r1?: number };
  why?: string; at?: string;
  mine?: Partial<Record<GarpKey, { v: GV; why: string }>>;
}
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
/** 存檔讀回來的內容補齊、丟掉不認得的值 */
export function normGrowth(raw: unknown): GrowthMine {
  const r = (raw && typeof raw === 'object' ? raw : {}) as GrowthMine;
  const a = (r.assume ?? {}) as Record<string, unknown>;
  const assume = Object.fromEntries((['k', 'years', 'g2', 'r2', 'altR1', 'r1'] as const).flatMap((k) => { const v = num(a[k]); return v === undefined ? [] : [[k, v]]; }));
  const mine = Object.fromEntries((['paid', 'afford', 'quality'] as const).flatMap((k) => { const m = r.mine?.[k]; return m && m.v in GV_TEXT && typeof m.why === 'string' ? [[k, m]] : []; }));
  return {
    ...(Object.keys(assume).length ? { assume } : {}),
    ...(typeof r.why === 'string' && r.why ? { why: r.why } : {}), ...(typeof r.at === 'string' ? { at: r.at } : {}),
    ...(Object.keys(mine).length ? { mine } : {}),
  };
}
/** 假設填錯的原因；沒有問題 → null */
export function assumeIssue(a: Assume & { r1: N }): string | null {
  if (!(a.k > 0) || a.k > 0.3) return '資本成本要在 0–30% 之間';
  if (a.g2 >= a.k) return `${a.years} 年後的成長率要低於資本成本`;
  if (a.r2 <= a.g2) return `${a.years} 年後新資本的報酬要高於那時的成長率`;
  if (!ok(a.r1) || a.r1 <= 0) return '前段新資本的報酬要大於 0';
  if (!Number.isInteger(a.years) || a.years < 1 || a.years > 30) return '高成長的年數填 1–30 的整數';
  return null;
}
/** 用使用者的假設重算一次；沒有換過 → null（畫面把兩個結果並排，兩個都留著） */
export function garpMine(x: GarpInputs, g: GrowthMine): GarpResult | null {
  if (!g.assume || !Object.keys(g.assume).length) return null;
  const { r1, ...rest } = g.assume;
  const a = { ...DEFAULT_ASSUME, ...rest };
  return assumeIssue({ ...a, r1: r1 ?? x.r1 }) ? null : garp({ ...x, r1: r1 ?? x.r1 }, a);
}

// ---------------------------------------------------------------- 全市場一份（research/garp.json）

export interface GarpFile { date: string; columns: string[]; rows: unknown[][]; reasons: string[]; assume: Record<string, number>; coverage: { implied: number; total: number } }
export interface GarpRow {
  code: string; fin: boolean; asset: number | null; moat: number | null; growth: number | null; lo: number | null; hi: number | null; over: boolean | null;
  total: number | null; organic: number | null; organicKind: GarpInputs['organicKind']; sustain: number | null; noCapital: boolean | null;
  yearsLo: number | null; yearsHi: number | null; nopatKind: GarpInputs['nopatKind'] | null; v1: GV | null; v2: GV | null; v3: GV | null; why: Record<string, number>;
}
export function garpRows(f: GarpFile | null | undefined): Map<string, GarpRow> {
  if (!f) return new Map();
  return new Map(f.rows.map((r) => { const o = Object.fromEntries(f.columns.map((c, i) => [c, r[i]])) as unknown as GarpRow; return [o.code, o] as const; }));
}
/** 一列的付了多少（跟 paidText 同一個寫法） */
export const rowPaid = (r: GarpRow): string | null => paidText({ lo: r.lo, hi: r.hi, over: !!r.over });

// ---------------------------------------------------------------- 文字

/** 付了多少（數值欄用的短寫）：「5.6%–7.7%」「至少 14.6%」「撐不起」；算不出來 → null。完整句子用 paidPhrase */
export function paidText(r: Pick<GarpResult, 'lo' | 'hi' | 'over'>): string | null {
  if (r.lo === null) return r.over ? '撐不起' : null;
  if (r.over) return `至少 ${p1(r.lo)}`;
  return r.hi !== null && r.hi - r.lo >= 0.0005 ? `${p1(r.lo)}–${p1(r.hi)}` : p1(r.lo);
}
/** 「價格要求 5.6%–7.7%」「價格要求至少 14.6%」「再高的成長也撐不起現在的價格」 */
export function paidPhrase(r: Pick<GarpResult, 'lo' | 'hi' | 'over'>): string {
  const t = paidText(r);
  return !t ? '算不出價格要求的成長' : /^\d|^−/.test(t) ? `價格要求 ${t}` : t.startsWith('至少') ? `價格要求${t}` : '再高的成長也撐不起現在的價格';
}

/** 「資產 40%、護城河 27%、成長 33%」 */
export const layerText = (l: Layers): string => `資產 ${p0(l.asset)}、護城河 ${p0(l.moat)}、成長 ${p0(l.growth)}`;
/** 做到多少的標籤 */
export const ORGANIC_NOTE: Record<NonNullable<GarpInputs['organicKind']>, string> = {
  none: '期間沒有併購支出，總成長就是有機成長（未扣匯率）',
  acq: '含併購：總成長不能當成有機成長',
  unknown: '資料補抓中：還不知道期間內有沒有併購',
  manual: '你查到的有機成長',
};
export function yearsText(r: GarpResult): string | null {
  if (!r.years) return null;
  const [a, b] = r.years;
  if (b === null) return a >= GARP.max_hold_years ? `超過 ${GARP.max_hold_years} 年` : `${a} 年到超過 ${GARP.max_hold_years} 年`;
  if (b === 0) return '不需要高成長';
  return a >= b ? `約 ${b} 年` : `${a}–${b} 年`;
}
