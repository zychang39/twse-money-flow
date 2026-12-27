/** 走勢圖手勢的畫面端：把 pointer 事件交給 lib/chartGesture 判斷，管理計時器、指標擷取、查價點與區間（手指放開立刻消失；滑鼠拖曳的保留 2 秒再淡出，放開後才方便讀）。 */
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { prefersReducedMotion } from '../hooks';
import { type GConfig, type GEvent, type GOut, type GState, G_DEFAULT, G_IDLE, blocksScroll, gesture } from '../lib/chartGesture';
import { RANGE_HOLD_MS } from '../lib/rangeReturn';

export interface Sel { a: number; b: number; live: boolean; fading: boolean }

export function useChartGesture(a: {
  wrapRef: RefObject<HTMLDivElement>;
  /** 螢幕 x → 第幾個資料點；沒有資料 → null */
  idxAt: (clientX: number) => number | null;
  hold: boolean;
  range?: boolean;
  onRange?: () => void;
}) {
  const [scrub, setScrub] = useState<number | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const st = useRef<GState>(G_IDLE);
  const timer = useRef(0);
  const fades = useRef<number[]>([]);
  const cfg: GConfig = { ...G_DEFAULT, hold: a.hold, range: a.range ?? true };
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const idxRef = useRef(a.idxAt);
  idxRef.current = a.idxAt;

  const clearFades = () => { fades.current.forEach(clearTimeout); fades.current = []; };
  const release = (now: boolean) => {
    if (now) { clearFades(); setSel(null); return; }
    setSel((s) => (s ? { ...s, live: false } : s));
    clearFades();
    fades.current.push(window.setTimeout(() => {
      if (prefersReducedMotion()) { setSel(null); return; }
      setSel((s) => (s && !s.live ? { ...s, fading: true } : s));
      fades.current.push(window.setTimeout(() => setSel((s) => (s && !s.live ? null : s)), 320));
    }, RANGE_HOLD_MS));
  };
  const apply = (o: GOut, target: HTMLElement | null, e: GEvent) => {
    st.current = o.state;
    if (o.timer !== undefined) clearTimeout(timer.current);
    if (typeof o.timer === 'number') timer.current = window.setTimeout(() => apply(gesture(st.current, { ...e, type: 'timer' }, cfgRef.current), target, e), o.timer);
    for (const id of o.capture ?? []) { try { target?.setPointerCapture(id); } catch { /* 手指已離開 */ } }
    if (o.buzz && navigator.vibrate) navigator.vibrate(8);
    if (o.scrub !== undefined) setScrub(o.scrub);
    if (o.range) { clearFades(); setSel({ a: o.range[0], b: o.range[1], live: true, fading: false }); a.onRange?.(); }
    if (o.release) release(!e.mouse);
  };
  const handle = (type: GEvent['type']) => (e: PointerEvent) => {
    const mouse = e.pointerType === 'mouse';
    if (type === 'leave' && !mouse) return;
    // 外層正在左右換股：滑鼠經過不查價
    if (mouse && type === 'move' && a.wrapRef.current?.closest('.dragging')) { setScrub(null); return; }
    const ev: GEvent = { type, id: e.pointerId, mouse, primary: e.isPrimary, pressed: !!(e.buttons & 1), x: e.clientX, y: e.clientY, i: idxRef.current(e.clientX) };
    const o = gesture(st.current, ev, cfgRef.current);
    if (o.own) e.stopPropagation();
    apply(o, e.currentTarget as HTMLElement, ev);
  };
  useEffect(() => {
    // 查價或選區間時阻止頁面上下捲動（touch-action: pan-y 允許捲動，需要在 touchmove 取消）
    const el = a.wrapRef.current;
    if (!el) return;
    const block = (e: TouchEvent) => { if (blocksScroll(st.current, cfgRef.current, e.touches.length) && e.cancelable) e.preventDefault(); };
    el.addEventListener('touchmove', block, { passive: false });
    return () => { el.removeEventListener('touchmove', block); clearTimeout(timer.current); clearFades(); };
  }, []);
  /** 換了資料：清掉查價點與區間 */
  const reset = () => { setScrub(null); setSel(null); };
  return {
    scrub, setScrub, sel, reset,
    handlers: {
      onPointerDown: handle('down'), onPointerMove: handle('move'), onPointerUp: handle('up'), onPointerCancel: handle('cancel'), onPointerLeave: handle('leave'),
    },
  };
}
