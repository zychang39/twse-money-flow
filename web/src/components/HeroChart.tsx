/**
 * 主角數字＋走勢圖（無座標軸、無格線）。
 * - 手指拖曳／滑鼠 hover：數字與日期即時跟著變動，放開後恢復最新值；鍵盤可用左右鍵逐日移動、Esc 恢復。
 * - 期間選擇器 1D～ALL：選中者為實心膠囊；切換時走勢線以 spring 平滑變形。
 * - 首次出現時走勢線由左到右描繪；主角數字從「上次查看的值」滾動到最新值，變化量以淡色標籤短暫浮現。
 * 線的顏色＝所選期間的漲跌（紅漲綠跌），與頁首環境光一致（由頁面以同一個 window 計算）。
 * heroChange='daily'（今晚頁）：主角數字下方固定顯示「今日」漲跌（拖曳時為該日漲跌），
 *   期間選擇器只改變走勢圖，區間漲跌標示在圖表上方（chart-range）。
 * heroChange='both'（個股頁）：主角數字下方兩行：「今日漲跌」與「所選期間漲跌」（拖曳時為該日漲跌、期間起點到該日）。
 * 只有 1 個資料點：畫單點標記，說明「資料累積中：目前只有 1 個交易日…」。
 * 兩指區間報酬（range，仿 Apple 股市）：兩指同時按在圖上 → 兩條垂直標線，手指移動時即時更新；手指放開立刻消失（2026-12-28；原本保留 2 秒）。
 *   2026-10-10：不再用浮框（會蓋住走勢線）。區間結果寫在原本「期間漲跌」那一列（同字級、紅漲綠跌）：
 *   個股頁＝主角數字下方第二列、今晚頁＝圖表上方那一列、其他＝第一列，說明改成「區間 N 個交易日」；
 *   兩端日期標在圖下緣、各自的標線下方（取代起訖日期，太近時左右推開）。主角數字不變（區間不是查價）。
 *   單指仍是查單點。桌機：按住拖曳選出區間。
 *   觸控另可「按住約 0.45 秒不動、再拖曳」選出區間（單指）。
 * 價格基準（M5）：由頁面決定 win 是還原價或原始價，主角數字、走勢線、今日／期間漲跌、區間報酬全部用同一組數字；
 *   onBasis 存在時顯示「還原價／原始價」切換，主角數字旁標示目前的基準（basis）。
 * 手勢（M7）：判斷在 lib/chartGesture；holdToScrub 的頁面快速左右滑交給外層換股，按住才是查價。
 */
import { textWidth } from '../lib/chartLabels';
import { DATE_GUTTER, axisLabel, dateLabel, heroGeo, heroLabels, labelAnchor, multiDay, rangeCaption, rangeEndLabel, rangeLabelXs } from '../lib/heroGeometry';
import { useChartGesture } from './useChartGesture';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { PERIODS, PERIODS_FIT, PERIOD_LABEL, change, windowDayChange, type Dir, type Period, type Window } from '../lib/periods';
import { areaD, lerpPts, nearestIndex, resample, smoothD, springEase, type Frame } from '../lib/chartMath';
import { Term } from './kit';
import { arrow, fmtNum, md } from '../lib/format';
import { windowCoverageNote } from '../lib/series';
import { RANGE_BASIS_NAME, type RangeBasis, countDatesBetween, rangeReturn, shortDate } from '../lib/rangeReturn';
import { makeCalendar } from '../lib/tradingCalendar';
import { loadMeta } from '../data/api';
import { useAsync } from '../hooks';
import { markOnboard } from '../lib/flowTrack';

