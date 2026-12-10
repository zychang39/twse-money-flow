/**
 * 探索 › 研究流程・第一階段 › ③ 排名（2026-12-10；#/explore/attribution?seg=rank&rv=table|robust|chart|log；DECISIONS #476）。
 * 方法來源：Freddy《法人級選股實戰》第 4 則與作業 2（只取方法，說明自己寫）。定義見 METHODOLOGY §4.12.5；計算 lib/research/score。
 * QMV＝品質、動能、估值三個分數：每個指標在「這份名單」裡排名（0–10 分），所以分數只在這份名單裡有意義，永遠跟原始數字並排。
 * 不是全市場的絕對分數，也不是個股頁的四環分數（那一組有籌碼、沒有名單內排名）。金融保險另外比，不進排名。
 * 依規則產生，只排研究順序；不是策略訊號，不進策略庫、選股、回測。
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Conclusion, Term } from '../../components/kit';
import { Button, List, Row, Section, Seg } from '../../components/ui';
import { loadSummary } from '../../data/api';
import { updateResearch } from '../../db/research';
import { useAsync, useSegParam } from '../../hooks';
import { fmtNum, md } from '../../lib/format';
import { rawOf } from '../../lib/research/pool';
import {
  GROUP_NAME, GROUPS, HINT_TEXT, type MetricDef, type PoolItem, QMV_METRICS, type QmvRow, type QmvTable, type Weights, hintOf, momentumNet, ok, peDiscount,
  qmvTable, remarks, robustness, sameWindMomentum,
} from '../../lib/research/score';
import { type QSnapRow, changeWeights, picksIssue, saveQSnapshot, snapDiff } from '../../lib/research/state';
import type { ResearchMetrics } from '../../lib/research/types';
import type { PoolData } from './Pool';

const VIEWS = [['table', '排名表'], ['robust', '穩健性'], ['chart', '圖'], ['log', '紀錄']] as const;
type View = (typeof VIEWS)[number][0];
const RULE_NOTE = '依規則產生，只排研究順序';
const sc = (v: number | null) => (v === null ? '—' : fmtNum(v, 1));
const sgn = (v: number, d = 1) => `${v >= 0 ? '+' : '−'}${fmtNum(Math.abs(v), d)}`;

/** 原始數字的寫法（跟分數並排）；沒有數字 → 資料不足 */
function rawText(d: MetricDef, row: QmvRow, peYears?: number | null): string {
  const v = row.metrics[d.key].v;
  if (v === null) {
    if (d.key === 'peRel') return row.raw?.pe === null || row.raw?.pe === undefined ? '資料不足：近四季虧損，沒有本益比' : `資料不足：本益比歷史${typeof peYears === 'number' ? `只有 ${fmtNum(peYears, 1)} 年` : '不滿 5 年'}`;
    return '資料不足';
  }
  if (d.fmt === 'pct') return `${sgn(v * 100)}%`.replace(/^\+/, d.key === 'roic3' ? '' : '+');
  if (d.fmt === 'pp') return `${fmtNum(v, 1)} 個百分點`;
  if (d.fmt === 'x') return `${v < 0 ? '−' : ''}${fmtNum(Math.abs(v), 2)} 倍`;
  const dis = peDiscount(row.raw?.pe, row.raw?.peMed5);
  return `${dis !== null ? `${sgn(dis * 100, 0)}%` : '—'}（本益比 ${fmtNum(row.raw?.pe ?? null, 1)}÷中位數 ${fmtNum(row.raw?.peMed5 ?? null, 1)}）`;
}
const medianText = (d: MetricDef, t: QmvTable): string => {
  const m = t.median[d.key];
  if (m === null) return '—';
  return d.fmt === 'pct' ? `${fmtNum(m * 100, 1)}%` : d.fmt === 'pp' ? `${fmtNum(m, 1)} 點` : d.fmt === 'x' ? `${fmtNum(m, 2)} 倍` : `${sgn((m - 1) * 100, 0)}%`;
};

