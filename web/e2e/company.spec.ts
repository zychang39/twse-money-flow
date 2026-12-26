import { type Page, expect, test } from '@playwright/test';
import { seed } from './helpers';

/** 公司研究 › 一家公司（2026-12-27，M2）：五個分頁打開就有內容；跟診斷卡、Vincent 公司頁、⑥ 成長的數字相同；舊頁寫過的看得到。 */
const TABS = ['結論', '生意', '價格', '警訊', '我的'];
const tab = (page: Page, name: string) => page.getByTestId('company-tab').getByRole('button', { name, exact: true }).click();
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.describe('公司研究：一家公司', () => {
  test.use({ serviceWorkers: 'block' });

  test('五個分頁：每一格不是數字就是原因；375 寬不用左右滑；沒有買賣字眼與總評分', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 375, height: 812 });
    // 半導體、電子代工、金融、傳產
    for (const code of ['2330', '2317', '2882', '1101']) {
      await page.goto(`#/company/${code}`);
      await expect(page.getByTestId('company-tab').getByRole('button')).toHaveText(TABS);
      await expect(page.getByTestId('company-say')).toHaveText(/\S+。$/);
      const cells = page.getByTestId('company-cells').locator('.co-cell');
      await expect(cells).toHaveCount(6);
      for (const t of await cells.allTextContents()) expect(t).not.toMatch(/—|NaN|undefined|null/);
      for (const name of TABS) {
        await tab(page, name);
        await expect(page.locator('.seg-pane')).toBeVisible();
        await expect(page.locator('body')).not.toContainText(/買進|賣出|推薦買|目標價|總分|NaN|undefined/);
        await noOverflow(page);
      }
    }
    expect(errors).toEqual([]);
  });

  test('結論：393×852 一個畫面看完（到免責文字都不用捲）；點格子到對應的分頁', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('#/company/2330');
    await expect(page.getByTestId('company-cells')).toBeVisible();
    const bottom = await page.getByTestId('company-end').evaluate((el) => el.getBoundingClientRect().bottom);
    const dock = await page.evaluate(() => document.querySelector('nav, .dock')?.getBoundingClientRect().top ?? innerHeight);
    expect(bottom).toBeLessThanOrEqual(dock);
    await page.getByTestId('company-cell-growth').click();
    await expect(page.getByTestId('company-price')).toBeVisible();
    await expect(page).toHaveURL(/tab=price/);
    await tab(page, '結論');
    await page.getByTestId('company-cell-warn').click();
    await expect(page.getByTestId('company-warn')).toBeVisible();
  });

  test('跟舊頁重複的數字相同：診斷卡、Vincent 公司頁、⑥ 成長', async ({ page }) => {
    const text = (id: string) => page.getByTestId(id).first().innerText();
    for (const code of ['2330', '2454']) {
      await page.goto(`#/company/${code}?tab=biz`);
      const biz = { range: await text('diag-range'), bad: await text('diag-bad-concl'), peer: await text('diag-peer-concl'), dir: await text('diag-dir-rows'), flag: await text('diag-flag-rows') };
      await tab(page, '價格');
      const price = { layers: await text('garp-layer-rows'), rates: await text('garp-rate-rows'), verdict: await text('garp-verdict-rows') };
      const long = await text('company-implied-long');
      // 診斷卡
      await page.goto(`#/stock/${code}/roic?dv=num`);
      expect(await text('diag-range')).toBe(biz.range);
      await page.getByTestId('diag-view').getByRole('button', { name: '壞年份' }).click();
      expect(await text('diag-bad-concl')).toBe(biz.bad);
      expect(await text('diag-peer-concl')).toBe(biz.peer);
      await page.getByTestId('diag-view').getByRole('button', { name: '方向' }).click();
      expect(await text('diag-dir-rows')).toBe(biz.dir);
      expect(await text('diag-flag-rows')).toBe(biz.flag);
      // ⑥ 成長
      await page.goto(`#/explore/attribution?seg=growth&code=${code}`);
      expect(await text('garp-layer-rows')).toBe(price.layers);
      expect(await text('garp-rate-rows')).toBe(price.rates);
      expect(await text('garp-verdict-rows')).toBe(price.verdict);
      // Vincent：長期隱含成長、現金轉換
      await page.goto(`#/explore/vincent/${code}`);
      const keys = await text('vc-keys');
      const g = long.match(/−?\d+\.\d%/g)?.pop();
      if (g) expect(keys).toContain(g);
    }
  });

  test('警訊：亮的直接列、沒亮的收起來；每個訊號有數字與門檻，或缺的原因', async ({ page }) => {
    await page.goto('#/company/2330?tab=warn');
    await expect(page.getByTestId('company-warn-concl')).toContainText(/亮了|沒有亮/);
    for (const box of ['warn-off', 'lean-off']) if (await page.getByTestId(box).count()) await page.getByTestId(box).locator('summary').click();
    await expect(page.locator('.co-case')).toHaveCount(10);
    for (const t of await page.locator('.co-sig').allTextContents()) expect(t).toMatch(/門檻：|不足|補抓|不適用|沒有|不是|是$|否$|缺|還|不到/);
    await expect(page.getByTestId('company-unknown').locator('.ui-row')).toHaveCount(3);
  });

  test('以前寫過的內容看得到，也能回到原本那一頁', async ({ page }) => {
    const now = '2026-09-20T00:00:00Z';
    await seed(page, {
      settings: [{ key: 'research', value: {
        pool: [{ code: '2330', addedAt: now, reason: '供應鏈做了八年，看得懂製程報價' }],
        cards: { 2330: { breaker: { text: 'ROIC 掉到 20% 以下', confirmedAt: now }, todo: '查海外廠的毛利率', mine: { level: { v: 'yes', why: '同業籃子合理' } } } },
      } }],
      theses: [{ code: '2330', name: '台積電', view: '先進製程的定價權還在', gap: '', events: [], breakers: [], evidence: [], moat: {}, createdAt: now, updatedAt: now,
        vincent: { follow: true, market: '市場假設產能利用率維持高檔', edge: '', pricing: '', vars: [], scenarios: [], answers: {} } }],
    });
    await page.goto('#/company/2330?tab=mine');
    const box = page.getByTestId('company-old');
    for (const t of ['供應鏈做了八年', 'ROIC 掉到 20% 以下', '查海外廠的毛利率', '是——同業籃子合理', '先進製程的定價權還在', '市場假設產能利用率維持高檔']) await expect(box).toContainText(t);
    await box.getByText('研究筆記', { exact: true }).click();
    await expect(page).toHaveURL(/#\/discipline\/thesis\/2330/);
  });

  test('沒有資料的代號（ETF）說明原因，不是空白頁', async ({ page }) => {
    await page.goto('#/company/0050');
    await expect(page.locator('.page')).toContainText('沒有公司研究的資料');
    await page.getByRole('link', { name: '看個股頁' }).click();
    await expect(page).toHaveURL(/#\/stock\/0050/);
  });
});
