/**
 * Vincent 公司頁 › 估值：先選工具，再把目前價格翻成假設（反推），最後用自己的假設試算與估情境期望值。
 * 不產生目標價；所有試算結果都標明是哪些假設算出來的。計算在 lib/vincent/value.ts。
 */
import { useState } from 'preact/hooks';
import { Conclusion, Interp } from '../../components/kit';
import { Button, Card, List, Row, Section, Seg, StatGrid, Table } from '../../components/ui';
import { fmtNum } from '../../lib/format';
import { MAX_SCENARIOS, type Scenario } from '../../lib/vincent/case';
import { dimensionResults, fmtKind, signedPct, vincentConfig } from '../../lib/vincent/screen';
import {
  MARGIN_LABEL, type MarginKey, type ReverseInputs, expectedValue, impliedAt, impliedRoe, priceMove, reverseInputs, suggestTool, valueAt,
} from '../../lib/vincent/value';
import { type CaseNote, CheckRows } from './shared';
import { type CompanyData, dimension, yi } from './tabs';

const P = vincentConfig.params;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const options = (xs: number[]) => xs.map((v) => [String(v), pct(v)] as const);
const MARGINS = (['low', 'mid', 'now'] as MarginKey[]);

/** 百分比輸入（畫面是 %，回傳小數）；空白或不是數字 → null */
function PctInput({ id, label, value, onChange, hint }: { id: string; label: string; value: number | null; onChange: (v: number | null) => void; hint?: string }) {
  const [text, setText] = useState(value === null ? '' : String(Math.round(value * 1000) / 10));
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <input id={id} class="input" type="number" inputMode="decimal" value={text} placeholder={hint}
        onInput={(e) => { const s = (e.target as HTMLInputElement).value; setText(s); const v = Number(s); onChange(s.trim() === '' || !Number.isFinite(v) ? null : v / 100); }} />
    </div>
  );
}
function NumInput({ id, label, value, onChange }: { id: string; label: string; value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(Math.round(value * 100) / 100));
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <input id={id} class="input" type="number" inputMode="decimal" value={text}
        onInput={(e) => { const s = (e.target as HTMLInputElement).value; setText(s); const v = Number(s); onChange(s.trim() === '' || !Number.isFinite(v) ? null : v); }} />
    </div>
  );
}

// ---------------------------------------------------------------- 反推與試算（非金融業）

