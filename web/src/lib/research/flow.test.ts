import { describe, expect, it } from 'vitest';
import type { Tailwind, WindSector, WindStyle } from '../../data/types';
import { tagRows } from '../tailwind';
import { cadence } from './cadence';
import { cardDone, diagModel, expectSentence, growthReadings, reverseView } from './diag';
import { addToPool, metricRows, poolLack, poolView, poolViews, rawOf, removeFromPool, styleOptions } from './pool';
import type { FinYear } from './roic';
import {
  DEFAULT_RULES, EMPTY_RESEARCH, type PoolView, RULE_ITEMS, type ResearchState, changeRule, changeWeights, circleIssues, entryMissing, monthOf, nineGrid, normResearch, picksIssue,
  poolCheck2, progressOf, quarterOf, reasonIssue, ruleValue, saveMSnapshot, saveQSnapshot, skipWhyIssue, snapDiff,
} from './state';
import type { ResearchMetrics, ResearchStock } from './types';

const style = (key: WindStyle['key'], etf: string, state: WindStyle['state'], extra: Partial<WindStyle> = {}): WindStyle => ({
  key, label: { value: '價值', quality: '品質', momentum: '動能', size: '規模', lowvol: '低波動' }[key], etf, name: null, index: null, mix: null, char: null, note: null,
  source: 'etf', listed: null, start: null, r: { 12: 0.3 }, state, prev: state, m: [], x: null, beta: 0.8, ...extra,
});
const sector = (key: string, state: WindSector['state'], extra: Partial<WindSector> = {}): WindSector => ({
  key, index: `${key}類報酬指數`, r: { 12: 0.3 }, state, prev: state, m: [], x: null, beta: 1, w: 10, n: 20, ...extra,
});
const tw: Tailwind = {
  date: '2026-12-01', prev_date: '2026-11-02', months: [12, 6, 3], near_pp: 0, style_pct: 70, top_weight_warn: 30, same_wind_corr: 0.7,
  market: { name: '發行量加權股價報酬指數', r: { 12: 0.2 }, etf: null }, snapshot_date: '2026-12-01',
  styles: [
    style('quality', '00938', 'tail', { weights: { date: '2026-11-28', alloc: 0.01, rows: [{ s: '電子零組件', w: 20, wm: 8, d: 12 }, { s: '半導體', w: 20, wm: 50, d: -30 }] } }),
    style('value', '00940', 'neutral'), style('momentum', '009816', null), style('size', '0051', 'head'), style('lowvol', '00713', 'neutral'),
  ],
  sectors: [
    sector('電子零組件', 'tail'),
    sector('半導體', 'tail', { led: true, raw_state: 'tail', ex_top: { r12: 0.1, n: 30, state: 'neutral' } }),
    sector('航運', 'head'), sector('食品', 'neutral'), sector('金融保險', 'tail'),
  ],
};
const tags = tagRows({ date: '', columns: [], rows: [
  ['A', 'quality', '電子零組件', ['quality'], { quality: 5 }, 100, 0.3],
  ['B', 'quality', '半導體', ['quality', 'value'], { quality: 2, value: 6 }, 900, 0.5],
  ['C', 'size', '航運', ['size'], null, 50, -0.1],
  ['D', null, '食品', [], null, 40, 0.05],
  ['E', 'value', '金融保險', ['value'], { value: 3 }, 300, 0.2],
] });
const mfile: ResearchMetrics = {
  date: '2026-12-10', total: 5, coverage: {}, sources: {},
  columns: ['code', 'sector', 'fin', 'period', 'fy', 'roic3', 'roicLast', 'gmSd', 'ndEbitda', 'rel12', 'abs12', 'rel6', 'pe', 'peMed5', 'fcfYield', 'capexRev', 'capexRevMed5', 'sectorRel12', 'baskets', 'basket_pct'],
  rows: [
    ['A', '電子零組件', false, '2026Q3', 2025, 0.2, 0.22, 2, 0.5, 0.3, 0.5, 0.1, 15, 18, 0.04, 0.1, 0.08, 0.1, ['quality'], { quality: 90 }],
    ['B', '半導體', false, '2026Q3', 2025, 0.3, 0.3, 1, -0.5, 0.5, 0.7, 0.2, 22, 20, 0.02, 0.3, 0.2, 0.2, ['momentum'], { momentum: 95, quality: 60 }],
    ['C', '航運', false, '2026Q2', 2025, 0.05, 0.02, 9, 2, -0.2, -0.1, -0.1, null, 9, 0.08, 0.05, 0.05, -0.1, ['size'], { size: 88 }],
    ['D', '食品', false, '2026Q3', 2025, null, null, null, null, 0.0, 0.2, 0.0, 14, 15, null, null, null, 0.0, [], {}],
    ['E', '金融保險', true, '2026Q3', 2025, null, null, null, null, null, null, null, null, null, null, null, null, null, [], {}],
  ],
};
const metrics = metricRows(mfile);
const withPool = (codes: string[], patch: Partial<ResearchState> = {}): ResearchState => ({ ...EMPTY_RESEARCH, pool: codes.map((code) => ({ code, addedAt: '2026-12-01', reason: '' })), ...patch });

