/**
 * Freddy 選股 › ⑥ 成長（第 6 則；2026-12-27，M1）：成長對不對得起價格。打開就算好，不用先填。
 * 價格的三層 → 三個成長率 → 三項判定 → 名單並排 → 自己的假設（選填；先用預設算一次、再用你的算一次，兩個結果都留著）。
 * 計算在 lib/research/garp；使用者填的存在 research.growth[代號]（這個鍵上一版就會原樣保留，退回舊版不會掉）。
 */
import { useState } from 'preact/hooks';
import { GARP_RULES, GarpVerdicts, LayersSection, RatesSection, gvTag } from '../../components/research/Garp';
import { Picks } from '../../components/research/Picks';
import { Sheet } from '../../components/Sheet';
import { Conclusion } from '../../components/kit';
import { Button, List, Row, Section } from '../../components/ui';
import { loadGarp, loadResearchStock, loadSummary } from '../../data/api';
import { updateResearch } from '../../db/research';
import { useAsync } from '../../hooks';
import { md } from '../../lib/format';
import { diagModel } from '../../lib/research/diag';
import {
  type Assume, DEFAULT_ASSUME, type GV, GV_TEXT, type GarpKey, type GarpResult, type GrowthMine, assumeIssue, garp, garpInputs, garpMine, garpRows, normGrowth, paidText, rowPaid, yearsText,
} from '../../lib/research/garp';
import { ok } from '../../lib/research/score';
import { DEFAULT_RULES, type ResearchState } from '../../lib/research/state';
import { p0, p1 } from '../../lib/research/text';
import { navigate, useRoute } from '../../router';
import type { PoolData } from './Pool';

export function GrowthPane({ d, code }: { d: PoolData; code: string | null }) {
  const route = useRoute();
  const summary = useAsync(loadSummary, []);
  const file = useAsync(loadGarp, []);
  const rows = garpRows(file.data);
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const picks = d.research.picks.codes;
  const cur = code ?? picks[0] ?? null;
  const go = (c: string) => {
    const qs = new URLSearchParams(route.query);
    qs.set('seg', 'growth'); qs.set('code', c);
    navigate(`${route.path}?${qs.toString()}`, true, 'none');
  };
  const list = d.research.pool.map((p) => p.code);
  return (
    <div class="seg-pane" data-testid="growth-pane">
      <Picks id="growth" codes={picks} cur={cur} nameOf={nameOf} rows={summary.data?.rows ?? []} onPick={go} emptySub="到 ③ 排名圈 2–3 家；也可以直接開任何一檔"
        status={(c) => { const r = rows.get(c); return r && r.v1 ? `價格 ${GV_TEXT[r.v1]}` : '資料不足'; }} />
      {cur ? <GrowthCompany key={cur} code={cur} name={nameOf(cur)} research={d.research} /> : null}
      {list.length ? (
        <Section title="名單並排" testid="growth-list"
          info={<p>優勢池每一家的三個成長率與第一項判定，照價格要求對做到的成長排。只用來決定先研究誰，不是策略訊號。</p>}>
          <List tags chev testid="growth-list-rows">
            {[...list].sort((a, b) => order(rows.get(a)?.v1) - order(rows.get(b)?.v1)).map((c) => {
              const r = rows.get(c);
              const actual = r ? r.organic ?? r.total : null;
              return (
                <Row key={c} label={<>{nameOf(c)}<span class="ui-muted"> {c}</span></>} subWide onClick={() => go(c)} testid={`growth-row-${c}`}
                  sub={!r || r.fin ? (r?.fin ? '金融保險業不適用' : '還沒有這家公司的數字') : `付 ${rowPaid(r) ?? '算不出來'}・做到 ${ok(actual) ? p1(actual) : '資料不足'}・養得起 ${r.noCapital ? '不需外部資金' : ok(r.sustain) ? p1(r.sustain) : '資料不足'}`}
                  tag={gvTag(r?.v1 ?? 'na')} />
              );
            })}
          </List>
        </Section>
      ) : null}
    </div>
  );
}
const order = (v: GV | null | undefined): number => ({ yes: 0, near: 1, no: 2, na: 3 })[v ?? 'na'];

