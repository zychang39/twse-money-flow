/**
 * 探索 › 研究流程・第一階段（2026-10-27 報酬拆解；2026-11-19 順風選股；2026-12-10 改成分步的漏斗，DECISIONS #476；#/explore/attribution?seg=&code=）。
 * 方法來源：Freddy《法人級選股實戰》第 1–6 則（只取方法，說明自己寫）。先量後質：每一步的產出是「下一步要看誰」，不是結論。
 *   ① 風向（第 2、3 則）→ 本月的風格與類股狀態（月快照）
 *   ② 優勢池（第 2、3 則＋作業 1）→ 5–12 家、每家四欄寫完的名單
 *   ③ 排名（第 4 則＋作業 2）→ QMV 排名表，圈出 2–3 家（季快照）
 *   ④ 診斷（第 5 則）→ 每家一張 ROIC 診斷卡
 *   ⑤ 拆解（第 1 則）→ 這一檔的報酬有多少來自市場、多少來自它那一類、多少才跟這家公司有關
 *   ⑥ 成長（第 6 則）→ 價格的三層、三個成長率、三項判定（2026-12-27）
 * 上一步沒完成，下一步照樣可以進去，頂部多一行「還缺：…」。
 * 只呈現計算與證據；分數、狀態、判定都是依規則產生，只排研究順序，不是策略訊號。
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { TopBar } from '../components/Chrome';
import { BarRow } from '../components/BarRows';
import { ErrorState } from '../components/DataStatus';
import { Conclusion } from '../components/kit';
import { Sheet } from '../components/Sheet';
import { StockSearch } from '../components/StockSearch';
import { List, Num, PageTitle, Row, Section, Seg, Signed, Tag } from '../components/ui';
import { loadAttrFactors, loadAttrStock, loadAttrTags, loadAttrTailwind, loadResearchMetrics, loadSummary } from '../data/api';
import type { AttrFactors, AttrStock, Tailwind } from '../data/types';
import { useUser } from '../data/useUser';
import { useResearch } from '../db/research';
import { useAsync, useSegParam } from '../hooks';
import {
  ATTR_PERIODS, type AttrPeriod, STYLE_KEYS, STYLE_LABEL, annualAlpha, decompose, exposureText,
  periodRange, rulerFit, rulers, yearsToTell,
} from '../lib/attribution';
import { fmtNum } from '../lib/format';
import { metricRows, poolLack, poolViews } from '../lib/research/pool';
import { STEPS, type StepKey, monthOf, poolCheck2, progressOf, quarterOf } from '../lib/research/state';
import { barScale, tagRows } from '../lib/tailwind';
import { navigate, useRoute } from '../router';
import { StockWindSection, WindPane } from './AttributionWind';
import { DiagPane } from './research/Diag';
import { GrowthPane } from './research/Growth';
import { type PoolData, PoolPane } from './research/Pool';
import { RankPane } from './research/Rank';
import { RulesRow } from './research/Rules';
import '../styles/etf.css';
import '../styles/explore.css';
import '../styles/research.css';

const SEGS = STEPS.map((s) => [s.key, s.name] as const);
const pct = (v: number | null | undefined, d = 1) => <Signed v={v === null || v === undefined ? null : v * 100} digits={d} unit="%" />;
const DISCLAIMER = '只呈現計算與證據：分數、狀態、判定都是依規則產生，只排研究順序。ETF 與指數只是觀察與比較的溫度計；歷史統計不代表未來報酬。';

export default function Attribution() {
  const route = useRoute();
  const q = route.query.get('seg');
  // 預設「風向」；網址帶了 code（從個股頁或舊連結過來）而沒有指定分段 → 拆解
  const [seg0, setSeg] = useSegParam<StepKey>(STEPS.map((s) => s.key), route.query.get('code') ? 'stock' : 'wind', 'seg', 'research-seg');
  // 舊連結：seg=factor → 風向；seg=pick（找股票）→ 優勢池 › 找公司
  useEffect(() => {
    if (q !== 'pick') return;
    const qs = new URLSearchParams(route.query);
    qs.set('seg', 'pool'); qs.set('view', 'find');
    navigate(`${route.path}?${qs.toString()}`, true, 'none');
  }, [q]);
  const seg: StepKey = q === 'factor' ? 'wind' : q === 'pick' ? 'pool' : seg0;
  const factors = useAsync(loadAttrFactors, []);
  const wind = useAsync(loadAttrTailwind, []);
  const tags = useAsync(loadAttrTags, []);
  const mfile = useAsync(loadResearchMetrics, []);
  const research = useResearch();
  const f = factors.data ?? null;
  const tw = wind.data ?? null;
  const metrics = useMemo(() => metricRows(mfile.data), [mfile.data]);
  const tagList = useMemo(() => tagRows(tags.data), [tags.data]);
  const pool: PoolData | null = useMemo(() => (research && tw ? { research, tw, tags: tagList, metrics, views: poolViews(research, tw, tagList, metrics) } : null), [research, tw, tagList, metrics]);
  const chk = pool ? poolCheck2(pool.views) : null;
  const month = tw ? monthOf(tw.snapshot_date ?? tw.date) : null;
  // 季快照的期別：名單裡最新的財報期別；沒有財報資料時用資料日所在的季
  const quarter = pool ? [...pool.views.map((v) => metrics.get(v.entry.code)?.period).filter((x): x is string => !!x)].sort().pop() ?? (mfile.data?.date ? quarterOf(mfile.data.date) : null) : null;
  const prog = research ? progressOf(research, { month, quarter, poolDone: !!chk?.done, poolLack: chk ? poolLack(chk) : null }) : null;
  const step = STEPS.find((s) => s.key === seg)!;
  const lack = prog?.lacks[seg] ?? null;
  const noWind = wind.loading ? null : <p class="ds-line" data-testid="wind-empty">風向的資料累積中（下一次資料更新後出現）</p>;
  const waiting = !research || wind.loading ? null : noWind;
  return (
    <div class="page" data-testid="attr-page">
      <TopBar back="/explore" />
      <PageTitle title="Freddy 選股" sub="第一階段・先量後質：從風向到成長" />
      <ol class="rs-steps" aria-label="第一階段的進度" data-testid="rs-steps">
        {STEPS.map((s) => (
          <li key={s.key} class={`${prog?.done[s.key] ? 'done' : ''} ${prog?.next === s.key ? 'next' : ''}`} aria-current={seg === s.key ? 'step' : undefined}
            aria-label={`${s.n} ${s.name}${prog?.done[s.key] ? '：已完成' : prog?.next === s.key ? '：下一步' : ''}`} data-testid={`rs-step-${s.key}`}>
            <span class="rs-dot" aria-hidden="true">{prog?.done[s.key] ? '✓' : STEPS.indexOf(s) + 1}</span>
          </li>
        ))}
      </ol>
      <Seg options={SEGS} value={seg} onChange={setSeg} label="第一階段的六步" sticky testid="attr-seg" />
      <p class="ds-line rs-gives" data-testid="rs-gives">{step.n} 這一步交出：{step.gives}</p>
      {lack ? <p class="ds-line" data-testid="rs-lack">還缺：{lack}（照樣可以先往下看）</p> : null}
      {seg === 'stock' ? (
        factors.error ? <ErrorState error={factors.error} /> : !f && !factors.loading ? <p class="ds-line">資料累積中</p> : f ? <StockPane f={f} tw={tw} /> : null
      ) : seg === 'wind' ? (
        factors.error ? <ErrorState error={factors.error} /> : f && tw ? <WindPane f={f} tw={tw} /> : factors.loading ? null : noWind
      ) : !pool ? waiting
        : seg === 'pool' ? <PoolPane d={pool} />
          : seg === 'rank' ? <RankPane d={pool} file={mfile.data ?? null} quarter={quarter} />
            : seg === 'growth' ? <GrowthPane d={pool} code={route.query.get('code')} />
              : <DiagPane d={pool} code={route.query.get('code')} />}
      {research && seg !== 'stock' ? <div class="ui-sec"><RulesRow research={research} /></div> : null}
      <p class="ds-line">{DISCLAIMER}</p>
    </div>
  );
}

// ---------------------------------------------------------------- 個股拆解

export function StockPane({ f, tw }: { f: AttrFactors; tw: Tailwind | null }) {
  const route = useRoute();
  const user = useUser();
  const summary = useAsync(loadSummary, []);
  const [picking, setPicking] = useState(false);
  const code = route.query.get('code') ?? user?.watch[0]?.code ?? '2330';
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const pick = (c: string) => {
    const qs = new URLSearchParams(route.query);
    qs.set('code', c);
    navigate(`${route.path}?${qs.toString()}`, true, 'none');
    setPicking(false);
  };
  return (
    <div class="seg-pane" data-testid="attr-stock">
      <List chev>
        <Row label={<>{nameOf(code)}<span class="ui-muted"> {code}</span></>} sub="換一檔" onClick={() => setPicking(true)} testid="attr-pick" />
      </List>
      <Sheet open={picking} onClose={() => setPicking(false)} title="選一檔股票">
        <StockSearch rows={summary.data?.rows ?? []} onPick={(r) => pick(r.code)} autoFocus />
      </Sheet>
      <div class="mg-gap" />
      <AttrStockView f={f} tw={tw} code={code} nameOf={nameOf} />
    </div>
  );
}

/**
 * 個股頁 › 動能 › 報酬來源（#/stock/{code}/m/attribution；2026-10-27）：同一套個股拆解，不含換股；
 * 風向、找股票與換股留在探索 › 順風選股。
 */
