/**
 * 公司研究 › 一家公司（2026-12-27，M2；#/company/{代號}?tab=…；DECISIONS #488、METHODOLOGY §4.21）。
 * 把 Freddy（跟同業比、跟價格比）與 Vincent（跟資金成本比、看現金與治理）合成一頁：結論｜生意｜價格｜警訊｜我的。
 * 打開就有結論與證據，不用先填。兩套舊頁（ROIC 診斷卡、Vincent 公司頁）照舊保留，數字用同一份計算。
 */
import { TopBar } from '../../components/Chrome';
import { EmptyState, Loading } from '../../components/DataStatus';
import { Button, PageTitle, Seg } from '../../components/ui';
import { loadCompanyFlags, loadResearchMetrics, loadResearchStock, loadVincentStock } from '../../data/api';
import { useScoredSummary } from '../../data/useSummary';
import { useResearch } from '../../db/research';
import { useAsync, useSegParam } from '../../hooks';
import { decodeFlags } from '../../lib/company/flags';
import { companyModel } from '../../lib/company/model';
import { metricRows } from '../../lib/research/pool';
import { useCaseNote, useScreen } from '../vincent/shared';
import { BizTab } from './Biz';
import { ConclusionTab } from './Conclusion';
import { MineTab } from './Mine';
import { PriceTab } from './Price';
import { WarnTab } from './Warn';
import '../../styles/research.css';
import '../../styles/vincent.css';
import '../../styles/company.css';

const TABS = [['end', '結論'], ['biz', '生意'], ['price', '價格'], ['warn', '警訊'], ['mine', '我的']] as const;
export type CompanyTab = (typeof TABS)[number][0];

export default function Company({ code }: { code: string }) {
  const [tab, setTab] = useSegParam<CompanyTab>(TABS.map(([v]) => v), 'end', 'tab');
  const screen = useScreen();
  const summary = useScoredSummary();
  const research = useResearch();
  const stock = useAsync(() => loadResearchStock(code), [code]);
  const vs = useAsync(() => loadVincentStock(code), [code]);
  const flags = useAsync(loadCompanyFlags, []);
  const metrics = useAsync(loadResearchMetrics, []);
  const info = summary.data?.byCode.get(code);
  const name = (info?.name as string | undefined) ?? code;
  const note = useCaseNote(code, name);
  const v = screen.data?.byCode.get(code);
  const bar = <TopBar back="/explore/company" caption="公司研究" />;
  if (screen.loading || stock.loading || flags.loading || metrics.loading || !research) return <div class="page co-page">{bar}<PageTitle title={name} sub={code} /><Loading /></div>;
  if (!stock.data && !v) {
    return (
      <div class="page co-page">{bar}<PageTitle title={name} sub={code} />
        <EmptyState title="這一檔沒有公司研究的資料" text="只算上市櫃普通股；ETF、特別股與興櫃不在範圍內。" action={<Button href={`#/stock/${code}`}>看個股頁</Button>} />
      </div>
    );
  }
  const c = companyModel({ code, name, stock: stock.data ?? null, v, flags: decodeFlags(flags.data).get(code), metric: metricRows(metrics.data).get(code), research });
  const industry = (info?.industry as string | undefined) ?? '';
  const period = stock.data?.source.period ?? v?.period ?? null;
  return (
    <div class="page co-page" data-testid="company-page">
      {bar}
      <PageTitle title={name} sub={[code, industry, period ? `財報 ${period}` : null].filter(Boolean).join('・')} aside={<a class="co-stock" href={`#/stock/${code}`} data-testid="company-to-stock">個股頁</a>} />
      <Seg options={TABS} value={tab} onChange={setTab} label="公司研究的分頁" testid="company-tab" sticky />
      <div class="seg-pane">
        {tab === 'end' ? <ConclusionTab c={c} onTab={setTab} />
          : tab === 'biz' ? <BizTab c={c} vs={vs.data ?? null} />
            : tab === 'price' ? <PriceTab c={c} research={research} />
              : tab === 'warn' ? <WarnTab c={c} vs={vs.data ?? null} date={flags.data?.date ?? null} />
                : <MineTab c={c} research={research} note={note} />}
        <p class="ui-foot ui-muted vc-foot">依規則產生，只排研究順序。僅供研究參考，非投資建議。</p>
      </div>
    </div>
  );
}
