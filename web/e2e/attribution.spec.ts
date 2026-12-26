import { expect, test } from '@playwright/test';
import { seed } from './helpers';

// 報酬拆解（2026-10-27）：個股頁 › 動能 ›「報酬來源」摘要卡與詳情頁；個股拆解（三把尺、兩個狀態、三層、模型與 Alpha、曝險、同業籃子、能力或運氣）。
// 2026-11-13：順風檢查（風格 ETF 與類股當溫度計、同一陣風、自己算一次）；第二層改用同業籃子與風格 ETF。
// 2026-11-19：改名「順風選股」，三步：① 風向 → ② 找股票 → ③ 個股。
// 2026-12-10：改成「研究流程・第一階段」的五步漏斗：① 風向 → ② 優勢池 → ③ 排名（QMV）→ ④ 診斷（ROIC 診斷卡）→ ⑤ 拆解。
// 示範資料只有 12 檔、約 15 個月（pipeline 以 attribution.demo_settings 放寬門檻；風格溫度計用追蹤的報酬指數），只檢查畫面結構，數字沒有意義。

test.describe('研究流程・第一階段', () => {
  test('個股拆解：各區塊都有；換一檔、換期間；375 寬不需要左右滑動', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('#/explore/attribution?code=2330&p=6');
    await expect(page.getByTestId('attr-pick')).toContainText('2330'); // 網址帶了代號 → 個股拆解
    for (const id of ['attr-rulers', 'attr-wind-stock', 'attr-peers', 'attr-advanced']) await expect(page.getByTestId(id)).toBeVisible();
    // 迴歸版的三層拆解是「進階」，預設收合；標題只寫中性的描述，顯著性在同一行；無風險利率寫出來源
    await expect(page.getByTestId('attr-layers')).toHaveCount(0);
    await expect(page.getByTestId('attr-adv-concl')).toContainText(/扣掉市場與因子後剩|估計 Beta/);
    await expect(page.getByTestId('attr-adv-concl')).not.toContainText('跟選股有關');
    await expect(page.getByTestId('attr-rf')).toContainText('無風險利率');
    await expect(page.getByTestId('attr-beta-note')).toContainText('個月');
    await page.getByTestId('attr-adv-toggle').click();
    for (const id of ['attr-layers', 'attr-models', 'attr-exposures', 'attr-luck']) await expect(page.getByTestId(id)).toBeVisible();
    // 尺：這一檔、大盤、類股（半導體類報酬指數）、同業籃子、風格 ETF
    await expect(page.getByTestId('attr-ruler-rows').locator('.br-row')).toHaveCount(5);
    await expect(page.getByTestId('attr-ruler-sector')).toContainText('半導體');
    await expect(page.getByTestId('attr-ruler-style')).toContainText('風格 ETF');
    // 兩個狀態：風格 × 類股，各有狀態標籤；五種風格的百分位
    const wind = page.getByTestId('attr-wind-rows');
    await expect(wind).toContainText('風格：');
    await expect(wind).toContainText('類股：半導體');
    await expect(wind.locator('.ui-tag')).toHaveCount(2);
    await expect(page.getByTestId('attr-style-rows').locator('.ui-row')).toHaveCount(5);
    await expect(page.getByTestId('attr-layer1')).toContainText('市場');
    // 第二層：產業（同業籃子）＋風格 ETF（每列寫出 ETF 代號與曝險）
    const layer2 = page.getByTestId('attr-layer2');
    await expect(layer2).toContainText('同業籃子');
    await expect(page.getByTestId('attr-layer2-quality')).toContainText('00938');
    await expect(page.getByTestId('attr-layer2-quality')).toContainText('曝險');
    await expect(page.getByTestId('attr-layer3')).toContainText('Alpha');
    await expect(page.getByTestId('attr-models')).toContainText('加上同業與風格 ETF');
    await expect(page.getByTestId('attr-peer-rows').locator('.ui-row').first()).toBeVisible();
    await expect(page.getByTestId('attr-fit')).toContainText('類股報酬指數');
    await expect(page.locator('body')).not.toContainText(/買進|賣出|推薦買/);

    await page.getByTestId('attr-period').getByRole('button', { name: '3 個月' }).click();
    await expect(page).toHaveURL(/p=3/);

    await page.getByTestId('attr-pick').click();
    await page.getByRole('searchbox', { name: '搜尋股票' }).fill('2317');
    await page.getByRole('option').first().click();
    await expect(page).toHaveURL(/code=2317/);
    await expect(page.getByTestId('attr-pick')).toContainText('2317');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test('個股頁：動能分段的「報酬來源」卡 → 詳情頁（同一套拆解，不含換股）→ 風向', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('#/stock/2330?seg=m');
    const card = page.getByTestId('mom-attr');
    await expect(card).toContainText('報酬來源');
    await expect(card).toContainText('扣掉市場與因子後');
    await expect(page.getByTestId('mom-attr-t')).toContainText('t 值');
    await expect(card.locator('.attr-mini-row')).toHaveCount(3);
    await expect(page.getByTestId('mom-attr-wind')).toContainText('半導體'); // 兩個狀態：風格 × 類股
    await expect(card).toHaveAttribute('href', '#/stock/2330/m/attribution');
    await card.click();
    await expect(page).toHaveURL(/#\/stock\/2330\/m\/attribution/);
    await expect(page.locator('h1.ui-large')).toContainText('報酬來源');
    for (const id of ['attr-rulers', 'attr-wind-stock', 'attr-peers', 'attr-advanced']) await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId('attr-pick')).toHaveCount(0);
    await page.getByTestId('attr-period').getByRole('button', { name: '2 年' }).click();
    await expect(page).toHaveURL(/p=24/);
    await expect(page.getByTestId('attr-advanced')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/買進|賣出|推薦買/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.getByTestId('attr-to-wind')).toHaveAttribute('href', /#\/explore\/attribution\?seg=wind&code=2330/);
    await page.getByTestId('attr-to-wind').click();
    await expect(page.getByTestId('wind-styles')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('① 風向：差距小的類別列出三次重算，結論會翻的寫「差距在誤差內」', async ({ page }) => {
    await page.route('**/data/attribution/tailwind.json', async (route) => {
      const res = await route.fetch();
      const tw = await res.json();
      const q = tw.styles.find((s: { key: string }) => s.key === 'quality');
      const mk = (key: string, state: string) => ({ key, r: 0.12, m: 0.1, state });
      Object.assign(q, { raw_state: 'tail', state: 'neutral', why: 'margin', checks: [mk('a', 'tail'), mk('b', 'neutral'), mk('c', 'tail')] });
      await route.fulfill({ response: res, json: tw });
    });
    await page.goto('#/explore/attribution?seg=wind');
    await page.getByTestId('wind-style-quality').click();
    await expect(page.getByTestId('wind-checks').locator('.ui-row')).toHaveCount(3);
    await expect(page.getByTestId('wind-checks-skip')).toHaveCount(0);
    await expect(page.getByTestId('wind-style-state')).toContainText('差距在誤差內');
  });

  test('① 風向：六步的外框與進度、月快照、兩把溫度計、穩健性檢查、權值股帶動不計入順風數、順風類股的分組；375 寬不需要左右滑動', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('#/explore');
    await expect(page.getByTestId('ex-attribution')).toContainText('Freddy 選股');
    await expect(page.getByTestId('ex-attribution')).toContainText('① 本月風向未看'); // 副標＝目前的進度（下一步）
    await page.getByTestId('ex-attribution').click();
    await expect(page.locator('h1.ui-large')).toContainText('Freddy 選股');
    await expect(page.getByTestId('attr-seg').getByRole('button')).toHaveText(['風向', '優勢池', '排名', '診斷', '拆解', '成長']);
    await expect(page.getByTestId('rs-steps').locator('li')).toHaveCount(6);
    await expect(page.getByTestId('rs-gives')).toContainText('本月的風格與類股狀態');
    await expect(page.getByTestId('attr-wind')).toBeVisible();
    await expect(page.getByTestId('wind-stats').locator('.ui-stat')).toHaveCount(3);
    await expect(page.getByTestId('wind-steps')).toContainText('快照');
    await expect(page.getByTestId('wind-moved')).toContainText('依規則產生，只排研究順序');
    // 已看過本月 → 存一份月快照，進度列的第一步打勾
    await expect(page.getByTestId('rs-step-wind')).not.toHaveClass(/done/);
    await page.getByTestId('wind-mark-seen').click();
    await expect(page.getByTestId('wind-seen')).toBeVisible();
    await expect(page.getByTestId('rs-step-wind')).toHaveClass(/done/);
    // 風格：狀態以 ETF 為準；ETF 沒有 12 個月的寫「資料不足」；兩把溫度計不一致或差距在誤差內的降為中性並寫出原因
    const styles = page.getByTestId('wind-styles');
    await expect(styles.locator('.br-row')).toHaveCount(5);
    await expect(page.getByTestId('wind-pile-style-none')).toContainText('動能');
    await expect(page.getByTestId('wind-pile-style-neutral')).toContainText(/兩把溫度計不一致|差距在誤差內/);
    await expect(styles).not.toContainText('暫定');
    await page.getByTestId('wind-style-quality').click();
    await expect(page.getByTestId('wind-style-state')).toContainText('中性');
    await expect(page.getByTestId('wind-thermos').locator('.ui-row')).toHaveCount(2);
    await expect(page.getByTestId('wind-basket')).toContainText('延伸做法');
    await expect(page.getByTestId('wind-etf-info')).toContainText('追蹤指數');
    await expect(page.getByTestId('wind-etf-info')).toContainText('選股條件');
    // 領先大盤很多：照初判，不重算（差距小才重算，見下一條測試）
    await expect(page.getByTestId('wind-checks-skip')).toContainText('差距夠大');
    await expect(page.getByTestId('wind-checks')).toHaveCount(0);
    await expect(page.getByTestId('wind-style-pick')).toHaveAttribute('href', /seg=pool&view=find&src=style&k=quality/);
    await page.getByRole('button', { name: '關閉' }).click();
    // 類股：標題把順風數與權值股帶動分開寫；兩個數字各有狀態
    await expect(page.getByTestId('wind-sector-concl')).toContainText('順風 2 個');
    await expect(page.getByTestId('wind-pile-sector-tail')).toContainText('半導體');
    await page.getByTestId('wind-sector-半導體').click();
    await expect(page.getByTestId('wind-sector-state')).toHaveText('順風');
    await expect(page.getByTestId('wind-sector-two').locator('.ui-row')).toHaveCount(2);
    await page.getByRole('button', { name: '關閉' }).click();
    // 順風類股之間：統計相關的分組＋手填「共同的驅動變數」（沒填時寫僅統計相關）
    const group = page.getByTestId('wind-group-rows').locator('.ui-row').first();
    await expect(group).toContainText('僅統計相關，尚未說明共同來源');
    await group.click();
    await page.getByTestId('wind-group-text').fill('都跟著同一批客戶的資本支出走');
    await page.getByTestId('wind-group-save').click();
    await expect(page.getByTestId('wind-group-rows')).toContainText('共同的驅動變數：都跟著同一批客戶的資本支出走');
    // 風格與類股的重疊
    await expect(page.getByTestId('wind-same')).toBeVisible();
    // 更多：自己算一次（沒有誤差帶：跟大盤一樣算中性）
    await page.getByTestId('wind-more-try').click();
    const out = page.getByTestId('wind-try-out');
    await page.getByTestId('wind-try-a').fill('20.5');
    await page.getByTestId('wind-try-b').fill('20');
    await expect(out).toContainText('順風');
    await page.getByTestId('wind-try-a').fill('20');
    await expect(out).toContainText('中性');
    await page.getByTestId('wind-try-a').fill('-5');
    await page.getByTestId('wind-try-b').fill('-10');
    await expect(out).toContainText('逆風');
    await page.getByRole('button', { name: '關閉' }).click();
    await expect(page.locator('body')).not.toContainText(/買進|賣出|推薦買|目標價/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test('② 優勢池：能力圈、找公司加入、四欄、名單檢查、九宮格；舊連結 seg=pick、seg=factor 仍可用', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('#/explore/attribution?seg=factor');
    await expect(page.getByTestId('wind-styles')).toBeVisible();
    // 還沒看過本月的風向：優勢池照樣可以進去，頂部多一行「還缺」
    await page.goto('#/explore/attribution?seg=pool');
    await expect(page.getByTestId('rs-lack')).toContainText('本月的風向還沒看過');
    await expect(page.getByTestId('pool-check-size')).toContainText('太少');
    // 能力圈：不碰清單空白＝還沒開始做選擇；理由太籠統要提示
    await page.getByTestId('pool-view').getByRole('button', { name: '能力圈' }).click();
    await expect(page.getByTestId('circle-issues')).toContainText('還沒開始做選擇');
    await page.getByTestId('circle-skip-0-name').fill('水泥');
    await page.getByTestId('circle-skip-0-why').fill('不熟');
    await page.getByTestId('circle-know-0-name').fill('半導體');
    await page.getByTestId('circle-know-0-why').fill('在封測廠工作過十年');
    await page.getByTestId('circle-save').click();
    await expect(page.getByTestId('circle-issues')).toContainText('要寫具體缺少的資訊');
    await page.getByTestId('circle-skip-0-why').fill('看不懂它的定價方式與產能調節');
    await page.getByTestId('circle-save').click();
    await expect(page.getByTestId('circle-concl')).toContainText('不碰 1／3・優勢 1／2');
    // 找公司：舊連結 seg=pick 導到這裡；點一列開小面板加入優勢池
    await page.goto('#/explore/attribution?seg=pick&src=style&k=quality');
    await expect(page).toHaveURL(/seg=pool.*view=find/);
    await expect(page.getByTestId('pick-note')).toContainText('依規則產生，非推薦');
    await expect(page.getByTestId('pick-circle')).toContainText('優勢 1・不碰 1');
    await page.getByTestId('pick-row-2330').click();
    await expect(page.getByTestId('pick-sheet')).toContainText('風格：品質');
    await page.getByTestId('pick-add').click();
    await expect(page.getByTestId('pick-in-pool')).toBeVisible();
    await page.getByRole('button', { name: '關閉' }).click();
    // 從類股找：再加一檔
    await page.getByTestId('pick-src').getByRole('button', { name: '從類股' }).click();
    await page.getByTestId('pick-sector-pick').click();
    await page.getByTestId('pick-sector-金融保險').click();
    await page.getByTestId('pick-row-2882').click();
    await page.getByTestId('pick-add').click();
    await page.getByRole('button', { name: '關閉' }).click();
    // 名單：四欄；能力圈理由太弱會提示；兩邊順風要回答同一陣風；金融保險另外比
    await page.getByTestId('pool-view').getByRole('button', { name: '名單' }).click();
    await expect(page.getByTestId('pool-concl')).toContainText('2 家・四欄寫完 0 家');
    await expect(page.getByTestId('pool-check-fin')).toContainText('不進 QMV 排名');
    await expect(page.getByTestId('pool-matrix').locator('.wm-cell')).toHaveCount(9);
    await page.getByTestId('pool-row-2330').click();
    await page.getByTestId('pool-reason').fill('用過產品');
    await page.getByTestId('pool-reason').blur();
    await expect(page.getByTestId('pool-reason-issue')).toContainText('多知道什麼');
    await page.getByTestId('pool-reason').fill('在封測廠工作過十年，知道先進封裝的產能怎麼排、客戶怎麼議價');
    await page.getByTestId('pool-editor-done').click();
    await expect(page.getByTestId('pool-check-fields')).toContainText('缺 1');
    await expect(page.getByTestId('pool-row-2330')).toContainText(/寫完|缺/);
    await page.reload();
    await expect(page.getByTestId('pool-row-2330')).toBeVisible(); // 存在 IndexedDB
    await expect(page.locator('body')).not.toContainText(/買進|賣出|推薦買|目標價/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
});

// 以下三支直接寫入一份優勢池（IndexedDB 的設定 research），測排名、診斷與其他入口
const REASON = '在這個產業工作過十年，知道客戶換供應商的成本與交期怎麼談';
const POOL = ['2330', '2454', '2317', '1101', '2412', '3105', '5347', '2882'];
const research = (extra: Record<string, unknown> = {}) => ({
  v: 1, pool: POOL.map((code) => ({ code, addedAt: '2026-09-01', reason: REASON, headReason: '市場低估了折舊結束後的獲利', sameWind: { same: false, note: '兩個來源' } })), ...extra,
});

test.describe('研究流程・第一階段：排名與診斷', () => {
  test('③ 排名：QMV 排名表與原始數字並排、穩健性、圖、圈選與季快照、改權重要寫理由', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await seed(page, { settings: [{ key: 'research', value: research() }] });
    await page.goto('#/explore/attribution?seg=rank');
    await expect(page.getByTestId('rank-concl')).toContainText('權重 40／30／30');
    await expect(page.getByTestId('qmv-table').locator('.qmv-row')).toHaveCount(7); // 金融保險不進排名
    await expect(page.getByTestId('rank-fin')).toContainText('國泰金');
    await expect(page.getByTestId('rank-table')).toContainText('依規則產生，只排研究順序');
    // 展開一列：七個指標的原始數字、名次、分數、名單中位數；缺資料寫「資料不足」
    await page.getByTestId('qmv-row-2330').click();
    const detail = page.getByTestId('qmv-detail-2330');
    await expect(detail.locator('.ui-list .ui-row')).toHaveCount(8); // 七個指標＋扣掉類股的動能
    await expect(detail).toContainText('名單中位數');
    await expect(detail).toContainText('資料不足'); // 示範資料的本益比歷史不滿 5 年
    await expect(page.getByTestId('qmv-net')).toContainText('12-1M 扣掉類股');
    // 圈選：少於 2 家要提示；圈兩家後存季快照
    await expect(page.getByTestId('rank-pick-issue')).toContainText('2–3');
    await page.getByTestId('qmv-pick').click();
    await page.getByTestId('qmv-row-2454').click();
    await page.getByTestId('qmv-detail-2454').getByTestId('qmv-pick').click();
    await expect(page.getByTestId('rank-picked')).toContainText('已圈 2 家');
    await page.getByTestId('rank-pick-why').fill('兩家的同業籃子最完整').catch(() => undefined); // 圈的不是前三名才有這一欄
    await page.getByTestId('rank-save-snap').click();
    await expect(page.getByTestId('rank-picks')).toContainText('的快照存於');
    // 穩健性：五組權重
    await page.getByTestId('rank-view').getByRole('button', { name: '穩健性' }).click();
    await expect(page.getByTestId('rank-robust-rows').locator('.ui-row')).toHaveCount(5);
    // 圖：座標軸固定 0–10，原始數字在圖的正下方
    await page.getByTestId('rank-view').getByRole('button', { name: '圖', exact: true }).click();
    await expect(page.getByTestId('qmv-chart')).toBeVisible();
    await expect(page.getByTestId('rank-chart-rows').locator('.ui-row')).toHaveCount(7);
    // 紀錄：改權重必填理由；看過排名之後才改會提醒
    await page.getByTestId('rank-view').getByRole('button', { name: '紀錄' }).click();
    await expect(page.getByTestId('rank-weight-warn')).toContainText('不要因為不喜歡排名而改');
    await page.getByTestId('rank-w-Q').fill('50');
    await page.getByTestId('rank-w-M').fill('25');
    await page.getByTestId('rank-w-V').fill('25');
    await page.getByTestId('rank-w-save').click();
    await expect(page.getByTestId('rank-w-err')).toContainText('理由');
    await page.getByTestId('rank-w-why').fill('名單裡多半是景氣循環股');
    await page.getByTestId('rank-w-save').click();
    await expect(page.getByTestId('rank-w-log')).toContainText('40／30／30 → 50／25／25');
    await expect(page.getByTestId('rank-w-log')).toContainText('看過排名之後才改');
    await expect(page.getByTestId('rank-snap-list').locator('.ui-row')).toHaveCount(1);
    await expect(page.locator('body')).not.toContainText(/買進|賣出|推薦買|目標價/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test('④ 診斷：標準化口徑展開、五項檢查的區間、壞年份、方向、價格、三項判定與推翻條件；金融保險不適用', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await seed(page, { settings: [{ key: 'research', value: research({ picks: { codes: ['2330', '2454'], why: '' } }) }] });
    await page.goto('#/explore/attribution?seg=diag');
    await expect(page.getByTestId('diag-picks').locator('.chip')).toHaveCount(3); // 兩家＋其他股票
    await expect(page.getByTestId('diag-head')).toContainText('依規則產生，只排研究順序');
    // 數字：分子、分母展開；各版本；ROIC 樹
    await expect(page.getByTestId('diag-std-concl')).toContainText('標準化 ROIC');
    await expect(page.getByTestId('diag-numer').locator('.ui-row')).toHaveCount(3);
    await expect(page.getByTestId('diag-denom')).toContainText('超額現金');
    await expect(page.getByTestId('diag-type-rows').locator('.ui-row').first()).toBeVisible();
    await expect(page.getByTestId('diag-version-rows').locator('.br-row')).toHaveCount(7);
    await expect(page.getByTestId('diag-three-lines').locator('.ui-row')).toHaveCount(3);
    await expect(page.getByTestId('diag-tree-chart')).toBeVisible();
    // 壞年份：同業位置；資本成本只是讀數
    await page.getByTestId('diag-view').getByRole('button', { name: '壞年份' }).click();
    await expect(page.getByTestId('diag-bad-rows').locator('.ui-row')).toHaveCount(4);
    await expect(page.getByTestId('diag-peer-concl')).toContainText(/同業 \d+ 家中第|同業不足/);
    await expect(page.getByTestId('diag-spread')).toContainText('不參與任何判定');
    // 方向：三年變動、旗標、增量 ROIC 只分型態
    await page.getByTestId('diag-view').getByRole('button', { name: '方向' }).click();
    await expect(page.getByTestId('diag-dir-rows').locator('.ui-row')).toHaveCount(4);
    await expect(page.getByTestId('diag-flag-concl')).toContainText(/旗標|資料不足/);
    await expect(page.getByTestId('diag-incr-rows')).toContainText('只分型態，不拿去比較');
    // 價格：門檻自己選並寫理由；三個讀數；自動句只說方向
    await page.getByTestId('diag-view').getByRole('button', { name: '價格' }).click();
    await expect(page.getByTestId('diag-th-chips').locator('.chip').first()).toContainText('同業籃子中位數');
    await expect(page.getByTestId('diag-price-rows').locator('.ui-row')).toHaveCount(3);
    await expect(page.getByTestId('diag-growth-rows').locator('.ui-row')).toHaveCount(3);
    await expect(page.getByTestId('diag-expect-auto')).toContainText('不說便宜或貴');
    // 判定：三項；我的判定要寫依據；推翻條件要有數字，確認後才算完成
    await page.getByTestId('diag-view').getByRole('button', { name: '判定' }).click();
    await expect(page.getByTestId('diag-verdict-rows').locator('.ui-row')).toHaveCount(3);
    await page.getByTestId('diag-verdict-level').click();
    await page.getByTestId('diag-mine-save').click();
    await expect(page.getByTestId('diag-mine-err')).toContainText('依據');
    await page.getByTestId('diag-mine-why').fill('同業籃子裡混了兩家不同生意的公司');
    await page.getByTestId('diag-mine-save').click();
    await expect(page.getByTestId('diag-verdict-level')).toContainText('同業籃子裡混了兩家不同生意的公司');
    await expect(page.getByTestId('diag-breaker-concl')).toContainText('還沒確認');
    await page.getByTestId('diag-breaker-text').fill('資本週轉率一直沒有回來');
    await page.getByTestId('diag-breaker-confirm').click();
    await expect(page.getByTestId('diag-breaker-err')).toContainText('帶數字');
    await page.getByTestId('diag-breaker-drafts').locator('.chip').first().click();
    await page.getByTestId('diag-breaker-confirm').click();
    await expect(page.getByTestId('diag-breaker-concl')).toContainText('已確認');
    await expect(page.getByTestId('diag-pick-2330')).toContainText('已確認');
    await expect(page.getByTestId('diag-misuse-rows').locator('.ui-row')).toHaveCount(6);
    await page.getByTestId('diag-ack-quarter').click();
    await expect(page.getByTestId('diag-ack-quarter')).toContainText('已看過');
    // 金融保險：直接寫原因
    await page.goto('#/stock/2882/roic');
    await expect(page.getByTestId('diag-fin')).toContainText('不適用');
    // 不在優勢池的股票也能開：註明 QMV 不適用
    await page.goto('#/stock/6488/roic');
    await expect(page.getByTestId('diag-head')).toContainText('未在優勢池內');
    await expect(page.locator('body')).not.toContainText(/買進|賣出|推薦買|目標價/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test('⑥ 成長：打開就有三層、三個成長率與三項判定；自己的假設與判定要寫理由，兩個結果都留著；金融保險不適用', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await seed(page, { settings: [{ key: 'research', value: research({ picks: { codes: ['2330', '2454'], why: '' } }) }] });
    await page.goto('#/explore/attribution?seg=growth');
    await expect(page.getByTestId('growth-picks').locator('.chip')).toHaveCount(3);
    // 不用先填任何東西
    await expect(page.getByTestId('garp-layers-concl')).toContainText('付給成長');
    await expect(page.getByTestId('garp-layer-rows').locator('.ui-row')).toHaveCount(4);
    await expect(page.getByTestId('garp-rate-rows').locator('.g3-row')).toHaveCount(3);
    for (const k of ['paid', 'done', 'afford']) await expect(page.getByTestId(`garp-rate-${k}`)).toContainText(/%|資料|不需|撐不起/);
    await expect(page.getByTestId('garp-verdict-concl')).toHaveText(/^(過|邊界|不過|資料不足)(・(過|邊界|不過|資料不足)){2}$/);
    // 名單並排：優勢池每一家都有一列，沒有數字的寫原因
    await expect(page.getByTestId('growth-list-rows').locator('.ui-row')).toHaveCount(8);
    await expect(page.getByTestId('growth-list-rows')).toContainText('金融保險業不適用');
    // 我的判定：要寫依據
    await page.getByTestId('garp-verdict-paid').click();
    await page.getByTestId('growth-mine-no').click();
    await page.getByTestId('growth-mine-save').click();
    await expect(page.getByTestId('growth-mine-form')).toContainText('寫一句依據');
    await page.getByTestId('growth-mine-why').fill('新廠的報酬還沒出來');
    await page.getByTestId('growth-mine-save').click();
    await expect(page.getByTestId('garp-verdict-paid')).toContainText('我的判定：不過——新廠的報酬還沒出來');
    await expect(page.getByTestId('rs-step-growth')).toHaveClass(/done/);
    // 我的假設：填錯擋下、要寫理由；存了之後預設與我的並排
    await page.getByTestId('growth-assume-edit').click();
    await page.getByTestId('growth-a-g2').fill('12');
    await page.getByTestId('growth-a-save').click();
    await expect(page.getByTestId('growth-a-err')).toContainText('低於資本成本');
    await page.getByTestId('growth-a-g2').fill('2');
    await page.getByTestId('growth-a-save').click();
    await expect(page.getByTestId('growth-a-err')).toContainText('理由');
    await page.getByTestId('growth-a-why').fill('主要市場的長期成長比較慢');
    await page.getByTestId('growth-a-save').click();
    await expect(page.getByTestId('growth-assume-concl')).toContainText('用你的假設');
    await expect(page.getByTestId('growth-assume-rows')).toContainText('主要市場的長期成長比較慢');
    await expect(page.getByTestId('growth-assume-rows').locator('.ui-row')).toHaveCount(3);
    await page.reload();
    await expect(page.getByTestId('growth-assume-rows')).toContainText('主要市場的長期成長比較慢');
    // 金融保險：直接寫原因
    await page.goto('#/explore/attribution?seg=growth&code=2882');
    await expect(page.getByTestId('growth-fin')).toContainText('不適用');
    await expect(page.locator('body')).not.toContainText(/買進|賣出|推薦買|目標價/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test('其他入口：我的股票的系統清單「優勢池」、個股總覽的名單內名次、今日流程的研究節奏、規則與門檻、備份', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    // 還沒有自選股時清單標籤列不會出現：留一個到優勢池的入口
    await seed(page, { settings: [{ key: 'research', value: research() }] });
    await page.goto('#/mine?seg=watch');
    await expect(page.getByTestId('mine-pool-link')).toContainText('優勢池 8 家');
    await expect(page.getByTestId('mine-pool-link')).toHaveAttribute('href', '#/explore/attribution?seg=pool');
    await seed(page, {
      watchlist: [{ code: '2330', group: '預設', addedAt: '2026-09-01', order: 0, origin: 'user' }],
      settings: [{ key: 'research', value: research({ picks: { codes: ['2330', '2454'], why: '' }, cards: { 2330: { breaker: { text: '標準化 ROIC 掉到 10.0% 以下', confirmedAt: '2026-09-01T00:00:00Z', metric: 'roic', op: '<', value: 10 } } } }) }],
    });
    // 我的股票：系統清單「優勢池」跟研究流程是同一份資料；每列有風格、類股的狀態與 QMV 名次
    await page.goto('#/mine?seg=watch');
    await page.locator('.chip.system', { hasText: '優勢池' }).click();
    await expect(page.getByTestId('mine-pool-head')).toContainText('優勢池 8 家');
    await expect(page.locator('.stock-list')).toContainText('QMV 第');
    await expect(page.locator('.stock-list')).toContainText('金融保險另外比');
    // 個股總覽：四環下方多一列名單內的名次；說明寫清楚四環不是 QMV
    await page.goto('#/stock/2330');
    await expect(page.getByTestId('pool-row')).toContainText(/優勢池第 \d+ 名・Q/);
    await expect(page.getByTestId('pool-row')).toHaveAttribute('href', '#/explore/attribution?seg=rank');
    // 今日流程：研究節奏（每月、每季、診斷卡、年度）；只描述該看什麼
    await page.goto('#/discipline?more=1');
    const flow = page.getByTestId('flow-research');
    await expect(flow.getByTestId('research-month')).toContainText('順風檢查');
    await expect(flow.getByTestId('research-qmv')).toContainText('QMV');
    await expect(flow.getByTestId('research-card')).toContainText('診斷卡');
    await expect(flow.getByTestId('research-year')).toContainText('年度檢查');
    await expect(flow).not.toContainText(/買|賣|進場|加碼|減碼/);
    // 規則與門檻：改動要寫理由並留紀錄
    await page.goto('#/explore/attribution?seg=rank');
    await page.getByTestId('rules-open').click();
    await page.getByTestId('rule-hint.hi').click();
    await page.getByTestId('rule-value').fill('7');
    await page.getByTestId('rule-save').click();
    await expect(page.getByTestId('rule-err')).toContainText('理由');
    await page.getByTestId('rule-why').fill('名單只有 7 家，6.5 分太容易過');
    await page.getByTestId('rule-save').click();
    await expect(page.getByTestId('rule-log')).toContainText('6.5 → 7.0');
    await expect(page.getByTestId('rules-sheet')).toContainText('第 2 版');
    // 備份：研究流程的資料在匯出的設定裡
    const exported = await page.evaluate(() => new Promise<string>((resolve, reject) => {
      const req = indexedDB.open('twse-money-flow');
      req.onsuccess = () => { const g = req.result.transaction('settings').objectStore('settings').get('research'); g.onsuccess = () => resolve(JSON.stringify(g.result)); g.onerror = () => reject(g.error); };
    }));
    expect(exported).toContain('"pool"');
    expect(exported).toContain('"ruleLog"');
  });
});
