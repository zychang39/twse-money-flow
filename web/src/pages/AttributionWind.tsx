/**
 * 探索 › 研究流程・第一階段 › ① 風向（2026-11-13 順風檢查；2026-11-19 重排；2026-12-10 照規格 R1 修正，DECISIONS #476）。
 * 方法來源：Freddy《法人級選股實戰》第 2、3 則（只取方法，說明用自己的話寫）。定義見 METHODOLOGY §4.12.2。
 * - 狀態以月為單位：主要數字是本月快照（每月第一個交易日），按「已看過本月」存一份月快照。
 * - 順風＝自己賺錢且贏過大盤；差距小（5 個百分點以內）的時候做穩健性檢查（換三個同樣合理的設定各重算一次），結論會翻的降為中性。
 * - 風格有兩把溫度計：ETF（狀態以它為準）與特徵籃子（延伸做法）；兩者不一致 → 中性。掛牌未滿 12 個月的 ETF 寫「資料不足」。
 * - 類股有兩個數字：類股報酬指數與排除最大權值股的等權籃子；兩者狀態不同＝權值股帶動，不計入順風數。
 * 用途是排研究的優先順序，不是策略訊號；文案只描述狀態，不暗示動作。
 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { BarRow } from '../components/BarRows';
import { Conclusion, Term } from '../components/kit';
import { BarSeries } from '../components/SeriesChart';
import { Sheet } from '../components/Sheet';
import { Button, Card, List, Num, Row, Section, Signed, StatGrid, Tag } from '../components/ui';
import { loadAttrTags, loadSummary } from '../data/api';
import type { AttrFactorKey, AttrFactors, AttrStock, StyleKey, Tailwind, WindSector, WindState, WindStyle } from '../data/types';
import { updateResearch, useResearch } from '../db/research';
import { useAsync } from '../hooks';
import { FACTOR_KEYS, FACTOR_SHORT, factorCorr, factorTrend } from '../lib/attribution';
import { fmtNum, md } from '../lib/format';
import { monthOf, saveMSnapshot } from '../lib/research/state';
import type { WindSnapshot } from '../lib/research/types';
import { CHECK_LABEL, overlapOf } from '../lib/research/wind';
import {
  type BarScale, type TagRow, WIND_MEANING, WIND_ORDER, WIND_TEXT, WIND_USE, barScale, biggestUnderweight, byState, changed, countsAsTail,
  dominated, ledTail, matrixCell, overweights, sameWindLabel, sectorCandidates, stockStyles, stockWind, styleCandidates, styleNow, tagRows,
  windLabel, windState,
} from '../lib/tailwind';

const pct = (v: number | null | undefined, d = 1) => <Signed v={v === null || v === undefined ? null : v * 100} digits={d} unit="%" />;
const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? '無資料' : `${v >= 0 ? '+' : '−'}${fmtNum(Math.abs(v * 100), 1)}%`);
/** 帶號數字（百分點；負號用全形減號） */
const signed = (v: number, d: number) => `${v >= 0 ? '+' : '−'}${fmtNum(Math.abs(v), d)}`;
const toPct = (v: number | null | undefined) => (v === null || v === undefined ? null : v * 100);
/** 跟大盤差幾個百分點 */
const vsMkt = (r: number | null | undefined, rm: number | null | undefined) => (typeof r === 'number' && typeof rm === 'number' ? `比大盤 ${signed((r - rm) * 100, 1)}` : undefined);
const FACTOR_DEF: Record<AttrFactorKey, string> = {
  smb: '小型股 − 大型股（市值中位數分兩組）',
  hml: '便宜 − 昂貴（淨值市價比 30／70 百分位）',
  umd: '近一年強勢 − 弱勢（12−1 個月報酬）',
  rmw: '高 ROE − 低 ROE（財報公布期限後才用）',
  lv: '低波動 − 高波動（近一年日報酬標準差）',
};
const RULE_NOTE = '依規則產生，只排研究順序';

/** 找公司的入口（② 優勢池 › 找公司；src＝從哪裡找、k＝哪一種風格或哪一個類股） */
export const pickHref = (src: 'style' | 'sector' | 'list', k?: string) => `#/explore/attribution?seg=pool&view=find&src=${src}${k ? `&k=${encodeURIComponent(k)}` : ''}`;

/** 狀態標籤：順風用強調字、其他用一般字（紅綠只給漲跌、琥珀只給風險，狀態不用顏色） */
export function WindTag({ state, provisional = false }: { state: WindState | null; provisional?: boolean }) {
  if (!state) return <Tag>資料不足</Tag>;
  return <Tag tone={state === 'tail' ? 'strong' : 'neutral'} testid={`wind-${state}`}>{windLabel(state, provisional)}</Tag>;
}

/** 最後的狀態為什麼不是初判的那一個 */
const whyText = (why: 'margin' | 'disagree' | null | undefined): string | null => (why === 'margin' ? '差距在誤差內' : why === 'disagree' ? '兩把溫度計不一致' : null);
/** 狀態加上原因：「中性（差距在誤差內）」 */
const stateText = (state: WindState | null, why?: 'margin' | 'disagree' | null): string => (state ? `${WIND_TEXT[state]}${whyText(why) ? `（${whyText(why)}）` : ''}` : '資料不足');

/** 圖例：兩條線與圓點的意思（每個橫條區塊上方一行） */
function Legend({ rm, dot }: { rm: number | null | undefined; dot?: string }) {
  return (
    <p class="wind-legend ui-foot ui-muted" data-testid="wind-legend">
      <span><i class="wk wk-zero" aria-hidden="true" />0%</span>
      <span><i class="wk wk-mkt" aria-hidden="true" />大盤 {fmtPct(rm)}</span>
      {dot ? <span><i class="wk wk-dot" aria-hidden="true" />{dot}</span> : null}
    </p>
  );
}

interface PileItem { key: string; name: string; sub?: ComponentChildren; r: number | null; rm: number | null; dot?: number | null; label: string }
interface Pile { key: string; title: string; note?: string; items: PileItem[]; /** 沒有項目時也顯示標題（順風／中性／逆風三堆） */ always?: boolean; fold?: number }

/**
 * 分堆（風格與類股共用，同一種畫法、同一套用詞）：橫條從 0 畫到這一類的報酬，0 與大盤兩條線在每列同一個位置；
 * 圓點是第二個數字（風格＝特徵籃子、類股＝排除最大權值股）。每堆依報酬由高到低，超過 fold＋1 個先收合。
 */