export function StockAttribution({ code }: { code: string }) {
  const factors = useAsync(loadAttrFactors, []);
  const wind = useAsync(loadAttrTailwind, []);
  const summary = useAsync(loadSummary, []);
  const f = factors.data ?? null;
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  return (
    <div class="seg-pane" data-testid="attr-stock">
      {factors.error ? <ErrorState error={factors.error} /> : !f && !factors.loading ? <p class="ds-line">資料累積中</p>
        : f && !wind.loading ? <AttrStockView f={f} tw={wind.data ?? null} code={code} nameOf={nameOf} /> : null}
      <p class="ds-line">{DISCLAIMER}</p>
    </div>
  );
}

/** 持有了幾個月（含進場當月；至少 1）：進場日到資料的最後一個月 */
function heldMonths(openedAt: string | null, lastMonth: string | undefined): number | null {
  if (!openedAt || !lastMonth) return null;
  const n = (Number(lastMonth.slice(0, 4)) - Number(openedAt.slice(0, 4))) * 12 + (Number(lastMonth.slice(5, 7)) - Number(openedAt.slice(5, 7))) + 1;
  return Number.isFinite(n) ? Math.max(1, n) : null;
}

/** 期間切換 ＋ 個股拆解（探索頁與個股頁共用）。預設期間：持股用實際持有期間；其他用 1 年（記在網址 p；非持股另記在 attr-period） */
function AttrStockView({ f, tw, code, nameOf }: { f: AttrFactors; tw: Tailwind | null; code: string; nameOf: (c: string) => string }) {
  const user = useUser();
  const opened = (user?.trades ?? []).filter((t) => t.status === 'open' && t.code === code).map((t) => t.openedAt).sort()[0] ?? null;
  const held = heldMonths(opened, f.months[f.months.length - 1]);
  const options = held ? ([['hold', `持有 ${held} 個月`], ...ATTR_PERIODS] as const) : ATTR_PERIODS;
  const [period, setPeriod] = useSegParam<AttrPeriod | 'hold'>(options.map(([v]) => v), held ? 'hold' : '12', 'p', held ? undefined : 'attr-period');
  const months = period === 'hold' ? held ?? 12 : Number(period);
  const s = useAsync(() => loadAttrStock(code), [code]);
  const idx = useMemo(() => periodRange(f, months), [f, months]);
  const from = idx.length ? f.months[idx[0]] : null;
  const to = idx.length ? f.months[idx[idx.length - 1]] : null;
  return (
    <>
      <Seg options={options} value={period} onChange={setPeriod} label="期間" testid="attr-period" />
      <p class="ds-line" data-testid="attr-range">
        {from && to ? `${from}～${to}${f.partial ? '（最後一個月到最新交易日）' : ''}` : ''}
        {period === 'hold' ? '・預設用實際持有的期間' : ''}
        {months < 3 ? '・期間太短，差距多半是消息與情緒' : ''}
      </p>
      {s.error ? <ErrorState error={s.error} /> : s.data === null && !s.loading ? (
        <p class="ds-line">這一檔沒有報酬拆解（只算普通股；上市未滿 24 個月或成交太少時無法估計）</p>
      ) : s.data ? <StockBody f={f} tw={tw} s={s.data} idx={idx} nameOf={nameOf} code={code} /> : null}
    </>
  );
}

