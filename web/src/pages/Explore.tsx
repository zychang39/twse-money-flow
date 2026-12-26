/**
 * 探索（M4）：主版面不捲動就能看到全部入口。指數三格並排；功能格兩欄，每格＝圖示＋標題＋一行即時數值。
 * 2026-11-19：12 格 → 10 格。第一格是最常用的「研究流程」（2026-12 改名，原「順風選股」「報酬拆解」；副標是第一階段的進度）；
 * 「回測」移到選股 › 更多、「指標效度表」移到策略庫 › 依據（網址不變；DECISIONS #475）。
 * 2026-12-24：加入「Vincent 選股」（11 格，放在研究流程旁；DECISIONS #477）。
 * 2026-12-27（M9）：10 格。加入「公司研究」；「研究流程」改名「Freddy 選股」（網址不變）；策略庫併進「選股」、處置與注意跟融資增減合成「融資與處置」（components/PairTabs，兩邊網址都不變）。
 * 數值一律來自同一個來源（策略數＝strategies.json 的分級、ETF 涵蓋＝market.json、族群＝sectors.json）。
 */
import type { ComponentChildren } from 'preact';
import { TopBar } from '../components/Chrome';
import { PageTitle, Signed } from '../components/ui';
import { IconAlert, IconBriefcase, IconCalendar, IconFilter, IconLayers, IconThermo, IconAttribution, IconDecode, IconDoc } from '../components/Icons';
import { useAsync, useDb } from '../hooks';
import { listTheses } from '../db/db';
import { loadAttrTailwind, loadIndex, loadJson, loadMarginIndex, loadMarket, loadSectors, loadShortlist } from '../data/api';
import type { MarginIndex } from '../data/types';
import { TAIEX, TAIEX_TR, TPEX } from '../data/types';
import { envCounts, envInfo } from '../lib/envState';
import type { EvidenceFile } from '../lib/evidence';
import { labStatus } from '../lib/labStatus';
import type { StrategiesFile } from '../lib/strategies';
import { fmtNum } from '../lib/format';
import { useDesk } from '../db/desk';
import { useResearch } from '../db/research';
import { countOf } from '../lib/desk/state';
import { type ResearchState, monthOf } from '../lib/research/state';
import { moodOf, useAmbient } from '../lib/ambient';
import { todayTpe } from '../lib/dates';
import '../styles/explore.css';
import { PageStale } from '../components/DataStatus';
import { IconMomentum } from '../momentum/Icon';
import { loadSummary as loadMomentumSummary } from '../momentum/data';

/** 指數格：名稱｜收盤｜當日漲跌幅（▲▼） */
function IndexTile({ name, short, values, pending }: { name: string; short: string; values: (number | null)[] | undefined; pending?: ComponentChildren }) {
  const v = (values ?? []).filter((x): x is number => x !== null);
  const last = v[v.length - 1] ?? null;
  const prev = v[v.length - 2] ?? null;
  const pct = last !== null && prev ? ((last - prev) / prev) * 100 : null;
  return (
    <a class="ex-index" href="#/explore/market" aria-label={`${name} ${last === null ? '無資料' : fmtNum(last, 2)}`} data-testid="ex-index">
      <span class="ex-index-n">{short}</span>
      <span class="ex-index-v">{last === null ? (pending ?? '—') : fmtNum(last, last > 10000 ? 0 : 2)}</span>
      <span class="ex-index-c"><Signed v={pct} unit="%" kind="arrow" label={name} /></span>
    </a>
  );
}

function Tile({ icon, title, value, href, testid }: { icon: ComponentChildren; title: string; value: ComponentChildren; href: string; testid: string }) {
  return (
    <a class="ex-tile" href={href} data-testid={testid}>
      <span class="ex-tile-i" aria-hidden="true">{icon}</span>
      <span class="ex-tile-t">{title}</span>
      <span class="ex-tile-v">{value}</span>
    </a>
  );
}

/** Freddy 選股卡片（原「研究流程」）：副標顯示第一階段目前的進度——下一步是哪一步 */
function researchTile(r: ResearchState | null, tw: import('../data/types').Tailwind | null, loading: boolean): string {
  if (!r || !tw) return loading ? '載入中' : '風向到診斷';
  const month = monthOf(tw.snapshot_date ?? tw.date);
  if (!r.acks[`month:${month}`]) return '① 本月風向未看';
  if (r.pool.length < 5) return `② 優勢池 ${r.pool.length} 家`;
  if (r.picks.codes.length < 2) return '③ 排名待圈選';
  const cards = r.picks.codes.filter((c) => r.cards[c]?.breaker?.confirmedAt).length;
  return cards < r.picks.codes.length ? `④ 診斷 ${cards}／${r.picks.codes.length}` : '①–④ 都完成';
}

/** 融資與處置卡片：最新一天的資減家數、處置中檔數（一行放得下） */
function riskTile(m: { data: MarginIndex | null; loading: boolean }, disposed: number | undefined): string {
  const d = m.data?.days[m.data.days.length - 1];
  const parts = [d ? `資減 ${fmtNum(d.down, 0)}` : '', disposed === undefined ? '' : `處置 ${disposed}`].filter(Boolean);
  return parts.length ? parts.join('・') : m.loading ? '載入中' : '資料累積中';
}

