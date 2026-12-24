/**
 * 探索 › Vincent 選股（2026-12；#/explore/vincent?seg=screen|follow|method；DECISIONS #477、METHODOLOGY §4.20）。
 * - 選股：內建四組條件或自己勾；勾選的條件全部通過才列出。不加總分、不給總評，依規則產生、只排研究順序。
 * - 追蹤：列入追蹤或寫過內容的公司（研究筆記同一份資料），顯示條件通過情形與到期提醒。
 * - 方法：每一項條件的定義與門檻。
 */
import { useMemo, useState } from 'preact/hooks';
import { TopBar } from '../../components/Chrome';
import { Loading, EmptyState, ErrorState, DataStatus } from '../../components/DataStatus';
import { Conclusion } from '../../components/kit';
import { Sheet } from '../../components/Sheet';
import { StockSearch } from '../../components/StockSearch';
import { useCalendar } from '../../components/ThesisReminders';
import { Button, Card, List, PageTitle, Row, Section, Seg, Tag } from '../../components/ui';
import { useScoredSummary } from '../../data/useSummary';
import type { StockRow } from '../../data/types';
import { getSetting, listTheses, setSetting } from '../../db/db';
import { useDb, useSegParam, useRestoredState } from '../../hooks';
import { todayTpe } from '../../lib/dates';
import { fmtMoney, fmtNum } from '../../lib/format';
import { dueItems, normThesis } from '../../lib/thesis';
import { caseEmpty, normCase } from '../../lib/vincent/case';
import {
  SORTS, type SortKey, allChecks, countResults, countText, dimensionResults, expectationGap, fmtKind, runScreen, sortMatched, vincentConfig,
} from '../../lib/vincent/screen';
import type { VRow } from '../../lib/vincent/types';
import { navigate } from '../../router';
import { RULE_NOTE, type ScreenData, useScreen } from './shared';
import '../../styles/vincent.css';

const TABS = [['screen', '選股'], ['follow', '追蹤'], ['method', '方法']] as const;
type TabId = (typeof TABS)[number][0];
const PAGE = 30;

interface Prefs { preset: string; custom: string[]; liquidOnly: boolean; allowMissing: boolean; sort: SortKey }
const DEFAULT_PREFS: Prefs = { preset: vincentConfig.presets[0].id, custom: ['roic_cost', 'cash'], liquidOnly: true, allowMissing: false, sort: 'roic' };
const PREFS_KEY = 'vincentPrefs';
const getPrefs = async (): Promise<Prefs> => ({ ...DEFAULT_PREFS, ...(await getSetting<Partial<Prefs>>(PREFS_KEY, {})) });

const nameOf = (rows: Map<string, StockRow> | undefined, code: string) => (rows?.get(code)?.name as string | undefined) ?? code;
const open = (code: string) => navigate(`/explore/vincent/${code}`);

function rowSub(r: VRow): string {
  const parts = [`ROIC ${fmtKind(r.roic3, 'pct')}`, `現金轉換 ${fmtKind(r.cash_conv5, 'pct', 0)}`];
  parts.push(`要求 ${fmtKind(r.implied_g, 'pct')}／過去 ${fmtKind(r.rev_cagr5, 'pct')}`);
  return parts.join('・');
}
function sortValue(r: VRow, key: SortKey): string {
  if (key === 'roic') return fmtKind(r.roic3, 'pct');
  if (key === 'growth') return fmtKind(r.rev_cagr5, 'pct');
  if (key === 'gap') return fmtKind(expectationGap(r), 'dpct');
  return r.liq === null ? '—' : fmtMoney(r.liq);
}

