import { describe, expect, it } from 'vitest';
import { companyModel } from '../company/model';
import type { FinYear } from '../research/roic';
import { EMPTY_RESEARCH, normResearch } from '../research/state';
import type { ResearchStock } from '../research/types';
import { METRIC_KEYS, type VRow } from '../vincent/types';
import { ackItem, activeRules, checkRules, confirmItem, deskLine, draft, draftQuestions, draftRules, handoff, handoffText, parseRules, ruleText, shown, whyListed, wrongIssue } from './draft';
import { type Cand, type ShortFile, acceptProposal, addToList, freezeList, listCodes, pickList, propose, removeFromList, repick } from './list';
import { type DeskItem, EMPTY_DESK, addItem, cycleSector, importResearch, normDesk, overCap } from './state';

const NOW = '2026-12-27T01:00:00Z';
const cand = (code: string, sector: string | null, total: number, over: Partial<Cand> = {}): Cand => ({ code, sector, styles: [], tails: [], q: total, m: total, v: total, total, vLegs: 2, roic3: 0.2, rel12: 0.1, fcfYield: 0.05, cash: 1, ...over });
const file = (over: Partial<ShortFile> = {}): ShortFile => ({
  month: '2026-12', date: '2026-12-01', size: 10, per_sector: 3, eligible: 700, states: { 半導體: 'tail' }, aside: [], fin: [],
  tail: [1, 2, 3, 4, 5].map((i) => cand(`10${i}`, '半導體', 9 - i / 10, { tails: ['半導體'] })).concat([cand('201', '航運', 8, { tails: ['style:value'] })]),
  neutral: Array.from({ length: 12 }, (_, i) => cand(`3${10 + i}`, `類${i % 5}`, 7 - i / 10)), ...over,
});

describe('每月名單', () => {
  it('順風優先、同類股最多 3 家、不夠用中性的補到 10 家', () => {
    const xs = pickList(file(), EMPTY_DESK);
    expect(xs).toHaveLength(10);
    expect(xs.slice(0, 4).map((x) => x.code)).toEqual(['101', '102', '103', '201']);
    expect(xs.filter((x) => x.sector === '半導體')).toHaveLength(3);
    expect(xs.slice(4).every((x) => x.tier === 'neutral')).toBe(true);
  });
  it('不碰的類股不列；熟悉的在同一陣風裡先取', () => {
    expect(pickList(file(), { know: [], skip: ['半導體'] }).some((x) => x.sector === '半導體')).toBe(false);
    const xs = pickList(file(), { know: ['航運', '類4'], skip: [] });
    expect(xs[0].code).toBe('201');
    expect(xs.find((x) => x.tier === 'neutral')!.sector).toBe('類4');
  });
  it('還沒有自己的名單就直接看這個月的；下個月只提建議，按一下才換，自己加的不會被移出', () => {
    let d = freezeList(file(), EMPTY_DESK, NOW);
    expect(d.list).toHaveLength(10);
    d = addToList(removeFromList(d, '103'), '9999', NOW);
    expect(propose(file(), d)).toBeNull(); // 同一個月不再提
    const next = file({ month: '2027-01', tail: file().tail.slice(1) });
    const p = propose(next, d)!;
    expect(p.add.map((x) => x.code)).toContain('104');
    expect(p.drop.map((x) => x.code)).toEqual(['101']);
    expect(d.list.some((x) => x.code === '101')).toBe(true); // 還沒按
    const after = acceptProposal(next, d, NOW);
    expect(after.list.some((x) => x.code === '101')).toBe(false);
    expect(after.list.some((x) => x.code === '9999')).toBe(true);
    expect(propose(next, after)).toBeNull();
  });
  it('只是看過名單：下個月也只提建議，不會整份自己換掉；把整份移光之後不會自己長回來', () => {
    const seen = freezeList(file(), EMPTY_DESK, NOW);
    const next = file({ month: '2027-01', tail: [], neutral: Array.from({ length: 10 }, (_, i) => cand(`5${10 + i}`, `乙${i % 5}`, 6)) });
    expect(listCodes(next, seen)).toEqual(seen.list.map((x) => x.code));
    expect([propose(next, seen)!.add.length, propose(next, seen)!.drop.length]).toEqual([10, 10]);
    const empty = seen.list.reduce((d, x) => removeFromList(d, x.code), seen);
    expect(listCodes(file(), empty)).toEqual([]);
    expect(freezeList(file(), empty, NOW)).toBe(empty);
    expect(propose(next, empty)!.add).toHaveLength(10);
  });
  it('改了熟悉／不碰：這個月的名單重挑；自己加的留著、自己移除的不放回來；上個月的名單不動', () => {
    let d = addToList(removeFromList(freezeList(file(), EMPTY_DESK, NOW), '201'), '9999', NOW);
    d = repick(file(), { ...d, skip: ['半導體'] }, NOW);
    const codes = d.list.map((x) => x.code);
    expect(codes.some((x) => x.startsWith('10'))).toBe(false);
    expect([codes.includes('9999'), codes.includes('201')]).toEqual([true, false]);
    const next = file({ month: '2027-01', tail: [], neutral: [cand('777', '乙', 6)] });
    expect(repick(next, d, NOW)).toBe(d);
    const kept = { ...d, month: '2027-01', gone: [] }; // 按了「這個月不動」
    expect(repick(next, { ...kept, know: ['乙'] }, NOW).list).toEqual(d.list);
    expect(repick(next, acceptProposal(next, d, NOW), NOW).list.map((x) => x.code)).toEqual(['777', '9999']);
  });
  it('每家的入選理由都有數字；估值只有一項時寫出來', () => {
    expect(whyListed(file().tail[0], 'tail')).toBe('半導體順風；綜合 8.9（品質 8.9・動能 8.9・估值 8.9）');
    expect(whyListed(cand('1', '甲', 7, { vLegs: 1, tails: ['style:value'] }), 'tail')).toContain('價值風格順風');
    expect(whyListed(cand('1', '甲', 7, { vLegs: 1 }), 'neutral')).toContain('估值只有一項');
  });
});

