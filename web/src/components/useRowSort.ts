/**
 * 清單列的上下拖曳排序（2026-12-28；我的股票的群組）：按住每一列右邊的把手就能拖，手指在哪、那一列就跟到哪，經過的列讓出位置。
 * - 拖曳中直接改列的位移，不重畫清單（幾十檔、每列都有走勢線，重畫會跟不上手指）；放開才更新順序。
 * - 點一下把手（沒有拖）＝拿起這一檔，交給頁面的選取模式沿路收集。拖著的時候用另一隻手指點別檔＝加進來（像 iPhone 主畫面）；
 *   拿了兩檔以上時，手指放開不會放下，只停在那裡（onGather），由頁面上的「放在這裡」決定——不怕中途鬆手。
 * - 靠近螢幕上下緣會自動捲動；列高可以不一樣（副標換行）。鍵盤：把手上按上下鍵。
 */
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { prefersReducedMotion } from '../hooks';
import { moveItem } from '../lib/watchGroups';

/** 目前拖到第幾個位置：被拖那一列的中線越過了誰的中線 */
export function dropIndex(boxes: { top: number; height: number }[], from: number, dy: number): number {
  const mid = boxes[from].top + boxes[from].height / 2 + dy;
  let to = from;
  while (to < boxes.length - 1 && mid >= boxes[to + 1].top + boxes[to + 1].height / 2) to++;
  while (to > 0 && mid <= boxes[to - 1].top + boxes[to - 1].height / 2) to--;
  return to;
}

const EDGE = 96; // 離可視範圍上下緣這麼近就開始自動捲
const SETTLE = 160;

interface Handlers {
  /** 拖一檔、放開 */
  onOrder: (codes: string[], moved: string, to: number) => void;
  /** 點一下把手 */
  onTap: (code: string) => void;
  /** 拿了兩檔以上才放開：picked＝先後順序，gap＝停在第幾個縫 */
  onGather: (picked: string[], gap: number) => void;
}

