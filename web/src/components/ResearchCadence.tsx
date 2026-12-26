/**
 * 今日流程 › 研究節奏（2026-12；規格 R6）：每月的順風檢查、每季的 QMV 與診斷卡、年報後的年度檢查、優勢池內公司的事件。
 * 提醒只描述「該看什麼」；沒有優勢池也還沒看過風向時，只有每月那一列。計算在 lib/research/cadence。
 */
import type { ComponentChildren } from 'preact';
import { loadAttrTailwind, loadJson, loadResearchMetrics, loadResearchStock, loadSummary } from '../data/api';
import { useDesk } from '../db/desk';
import { updateResearch, useResearch } from '../db/research';
import { useAsync } from '../hooks';
import { todayTpe } from '../lib/dates';
import { type CalEvent, ack, cadence } from '../lib/research/cadence';
import { metricRows } from '../lib/research/pool';
import { breakerHit, latestPoint, roicSeries } from '../lib/research/roic';
import { Section } from './ui';

export function ResearchCadence({ badge }: { badge: (done: boolean, n: string) => ComponentChildren }) {
  const research = useResearch();
  const desk = useDesk();
  const tw = useAsync(loadAttrTailwind, []);
  const mfile = useAsync(loadResearchMetrics, []);
  const cal = useAsync(() => loadJson<{ events?: CalEvent[] }>('calendar.json').catch(() => null), []);
  const summary = useAsync(loadSummary, []);
  const picks = (research?.picks.codes ?? []).filter((c) => !!research?.cards[c]?.breaker?.confirmedAt);
  // 推翻條件的季檢查：圈出的 2–3 家各讀一次最新的年度科目
  const stocks = useAsync(() => Promise.all(picks.map((c) => loadResearchStock(c).catch(() => null))), [picks.join()]);
  if (!research || !desk) return null;
  const metrics = metricRows(mfile.data);
  const hits: Record<string, boolean | null> = {};
  picks.forEach((c, i) => {
    const s = stocks.data?.[i];
    const b = research.cards[c]?.breaker;
    const p = s && s.status === 'ok' ? latestPoint(roicSeries(s.years)) : null;
    hits[c] = b && b.metric && b.op && typeof b.value === 'number' && p ? breakerHit({ metric: b.metric, op: b.op, value: b.value }, { turnover: p.turnover, roic: p.roic }) : null;
  });
  const codes = [...new Set([...research.pool.map((p) => p.code), ...picks])];
  const items = cadence(research, {
    today: todayTpe(), snapshotDate: tw.data ? tw.data.snapshot_date ?? tw.data.date : null,
    periods: Object.fromEntries(codes.map((c) => [c, metrics.get(c)?.period ?? null])),
    fys: Object.fromEntries(codes.map((c) => [c, metrics.get(c)?.fy ?? null])),
    events: cal.data?.events ?? [], hits, onDesk: new Set(desk.items.filter((x) => x.confirmed).map((x) => x.code)),
    nameOf: (c) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c,
  });
  if (!items.length) return null;
  const LABEL: Record<string, string> = { month: '月', qmv: '季', card: '季', year: '年', event: '事' };
  return (
    <Section title="研究節奏" testid="flow-research"
      info={<>
        <p>報酬的三層變動速度不同，所以檢查的頻率也不同：每月第一個交易日後看一次風向；每季財報公告截止後更新 QMV 排名、看診斷卡的推翻條件有沒有被碰到；每年年報後重看生意型態與同業籃子；優勢池內的公司有事件時看一眼。</p>
        <p>這些提醒只說「該看什麼」，完成條件都是看過並確認，跟交易無關。節奏之外的時間不必盯盤。</p>
      </>}>
      <div class="flow-steps">
        {items.map((x) => (
          <a key={x.key} class={`flow-step ${x.done ? 'done' : 'todo'}`} href={x.href} data-testid={`research-${x.kind}`}
            onClick={x.ackOnOpen && !x.done ? () => { void updateResearch((s) => ack(s, x.key, new Date().toISOString())); } : undefined}>
            <span class="flow-step-body">
              <span class="flow-step-t">{badge(x.done, LABEL[x.kind])}{x.title}</span>
              <span class="flow-step-w">{x.what}</span>
              <span class={`flow-step-s ui-foot ${x.done ? '' : 'ui-muted'}`}>{x.done ? '已看過' : '待看'}</span>
            </span>
            <span class="flow-step-go">{x.done ? '查看' : '前往'}</span>
          </a>
        ))}
      </div>
    </Section>
  );
}
