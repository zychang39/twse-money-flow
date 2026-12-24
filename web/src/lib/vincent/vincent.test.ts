import { describe, expect, it } from 'vitest';
import { normThesis, dueItems, acknowledge, emptyThesis } from '../thesis';
import { makeCalendar } from '../tradingCalendar';
import type { StockRow } from '../../data/types';
import { CHECKLISTS, answersOf, caseEmpty, checklistSummary, emptyCase, emptyVar, normCase, setAnswer, setNote } from './case';
import {
  allChecks, checkById, checkDetail, countResults, countText, decodeRows, evalCheck, expectationGap, runScreen, sortMatched, vincentConfig,
} from './screen';
import { METRIC_KEYS, type VRow, type VScreenFile } from './types';
import { expectedValue, impliedAt, impliedRoe, justifiedPb, priceMove, reverseInputs, suggestTool, valueAt } from './value';
import type { ResearchStock } from '../research/types';

const row = (over: Partial<VRow> = {}): VRow => {
  const base = { code: '1', fin: false, fy: 2025, period: '2026Q3', why: {}, na: [] } as unknown as VRow;
  for (const k of METRIC_KEYS) base[k] = null;
  return { ...base, ...over };
};
const good = (): Partial<VRow> => ({
  roic3: 0.2, roic_min5: 0.15, peer_roic3: 0.1, cash_conv5: 1.1, nd_ebitda: 0.5, rev_cagr5: 0.1, incr_roic3: 0.2, reinvest5: 0.4,
  trough_up: 0.02, gm_sd: 2, capital_cagr5: 0, payout5: 0.6, div_cover5: 1.5, rec_gap3: 0, inv_gap3: 0, pledge_pct: 0, transfer_pct: 0, implied_g: 0.05, liq: 1e9,
});