export function useRowSort(listRef: RefObject<HTMLElement>, codes: string[], h: Handlers) {
  const taps = useRef(new Map<number, { x: number; y: number; code: string }>());
  const quietUntil = useRef(0);
  const s = useRef<{ far: boolean; extra: string[]; sy: number;  from: number; to: number; y: number; y0: number; scroll0: number; rows: HTMLElement[]; boxes: { top: number; height: number }[]; raf: number; id: number } | null>(null);
  const latest = useRef({ codes, h });
  latest.current = { codes, h };
  const refocus = useRef<string | null>(null);
  // 換位置會讓把手失去焦點：畫面更新前就補回來，連續快按才不會漏掉一下
  useLayoutEffect(() => {
    if (!refocus.current) return;
    listRef.current?.querySelector<HTMLElement>(`[data-row-grip="${CSS.escape(refocus.current)}"]`)?.focus();
    refocus.current = null;
  });

  const place = () => {
    const d = s.current;
    if (!d) return;
    const last = d.boxes[d.boxes.length - 1];
    const box = d.boxes[d.from];
    const raw = d.y - d.y0 + window.scrollY - d.scroll0;
    // 畫面上不拖出清單外；落點用手指的實際位置算，才拖得到最上面與最下面
    const dy = Math.max(d.boxes[0].top - box.top, Math.min(last.top + last.height - box.height - box.top, raw));
    d.to = dropIndex(d.boxes, d.from, raw);
    d.rows.forEach((el, i) => {
      const off = i === d.from ? dy : i > d.from && i <= d.to ? -box.height : i < d.from && i >= d.to ? box.height : 0;
      el.style.transform = off ? `translateY(${off}px)` : '';
    });
  };
  const tick = () => {
    const d = s.current;
    if (!d) return;
    const over = d.y < EDGE ? d.y - EDGE : d.y > window.innerHeight - EDGE * 1.5 ? d.y - (window.innerHeight - EDGE * 1.5) : 0;
    if (over && d.far) window.scrollBy(0, Math.max(-14, Math.min(14, over / 5)));
    if (window.scrollY !== d.sy) { d.sy = window.scrollY; place(); } // 自動捲，或另一隻手在滑清單
    d.raf = requestAnimationFrame(tick);
  };
  const clear = (d: NonNullable<typeof s.current>) => {
    listRef.current?.classList.remove('sorting');
    for (const el of d.rows) { el.style.transform = ''; el.style.transition = ''; el.classList.remove('lifted', 'gathered'); delete el.dataset.n; }
  };
  const drop = (commit: boolean) => {
    const d = s.current;
    if (!d) return;
    s.current = null;
    cancelAnimationFrame(d.raf);
    const { codes: list, h: { onOrder: done, onTap, onGather } } = latest.current;
    if (d.extra.length) { quietUntil.current = performance.now() + 500; clear(d); onGather([list[d.from], ...d.extra], d.to > d.from ? d.to + 1 : d.to); return; }
    if (commit && !d.far) { quietUntil.current = performance.now() + 500; clear(d); onTap(list[d.from]); return; } // 之後補的點擊會落在換成圓圈的那一列上，吃掉
    const to = commit ? d.to : d.from;
    const finish = () => { clear(d); if (to !== d.from) done(moveItem(list, d.from, to), list[d.from], to); };
    if (prefersReducedMotion()) { finish(); return; }
    // 先滑進空位再換順序：看起來是同一個動作
    const a = d.boxes[d.from], b = d.boxes[to];
    const slot = to > d.from ? b.top + b.height - a.height - a.top : b.top - a.top;
    d.rows.forEach((el, i) => { if (i !== d.from && !commit) el.style.transform = ''; });
    d.rows[d.from].style.transition = `transform ${SETTLE}ms ease-out`;
    d.rows[d.from].style.transform = slot ? `translateY(${slot}px)` : 'translateY(0)';
    window.setTimeout(finish, SETTLE);
  };
  useEffect(() => () => { const d = s.current; if (d) { cancelAnimationFrame(d.raf); s.current = null; clear(d); } }, []);

  /** 拖著的時候另一隻手指點了哪一檔：加進來或拿掉 */
  const gather = (code: string) => {
    const d = s.current;
    if (!d) return;
    const list = latest.current.codes;
    if (code === list[d.from]) return;
    d.extra = d.extra.includes(code) ? d.extra.filter((c) => c !== code) : [...d.extra, code];
    if (navigator.vibrate) navigator.vibrate(8);
    d.rows.forEach((el, i) => {
      const n = i === d.from ? 0 : d.extra.indexOf(list[i]) + 1;
      el.classList.toggle('gathered', n > 0);
      if (i === d.from ? d.extra.length : n) el.dataset.n = i === d.from ? `${d.extra.length + 1} 檔` : String(n + 1); else delete el.dataset.n;
    });
  };
  const listProps = {
    onPointerDownCapture: (e: PointerEvent) => {
      if (!s.current || e.pointerId === s.current.id) return;
      e.stopPropagation();
      const code = (e.target as Element | null)?.closest<HTMLElement>('.srow-wrap')?.dataset.code;
      if (code) taps.current.set(e.pointerId, { x: e.clientX, y: e.clientY, code });
    },
    onPointerUpCapture: (e: PointerEvent) => {
      const t = taps.current.get(e.pointerId);
      if (!t) return;
      taps.current.delete(e.pointerId);
      e.stopPropagation();
      quietUntil.current = performance.now() + 500;
      if (Math.hypot(e.clientX - t.x, e.clientY - t.y) < 10) gather(t.code); // 移動很多＝那隻手在滑清單
    },
    onPointerCancelCapture: (e: PointerEvent) => { taps.current.delete(e.pointerId); },
    onClickCapture: (e: MouseEvent) => { if (performance.now() < quietUntil.current && e.detail !== 0) { quietUntil.current = 0; e.preventDefault(); e.stopPropagation(); } }, // 只吃一次，馬上點下一檔不會漏
  };

  const grip = (i: number) => ({
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0 || s.current || !listRef.current) return;
      e.preventDefault();
      const rows = [...listRef.current.querySelectorAll<HTMLElement>('.srow-wrap')];
      if (rows.length !== latest.current.codes.length) return;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      if (navigator.vibrate) navigator.vibrate(8);
      const boxes = rows.map((el) => ({ top: el.offsetTop, height: el.offsetHeight }));
      listRef.current.classList.add('sorting');
      rows[i].classList.add('lifted');
      s.current = { far: false, extra: [], sy: window.scrollY, from: i, to: i, y: e.clientY, y0: e.clientY, scroll0: window.scrollY, rows, boxes, raf: requestAnimationFrame(tick), id: e.pointerId };
    },
    onPointerMove: (e: PointerEvent) => {
      const d = s.current;
      if (d?.id !== e.pointerId) return;
      d.y = e.clientY;
      if (!d.far && Math.abs(d.y - d.y0) < 6) return; // 手指微微晃動不算拖
      d.far = true;
      place();
    },
    onPointerUp: (e: PointerEvent) => { const d = s.current; if (d?.id === e.pointerId) { if (d.far) { d.y = e.clientY; place(); } drop(true); } },
    onPointerCancel: () => drop(false),
    /** 鍵盤與語音朗讀的點按（滑鼠、手指的在放開時處理） */
    onClick: (e: MouseEvent) => { if (e.detail === 0) latest.current.h.onTap(codes[i]); },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const { codes: list, h: { onOrder: done } } = latest.current;
      const to = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (to < 0 || to >= list.length) return;
      refocus.current = list[i];
      done(moveItem(list, i, to), list[i], to);
    },
  });
  return { grip, listProps };
}
