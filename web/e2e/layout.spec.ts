/**
 * 版面規範自動驗收（docs/UI_GUIDE.md §12）：402×874（iPhone 18 Pro）、375×667、440×956 三種 viewport，每個頁面檢查
 * 1. 沒有左右滑移（scrollWidth ≤ clientWidth；表格不在水平捲動容器裡）
 * 2. 所有可見文字 ≥ 11px 3. 表格數字 ≥ 13px 4. 數字欄靠右 5. 可點擊元素 ≥ 44 × 44px（計入 ::before 擴大；行內文字連結除外）
 * 6.（2026-10-02 健檢）少於 10 列的表格不得有 sticky 表頭；sticky 表頭要有實心底色 7. 基準分段控制列（.bench-bar）底色不透明
 * 8. 捲到最底時頁尾免責聲明完整露出在底部導覽上方（內容底部留白＝導覽列＋safe-area＋16px）
 * 9.（2026-10-06）相鄰的卡片、清單、分段控制、圖表不重疊、不貼齊
 * 指標效度表、策略庫、槓桿計算以真實資料的評估結果（e2e/fixtures，data 分支 2026-09-30 本機重算）取代示範資料（示範資料太短，全部樣本不足）。
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { revealAllSections, seed } from './helpers';

const FIX = new URL('./fixtures/', import.meta.url);
const fixture = (name: string) => readFileSync(new URL(name, FIX), 'utf8');

async function useEvidenceFixtures(page: Page) {
  const files = ['evidence.json', 'strategies.json', 'evidence_today.json', ...readdirSync(new URL('evidence/', FIX)).map((f) => `evidence/${f}`)];
  for (const f of files) {
    await page.route(`**/data/${f}`, (route) => route.fulfill({ contentType: 'application/json', body: fixture(f) }));
  }
}

/**
 * 槓桿計算只列上架（分級 有效／觀察中）的策略：從 fixtures 挑第一套上架的當 ?s= 參數（沒有 grade 欄位的舊資料以 enabled 判斷，
 * 與 lib/strategies.gradeOf 相同）。fixture 更新後 near_high 變成停用也不會讓這個頁面的驗收失敗；全部停用時不帶參數。
 */
function leverageHash(): string {
  const d = JSON.parse(fixture('strategies.json')) as { strategies: { id: string; grade?: string; enabled?: boolean }[] };
  const listed = d.strategies.find((s) => (typeof s.grade === 'string' ? ['有效', '觀察中'].includes(s.grade) : !!s.enabled));
  return listed ? `#/explore/leverage?s=${listed.id}` : '#/explore/leverage';
}

const VIEWPORTS = [
  { width: 402, height: 874 },
  { width: 375, height: 667 },
  { width: 440, height: 956 },
];

// 研究流程（2026-12）：排名與診斷要先有一份優勢池（IndexedDB 的設定 research）
const POOL_REASON = '在這個產業工作過十年，知道客戶換供應商的成本與交期怎麼談';
const researchSeed = (extra: Record<string, unknown> = {}) => ({
  v: 1,
  pool: ['2330', '2454', '2317', '1101', '2412', '3105', '5347', '2882'].map((code) => ({ code, addedAt: '2026-09-01', reason: POOL_REASON, headReason: '市場低估了折舊結束後的獲利', sameWind: { same: false, note: '兩個來源' } })),
  ...extra,
});
const withPool = (hash: string, testid: string, extra: Record<string, unknown> = {}) => async (p: Page) => {
  await seed(p, { settings: [{ key: 'research', value: researchSeed(extra) }] });
  await p.goto(hash);
  await expect(p.getByTestId(testid)).toBeVisible();
};

