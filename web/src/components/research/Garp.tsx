/**
 * 成長對不對得起價格的共用區塊（2026-12-27，M1）：價格的三層、三個成長率、要維持幾年、三項判定。
 * Freddy 選股 › ⑥ 成長 與 公司研究 › 價格 用同一份，數字來自 lib/research/garp。只有白、灰：這些不是漲跌。
 */
import { ok } from '../../lib/research/score';
import { type GV, GV_TEXT, type GarpInputs, type GarpKey, type GarpResult, GARP, type Layers, ORGANIC_NOTE, paidText, yearsText } from '../../lib/research/garp';
import { NO_DATA, p0, p1, yi } from '../../lib/research/text';
import { Conclusion } from '../kit';
import { List, Row, Section, Tag } from '../ui';

const LAYER_NAMES: { key: keyof Layers; name: string; what: string }[] = [
  { key: 'asset', name: '資產', what: '重新蓋一家一樣的公司要花多少（用投入資本代替）' },
  { key: 'moat', name: '護城河', what: '現有獲利能力超出資產的部分' },
  { key: 'growth', name: '成長', what: '價格超出現有獲利能力的部分' },
];

/** 三層占比的橫條：三段都是正的才畫（有負的那一層沒辦法疊在同一條上，改看下面的數字） */
function LayerBar({ l }: { l: Layers }) {
  const xs = LAYER_NAMES.map((n) => l[n.key]);
  if (xs.some((v) => v < 0)) return null;
  return (
    <div class="g3-stack" role="img" aria-label={LAYER_NAMES.map((n) => `${n.name} ${p0(l[n.key])}`).join('、')} data-testid="garp-stack">
      {LAYER_NAMES.map((n, i) => <span key={n.key} class={`g3-seg s${i}`} style={{ flexGrow: Math.max(l[n.key], 0.001) }}>{l[n.key] >= 0.14 ? <b>{n.name}</b> : null}</span>)}
    </div>
  );
}

/** 一句話：價格有多少付給成長 */
export function layerSentence(l: Layers | null): string {
  if (!l) return NO_DATA;
  if (l.growth <= 0) return '價格沒有付給成長';
  return `價格有 ${p0(l.growth)} 付給成長`;
}

export function LayersSection({ r, x, k }: { r: GarpResult; x: GarpInputs; k: number }) {
  const l = r.layers;
  const amount: Record<keyof Layers, number | null> = { asset: x.ic, moat: ok(x.nopat) && ok(x.ic) ? x.nopat / k - x.ic : null, growth: ok(x.ev) && ok(x.nopat) ? x.ev - x.nopat / k : null };
  return (
    <Section title="價格的三層" testid="garp-layers"
      info={<>
        <p>把企業價值拆成三層，越往上越不可靠：資產（投入資本）、護城河（稅後營業利益 ÷ 資本成本，再減掉資產）、成長（企業價值減掉稅後營業利益 ÷ 資本成本）。方法來源：Freddy《法人級選股實戰》第 6 則。</p>
        <p>護城河那一層是負的，代表賺不到資本成本；成長那一層是負的，代表價格比「完全不成長」的價值還低。</p>
        <p>稅後營業利益用最新年度。營業利益率近 {GARP.cycle_years} 年高低差 {GARP.margin_range * 100} 個百分點以上、而且來回過的公司，改用這段期間的平均利潤率乘上最新營收，避免高峰年把護城河灌大。</p>
        <p>研發是主要資產的公司另算一版：把研發支出當成投資攤提，成長層會變小。兩個口徑並排，寫成區間。</p>
      </>}>
      <Conclusion testid="garp-layers-concl">{layerSentence(l)}{l && r.rdLayers && l.growth > 0 && Math.abs(l.growth - r.rdLayers.growth) >= 0.015 ? `（研發資本化後 ${p0(r.rdLayers.growth)}）` : ''}</Conclusion>
      {l ? <LayerBar l={l} /> : null}
      <List testid="garp-layer-rows">
        {LAYER_NAMES.map((n) => <Row key={n.key} label={n.name} sub={n.what} value={l ? p0(l[n.key]) : NO_DATA} value2={yi(amount[n.key])} />)}
        <Row label="企業價值" sub="市值＋有息負債＋租賃負債 − 現金" strong value={yi(x.ev)} />
      </List>
      {x.why.all || x.why.ev || x.why.paid ? <p class="ds-line" data-testid="garp-layers-why">{x.why.all ?? x.why.ev ?? x.why.paid}。</p> : null}
      {x.nopatKind === 'cycle' ? <p class="ds-line" data-testid="garp-cycle">利潤率來回波動大：獲利能力用近 {GARP.cycle_years} 年平均利潤率算，{yi(x.nopat)}；最新年度是 {yi(x.nopatLatest)}。</p> : null}
      {r.rdLayers ? <p class="ds-line" data-testid="garp-rd">研發資本化口徑：資產 {p0(r.rdLayers.asset)}、護城河 {p0(r.rdLayers.moat)}、成長 {p0(r.rdLayers.growth)}。</p> : null}
    </Section>
  );
}

