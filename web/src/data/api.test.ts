import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDataUpdate, getDataVersion, loadMeta, onDataUpdate } from './api';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

describe('資料版本檢查（checkDataUpdate）', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('伺服器的 generated_at 和目前用的不同 → 清掉快取、通知重讀；相同 → 不動', async () => {
    let server = { generated_at: '2026-10-12T22:00:00+08:00', market_date: '2026-10-12' };
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => json(server));
    const deleted: string[] = [];
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('caches', { delete: async (k: string) => (deleted.push(k), true) });

    expect((await loadMeta()).market_date).toBe('2026-10-12');
    const v0 = getDataVersion();
    expect(await checkDataUpdate(0, 1_000)).toBe(false);
    expect(getDataVersion()).toBe(v0);

    // 部署了新資料：記憶體裡仍是舊的 meta
    server = { generated_at: '2026-10-13T22:13:42+08:00', market_date: '2026-10-13' };
    const heard = vi.fn();
    const off = onDataUpdate(heard);
    expect(await checkDataUpdate(0, 2_000)).toBe(true);
    off();
    expect(getDataVersion()).toBe(v0 + 1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(deleted).toEqual(['data-v1']);
    expect((await loadMeta()).market_date).toBe('2026-10-13');
    // 版本檢查繞過 service worker 與 HTTP 快取；一般讀取向伺服器確認
    expect(fetchMock.mock.calls.some(([, init]) => init?.cache === 'no-store')).toBe(true);
    expect(fetchMock.mock.calls.every(([, init]) => ['no-store', 'no-cache'].includes(String(init?.cache)))).toBe(true);
  });

  it('間隔內重複呼叫直接略過；離線時沿用快取', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await checkDataUpdate(0, 10_000)).toBe(false);
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect(await checkDataUpdate(60_000, 20_000)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('手機上不會停在舊資料（2026-12-29）', () => {
  const meta = (g: string) => ({ generated_at: g, market_date: g.slice(0, 10) });
  let store: Record<string, string> = {};
  beforeEach(() => { store = {}; vi.resetModules(); vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('上一次檢查被凍結、永遠沒有回應：逾時後丟掉，之後照常檢查並換成新資料', async () => {
    const api = await import('./api');
    let server = meta('2026-12-24T22:00:00+08:00');
    vi.stubGlobal('fetch', vi.fn(async () => json(server)));
    await api.checkData(0, 1_000);
    vi.stubGlobal('fetch', vi.fn((_u: string, i?: RequestInit) => (i?.cache === 'no-store' ? new Promise(() => undefined) : Promise.resolve(json(server)))));
    const frozen = api.checkData(0, 2_000);
    server = meta('2026-12-28T22:17:00+08:00');
    vi.stubGlobal('fetch', vi.fn(async () => json(server)));
    expect(await api.checkData(0, 600_000)).toBe('updated');
    expect(await frozen).toBe('failed');
    expect((await api.loadMeta()).market_date).toBe('2026-12-28');
  });

  it('一次檢查最久 8 秒；失敗不占用間隔，可以馬上再試', async () => {
    vi.useFakeTimers();
    const api = await import('./api');
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const p = api.checkData(60_000, 100_000);
    await vi.advanceTimersByTimeAsync(8_100);
    expect(await p).toBe('failed');
    vi.useRealTimers();
    vi.stubGlobal('fetch', vi.fn(async () => json(meta('2026-12-28T22:17:00+08:00'))));
    expect(await api.checkData(60_000, 109_000)).toBe('same');
    expect(store['tmf-data-gen']).toBe('2026-12-28T22:17:00+08:00');
  });

  it('暫存裡 meta.json 已經是新的、清單還是舊的：看記錄的版本，照樣換新', async () => {
    store['tmf-data-gen'] = '2026-12-24T22:00:00+08:00';
    const api = await import('./api');
    const deleted: string[] = [];
    vi.stubGlobal('caches', { has: async () => true, delete: async (k: string) => (deleted.push(k), true) });
    vi.stubGlobal('fetch', vi.fn(async () => json(meta('2026-12-28T22:17:00+08:00')))); // 暫存與伺服器的 meta 一樣新
    expect(await api.checkData(0, 1_000)).toBe('updated');
    expect(deleted).toEqual(['data-v1']);
    expect(await api.checkData(0, 2_000)).toBe('same');
  });

  it('第一次升級到這一版、手機裡已有暫存但沒有版本記錄：換新一次；全新使用者不多下載', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(meta('2026-12-28T22:17:00+08:00'))));
    let has = true;
    vi.stubGlobal('caches', { has: async () => has, delete: async () => true });
    expect(await (await import('./api')).checkData(0, 1_000)).toBe('updated');
    vi.resetModules(); store = {}; has = false;
    expect(await (await import('./api')).checkData(0, 1_000)).toBe('same');
  });
});
