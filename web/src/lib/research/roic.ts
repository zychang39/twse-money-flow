/**
 * 研究流程第一階段 › ④ 診斷：標準化 ROIC 與診斷卡的全部計算。純函式，可測。
 * 方法來源：Freddy《法人級選股實戰》第 5 則（只取方法，說明自己寫）。定義見 docs/METHODOLOGY.md §4.12.6。
 * pipeline 用同一口徑（pipeline/derive/research.py）；兩邊共用驗收數字 tests/fixtures/golden/research_m1.json。
 *
 * 標準化口徑（全站唯一）：
 *   NOPAT＝營業利益 ×（1 − 有效稅率）；有效稅率＝所得稅費用 ÷ 稅前淨利（稅前淨利 ≤ 0 或稅率不在 0–40% → 近 5 年有效稅率中位數，並註記）
 *   年底投入資本＝股東權益（含非控制權益）＋有息負債 − 超額現金；超額現金＝max(0, 現金及約當現金＋流動金融資產 − 營收 × 2%)
 *   ROIC＝NOPAT ÷（年初與年底投入資本的平均）
 * 只呈現計算與證據；缺資料時回傳 null（畫面寫「資料不足」），絕不補估計值。
 */
import { type N, ok } from './score';

/** 一個會計年度的科目（pipeline research/{code}.json 的 years；金額單位相同即可，預設百萬元） */
export interface FinYear {
  y: number;
  rev: N; gp: N; oi: N; pretax: N; tax: N;
  /** 折舊＋攤銷 */
  da: N;
  rd: N; sell: N;
  cash: N; fin_cur: N;
  /** 有息負債：短期借款＋應付短期票券＋一年內到期長期負債＋應付公司債＋長期借款（不含租賃負債） */
  debt: N;
  /** 租賃負債（流動＋非流動） */
  lease: N;
  /** 商譽（含併購取得的無形資產；報表主表沒有單獨列商譽時為 null） */
  goodwill: N;
  intang: N;
  /** 不動產、廠房及設備：淨額、毛額、累計折舊、未完工程及待驗設備（後三項在附註，抓不到為 null） */
  ppe: N; ppe_gross: N; acc_dep: N; cip: N;
  /** 股東權益（含非控制權益） */
  equity: N;
  ocf: N; capex: N;
  /** Vincent 選股另外用（解析版本 2 以後的財報才有部分欄位）：歸屬母公司淨利與權益、每股盈餘、應收、存貨、關係人其他應收款、
   *  普通股股本、發放現金股利、買回庫藏股、現金增資、併購支出 */
  ni?: N; eqp?: N; eps?: N; rec?: N; inv?: N; rel_recv?: N; capital?: N; div_paid?: N; buyback?: N; issue?: N; acq?: N;
}

export interface RoicRule {
  /** 營運所需現金＝營收的這個比例（其餘算超額現金） */
  opCashPct: number;
  taxMin: number; taxMax: number;
  /** 稅率不合理時取近幾年的中位數 */
  taxYears: number;
  /** 研發資本化的攤銷年數 */
  rdYears: number;
}
export const DEFAULT_ROIC_RULE: RoicRule = { opCashPct: 0.02, taxMin: 0, taxMax: 0.4, taxYears: 5, rdYears: 5 };

const med = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** 單一年度的有效稅率（不合理 → null） */
export function rawTaxRate(y: Pick<FinYear, 'pretax' | 'tax'>, rule: RoicRule = DEFAULT_ROIC_RULE): number | null {
  if (!ok(y.pretax) || !ok(y.tax) || y.pretax <= 0) return null;
  const r = y.tax / y.pretax;
  return r >= rule.taxMin && r <= rule.taxMax ? r : null;
}

/** 用來算 NOPAT 的稅率：當年有效稅率；不合理時改用到當年為止近 5 年（含當年）合理稅率的中位數，並標 fallback */
export function taxRateOf(years: FinYear[], i: number, rule: RoicRule = DEFAULT_ROIC_RULE): { rate: number | null; fallback: boolean } {
  const own = rawTaxRate(years[i], rule);
  if (own !== null) return { rate: own, fallback: false };
  const pool = years.slice(Math.max(0, i - rule.taxYears + 1), i + 1).map((y) => rawTaxRate(y, rule)).filter(ok);
  return { rate: med(pool), fallback: true };
}