function Reverse({ x, past, intrinsic }: { x: ReverseInputs; past: number | null; intrinsic: number | null }) {
  const [r, setR] = useState<number>(P.r);
  const [ronic, setRonic] = useState<number>(P.ronic);
  const [margin, setMargin] = useState<MarginKey>('mid');
  const [g, setG] = useState<number | null>(past === null ? 0.05 : Math.max(-0.05, Math.min(Math.round(past * 100) / 100, P.r - 0.02)));
  const now = impliedAt(x, margin, r, ronic);
  const value = g === null ? null : valueAt(x.margins[margin] * x.rev, g, r, ronic);
  const equity = value === null ? null : value - x.netDebt;
  const gapPct = equity === null || !x.mcap ? null : equity / x.mcap - 1;
  const rows = P.r_options.map((rr) => ({ r: rr, cells: MARGINS.map((m) => impliedAt(x, m, rr, ronic)) }));
  return (
    <>
      <Section title="價格要求公司做到什麼" testid="vc-reverse" info={<><p>把目前的企業價值（市值＋有息負債＋租賃負債−現金）代回永續成長公式，解出長期成長率：EV＝NOPAT×(1+g)×(1−g÷RONIC)÷(r−g)。NOPAT＝利潤率×近四季營收。</p><p>這是「價格裡已經包含的假設」，不是預測。解不出來代表價格要求超出公式範圍。</p></>}>
        <Seg options={options(P.r_options)} value={String(r)} onChange={(v) => setR(Number(v))} label="折現率（要求報酬）" small testid="vc-r" />
        <p class="ui-foot ui-muted vc-seg-cap">折現率</p>
        <Seg options={options(P.ronic_options)} value={String(ronic)} onChange={(v) => setRonic(Number(v))} label="新投入資本報酬率" small testid="vc-ronic" />
        <p class="ui-foot ui-muted vc-seg-cap">新投入資本報酬率（多成長要先投入多少錢）</p>
        <Seg options={MARGINS.map((m) => [m, MARGIN_LABEL[m]] as const)} value={margin} onChange={setMargin} label="常態利潤率" small testid="vc-margin" />
        <p class="ui-foot ui-muted vc-seg-cap">常態利潤率：近 {x.years} 年 {MARGIN_LABEL[margin]} {fmtKind(x.margins[margin], 'pct')}</p>
        <Conclusion testid="vc-implied">{now === null ? '超出公式範圍' : `價格要求長期成長約 ${fmtKind(now, 'pct')}`}</Conclusion>
        <Card>
          <StatGrid items={[
            { label: '過去營收 5 年年化', value: fmtKind(past, 'pct') },
            { label: '再投資率 × 增量 ROIC', value: fmtKind(intrinsic, 'pct') },
            { label: '市值', value: yi(x.mcap) },
            { label: '企業價值', value: yi(x.ev) },
          ]} />
        </Card>
        {now !== null && past !== null ? (
          <Interp testid="vc-implied-note">{now > past ? '價格要求的成長比過去做到的快。' : '價格要求的成長不超過過去做到的。'}</Interp>
        ) : null}
      </Section>

      <Section title="換個假設看" testid="vc-matrix" info={<p>同一個價格，在不同折現率與利潤率下要求的長期成長率。差很多代表結論主要來自假設，不是來自公司。</p>}>
        <Table caption="反推成長率的敏感度" rowKey={(y: (typeof rows)[number]) => String(y.r)} rows={rows} cols={[
          { key: 'r', label: '折現率', render: (y) => pct(y.r) },
          ...MARGINS.map((m, i) => ({ key: m, label: MARGIN_LABEL[m], render: (y: (typeof rows)[number]) => fmtKind(y.cells[i], 'pct') })),
        ]} />
      </Section>

      <Section title="用我的成長率試算" testid="vc-forward" info={<p>反過來：如果你認為長期成長是這麼多，用上面選的折現率、新投入資本報酬率和利潤率，算出對應的股權價值，和目前市值比較。假設一改，結果就跟著改。</p>}>
        <Card class="vc-form">
          <PctInput id="vc-g" label="我的長期成長率（%）" value={g} onChange={setG} />
        </Card>
        <Card>
          <StatGrid items={[
            { label: '對應的股權價值', value: yi(equity) },
            { label: '和目前市值相比', value: gapPct === null ? '—' : fmtKind(gapPct, 'pct', 0), testid: 'vc-forward-gap' },
          ]} />
        </Card>
        {g !== null && value === null ? <Interp>成長率要低於折現率與新投入資本報酬率。</Interp> : null}
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- 金融業：股價淨值比

export function PbView({ pb, roe, roeWhy }: { pb: number | null; roe: number | null; roeWhy?: string }) {
  const [r, setR] = useState<number>(P.r);
  const [g, setG] = useState<number | null>(0.03);
  const need = g === null ? null : impliedRoe(pb, r, g);
  return (
    <Section title="股價淨值比要求的 ROE" testid="vc-pb" info={<p>永續成長公式的股價淨值比版本：P/B＝(ROE−g)÷(r−g)，反過來 ROE＝g＋P/B×(r−g)。</p>}>
      <Seg options={options(P.r_options)} value={String(r)} onChange={(v) => setR(Number(v))} label="股權的要求報酬" small />
      <p class="ui-foot ui-muted vc-seg-cap">股權的要求報酬</p>
      <Card class="vc-form"><PctInput id="vc-pb-g" label="長期成長率（%）" value={g} onChange={setG} /></Card>
      <Conclusion testid="vc-pb-sum">{need === null ? '缺股價淨值比或假設不合理' : `目前價格要求長期 ROE 約 ${fmtKind(need, 'pct')}`}</Conclusion>
      <Card><StatGrid items={[{ label: '股價淨值比', value: pb === null ? '—' : fmtKind(pb, 'x') }, { label: '近 3 年 ROE', value: fmtKind(roe, 'pct') }]} /></Card>
      {roe === null && roeWhy ? <Interp>近 3 年 ROE 資料不足：{roeWhy}。</Interp> : null}
    </Section>
  );
}

// ---------------------------------------------------------------- 雙擊與雙殺

function Double({ pe }: { pe: number | null }) {
  const [growth, setGrowth] = useState<number | null>(0.1);
  const [years, setYears] = useState<number | null>(3);
  const [to, setTo] = useState<number | null>(pe === null ? null : Math.round(pe));
  const move = pe !== null && growth !== null && years !== null && to !== null ? priceMove(growth, years, pe, to) : null;
  return (
    <Section title="獲利和本益比一起變會怎樣" testid="vc-double" info={<p>股價變動可以拆成「獲利變多少」乘上「本益比變多少」。兩者同向時放大（一起升或一起降），反向時互相抵銷。不含股利。</p>}>
      {pe === null ? <Conclusion>目前沒有本益比，無法試算</Conclusion> : (
        <>
          <Card class="vc-form">
            <PctInput id="vc-eg" label="每股盈餘每年成長（%）" value={growth} onChange={setGrowth} />
            <NumInput id="vc-yr" label="年數" value={years} onChange={setYears} />
            <NumInput id="vc-pe1" label={`到時的本益比（現在 ${pe.toFixed(1)}）`} value={to} onChange={setTo} />
          </Card>
          <Conclusion testid="vc-double-sum">{move === null ? '請填完三個數字' : `股價約 ${signedPct(move.total)}`}</Conclusion>
          {move ? (
            <Card>
              <StatGrid items={[
                { label: '獲利帶來', value: signedPct(move.fromEps) },
                { label: '本益比帶來', value: signedPct(move.fromMultiple) },
              ]} />
            </Card>
          ) : null}
        </>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- 情境

const DEFAULT_SCENARIOS: Scenario[] = [
  { name: '樂觀', prob: null, ret: null, note: '' }, { name: '基本', prob: null, ret: null, note: '' }, { name: '悲觀', prob: null, ret: null, note: '' },
];

export function ScenarioCard({ note }: { note: CaseNote }) {
  const list = note.vc.scenarios;
  const res = expectedValue(list);
  const set = (i: number, patch: Partial<Scenario>) => note.setCase({ ...note.vc, scenarios: list.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <Section title="情境與期望值" testid="vc-scenarios" info={<><p>把幾種可能的結果各給一個機率和報酬，加總得到期望值。要同時看最差情境的虧損扛不扛得住：期望值是正的，也可能在最差情境下賠到無法再來。</p><p>下檔要說得出憑什麼有限（現金資產、穩定現金流、可出售的事業）；只因為「已經跌很多」不算。</p></>}>
      {!list.length ? <Button block onClick={() => note.setCase({ ...note.vc, scenarios: DEFAULT_SCENARIOS })} testid="vc-sc-start">建立三個情境</Button> : null}
      {list.map((s, i) => (
        <Card key={i} class="vc-form vc-scenario" testid="vc-scenario">
          <div class="field"><label for={`vc-sn-${i}`}>情境</label><input id={`vc-sn-${i}`} class="input" value={s.name} onInput={(e) => set(i, { name: (e.target as HTMLInputElement).value })} /></div>
          <div class="vc-two">
            <PctProb id={`vc-sp-${i}`} label="機率（%）" value={s.prob} onChange={(v) => set(i, { prob: v })} />
            <PctProb id={`vc-sr-${i}`} label="報酬（%）" value={s.ret} onChange={(v) => set(i, { ret: v })} />
          </div>
          <div class="field"><label for={`vc-so-${i}`}>什麼情況會走到這裡</label><textarea id={`vc-so-${i}`} class="input" rows={2} value={s.note} onInput={(e) => set(i, { note: (e.target as HTMLTextAreaElement).value })} /></div>
          <button type="button" class="btn small danger" onClick={() => note.setCase({ ...note.vc, scenarios: list.filter((_, j) => j !== i) })}>移除這個情境</button>
        </Card>
      ))}
      {list.length ? (
        <>
          {list.length < MAX_SCENARIOS ? <Button block onClick={() => note.setCase({ ...note.vc, scenarios: [...list, { name: '', prob: null, ret: null, note: '' }] })} testid="vc-sc-add">新增情境</Button> : null}
          <Conclusion testid="vc-sc-sum">{res.expected === null ? `機率合計 ${fmtNum(res.sum, 0)}%（要填完且合計 100%）` : `期望報酬 ${fmtNum(res.expected, 1)}%`}</Conclusion>
          {res.worst !== null ? <p class="ui-foot ui-muted">最差情境 {fmtNum(res.worst, 0)}%・最好情境 {fmtNum(res.best as number, 0)}%</p> : null}
        </>
      ) : null}
    </Section>
  );
}
/** 情境的機率與報酬存「百分比數字」（不是小數） */
function PctProb({ id, label, value, onChange }: { id: string; label: string; value: number | null; onChange: (v: number | null) => void }) {
  return <NumInput id={id} label={label} value={value} onChange={onChange} />;
}

export default function ValuePane({ d, note }: { d: CompanyData; note: CaseNote }) {
  const { row, research } = d;
  const tool = suggestTool(row);
  const x = row.fin ? null : reverseInputs(research, P.margin_years);
  return (
    <>
      <Section title="先用哪一個工具" testid="vc-tool">
        <List><Row label={tool.name} sub={tool.why} subWide /></List>
        <p class="ui-foot ui-muted">歷史本益比區間是「今天和過去一樣」的假設；生意改變了，區間就不能照用。</p>
      </Section>
      {row.fin ? <PbView pb={row.pb} roe={row.roe3} roeWhy={row.why.roe3} />
        : typeof x === 'string' ? <Section title="價格要求公司做到什麼" testid="vc-reverse"><Conclusion>{x}</Conclusion></Section>
          : <Reverse x={x as ReverseInputs} past={row.rev_cagr5} intrinsic={row.intrinsic} />}
      <Section title="市場預期" testid="vc-expect"><CheckRows results={dimensionResults(dimension('expectation'), row)} /></Section>
      <Double pe={row.pe} />
      <ScenarioCard note={note} />
    </>
  );
}
