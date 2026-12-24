/**
 * Vincent 公司頁 › 論點：市場現在相信什麼、我哪裡不同、什麼事會讓市場改觀、看到什麼代表我錯了、盯哪幾個變數。
 * 主張／驗證事件／認錯條件直接用研究筆記的欄位（同一份資料）；全部手填，系統只提供表單與完整性檢查。
 */
import { useState } from 'preact/hooks';
import { Conclusion } from '../../components/kit';
import { IconChevronDown } from '../../components/Icons';
import { useCalendar } from '../../components/ThesisReminders';
import { Button, Card, List, Row, Section, Tag } from '../../components/ui';
import { loadStock } from '../../data/api';
import type { StockRow } from '../../data/types';
import { useAsync } from '../../hooks';
import { todayTpe } from '../../lib/dates';
import { breakerFields, breakerStatus, completeness, defaultBreaker, dueItems, acknowledge, opWord, BREAKER_OPS } from '../../lib/thesis';
import { EDGES, type KeyVar, MAX_VARS, emptyVar } from '../../lib/vincent/case';
import { fmtKind } from '../../lib/vincent/screen';
import type { VRow } from '../../lib/vincent/types';
import { ReminderRow } from '../../components/ThesisReminders';
import { Breakers, Events } from '../Thesis';
import { type CaseNote, ChecklistCard } from './shared';

const VAR_FIELDS: [keyof Omit<KeyVar, 'auto' | 'name'>, string, string][] = [
  ['market', '市場假設', '價格裡包含的說法'], ['mine', '我的假設', '我認為實際會怎樣'], ['trigger', '臨界值', '到什麼程度判斷才改變'],
  ['data', '看什麼資料', '公開可查的來源'], ['revise', '什麼時候修正', '看到什麼就改看法'], ['chain', '怎麼傳到獲利', '營運 → 損益 → 投入資本'],
];
const filled = (v: KeyVar) => VAR_FIELDS.filter(([k]) => v[k].trim()).length;