function StockBody({ f, tw, s, idx, nameOf, code }: { f: AttrFactors; tw: Tailwind | null; s: AttrStock; idx: number[]; nameOf: (c: string) => string; code: string }) {
  const r = rulers(f, s, tw, idx);
  const d = decompose(f, s, tw, idx);
  const lead = (b: number | null) => (r.stock !== null && b !== null ? r.stock - b : null);
  // 跟順風檢查同一種畫法：橫條從 0 畫到那把尺的報酬，虛線是這一檔的報酬（誰超過這一檔一眼看得出來）
  const scale = barScale([r.stock, r.market, r.sector, r.peer, r.style], r.stock);
  const rb = (v: number | null) => ({ kind: 'wind' as const, value: v, market: r.stock, x: scale.x, over: scale.over });
  const diff = (b: number | null) => { const d = lead(b); return d === null ? undefined : `差 ${d >= 0 ? '+' : '−'}${fmtNum(Math.abs(d * 100), 1)}`; };
  return (
    <>
      <Section title="三把尺" testid="attr-rulers"
        info={<>
          <p>同一筆報酬，換一把尺量，結論就不一樣。三把尺依序用下來，量到最後還剩下的，才是跟「這家公司」有關的報酬。</p>
          <p>第一把：大盤（發行量加權股價報酬指數，含息）。第二把：同產業——類股報酬指數是最粗的尺，用來看風向；同業籃子是更貼近業務的細尺（扣掉大盤後股價最常一起動的 5～10 家、等權、不含自己），量 Alpha 用它。第三把：風格 ETF（這一檔最突出的那一種特徵）。</p>
          <p>尺越細，公司自己的部分越少：用類股當尺領先一大段，換成同業籃子常常只剩一半，差掉的是整個次產業一起漲的部分。兩把尺回答不同的問題，不是哪一把錯了。</p>
          <p>先選好尺再量，之後固定用同一把；期間用實際持有的期間，至少幾個季度。台股的類股指數常被單一權值股主導，解讀要打折。</p>
        </>}>
        <Conclusion>{r.peer !== null ? leadText('同業籃子', lead(r.peer)) : r.market !== null ? leadText('大盤', lead(r.market)) : '資料不足'}</Conclusion>
        <p class="wind-legend ui-foot ui-muted" data-testid="attr-ruler-legend">
          <span><i class="wk wk-zero" aria-hidden="true" />0%</span>
          <span><i class="wk wk-mkt" aria-hidden="true" />這一檔 {fmtPct(r.stock)}</span>
        </p>
        <List class="attr-bars wind-bars" testid="attr-ruler-rows">
          <BarRow name="這一檔" bar={rb(r.stock)} value={pct(r.stock)} label={`這一檔 ${fmtPct(r.stock)}`} />
          <BarRow name="大盤" sub="報酬指數" bar={rb(r.market)} value={pct(r.market)} valueSub={diff(r.market)} label={`大盤 ${fmtPct(r.market)}`} />
          {r.sectorLabel ? <BarRow name="類股" sub={r.sectorLabel} bar={rb(r.sector)} value={pct(r.sector)} valueSub={diff(r.sector)} label={`類股 ${r.sectorLabel} ${fmtPct(r.sector)}`} testid="attr-ruler-sector" /> : null}
          <BarRow name="同業籃子" sub={s.peers ? `${s.peers.codes.length} 家` : '不足'} bar={rb(r.peer)} value={pct(r.peer)} valueSub={diff(r.peer)} label={`同業籃子 ${fmtPct(r.peer)}`} />
          {r.styleKey ? <BarRow name="風格 ETF" sub={`${STYLE_LABEL[r.styleKey]} ${r.styleEtf}`} bar={rb(r.style)} value={pct(r.style)} valueSub={diff(r.style)} label={`風格 ETF ${STYLE_LABEL[r.styleKey]} ${fmtPct(r.style)}`} testid="attr-ruler-style" /> : null}
        </List>
        <p class="ds-line">虛線＝這一檔。橫條超過虛線的尺，這一檔落後它；第二行是差幾個百分點。尺是近似：類股的報酬裡同時有市場與產業兩個成分。</p>
      </Section>

      {tw ? <StockWindSection tw={tw} s={s} code={code} /> : null}

      <PeerSection s={s} nameOf={nameOf} />
      <Advanced f={f} tw={tw} s={s} d={d} />
    </>
  );
}