const N = 160;
/** 圖內標籤（最高、最低、起訖日期）的字級：13px（Footnote）、淡色 */
const LABEL_STYLE = { fontSize: 13, fill: 'var(--text-2)', fontVariantNumeric: 'tabular-nums' } as const;
const reduceMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function usePeriod(id: string, fallback: Period = '3M', allowed: Period[] = PERIODS): [Period, (p: Period) => void] {
  const key = `period:${id}`;
  const read = (): Period => {
    try {
      const v = localStorage.getItem(key) as Period | null;
      return v && allowed.includes(v) ? v : fallback;
    } catch { return fallback; }
  };
  const [state, setState] = useState<{ key: string; p: Period }>(() => ({ key, p: read() }));
  // 鍵改變（例：投資風格切換）時重新讀取該鍵的期間
  const p = state.key === key ? state.p : read();
  useEffect(() => { if (state.key !== key) setState({ key, p }); }, [key]);
  return [p, (v: Period) => { setState({ key, p: v }); try { localStorage.setItem(key, v); } catch { /* 無痕模式 */ } }];
}

export function dirColor(d: Dir): string {
  return d === 'up' ? 'var(--up)' : d === 'down' ? 'var(--down)' : 'var(--text-2)';
}

/**
 * 期間選擇器。期間不多（≤ PERIODS_FIT 個）時平分整列；多的時候（個股頁 11 個，同 iOS 股市 App）改成可以左右拖動的一列：
 * - 每個按鈕固定寬度；手指直接左右拖（瀏覽器原生捲動），滑鼠按住拖曳也可以。
 * - 選到的期間用動畫滑到正中間（最前面與最後面的幾個靠邊，捲不過頭）；第一次顯示直接到位、不播動畫；
 *   「減少動態效果」時不播動畫。左右還有沒顯示的期間時，那一側邊緣淡出。
 */
export function PeriodSelector({ value, onChange, label = '期間', periods = PERIODS, testid }: { value: Period; onChange: (p: Period) => void; label?: string; periods?: Period[]; testid?: string }) {
  const scroll = periods.length > PERIODS_FIT;
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const suppress = useRef(false);
  /** 左右兩側還有沒有內容（決定邊緣要不要淡出） */
  const edges = () => {
    const el = ref.current;
    if (!el) return;
    el.toggleAttribute('data-more-l', el.scrollLeft > 1);
    el.toggleAttribute('data-more-r', el.scrollLeft < el.scrollWidth - el.clientWidth - 1);
  };
  useEffect(() => {
    const el = ref.current;
    if (!scroll || !el) return;
    const btn = el.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (btn) {
      const left = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, btn.offsetLeft - (el.clientWidth - btn.offsetWidth) / 2));
      const instant = first.current || reduceMotion();
      if (typeof el.scrollTo === 'function') el.scrollTo({ left, behavior: instant ? 'auto' : 'smooth' });
      else el.scrollLeft = left;
    }
    first.current = false;
    edges();
  }, [value, scroll, periods.length]);
  // 滑鼠按住拖曳（觸控用原生捲動，不走這裡）；拖過就不算點擊
  const mouse = scroll ? {
    onPointerDown: (e: PointerEvent) => { if (e.pointerType === 'mouse' && e.button === 0 && ref.current) drag.current = { x: e.clientX, left: ref.current.scrollLeft, moved: false }; },
    onPointerMove: (e: PointerEvent) => {
      const d = drag.current;
      if (!d || !ref.current) return;
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) < 5) return;
      d.moved = true;
      ref.current.scrollLeft = d.left - dx;
    },
    onPointerUp: () => { suppress.current = !!drag.current?.moved; drag.current = null; },
    onPointerLeave: () => { drag.current = null; },
    onClickCapture: (e: Event) => { if (suppress.current) { suppress.current = false; e.stopPropagation(); e.preventDefault(); } },
    onScroll: edges,
  } : {};
  return (
    <div class={`periods ${scroll ? 'scroll' : ''}`} role="group" aria-label={label} data-testid={testid} ref={ref} {...mouse}>
      {periods.map((p) => (
        <button key={p} aria-pressed={value === p} aria-description={PERIOD_LABEL[p]} onClick={() => onChange(p)}>{p}</button>
      ))}
    </div>
  );
}

