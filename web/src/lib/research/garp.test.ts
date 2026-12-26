import { describe, expect, it } from 'vitest';
import golden from '../../../../tests/fixtures/golden/garp_example.json';
import { DEFAULT_ASSUME, type GarpInputs, assumeIssue, garp, garpMine, holdYears, impliedTen, isCyclical, layersOf, normGrowth, paidPhrase, paidText, twoStage, verdictAfford, verdictPaid, verdictQuality, yearsText } from './garp';
import { normResearch } from './state';

const pct = (v: number | null | undefined, d = 0) => Math.round((v as number) * 100 * 10 ** d) / 10 ** d;
const base: GarpInputs = {
  ev: null, ic: null, nopat: null, nopatKind: 'latest', nopatLatest: null, r1: null, r1Kind: 'ex_goodwill', total: null, organic: null, organicKind: 'manual', acq: null,
  sustain: null, incr: null, reinvest: null, noCapital: false, flag: false, why: {}, rd: null,
};

describe('成長對不對得起價格：課程範例（與 pipeline 共用驗收數字）', () => {
  const { a, b, assume } = golden;
  it('預設假設跟設定檔一致', () => {
    expect(DEFAULT_ASSUME).toEqual({ k: assume.k, years: assume.years, g2: assume.g2, r2: assume.r2, altR1: assume.alt_r1 });
  });
  it('範例 A：三層、三組隱含成長、維持年數、三項判定', () => {
    const r = garp({ ...base, ev: a.ev, ic: a.ic, nopat: a.nopat, r1: a.r1, total: a.total, organic: a.organic, sustain: a.sustain, rd: { ic: a.rd.ic, nopat: a.rd.nopat } });
    expect([r.layers!.asset, r.layers!.moat, r.layers!.growth].map((v) => pct(v))).toEqual(a.layers_pct);
    expect([r.rdLayers!.asset, r.rdLayers!.moat, r.rdLayers!.growth].map((v) => pct(v))).toEqual(a.rd.layers_pct);
    expect(r.paid.map((p) => pct(p.g, 1))).toEqual(a.implied_pct);
    expect([pct(r.lo, 1), pct(r.hi, 1)]).toEqual(a.range_pct);
    expect(a.value_at.years.map((n) => Math.round(twoStage(a.nopat, a.value_at.g, a.r1, n, DEFAULT_ASSUME)))).toEqual(a.value_at.ev);
    expect(r.years).toEqual(a.hold_years);
    expect([r.verdicts.paid, r.verdicts.afford, r.verdicts.quality]).toEqual(a.verdicts);
    expect(paidText(r)).toBe('5.6%–7.7%');
    expect(yearsText(r)).toBe('4–8 年');
    expect(paidText({ lo: -0.173, hi: -0.164, over: false })).toBe('−17.3% 到 −16.4%');
  });
  it('範例 B：價格要求高過做到的、做到的高過養得起的', () => {
    const sustain = b.incremental * b.reinvest;
    expect(Math.round(sustain * 1000) / 10).toBeCloseTo(b.sustain_pct, 0);
    const r = garp({ ...base, ev: b.ev, ic: b.ic, nopat: b.nopat, r1: b.r1, total: b.total, organic: b.organic, sustain });
    expect(pct(r.layers!.growth)).toBe(b.growth_pct);
    expect(pct(r.paid[0].g, 1)).toBe(b.implied_base_pct);
    expect([r.verdicts.paid, r.verdicts.afford, r.verdicts.quality]).toEqual(b.verdicts);
    expect(paidText(r)).toBe('至少 16.6%'); // 新資本只賺 15% 時，再高的成長也撐不起
    const none = { lo: null, hi: null, over: true };
    expect([paidText(none), paidPhrase(none)]).toEqual(['撐不起', '再高的成長也撐不起現在的價格']); // 數值欄用短寫，375 寬才放得下
  });
});

