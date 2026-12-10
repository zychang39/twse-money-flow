import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HINT_RULE, composite, hintOf, momentumNet, peDiscount, qmvTable, rankScores, remarks, robustness, sameWindMomentum, scoreOfRank,
  type PoolItem, type QmvRaw,
} from './score';
import {
  type FinYear, type Peer, autoTypes, badYear, breakerDrafts, breakerHit, checkVersions, deltaSplit, direction, excessCash, expansionFlag, impliedGrowth,
  incremental, incrementalOf, investedCapital, mergerYears, peerPosition, rdCapital, reverseThreshold, roicOf, roicSeries, taxRateOf, verdictDirection,
  verdictExpansion, verdictLevel, versionRange, yearlySplit,
} from './roic';
import { allocationTerm, corrGroups, ledByTop, overlapOf, relStrong, robustState, windRule } from './wind';

// 驗收數字與 pytest 共用（tests/pipeline/test_research_core.py）
const G = JSON.parse(readFileSync(new URL('../../../../tests/fixtures/golden/research_m1.json', import.meta.url), 'utf8'));
const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

const year = (y: number, p: Partial<FinYear>): FinYear => ({
  y, rev: null, gp: null, oi: null, pretax: null, tax: null, da: null, rd: null, sell: null, cash: null, fin_cur: null, debt: null, lease: null,
  goodwill: null, intang: null, ppe: null, ppe_gross: null, acc_dep: null, cip: null, equity: null, ocf: null, capex: null, ...p,
});

describe('M1 驗收數字（規格第 7 節）', () => {
  it('排名分數：N＝10、名次 5 → 5.56；五家 ROIC 22／9／15／31／12', () => {
    for (const c of G.rank_score) expect(r2(scoreOfRank(c.rank, c.n))).toBe(c.score);
    const out = rankScores(G.rank_list.values, G.rank_list.dir);
    expect(out.n).toBe(5);
    expect(out.rows.map((x) => x.score)).toEqual(G.rank_list.scores);
  });
  it('綜合分數：Q 5.56、M 5.56、V 8.19，權重 40/30/30 → 6.35', () => {
    const c = G.composite;
    expect(r2(composite(c.q, c.m, c.v, c.weights))).toBe(c.total);
  });
  it('折溢價：本益比 14.2、五年中位數 18.5 → −23%', () => {
    expect(Math.round((peDiscount(G.pe_discount.pe, G.pe_discount.median5) as number) * 100)).toBe(G.pe_discount.pct);
  });
  it('標準化 ROIC：超額現金、年底投入資本、ROIC（兩組）', () => {
    for (const c of G.roic) {
      const y = year(2025, { oi: c.oi, pretax: 100, tax: 100 * c.tax_rate, equity: c.equity, debt: c.debt, cash: c.cash, fin_cur: c.fin_cur, rev: c.rev });
      expect(r2(excessCash(y))).toBe(c.excess_cash);
      const ic = investedCapital([y], 0) as number;
      expect(Math.round(ic)).toBe(c.ic_end);
      const nopat = c.oi * (1 - (taxRateOf([y], 0).rate as number));
      expect(r1((roicOf(nopat, c.ic_begin, ic) as number) * 100)).toBe(c.roic_pct);
    }
  });
  it('增量 ROIC：NOPAT 80.4 → 125.6，投入資本 468 → 582 → 39.6%', () => {
    const c = G.incremental;
    expect(Math.floor((incrementalOf(c.nopat_from, c.nopat_to, c.ic_from, c.ic_to) as number) * 1000) / 10).toBe(c.pct);
  });
  it('門檻反推：投入資本 830、門檻 19.4% → NOPAT 161、營業利益 201、營收 1,118', () => {
    const c = G.reverse;
    const out = reverseThreshold(c.ic, c.threshold, c.tax_rate, c.op_margin, null)!;
    expect([Math.round(out.nopat), Math.round(out.oi), Math.round(out.rev as number)]).toEqual([c.nopat, c.oi, c.rev]);
  });
  it('隱含成長：EV 2,069、NOPAT 125.6、r 9% → RONIC 23.6% 時約 3.7%，15% 時約 4.6%', () => {
    for (const c of G.implied_growth) expect(r1((impliedGrowth(c.ev, c.nopat, c.r, c.ronic) as number) * 100)).toBe(c.g_pct);
    expect(impliedGrowth(100, 125.6, 0.09, 0.15)).toBeNull(); // 價格低到解不出正常範圍的成長率
    expect(impliedGrowth(2069, -1, 0.09, 0.15)).toBeNull();
  });
  it('配置貢獻：超配 8 個百分點、類股領先 14 個百分點 → 1.1；扣掉類股的動能 +44 與 +14 → +30', () => {
    expect(r1(allocationTerm(G.allocation.overweight_pp, G.allocation.sector_lead_pp))).toBe(G.allocation.contribution_pp);
    expect(Math.round((momentumNet(G.momentum_net.stock_rel_pp / 100, G.momentum_net.sector_rel_pp / 100) as number) * 100)).toBe(G.momentum_net.net_pp);
  });
  it('順風規則：大盤 −10%、類股 −5% → 逆風（附「相對強勢但絕對為負」）；跟大盤一樣算中性', () => {
    for (const c of G.wind) {
      expect(windRule(c.r, c.m)).toBe(c.state);
      expect(relStrong(c.r, c.m)).toBe(c.rel_strong);
    }
    expect(windRule(null, 0.1)).toBeNull();
  });
});

