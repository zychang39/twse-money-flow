import { describe, expect, it } from 'vitest';
import type { Activity } from '../db/db';
import type { AttrFactors, AttrStock, Tailwind } from '../data/types';
import before from './__fixtures__/flow_before_m8.json';
import { flowStreak, flowXp, xpLedger, type FlowInput } from './ritual';
import { mapCells, litCount, shortName, studied } from './researchMap';
import { EMPTY_DESK } from './desk/state';
import { normResearch } from './research/state';
import { EMPTY_FLOW2, type Flow2, type TodayInput, candidates, latestRows, nextBatch, normFlow2, pickToday, quizOf, reportDue, windNews } from './today3';
import { makeCalendar } from './tradingCalendar';

const base = (over: Partial<TodayInput> = {}): TodayInput => ({
  batch: '2026-12-24', done: new Set(), prev: [], nameOf: (c) => ({ 2912: '統一超', 2330: '台積電', 2382: '廣達' })[c] ?? c, holds: [], desk: [], thesis: [], codes: [], latest: new Map(), floors: new Map(),
  events: [], wind: null, reviews: [], week: null, movers: [], quiz: ['2330', '2382', '2912'], game: true, ...over,
});
const latest = latestRows({ date: 'x', columns: ['code', 'ym', 'yoy', 'yoy_prev', 'period', 'eps', 'eps_ly'], rows: [['2912', '2026-11', 5.92, 8.1, '2026Q3', 2.91, 2.75], ['2330', '2026-11', -3, null, '2026Q3', 15, null]] });

describe('今天 3 件事', () => {
  it('順序：碰到條件 → 新事件 → 風向與檢討 → 自選異動 → 猜一題；同一類最多 2 件', () => {
    const a = base({
      holds: [{ code: '2330', items: [{ label: '觸及停損 900', detail: '收盤 890' }] }], desk: [{ code: '2912', state: 'hit', line: '碰到推翻條件：ROIC 9%', period: '2026Q3' }],
      codes: ['2912', '2330'], latest, wind: { month: '2026-12', seen: false, changed: [{ name: '半導體', from: 'neutral', to: 'tail' }], tails: ['半導體'] }, movers: [{ code: '2382', name: '廣達', text: '漲 5%' }],
    });
    expect(candidates(a).map((x) => x.kind)).toEqual(['hold', 'desk', 'revenue', 'revenue', 'report', 'wind', 'movers', 'quiz']);
    expect(pickToday(a).map((x) => x.kind)).toEqual(['hold', 'desk', 'revenue']);
    expect(pickToday(a).filter((x) => x.risk)).toHaveLength(2);
    const many = base({ holds: ['1', '2', '3', '4'].map((code) => ({ code, items: [{ label: '接近停損', detail: '' }] })), movers: [{ code: '1', name: '甲', text: 'x' }] });
    expect(pickToday(many).map((x) => x.kind)).toEqual(['hold', 'hold', 'movers']);
  });
  it('營收：直接看得到年增、前一個月、跟自己定的底線比；太舊的不算新', () => {
    const [r] = candidates(base({ codes: ['2912'], latest, floors: new Map([['2912', 0.09]]) }));
    expect(r).toMatchObject({ id: 'rev:2912:2026-11', title: '統一超 11 月營收年增 5.9%' });
    expect(r.body).toEqual(['前一個月年增 8.1%。', '低於你定的底線 9.0%；要不要推翻看年報，先記著。']);
    expect(candidates(base({ batch: '2027-01-29', codes: ['2912'], latest })).some((x) => x.kind === 'revenue')).toBe(false);
  });
  it('財報：法定期限後 45 天內算新；研究桌已經提醒的不重複', () => {
    expect([reportDue('2026Q3'), reportDue('2026Q4')]).toEqual(['2026-11-14', '2027-03-31']);
    expect(candidates(base({ codes: ['2912'], latest })).find((x) => x.kind === 'report')!.title).toBe('統一超 2026Q3 每股盈餘 2.91 元');
    const desk = [{ code: '2912', state: 'check', line: '…', period: '2026Q3' }];
    expect(candidates(base({ codes: ['2912'], latest, desk })).filter((x) => x.kind === 'report')).toHaveLength(1);
  });
  it('連續 10 個交易日（什麼都沒做）：每天都跟當天資料有關，沒有連續兩天完全相同', () => {
    const cal = makeCalendar({ closed: ['2026-12-25'] });
    let f: Flow2 = EMPTY_FLOW2; let d = '2026-12-14'; const seen: string[] = [];
    for (let i = 0; i < 10; i++) {
      f = nextBatch(f, base({ batch: d, codes: ['2912', '2330'], latest, wind: { month: d.slice(0, 7), seen: false, changed: [], tails: [] }, movers: i % 2 ? [{ code: '2382', name: '廣達', text: '漲 5%' }] : [] }));
      const ids = f.today!.items.map((x) => x.id).join();
      expect(f.today!.items).toHaveLength(3);
      expect(ids).not.toBe(seen[seen.length - 1]);
      seen.push(ids);
      d = cal.onOrAfter(new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10));
    }
    expect(new Set(seen).size).toBeGreaterThan(2);
  });
  it('連續 10 個交易日（每天做完）：做過的不再出現，不夠時用猜一題補，不湊無關的', () => {
    let f: Flow2 = EMPTY_FLOW2; const done = new Set<string>(); const all: string[] = [];
    for (let i = 0; i < 10; i++) {
      const batch = `2026-12-${String(7 + i).padStart(2, '0')}`;
      f = nextBatch(f, base({ batch, done, codes: ['2912', '2330'], latest }));
      for (const x of f.today!.items) { expect(all).not.toContain(x.id); all.push(x.id); done.add(x.id); }
      expect(f.today!.items.length).toBeGreaterThan(0);
    }
    expect(all.filter((x) => x.startsWith('quiz:')).length).toBeGreaterThan(5);
  });
  it('同一天的內容固定；關掉遊戲化不出猜一題；讀回壞資料不會壞', () => {
    const f = nextBatch(EMPTY_FLOW2, base({}));
    expect(nextBatch(f, base({ holds: [{ code: '1', items: [{ label: 'x', detail: 'y' }] }] }))).toBe(f);
    expect(pickToday(base({ game: false }))).toEqual([]);
    expect(normFlow2({ today: { batch: 1 }, keep: 1 })).toEqual({ v: 1, today: null, keep: 1 });
    expect(normFlow2(JSON.parse(JSON.stringify(f)))).toEqual(f);
  });
  it('標題與內容沒有買賣字眼', () => {
    const a = base({ codes: ['2912', '2330'], latest, holds: [{ code: '1', items: [{ label: '觸及停損', detail: 'x' }] }], reviews: [{ id: 't', name: '甲', closedAt: '2026-12-20' }], week: '2026-12-21', events: [{ date: '2026-12-25', type: '法說會', code: '2912', text: '14:00' }], movers: [{ code: '1', name: '甲', text: 'x' }] });
    for (const x of candidates(a)) expect(`${x.title}${x.body.join('')}${x.go ?? ''}`).not.toMatch(/買|賣|推薦|目標價/);
  });
});

