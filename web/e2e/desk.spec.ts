import { type Page, expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { seed } from './helpers';

/** 公司研究 › 少輸入（2026-12-27，M3）：三個動作走到交接單、改寫不會被蓋掉、每月建議按一下才換、舊資料一字不動、備份來回。 */
const setting = (page: Page, key: string) => page.evaluate((k) => new Promise<unknown>((resolve, reject) => {
  const req = indexedDB.open('twse-money-flow');
  req.onsuccess = () => { const g = req.result.transaction('settings').objectStore('settings').get(k); g.onsuccess = () => { req.result.close(); resolve((g.result as { value?: unknown } | undefined)?.value ?? null); }; g.onerror = () => reject(g.error); };
  req.onerror = () => reject(req.error);
}), key);
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const RESEARCH = {
  v: 1, circle: { know: [{ name: '半導體', why: '做過八年' }], skip: [{ name: '生技醫療', why: '看不懂臨床數據' }] },
  pool: [{ code: '2317', addedAt: '2026-10-01T00:00:00Z', reason: '供應鏈熟' }], picks: { codes: ['1101'], why: '便宜得有道理嗎' },
  cards: { 1101: { breaker: { text: '兩年內週轉率沒有回到 0.40 次以上', confirmedAt: '2026-10-05T00:00:00Z' }, expect: '市場假設水泥需求不再成長', unsure: ['碳費能不能轉嫁', ''], todo: '查電池廠進度' } },
  snapshots: [], sectorBasis: {}, acks: { 'month:2026-10': '2026-10-02T00:00:00Z' },
};

test.describe('公司研究：名單、選定、交接單', () => {
  test.use({ serviceWorkers: 'block' });

  test('全新使用者：只做三種動作（點類股、選公司、確認）就有完整的交接單；全程不用打字', async ({ page }) => {
    const kinds = new Set<string>();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('#/explore/company');
    await expect(page.getByTestId('company-seg').getByRole('button')).toHaveText(['風向', '名單', '公司', '選定', '拆解']);
    await noOverflow(page);
    // 一、點選熟悉／不碰的類股
    await page.getByTestId('list-sectors').click();
    await page.getByTestId('sector-半導體').click(); kinds.add('點類股');
    await expect(page.getByTestId('sector-半導體')).toHaveAccessibleName('半導體：熟悉');
    await page.getByTestId('sector-done').click();
    const cur = page.locator('.pager-pane:not([inert])');
    // 二、從名單選一家
    const first = page.getByTestId('list-rows').getByRole('link').first();
    await expect(first).toContainText(/綜合 \d/);
    await first.click(); kinds.add('選公司');
    await expect(cur.getByTestId('company-say')).toHaveText(/\S+。$/);
    await cur.getByTestId('company-add').click();
    await expect(cur.getByTestId('mine-status')).toBeVisible();
    // 每一格都有草稿、標示清楚
    const rows = cur.getByTestId('mine-fields').locator('.ui-row');
    await expect(rows).toHaveCount(7);
    for (const t of await rows.allTextContents()) { expect(t).toContain('規則草稿'); expect(t.length).toBeGreaterThan(18); expect(t).not.toMatch(/NaN|undefined|買|賣|推薦|目標價/); }
    // 三、確認假設
    await cur.getByTestId('mine-confirm').click(); kinds.add('確認');
    await expect(cur.getByTestId('mine-confirm')).toHaveText('用現在的內容重新確認');
    await cur.getByTestId('handoff-open').click();
    const cells = page.getByTestId('handoff-rows').locator('.ui-row');
    await expect(cells).toHaveCount(14);
    for (const t of await cells.allTextContents()) expect(t).not.toMatch(/NaN|undefined|null|—/);
    await noOverflow(page);
    await page.keyboard.press('Escape');
    expect([...kinds]).toEqual(['點類股', '選公司', '確認']);
    // 研究桌：固定三行
    await page.goto('#/explore/company?seg=desk');
    const card = page.locator('.co-desk').first();
    await expect(card).toHaveAttribute('data-state', 'ok');
    await expect(card.locator(':scope > span')).toHaveCount(3);
    await expect(card).toContainText('下次檢查');
  });

  test('改寫：推翻條件沒有數字或期限擋下；改寫後重新整理還在，標「你寫的」', async ({ page }) => {
    await page.goto('#/company/2330?tab=mine');
    await page.getByTestId('mine-add').click();
    await page.getByTestId('mine-wrong').click();
    await page.getByTestId('mine-edit').fill('基本面轉差');
    await expect(page.getByRole('alert')).toContainText('要有數字');
    await expect(page.getByTestId('mine-save')).toBeDisabled();
    await page.getByTestId('mine-edit').fill('2027 年報毛利率低於 45%');
    await page.getByTestId('mine-save').click();
    await expect(page.getByTestId('mine-wrong')).toContainText('你寫的');
    await page.getByTestId('mine-confirm').click();
    await expect(page.getByTestId('mine-confirm')).toHaveText('用現在的內容重新確認');
    await page.reload();
    await expect(page.getByTestId('mine-wrong')).toContainText('2027 年報毛利率低於 45%');
    // 回到規則草稿
    await page.getByTestId('mine-wrong').click();
    await page.getByTestId('mine-reset').click();
    await expect(page.getByTestId('mine-wrong')).toContainText('規則草稿');
    // 結束要選原因；內容保留
    await page.getByTestId('mine-status').getByRole('button', { name: '已結束' }).click();
    await page.getByTestId('end-unclear').click();
    await expect(page.getByTestId('mine-done')).toContainText('查不到答案');
    await page.goto('#/explore/company?seg=desk&st=done');
    await expect(page.getByTestId('desk-2330')).toContainText('查不到答案');
  });

  test('舊資料：第一次打開複製進來，原本的 research 一字不差；備份匯出再匯入都在', async ({ page }) => {
    await seed(page, { settings: [{ key: 'research', value: RESEARCH }] });
    const before = JSON.stringify(await setting(page, 'research'));
    await page.goto('#/explore/company?seg=desk');
    await expect(page.getByTestId('desk-1101')).toBeVisible();
    await page.getByTestId('desk-1101').click();
    await expect(page.getByTestId('mine-wrong')).toContainText('兩年內週轉率沒有回到 0.40 次以上');
    await page.getByTestId('mine-confirm').click();
    await expect(page.getByTestId('mine-confirm')).toHaveText('用現在的內容重新確認');
    expect(JSON.stringify(await setting(page, 'research'))).toBe(before);
    const desk = JSON.stringify(await setting(page, 'desk'));
    expect(desk).toContain('碳費能不能轉嫁');
    // 舊頁（退回舊版時看到的）內容照舊
    await page.goto('#/explore/attribution?seg=pool');
    await expect(page.getByTestId('pool-pane')).toContainText('鴻海 2317');
    await page.goto('#/company/2317?tab=mine');
    await expect(page.getByTestId('company-old')).toContainText('供應鏈熟');
    // 備份來回
    await page.goto('#/me/backup');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '匯出全部資料（JSON）' }).click()]);
    const file = await dl.path();
    await page.goto('#/company/1101?tab=mine');
    await page.getByTestId('mine-status').getByRole('button', { name: '觀察' }).click();
    await expect.poll(async () => JSON.stringify(await setting(page, 'desk'))).not.toBe(desk); // 換過內容，匯入才看得出有沒有回來
    await page.goto('#/me/backup');
    page.once('dialog', (d) => { void d.accept(); });
    await page.locator('input[type=file]').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: readFileSync(file) });
    await expect(page.getByText(/匯入完成/)).toBeVisible();
    await expect.poll(async () => JSON.stringify(await setting(page, 'desk'))).toBe(desk);
    expect(JSON.stringify(await setting(page, 'research'))).toBe(before);
  });

  test('下個月只提建議，按一下才換；自己加的不會被移出；從名單進公司可以上一家／下一家', async ({ page }) => {
    const pick = (code: string, from: string) => ({ code, from, month: '2026-08', at: '2026-08-03T00:00:00Z' });
    await seed(page, { settings: [{ key: 'desk', value: { v: 1, know: [], skip: [], list: [pick('1101', 'month'), pick('2412', 'mine')], month: '2026-08', items: [], cap: 5, importedAt: '2026-08-03T00:00:00Z' } }] });
    await page.goto('#/explore/company');
    await expect(page.getByTestId('list-proposal')).toContainText(/加入 \d+ 家/);
    await expect(page.getByTestId('list-rows').getByRole('link')).toHaveCount(2);
    await page.getByTestId('list-accept').click();
    await expect(page.getByTestId('list-proposal')).toHaveCount(0);
    await expect(page.getByTestId('short-2412')).toBeVisible();
    const n = await page.getByTestId('list-rows').getByRole('link').count();
    expect(n).toBeGreaterThan(2);
    await page.getByTestId('short-2412').click();
    const cur = page.locator('.pager-pane:not([inert])');
    await cur.getByTestId('company-tab').getByRole('button', { name: '價格' }).click();
    await expect(page.getByTestId('list-position')).toHaveText(new RegExp(`^名單 \\d+/${n}$`));
    const at = Number((await page.getByTestId('list-position').textContent())!.match(/(\d+)\//)![1]);
    await page.getByRole('button', { name: at < n ? '下一家' : '上一家' }).click();
    await expect(page).toHaveURL(/tab=price/);
    await expect(page).not.toHaveURL(/company\/2412/);
    await expect(cur.getByTestId('company-price')).toBeVisible(); // 停在同一個分頁
    // 電腦的左右鍵換一家
    const url = page.url();
    await page.locator('body').press(at < n ? 'ArrowLeft' : 'ArrowRight');
    await expect(page).toHaveURL(/company\/2412/);
    expect(page.url()).not.toBe(url);
  });

  test('只看過名單、沒動過：下個月也只提建議，原本的不會整份換掉', async ({ page }) => {
    await page.goto('#/explore/company?seg=list');
    const rows = page.getByTestId('list-rows').getByRole('link');
    await expect(rows.nth(3)).toBeVisible();
    const before = await rows.evaluateAll((xs) => xs.map((x) => x.getAttribute('data-testid')));
    expect(before.length).toBeGreaterThan(3);
    await expect.poll(async () => ((await setting(page, 'desk')) as { list?: unknown[] } | null)?.list?.length).toBe(before.length);
    await page.route('**/data/company/shortlist.json*', async (route) => {
      const f = await (await route.fetch()).json();
      await route.fulfill({ json: { ...f, month: '2099-01', tail: [], neutral: f.neutral.slice(-2) } });
    });
    await page.reload();
    await expect(page.getByTestId('list-proposal')).toContainText('移出');
    expect(await rows.evaluateAll((xs) => xs.map((x) => x.getAttribute('data-testid')))).toEqual(before);
  });

  test('確認之後改寫推翻條件：自動判斷改看你寫的；系統看不懂的會說明', async ({ page }) => {
    await page.goto('#/company/2330?tab=mine');
    await page.getByTestId('mine-add').click();
    await page.getByTestId('mine-confirm').click();
    await expect(page.getByTestId('mine-rules')).toContainText('營收年成長');
    const write = async (t: string) => { await page.getByTestId('mine-wrong').click(); await page.getByTestId('mine-edit').fill(t); await page.getByTestId('mine-save').click(); };
    await write('2098 年報毛利率低於 45%');
    await expect(page.getByTestId('mine-rules').locator('.ui-row')).toHaveCount(1);
    await expect(page.getByTestId('mine-rules')).toContainText('2098 年報（2099/3/31 前公布）毛利率低於 45.0%');
    await write('2098 年底前沒有拿到 3 個新客戶');
    await expect(page.getByTestId('mine-rules')).toHaveCount(0);
    await expect(page.getByTestId('mine-manual')).toContainText('提醒你看一次');
  });
});
