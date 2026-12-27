import { type CDPSession, type Page, expect, test } from '@playwright/test';

/** 整頁左右滑換股＋圖上手勢（2026-12-27，M7）。觸控用 CDP 送出真正的 touch 事件。 */
interface Pt { x: number; y: number; id?: number }
const CUR = '.pager-pane:not([inert])';
const send = (c: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', pts: Pt[]) => c.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id ?? 1 })) });
async function swipe(page: Page, a: Pt, b: Pt, opts: { steps?: number; hold?: number; ms?: number } = {}) {
  const c = await page.context().newCDPSession(page);
  const n = opts.steps ?? 8;
  await send(c, 'touchStart', [a]);
  if (opts.hold) await page.waitForTimeout(opts.hold);
  for (let i = 1; i <= n; i++) { await send(c, 'touchMove', [{ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }]); await page.waitForTimeout(opts.ms ?? 12); }
  await send(c, 'touchEnd', []);
  await c.detach();
}
async function open(page: Page, code: string, qs = '', codes = ['2330', '2317', '2454', '1101']) {
  await page.goto('#/mine');
  await page.evaluate((c) => sessionStorage.setItem('twse:list-context', JSON.stringify({ name: '自選', codes: c })), codes);
  await page.goto(`#/stock/${code}${qs}`);
  await expect(page.locator(`${CUR} [data-testid="stock-price"]`)).toBeVisible();
  // 相鄰兩檔已經在閒置時畫好整頁
  await expect(page.locator('.pager-pane[inert] .stock-lower')).toHaveCount(codes.indexOf(code) > 0 ? 2 : 1);
}
const chart = async (page: Page) => (await page.locator(`${CUR} .chart-wrap`).first().boundingBox())!;

test.describe('整頁左右滑換股', () => {
  test.use({ viewport: { width: 393, height: 852 }, serviceWorkers: 'block' });

  test('圖上快滑、下方內容滑都換股；停在同一個分段、期間與捲動高度', async ({ page }) => {
    await open(page, '2317', '?seg=f');
    await page.locator(`${CUR} [data-testid="stock-periods"]`).getByRole('button', { name: '3M', exact: true }).click();
    const b = await chart(page);
    await swipe(page, { x: 320, y: b.y + 60 }, { x: 120, y: b.y + 64 });
    await expect(page).toHaveURL(/#\/stock\/2454\?seg=f$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('聯發科');
    await expect(page.locator(`${CUR} [data-testid="stock-periods"] button[aria-pressed="true"]`)).toHaveText('3M');
    await expect(page.locator(`${CUR} [data-testid="stock-seg"] [aria-pressed="true"]`)).toHaveText('基本面');
    // 捲下去再滑
    await page.evaluate(() => window.scrollTo(0, 700));
    await page.waitForTimeout(200);
    const y0 = await page.evaluate(() => scrollY);
    expect(y0).toBeGreaterThan(400);
    await swipe(page, { x: 120, y: 500 }, { x: 330, y: 505 });
    await expect(page).toHaveURL(/#\/stock\/2317\?seg=f$/);
    // 頂列的小標題是目前這一檔，不是畫面外的前一檔
    await expect(page.locator('.topbar-title.on')).toHaveText('鴻海');
    expect(await page.evaluate(() => scrollY)).toBe(y0);
    await expect(page.locator(`${CUR} [data-testid="stock-seg"] [aria-pressed="true"]`)).toHaveText('基本面');
  });

  test('慢慢上下捲、斜著滑、從螢幕邊緣開始、在期間列上滑：都不換股', async ({ page }) => {
    await open(page, '2317');
    const b = await chart(page);
    await swipe(page, { x: 200, y: 600 }, { x: 230, y: 300 }, { steps: 20 });
    await swipe(page, { x: 200, y: 500 }, { x: 270, y: 430 }, { steps: 10 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    await swipe(page, { x: 8, y: b.y + 60 }, { x: 260, y: b.y + 60 });
    const p = (await page.locator(`${CUR} [data-testid="stock-periods"]`).boundingBox())!;
    await swipe(page, { x: 300, y: p.y + p.height / 2 }, { x: 80, y: p.y + p.height / 2 });
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/#\/stock\/2317$/);
    expect(await page.locator('.pager-track').evaluate((el) => (el as HTMLElement).style.transform)).toBe('');
  });

  test('第一指已經開始換股、第二指才放下：取消換股，改成兩指區間', async ({ page }) => {
    await open(page, '2317');
    const b = await chart(page);
    const y = b.y + 60;
    const c = await page.context().newCDPSession(page);
    await send(c, 'touchStart', [{ x: 330, y, id: 1 }]);
    for (let i = 1; i <= 6; i++) { await send(c, 'touchMove', [{ x: 330 - i * 12, y, id: 1 }]); await page.waitForTimeout(16); }
    await expect(page.locator('.deck')).toHaveClass(/dragging/);
    await send(c, 'touchStart', [{ x: 258, y, id: 1 }, { x: 90, y, id: 2 }]);
    await send(c, 'touchMove', [{ x: 256, y, id: 1 }, { x: 80, y, id: 2 }]);
    await expect(page.locator(`${CUR} [data-testid="range-readout"]`)).toBeVisible();
    await page.waitForTimeout(400);
    expect((await page.locator(CUR).boundingBox())!.x).toBeCloseTo(0, 0); // 彈回原位
    await send(c, 'touchEnd', []);
    await page.waitForTimeout(400);
    await expect(page).toHaveURL(/#\/stock\/2317$/);
    // 之後單指照常可以換股（沒有殘留的手指）
    await page.waitForTimeout(2500);
    await swipe(page, { x: 320, y }, { x: 120, y });
    await expect(page).toHaveURL(/#\/stock\/2454$/);
  });

  test('連續快滑：每次都換到下一檔，沒有空白；最後一檔彈回', async ({ page }) => {
    await open(page, '2330');
    // 從名稱那一列開始滑：機器很忙時，圖上的第一下可能停超過 0.2 秒而變成查價
    const y = (await page.locator(`${CUR} .ui-head`).boundingBox())!.y + 20;
    for (const code of ['2317', '2454', '1101']) {
      await swipe(page, { x: 330, y }, { x: 130, y: y + 4 }, { steps: 5, ms: 8 });
      await expect(page).toHaveURL(new RegExp(`#/stock/${code}$`));
      await expect(page.locator(`${CUR} .stock-lower`)).toBeVisible();
      expect(((await page.locator(CUR).innerText()) ?? '').length).toBeGreaterThan(200);
    }
    await swipe(page, { x: 330, y: 420 }, { x: 130, y: 424 });
    await page.waitForTimeout(400);
    await expect(page).toHaveURL(/#\/stock\/1101$/);
    expect((await page.locator(CUR).boundingBox())!.x).toBe(0);
  });

  test('還在滑到定位時又滑：從目前位置接手，每一次都算；按著不動會自己滑回定位', async ({ page }) => {
    const codes = ['2330', '2317', '2454', '1101'];
    await open(page, '2330', '', codes);
    const y = (await page.locator(`${CUR} .ui-head`).boundingBox())!.y + 20;
    // 中間不等：後一次一定落在前一次的定位動畫裡
    for (let i = 0; i < 3; i++) { await swipe(page, { x: 330, y }, { x: 130, y: y + 4 }, { steps: 5, ms: 8 }); await page.waitForTimeout(90); }
    await expect(page).toHaveURL(/#\/stock\/1101$/);
    await expect.poll(async () => (await page.locator(CUR).boundingBox())!.x).toBe(0);
    // 滑出去之後立刻按住：不會停在一半
    await swipe(page, { x: 120, y }, { x: 330, y: y + 4 }, { steps: 5, ms: 8 });
    const c = await page.context().newCDPSession(page);
    await send(c, 'touchStart', [{ x: 200, y }]);
    await expect(page).toHaveURL(/#\/stock\/2454$/);
    await expect.poll(async () => Math.round((await page.locator(CUR).boundingBox())!.x)).toBe(0);
    await send(c, 'touchEnd', []);
  });

  test('畫面外的前後兩檔不播走勢線動畫；換過去也不會重播', async ({ page }) => {
    await open(page, '2317');
    await expect(page.locator('.pager-pane[inert] svg.chart')).toHaveCount(2);
    await expect(page.locator('.pager-pane[inert] svg.chart.draw')).toHaveCount(0);
    const y = (await page.locator(`${CUR} .ui-head`).boundingBox())!.y + 20;
    await swipe(page, { x: 330, y }, { x: 130, y: y + 4 });
    await expect(page).toHaveURL(/#\/stock\/2454$/);
    await expect(page.locator(`${CUR} svg.chart.draw`)).toHaveCount(0);
  });

  test('滑完不會誤點到底下的連結；相鄰兩檔不能聚焦、不會撐高頁面', async ({ page }) => {
    await open(page, '2317');
    await page.evaluate(() => window.scrollTo(0, 500));
    const link = page.locator(`${CUR} .stock-lower a[href]`).first();
    await link.scrollIntoViewIfNeeded();
    const l = (await link.boundingBox())!;
    const x = Math.min(330, l.x + l.width - 10);
    await swipe(page, { x, y: l.y + l.height / 2 }, { x: x - 60, y: l.y + l.height / 2 }, { steps: 20, ms: 20 }); // 距離不夠：彈回，也不點進去
    await page.waitForTimeout(400);
    await expect(page).toHaveURL(/#\/stock\/2317$/);
    const h = await page.evaluate(() => [document.querySelector('.pager-track')!.getBoundingClientRect().height, document.querySelector('.pager-pane:not([inert])')!.getBoundingClientRect().height, document.documentElement.scrollWidth - innerWidth]);
    expect(h[0]).toBe(h[1]);
    expect(h[2]).toBe(0);
    for (const p of await page.locator('.pager-pane[inert]').all()) await expect(p).toHaveAttribute('aria-hidden', 'true');
  });

  test('減少動態效果：不跟著手指動，放開直接切換', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, '2317');
    const c = await page.context().newCDPSession(page);
    await send(c, 'touchStart', [{ x: 330, y: 420 }]);
    for (let i = 1; i <= 8; i++) await send(c, 'touchMove', [{ x: 330 - i * 24, y: 420 }]);
    expect((await page.locator(CUR).boundingBox())!.x).toBe(0);
    await send(c, 'touchEnd', []);
    await expect(page).toHaveURL(/#\/stock\/2454$/);
  });

  test('設定：關掉「圖上滑動換股」後圖上不換、其他地方照樣換', async ({ page }) => {
    await page.goto('#/me/settings');
    const sw = page.getByRole('switch', { name: '圖上滑動換股' });
    await expect(sw).toBeChecked();
    await sw.uncheck({ force: true });
    await open(page, '2317');
    const b = await chart(page);
    await swipe(page, { x: 320, y: b.y + 60 }, { x: 120, y: b.y + 60 });
    await page.waitForTimeout(400);
    await expect(page).toHaveURL(/#\/stock\/2317$/);
    const n = (await page.locator(`${CUR} .ui-head`).boundingBox())!;
    await swipe(page, { x: 320, y: n.y + 20 }, { x: 120, y: n.y + 20 });
    await expect(page).toHaveURL(/#\/stock\/2454$/);
  });
});