/** 殘差的顯著性：｜t｜< 2 → 統計上與 0 無法區分 */
export function alphaNote(t: number | null | undefined): string {
  if (t === null || t === undefined || !Number.isFinite(t)) return 't 值資料不足';
  return `t 值 ${fmtNum(t, 1)}，${Math.abs(t) < 2 ? '｜t｜< 2：統計上與 0 無法區分' : '｜t｜≥ 2：統計上顯著，仍可能是運氣'}`;
}

/** 無風險利率的來源一句話（照期間天數折算；抓不到利率時退回固定假設並標示） */
export function rfText(f: AttrFactors): string {
  const src = f.rf_source;
  if (src && src.kind !== 'fixed') return `無風險利率：${src.series ?? '央行貨幣市場利率'}${src.month ? `（${src.month}）` : ''}年率 ${fmtNum((src.annual ?? 0) * 100, 2)}%，照各月天數折算`;
  return `無風險利率：固定假設年率 ${fmtNum(f.rf_annual * 100, 1)}%（央行利率資料未取得）`;
}

/**
 * 進階：迴歸拆解（三層拆解、模型與 Alpha、曝險、能力或運氣）。預設收合：單一年度、單一個股的殘差分不出能力與運氣，
 * 殘差的大小又取決於模型，所以標題只寫中性的描述，並把顯著性放在同一行。
 */