describe('研究流程的資料：讀取與補齊', () => {
  it('舊版、缺欄位、重複代號都不會壞；2026-11 的能力圈（只有名稱）帶過來', () => {
    expect(normResearch(null)).toEqual(EMPTY_RESEARCH);
    const s = normResearch({ pool: [{ code: 'A' }, { code: 'A' }, { nope: 1 }], weights: [50, 25, 25], picks: { codes: ['A', 3] } }, { know: ['半導體'], skip: ['生技醫療'] });
    expect(s.pool.map((p) => p.code)).toEqual(['A']);
    expect(s.pool[0].reason).toBe('');
    expect(s.weights).toEqual([50, 25, 25]);
    expect(s.picks.codes).toEqual(['A']);
    expect(s.circle).toEqual({ know: [{ name: '半導體', why: '' }], skip: [{ name: '生技醫療', why: '' }] });
    expect(normResearch({ weights: [1, 2] }).weights).toEqual([40, 30, 30]);
    expect(s.rules.hint).toEqual(DEFAULT_RULES.hint);
  });
  it('metrics.json 用 columns 找欄位；rawOf 只取 QMV 的原始數字', () => {
    expect(metrics.get('A')).toMatchObject({ sector: '電子零組件', fin: false, period: '2026Q3', fy: 2025, roic3: 0.2, baskets: ['quality'] });
    expect(metrics.get('C')!.pe).toBeNull();
    expect(metrics.get('E')!.fin).toBe(true);
    expect(rawOf(metrics.get('A'))).toMatchObject({ roic3: 0.2, sectorRel12: 0.1 });
    expect(rawOf(undefined)).toBeNull();
    expect(metricRows(null).size).toBe(0);
  });
});