export function RankPane({ d, file, quarter }: { d: PoolData; file: ResearchMetrics | null; quarter: string | null }) {
  const summary = useAsync(loadSummary, []);
  const [view, setView] = useSegParam<View>(VIEWS.map(([v]) => v), 'table', 'rv', 'research-rank-view');
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const r = d.research;
  const fin = d.views.filter((v) => v.fin);
  const pool: PoolItem[] = useMemo(() => d.views.filter((v) => !v.fin).map((v) => ({ code: v.entry.code, sector: v.sector, raw: rawOf(d.metrics.get(v.entry.code)) })), [d.views, d.metrics]);
  const table = useMemo(() => qmvTable(pool, r.weights), [pool, r.weights.join()]);
  const robust = useMemo(() => robustness(pool), [pool]);
  const ranked = table.rows.filter((x) => x.rank !== null);
  const nMax = Math.max(0, ...Object.values(table.n));
  // 第一次看到排名：記下時間，之後改權重要提醒
  useEffect(() => { if (ranked.length >= 2 && !r.rankedAt) void updateResearch((s) => (s.rankedAt ? s : { ...s, rankedAt: new Date().toISOString() })); }, [ranked.length, r.rankedAt]);
  if (!file) return <div class="seg-pane" data-testid="rank-pane"><p class="ds-line" data-testid="rank-nodata">排名需要的原始數字還沒有產生（下一次資料更新後出現）。</p></div>;
  if (!pool.length) {
    return (
      <div class="seg-pane" data-testid="rank-pane">
        <List chev><Row label="優勢池還沒有可以排名的公司" subWide sub="排名只在優勢池裡做（金融保險另外比）：先到 ② 優勢池列名單" href="#/explore/attribution?seg=pool" testid="rank-empty" /></List>
      </div>
    );
  }
  return (
    <div class="seg-pane" data-testid="rank-pane">
      <Seg options={VIEWS} value={view} onChange={setView} label="排名的分頁" small testid="rank-view" />
      {nMax < 5 ? <p class="ds-line" data-testid="rank-few">家數太少（{nMax} 家有數字），排名參考性低：至少 5 家才分得出高下。</p> : null}
      {view === 'table' ? <TablePane d={d} table={table} tied={robust.tied} nameOf={nameOf} file={file} quarter={quarter} fin={fin.map((v) => v.entry.code)} />
        : view === 'robust' ? <RobustPane robust={robust} nameOf={nameOf} />
          : view === 'chart' ? <ChartPane table={table} nameOf={nameOf} hi={r.rules.hint.hi} />
            : <LogPane d={d} table={table} nameOf={nameOf} />}
    </div>
  );
}

// ---------------------------------------------------------------- 排名表

