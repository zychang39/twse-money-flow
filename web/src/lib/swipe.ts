/**
 * 左右滑動換一家的判斷（2026-12-27，M7；個股頁與公司研究共用）。純函式，可測；畫面在 components/StockDeck。
 * 只有手指一開始就明顯往左右移動才算；上下捲動一律交給瀏覽器（touch-action: pan-y）。
 */
export const LOCK = 10; // 移動超過這個距離才判斷方向
const RATIO = 1.5; // 水平要比垂直多這麼多倍
const SNAP = 0.28; // 拖過寬度的這個比例就換
const FLICK_V = 0.4; // 或放開前 0.1 秒的速度（px/ms）
const FLICK_MIN = 24; // 快滑至少要移動這麼遠
export const EDGE = 20; // 螢幕左右留給 iPhone 的返回手勢

export const lockOf = (dx: number, dy: number): 'h' | 'v' | null => {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax > LOCK && ax > ay * RATIO) return 'h';
  return ay > LOCK && ay >= ax ? 'v' : null;
};

/** 放開時的速度：只看最後 100 毫秒，停住再放開就是 0 */
export function velocity(samples: [t: number, x: number][], now: number): number {
  const recent = samples.filter(([t]) => now - t <= 100);
  if (recent.length < 2) return 0;
  const [t0, x0] = recent[0]; const [t1, x1] = recent[recent.length - 1];
  return t1 > t0 ? (x1 - x0) / (t1 - t0) : 0;
}

/** 頂列「自選 2/15」那一小段很窄：拖 40px 就換 */
export const SNAP_BAR = 40;
/**
 * 放開後換到哪一邊：1＝下一家、-1＝上一家、0＝彈回。
 * dx＝手指這一次移動的距離；total＝整頁目前偏多少（還在定位途中接手時，跟手指的距離不同）。快滑看手指，慢慢拖看整頁停在哪裡。
 */
export function stepOf(dx: number, v: number, width: number, has: { prev: boolean; next: boolean }, snap = width * SNAP, total = dx): 0 | 1 | -1 {
  const go = (x: number): 0 | 1 | -1 => (x < 0 ? (has.next ? 1 : 0) : has.prev ? -1 : 0);
  if (Math.abs(v) > FLICK_V && Math.sign(v) !== Math.sign(dx)) return 0; // 拖出去又往回甩：不換
  if (Math.abs(dx) > FLICK_MIN && Math.abs(v) > FLICK_V) return go(dx);
  return Math.abs(total) < snap ? 0 : go(total);
}
/** 沒有下一家的那一邊：越拉越緊 */
export const damp = (dx: number, has: { prev: boolean; next: boolean }): number => ((dx > 0 && !has.prev) || (dx < 0 && !has.next) ? dx * 0.3 : dx);
/** 滑到定位要多久（毫秒）：剩很短時快一點 */
export const settleMs = (left: number, width: number): number => Math.round(260 + 100 * Math.min(1, Math.abs(left) / Math.max(1, width)));
/**
 * 放開後的彈簧：從放開那一刻的速度接下去、慢慢停好、不會衝過頭（臨界阻尼）。
 * 回傳 CSS linear() 緩動曲線（瀏覽器自己跑，主程式在忙也不會卡）。left＝還剩多遠（px，正數）；v＝往目標方向的速度（px/ms，反方向為負）。
 */
export function springCss(left: number, v: number, ms: number): string {
  const w = 7.5 / ms;
  const v0 = Math.max(-w, Math.min(w, left > 0 ? v / left : 0)); // 每毫秒走完剩餘距離的比例；太快會衝過頭
  const at = (t: number) => 1 - (1 + (w - v0) * t) * Math.exp(-w * t);
  const end = at(ms);
  const n = 24;
  return `linear(${Array.from({ length: n + 1 }, (_, i) => (i === n ? 1 : i === 0 ? 0 : at((ms * i) / n) / end).toFixed(4)).join(', ')})`;
}