function Vars({ note, row }: { note: CaseNote; row: StockRow | undefined }) {
  const [open, setOpen] = useState<number | null>(null);
  const vars = note.vc.vars;
  const set = (i: number, v: KeyVar) => note.setCase({ ...note.vc, vars: vars.map((x, j) => (j === i ? v : x)) });
  const fields = breakerFields();
  const groups = [...new Set(fields.map((f) => f.group))];
  return (
    <Section title="關鍵變數" aside={vars.length ? `${vars.length}／${MAX_VARS}` : undefined} testid="vc-vars"
      info={<><p>從很多數字裡挑 3–5 個真正左右長期現金流、市場又有分歧、而且能持續觀察的變數。太多等於沒有重點。</p><p>可以替變數接一個選股欄位的數字，條件成立時簡報會提醒你回來看。</p></>}>
      {!vars.length ? <Conclusion>還沒有寫</Conclusion> : vars.length < 3 ? <Conclusion>建議 3–5 個，現在 {vars.length} 個</Conclusion> : null}
      {vars.length ? (
        <List tags>
          {vars.map((v, i) => {
            const st = v.auto ? breakerStatus(v.auto, row) : null;
            return (
              <div key={i} class="vc-item">
                <Row label={v.name.trim() || `變數 ${i + 1}`} sub={st ? `${st.label}・${st.currentText}` : `已寫 ${filled(v)}／${VAR_FIELDS.length}`} subWide noChev expanded={open === i} onClick={() => setOpen(open === i ? null : i)}
                  tag={st?.triggered ? <Tag tone="risk">已觸發</Tag> : <span class="ui-row-toggle" aria-hidden="true"><IconChevronDown /></span>} testid="vc-var" />
                {open === i ? (
                  <div class="vc-form vc-var">
                    <div class="field"><label for={`vc-vn-${i}`}>變數名稱</label><input id={`vc-vn-${i}`} class="input" value={v.name} placeholder="例：先進製程毛利率" onInput={(e) => set(i, { ...v, name: (e.target as HTMLInputElement).value })} data-testid="vc-var-name" /></div>
                    {VAR_FIELDS.map(([k, label, hint]) => (
                      <div key={k} class="field"><label for={`vc-v${k}-${i}`}>{label}</label><textarea id={`vc-v${k}-${i}`} class="input" rows={2} placeholder={hint} value={v[k]} onInput={(e) => set(i, { ...v, [k]: (e.target as HTMLTextAreaElement).value })} /></div>
                    ))}
                    {v.auto ? (
                      <div class="vc-auto">
                        <select class="select" aria-label="比對的欄位" value={v.auto.field} onChange={(e) => set(i, { ...v, auto: { ...v.auto!, field: (e.target as HTMLSelectElement).value } })}>
                          {groups.map((g) => <optgroup key={g} label={g}>{fields.filter((f) => f.group === g).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</optgroup>)}
                        </select>
                        <div class="vc-two">
                          <select class="select" aria-label="比較" value={v.auto.op} onChange={(e) => set(i, { ...v, auto: { ...v.auto!, op: (e.target as HTMLSelectElement).value as NonNullable<KeyVar['auto']>['op'] } })}>
                            {[...new Set([...BREAKER_OPS, v.auto.op])].filter((o) => o !== 'between').map((o) => <option key={o} value={o}>{opWord(o)}</option>)}
                          </select>
                          <input class="input" type="number" inputMode="decimal" aria-label="臨界數值" value={Array.isArray(v.auto.value) ? v.auto.value[0] : v.auto.value}
                            onInput={(e) => { const n = Number((e.target as HTMLInputElement).value); if (Number.isFinite(n)) set(i, { ...v, auto: { ...v.auto!, value: n } }); }} />
                        </div>
                        <button type="button" class="btn small" onClick={() => { set(i, { ...v, auto: undefined }); }}>不自動比對</button>
                      </div>
                    ) : <button type="button" class="btn small" onClick={() => set(i, { ...v, auto: defaultBreaker(row) })} data-testid="vc-var-auto">接一個自動比對的數字</button>}
                    <button type="button" class="btn small danger" onClick={() => { note.setCase({ ...note.vc, vars: vars.filter((_, j) => j !== i) }); setOpen(null); }}>移除這個變數</button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </List>
      ) : null}
      {vars.length < MAX_VARS ? <Button block onClick={() => { note.setCase({ ...note.vc, vars: [...vars, emptyVar()] }); setOpen(vars.length); }} testid="vc-var-add">新增變數</Button> : null}
    </Section>
  );
}

export default function CasePane({ code, note, info, row }: { code: string; note: CaseNote; info: StockRow | undefined; row: VRow }) {
  const t = note.t!;
  const hist = useAsync(() => loadStock(code).catch(() => null), [code]);
  const cal = useCalendar();
  const today = todayTpe();
  const vc = note.vc;
  const due = dueItems(t, info, today, cal);
  const done = completeness(t).done;
  const parts: [string, boolean][] = [
    ['主張', !!(t.view.trim() || t.gap.trim())], ['催化劑', t.events.length > 0], ['定價路徑', !!vc.pricing.trim()],
    ['認錯條件', t.breakers.length > 0], ['關鍵變數 3 個以上', vc.vars.filter((v) => v.name.trim()).length >= 3],
  ];
  const missing = parts.filter(([, ok]) => !ok).map(([n]) => n);
  return (
    <>
      <Section title="論點寫到哪" testid="vc-status">
        <Conclusion testid="vc-parts">{missing.length ? `還缺：${missing.join('、')}` : '五個部分都寫了'}</Conclusion>
        {done === 0 && !vc.pricing.trim() ? <p class="ui-foot ui-muted">全部選填、自動儲存。和「研究筆記」是同一份資料。</p> : null}
      </Section>

      {due.length ? (
        <Section title="需要回頭看" testid="vc-due">
          <List tags>{due.map((r) => <ReminderRow key={r.key} r={r} showName={false} />)}</List>
          <Button block onClick={() => { const next = acknowledge(t, due, new Date().toISOString()); note.update({ acks: next.acks, reviewedAt: next.reviewedAt }); }} testid="vc-reviewed">已回頭看過</Button>
        </Section>
      ) : null}

      <Section title="市場相信什麼、我哪裡不同" testid="vc-claim" info={<p>投資主張要指向「市場的哪個假設是錯的」，不是「公司很好」。反推出來的成長率只是起點：它告訴你價格要求什麼，不告訴你誰對。</p>}>
        <Card class="vc-form">
          <div class="field">
            <label for="vc-market">目前價格相信什麼？</label>
            <textarea id="vc-market" class="input" rows={3} value={vc.market} placeholder="例：市場認為這幾年的高成長會很快放慢" onInput={(e) => note.setCase({ ...vc, market: (e.target as HTMLTextAreaElement).value })} data-testid="vc-market" />
          </div>
          {row.implied_g !== null && !vc.market.includes('反推') ? (
            <Button onClick={() => note.setCase({ ...vc, market: `${vc.market ? `${vc.market}\n` : ''}反推：價格要求長期成長約 ${fmtKind(row.implied_g, 'pct')}（折現率 9%），過去營收年化 ${fmtKind(row.rev_cagr5, 'pct')}。` })} testid="vc-market-fill">帶入反推數字</Button>
          ) : null}
          <div class="field">
            <label for="vc-view">我的主張（一句話）</label>
            <textarea id="vc-view" class="input" rows={2} value={t.view} placeholder="例：擴產之後，報酬率還守得住" onInput={(e) => note.update({ view: (e.target as HTMLTextAreaElement).value })} data-testid="vc-view" />
          </div>
          <div class="field">
            <label for="vc-gap">市場可能看錯什麼？</label>
            <textarea id="vc-gap" class="input" rows={2} value={t.gap} onInput={(e) => note.update({ gap: (e.target as HTMLTextAreaElement).value })} data-testid="vc-gap" />
          </div>
        </Card>
        <div class="chips vc-presets" role="group" aria-label="我的優勢是哪一種差異">
          {EDGES.map(([id, label]) => (
            <button key={id} type="button" class="chip" aria-pressed={vc.edge === id} onClick={() => note.setCase({ ...vc, edge: vc.edge === id ? '' : id })} data-testid={`vc-edge-${id}`}>{label}</button>
          ))}
        </div>
        <p class="ui-foot ui-muted">{EDGES.find(([id]) => id === vc.edge)?.[2] ?? '我和市場差在哪一種？說不出來，可能就沒有優勢。'}</p>
        <ChecklistCard id="gap" note={note} />
      </Section>

      <Events t={t} update={note.update} hist={hist.loading ? undefined : hist.data} today={today} cal={cal} />

      <Section title="定價路徑" testid="vc-path" info={<p>催化劑發生後，市場會改掉哪一個假設（成長、利潤率、資本需求、風險或倍數）？說得出來，事件才和價格有關。</p>}>
        <Card class="vc-form">
          <div class="field">
            <label for="vc-pricing">如果我對了，哪個假設會被改掉？</label>
            <textarea id="vc-pricing" class="input" rows={3} value={vc.pricing} placeholder="例：市場把長期利潤率的假設往上調" onInput={(e) => note.setCase({ ...vc, pricing: (e.target as HTMLTextAreaElement).value })} data-testid="vc-pricing" />
          </div>
        </Card>
      </Section>

      <Breakers t={t} update={note.update} row={info} />
      <Vars note={note} row={info} />

      <Section title="事後回頭看" testid="vc-decision">
        <ChecklistCard id="decision" note={note} />
        <List chev>
          <Row label="完整研究筆記" sub="證據標籤、競爭優勢自問" subWide href={`#/discipline/thesis/${code}`} testid="vc-to-note" />
        </List>
      </Section>
    </>
  );
}
