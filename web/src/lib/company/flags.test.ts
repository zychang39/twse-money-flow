import { describe, expect, it } from 'vitest';
import { COMPANY, type FlagsFile, decodeFlags, fmtSignal, isHit, signalText, warnSummary } from './flags';

const signals = [...COMPANY.warn, ...COMPANY.lean].flatMap((c) => c.signals.map((s) => s.id));
const file = (warn: string[], warnNa: string[], v: Record<string, number>, why: Record<string, number> = {}): FlagsFile => ({
  date: '2026-12-24', columns: ['code', 'warn', 'warnNa', 'lean', 'leanNa', 'v', 'why', 'asof'], signals, reasons: ['財報附註補抓中'], asof: ['2026Q3'], count: { warn: {}, lean: {} }, total: 1,
  rows: [['2330', warn, warnNa, [], [], signals.map((s) => v[s] ?? null), Object.fromEntries(Object.entries(why).map(([k, i]) => [signals.indexOf(k), i])), signals.map((s) => (s in v ? 0 : null))]],
});

describe('公司研究的警訊', () => {
  it('六種警訊、四種值得看，名稱都有要問的問題', () => {
    expect(COMPANY.warn).toHaveLength(6);
    expect(COMPANY.lean).toHaveLength(4);
    for (const c of [...COMPANY.warn, ...COMPANY.lean]) { expect(c.ask).toMatch(/？/); expect(c.signals.length).toBeGreaterThan(1); }
    expect(new Set(signals).size).toBe(signals.length);
  });
  it('解碼：亮、沒亮、資料不足照 pipeline 的判定；每個訊號有數字與日期，或原因', () => {
    const c = decodeFlags(file(['moat'], ['earnings'], { gm_drop: -0.05, roic_peer: 0.01 }, { cash: 0 })).get('2330')!;
    const by = Object.fromEntries(c.warn.map((x) => [x.def.id, x]));
    expect([by.moat.on, by.earnings.on, by.cycle.on]).toEqual([true, null, false]);
    expect(by.moat.signals.map((s) => s.hit)).toEqual([true, false]);
    expect(by.moat.signals[0].asof).toBe('2026Q3');
    expect(signalText(by.moat.signals[0])).toBe('−5.0 個百分點（門檻：不超過 −3.0 個百分點）');
    expect(signalText(by.earnings.signals[0])).toBe('財報附註補抓中');
    expect(warnSummary(c).text).toBe('亮了 1 個・1 種資料不足');
    expect(warnSummary(undefined).text).toContain('沒有');
    expect(decodeFlags(null).size).toBe(0);
  });
  it('門檻的比較與數字寫法', () => {
    const def = (id: string) => [...COMPANY.warn, ...COMPANY.lean].flatMap((c) => c.signals).find((s) => s.id === id)!;
    expect(isHit(def('rd_gap'), -0.08)).toBe(true);
    expect(isHit(def('rd_gap'), 0.02)).toBe(false);
    expect(isHit(def('opinion'), 1)).toBe(true);
    expect(isHit(def('cash'), null)).toBe(false);
    expect(fmtSignal(29_000_000, 'yi')).toBe('0.29 億');
    expect(fmtSignal(8.29e10, 'yi')).toBe('829 億');
    expect(fmtSignal(0.0009, 'pct')).toBe('0.1%');
    expect(fmtSignal(1.4, 'x')).toBe('1.4 倍');
  });
});
