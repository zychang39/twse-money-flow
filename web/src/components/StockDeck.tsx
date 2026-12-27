/**
 * 整頁左右換一家（2026-12-27，M7；DECISIONS #490；個股頁與公司研究共用；取代 StockPager 與個股頁另外兩套滑動程式）。
 * - 「前一家｜目前｜後一家」並排，手指左右拖曳時整頁（名稱、走勢圖、分段內容）一起跟著動；放開後滑到定位才更新網址，
 *   停在同一個分段與捲動高度。頂列不動；從頂列「自選 2/15」那一段開始滑也可以。
 * - 方向與要不要換的判斷在 lib/swipe。上下捲動交給瀏覽器（touch-action: pan-y）；螢幕左右 20px 留給 iPhone 的返回手勢。
 * - 走勢圖上：快速滑＝換股；按住 0.2 秒＝查價、兩指＝區間（由 lib/chartGesture 判斷，成立時事件不會傳到這裡）。
 *   滑到一半放下第二指 → 取消換股（圖表接手選區間）。設定「圖上滑動換股」關掉時，圖上不換。
 * - 相鄰兩家的上半部換好就先畫，整頁等手停下來再畫（不跟下一次滑動搶）；來不及時拖曳一開始先補上半部（已經捲到下面時補整頁）。
 * - 還在滑到定位時又滑一次：從目前的位置接手，不會漏掉（2026-12-28；原本會忽略）。放開後的速度接著手指的速度。
 * - 目前這一家在正常版面裡（頁面高度由它決定、分段列照樣黏在頂端）；相鄰兩家用絕對定位放在左右，aria-hidden＋inert。
 * - 減少動態效果：不跟著手指動，放開後直接切換。
 * 不用瀏覽器原生的橫向捲動加吸附：實測一開始捲動後就攔不下來，第二指放下也無法改成選區間，而且分段列不會黏在頂端。
 */
import type { ComponentChildren, Ref } from 'preact';
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { prefersReducedMotion, useStable } from '../hooks';
import '../styles/deck.css';
import { EDGE, SNAP_BAR, damp, lockOf, settleMs, springCss, stepOf, velocity } from '../lib/swipe';

export interface DeckApi {
  /** 以動畫切到前一家（-1）或後一家（+1）；已在動畫中或沒有相鄰一家時不動作 */
  go: (step: 1 | -1) => void;
}
/** 畫到哪裡：hero＝只有上半部、full＝整頁 */
export type Depth = 'hero' | 'full';

/** 自己有左右操作的區塊：不換股 */
const OWN = '.chart-wrap:not([data-hold]), .sc2-plot, .ib-plot, .stacked-plot, .ac-svg, .nb-bars, .ui-seg, .segmented, .periods, .chips, .heat, input, textarea, select, [data-noswipe], [role="slider"]';
const EASE = 'cubic-bezier(0.25, 0.8, 0.3, 1)'; // 不支援 linear() 的舊瀏覽器用
const SPRING = typeof CSS !== 'undefined' && !!CSS.supports?.('transition-timing-function', 'linear(0, 1)');
/** 手停下來多久才開始預先畫前後兩檔的整頁（上半部很快，換好就先畫） */
const QUIET_MS = 450;

/** 電腦的左右鍵換一家（個股頁與公司研究共用）。圖表、輸入框、滑桿、對話框自己有左右鍵用途，不搶 */
export function useDeckKeys(on: boolean, go: (step: 1 | -1) => void): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('.chart-wrap, .chart-box, input, textarea, select, [contenteditable="true"], [role="slider"], [role="dialog"], [role="group"]')) return;
      e.preventDefault();
      go(e.key === 'ArrowRight' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
}