describe('條件判定', () => {
  it('每個預設清單引用的條件都存在，名稱最多 5 個字', () => {
    for (const p of vincentConfig.presets) {
      expect(p.label.length, p.label).toBeLessThanOrEqual(5);
      for (const id of p.checks) expect(checkById(id), id).toBeDefined();
    }
    for (const c of allChecks()) expect(c.name).not.toMatch(/買進|賣出|推薦/);
  });

  it('全部通過', () => {
    const r = allChecks().map((c) => evalCheck(c, row(good())));
    expect(countText(countResults(r))).toBe(`通過 ${allChecks().length}`);
  });

  it('沒有數字是資料不足（寫原因），不適用另外分開，不當通過也不當沒過', () => {
    const cash = checkById('cash')!;
    expect(evalCheck(cash, row({ why: { cash_conv5: '近 5 年淨利合計不是正數' } })).result).toBe('missing');
    expect(evalCheck(cash, row({ why: { cash_conv5: '金融保險業不適用' } })).result).toBe('na');
    expect(evalCheck(checkById('div_fcf')!, row({ na: ['div_cover5'] })).result).toBe('na');
    expect(evalCheck(checkById('roic_peer')!, row({ roic3: 0.2 })).result).toBe('missing');
    expect(evalCheck(cash, row({ cash_conv5: 0.5 })).result).toBe('fail');
  });

  it('「留下的錢有去處」任一成立即通過；一個缺資料、另一個不成立 → 資料不足；都不成立 → 沒過', () => {
    const c = checkById('payout_fit')!;
    expect(evalCheck(c, row({ payout5: 0.7, why: { incr_roic3: '缺' } })).result).toBe('pass');
    expect(evalCheck(c, row({ payout5: 0.1, why: { incr_roic3: '缺' } })).result).toBe('missing');
    expect(evalCheck(c, row({ payout5: 0.1, na: ['incr_roic3'] })).result).toBe('fail');
    expect(checkDetail(evalCheck(c, row({ payout5: 0.7, incr_roic3: 0.05 })))).toContain('或');
  });

  it('清單：全部通過才列；資料不足另外計數；金融業與成交太少的不在範圍', () => {
    const rows = [
      row({ code: 'A', ...good() }),
      row({ code: 'B', ...good(), cash_conv5: 0.2 }),
      row({ code: 'C', ...good(), cash_conv5: null }),
      row({ code: 'D', ...good(), liq: 100 }),
      row({ code: 'F', ...good(), fin: true }),
    ];
    const res = runScreen(rows, { checks: ['roic_cost', 'cash'], liquidOnly: true, allowMissing: false });
    expect(res.universe).toBe(3);
    expect(res.matched.map((m) => m.row.code)).toEqual(['A']);
    expect(res.undecided).toBe(1);
    expect(runScreen(rows, { checks: ['cash'], liquidOnly: true, allowMissing: true }).matched.map((m) => m.row.code)).toEqual(['A', 'C']);
    expect(runScreen(rows, { checks: [], liquidOnly: false, allowMissing: false }).matched).toEqual([]);
  });

  it('排序：沒有數字的排最後；「要求和過去的差」由小到大', () => {
    const list = [row({ code: 'A', implied_g: 0.1, rev_cagr5: 0.05 }), row({ code: 'B', implied_g: 0.02, rev_cagr5: 0.1 }), row({ code: 'C' })]
      .map((r) => ({ row: r, results: [] }));
    expect(sortMatched(list, 'gap').map((m) => m.row.code)).toEqual(['B', 'A', 'C']);
    expect(expectationGap(row({ implied_g: 0.1 }))).toBeNull();
  });

  it('screen.json 的列解回物件，why 由字串表查回原因', () => {
    const file: VScreenFile = {
      date: '2026-12-23', columns: ['code', 'fin', 'fy', 'period', 'roic3', 'why', 'na'], rows: [['1101', false, 2025, '2026Q3', 0.025, { cash_conv5: 0 }, ['div_cover5']]],
      reasons: ['近 5 年淨利合計不是正數'], coverage: {}, total: 1, params: { r: 0.09, ronic: 0.15, margin_years: 5, transfer_window_days: 365 }, transfers_since: null,
    };
    const [o] = decodeRows(file);
    expect(o.roic3).toBe(0.025);
    expect(o.why.cash_conv5).toBe('近 5 年淨利合計不是正數');
    expect(o.na).toEqual(['div_cover5']);
    expect(o.liq).toBeNull();
  });
});

