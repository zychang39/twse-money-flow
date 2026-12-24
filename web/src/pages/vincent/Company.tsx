/**
 * 探索 › Vincent 選股 › 公司（2026-12；#/explore/vincent/{代號}?seg=…）：
 * 總覽｜經濟性｜持續性｜治理｜估值｜論點。只呈現數字、條件結果與使用者自己寫的內容，不下總評。
 */
import { TopBar } from '../../components/Chrome';
import { Loading, EmptyState, ErrorState, DataStatus } from '../../components/DataStatus';
import { Button, PageTitle, Seg } from '../../components/ui';
import { loadResearchStock, loadVincentStock } from '../../data/api';
import { useScoredSummary } from '../../data/useSummary';
import { useAsync, useSegParam } from '../../hooks';
import { RULE_NOTE, useCaseNote, useScreen } from './shared';
import CasePane from './Case';
import { Duration, Economics, Governance, Overview } from './tabs';
import ValuePane from './Value';
import '../../styles/vincent.css';

const TABS = [['overview', '總覽'], ['economics', '經濟'], ['duration', '持續'], ['governance', '治理'], ['value', '估值'], ['thesis', '論點']] as const;
type TabId = (typeof TABS)[number][0];

export default function VincentCompany({ code }: { code: string }) {
  const [tab, setTab] = useSegParam<TabId>(TABS.map(([v]) => v), 'overview', 'seg');
  const screen = useScreen();
  const summary = useScoredSummary();
  const research = useAsync(() => loadResearchStock(code), [code]);
  const stock = useAsync(() => loadVincentStock(code), [code]);
  const info = summary.data?.byCode.get(code);
  const name = (info?.name as string | undefined) ?? code;
  const note = useCaseNote(code, name);
  const row = screen.data?.byCode.get(code);
  const back = <TopBar back="/explore/vincent" caption="Vincent 選股" />;
  if (screen.loading || research.loading || stock.loading) return <div class="page vc-page">{back}<PageTitle title={name} /><Loading /></div>;
  if (screen.error) return <div class="page vc-page">{back}<PageTitle title={name} /><ErrorState error={screen.error} /></div>;
  if (!row) {
    return (
      <div class="page vc-page">{back}<PageTitle title={name} sub={code} />
        <EmptyState title="這一檔沒有解碼資料" text="只算上市櫃普通股；ETF、特別股與興櫃不在範圍內。" action={<Button href="#/explore/vincent">回清單</Button>} />
      </div>
    );
  }
  const d = { row, research: research.data, stock: stock.data };
  const industry = (info?.industry as string | undefined) ?? '';
  return (
    <div class="page vc-page" data-testid="vc-company">
      {back}
      <PageTitle title={name} sub={[code, industry, row.period ? `財報 ${row.period}` : null].filter(Boolean).join('・')} />
      <DataStatus date={screen.data?.file.date} />
      <div class="vc-actions">
        <Button variant={note.vc.follow ? 'fill' : 'plain'} onClick={() => note.setCase({ ...note.vc, follow: !note.vc.follow })} testid="vc-follow-btn">{note.vc.follow ? '追蹤中' : '加入追蹤'}</Button>
        <Button href={`#/stock/${code}`} testid="vc-to-stock">個股頁</Button>
      </div>
      <Seg options={TABS} value={tab} onChange={setTab} label="公司解碼的分頁" testid="vc-company-tab" sticky />
      <div class="seg-pane">
        {tab === 'overview' ? <Overview d={d} onTab={(t) => setTab(t)} />
          : tab === 'economics' ? <Economics d={d} />
            : tab === 'duration' ? <Duration d={d} note={note} />
              : tab === 'governance' ? <Governance d={d} note={note} />
                : !note.t ? <Loading />
                  : tab === 'value' ? <ValuePane d={d} note={note} />
                    : <CasePane code={code} note={note} info={info} row={row} />}
        <p class="ui-foot ui-muted vc-foot">{RULE_NOTE}。僅供研究參考，非投資建議。</p>
      </div>
    </div>
  );
}
