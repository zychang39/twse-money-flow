import { type Page, expect, test } from '@playwright/test';

/** 探索整併（2026-12-27，M9）：10 格、不會有落單的格子、舊網址全部到得了、合併前後的功能沒有少。 */
const h1 = (page: Page) => page.locator('h1.ui-large').first();

test.describe('探索整併', () => {
  test.use({ viewport: { width: 393, height: 852 }, serviceWorkers: 'block' });

  test('10 格的順序與名稱；兩欄排滿；日後變成 8、9、11 格也沒有落單的', async ({ page }) => {
    await page.goto('#/explore');
    await expect(page.locator('.ex-tile-t')).toHaveText(['公司研究', 'Freddy 選股', 'Vincent 選股', '選股', '動能流程', '市場溫度', '族群輪動', '主動式 ETF', '融資與處置', '行事曆']);
    for (const n of [10, 9, 8, 11]) {
      const rows = await page.evaluate((k) => {
        const g = document.querySelector('.ex-grid')!;
        while (g.children.length > k) g.lastElementChild!.remove();
        while (g.children.length < k) g.append(g.lastElementChild!.cloneNode(true));
        const full = g.getBoundingClientRect().width; const by = new Map<number, number>();
        for (const el of g.children) { const r = el.getBoundingClientRect(); by.set(Math.round(r.top), (by.get(Math.round(r.top)) ?? 0) + r.width); }
        return [...by.values()].map((w) => w / full);
      }, n);
      for (const w of rows) expect(w, `${n} 格`).toBeGreaterThan(0.95); // 每一排都排滿
    }
  });

  test('每一格都打得開，返回鍵回到探索', async ({ page }) => {
    const want: [string, RegExp][] = [['ex-company', /公司研究/], ['ex-attribution', /Freddy 選股/], ['ex-vincent', /Vincent 選股/], ['ex-screener', /選股/], ['ex-momentum', /./], ['ex-market', /市場溫度/], ['ex-sectors', /族群/], ['ex-etf', /ETF/], ['ex-risk', /融資與處置/], ['ex-calendar', /行事曆/]];
    for (const [id, title] of want) {
      await page.goto('#/explore');
      await page.getByTestId(id).click();
      await expect(h1(page), id).toHaveText(title);
      await page.goBack();
      await expect(page.getByTestId('ex-company')).toBeVisible();
    }
  });

  test('轉場還沒跑完就點底部分頁：停在最後點的那一頁，不會被前一頁蓋回去', async ({ page }) => {
    // 把轉場的執行往後延，固定重現「較晚執行的舊轉場」
    await page.addInitScript(() => {
      const d = document as unknown as { startViewTransition: (cb: () => void) => unknown };
      d.startViewTransition = (cb) => { setTimeout(cb, 400); return {}; };
    });
    await page.goto('#/explore');
    await expect(page.getByTestId('ex-company')).toBeVisible();
    await page.evaluate(() => { location.hash = '#/explore/leverage'; });
    await page.waitForTimeout(100);
    await page.evaluate(() => { location.hash = '#/discipline'; });
    await page.waitForTimeout(900);
    await expect(h1(page)).toHaveText('今日流程');
  });

  test('舊網址全部到得了對應的內容', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const old: [string, string][] = [
      ['#/explore/attribution', 'rs-steps'], ['#/explore/attribution?seg=pool', 'pool-pane'], ['#/explore/attribution?seg=rank', 'attr-seg'], ['#/explore/attribution?seg=diag', 'attr-seg'], ['#/explore/attribution?seg=growth', 'attr-seg'],
      ['#/explore/attribution?code=2330&p=6', 'attr-rulers'], ['#/explore/quality', 'rs-steps'], ['#/explore/vincent', 'pair-none'], ['#/explore/screener', 'strategy-chips'], ['#/explore/screener?view=all', 'screen-view'], ['#/screener', 'strategy-chips'],
      ['#/explore/strategies', 'pair-screen'], ['#/explore/margin', 'margin-page'], ['#/explore/margin?p=5&k=up_pct', 'margin-page'], ['#/explore/disposition', 'disp-active'], ['#/more/disposition', 'disp-active'],
      ['#/explore/backtest', 'pair-none'], ['#/backtest', 'pair-none'], ['#/explore/evidence', 'pair-none'], ['#/explore/momentum', 'pair-none'], ['#/explore/market', 'pair-none'], ['#/market', 'pair-none'], ['#/explore/sectors', 'layer-seg'],
      ['#/explore/etf', 'pair-none'], ['#/explore/calendar', 'pair-none'], ['#/more/calendar', 'pair-none'], ['#/explore/leverage', 'pair-none'], ['#/today', 'brief-seg'], ['#/watchlist', 'pair-none'], ['#/journal', 'pair-none'], ['#/more/weekly', 'pair-none'],
    ];
    for (const [hash, id] of old) {
      await page.goto(hash);
      await expect(h1(page), hash).toBeVisible();
      await expect(page.locator('.page'), hash).not.toContainText('找不到頁面');
      if (id !== 'pair-none') await expect(page.getByTestId(id).first(), hash).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test('選股｜策略庫、融資｜處置：同一個標題、分頁切換；原本的功能都在', async ({ page }) => {
    await page.goto('#/explore/screener');
    await expect(h1(page)).toHaveText('選股');
    for (const id of ['strategy-chips', 'screen-view', 'to-backtest', 'to-custom']) await expect(page.getByTestId(id)).toBeVisible();
    await page.getByTestId('pair-screen').getByRole('button', { name: '策略庫' }).click();
    await expect(page).toHaveURL(/#\/explore\/strategies$/);
    await expect(h1(page)).toHaveText('選股');
    await expect(page.getByTestId('to-evidence')).toBeVisible();
    await page.getByTestId('pair-screen').getByRole('button', { name: '選股' }).click();
    await expect(page.getByTestId('strategy-chips')).toBeVisible();
    await page.goto('#/explore/margin');
    await expect(h1(page)).toHaveText('融資與處置');
    for (const id of ['margin-date', 'margin-period', 'margin-kind', 'margin-rank']) await expect(page.getByTestId(id)).toBeVisible();
    await page.getByTestId('pair-risk').getByRole('button', { name: '處置' }).click();
    await expect(page).toHaveURL(/#\/explore\/disposition$/);
    for (const id of ['disp-active', 'disp-official', 'disp-counts']) await expect(page.getByTestId(id)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
});