describe('使用者資料', () => {
  it('類股點一下：熟悉 → 不碰 → 取消', () => {
    let d = cycleSector(EMPTY_DESK, '航運'); expect(d.know).toEqual(['航運']);
    d = cycleSector(d, '航運'); expect([d.know, d.skip]).toEqual([[], ['航運']]);
    d = cycleSector(d, '航運'); expect([d.know, d.skip]).toEqual([[], []]);
  });
  it('超過 5 家只提醒，不擋', () => {
    let d = EMPTY_DESK;
    for (const c of ['1', '2', '3', '4', '5']) d = addItem(d, c, NOW);
    expect(overCap(d)).toBe(false);
    d = addItem(d, '6', NOW);
    expect(d.items).toHaveLength(6);
    expect(overCap(d)).toBe(true);
  });
  it('第一次打開把舊資料複製進來：原本的 research 一字不動；只做一次', () => {
    const r = normResearch({
      circle: { know: [{ name: '航運', why: '做過八年' }], skip: [{ name: '生技醫療', why: '看不懂臨床數據' }] },
      pool: [{ code: '2330', addedAt: '2026-10-01', reason: '供應鏈做了八年' }], picks: { codes: ['2330'], why: '' },
      cards: { 2330: { breaker: { text: 'ROIC 掉到 20% 以下', confirmedAt: NOW }, expect: '市場假設高檔', unsure: ['稼動率', ''] } },
    });
    const before = JSON.stringify(r);
    const d = importResearch(EMPTY_DESK, r, NOW);
    expect(JSON.stringify(r)).toBe(before);
    expect([d.know, d.skip, d.list.map((x) => [x.code, x.from])]).toEqual([['航運'], ['生技醫療'], [['2330', 'mine']]]);
    expect(d.items[0]).toMatchObject({ code: '2330', status: 'active', texts: { wrong: 'ROIC 掉到 20% 以下', market: '市場假設高檔', unsure: '稼動率' } });
    expect(importResearch(d, normResearch({ picks: { codes: ['1101'], why: '' } }), NOW)).toBe(d);
  });
  it('讀回來補齊、不丟掉不認得的欄位；舊版程式不讀 desk 這個鍵', () => {
    const d = normDesk({ know: ['甲'], skip: ['甲', '乙'], items: [{ code: '1', status: 'x', texts: { mine: 'a', zzz: 1 }, future: 1 }, { code: '1' }], cap: 99, future: 'keep' });
    expect([d.know, d.skip, d.cap, d.items.length, d.items[0].status]).toEqual([['甲'], ['乙'], 5, 1, 'watch']);
    expect((d as unknown as { future: string }).future).toBe('keep');
    expect((d.items[0] as unknown as { future: number }).future).toBe(1);
    expect(normDesk(null)).toEqual({ ...EMPTY_DESK });
    expect(Object.keys(EMPTY_RESEARCH)).not.toContain('desk');
  });
});

