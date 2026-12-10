import { expect, test } from '@playwright/test';
import { gotoStock } from './helpers';

// 生意體質（2026-11；2026-12 改用標準化 ROIC，DECISIONS #476）：個股基本面的區塊、「賺的錢去哪」詳情頁、ROIC 診斷卡、
// 總覽的「生意與市場」。固定的 8% 門檻、類型標籤與全市場的生意體質頁都拿掉了（跨產業直接比 ROIC 是誤用）。
// 示範資料（pipeline/derive/demo.py）：2330 同業第一、5347 同業最後、6182 只有 1 個年度、1101 同業不足 5 家、
// 2882 金融業、0050 沒有財報。

test.describe('生意體質', () => {
  test('基本面：區塊在最上面，標題只寫數字（標準化 ROIC、區間、同業名次），沒有門檻與類型標籤；原有區塊都還在', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await gotoStock(page, '#/stock/2330?seg=f');
    const sec = page.getByTestId('sec-quality');
    await expect(sec.getByTestId('quality-concl')).toHaveText('標準化 ROIC 31.0%（區間 23.0%–31.0%）・同業 5 家中第 1');
    await expect(sec.getByTestId('peer-dots')).toHaveAttribute('aria-label', /同業 5 家的標準化 ROIC 分布，中位數 10\.0%/);
    await expect(sec.getByTestId('quality-earn')).toContainText(/稅後營業利益率 \d+\.\d% × 資本週轉 \d+\.\d\d 次/);
    await expect(sec.getByTestId('quality-last')).toContainText(/近 5 年平均 \d+\.\d%・最低 \d{4} 年 \d+\.\d%/);
    await expect(sec.getByTestId('quality-note')).toContainText('依規則產生，只排研究順序');
    await expect(sec.getByTestId('quality-note')).toContainText('跨產業，只供參考');
    await expect(sec).not.toContainText(/門檻|報酬高且穩|跟著景氣走|報酬連年降|好公司|買進|賣出|推薦|目標價/);
    for (const id of ['sec-revenue', 'sec-quarters', 'sec-valuation']) await expect(page.getByTestId(id)).toBeVisible();
    const order = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="sec-"]')].map((e) => e.getAttribute('data-testid')));
    expect(order.indexOf('sec-quality')).toBeLessThan(order.indexOf('sec-revenue'));
    expect(errors).toEqual([]);
  });

  test('三列連到 ROIC 診斷卡：分子分母展開、不在優勢池有註記；返回回到基本面', async ({ page }) => {
    await page.goto('#/stock/2330?seg=f');
    await page.getByTestId('quality-last').click();
    await expect(page).toHaveURL(/#\/stock\/2330\/roic\?dv=bad/);
    await expect(page.getByTestId('diag-bad-concl')).toContainText(/最低 \d{4} 年/);
    await expect(page.getByTestId('diag-head')).toContainText('未在優勢池內：同業比較仍有效，QMV 不適用');
    await expect(page.getByTestId('diag-head')).toContainText('依規則產生，只排研究順序');
    await page.getByRole('link', { name: /返回|上一頁/ }).first().click();
    await expect(page).toHaveURL(/#\/stock\/2330\?seg=f/);
    await page.getByTestId('quality-card').click();
    await expect(page).toHaveURL(/#\/stock\/2330\/roic$/);
    await expect(page.getByTestId('diag-std-concl')).toContainText('標準化 ROIC 31.0%');
    await expect(page.getByTestId('diag-numer')).toContainText('有效稅率');
    await expect(page.getByTestId('diag-denom')).toContainText('超額現金');
    await expect(page.getByTestId('diag-denom')).toContainText('平均投入資本');
    await expect(page.getByTestId('diag-version-no_excess')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    // 舊的詳情頁連結（?at=earn｜last）導到診斷卡
    await page.goto('#/stock/2330/q?at=last');
    await expect(page).toHaveURL(/#\/stock\/2330\/roic\?dv=bad/);
  });

  test('賺的錢去哪：配發率、現金轉換、董監設質各一列；還沒接入的收成一行說明', async ({ page }) => {
    await page.goto('#/stock/2330?seg=f');
    await page.getByTestId('quality-pay').click();
    await expect(page).toHaveURL(/#\/stock\/2330\/q$/);
    await expect(page.getByTestId('q-to-roic')).toHaveAttribute('href', '#/stock/2330/roic');
    await expect(page.getByTestId('q-cash')).toContainText('營業現金流不少於淨利');
    await expect(page.getByTestId('q-pledge')).toContainText('董事與監察人合計持股');
    await expect(page.getByTestId('q-pending')).toHaveText('尚未接入：買回庫藏股（資料源待處理）');
    await page.goto('#/stock/3105/q');
    await expect(page.getByTestId('q-cash')).toContainText('營業現金流明顯少於淨利');
    await expect(page.getByTestId('q-pledge')).toContainText('40.0');
  });

  test('資料不足與金融業：說明缺什麼，不補估計值', async ({ page }) => {
    await page.goto('#/stock/6182?seg=f');
    await expect(page.getByTestId('quality-last')).toContainText('資料不足：觀察期 5 年，只有 1 個年度有數字');
    await page.goto('#/stock/2882?seg=f');
    await expect(page.getByTestId('quality-concl')).toHaveText('金融保險：標準化 ROIC 不適用');
    await expect(page.getByTestId('quality-rows')).toHaveCount(0);
    await page.goto('#/stock/0050?seg=f');
    await expect(page.getByTestId('quality-empty')).toContainText('資料不足');
    await expect(page.getByTestId('quality-empty')).toContainText('不拿別的算法頂替');
    await page.goto('#/stock/0050/roic');
    await expect(page.getByTestId('roic-page')).toContainText('資料不足');
  });

  test('總覽：市場熱度與同業位置；同業不足 5 家寫明；金融業不顯示這一塊', async ({ page }) => {
    await page.goto('#/stock/2330?seg=o');
    const box = page.getByTestId('biz-market');
    await expect(box.getByTestId('biz-market-concl')).toHaveText(/^市場熱度 \d+ 分・同業 5 家中第 1$/);
    await expect(box.getByTestId('biz-peer')).toContainText('同業中位數 10.0%');
    await expect(box.getByTestId('biz-pct')).toContainText('跨產業的比較，只供參考');
    await box.getByTestId('to-quality').click();
    await expect(page).toHaveURL(/seg=f/);
    await page.goto('#/stock/1101?seg=o');
    await expect(page.getByTestId('biz-market-concl')).toContainText('同業不足 5 家');
    await expect(page.getByTestId('biz-peer')).toContainText('資料不足');
    await expect(page.getByTestId('biz-peer')).not.toContainText('同業中位數');
    await page.goto('#/stock/2882?seg=o');
    await expect(page.getByTestId('stock-scores')).toBeVisible();
    await expect(page.getByTestId('biz-market')).toHaveCount(0);
  });

  test('全市場的生意體質頁已收掉：舊網址導到研究流程，選股 › 更多沒有這一列', async ({ page }) => {
    await page.goto('#/explore/quality');
    await expect(page).toHaveURL(/#\/explore\/attribution/);
    await expect(page.getByTestId('rs-steps')).toBeVisible();
    await page.goto('#/explore/screener');
    await expect(page.locator('.page')).toBeVisible();
    await expect(page.getByTestId('to-quality-market')).toHaveCount(0);
  });

  test('自訂選股：兩個內建組合（名稱寫出條件）與 ROIC 欄位都還在；選了就有結果', async ({ page }) => {
    await page.goto('#/explore/screener/custom');
    await page.getByRole('button', { name: '高報酬穩定' }).click();
    await expect(page.getByTestId('screen-desc')).toHaveText('ROIC 近 5 年都 ≥ 15%・營收 3 年成長');
    await expect(page.locator('.page')).toContainText('ROIC 近 5 年最低');
    await expect(page.locator('.page')).toContainText('台積電');
    await expect(page.getByRole('button', { name: '報酬率回升' })).toBeVisible();
  });
});
