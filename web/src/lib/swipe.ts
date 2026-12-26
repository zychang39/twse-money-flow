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
/** 放開後換到哪一邊：1＝下一家、-1＝上一家、0＝彈回 */
export function stepOf(dx: number, v: number, width: number, has: { prev: boolean; next: boolean }, snap = width * SNAP): 0 | 1 | -1 {
  const flick = Math.abs(dx) > FLICK_MIN && Math.abs(v) > FLICK_V && Math.sign(v) === Math.sign(dx);
  const back = Math.abs(v) > FLICK_V && Math.sign(v) !== Math.sign(dx); // 拖出去又往回甩：不換
  if (back || (!flick && Math.abs(dx) < snap)) return 0;
  if (dx < 0) return has.next ? 1 : 0;
  return has.prev ? -1 : 0;
}
/** 沒有下一家的那一邊：越拉越緊 */
export const damp = (dx: number, has: { prev: boolean; next: boolean }): number => ((dx > 0 && !has.prev) || (dx < 0 && !has.next) ? dx * 0.3 : dx);
/** 滑到定位要多久：剩越少越快，最長 220 毫秒 */
export const settleMs = (left: number, width: number): number => Math.round(130 + 90 * Math.min(1, Math.abs(left) / Math.max(1, width)));
