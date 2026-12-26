/** Vincent 公司頁的四個分頁：總覽、經濟性、持續性、治理（估值與論點在 Value.tsx、Case.tsx）。 */
import { Conclusion, Interp } from '../../components/kit';
import { Card, List, Row, Section, StatGrid, Table } from '../../components/ui';
import { fmtNum } from '../../lib/format';
import { type RoicPoint, roicSeries } from '../../lib/research/roic';
import type { ResearchStock } from '../../lib/research/types';
import {
  type CheckResult, type DimensionId, countResults, countText, dimensionResults, fmtKind, reasonsOf, vincentConfig,
} from '../../lib/vincent/screen';
import type { VRow, VStock } from '../../lib/vincent/types';
import { CheckRows, ChecklistCard, type CaseNote, RULE_NOTE } from './shared';

export interface CompanyData { row: VRow; research: ResearchStock | null; stock: VStock | null }

export const dimension = (id: DimensionId) => vincentConfig.dimensions.find((d) => d.id === id) as (typeof vincentConfig.dimensions)[number];
export const yi = (m: number | null | undefined, digits = 0): string => (m === null || m === undefined || !Number.isFinite(m) ? '—' : `${fmtNum(m / 100, digits)} 億`);

function Checks({ id, row }: { id: DimensionId; row: VRow }) {
  const d = dimension(id);
  const results = dimensionResults(d, row);
  return (
    <Section title={d.name} testid={`vc-dim-${id}`} info={<p>{d.ask} 每一項的定義見清單頁的「方法」。{RULE_NOTE}。</p>}>
      <Conclusion>{countText(countResults(results))}</Conclusion>
      <CheckRows results={results} />
    </Section>
  );
}

// ---------------------------------------------------------------- 總覽