/** 超額現金＝max(0, 現金及約當現金＋流動金融資產 − 營收 × 2%)；現金或營收缺 → null（流動金融資產缺當 0 會低估，所以也要有） */
export function excessCash(y: Pick<FinYear, 'cash' | 'fin_cur' | 'rev'>, rule: RoicRule = DEFAULT_ROIC_RULE): number | null {
  if (!ok(y.cash) || !ok(y.fin_cur) || !ok(y.rev)) return null;
  return Math.max(0, y.cash + y.fin_cur - y.rev * rule.opCashPct);
}

export type VersionKey = 'std' | 'no_excess' | 'ex_goodwill' | 'lease' | 'gross_ppe' | 'rd_cap' | 'ex_cip';
export const VERSION_LABEL: Record<VersionKey, string> = {
  std: '標準化',
  no_excess: '不扣超額現金',
  ex_goodwill: '不含商譽',
  lease: '加回租賃負債',
  gross_ppe: '設備用毛額',
  rd_cap: '研發資本化',
  ex_cip: '扣掉在建工程',
};

export interface VersionOpts { key: VersionKey; rdYears?: number }

/** 研發資本化：n 年直線攤銷。當年支出全數留在帳上，之後每年攤 1/n。回傳年底未攤銷餘額與當年攤銷；之前 n 年的研發不齊 → null */
export function rdCapital(years: FinYear[], i: number, n: number): { balance: number; amort: number } | null {
  if (i - n < 0) return null;
  let balance = 0; let amort = 0;
  for (let k = 0; k <= n; k++) {
    const rd = years[i - k].rd;
    if (!ok(rd)) return null;
    if (k < n) balance += rd * ((n - k) / n);
    if (k >= 1) amort += rd / n;
  }
  return { balance, amort };
}

/** 年底投入資本（各版本的分母）；需要的科目缺 → null */
export function investedCapital(years: FinYear[], i: number, v: VersionOpts = { key: 'std' }, rule: RoicRule = DEFAULT_ROIC_RULE): number | null {
  const y = years[i];
  if (!ok(y.equity) || !ok(y.debt)) return null;
  const base = y.equity + y.debt;
  if (v.key === 'no_excess') return base;
  const ex = excessCash(y, rule);
  if (ex === null) return null;
  const std = base - ex;
  switch (v.key) {
    case 'std': return std;
    case 'ex_goodwill': return ok(y.goodwill) ? std - y.goodwill : null;
    case 'lease': return ok(y.lease) ? std + y.lease : null;
    case 'gross_ppe': return ok(y.acc_dep) ? std + y.acc_dep : null;
    case 'ex_cip': return ok(y.cip) ? std - y.cip : null;
    case 'rd_cap': { const c = rdCapital(years, i, v.rdYears ?? rule.rdYears); return c ? std + c.balance : null; }
    default: return null;
  }
}

/** NOPAT（各版本的分子；只有研發資本化會動到分子：加回當年研發、減掉攤銷） */
export function nopatOf(years: FinYear[], i: number, v: VersionOpts = { key: 'std' }, rule: RoicRule = DEFAULT_ROIC_RULE): { nopat: number | null; rate: number | null; fallback: boolean } {
  const y = years[i];
  const t = taxRateOf(years, i, rule);
  if (!ok(y.oi) || t.rate === null) return { nopat: null, rate: t.rate, fallback: t.fallback };
  let nopat = y.oi * (1 - t.rate);
  if (v.key === 'rd_cap') {
    const c = rdCapital(years, i, v.rdYears ?? rule.rdYears);
    if (!c || !ok(y.rd)) return { nopat: null, rate: t.rate, fallback: t.fallback };
    nopat += y.rd - c.amort;
  }
  return { nopat, rate: t.rate, fallback: t.fallback };
}

export interface RoicPoint {
  y: number;
  nopat: number | null; taxRate: number | null; taxFallback: boolean;
  /** 年底投入資本、年初與年底的平均 */
  ic: number | null; icAvg: number | null;
  roic: number | null;
  /** NOPAT 率（NOPAT ÷ 營收）、資本週轉率（營收 ÷ 平均投入資本）：ROIC＝兩者相乘 */
  margin: number | null; turnover: number | null;
  rev: number | null;
}

/** 單一計算：NOPAT ÷（年初與年底投入資本的平均） */
export const roicOf = (nopat: N, icBegin: N, icEnd: N): number | null => {
  if (!ok(nopat) || !ok(icBegin) || !ok(icEnd)) return null;
  const a = (icBegin + icEnd) / 2;
  return a > 0 ? nopat / a : null;
};

