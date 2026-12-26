/**
 * 探索 › 公司研究（2026-12-27，M3；#/explore/company?seg=…；DECISIONS #489、METHODOLOGY §4.21）。
 * 四步加一個拆解：風向 → 名單 → 公司 → 選定；報酬拆解任何一檔都能開。
 * 使用者只需要三個動作：點選熟悉／不碰的類股、選公司、確認假設。其他都由系統依固定規則起草，標「規則草稿」，可以改寫。
 */
import { useEffect } from 'preact/hooks';
import { TopBar } from '../../components/Chrome';
import { ErrorState } from '../../components/DataStatus';
import { PageTitle, Seg } from '../../components/ui';
import { loadAttrFactors, loadAttrTailwind, loadShortlist } from '../../data/api';
import { useDesk } from '../../db/desk';
import { useAsync, useSegParam } from '../../hooks';
import { pickList } from '../../lib/desk/list';
import { countOf } from '../../lib/desk/state';
import { md } from '../../lib/format';
import { navigate } from '../../router';
import { StockPane } from '../Attribution';
import { WindPane } from '../AttributionWind';
import { DeskPane } from './Desk';
import { ListPane } from './List';
import '../../styles/etf.css';
import '../../styles/explore.css';
import '../../styles/research.css';
import '../../styles/company.css';

const SEGS = [['wind', '風向'], ['list', '名單'], ['company', '公司'], ['desk', '選定'], ['stock', '拆解']] as const;
type SegId = (typeof SEGS)[number][0];
const GIVES: Record<SegId, string> = {
  wind: '這個月哪些風格與類股順風', list: '依規則挑出的 10 家，每家附入選的數字', company: '', desk: '研究中的公司：一句假設、下次檢查日', stock: '一檔的報酬有多少來自大盤、類股、公司自己',
};

export default function CompanyHome() {
  const [seg, setSeg] = useSegParam<SegId>(SEGS.map(([v]) => v), 'list', 'seg', 'company-seg');
  const desk = useDesk();
  const factors = useAsync(loadAttrFactors, []);
  const wind = useAsync(loadAttrTailwind, []);
  const short = useAsync(loadShortlist, []);
  const f = factors.data ?? null; const tw = wind.data ?? null;
  const last = (() => { try { return localStorage.getItem('company-last'); } catch { return null; } })();
  const first = desk?.items.find((x) => x.status === 'active')?.code ?? desk?.list[0]?.code ?? (short.data && desk ? pickList(short.data, desk)[0]?.code : undefined);
  const target = last ?? first ?? '2330';
  // 「公司」是整頁的內容（五個分頁）：點了直接打開上次看的那一家；第一次是名單第一家
  const pick = (v: SegId) => (v === 'company' ? navigate(`/company/${target}?from=list`) : setSeg(v));
  useEffect(() => { if (seg === 'company') setSeg('list'); }, [seg]);
  const n = desk ? countOf(desk, 'active') : 0;
  return (
    <div class="page co-page" data-testid="company-home">
      <TopBar back="/explore" />
      <PageTitle title="公司研究" sub={n ? `研究中 ${n} 家` : '看風向、挑名單、打開公司就有結論'} />
      <Seg options={SEGS} value={seg === 'company' ? 'list' : seg} onChange={pick} label="公司研究的步驟" testid="company-seg" sticky />
      <p class="ds-line rs-gives" data-testid="company-gives">{GIVES[seg]}</p>
      {seg === 'wind' ? (factors.error ? <ErrorState error={factors.error} /> : f && tw ? <WindPane f={f} tw={tw} /> : factors.loading || wind.loading ? null : <p class="ds-line">風向的資料累積中（下一次資料更新後出現）</p>)
        : seg === 'desk' ? <DeskPane />
          : seg === 'stock' ? (factors.error ? <ErrorState error={factors.error} /> : f ? <StockPane f={f} tw={tw} /> : null)
            : <ListPane file={short.data ?? null} loading={short.loading} tw={tw} />}
      {seg === 'list' && short.data ? <p class="ui-foot ui-muted vc-foot">風向快照 {md(short.data.date)}，名單整個月不變。</p> : null}
      <p class="ui-foot ui-muted vc-foot">依規則產生，只排研究順序，不是策略訊號。僅供研究參考，非投資建議。</p>
    </div>
  );
}