/** 「價格要求 5.6%–7.7%」「價格要求至少 14.6%」「再高的成長也撐不起現在的價格」 */
export function paidPhrase(r: Pick<GarpResult, 'lo' | 'hi' | 'over'>): string {
  const t = paidText(r);
  return !t ? '算不出價格要求的成長' : /^\d|^−/.test(t) ? `價格要求 ${t}` : t.startsWith('至少') ? `價格要求${t}` : t;
}

interface Rate { key: string; name: string; lo: number | null; hi: number | null; open: boolean; value: string; sub: string }

/** 三個成長率要顯示的文字與數字（表格與交接單共用） */
export function rateRows(r: GarpResult, x: GarpInputs): Rate[] {
  const actual = x.organic ?? x.total;
  return [
    { key: 'paid', name: '付了多少', lo: r.lo, hi: r.hi, open: r.over, value: paidText(r) ?? NO_DATA, sub: x.why.all ?? x.why.ev ?? x.why.paid ?? `現在的價格要求未來 ${r.assume.years} 年每年成長` },
    { key: 'done', name: '做到多少', lo: actual, hi: actual, open: false, value: p1(actual), sub: x.organicKind ? ORGANIC_NOTE[x.organicKind] : x.why.organic ?? NO_DATA },
    { key: 'afford', name: '養得起多少', lo: x.noCapital ? null : x.sustain, hi: x.noCapital ? null : x.sustain, open: false,
      value: x.noCapital ? '不需外部資金' : ok(x.sustain) ? p1(x.sustain) : NO_DATA,
      sub: ok(x.sustain) && ok(x.incr) && ok(x.reinvest) ? `增量 ROIC ${p1(x.incr)} × 再投資率 ${p1(x.reinvest)}` : x.why.sustain ?? NO_DATA },
  ];
}

export function RatesSection({ r, x }: { r: GarpResult; x: GarpInputs }) {
  const rows = rateRows(r, x);
  const nums = rows.flatMap((q) => [q.lo, q.hi]).filter(ok);
  const lo = Math.min(0, ...nums); const hi = Math.max(0.05, ...nums) * 1.12;
  const at = (v: number) => `${(Math.min(1, Math.max(0, (v - lo) / (hi - lo))) * 100).toFixed(2)}%`;
  const yt = yearsText(r);
  const actual = x.organic ?? x.total;
  return (
    <Section title="三個成長率" testid="garp-rates"
      info={<>
        <p>付了多少：固定一組假設，只讓前 {r.assume.years} 年的成長率變動，反推現在的價格要求每年成長多少。換三組假設各算一次，寫成區間。</p>
        <p>做到多少：近 {GARP.growth_years} 個會計年度的營收年複合成長。期間內的併購支出合計達最新營收 {GARP.acq_rev * 100}% 時標「含併購」，不當成有機成長；查得到有機成長可以在「我的假設」填。匯率影響沒有扣。</p>
        <p>養得起多少：增量 ROIC × 再投資率。只用來回答一個是非題：做到的成長有沒有超過公司自己養得起的。投入資本沒有增加時，成長沒有用到外部資金。</p>
      </>}>
      <Conclusion testid="garp-rates-concl">{!paidText(r) ? NO_DATA : `${paidPhrase(r)}${ok(actual) ? `，做到 ${p1(actual)}` : ''}`}</Conclusion>
      <div class="ui-list g3" data-testid="garp-rate-rows">
        {rows.map((q) => (
          <div key={q.key} class="ui-row g3-row" data-testid={`garp-rate-${q.key}`} aria-label={`${q.name} ${q.value}，${q.sub}`} role="group">
            <span class="g3-name">{q.name}</span>
            <span class="g3-track" aria-hidden="true">
              <i class="g3-zero" style={{ left: at(0) }} />
              {q.lo !== null && q.hi !== null
                ? q.key === 'paid'
                  ? <i class={`g3-band ${q.open ? 'open' : ''}`} style={{ left: at(q.lo), right: q.open ? '0%' : `calc(100% - ${at(q.hi)})` }} />
                  : <i class={`g3-fill ${q.lo < 0 ? 'neg' : ''}`} style={{ left: at(Math.min(0, q.lo)), width: `calc(${at(Math.max(0, q.lo))} - ${at(Math.min(0, q.lo))})` }} />
                : null}
            </span>
            <span class="g3-v ui-num">{q.value}</span>
            <span class="g3-sub ui-foot ui-muted">{q.sub}</span>
          </div>
        ))}
      </div>
      <List testid="garp-hold">
        <Row label="照現在的成長要維持幾年" subWide sub={yt && ok(actual) ? `每年 ${p1(actual)}，要維持這麼久才撐得起現在的價格` : ok(actual) && actual <= r.assume.g2 ? `現在的成長 ${p1(actual)} 不比長期成長 ${p1(r.assume.g2)} 高，問這題沒有意義` : NO_DATA} value={yt ?? '—'} />
      </List>
      <details class="tech">
        <summary>三組假設各算一次</summary>
        <List testid="garp-paid-rows">
          {r.paid.map((q) => <Row key={q.key} label={q.label} sub={`前段新資本報酬 ${p1(q.r1)}・之後 ${p1(q.r2)}`} value={q.over ? '撐不起' : ok(q.g) ? p1(q.g) : '—'} value2={q.years === null ? undefined : Number.isFinite(q.years) ? `${q.years.toFixed(1)} 年` : `超過 ${GARP.max_hold_years} 年`} />)}
        </List>
        <p class="ds-line">「撐不起」＝在這組假設下，再高的成長也算不到現在的價格。</p>
      </details>
    </Section>
  );
}

