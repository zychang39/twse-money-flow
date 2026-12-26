/**
 * 探索 › 研究流程・第一階段 › ④ 診斷：ROIC 診斷卡（2026-12-10；#/explore/attribution?seg=diag&code=&dv=；個股頁 #/stock/:code/roic 共用；DECISIONS #476）。
 * 方法來源：Freddy《法人級選股實戰》第 5 則（只取方法，說明自己寫）。定義見 METHODOLOGY §4.12.6；計算 lib/research/roic、lib/research/diag。
 * 四個問題各一個分頁，最後是判定：① 數字（標準化口徑展開、五項檢查的區間、ROIC 樹）② 壞年份（近 5 年／景氣循環 10 年、同業位置）
 * ③ 方向（三年變動與拆解、低效擴張旗標、增量 ROIC 的型態）④ 價格（門檻反推、三個價格讀數、隱含成長）⑤ 判定（三項規則判定、推翻條件、手填欄位、誤用檢查）。
 * 不給總評、不用固定門檻當及格線：只跟同業籃子比；資本成本 9% 只是讀數，不參與任何判定。手填欄位系統不代寫。
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Conclusion, MiniLine, Term } from '../../components/kit';
import { Sheet } from '../../components/Sheet';
import { Picks } from '../../components/research/Picks';
import { BadSection, ChecksSection, DirSection, FlagSection, IncrSection, PeersSection, StdSection, TreeSection } from '../../components/research/Roic';
import { Button, List, Row, Section, Seg, Tag } from '../../components/ui';
import { loadResearchStock, loadSummary } from '../../data/api';
import { updateResearch, useResearch } from '../../db/research';
import { useAsync, useSegParam } from '../../hooks';
import { fmtNum, md } from '../../lib/format';
import { type DiagModel, cardDone, diagModel, expectSentence, reverseView } from '../../lib/research/diag';
import { BIZ_LABEL, type BizType, VERDICT_TEXT, type Verdict, breakerHit } from '../../lib/research/roic';
import { ok } from '../../lib/research/score';
import { type CardState, DEFAULT_RULES, type ResearchState, type VerdictKey } from '../../lib/research/state';
import { p1, pp, span1, yi } from '../../lib/research/text';
import type { ResearchStock } from '../../lib/research/types';
import { navigate, useRoute } from '../../router';
import type { PoolData } from './Pool';

const VIEWS = [['num', '數字'], ['bad', '壞年份'], ['dir', '方向'], ['price', '價格'], ['verdict', '判定']] as const;
type View = (typeof VIEWS)[number][0];
const RULE_NOTE = '依規則產生，只排研究順序';
const tagOf = (v: Verdict) => <Tag tone={v === 'yes' ? 'strong' : 'neutral'}>{VERDICT_TEXT[v]}</Tag>;

/** ④ 診斷分段：從圈出的 2–3 家裡挑一張卡；也可以開其他股票 */
export function DiagPane({ d, code }: { d: PoolData; code: string | null }) {
  const route = useRoute();
  const summary = useAsync(loadSummary, []);
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const picks = d.research.picks.codes;
  const cur = code ?? picks[0] ?? null;
  const go = (c: string) => {
    const qs = new URLSearchParams(route.query);
    qs.set('seg', 'diag'); qs.set('code', c);
    navigate(`${route.path}?${qs.toString()}`, true, 'none');
  };
  return (
    <div class="seg-pane" data-testid="diag-pane">
      <Picks id="diag" codes={picks} cur={cur} nameOf={nameOf} rows={summary.data?.rows ?? []} onPick={go} emptySub="到 ③ 排名圈 2–3 家；也可以直接開任何一檔的診斷卡"
        status={(c) => (cardDone(d.research.cards[c]) ? '已確認' : '未完成')} />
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
  const manualTypes: BizType[] = ['rollout', 'balance'];
  const toggleType = (t: BizType) => patch((c) => ({ ...c, types: (c.types ?? []).includes(t) ? (c.types ?? []).filter((x) => x !== t) : [...(c.types ?? []), t] }));
  const [man, setMan] = useState({ g: String(card?.manual?.ppe_gross ?? ''), a: String(card?.manual?.acc_dep ?? ''), c: String(card?.manual?.cip ?? '') });
  const num = (t: string) => (t.trim() === '' || !Number.isFinite(Number(t)) ? null : Number(t) * 100);
  const saveManual = () => patch((c) => ({ ...c, manual: { ...c.manual, ppe_gross: num(man.g), acc_dep: num(man.a), cip: num(man.c) } }));
  return (
    <>
      <StdSection m={m} s={s} />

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

      <ChecksSection m={m}>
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
      </ChecksSection>

      <TreeSection m={m} s={s} />
    </>
  );
}

// ---------------------------------------------------------------- ② 壞年份

function BadPane({ m, s, rules }: { m: DiagModel; s: ResearchStock; rules: typeof DEFAULT_RULES }) {
  return (
    <>
      <BadSection m={m} rules={rules} />
      <PeersSection m={m} s={s} rules={rules} />
    </>
  );
}

// ---------------------------------------------------------------- ③ 方向

function DirPane({ m }: { m: DiagModel }) {
  return (
    <>
      <DirSection m={m} />
      <FlagSection m={m} />
      <IncrSection m={m} />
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
        <Conclusion testid="diag-price-concl">{gs.length ? `隱含成長 ${span1(Math.min(...gs.map((x) => x.g as number)), Math.max(...gs.map((x) => x.g as number)))}` : '資料不足：解不出隱含成長'}</Conclusion>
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
  const range = m.range ? `（區間 ${span1(m.range.lo, m.range.hi)}）` : '';
  const peer = m.pos.rank !== null && m.pos.n >= 5 ? `・同業 ${m.pos.n} 家中第 ${fmtNum(m.pos.rank, 0)}` : '・同業不足 5 家';
  return { m, title: `標準化 ROIC ${p1(m.latest.roic)}${range}${peer}` };
}
