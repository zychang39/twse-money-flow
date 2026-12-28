import { type Page, expect, test } from '@playwright/test';
import { seed } from './helpers';

/** 啟動效能（2026-12-27，M10）：首頁只讀精簡檔；畫面的文字跟讀完整檔時一字不差。 */
const HEAVY = ['summary.json', 'strategies.json', 'esb.json', 'company/flags.json', 'research/metrics.json', 'vincent/screen.json'];
const DATA = {
  watchlist: ['2330', '2317', '2454', '1101'].map((code, order) => ({ code, group: '預設', addedAt: '2026-01-01', order })),
  trades: [{ id: 't1', code: '2882', name: '國泰金', status: 'open', openedAt: '2026-09-01', entry: 900, shares: 1000, stop: 800, target: 1200, reasonType: '籌碼', checklist: {} }],
};
async function texts(page: Page): Promise<string[]> {
  const out: string[] = [];
  for (const h of ['#/', '#/?seg=mine', '#/explore', '#/discipline']) {
    await page.goto(h);
    await page.reload();
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(700); // 數字滾動
    out.push(await page.locator('.page').innerText());
  }
  return out;
}

test.describe('啟動', () => {
  test.use({ serviceWorkers: 'block' });

  test('簡報頁不下載完整清單、策略曲線與公司研究的大檔；到需要的頁面才下載', async ({ page }) => {
    const got: string[] = [];
    page.on('request', (r) => { const m = r.url().match(/\/data\/(.+)$/); if (m) got.push(m[1]); });
    await page.goto('#/');
    await page.waitForLoadState('networkidle');
    expect(got).toEqual(expect.arrayContaining(['summary_core.json', 'strategies_lite.json']));
    expect(got.filter((x) => HEAVY.includes(x))).toEqual([]);
    await page.goto('#/explore/strategies');
    await expect.poll(() => got.includes('strategies.json')).toBe(true);
    await page.goto('#/stock/2330');
    await expect.poll(() => got.includes('summary.json')).toBe(true);
  });

  test('精簡檔與完整檔畫出來的文字一字不差；沒有精簡檔（舊版部署）時自動用完整檔', async ({ page }) => {
    await page.clock.setFixedTime(new Date()); // 「較 HH:MM」是上次查看的時間：兩次剛好跨過一分鐘就會不同
    await seed(page, DATA);
    const lite = await texts(page);
    await page.route(/(summary_core|esb_core|strategies_lite)\.json/, (r) => r.fulfill({ status: 404, body: '' }));
    const full = await texts(page);
    expect(full).toEqual(lite);
  });
});