describe('能力圈與優勢池（R2）', () => {
  it('不碰的理由要具體；合計 200 字；不碰清單空白＝還沒開始做選擇', () => {
    expect(skipWhyIssue('不熟')).toContain('具體');
    expect(skipWhyIssue('看不懂它的定價方式與合約條件')).toBeNull();
    expect(circleIssues({ skip: [], know: [] })[0]).toContain('還沒開始做選擇');
    expect(circleIssues({ skip: [{ name: '生技醫療', why: '看不懂臨床試驗的成功機率' }], know: [{ name: '半導體', why: '在封測廠工作過十年' }] })).toEqual([]);
    expect(circleIssues({ skip: [{ name: 'X', why: '字'.repeat(201) }], know: [] }).some((t) => t.includes('上限'))).toBe(true);
  });
  it('能力圈理由：少於 10 個字或只寫「用過產品」「看新聞」要提示', () => {
    expect(reasonIssue('')).toContain('還沒寫');
    expect(reasonIssue('用過產品')).toContain('多知道什麼');
    expect(reasonIssue('看新聞覺得不錯')).toContain('多知道什麼');
    expect(reasonIssue('在這個產業工作過，知道客戶換供應商的成本')).toBeNull();
  });
  it('所屬風格：先看 ETF 成分（權重高的在前），再看特徵籃子；使用者可以改主風格', () => {
    expect(styleOptions(tw, tags[1], metrics.get('B')).map((o) => o.key)).toEqual(['value', 'quality', 'momentum']); // 00940 權重 6 > 00938 權重 2 > 只在特徵籃子
    const v = poolView(tw, { code: 'B', addedAt: '', reason: '' }, tags[1], metrics.get('B'));
    expect(v.styleKey).toBe('value');
    expect(poolView(tw, { code: 'B', addedAt: '', reason: '', main: 'quality' }, tags[1], metrics.get('B')).styleKey).toBe('quality');
    expect(styleOptions(tw, tags[3], metrics.get('D'))).toEqual([]); // 不是成分也不在籃子：風格資料不足
  });
  it('權值股帶動的類股：狀態看排除最大權值股後的其餘公司，並加註記', () => {
    const v = poolView(tw, { code: 'B', addedAt: '', reason: '', main: 'quality' }, tags[1], metrics.get('B'));
    expect(v).toMatchObject({ sector: '半導體', sectorState: 'neutral', led: true });
  });
  it('四欄：兩邊都順風要回答同一陣風；有逆風要多寫理由；金融保險另外比', () => {
    const s = withPool(['A', 'C', 'E']);
    const views = poolViews(s, tw, tags, metrics);
    const a = views[0]; const c = views[1];
    expect(a).toMatchObject({ styleState: 'tail', sectorState: 'tail', sameAuto: true }); // 00938 超配電子零組件
    expect(entryMissing(a)).toEqual(['兩邊都順風：還沒回答是不是同一陣風', '還沒寫在能力圈裡的理由']);
    expect(entryMissing(c).some((t) => t.includes('逆著風'))).toBe(true);
    const done: PoolView = { ...a, entry: { ...a.entry, reason: '在這個產業工作過，知道客戶換供應商的成本', sameWind: { same: true, note: '' } } };
    expect(entryMissing(done)).toEqual([]);
    expect(views[2].fin).toBe(true);
    const chk = poolCheck2(views);
    expect(chk).toMatchObject({ n: 3, size: 'few', crowded: false, fin: ['E'], done: false });
    expect(chk.incomplete).toEqual(['A', 'C', 'E']);
    expect(chk.unanswered).toEqual(['A']);
    expect(poolLack(chk)).toContain('至少 5 家');
  });
  it('名單檢查：5–12 家、同一類股占一半以上＝集中；九宮格', () => {
    const mk = (code: string, sec: string, st: PoolView['styleState'], ss: PoolView['sectorState']): PoolView => ({
      entry: { code, addedAt: '', reason: '在這個產業工作過，知道客戶換供應商的成本', headReason: '市場看錯了折舊年限', sameWind: { same: false, note: '兩個來源' } },
      sector: sec, fin: false, styleKey: 'quality', styleState: st, sectorState: ss, led: false, sameAuto: null,
    });
    const views = [mk('1', '半導體', 'tail', 'tail'), mk('2', '半導體', 'tail', 'tail'), mk('3', '半導體', 'neutral', 'tail'), mk('4', '食品', 'head', 'neutral'), mk('5', '航運', 'tail', 'head'), mk('6', '其他', 'tail', null)];
    const chk = poolCheck2(views);
    expect(chk).toMatchObject({ n: 6, size: 'ok', top: ['半導體', 3], crowded: true, done: false });
    expect(poolLack(chk)).toContain('一半以上');
    expect(poolCheck2(views.slice(1)).crowded).toBe(false);
    expect(poolCheck2(views.slice(1)).done).toBe(true);
    expect(poolCheck2(Array.from({ length: 13 }, (_, i) => mk(String(i), `類${i}`, 'tail', 'neutral'))).size).toBe('many');
    const g = nineGrid(views);
    expect(g.cells['tail-tail']).toEqual(['1', '2']);
    expect(g.cells['tail-head']).toEqual(['5']);
    expect(g.one).toEqual(['6']);
  });
  it('加入與移出：不重複；移出時也從圈選拿掉', () => {
    let s = addToPool(EMPTY_RESEARCH, 'A', 't');
    s = addToPool(s, 'A', 't2');
    expect(s.pool).toHaveLength(1);
    s = removeFromPool({ ...s, picks: { codes: ['A'], why: '' } }, 'A');
    expect(s.pool).toEqual([]);
    expect(s.picks.codes).toEqual([]);
  });
});