describe('猜一題', () => {
  const n = 14;
  const f = { months: Array.from({ length: n }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`), end_dates: [], partial: false, rf_annual: 0, rf: Array(n).fill(0), mkt: Array(n).fill(0.01), f: {} } as unknown as AttrFactors;
  const st = (r: number, ind: number): AttrStock => ({ code: '1', r: Array(n).fill(r), ind: Array(n).fill(ind), peer: [], sector: null, peers: null, fit: {}, window: null, capm: { b: { mkt: 1 } }, full: { b: { ind: 1 } }, dropped: [], styles: {}, held: {}, main: null }) as unknown as AttrStock;
  it('最大的那一塊就是答案；三塊加起來等於總報酬', () => {
    const q = quizOf(f, st(0.05, 0.03), null, '甲')!;
    expect(q.answer).toBe('sector');
    expect(q.parts.market + q.parts.sector + q.parts.own).toBeCloseTo(q.total, 10);
    expect(quizOf(f, st(0.05, 0), null, '甲')!.answer).toBe('own');
    // 跌的時候：看拖累最多的
    expect(quizOf(f, st(-0.05, -0.05), null, '甲')).toMatchObject({ up: false, answer: 'sector' });
  });
  it('差不多大、或算不出來 → 換下一家', () => {
    expect(quizOf(f, st(0.02, 0.01), null, '甲')).toBeNull();
    expect(quizOf(f, null, null, '甲')).toBeNull();
    expect(quizOf(f, { ...st(0.05, 0), full: null }, null, '甲')).toBeNull();
  });
});

describe('連續天數與經驗值', () => {
  const cal = makeCalendar(before.calendar);
  const old = { cal, activities: before.activities as Activity[], trades: before.trades as unknown as FlowInput['trades'], riskLimit: 10000, now: before.now };
  const item = (id: string, at: string, batch = at.slice(0, 10)): Activity => ({ id: `x${id}`, type: 'today_item', day: at.slice(0, 10), at, meta: { id, batch } });
  it('改版前的紀錄：經驗值、連續、寬限、每日狀態跟舊程式算的一模一樣', () => {
    const k = flowStreak(old);
    expect({ xp: flowXp(old), current: k.current, best: k.best, graceLeft: k.graceLeft, days: k.days }).toEqual(before.expect);
  });
  it('做完 1 件就延續，3 件全做完另外標記；休市日不中斷', () => {
    const activities = [item('a', '2026-12-23T12:00:00Z'), item('b', '2026-12-24T12:00:00Z'), item('c', '2026-12-24T12:01:00Z'), item('d', '2026-12-24T12:02:00Z')];
    const k = flowStreak({ cal, trades: [], riskLimit: 1, activities, now: '2026-12-27T04:00:00Z' }); // 12/25 休市、12/26–27 週末
    expect(k.current).toBe(2);
    expect(k.days.slice(-2).map((d) => [d.state, !!d.full])).toEqual([['done', false], ['done', true]]);
  });
  it('每件 5、跟舊步驟合計每日最多 15；多做一件不會變少；同一件只算一次', () => {
    const day = '2026-12-24'; const t = (m: number) => `${day}T12:${String(m).padStart(2, '0')}:00Z`;
    const steps: Activity[] = [{ id: 's1', type: 'market_viewed', day, at: t(0) }, { id: 's2', type: 'movers_viewed', day, at: t(1), meta: { codes: '' } }, { id: 's3', type: 'screener_viewed', day, at: t(2) }];
    const xp = (activities: Activity[]) => flowXp({ cal, trades: [], riskLimit: 1, activities, now: '2026-12-24T14:00:00Z' });
    expect(xp([item('a', t(3))])).toBe(5);
    expect(xp([item('a', t(3)), item('a', t(9))])).toBe(5);
    expect(xp(['a', 'b', 'c', 'd'].map((x, i) => item(x, t(3 + i))))).toBe(15);
    expect(xp(steps)).toBe(15);
    let last = 0; const acc: Activity[] = [];
    for (const a of [item('a', t(0)), ...steps, item('b', t(8)), item('c', t(9))]) { acc.push(a); const v = xp(acc); expect(v).toBeGreaterThanOrEqual(last); last = v; }
    expect(last).toBe(15);
    expect(new Set(xpLedger({ cal, trades: [], riskLimit: 1, activities: [item('a', t(3))], now: t(9) }).map((e) => e.kind))).toEqual(new Set(['today']));
  });
});

describe('研究地圖與風向', () => {
  const tw = { date: '2026-12-01', styles: [{ key: 'value', state: 'tail', prev: 'neutral' }], sectors: [
    { key: '半導體', state: 'tail', prev: 'neutral', led: false }, { key: '航運', state: 'neutral', prev: 'tail', led: false }, { key: '光電', state: 'tail', prev: 'tail', led: true, ex_top: { state: 'neutral' } }] } as unknown as Tailwind;
  it('確認過假設的公司點亮它的類股', () => {
    const desk = { ...EMPTY_DESK, items: [{ code: '2330', status: 'active' as const, addedAt: '', texts: {}, acks: {}, confirmed: { at: '', period: null, texts: {} as never, rules: [], facts: {} } }, { code: '2603', status: 'active' as const, addedAt: '', texts: {}, acks: {} }] };
    const codes = studied(desk, normResearch({ cards: { 3008: { breaker: { text: 'x 1', confirmedAt: 'y' } }, 1101: {} } }));
    expect(codes).toEqual(['2330', '3008']);
    const cells = mapCells(tw, [{ code: '2330', sector: '半導體' }, { code: '3008', sector: '光電' }, { code: '2603', sector: '航運' }] as never, codes);
    expect(cells.map((c) => [c.short, c.codes, c.state])).toEqual([['半導', ['2330'], 'tail'], ['航運', [], 'neutral'], ['光電', ['3008'], 'neutral']]);
    expect(litCount(cells)).toBe(2);
    expect(shortName('食品')).toBe('食品');
  });
  it('換月：轉順風的先列；看過就不再出現', () => {
    const w = windNews(tw, () => false)!;
    expect(w).toMatchObject({ month: '2026-12', seen: false, tails: ['半導體'] });
    expect(w.changed.map((c) => c.name)).toEqual(['價值風格', '半導體', '航運']);
    expect(windNews(tw, () => true)!.seen).toBe(true);
    const [x] = candidates(base({ wind: w }));
    expect([x.title, x.body]).toEqual(['12 月風向：3 個變了', ['轉順風：價值風格、半導體。', '不再順風：航運。', '現在順風的類股：半導體。']]);
  });
});