const year = (y: number, rev: number, oi: number, equity: number): FinYear => ({
  y, rev, gp: rev * 0.4, oi, pretax: oi, tax: oi * 0.2, da: 10, rd: 0, sell: 0, cash: 0, fin_cur: 0, debt: 0, lease: 0, goodwill: null, intang: 0, ppe: 100, ppe_gross: null, acc_dep: null, cip: null, equity, ocf: oi, capex: 20, acq: 0,
});
const stock = (n = 8, over: Partial<ResearchStock> = {}): ResearchStock => ({
  code: '1111', status: 'ok', unit: '百萬元', years: Array.from({ length: n }, (_, i) => year(2018 + i, 1000 * 1.08 ** i, 150 * 1.08 ** i, 700 * 1.03 ** i)),
  ttm: { period: '2026Q3', rev: 1800, oi: 270, ebitda: 300, ocf: 260, capex: 40, eps: 5, cash: 0, fin_cur: 0, debt: 0, lease: 0, equity: 900 },
  mcap: 4000, price_date: '2026-12-24', price_1y: [], missing: [], source: { name: 'x', period: '2026Q3', fetched: null },
  peers: { gid: 'g', name: '甲', level: 'fine', note: null, rows: ['1111', 'a', 'b', 'c', 'd', 'e'].map((code, i) => ({ code, name: code, roic: { 2025: i ? 0.05 * i : 0.2 }, ic3g: 0.05 * i, age: null })) }, ...over,
});
const vrow = { ...(Object.fromEntries(METRIC_KEYS.map((k) => [k, null])) as unknown as VRow), code: '1111', fin: false, fy: 2025, period: '2026Q3', why: {}, na: [] };
const model = (s: ResearchStock | null) => companyModel({ code: '1111', name: '甲公司', stock: s, v: vrow, flags: undefined, metric: undefined, research: null });
const item = (over: Partial<DeskItem> = {}): DeskItem => ({ code: '1111', status: 'active', addedAt: NOW, texts: {}, acks: {}, ...over });