function TablePane({ d, table, tied, nameOf, file, quarter, fin }: {
  d: PoolData; table: QmvTable; tied: Set<string>; nameOf: (c: string) => string; file: ResearchMetrics; quarter: string | null; fin: string[];
}) {
  const r = d.research;
  const [open, setOpen] = useState<string | null>(null);
  const [why, setWhy] = useState(r.picks.why);
  const rule = r.rules.hint;
  const ranked = table.rows.filter((x) => x.rank !== null);
  const top3 = ranked.slice(0, 3).map((x) => x.code);
  const picks = r.picks.codes.filter((c) => table.rows.some((x) => x.code === c));
  const issue = picksIssue(picks, top3, why);
  const same = sameWindMomentum(table.rows, rule);
  const toggle = (code: string) => { void updateResearch((s) => ({ ...s, picks: { ...s.picks, codes: s.picks.codes.includes(code) ? s.picks.codes.filter((c) => c !== code) : [...s.picks.codes, code] } })); };
  const snapRows = (): QSnapRow[] => table.rows.map((x) => ({ code: x.code, raw: x.raw, q: x.q, m: x.m, v: x.v, total: x.total, rank: x.rank, hint: hintOf(x.q, x.m, x.v, rule).id }));
  const saved = quarter ? r.qsnaps.find((q) => q.id === quarter) : null;
  const saveSnap = () => {
    if (!quarter) return;
    void updateResearch((s) => ({ ...saveQSnapshot(s, { id: quarter, at: new Date().toISOString(), date: file.date, weights: s.weights, rows: snapRows() }), picks: { ...s.picks, why }, acks: { ...s.acks, [`qmv:${quarter}`]: new Date().toISOString() } }));
  };
  return (
    <>
      <Section title="QMV 排名" testid="rank-table" aside={`資料至 ${md(file.date)}`}
        info={<>
          <p>QMV 是三個分數：品質（Q）、動能（M）、估值（V）。每個指標在這份名單裡排名，分數＝10 ×（N − 名次）÷（N − 1），第一名 10 分、最後一名 0 分；N 是這個指標有數字的家數（方法來源：第 4 則）。</p>
          <p>Q＝ROIC 近 3 年均值、毛利率標準差（低為佳）、淨負債／EBITDA（低為佳）三個分數的平均；M＝12-1M 與 6-1M 相對報酬的平均；V＝本益比相對自身 5 年中位數（低為佳）與自由現金流殖利率的平均。缺資料的指標不算，只平均有的；只剩一個指標時標「只有一條腿」。</p>
          <p>綜合＝Q、M、V 依權重加權（目前 {r.weights.join('／')}）。前三名只是位置，不是門檻。分數是名單內的相對排名：換一份名單，同一家公司的分數就不一樣，所以分數永遠跟原始數字並排——點任一列展開。</p>
          <p>這不是個股頁的四環分數：四環是全市場口徑的絕對分數，而且有籌碼那一項；QMV 沒有籌碼，只在自己的名單裡比。{RULE_NOTE}，不是策略訊號。</p>
        </>}>
        <Conclusion testid="rank-concl">{ranked.length} 家・權重 {r.weights.join('／')}</Conclusion>
        <div class="qmv" role="table" aria-label="QMV 排名表" data-testid="qmv-table">
          <div class="qmv-head ui-foot ui-muted" role="row">
            <span role="columnheader">名次</span><span role="columnheader">公司</span>
            <span role="columnheader"><Term id="qmv_q">Q</Term></span><span role="columnheader"><Term id="qmv_m">M</Term></span><span role="columnheader"><Term id="qmv_v">V</Term></span><span role="columnheader">綜合</span>
          </div>
          {table.rows.map((x) => {
            const h = hintOf(x.q, x.m, x.v, rule);
            const picked = picks.includes(x.code);
            const isOpen = open === x.code;
            return (
              <div key={x.code} class={`qmv-item ${x.rank !== null && x.rank <= 3 ? 'top' : ''}`} role="rowgroup">
                <button type="button" class="qmv-row ui-tap" role="row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : x.code)} data-testid={`qmv-row-${x.code}`}
                  aria-label={`${nameOf(x.code)}：${x.rank !== null ? `第 ${x.rank} 名，綜合 ${sc(x.total)}` : '資料不足'}`}>
                  <span class="qmv-rank" role="cell">{x.rank ?? '—'}</span>
                  <span class="qmv-name" role="cell">
                    <span class="qmv-n">{nameOf(x.code)}</span>
                    <span class="ui-foot ui-muted qmv-sub">{([x.code, picked ? '已圈選' : null, tied.has(x.code) ? '實質平手' : null, x.total === null ? `資料不足：缺${GROUPS.filter((g) => x[g.toLowerCase() as 'q' | 'm' | 'v'] === null).map((g) => GROUP_NAME[g]).join('、')}` : null].filter(Boolean) as string[]).map((t, i) => <span key={t}>{i ? '・' : ''}{t}</span>)}</span>
                  </span>
                  <span role="cell" class="ui-num">{sc(x.q)}</span><span role="cell" class="ui-num">{sc(x.m)}</span><span role="cell" class="ui-num">{sc(x.v)}</span>
                  <span role="cell" class="ui-num qmv-total">{sc(x.total)}</span>
                </button>
                {isOpen ? <Detail x={x} table={table} hint={h} picked={picked} onPick={() => toggle(x.code)} tied={tied.has(x.code)} rule={rule} peYears={d.metrics.get(x.code)?.peYears} /> : null}
              </div>
            );
          })}
        </div>
        <p class="ds-line">前三名只是位置，不是門檻。點一列展開七個指標的原始數字、名次與分數。{RULE_NOTE}。</p>
        {same ? <p class="ds-line" data-testid="rank-same">動能高分的 {same.codes.map(nameOf).join('、')} 都在「{same.sector}」：這幾家的動能是同一陣風。</p> : null}
        {fin.length ? <p class="ds-line" data-testid="rank-fin">金融保險另外比，不進排名：{fin.map(nameOf).join('、')}。</p> : null}
      </Section>

      <Section title="圈選" testid="rank-picks"
        info={<>
          <p>從排名裡圈 2–3 家帶進 ④ 診斷：診斷一家要花不少時間，圈太多看不完。圈的不是前三名可以，但要寫一句理由——排名只是位置，你可能有排名沒算到的資訊。</p>
          <p>每季財報公告截止後存一份快照（名單、八個原始數字、分數、權重、提示），下一季就能並排看「哪個分數變了、因為哪個原始數字」。</p>
        </>}>
        <Conclusion testid="rank-picked">{picks.length ? `已圈 ${picks.length} 家：${picks.map(nameOf).join('、')}` : '還沒有圈選'}</Conclusion>
        {picks.some((c) => !top3.includes(c)) ? (
          <label class="field"><span>圈的不是前三名：寫一句理由</span>
            <textarea class="input" rows={2} value={why} onInput={(e) => setWhy((e.target as HTMLTextAreaElement).value)} onBlur={() => void updateResearch((s) => ({ ...s, picks: { ...s.picks, why } }))} data-testid="rank-pick-why" />
          </label>
        ) : null}
        {issue ? <p class="ds-line" data-testid="rank-pick-issue">{issue}</p> : null}
        <div class="pool-actions">
          <Button variant="fill" onClick={saveSnap} disabled={!quarter} testid="rank-save-snap">{saved ? `更新 ${quarter} 的快照` : `存 ${quarter ?? '本季'} 的快照`}</Button>
          <Button href="#/explore/attribution?seg=diag" testid="rank-to-diag">帶進診斷</Button>
        </div>
        <p class="ds-line">{saved ? `${quarter} 的快照存於 ${md(saved.at.slice(0, 10))}。` : '這一季還沒有存快照。'}快照在「紀錄」分頁可以跟上一季並排看。</p>
      </Section>
    </>
  );
}

