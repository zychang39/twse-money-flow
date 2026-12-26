/** 公司研究共用的讀取：幾家公司的模型（名單、研究桌、今日流程）、從名單或研究桌打開時的上一家／下一家。 */
import { useMemo } from 'preact/hooks';
import { loadAttrTags, loadAttrTailwind, loadCompanyFlags, loadResearchMetrics, loadResearchStock, loadShortlist, loadSummaryCore } from '../../data/api';
import { useDesk } from '../../db/desk';
import { useResearch } from '../../db/research';
import { useAsync } from '../../hooks';
import { decodeFlags } from '../../lib/company/flags';
import { type CompanyModel, companyModel } from '../../lib/company/model';
import { pickList } from '../../lib/desk/list';
import { metricRows, poolView } from '../../lib/research/pool';
import type { PoolView } from '../../lib/research/state';
import { tagRows } from '../../lib/tailwind';
import { useScreen } from '../vincent/shared';

/** 一次讀好幾家（研究桌通常 1–10 家） */
export function useModels(codes: string[]): { loading: boolean; models: Map<string, CompanyModel> } {
  // 一家都沒有就不下載（簡報、流程頁每次都會走到這裡）
  const on = codes.length > 0;
  const screen = useScreen(on);
  const flags = useAsync(() => (on ? loadCompanyFlags() : Promise.resolve(null)), [on]);
  const metrics = useAsync(() => (on ? loadResearchMetrics() : Promise.resolve(null)), [on]);
  const summary = useAsync(() => (on ? loadSummaryCore() : Promise.resolve(null)), [on]);
  const research = useResearch();
  const stocks = useAsync(() => Promise.all(codes.map((c) => loadResearchStock(c).catch(() => null))), [codes.join()]);
  const loading = screen.loading || flags.loading || metrics.loading || stocks.loading || !research;
  const models = useMemo(() => {
    const out = new Map<string, CompanyModel>();
    if (loading || !stocks.data || stocks.data.length !== codes.length) return out;
    const f = decodeFlags(flags.data); const mt = metricRows(metrics.data);
    codes.forEach((code, i) => {
      out.set(code, companyModel({
        code, name: (summary.data?.byCode.get(code)?.name as string | undefined) ?? code, stock: stocks.data![i] ?? null,
        v: screen.data?.byCode.get(code), flags: f.get(code), metric: mt.get(code), research,
      }));
    });
    return out;
  }, [loading, stocks.data, flags.data, metrics.data, screen.data, summary.data, research]);
  return { loading, models };
}

/** 這一家的風格與類股狀態（交接單用） */
export function useWindView(code: string): PoolView | null {
  const tw = useAsync(loadAttrTailwind, []);
  const tags = useAsync(loadAttrTags, []);
  const metrics = useAsync(loadResearchMetrics, []);
  return useMemo(() => {
    if (!tw.data) return null;
    const tag = tagRows(tags.data).find((t) => t.code === code);
    return poolView(tw.data, { code, addedAt: '', reason: '' }, tag, metricRows(metrics.data).get(code));
  }, [tw.data, tags.data, metrics.data, code]);
}

export type From = 'list' | 'desk';
/** 從名單或研究桌打開的公司：那一份清單的順序（上一家、下一家） */
export function useSiblings(from: From | null): { label: string; codes: string[] } {
  const desk = useDesk();
  const short = useAsync(loadShortlist, []);
  return useMemo(() => {
    if (!desk || !from) return { label: '', codes: [] };
    if (from === 'desk') return { label: '研究桌', codes: desk.items.filter((x) => x.status !== 'done').map((x) => x.code) };
    return { label: '名單', codes: desk.list.length ? desk.list.map((x) => x.code) : short.data ? pickList(short.data, desk).map((x) => x.code) : [] };
  }, [desk, short.data, from]);
}