export const GARP_RULES: { key: GarpKey; title: string; rule: string }[] = [
  { key: 'paid', title: '一、付的沒超過做到的', rule: `價格要求的成長 ≤ 有機成長；差 ${GARP.verdict.near * 100} 個百分點以內或區間跨過 → 邊界` },
  { key: 'afford', title: '二、做到的沒超過養得起的', rule: '有機成長 ≤ 增量 ROIC × 再投資率' },
  { key: 'quality', title: '三、成長的品質', rule: `有機占總成長 ${GARP.verdict.organic_share * 10} 成以上，而且低效擴張旗標沒亮` },
];

export const gvTag = (v: GV) => <Tag tone={v === 'yes' ? 'strong' : 'neutral'}>{GV_TEXT[v]}</Tag>;

/** 每一項判定的一句依據（畫面與交接單共用） */
export function garpWhy(key: GarpKey, r: GarpResult, x: GarpInputs): string {
  const v = r.verdicts[key];
  const actual = x.organic ?? x.total;
  const done = ok(x.organic) ? `有機成長 ${p1(x.organic)}` : ok(x.total) ? `總成長 ${p1(x.total)}（${x.organicKind === 'acq' ? '含併購' : '資料補抓中'}）` : '沒有成長率';
  if (key === 'paid') {
    const paid = paidText(r);
    if (!paid) return x.why.all ?? x.why.ev ?? x.why.paid ?? '算不出價格要求的成長';
    return `${paidPhrase(r)}，${done}${v === 'na' && ok(actual) ? '：總成長只是上限，拆不出有機成長就不判定' : ''}`;
  }
  if (key === 'afford') return x.noCapital ? `${done}；投入資本沒有增加，不靠外部資金` : ok(x.sustain) ? `${done}，養得起約 ${p1(x.sustain)}` : x.why.sustain ?? NO_DATA;
  if (ok(x.total) && x.total <= 0) return `近 ${GARP.growth_years} 年營收沒有成長，沒有成長可以檢查`;
  const flag = x.flag === null ? '低效擴張旗標資料不足' : x.flag ? '低效擴張旗標亮了' : '低效擴張旗標沒亮';
  return ok(x.organic) && ok(x.total) ? `有機占總成長 ${p0(x.organic / x.total)}，${flag}` : `${x.why.organic ?? '拆不出有機成長'}；${flag}`;
}

export function GarpVerdicts({ r, x, mine, onOpen }: { r: GarpResult; x: GarpInputs; mine?: Partial<Record<GarpKey, { v: GV; why: string }>>; onOpen?: (k: GarpKey) => void }) {
  return (
    <Section title="三項規則判定" testid="garp-verdicts"
      info={<>
        <p>不給總評。三項都過，只代表成長沒有明顯對不起價格；不過或落在邊界也不用淘汰，它告訴你這家公司該先研究什麼。</p>
        <p>右邊是參考判定，由規則產生。{onOpen ? '點一列可以填自己的判定與依據，不填也可以。' : ''}低效擴張：資本成長在同業最快的三成，而 ROIC 三年下滑。</p>
      </>}>
      <Conclusion testid="garp-verdict-concl">{GARP_RULES.map((k) => GV_TEXT[r.verdicts[k.key]]).join('・')}</Conclusion>
      <List tags chev={!!onOpen} testid="garp-verdict-rows">
        {GARP_RULES.map((k) => (
          <Row key={k.key} label={k.title} subWide onClick={onOpen ? () => onOpen(k.key) : undefined} testid={`garp-verdict-${k.key}`} tag={gvTag(r.verdicts[k.key])}
            sub={<span class="wind-lines"><span>{garpWhy(k.key, r, x)}</span>{mine?.[k.key] ? <span>我的判定：{GV_TEXT[mine[k.key]!.v]}——{mine[k.key]!.why}</span> : null}</span>} />
        ))}
      </List>
    </Section>
  );
}