describe('權重、圈選、快照、進度（R3）', () => {
  it('改權重必填理由、要加起來 100；看過排名之後才改會標記', () => {
    expect(changeWeights(EMPTY_RESEARCH, [50, 30, 30], '想加重品質', 't')).toContain('100');
    expect(changeWeights(EMPTY_RESEARCH, [50, 25, 25], '', 't')).toContain('理由');
    expect(changeWeights(EMPTY_RESEARCH, [40, 30, 30], '沒變', 't')).toContain('沒有變');
    const s = changeWeights({ ...EMPTY_RESEARCH, rankedAt: '2026-12-01' }, [50, 25, 25], '名單多半是景氣循環股', 't') as ResearchState;
    expect(s.weights).toEqual([50, 25, 25]);
    expect(s.weightLog).toEqual([{ at: 't', from: [40, 30, 30], to: [50, 25, 25], why: '名單多半是景氣循環股', afterRanking: true }]);
  });
  it('規則與門檻：改動必填理由並留紀錄；畫面單位與內部小數互換', () => {
    const hi = RULE_ITEMS.find((x) => x.key === 'hint.hi')!;
    const rd = RULE_ITEMS.find((x) => x.key === 'type.rdRev')!;
    expect(ruleValue(DEFAULT_RULES, hi)).toBe(6.5);
    expect(ruleValue(DEFAULT_RULES, rd)).toBe(8);
    expect(changeRule(EMPTY_RESEARCH, hi, 7, '', 't')).toContain('理由');
    expect(changeRule(EMPTY_RESEARCH, hi, 6.5, '沒有變', 't')).toContain('沒有變');
    const s = changeRule(EMPTY_RESEARCH, rd, 10, '名單裡多半是軟體公司', 't') as ResearchState;
    expect(s.rules.type.rdRev).toBeCloseTo(0.1, 10);
    expect(s.rules.hint).toEqual(DEFAULT_RULES.hint);
    expect(s.ruleLog).toHaveLength(1);
    expect(s.ruleLog[0]).toMatchObject({ key: 'type.rdRev', from: 0.08, why: '名單裡多半是軟體公司' });
    for (const it of RULE_ITEMS) expect(Number.isFinite(ruleValue(DEFAULT_RULES, it))).toBe(true);
  });
  it('圈 2–3 家；圈的不是前三名要寫理由', () => {
    expect(picksIssue(['A'], ['A', 'B', 'C'], '')).toContain('2–3');
    expect(picksIssue(['A', 'B', 'C', 'D'], ['A', 'B', 'C'], '')).toContain('最多');
    expect(picksIssue(['A', 'D'], ['A', 'B', 'C'], '')).toContain('理由');
    expect(picksIssue(['A', 'D'], ['A', 'B', 'C'], 'D 的在建工程明年完工')).toBeNull();
    expect(picksIssue(['A', 'B'], ['A', 'B', 'C'], '')).toBeNull();
  });
  it('季快照：同一季取代；跟上一季比哪個原始數字變了', () => {
    const raw = rawOf(metrics.get('A'))!;
    const q1 = { id: '2026Q2', at: 't1', date: '2026-08-20', weights: [40, 30, 30] as [number, number, number], rows: [{ code: 'A', raw, q: 5, m: 5, v: 5, total: 5, rank: 2, hint: null }] };
    let s = saveQSnapshot(EMPTY_RESEARCH, q1);
    s = saveQSnapshot(s, { ...q1, at: 't2' });
    expect(s.qsnaps).toHaveLength(1);
    const diff = snapDiff(q1, [{ code: 'A', raw: { ...raw, pe: 12, rel12: 0.4 }, q: 5, m: 6, v: 7, total: 5.9, rank: 1, hint: null }, { code: 'Z', raw, q: 1, m: 1, v: 1, total: 1, rank: 2, hint: null }]);
    expect(diff).toHaveLength(1);
    expect(diff[0]).toMatchObject({ code: 'A', dRank: -1 });
    expect(diff[0].dTotal).toBeCloseTo(0.9, 10);
    expect(diff[0].changed.sort()).toEqual(['pe', 'rel12']);
    expect(snapDiff(null, [])).toEqual([]);
    expect(quarterOf('2026-12-10')).toBe('2026Q4');
    expect(monthOf('2026-12-10')).toBe('2026-12');
  });
  it('漏斗的進度：上一步沒完成，下一步多一行「還缺」', () => {
    const p0 = progressOf(EMPTY_RESEARCH, { month: '2026-12', quarter: '2026Q3', poolDone: false, poolLack: '優勢池只有 0 家，至少 5 家才排得出高下' });
    expect(p0.next).toBe('wind');
    expect(p0.lacks.pool).toContain('風向');
    expect(p0.lacks.rank).toContain('至少 5 家');
    let s = saveMSnapshot(EMPTY_RESEARCH, { month: '2026-12', seenAt: 't', snap: { date: '2026-12-01', market: 0.2, styles: {}, sectors: {} } });
    expect(progressOf(s, { month: '2026-12', quarter: '2026Q3', poolDone: true, poolLack: null })).toMatchObject({ next: 'rank', done: { wind: true, pool: true, rank: false } });
    s = { ...s, picks: { codes: ['A', 'B'], why: '' }, qsnaps: [{ id: '2026Q3', at: 't', date: '', weights: [40, 30, 30], rows: [] }] };
    const p2 = progressOf(s, { month: '2026-12', quarter: '2026Q3', poolDone: true, poolLack: null });
    expect(p2.done.rank).toBe(true);
    expect(p2.next).toBe('diag');
    s = { ...s, cards: { A: { breaker: { text: '週轉率 1.2 次', confirmedAt: 't' } }, B: { breaker: { text: 'ROIC 15%', confirmedAt: 't' } } } };
    expect(progressOf(s, { month: '2026-12', quarter: '2026Q3', poolDone: true, poolLack: null }).next).toBeNull();
  });
});

