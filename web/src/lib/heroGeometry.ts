/** 折線走勢圖的座標、標籤位置與文字（2026-12-27，M7 重構：從 components/HeroChart 移出）。純函式，可測。 */
import { type LabelBox, type Placed, type Rect, anchored, placeLabels, textWidth } from './chartLabels';
import { extent, points, yOf, type Frame } from './chartMath';
import type { Period, Window } from './periods';
import { type RangeResult, shortDate } from './rangeReturn';

/** 走勢圖下緣留給起訖日期標籤的高度（px；M1-9） */
export const DATE_GUTTER = 16;

export function dateLabel(iso: string): string {
  // 盤中視窗（1D）的點是「日期T時:分」→ 顯示「10/2 09:01」
  if (iso.length > 10) return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))} ${iso.slice(11, 16)}`;
  const d = new Date(`${iso}T12:00:00Z`);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}（${'日一二三四五六'[d.getUTCDay()]}）`;
}
/** 起始價標籤放在虛線哪一側：線一開始往上走（前 1/8 的平均高於起始價）就放在虛線下方，避免壓到線。 */
export function baseLabelBelow(win: Window): boolean {
  const base = win.base ?? win.values[0];
  const k = Math.max(2, Math.ceil(win.values.length / 8));
  const head = win.values.slice(0, k);
  return head.reduce((a, b) => a + b, 0) / head.length >= base;
}
/** 盤中資料跨多個交易日（1W） */
export function multiDay(dates: string[]): boolean {
  return dates.length > 1 && dates[0].length > 10 && dates[0].slice(0, 10) !== dates[dates.length - 1].slice(0, 10);
}
/** 圖下方兩端的標籤：日資料 M/D；盤中資料 HH:MM */
export function axisLabel(iso: string): string {
  return iso.length > 10 ? iso.slice(11, 16) : shortDate(iso);
}

/** 區間兩端的日期標籤：日資料 2026/5/8；盤中多日 10/8 09:05；盤中單日 09:05 */
export function rangeEndLabel(iso: string, dates: string[]): string {
  if (iso.length <= 10) return shortDate(iso);
  return multiDay(dates) ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))} ${iso.slice(11, 16)}` : iso.slice(11, 16);
}

/**
 * 區間兩端日期標籤的位置（文字中心 x）：各自在標線正下方；靠邊時往內收，兩個標籤太近時從中點左右推開。
 * 兩端是同一點時只回傳一個。
 */
export function rangeLabelXs(x0: number, x1: number, w0: number, w1: number, left: number, right: number, gap = 6): number[] {
  const clamp = (c: number, hw: number) => Math.max(left + hw, Math.min(right - hw, c));
  if (Math.abs(x1 - x0) < 0.5) return [clamp(x0, w0 / 2)];
  let a = clamp(x0, w0 / 2);
  let b = clamp(x1, w1 / 2);
  if (a + w0 / 2 + gap > b - w1 / 2) {
    const mid = (x0 + x1) / 2;
    a = mid - gap / 2 - w0 / 2;
    b = mid + gap / 2 + w1 / 2;
    if (a - w0 / 2 < left) { b += left - (a - w0 / 2); a = left + w0 / 2; }
    if (b + w1 / 2 > right) { a -= b + w1 / 2 - right; b = right - w1 / 2; }
  }
  return [a, b];
}

/** 區間結果的說明文字：日資料「區間 88 個交易日」；盤中「區間」 */
export function rangeCaption(rr: RangeResult, intraday: boolean): string {
  return intraday ? '區間' : `區間 ${rr.days} 個交易日`;
}

export interface HeroGeo { range: [number, number]; pts: [number, number][]; baseY: number; hi: number; lo: number }
/** 座標：每個點的位置、起始價的高度、視窗內最高與最低點（第一個出現的） */
export function heroGeo(win: Window | null, frame: Frame): HeroGeo | null {
  if (!win || !win.values.length) return null;
  const range = extent(win.values, win.base ?? win.values[0]);
  let hi = 0, lo = 0;
  for (let i = 1; i < win.values.length; i++) {
    if (win.values[i] > win.values[hi]) hi = i;
    if (win.values[i] < win.values[lo]) lo = i;
  }
  return { range, pts: points(win.values, frame, range), baseY: yOf(win.base ?? win.values[0], frame, range), hi, lo };
}

/** 圖內標籤靠近左右邊緣時改變對齊方向，不超出圖外 */
export const labelAnchor = (x: number, w: number): 'start' | 'middle' | 'end' => (x < 56 ? 'start' : x > w - 56 ? 'end' : 'middle');

/**
 * 註記標籤的碰撞處理（M3，2026-10-06）：最高、最低優先；起始價／昨收被擋到時往上下推開，推不開才隱藏；
 * 所有標籤都不壓到線的兩個端點與 X 軸日期（lib/chartLabels）。
 */
export function heroLabels(win: Window | null, geo: HeroGeo | null, a: { frame: Frame; period: Period; format: (v: number) => string; showHiLo: boolean; showBase: boolean }): Record<string, Placed | undefined> | null {
  if (!geo || !win) return null;
  const { w, h: height, padX } = a.frame;
  const svgH = height + DATE_GUTTER;
  const baseV = win.base ?? win.values[0];
  // 起始價標籤在左端：最高／最低點就是起點附近、數值又和起始價一樣時，只留起始價標籤（不重疊）
  const nearBase = (i: number) => geo.pts[i][0] < 140 && Math.abs(win.values[i] - baseV) <= Math.abs(baseV) * 0.003;
  const items: LabelBox[] = [];
  if (a.showHiLo) {
    for (const [id, i, word] of [['hi', geo.hi, '最高'], ['lo', geo.lo, '最低']] as const) {
      if (nearBase(i)) continue;
      const [x, y] = geo.pts[i];
      const tw = textWidth(`${word} ${a.format(win.values[i])}`, 13);
      items.push({ id, x: anchored(x, tw, labelAnchor(x, w)), y: (id === 'hi' ? Math.max(10, y - 6) : Math.min(height - 2, y + 13)) - 11, w: tw, h: 15, priority: 2 });
    }
  }
  if (a.showBase) {
    const t = `${a.period === '1D' ? '昨收' : '起始價'} ${a.format(baseV)}`;
    const below = Math.min(height - 18, geo.baseY + 4);
    const above = Math.max(0, geo.baseY - 22);
    const first = baseLabelBelow(win) ? below : above;
    items.push({ id: 'base', x: 16, y: first, alts: [first === below ? above : below], w: textWidth(t, 13) + 4, h: 18, priority: 1 });
  }
  const p0 = geo.pts[0];
  const pN = geo.pts[geo.pts.length - 1];
  const obstacles: Rect[] = [
    { x: p0[0] - 6, y: p0[1] - 6, w: 12, h: 12 },
    { x: pN[0] - 10, y: pN[1] - 10, w: 20, h: 20 },
    ...(win.dates.length >= 2 ? [{ x: padX, y: svgH - 15, w: 64, h: 15 }, { x: w - padX - 64, y: svgH - 15, w: 64, h: 15 }] : []),
  ];
  return Object.fromEntries(placeLabels(items, obstacles, { top: 0, bottom: height }).map((pl) => [pl.id, pl]));
}