/** 逐年的 ROIC（第一年沒有年初投入資本 → roic 為 null） */
export function roicSeries(years: FinYear[], v: VersionOpts = { key: 'std' }, rule: RoicRule = DEFAULT_ROIC_RULE): RoicPoint[] {
  const ics = years.map((_, i) => investedCapital(years, i, v, rule));
  return years.map((y, i) => {
    const n = nopatOf(years, i, v, rule);
    const ic = ics[i];
    const prev = i > 0 && years[i - 1].y === y.y - 1 ? ics[i - 1] : null;
    const icAvg = ok(ic) && ok(prev) ? (ic + prev) / 2 : null;
    const roic = ok(n.nopat) && ok(icAvg) && icAvg > 0 ? n.nopat / icAvg : null;
    const rev = ok(y.rev) ? y.rev : null;
    return {
      y: y.y, nopat: n.nopat, taxRate: n.rate, taxFallback: n.fallback, ic, icAvg, roic,
      margin: ok(n.nopat) && ok(rev) && rev > 0 ? n.nopat / rev : null,
      turnover: ok(rev) && ok(icAvg) && icAvg > 0 ? rev / icAvg : null,
      rev,
    };
  });
}

const last = <T,>(xs: T[]): T | undefined => xs[xs.length - 1];
/** 最新一年有 ROIC 的那一點 */
export const latestPoint = (s: RoicPoint[]): RoicPoint | null => [...s].reverse().find((p) => ok(p.roic)) ?? null;

/** 近 n 個會計年度的平均（要連續 n 年都有；不足 → null） */
export function meanLast(s: RoicPoint[], n: number): number | null {
  const tail = s.slice(-n);
  if (tail.length < n || tail.some((p) => !ok(p.roic))) return null;
  return avg(tail.map((p) => p.roic as number));
}

// ---------------------------------------------------------------- 生意型態

export type BizType = 'acquirer' | 'intangible' | 'cyclical' | 'rollout' | 'balance' | 'standard';
export const BIZ_LABEL: Record<BizType, string> = {
  acquirer: '併購型', intangible: '無形資產密集型', cyclical: '景氣循環型', rollout: '展店／擴點型', balance: '資產負債表型', standard: '標準型',
};
export interface TypeRule { goodwillIc: number; rdRev: number; sellRev: number; marginRange: number; cycleYears: number }
export const DEFAULT_TYPE_RULE: TypeRule = { goodwillIc: 0.2, rdRev: 0.08, sellRev: 0.15, marginRange: 0.15, cycleYears: 10 };
export interface TypeHit { type: BizType; evidence: string; value: number | null }

const pc = (v: number) => `${(v * 100).toFixed(1)}%`;

/** 自動判定的型態（每個判定附數字證據）；都不符合 → 標準型。展店型、資產負債表型無法從報表可靠判斷，由使用者手動勾選。 */
export function autoTypes(years: FinYear[], rule: TypeRule = DEFAULT_TYPE_RULE, roicRule: RoicRule = DEFAULT_ROIC_RULE): TypeHit[] {
  const out: TypeHit[] = [];
  const i = years.length - 1;
  const y = last(years);
  if (!y) return [{ type: 'standard', evidence: '沒有年度資料', value: null }];
  const ic = investedCapital(years, i, { key: 'std' }, roicRule);
  if (ok(y.goodwill) && ok(ic) && ic > 0 && y.goodwill / ic >= rule.goodwillIc) {
    out.push({ type: 'acquirer', evidence: `商譽與併購無形資產占投入資本 ${pc(y.goodwill / ic)}（門檻 ${pc(rule.goodwillIc)}）`, value: y.goodwill / ic });
  }
  if (ok(y.rev) && y.rev > 0) {
    const rd = ok(y.rd) ? y.rd / y.rev : null;
    const sell = ok(y.sell) ? y.sell / y.rev : null;
    if ((rd !== null && rd >= rule.rdRev) || (sell !== null && sell >= rule.sellRev)) {
      const parts = [rd !== null ? `研發費用占營收 ${pc(rd)}（門檻 ${pc(rule.rdRev)}）` : null, sell !== null ? `推銷費用占營收 ${pc(sell)}（門檻 ${pc(rule.sellRev)}）` : null].filter(Boolean);
      out.push({ type: 'intangible', evidence: parts.join('、'), value: rd ?? sell });
    }
  }
  const margins = years.slice(-rule.cycleYears).map((x) => (ok(x.oi) && ok(x.rev) && x.rev > 0 ? x.oi / x.rev : null)).filter(ok);
  if (margins.length >= 5) {
    const range = Math.max(...margins) - Math.min(...margins);
    if (range >= rule.marginRange) out.push({ type: 'cyclical', evidence: `近 ${margins.length} 年營業利益率最高與最低差 ${(range * 100).toFixed(1)} 個百分點（門檻 ${(rule.marginRange * 100).toFixed(0)}）`, value: range });
  }
  return out.length ? out : [{ type: 'standard', evidence: '併購、無形資產、景氣循環三項門檻都沒有達到', value: null }];
}

