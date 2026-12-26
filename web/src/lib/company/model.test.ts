import { describe, expect, it } from 'vitest';
import type { FinYear } from '../research/roic';
import type { ResearchStock } from '../research/types';
import { METRIC_KEYS, type VRow } from '../vincent/types';
import { type CompanyInput, cells, clashes, companyModel, sentence } from './model';

const year = (y: number, rev: number, oi: number, equity: number): FinYear => ({
  y, rev, gp: rev * 0.4, oi, pretax: oi, tax: oi * 0.2, da: 10, rd: 0, sell: 0, cash: 0, fin_cur: 0, debt: 0, lease: 0, goodwill: null, intang: 0,
  ppe: 100, ppe_gross: null, acc_dep: null, cip: null, equity, ocf: oi, capex: 20, acq: 0,
});
const stock = (over: Partial<ResearchStock> = {}): ResearchStock => ({
  code: '1111', status: 'ok', unit: '百萬元', years: Array.from({ length: 8 }, (_, i) => year(2018 + i, 1000 * 1.08 ** i, 150 * 1.08 ** i, 700 * 1.03 ** i)),
  ttm: { period: '2026Q3', rev: 1800, oi: 270, ebitda: 300, ocf: 260, capex: 40, eps: 5, cash: 0, fin_cur: 0, debt: 0, lease: 0, equity: 900 },
  mcap: 4000, price_date: '2026-12-24', price_1y: [], missing: [], source: { name: 'x', period: '2026Q3', fetched: null },
  peers: { gid: 'g', name: '甲', level: 'fine', note: null, rows: ['1111', 'a', 'b', 'c', 'd', 'e'].map((code, i) => ({ code, name: code, roic: { 2025: i ? 0.05 * i : 0.2 }, ic3g: 0.05 * i, age: null })) },
  ...over,
});
const vrow = (over: Partial<VRow> = {}): VRow => ({ ...(Object.fromEntries(METRIC_KEYS.map((k) => [k, null])) as unknown as VRow), code: '1111', fin: false, fy: 2025, period: '2026Q3', why: {}, na: [], ...over });
const input = (over: Partial<CompanyInput> = {}): CompanyInput => ({ code: '1111', name: '甲公司', stock: stock(), v: vrow(), flags: undefined, metric: undefined, research: null, ...over });

describe('公司研究的結論', () => {
  it('一句話由數字組成；六格都有內容，沒有空白', () => {
    const c = companyModel(input({ v: vrow({ cash_conv5: 1.2 }) }));
    expect(sentence(c)).toMatch(/^ROIC \d+\.\d%，同業 6 家第 \d；價格要求.*近三年做到 8\.0%。$/);
    const xs = cells(c);
    expect(xs.map((x) => x.key)).toEqual(['roic', 'worst', 'dir', 'growth', 'cash', 'warn']);
    for (const x of xs) { expect(x.value).not.toBe(''); expect(x.sub).not.toBe(''); }
    expect(xs[4].value).toBe('120%');
  });
  it('金融保險與沒有財報：六格換成適用的，缺的寫原因', () => {
    const fin = companyModel(input({ stock: stock({ status: 'fin', years: [] }), v: vrow({ fin: true, roe3: 0.12, pb: 1.3 }) }));
    expect(fin.kind).toBe('fin');
    expect(sentence(fin)).toContain('ROE 12.0%');
    expect(cells(fin).map((x) => x.key)).toEqual(['roe', 'pb', 'pe', 'payout', 'pledge', 'warn']);
    const none = companyModel(input({ stock: null, v: vrow({ why: { roe3: '淨利或權益不足連續 4 年' } }) }));
    expect(sentence(none)).toContain('補抓');
    expect(cells(none)).toHaveLength(6);
    expect(cells(none)[0].sub).toContain('不足連續 4 年');
    expect(clashes(none)).toEqual([]);
  });
  it('兩套看法不同：結論相反才列；一致就不列', () => {
    const hi = companyModel(input({ v: vrow({ roic3: 0.07, cash_conv5: 0.5 }) }));
    expect(hi.m!.verdicts.level).toBe('yes');
    expect(clashes(hi).map((x) => x.key)).toEqual(['level', 'cash']);
    expect(clashes(hi)[0].read).toContain('相對好');
    expect(clashes(companyModel(input({ v: vrow({ roic3: 0.2, cash_conv5: 1.1 }) })))).toEqual([]);
    const lowPeers = stock(); lowPeers.peers!.rows = lowPeers.peers!.rows.map((p, i) => ({ ...p, roic: { 2025: i ? 0.4 : 0.2 } }));
    const lo = companyModel(input({ stock: lowPeers, v: vrow({ roic3: 0.2 }) }));
    expect(clashes(lo)[0].read).toContain('不是前段');
  });
  it('價格要求：十年看與長期看相反', () => {
    const c = companyModel(input({ stock: stock({ mcap: 12000 }), v: vrow({ roic3: 0.2, implied_g: 0.03, rev_cagr5: 0.08 }) }));
    expect(c.r!.verdicts.paid).toBe('no');
    expect(clashes(c).find((x) => x.key === 'growth')!.cost).toContain('長期看');
  });
});