describe('診斷卡的組裝（R4）', () => {
  const year = (y: number, k: number, p: Partial<FinYear> = {}): FinYear => ({
    y, rev: 1000 * k, gp: 400 * k, oi: 200 * k, pretax: 210 * k, tax: 42 * k, da: 50 * k, rd: 90 * k, sell: 30 * k, cash: 150 * k, fin_cur: 30 * k,
    debt: 200 * k, lease: 40 * k, goodwill: 20, intang: 30, ppe: 500 * k, ppe_gross: null, acc_dep: null, cip: null, equity: 700 * k, ocf: 230 * k, capex: 80 * k, ...p,
  });
  const ks = [1, 1.05, 1.1, 1.16, 1.22, 1.28, 1.34, 1.41, 1.48, 1.55, 1.63];
  const years = ks.map((k, i) => year(2015 + i, k, 2015 + i === 2022 ? { oi: 60 * k, pretax: 65 * k, tax: 13 * k, rev: 900 * k } : {}));
  const peers = [0.1, 0.12, 0.3, 0.18, 0.08].map((r, i) => ({ code: `P${i}`, name: `同業${i}`, roic: Object.fromEntries(Array.from({ length: 10 }, (_, k) => [String(2016 + k), r + (2016 + k === 2022 ? -0.05 : 0)])), ic3g: 0.1 * i, age: 0.5, margin: 0.1, turnover: 1.2 }));
  const stock: ResearchStock = {
    code: 'X', status: 'ok', unit: '百萬元', years, ttm: { period: '2026Q3', rev: 1700, oi: 340, ebitda: 420, ocf: 380, capex: 130, eps: 5, cash: 250, fin_cur: 50, debt: 330, lease: 65, equity: 1150 },
    mcap: 6000, price_date: '2026-12-10', price_1y: [100, 110, 120], peers: { gid: 'f-1', name: '示意', level: 'fine', note: null, rows: peers }, missing: ['ppe_gross', 'acc_dep', 'cip'],
    source: { name: '公開資訊觀測站', period: '2025Q4', fetched: null },
  };
  it('四個問題的數字都組得出來；判定只用規則', () => {
    const m = diagModel(stock, undefined, DEFAULT_RULES);
    expect(m.latest!.y).toBe(2025);
    expect(m.allTypes).toContain('intangible');
    expect(m.span).toBe(5);
    expect(m.bad.min!.y).toBe(2022);
    expect(m.pos.n).toBe(6);
    expect(m.industryWide).toBe(true); // 同業 2022 也比平常差
    expect(m.thresholds.map((t) => t.kind)).toEqual(['peer', 'own5']);
    expect(m.verdicts.level).toBe(m.latest!.roic! >= m.pos.median! ? 'yes' : 'no');
    expect(['yes', 'watch', 'no']).toContain(m.verdicts.direction);
    expect(m.ev).toBeCloseTo(6000 + 330 + 65 - 250, 6);
    expect(m.evIc).toBeGreaterThan(0);
    expect(m.growth).toHaveLength(3);
    expect(m.revCagr3).toBeGreaterThan(0);
    expect(m.misuse.every((x) => typeof x.ok === 'boolean')).toBe(true);
    expect(m.misuse.find((x) => x.id === 'rd')!.ok).toBe(true); // 無形資產密集型已做研發資本化
    expect(m.versions.find((v) => v.key === 'gross_ppe')!.note).toContain('資料不足');
    const rv = reverseView(m, m.pos.median)!;
    expect(rv.nopat).toBeCloseTo((m.pos.median as number) * (m.latest!.ic as number), 6);
    const text = expectSentence(m);
    if (text) expect(text).toMatch(/長期成長/);
  });
  it('成長的讀數（預留給第 ⑥ 段 GARP）：隱含成長的區間、報表成長、手填的有機成長與兩個落差；沒有數字就是 null', () => {
    const m = diagModel(stock, undefined, DEFAULT_RULES);
    const g = growthReadings(m);
    expect(g.ronics).toBe(m.growth);
    expect(g.reported).toBe(m.revCagr3);
    expect(g.organic).toBeNull();
    expect(g.organicGap).toBeNull();
    if (g.implied) {
      expect(g.implied.lo).toBeLessThanOrEqual(g.implied.hi);
      expect(g.actualKind).toBe(g.reported === null ? null : 'reported');
      if (g.reported !== null) expect(g.impliedGap).toEqual({ lo: g.reported - g.implied.hi, hi: g.reported - g.implied.lo });
    } else expect(g.impliedGap).toBeNull();
    // 手填有機成長 5%：實際成長改用手填的，並多一個「有機 − 報表」的落差
    const h = growthReadings(m, { manual: { organic: 0.05 } });
    expect(h.organic).toBe(0.05);
    expect(h.actualKind).toBe('organic');
    expect(h.organicGap).toBe(h.reported === null ? null : 0.05 - h.reported);
    if (h.implied) expect(h.impliedGap).toEqual({ lo: 0.05 - h.implied.hi, hi: 0.05 - h.implied.lo });
  });

  it('手動輸入附註數字後，設備毛額版與在建工程版才算得出來；推翻條件確認後才算完成', () => {
    const m = diagModel(stock, { manual: { ppe_gross: 3000, acc_dep: 2400, cip: 600 } }, DEFAULT_RULES);
    expect(m.age).toBeCloseTo(0.8, 6);
    expect(m.versions.find((v) => v.key === 'gross_ppe')!.applies).toBe(true); // 比同業中位數 0.5 高 30 個百分點
    expect(m.versions.find((v) => v.key === 'ex_cip')!.applies).toBe(true);
    expect(cardDone(undefined)).toBe(false);
    expect(cardDone({ breaker: { text: '週轉率沒有回到某個水準', confirmedAt: 't' } })).toBe(false); // 沒有數字
    expect(cardDone({ breaker: { text: '資本週轉率兩年內沒有回到 1.20 次以上', confirmedAt: 't' } })).toBe(true);
  });
  it('景氣循環型看 10 年並檢查低谷；手動勾選的型態', () => {
    const cyc = years.map((y) => (y.y % 3 === 0 ? { ...y, oi: (y.rev as number) * 0.02 } : y));
    const m = diagModel({ ...stock, years: cyc }, { types: ['rollout'] }, DEFAULT_RULES);
    expect(m.cyclical).toBe(true);
    expect(m.span).toBe(10);
    expect(m.allTypes).toContain('rollout');
  });
});