describe('估值', () => {
  const years = Array.from({ length: 7 }, (_, k) => ({
    y: 2019 + k, rev: 1000, gp: 400, oi: 250, pretax: 250, tax: 50, da: 0, rd: 0, sell: 0, cash: 20, fin_cur: 0, debt: 0, lease: 0,
    goodwill: null, intang: 0, ppe: 500, ppe_gross: null, acc_dep: null, cip: null, equity: 800, ocf: 300, capex: 100,
  }));
  const research: ResearchStock = {
    code: '1', status: 'ok', unit: '百萬元', years, mcap: 3000, price_date: '2026-12-23', price_1y: [], peers: null, missing: [],
    ttm: { period: '2026Q3', rev: 1000, oi: 250, ebitda: 250, ocf: 300, capex: 100, eps: 5, cash: 20, fin_cur: 0, debt: 0, lease: 0, equity: 800 },
  } as unknown as ResearchStock;

  it('反推與正算互為反函數', () => {
    const x = reverseInputs(research, 5);
    if (typeof x === 'string') throw new Error(x);
    expect(x.ev).toBeCloseTo(2980);
    expect(x.margins.mid).toBeCloseTo(0.2);
    const g = impliedAt(x, 'mid', 0.09, 0.15) as number;
    expect(valueAt(0.2 * 1000, g, 0.09, 0.15)).toBeCloseTo(x.ev, 1);
    expect(valueAt(200, 0.09, 0.09, 0.15)).toBeNull();
  });

  it('缺資料寫原因', () => {
    expect(reverseInputs(null, 5)).toBe('沒有完整的年度財報科目');
    expect(reverseInputs({ ...research, ttm: null }, 5)).toBe('缺近四季營收');
    expect(reverseInputs({ ...research, years: years.slice(-3) }, 5)).toContain('利潤率不齊');
  });

  it('情境期望值：機率合計 100 才算', () => {
    const s = (prob: number | null, ret: number | null) => ({ name: '', prob, ret, note: '' });
    expect(expectedValue([s(50, 40), s(30, 0), s(20, -50)])).toMatchObject({ expected: 10, worst: -50, best: 40, ready: true });
    expect(expectedValue([s(50, 40), s(30, 0)]).expected).toBeNull();
    expect(expectedValue([s(50, 40), s(50, null)]).expected).toBeNull();
  });

  it('雙擊雙殺拆成獲利與本益比兩半；P/B 隱含 ROE 與合理 P/B 互為反函數', () => {
    const move = priceMove(0.1, 2, 20, 10)!;
    expect(move.total).toBeCloseTo(1.21 * 0.5 - 1);
    expect(move.fromMultiple).toBe(-0.5);
    expect(priceMove(0.1, 0, 20, 10)).toBeNull();
    const roe = impliedRoe(2, 0.09, 0.03) as number;
    expect(roe).toBeCloseTo(0.15);
    expect(justifiedPb(roe, 0.09, 0.03)).toBeCloseTo(2);
  });

  it('依公司型態選工具', () => {
    expect(suggestTool(row({ fin: true })).id).toBe('pb');
    expect(suggestTool(row({ norm_margin: -0.1, pe: 10 })).id).toBe('sales');
    expect(suggestTool(row({ norm_margin: 0.1, pe: 10, gm_sd: 9 })).id).toBe('cycle');
    expect(suggestTool(row({ norm_margin: 0.1, pe: 10, gm_sd: 1 })).id).toBe('reverse');
  });
});

describe('手填資料', () => {
  it('缺欄位補齊、超過上限的變數截掉、不合法的差異類型清掉', () => {
    const c = normCase({ edge: 'xxx', vars: Array.from({ length: 8 }, () => ({ name: 'a' })), follow: 1 });
    expect(c.edge).toBe('');
    expect(c.vars).toHaveLength(5);
    expect(c.follow).toBe(true);
    expect(caseEmpty(emptyCase())).toBe(true);
    expect(caseEmpty(c)).toBe(false);
  });

  it('自問清單：再按一次同一個答案＝清掉', () => {
    let c = setAnswer(emptyCase(), 'agency', 1, 'no');
    expect(checklistSummary(c, 'agency')).toBe(`已答 1／${CHECKLISTS.agency.questions.length}・否 1`);
    c = setAnswer(c, 'agency', 1, 'no');
    expect(answersOf(c, 'agency').a[1]).toBe('');
    expect(caseEmpty(setNote(c, 'agency', '看過年報'))).toBe(false);
  });

  it('關鍵變數到臨界值 → 出現在提醒；按過已回頭看過就不再提醒', () => {
    const t = normThesis({ ...emptyThesis('2330', '台積電'), vincent: { ...emptyCase(), vars: [{ ...emptyVar(), name: '毛利', auto: { field: 'revenue_yoy_3m', op: '<', value: 0 } }] } });
    const stock = { code: '2330', revenue_yoy_3m: -5 } as unknown as StockRow;
    const cal = makeCalendar(undefined);
    const due = dueItems(t, stock, '2026-12-24', cal);
    expect(due).toHaveLength(1);
    expect(due[0].text).toContain('關鍵變數「毛利」');
    expect(due[0].kind).toBe('breaker');
    expect(dueItems(acknowledge(t, due, '2026-12-24T00:00:00Z'), stock, '2026-12-24', cal)).toEqual([]);
  });
});