function Advanced({ f, tw, s, d }: { f: AttrFactors; tw: Tailwind | null; s: AttrStock; d: ReturnType<typeof decompose> }) {
  const [open, setOpen] = useState(false);
  const model = s.full && s.full.alpha !== null ? s.full : s.capm;
  const n = s.capm?.n ?? 0;
  return (
    <>
      <Section title="進階：迴歸拆解" testid="attr-advanced"
        info={<>
          <p>把報酬拆成市場、因子與產業、剩下的三層，需要先用迴歸估計這一檔對各把尺的敏感度（方法來源：第 1 則的進階試算）。它比三把尺多了很多假設：Beta 隨期間與基準變動、因子不同剩下的就不同，所以預設收合。</p>
          <p>剩下的那一塊（常被叫做 Alpha）可以是負的；它的大小取決於模型裡放了哪些因子。單一年度、單一檔股票的殘差，統計上分不出能力和運氣：t 值的絕對值小於 2，就當成與 0 無法區分。</p>
          <p>無風險利率用央行公布的貨幣市場利率（國庫券或商業本票次級市場），照期間的天數折算；抓不到時退回固定假設並標示。</p>
        </>}>
        <Conclusion testid="attr-adv-concl">{d ? <>扣掉市場與因子後剩 {pct(d.alpha)}（{alphaNote(model?.alpha_t)}）</> : `估計 Beta 需要至少 ${f.min_months} 個月的資料`}</Conclusion>
        <p class="ds-line" data-testid="attr-beta-note">β {fmtNum(s.capm?.b.mkt ?? null, 2)}：{s.window ? `${s.window[0]}～${s.window[1]} 的月報酬` : '—'}，{n} 個月{n < 24 ? '（樣本不足：少於 24 個月）' : ''}。</p>
        {s.dropped.length ? <p class="ds-line" data-testid="attr-dropped">掛牌太短、沒有放進模型的 ETF：{s.dropped.map((k) => `${STYLE_LABEL[k]}${tw?.styles.find((x) => x.key === k)?.etf ? `（${tw.styles.find((x) => x.key === k)!.etf}）` : ''}`).join('、')}。</p> : null}
        <p class="ds-line" data-testid="attr-rf">{rfText(f)}。</p>
        <button type="button" class="text-btn" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="attr-adv-toggle">{open ? '收合迴歸拆解' : '展開三層拆解、模型與曝險'}</button>
      </Section>
      {open ? (
        <>
          {d ? <Layers f={f} tw={tw} s={s} d={d} /> : null}
          {s.capm ? <Models s={s} tw={tw} /> : null}
          {s.capm ? <Exposures s={s} tw={tw} /> : null}
          {s.capm ? <Luck s={s} /> : null}
        </>
      ) : null}
    </>
  );
}