/** 滾動數字（進頁 400ms）：從 from（上次查看的值或區間起始價）到 to，ease-out；減少動態效果時直接顯示。 */
function useRoll(to: number | null, from: number | null | undefined, format: (v: number) => string, quiet: () => boolean): string {
  const [shown, setShown] = useState<number | null>(from !== null && from !== undefined && to !== null ? from : to);
  const done = useRef(false);
  useEffect(() => {
    if (to === null) return;
    if (done.current || from === null || from === undefined || from === to || reduceMotion() || quiet()) {
      setShown(to);
      done.current = true;
      return;
    }
    done.current = true;
    const t0 = performance.now();
    const dur = 400;
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(from + (to - from) * e);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return shown === null ? '—' : format(shown);
}

/** 上一張圖量到的寬度：同一個畫面的圖一樣寬，先用它畫，不必先畫一次再重畫 */
let lastW = 360;

export function HeroChart({
  label, win, period, onPeriod, format, formatDelta, seen, height = 176, area = false, caption, emptyText = '資料累積中', periodsLabel,
  periods = PERIODS, heroChange = 'period', holdToScrub = false, range: rangeOn = true, basis, onBasis, heroTestid, periodsTestid, fallback,
}: {
  /** 走勢沒有資料（例：1D 當日沒有分鐘資料）時，主角數字與當日漲跌改用這組日資料（圖表區說明原因） */
  fallback?: { value: number; abs: number; pct: number | null; date: string } | null;
  /** 主角數字與期間選擇器的 data-testid（個股頁沿用 stock-price／stock-periods） */
  heroTestid?: string;
  periodsTestid?: string;
  label: ComponentChildren;
  win: Window | null;
  period: Period;
  onPeriod: (p: Period) => void;
  format: (v: number) => string;
  formatDelta?: (v: number) => string;
  /** 上次查看時的值（數字滾動的起點；沒有則不滾動） */
  seen?: number | null;
  height?: number;
  area?: boolean;
  caption?: ComponentChildren;
  emptyText?: string;
  periodsLabel?: string;
  /** 期間選擇器的選項（今晚頁從 1W 開始：只有盤後日資料，1D 沒有意義） */
  periods?: Period[];
  /** 主角數字下方顯示：period＝所選期間漲跌（預設）；daily＝今日（拖曳時為該日）漲跌 */
  heroChange?: 'period' | 'daily' | 'both';
  /**
   * 觸控時要先按住（約 0.2 秒）才開始查價：放在可左右滑動換股的區域時使用，
   * 讓快速的左右滑動交給換股、按住再拖曳才是查價（滑鼠不受影響）。
   */
  holdToScrub?: boolean;
  /** 兩指區間報酬（預設開啟） */
  range?: boolean;
  /** 目前的價格基準（win 是還原價或原始價）；提供時主角數字旁顯示「還原／原始」 */
  basis?: RangeBasis;
  /** 提供時顯示「還原價／原始價」切換（整張圖、主角數字、區間報酬一起切換） */
  onBasis?: (b: RangeBasis) => void;
}) {
  const fd = formatDelta ?? format;
  const wrapRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const glowRef = useRef<SVGPathElement>(null);
  const glow2Ref = useRef<SVGPathElement>(null);
  const areaRef = useRef<SVGPathElement>(null);
  const prevPts = useRef<[number, number][] | null>(null);
  const [w, setW] = useState(lastW);
  const drawnW = useRef(0);
  const [drawn, setDrawn] = useState(false);
  /** 整頁滑動換股時先畫在畫面外的前後兩檔：不播描線、變形與數字滾動（看不到，卻會拖慢正在滑的那一下） */
  const offscreen = () => !!wrapRef.current?.closest('[inert]');
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    if (offscreen()) setDrawn(true);
    const ro = new ResizeObserver((es) => { lastW = Math.max(200, Math.round(es[0].contentRect.width)); setW(lastW); });
    ro.observe(el);
    if (!offscreen()) { lastW = Math.max(200, Math.round(el.getBoundingClientRect().width)); setW(lastW); }
    return () => ro.disconnect();
  }, []);

  const frame: Frame = { w, h: height, padX: 12, padY: 14 };
  const geo = useMemo(() => heroGeo(win, frame), [win, w, height]);
  const { scrub, setScrub, sel, reset, handlers } = useChartGesture({
    wrapRef, hold: holdToScrub, range: rangeOn, onRange: () => markOnboard('range'),
    idxAt: (clientX) => {
      const el = wrapRef.current;
      if (!el || !win) return null;
      const r = el.getBoundingClientRect();
      return nearestIndex(((clientX - r.left) / r.width) * w, frame, win.values.length);
    },
  });
  // 期間或資料改變時清掉區間（win 物件每次渲染都會重建，只看起訖與長度）
  useEffect(reset, [win?.dates[0], win?.dates[win.dates.length - 1], win?.values.length]);
  // M1-8：區間報酬的「相隔交易日數」：有日資料就數日資料的日期，否則用交易日曆（10Y／ALL 是週線取樣，索引差只是週數）
  const meta = useAsync(loadMeta, []);
  const calendar = useMemo(() => (meta.data ? makeCalendar(meta.data.calendar) : null), [meta.data]);
  const tradingDays = useMemo(() => {
    if (win?.daily) { const d = win.daily.dates; return (a: string, b: string) => countDatesBetween(d, a, b); }
    if (calendar) return (a: string, b: string) => calendar.tradingDaysBetween(a, b);
    return undefined;
  }, [win?.daily, calendar]);

  // 期間切換或資料更新：把舊路徑平滑變形成新路徑（直接改 DOM，不每幀重繪元件）
  useEffect(() => {
    if (!geo) return;
    const target = resample(geo.pts, N);
    const from = prevPts.current;
    prevPts.current = target;
    // 平滑曲線（單調三次插值，不過衝）；補間時用固定點數，補間結束換回完整解析度
    const set = (p: [number, number][]) => {
      const d = smoothD(p);
      lineRef.current?.setAttribute('d', d);
      glowRef.current?.setAttribute('d', d);
      glow2Ref.current?.setAttribute('d', d);
      areaRef.current?.setAttribute('d', areaD(p, height, true));
    };
    const resized = drawnW.current !== w; // 只是量到寬度、轉向：直接畫，不變形
    drawnW.current = w;
    if (!from || resized || reduceMotion() || offscreen()) {
      set(geo.pts);
      return;
    }
    const t0 = performance.now();
    const dur = 500;
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      if (k >= 1) { set(geo.pts); return; }
      set(lerpPts(from, target, springEase(k)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [geo]);

  useEffect(() => {
    if (!geo || drawn) return;
    const t = setTimeout(() => setDrawn(true), 1100);
    return () => clearTimeout(t);
  }, [geo]);

  const last = win ? win.values.length - 1 : 0;
  const at = scrub ?? last;
  const latest = win ? win.values[last] : null;
  const daily = heroChange === 'daily';
  const both = heroChange === 'both';
  // daily：與前一個交易日比較（#3：有日資料時用日資料，10Y／ALL 的週線取樣相鄰兩點相隔一週；
  // 沒有日資料時視窗本身就是日資料，第一點是區間基準、沒有前一日可比）
  const dayChg = win ? windowDayChange(win, at) : null;
  // win.base（1D／1W 的前一交易日收盤）：虛線基準與期間漲跌都以它為起點
  const fromBase = (i: number) => (win ? (win.base !== undefined ? change([win.base, win.values[i]], 1) : change(win.values, i)) : null);
  const chg = !win ? null : daily || both ? dayChg : fromBase(at);
  const periodChg = win && both && win.values.length >= 2 ? fromBase(at) : null;
  const range = win ? fromBase(last) : null;
  const dir: Dir = range ? range.dir : 'flat';
  const color = dirColor(dir);
  const rolled = useRoll(latest, seen ?? (win ? (win.base ?? win.values[0]) : null), format, offscreen);
  const fb = !win && fallback ? fallback : null;
  const heroText = scrub !== null && win ? format(win.values[scrub]) : fb ? format(fb.value) : rolled;
  // M1-3：主角數字旁的日漲跌標「資料日 10/2」而不是「今日」——休市或尚未更新時這個日期本身就說明了基準
  const dataDate = win ? (win.daily?.dates[win.daily.dates.length - 1] ?? win.dates[last]) : null;
  const seenDelta = seen !== null && seen !== undefined && latest !== null && Math.abs(latest - seen) > 1e-9 ? latest - seen : null;

  const onKey = (e: KeyboardEvent) => {
    if (!win) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const cur = scrub ?? last;
      setScrub(Math.max(0, Math.min(last, cur + (e.key === 'ArrowLeft' ? -1 : 1))));
    } else if (e.key === 'Escape' || e.key === 'Enter') setScrub(null);
  };

  // 區間報酬與主角數字、走勢線用同一組數字（win 由頁面依價格基準提供）
  const rr = sel && win ? rangeReturn(win.dates, win.values, sel.a, sel.b, tradingDays) : null;
  const rangePts = rr && geo ? [geo.pts[rr.from], geo.pts[rr.to]] : null;
  // 區間結果寫在哪一列：個股頁（both）＝第二列（1D 沒有第二列 → 第一列）、今晚頁（daily）＝圖表上方那一列、其他＝第一列
  const rangeAt: 'first' | 'second' | 'chart' | null = !rr ? null : both ? (period !== '1D' ? 'second' : 'first') : daily ? 'chart' : 'first';
  const intraday = !!win && win.dates[0].length > 10;
  const rangeWord = rr ? (rr.dir === 'up' ? '上漲' : rr.dir === 'down' ? '下跌' : '持平') : '';
  const rangePct = rr ? (rr.pct === null ? '—' : `${Math.abs(rr.pct).toFixed(2)}%`) : '';
  const rangeChg = rr ? (
    <span class={rr.dir} data-testid="range-change">{arrow(rr.abs)} {fd(Math.abs(rr.abs))} ({rangePct})</span>
  ) : null;
  const rangeCap = rr ? <span class="caption" data-testid="range-caption">{rangeCaption(rr, intraday)}</span> : null;
  const scrubPt = geo && scrub !== null ? geo.pts[scrub] : null;
  const endPt = geo ? geo.pts[geo.pts.length - 1] : null;
  // M1-9：圖內的最高／最低數值標籤與起訖日期（下緣）；位置與避讓在 lib/heroGeometry
  const hiPt = geo ? geo.pts[geo.hi] : null;
  const loPt = geo ? geo.pts[geo.lo] : null;
  const showHiLo = !!geo && win && win.values.length >= 2 && geo.hi !== geo.lo;
  const svgH = height + DATE_GUTTER;
  const showBase = !!geo && !!win && scrub === null && !rr;
  const labels = heroLabels(win, geo, { frame, period, format, showHiLo: !!showHiLo, showBase });
  const summary = win && latest !== null && chg
    ? `${typeof label === 'string' ? label : ''}${PERIOD_LABEL[period]}走勢：${dateLabel(win.dates[0])}到${dateLabel(win.dates[last])}，最新 ${format(latest)}，${dir === 'up' ? '上漲' : dir === 'down' ? '下跌' : '持平'} ${fd(Math.abs(fromBase(last)?.abs ?? 0))}`
    : '走勢圖資料不足';

  return (
    <div class="hero-block">
      <div class="hero-label">{label}</div>
      <div class="hero-row">
        <div class="hero" aria-live="off" data-testid={heroTestid}>{heroText}</div>
        {basis ? <span class="basis-tag" data-testid="basis-tag" title={RANGE_BASIS_NAME[basis]}>{basis === 'adj' ? '還原' : '原始'}</span> : null}
      </div>
      <div class={`hero-change ${rangeAt === 'first' ? 'range' : ''}`} data-testid={rangeAt === 'first' ? 'range-readout' : heroTestid ? 'hero-change' : undefined}>
        {rangeAt === 'first' ? <>{rangeChg}{rangeCap}</> : chg && win ? (
          <>
            <span class={chg.dir} role="img" aria-label={`${chg.dir === 'up' ? '上漲' : chg.dir === 'down' ? '下跌' : '持平'} ${fd(Math.abs(chg.abs))}`}>
                <span aria-hidden="true">{arrow(chg.abs)} {fd(Math.abs(chg.abs))} ({chg.pct === null ? '—' : `${Math.abs(chg.pct).toFixed(2)}%`})</span>
              </span>
            <span class="caption" data-testid="hero-change-date">{scrub !== null ? dateLabel(win.dates[scrub]) : daily || both ? md(dataDate) : PERIOD_LABEL[period]}</span>
            {scrub === null && seenDelta !== null ? (
              <span class="delta-tag" aria-label={`較上次查看${seenDelta > 0 ? '增加' : '減少'} ${fd(Math.abs(seenDelta))}`}>較上次查看 {arrow(seenDelta)} {fd(Math.abs(seenDelta))}</span>
            ) : null}
          </>
        ) : win && (daily || both) ? <span class="caption">{dateLabel(win.dates[at])}</span> : fb ? (
          <>
            <span class={fb.abs > 0 ? 'up' : fb.abs < 0 ? 'down' : 'flat'} role="img" aria-label={`${fb.abs > 0 ? '上漲' : fb.abs < 0 ? '下跌' : '持平'} ${fd(Math.abs(fb.abs))}`}>
              <span aria-hidden="true">{arrow(fb.abs)} {fd(Math.abs(fb.abs))} ({fb.pct === null ? '—' : `${Math.abs(fb.pct).toFixed(2)}%`})</span>
            </span>
            <span class="caption" data-testid="hero-change-date">{md(fb.date)}</span>
          </>
        ) : <span class="caption">{emptyText}</span>}
      </div>
      {both && win && period !== '1D' ? (
        <div class={`hero-change second ${rangeAt === 'second' ? 'range' : ''}`} data-testid={rangeAt === 'second' ? 'range-readout' : 'hero-period-change'}>
          {rangeAt === 'second' ? <>{rangeChg}{rangeCap}</> : periodChg ? (
            <>
              <span class={periodChg.dir} role="img" aria-label={`${PERIOD_LABEL[period]}${periodChg.dir === 'up' ? '上漲' : periodChg.dir === 'down' ? '下跌' : '持平'} ${fd(Math.abs(periodChg.abs))}`}>
                <span aria-hidden="true">{arrow(periodChg.abs)} {fd(Math.abs(periodChg.abs))} ({periodChg.pct === null ? '—' : `${Math.abs(periodChg.pct).toFixed(2)}%`})</span>
              </span>
              <span class="caption">{PERIOD_LABEL[period]}{scrub !== null ? `至 ${axisLabel(win.dates[scrub])}` : ''}</span>
            </>
          ) : <span class="caption">{PERIOD_LABEL[period]}：資料不足</span>}
        </div>
      ) : null}
      {daily && range && win ? (
        <div class="chart-range" data-testid={rangeAt === 'chart' ? 'range-readout' : undefined}>
          {rangeAt === 'chart' && rr ? (
            <><span data-testid="range-caption">{rangeCaption(rr, intraday)}</span>{rangeChg}</>
          ) : (
            <>
              <span>{PERIOD_LABEL[period]}</span>
              <span class={range.dir} role="img" aria-label={`${PERIOD_LABEL[period]}區間${range.dir === 'up' ? '上漲' : range.dir === 'down' ? '下跌' : '持平'} ${fd(Math.abs(range.abs))}`}>
                <span aria-hidden="true">{arrow(range.abs)} {fd(Math.abs(range.abs))} ({range.pct === null ? '—' : `${Math.abs(range.pct).toFixed(2)}%`})</span>
              </span>
            </>
          )}
        </div>
      ) : null}
      <div ref={wrapRef} class="chart-wrap bleed" style={{ height: `${svgH / 16}rem` }} data-hold={holdToScrub ? '' : undefined} data-points={win?.values.length ?? 0} data-from={win?.dates[0]}
        tabIndex={win ? 0 : -1} role="img" aria-label={`${summary}。可用左右鍵查看每日數值。`}
        {...handlers} onKeyDown={onKey} onBlur={() => setScrub(null)}>
        {geo ? (
          <svg class={`chart ${drawn ? '' : 'draw'}`} viewBox={`0 0 ${w} ${svgH}`} height={svgH} preserveAspectRatio="none" aria-hidden="true" style={{ ['--len' as string]: 1 }}>
            <defs>
              <linearGradient id="hero-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color={color} stop-opacity="0.18" />
                <stop offset="1" stop-color={color} stop-opacity="0" />
              </linearGradient>
              <filter id="hero-glow" x="-5%" y="-40%" width="110%" height="180%"><feGaussianBlur stdDeviation="4" /></filter>
              <filter id="hero-glow2" x="-5%" y="-60%" width="110%" height="220%"><feGaussianBlur stdDeviation="10" /></filter>
            </defs>
            <line class="chart-base" x1={frame.padX} x2={w - frame.padX} y1={0} y2={0} style={{ transform: `translateY(${geo.baseY}px)`, transition: 'transform var(--dur-slow) var(--ease-spring)' }} />
            {area ? <path ref={areaRef} class="chart-area" fill="url(#hero-area)" /> : null}
            <path ref={glow2Ref} class="chart-glow wide" stroke={color} filter="url(#hero-glow2)" pathLength={1} />
            <path ref={glowRef} class="chart-glow" stroke={color} filter="url(#hero-glow)" pathLength={1} />
            <path ref={lineRef} class="chart-line" stroke={color} pathLength={1} />
            {showHiLo && hiPt && loPt && win ? (
              <g class="chart-hilo" data-testid="chart-hilo" style={LABEL_STYLE}>
                {!labels?.hi || labels.hi.hidden ? null : <text x={hiPt[0]} y={labels.hi.y + 11} text-anchor={labelAnchor(hiPt[0], w)}>最高 {format(win.values[geo!.hi])}</text>}
                {!labels?.lo || labels.lo.hidden ? null : <text x={loPt[0]} y={labels.lo.y + 11} text-anchor={labelAnchor(loPt[0], w)}>最低 {format(win.values[geo!.lo])}</text>}
              </g>
            ) : null}
            {win && win.dates.length >= 2 ? (
              <g class="chart-dates" data-testid="chart-dates" style={LABEL_STYLE}>
                {rr && rangePts ? (() => {
                  // 區間：兩端日期標在各自的標線下方（取代起訖日期）
                  const t = [rangeEndLabel(rr.fromDate, win.dates), rangeEndLabel(rr.toDate, win.dates)];
                  const xs = rangeLabelXs(rangePts[0][0], rangePts[1][0], textWidth(t[0], 13), textWidth(t[1], 13), frame.padX, w - frame.padX);
                  return xs.map((x, k) => <text key={k} x={x} y={svgH - 3} text-anchor="middle" data-testid="range-date">{t[xs.length === 1 ? 0 : k]}</text>);
                })() : (
                  <>
                    {/* 盤中多日（1W）：兩端標日期；單日（1D）標時間 */}
                    <text x={frame.padX} y={svgH - 3} text-anchor="start">{multiDay(win.dates) ? shortDate(win.dates[0].slice(0, 10)) : axisLabel(win.dates[0])}</text>
                    <text x={w - frame.padX} y={svgH - 3} text-anchor="end">{multiDay(win.dates) ? shortDate(win.dates[last].slice(0, 10)) : axisLabel(win.dates[last])}</text>
                  </>
                )}
              </g>
            ) : null}
            {rangePts && rr ? (
              <g class={`range-marks ${sel?.fading ? 'fading' : ''}`} data-testid="range-marks">
                <rect class="range-band" x={rangePts[0][0]} y={0} width={Math.max(0, rangePts[1][0] - rangePts[0][0])} height={height} />
                {rangePts.map((p, k) => (
                  <g key={k}>
                    <line class="chart-scrub range-line" x1={p[0]} x2={p[0]} y1={0} y2={height} />
                    <circle cx={p[0]} cy={p[1]} r={5} fill={dirColor(rr.dir)} stroke="var(--bg)" stroke-width={2} />
                  </g>
                ))}
              </g>
            ) : null}
            {scrubPt && !rr ? (
              <>
                <line class="chart-scrub" x1={scrubPt[0]} x2={scrubPt[0]} y1={0} y2={height} />
                <circle cx={scrubPt[0]} cy={scrubPt[1]} r={5} fill={color} stroke="var(--bg)" stroke-width={2} />
              </>
            ) : endPt && !rr ? (
              <>
                <circle class="dot-halo" cx={endPt[0]} cy={endPt[1]} r={9} fill={color} style={{ transformOrigin: `${endPt[0]}px ${endPt[1]}px` }} />
                <circle class="dot-pulse" cx={endPt[0]} cy={endPt[1]} r={9} fill="none" stroke={color} style={{ transformOrigin: `${endPt[0]}px ${endPt[1]}px` }} />
                <circle cx={endPt[0]} cy={endPt[1]} r={3.5} fill={color} />
              </>
            ) : null}
          </svg>
        ) : <div class="chart-empty" style={{ height: '100%' }}>{emptyText}</div>}
        {geo && win && showBase && labels?.base && !labels.base.hidden ? (
          // 起始價虛線的標籤（D1）：虛線左端；1D 顯示「昨收」；可點開名詞說明。標籤放在虛線離線較遠的一側；與最高／最低或日期重疊時推開
          <span class="chart-base-label" data-testid="base-label" style={{ top: `${labels.base.y / 16}rem` }}>
            <Term id="start_price" ctx={{ value: format(win.base ?? win.values[0]), last: format(win.values[last]), dir: dir === 'up' ? '區間上漲' : dir === 'down' ? '區間下跌' : '區間持平' }}>
              {period === '1D' ? '昨收' : '起始價'} {format(win.base ?? win.values[0])}
            </Term>
          </span>
        ) : null}
      </div>
      {caption || win?.truncated ? (
        <div class="chart-caption" data-testid="hero-coverage">{win?.truncated ? `${windowCoverageNote(win)}。` : ''}{caption}</div>
      ) : null}
      {/* 區間結果的朗讀（畫面上寫在期間漲跌那一列） */}
      <p class="sr-only" aria-live="polite">{rr ? `區間 ${rangeEndLabel(rr.fromDate, win!.dates)} 到 ${rangeEndLabel(rr.toDate, win!.dates)}，${intraday ? '' : `${rr.days} 個交易日，`}${rangeWord} ${fd(Math.abs(rr.abs))}，報酬率 ${rangePct}${basis ? `（${RANGE_BASIS_NAME[basis]}）` : ''}` : ''}</p>
      <PeriodSelector value={period} onChange={onPeriod} label={periodsLabel ?? '走勢期間'} periods={periods} testid={periodsTestid} />
      {onBasis && basis ? (
        <div class="range-basis" data-testid="range-basis">
          <span class="caption muted">{''}</span>
          <div class="segmented range-seg" role="group" aria-label="價格基準（主角數字、走勢、區間報酬一起切換）">
            {(['adj', 'raw'] as const).map((b) => <button key={b} aria-pressed={basis === b} onClick={() => onBasis(b)}>{b === 'adj' ? '還原價' : '原始價'}</button>)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export { fmtNum };
