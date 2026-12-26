/**
 * 標準化 ROIC 的共用區塊（2026-12-27 從 pages/research/Diag.tsx 抽出；重構 11）：診斷卡與公司研究用同一份，同一個數字不會兩邊不一樣。
 * 計算都在 lib/research/diag、lib/research/roic；這裡只負責畫。
 */
import type { ComponentChildren } from 'preact';
import { fmtNum } from '../../lib/format';
import type { DiagModel } from '../../lib/research/diag';
import { ok } from '../../lib/research/score';
import type { Rules } from '../../lib/research/state';
import { p1, pp, x2, yi } from '../../lib/research/text';
import type { ResearchStock } from '../../lib/research/types';
import { barScale } from '../../lib/tailwind';
import { BarRow } from '../BarRows';
import { Conclusion, Term } from '../kit';
import { BarSeries, MONO, SeriesChart } from '../SeriesChart';
import { List, Row, Section } from '../ui';
import '../../styles/etf.css';
import '../../styles/explore.css';
import '../../styles/research.css';

/** 標準化 ROIC：分子、分母展開 */
export function StdSection({ m, s }: { m: DiagModel; s: ResearchStock }) {
  const fy = m.fy; const lp = m.latest;
  const std = lp?.roic ?? null;
  return (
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
  );
}

/** 這個數字是真的嗎：幾個同樣合理的口徑各算一次，寫成區間。children＝診斷卡的手動輸入 */
export function ChecksSection({ m, children, compact = false }: { m: DiagModel; children?: ComponentChildren; /** 只列有算出來的版本，不逐項寫為什麼沒算 */ compact?: boolean }) {
  const std = m.latest?.roic ?? null;
  const applied = m.versions.filter((v) => v.applies && ok(v.roic));
  const scale = barScale(applied.map((v) => v.roic), std);
  const top = m.range?.top ?? null;
  return (
    <Section title="這個數字是真的嗎" testid="diag-checks"
      info={<>
        <p>第一問：同一家公司，換幾個同樣合理的口徑各算一次，ROIC 落在哪個區間、哪一個調整影響最大。</p>
        <p>超額現金：另算一版不扣（把全部現金留在分母）當反例。商譽：分母扣掉商譽與併購取得的無形資產再算一版。租賃：把租賃負債加進分母。設備老舊：累計折舊占固定資產毛額明顯高於同業中位數（高 10 個百分點以上）時，分母改用毛額。無形資產：只對無形資產密集型做，研發費用以 5 年直線攤銷資本化（可改 3 年看差異）。在建工程（延伸）：未完工程占投入資本 20% 以上時，分母扣掉它。</p>
        <p>固定資產毛額、累計折舊、未完工程在財報附註。抓不到的公司顯示「資料不足」，可以自己查年報後手動輸入；不拿估計值頂替。</p>
      </>}>
      <Conclusion testid="diag-range">{m.range ? `調整後 ${p1(m.range.lo)}–${p1(m.range.hi)}` : '資料不足'}</Conclusion>
      <p class="wind-legend ui-foot ui-muted" data-audit-skip=""><span><i class="wk wk-zero" aria-hidden="true" />0%</span><span><i class="wk wk-mkt" aria-hidden="true" />標準化 {p1(std)}</span></p>
      <List class="attr-bars wind-bars" testid="diag-version-rows">
        {(compact ? applied : m.versions).map((v) => (
          <BarRow key={v.key} name={v.label} sub={v.applies ? undefined : '不計'}
            bar={{ kind: 'wind', value: v.applies ? v.roic : null, market: std, x: scale.x, over: scale.over }}
            value={v.applies && ok(v.roic) ? p1(v.roic) : '—'} valueSub={v.applies && ok(v.delta) && v.key !== 'std' ? `${v.delta >= 0 ? '+' : '−'}${fmtNum(Math.abs(v.delta * 100), 1)}` : undefined}
            label={`${v.label} ${v.applies ? p1(v.roic) : '不計'}`} testid={`diag-version-${v.key}`} />
        ))}
      </List>
      {compact ? null : <List testid="diag-version-notes">
        {m.versions.filter((v) => v.note).map((v) => <Row key={v.key} label={v.label} subWide sub={v.note} />)}
      </List>}
      <List testid="diag-three-lines">
        <Row label="調整後區間" value={m.range ? `${p1(m.range.lo)}–${p1(m.range.hi)}` : '資料不足'} />
        <Row label="影響最大的一項" sub={top && ok(top.delta) ? `移動 ${pp(top.delta)}` : undefined} value={top ? top.label : '—'} />
        <Row label="事實" subWide sub={top && ok(top.delta) && ok(std) ? `標準化 ${p1(std)}；${top.label}之後是 ${p1(top.roic)}。` : '可以比較的版本不足。'} />
      </List>
      {children}
      <p class="ds-line">每列第二行＝跟標準化差幾個百分點。只描述數字，不下評語。</p>
    </Section>
  );
}

