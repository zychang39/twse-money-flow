/**
 * 一次搬好幾檔時的落點（2026-12-28；我的股票）：清單上的一條線，標出放下去會在哪兩檔之間。
 * 線的位置跟著捲動走：捲到清單最上面＝第一個縫、最下面＝最後一個縫，中間依比例——一隻手滑清單就能對準，不用一直按著。
 * 要微調就拖線右邊的把手。位置只是預告，按「放在這裡」才真的放下。
 */
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { IconGrip } from './Icons';

/** 離 y 最近的縫（tops：每列的上緣，最後多一個清單的下緣） */
export function nearestGap(edges: number[], y: number): number {
  let best = 0;
  for (let i = 1; i < edges.length; i++) if (Math.abs(edges[i] - y) < Math.abs(edges[best] - y)) best = i;
  return best;
}

export function PlaceLine({ listRef, gap, onGap }: { listRef: RefObject<HTMLElement>; gap: number; onGap: (g: number) => void }) {
  const [y, setY] = useState<number | null>(null);
  const cur = useRef(gap);
  cur.current = gap;
  const hold = useRef(false);
  const edges = (): number[] => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('.srow-wrap') ?? [])];
    const last = rows[rows.length - 1];
    return last ? [...rows.map((el) => el.offsetTop), last.offsetTop + last.offsetHeight] : [];
  };
  useEffect(() => { const e = edges(); setY(e.length ? e[Math.min(gap, e.length - 1)] : null); });
  // 線一出現就開始聽捲動（不等畫面畫完）：點完把手馬上滑，也跟得上
  useLayoutEffect(() => {
    let raf = 0;
    const from = window.scrollY;
    let moved = false;
    const onScroll = () => {
      if (hold.current || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!moved && Math.abs(window.scrollY - from) < 8) return; // 剛停在手指放開的位置：真的開始捲才跟著走
        moved = true;
        const e = edges();
        const max = document.documentElement.scrollHeight - window.innerHeight;
        if (!e.length || max < 40) return;
        const g = nearestGap(e, e[0] + Math.min(1, Math.max(0, window.scrollY / max)) * (e[e.length - 1] - e[0]));
        if (g !== cur.current) onGap(g);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, []);
  const drag = (e: PointerEvent) => {
    const top = listRef.current?.getBoundingClientRect().top;
    if (!hold.current || top === undefined) return;
    const g = nearestGap(edges(), e.clientY - top);
    if (g !== cur.current) { if (navigator.vibrate) navigator.vibrate(4); onGap(g); }
  };
  if (y === null) return null;
  return (
    <div class="place-line" style={{ transform: `translateY(${y}px)` }} data-testid="place-line" data-gap={gap}>
      <button type="button" class="place-line-grip" aria-label="調整放下的位置" aria-description="上下拖曳，或用上下鍵移動"
        onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); hold.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
        onPointerMove={drag} onPointerUp={() => { hold.current = false; }} onPointerCancel={() => { hold.current = false; }}
        onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (d) { e.preventDefault(); onGap(Math.max(0, Math.min(edges().length - 1, gap + d))); } }}><IconGrip /></button>
    </div>
  );
}
