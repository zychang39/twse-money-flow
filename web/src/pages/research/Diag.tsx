/**
 * 探索 › 研究流程・第一階段 › ④ 診斷：ROIC 診斷卡（2026-12-10；#/explore/attribution?seg=diag&code=&dv=；個股頁 #/stock/:code/roic 共用；DECISIONS #476）。
 * 方法來源：Freddy《法人級選股實戰》第 5 則（只取方法，說明自己寫）。定義見 METHODOLOGY §4.12.6；計算 lib/research/roic、lib/research/diag。
 * 四個問題各一個分頁，最後是判定：① 數字（標準化口徑展開、五項檢查的區間、ROIC 樹）② 壞年份（近 5 年／景氣循環 10 年、同業位置）
 * ③ 方向（三年變動與拆解、低效擴張旗標、增量 ROIC 的型態）④ 價格（門檻反推、三個價格讀數、隱含成長）⑤ 判定（三項規則判定、推翻條件、手填欄位、誤用檢查）。
 * 不給總評、不用固定門檻當及格線：只跟同業籃子比；資本成本 9% 只是讀數，不參與任何判定。手填欄位系統不代寫。
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { BarRow } from '../../components/BarRows';
import { Conclusion, MiniLine, Term } from '../../components/kit';
import { BarSeries, MONO, SeriesChart } from '../../components/SeriesChart';
import { Sheet } from '../../components/Sheet';
import { StockSearch } from '../../components/StockSearch';
import { Button, List, Row, Section, Seg, Tag } from '../../components/ui';
import { loadResearchStock, loadSummary } from '../../data/api';
import { updateResearch, useResearch } from '../../db/research';
import { useAsync, useSegParam } from '../../hooks';
import { fmtNum, md } from '../../lib/format';
import { type DiagModel, cardDone, diagModel, expectSentence, reverseView } from '../../lib/research/diag';
import { BIZ_LABEL, type BizType, VERDICT_TEXT, type Verdict, breakerHit } from '../../lib/research/roic';
import { ok } from '../../lib/research/score';
import { type CardState, DEFAULT_RULES, type ResearchState, type VerdictKey } from '../../lib/research/state';
import type { ResearchStock } from '../../lib/research/types';
import { barScale } from '../../lib/tailwind';
import { navigate, useRoute } from '../../router';
import type { PoolData } from './Pool';

const VIEWS = [['num', '數字'], ['bad', '壞年份'], ['dir', '方向'], ['price', '價格'], ['verdict', '判定']] as const;
type View = (typeof VIEWS)[number][0];
const RULE_NOTE = '依規則產生，只排研究順序';
type N = number | null | undefined;
const p1 = (v: N) => (ok(v) ? `${fmtNum(v * 100, 1)}%` : '資料不足');
const pp = (v: N) => (ok(v) ? `${v >= 0 ? '+' : '−'}${fmtNum(Math.abs(v * 100), 1)} 個百分點` : '資料不足');
/** 金額：百萬元 → 億元 */
const yi = (v: N) => (ok(v) ? `${fmtNum(v / 100, Math.abs(v) < 1000 ? 2 : 1)} 億` : '資料不足');
const x2 = (v: N) => (ok(v) ? `${fmtNum(v, 2)} 次` : '資料不足');
const tagOf = (v: Verdict) => <Tag tone={v === 'yes' ? 'strong' : 'neutral'}>{VERDICT_TEXT[v]}</Tag>;

/** ④ 診斷分段：從圈出的 2–3 家裡挑一張卡；也可以開其他股票 */
export function DiagPane({ d, code }: { d: PoolData; code: string | null }) {
  const route = useRoute();
  const summary = useAsync(loadSummary, []);
  const [picking, setPicking] = useState(false);
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const picks = d.research.picks.codes;
  const cur = code ?? picks[0] ?? null;
  const go = (c: string) => {
    const qs = new URLSearchParams(route.query);
    qs.set('seg', 'diag'); qs.set('code', c);
    navigate(`${route.path}?${qs.toString()}`, true, 'none');
    setPicking(false);
  };
  return (
    <div class="seg-pane" data-testid="diag-pane">
      {picks.length ? (
        <div class="chips wrap diag-picks" role="group" aria-label="圈出的公司" data-testid="diag-picks">
          {picks.map((c) => (
            <button key={c} type="button" class="chip" aria-pressed={cur === c} onClick={() => go(c)} data-testid={`diag-pick-${c}`}>
              {nameOf(c)}<span class="chip-sub">{cardDone(d.research.cards[c]) ? '已確認' : '未完成'}</span>
            </button>
          ))}
          <button type="button" class="chip" onClick={() => setPicking(true)} data-testid="diag-other">其他股票</button>
        </div>
      ) : (
        <List chev>
          <Row label="還沒有圈出要診斷的公司" subWide sub="到 ③ 排名圈 2–3 家；也可以直接開任何一檔的診斷卡" href="#/explore/attribution?seg=rank" testid="diag-empty" />
          <Row label="開其他股票的診斷卡" onClick={() => setPicking(true)} testid="diag-other" />
        </List>
      )}
      <Sheet open={picking} onClose={() => setPicking(false)} title="選一檔股票">
        <StockSearch rows={summary.data?.rows ?? []} onPick={(r) => go(r.code)} autoFocus />
      </Sheet>
      {cur ? <DiagCard key={cur} code={cur} research={d.research} name={nameOf(cur)} inPool={d.research.pool.some((x) => x.code === cur)} /> : null}
    </div>
  );
}

/** 個股頁的診斷卡（#/stock/:code/roic）：同一張卡；不在優勢池也能開 */
export function StockDiag({ code }: { code: string }) {
  const research = useResearch();
  const summary = useAsync(loadSummary, []);
  if (!research) return null;
  const name = (summary.data?.byCode.get(code)?.name as string | undefined) ?? code;
  return <div class="seg-pane" data-testid="diag-pane"><DiagCard code={code} research={research} name={name} inPool={research.pool.some((x) => x.code === code)} /></div>;
}

