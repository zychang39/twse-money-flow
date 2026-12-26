/**
 * 公司研究 › 名單：從每月候選（company/shortlist.json）挑 10 家。純函式，可測。規則見 METHODOLOGY §4.21。
 * 順風優先；同一陣風裡熟悉的類股先取，再照 QMV；不夠 10 家用中性的補；同一類股最多 3 家；不碰的類股不列。
 */
import type { DeskState, ListPick } from './state';
import type { Cand, ShortFile } from '../../data/schema.gen';

// 檔案格式由 schema/data.json 產生（data/schema.gen.ts）
export type { Cand, ShortFile } from '../../data/schema.gen';
export type Tier = 'tail' | 'neutral';
export interface Picked extends Cand { tier: Tier; know: boolean }

export function pickList(f: ShortFile, d: Pick<DeskState, 'know' | 'skip'>): Picked[] {
  const out: Picked[] = [];
  const count = new Map<string, number>();
  const known = (c: Cand) => !!c.sector && d.know.includes(c.sector);
  for (const tier of ['tail', 'neutral'] as Tier[]) {
    const pool = f[tier].filter((c) => !c.sector || !d.skip.includes(c.sector));
    for (const c of [...pool.filter(known), ...pool.filter((x) => !known(x))]) {
      if (out.length >= f.size) return out;
      const key = c.sector ?? '其他';
      const n = count.get(key) ?? 0;
      if (n >= f.per_sector) continue;
      count.set(key, n + 1);
      out.push({ ...c, tier, know: known(c) });
    }
  }
  return out;
}

export interface Proposal { add: Picked[]; drop: ListPick[] }
/** 這個月的建議：跟目前的名單比，多了誰、少了誰。自己加的（from＝mine）不會被建議移出 */
export function propose(f: ShortFile, d: DeskState): Proposal | null {
  if ((!d.list.length && d.month === null) || d.month === f.month) return null;
  const now = pickList(f, d);
  const codes = new Set(now.map((x) => x.code));
  const have = new Set(d.list.map((x) => x.code));
  const p = { add: now.filter((x) => !have.has(x.code)), drop: d.list.filter((x) => x.from === 'month' && !codes.has(x.code)) };
  return p.add.length || p.drop.length ? p : null;
}
export function acceptProposal(f: ShortFile, d: DeskState, now: string): DeskState {
  const p = propose(f, d);
  if (!p) return { ...d, month: f.month, picked: f.month, gone: [] };
  const drop = new Set(p.drop.map((x) => x.code));
  return { ...d, month: f.month, picked: f.month, gone: [], list: [...d.list.filter((x) => !drop.has(x.code)), ...p.add.map((x): ListPick => ({ code: x.code, from: 'month', month: f.month, at: now }))] };
}
/**
 * 第一次看到名單就把這一份存下來：之後換月只提建議，按一下才換（不會整份自己換掉）。
 * 已經存過（包括自己把整份移光）→ 原樣。
 */
export function freezeList(f: ShortFile | null, d: DeskState, now: string): DeskState {
  if (!f || d.list.length || d.month !== null) return d;
  const list = pickList(f, d).map((x): ListPick => ({ code: x.code, from: 'month', month: f.month, at: now }));
  return list.length ? { ...d, month: f.month, picked: f.month, list } : d;
}
/** 改了熟悉／不碰的類股：這個月的名單跟著重挑；自己加的留著、自己移除的不放回來。名單還是之前月份的（建議還沒處理、或按了「這個月不動」）→ 不動 */
export function repick(f: ShortFile | null, d: DeskState, now: string): DeskState {
  if (!f || d.picked !== f.month) return d;
  const mine = d.list.filter((x) => x.from === 'mine');
  const skip = new Set([...mine.map((x) => x.code), ...(d.gone ?? [])]);
  const at = new Map(d.list.map((x) => [x.code, x] as const));
  return { ...d, list: [...pickList(f, d).filter((x) => !skip.has(x.code)).map((x): ListPick => at.get(x.code) ?? { code: x.code, from: 'month', month: f.month, at: now }), ...mine] };
}
/** 要顯示的名單：存過就用存的，還沒存過用這個月挑出來的 */
export const listCodes = (f: ShortFile | null | undefined, d: DeskState): string[] => (d.list.length || d.month !== null ? d.list.map((x) => x.code) : f ? pickList(f, d).map((x) => x.code) : []);
export const addToList = (d: DeskState, code: string, now: string): DeskState => (d.list.some((x) => x.code === code) ? d : { ...d, gone: (d.gone ?? []).filter((x) => x !== code), list: [...d.list, { code, from: 'mine', at: now }] });
export const removeFromList = (d: DeskState, code: string): DeskState => ({ ...d, gone: [...new Set([...(d.gone ?? []), code])], list: d.list.filter((x) => x.code !== code) });
