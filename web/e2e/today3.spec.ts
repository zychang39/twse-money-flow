import { type Page, expect, test } from '@playwright/test';
import { seed } from './helpers';

/** 今日流程改版（2026-12-27，M8）：今天 3 件事、連續天數、研究地圖；做完 1 件就延續；舊內容在「更多」。 */
const acts = (page: Page) => page.evaluate(() => new Promise<{ type: string; meta?: { id?: string } }[]>((resolve) => { const r = indexedDB.open('twse-money-flow'); r.onsuccess = () => { const g = r.result.transaction('activity').objectStore('activity').getAll(); g.onsuccess = () => { r.result.close(); resolve(g.result); }; }; }));

test.describe('今日流程', () => {
  test.use({ viewport: { width: 393, height: 852 }, serviceWorkers: 'block' });

  test('393×852 不用捲就看得到 3 件事、連續天數與整張研究地圖；375 寬不溢出', async ({ page }) => {
    await page.goto('#/discipline');
    await expect(page.getByTestId('today3').locator('.t3-item')).toHaveCount(3);
    const dock = await page.evaluate(() => document.querySelector('.tabbar')!.getBoundingClientRect().top);
    for (const id of ['today3', 'flow-streak', 'research-map']) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height, id).toBeLessThanOrEqual(dock);
    }
    // 沒有重複列舊的六步；收在「更多」
    await expect(page.getByTestId('flow-steps')).toHaveCount(0);
    await page.setViewportSize({ width: 375, height: 667 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    for (const c of await page.locator('.map-cell').all()) expect((await c.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });

  test('做完 1 件就延續、3 件全做完另外標記；猜錯也算完成；簡報頁同一張卡，做完收成一列', async ({ page }) => {
    await page.goto('#/');
    const card = page.getByTestId('today3');
    await expect(card.locator('.t3-item')).toHaveCount(3);
    const ids = await card.locator('.t3-item').evaluateAll((xs) => xs.map((x) => (x as HTMLElement).dataset.id));
    await card.locator('.t3-item').first().getByRole('button').first().click();
    await page.getByTestId('t3-done').click();
    await expect(card).toContainText('1/3');
    // 流程頁是同一批、同一個進度
    await page.goto('#/discipline');
    await expect(page.getByTestId('today3')).toContainText('1/3');
    expect(await page.getByTestId('today3').locator('.t3-item').evaluateAll((xs) => xs.map((x) => (x as HTMLElement).dataset.id))).toEqual(ids);
    await expect(page.getByTestId('flow-streak')).toContainText('連續 1 天');
    for (let i = 0; i < 4; i++) {
      const left = page.getByTestId('today3').locator('.t3-item:not(.done)');
      if (!(await left.count())) break;
      const it = left.first();
      const kind = await it.getAttribute('data-testid');
      if ((await it.getByRole('button').first().getAttribute('aria-expanded')) === 'false') await it.getByRole('button').first().click();
      if (kind === 't3-quiz') await page.getByTestId('t3-opt-market').or(page.getByRole('button', { name: '跳過' })).first().click();
      else if (kind === 't3-weekly' || kind === 't3-review') { await seed(page, { activity: [{ id: 'w1', type: 'today_item', day: new Date().toISOString().slice(0, 10), at: new Date().toISOString(), meta: { id: await it.getAttribute('data-id'), batch: 'x' } }] }); await page.goto('#/discipline'); }
      else await page.getByTestId('t3-done').click();
      await expect(page.getByTestId('today3').locator('.t3-item.done')).toHaveCount(2 + i);
    }
    await expect(page.getByTestId('t3-all')).toContainText('今天看完了');
    await page.goto('#/');
    await expect(page.getByTestId('today3-done')).toContainText('今天 3 件事看完了');
    await expect(page.getByTestId('today3')).toHaveCount(0);
    expect((await acts(page)).filter((a) => a.type === 'today_item')).toHaveLength(3);
  });

  test('持股碰到停損排第一件（琥珀）；研究過的類股點亮，點開看得到公司；沒有買賣字眼', async ({ page }) => {
    const conf = { at: '2026-09-01T00:00:00Z', period: '2026Q2', texts: { market: 'a', mine: 'b', wrong: '2027 年報 1%', unsure: 'c', q1: '1', q2: '2', q3: '3' }, rules: [], facts: {} };
    await seed(page, {
      trades: [{ id: 't1', code: '2330', name: '台積電', status: 'open', openedAt: '2026-09-01', entry: 5000, shares: 1000, stop: 4900, target: 6000, reasonType: '籌碼', checklist: {} }],
      settings: [{ key: 'desk', value: { v: 1, know: [], skip: [], list: [], month: null, cap: 5, importedAt: '2026-09-01T00:00:00Z', items: [{ code: '2317', status: 'active', addedAt: '2026-09-01T00:00:00Z', texts: {}, acks: {}, confirmed: conf }] } }],
    });
    await page.goto('#/discipline');
    const first = page.getByTestId('today3').locator('.t3-item').first();
    await expect(first).toHaveAttribute('data-testid', 't3-hold');
    await expect(first.locator('.risk')).toContainText('台積電');
    const map = page.getByTestId('research-map');
    await expect(map).toContainText('已點亮 1／');
    await map.locator('.map-cell.on').click();
    await expect(page.getByRole('dialog')).toContainText('鴻海 2317');
    await page.keyboard.press('Escape');
    await expect(page.locator('.page')).not.toContainText(/買進|賣出|推薦|目標價/);
  });

  test('「更多」：六步、每週、新手導覽、研究節奏、工具都還在；記在網址上', async ({ page }) => {
    await page.goto('#/discipline');
    await page.getByTestId('flow-more').click();
    for (const id of ['flow-progress', 'flow-onboard', 'flow-steps', 'flow-weekly', 'flow-glossary', 'flow-entries']) await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId('flow-entries').getByRole('link')).toHaveCount(7);
    await page.reload();
    await expect(page.getByTestId('flow-steps')).toBeVisible();
  });

  test('關掉遊戲化：簡報頁不放、流程頁只留要看的事（不出猜一題、沒有連續與地圖）', async ({ page }) => {
    await seed(page, { settings: [{ key: 'gamification', value: false }] });
    await page.goto('#/');
    await expect(page.getByTestId('brief-seg')).toBeVisible();
    await expect(page.getByTestId('today3')).toHaveCount(0);
    await expect(page.getByTestId('flow-brief-row')).toBeVisible();
    await page.goto('#/discipline');
    await expect(page.getByTestId('today3')).toBeVisible();
    await expect(page.getByTestId('t3-quiz')).toHaveCount(0);
    await expect(page.getByTestId('flow-streak')).toHaveCount(0);
    await expect(page.getByTestId('research-map')).toHaveCount(0);
  });
});
