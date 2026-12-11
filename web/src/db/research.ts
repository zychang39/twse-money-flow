/**
 * 研究流程第一階段的使用者資料（lib/research/state.ts 的 ResearchState）：存在設定 `research`，跟著既有的備份匯出／匯入。
 * 寫入一律「讀出最新的 → 套用修改 → 寫回」，並排隊執行（同一頁連續兩次修改不會互相蓋掉）。
 */
import { useDb } from '../hooks';
import { RESEARCH_KEY, type ResearchState, normResearch } from '../lib/research/state';
import { getSetting, setSetting } from './db';

export async function getResearch(): Promise<ResearchState> {
  const raw = await getSetting<unknown>(RESEARCH_KEY, null);
  // 2026-11 的能力圈（只有類股名稱）：新版還沒有資料時帶過來
  const legacy = raw ? null : await getSetting<{ know?: unknown; skip?: unknown } | null>('circle', null);
  return normResearch(raw, legacy);
}

let queue: Promise<unknown> = Promise.resolve();

/** 修改研究流程的資料。fn 回傳新的狀態；回傳字串＝不寫入，字串是給使用者看的原因。 */
export function updateResearch(fn: (s: ResearchState) => ResearchState | string): Promise<string | null> {
  const run = async (): Promise<string | null> => {
    const next = fn(await getResearch());
    if (typeof next === 'string') return next;
    await setSetting(RESEARCH_KEY, next);
    return null;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

/** 讀取研究流程的資料；資料變更時自動重讀。載入中為 null。 */
export const useResearch = (): ResearchState | null => useDb(getResearch);