describe('規則草稿', () => {
  const c = model(stock()); const d = draft(c);
  it('每一句都由畫面上的數字組成；沒有買賣字眼', () => {
    for (const [k, t] of Object.entries(d.texts)) { expect(t.length, k).toBeGreaterThan(8); expect(t).not.toMatch(/買|賣|推薦|目標價|NaN|undefined|—/); }
    expect(d.texts.mine).toMatch(/每年 8\.0%/);
    expect(d.texts.market).toContain('付給成長');
  });
  it('推翻條件一定有數字與期限', () => {
    expect(d.rules.map((r) => r.metric)).toEqual(['growth', 'roic']);
    expect(d.rules.every((r) => r.fromY === 2026)).toBe(true);
    expect(ruleText(d.rules[0])).toMatch(/^2026 年報（2027\/3\/31 前公布）營收年成長低於 \d+\.\d%$/);
    expect(wrongIssue(d.texts.wrong)).toBeNull();
    expect(wrongIssue('基本面轉差')).toContain('數字');
    expect(wrongIssue('營收低於 6%')).toContain('期限');
    expect(wrongIssue('2027 年報營收年成長低於 6%')).toBeNull();
  });
  it('門檻離現在不遠：ROIC 掉兩成或掉到同業中位數以下就算；要求加快的，加快不到一半就算', () => {
    const roic = (p: number[], own: number) => { const st = stock(); st.peers!.rows.forEach((x, i) => { x.roic = { 2025: i ? p[i - 1] : own }; }); const m = model(st); return { now: m.m!.latest!.roic!, rule: draftRules(m).find((r) => r.metric === 'roic')!.value }; };
    const far = roic([0.01, 0.01, 0.01, 0.02, 0.02], 0.2); // 同業很低：不能拿同業中位數當門檻
    expect(far.rule).toBeGreaterThanOrEqual(far.now * 0.8 - 0.005);
    const near = roic([0.9, 0.9, 0.9, 0.9, 0.9], 0.2); // 同業比自己高：看自己掉兩成
    expect(near.rule).toBeGreaterThanOrEqual(near.now * 0.8 - 0.005);
    const rich = model(stock(8, { mcap: 9000 })); // 價格要求的比做到的快
    const g = draftRules(rich).find((r) => r.metric === 'growth')!;
    expect(rich.r!.verdicts.paid).toBe('no');
    if (rich.r!.lo !== null) { expect(g.value).toBeGreaterThan(rich.x!.total!); expect(g.value).toBeLessThan(rich.r!.lo); }
  });
  it('金融業、財報還在補抓、虧損的公司：草稿也有數字與期限，不用打字就能確認，年報公布後照樣判斷', () => {
    const with_ = (over: Partial<VRow>, s: ResearchStock | null) => companyModel({ code: '1111', name: '甲', stock: s, v: { ...vrow, ...over }, flags: undefined, metric: undefined, research: null });
    for (const [s, over] of [[stock(8, { status: 'fin', years: [] }), { fin: true, pb: 1.36, pe: 11.21 }], [null, { pb: 1.2, pe: 10 }], [null, { pb: 2, pe: null }], [null, {}]] as const) {
      const m = with_(over, s); const x = draft(m);
      expect(wrongIssue(x.texts.wrong)).toBeNull();
      expect(typeof confirmItem(item(), x, m, NOW)).toBe('object');
      expect(x.texts.mine).not.toMatch(/水準 以上| {2}/);
    }
    const fin = draftRules(with_({ fin: true, pb: 1.36, pe: 11.21 }, null));
    expect(ruleText(fin[0])).toBe('2026 年報（2027/3/31 前公布）ROE 低於 9.5%');
    expect(checkRules(fin, null, { ...vrow, fy: 2026, pb: 1, pe: 20 })[0].state).toBe('hit');
    expect(checkRules(fin, null, { ...vrow, fy: 2026, pb: 1.2, pe: 10 })[0].state).toBe('ok');
    expect(checkRules(fin, null, { ...vrow, fy: 2025, pb: 1, pe: 20 })[0].state).toBe('wait');
  });
  it('改寫推翻條件之後照改寫的判斷，不再用舊的規則；看不懂的不猜', () => {
    expect(parseRules('2027 年報毛利率低於 45%')).toEqual([{ metric: 'gm', op: '<', value: 0.45, fromY: 2027 }]);
    expect(parseRules(d.texts.wrong)).toEqual(d.rules.map((r) => ({ ...r, value: expect.closeTo(r.value, 6) })));
    expect(parseRules('2027 年報週轉率不到 0.8 次；或 ROIC 跌破 12%。').map((r) => [r.metric, r.value, r.fromY])).toEqual([['turnover', 0.8, 2027], ['roic', 0.12, 2027]]);
    for (const t of ['2027 年第 2 季毛利率低於 30%', '兩年內週轉率沒有回到 0.40 次以上', '2027 年報營收與毛利率都低於 5%', '毛利率低於 5%', '2027 年報 EPS 低於 3 元', '2027 年報毛利率沒有達到 45%', '2027 年報毛利率未達到 45%', '2027 年報 ROIC 無法超過 10%', '2027 年報毛利率不低於 45%', '2027 年報週轉率沒有回到 0.40 次以上']) expect(parseRules(t), t).toEqual(t.includes('營收與') ? [{ metric: 'gm', op: '<', value: 0.05, fromY: 2027 }] : []);
    expect(parseRules('2027 年報 ROIC 不到 10%')).toHaveLength(1);
    const ok = confirmItem(item(), d, c, NOW) as DeskItem;
    expect(activeRules(ok)).toEqual(d.rules);
    const own = { ...ok, texts: { wrong: '2026 年報毛利率低於 5%' } };
    expect(activeRules(own).map((r) => r.metric)).toEqual(['gm']);
    expect(ok.confirmed!.rules).toEqual(d.rules); // 確認當時的那份不變
  });
  it('新的年報進來自動判斷：碰到、沒碰到、還沒公布', () => {
    const rules = draftRules(c);
    expect(checkRules(rules, stock()).map((x) => x.state)).toEqual(['wait', 'wait']);
    expect(checkRules(rules, stock(9)).map((x) => x.state)).toEqual(['ok', 'ok']);
    const bad = stock(9); bad.years[8] = { ...bad.years[8], rev: bad.years[7].rev! * 0.9, oi: 20 };
    const got = checkRules(rules, bad);
    expect(got.map((x) => x.state)).toEqual(['hit', 'hit']);
    const line = deskLine(item({ confirmed: { at: NOW, period: '2026Q3', texts: d.texts, rules, facts: {} } }), d, got, '2026Q4');
    expect(line).toMatchObject({ state: 'hit', label: '該重看' });
    expect(line.line).toContain('低於你定的');
    // 看過之後不再提醒同一件事
    const seen = ackItem(item({ confirmed: { at: NOW, period: '2026Q3', texts: d.texts, rules, facts: {} } }), got, '2026Q4', NOW);
    expect(Object.keys(seen.acks)).toEqual(['hit:growth:0.08:2026', 'hit:roic:0.19:2026', 'check:2026Q4']);
    expect(deskLine(seen, d, got, '2026Q4').state).toBe('ok');
  });
  it('改寫過的用使用者的；確認後資料再變也不會改', () => {
    const own = item({ texts: { mine: '新廠第二年就能滿載' } });
    expect(shown(own, d, 'mine')).toEqual({ text: '新廠第二年就能滿載', draft: false });
    const ok = confirmItem(own, d, c, NOW) as DeskItem;
    const later = draft(model(stock(9, { mcap: 9000 })));
    expect(later.texts.market).not.toBe(d.texts.market);
    expect(shown(ok, later, 'mine').text).toBe('新廠第二年就能滿載');
    expect(shown(ok, later, 'market').text).toBe(d.texts.market);
    expect(ok.confirmed!.rules).toHaveLength(2);
    // 自己改寫的推翻條件：沒有數字或期限擋下；系統不假裝會判斷
    expect(confirmItem(item({ texts: { wrong: '基本面轉差' } }), d, c, NOW)).toContain('數字');
    expect((confirmItem(item({ texts: { wrong: '2027 年第 2 季毛利率低於 30%' } }), d, c, NOW) as DeskItem).confirmed!.rules).toEqual([]);
  });
  it('三個問題：價格的賭注與亮的警訊排前面，一定湊滿三題', () => {
    expect(new Set(draftQuestions(c)).size).toBe(3);
    const pricey = draftQuestions(model(stock(8, { mcap: 20000 })));
    expect(pricey[0]).toMatch(/加快到|說不通/);
  });
  it('資料不足、金融保險也有草稿，不留空白', () => {
    for (const s of [null, stock(8, { status: 'fin', years: [] })]) {
      const x = draft(model(s));
      for (const t of Object.values(x.texts)) expect(t.length).toBeGreaterThan(5);
    }
  });
  it('交接單：每一格不是數字就是原因；可以整張複製', () => {
    const rows = handoff(c, undefined, d, { view: null, cand: null });
    expect(rows).toHaveLength(14);
    for (const r of rows) expect(r.v, r.k).not.toMatch(/^$|undefined|NaN/);
    const t = handoffText('甲公司', '1111', '2026Q3', rows);
    expect(t).toContain('第一階段交接單｜甲公司 1111');
    expect(t).toContain('非投資建議');
  });
});

describe('每季看一次', () => {
  const c = model(stock()); const d = draft(c);
  it('確認之後公布新的一季才提醒；看過就不再提醒；觀察的只看推翻條件', () => {
    const x = confirmItem(item(), d, c, NOW) as DeskItem;
    expect(deskLine(x, d, [], '2026Q3').state).toBe('ok');
    expect(deskLine(x, d, [], '2026Q4')).toMatchObject({ state: 'check', label: '看一次' });
    expect(deskLine(ackItem(x, [], '2026Q4', NOW), d, [], '2026Q4').state).toBe('ok');
    expect(deskLine({ ...x, status: 'watch' }, d, [], '2026Q4').state).toBe('ok');
  });
});