function ScreenTab({ d, byCode, summaryRows }: { d: ScreenData; byCode: Map<string, StockRow> | undefined; summaryRows: StockRow[] }) {
  const saved = useDb(getPrefs);
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useRestoredState<number>('vc-shown', PAGE);
  // 畫面先改、再寫入本機（否則勾選框會在寫入完成前被舊值蓋回去）
  const [local, setLocal] = useState<Prefs | null>(null);
  const prefs = local ?? saved ?? DEFAULT_PREFS;
  const save = (p: Partial<Prefs>) => {
    const next = { ...prefs, ...p };
    setLocal(next);
    setShown(PAGE);
    void setSetting(PREFS_KEY, next);
  };
  const preset = vincentConfig.presets.find((p) => p.id === prefs.preset);
  const checks = preset ? preset.checks : prefs.custom;
  const result = useMemo(() => runScreen(d.rows, { checks, liquidOnly: prefs.liquidOnly, allowMissing: prefs.allowMissing }), [d, checks.join(), prefs.liquidOnly, prefs.allowMissing]);
  const list = useMemo(() => sortMatched(result.matched, prefs.sort), [result, prefs.sort]);
  const names = allChecks().filter((c) => checks.includes(c.id)).map((c) => c.name);
  const toggle = (id: string) => save({ custom: prefs.custom.includes(id) ? prefs.custom.filter((x) => x !== id) : [...prefs.custom, id] });
  if (!saved) return <Loading />;
  return (
    <>
      <Card testid="vc-search">
        <StockSearch rows={summaryRows} onPick={(r) => open(r.code)} placeholder="直接解碼一家公司：代號或名稱" />
      </Card>

      <Section title="條件組合" testid="vc-presets" info={<><p>勾選的條件<strong>全部通過</strong>才列出；不加總分。金融保險業的獲利結構不同，不在清單裡（個別公司仍可看）。</p><p>投入資本很小的公司，ROIC 會大到超過 100%：代表生意不太需要資本，彼此之間比大小沒有意義。</p><p>{RULE_NOTE}。</p></>}>
        <div class="chips vc-presets" role="group" aria-label="條件組合">
          {vincentConfig.presets.map((p) => (
            <button key={p.id} type="button" class="chip" aria-pressed={prefs.preset === p.id} onClick={() => save({ preset: p.id })} data-testid={`vc-preset-${p.id}`}>{p.label}</button>
          ))}
          <button type="button" class="chip" aria-pressed={!preset} onClick={() => { save({ preset: 'custom' }); setEditing(true); }} data-testid="vc-preset-custom">自己勾</button>
        </div>
        <p class="ui-foot ui-muted vc-presub" data-testid="vc-presub">{preset ? preset.subtitle : names.length ? names.join('・') : '還沒有勾任何條件'}</p>
        {!preset ? <Button block onClick={() => setEditing(true)} testid="vc-edit">改勾選的條件（{prefs.custom.length}）</Button> : null}
        <div class="vc-toggles">
          <label class="vc-toggle"><input type="checkbox" checked={prefs.liquidOnly} onChange={(e) => save({ liquidOnly: (e.target as HTMLInputElement).checked })} data-testid="vc-liquid" />只看日均成交值 {fmtNum(vincentConfig.params.liquidity_min / 1e4, 0)} 萬元以上</label>
          <label class="vc-toggle"><input type="checkbox" checked={prefs.allowMissing} onChange={(e) => save({ allowMissing: (e.target as HTMLInputElement).checked })} data-testid="vc-missing" />資料不足的也列出（沒有任何一項沒過）</label>
        </div>
      </Section>

      <Section title="符合的公司" testid="vc-result" aside={<span data-testid="vc-count">{list.length} 家</span>}>
        <Conclusion>{!checks.length ? '先勾至少一個條件' : `${result.universe} 家裡 ${list.length} 家${prefs.allowMissing ? '沒有沒過的條件' : '全部通過'}`}</Conclusion>
        {checks.length && !prefs.allowMissing && result.undecided ? <p class="ui-foot ui-muted" data-testid="vc-undecided">另有 {result.undecided} 家沒有沒過的條件，但有資料不足或不適用，沒有列入。</p> : null}
        <div class="vc-sort">
          <label for="vc-sort-in" class="ui-foot ui-muted">排序</label>
          <select id="vc-sort-in" class="select" value={prefs.sort} onChange={(e) => save({ sort: (e.target as HTMLSelectElement).value as SortKey })}>
            {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <List chev testid="vc-rows">
          {list.slice(0, shown).map(({ row }) => (
            <Row key={row.code} label={<>{nameOf(byCode, row.code)}<span class="ui-muted"> {row.code}</span></>} sub={rowSub(row)} subWide
              value={sortValue(row, prefs.sort)} href={`#/explore/vincent/${row.code}`} testid={`vc-row-${row.code}`} />
          ))}
        </List>
        {list.length > shown ? <Button block onClick={() => setShown(shown + PAGE)} testid="vc-more">再看 {Math.min(PAGE, list.length - shown)} 家</Button> : null}
        {!list.length && checks.length ? <p class="ui-foot ui-muted">沒有公司全部通過；可以拿掉一兩個條件，或打開「資料不足的也列出」。</p> : null}
        <p class="ui-foot ui-muted">{RULE_NOTE}。</p>
      </Section>

      <Sheet open={editing} onClose={() => setEditing(false)} title="勾選條件" detent="full">
        {vincentConfig.dimensions.map((dim) => (
          <fieldset key={dim.id} class="vc-field">
            <legend>{dim.name}<span class="ui-muted ui-foot">・{dim.ask}</span></legend>
            {dim.checks.map((c) => (
              <label key={c.id} class="vc-toggle"><input type="checkbox" checked={prefs.custom.includes(c.id)} onChange={() => toggle(c.id)} data-testid={`vc-pick-${c.id}`} />{c.name}</label>
            ))}
          </fieldset>
        ))}
        <Button block variant="fill" onClick={() => setEditing(false)} testid="vc-pick-done">完成</Button>
      </Sheet>
    </>
  );
}

function FollowTab({ d, byCode }: { d: ScreenData; byCode: Map<string, StockRow> | undefined }) {
  const theses = useDb(listTheses);
  const cal = useCalendar();
  const today = todayTpe();
  if (!theses) return <Loading />;
  const list = theses.map(normThesis).filter((t) => t.vincent && !caseEmpty(normCase(t.vincent)));
  if (!list.length) {
    return (
      <Section title="追蹤清單" testid="vc-follow">
        <EmptyState title="還沒有追蹤中的公司" text="在公司頁按「加入追蹤」，或寫下市場假設、關鍵變數之後，就會出現在這裡。" action={<Button onClick={() => navigate('/explore/vincent?seg=screen', true)}>去挑一家</Button>} />
      </Section>
    );
  }
  return (
    <Section title="追蹤清單" testid="vc-follow" aside={`${list.length} 家`}>
      <List tags chev>
        {list.map((t) => {
          const r = d.byCode.get(t.code);
          const due = dueItems(t, byCode?.get(t.code), today, cal);
          const sub = r ? countText(countResults(vincentConfig.dimensions.flatMap((dim) => dimensionResults(dim, r)))) : '目前的資料裡沒有這一檔';
          return (
            <Row key={t.code} label={<>{t.name}<span class="ui-muted"> {t.code}</span></>} sub={due.length ? due[0].text : sub} subWide
              tag={due.some((x) => x.kind === 'breaker') ? <Tag tone="risk">已觸發</Tag> : due.length ? <Tag>快到了</Tag> : null}
              href={`#/explore/vincent/${t.code}?seg=thesis`} testid={`vc-follow-${t.code}`} />
          );
        })}
      </List>
      <p class="ui-foot ui-muted">和「紀律 › 研究筆記」是同一份資料。</p>
    </Section>
  );
}

function MethodTab({ d }: { d: ScreenData }) {
  const p = d.file.params;
  return (
    <>
      <Section title="怎麼看一家公司" testid="vc-method">
        <Card>
          <div class="ui-prose">
            <p>分成四個問題：這門生意賺得比資金成本多嗎（經濟性）、高報酬能維持多久（持續性）、賺到的錢怎麼用（治理），以及現在的價格要求公司做到什麼（市場預期）。下面是每個問題用哪些公開數字回答。</p>
            <p>每一項只有通過、沒過、不適用、資料不足四種結果，不加總分。條件通過不代表公司好或股價便宜，只代表值得往下研究的順序。</p>
            <p>方法來源：Vincent《商業解碼》CH1–CH4 的分析框架；條件與門檻是本站自己訂的操作化定義。</p>
          </div>
        </Card>
      </Section>
      {vincentConfig.dimensions.map((dim) => (
        <Section key={dim.id} title={dim.name}>
          <List>
            {dim.checks.map((c) => <Row key={c.id} label={c.name} sub={c.note} subWide />)}
          </List>
        </Section>
      ))}
      <Section title="反推用的假設">
        <Card>
          <div class="ui-prose">
            <p>價格要求的成長率：企業價值（市值＋有息負債＋租賃負債−現金）等於永續成長公式時的成長率。折現率 {Math.round(p.r * 100)}%、新投入資本報酬率 {Math.round(p.ronic * 100)}%、常態利潤率取近 {p.margin_years} 年中位數；公司頁可以換假設看結果怎麼變。</p>
            <p>內部人申報轉讓紀錄從 {d.file.transfers_since ?? '—'} 起累積。</p>
          </div>
        </Card>
      </Section>
    </>
  );
}

export default function VincentScreen() {
  const [tab, setTab] = useSegParam<TabId>(TABS.map(([v]) => v), 'screen', 'seg', 'vincent-tab');
  const screen = useScreen();
  const summary = useScoredSummary();
  const d = screen.data;
  return (
    <div class="page vc-page">
      <TopBar back="/explore" caption="Vincent 選股" />
      <PageTitle title="Vincent 選股" sub="經濟性・持續性・治理・市場預期" />
      {d ? <DataStatus date={d.file.date} /> : null}
      <Seg options={TABS} value={tab} onChange={setTab} label="Vincent 選股的分頁" testid="vc-tab" sticky />
      {screen.loading ? <Loading /> : screen.error ? <ErrorState error={screen.error} /> : !d ? (
        <EmptyState title="這一版資料還沒有 Vincent 選股的指標" text="下次資料更新後就會出現。" action={<Button href="#/explore">回探索</Button>} />
      ) : (
        <div class="seg-pane">
          {tab === 'screen' ? <ScreenTab d={d} byCode={summary.data?.byCode} summaryRows={summary.data?.rows ?? []} />
            : tab === 'follow' ? <FollowTab d={d} byCode={summary.data?.byCode} /> : <MethodTab d={d} />}
        </div>
      )}
    </div>
  );
}
