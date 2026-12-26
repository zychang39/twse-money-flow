/** 研究地圖（2026-12-27，M8）：每研究完一家公司，點亮它的類股；點一格看那個類股研究過誰。只跟研究有關。 */
import { useState } from 'preact/hooks';
import { loadAttrTags, loadAttrTailwind, loadSummaryCore } from '../data/api';
import { useDesk } from '../db/desk';
import { useResearch } from '../db/research';
import { useAsync } from '../hooks';
import { litCount, mapCells, studied } from '../lib/researchMap';
import { tagRows, windLabel } from '../lib/tailwind';
import { Sheet } from './Sheet';
import { List, Row, Section } from './ui';
import '../styles/flow.css';

export function ResearchMap() {
  const tw = useAsync(loadAttrTailwind, []);
  const tags = useAsync(loadAttrTags, []);
  const summary = useAsync(loadSummaryCore, []);
  const desk = useDesk(); const research = useResearch();
  const [key, setKey] = useState<string | null>(null);
  if (!tw.data || tags.loading || !desk || !research) return null;
  const cells = mapCells(tw.data, tagRows(tags.data), studied(desk, research));
  const cur = cells.find((c) => c.key === key);
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  return (
    <Section title="研究地圖" testid="research-map" aside={`已點亮 ${litCount(cells)}／${cells.length} 類股`}
      info={<p>在公司研究確認過一家公司的假設，它的類股就會點亮。只看有沒有研究過，和交易、賺賠無關。點一格看那個類股研究過誰。</p>}>
      <div class="map-grid" role="group" aria-label="類股">
        {cells.map((c) => (
          <button key={c.key} type="button" class={`map-cell ${c.codes.length ? 'on' : ''}`} onClick={() => setKey(c.key)} aria-label={`${c.key}：${c.codes.length ? `研究過 ${c.codes.length} 家` : '還沒研究'}`} data-testid={`map-${c.key}`}>{c.short}</button>
        ))}
      </div>
      <Sheet open={!!cur} onClose={() => setKey(null)} title={cur?.key ?? ''}>
        <p class="ds-line">這個月{windLabel(cur?.state)}・{cur?.codes.length ? `研究過 ${cur.codes.length} 家` : '還沒研究過'}</p>
        <List chev>
          {cur?.codes.map((c) => <Row key={c} label={<>{nameOf(c)}<span class="ui-muted"> {c}</span></>} href={`#/company/${c}?tab=mine`} />)}
          <Row label="到名單選一家" href="#/explore/company?seg=list" />
        </List>
      </Sheet>
    </Section>
  );
}