export function StockDeck({ codes, index, header, renderPane, onCommit: commitNow, apiRef, chartSwipe = true }: {
  codes: string[];
  index: number;
  /** 頂列：不跟著動，但從裡面標了 data-swipe 的地方可以開始滑 */
  header?: ComponentChildren;
  renderPane: (code: string, depth: Depth) => ComponentChildren;
  /** 滑到定位後呼叫：由外層更新網址 */
  onCommit: (step: 1 | -1) => void;
  apiRef?: Ref<DeckApi>;
  chartSwipe?: boolean;
}) {
  const onCommit = useStable(commitNow); // 動畫途中網址可能已經變了（例：剛切分頁就換股），定位時用最新的
  const viewRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  /** base＝開始拖的時候整頁已經偏多少（中途接手時不是 0） */
  const g = useRef<{ id: number; x: number; y: number; base: number; dx: number; bar: boolean; lock: 'h' | null; samples: [number, number][] } | null>(null);
  /** 正在滑到定位：finish＝立刻收尾。committing＝已經決定換過去、等網址更新 */
  const anim = useRef<{ finish: () => void } | null>(null);
  const committing = useRef<0 | 1 | -1>(0);
  const touched = useRef(0);
  /** 網址還沒更新完手指就放開了：等換好再處理 */
  const late = useRef<{ dx: number; v: number; bar: boolean; x: number } | null>(null);
  const suppress = useRef(false);
  const has = { prev: index > 0, next: index < codes.length - 1 };
  /** 相鄰兩家畫到哪裡；沒有列在裡面＝還沒畫 */
  const [depth, setDepth] = useState<Record<string, Depth>>({});
  const near = [codes[index + 1], codes[index - 1]].filter((c): c is string => !!c);

  // 目前這一家只有上半部（連續快滑換過來的）：馬上補完。相鄰兩家：先畫上半部，手停下來之後才畫整頁；一次只做一件
  useEffect(() => {
    const cur = depth[codes[index]] === 'hero';
    const todo = cur ? codes[index] : near.find((c) => !depth[c]) ?? near.find((c) => depth[c] !== 'full');
    if (!todo) return;
    const next: Depth = depth[todo] === 'hero' ? 'full' : 'hero';
    let id = 0;
    const run = () => {
      const rest = next === 'full' && !cur ? QUIET_MS - (performance.now() - touched.current) : 0;
      if (g.current?.lock || anim.current || committing.current || rest > 0) { id = window.setTimeout(run, Math.max(60, rest)); return; }
      setDepth((d) => ({ ...d, [todo]: next }));
    };
    id = window.setTimeout(run, 50);
    return () => clearTimeout(id);
  }, [index, codes.join(), depth]);

  const setX = (px: number, ms = 0, ease = EASE) => {
    const el = trackRef.current;
    if (!el) return;
    el.style.transition = ms ? `transform ${ms}ms ${ease}` : 'none';
    el.style.transform = px || ms ? `translate3d(${px}px, 0, 0)` : '';
  };
  /** 目前實際偏多少（動畫途中也對） */
  const nowX = (): number => { const el = trackRef.current; const t = el ? getComputedStyle(el).transform : 'none'; return t === 'none' ? 0 : new DOMMatrix(t).e; };
  // 換好（index 改變）：同一個畫面內把位移歸零，內容與位置都沒有變，看不出跳動。這時手指已經又開始拖 → 扣掉一整頁，接著拖
  useLayoutEffect(() => {
    const step = committing.current;
    committing.current = 0;
    const s = g.current;
    const l = late.current;
    late.current = null;
    if (l && step) { l.x += step * width(); setX(l.x); void trackRef.current?.offsetWidth; release(l); }
    else if (s && step) { s.base += step * width(); setX(damp(s.base + s.dx, has)); }
    else { setX(0); viewRef.current?.classList.remove('dragging'); }
    // 離開相鄰位置的不用再留著
    setDepth((d) => Object.fromEntries(Object.entries(d).filter(([c]) => near.includes(c) || c === codes[index])));
  }, [index]);

  // 寬度只在手指按下時量一次：換好的那一刻再量會逼瀏覽器立刻重排整頁
  const w0 = useRef(0);
  const width = () => w0.current || (w0.current = viewRef.current?.clientWidth || window.innerWidth);
  const measure = () => { w0.current = 0; return width(); };
  /** 開始動之前：相鄰兩家都要有內容；比目前短的，往下推到捲動後的位置（換過去時瀏覽器會把頁面收到底，看到的是同一段） */
  const prepare = (step: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    const c = codes[index + step];
    const need: Depth = el.getBoundingClientRect().top < 0 ? 'full' : 'hero';
    if (c && depth[c] !== 'full' && depth[c] !== need) setDepth((d) => ({ ...d, [c]: need }));
    const bottom = window.innerHeight - el.getBoundingClientRect().top;
    for (const p of el.querySelectorAll<HTMLElement>('.pager-pane[inert] > .pager-in')) {
      const gap = bottom - p.offsetHeight;
      p.style.transform = gap > 0 && el.getBoundingClientRect().top < 0 ? `translateY(${Math.min(gap, -el.getBoundingClientRect().top)}px)` : '';
    }
  };
  /** 從 from 滑到定位；v＝放開時的速度（px/ms） */
  const settle = (step: 0 | 1 | -1, from: number, v = 0) => {
    const commit = () => { committing.current = step; onCommit(step as 1 | -1); };
    if (prefersReducedMotion()) { if (step) commit(); else setX(0); return; }
    const w = width();
    const to = -step * w;
    const left = Math.abs(to - from);
    const ms = settleMs(left, w);
    const el = trackRef.current;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el?.removeEventListener('transitionend', onEnd);
      anim.current = null;
      if (step) commit();
      else if (!g.current) { setX(0); viewRef.current?.classList.remove('dragging'); }
    };
    const onEnd = (e: TransitionEvent) => { if (e.target === el) finish(); };
    if (left < 1) { finish(); return; }
    anim.current = { finish };
    setX(to, ms, SPRING ? springCss(left, v * Math.sign(to - from), ms) : EASE);
    // 定位的動畫由瀏覽器自己跑，這段時間主程式有空：先畫好再下一家的上半部，連續快滑時一放下手指就跟得上
    const far = codes[index + 2 * step];
    if (step && far) window.setTimeout(() => setDepth((d) => (d[far] ? d : { ...d, [far]: 'hero' })), 40);
    el?.addEventListener('transitionend', onEnd);
    window.setTimeout(finish, ms + 60); // transitionend 沒觸發時的保險
  };
  /** 放開：換過去或彈回。x＝整頁停在哪裡 */
  const release = (r: { dx: number; v: number; bar: boolean; x: number }) => {
    if (committing.current) { late.current = r; return; }
    settle(stepOf(r.dx, r.v, width(), has, r.bar ? SNAP_BAR : undefined, r.x), damp(r.x, has), r.v);
  };
  useImperativeHandle(apiRef ?? null, () => ({
    go: (step: 1 | -1) => {
      if (anim.current || committing.current || (step > 0 ? !has.next : !has.prev)) return;
      measure();
      prepare(step);
      viewRef.current?.classList.add('dragging');
      settle(step, 0);
    },
  }), [index, codes.join(), depth]);

  /** 在內容區裡（頂列以外）。滑到一半時手指下面是還沒啟用的下一家，事件會落在外框上，也算 */
  const inPager = (t: Element) => !!trackRef.current?.parentElement?.contains(t);
  /** 這個位置可不可以開始換股 */
  const allowed = (e: PointerEvent): boolean => {
    const t = e.target as Element | null;
    if (!t || codes.length < 2) return false;
    if (t.closest('[data-swipe]')) return true; // 頂列的「自選 2/15」、名稱列（滑鼠也可以）
    if (e.pointerType === 'mouse' || !inPager(t)) return false;
    if (e.clientX < EDGE || e.clientX > window.innerWidth - EDGE) return false;
    if (t.closest(OWN) || (!chartSwipe && t.closest('.chart-wrap'))) return false;
    // 可以橫向捲動的祖先（例：寬表格）
    for (let el: Element | null = t; el && el !== trackRef.current; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return false;
    return true;
  };
  const cancel = () => { const s = g.current; g.current = null; if (s && (s.lock || s.base)) release({ dx: 0, v: 0, bar: false, x: s.base + s.dx }); };
  const onDown = (e: PointerEvent) => {
    if (g.current && !e.isPrimary) { cancel(); return; } // 滑到一半放下第二指
    g.current = null;
    touched.current = performance.now();
    measure();
    if ((e.pointerType === 'mouse' && e.button !== 0) || !allowed(e)) return;
    // 還在滑到定位：停在手指按下的那一刻，要換的先換過去，再從這個位置接著拖
    const base = anim.current ? nowX() : 0;
    g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, base, dx: 0, bar: !inPager(e.target as Element), lock: null, samples: [] };
    if (anim.current) {
      const s = g.current;
      setX(base);
      anim.current.finish();
      // 按著不動＝要在圖上查價，不是要拖：先滑回定位，不停在一半
      window.setTimeout(() => { if (g.current === s && !s.lock) cancel(); }, 150);
    }
  };
  const onMove = (e: PointerEvent) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    if (!s.lock) {
      const lock = lockOf(dx, e.clientY - s.y);
      if (lock === 'v') { cancel(); return; }
      if (!lock) return;
      s.lock = 'h';
      s.x = e.clientX; // 從判定的那一點開始跟，不會先跳一段
      prepare(dx < 0 ? 1 : -1);
      viewRef.current?.classList.add('dragging');
      try { viewRef.current?.setPointerCapture(e.pointerId); } catch { /* 手指已離開 */ }
    }
    s.dx = e.clientX - s.x;
    s.samples.push([e.timeStamp, e.clientX]);
    if (s.samples.length > 12) s.samples.shift();
    if (!prefersReducedMotion()) setX(damp(s.base + s.dx, has));
  };
  const onUp = (e: PointerEvent) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    g.current = null;
    touched.current = performance.now();
    if (!s.lock) { if (s.base) release({ dx: 0, v: 0, bar: false, x: s.base }); return; }
    // 滑完放開時瀏覽器可能補一個點擊：吃掉這一次就好
    suppress.current = true;
    window.setTimeout(() => { suppress.current = false; }, 60);
    release({ dx: s.dx, v: velocity(s.samples, e.timeStamp), bar: s.bar, x: s.base + s.dx });
  };
  const onLost = (e: PointerEvent) => { if (g.current?.id === e.pointerId && g.current.lock && e.target === viewRef.current) cancel(); };

  return (
    <div ref={viewRef} class="deck" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={cancel} onLostPointerCapture={onLost}
      onClickCapture={(e) => { if (suppress.current) { suppress.current = false; e.preventDefault(); e.stopPropagation(); } }}>
      {header}
      <div class="pager">
        <div ref={trackRef} class="pager-track">
          {[-2, -1, 0, 1, 2].map((at) => {
            const c = codes[index + at];
            if (!c || (Math.abs(at) > 1 && !depth[c])) return null;
            const current = at === 0;
            const d: Depth | undefined = current ? depth[c] ?? 'full' : depth[c];
            return (
              <div key={c} class={`pager-pane ${current ? '' : at < 0 ? 'prev' : 'next'} ${Math.abs(at) > 1 ? 'far' : ''}`} data-code={c} aria-hidden={current ? undefined : 'true'}
                ref={(el) => { el?.toggleAttribute('inert', !current); if (el && current) (el.firstElementChild as HTMLElement | null)?.style.removeProperty('transform'); }}>
                <div class="pager-in">{d ? renderPane(c, d) : null}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** 頂列中間的「‹ 自選 2/15 ›」：按鈕換一家；這一段也可以左右滑 */
export function DeckCaption({ label, index, count, go, unit = '檔' }: { label: string; index: number; count: number; go: (step: 1 | -1) => void; unit?: string }) {
  return (
    <span class="swipe-caption swipe-zone" data-swipe="" data-testid="swipe-caption">
      <span class="sk-pager ui-foot">
        <button type="button" class="sk-pager-arrow" disabled={index === 0} onClick={() => go(-1)} aria-label={`上一${unit}`}>‹</button>
        <span data-testid="list-position">{label} {index + 1}/{count}</span>
        <button type="button" class="sk-pager-arrow" disabled={index === count - 1} onClick={() => go(1)} aria-label={`下一${unit}`}>›</button>
      </span>
    </span>
  );
}
