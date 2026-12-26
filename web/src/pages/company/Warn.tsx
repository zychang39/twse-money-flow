/** 公司研究 › 警訊：六種會讓人卻步的情況、四種數字難看但值得看，逐項寫出數字、門檻、資料日期；最後是網站答不出來的問題。 */
import { Conclusion } from '../../components/kit';
import { List, Row, Section, Tag } from '../../components/ui';
import { COMPANY, type Case, signalText, warnSummary } from '../../lib/company/flags';
import type { CompanyModel } from '../../lib/company/model';
import { md } from '../../lib/format';
import type { VStock } from '../../lib/vincent/types';
import { TransfersSection } from '../vincent/tabs';

const day = (s: string | null) => (s && /^\d{4}-\d\d-\d\d$/.test(s) ? md(s) : s);

function CaseCard({ x, good }: { x: Case; good?: boolean }) {
  return (
    <div class="ui-list co-case" data-testid={`case-${x.def.id}`} data-on={String(x.on)}>
      <div class="ui-row co-case-h">
        <span class="ui-strong">{x.def.name}</span>
        <Tag tone={x.on ? (good ? 'strong' : 'risk') : 'neutral'}>{x.on ? (good ? '符合' : '先查') : x.on === null ? '資料不足' : '沒亮'}</Tag>
        {x.on ? <span class="ui-foot co-ask">{x.def.ask}</span> : null}
      </div>
      {x.signals.map((s) => (
        <div key={s.def.id} class={`ui-row co-sig ${s.hit ? 'hit' : ''}`}>
          <span class="co-sig-n">{s.def.name}</span>
          <span class="ui-foot ui-muted">{signalText(s)}{s.asof ? `・${day(s.asof)}` : ''}</span>
        </div>
      ))}
    </div>
  );
}

/** 亮的、資料不足的直接列；沒亮的收起來 */
function Cases({ list, good }: { list: Case[]; good?: boolean }) {
  const on = list.filter((x) => x.on); const na = list.filter((x) => x.on === null); const off = list.filter((x) => x.on === false);
  return (
    <>
      {[...on, ...na].map((x) => <CaseCard key={x.def.id} x={x} good={good} />)}
      {off.length ? (
        <details class="tech" data-testid={good ? 'lean-off' : 'warn-off'}>
          <summary>沒亮的 {off.length} 種：{off.map((x) => x.def.name).join('、')}</summary>
          {off.map((x) => <CaseCard key={x.def.id} x={x} good={good} />)}
        </details>
      ) : null}
    </>
  );
}

export function WarnTab({ c, vs, date }: { c: CompanyModel; vs: VStock | null; date: string | null }) {
  const f = c.flags;
  const w = warnSummary(f);
  const lean = f?.lean.filter((x) => x.on) ?? [];
  return (
    <div data-testid="company-warn">
      <Section title="會讓人卻步的六種情況" testid="company-warns" aside={date ? md(date) : undefined}
        info={<>
          <p>分數高也該先停一下的情況（方法來源：Freddy《法人級選股實戰》第 6 則；現金與治理的檢查參考 Vincent《商業解碼》）。每一種由幾個訊號組成，門檻是本站自訂的操作化定義。</p>
          <p>亮了代表「先查這件事」，不代表公司有問題。缺的數字可能會改變結論時標「資料不足」，不當成沒事。</p>
        </>}>
        <Conclusion testid="company-warn-concl">{w.text}</Conclusion>
        {f ? <Cases list={f.warn} /> : <p class="ds-line">這家公司還沒有警訊資料。</p>}
      </Section>
      {f ? (
        <Section title="數字難看，但值得看的四種" testid="company-leans"
          info={<p>分數不高也可能值得研究的情況。共同點是要看得到催化劑，或已經有改善的跡象；沒有的話先不要接。</p>}>
          <Conclusion testid="company-lean-concl">{lean.length ? lean.map((x) => x.def.name).join('、') : '目前沒有符合的'}</Conclusion>
          <Cases list={f.lean} good />
        </Section>
      ) : null}
      <TransfersSection stock={vs} />
      <Section title="網站答不出來的" testid="company-unknown" info={<p>公開的標準化資料裡沒有這些答案。列出來，是提醒自己還沒回答，要從年報、法說會或供應鏈找。</p>}>
        <List>{COMPANY.unknown.map((q) => <Row key={q} label={q} />)}</List>
      </Section>
    </div>
  );
}
