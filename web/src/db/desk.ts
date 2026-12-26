/** 公司研究的使用者資料（lib/desk/state）：存在設定 `desk`。第一次讀到時把能力圈、優勢池與圈出的公司複製進來（只做一次）。 */
import { useDb } from '../hooks';
import { DESK_KEY, type DeskState, importResearch, normDesk } from '../lib/desk/state';
import { getSetting, setSetting } from './db';
import { getResearch } from './research';

export async function getDesk(): Promise<DeskState> {
  const d = normDesk(await getSetting<unknown>(DESK_KEY, null));
  return d.importedAt ? d : importResearch(d, await getResearch(), new Date().toISOString());
}

let queue: Promise<unknown> = Promise.resolve();
/** 修改：讀出最新的 → 套用 → 寫回，排隊執行（連續兩次修改不會互相蓋掉）。fn 回傳字串＝不寫入，字串是給使用者看的原因 */
export function updateDesk(fn: (d: DeskState) => DeskState | string): Promise<string | null> {
  const run = async (): Promise<string | null> => {
    const next = fn(await getDesk());
    if (typeof next === 'string') return next;
    await setSetting(DESK_KEY, next);
    return null;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}
/** 讀取；資料變更時自動重讀。載入中為 null */
export const useDesk = (): DeskState | null => useDb(getDesk);
