/** 公司研究 › 結論：一句話現況、六格、兩套看法不同的地方。手機一個畫面看完；要細節點格子到對應的分頁。 */
import { useState } from 'preact/hooks';
import { Sheet } from '../../components/Sheet';
import { List, Row } from '../../components/ui';
import { type CompanyModel, cells, clashes, sentence } from '../../lib/company/model';

export function ConclusionTab({ c, onTab }: { c: CompanyModel; onTab: (t: 'biz' | 'price' | 'warn') => void }) {
  const diff = clashes(c);
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="company-end">
      <p class="co-say" data-testid="company-say">{sentence(c)}</p>
      <div class="co-cells" data-testid="company-cells">
        {cells(c).map((x) => (
          <button key={x.key} type="button" class="co-cell" onClick={() => onTab(x.tab)} data-testid={`company-cell-${x.key}`} aria-label={`${x.label} ${x.value}，${x.sub}`}>
            <span class="ui-foot ui-muted">{x.label}</span>
            <span class="co-v ui-num">{x.value}</span>
            <span class="co-sub ui-foot ui-muted">{x.sub}</span>
          </button>
        ))}
      </div>
      {diff.length ? (
        <List chev testid="company-clash">
          <Row label="兩套看法不同的地方" sub={diff.map((x) => x.topic).join('、')} value={`${diff.length} 處`} onClick={() => setOpen(true)} testid="company-clash-open" />
        </List>
      ) : c.kind === 'ok' ? <p class="ds-line" data-testid="company-agree">兩套方法（跟同業與價格比、跟資金成本與現金比）沒有相反的結論。</p> : null}
      <Sheet open={open} onClose={() => setOpen(false)} title="兩套看法不同的地方">
        <p class="ds-line">同一家公司用兩套方法看，結論相反的才列：一套跟同業比、跟價格比；一套跟資金成本比、看現金有沒有收回來。數字並排，不選邊也不加總。</p>
        <div class="ui-list">
          {diff.map((x) => (
            <div key={x.key} class="ui-row co-clash" data-testid={`company-clash-${x.key}`}>
              <strong>{x.read}</strong>
              <span class="ui-foot ui-muted">{x.peer}</span>
              <span class="ui-foot ui-muted">{x.cost}</span>
            </div>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