function Piles({ piles, scale, kind, onOpen }: { piles: Pile[]; scale: BarScale; kind: string; onOpen: (key: string) => void }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return (
    <>
      {piles.filter((p) => p.always || p.items.length).map((p) => {
        const all = [...p.items].sort((a, b) => (b.r ?? -9) - (a.r ?? -9));
        const fold = p.fold ?? 3;
        const rows = open[p.key] || all.length <= fold + 1 ? all : all.slice(0, fold);
        return (
          <div key={p.key} class="wind-pile" data-testid={`wind-pile-${kind}-${p.key}`}>
            <p class="wind-pile-h ui-foot"><strong>{p.title} {all.length}</strong>{all.length && p.note ? <span class="ui-muted">・{p.note}</span> : null}</p>
            {all.length ? (
              <List class="attr-bars wind-bars">
                {rows.map((x) => (
                  <BarRow key={x.key} name={x.name} sub={x.sub}
                    bar={{ kind: 'wind', value: x.r, market: x.rm, x: scale.x, over: scale.over, dot: x.dot }}
                    value={pct(x.r)} valueSub={vsMkt(x.r, x.rm)} onClick={() => onOpen(x.key)} label={x.label} testid={`wind-${kind}-${x.key}`} />
                ))}
              </List>
            ) : null}
            {all.length > fold + 1 ? (
              <button type="button" class="text-btn" onClick={() => setOpen({ ...open, [p.key]: !open[p.key] })} data-testid={`wind-pile-more-${kind}-${p.key}`}>
                {open[p.key] ? `只看前 ${fold} 個` : `顯示全部 ${all.length} 個`}
              </button>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

/** 本月的快照（舊資料沒有 snapshots 時由目前的數字組出來） */
function currentSnapshot(tw: Tailwind): WindSnapshot {
  const date = tw.snapshot_date ?? tw.date;
  const found = tw.snapshots?.find((x) => x.date === date);
  if (found) return found;
  return {
    date, market: tw.market.r['12'] ?? null,
    styles: Object.fromEntries(tw.styles.map((s) => [s.key, { r: s.r['12'] ?? null, state: s.state, basket: s.basket?.r['12'] ?? null }])),
    sectors: Object.fromEntries(tw.sectors.map((s) => [s.key, { r: s.r['12'] ?? null, ex: s.ex_top?.r12 ?? null, state: s.state, led: !!s.led }])),
  };
}

export function WindPane({ f, tw }: { f: AttrFactors; tw: Tailwind }) {
  const tags = useAsync(loadAttrTags, []);
  const summary = useAsync(loadSummary, []);
  const research = useResearch();
  const rows = tagRows(tags.data);
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const rm = tw.market.r['12'];
  const snapDate = tw.snapshot_date ?? tw.date;
  const month = monthOf(snapDate);
  const tailStyles = tw.styles.filter((s) => s.state === 'tail');
  const tailSectors = tw.sectors.filter(countsAsTail);
  const led = tw.sectors.filter(ledTail);
  // 跟上個月的快照比：風格全部列出；類股最多列 3 個，其餘只寫個數
  const mv = (x: { prev: WindState | null; state: WindState | null }) => `${WIND_TEXT[x.prev!]} → ${WIND_TEXT[x.state!]}`;
  const movedSectors = changed(tw.sectors);
  const moved = [
    ...changed(tw.styles).map((x) => `${x.label} ${mv(x)}`),
    ...movedSectors.slice(0, 3).map((x) => `${x.key} ${mv(x)}`),
    ...(movedSectors.length > 3 ? [`另有 ${movedSectors.length - 3} 個類股`] : []),
  ];
  const seenAt = research?.acks[`month:${month}`] ?? null;
  const closePp = tw.robust?.close_pp ?? 5;
  const markSeen = () => { void updateResearch((s) => saveMSnapshot(s, { month, seenAt: new Date().toISOString(), snap: currentSnapshot(tw) })); };
  return (
    <div class="seg-pane" data-testid="attr-wind">
      <Section title="本月風向" testid="wind-steps" aside={`快照 ${md(snapDate)}`}
        info={<>
          <p>選公司之前，先確認它所屬的那一類股票現在有沒有被市場獎勵。這一步最便宜：查幾個數字，一個月做一次就夠（方法來源：第 2、3 則）。</p>
          <p>每一類查兩個數字：自己過去 12 個月的含息報酬 r、同期大盤的含息報酬 m（期間含最近一個月；大盤固定用發行量加權股價報酬指數）。順風＝r 大於 0 而且大於 m；中性＝r 大於 0 但沒有大於 m；逆風＝r 小於等於 0（大盤更差也不升級，只另外註記「相對強勢但絕對為負」）。</p>
          <p>狀態以月為單位：數字每天都算得出來，但這一頁顯示的是本月快照（每月第一個交易日收盤後）。按「已看過本月」會把這份快照存下來，之後可以回頭對照。</p>
          <p>跟大盤（或離 0）只差 {closePp} 個百分點以內時，多做一次穩健性檢查：把期間終點改成前一個月底、換另一個溫度計、把形成期改成 6 個月，各重算一次；三次裡有一次結論會翻，就寫成「中性（差距在誤差內）」。</p>
          <p>狀態換了只是紀錄：先記下來，再回頭看優勢池裡受影響的公司。{RULE_NOTE}。</p>
        </>}>
        <Card>
          <StatGrid cols={3} testid="wind-stats" items={[
            { label: '大盤 12 個月', value: pct(rm), testid: 'wind-stat-mkt' },
            { label: '風格順風', value: <>{tailStyles.length}<span class="ui-unit">／{tw.styles.length}</span></>, testid: 'wind-stat-style' },
            { label: '類股順風', value: <>{tailSectors.length}<span class="ui-unit">／{tw.sectors.filter((x) => x.state).length}</span></>, testid: 'wind-stat-sector' },
          ]} />
        </Card>
        <p class="ds-line" data-testid="wind-moved">
          跟上個月{tw.prev_date ? `（${md(tw.prev_date)}）` : ''}比：{moved.length ? moved.join('、') : '沒有換狀態的類型'}。{RULE_NOTE}。
        </p>
        {research ? (
          seenAt ? (
            <List chev>
              <Row label={`已看過 ${Number(month.slice(5))} 月的風向`} sub="下一步：優勢池裡誰受影響" href="#/explore/attribution?seg=pool" testid="wind-seen" />
            </List>
          ) : <Button variant="fill" block onClick={markSeen} testid="wind-mark-seen">已看過本月（存一份月快照）</Button>
        ) : null}
        {tw.live_date && tw.live_date !== snapDate ? <p class="ds-line">資料算到 {md(tw.live_date)}；狀態仍以 {md(snapDate)} 的月快照為準，下個月第一個交易日後更新。</p> : null}
      </Section>

      <StyleSection tw={tw} rows={rows} nameOf={nameOf} />
      <SectorSection tw={tw} rows={rows} nameOf={nameOf} led={led.length} tail={tailSectors.length} />
      <GroupSection tw={tw} drivers={research?.drivers ?? {}} />
      <SameWindSection tw={tw} weakShare={research?.rules.overlapWeak ?? tw.overlap_weak_share ?? 0.8} />
      <NextSection tw={tw} rows={rows} nameOf={nameOf} />
      <MoreSection tw={tw} f={f} />
    </div>
  );
}

// ---------------------------------------------------------------- 風格

function StyleSection({ tw, rows, nameOf }: { tw: Tailwind; rows: TagRow[]; nameOf: (c: string) => string }) {
  const [sel, setSel] = useState<StyleKey | null>(null);
  const rm = tw.market.r['12'];
  const scale = barScale(tw.styles.flatMap((s) => [s.r['12'], s.basket?.r['12']]), rm);
  const tails = tw.styles.filter((s) => s.state === 'tail');
  const item = (s: WindStyle): PileItem => ({
    key: s.key, name: s.label, sub: [s.etf, whyText(s.why)].filter(Boolean).join('・'), r: s.r['12'] ?? null, rm, dot: s.basket?.r['12'] ?? null,
    label: `${s.label} ${s.etf} ${fmtPct(s.r['12'])}，${stateText(s.state, s.why)}`,
  });
  const piles: Pile[] = [
    ...WIND_ORDER.map((k) => ({ key: k, title: WIND_TEXT[k], note: WIND_USE[k], items: tw.styles.filter((s) => s.state === k).map(item), always: true, fold: 5 })),
    { key: 'none', title: '資料不足', note: 'ETF 掛牌未滿 12 個月，不用較短的期間頂替', items: tw.styles.filter((s) => !s.state).map(item), fold: 5 },
  ];
  const st = sel ? tw.styles.find((s) => s.key === sel) ?? null : null;
  const hasBasket = tw.styles.some((s) => s.basket);
  return (
    <Section title="風格" testid="wind-styles" aside="12 個月含息報酬"
      info={<>
        <p>風格有兩把溫度計。第一把是風格 ETF（第 2 則對照表的台股那一欄）：橫條就是它過去 12 個月的含息報酬，狀態以它為準。台股的風格 ETF 多半混了幾個條件，所以點一列可以看它追蹤的指數、選股條件與掛牌日；掛牌未滿 12 個月的寫「資料不足」，不拿較短的期間頂替。</p>
        <p>第二把是特徵籃子（圓點；延伸做法）：直接看特徵。全市場排除金融保險、上市未滿一年、日均成交金額最低的 20% 之後，依特徵排序取前 20%、等權，每月快照日重排一次，報酬用持有當時的成分計算。兩把溫度計的狀態不同時寫「兩把溫度計不一致」，這一種風格算中性。</p>
        <p>圖的讀法：兩條直線是 0 與大盤。橫條過了大盤那條線＝順風，停在兩條線之間＝中性，往 0 的左邊＝逆風。差距小的還要過穩健性檢查，結論會翻的寫「中性（差距在誤差內）」。</p>
        <p>學術上的因子是「一籃作多、另一籃放空」的報酬差，大盤的漲跌抵消掉了；ETF 與特徵籃子都只有作多的那一半，報酬裡混著大盤與它多配的產業。{RULE_NOTE}。</p>
      </>}>
      <Conclusion>{tails.length ? `順風：${tails.map((s) => s.label).join('、')}` : '沒有順風的風格'}</Conclusion>
      <Legend rm={rm} dot={hasBasket ? '特徵籃子（延伸做法）' : undefined} />
      <Piles piles={piles} scale={scale} kind="style" onOpen={(k) => setSel(k as StyleKey)} />
      <p class="ds-line">狀態以 ETF 為準；點一列看編製規則、兩把溫度計與重算的數字。{RULE_NOTE}。</p>
      <Sheet open={!!st} onClose={() => setSel(null)} title={st ? `${st.label}・${st.etf} ${st.name ?? ''}` : ''} detent="full">
        {st ? <StyleDetail st={st} tw={tw} rows={rows} nameOf={nameOf} /> : null}
      </Sheet>
    </Section>
  );
}

/** 例子：前幾檔的名稱（依 ETF 權重或市值；依規則產生，非推薦） */
const examples = (cs: { code: string }[], nameOf: (c: string) => string, n = 3) => cs.slice(0, n).map((c) => nameOf(c.code)).join('、');

/** 穩健性檢查的三次重算（初判順風或逆風、而且差距小才有） */
function Checks({ t, raw }: { t: Pick<WindStyle, 'checks' | 'why'>; raw: WindState | null }) {
  if (!t.checks?.length) return raw === 'tail' || raw === 'head' ? <p class="ds-line" data-testid="wind-checks-skip">差距夠大，不需要換設定重算。</p> : null;
  return (
    <>
      <p class="wind-pile-h ui-foot"><strong>穩健性檢查</strong><span class="ui-muted">・初判{raw ? WIND_TEXT[raw] : '—'}，換三個設定各重算一次</span></p>
      <List tags testid="wind-checks">
        {t.checks.map((c) => (
          <Row key={c.key} label={CHECK_LABEL[c.key]} sub={c.state ? `這一類 ${fmtPct(c.r)}・大盤 ${fmtPct(c.m)}` : '資料不足，這一次不列入'} tag={<WindTag state={c.state} />} />
        ))}
      </List>
      <p class="ds-line">{t.why === 'margin' ? '三次裡有一次結論不同：寫成「中性（差距在誤差內）」。' : '三次的結論都跟初判相同。'}</p>
    </>
  );
}

function StyleDetail({ st, tw, rows, nameOf }: { st: WindStyle; tw: Tailwind; rows: TagRow[]; nameOf: (c: string) => string }) {
  const ow = overweights(st, tw);
  const un = biggestUnderweight(st, tw);
  const cs = styleCandidates(tw, rows, st.key);
  const info = st.etf_info;
  const listed = info?.listed ?? st.listed;
  return (
    <div data-testid="wind-style-detail">
      <List>
        <Row label="狀態" subWide sub={st.state ? `${WIND_MEANING[st.state]}。${RULE_NOTE}` : 'ETF 掛牌未滿 12 個月：資料不足，不用較短的期間頂替'} value={<strong data-testid="wind-style-state">{stateText(st.state, st.why)}</strong>} />
      </List>
      <p class="wind-pile-h ui-foot"><strong>兩把溫度計</strong><span class="ui-muted">・狀態以 ETF 為準</span></p>
      <List tags testid="wind-thermos">
        <Row label={`ETF ${st.etf}`} sub={`近 12 個月 ${fmtPct(st.r['12'])}・大盤 ${fmtPct(tw.market.r['12'])}`} tag={<WindTag state={st.raw_state ?? st.state} />} />
        {st.basket ? (
          <Row label={<Term id="feature_basket">特徵籃子</Term>} sub={`延伸做法・${st.basket.n} 檔等權・近 12 個月 ${fmtPct(st.basket.r['12'])}`} tag={<WindTag state={st.basket.state} />} testid="wind-basket" />
        ) : <Row label={<Term id="feature_basket">特徵籃子</Term>} sub="資料不足：財報或價格的歷史還不夠長" tag={<Tag>資料不足</Tag>} />}
      </List>
      {st.basket?.rule ? <p class="ds-line">籃子的規則：{st.basket.rule}</p> : null}
      <p class="wind-pile-h ui-foot"><strong>這檔 ETF</strong><span class="ui-muted">・先看編製規則，不要只看名字</span></p>
      <List testid="wind-etf-info">
        <Row label="追蹤指數" subWide sub={info?.index ?? st.index ?? '資料不足'} />
        <Row label="選股條件" subWide sub={info?.rule ?? '資料不足：還沒有整理這檔的編製規則'} />
        <Row label="混了哪些條件" subWide sub={info?.mix ?? st.mix ?? '—'} />
        <Row label="掛牌日" value={listed ? `${listed.slice(0, 4)}/${md(listed)}` : '資料不足'} />
      </List>
      <List testid="wind-style-periods">
        {tw.months.map((m) => (
          <Row key={m} label={`近 ${m} 個月`} value={pct(st.r[String(m)])} value2={`大盤 ${fmtPct(tw.market.r[String(m)])}`} />
        ))}
        {st.alt ? <Row label={`${st.alt.code} ${st.alt.name}`} sub="同一格的另一檔（只對照）" value={pct(st.alt.r['12'])} value2="近 12 個月" /> : null}
      </List>
      <Checks t={st} raw={st.raw_state ?? null} />
      {st.weights ? (
        <List>
          <Row label="超配的類股" subWide sub={ow.length ? ow.map((o) => `${o.s} ${signed(o.d, 0)}${o.state ? `（${WIND_TEXT[o.state]}）` : ''}`).join('、') : '沒有超配 1 個百分點以上的類股'} />
          {un ? <Row label="低配最多的類股" subWide sub={`${un.s} ${signed(un.d, 0)}${un.state ? `（${WIND_TEXT[un.state]}）` : ''}`} /> : null}
        </List>
      ) : null}
      {st.note ? <p class="ds-line">{st.note}。</p> : null}
      {cs.length ? (
        <>
          <p class="ds-line" data-testid="wind-style-examples">例：{examples(cs, nameOf)}（依 ETF 權重；依規則產生，非推薦）</p>
          <Button variant="fill" block href={pickHref('style', st.key)} testid="wind-style-pick">看這一類的股票（{cs.length} 檔）</Button>
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- 類股

function SectorSection({ tw, rows, nameOf, led, tail }: { tw: Tailwind; rows: TagRow[]; nameOf: (c: string) => string; led: number; tail: number }) {
  const [sel, setSel] = useState<string | null>(null);
  const rm = tw.market.r['12'];
  const scale = barScale(tw.sectors.map((s) => s.r['12']), rm);
  const item = (s: WindSector): PileItem => ({
    key: s.key, name: s.key, r: s.r['12'] ?? null, rm, dot: s.ex_top?.r12 ?? null,
    sub: [dominated(s, tw) ? `${s.top!.name} ${fmtNum(s.top!.w, 0)}%` : `${s.n} 家`, whyText(s.why)].filter(Boolean).join('・'),
    label: `${s.key} ${fmtPct(s.r['12'])}，${stateText(s.state, s.why)}${s.ex_top?.r12 !== null && s.ex_top?.r12 !== undefined ? `，排除最大權值股後 ${fmtPct(s.ex_top.r12)}` : ''}`,
  });
  const inPile = (k: WindState) => tw.sectors.filter((s) => s.state === k && !ledTail(s)).map(item);
  const piles: Pile[] = [
    { key: 'tail', title: '順風', note: WIND_USE.tail, items: tw.sectors.filter(countsAsTail).map(item), always: true, fold: 12 },
    { key: 'led', title: '權值股帶動', note: '不計入順風：類股的狀態反映的是那一家公司', items: tw.sectors.filter(ledTail).map(item), fold: 12 },
    { key: 'neutral', title: '中性', note: WIND_USE.neutral, items: inPile('neutral'), always: true },
    { key: 'head', title: '逆風', note: WIND_USE.head, items: inPile('head'), always: true },
  ];
  const sec = sel ? tw.sectors.find((s) => s.key === sel) ?? null : null;
  return (
    <Section title="類股" testid="wind-sectors" aside="12 個月含息報酬"
      info={<>
        <p>類股跟風格都在報酬的第二層：類股按公司做什麼生意分，風格按股票的特徵分。台股沒有對應 11 個類股的 ETF，改用證交所的類股報酬指數（含息），規則跟風格完全一樣（方法來源：第 3 則）。</p>
        <p>每個類股有兩個數字：類股報酬指數（橫條），與排除最大權值股的等權籃子（圓點；至少 5 家）。兩個數字各自分一次狀態，狀態不同就標「權值股帶動」，不計入順風數——這種類股的狀態反映的是那一家公司，不是那一類。</p>
        <p>報酬太高的類股，橫條畫到最右邊為止（數字照實寫），否則其他列會擠在一起。</p>
        <p>類股是最粗的分法，用來看風向；量單一公司的報酬，尺要換成更貼近業務的同業籃子（⑤ 拆解）。「勝率高的區域」指的是研究時間的勝率，不保證挑中的那一家會漲。{RULE_NOTE}。</p>
      </>}>
      <Conclusion testid="wind-sector-concl">順風 {tail} 個{led ? `（另有 ${led} 個由單一權值股帶動）` : ''}</Conclusion>
      <Legend rm={rm} dot="排除最大權值股" />
      <Piles piles={piles} scale={scale} kind="sector" onOpen={setSel} />
      <p class="ds-line">名稱下方：最大權值股與占比（{fmtNum(tw.top_weight_warn, 0)}% 以上才列），其餘是家數。{RULE_NOTE}。</p>
      <Sheet open={!!sec} onClose={() => setSel(null)} title={sec ? sec.key : ''}>
        {sec ? <SectorDetail s={sec} tw={tw} rows={rows} nameOf={nameOf} /> : null}
      </Sheet>
    </Section>
  );
}

function SectorDetail({ s, tw, rows, nameOf }: { s: WindSector; tw: Tailwind; rows: TagRow[]; nameOf: (c: string) => string }) {
  const cs = sectorCandidates(tw, rows, s.key);
  const ex = s.ex_top?.r12;
  const exState = s.ex_top?.state !== undefined ? s.ex_top.state : ex !== null && ex !== undefined ? windState(ex, tw.market.r['12']) : null;
  return (
    <div data-testid="wind-sector-detail">
      <List>
        <Row label="狀態" subWide
          sub={s.led ? `兩個數字的狀態不同：權值股帶動，不計入順風數。${RULE_NOTE}` : s.state ? `${WIND_MEANING[s.state]}。${RULE_NOTE}` : '還沒有足夠的資料'}
          value={<strong data-testid="wind-sector-state">{s.led ? <Term id="led_by_top">權值股帶動</Term> : stateText(s.state, s.why)}</strong>} />
      </List>
      <p class="wind-pile-h ui-foot"><strong>兩個數字</strong><span class="ui-muted">・近 12 個月，大盤 {fmtPct(tw.market.r['12'])}</span></p>
      <List tags testid="wind-sector-two">
        <Row label="類股報酬指數" sub={`${fmtPct(s.r['12'])}${s.rel_strong ? '・相對強勢但絕對為負' : ''}`} tag={<WindTag state={s.raw_state ?? s.state} />} />
        {ex !== null && ex !== undefined
          ? <Row label="排除最大權值股" sub={`其餘 ${s.ex_top!.n} 家等權 ${fmtPct(ex)}`} tag={<WindTag state={exState} />} />
          : <Row label="排除最大權值股" sub="資料不足：其餘公司不到 5 家" tag={<Tag>資料不足</Tag>} />}
      </List>
      <List>
        {tw.months.map((m) => (
          <Row key={m} label={`近 ${m} 個月`} value={pct(s.r[String(m)])} value2={`大盤 ${fmtPct(tw.market.r[String(m)])}`} />
        ))}
        {s.top ? <Row label="最大權值股" sub={`占這個類股的市值 ${fmtNum(s.top.w, 0)}%`} value={s.top.name} href={`#/stock/${s.top.code}`} /> : null}
        {s.w !== null ? <Row label="占大盤（上市）" value={<Num v={s.w} digits={s.w < 1 ? 1 : 0} unit="%" />} /> : null}
      </List>
      <Checks t={s} raw={s.raw_state ?? null} />
      <p class="ds-line">指數：{s.index}（證交所，含息）。</p>
      {cs.length ? (
        <>
          <p class="ds-line" data-testid="wind-sector-examples">例：{examples(cs, nameOf)}（依市值；依規則產生，非推薦）</p>
          <Button variant="fill" block href={pickHref('sector', s.key)} testid="wind-sector-pick">看這個類股的股票（{cs.length} 檔）</Button>
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- 順風的類股之間

const groupKey = (g: string[]) => [...g].sort().join('｜');

/** 順風類股之間是不是同一陣風：月報酬相關高的歸成一組；每組一個手填欄「共同的驅動變數」（只能使用者填） */
function GroupSection({ tw, drivers }: { tw: Tailwind; drivers: Record<string, string> }) {
  const [edit, setEdit] = useState<string[] | null>(null);
  const [text, setText] = useState('');
  const groups = tw.sector_groups?.groups ?? [];
  const pairs = tw.sector_groups?.pairs ?? [];
  const tails = tw.sectors.filter(countsAsTail);
  if (tails.length < 2) return null;
  const openEdit = (g: string[]) => { setText(drivers[groupKey(g)] ?? ''); setEdit(g); };
  const save = () => {
    if (!edit) return;
    const k = groupKey(edit);
    void updateResearch((s) => ({ ...s, drivers: { ...s.drivers, [k]: text.trim() } }));
    setEdit(null);
  };
  return (
    <Section title="順風的類股之間" testid="wind-groups"
      info={<>
        <p>順風的類股常常不只一個，而且多半是同一個故事在推。這裡把順風類股兩兩比較近 12 個月的月報酬，相關係數 ≥ {fmtNum(tw.same_wind_corr, 1)} 的歸成一組。</p>
        <p>統計上同步只是線索。要算判斷，得說得出共同的驅動變數：這幾個類股的收入，是不是最終來自同一群客戶的同一筆支出。每一組有一個欄位讓你自己寫；沒寫的時候會標「僅統計相關，尚未說明共同來源」。這一欄系統不會代寫。</p>
      </>}>
      <Conclusion>{groups.length ? `${groups.length} 組的月報酬高度同步` : '沒有高度同步的組合'}</Conclusion>
      {groups.length ? (
        <List chev testid="wind-group-rows">
          {groups.map((g) => {
            const d = drivers[groupKey(g)];
            return <Row key={groupKey(g)} label={g.join('、')} subWide sub={d ? `共同的驅動變數：${d}` : '僅統計相關，尚未說明共同來源'} onClick={() => openEdit(g)} testid={`wind-group-${groupKey(g)}`} />;
          })}
        </List>
      ) : <p class="ds-line">順風的類股兩兩的月報酬相關都低於 {fmtNum(tw.same_wind_corr, 1)}。</p>}
      {pairs.length ? <p class="ds-line">相關係數：{pairs.slice(0, 6).map((p) => `${p.a}×${p.b} ${fmtNum(p.corr, 2)}`).join('、')}。</p> : null}
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit ? edit.join('、') : ''}>
        <div data-testid="wind-group-sheet">
          <label class="field"><span>共同的驅動變數（自己寫一句）</span>
            <textarea rows={3} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} data-testid="wind-group-text" data-autofocus />
          </label>
          <p class="ds-line">例：兩個類股的訂單是不是都來自同一類客戶的資本支出。說不出來就留空，維持「僅統計相關」。</p>
          <Button variant="fill" block onClick={save} testid="wind-group-save">儲存</Button>
        </div>
      </Sheet>
    </Section>
  );
}

// ---------------------------------------------------------------- 風格與類股是不是同一陣風

function SameWindSection({ tw, weakShare }: { tw: Tailwind; weakShare: number }) {
  const [all, setAll] = useState(false);
  const withW = tw.styles.filter((s) => s.weights && s.weights.rows.length);
  const tails = withW.filter((s) => s.state === 'tail');
  const rest = withW.filter((s) => s.state !== 'tail');
  const shown = all || !tails.length ? withW : tails;
  const date = withW[0]?.weights?.date;
  const view = (s: WindStyle) => {
    const ow = overweights(s, tw);
    const lead = s.lead ?? (typeof s.r['12'] === 'number' && typeof tw.market.r['12'] === 'number' ? (s.r['12'] as number) - (tw.market.r['12'] as number) : null);
    return { ow, lead, o: overlapOf(ow, s.weights?.alloc, lead, weakShare) };
  };
  const hits = tails.filter((s) => view(s).o.sectors.length);
  return (
    <Section title="風格與類股的重疊" testid="wind-same" aside={date ? `持股 ${md(date)}` : undefined}
      info={<>
        <p>風格順風和類股順風常常是同一陣風：風格 ETF 如果多配了某個類股，而那個類股剛好在漲，風格領先大盤的那一段有一部分就是類股在推。兩邊各做一次檢查，結論不能相加。</p>
        <p>做法：把風格 ETF 的類股權重（投信公布的持股）跟大盤並排，列出超配最多的三個類股，對照各自的狀態。超配的前三名裡有順風類股 → 寫「與某類股有重疊，不能相加」。</p>
        <p>配置貢獻＝每個類股的（ETF 權重 − 大盤權重）×（類股報酬 − 大盤報酬）加總。它占風格領先幅度的 {fmtNum(weakShare * 100, 0)}% 以上時，寫「風格這一軸偏弱，領先幾乎都來自類股配置」（這個比例是實作預設，可在設定調整）。</p>
        <p>限制：權重是現在的、報酬是過去 12 個月的，中間權重會變；ETF 在類股裡挑到比較好的公司，算在「其他」。它適合回答「大概多少」。數字都是百分點。</p>
      </>}>
      <Conclusion>
        {!withW.length ? '持股資料累積中（每週更新一次）'
          : hits.length ? `${hits.map((s) => s.label).join('、')}的順風與類股有重疊` : tails.length ? '順風的風格沒有超配順風的類股' : '沒有順風的風格'}
      </Conclusion>
      {withW.length ? (
        <List tags testid="wind-same-rows">
          {shown.map((s) => {
            const { ow, lead, o } = view(s);
            const alloc = s.weights?.alloc ?? null;
            return (
              <Row key={s.key} label={<>{s.label}<span class="ui-muted"> {s.etf}</span></>} subWide testid={`wind-same-${s.key}`}
                tag={s.state === 'tail' ? <Tag tone={o.sectors.length ? 'strong' : 'neutral'}>{sameWindLabel(o.sectors.length > 0)}</Tag> : <span />}
                sub={<span class="wind-lines">
                  <span>超配前三：{ow.length ? ow.map((x) => `${x.s} ${signed(x.d, 0)}${x.state ? `（${WIND_TEXT[x.state]}）` : ''}`).join('、') : '沒有'}</span>
                  {lead !== null && alloc !== null ? <span>領先大盤 {signed(lead * 100, 1)}・配置貢獻 {signed(alloc * 100, 1)}{/* 領先幅度很小或方向相反時，占比沒有意義（會出現 −2,381%） */ o.share !== null && o.share >= 0 && o.share <= 3 ? `（占 ${fmtNum(o.share * 100, 0)}%）` : ''}</span> : null}
                  {s.state === 'tail' && o.sectors.length ? <span>與{o.sectors.join('、')}有重疊，不能相加</span> : null}
                  {s.state === 'tail' && o.weak ? <span>風格這一軸偏弱，領先幾乎都來自類股配置</span> : null}
                </span>} />
            );
          })}
        </List>
      ) : <List><Row label="還沒有風格 ETF 的持股" subWide sub="投信公布的申購買回清單，每週抓一次；有資料後自動顯示" /></List>}
      {tails.length && rest.length ? (
        <button type="button" class="text-btn" onClick={() => setAll(!all)} data-testid="wind-same-more">{all ? '只看順風的風格' : `顯示其餘 ${rest.length} 種風格`}</button>
      ) : null}
      <p class="ds-line">權重是現在的、報酬是過去 12 個月的；只回答「大概多少」。{RULE_NOTE}。</p>
    </Section>
  );
}

// ---------------------------------------------------------------- 下一步：找股票

/** 從順風的類型直接列出幾檔例子，點進去到「找股票」（課程單元 2：從順風的類型找名單） */
function NextSection({ tw, rows, nameOf }: { tw: Tailwind; rows: TagRow[]; nameOf: (c: string) => string }) {
  const [more, setMore] = useState(false);
  const styles = tw.styles.filter((s) => s.state === 'tail');
  const sectors = byState(tw.sectors.filter(countsAsTail)).tail;
  const shown = more ? sectors : sectors.slice(0, 3);
  return (
    <Section title="下一步：找公司" testid="wind-next"
      info={<>
        <p>名單優先從兩個圈的交集找：你看得懂的公司（能力圈），以及目前順風的類型（單元 2）。做法是打開順風類型的清單，圈出落在能力圈裡的公司；本來就想研究的公司，查它屬於哪一類。</p>
        <p>風格的清單＝那一檔風格 ETF 的持股（可以再加上特徵也屬於這一類的公司）；類股的清單＝同產業的公司。例子依 ETF 權重或市值排列，是依規則產生的，不是推薦。</p>
        <p>順風只說明這一類過去 12 個月被市場獎勵，用來排研究時間的先後；現在貴不貴、公司好不好，要另外研究。</p>
      </>}>
      <Conclusion>{styles.length || sectors.length ? '從順風的類型裡，挑看得懂的公司' : '目前沒有順風的類型'}</Conclusion>
      <List chev testid="wind-next-rows">
        {styles.map((s) => {
          const cs = styleCandidates(tw, rows, s.key);
          return <Row key={s.key} label={<>{s.label}<span class="ui-muted"> 風格・{s.etf} 持股 {cs.length} 檔</span></>} subWide sub={cs.length ? `例：${examples(cs, nameOf)}` : '清單累積中'} href={pickHref('style', s.key)} testid={`wind-next-style-${s.key}`} />;
        })}
        {shown.map((s) => {
          const cs = sectorCandidates(tw, rows, s.key);
          return <Row key={s.key} label={<>{s.key}<span class="ui-muted"> 類股・{cs.length} 檔</span></>} subWide sub={cs.length ? `例：${examples(cs, nameOf)}` : '清單累積中'} href={pickHref('sector', s.key)} testid={`wind-next-sector-${s.key}`} />;
        })}
      </List>
      {sectors.length > 3 ? (
        <button type="button" class="text-btn" onClick={() => setMore(!more)} data-testid="wind-next-more">{more ? '只看前 3 個類股' : `顯示全部 ${sectors.length} 個順風類股`}</button>
      ) : null}
      <List chev>
        <Row label="優勢池" subWide sub="名單上每一家：風格與類股各是什麼狀態" href="#/explore/attribution?seg=pool" testid="wind-next-list" />
      </List>
      <p class="ds-line">例子依 ETF 權重或市值排列。依規則產生，非推薦。</p>
    </Section>
  );
}

// ---------------------------------------------------------------- 更多（收起來的三件事）

function MoreSection({ tw, f }: { tw: Tailwind; f: AttrFactors }) {
  const [open, setOpen] = useState<'limits' | 'try' | 'factor' | null>(null);
  return (
    <Section title="更多" testid="wind-more">
      <List chev>
        <Row label="這個檢查不做的事" sub="不預測、不當進場時機" onClick={() => setOpen('limits')} testid="wind-more-limits" />
        <Row label="自己算一次" sub="其他市場：填兩個數字" onClick={() => setOpen('try')} testid="wind-more-try" />
        <Row label="對照：多空因子" sub="自建的學術版因子" onClick={() => setOpen('factor')} testid="wind-more-factor" />
      </List>
      <Sheet open={open === 'limits'} onClose={() => setOpen(null)} title="這個檢查不做的事">
        <div data-testid="wind-limits">
          <List>
            <Row label="不預測下一個順風的類型" subWide sub="風向會同時反轉；檢查只說現在的狀態" />
            <Row label="不因為逆風就把一整類丟掉" subWide sub="逆風的類型可以研究：先假設市場知道一些你不知道的事，論述要求更高" />
            <Row label="不當進場時機" subWide sub="順風代表過去 12 個月漲得多；現在貴不貴是估值的問題" />
            <Row label="不把市場的說法當已知" subWide sub="類股漲了一定有一套解釋，多半是漲了以後才出現；寫下來當成要驗證的假設" />
          </List>
          <div class="ui-prose">
            <p>因子過去一年賺錢，接下來的平均表現比較好（Ehsani & Linnainmaa 2022）；同一份研究裡，有用的是「避開過去一年賠錢的因子」，完整的多空擇時並沒有贏過放著不動。所以這裡只拿它排研究的優先順序。</p>
            <p>產業也有動能（Moskowitz & Grinblatt 1999），但有一大部分可以用因子動能解釋：一個產業的公司常常共用同一種特徵。景氣循環推類股輪動的說法多半是事後才對得上。</p>
            <p>研究的樣本是美國與已開發市場的多空因子組合，不是台股的作多 ETF；歷史統計不代表未來報酬。</p>
          </div>
        </div>
      </Sheet>
      <Sheet open={open === 'try'} onClose={() => setOpen(null)} title="自己算一次">
        <TryIt near={tw.near_pp} />
      </Sheet>
      <Sheet open={open === 'factor'} onClose={() => setOpen(null)} title="對照：多空因子" detent="full">
        <FactorReference f={f} />
      </Sheet>
    </Section>
  );
}

// ---------------------------------------------------------------- 自己算一次

function TryIt({ near }: { near: number }) {
  const [a, setA] = useState('24');
  const [b, setB] = useState('20');
  const num = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v) / 100);
  const st = windState(num(a), num(b), near);
  return (
    <div data-testid="wind-try">
      <Card>
        <div class="wind-try">
          <label class="field"><span>這一類 12 個月（%）</span><input type="number" inputMode="decimal" value={a} onInput={(e) => setA((e.target as HTMLInputElement).value)} data-testid="wind-try-a" /></label>
          <label class="field"><span>同期大盤（%）</span><input type="number" inputMode="decimal" value={b} onInput={(e) => setB((e.target as HTMLInputElement).value)} data-testid="wind-try-b" /></label>
        </div>
        <p class="wind-try-out" data-testid="wind-try-out" role="status">{st ? <><strong>{WIND_TEXT[st]}</strong>：{WIND_MEANING[st]}</> : '填入兩個數字'}</p>
      </Card>
      <p class="ds-line">其他市場（例如美股）可以自己查：到 ETF 發行商的網站查風格 ETF 或類股 ETF 過去 12 個月的含息報酬，再查同一個市場的大盤，兩個數字填進來。六個數字要用同一段期間；美股的跟美股大盤比，全球的跟全球大盤比。</p>
    </div>
  );
}

// ---------------------------------------------------------------- 對照：多空因子

function FactorReference({ f }: { f: AttrFactors }) {
  const [sel, setSel] = useState<AttrFactorKey>('umd');
  const trends = FACTOR_KEYS.map((k) => factorTrend(f, k));
  const max = Math.max(0.01, ...trends.map((t) => Math.abs(t.r12 ?? 0)));
  const up = trends.filter((t) => t.tailwind === true).map((t) => FACTOR_SHORT[t.key]);
  const down = trends.filter((t) => t.tailwind === false).map((t) => FACTOR_SHORT[t.key]);
  // 用詞跟風格、類股一致：近 12 個月為正＝順風、為負＝逆風（多空組合沒有大盤那一層，所以沒有中性）
  const vm = factorCorr(f, 'hml', 'umd');
  const last24 = f.months.slice(-24);
  const off = f.months.length - last24.length;
  const cur = trends.find((t) => t.key === sel);
  return (
    <>
      <Section title="對照：多空因子" testid="attr-trends" aside={f.months[f.months.length - 1]}
        info={<>
          <p>學術上的因子是多空組合：每月底依特徵把股票分組，高特徵那一籃的報酬減掉低特徵那一籃。大盤的漲跌在一多一空之間抵消，剩下的才是特徵本身的報酬。這是本工具用台股公開資料自建的版本，查不到、也沒有對應的商品。</p>
          <p>風格 ETF 只有作多的那一半，所以要多問「有沒有贏過大盤」；這裡已經沒有大盤，只看自己近 12 個月是正是負（Ehsani & Linnainmaa 2022 的自身趨勢）：為正＝順風、為負＝逆風，沒有中性。兩邊結論不同時，多半是 ETF 混了別的條件或多配了某個類股。</p>
          <p>一個因子連續落後兩三年，不能直接解讀成它消失了。價值與動能長期負相關、可以互補，但這個相關會跟著價值因子自己的狀態改變。</p>
        </>}>
        <Conclusion>{up.length ? `順風：${up.join('、')}` : '沒有順風的因子'}{down.length ? `・逆風：${down.join('、')}` : ''}</Conclusion>
        <List class="attr-bars" testid="attr-trend-rows">
          {trends.map((t) => (
            <BarRow key={t.key} name={FACTOR_SHORT[t.key]} sub={t.tailwind === null ? '資料不足' : t.tailwind ? '順風' : '逆風'}
              bar={{ kind: 'diverging', value: t.r12, max }} value={pct(t.r12)}
              valueSub={<>3 月 {pct(t.r3)}</>} onClick={() => setSel(t.key)}
              label={`${FACTOR_SHORT[t.key]} 近 12 個月 ${fmtPct(t.r12)}`} testid={`attr-trend-${t.key}`} />
          ))}
        </List>
        <p class="ds-line">數值為近 12 個月（多空組合）：為正＝順風、為負＝逆風。點一列看每個月的報酬。</p>
      </Section>
      <Section title={`${FACTOR_SHORT[sel]}因子`} testid="attr-factor-chart">
        <Conclusion>近 1 個月 {pct(cur?.r1)}・近 3 個月 {pct(cur?.r3)}・近 12 個月 {pct(cur?.r12)}</Conclusion>
        <p class="ds-line">{FACTOR_DEF[sel]}</p>
        <Card>
          <BarSeries label={`${FACTOR_SHORT[sel]}因子近 24 個月月報酬（%）`} dates={last24.map((m) => `${m}-01`)} signed words={['為正', '為負']} unit="%" height={130}
            dateFormat={(d) => d.slice(0, 7)}
            stacks={[{ id: sel, name: FACTOR_SHORT[sel], color: 'var(--up)', values: last24.map((_, i) => toPct(f.f[sel][off + i])) }]}
            format={(v) => fmtNum(v, 0)} />
        </Card>
        <p class="ds-line">資料起點 {f.start[sel] ?? '—'}；每月底依特徵把樣本股（期初近 60 日成交值最低的 {fmtNum(f.liquidity_pctile, 0)}% 不列入，約 {fmtNum(f.universe[f.universe.length - 1] ?? 0, 0)} 檔）以市值中位數 × 特徵 30／70 百分位分成 6 組，下個月等權報酬：高特徵兩組平均 − 低特徵兩組平均。</p>
        <List testid="attr-factor-corr">
          <Row label="價值與動能的相關" sub="月報酬；跨市場研究中兩者通常負相關" value={<Num v={vm} digits={2} />} />
        </List>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- 個股頁：兩個狀態

/** 個股拆解裡的「兩個狀態」：所屬風格 × 所屬類股、3×3 矩陣的位置、五種特徵 */
export function StockWindSection({ tw, s, code }: { tw: Tailwind; s: AttrStock; code: string }) {
  const sw = stockWind(tw, s);
  const rm = tw.market.r['12'];
  const list = stockStyles(tw, s);
  const cell = sw.cell ?? matrixCell(null, null);
  const styleLine = (): ComponentChildren => {
    if (!sw.style) return '五種特徵都不突出，也不在風格 ETF 的持股裡';
    const now = styleNow(sw.style, tw);
    return <>{sw.style.etf} {fmtPct(now.r)}・大盤 {fmtPct(now.rm)}{now.provisional ? '（未滿 12 個月）' : ''}</>;
  };
  return (
    <Section title="兩個狀態" testid="attr-wind-stock"
      info={<>
        <p>報酬的第二層有兩種分組：風格（股票的特徵）與類股（公司做什麼生意）。一家公司只在一個類股，但可以同時屬於幾種風格。先看這兩邊的風向，再看公司自己（單元 2、3）。</p>
        <p>順風＝那一類過去 12 個月自己賺錢且贏大盤；中性＝賺錢但輸大盤；逆風＝賠錢。風格看風格 ETF，類股看證交所類股報酬指數。</p>
        <p>兩邊都順風不等於兩份優勢：風格 ETF 如果超配這個類股，是同一陣風；沒有超配，是不同陣風。兩邊方向相反時（例如類股順風、風格逆風），類股的風可能幫不到它，因為市場在那個類股裡獎勵的是另一種特徵。</p>
        <p>看到一檔股票很強，先問它所屬的那一類是不是都很強；如果是，這份強勢屬於第二層，換一檔同類型的股票也拿得到。</p>
      </>}>
      <Conclusion>{cell ? cell.text : '沒有風格與類股的資料'}</Conclusion>
      <List tags testid="attr-wind-rows">
        <Row label={<>風格：{sw.style ? sw.style.label : '不突出'}</>} sub={styleLine()} tag={<WindTag state={sw.styleState} provisional={sw.provisional} />} />
        <Row label={<>類股：{sw.sector ? sw.sector.key : s.sector ?? '沒有類股指數'}</>}
          sub={sw.sector ? <>類股指數 {fmtPct(sw.sector.r['12'])}・大盤 {fmtPct(rm)}{sw.sector.ex_top ? `・排除最大權值股 ${fmtPct(sw.sector.ex_top.r12)}` : ''}</> : '這個產業沒有證交所的類股報酬指數'}
          tag={<WindTag state={sw.sectorState} />} />
        {sw.sameWind ? (
          <Row label="兩邊都順風" tag={<Tag tone={sw.sameWind.same ? 'strong' : 'neutral'}>{sameWindLabel(sw.sameWind.same)}</Tag>}
            sub={sw.sameWind.same ? `${sw.sameWind.etf} 超配這個類股 ${fmtNum(sw.sameWind.d, 0)} 個百分點，兩個順風有一部分重疊` : `${sw.sameWind.etf} 沒有超配這個類股（低配 ${fmtNum(Math.abs(sw.sameWind.d), 0)} 個百分點）`} />
        ) : null}
      </List>
      <p class="ds-line attr-layer">屬於哪幾種風格（特徵在樣本內的百分位）</p>
      <List tags testid="attr-style-rows">
        {list.map((x) => {
          const st = tw.styles.find((t) => t.key === x.key)!;
          return (
            <Row key={x.key} label={st.label} value={x.pct === null ? '—' : <Num v={x.pct} digits={0} />}
              sub={x.held !== null ? `在 ${st.etf} 持股裡（${fmtNum(x.held, 1)}%）` : st.char ?? undefined}
              tag={x.belongs ? <Tag tone="strong">{x.key === s.main ? '主要' : '屬於'}</Tag> : <span />} />
          );
        })}
      </List>
      <List chev>
        <Row label="風向" sub="五種風格與各類股目前的狀態" href={`#/explore/attribution?seg=wind&code=${encodeURIComponent(code)}`} testid="attr-to-wind" />
        {sw.sector ? <Row label={`${sw.sector.key}的股票`} sub="同一個類股裡，各檔的風格狀態" href={pickHref('sector', sw.sector.key)} testid="attr-to-sector" /> : null}
      </List>
    </Section>
  );
}
