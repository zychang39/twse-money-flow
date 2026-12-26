/**
 * 公司研究 › 名單：從每月候選（company/shortlist.json）挑 10 家。純函式，可測。規則見 METHODOLOGY §4.21。
 * 順風優先；同一陣風裡熟悉的類股先取，再照 QMV；不夠 10 家用中性的補；同一類股最多 3 家；不碰的類股不列。
 */
import type { DeskState, ListPick } from './state';

export interface Cand {
  code: string; sector: string | null; styles: string[]; tails: string[]; q: number | null; m: number | null; v: number | null; total: number | null; vLegs: number;
  roic3: number | null; rel12: number | null; fcfYield: number | null; cash: number | null; fails?: string[];
}
export interface ShortFile {
  month: string; date: string; size: number; per_sector: number; eligible: number; states: Record<string, string>;
  tail: Cand[]; neutral: Cand[]; aside: Cand[]; fin: { code: string; sector: string | null; roe3: number | null; pb: number | null }[];
}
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
  if (!d.list.length || d.month === f.month) return null;
  const now = pickList(f, d);
  const codes = new Set(now.map((x) => x.code));
  const have = new Set(d.list.map((x) => x.code));
  const p = { add: now.filter((x) => !have.has(x.code)), drop: d.list.filter((x) => x.from === 'month' && !codes.has(x.code)) };
  return p.add.length || p.drop.length ? p : null;
}
export function acceptProposal(f: ShortFile, d: DeskState, now: string): DeskState {
  const p = propose(f, d);
  if (!p) return { ...d, month: f.month };
  const drop = new Set(p.drop.map((x) => x.code));
  return { ...d, month: f.month, list: [...d.list.filter((x) => !drop.has(x.code)), ...p.add.map((x): ListPick => ({ code: x.code, from: 'month', month: f.month, at: now }))] };
}
/** 還沒有自己的名單：第一次動到名單（加、移除、選公司）時，把現在看到的這份存下來 */
export function freezeList(f: ShortFile | null, d: DeskState, now: string): DeskState {
  if (d.list.length || !f) return d;
  return { ...d, month: f.month, list: pickList(f, d).map((x): ListPick => ({ code: x.code, from: 'month', month: f.month, at: now })) };
}
export const addToList = (d: DeskState, code: string, now: string): DeskState => (d.list.some((x) => x.code === code) ? d : { ...d, list: [...d.list, { code, from: 'mine', at: now }] });
export const removeFromList = (d: DeskState, code: string): DeskState => ({ ...d, list: d.list.filter((x) => x.code !== code) });