describe('風向：穩健性、權值股帶動、重疊', () => {
  it('初判順風，三次重算有一次不是順風 → 中性；逆風只看 a、c', () => {
    const mk = (key: 'a' | 'b' | 'c', state: 'tail' | 'neutral' | 'head' | null) => ({ key, r: 0.1, m: 0.1, state });
    expect(robustState('tail', [mk('a', 'tail'), mk('b', 'tail'), mk('c', 'tail')])).toEqual({ state: 'tail', downgraded: false });
    expect(robustState('tail', [mk('a', 'tail'), mk('b', 'neutral'), mk('c', 'tail')])).toEqual({ state: 'neutral', downgraded: true });
    expect(robustState('tail', [mk('a', 'tail'), mk('b', null), mk('c', 'tail')]).state).toBe('tail'); // 沒有第二個溫度計不列入
    expect(robustState('head', [mk('a', 'head'), mk('b', 'tail'), mk('c', 'head')]).state).toBe('head');
    expect(robustState('head', [mk('a', 'neutral'), mk('c', 'head')])).toEqual({ state: 'neutral', downgraded: true });
    expect(robustState('neutral', [mk('a', 'tail')]).state).toBe('neutral');
  });
  it('類股兩個數字的狀態不同 → 權值股帶動；風格與類股的重疊', () => {
    expect(ledByTop('tail', 'neutral')).toBe(true);
    expect(ledByTop('tail', 'tail')).toBe(false);
    expect(ledByTop('tail', null)).toBe(false);
    const o = overlapOf([{ s: '資訊科技', state: 'tail' }, { s: '金融', state: 'neutral' }, { s: '工業', state: 'tail' }], 0.034, 0.04);
    expect(o.sectors).toEqual(['資訊科技', '工業']);
    expect(o.weak).toBe(true); // 配置貢獻占領先幅度 85% ≥ 80%
    expect(overlapOf([], 0.011, 0.04).weak).toBe(false);
    expect(overlapOf([], 0.011, -0.02).share).toBeNull(); // 風格沒有領先大盤就不算占比
  });
  it('順風類股之間：月報酬相關 ≥ 0.7 的連成一組', () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((v) => v / 100);
    const b = a.map((v) => v * 2 + 0.001);
    const c = [3, -2, 5, -4, 1, -6, 2, -1, 4, -3, 6, -5].map((v) => v / 100);
    expect(corrGroups([{ key: 'A', m: a }, { key: 'B', m: b }, { key: 'C', m: c }])).toEqual([['A', 'B']]);
  });
});