function Models({ s, tw }: { s: AttrStock; tw: Tailwind | null }) {
  if (!s.capm) return null;
  return (
    <Section title="模型與 Alpha" testid="attr-models"
      info={<>
        <p>Alpha 是相對於模型定義的：模型裡放進越多因子，剩下能叫 Alpha 的就越少（Jensen 1968、Carhart 1997、Frazzini 等 2018〈Buffett's Alpha〉）。它可以是負的。</p>
        <p>月 Alpha × 12 為年化；t 值的絕對值 ≥ 2 大約是統計上顯著。CAPM 的 R²＝大盤能解釋的月報酬變動比例；加上同業與風格 ETF 那一列的 R² 用的是週報酬（曝險是用週報酬估的）。</p>
      </>}>
      <Conclusion>{s.full && s.full.alpha !== null ? <>加入同業與風格 ETF 後，年化由 {pct(annualAlpha(s.capm))} 變成 {pct(annualAlpha(s.full))}</> : s.full ? '第二層的月份還不夠，只有 CAPM' : '同業與風格 ETF 的資料還不夠，只有 CAPM'}</Conclusion>
      <List>
        <Row label="只用市場（CAPM）" sub={`t 值 ${fmtT(s.capm.alpha_t)}・R² ${fmtR2(s.capm.r2)}`} value={pct(annualAlpha(s.capm))} />
        {s.full ? <Row label="加上同業與風格 ETF" sub={`t 值 ${fmtT(s.full.alpha_t)}・R² ${fmtR2(s.full.r2)}（週）`} value={pct(annualAlpha(s.full))} /> : null}
      </List>
      <p class="ds-line">β：{s.window ? `${s.window[0]}～${s.window[1]}（${s.capm.n} 個月）` : '—'}的月報酬，整段估一次。
        {s.full?.wwindow ? `同業與風格 ETF 的曝險：近 ${s.full.weeks} 週的週報酬（ETF 掛牌時間短，月報酬太少）；月 Alpha：${s.full.window ? `${s.full.window[0]}～${s.full.window[1]}（${s.full.n} 個月）` : '月份不足'}。` : ''}
        換一段期間數字會不同，當成估計值看。
        {s.dropped.length ? `資料太短而沒放進模型：${s.dropped.map((k) => `${STYLE_LABEL[k]}${tw?.styles.find((x) => x.key === k)?.etf ? `（${tw.styles.find((x) => x.key === k)!.etf}）` : ''}`).join('、')}。` : ''}</p>
    </Section>
  );
}

function Layers({ f, tw, s, d }: { f: AttrFactors; tw: Tailwind | null; s: AttrStock; d: NonNullable<ReturnType<typeof decompose>> }) {
  const items = [d.rf, d.market, d.ind ?? 0, ...Object.values(d.factors).map((v) => v ?? 0), d.alpha, d.total];
  const max = Math.max(0.01, ...items.map((v) => Math.abs(v)));
  const bar = (v: number | null) => ({ kind: 'diverging' as const, value: v, max });
  const fk = STYLE_KEYS.filter((k) => d.factors[k] !== undefined);
  const etf = (k: string) => tw?.styles.find((x) => x.key === k)?.etf ?? '';
  return (
    <Section title="三層拆解" testid="attr-layers"
      info={<>
        <p>R − R<sub>f</sub> ＝ α ＋ β（R<sub>m</sub> − R<sub>f</sub>）＋ 產業 ＋ Σ 曝險 × 風格報酬 ＋ 殘差。越往上層，報酬越難用規則取得，要投入的研究時間也越多。</p>
        <p>市場：CAPM 的 β × 期間大盤超額報酬。產業：同業籃子扣掉它自己的市場 Beta 後的報酬 × 曝險。風格：價值、品質、動能、規模、低波動各用一檔 ETF 當尺（單元 2 的對照表），同樣先扣掉 ETF 自己的市場 Beta——ETF 只有作多的那一半，報酬裡混著大盤，扣掉之後才比較接近特徵本身。Alpha：剩下的，混著運氣。</p>
        <p>類股報酬指數不放進來：大型股自己就是類股指數的大半，拿它解釋自己沒有意義；它用在上面的「兩個狀態」看風向。風格 ETF 贏大盤的部分還混著它多配的類股，所以產業和風格兩邊的數字不是完全獨立的。</p>
        <p>各層用各月報酬加總，所以加起來剛好等於合計；複利的實際報酬另列。無風險利率是固定假設（年 {fmtNum(f.rf_annual * 100, 1)}%）。</p>
      </>}>
      <Conclusion>{layerSummary(d)}</Conclusion>
      <p class="ds-line attr-layer">第一層：市場 Beta（買指數就拿得到）</p>
      <List class="attr-bars wind-bars" testid="attr-layer1">
        <BarRow name="無風險利率" sub="固定假設" bar={bar(d.rf)} value={pct(d.rf)} label={`無風險利率 ${fmtPct(d.rf)}`} />
        <BarRow name="市場" sub={`β ${fmtNum(d.beta, 2)}`} bar={bar(d.market)} value={pct(d.market)} label={`市場 ${fmtPct(d.market)}`} />
      </List>
      <p class="ds-line attr-layer">第二層：因子與產業（用規則買得到一整籃）</p>
      <List class="attr-bars wind-bars" testid="attr-layer2">
        <BarRow name="產業" sub="同業籃子" bar={bar(d.ind)} value={pct(d.ind)} valueSub={`曝險 ${fmtB(s.full?.b.ind)}`} label={`產業 ${fmtPct(d.ind)}`} />
        {fk.map((k) => (
          <BarRow key={k} name={STYLE_LABEL[k]} sub={etf(k)} bar={bar(d.factors[k] ?? null)} value={pct(d.factors[k])} valueSub={`曝險 ${fmtB(s.full?.b[k])}`} label={`${STYLE_LABEL[k]} ${fmtPct(d.factors[k] ?? null)}`} testid={`attr-layer2-${k}`} />
        ))}
      </List>
      <p class="ds-line attr-layer">第三層：Alpha（剩下的）</p>
      <List class="attr-bars wind-bars" testid="attr-layer3">
        <BarRow name="Alpha" sub={s.full ? '多因子' : '只扣市場'} bar={bar(d.alpha)} value={pct(d.alpha)} label={`Alpha ${fmtPct(d.alpha)}`} />
        <BarRow name="合計" sub="各月加總" bar={bar(d.total)} value={pct(d.total)} valueSub={d.compound !== null ? <>複利 {pct(d.compound)}</> : undefined} label={`合計 ${fmtPct(d.total)}`} />
      </List>
      {d.missing.length ? <p class="ds-line">期間內缺資料而沒算到：{d.missing.map((k) => STYLE_LABEL[k]).join('、')}（併入 Alpha）</p> : null}
    </Section>
  );
}