const PAGES: { name: string; hash: string; prepare?: (page: Page) => Promise<void> }[] = [
  { name: '今晚', hash: '#/' },
  // 2026-10-06（M3）：盤後簡報四個分段都檢查；個股籌碼法人區塊展開 60 日
  { name: '今晚・市場', hash: '#/?seg=market' },
  { name: '今晚・資金', hash: '#/?seg=money' },
  { name: '今晚・我的', hash: '#/?seg=mine' },
  { name: '我的股票', hash: '#/mine' },
  { name: '探索', hash: '#/explore' },
  // 2026-12-24 Vincent 選股：清單、方法與公司頁各分頁
  { name: 'Vincent 選股', hash: '#/explore/vincent', prepare: async (p) => { await expect(p.getByTestId('vc-rows')).toBeVisible(); } },
  { name: 'Vincent 方法', hash: '#/explore/vincent?seg=method', prepare: async (p) => { await expect(p.getByTestId('vc-method')).toBeVisible(); } },
  { name: 'Vincent 公司・總覽', hash: '#/explore/vincent/2330', prepare: async (p) => { await expect(p.getByTestId('vc-overview')).toBeVisible(); } },
  { name: 'Vincent 公司・經濟', hash: '#/explore/vincent/2330?seg=economics', prepare: async (p) => { await expect(p.getByTestId('vc-dupont-table')).toBeVisible(); } },
  { name: 'Vincent 公司・持續', hash: '#/explore/vincent/2330?seg=duration', prepare: async (p) => { await expect(p.getByTestId('vc-cycle')).toBeVisible(); await p.getByTestId('vc-list-optionality-head').click(); } },
  { name: 'Vincent 公司・治理', hash: '#/explore/vincent/2330?seg=governance', prepare: async (p) => { await expect(p.getByTestId('vc-capital')).toBeVisible(); } },
  { name: 'Vincent 公司・估值', hash: '#/explore/vincent/2330?seg=value', prepare: async (p) => { await p.getByTestId('vc-sc-start').click(); await expect(p.getByTestId('vc-scenario').first()).toBeVisible(); } },
  { name: 'Vincent 公司・論點', hash: '#/explore/vincent/2330?seg=thesis', prepare: async (p) => { await p.getByTestId('vc-var-add').click(); await p.getByTestId('vc-var-auto').click(); await p.getByTestId('vc-list-gap-head').click(); } },
  { name: '選股', hash: '#/explore/screener' },
  { name: '產業', hash: '#/explore/sectors' },
  { name: '主動式 ETF', hash: '#/explore/etf' },
  { name: '市場溫度', hash: '#/explore/market' },
  { name: '行事曆', hash: '#/explore/calendar' },
  { name: '處置', hash: '#/explore/disposition' },
  { name: '指標效度表', hash: '#/explore/evidence', prepare: async (p) => { await p.getByTestId('ev-row-rs90').click(); await expect(p.getByRole('table', { name: /各持有天數/ })).toBeVisible(); } },
  { name: '策略庫', hash: '#/explore/strategies', prepare: async (p) => { await expect(p.getByText('近一年高點').first()).toBeVisible(); } },
  { name: '策略頁', hash: '#/explore/strategies/near_high?seg=p', prepare: async (p) => { await expect(p.getByTestId('st-seg')).toBeVisible(); await expect(p.getByTestId('st-pane-p')).toBeVisible(); } },
  { name: '策略頁（三方同買：規則）', hash: '#/explore/strategies/three_buyers?seg=r', prepare: async (p) => { await expect(p.getByTestId('st-rules')).toBeVisible(); } },
  { name: '指標效度表（排序選單開啟、0050 基準）', hash: '#/explore/evidence', prepare: async (p) => { await p.getByTestId('bench-switch').getByRole('button', { name: '0050' }).click(); await p.getByRole('button', { name: '排序', exact: true }).click(); await expect(p.getByRole('menu', { name: '排序方式' })).toBeVisible(); } },
  { name: '槓桿計算', hash: leverageHash(), prepare: async (p) => { await expect(p.getByText('波動目標法')).toBeVisible(); } },
  // 2026-10 改版：個股頁四個分段各檢查一次；每日明細推到子頁
  ...(['動能', '籌碼', '基本面', '事件'] as const).map((seg) => ({ name: `個股頁・${seg}`, hash: '#/stock/2330', prepare: async (p: Page) => { await revealAllSections(p); await expect(p.getByTestId('signal-panel')).toBeVisible(); await p.getByTestId('stock-seg').getByRole('button', { name: seg, exact: true }).click(); } })),
  { name: '個股頁・上櫃', hash: '#/stock/6488' },
  { name: '個股頁・籌碼（法人 60 日全部展開）', hash: '#/stock/2330?seg=c', prepare: async (p) => { await p.getByTestId('insti-period').getByRole('button', { name: '60 日' }).click(); await p.getByTestId('insti-daily-more').click(); } },
  { name: '每日明細（60 日）', hash: '#/stock/2330/daily', prepare: async (p) => { await p.getByRole('group', { name: '明細期間' }).getByRole('button', { name: '60 日' }).click(); } },
  { name: '法人報表', hash: '#/stock/2330/institutional' },
  { name: '籌碼結構', hash: '#/stock/2330/holders' },
  { name: '多空對照', hash: '#/stock/2330/bullbear' },
  { name: '流程', hash: '#/discipline' },
  { name: '訊號追蹤', hash: '#/discipline/tracking' },
  { name: '設定', hash: '#/me/settings' },
  { name: '資料健康', hash: '#/me/health' },
  { name: '資料狀態', hash: '#/me/data' },
  { name: '回測', hash: '#/explore/backtest' },
  { name: '搜尋', hash: '#/search' },
  { name: '日誌', hash: '#/discipline/journal' },
  // 2026-11：生意體質（探索頁、個股詳情頁）與研究筆記（清單、編輯）
  { name: '個股生意體質', hash: '#/stock/2330/q', prepare: async (p) => { await expect(p.getByTestId('q-payout')).toBeVisible(); } },
  { name: '個股 ROIC 診斷卡', hash: '#/stock/2330/roic', prepare: async (p) => { await expect(p.getByTestId('diag-denom')).toBeVisible(); } },
  // 2026-12：研究流程・第一階段的五段（排名、診斷先寫入一份優勢池）
  { name: '研究流程・風向', hash: '#/explore/attribution', prepare: async (p) => { await expect(p.getByTestId('rs-steps')).toBeVisible(); } },
  { name: '研究流程・優勢池', hash: '#/explore/attribution?seg=pool', prepare: withPool('#/explore/attribution?seg=pool', 'pool-pane') },
  { name: '研究流程・優勢池・找公司', hash: '#/explore/attribution?seg=pool&view=find', prepare: async (p) => { await expect(p.getByTestId('pick-pane')).toBeVisible(); } },
  { name: '研究流程・排名', hash: '#/explore/attribution?seg=rank', prepare: withPool('#/explore/attribution?seg=rank', 'rank-table') },
  { name: '研究流程・診斷', hash: '#/explore/attribution?seg=diag', prepare: withPool('#/explore/attribution?seg=diag', 'diag-denom', { picks: { codes: ['2330', '2454'], why: '' } }) },
  ...([['穩健性', 'robust', 'rank-robust'], ['圖', 'chart', 'rank-chart']] as const).map(([n, v, id]) => ({ name: `研究流程・排名・${n}`, hash: `#/explore/attribution?seg=rank&rv=${v}`, prepare: withPool(`#/explore/attribution?seg=rank&rv=${v}`, id) })),
  ...([['壞年份', 'bad', 'diag-bad'], ['方向', 'dir', 'diag-dir'], ['價格', 'price', 'diag-price'], ['判定', 'verdict', 'diag-verdicts']] as const).map(([n, v, id]) => ({ name: `個股 ROIC 診斷卡・${n}`, hash: `#/stock/2330/roic?dv=${v}`, prepare: async (p: Page) => { await expect(p.getByTestId(id)).toBeVisible(); } })),
  { name: '研究流程・拆解', hash: '#/explore/attribution?code=2330&p=6', prepare: async (p) => { await expect(p.getByTestId('attr-rulers')).toBeVisible(); } },
  { name: '研究筆記', hash: '#/discipline/thesis' },
  { name: '研究筆記（編輯）', hash: '#/discipline/thesis/2330', prepare: async (p) => { await expect(p.getByTestId('thesis-editor')).toBeVisible(); } },
  { name: '統計', hash: '#/discipline/stats' },
  { name: '成就', hash: '#/discipline/badges' },
  { name: '週報', hash: '#/discipline/weekly' },
  { name: '我', hash: '#/me' },
  { name: '方法說明', hash: '#/me/methodology' },
  { name: '備份', hash: '#/me/backup' },
];