// ---------------------------------------------------------------- 第一問：這個數字是真的嗎

export interface VersionResult { key: VersionKey; label: string; roic: number | null; /** 跟標準化版本差幾個百分點（小數） */ delta: number | null; applies: boolean; note: string | null }

export interface CheckInput {
  /** 無形資產密集型才做研發資本化 */
  intangible: boolean;
  /** 同業的累計折舊 ÷ 固定資產毛額中位數（抓不到為 null） */
  peerAge: number | null;
  rdYears?: number;
  /** 設備老舊門檻：比同業中位數高出幾個百分點（小數）才另算毛額版 */
  ageGap?: number;
  /** 在建工程 ÷ 投入資本達這個比例才另算一版 */
  cipIc?: number;
}

/** 設備老舊程度＝累計折舊 ÷ 固定資產毛額 */
export const equipAge = (y: Pick<FinYear, 'acc_dep' | 'ppe_gross'>): number | null => (ok(y.acc_dep) && ok(y.ppe_gross) && y.ppe_gross > 0 ? y.acc_dep / y.ppe_gross : null);

/** 五項檢查（加上在建工程）：各算一版最新年度的 ROIC，跟標準化並排 */
export function checkVersions(years: FinYear[], input: CheckInput, rule: RoicRule = DEFAULT_ROIC_RULE): VersionResult[] {
  const std = latestPoint(roicSeries(years, { key: 'std' }, rule));
  const at = (key: VersionKey, rdYears?: number): number | null => {
    const s = roicSeries(years, { key, rdYears }, rule);
    const p = std ? s.find((x) => x.y === std.y) : null;
    return p?.roic ?? null;
  };
  const y = last(years);
  const i = years.length - 1;
  const mk = (key: VersionKey, applies: boolean, note: string | null, rdYears?: number): VersionResult => {
    const roic = applies ? at(key, rdYears) : null;
    return { key, label: VERSION_LABEL[key], roic, delta: ok(roic) && ok(std?.roic) ? roic - (std!.roic as number) : null, applies, note };
  };
  const out: VersionResult[] = [mk('std', true, null)];
  out.push(mk('no_excess', true, '反例：把全部現金都留在分母'));
  out.push(mk('ex_goodwill', ok(y?.goodwill), ok(y?.goodwill) ? null : '資料不足：報表主表沒有單獨列出商譽'));
  out.push(mk('lease', ok(y?.lease), ok(y?.lease) ? null : '資料不足：沒有租賃負債科目'));
  const age = y ? equipAge(y) : null;
  const gap = input.ageGap ?? 0.1;
  if (age === null) out.push(mk('gross_ppe', false, '資料不足：固定資產毛額與累計折舊在附註，尚未取得（可手動輸入）'));
  else if (input.peerAge === null) out.push(mk('gross_ppe', false, `累計折舊占毛額 ${pc(age)}；同業中位數資料不足，無法比較`));
  else if (age - input.peerAge >= gap) out.push(mk('gross_ppe', true, `累計折舊占毛額 ${pc(age)}，比同業中位數 ${pc(input.peerAge)} 高 ${((age - input.peerAge) * 100).toFixed(0)} 個百分點`));
  else out.push(mk('gross_ppe', false, `累計折舊占毛額 ${pc(age)}，同業中位數 ${pc(input.peerAge)}：沒有明顯偏高，不另算`));
  const rdN = input.rdYears ?? rule.rdYears;
  if (!input.intangible) out.push(mk('rd_cap', false, '不是無形資產密集型，不做'));
  else out.push(mk('rd_cap', true, `研發費用以 ${rdN} 年直線攤銷`, rdN));
  const ic = y ? investedCapital(years, i, { key: 'std' }, rule) : null;
  const cipTh = input.cipIc ?? 0.2;
  if (!ok(y?.cip)) out.push(mk('ex_cip', false, '資料不足：未完工程及待驗設備在附註，尚未取得（可手動輸入）'));
  else if (ok(ic) && ic > 0 && (y!.cip as number) / ic >= cipTh) out.push(mk('ex_cip', true, `未完工程占投入資本 ${pc((y!.cip as number) / ic)}`));
  else out.push(mk('ex_cip', false, ok(ic) && ic > 0 ? `未完工程占投入資本 ${pc((y!.cip as number) / ic)}，未達 ${pc(cipTh)}，不另算` : '投入資本資料不足'));
  return out;
}