function Detail({ x, table, hint, picked, onPick, tied, rule, peYears }: { x: QmvRow; table: QmvTable; hint: { id: number | null; near: string[] }; picked: boolean; onPick: () => void; tied: boolean; rule: { hi: number }; peYears?: number | null }) {
  const notes = remarks(x, table);
  const net = momentumNet(x.raw?.rel12, x.raw?.sectorRel12);
  return (
    <div class="qmv-detail" data-testid={`qmv-detail-${x.code}`}>
      {GROUPS.map((g) => (
        <div key={g}>
          <p class="wind-pile-h ui-foot"><strong>{GROUP_NAME[g]} {g}：{sc(x[g.toLowerCase() as 'q' | 'm' | 'v'])}</strong>{x.legs[g] === 1 ? <span class="ui-muted">・只有一條腿</span> : null}</p>
          <List>
            {QMV_METRICS.filter((m) => m.group === g).map((m) => {
              const c = x.metrics[m.key];
              return (
                <Row key={m.key} label={<Term id={m.term}>{m.label}</Term>} subWide
                  sub={`${rawText(m, x, peYears)}・${m.dir === 'high' ? '高為佳' : '低為佳'}・名單中位數 ${medianText(m, table)}`}
                  value={c.score === null ? '—' : fmtNum(c.score, 1)} value2={c.rank === null ? '不計' : `${table.n[m.key]} 家中第 ${fmtNum(c.rank, c.rank % 1 ? 1 : 0)}`} />
              );
            })}
          </List>
        </div>
      ))}
      <List>
        <Row label="12-1M 扣掉類股" subWide sub={net === null ? '資料不足：沒有類股的同期報酬' : `個股相對報酬 − ${x.sector ?? '類股'}同期相對報酬（刻意做粗的減法）`} value={net === null ? '—' : `${sgn(net * 100)}%`} testid="qmv-net" />
      </List>
      {hint.id ? <p class="ds-line" data-testid="qmv-hint">研究提示：{HINT_TEXT[hint.id]}？（高＝{fmtNum(rule.hi, 1)} 分以上；提示是問題，不是結論）</p> : <p class="ds-line">沒有符合的研究提示。</p>}
      {hint.near.length ? <p class="ds-line">{hint.near.join('、')}（差 0.2 分內；Q {fmtNum(x.q, 2)}／M {fmtNum(x.m, 2)}／V {fmtNum(x.v, 2)}）。</p> : null}
      {notes.length || tied ? <p class="ds-line" data-testid="qmv-remarks">備註：{[...notes, tied ? '換一組權重名次會變：實質平手' : null].filter(Boolean).join('；')}。</p> : null}
      <div class="pool-actions">
        <Button variant={picked ? 'plain' : 'fill'} onClick={onPick} testid="qmv-pick">{picked ? '取消圈選' : '圈起來帶進診斷'}</Button>
        <Button href={`#/stock/${x.code}`}>個股頁</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 穩健性

function RobustPane({ robust, nameOf }: { robust: ReturnType<typeof robustness>; nameOf: (c: string) => string }) {
  return (
    <Section title="換五組權重各排一次" testid="rank-robust"
      info={<>
        <p>權重是事先定的，但沒有哪一組權重是唯一正確的。這裡用五組同樣合理的權重各排一次：40／30／30、33／33／33、50／25／25、30／30／40、30／40／30（Q／M／V）。</p>
        <p>名次在各組之間會互換的公司，分數差距小於權重的任意性，在主表標「實質平手」：不要把它們的先後當成結論。</p>
      </>}>
      <Conclusion>{robust.tied.size ? `${robust.tied.size} 家的名次會隨權重改變` : '五組權重的名次完全相同'}</Conclusion>
      <List testid="rank-robust-rows">
        {robust.sets.map((s) => (
          <Row key={s.weights.join()} label={s.weights.join('／')} subWide sub={s.top.length ? s.top.map((c, i) => `${i + 1} ${nameOf(c)}`).join('・') : '沒有可以排名的公司'} />
        ))}
      </List>
      <p class="ds-line">{robust.tied.size ? <><Term id="qmv_tie">實質平手</Term>：{[...robust.tied].map(nameOf).join('、')}。</> : null}每一列是那組權重的前四名。{RULE_NOTE}。</p>
    </Section>
  );
}

// ---------------------------------------------------------------- 圖

/** 散布圖：橫軸 V、縱軸 Q、圓的大小是 M；座標軸固定 0–10（換名單、換權重都不跳動）；「Q 高且 V 高」那一格淡淡標出 */
function ChartPane({ table, nameOf, hi }: { table: QmvTable; nameOf: (c: string) => string; hi: number }) {
  const W = 320; const H = 300; const L = 30; const B = 28; const T = 10; const R = 10;
  const px = (v: number) => L + (v / 10) * (W - L - R);
  const py = (q: number) => T + (1 - q / 10) * (H - T - B);
  const pts = table.rows.filter((r) => ok(r.q) && ok(r.v));
  return (
    <Section title="Q × V（圓的大小是 M）" testid="rank-chart"
      info={<p>橫軸是估值分數 V（越右邊相對自己的歷史越便宜、現金流殖利率越高），縱軸是品質分數 Q，圓越大動能分數 M 越高。右上角淡色的格子是「Q 高且 V 高」（都 ≥ {fmtNum(hi, 1)} 分）。分數都是名單內的排名，不是絕對水準；原始數字在排名表展開看。</p>}>
      <div class="ui-card">
        <svg viewBox={`0 0 ${W} ${H}`} class="qmv-chart" role="img" aria-label={`Q 對 V 的散布圖，共 ${pts.length} 家`} data-testid="qmv-chart">
          <rect x={px(hi)} y={py(10)} width={px(10) - px(hi)} height={py(hi) - py(10)} class="qc-zone" />
          {[0, 5, 10].map((t) => (
            <g key={t}>
              <line x1={px(t)} x2={px(t)} y1={py(0)} y2={py(10)} class="qc-grid" />
              <line x1={px(0)} x2={px(10)} y1={py(t)} y2={py(t)} class="qc-grid" />
              <text x={px(t)} y={H - 10} class="qc-tick" text-anchor="middle">{t}</text>
              <text x={L - 6} y={py(t) + 4} class="qc-tick" text-anchor="end">{t}</text>
            </g>
          ))}
          <text x={px(10)} y={H - 1} class="qc-axis" text-anchor="end">V 估值 →</text>
          <text x={2} y={T + 2} class="qc-axis">Q</text>
          {pts.map((r) => (
            <g key={r.code}>
              <circle cx={px(r.v as number)} cy={py(r.q as number)} r={ok(r.m) ? 4 + r.m * 1.1 : 3} class={ok(r.m) ? 'qc-dot' : 'qc-dot hollow'} />
              <text x={px(r.v as number)} y={py(r.q as number) - (ok(r.m) ? 7 + r.m * 1.1 : 6)} class="qc-label" text-anchor="middle">{r.code}</text>
            </g>
          ))}
        </svg>
      </div>
      <List testid="rank-chart-rows">
        {table.rows.map((r) => (
          <Row key={r.code} label={<>{nameOf(r.code)}<span class="ui-muted"> {r.code}</span></>} sub={r.total === null ? '資料不足' : `綜合 ${sc(r.total)}`} value={`Q ${sc(r.q)}・M ${sc(r.m)}・V ${sc(r.v)}`} />
        ))}
      </List>
      <p class="ds-line">空心小圓＝沒有動能分數。{RULE_NOTE}。</p>
    </Section>
  );
}

// ---------------------------------------------------------------- 紀錄：權重、季快照

function LogPane({ d, table, nameOf }: { d: PoolData; table: QmvTable; nameOf: (c: string) => string }) {
  const r = d.research;
  const [w, setW] = useState<[string, string, string]>([String(r.weights[0]), String(r.weights[1]), String(r.weights[2])]);
  const [why, setWhy] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const to = w.map((x) => Number(x)) as Weights;
  const apply = async () => {
    const e = await updateResearch((s) => changeWeights(s, to, why, new Date().toISOString()));
    setErr(e);
    if (!e) setWhy('');
  };
  const snaps = r.qsnaps;
  const prev = snaps.length >= 2 ? snaps[snaps.length - 2] : null;
  const last = snaps.length ? snaps[snaps.length - 1] : null;
  const diff = last && prev ? snapDiff(prev, last.rows) : [];
  const label: Record<string, string> = Object.fromEntries(QMV_METRICS.map((m) => [m.key, m.label]));
  return (
    <>
      <Section title="權重" testid="rank-weights"
        info={<>
          <p>規則先定、看到結果不回頭改。預設 Q 40／M 30／V 30。要改可以，但必須寫理由，並且留下紀錄（時間、改前改後、理由）。</p>
          <p>如果已經看過排名才改，會多一行提醒：權重定了，就不要因為不喜歡排名而改。真的有理由（例：名單裡多半是景氣循環股，想降低單一年度品質的比重），寫下來。</p>
        </>}>
        <Conclusion>目前 {r.weights.join('／')}（Q／M／V）</Conclusion>
        {r.rankedAt ? <p class="ds-line" data-testid="rank-weight-warn">已經看過排名了（{md(r.rankedAt.slice(0, 10))}）：定了就不要因為不喜歡排名而改。</p> : null}
        <div class="rs-weights">
          {(['Q', 'M', 'V'] as const).map((g, i) => (
            <label key={g} class="field"><span>{g} {GROUP_NAME[g]}</span>
              <input class="input" type="number" inputMode="numeric" value={w[i]} onInput={(e) => setW(w.map((x, k) => (k === i ? (e.target as HTMLInputElement).value : x)) as [string, string, string])} data-testid={`rank-w-${g}`} />
            </label>
          ))}
        </div>
        <label class="field"><span>理由（必填）</span>
          <input class="input" type="text" value={why} onInput={(e) => setWhy((e.target as HTMLInputElement).value)} data-testid="rank-w-why" />
        </label>
        {err ? <p class="ds-line" data-testid="rank-w-err">{err}</p> : null}
        <Button variant="fill" block onClick={() => void apply()} testid="rank-w-save">改權重並留紀錄</Button>
        {r.weightLog.length ? (
          <List testid="rank-w-log">
            {[...r.weightLog].reverse().map((x) => (
              <Row key={x.at} label={`${x.from.join('／')} → ${x.to.join('／')}`} subWide sub={`${md(x.at.slice(0, 10))}・${x.why}${x.afterRanking ? '・看過排名之後才改' : ''}`} />
            ))}
          </List>
        ) : <p class="ds-line">還沒有改過權重。</p>}
      </Section>

      <Section title="季快照" testid="rank-snaps" aside={`${snaps.length} 份`}>
        <Conclusion>{last ? `最新 ${last.id}（${last.rows.filter((x) => x.rank !== null).length} 家，權重 ${last.weights.join('／')}）` : '還沒有快照'}</Conclusion>
        {last && prev ? (
          <>
            <p class="wind-pile-h ui-foot"><strong>{prev.id} → {last.id}</strong><span class="ui-muted">・哪個分數變了、因為哪個原始數字</span></p>
            <List testid="rank-snap-diff">
              {diff.length ? diff.map((x) => (
                <Row key={x.code} label={<>{nameOf(x.code)}<span class="ui-muted"> {x.code}</span></>} subWide
                  sub={x.changed.length ? `變動的原始數字：${x.changed.map((k) => label[k] ?? (k === 'pe' ? '本益比' : k === 'peMed5' ? '本益比 5 年中位數' : k)).join('、')}` : '原始數字沒有變'}
                  value={x.dTotal === null ? '—' : `綜合 ${sgn(x.dTotal)}`} value2={x.dRank === null ? undefined : x.dRank === 0 ? '名次不變' : `名次 ${x.dRank < 0 ? '往前' : '往後'} ${Math.abs(x.dRank)}`} />
              )) : <Row label="兩份快照沒有相同的公司" />}
            </List>
          </>
        ) : <p class="ds-line">{last ? '下一季存了快照之後，這裡會並排顯示變動。' : '在「排名表」分頁按「存快照」。每季財報公告截止後存一次。'}</p>}
        {snaps.length ? (
          <List testid="rank-snap-list">
            {[...snaps].reverse().map((s) => (
              <Row key={s.id} label={s.id} subWide sub={`存於 ${md(s.at.slice(0, 10))}・資料至 ${md(s.date)}・權重 ${s.weights.join('／')}・前三名 ${s.rows.filter((x) => x.rank !== null).slice(0, 3).map((x) => nameOf(x.code)).join('、') || '—'}`} />
            ))}
          </List>
        ) : null}
        <p class="ds-line">目前這份名單有 {table.rows.filter((x) => x.rank !== null).length} 家可以排名。快照會跟著備份匯出。</p>
      </Section>
    </>
  );
}
