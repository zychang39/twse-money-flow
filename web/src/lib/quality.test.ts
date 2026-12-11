import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { type Quality, cashSentence, marketHeat, payoutText, pendingText, qualityOf } from './quality';

// 2026-12（DECISIONS #476）：ROIC 改成標準化口徑，水準、區間、同業位置在 ROIC 診斷卡（lib/research）；
// 這裡只剩「賺的錢去哪」與市場熱度。固定門檻與類型標籤已拿掉。
const q = (p: Partial<Quality> = {}): Quality => ({ status: 'ok', period: '2026Q2', roic: 31.3, roe: 28, ...p });

describe('生意體質：型別', () => {
  it('沒有 quality 區塊（舊資料）→ none，不出錯', () => {
    expect(qualityOf(null).status).toBe('none');
    expect(qualityOf({}).status).toBe('none');
    expect(qualityOf({ quality: { status: 'fin', roe: 12 } }).status).toBe('fin');
  });
});

describe('賺的錢去哪', () => {
  it('現金跟得上獲利嗎：沒有現金流量表 → null；淨利不是正的 → 說明不計算', () => {
    expect(cashSentence(q())).toBeNull();
    expect(cashSentence(q({ has_cash: true, cash_conv: null }))).toContain('不計算');
    expect(cashSentence(q({ has_cash: true, cash_conv: 120 }))).toContain('獲利有變成現金');
    expect(cashSentence(q({ has_cash: true, cash_conv: 80 }))).toContain('略少於');
    expect(cashSentence(q({ has_cash: true, cash_conv: 40 }))).toContain('明顯少於');
    expect(cashSentence(q({ has_cash: true, cash_conv: -10 }))).toContain('流出現金');
  });
  it('盈餘配發率：沒有資料 → null；沒有配息、前一年虧損各自說明', () => {
    expect(payoutText(q())).toBeNull();
    expect(payoutText(q({ payout: [[2024, 0, null], [2025, 0, null]] }))).toBe('近 2 年沒有配發現金股利');
    expect(payoutText(q({ payout: [[2025, 2, null]] }))).toContain('算不出配發率');
    expect(payoutText(q({ payout: [[2024, 10, 50], [2025, 12, 60]] }))).toBe('近 2 年平均把 55% 的獲利配給股東');
  });
  it('還沒有接入的資料收成一行', () => {
    expect(pendingText(q())).toBe('尚未接入：現金流量、董監持股設質、買回庫藏股（資料源待處理）');
    expect(pendingText(q({ has_cash: true, insiders: { ym: '2026-10', hold_pct: 10, pledge_pct: 0 } }))).toBe('尚未接入：買回庫藏股（資料源待處理）');
  });
});

describe('市場熱度', () => {
  it('動能分與籌碼分的平均；都沒有 → null', () => {
    expect(marketHeat(80, 60)).toBe(70);
    expect(marketHeat(80, null)).toBe(80);
    expect(marketHeat(null, undefined)).toBeNull();
  });
});

describe('不給總評：固定門檻與類型標籤不再出現在畫面的原始碼', () => {
  it('生意體質卡、ROIC 診斷卡、檢查表', () => {
    for (const f of ['../components/stock/Quality.tsx', '../pages/research/Diag.tsx', './quality.ts', './thesis.ts', '../components/EntryCheck.tsx']) {
      const text = readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[ \t])\/\/.*$/gm, '$1');
      expect(text, f).not.toMatch(/報酬高且穩|跟著景氣走|報酬連年降|hurdle_pct|好公司/);
    }
  });
});