/** 調整後區間（有算出來的各版本的最低到最高）、影響最大的一項 */
export function versionRange(vs: VersionResult[]): { lo: number; hi: number; top: VersionResult | null } | null {
  const have = vs.filter((v) => v.applies && ok(v.roic));
  if (!have.length) return null;
  const rs = have.map((v) => v.roic as number);
  const top = have.filter((v) => v.key !== 'std' && ok(v.delta)).sort((a, b) => Math.abs(b.delta as number) - Math.abs(a.delta as number))[0] ?? null;
  return { lo: Math.min(...rs), hi: Math.max(...rs), top };
}

// ---------------------------------------------------------------- 第二問：壞年份剩多少

export interface BadYear { n: number; mean: number | null; min: { y: number; roic: number } | null; hasTrough: boolean | null }

/** 觀察期（預設近 5 個會計年度；景氣循環型 10 年）的平均與最低年；hasTrough＝期間內有沒有營收年減的年度（景氣循環型才看） */
export function badYear(series: RoicPoint[], years: FinYear[], span: number): BadYear {
  const pts = series.slice(-span).filter((p) => ok(p.roic));
  const min = pts.length ? pts.reduce((a, b) => ((b.roic as number) < (a.roic as number) ? b : a)) : null;
  const revs = years.slice(-(span + 1));
  let trough: boolean | null = null;
  for (let k = 1; k < revs.length; k++) {
    const a = revs[k - 1].rev; const b = revs[k].rev;
    if (ok(a) && ok(b)) { trough = trough || b < a; }
  }
  return { n: pts.length, mean: avg(pts.map((p) => p.roic as number)), min: min ? { y: min.y, roic: min.roic as number } : null, hasTrough: trough };
}

/** 同業的一列（pipeline 以同一口徑算好）：roic＝年度 → 標準化 ROIC；ic3g＝三年投入資本成長率；age＝累計折舊 ÷ 毛額 */
export interface Peer { code: string; name: string; roic: Record<string, number | null>; ic3g: number | null; age: number | null; /** 最新會計年度的 NOPAT 率與資本週轉率（ROIC 樹用；舊資料沒有） */ margin?: number | null; turnover?: number | null }

/** 在一組數字裡的名次（由高到低，第一名＝1）；同值取平均名次 */
export function rankIn(value: number, all: number[]): number {
  const higher = all.filter((v) => v > value).length;
  const same = all.filter((v) => v === value).length;
  return higher + (same + 1) / 2;
}

export interface PeerPos { n: number; rank: number | null; median: number | null; /** 是否落在最低五分之一 */ bottomFifth: boolean | null }

/** 這一檔某一年在同業籃子（含自己）裡的位置；同業那一年有數字的不足 5 家 → n < 5，判定時視為資料不足 */
export function peerPosition(own: N, peers: Peer[], year: number, self: string): PeerPos {
  const others = peers.filter((p) => p.code !== self).map((p) => p.roic[String(year)]).filter(ok);
  if (!ok(own)) return { n: others.length, rank: null, median: med(others), bottomFifth: null };
  const all = [...others, own];
  const rank = rankIn(own, all);
  const cut = Math.ceil(all.length / 5);
  return { n: all.length, rank, median: med(all), bottomFifth: rank > all.length - cut };
}

/** 最低那一年是不是整個產業一起差：同業那一年的 ROIC 中位數 < 同業近 5 年各年中位數的中位數 */
export function industryWide(peers: Peer[], year: number, yearsAll: number[]): boolean | null {
  const mOf = (y: number) => med(peers.map((p) => p.roic[String(y)]).filter(ok));
  const at = mOf(year);
  const hist = yearsAll.slice(-5).map(mOf).filter(ok);
  const base = med(hist);
  return ok(at) && ok(base) ? at < base : null;
}

// ---------------------------------------------------------------- 第三問：新資本有沒有讓 ROIC 維持或上升