function Exposures({ s, tw }: { s: AttrStock; tw: Tailwind | null }) {
  const etf = (k: string) => tw?.styles.find((x) => x.key === k)?.etf;
  const rows: { key: string; label: string; b: number | null; t: number | null }[] = [
    { key: 'mkt', label: '市場 β', b: s.capm?.b.mkt ?? null, t: s.capm?.t.mkt ?? null },
    ...(s.full ? [
      ...('ind' in s.full.b ? [{ key: 'ind', label: '產業（同業籃子）', b: s.full.b.ind ?? null, t: s.full.t.ind ?? null }] : []),
      ...STYLE_KEYS.filter((k) => k in (s.full?.b ?? {})).map((k) => ({ key: k as string, label: `${STYLE_LABEL[k]}${etf(k) ? `（${etf(k)}）` : ''}`, b: s.full!.b[k] ?? null, t: s.full!.t[k] ?? null })),
    ] : []),
  ];
  const clear = rows.filter((x) => x.key !== 'mkt' && x.t !== null && Math.abs(x.t) >= 2).map((x) => exposureText(x.key, x.b, x.t));
  return (
    <Section title="曝險" testid="attr-exposures"
      info={<>
        <p>曝險（迴歸係數）越大，受那一把尺影響越大。|t| ≥ 2 才說它明顯；其餘可能只是雜訊。β：大盤超額報酬每多 10%，這一檔平均多 β × 10%。</p>
        <p>風格的曝險是「這一檔扣掉市場後的報酬」跟「風格 ETF 扣掉市場後的報酬」的連動，用近 2 年的週報酬估。它說的是股價跟哪一類一起動；個股的特徵（便不便宜、ROE 高不高）看上面「兩個狀態」的百分位。兩邊不一致很常見。</p>
      </>}>
      <Conclusion>{exposureText('mkt', rows[0].b, rows[0].t)}{clear.length ? `・${clear.join('・')}` : '・其他曝險都不明顯'}</Conclusion>
      <List>
        {rows.map((x) => (
          <Row key={x.key} label={x.label} sub={`${exposureText(x.key, x.b, x.t) ?? '—'}・t 值 ${fmtT(x.t)}`} value={<Num v={x.b} digits={2} />} />
        ))}
      </List>
    </Section>
  );
}