interface Problem { rule: string; detail: string }

/** 在頁面內檢查五條規則，回傳違規清單（每條最多 5 筆，避免訊息過長）。 */
async function audit(page: Page): Promise<Problem[]> {
  return page.evaluate(() => {
    const out: { rule: string; detail: string }[] = [];
    const add = (rule: string, detail: string) => { if (out.filter((p) => p.rule === rule).length < 5) out.push({ rule, detail }); };
    const doc = document.documentElement;
    const vw = doc.clientWidth;
    const desc = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}「${(el.textContent ?? '').trim().slice(0, 24)}」`;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return false; // sr-only、隱藏量測元素
      const cs = getComputedStyle(el);
      // 透明的原生 input（自訂外觀的開關）仍然是可點擊元素，不排除
      if (cs.visibility === 'hidden' || cs.display === 'none' || (Number(cs.opacity) === 0 && el.tagName !== 'INPUT')) return false;
      if (el.closest('[aria-hidden="true"].cd-measure, .cd-wide-probe, [inert]')) return false;
      return true;
    };
    // 1. 左右滑移
    if (doc.scrollWidth > vw) add('左右滑移', `scrollWidth ${doc.scrollWidth} > clientWidth ${vw}`);
    for (const t of Array.from(document.querySelectorAll('table'))) {
      if (!visible(t)) continue;
      const r = t.getBoundingClientRect();
      if (r.right > vw + 0.5 || r.left < -0.5) add('左右滑移', `表格超出畫面 ${desc(t)} ${Math.round(r.left)}–${Math.round(r.right)}`);
      for (let el = t.parentElement; el && el !== document.body; el = el.parentElement) {
        const ox = getComputedStyle(el).overflowX;
        if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 1) add('左右滑移', `表格在水平捲動容器內 ${desc(el)}`);
      }
    }
    // 2. 文字 ≥ 11px（含 SVG 文字）
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !(n.textContent ?? '').trim()) continue;
      seen.add(el);
      if (el.closest('script, style, noscript, option') || !visible(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 10.95) add('字級 ≥ 11px', `${fs}px ${desc(el)}`);
    }
    // 3、4. 表格數字字級與對齊
    const NUM = /^[▲▼+\-−]?\s?[\d,]+(\.\d+)?\s?%?$/;
    for (const t of Array.from(document.querySelectorAll('table'))) {
      if (!visible(t)) continue;
      const rows = Array.from(t.querySelectorAll('tbody tr')) as HTMLTableRowElement[];
      const cols = new Map<number, { cells: HTMLElement[]; numeric: boolean }>();
      for (const tr of rows) {
        Array.from(tr.children).forEach((c, i) => {
          const txt = ((c as HTMLElement).innerText ?? '').trim();
          if (!txt || txt === '—') return;
          const e = cols.get(i) ?? { cells: [], numeric: true };
          e.cells.push(c as HTMLElement);
          if (!NUM.test(txt)) e.numeric = false;
          cols.set(i, e);
        });
      }
      for (const [i, c] of cols) {
        if (!c.numeric || i === 0) continue;
        for (const cell of c.cells) {
          const cs = getComputedStyle(cell);
          const fs = Math.min(parseFloat(cs.fontSize), ...Array.from(cell.querySelectorAll('*')).filter((x) => (x.textContent ?? '').trim() && /\d/.test(x.textContent ?? '') && x.getAttribute('aria-hidden') !== 'true' && !x.classList.contains('sr-only') && !x.classList.contains('cd-arrow')).map((x) => parseFloat(getComputedStyle(x).fontSize)));
          if (fs < 12.95) add('表格數字 ≥ 13px', `${fs}px ${desc(cell)}`);
          if (!['right', 'end'].includes(cs.textAlign)) add('數字欄靠右', `${cs.textAlign} ${desc(cell)}`);
        }
      }
    }
    // 5. 可點擊元素 ≥ 44 × 44（計入 ::before 擴大範圍；段落中的行內連結除外）
    const clickables = Array.from(document.querySelectorAll('a[href], button, [role="button"], summary, select, [role="tab"], input[type="checkbox"], input[type="radio"]')) as HTMLElement[];
    for (const el of clickables) {
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.pointerEvents === 'none') continue;
      if (el.tagName === 'A' && cs.display === 'inline' && el.closest('p, li, .caption, .meta-line, dd, td, .ev-sub')) continue;
      // 核取方塊、開關：點 <label> 整塊都會切換，觸控區是 label
      const target = el.tagName === 'INPUT' && el.closest('label') ? (el.closest('label') as HTMLElement) : el;
      const r = target.getBoundingClientRect();
      let top = r.top, bottom = r.bottom, left = r.left, right = r.right;
      const b = getComputedStyle(target, '::before');
      if (b.content && b.content !== 'none' && b.position === 'absolute') {
        const px = (v: string) => (v.endsWith('px') ? parseFloat(v) : 0);
        top = Math.min(top, r.top + px(b.top));
        bottom = Math.max(bottom, r.bottom - px(b.bottom));
        left = Math.min(left, r.left + px(b.left));
        right = Math.max(right, r.right - px(b.right));
      }
      const w = right - left, h = bottom - top;
      if (w < 43.5 || h < 43.5) add('觸控區 ≥ 44 × 44', `${Math.round(w)}×${Math.round(h)} ${desc(el)}`);
    }
    // 6. 短表（< 10 列）不得 sticky 表頭；sticky 表頭要有實心底色（半透明會透出資料列）
    const alpha = (color: string): number => {
      const m = /rgba?\(([^)]+)\)/.exec(color);
      if (!m) return color === 'transparent' ? 0 : 1;
      const parts = m[1].split(/[\s,/]+/).filter(Boolean);
      return parts.length > 3 ? parseFloat(parts[3]) : 1;
    };
    for (const t of Array.from(document.querySelectorAll('table'))) {
      if (!visible(t)) continue;
      const rows = t.querySelectorAll('tbody tr').length;
      const ths = Array.from(t.querySelectorAll('thead th')) as HTMLElement[];
      const sticky = ths.filter((th) => getComputedStyle(th).position === 'sticky');
      if (!sticky.length) continue;
      if (rows < 10) add('短表不固定表頭', `${rows} 列仍有 sticky 表頭 ${desc(t)}`);
      for (const th of sticky.slice(0, 1)) {
        if (alpha(getComputedStyle(th).backgroundColor) < 0.999) add('sticky 表頭實心底色', `${getComputedStyle(th).backgroundColor} ${desc(t)}`);
      }
    }
    // 7. 基準分段控制列：不透明底色（捲過去的標題與清單文字不能透出來）
    for (const bar of Array.from(document.querySelectorAll('.bench-bar'))) {
      if (!visible(bar)) continue;
      const bg = getComputedStyle(bar).backgroundColor;
      if (alpha(bg) < 0.999) add('基準控制列不透明', `background ${bg}`);
    }
    // 9.（2026-10-06 M3）容器不重疊：相鄰的卡片、清單、分段控制、圖表互不相交，同層相鄰的不貼齊（間距 ≥ 4px；
    // 黏在導覽列下的分段列捲動時蓋在內容上是預期行為，不算）
    const BOX = '.ui-card, .ui-list, .ui-seg, .if-card, .cd-wrap, .cd-cards, .segmented, .sc2, .ib, .periods, .mom-cards, .stale-note, .ui-table';
    const boxes = Array.from(document.querySelectorAll(BOX)).filter((e) => visible(e) && !e.closest('.ui-seg-sticky, [role="dialog"], .sheet'));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.contains(b) || b.contains(a)) continue;
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        if (Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left) <= 1) continue;
        const ov = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ov > 0.5) add('容器不重疊', `重疊 ${ov.toFixed(1)}px：${desc(a)} × ${desc(b)}`);
        else if (-ov < 4 && a.parentElement === b.parentElement) add('容器不重疊', `貼齊 ${(-ov).toFixed(1)}px：${desc(a)} / ${desc(b)}`);
      }
    }
    return out;
  });
}

/**
 * 8. 捲到最底時，頁尾（免責聲明）的底緣要在底部導覽的上緣之上：每一頁內容底部留白＝導覽列＋safe-area＋16px（--dock-clear）。
 * 以 CSS 變數算出導覽列「非精簡型態」的高度（捲動中導覽列會暫時縮小，不能拿當下的框）。
 */
async function footerClearsDock(page: Page): Promise<Problem[]> {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const out: { rule: string; detail: string }[] = [];
    const footer = document.querySelector('.footer');
    const dock = document.querySelector('.dock');
    if (!footer || !dock) return [{ rule: '頁尾在導覽列上方', detail: '找不到 .footer 或 .dock' }];
    const root = document.documentElement;
    const rem = parseFloat(getComputedStyle(root).fontSize);
    const tabH = parseFloat(getComputedStyle(root).getPropertyValue('--tabbar-h')) * rem; // 3.625rem → px
    const padBottom = parseFloat(getComputedStyle(dock).paddingBottom) || 0; // = --dock-pad（safe-area）
    const dockTop = window.innerHeight - padBottom - tabH;
    const fr = footer.getBoundingClientRect();
    if (fr.bottom > dockTop + 0.5) out.push({ rule: '頁尾在導覽列上方', detail: `footer.bottom ${Math.round(fr.bottom)} > 導覽列上緣 ${Math.round(dockTop)}` });
    // 頁尾與上一段內容之間至少 32px（--s-8）
    const mt = parseFloat(getComputedStyle(footer).marginTop) + parseFloat(getComputedStyle(footer).paddingTop);
    if (mt < 31.5) out.push({ rule: '頁尾上方間距 ≥ 32px', detail: `${Math.round(mt)}px` });
    // 內容底部留白 ≥ 導覽列（含 safe-area）；呼吸空間由頁尾自己的下邊距提供（與 ux-fixes 規則 1「剛好等於導覽列高度」一致）
    const app = document.querySelector('.app');
    const pad = app ? parseFloat(getComputedStyle(app).paddingBottom) : 0;
    if (pad < tabH + padBottom - 0.5) out.push({ rule: '內容底部留白 ≥ 導覽列', detail: `${Math.round(pad)}px < ${Math.round(tabH + padBottom)}px` });
    return out;
  });
}

for (const vp of VIEWPORTS) {
  test.describe(`版面規範 ${vp.width}×${vp.height}`, () => {
    // service worker 會繞過 page.route（真實資料的評估結果改由路由提供），這個測試不註冊 SW
    test.use({ viewport: vp, serviceWorkers: 'block' });
    for (const p of PAGES) {
      test(`${p.name}`, async ({ page }) => {
        await useEvidenceFixtures(page);
        await page.goto(p.hash);
        await expect(page.locator('#main')).toBeVisible();
        await page.waitForTimeout(600);
        if (p.prepare) await p.prepare(page);
        // 往下捲一次，讓延後渲染的區塊出現
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForTimeout(400);
        const footerProblems = await footerClearsDock(page);
        await page.evaluate(() => window.scrollTo(0, 0));
        const problems = [...(await audit(page)), ...footerProblems];
        expect(problems, problems.map((x) => `${x.rule}：${x.detail}`).join('\n')).toEqual([]);
      });
    }
  });
}