/** ROIC 樹：利潤率 × 週轉率 */
export function TreeSection({ m, s }: { m: DiagModel; s: ResearchStock }) {
  return (
    <Section title="ROIC 樹" testid="diag-tree"
      info={<p>ROIC＝NOPAT 率（NOPAT ÷ 營收）× 資本週轉率（營收 ÷ 平均投入資本）。同樣的 ROIC，可以來自高利潤率、低週轉，也可以相反——那是兩種不同的生意。圖上的曲線是相同 ROIC 的等高線；實心點是這家公司（含商譽、不含商譽、研發資本化三個版本），空心點是同業。</p>}>
      <Tree m={m} s={s} />
      <List testid="diag-tree-rows">
        {m.tree.map((t) => <Row key={t.key} label={t.label} sub={ok(t.margin) && ok(t.turnover) ? `NOPAT 率 ${p1(t.margin)} × 週轉 ${x2(t.turnover)}` : t.key === 'rd_cap' && !m.intangible ? '不是無形資產密集型，不做' : '資料不足'} value={ok(t.roic) ? p1(t.roic) : '—'} />)}
      </List>
    </Section>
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

/** 壞年份剩多少 */
export function BadSection({ m, rules }: { m: DiagModel; rules: Rules }) {
  const pts = m.series.filter((p) => ok(p.roic)).slice(-10);
  const dates = pts.map((p) => `${p.y}-12-31`);
  const peerLine = pts.map((p) => { const v = m.peerMedianByYear.find((x) => x.y === p.y)?.v; return ok(v) ? v * 100 : null; });
  return (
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
  );
}

/** 同業位置 */
export function PeersSection({ m, s, rules, compact = false }: { m: DiagModel; s: ResearchStock; rules: Rules; /** 同業清單收起來 */ compact?: boolean }) {
  const peer = s.peers;
  const std = m.latest?.roic ?? null;
  const peerList = (
    <List chev testid="diag-peer-rows">
      {(peer?.rows ?? []).filter((p) => p.code !== s.code).map((p) => (
        <Row key={p.code} label={<>{p.name}<span class="ui-muted"> {p.code}</span></>} value={p1(p.roic[String(m.latest?.y ?? 0)])} href={`#/stock/${p.code}`} />
      ))}
    </List>
  );
  return (
    <Section title="同業位置" testid="diag-peers" aside={peer?.name ?? undefined}
      info={<p>最新年度的標準化 ROIC 在同業籃子裡排第幾、同業中位數多少。這是「水準過底線」那一項判定的依據：大於等於同業中位數，而且不在最低五分之一。全市場的百分位是跨產業的比較，只供參考。</p>}>
      <Conclusion testid="diag-peer-concl">{m.pos.rank !== null && m.pos.n >= 5 ? `同業 ${m.pos.n} 家中第 ${fmtNum(m.pos.rank, 0)}・中位數 ${p1(m.pos.median)}` : '同業不足 5 家：資料不足'}</Conclusion>
      {peer?.note ? <p class="ds-line">{peer.note}</p> : null}
      <PeerDots own={std} s={s} year={m.latest?.y ?? 0} median={m.pos.median} />
      {compact ? <details class="tech"><summary>同業 {(peer?.rows ?? []).length} 家的 ROIC</summary>{peerList}</details> : peerList}
      <List>
        <Row label="ROIC 減資本成本" sub={`資本成本固定示意 ${fmtNum(rules.capitalCost * 100, 0)}%；只是讀數，不參與任何判定`} value={ok(std) ? pp(std - rules.capitalCost) : '資料不足'} testid="diag-spread" />
      </List>
    </Section>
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

/** 三年方向：ROIC、週轉率、利潤率的變動 */
export function DirSection({ m, compact = false }: { m: DiagModel; /** 只留圖，不列逐年數字 */ compact?: boolean }) {
  const d = m.dir;
  const dates = m.split.map((x) => `${x.y}-12-31`);
  return (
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
      {compact ? null : <List testid="diag-split-rows">
        {m.split.slice(-5).map((x) => <Row key={x.y} label={`${x.y}`} sub={`利潤率 ${pp(x.margin)}・週轉率 ${pp(x.turnover)}`} value={pp(x.margin + x.turnover)} />)}
      </List>}
    </Section>
  );
}

/** 低效擴張旗標 */
export function FlagSection({ m }: { m: DiagModel }) {
  return (
    <Section title="低效擴張旗標" testid="diag-flag"
      info={<p>兩個條件都成立才亮：三年投入資本成長率落在同業籃子最快的 30%（名次 ≤ 家數 × 0.3 無條件進位），而且三年 ΔROIC 小於 0。只差一步的照規則記「沒亮」，原始數字留在這裡。同業（含自己）不足 5 家時是資料不足。</p>}>
      <Conclusion testid="diag-flag-concl">{m.flag.on === null ? '資料不足' : m.flag.on ? '旗標亮了：資本長得快，ROIC 卻下滑' : '旗標沒亮'}</Conclusion>
      <List testid="diag-flag-rows">
        <Row label="投入資本成長的名次" sub={`最快的 30%＝前 ${m.flag.cut} 名`} value={m.flag.icRank !== null ? `${m.flag.n} 家中第 ${fmtNum(m.flag.icRank, 0)}` : '資料不足'} />
        <Row label="三年 ΔROIC" value={pp(m.flag.dRoic)} />
      </List>
    </Section>
  );
}

/** 增量 ROIC：只分型態 */
export function IncrSection({ m }: { m: DiagModel }) {
  const typeText: Record<string, string> = { A: 'A：資本增加', B: 'B：資本沒增加、NOPAT 增加', C: 'C：資本與 NOPAT 都沒增加' };
  return (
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
  );
}