describe('研究節奏（R6）', () => {
  const base = { today: '2026-12-10', snapshotDate: '2026-12-01', periods: { A: '2026Q3', B: '2026Q3' }, fys: { A: 2025, B: 2025 }, events: [], hits: {}, nameOf: (c: string) => `公司${c}` };
  it('每月一列；有優勢池才有每季的 QMV；有確認過推翻條件的卡才有診斷卡與年度檢查', () => {
    expect(cadence(EMPTY_RESEARCH, base).map((x) => x.kind)).toEqual(['month']);
    const s: ResearchState = { ...withPool(['A', 'B']), picks: { codes: ['A', 'B'], why: '' }, cards: { A: { breaker: { text: 'ROIC 掉到 15% 以下', confirmedAt: 't', metric: 'roic', op: '<', value: 15 } } } };
    const items = cadence(s, { ...base, hits: { A: true } });
    expect(items.map((x) => x.key)).toEqual(['month:2026-12', 'qmv:2026Q3', 'card:A:2026Q3', 'year:2025']);
    expect(items[2].what).toContain('該重看判定');
    expect(items.every((x) => !x.done)).toBe(true);
    const acked = cadence({ ...s, acks: { 'month:2026-12': 't', 'card:A:2026Q3': 't' } }, base);
    expect(acked.filter((x) => x.done).map((x) => x.kind)).toEqual(['month', 'card']);
  });
  it('事件：只提醒優勢池內公司、前 3 天到後 7 天的處置；文案只描述該看什麼', () => {
    const s = withPool(['A']);
    const ev = (date: string, code: string | null, type = '處置') => ({ date, type, code, name: code ? `公司${code}` : null, text: '處置開始' });
    const items = cadence(s, { ...base, events: [ev('2026-12-12', 'A'), ev('2026-12-12', 'Z'), ev('2026-12-30', 'A'), ev('2026-12-11', 'A', '除權息'), ev('2026-12-08', 'A')] });
    expect(items.filter((x) => x.kind === 'event').map((x) => x.key)).toEqual(['event:A:2026-12-12:處置', 'event:A:2026-12-08:處置']);
    for (const x of items) expect(`${x.title}${x.what}`).not.toMatch(/買|賣|進場|出場|加碼|減碼/);
  });
});