export default function Explore() {
  const market = useAsync(loadMarket, []);
  const index = useAsync(loadIndex, []);
  const sectors = useAsync(() => loadSectors().catch(() => null), []);
  const disp = useAsync(() => loadJson<{ disposition: unknown[]; watch: { in10: number }[] }>('disposition.json'), []);
  const ev = useAsync(() => loadJson<EvidenceFile>('evidence.json').catch(() => null), []);
  const st = useAsync(() => loadJson<StrategiesFile>('strategies.json').catch(() => null), []);
  const cal = useAsync(() => loadJson<{ events?: { date: string }[] }>('calendar.json').catch(() => null), []);
  const mf = useAsync(() => loadMomentumSummary().catch(() => null), []);
  const margin = useAsync(loadMarginIndex, []);
  const attr = useAsync(loadAttrTailwind, []);
  const research = useResearch();
  const short = useAsync(loadShortlist, []);
  const desk = useDesk();
  const active = desk ? countOf(desk, 'active') : 0;
  const theses = useDb(listTheses);
  const followed = (theses ?? []).filter((t) => t.vincent?.follow).length;
  const lab = labStatus(ev.data ?? null, st.data?.strategies ?? null);
  const env = envInfo(market.data?.env?.lights);
  const rk = market.data?.etf_ranking;
  const lead = (sectors.data?.groups ?? []).filter((g) => g.layer === 'fine' && g.rank === 1)[0];
  const tx = index.data?.series[TAIEX] ?? [];
  const txv = tx.filter((x): x is number => x !== null);
  useAmbient(moodOf(txv.length >= 2 ? txv[txv.length - 1] - txv[txv.length - 2] : null));
  const today = todayTpe();
  const upcoming = (cal.data?.events ?? []).filter((e) => e.date >= today).length;
  // 載入中＝骨架；載入完成仍沒有資料＝讀取失敗（四種狀態，F 節）
  const pending = (x: { loading: boolean }) => (x.loading ? <span class="skeleton line ex-skel" aria-label="載入中" /> : '讀取失敗');
  return (
    <div class="page explore-page">
      <TopBar caption="探索" />
      <PageTitle title="探索" />
      <PageStale />
      <div class="ex-indices" role="group" aria-label="指數">
        <IndexTile name="加權指數" short="加權" values={index.data?.series[TAIEX]} pending={index.data ? undefined : pending(index)} />
        <IndexTile name="櫃買指數" short="櫃買" values={index.data?.series[TPEX]} pending={index.data ? undefined : pending(index)} />
        <IndexTile name="加權報酬指數" short="報酬指數" values={index.data?.series[TAIEX_TR]} pending={index.data ? undefined : pending(index)} />
      </div>
      <nav class="ex-grid" aria-label="功能">
        <Tile icon={<IconDoc />} title="公司研究" href="#/explore/company" testid="ex-company" value={active ? `研究中 ${active} 家` : short.data ? `${Number(short.data.month.slice(5))} 月名單 ${short.data.size} 家` : '名單・結論・交接單'} />
        <Tile icon={<IconAttribution />} title="Freddy 選股" href="#/explore/attribution" testid="ex-attribution" value={researchTile(research, attr.data ?? null, attr.loading)} />
        <Tile icon={<IconDecode />} title="Vincent 選股" href="#/explore/vincent" testid="ex-vincent" value={followed ? `追蹤 ${followed} 家` : '生意・持續性・治理'} />
        <Tile icon={<IconFilter />} title="選股" href="#/explore/screener" testid="ex-screener" value={lab ? `今日新觸發 ${lab.today} 檔` : pending(st)} />
        <Tile icon={<IconMomentum />} title="動能流程" href="#/explore/momentum" testid="ex-momentum" value={mf.loading ? pending(mf) : mf.data ?? '—'} />
        <Tile icon={<IconThermo />} title="市場溫度" href="#/explore/market" testid="ex-market" value={market.data ? envCounts(env) : pending(market)} />
        <Tile icon={<IconLayers />} title="族群輪動" href="#/explore/sectors" testid="ex-sectors" value={lead ? `第 1 名 ${lead.name}` : pending(sectors)} />
        <Tile icon={<IconBriefcase />} title="主動式 ETF" href="#/explore/etf" testid="ex-etf" value={rk?.total !== undefined ? `${rk.covered ?? 0}/${rk.total} 檔有持股` : market.data?.active_etfs ? `${market.data.active_etfs.length} 檔` : pending(market)} />
        <Tile icon={<IconAlert />} title="融資與處置" href="#/explore/margin" testid="ex-risk" value={riskTile(margin, disp.data?.disposition.length)} />
        <Tile icon={<IconCalendar />} title="行事曆" href="#/explore/calendar" testid="ex-calendar" value={cal.data ? `即將 ${upcoming} 件` : '除權息・營收・法說'} />
      </nav>
    </div>
  );
}
