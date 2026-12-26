/**
 * 公司研究 › 一家公司（2026-12-27，M2；#/company/{代號}?tab=…；DECISIONS #488、METHODOLOGY §4.21）。
 * 把 Freddy（跟同業比、跟價格比）與 Vincent（跟資金成本比、看現金與治理）合成一頁：結論｜生意｜價格｜警訊｜我的。
 * 打開就有結論與證據，不用先填。兩套舊頁（ROIC 診斷卡、Vincent 公司頁）照舊保留，數字用同一份計算。
 */
import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { TopBar } from '../../components/Chrome';
import { type DeckApi, DeckCaption, StockDeck, useDeckKeys } from '../../components/StockDeck';
import { EmptyState, Loading } from '../../components/DataStatus';
import { Button, PageTitle, Seg } from '../../components/ui';
import { loadCompanyFlags, loadResearchMetrics, loadResearchStock, loadVincentStock } from '../../data/api';
import { useScoredSummary } from '../../data/useSummary';
import { updateDesk, useDesk } from '../../db/desk';
import { useResearch } from '../../db/research';
import { useAsync, useSegParam } from '../../hooks';
import { decodeFlags } from '../../lib/company/flags';
import { companyModel } from '../../lib/company/model';
import { STATUS_TEXT, addItem, itemOf, overCap } from '../../lib/desk/state';
import { metricRows } from '../../lib/research/pool';
import { navigate, useRoute } from '../../router';
import { useCaseNote, useScreen } from '../vincent/shared';
import { type From, useSiblings } from './data';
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

/** 一家公司的整頁內容（頂列以外）；從名單或研究桌打開時，前一家／目前／後一家各一份 */
const CompanyPane = memo(function CompanyPane({ code }: { code: string }) {
  const [tab, setTab] = useSegParam<CompanyTab>(TABS.map(([v]) => v), 'end', 'tab');
  const [said, setSaid] = useState('');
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
  const desk = useDesk();
  const item = desk ? itemOf(desk, code) : undefined;
  if (screen.loading || stock.loading || flags.loading || metrics.loading || !research) return <><PageTitle title={name} sub={code} /><Loading /></>;
  if (!stock.data && !v) {
    return (
      <>
        <PageTitle title={name} sub={code} />
        <EmptyState title="這一檔沒有公司研究的資料" text="只算上市櫃普通股；ETF、特別股與興櫃不在範圍內。" action={<Button href={`#/stock/${code}`}>看個股頁</Button>} />
      </>
    );
  }
  const c = companyModel({ code, name, stock: stock.data ?? null, v, flags: decodeFlags(flags.data).get(code), metric: metricRows(metrics.data).get(code), research });
  const industry = (info?.industry as string | undefined) ?? '';
  const period = stock.data?.source.period ?? v?.period ?? null;
  const add = () => {
    let over = false;
    void updateDesk((d) => { const next = addItem(d, code, new Date().toISOString()); over = overCap(next); return next; })
      .then(() => { setSaid(over ? `已加入。研究中超過 ${desk?.cap ?? 5} 家，可以先把一家移到「觀察」。` : ''); setTab('mine'); });
  };
  return (
    <>
      <PageTitle title={name} sub={[code, industry, period ? `財報 ${period}` : null].filter(Boolean).join('・')} aside={!desk ? null : item && item.status !== 'done' ? <button type="button" class="text-btn" onClick={() => setTab('mine')} data-testid="company-status">{STATUS_TEXT[item.status]}</button>
          : <Button onClick={add} testid="company-add">{item ? '重新研究' : '加入研究桌'}</Button>} />
      {said ? <p class="ds-line" role="status" data-testid="company-said">{said}</p> : null}
      <Seg options={TABS} value={tab} onChange={setTab} label="公司研究的分頁" testid="company-tab" sticky />
      <div class="seg-pane">
        {tab === 'end' ? <ConclusionTab c={c} onTab={setTab} />
          : tab === 'biz' ? <BizTab c={c} vs={vs.data ?? null} />
            : tab === 'price' ? <PriceTab c={c} research={research} />
              : tab === 'warn' ? <WarnTab c={c} vs={vs.data ?? null} date={flags.data?.date ?? null} />
                : <MineTab c={c} research={research} note={note} desk={desk} onAdd={add} />}
        <p class="ui-foot ui-muted vc-foot">依規則產生，只排研究順序。僅供研究參考，非投資建議。</p>
      </div>
    </>
  );
});

export default function Company({ code }: { code: string }) {
  const query = useRoute().query;
  const q = query.get('from');
  const from: From | null = q === 'list' || q === 'desk' ? q : null;
  const sib = useSiblings(from);
  const deck = useRef<DeckApi>(null);
  const i = sib.codes.indexOf(code);
  const many = i >= 0 && sib.codes.length > 1;
  const go = (step: 1 | -1) => deck.current?.go(step);
  useDeckKeys(many, go);
  // 「公司」步驟下次直接打開這一家；沒有資料的（ETF、興櫃…）不記，否則每次都會打開空頁
  const known = useAsync(() => loadResearchStock(code).catch(() => null), [code]);
  const screen = useScreen();
  const has = !!known.data || !!screen.data?.byCode.has(code);
  useEffect(() => { if (has) try { localStorage.setItem('company-last', code); } catch { /* 私密模式 */ } }, [code, has]);
  return (
    <div class="page co-page" data-testid="company-page">
      <StockDeck apiRef={deck} codes={many ? sib.codes : [code]} index={many ? i : 0}
        onCommit={(step) => navigate(`/company/${sib.codes[i + step]}?${query.toString()}`, true, 'none')}
        header={<TopBar back={`/explore/company?seg=${from ?? 'list'}`} caption={many ? <DeckCaption label={sib.label} index={i} count={sib.codes.length} go={go} unit="家" /> : '公司研究'}
          actions={<a class="co-stock" href={`#/stock/${code}`} data-testid="company-to-stock">個股頁</a>} />}
        renderPane={(c) => <CompanyPane code={c} />} />
    </div>
  );
}