function DiagCard({ code, research, name, inPool }: { code: string; research: ResearchState; name: string; inPool: boolean }) {
  const stock = useAsync(() => loadResearchStock(code), [code]);
  const [view, setView] = useSegParam<View>(VIEWS.map(([v]) => v), 'num', 'dv', 'research-diag-view');
  const card = research.cards[code];
  const rules = research.rules ?? DEFAULT_RULES;
  const s = stock.data;
  if (stock.loading) return null;
  if (!s || s.status === 'none') {
    return <p class="ds-line" data-testid="diag-none">{name} 資料不足：還沒有完整的年度財報科目{s?.missing.length ? `（缺 ${s.missing.join('、')}）` : ''}，診斷卡無法計算。不拿別的指標頂替。</p>;
  }
  if (s.status === 'fin') {
    return <p class="ds-line" data-testid="diag-fin">{name} 屬於金融保險：報表沒有可以對應的營業利益與投入資本，標準化 ROIC 與這張診斷卡不適用，另外比。</p>;
  }
  const m = diagModel(s, card, rules);
  const patch = (fn: (c: CardState) => CardState) => { void updateResearch((st) => ({ ...st, cards: { ...st.cards, [code]: fn(st.cards[code] ?? {}) } })); };
  return (
    <div data-testid="diag-card">
      <p class="ds-line" data-testid="diag-head">
        {name} {code}・{s.source.period ?? '—'}・{s.source.name}・金額單位 億元。
        {inPool ? '' : '未在優勢池內：同業比較仍有效，QMV 不適用。'}{RULE_NOTE}。
      </p>
      <Seg options={VIEWS} value={view} onChange={setView} label="診斷卡的分頁" small testid="diag-view" />
      {view === 'num' ? <NumPane m={m} s={s} card={card} patch={patch} />
        : view === 'bad' ? <BadPane m={m} s={s} rules={rules} />
          : view === 'dir' ? <DirPane m={m} />
            : view === 'price' ? <PricePane m={m} s={s} card={card} patch={patch} rules={rules} />
              : <VerdictPane m={m} s={s} card={card} patch={patch} ruleVersion={research.ruleLog.length} acks={research.acks} />}
    </div>
  );
}

// ---------------------------------------------------------------- ① 數字