function GrowthCompany({ code, name, research }: { code: string; name: string; research: ResearchState }) {
  const stock = useAsync(() => loadResearchStock(code), [code]);
  const [sheet, setSheet] = useState<'assume' | GarpKey | null>(null);
  if (stock.loading) return null;
  const s = stock.data;
  if (!s || s.status === 'none') return <p class="ds-line" data-testid="growth-none">{name} 資料不足：還沒有完整的年度財報科目，這一步算不出來。財報補抓完成後會自動出現。</p>;
  if (s.status === 'fin') return <p class="ds-line" data-testid="growth-fin">{name} 屬於金融保險：報表沒有可以對應的營業利益與投入資本，這一步不適用，改看股價淨值比配 ROE。</p>;
  const m = diagModel(s, research.cards[code], research.rules ?? DEFAULT_RULES);
  const x = garpInputs(s, m, research.cards[code]?.manual?.organic);
  const base: Assume = { ...DEFAULT_ASSUME, k: (research.rules ?? DEFAULT_RULES).capitalCost };
  const r = garp(x, base);
  const g = normGrowth(research.growth[code]);
  const my = garpMine(x, g);
  const patch = (fn: (c: GrowthMine) => GrowthMine) => { void updateResearch((st) => ({ ...st, growth: { ...st.growth, [code]: { ...st.growth[code], ...fn(normGrowth(st.growth[code])) } } })); };
  return (
    <div data-testid="growth-company">
      <p class="ds-line">{name} {code}・{s.source.period ?? '—'}・依規則產生，只排研究順序。</p>
      <LayersSection r={r} x={x} k={base.k} />
      <RatesSection r={r} x={x} />
      <GarpVerdicts r={r} x={x} mine={g.mine} onOpen={setSheet} />
      <Section title="我的假設" testid="growth-assume"
        info={<>
          <p>預設讓每一家可以互相比。你對這個產業有自己的經驗時再換，換了要寫理由；兩個結果都會留著，差距就是你和預設看法不同的地方。</p>
          <p>看到結果之後不回頭改假設：先有結論再找規則，就失去意義。還說不出哪一個該換，就照預設。</p>
        </>}>
        <Conclusion testid="growth-assume-concl">{my ? `用你的假設：價格要求 ${paidText(my) ?? '算不出來'}` : '目前用預設'}</Conclusion>
        <List chev testid="growth-assume-rows">
          <Row label="預設" subWide sub={assumeText(base, x.r1)} value={paidText(r) ?? '—'} value2={yearsText(r) ?? undefined} />
          {my ? <Row label="我的" subWide sub={`${assumeText({ ...base, ...g.assume }, g.assume?.r1 ?? x.r1)}。理由：${g.why ?? '—'}${g.at ? `（${md(g.at.slice(0, 10))}）` : ''}`} value={paidText(my) ?? '—'} value2={yearsText(my) ?? undefined} /> : null}
          <Row label={my ? '改我的假設' : '換成我的假設'} onClick={() => setSheet('assume')} testid="growth-assume-edit" />
        </List>
      </Section>
      <Sheet open={sheet === 'assume'} onClose={() => setSheet(null)} title="我的假設">
        {sheet === 'assume' ? <OrganicField code={code} value={research.cards[code]?.manual?.organic ?? null} /> : null}
        {sheet === 'assume' ? <AssumeForm base={base} r1={x.r1} g={g} onSave={(n) => { patch((c) => ({ ...c, ...n })); setSheet(null); }} /> : null}
      </Sheet>
      <Sheet open={!!sheet && sheet !== 'assume'} onClose={() => setSheet(null)} title={GARP_RULES.find((k) => k.key === sheet)?.title ?? ''}>
        {sheet && sheet !== 'assume' ? <MineForm k={sheet} r={r} g={g} onSave={(v, why) => { patch((c) => ({ ...c, mine: { ...c.mine, [sheet]: { v, why } } })); setSheet(null); }} /> : null}
      </Sheet>
    </div>
  );
}

const assumeText = (a: Assume, r1: number | null) => `資本成本 ${p1(a.k)}・前 ${a.years} 年新資本賺 ${p1(r1)}・之後成長 ${p1(a.g2)}、新資本賺 ${p1(a.r2)}`;

/** 自己查到的有機成長（年報或法說會簡報）；存在診斷卡同一個欄位，兩邊一起變 */
function OrganicField({ code, value }: { code: string; value: number | null }) {
  const [text, setText] = useState(ok(value) ? String(Math.round(value * 1000) / 10) : '');
  const save = () => {
    const v = text.trim() === '' ? null : Number(text) / 100;
    if (v !== null && !Number.isFinite(v)) return;
    void updateResearch((st) => ({ ...st, cards: { ...st.cards, [code]: { ...st.cards[code], manual: { ...st.cards[code]?.manual, organic: v } } } }));
  };
  return (
    <label class="field"><span>有機成長（%；選填，查到年報或法說會揭露時再填）</span>
      <input class="input" type="number" inputMode="decimal" value={text} onInput={(e) => setText((e.target as HTMLInputElement).value)} onBlur={save} data-testid="growth-organic" />
    </label>
  );
}

const FIELDS: { key: 'k' | 'r1' | 'years' | 'g2' | 'r2'; label: string; hint: string; pct: boolean }[] = [
  { key: 'k', label: '資本成本（%）', hint: '負債比重或獲利波動明顯跟一般公司不同時才換', pct: true },
  { key: 'r1', label: '前段新資本的報酬（%）', hint: '新業務的報酬跟舊業務不一樣時才換', pct: true },
  { key: 'years', label: '高成長維持的年數', hint: '產業變化很快，或合約、執照讓能見度特別長', pct: false },
  { key: 'g2', label: '之後的成長率（%）', hint: '以當地經濟的長期名目成長率當上限', pct: true },
  { key: 'r2', label: '之後新資本的報酬（%）', hint: '有理由相信優勢會持續，或很快消失', pct: true },
];

