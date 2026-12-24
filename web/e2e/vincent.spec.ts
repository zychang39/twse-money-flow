import { expect, test } from '@playwright/test';

// 2026-12-24 Vincent 選股（DECISIONS #477）：探索入口 → 條件清單 → 公司解碼六個分頁 → 追蹤與論點（和研究筆記同一份資料）。示範資料。
test.use({ viewport: { width: 393, height: 852 }, serviceWorkers: 'block' });

test('清單：內建條件與自己勾、資料不足開關；依規則產生、沒有下單字眼', async ({ page }) => {
  await page.goto('#/explore');
  await page.getByTestId('ex-vincent').click();
  await expect(page).toHaveURL(/#\/explore\/vincent/);
  const rows = page.getByTestId('vc-rows').locator('.ui-row');
  await expect(rows.first()).toBeVisible();
  await expect(page.getByTestId('vc-result')).toContainText('依規則產生，只排研究順序');
  await expect(page.locator('.vc-page')).not.toContainText(/買進|賣出|推薦/);
  const before = await rows.count();
  await page.getByTestId('vc-missing').check();
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(before);

  await page.getByTestId('vc-preset-custom').click();
  await page.getByTestId('vc-pick-roic_cost').uncheck();
  await page.getByTestId('vc-pick-cash').uncheck();
  await page.getByTestId('vc-pick-done').click();
  await expect(page.getByTestId('vc-result')).toContainText('先勾至少一個條件');
  await page.getByTestId('vc-edit').click();
  await page.getByTestId('vc-pick-roic_cost').check();
  await page.getByTestId('vc-pick-done').click();
  await expect(rows.first()).toBeVisible();
  // 選擇存在本機：重新整理後還在
  await page.reload();
  await expect(page.getByTestId('vc-preset-custom')).toHaveAttribute('aria-pressed', 'true');
});

test('公司頁：總覽、估值反推；追蹤與手填論點重新整理後保留，研究筆記看得到同一份', async ({ page }) => {
  await page.goto('#/explore/vincent/2330');
  await expect(page.getByTestId('vc-overview-sum')).toContainText(/項：/);
  await expect(page.getByTestId('vc-company')).not.toContainText(/買進|賣出|推薦|目標價/);

  const seg = page.getByTestId('vc-company-tab');
  await seg.getByRole('button', { name: '估值' }).click();
  await expect(page.getByTestId('vc-implied')).toContainText(/價格要求長期成長約 .*%|超出公式範圍/);
  await page.getByTestId('vc-sc-start').click();
  await expect(page.getByTestId('vc-scenario')).toHaveCount(3);
  await expect(page.getByTestId('vc-sc-sum')).toContainText('合計 0%');

  await seg.getByRole('button', { name: '論點' }).click();
  await page.getByTestId('vc-view').fill('擴產之後報酬率守得住');
  await page.getByTestId('vc-pricing').fill('長期利潤率上調');
  await page.getByTestId('vc-edge-time').click();
  await page.getByTestId('vc-var-add').click();
  await page.getByTestId('vc-var-name').fill('先進製程毛利率');
  await page.getByTestId('vc-follow-btn').click();
  await expect(page.getByTestId('vc-follow-btn')).toHaveText('追蹤中');
  await page.waitForTimeout(900); // 0.6 秒後自動儲存
  await page.reload();
  await expect(page.getByTestId('vc-view')).toHaveValue('擴產之後報酬率守得住');
  await expect(page.getByTestId('vc-pricing')).toHaveValue('長期利潤率上調');
  await expect(page.getByTestId('vc-edge-time')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('vc-var')).toContainText('先進製程毛利率');

  await page.goto('#/explore/vincent?seg=follow');
  await expect(page.getByTestId('vc-follow-2330')).toBeVisible();
  await page.goto('#/discipline/thesis/2330');
  await expect(page.getByTestId('th-view-in')).toHaveValue('擴產之後報酬率守得住');
  await page.goto('#/explore');
  await expect(page.getByTestId('ex-vincent')).toContainText('追蹤 1 家');
});

test('不在範圍的代號寫明原因；金融業看股價淨值比', async ({ page }) => {
  await page.goto('#/explore/vincent/0050');
  await expect(page.getByText('這一檔沒有解碼資料')).toBeVisible();
  await page.goto('#/explore/vincent/2882?seg=value');
  await expect(page.getByTestId('vc-pb-sum')).toBeVisible();
});