function NumPane({ m, s, card, patch }: { m: DiagModel; s: ResearchStock; card: CardState | undefined; patch: (fn: (c: CardState) => CardState) => void }) {
  const fy = m.fy; const lp = m.latest;
  const std = lp?.roic ?? null;
  const applied = m.versions.filter((v) => v.applies && ok(v.roic));
  const scale = barScale(applied.map((v) => v.roic), std);
  const manualTypes: BizType[] = ['rollout', 'balance'];
  const toggleType = (t: BizType) => patch((c) => ({ ...c, types: (c.types ?? []).includes(t) ? (c.types ?? []).filter((x) => x !== t) : [...(c.types ?? []), t] }));
  const [man, setMan] = useState({ g: String(card?.manual?.ppe_gross ?? ''), a: String(card?.manual?.acc_dep ?? ''), c: String(card?.manual?.cip ?? '') });
  const num = (t: string) => (t.trim() === '' || !Number.isFinite(Number(t)) ? null : Number(t) * 100);
  const saveManual = () => patch((c) => ({ ...c, manual: { ...c.manual, ppe_gross: num(man.g), acc_dep: num(man.a), cip: num(man.c) } }));
  const top = m.range?.top ?? null;
  return (
    <>
      <Section title="標準化 ROIC" testid="diag-std" aside={lp ? `${lp.y} 年度` : undefined}
        info={<>
          <p>全站只用這一種算法：稅後營業利益（NOPAT）÷ 年初與年底投入資本的平均。NOPAT＝營業利益 ×（1 − 有效稅率）；年底投入資本＝股東權益（含非控制權益）＋有息負債 − 超額現金；超額現金＝現金及約當現金＋流動金融資產超過營收 2% 的部分（方法來源：第 5 則）。</p>
          <p>有效稅率＝所得稅費用 ÷ 稅前淨利。稅前淨利小於等於 0、或稅率落在 0–40% 以外時，改用近 5 年有效稅率的中位數，並在這裡註記（實作決定）。</p>
          <p>同一家公司換口徑可以差一倍，所以下面「這個數字是真的嗎」把幾個同樣合理的調整各算一次，寫成區間。分子、分母用了哪些科目，都列在這裡。</p>
        </>}>
        <Conclusion testid="diag-std-concl">{ok(std) ? `標準化 ROIC ${p1(std)}${m.range ? `（區間 ${p1(m.range.lo)}–${p1(m.range.hi)}）` : ''}` : '資料不足：算不出標準化 ROIC'}</Conclusion>
        {fy && lp ? (
          <>
            <p class="wind-pile-h ui-foot"><strong>分子</strong><span class="ui-muted">・稅後營業利益（NOPAT）</span></p>
            <List testid="diag-numer">
              <Row label="營業利益" value={yi(fy.oi)} />
              <Row label="有效稅率" sub={lp.taxFallback ? '稅前淨利 ≤ 0 或稅率不在 0–40%：用近 5 年中位數' : `所得稅費用 ${yi(fy.tax)} ÷ 稅前淨利 ${yi(fy.pretax)}`} value={p1(lp.taxRate)} />
              <Row label={<Term id="nopat_margin">稅後營業利益</Term>} strong value={yi(lp.nopat)} />
            </List>
            <p class="wind-pile-h ui-foot"><strong>分母</strong><span class="ui-muted">・年初與年底投入資本的平均</span></p>
            <List testid="diag-denom">
              <Row label="股東權益" sub="含非控制權益" value={yi(fy.equity)} />
              <Row label="有息負債" sub="短借、應付短票、一年內到期、公司債、長借" value={yi(fy.debt)} />
              <Row label={<Term id="excess_cash">超額現金</Term>} sub={`現金 ${yi(fy.cash)}＋流動金融資產 ${yi(fy.fin_cur)} − 營收的 2%`} value={ok(m.excess) ? `−${yi(m.excess)}` : '資料不足'} />
              <Row label={<Term id="invested_capital">年底投入資本</Term>} strong value={yi(lp.ic)} />
              <Row label="年初投入資本" value={yi(m.icBegin)} />
              <Row label="平均投入資本" strong value={yi(lp.icAvg)} />
            </List>
          </>
        ) : <p class="ds-line">缺少年度科目{s.missing.length ? `（${s.missing.join('、')}）` : ''}，無法展開。</p>}
      </Section>

      <Section title="生意型態" testid="diag-types"
        info={<>
          <p>型態決定要多做哪些檢查，可以複選。每個自動判定都附數字證據；門檻是實作預設，可以在設定調整：併購型＝商譽與併購無形資產占投入資本 20% 以上；無形資產密集型＝研發費用占營收 8% 以上或推銷費用占營收 15% 以上；景氣循環型＝近 10 年營業利益率最高與最低差 15 個百分點以上。</p>
          <p>展店／擴點型、資產負債表型無法從報表可靠判斷，請自己勾選。都不符合就是標準型。</p>
        </>}>
        <Conclusion testid="diag-type-concl">{m.allTypes.map((t) => BIZ_LABEL[t]).join('、')}</Conclusion>
        <List testid="diag-type-rows">
          {m.types.map((t) => <Row key={t.type} label={BIZ_LABEL[t.type]} subWide sub={t.evidence} />)}
        </List>
        <div class="chips wrap" role="group" aria-label="手動勾選的型態" data-testid="diag-type-manual">
          {manualTypes.map((t) => <button key={t} type="button" class="chip" aria-pressed={(card?.types ?? []).includes(t)} onClick={() => toggleType(t)}>{BIZ_LABEL[t]}</button>)}
        </div>
        <p class="ds-line">展店／擴點型、資產負債表型由你勾選（報表判斷不出來）。</p>
      </Section>

      <Section title="這個數字是真的嗎" testid="diag-checks"
        info={<>
          <p>第一問：同一家公司，換幾個同樣合理的口徑各算一次，ROIC 落在哪個區間、哪一個調整影響最大。</p>
          <p>超額現金：另算一版不扣（把全部現金留在分母）當反例。商譽：分母扣掉商譽與併購取得的無形資產再算一版。租賃：把租賃負債加進分母。設備老舊：累計折舊占固定資產毛額明顯高於同業中位數（高 10 個百分點以上）時，分母改用毛額。無形資產：只對無形資產密集型做，研發費用以 5 年直線攤銷資本化（可改 3 年看差異）。在建工程（延伸）：未完工程占投入資本 20% 以上時，分母扣掉它。</p>
          <p>固定資產毛額、累計折舊、未完工程在財報附註。抓不到的公司顯示「資料不足」，可以自己查年報後手動輸入；不拿估計值頂替。</p>
        </>}>
        <Conclusion testid="diag-range">{m.range ? `調整後 ${p1(m.range.lo)}–${p1(m.range.hi)}` : '資料不足'}</Conclusion>
        <p class="wind-legend ui-foot ui-muted"><span><i class="wk wk-zero" aria-hidden="true" />0%</span><span><i class="wk wk-mkt" aria-hidden="true" />標準化 {p1(std)}</span></p>
        <List class="attr-bars wind-bars" testid="diag-version-rows">
          {m.versions.map((v) => (
            <BarRow key={v.key} name={v.label} sub={v.applies ? undefined : '不計'}
              bar={{ kind: 'wind', value: v.applies ? v.roic : null, market: std, x: scale.x, over: scale.over }}
              value={v.applies && ok(v.roic) ? p1(v.roic) : '—'} valueSub={v.applies && ok(v.delta) && v.key !== 'std' ? `${v.delta >= 0 ? '+' : '−'}${fmtNum(Math.abs(v.delta * 100), 1)}` : undefined}
              label={`${v.label} ${v.applies ? p1(v.roic) : '不計'}`} testid={`diag-version-${v.key}`} />
          ))}
        </List>
        <List testid="diag-version-notes">
          {m.versions.filter((v) => v.note).map((v) => <Row key={v.key} label={v.label} subWide sub={v.note} />)}
        </List>
        <List testid="diag-three-lines">
          <Row label="調整後區間" value={m.range ? `${p1(m.range.lo)}–${p1(m.range.hi)}` : '資料不足'} />
          <Row label="影響最大的一項" sub={top && ok(top.delta) ? `移動 ${pp(top.delta)}` : undefined} value={top ? top.label : '—'} />
          <Row label="事實" subWide sub={top && ok(top.delta) && ok(std) ? `標準化 ${p1(std)}；${top.label}之後是 ${p1(top.roic)}。` : '可以比較的版本不足。'} />
        </List>
        {m.intangible ? (
          <div class="chips wrap" role="group" aria-label="研發攤銷年數" data-testid="diag-rd-years">
            {([5, 3] as const).map((n) => <button key={n} type="button" class="chip" aria-pressed={(card?.rdYears ?? 5) === n} onClick={() => patch((c) => ({ ...c, rdYears: n }))}>研發攤 {n} 年</button>)}
          </div>
        ) : null}
        {s.missing.some((k) => ['ppe_gross', 'acc_dep', 'cip'].includes(k)) ? (
          <>
            <p class="wind-pile-h ui-foot"><strong>手動輸入附註數字</strong><span class="ui-muted">・億元；年報「不動產、廠房及設備」附註</span></p>
            <div class="rs-weights" data-testid="diag-manual">
              <label class="field"><span>固定資產毛額</span><input class="input" type="number" inputMode="decimal" value={man.g} onInput={(e) => setMan({ ...man, g: (e.target as HTMLInputElement).value })} onBlur={saveManual} data-testid="diag-manual-gross" /></label>
              <label class="field"><span>累計折舊</span><input class="input" type="number" inputMode="decimal" value={man.a} onInput={(e) => setMan({ ...man, a: (e.target as HTMLInputElement).value })} onBlur={saveManual} data-testid="diag-manual-dep" /></label>
              <label class="field"><span>未完工程</span><input class="input" type="number" inputMode="decimal" value={man.c} onInput={(e) => setMan({ ...man, c: (e.target as HTMLInputElement).value })} onBlur={saveManual} data-testid="diag-manual-cip" /></label>
            </div>
          </>
        ) : null}
        <p class="ds-line">每列第二行＝跟標準化差幾個百分點。只描述數字，不下評語。</p>
      </Section>

      <Section title="ROIC 樹" testid="diag-tree"
        info={<p>ROIC＝NOPAT 率（NOPAT ÷ 營收）× 資本週轉率（營收 ÷ 平均投入資本）。同樣的 ROIC，可以來自高利潤率、低週轉，也可以相反——那是兩種不同的生意。圖上的曲線是相同 ROIC 的等高線；實心點是這家公司（含商譽、不含商譽、研發資本化三個版本），空心點是同業。</p>}>
        <Tree m={m} s={s} />
        <List testid="diag-tree-rows">
          {m.tree.map((t) => <Row key={t.key} label={t.label} sub={ok(t.margin) && ok(t.turnover) ? `NOPAT 率 ${p1(t.margin)} × 週轉 ${x2(t.turnover)}` : t.key === 'rd_cap' && !m.intangible ? '不是無形資產密集型，不做' : '資料不足'} value={ok(t.roic) ? p1(t.roic) : '—'} />)}
        </List>
      </Section>
    </>
  );
}