/** ΔROIC＝Δm × t̄＋Δt × m̄（m＝NOPAT 率、t＝週轉率；橫線＝兩期平均）：兩項相加剛好等於 ROIC 的變動 */
export function deltaSplit(m0: number, t0: number, m1: number, t1: number): { margin: number; turnover: number; total: number } {
  const margin = (m1 - m0) * ((t0 + t1) / 2);
  const turnover = (t1 - t0) * ((m0 + m1) / 2);
  return { margin, turnover, total: margin + turnover };
}

export interface Direction { from: number; to: number; dRoic: number | null; dTurnover: number | null; dMargin: number | null; icGrowth: number | null }

/** 三年方向：最新年度減三年前（年數可調） */
export function direction(series: RoicPoint[], span = 3): Direction | null {
  const b = latestPoint(series);
  if (!b) return null;
  const a = series.find((p) => p.y === b.y - span);
  if (!a) return null;
  const d = (x: N, y: N) => (ok(x) && ok(y) ? x - y : null);
  return {
    from: a.y, to: b.y, dRoic: d(b.roic, a.roic), dTurnover: d(b.turnover, a.turnover), dMargin: d(b.margin, a.margin),
    icGrowth: ok(a.ic) && ok(b.ic) && a.ic > 0 ? b.ic / a.ic - 1 : null,
  };
}

/** 逐年的變動拆解（堆疊柱用）：每一年相對前一年 */
export function yearlySplit(series: RoicPoint[]): { y: number; margin: number; turnover: number }[] {
  const out: { y: number; margin: number; turnover: number }[] = [];
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1]; const b = series[i];
    if (ok(a.margin) && ok(a.turnover) && ok(b.margin) && ok(b.turnover) && b.y === a.y + 1) {
      const s = deltaSplit(a.margin, a.turnover, b.margin, b.turnover);
      out.push({ y: b.y, margin: s.margin, turnover: s.turnover });
    }
  }
  return out;
}

export interface ExpansionFlag { on: boolean | null; icRank: number | null; n: number; cut: number; icGrowth: number | null; dRoic: number | null }

/**
 * 低效擴張旗標：三年投入資本成長率落在同業籃子最快的 30%（名次 ≤ ceil(0.3 × 家數)）且三年 ΔROIC < 0，兩者都成立才亮。
 * 同業（含自己）不足 5 家或自己缺數字 → on＝null（資料不足）。
 */
export function expansionFlag(dir: Direction | null, peers: Peer[], self: string, share = 0.3): ExpansionFlag {
  const others = peers.filter((p) => p.code !== self).map((p) => p.ic3g).filter(ok);
  const g = dir?.icGrowth ?? null;
  const n = others.length + (ok(g) ? 1 : 0);
  const cut = Math.ceil(share * n);
  if (!dir || !ok(g) || !ok(dir.dRoic) || n < 5) return { on: null, icRank: null, n, cut, icGrowth: g, dRoic: dir?.dRoic ?? null };
  const icRank = rankIn(g, [...others, g]);
  return { on: icRank <= cut && dir.dRoic < 0, icRank, n, cut, icGrowth: g, dRoic: dir.dRoic };
}

/** 增量 ROIC 的單一計算：ΔNOPAT ÷ Δ投入資本 */
export const incrementalOf = (nopatFrom: N, nopatTo: N, icFrom: N, icTo: N): number | null => {
  if (!ok(nopatFrom) || !ok(nopatTo) || !ok(icFrom) || !ok(icTo)) return null;
  const d = icTo - icFrom;
  return d > 0 ? (nopatTo - nopatFrom) / d : null;
};

export type IncrType = 'A' | 'B' | 'C';
export interface Incremental { type: IncrType | null; dNopat: number | null; dIc: number | null; value: number | null; /** 不留一年落差的算法（對照用） */ noLag: number | null; span: [number, number] | null }

/**
 * 增量 ROIC：(NOPAT_t − NOPAT_{t−3}) ÷ (IC_{t−1} − IC_{t−4})，資本比獲利早一年。只分型態，不排名、不跟資本成本比、不進任何判定：
 * A 資本增加｜B 資本沒增加、NOPAT 增加｜C 兩者都沒增加。
 */