function PeerSection({ s, nameOf }: { s: AttrStock; nameOf: (c: string) => string }) {
  const fit = rulerFit(s);
  const best = fit[0]?.key;
  const p = s.peers;
  const avg = p && p.corr.length ? p.corr.reduce((a, b) => a + b, 0) / p.corr.length : null;
  return (
    <Section title="同業籃子" testid="attr-peers"
      info={<>
        <p>不直接用族群輪動的分組：候選來自官方產業與細產業（一家公司可以屬於好幾個），再依「扣掉全市場平均後的週報酬相關」（近 104 週）挑出最常一起動的 5～10 家、等權。同產業的公司面對同一批客戶、同一種景氣循環，股價常常一起漲跌；一組至少 5 家，避免任何一家自己出事尺就跟著歪。</p>
        <p>候選裡連動夠強的不到 5 家時，由全市場依相關補齊（標「跨產業」）；還是不夠就取候選中最接近的，並標示連動偏弱。同業以最新資料挑選後回頭量歷史，是事後歸因，不是訊號。</p>
        <p>下方「貼合度」是各把尺的月報酬能解釋這一檔月報酬的比例（R²）：越高，這把尺越貼近這家公司。</p>
      </>}>
      <Conclusion>{p ? <>{p.codes.length} 家・平均相關 {fmtNum(avg, 2)}{p.kind === 'weak' ? '・連動偏弱，解讀要打折' : ''}</> : '連動夠強的同業不到 5 家，沒有同業籃子'}</Conclusion>
      {p ? (
        <List chev testid="attr-peer-rows">
          {p.codes.map((c, i) => (
            <Row key={c} label={<>{nameOf(c)}<span class="ui-muted"> {c}</span></>} sub={p.cross[i] ? '跨產業（只依股價連動）' : undefined}
              value={<>相關 <Num v={p.corr[i]} digits={2} /></>} href={`#/stock/${c}`} />
          ))}
        </List>
      ) : null}
      {fit.length ? (
        <>
          <p class="ds-line attr-layer">貼合度（月報酬 R²）</p>
          <List tags testid="attr-fit">
            {fit.map((x) => <Row key={x.key} label={x.label} value={<Num v={x.r2} digits={2} />} tag={x.key === best ? <Tag tone="strong">最貼近</Tag> : <span />} />)}
          </List>
        </>
      ) : null}
    </Section>
  );
}

function Luck({ s }: { s: AttrStock }) {
  const m = s.full && s.full.alpha !== null ? s.full : s.capm!;
  const years = yearsToTell(m);
  const t = m.alpha_t;
  const sig = t !== null && Math.abs(t) >= 2;
  return (
    <Section title="能力或運氣" testid="attr-luck"
      info={<p>單一年度、單一檔股票的殘差，統計上分不出能力和運氣。法人檢討績效看的是一段夠長的時間、很多筆決策加總起來的歸因，而且先對齊承擔的風險再比較報酬。所需年數＝（2 × 月殘差標準差 ÷ |月 Alpha|）² ÷ 12，也就是讓 t 值到 2 需要的資料長度。</p>}>
      <Conclusion>{sig ? '這段期間的 Alpha 統計上顯著，仍可能是運氣' : '統計上分不出能力和運氣'}</Conclusion>
      <List>
        <Row label="Alpha（年化）" sub={`${m === s.full ? '多因子' : 'CAPM'}・t 值 ${fmtT(t)}`} value={pct(annualAlpha(m))} />
        <Row label="殘差波動（年化）" sub="模型解釋不了的部分" value={<Num v={m.resid_sd === null ? null : m.resid_sd * Math.sqrt(12) * 100} digits={1} unit="%" />} />
        <Row label="要多少年才分得出來" sub="t 值到 2 需要的資料長度" value={years === null ? '—' : !Number.isFinite(years) || years > 99 ? '超過 99 年' : `約 ${fmtNum(years, years < 10 ? 1 : 0)} 年`} />
      </List>
    </Section>
  );
}

/** 三層的結論：只列數字（不寫「約 N% 跟選股有關」——單一年度、單一個股的殘差分不出能力與運氣） */
function layerSummary(d: NonNullable<ReturnType<typeof decompose>>) {
  return <>合計 {pct(d.total)}：市場 {pct(d.rf + d.market)}・因子與產業 {pct(d.total - d.rf - d.market - d.alpha)}・剩下 {pct(d.alpha)}</>;
}

/** 領先／落後（不寫「領先 −x」） */
const leadText = (name: string, v: number | null) => (v === null ? `${name}無資料` : `${v >= 0 ? '領先' : '落後'}${name} ${fmtNum(Math.abs(v * 100), 1)} 個百分點`);
const fmtPct = (v: number | null) => (v === null ? '無資料' : `${v >= 0 ? '+' : '−'}${fmtNum(Math.abs(v * 100), 1)}%`);
/** 曝險（係數）：負號用全形減號 */
const fmtB = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v < 0 ? '−' : ''}${fmtNum(Math.abs(v), 2)}`);
const fmtT = (v: number | null | undefined) => (v === null || v === undefined ? '—' : fmtNum(v, 1));
const fmtR2 = (v: number | null | undefined) => (v === null || v === undefined ? '—' : fmtNum(v, 2));