function AssumeForm({ base, r1, g, onSave }: { base: Assume; r1: number | null; g: GrowthMine; onSave: (n: GrowthMine) => void }) {
  const def: Record<string, number | null> = { ...base, r1 };
  const show = (key: string, pct: boolean) => { const v = (g.assume as Record<string, number> | undefined)?.[key] ?? def[key]; return ok(v) ? String(pct ? Math.round(v * 1000) / 10 : v) : ''; };
  const [t, setT] = useState<Record<string, string>>(Object.fromEntries(FIELDS.map((f) => [f.key, show(f.key, f.pct)])));
  const [why, setWhy] = useState(g.why ?? '');
  const [err, setErr] = useState<string | null>(null);
  const save = () => {
    const v = Object.fromEntries(FIELDS.map((f) => [f.key, Number(t[f.key]) / (f.pct ? 100 : 1)])) as Record<string, number>;
    if (FIELDS.some((f) => t[f.key].trim() === '' || !Number.isFinite(v[f.key]))) { setErr('每一格都要是數字'); return; }
    const issue = assumeIssue({ ...base, k: v.k, years: v.years, g2: v.g2, r2: v.r2, r1: v.r1 });
    if (issue) { setErr(issue); return; }
    const changed = Object.fromEntries(FIELDS.filter((f) => !ok(def[f.key]) || Math.abs(v[f.key] - (def[f.key] as number)) > 5e-4).map((f) => [f.key, v[f.key]]));
    if (!Object.keys(changed).length) { onSave({ assume: undefined, why: undefined, at: undefined }); return; }
    if (why.trim().length < 4) { setErr('寫一句理由：你比一般人多知道什麼，所以這個數字該不一樣'); return; }
    onSave({ assume: changed, why: why.trim(), at: new Date().toISOString() });
  };
  return (
    <div data-testid="growth-assume-form">
      {FIELDS.map((f) => (
        <label key={f.key} class="field"><span>{f.label}</span>
          <input class="input" type="number" inputMode="decimal" value={t[f.key]} onInput={(e) => setT({ ...t, [f.key]: (e.target as HTMLInputElement).value })} data-testid={`growth-a-${f.key}`} />
          <span class="ui-foot ui-muted">{f.hint}・預設 {ok(def[f.key]) ? (f.pct ? p1(def[f.key]) : `${def[f.key]} 年`) : '—'}</span>
        </label>
      ))}
      <label class="field"><span>理由</span>
        <textarea class="input" rows={2} value={why} onInput={(e) => setWhy((e.target as HTMLTextAreaElement).value)} data-testid="growth-a-why" />
      </label>
      {err ? <p class="ds-line" role="alert" data-testid="growth-a-err">{err}</p> : null}
      <Button variant="fill" block onClick={save} testid="growth-a-save">存下我的假設</Button>
      {g.assume ? <Button block onClick={() => onSave({ assume: undefined, why: undefined, at: undefined })} testid="growth-a-reset">改回預設</Button> : null}
    </div>
  );
}

function MineForm({ k, r, g, onSave }: { k: GarpKey; r: GarpResult; g: GrowthMine; onSave: (v: GV, why: string) => void }) {
  const [v, setV] = useState<GV>(g.mine?.[k]?.v ?? (r.verdicts[k] === 'na' ? 'near' : r.verdicts[k]));
  const [why, setWhy] = useState(g.mine?.[k]?.why ?? '');
  const [err, setErr] = useState<string | null>(null);
  return (
    <div data-testid="growth-mine-form">
      <p class="ds-line">參考判定：{GV_TEXT[r.verdicts[k]]}（{GARP_RULES.find((x) => x.key === k)!.rule}）</p>
      <div class="chips wrap" role="group" aria-label="我的判定">
        {(['yes', 'near', 'no'] as const).map((o) => <button key={o} type="button" class="chip" aria-pressed={v === o} onClick={() => setV(o)} data-testid={`growth-mine-${o}`}>{GV_TEXT[o]}</button>)}
      </div>
      <label class="field"><span>依據</span>
        <textarea class="input" rows={3} value={why} onInput={(e) => setWhy((e.target as HTMLTextAreaElement).value)} data-testid="growth-mine-why" />
      </label>
      {err ? <p class="ds-line" role="alert">{err}</p> : null}
      <Button variant="fill" block onClick={() => (why.trim().length < 4 ? setErr('寫一句依據') : onSave(v, why.trim()))} testid="growth-mine-save">存下我的判定</Button>
    </div>
  );
}

export const growthShare = (r: GarpResult): string | null => (r.layers ? p0(r.layers.growth) : null);
