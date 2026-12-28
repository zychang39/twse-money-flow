import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addWatch, addWatchMany, clearSampleWatch, createWatchGroup, deleteGroup, deleteWatchGroup, getWatchPrefs, renameWatchGroup, restoreWatchGroup, setWatchGroupOrder, setWatchListHidden, getWatchSort, setWatchSort, getSetting, listActivity, listGroups, listRecentSearches, listTrades, listWatch, pushRecentSearch, putWatchInGroup, removeWatchFromGroup, restoreWatchItems, setWatchGroups, resetDbConnection, saveGroup, saveTrade, setSetting, deleteThesis, getThesis, listTheses, saveThesis, DB_VERSION, RECENT_MAX } from './db';
import { flowLevel, flowXp } from '../lib/ritual';
import { groupCounts, groupsOf, orderIn } from '../lib/watchGroups';
import { makeCalendar } from '../lib/tradingCalendar';
import { EXPORT_MIGRATIONS, exportAll, importAll, migrateBackup, previewImport, validateBackup, type BackupFile } from './backup';

beforeEach(async () => {
  await resetDbConnection();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('twse-money-flow');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
  });
});

describe('IndexedDB 與備份', () => {
  it('自選與設定讀寫', async () => {
    await addWatch('2330');
    await addWatch('0050', 'ETF');
    await addWatch('2330'); // 重複不新增
    expect((await listWatch()).map((w) => w.code)).toEqual(['2330', '0050']);
    await setSetting('theme', 'dark');
    expect(await getSetting('theme', 'auto')).toBe('dark');
  });

  it('代號一律轉成大寫（E-08）', async () => {
    await addWatch('00980a');
    await addWatch('00980A'); // 同一檔，不重複
    await addWatchMany([' 2330 ', '00631l'], 'ETF');
    expect((await listWatch()).map((w) => w.code)).toEqual(['00980A', '2330', '00631L']);
    await saveTrade({ id: 'x', code: '00631l', name: 'x', status: 'open', openedAt: '2026-09-01', entry: 1, shares: 1, stop: 0.5, target: 2, reasonType: '', checklist: { market: '', trend: '', revenue: '', valuation: '', reason: '' } });
    expect((await listTrades())[0].code).toBe('00631L');
  });

  it('匯出 → 清空 → 匯入往返', async () => {
    await addWatch('2317');
    await saveTrade({ id: 't1', code: '2317', name: '鴻海', status: 'open', openedAt: '2026-09-01', entry: 200, shares: 1000, stop: 190, target: 230, reasonType: '籌碼', checklist: { market: '偏多', trend: '年線上', revenue: '成長', valuation: '合理', reason: '投信連買' } });
    const backup = await exportAll();
    expect(backup.schemaVersion).toBe(DB_VERSION);
    const json = JSON.parse(JSON.stringify(backup));
    await importAll({ ...json, stores: { watchlist: [], settings: [], screens: [], trades: [], activity: [], strategies: [], tracked: [], groups: [], theses: [] } }, 'replace');
    expect(await listWatch()).toEqual([]);
    const counts = await importAll(json, 'replace');
    expect(counts.trades).toBe(1);
    expect((await listTrades())[0].code).toBe('2317');
  });

  it('研究筆記（v7）：一檔一份、代號正規化；備份往返；v6 備份匯入時補上空的 theses，v7 備份缺 theses 則拒絕', async () => {
    const base = { name: '台積電', view: '報酬率守得住', gap: '', events: [{ date: '2026-12-10', label: '11 月營收公布', source: 'calendar' as const }],
      breakers: [{ field: 'roic', op: '<' as const, value: 20 }], evidence: [], moat: { scale: ['固定成本'] }, createdAt: '', updatedAt: '' };
    const saved = await saveThesis({ ...base, code: ' 2330 ' });
    expect(saved.code).toBe('2330');
    expect(saved.createdAt).not.toBe('');
    await saveThesis({ ...saved, view: '改過' }); // 同一檔 → 覆蓋，不會多一份
    await saveThesis({ ...base, code: '00631l', name: 'x' });
    expect((await listTheses()).map((t) => t.code).sort()).toEqual(['00631L', '2330']);
    expect((await getThesis('2330'))?.view).toBe('改過');
    expect((await getThesis('2330'))?.createdAt).toBe(saved.createdAt);
    const json = JSON.parse(JSON.stringify(await exportAll()));
    expect(json.schemaVersion).toBe(7);
    expect(json.stores.theses).toHaveLength(2);
    await deleteThesis('2330');
    expect(await listTheses()).toHaveLength(1);
    await importAll(json, 'replace');
    expect((await getThesis('2330'))?.breakers).toEqual([{ field: 'roic', op: '<', value: 20 }]);
    // v6 備份（沒有 theses）照常匯入
    const v6 = { ...json, schemaVersion: 6, stores: { ...json.stores } };
    delete v6.stores.theses;
    expect(previewImport(v6).counts.theses).toBe(0);
    await importAll(v6, 'replace');
    expect(await listTheses()).toEqual([]);
    // v7 備份一定要有 theses；每一筆要有代號
    const bad = { ...json, stores: { ...json.stores } };
    delete bad.stores.theses;
    expect(() => validateBackup(bad)).toThrow(/theses/);
    expect(() => validateBackup({ ...json, stores: { ...json.stores, theses: [{ name: '沒有代號' }] } })).toThrow(/theses/);
  });

  it('自訂族群（v6）：備份往返；v5 備份匯入時補上空的 groups', async () => {
    const now = '2026-10-03T00:00:00.000Z';
    await saveGroup({ id: 'u-1', kind: 'custom', name: '我的載板', members: ['3037', '8046'], streams: { 上游: ['3037'] }, notes: { '': '自己的筆記' }, createdAt: now, updatedAt: now });
    await saveGroup({ id: 'edit:f-L000-L610', kind: 'edit', base: 'f-L000-L610', name: '', members: ['3189'], removed: ['8046'], createdAt: now, updatedAt: now });
    const json = JSON.parse(JSON.stringify(await exportAll()));
    expect(json.stores.groups).toHaveLength(2);
    await deleteGroup('u-1');
    expect((await listGroups()).map((g) => g.id)).toEqual(['edit:f-L000-L610']);
    await importAll(json, 'replace');
    expect((await listGroups()).find((g) => g.id === 'u-1')?.notes?.['']).toBe('自己的筆記');
    const v5 = { ...json, schemaVersion: 5, stores: { ...json.stores } };
    delete v5.stores.groups;
    await importAll(v5, 'replace');
    expect(await listGroups()).toEqual([]);
  });

  it('壞檔匯入（E-04）：先完整驗證，任何錯誤都不改動現有資料', async () => {
    await addWatch('2330');
    await saveTrade({ id: 't1', code: '2330', name: '台積電', status: 'open', openedAt: '2026-09-01', entry: 1000, shares: 1000, stop: 900, target: 1200, reasonType: '', checklist: { market: '', trend: '', revenue: '', valuation: '', reason: '' } });
    const bad: unknown[] = [
      null,
      [],
      { app: 'twse-money-flow', schemaVersion: 3 }, // 健檢報告的例子：沒有 stores
      { app: 'twse-money-flow', stores: { watchlist: [] } }, // 沒有版本號
      { app: 'twse-money-flow', schemaVersion: '3', stores: {} },
      { app: 'twse-money-flow', schemaVersion: 2.5, stores: {} },
      { app: 'twse-money-flow', schemaVersion: 3, stores: { watchlist: [], settings: [], screens: [], trades: [] } }, // 缺 activity
      { app: 'twse-money-flow', schemaVersion: 3, stores: { watchlist: {}, settings: [], screens: [], trades: [], activity: [] } },
      { app: 'twse-money-flow', schemaVersion: 3, stores: { watchlist: [{ group: '預設' }], settings: [], screens: [], trades: [], activity: [] } }, // 缺主鍵
      { app: 'twse-money-flow', schemaVersion: 3, stores: { watchlist: [], settings: [], screens: [], trades: [null], activity: [] } },
      { app: 'other', schemaVersion: 3, stores: {} },
    ];
    for (const b of bad) {
      await expect(importAll(b, 'replace')).rejects.toThrow();
      await expect(importAll(b, 'merge')).rejects.toThrow();
    }
    expect((await listWatch()).map((w) => w.code)).toEqual(['2330']);
    expect((await listTrades()).map((t) => t.id)).toEqual(['t1']);
  });

  it('寫入途中出錯會整筆撤銷（tx.abort），清空也一起還原', async () => {
    await addWatch('2330');
    // 主鍵存在但值無法存入 IndexedDB（函式無法結構化複製）→ put 失敗
    const file = { app: 'twse-money-flow', schemaVersion: 3, stores: { watchlist: [{ code: '2317', group: '預設', addedAt: '', order: 0 }], settings: [], screens: [{ id: 's', fn: () => 1 }], trades: [], activity: [] } };
    await expect(importAll(file, 'replace')).rejects.toThrow('現有資料未變更');
    expect((await listWatch()).map((w) => w.code)).toEqual(['2330']);
  });

  it('previewImport 回傳筆數、不寫入', async () => {
    const { counts } = previewImport({ app: 'twse-money-flow', schemaVersion: 1, stores: { watchlist: [{ code: '2330' }], settings: [], screens: [], trades: [] } });
    expect(counts).toEqual({ watchlist: 1, settings: 0, screens: 0, trades: 0, activity: 0, strategies: 0, tracked: 0, groups: 0, theses: 0 });
    expect(await listWatch()).toEqual([]);
  });

  it('舊版匯出檔依遷移升級；拒絕未知或較新版本', () => {
    EXPORT_MIGRATIONS[DB_VERSION + 1] = (d) => d; // 不影響目前版本
    const old: BackupFile = { app: 'twse-money-flow', schemaVersion: 0, exportedAt: '', stores: {} };
    expect(migrateBackup(old).schemaVersion).toBe(DB_VERSION);
    expect(() => migrateBackup({ ...old, app: 'other' })).toThrow();
    expect(() => migrateBackup({ ...old, schemaVersion: DB_VERSION + 5 })).toThrow();
    delete EXPORT_MIGRATIONS[DB_VERSION + 1];
  });

  it('v2 → v3 升級：既有自選、設定、交易原樣保留，自選補上來源 user', async () => {
    // 以 v2 結構建立舊資料庫（模擬既有使用者）
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('twse-money-flow', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        const w = db.createObjectStore('watchlist', { keyPath: 'code' });
        w.createIndex('group', 'group');
        db.createObjectStore('settings', { keyPath: 'key' });
        db.createObjectStore('screens', { keyPath: 'id' });
        const t = db.createObjectStore('trades', { keyPath: 'id' });
        t.createIndex('status', 'status');
        t.createIndex('code', 'code');
        const a = db.createObjectStore('activity', { keyPath: 'id' });
        a.createIndex('type', 'type');
        a.createIndex('day', 'day');
        w.put({ code: '2330', group: '半導體', addedAt: '2026-01-01', order: 0, note: '核心' });
        w.put({ code: '2317', group: '預設', addedAt: '2026-01-02', order: 1 });
        req.transaction!.objectStore('settings').put({ key: 'theme', value: 'dark' });
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
    const items = await listWatch();
    expect(items.map((w) => [w.code, w.group, w.origin, w.note])).toEqual([['2330', '半導體', 'user', '核心'], ['2317', '預設', 'user', undefined]]);
    expect(await getSetting('theme', 'auto')).toBe('dark');
  });

  it('範例自選：一次加入、標示來源，一鍵清除不影響自己加入的', async () => {
    await addWatch('2603');
    expect(await addWatchMany(['2330', '2317', '2603'], '範例', 'sample')).toBe(2);
    expect((await listWatch()).map((w) => `${w.code}:${w.origin}`)).toEqual(['2603:user', '2330:sample', '2317:sample']);
    expect(await clearSampleWatch()).toBe(2);
    expect((await listWatch()).map((w) => w.code)).toEqual(['2603']);
  });

  it('最近搜尋：最新在前、不重複、最多 RECENT_MAX 筆', async () => {
    for (let i = 0; i < RECENT_MAX + 2; i++) await pushRecentSearch(String(1000 + i));
    await pushRecentSearch('1003');
    const r = await listRecentSearches();
    expect(r[0]).toBe('1003');
    expect(r.length).toBe(RECENT_MAX);
    expect(new Set(r).size).toBe(r.length);
  });

  it('v2 備份檔匯入時自選補上來源 user', () => {
    const old: BackupFile = { app: 'twse-money-flow', schemaVersion: 2, exportedAt: '', stores: { watchlist: [{ code: '2330', group: '預設', addedAt: '', order: 0 }] } };
    const up = migrateBackup(old);
    expect((up.stores.watchlist as { origin: string }[])[0].origin).toBe('user');
  });

  it('v4 → v5 升級：既有 60 經驗值原樣保留（legacy_xp）、交易補上 v5 欄位，不清空任何資料', async () => {
    const CK = { market: '中性', trend: '多頭（年線、季線之上）', revenue: '成長', valuation: '合理', reason: '投信連買' };
    const acts = [
      { id: 'a1', type: 'brief_read', day: '2026-09-24', at: '2026-09-24T12:00:00.000Z' },
      { id: 'a2', type: 'checklist_done', day: '2026-09-24', at: '2026-09-24T12:10:00.000Z', meta: { outcome: 'open', code: '2330' } },
      { id: 'a3', type: 'ritual_done', day: '2026-09-24', at: '2026-09-24T12:20:00.000Z' },
      { id: 'a4', type: 'brief_read', day: '2026-09-25', at: '2026-09-25T12:00:00.000Z' },
    ];
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('twse-money-flow', 4);
      req.onupgradeneeded = () => {
        const db = req.result;
        const w = db.createObjectStore('watchlist', { keyPath: 'code' });
        w.createIndex('group', 'group');
        w.createIndex('origin', 'origin');
        db.createObjectStore('settings', { keyPath: 'key' });
        db.createObjectStore('screens', { keyPath: 'id' });
        const t = db.createObjectStore('trades', { keyPath: 'id' });
        t.createIndex('status', 'status');
        t.createIndex('code', 'code');
        const a = db.createObjectStore('activity', { keyPath: 'id' });
        a.createIndex('type', 'type');
        a.createIndex('day', 'day');
        db.createObjectStore('strategies', { keyPath: 'id' });
        db.createObjectStore('tracked', { keyPath: 'key' }).createIndex('strategyId', 'strategyId');
        acts.forEach((x) => a.put(x));
        t.put({ id: 't1', code: '2330', name: '台積電', status: 'open', openedAt: '2026-09-24', entry: 100, shares: 1000, stop: 95, target: 120, reasonType: '籌碼', checklist: CK });
        req.transaction!.objectStore('settings').put({ key: 'portfolio', value: { capital: 1_000_000, riskPct: 1, oddLot: false } });
        w.put({ code: '2330', group: '預設', addedAt: '', order: 0, origin: 'user' });
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
    const activity = await listActivity();
    const trades = await listTrades();
    expect(activity.filter((a) => a.type !== 'legacy_xp').map((a) => a.id).sort()).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(activity.find((a) => a.type === 'legacy_xp')?.meta).toMatchObject({ xp: 60, level: 1 });
    expect(trades[0]).toMatchObject({ id: 't1', checklistDone: true, plannedRisk: 5000, riskLimit: 10_000 });
    expect((await listWatch()).map((w) => w.code)).toEqual(['2330']);
    const input = { cal: makeCalendar(null), activities: activity, trades, riskLimit: 10_000, now: new Date().toISOString() };
    expect(flowXp(input)).toBe(60);
    expect(flowLevel(input).text).toBe('60 / 100');
  });

  it('saveTrade 自動補上 v5 欄位；風險上限取設定的本金 × 每筆風險 %', async () => {
    await setSetting('portfolio', { capital: 500_000, riskPct: 2, oddLot: false });
    const base = { id: 'n1', code: '2330', name: '台積電', status: 'open' as const, openedAt: '2026-10-02', entry: 100, shares: 1000, stop: 95, target: 120, reasonType: '籌碼', checklist: { market: '中性', trend: '多頭', revenue: '成長', valuation: '合理', reason: 'x' } };
    await saveTrade(base);
    const [t] = await listTrades();
    expect(t).toMatchObject({ checklistDone: true, plannedRisk: 5000, riskLimit: 10_000 });
    expect(typeof t.createdAt).toBe('string');
    await setSetting('portfolio', { capital: 100_000, riskPct: 1, oddLot: false });
    await saveTrade({ ...t, status: 'closed', closedAt: '2026-10-05', exit: 101, review: '檢討' });
    const [c] = await listTrades();
    expect(c.riskLimit).toBe(10_000); // 進場當時的快照，不回溯
    expect(typeof c.reviewedAt).toBe('string');
    expect(typeof c.closedRecordedAt).toBe('string');
  });

  it('v4 備份檔匯入：補上 legacy_xp（遷移時間＝匯出時間）', () => {
    const old: BackupFile = { app: 'twse-money-flow', schemaVersion: 4, exportedAt: '2026-10-01T00:00:00.000Z', stores: {
      watchlist: [], settings: [], screens: [], strategies: [], tracked: [],
      trades: [], activity: [{ id: 'a', type: 'brief_read', day: '2026-09-30', at: '2026-09-30T12:00:00.000Z' }],
    } };
    const up = migrateBackup(old);
    const legacy = (up.stores.activity as { type: string; at: string; meta: { xp: number } }[]).find((a) => a.type === 'legacy_xp');
    expect(legacy).toMatchObject({ at: '2026-10-01T00:00:00.000Z', meta: { xp: 10 } });
    expect(up.stores.activity).toHaveLength(2);
  });

  it('群組改名：自己排的股票順序跟著走；合併時接在後面', async () => {
    await putWatchInGroup(['2330', '2317'], '甲'); await putWatchInGroup(['2454'], '乙');
    await setWatchSort('甲', ['2317', '2330']); await setWatchSort('乙', ['2454']);
    await renameWatchGroup('甲', '丙');
    expect(await getWatchSort()).toEqual({ 乙: ['2454'], 丙: ['2317', '2330'] });
    await renameWatchGroup('丙', '乙');
    expect(await getWatchSort()).toEqual({ 乙: ['2454', '2317', '2330'] });
  });
  it('放進群組：一檔可以在多個群組；從群組移除與復原；勾選群組；改名與刪除群組', async () => {
    await addWatchMany(['2330', '2317'], '預設');
    await addWatchMany(['2603'], '範例', 'sample');
    // 一檔可以在多個群組（2026-11-19）：已在別的群組的也加進來，原本的群組不動
    expect(await putWatchInGroup(['2330', ' 2454 ', '2603', '2454'], 'Latest')).toEqual({ added: 1, joined: 2, same: 0 });
    const by = async () => new Map((await listWatch()).map((w) => [w.code, w] as const));
    expect([groupsOf((await by()).get('2330')!), groupsOf((await by()).get('2454')!), groupsOf((await by()).get('2317')!)]).toEqual([['預設', 'Latest'], ['Latest'], ['預設']]);
    expect((await by()).get('2603')).toMatchObject({ group: '範例', groups: ['範例', 'Latest'], origin: 'user' }); // 範例加到別的群組後算自己的
    expect((await by()).get('2330')?.order).toBe(0); // 原本群組裡的順序與加入時間不變
    expect(orderIn((await by()).get('2330')!, 'Latest')).toBeLessThan(orderIn((await by()).get('2454')!, 'Latest')); // 新群組裡依加入的先後
    expect(await putWatchInGroup(['2330', '2454'], 'Latest')).toEqual({ added: 0, joined: 0, same: 2 });
    expect(groupCounts(await listWatch())).toEqual(new Map([['預設', 2], ['Latest', 3], ['範例', 1]]));

    // 從一個群組移除：還在別的群組的只離開這個群組；只在這個群組的整檔移除；可以復原
    const before = await listWatch();
    const removed = await removeWatchFromGroup(['2330', '2454', '9999'], 'Latest');
    expect(removed.map((w) => w.code)).toEqual(['2330', '2454']);
    expect((await by()).get('2330')).toMatchObject({ group: '預設', groups: ['預設'] });
    expect((await by()).has('2454')).toBe(false);
    await restoreWatchItems(removed);
    expect(await listWatch()).toEqual(before);
    // 離開第一個群組：group 跟著換成剩下的第一個，那個群組裡的順序不變
    const inLatest = orderIn((await by()).get('2330')!, 'Latest');
    await removeWatchFromGroup(['2330'], '預設');
    expect((await by()).get('2330')).toMatchObject({ group: 'Latest', groups: ['Latest'] });
    expect(orderIn((await by()).get('2330')!, 'Latest')).toBe(inLatest);

    // 勾選群組：加進新的、離開舊的；清單是空的不動
    await setWatchGroups('2317', ['預設', '觀察', 'Latest']);
    expect(groupsOf((await by()).get('2317')!)).toEqual(['預設', '觀察', 'Latest']);
    await setWatchGroups('2317', ['觀察']);
    expect((await by()).get('2317')).toMatchObject({ group: '觀察', groups: ['觀察'] });
    await setWatchGroups('2317', []);
    expect(groupsOf((await by()).get('2317')!)).toEqual(['觀察']);

    // 改名與刪除群組：同時在兩個群組的股票，合併不重複、刪除只離開那個群組
    await putWatchInGroup(['2317'], 'Latest');
    expect(await renameWatchGroup('觀察', 'Latest')).toBe(1);
    expect(groupsOf((await by()).get('2317')!)).toEqual(['Latest']);
    await putWatchInGroup(['2317', '1101'], '水泥');
    const del = await deleteWatchGroup('水泥', null);
    expect(groupsOf((await by()).get('2317')!)).toEqual(['Latest']);
    expect((await by()).has('1101')).toBe(false);
    await restoreWatchGroup(del);
    expect(groupsOf((await by()).get('2317')!)).toEqual(['Latest', '水泥']);
    await deleteWatchGroup('水泥', 'Latest'); // 移到已經在的群組＝只離開
    expect(groupsOf((await by()).get('2317')!)).toEqual(['Latest']);
    expect(groupsOf((await by()).get('1101')!)).toEqual(['Latest']);
  });
  it('自選群組管理：建立空群組、改名（含合併）、刪除（移走或一起移除）、復原、隱藏系統清單', async () => {
    await addWatchMany(['2330', '2317'], '預設');
    await addWatchMany(['2454', '6930'], 'Latest');
    await addWatchMany(['2603'], '範例', 'sample');
    // 建立：名稱會整理；重複建立不會多一個
    expect(await createWatchGroup('  觀察   中 ')).toBe('觀察 中');
    await createWatchGroup('觀察 中');
    expect((await getWatchPrefs()).groups).toEqual(['觀察 中']);

    // 改名：股票跟著走；建立過的空群組改名後還在
    expect(await renameWatchGroup('Latest', '最新')).toBe(2);
    expect(await renameWatchGroup('觀察 中', '觀察中')).toBe(0);
    expect((await getWatchPrefs()).groups).toEqual(['觀察中']);
    // 改成已存在的名稱＝合併；範例移過去後算自己的
    expect(await renameWatchGroup('範例', '最新')).toBe(1);
    const by = async () => new Map((await listWatch()).map((w) => [w.code, w] as const));
    expect([...(await by()).values()].filter((w) => w.group === '最新').map((w) => w.code)).toEqual(['2454', '6930', '2603']);
    expect((await by()).get('2603')?.origin).toBe('user');

    // 刪除並把股票移到別的群組 → 復原後回到原本的群組，順序與加入時間照舊
    const before = (await by()).get('2454');
    const moved = await deleteWatchGroup('最新', '預設');
    expect(moved).toMatchObject({ name: '最新', movedTo: '預設' });
    expect(moved.items.map((w) => w.code)).toEqual(['2454', '6930', '2603']);
    expect((await listWatch()).every((w) => w.group === '預設')).toBe(true);
    await restoreWatchGroup(moved);
    expect((await by()).get('2454')).toEqual(before);

    // 刪除並連股票一起移除 → 復原後股票回來
    const gone = await deleteWatchGroup('最新', null);
    expect(gone.movedTo).toBeNull();
    expect((await listWatch()).map((w) => w.code)).toEqual(['2330', '2317']);
    await restoreWatchGroup(gone);
    expect((await listWatch()).map((w) => w.code)).toEqual(['2330', '2317', '2454', '6930', '2603']);

    // 刪除建立過的空群組 → 復原後還是空群組；復原不會蓋掉刪除之後做的其他設定
    const empty = await deleteWatchGroup('觀察中', null);
    expect((await getWatchPrefs()).groups).toEqual([]);
    await createWatchGroup('另一個');
    await setWatchListHidden('hot', true);
    await restoreWatchGroup(empty);
    expect(await getWatchPrefs()).toEqual({ groups: ['另一個', '觀察中'], hidden: ['hot'], order: [] });
    await setWatchListHidden('hot', false);
    expect((await getWatchPrefs()).hidden).toEqual([]);

    // 拖曳排序：順序存在設定；改名後位置跟著新名稱；刪除後從順序拿掉，復原回到原本排的位置
    await setWatchGroupOrder(['最新', '觀察中', '預設', '另一個']);
    await renameWatchGroup('觀察中', '觀察');
    expect((await getWatchPrefs()).order).toEqual(['最新', '觀察', '預設', '另一個']);
    const del = await deleteWatchGroup('觀察', null);
    expect((await getWatchPrefs()).order).toEqual(['最新', '預設', '另一個']);
    await setWatchGroupOrder(['另一個', '最新', '預設']); // 刪除後又排了一次
    await restoreWatchGroup(del);
    expect((await getWatchPrefs()).order).toEqual(['另一個', '觀察', '最新', '預設']);
  });
});

describe('群組設定連續操作（2026-12-29）', () => {
  it('同時換順序、開關系統清單、建群組：三項都留著，不會互相蓋掉', async () => {
    const db = await import('./db');
    await Promise.all([db.setWatchGroupOrder(['乙', '甲']), db.setWatchListHidden('hot', true), db.createWatchGroup('丙群')]);
    const p = await db.getWatchPrefs();
    expect([p.order, p.hidden.includes('hot'), p.groups.includes('丙群')]).toEqual([['乙', '甲'], true, true]);
    await Promise.all([db.setWatchListHidden('hot', false), db.setWatchListHidden('hot', true), db.setWatchListHidden('hot', false)]);
    expect((await db.getWatchPrefs()).hidden).not.toContain('hot');
  });
});
