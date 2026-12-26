/**
 * 走勢圖的手勢判斷（2026-12-27，M7 重構）：手指／滑鼠事件 → 目前模式與要做的事。純函式，可測；畫面與計時器在 components/useChartGesture。
 *
 * - 觸控，hold＝true（可以左右滑動換股的頁面）：按住 holdMs 不動 → 查價；先移動超過 slop → 放手，交給換股或捲動。
 * - 觸控，hold＝false：一放下就查價；按住 pressRangeMs 不動 → 選區間（單指）。
 * - 觸控，第二指放下：不管第一指在做什麼，都改成選區間（兩指之間的漲跌）。
 * - 滑鼠：移動＝查價；按住拖曳＝選區間。
 */
export type Mode = 'idle' | 'wait' | 'scrub' | 'range' | 'pass';
export interface GConfig { hold: boolean; range: boolean; holdMs: number; pressRangeMs: number; slop: number }
export const G_DEFAULT: Omit<GConfig, 'hold' | 'range'> = { holdMs: 200, pressRangeMs: 450, slop: 8 };

export interface GState {
  mode: Mode;
  /** 按在圖上的手指：id → 在第幾個資料點 */
  touches: { id: number; i: number }[];
  start: { id: number; x: number; y: number; i: number } | null;
  /** 單指選區間的起點（null＝兩指） */
  anchor: number | null;
  mouse: { i: number; moved: boolean } | null;
}
export const G_IDLE: GState = { mode: 'idle', touches: [], start: null, anchor: null, mouse: null };

export interface GEvent {
  type: 'down' | 'move' | 'up' | 'cancel' | 'leave' | 'timer';
  id: number;
  mouse: boolean;
  /** 這一輪的第一指 */
  primary: boolean;
  /** 滑鼠主鍵按著 */
  pressed: boolean;
  x: number; y: number;
  /** 對應的資料點；沒有資料 → null */
  i: number | null;
}
export interface GOut {
  state: GState;
  /** 查價的位置；null＝結束查價；沒有這個鍵＝不變 */
  scrub?: number | null;
  range?: [number, number];
  /** 區間選好了（放開） */
  release?: boolean;
  /** 之後的移動都要收到（setPointerCapture） */
  capture?: number[];
  /** 開始計時（毫秒）；null＝取消 */
  timer?: number | null;
  /** 這個事件歸圖表：外層的換股不處理 */
  own?: boolean;
  buzz?: boolean;
}

const far = (s: GState, e: GEvent, slop: number) => !!s.start && Math.hypot(e.x - s.start.x, e.y - s.start.y) > slop;

function onMouse(s: GState, e: GEvent, c: GConfig): GOut {
  if (e.type === 'down') return { state: { ...s, mouse: c.range && e.pressed && e.i !== null ? { i: e.i, moved: false } : null }, scrub: e.i };
  if (e.type === 'move') {
    const m = s.mouse;
    if (m && e.pressed && e.i !== null && (m.moved || e.i !== m.i)) return { state: { ...s, mode: 'range', mouse: { ...m, moved: true } }, range: [m.i, e.i], scrub: null };
    return { state: s, scrub: e.i };
  }
  const moved = !!s.mouse?.moved;
  const state: GState = { ...s, mode: 'idle', mouse: null };
  if (e.type === 'up') return moved ? { state, release: true } : { state };
  return { state, scrub: null, ...(moved ? { release: true } : {}) };
}

export function gesture(s0: GState, e: GEvent, c: GConfig): GOut {
  if (e.mouse) return onMouse(s0, e, c);
  const s = s0;
  if (e.type === 'timer') {
    if (!s.start || s.start.id !== e.id) return { state: s };
    if (s.mode === 'wait') return { state: { ...s, mode: 'scrub' }, scrub: s.start.i, capture: [e.id], buzz: true };
    if (s.mode === 'scrub' && !c.hold && c.range) return { state: { ...s, mode: 'range', anchor: s.start.i }, range: [s.start.i, s.start.i], scrub: null, buzz: true };
    return { state: s };
  }
  if (e.i === null) return { state: s };
  if (e.type === 'down') {
    // 新的一輪：上一輪的手指可能是在別的地方放開的（換股接手之後），一律重來
    const touches = [...(e.primary ? [] : s.touches.filter((t) => t.id !== e.id)), { id: e.id, i: e.i }];
    if (c.range && touches.length >= 2) {
      return { state: { ...s, mode: 'range', touches, anchor: null, start: null }, range: [touches[0].i, touches[1].i], scrub: null, capture: touches.map((t) => t.id), timer: null, own: true };
    }
    const start = { id: e.id, x: e.x, y: e.y, i: e.i };
    if (c.hold) return { state: { ...G_IDLE, mode: 'wait', touches, start }, timer: c.holdMs };
    return { state: { ...G_IDLE, mode: 'scrub', touches, start }, scrub: e.i, capture: [e.id], timer: c.range ? c.pressRangeMs : null };
  }
  if (e.type === 'move') {
    if (!s.touches.some((t) => t.id === e.id)) return { state: s };
    const next: GState = { ...s, touches: s.touches.map((t) => (t.id === e.id ? { ...t, i: e.i as number } : t)) };
    if (s.mode === 'range') {
      if (s.anchor !== null) return { state: next, range: [s.anchor, e.i], own: true };
      return next.touches.length >= 2 ? { state: next, range: [next.touches[0].i, next.touches[1].i], own: true } : { state: next, own: true };
    }
    if (s.mode === 'wait') return far(s, e, c.slop) ? { state: { ...next, mode: 'pass' }, timer: null } : { state: next };
    if (s.mode === 'scrub') return { state: next, scrub: e.i, ...(c.hold ? { own: true } : {}), ...(!c.hold && far(s, e, c.slop) ? { timer: null } : {}) };
    return { state: next };
  }
  // up、cancel、leave
  const touches = s.touches.filter((t) => t.id !== e.id);
  if (s.mode === 'range') {
    const over = s.anchor !== null || touches.length < 2;
    return { state: over ? { ...G_IDLE, mode: touches.length ? 'pass' : 'idle', touches } : { ...s, touches }, ...(over ? { release: true } : {}), timer: null, own: true };
  }
  return { state: { ...G_IDLE, touches }, scrub: null, timer: null, ...(s.mode === 'scrub' && c.hold ? { own: true } : {}) };
}

/** 這時候要攔住頁面的上下捲動嗎 */
export const blocksScroll = (s: GState, c: GConfig, fingers: number): boolean => fingers >= 2 || s.mode === 'range' || (c.hold && s.mode === 'scrub');
