/** 今天 3 件事的資料（2026-12-27，M8）：讀持股、研究桌、自選與當天的資料，挑出 3 件並固定下來；挑選規則在 lib/today3。 */
import { useEffect, useMemo } from 'preact/hooks';
import { useDeskDue } from '../components/DeskDue';
import { getSetting, listTheses, logActivityKey, setSetting } from '../db/db';
import { updateDesk, useDesk } from '../db/desk';
import { updateResearch, useResearch } from '../db/research';
import { useAsync, useDb } from '../hooks';
import { ackItem } from '../lib/desk/draft';
import { pickList } from '../lib/desk/list';
import { patchItem } from '../lib/desk/state';
import { todayTpe } from '../lib/dates';
import { holdingAlerts } from '../lib/holdings';
import { ack } from '../lib/research/cadence';
import { hasReview, nextTradingDay, weekOf } from '../lib/ritual';
import { normThesis, reminders } from '../lib/thesis';
import { FLOW2_KEY, type Flow2, type TodayInput, type TodayItem, latestRows, nextBatch, normFlow2, windNews } from '../lib/today3';
import { watchRows, watchSub, watchSummary } from '../lib/watchChanges';
import { loadAttrTailwind, loadJson, loadLatest, loadShortlist } from './api';
import type { FlowState } from './useFlow';
import { useScoredSummary } from './useSummary';

let queue: Promise<unknown> = Promise.resolve();
/** 讀出最新的 → 套用 → 寫回（排隊） */
function updateFlow2(fn: (f: Flow2) => Flow2): Promise<void> {
  const run = async () => {
    const cur = normFlow2(await getSetting<unknown>(FLOW2_KEY, null));
    const next = fn(cur);
    if (next !== cur) await setSetting(FLOW2_KEY, next);
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

export interface Today3 {
  /** 這一批的資料日 */
  batch: string;
  items: (TodayItem & { done: boolean })[];
  done: number;
  /** 看過了（或猜過了） */
  finish: (item: TodayItem) => void;
}

/** null＝還在讀；failed＝全市場清單讀不到，挑不出來 */
export function useToday3(flow: FlowState | null): Today3 | 'failed' | null {
  const count = useDb(async () => (await listTheses()).length);
  const summary = useScoredSummary(count === null ? null : count === 0);
  const latest = useAsync(loadLatest, []);
  const cal = useAsync(() => loadJson<{ events?: TodayInput['events'] }>('calendar.json').catch(() => null), []);
  const tw = useAsync(loadAttrTailwind, []);
  const short = useAsync(loadShortlist, []);
  const desk = useDesk();
  const research = useResearch();
  const due = useDeskDue();
  const extra = useDb(async () => ({ theses: await listTheses(), flow2: normFlow2(await getSetting<unknown>(FLOW2_KEY, null)) }));
  const byCode = summary.data?.byCode;
  const input = useMemo((): Omit<TodayInput, 'prev'> | null => {
    if (!flow || !byCode || !summary.data || !desk || !research || !due || !extra || latest.loading || cal.loading || tw.loading || short.loading) return null;
    const { user } = flow;
    const batch = summary.data.date;
    const open = user.trades.filter((t) => t.status === 'open');
    const held = [...new Set(open.map((t) => t.code))];
    const active = desk.items.filter((x) => x.status !== 'done').map((x) => x.code);
    const watch = user.watch.map((w) => w.code);
    const nameOf = (c: string) => (byCode.get(c)?.name as string | undefined) ?? c;
    const acts = user.activity;
    const monday = weekOf(batch);
    const listed = desk.list.length ? desk.list.map((x) => x.code) : short.data ? pickList(short.data, desk).map((x) => x.code) : [];
    return {
      batch, nameOf, game: flow.gamification,
      done: new Set(acts.filter((a) => a.type === 'today_item').map((a) => String(a.meta?.id ?? ''))),
      holds: holdingAlerts(open, byCode).filter((x) => x.risk).map((x) => ({ code: x.trade.code, items: x.items })),
      desk: due.map((x) => ({ code: x.item.code, state: x.line.state, line: x.line.line, period: x.period })),
      thesis: reminders(extra.theses.map(normThesis), byCode, todayTpe(), flow.input.cal),
      codes: [...new Set([...held, ...active, ...watch])], latest: latestRows(latest.data),
      floors: new Map(desk.items.flatMap((x) => { const r = x.confirmed?.rules.find((k) => k.metric === 'growth'); return r ? [[x.code, r.value] as const] : []; })),
      events: cal.data?.events ?? [], wind: windNews(tw.data ?? null, (m) => !!research.acks[`month:${m}`]),
      reviews: user.trades.filter((t) => t.status === 'closed' && t.closedAt && !hasReview(t)).map((t) => ({ id: t.id, name: t.name, closedAt: t.closedAt!.slice(0, 10) })),
      week: weekOf(nextTradingDay(batch, flow.input.cal)) !== monday && !acts.some((a) => a.type === 'weekly_review' && weekOf(a.day) === monday) ? monday : null,
      movers: watchSummary(watchRows(user.watch, user.trades, byCode), null).significant.map((c) => ({ code: c.code, name: nameOf(c.code), text: `${(c.row.change_pct ?? 0) >= 0 ? '漲' : '跌'} ${Math.abs(c.row.change_pct ?? 0).toFixed(1)}%・${watchSub(c.row)}` })),
      quiz: [...new Set([...held, ...active, ...watch, ...listed])],
    };
  }, [flow, summary.data, desk, research, due?.map((x) => `${x.item.code}${x.line.state}${x.period}`).join(), extra, latest.data, cal.data, tw.data, short.data, latest.loading, cal.loading, tw.loading, short.loading]);
  const cur = extra?.flow2.today ?? null;
  const next = input && extra ? nextBatch(extra.flow2, input) : null;
  // 新的資料日：把這一批存下來，看的途中不會換
  useEffect(() => { if (input && next && extra && next !== extra.flow2) void updateFlow2((f) => nextBatch(f, input)); }, [input?.batch, next === extra?.flow2]);
  // 平倉檢討、週檢討：在那一頁做完就算完成，不用再回來按
  const auto = input && cur ? cur.items.filter((x) => !input.done.has(x.id) && ((x.kind === 'review' && !input.reviews.some((r) => x.id === `review:${r.id}`)) || (x.kind === 'weekly' && input.week === null))) : [];
  useEffect(() => { for (const x of auto) void logActivityKey('today_item', todayTpe(), x.id, { id: x.id, batch: cur!.batch, kind: x.kind }, false); }, [auto.map((x) => x.id).join()]);
  if (summary.error && !summary.data) return 'failed';
  if (!input || !next?.today) return null;
  const t = next.today;
  const items = t.items.map((x) => ({ ...x, done: input.done.has(x.id) }));
  const finish = (item: TodayItem) => {
    void logActivityKey('today_item', todayTpe(), item.id, { id: item.id, batch: t.batch, kind: item.kind }, false);
    const now = new Date().toISOString();
    if (item.kind === 'wind') void updateResearch((s) => ack(s, `month:${item.id.slice(5)}`, now));
    const d = item.id.startsWith('desk:') ? due?.find((x) => item.id === `desk:${x.line.state}:${x.item.code}:${x.period}`) : undefined;
    if (d) void updateDesk((s) => patchItem(s, d.item.code, (x) => ackItem(x, d.checks, d.period, now)));
  };
  return { batch: t.batch, items, done: items.filter((x) => x.done).length, finish };
}