describe('判定規則', () => {
  it('付的 vs 做到的：1 個百分點內或區間跨過是邊界；拆不出併購時總成長只能當上限', () => {
    expect(verdictPaid(0.05, 0.07, false, 0.09, null, 0.01)).toBe('yes');
    expect(verdictPaid(0.05, 0.085, false, 0.09, null, 0.01)).toBe('near');
    expect(verdictPaid(0.05, 0.12, false, 0.09, null, 0.01)).toBe('near');
    expect(verdictPaid(0.11, 0.12, false, 0.09, null, 0.01)).toBe('no');
    expect(verdictPaid(0.05, 0.07, true, 0.09, null, 0.01)).toBe('near');
    expect(verdictPaid(null, null, true, 0.09, null, 0.01)).toBe('no');
    expect(verdictPaid(0.05, 0.07, false, null, 0.12, 0.01)).toBe('na');
    expect(verdictPaid(0.15, 0.2, false, null, 0.12, 0.01)).toBe('no');
    expect(verdictPaid(null, null, false, 0.09, 0.09, 0.01)).toBe('na');
  });
  it('做到的 vs 養得起的：投入資本沒有增加就不靠外部資金', () => {
    expect(verdictAfford(0.09, null, 0.14, false)).toBe('yes');
    expect(verdictAfford(0.12, null, 0.095, false)).toBe('no');
    expect(verdictAfford(0.12, null, null, true)).toBe('yes');
    expect(verdictAfford(0.12, null, null, false)).toBe('na');
    expect(verdictAfford(null, 0.08, 0.1, false)).toBe('yes');
    expect(verdictAfford(null, 0.12, 0.1, false)).toBe('na');
  });
  it('成長的品質：七成、旗標、沒有成長時不判定', () => {
    expect(verdictQuality(0.09, 0.122, false, 0.7)).toBe('yes');
    expect(verdictQuality(0.05, 0.12, false, 0.7)).toBe('no');
    expect(verdictQuality(0.09, 0.09, true, 0.7)).toBe('no');
    expect(verdictQuality(0.09, 0.09, null, 0.7)).toBe('na');
    expect(verdictQuality(null, 0.09, false, 0.7)).toBe('na');
    expect(verdictQuality(-0.02, -0.02, false, 0.7)).toBe('na');
  });
});

describe('景氣循環', () => {
  it('來回過才算；一路變好或一路變差不算', () => {
    expect(isCyclical([0.05, 0.3, 0.08, 0.28, 0.1])).toBe(true);
    expect(isCyclical([0.1, 0.15, 0.2, 0.25, 0.3])).toBe(false);
    expect(isCyclical([0.3, 0.25, 0.2, 0.15, 0.1])).toBe(false);
    expect(isCyclical([0.05, 0.3, 0.08])).toBe(false);
  });
});

describe('邊界情況', () => {
  const A = DEFAULT_ASSUME;
  it('缺數字、虧損、沒有意義的假設 → 沒有答案，不丟例外', () => {
    for (const [ev, np, r1] of [[null, 1, 0.2], [30, 0, 0.2], [30, -1, 0.2], [30, 1, 0], [30, 1, null], [-5, 1, 0.2]] as const) expect(impliedTen(ev, np, r1, A)).toEqual({ g: null, over: false });
    expect(impliedTen(30, 1, 0.2, { ...A, k: 0.03 })).toEqual({ g: null, over: false });
    expect(layersOf(null, 1, 1, 0.09)).toBeNull();
  });
  it('價格低於不成長的價值：隱含成長比長期成長低，也不需要維持', () => {
    const got = impliedTen(8, 1, 0.2, A);
    expect(got.g as number).toBeLessThan(A.g2);
    expect(holdYears(8, 1, 0.05, 0.2, A)).toBe(0);
    expect(holdYears(30, 1, 0.02, 0.2, A)).toBeNull();
    expect(holdYears(500, 1, 0.05, 0.2, A)).toBe(Infinity);
    expect(layersOf(8, 5, 1, 0.09)!.growth).toBeLessThan(0);
  });
});

describe('使用者填的內容', () => {
  const saved = { assume: { g2: 0.02, r1: 0.18 }, why: '主要市場成長慢', at: '2026-12-27T00:00:00Z', mine: { paid: { v: 'no', why: '新廠還沒出來' } } };
  it('存在 research.growth：整包原樣保留（上一版也是這樣存，退回不會掉），讀出來補齊、丟掉不認得的', () => {
    expect(normResearch({ growth: { 2330: saved } }).growth['2330']).toEqual(saved);
    expect(normGrowth(saved)).toEqual(saved);
    expect(normGrowth({ ...saved, assume: { g2: 'x' }, mine: { paid: { v: 'maybe', why: '' }, other: 1 } })).toEqual({ why: saved.why, at: saved.at });
    expect(normGrowth(null)).toEqual({});
  });
  it('自己的假設：沒換 → 不另外算；填錯 → 說明原因；換了 → 兩個結果並存', () => {
    const x = { ...base, ev: 2069, ic: 830, nopat: 125.6, r1: 0.236, total: 0.122, organic: 0.09, sustain: 0.144 };
    expect(garpMine(x, {})).toBeNull();
    const mine = garpMine(x, normGrowth(saved))!;
    expect(mine.assume.g2).toBe(0.02);
    expect(mine.lo as number).toBeGreaterThan(garp(x).lo as number); // 之後成長比較慢 → 前十年要更快
    expect(assumeIssue({ ...DEFAULT_ASSUME, g2: 0.12, r1: 0.2 })).toContain('低於資本成本');
    expect(assumeIssue({ ...DEFAULT_ASSUME, years: 2.5, r1: 0.2 })).toContain('整數');
    expect(assumeIssue({ ...DEFAULT_ASSUME, r1: null })).toContain('大於 0');
    expect(assumeIssue({ ...DEFAULT_ASSUME, r1: 0.2 })).toBeNull();
  });
});
