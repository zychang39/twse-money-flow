/**
 * 研究流程第一階段 › ① 風向：順風規則（沒有誤差帶）、穩健性檢查、權值股帶動、重疊判定。純函式，可測。
 * 方法來源：Freddy《法人級選股實戰》第 2、3 則（只取方法，說明自己寫）。定義見 docs/METHODOLOGY.md §4.12.2。
 * 每日數字由 pipeline（pipeline/derive/tailwind.py）算好；這裡是同一套規則的前端版（畫面判定與「自己算一次」）。
 */
import type { WindState } from '../../data/types';
import { type N, ok } from './score';

/**
 * 兩個數字 → 三種狀態：順風＝r > 0 且 r > m；中性＝r > 0 且 r ≤ m；逆風＝r ≤ 0（大盤為負時規則不變）。
 * 差距小（pipeline 依設定 robust.close_pp 判斷）的時候才做穩健性檢查（robustState），結論會翻的降為中性；差距大的照初判。
 */
export function windRule(r: N, m: N): WindState | null {
  if (!ok(r) || !ok(m)) return null;
  if (r <= 0) return 'head';
  return r > m ? 'tail' : 'neutral';
}

/** 相對強勢但絕對為負：r ≤ 0 但 r > m。只是註記，不升級成順風 */
export const relStrong = (r: N, m: N): boolean => ok(r) && ok(m) && r <= 0 && r > m;

/** 穩健性檢查的一次重算：a＝期間終點改成前一個月底、b＝換另一個溫度計、c＝形成期改成 6 個月 */
export interface WindCheck { key: 'a' | 'b' | 'c'; r: number | null; m: number | null; state: WindState | null }
export const CHECK_LABEL: Record<WindCheck['key'], string> = { a: '終點改成前一個月底', b: '換另一個溫度計', c: '形成期改成 6 個月' };

/**
 * 初判順風：三次重算裡有任何一次不再是順風 → 中性（差距在誤差內）。初判逆風：只看 a、c，有一次不再是逆風 → 中性。
 * 沒有數字的重算（例：沒有第二個溫度計）不列入。
 */
export function robustState(raw: WindState | null, checks: WindCheck[]): { state: WindState | null; downgraded: boolean } {
  if (raw === 'tail') {
    const bad = checks.some((c) => c.state !== null && c.state !== 'tail');
    return { state: bad ? 'neutral' : 'tail', downgraded: bad };
  }
  if (raw === 'head') {
    const bad = checks.some((c) => c.key !== 'b' && c.state !== null && c.state !== 'head');
    return { state: bad ? 'neutral' : 'head', downgraded: bad };
  }
  return { state: raw, downgraded: false };
}

/** 類股的兩個數字（類股報酬指數、排除最大權值股的等權籃子）狀態不同 → 權值股帶動（不計入順風數） */
export const ledByTop = (indexState: WindState | null, exTopState: WindState | null): boolean => !!indexState && !!exTopState && indexState !== exTopState;

/** 配置貢獻的一項：（ETF 權重 − 大盤權重）×（類股報酬 − 大盤報酬）；輸入、輸出都是百分點 */
export const allocationTerm = (overweightPp: number, sectorLeadPp: number): number => (overweightPp / 100) * sectorLeadPp;

export interface Overlap { sectors: string[]; share: number | null; weak: boolean }

/**
 * 風格與類股是不是同一陣風：超配前三名裡有順風類股 → 與那些類股有重疊（不能相加）；
 * 配置貢獻 ≥ 風格領先幅度的 80%（可調）→ 風格這一軸偏弱，領先幾乎都來自類股配置。
 */
export function overlapOf(top3: { s: string; state: WindState | null }[], alloc: N, lead: N, weakShare = 0.8): Overlap {
  const sectors = top3.filter((o) => o.state === 'tail').map((o) => o.s);
  const share = ok(alloc) && ok(lead) && lead > 0 ? alloc / lead : null;
  return { sectors, share, weak: share !== null && share >= weakShare };
}

/** 皮爾森相關；重疊不到 6 筆 → null */
export function corr(a: N[], b: N[]): number | null {
  const xs: number[] = []; const ys: number[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) { const x = a[i]; const y = b[i]; if (ok(x) && ok(y)) { xs.push(x); ys.push(y); } }
  if (xs.length < 6) return null;
  const mx = xs.reduce((p, v) => p + v, 0) / xs.length; const my = ys.reduce((p, v) => p + v, 0) / ys.length;
  let sxy = 0; let sxx = 0; let syy = 0;
  xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; syy += (ys[i] - my) ** 2; });
  return sxx > 1e-12 && syy > 1e-12 ? sxy / Math.sqrt(sxx * syy) : null;
}

/** 順風類股之間：兩兩 12 個月月報酬的相關 ≥ 門檻的連成一組（連通分量）；只回傳兩個以上的組 */
export function corrGroups(series: { key: string; m: N[] }[], cut = 0.7): string[][] {
  const parent = series.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < series.length; i++) {
    for (let j = i + 1; j < series.length; j++) {
      const c = corr(series[i].m.slice(-12), series[j].m.slice(-12));
      if (c !== null && c >= cut) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, string[]>();
  series.forEach((s, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), s.key]); });
  return [...groups.values()].filter((g) => g.length >= 2);
}