describe('QMV 排名', () => {
  const raw = (p: Partial<QmvRaw>): QmvRaw => ({
    roic3: null, roicLast: null, gmSd: null, ndEbitda: null, rel12: null, abs12: null, rel6: null, pe: null, peMed5: null, fcfYield: null,
    capexRev: null, capexRevMed5: null, sectorRel12: null, ...p,
  });
  const pool: PoolItem[] = [
    { code: 'A', sector: '半導體', raw: raw({ roic3: 0.31, roicLast: 0.35, gmSd: 1.2, ndEbitda: -0.5, rel12: 0.4, abs12: 0.5, rel6: 0.2, pe: 20, peMed5: 18, fcfYield: 0.02, capexRev: 0.3, capexRevMed5: 0.2 }) },
    { code: 'B', sector: '半導體', raw: raw({ roic3: 0.22, roicLast: 0.2, gmSd: 2.5, ndEbitda: 0.4, rel12: 0.3, abs12: 0.2, rel6: 0.25, pe: 14.2, peMed5: 18.5, fcfYield: 0.05 }) },
    { code: 'C', sector: '食品', raw: raw({ roic3: 0.15, roicLast: 0.15, gmSd: 0.8, ndEbitda: 1.5, rel12: -0.1, abs12: 0.05, rel6: -0.05, pe: 12, peMed5: 15, fcfYield: 0.07 }) },
    { code: 'D', sector: '航運', raw: raw({ roic3: 0.12, roicLast: 0.05, gmSd: 9, ndEbitda: 2.5, rel12: 0.1, abs12: -0.05, rel6: -0.2, pe: null, peMed5: 9, fcfYield: 0.09 }) },
    { code: 'E', sector: '食品', raw: raw({ roic3: 0.09, roicLast: 0.1, gmSd: 3, ndEbitda: null, rel12: -0.3, abs12: -0.2, rel6: -0.1, pe: 30, peMed5: 20, fcfYield: -0.01 }) },
    { code: 'F', sector: '其他', raw: null },
  ];
  it('方向：高為佳／低為佳；同值取平均名次；沒有數字的不算進 N', () => {
    const low = rankScores([1.2, 2.5, 0.8, 9, 3], 'low');
    expect(low.rows.map((x) => x.rank)).toEqual([2, 3, 1, 5, 4]);
    const tie = rankScores([5, 5, 1, null], 'high');
    expect(tie.n).toBe(3);
    expect(tie.rows.map((x) => x.rank)).toEqual([1.5, 1.5, 3, null]);
    expect(tie.rows[0].score).toBe(7.5);
    expect(rankScores([7], 'high').rows[0]).toEqual({ rank: 1, score: null }); // 只有一家排不出分數
  });
  it('排名表：缺的指標不補值；只剩一條腿要標；整組沒有數字就不算綜合', () => {
    const t = qmvTable(pool);
    const by = Object.fromEntries(t.rows.map((r) => [r.code, r]));
    expect(t.n.roic3).toBe(5);
    expect(t.n.peRel).toBe(4); // D 近四季虧損，沒有本益比
    expect(by.D.legs.V).toBe(1);
    expect(remarks(by.D, t)).toContain('估值只有一條腿（近四季虧損，沒有本益比）');
    expect(remarks(by.D, t)).toContain('最新一年 ROIC 低於三年均值');
    expect(remarks(by.D, t)).toContain('相對強勢但絕對為負');
    expect(by.E.legs.Q).toBe(2); // 淨負債／EBITDA 留白
    expect(by.F.total).toBeNull();
    expect(by.F.rank).toBeNull();
    expect(by.F.missing).toHaveLength(7);
    expect(t.rows[t.rows.length - 1].code).toBe('F'); // 沒有綜合分數的排最後
    expect(t.rows.filter((r) => r.rank !== null).map((r) => r.rank)).toEqual([1, 2, 3, 4, 5]);
    // 負的淨負債排最前
    expect(by.A.metrics.ndEbitda.rank).toBe(1);
    // 名單中位數
    expect(t.median.roic3).toBe(0.15);
    // ROIC 高於名單中位數 2 倍 → 提醒檢查分母；資本支出高於自身中位數而且 FCF 殖利率分數偏低 → 可能在擴產
    expect(remarks(by.A, t).some((s) => s.includes('分母可能偏小'))).toBe(true);
    expect(remarks(by.A, t).some((s) => s.includes('可能在擴產'))).toBe(true);
  });
  it('五組權重各排一次：名次會變的標「實質平手」', () => {
    const rb = robustness(pool);
    expect(rb.sets).toHaveLength(5);
    expect(rb.sets[0].top.length).toBe(4);
    for (const code of rb.tied) expect(rb.sets.some((s) => s.rank[code] !== rb.sets[0].rank[code])).toBe(true);
    const stable = Object.keys(rb.sets[0].rank).filter((c) => !rb.tied.has(c));
    for (const code of stable) expect(new Set(rb.sets.map((s) => s.rank[code])).size).toBe(1);
  });
  it('研究提示：依序判斷，符合第一條就停；用未四捨五入的分數；差 0.2 分內標接近門檻', () => {
    expect(hintOf(8, 8, 8).id).toBe(1);
    expect(hintOf(8, 2, 8).id).toBe(2);
    expect(hintOf(8, 8, 2).id).toBe(3);
    expect(hintOf(2, 5, 8).id).toBe(4);
    expect(hintOf(2, 8, 5).id).toBe(5);
    expect(hintOf(5, 8, 2).id).toBe(6);
    expect(hintOf(2, 2, 2).id).toBe(7);
    expect(hintOf(8, 5, 8).id).toBe(8);
    expect(hintOf(5, 5, 5).id).toBeNull();
    expect(hintOf(6.49, 8, 8).id).toBeNull(); // 6.49 四捨五入是 6.5，但沒有過門檻
    expect(hintOf(6.49, 8, 8).near).toEqual(['Q 接近「高」的門檻']);
    expect(hintOf(3.6, 5, 5).near).toEqual(['Q 接近「低」的門檻']);
    expect(hintOf(null, 5, 5)).toEqual({ id: null, near: [] });
    expect(DEFAULT_HINT_RULE).toEqual({ hi: 6.5, lo: 3.5, near: 0.2 });
  });
  it('動能高分的公司有半數以上在同一個類股 → 同一陣風', () => {
    const t = qmvTable(pool);
    const same = sameWindMomentum(t.rows);
    expect(same ? { sector: same.sector, codes: [...same.codes].sort() } : null).toEqual({ sector: '半導體', codes: ['A', 'B'] });
  });
});