export function incremental(series: RoicPoint[], span = 3): Incremental {
  const t = latestPoint(series);
  const at = (y: number) => series.find((p) => p.y === y);
  if (!t) return { type: null, dNopat: null, dIc: null, value: null, noLag: null, span: null };
  const n0 = at(t.y - span); const c1 = at(t.y - 1); const c4 = at(t.y - span - 1);
  const dNopat = ok(t.nopat) && ok(n0?.nopat) ? t.nopat - (n0!.nopat as number) : null;
  const dIc = ok(c1?.ic) && ok(c4?.ic) ? (c1!.ic as number) - (c4!.ic as number) : null;
  const type: IncrType | null = dNopat === null || dIc === null ? null : dIc > 0 ? 'A' : dNopat > 0 ? 'B' : 'C';
  return {
    type, dNopat, dIc,
    value: type === 'A' ? (dNopat as number) / (dIc as number) : null,
    noLag: incrementalOf(n0?.nopat, t.nopat, n0?.ic, t.ic),
    span: [t.y - span, t.y],
  };
}

/** 大型併購年度：商譽年增額 ≥ 期初投入資本的 10% */
export function mergerYears(years: FinYear[], share = 0.1, rule: RoicRule = DEFAULT_ROIC_RULE): number[] {
  const out: number[] = [];
  for (let i = 1; i < years.length; i++) {
    const a = years[i - 1]; const b = years[i];
    const ic0 = investedCapital(years, i - 1, { key: 'std' }, rule);
    if (ok(a.goodwill) && ok(b.goodwill) && ok(ic0) && ic0 > 0 && (b.goodwill - a.goodwill) / ic0 >= share) out.push(b.y);
  }
  return out;
}

// ---------------------------------------------------------------- 第四問：門檻反推與價格

export interface Reverse { nopat: number; oi: number; /** 營業利益率不變時需要的營收 */ rev: number | null; /** 營收不變時需要的營業利益率 */ opMargin: number | null }

/** 門檻反推：需要的 NOPAT＝門檻 × 投入資本；÷（1 − 稅率）＝需要的營業利益；再換算成營收或營業利益率 */
export function reverseThreshold(ic: N, threshold: N, taxRate: N, opMargin: N, rev: N): Reverse | null {
  if (!ok(ic) || !ok(threshold) || !ok(taxRate) || taxRate >= 1) return null;
  const nopat = threshold * ic;
  const oi = nopat / (1 - taxRate);
  return { nopat, oi, rev: ok(opMargin) && opMargin > 0 ? oi / opMargin : null, opMargin: ok(rev) && rev > 0 ? oi / rev : null };
}

/**
 * 隱含長期成長率 g：EV＝NOPAT ×（1＋g）×（1 − g ÷ RONIC）÷（r − g），數值求解（二分法）。
 * 解不存在（例：價格低於零成長的價值、RONIC ≤ 0）→ null。
 */