/** ROIC 樹：橫軸資本週轉率、縱軸 NOPAT 率，等 ROIC 曲線；這家公司三個版本（實心）與同業（空心） */
function Tree({ m, s }: { m: DiagModel; s: ResearchStock }) {
  const own = m.tree.filter((t) => ok(t.margin) && ok(t.turnover)) as { key: string; label: string; margin: number; turnover: number }[];
  const peers = (s.peers?.rows ?? []).filter((p) => p.code !== s.code && ok(p.margin) && ok(p.turnover)) as { code: string; name: string; margin: number; turnover: number }[];
  if (!own.length) return <p class="ds-line">資料不足：畫不出 ROIC 樹。</p>;
  const all = [...own, ...peers];
  const tMax = Math.max(1, ...all.map((p) => p.turnover)) * 1.15;
  const mMax = Math.max(0.1, ...all.map((p) => p.margin)) * 1.15;
  const mMin = Math.min(0, ...all.map((p) => p.margin));
  const W = 320; const H = 240; const L = 34; const B = 26; const T = 8; const R = 8;
  const px = (t: number) => L + (t / tMax) * (W - L - R);
  const py = (v: number) => T + (1 - (v - mMin) / (mMax - mMin)) * (H - T - B);
  const curve = (roic: number) => {
    const pts: string[] = [];
    for (let i = 1; i <= 40; i++) { const t = (tMax * i) / 40; const v = roic / t; if (v <= mMax && v >= mMin) pts.push(`${px(t).toFixed(1)},${py(v).toFixed(1)}`); }
    return pts.join(' ');
  };
  const levels = [0.05, 0.1, 0.2, 0.4].filter((r) => r <= mMax * tMax);
  return (
    <div class="ui-card">
      <svg viewBox={`0 0 ${W} ${H}`} class="qmv-chart" role="img" aria-label="ROIC 樹：NOPAT 率對資本週轉率" data-testid="diag-tree-chart">
        <line x1={L} x2={W - R} y1={py(0)} y2={py(0)} class="qc-grid" />
        <line x1={L} x2={L} y1={T} y2={H - B} class="qc-grid" />
        {levels.map((r) => <g key={r}><polyline points={curve(r)} class="qc-iso" /><text x={W - R} y={Math.max(T + 10, py(r / tMax) - 3)} class="qc-tick" text-anchor="end">{fmtNum(r * 100, 0)}%</text></g>)}
        {[0, tMax / 2, tMax].map((t) => <text key={t} x={px(t)} y={H - 8} class="qc-tick" text-anchor={t === 0 ? 'start' : t === tMax ? 'end' : 'middle'}>{fmtNum(t, 1)}</text>)}
        {[mMin, mMax].map((v) => <text key={v} x={L - 4} y={py(v) + 4} class="qc-tick" text-anchor="end">{fmtNum(v * 100, 0)}%</text>)}
        <text x={W - R} y={H - 20} class="qc-axis" text-anchor="end">資本週轉率（次）→</text>
        <text x={2} y={T + 8} class="qc-axis">NOPAT 率</text>
        {peers.map((p) => <circle key={p.code} cx={px(p.turnover)} cy={py(p.margin)} r={4} class="qc-dot hollow" />)}
        {own.map((p, i) => <circle key={p.key} cx={px(p.turnover)} cy={py(p.margin)} r={i === 0 ? 6 : 4.5} class="qc-dot" />)}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------- ② 壞年份

function BadPane({ m, s, rules }: { m: DiagModel; s: ResearchStock; rules: typeof DEFAULT_RULES }) {
  const pts = m.series.filter((p) => ok(p.roic)).slice(-10);
  const dates = pts.map((p) => `${p.y}-12-31`);
  const peerLine = pts.map((p) => { const v = m.peerMedianByYear.find((x) => x.y === p.y)?.v; return ok(v) ? v * 100 : null; });
  const peer = s.peers;
  const std = m.latest?.roic ?? null;
  return (
    <>
      <Section title="壞年份剩多少" testid="diag-bad" aside={`近 ${m.span} 個會計年度`}
        info={<>
          <p>第二問：好的年份誰都好看，要看差的那一年剩多少。觀察期用近 5 個會計年度；景氣循環型改看近 10 年，而且要確認期間內有沒有經過一次低谷（營收年減的年度），沒有就標「尚未經過低谷測試」。</p>
          <p>三個數字：期間平均、最低年、最低年在同業籃子裡的名次。再看最低那一年是不是整個產業一起差：同業那一年的 ROIC 中位數，是不是也低於同業自己近 5 年的中位數。</p>
          <p>同業籃子用站上的細族群，至少 5 家，全部用同一個標準化口徑；不足 5 家時改用官方產業，並註記（籃子裡會混進不同的生意）。跨產業直接比 ROIC 是誤用。</p>
          <p>資本成本固定示意 {fmtNum(rules.capitalCost * 100, 0)}%，只顯示「ROIC 減資本成本」的讀數，不參與任何判定。</p>
        </>}>
        <Conclusion testid="diag-bad-concl">{!m.bad.min ? '資料不足' : m.bad.n < 2 ? `資料不足：只有 ${m.bad.min.y} 年一個年度有數字` : `最低 ${m.bad.min.y} 年 ${p1(m.bad.min.roic)}・平均 ${p1(m.bad.mean)}`}</Conclusion>
        {pts.length >= 2 ? (
          <div class="ui-card">
            <SeriesChart label="標準化 ROIC 與同業中位數（%）" dates={dates} axisKey="diag-roic" height={180} zero testid="diag-bad-chart"
              dateFormat={(x) => x.slice(0, 4)} format={(v) => `${fmtNum(v, 1)}%`}
              series={[
                { id: 'own', name: '這家公司', color: MONO.main, values: pts.map((p) => (p.roic as number) * 100), main: true },
                { id: 'peer', name: '同業中位數', color: MONO.bench, values: peerLine, dash: 'dash' },
              ]} />
          </div>
        ) : null}
        <List testid="diag-bad-rows">
          <Row label="期間平均" sub={m.bad.n < m.span ? `資料不足：觀察期 ${m.span} 年，只有 ${m.bad.n} 個年度有數字` : `${m.bad.n} 個年度有數字`} value={p1(m.bad.mean)} testid="diag-bad-mean" />
          <Row label="最低年" value={m.bad.min ? `${m.bad.min.y}・${p1(m.bad.min.roic)}` : '資料不足'} />
          <Row label={<Term id="peer_basket">最低年在同業的名次</Term>} sub={m.minPos && m.minPos.n >= 5 ? `同業那一年中位數 ${p1(m.minPos.median)}` : '同業那一年有數字的不足 5 家'} value={m.minPos && m.minPos.rank !== null && m.minPos.n >= 5 ? `${m.minPos.n} 家中第 ${fmtNum(m.minPos.rank, 0)}` : '資料不足'} />
          <Row label="那一年整個產業一起差嗎" sub="同業那一年的中位數，是否低於同業近 5 年的中位數" value={m.industryWide === null ? '資料不足' : m.industryWide ? '是' : '不是'} />
          {m.cyclical ? <Row label="低谷測試" sub="景氣循環型：期間內有沒有營收年減的年度" value={m.bad.hasTrough === null ? '資料不足' : m.bad.hasTrough ? '經過了' : '尚未經過低谷測試'} testid="diag-trough" /> : null}
        </List>
      </Section>
      <Section title="同業位置" testid="diag-peers" aside={peer?.name ?? undefined}
        info={<p>最新年度的標準化 ROIC 在同業籃子裡排第幾、同業中位數多少。這是「水準過底線」那一項判定的依據：大於等於同業中位數，而且不在最低五分之一。全市場的百分位是跨產業的比較，只供參考。</p>}>
        <Conclusion testid="diag-peer-concl">{m.pos.rank !== null && m.pos.n >= 5 ? `同業 ${m.pos.n} 家中第 ${fmtNum(m.pos.rank, 0)}・中位數 ${p1(m.pos.median)}` : '同業不足 5 家：資料不足'}</Conclusion>
        {peer?.note ? <p class="ds-line">{peer.note}</p> : null}
        <PeerDots own={std} s={s} year={m.latest?.y ?? 0} median={m.pos.median} />
        <List chev testid="diag-peer-rows">
          {(peer?.rows ?? []).filter((p) => p.code !== s.code).map((p) => (
            <Row key={p.code} label={<>{p.name}<span class="ui-muted"> {p.code}</span></>} value={p1(p.roic[String(m.latest?.y ?? 0)])} href={`#/stock/${p.code}`} />
          ))}
        </List>
        <List>
          <Row label="ROIC 減資本成本" sub={`資本成本固定示意 ${fmtNum(rules.capitalCost * 100, 0)}%；只是讀數，不參與任何判定`} value={ok(std) ? pp(std - rules.capitalCost) : '資料不足'} testid="diag-spread" />
        </List>
      </Section>
    </>
  );
}

/** 同業的點狀分布：每家一個點（這家公司實心），標出中位數 */
export function PeerDots({ own, s, year, median }: { own: number | null; s: ResearchStock; year: number; median: number | null }) {
  const others = (s.peers?.rows ?? []).filter((p) => p.code !== s.code).map((p) => p.roic[String(year)]).filter(ok);
  const all = [...others, ...(ok(own) ? [own] : [])];
  if (all.length < 2) return null;
  const lo = Math.min(0, ...all); const hi = Math.max(...all, 0.01);
  const x = (v: number) => `${(((v - lo) / (hi - lo)) * 100).toFixed(1)}%`;
  return (
    <div class="peer-dots" role="img" aria-label={`同業 ${all.length} 家的標準化 ROIC 分布${ok(median) ? `，中位數 ${p1(median)}` : ''}`} data-testid="peer-dots">
      <span class="pd-track">
        {ok(median) ? <i class="pd-med" style={{ left: x(median) }} /> : null}
        {others.map((v, i) => <i key={i} class="pd-dot" style={{ left: x(v) }} />)}
        {ok(own) ? <i class="pd-dot own" style={{ left: x(own) }} /> : null}
      </span>
      <span class="pd-axis ui-foot ui-muted"><span>{p1(lo)}</span><span>{ok(median) ? `中位數 ${p1(median)}` : ''}</span><span>{p1(hi)}</span></span>
    </div>
  );
}

// ---------------------------------------------------------------- ③ 方向

function DirPane({ m }: { m: DiagModel }) {
  const d = m.dir;
  const dates = m.split.map((x) => `${x.y}-12-31`);
  const typeText: Record<string, string> = { A: 'A：資本增加', B: 'B：資本沒增加、NOPAT 增加', C: 'C：資本與 NOPAT 都沒增加' };
  return (
    <>
      <Section title="三年方向" testid="diag-dir" aside={d ? `${d.from} → ${d.to}` : undefined}
        info={<>
          <p>第三問：新投入的資本有沒有讓 ROIC 維持或上升。看三個數字：最新年度減三年前的 ROIC、資本週轉率、NOPAT 率。併購型用含商譽的版本（標準化口徑本來就含商譽）。</p>
          <p>變動拆解：ΔROIC＝Δ（NOPAT 率）× 平均週轉率＋Δ（週轉率）× 平均 NOPAT 率，兩項相加剛好等於 ROIC 的變動。下面的堆疊柱是逐年的拆解。</p>
        </>}>
        <Conclusion testid="diag-dir-concl">{d && ok(d.dRoic) ? `ROIC ${pp(d.dRoic)}` : '資料不足：沒有三年前的數字'}</Conclusion>
        <List testid="diag-dir-rows">
          <Row label="三年 ΔROIC" value={pp(d?.dRoic)} />
          <Row label="三年 Δ資本週轉率" value={d && ok(d.dTurnover) ? `${d.dTurnover >= 0 ? '+' : '−'}${fmtNum(Math.abs(d.dTurnover), 2)} 次` : '資料不足'} />
          <Row label="三年 ΔNOPAT 率" value={pp(d?.dMargin)} />
          <Row label="三年投入資本成長" value={d && ok(d.icGrowth) ? `${d.icGrowth >= 0 ? '+' : '−'}${fmtNum(Math.abs(d.icGrowth * 100), 1)}%` : '資料不足'} />
        </List>
        {m.split.length >= 2 ? (
          <div class="ui-card">
            <BarSeries label="逐年的 ROIC 變動：利潤率的影響與週轉率的影響（百分點）" dates={dates} signed words={['增加', '減少']} unit="點" height={150} testid="diag-split-chart"
              dateFormat={(x) => x.slice(0, 4)} format={(v) => fmtNum(v, 1)}
              stacks={[
                { id: 'margin', name: 'NOPAT 率的影響', color: MONO.main, values: m.split.map((x) => x.margin * 100) },
                { id: 'turnover', name: '週轉率的影響', color: MONO.other, values: m.split.map((x) => x.turnover * 100) },
              ]} />
          </div>
        ) : null}
        <List testid="diag-split-rows">
          {m.split.slice(-5).map((x) => <Row key={x.y} label={`${x.y}`} sub={`利潤率 ${pp(x.margin)}・週轉率 ${pp(x.turnover)}`} value={pp(x.margin + x.turnover)} />)}
        </List>
      </Section>

      <Section title="低效擴張旗標" testid="diag-flag"
        info={<p>兩個條件都成立才亮：三年投入資本成長率落在同業籃子最快的 30%（名次 ≤ 家數 × 0.3 無條件進位），而且三年 ΔROIC 小於 0。只差一步的照規則記「沒亮」，原始數字留在這裡。同業（含自己）不足 5 家時是資料不足。</p>}>
        <Conclusion testid="diag-flag-concl">{m.flag.on === null ? '資料不足' : m.flag.on ? '旗標亮了：資本長得快，ROIC 卻下滑' : '旗標沒亮'}</Conclusion>
        <List testid="diag-flag-rows">
          <Row label="投入資本成長的名次" sub={`最快的 30%＝前 ${m.flag.cut} 名`} value={m.flag.icRank !== null ? `${m.flag.n} 家中第 ${fmtNum(m.flag.icRank, 0)}` : '資料不足'} />
          <Row label="三年 ΔROIC" value={pp(m.flag.dRoic)} />
        </List>
      </Section>

      <Section title="增量 ROIC" testid="diag-incr"
        info={<p>這三年多賺的稅後營業利益，除以早一年的三年間多投入的資本（資本比獲利早一年）。這個數字很不穩定，所以只分型態：A 資本增加；B 資本沒增加、NOPAT 增加；C 兩者都沒增加。不排名、不跟資本成本比、不進任何判定。旁邊附「不留一年落差」的算法當對照，讓你看到它有多不穩。</p>}>
        <Conclusion testid="diag-incr-concl">{m.incr.type ? typeText[m.incr.type] : '資料不足'}</Conclusion>
        <List testid="diag-incr-rows">
          <Row label="NOPAT 增加" sub={m.incr.span ? `${m.incr.span[0]} → ${m.incr.span[1]}` : undefined} value={yi(m.incr.dNopat)} />
          <Row label="投入資本增加" sub={m.incr.span ? `${m.incr.span[0] - 1} → ${m.incr.span[1] - 1}（早一年）` : undefined} value={yi(m.incr.dIc)} />
          <Row label={<Term id="incremental_roic">增量 ROIC</Term>} sub="只分型態，不拿去比較" value={m.incr.type === 'A' ? p1(m.incr.value) : '不適用'} />
          <Row label="對照：不留一年落差" sub="同一件事換個算法的差距" value={ok(m.incr.noLag) ? p1(m.incr.noLag) : '不適用'} />
          {m.mergers.length ? <Row label="期間內的大型併購年度" subWide sub={`${m.mergers.join('、')}：商譽年增額達期初投入資本的 10% 以上；增量數字受併購影響`} testid="diag-mergers" /> : null}
        </List>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- ④ 價格

function PricePane({ m, s, card, patch, rules }: { m: DiagModel; s: ResearchStock; card: CardState | undefined; patch: (fn: (c: CardState) => CardState) => void; rules: typeof DEFAULT_RULES }) {
  const th = card?.threshold;
  const kind = th?.kind ?? 'peer';
  const opt = m.thresholds.find((t) => t.kind === kind) ?? m.thresholds[0];
  const value = kind === 'custom' ? th?.value ?? null : opt?.value ?? null;
  const [why, setWhy] = useState(th?.why ?? '');
  const [custom, setCustom] = useState(th?.kind === 'custom' && ok(th.value) ? String(th.value * 100) : '');
  const [organic, setOrganic] = useState(ok(card?.manual?.organic) ? String((card!.manual!.organic as number) * 100) : '');
  const rv = reverseView(m, value);
  const gs = m.growth.filter((x) => ok(x.g));
  const setKind = (k: NonNullable<CardState['threshold']>['kind']) => patch((c) => ({ ...c, threshold: { kind: k, value: k === 'custom' ? (custom ? Number(custom) / 100 : null) : null, why } }));
  return (
    <>
      <Section title="門檻反推" testid="diag-reverse"
        info={<>
          <p>第四問的前半：如果要求這家公司的 ROIC 達到某個門檻，需要多少稅後營業利益？門檻由你選並寫理由：同業籃子中位數、自身 5 年平均、或大型併購前一年的含商譽 ROIC。沒有固定的及格線。</p>
          <p>需要的 NOPAT＝門檻 × 投入資本；除以（1 − 稅率）＝需要的營業利益；再換算成「營業利益率不變時需要的營收」與「營收不變時需要的營業利益率」，各自跟現況並列。</p>
        </>}>
        <div class="chips wrap" role="group" aria-label="門檻" data-testid="diag-th-chips">
          {m.thresholds.map((t) => <button key={t.kind} type="button" class="chip" aria-pressed={kind === t.kind} onClick={() => setKind(t.kind)}>{t.label}<span class="chip-sub">{p1(t.value)}</span></button>)}
          <button type="button" class="chip" aria-pressed={kind === 'custom'} onClick={() => setKind('custom')}>自訂</button>
        </div>
        {kind === 'custom' ? (
          <label class="field"><span>自訂門檻（%）</span>
            <input class="input" type="number" inputMode="decimal" value={custom} onInput={(e) => setCustom((e.target as HTMLInputElement).value)} onBlur={() => patch((c) => ({ ...c, threshold: { kind: 'custom', value: custom ? Number(custom) / 100 : null, why } }))} data-testid="diag-th-custom" />
          </label>
        ) : null}
        <label class="field"><span>為什麼選這個門檻（自己寫）</span>
          <input class="input" type="text" value={why} onInput={(e) => setWhy((e.target as HTMLInputElement).value)} onBlur={() => patch((c) => ({ ...c, threshold: { kind, value: kind === 'custom' ? value : null, why } }))} data-testid="diag-th-why" />
        </label>
        <Conclusion testid="diag-reverse-concl">{rv ? `門檻 ${p1(value)} 需要 NOPAT ${yi(rv.nopat)}` : '資料不足'}</Conclusion>
        {rv ? (
          <List testid="diag-reverse-rows">
            <Row label="需要的 NOPAT" sub={`現況 ${yi(rv.nopatNow)}`} value={yi(rv.nopat)} />
            <Row label="需要的營業利益" sub={`現況 ${yi(m.fy?.oi)}・稅率 ${p1(m.latest?.taxRate)}`} value={yi(rv.oi)} />
            <Row label="營業利益率不變時需要的營收" sub={`現況 ${yi(m.fy?.rev)}${ok(rv.revGap) ? `・差 ${rv.revGap >= 0 ? '+' : '−'}${fmtNum(Math.abs(rv.revGap * 100), 1)}%` : ''}`} value={yi(rv.rev)} />
            <Row label="營收不變時需要的營業利益率" sub={`現況 ${p1(m.opMargin)}${ok(rv.marginGap) ? `・差 ${pp(rv.marginGap)}` : ''}`} value={p1(rv.opMargin)} />
          </List>
        ) : <p class="ds-line">門檻或投入資本資料不足，無法反推。</p>}
      </Section>

      <Section title="價格的三個讀數" testid="diag-price" aside={s.price_date ? md(s.price_date) : undefined}
        info={<>
          <p>第四問的後半：現在的價格對應什麼。企業價值＝市值＋淨負債（有息負債＋租賃負債 − 現金）。三個讀數：企業價值 ÷ 投入資本、企業價值 ÷ NOPAT、隱含長期成長率。</p>
          <p>隱含成長由 EV＝NOPAT ×（1＋g）×（1 − g ÷ RONIC）÷（r − g）解出 g；r 固定用 {fmtNum(rules.capitalCost * 100, 0)}%（示意），RONIC（新投資的報酬率）用幾個假設各解一次，寫成區間。它很敏感，只用來跟近三年的營收成長對照方向。</p>
          <p>近三年營收年複合成長率沒有扣除併購與匯率，不是有機成長；有機成長可以自己查了手填。這裡只說方向，不說便宜或貴。</p>
        </>}>
        <Conclusion testid="diag-price-concl">{gs.length ? `隱含成長 ${p1(Math.min(...gs.map((x) => x.g as number)))}–${p1(Math.max(...gs.map((x) => x.g as number)))}` : '資料不足：解不出隱含成長'}</Conclusion>
        <List testid="diag-price-rows">
          <Row label="企業價值" sub={`市值 ${yi(s.mcap)}＋淨負債`} value={yi(m.ev)} />
          <Row label="企業價值 ÷ 投入資本" value={ok(m.evIc) ? `${fmtNum(m.evIc, 1)} 倍` : '資料不足'} />
          <Row label="企業價值 ÷ NOPAT" value={ok(m.evNopat) ? `${fmtNum(m.evNopat, 1)} 倍` : '資料不足'} />
        </List>
        <p class="wind-pile-h ui-foot"><strong><Term id="implied_growth">隱含長期成長率</Term></strong><span class="ui-muted">・r＝{fmtNum(rules.capitalCost * 100, 0)}%，換幾個 RONIC 假設</span></p>
        <List testid="diag-growth-rows">
          {m.growth.map((g) => <Row key={g.label} label={`RONIC＝${g.label}`} sub={ok(g.ronic) ? p1(g.ronic) : '資料不足'} value={ok(g.g) ? p1(g.g) : '解不出來'} />)}
        </List>
        <List testid="diag-cagr-rows">
          <Row label="近三年營收年複合成長" sub="未扣除併購與匯率，非有機成長" value={p1(m.revCagr3)} />
        </List>
        <label class="field"><span>有機成長（%；自己查了手填，選填）</span>
          <input class="input" type="number" inputMode="decimal" value={organic} onInput={(e) => setOrganic((e.target as HTMLInputElement).value)} onBlur={() => patch((c) => ({ ...c, manual: { ...c.manual, organic: organic ? Number(organic) / 100 : null } }))} data-testid="diag-organic" />
        </label>
        <p class="ds-line" data-testid="diag-expect-auto">{expectSentence(m) ?? '資料不足，沒有自動產生的句子。'}只說方向，不說便宜或貴。</p>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- ⑤ 判定

const VKEYS: { key: VerdictKey; title: string; rule: string }[] = [
  { key: 'level', title: '一、水準過底線', rule: '標準化 ROIC ≥ 同業籃子中位數，且不在最低五分之一 → 是，否則否' },
  { key: 'direction', title: '二、方向向上', rule: '三年 ΔROIC 與 Δ週轉率都 ≥ 0 → 是；一正一負 → 留意；都 < 0 → 否' },
  { key: 'expansion', title: '三、沒有低效擴張', rule: '低效擴張旗標沒亮 → 是' },
];
const VOPTS: Verdict[] = ['yes', 'watch', 'no'];

function VerdictPane({ m, s, card, patch, ruleVersion, acks }: { m: DiagModel; s: ResearchStock; card: CardState | undefined; patch: (fn: (c: CardState) => CardState) => void; ruleVersion: number; acks: Record<string, string> }) {
  const [edit, setEdit] = useState<VerdictKey | null>(null);
  const [why, setWhy] = useState('');
  const [mine, setMine] = useState<Verdict>('yes');
  const [breaker, setBreaker] = useState(card?.breaker?.text ?? '');
  const auto = expectSentence(m);
  const [expect, setExpect] = useState(card?.expect ?? auto ?? '');
  const [todo, setTodo] = useState(card?.todo ?? '');
  const [u1, setU1] = useState(card?.unsure?.[0] ?? '');
  const [u2, setU2] = useState(card?.unsure?.[1] ?? '');
  const [err, setErr] = useState<string | null>(null);
  // 規則版本：這張卡第一次打開時記下來
  useEffect(() => { if (card?.ruleVersion === undefined) patch((c) => ({ ...c, ruleVersion })); }, []);
  const open = (k: VerdictKey) => { setMine(card?.mine?.[k]?.v ?? m.verdicts[k]); setWhy(card?.mine?.[k]?.why ?? ''); setEdit(k); setErr(null); };
  const saveMine = () => {
    if (!edit) return;
    if (why.trim().length < 4) { setErr('寫一句依據（可以跟參考判定不同，但要說得出為什麼）'); return; }
    patch((c) => ({ ...c, mine: { ...c.mine, [edit]: { v: mine, why: why.trim() } } }));
    setEdit(null);
  };
  const confirmBreaker = () => {
    if (!/\d/.test(breaker)) { setErr('推翻條件要帶數字（例：資本週轉率兩年內沒有回到 1.20 次以上）'); return; }
    const d = m.drafts.find((x) => x.text === breaker.trim());
    patch((c) => ({ ...c, breaker: { text: breaker.trim(), confirmedAt: new Date().toISOString(), ...(d ? { metric: d.metric, op: d.op, value: d.value } : {}) } }));
    setErr(null);
  };
  const saveText = () => patch((c) => ({ ...c, expect, todo, unsure: [u1, u2] }));
  const px = s.price_1y.filter(ok);
  const chg = px.length >= 2 ? px[px.length - 1] / px[0] - 1 : null;
  const allYes = VKEYS.every((k) => m.verdicts[k.key] === 'yes');
  // 定期確認：本季（財報期別）與年度
  const quarter = s.ttm?.period ?? s.source.period ?? null;
  const ackQ = quarter ? acks[`card:${s.code}:${quarter}`] ?? null : null;
  const ackY = m.latest ? acks[`year:${m.latest.y}`] ?? null : null;
  const b = card?.breaker;
  const hit = b && b.metric && b.op && typeof b.value === 'number' && m.latest ? breakerHit({ metric: b.metric, op: b.op, value: b.value }, { turnover: m.latest.turnover, roic: m.latest.roic }) : null;
  const doAck = (key: string) => { void updateResearch((st) => ({ ...st, acks: { ...st.acks, [key]: new Date().toISOString() } })); };
  return (
    <>
      <Section title="三項規則判定" testid="diag-verdicts"
        info={<>
          <p>不給總評。只有三項寫明規則的判定，每一項兩欄：「參考判定」由規則自動產生；「我的判定」由你填，可以跟參考不同，但必須寫依據。</p>
          <p>規則裡的數字都可以調，調整要寫理由並留紀錄；這張卡下面會寫用的是第幾版規則。{RULE_NOTE}。</p>
        </>}>
        <Conclusion testid="diag-verdict-concl">{VKEYS.map((k) => VERDICT_TEXT[m.verdicts[k.key]]).join('・')}</Conclusion>
        {px.length >= 2 ? (
          <div class="ui-card diag-px" data-testid="diag-px">
            <span class="ui-foot ui-muted">填「我的判定」前先看近一年股價：{ok(chg) ? `${chg >= 0 ? '+' : '−'}${fmtNum(Math.abs(chg * 100), 0)}%` : '—'}</span>
            <MiniLine values={s.price_1y} w={120} h={32} />
          </div>
        ) : null}
        {allYes && ok(chg) && Math.abs(chg) >= 0.2 ? <p class="ds-line" data-testid="diag-px-hint">三項都過關，但股價近一年{chg < 0 ? '一直跌' : '已經漲了一大段'}：把「市場{chg < 0 ? '在擔心什麼' : '已經相信了什麼'}」寫進待查事項。</p> : null}
        <List tags chev testid="diag-verdict-rows">
          {VKEYS.map((k) => {
            const my = card?.mine?.[k.key];
            return (
              <Row key={k.key} label={k.title} subWide onClick={() => open(k.key)} testid={`diag-verdict-${k.key}`}
                sub={<span class="wind-lines"><span>{k.rule}</span><span>我的判定：{my ? `${VERDICT_TEXT[my.v]}——${my.why}` : '還沒填'}</span></span>}
                tag={tagOf(m.verdicts[k.key])} />
            );
          })}
        </List>
        <p class="ds-line">右邊的標籤是參考判定。點一列填我的判定。此卡使用的規則版本：第 {(card?.ruleVersion ?? ruleVersion) + 1} 版。</p>
      </Section>

      <Section title="推翻條件" testid="diag-breaker"
        info={<p>每張卡必須有一條帶數字的條件：什麼情況代表上面的判定錯了。系統依判定結果給幾條草稿，你確認或改寫之後才算完成。之後每季會用最新數字檢查有沒有被碰到，碰到時在今日流程提醒「該重看判定」——只是提醒回頭看，不是訊號。</p>}>
        <Conclusion testid="diag-breaker-concl">{cardDone(card) ? '已確認' : '還沒確認'}</Conclusion>
        {m.drafts.length ? (
          <div class="chips wrap" role="group" aria-label="推翻條件的草稿" data-testid="diag-breaker-drafts">
            {m.drafts.map((x) => <button key={x.text} type="button" class="chip" aria-pressed={breaker.trim() === x.text} onClick={() => setBreaker(x.text)}>{x.text}</button>)}
          </div>
        ) : null}
        <label class="field"><span>推翻條件（要有數字；可以改寫）</span>
          <textarea class="input" rows={2} value={breaker} onInput={(e) => setBreaker((e.target as HTMLTextAreaElement).value)} data-testid="diag-breaker-text" />
        </label>
        {err && !edit ? <p class="ds-line" data-testid="diag-breaker-err">{err}</p> : null}
        <Button variant="fill" block onClick={confirmBreaker} testid="diag-breaker-confirm">{cardDone(card) ? '更新推翻條件' : '確認推翻條件'}</Button>
        {card?.breaker?.confirmedAt ? <p class="ds-line">確認於 {md(card.breaker.confirmedAt.slice(0, 10))}：{card.breaker.text}</p> : null}
      </Section>

      <Section title="定期確認" testid="diag-acks"
        info={<p>診斷卡不是寫完就結束：每季財報公告後看一次最新數字與推翻條件，每年年報後重看生意型態與同業籃子還對不對。確認只代表「看過了」，跟交易無關。</p>}>
        <List testid="diag-ack-rows">
          <Row label={`${quarter ?? '本季'}：最新數字與推翻條件`} sub={ackQ ? `已看過（${md(ackQ.slice(0, 10))}）` : hit ? '推翻條件被碰到：該重看判定' : '還沒看過'} onClick={quarter ? () => doAck(`card:${s.code}:${quarter}`) : undefined} noChev testid="diag-ack-quarter" />
          {m.latest ? <Row label={`${m.latest.y} 年報後：型態與同業籃子`} sub={ackY ? `已重看（${md(ackY.slice(0, 10))}）` : '還沒重看'} onClick={() => doAck(`year:${m.latest!.y}`)} noChev testid="diag-ack-year" /> : null}
        </List>
        <p class="ds-line">點一列＝確認看過。今日流程的「研究節奏」會跟著打勾。</p>
      </Section>

      <Section title="手填欄位" testid="diag-notes">
        <label class="field"><span>市場預期一句（預帶自動產生的句子，可以改）</span>
          <textarea class="input" rows={2} value={expect} onInput={(e) => setExpect((e.target as HTMLTextAreaElement).value)} onBlur={saveText} data-testid="diag-expect" />
        </label>
        <label class="field"><span>待查事項</span>
          <textarea class="input" rows={2} value={todo} onInput={(e) => setTodo((e.target as HTMLTextAreaElement).value)} onBlur={saveText} data-testid="diag-todo" />
        </label>
        <label class="field"><span>最沒把握的假設（一）</span>
          <input class="input" type="text" value={u1} onInput={(e) => setU1((e.target as HTMLInputElement).value)} onBlur={saveText} data-testid="diag-unsure-1" />
        </label>
        <label class="field"><span>最沒把握的假設（二）</span>
          <input class="input" type="text" value={u2} onInput={(e) => setU2((e.target as HTMLInputElement).value)} onBlur={saveText} data-testid="diag-unsure-2" />
        </label>
        <p class="ds-line">這些欄位只有你能寫；離開欄位時自動存檔，會跟著備份匯出。</p>
      </Section>

      <Section title="誤用檢查" testid="diag-misuse"
        info={<p>ROIC 最常見的幾種誤用，逐項自動檢查：只看單一年度、同業籃子跨產業、超額現金沒扣、無形資產密集型沒做資本化、把增量 ROIC 拿去比較、用了事後才知道的數字。</p>}>
        <List tags testid="diag-misuse-rows">
          {m.misuse.map((x) => <Row key={x.id} label={x.text} tag={<Tag tone={x.ok ? 'strong' : 'neutral'}>{x.ok ? '通過' : '提醒'}</Tag>} />)}
        </List>
      </Section>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit ? VKEYS.find((k) => k.key === edit)!.title : ''}>
        {edit ? (
          <div data-testid="diag-mine-sheet">
            <p class="ds-line">參考判定：{VERDICT_TEXT[m.verdicts[edit]]}（{VKEYS.find((k) => k.key === edit)!.rule}）</p>
            <div class="chips wrap" role="group" aria-label="我的判定">
              {VOPTS.map((v) => <button key={v} type="button" class="chip" aria-pressed={mine === v} onClick={() => setMine(v)} data-testid={`diag-mine-${v}`}>{VERDICT_TEXT[v]}</button>)}
            </div>
            <label class="field"><span>依據（必填）</span>
              <textarea class="input" rows={3} value={why} onInput={(e) => setWhy((e.target as HTMLTextAreaElement).value)} data-testid="diag-mine-why" data-autofocus />
            </label>
            {err ? <p class="ds-line" data-testid="diag-mine-err">{err}</p> : null}
            <Button variant="fill" block onClick={saveMine} testid="diag-mine-save">儲存我的判定</Button>
          </div>
        ) : null}
      </Sheet>
    </>
  );
}

/** 個股頁「生意體質」卡要用的摘要（標題事實句與同業分布）；沒有資料 → null */
export function diagSummary(s: ResearchStock | null, research: ResearchState | null): { m: DiagModel; title: ComponentChildren } | null {
  if (!s || s.status !== 'ok') return null;
  const m = diagModel(s, research?.cards[s.code], research?.rules ?? DEFAULT_RULES);
  if (!m.latest || !ok(m.latest.roic)) return null;
  const range = m.range ? `（區間 ${p1(m.range.lo)}–${p1(m.range.hi)}）` : '';
  const peer = m.pos.rank !== null && m.pos.n >= 5 ? `・同業 ${m.pos.n} 家中第 ${fmtNum(m.pos.rank, 0)}` : '・同業不足 5 家';
  return { m, title: `標準化 ROIC ${p1(m.latest.roic)}${range}${peer}` };
}