describe('ROIC 診斷', () => {
  // 一家 10 年的公司：投入資本穩定成長，2022 年獲利下滑
  const base = (y: number, k: number, p: Partial<FinYear> = {}) => year(y, {
    rev: 1000 * k, gp: 400 * k, oi: 200 * k, pretax: 210 * k, tax: 42 * k, da: 50 * k, rd: 90 * k, sell: 30 * k,
    cash: 150 * k, fin_cur: 30 * k, debt: 200 * k, lease: 40 * k, goodwill: 20, intang: 30, ppe: 500 * k, equity: 700 * k, ocf: 230 * k, capex: 80 * k, ...p,
  });
  const ks = [1, 1.05, 1.1, 1.16, 1.22, 1.28, 1.34, 1.41, 1.48, 1.55, 1.63];
  const years = ks.map((k, i) => base(2015 + i, k, 2015 + i === 2022 ? { oi: 60 * k, pretax: 65 * k, tax: 13 * k, rev: 900 * k } : {}));

  it('稅率不合理時用近 5 年中位數並註記；年初沒有投入資本就沒有 ROIC', () => {
    const odd = [...years.slice(0, 3), year(2018, { ...years[3], pretax: -5, tax: 3 })];
    expect(taxRateOf(odd, 3)).toEqual({ rate: 0.2, fallback: true });
    expect(taxRateOf(years, 3).fallback).toBe(false);
    const s = roicSeries(years);
    expect(s[0].roic).toBeNull();
    expect(s[1].roic).not.toBeNull();
    // ROIC＝NOPAT 率 × 資本週轉率
    for (const p of s.slice(1)) expect((p.margin as number) * (p.turnover as number)).toBeCloseTo(p.roic as number, 10);
  });
  it('科目缺 → 資料不足（不補值）', () => {
    const y = year(2025, { equity: 100, debt: 20, rev: 500, cash: 30 });
    expect(excessCash(y)).toBeNull(); // 流動金融資產沒有數字
    expect(investedCapital([y], 0)).toBeNull();
    expect(investedCapital([y], 0, { key: 'no_excess' })).toBe(120);
  });
  it('五項檢查：各版本的 ROIC、調整後區間、影響最大的一項', () => {
    const vs = checkVersions(years, { intangible: true, peerAge: null });
    const by = Object.fromEntries(vs.map((v) => [v.key, v]));
    expect(by.std.roic).not.toBeNull();
    expect((by.no_excess.roic as number) < (by.std.roic as number)).toBe(true); // 分母變大
    expect((by.ex_goodwill.roic as number) > (by.std.roic as number)).toBe(true);
    expect((by.lease.roic as number) < (by.std.roic as number)).toBe(true);
    expect(by.gross_ppe.applies).toBe(false);
    expect(by.gross_ppe.note).toContain('資料不足');
    expect(by.rd_cap.applies).toBe(true);
    expect(by.rd_cap.roic).not.toBeNull();
    expect(by.ex_cip.note).toContain('資料不足');
    const range = versionRange(vs)!;
    expect(range.lo).toBeLessThanOrEqual(by.std.roic as number);
    expect(range.hi).toBeGreaterThanOrEqual(by.std.roic as number);
    expect(range.top).not.toBeNull();
    // 不是無形資產密集型就不做研發資本化
    expect(checkVersions(years, { intangible: false, peerAge: null }).find((v) => v.key === 'rd_cap')!.applies).toBe(false);
    // 設備明顯比同業舊（高 10 個百分點以上）才另算毛額版
    const old = years.map((y) => ({ ...y, ppe_gross: (y.ppe as number) * 3, acc_dep: (y.ppe as number) * 2 }));
    expect(checkVersions(old, { intangible: false, peerAge: 0.5 }).find((v) => v.key === 'gross_ppe')!.applies).toBe(true);
    expect(checkVersions(old, { intangible: false, peerAge: 0.62 }).find((v) => v.key === 'gross_ppe')!.applies).toBe(false);
  });
  it('研發資本化：5 年直線攤銷的餘額與攤銷', () => {
    const ys = [10, 10, 10, 10, 10, 10].map((rd, i) => year(2020 + i, { rd }));
    expect(rdCapital(ys, 5, 5)).toEqual({ balance: 10 * (5 + 4 + 3 + 2 + 1) / 5, amort: 10 });
    expect(rdCapital(ys, 3, 5)).toBeNull(); // 之前的研發不滿 5 年
  });
  it('生意型態：每個判定附數字證據；都不符合 → 標準型', () => {
    const t = autoTypes(years);
    expect(t.map((x) => x.type)).toContain('intangible'); // 研發占營收 9% ≥ 8%
    expect(t.find((x) => x.type === 'intangible')!.evidence).toContain('研發費用占營收');
    expect(t.map((x) => x.type)).not.toContain('acquirer');
    const plain = years.map((y) => ({ ...y, rd: 10, oi: (y.rev as number) * 0.2 }));
    expect(autoTypes(plain).map((x) => x.type)).toEqual(['standard']);
    const acq = years.map((y) => ({ ...y, rd: 10, goodwill: 400 }));
    expect(autoTypes(acq).map((x) => x.type)).toContain('acquirer');
  });
  it('壞年份：平均、最低年；景氣循環型看期間內有沒有營收年減', () => {
    const s = roicSeries(years);
    const b = badYear(s, years, 5);
    expect(b.n).toBe(5);
    expect(b.min!.y).toBe(2022);
    expect(b.hasTrough).toBe(true);
    expect(badYear(s.slice(-2), years.slice(-2), 5).hasTrough).toBe(false);
  });
  const peers: Peer[] = [
    { code: 'P1', name: '同業一', roic: { 2022: 0.05, 2025: 0.1 }, ic3g: 0.1, age: 0.5 },
    { code: 'P2', name: '同業二', roic: { 2022: 0.08, 2025: 0.12 }, ic3g: 0.2, age: 0.55 },
    { code: 'P3', name: '同業三', roic: { 2022: 0.02, 2025: 0.3 }, ic3g: 0.5, age: 0.6 },
    { code: 'P4', name: '同業四', roic: { 2022: 0.1, 2025: 0.18 }, ic3g: 0.05, age: null },
  ];
  it('同業位置：名次、中位數、最低五分之一；不足 5 家視為資料不足', () => {
    const pos = peerPosition(0.2, peers, 2025, 'X');
    expect(pos).toMatchObject({ n: 5, rank: 2, median: 0.18, bottomFifth: false });
    expect(verdictLevel(0.2, pos)).toBe('yes');
    const low = peerPosition(0.09, peers, 2025, 'X');
    expect(low.bottomFifth).toBe(true);
    expect(verdictLevel(0.09, low)).toBe('no');
    expect(verdictLevel(0.2, peerPosition(0.2, peers.slice(0, 2), 2025, 'X'))).toBe('na');
  });
  it('三年方向與拆解：Δm × t̄＋Δt × m̄ 剛好等於 ΔROIC；逐年堆疊', () => {
    const s = roicSeries(years);
    const d = direction(s)!;
    expect([d.from, d.to]).toEqual([2022, 2025]);
    const a = s.find((p) => p.y === 2022)!; const b = s.find((p) => p.y === 2025)!;
    const sp = deltaSplit(a.margin as number, a.turnover as number, b.margin as number, b.turnover as number);
    expect(sp.total).toBeCloseTo(d.dRoic as number, 10);
    expect(yearlySplit(s).length).toBe(9);
    expect(verdictDirection({ ...d, dRoic: 0.01, dTurnover: 0.1 })).toBe('yes');
    expect(verdictDirection({ ...d, dRoic: 0.01, dTurnover: -0.1 })).toBe('watch');
    expect(verdictDirection({ ...d, dRoic: -0.01, dTurnover: -0.1 })).toBe('no');
    expect(verdictDirection(null)).toBe('na');
  });
  it('低效擴張旗標：資本成長在同業最快的 30% 而且三年 ΔROIC < 0，兩者都成立才亮', () => {
    const d = { from: 2022, to: 2025, dRoic: -0.02, dTurnover: 0, dMargin: 0, icGrowth: 0.6 };
    const on = expansionFlag(d, peers, 'X');
    expect(on).toMatchObject({ on: true, icRank: 1, n: 5, cut: 2 });
    expect(verdictExpansion(on)).toBe('no');
    expect(expansionFlag({ ...d, dRoic: 0.01 }, peers, 'X').on).toBe(false); // 資本成長快但 ROIC 沒掉
    expect(expansionFlag({ ...d, icGrowth: 0.07 }, peers, 'X').on).toBe(false); // ROIC 掉了但資本成長不快
    expect(expansionFlag(d, peers.slice(0, 2), 'X').on).toBeNull(); // 同業不足
    expect(verdictExpansion(expansionFlag(d, peers.slice(0, 2), 'X'))).toBe('na');
  });
  it('增量 ROIC：資本比獲利早一年；只分 A／B／C 型態；另附不留落差的算法', () => {
    const s = roicSeries(years);
    const inc = incremental(s);
    expect(inc.type).toBe('A');
    const at = (y: number) => s.find((p) => p.y === y)!;
    expect(inc.value).toBeCloseTo(((at(2025).nopat as number) - (at(2022).nopat as number)) / ((at(2024).ic as number) - (at(2021).ic as number)), 10);
    expect(inc.noLag).not.toBeNull();
    const shrink = s.map((p) => ({ ...p, ic: p.ic === null ? null : 1000 - (p.y - 2015) * 10 }));
    expect(incremental(shrink).type).toBe('B');
    expect(incremental(shrink).value).toBeNull();
  });
  it('大型併購年度：商譽年增額 ≥ 期初投入資本的 10%', () => {
    const acq = years.map((y) => (y.y >= 2020 ? { ...y, goodwill: 300 } : y));
    expect(mergerYears(acq)).toEqual([2020]);
    expect(mergerYears(years)).toEqual([]);
  });
  it('推翻條件：草稿帶數字；每季檢查有沒有被碰到（缺值不算碰到）', () => {
    const s = roicSeries(years);
    const p = s[s.length - 1];
    const drafts = breakerDrafts(p, peerPosition(p.roic, peers, 2025, 'X'), direction(s));
    expect(drafts.length).toBeGreaterThanOrEqual(2);
    for (const d of drafts) expect(d.text).toMatch(/\d/);
    expect(breakerHit({ metric: 'turnover', op: '<', value: 1.2 }, { turnover: 1.1, roic: 0.2 })).toBe(true);
    expect(breakerHit({ metric: 'roic', op: '<', value: 15 }, { turnover: 1.1, roic: 0.2 })).toBe(false);
    expect(breakerHit({ metric: 'roic', op: '<', value: 15 }, { turnover: 1.1, roic: null })).toBeNull();
  });
});