export function impliedGrowth(ev: N, nopat: N, r: N, ronic: N): number | null {
  if (!ok(ev) || !ok(nopat) || !ok(r) || !ok(ronic) || ev <= 0 || nopat <= 0 || ronic <= 0 || r <= 0) return null;
  const f = (g: number) => (nopat * (1 + g) * (1 - g / ronic)) / (r - g) - ev;
  let lo = -0.5;
  let hi = Math.min(r, ronic) - 1e-9;
  if (!(f(lo) < 0 && f(hi) > 0)) return null;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

/** 企業價值＝市值＋淨負債（有息負債＋租賃負債 − 現金及約當現金；與 QMV 的淨負債同一口徑） */
export const enterpriseValue = (mcap: N, debt: N, lease: N, cash: N): number | null => (ok(mcap) && ok(debt) && ok(cash) ? mcap + debt + (ok(lease) ? lease : 0) - cash : null);

/** 年複合成長率 */
export const cagr = (from: N, to: N, years: number): number | null => (ok(from) && ok(to) && from > 0 && to > 0 && years > 0 ? (to / from) ** (1 / years) - 1 : null);

// ---------------------------------------------------------------- 三項規則判定

export type Verdict = 'yes' | 'watch' | 'no' | 'na';
export const VERDICT_TEXT: Record<Verdict, string> = { yes: '是', watch: '留意', no: '否', na: '資料不足' };

/** 一、水準過底線：標準化 ROIC ≥ 同業籃子中位數，且不在最低五分之一 */
export function verdictLevel(own: N, pos: PeerPos): Verdict {
  if (!ok(own) || !ok(pos.median) || pos.bottomFifth === null || pos.n < 5) return 'na';
  return own >= pos.median && !pos.bottomFifth ? 'yes' : 'no';
}
/** 二、方向向上：三年 ΔROIC 與 Δ週轉率都 ≥ 0 → 是；一正一負 → 留意；都 < 0 → 否 */
export function verdictDirection(dir: Direction | null): Verdict {
  if (!dir || !ok(dir.dRoic) || !ok(dir.dTurnover)) return 'na';
  const a = dir.dRoic >= 0; const b = dir.dTurnover >= 0;
  return a && b ? 'yes' : a || b ? 'watch' : 'no';
}
/** 三、沒有低效擴張：旗標沒亮 → 是 */
export const verdictExpansion = (flag: ExpansionFlag): Verdict => (flag.on === null ? 'na' : flag.on ? 'no' : 'yes');

export interface Breaker { metric: 'turnover' | 'roic_vs_peer' | 'roic'; op: '<' | '>='; value: number; text: string }

/** 推翻條件的草稿（帶數字；使用者確認或改寫後才算完成） */
export function breakerDrafts(p: RoicPoint | null, pos: PeerPos, dir: Direction | null, goodwillVersion = false): Breaker[] {
  const out: Breaker[] = [];
  if (p && ok(p.turnover) && dir && ok(dir.dTurnover)) {
    const target = dir.dTurnover < 0 ? p.turnover - dir.dTurnover : p.turnover;
    out.push({ metric: 'turnover', op: '<', value: Number(target.toFixed(2)), text: `${goodwillVersion ? '含商譽' : ''}資本週轉率兩年內沒有${dir.dTurnover < 0 ? '回到' : '維持在'} ${target.toFixed(2)} 次以上` });
  }
  if (p && ok(p.roic) && ok(pos.median)) {
    out.push({ metric: 'roic_vs_peer', op: '<', value: Number((pos.median * 100).toFixed(1)), text: `標準化 ROIC 掉到同業中位數 ${(pos.median * 100).toFixed(1)}% 以下` });
  }
  if (p && ok(p.roic)) {
    const floor = p.roic * 0.8;
    out.push({ metric: 'roic', op: '<', value: Number((floor * 100).toFixed(1)), text: `標準化 ROIC 掉到 ${(floor * 100).toFixed(1)}% 以下（目前的八成）` });
  }
  return out;
}

/** 推翻條件有沒有被碰到（每季以最新數字檢查）；缺值不算碰到 */
export function breakerHit(b: Pick<Breaker, 'metric' | 'op' | 'value'>, now: { turnover: N; roic: N }): boolean | null {
  const v = b.metric === 'turnover' ? now.turnover : ok(now.roic) ? now.roic * 100 : null;
  if (!ok(v)) return null;
  return b.op === '<' ? v < b.value : v >= b.value;
}

// ---------------------------------------------------------------- 誤用檢查

export interface MisuseItem { id: string; ok: boolean; text: string }

export function misuseChecks(a: { nYears: number; peerLevel: 'fine' | 'official' | 'none'; peerCross: boolean; excessDone: boolean; intangible: boolean; rdDone: boolean; usedIncremental: boolean; asOf: string | null }): MisuseItem[] {
  return [
    { id: 'single', ok: a.nYears >= 5, text: a.nYears >= 5 ? `看了 ${a.nYears} 個會計年度，不是單一年度` : `只有 ${a.nYears} 個會計年度：單一年度的 ROIC 不能下判斷` },
    { id: 'peers', ok: a.peerLevel !== 'none' && !a.peerCross, text: a.peerLevel === 'none' ? '沒有同業籃子：不能拿全市場的 ROIC 來比' : a.peerCross ? '同業不足 5 家，改用官方產業齊：籃子裡混了不同生意' : '同業籃子在同一個細族群內，沒有跨產業' },
    { id: 'excess', ok: a.excessDone, text: a.excessDone ? '分母已扣超額現金' : '現金科目資料不足，超額現金還沒扣' },
    { id: 'rd', ok: !a.intangible || a.rdDone, text: !a.intangible ? '不是無形資產密集型，不需要研發資本化' : a.rdDone ? '無形資產密集型：已另算研發資本化的版本' : '無形資產密集型，但研發資本化的版本資料不足' },
    { id: 'incr', ok: !a.usedIncremental, text: '增量 ROIC 只分型態，沒有拿去排名或跟資本成本比' },
    { id: 'hindsight', ok: true, text: a.asOf ? `判定只用到 ${a.asOf} 為止已公告的財報` : '判定只用已公告的財報' },
  ];
}