export function Overview({ d, onTab }: { d: CompanyData; onTab: (t: 'economics' | 'duration' | 'governance' | 'value') => void }) {
  const { row } = d;
  const groups = vincentConfig.dimensions.map((dim) => ({ dim, results: dimensionResults(dim, row) }));
  const all: CheckResult[] = groups.flatMap((g) => g.results);
  const failed = groups.flatMap((g) => g.results.filter((r) => r.result === 'fail').map((r) => ({ g: g.dim, r })));
  const missing = groups.flatMap((g) => g.results.filter((r) => r.result === 'missing'));
  const tabOf = (id: DimensionId) => (id === 'expectation' ? 'value' : id);
  return (
    <>
      <Section title="四個問題" testid="vc-overview" info={<p>不給總分也不下結論：每個面向只列出通過、沒過和資料不足的項目數。先看沒過的那幾項是不是有合理原因。</p>}>
        <Conclusion testid="vc-overview-sum">{`${all.length} 項：${countText(countResults(all))}`}</Conclusion>
        <List chev>
          {groups.map((g) => (
            <Row key={g.dim.id} label={g.dim.name} sub={countText(countResults(g.results))} subWide onClick={() => onTab(tabOf(g.dim.id))} testid={`vc-go-${g.dim.id}`} />
          ))}
        </List>
      </Section>

      <Section title="關鍵數字" testid="vc-keys">
        <Card>
          {row.fin ? (
            <StatGrid items={[
              { label: 'ROE（近 3 年）', value: fmtKind(row.roe3, 'pct') },
              { label: '股價淨值比', value: row.pb === null ? '—' : fmtKind(row.pb, 'x') },
              { label: '本益比', value: row.pe === null ? '—' : fmtKind(row.pe, 'x', 1) },
              { label: '配發率', value: fmtKind(row.payout5, 'pct', 0) },
            ]} />
          ) : (
            <StatGrid items={[
              { label: 'ROIC（近 3 年）', value: fmtKind(row.roic3, 'pct') },
              { label: '現金轉換', value: fmtKind(row.cash_conv5, 'pct', 0) },
              { label: '營收 5 年年化', value: fmtKind(row.rev_cagr5, 'pct') },
              { label: '價格要求的成長', value: fmtKind(row.implied_g, 'pct') },
              { label: '本益比', value: row.pe === null ? '—' : fmtKind(row.pe, 'x', 1) },
              { label: '股價淨值比', value: row.pb === null ? '—' : fmtKind(row.pb, 'x') },
            ]} />
          )}
        </Card>
        {row.fin ? <Interp testid="vc-fin-note">金融保險業的本業是舉債經營，ROIC 不適用；看 ROE 與股價淨值比。</Interp> : null}
      </Section>

      {failed.length ? (
        <Section title="沒過的項目" testid="vc-failed">
          <CheckRows results={failed.map((f) => f.r)} />
        </Section>
      ) : null}
      {missing.length ? (
        <Section title="資料不足" testid="vc-lack">
          <List>
            {missing.map((r) => <Row key={r.check.id} label={r.check.name} sub={reasonsOf(r).join('；')} subWide />)}
          </List>
        </Section>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- 經濟性

const recent = <T,>(xs: T[], n: number) => xs.slice(-n).reverse();

export function Economics({ d }: { d: CompanyData }) {
  const { row, research } = d;
  const series: RoicPoint[] = research?.status === 'ok' ? roicSeries(research.years) : [];
  const withRoic = series.filter((p) => p.roic !== null);
  return (
    <>
      <Checks id="economics" row={row} />
      {row.fin ? null : (
        <>
          <Section title="高報酬是真的嗎" testid="vc-quality" info={<p>高 ROIC 可能來自景氣高點、舉債、會計處理，或過去很賺、但新投入的錢賺不回來。四個角度各看一個數字。</p>}>
            <List tags>
              <Row label="不是只靠景氣好的年度" sub={`最低年度 ${fmtKind(row.roic_min5, 'pct')}｜近 3 年平均 ${fmtKind(row.roic3, 'pct')}`} subWide />
              <Row label="不是靠舉債撐起來" sub={`ROE ${fmtKind(row.roe3, 'pct')}｜ROIC ${fmtKind(row.roic3, 'pct')}｜淨負債 ${fmtKind(row.nd_ebitda, 'x', 1)} EBITDA`} subWide />
              <Row label="獲利有變成現金" sub={`營業現金流／淨利 ${fmtKind(row.cash_conv5, 'pct', 0)}｜自由現金流／淨利 ${fmtKind(row.fcf_conv5, 'pct', 0)}`} subWide />
              <Row label="新投入的錢也賺得到" sub={row.na.includes('incr_roic3') ? '投入資本沒有明顯增加，不適用' : `增量 ROIC ${fmtKind(row.incr_roic3, 'pct')}｜平均 ROIC ${fmtKind(row.roic3, 'pct')}`} subWide />
            </List>
          </Section>
          <Section title="ROIC 怎麼來的" testid="vc-dupont" info={<><p>ROIC＝NOPAT 利潤率 × 資本週轉率。利潤率高是靠定價或成本，週轉高是靠用很少的資本做很多生意。</p><p>口徑：全站唯一的標準化 ROIC（ROIC 診斷卡同一算法）。</p></>}>
            {withRoic.length ? (
              <Table<RoicPoint> caption="逐年 ROIC 拆解" testid="vc-dupont-table" rowKey={(p) => String(p.y)} rows={recent(withRoic, 8)} cols={[
                { key: 'y', label: '年度', render: (p) => p.y },
                { key: 'm', label: 'NOPAT 率', render: (p) => fmtKind(p.margin, 'pct') },
                { key: 't', label: '週轉', render: (p) => (p.turnover === null ? '—' : `${p.turnover.toFixed(2)}`) },
                { key: 'r', label: 'ROIC', render: (p) => <strong>{fmtKind(p.roic, 'pct')}</strong> },
              ]} />
            ) : <Conclusion>還沒有足夠的年度財報科目</Conclusion>}
            <List chev><Row label="看完整的 ROIC 診斷卡" sub="含同業籃子、生意型態與研發資本化" href={`#/stock/${row.code}/roic`} testid="vc-to-roic" /></List>
          </Section>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 持續性

export function Duration({ d, note }: { d: CompanyData; note: CaseNote }) {
  const { row, research } = d;
  const years = research?.status === 'ok' ? research.years : [];
  const table = years.map((y, i) => {
    const prev = i > 0 && years[i - 1].y === y.y - 1 ? years[i - 1].rev : null;
    const rev = y.rev ?? null, oi = y.oi ?? null;
    return { y: y.y, rev, yoy: rev !== null && prev ? rev / prev - 1 : null, om: oi !== null && rev ? oi / rev : null };
  });
  const rr = row.reinvest5, inc = row.incr_roic3;
  return (
    <>
      <Checks id="duration" row={row} />
      {row.fin ? null : (
        <Section title="成長是自己投出來的嗎" testid="vc-growth" info={<><p>長期的內在價值成長大約等於「再投資率 × 增量 ROIC」：賺到的錢留下多少再投入、投入的錢賺多少。</p><p>再投資率超過 100% 代表投入的錢不只來自本業（舉債、增資或併購），這個乘積就不能當成可持續的成長。</p></>}>
          <Card>
            <StatGrid cols={3} items={[
              { label: '再投資率', value: fmtKind(rr, 'pct', 0) },
              { label: '增量 ROIC', value: fmtKind(inc, 'pct', 0) },
              { label: '兩者相乘', value: fmtKind(row.intrinsic, 'pct') },
            ]} />
          </Card>
          <Interp testid="vc-growth-note">
            {row.intrinsic === null ? '缺其中一項，算不出來。' : rr !== null && rr > 1 ? '再投資超過本業賺的錢，乘積不能當成可持續的成長。' : `過去營收年化 ${fmtKind(row.rev_cagr5, 'pct')}，拿來對照。`}
          </Interp>
        </Section>
      )}
      {table.length ? (
        <Section title="營收與營業利益率" testid="vc-cycle" info={<p>把幾年擺在一起看景氣循環：低點一次比一次高是結構在變好，利潤率隨景氣大起大落就是循環股，要用中週期的數字看。</p>}>
          <Table caption="年度營收與營業利益率" rowKey={(r: (typeof table)[number]) => String(r.y)} rows={recent(table, 8)} cols={[
            { key: 'y', label: '年度', render: (r) => r.y },
            { key: 'rev', label: '營收（億）', render: (r) => (r.rev === null ? '—' : fmtNum(r.rev / 100, 0)) },
            { key: 'yoy', label: '年增', render: (r) => fmtKind(r.yoy, 'pct') },
            { key: 'om', label: '營益率', render: (r) => fmtKind(r.om, 'pct') },
          ]} />
        </Section>
      ) : null}
      <Section title="自己想的部分" testid="vc-duration-ask">
        <ChecklistCard id="optionality" note={note} />
        <ChecklistCard id="disruption" note={note} />
        <List chev><Row label="競爭優勢自問（規模、網路效應、品牌…）" sub="寫在研究筆記裡，只記錄、不計分" subWide href={`#/discipline/thesis/${row.code}`} testid="vc-to-moat" /></List>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- 治理

type CashKey = 'ocf' | 'capex' | 'acq' | 'div_paid' | 'buyback' | 'issue';
const USES: [string, Exclude<CashKey, 'ocf'>][] = [['資本支出', 'capex'], ['併購與轉投資', 'acq'], ['現金股利', 'div_paid'], ['買回庫藏股', 'buyback'], ['現金增資（流入）', 'issue']];

/** 近 5 年的錢去哪了（公司研究 › 生意 共用） */
export function CapitalSection({ research }: { research: ResearchStock | null }) {
  const years = research?.status === 'ok' ? research.years.slice(-5) : [];
  if (!years.length) return null;
  const sum = (k: CashKey): number | null => {
    if (years.length < 5) return null;
    const xs = years.map((y) => y[k] ?? null);
    return xs.some((x) => x === null) ? null : (xs as number[]).reduce((a, b) => a + b, 0);
  };
  const ocf = sum('ocf');
  return (
    <Section title="近 5 年的錢去哪了" testid="vc-capital" info={<><p>把近 5 個會計年度的現金流量加總，看賺到的錢投在本業、併購、還給股東，還是另外向股東拿錢。</p><p>百分比是占同期營業現金流的比重。股利、買回、併購、增資要重抓完整財報才有，排程補齊中的年度顯示「—」。</p></>}>
      <List>
        <Row label="營業現金流（流入）" value={yi(ocf)} />
        {USES.map(([label, k]) => {
          const v = sum(k);
          return <Row key={k} label={label} sub={v !== null && ocf && ocf > 0 ? `營業現金流的 ${fmtNum((v / ocf) * 100, 0)}%` : undefined} value={yi(v)} />;
        })}
      </List>
      {USES.some(([, k]) => sum(k) === null) ? <Interp testid="vc-capital-note">「—」是資料累積中：這些科目要重抓完整財報，排程補齊中。</Interp> : null}
    </Section>
  );
}

/** 股利與配發率（公司研究 › 生意 共用） */
export function PayoutSection({ stock }: { stock: VStock | null }) {
  const annual = stock ? recent(stock.annual.filter((a) => a.eps !== null || a.dps !== null), 8) : [];
  if (!annual.length) return null;
  return (
    <Section title="股利與配發率" testid="vc-payout" info={<p>配發率＝該年度盈餘隔年除息的每股現金股利 ÷ 該年每股盈餘。配息年還沒過完的年度是空白。</p>}>
      <Card><Table caption="每股盈餘、股利與配發率" rowKey={(a: VStock['annual'][number]) => String(a.y)} rows={annual} cols={[
        { key: 'y', label: '盈餘年度', render: (a) => a.y },
        { key: 'eps', label: 'EPS', render: (a) => (a.eps === null ? '—' : a.eps.toFixed(2)) },
        { key: 'dps', label: '股利', render: (a) => (a.dps === null ? '—' : a.dps.toFixed(2)) },
        { key: 'p', label: '配發率', render: (a) => fmtKind(a.payout, 'pct', 0) },
      ]} /></Card>
    </Section>
  );
}

/** 內部人申報轉讓（公司研究 › 警訊 共用） */
export function TransfersSection({ stock }: { stock: VStock | null }) {
  const moves = stock?.transfers ?? [];
  return (
    <Section title="內部人申報轉讓" testid="vc-transfers">
      {moves.length ? (
        <List>
          {moves.slice(0, 6).map((m, i) => <Row key={i} label={m.role || '內部人'} sub={`${m.date}・${m.method}`} subWide value={m.shares === null ? '—' : `${fmtNum(m.shares / 1000, 0)} 張`} />)}
        </List>
      ) : <Conclusion>資料期間內沒有申報紀錄</Conclusion>}
    </Section>
  );
}

export function Governance({ d, note }: { d: CompanyData; note: CaseNote }) {
  const { row, research, stock } = d;
  return (
    <>
      <Checks id="governance" row={row} />
      <CapitalSection research={research} />
      <PayoutSection stock={stock} />
      <TransfersSection stock={stock} />
      <Section title="自己查的部分" testid="vc-agency">
        <ChecklistCard id="agency" note={note} />
      </Section>
    </>
  );
}
