/** 研究桌的提醒（2026-12-27，M3）：碰到推翻條件、或新的一季財報公布了該看一次。沒有事就不畫。判定在 lib/desk/draft。 */
import { useDesk } from '../db/desk';
import { type DeskLine, type RuleCheck, activeRules, checkRules, deskLine, draft } from '../lib/desk/draft';
import type { DeskItem } from '../lib/desk/state';
import { useModels } from '../pages/company/data';
import { Conclusion } from './kit';
import { List, Row, Section, Tag } from './ui';

export interface Due { item: DeskItem; name: string; line: DeskLine; checks: RuleCheck[]; period: string | null }

/** 需要看一次的公司（研究中、觀察且確認過）；載入中為 null */
export function useDeskDue(): Due[] | null {
  const desk = useDesk();
  const items = (desk?.items ?? []).filter((x) => x.confirmed && x.status !== 'done');
  const { loading, models } = useModels(items.map((x) => x.code));
  if (!desk) return null;
  if (!items.length) return [];
  if (loading) return null;
  return items.flatMap((item) => {
    const c = models.get(item.code);
    if (!c) return [];
    const checks = checkRules(activeRules(item), c.stock, c.v);
    const period = c.stock?.source.period ?? null;
    const line = deskLine(item, draft(c), checks, period);
    return line.state === 'hit' || line.state === 'check' ? [{ item, name: c.name, line, checks, period }] : [];
  }).sort((a, b) => (a.line.state === b.line.state ? 0 : a.line.state === 'hit' ? -1 : 1));
}

export function DeskDue() {
  const due = useDeskDue();
  if (!due?.length) return null;
  const hit = due.filter((x) => x.line.state === 'hit').length;
  return (
    <Section title="研究中的公司" testid="desk-due" info={<p>你確認過的推翻條件被碰到、或新的一季財報公布了，各提醒一次。打開後按「看過了」，同一件事不再提醒。</p>}>
      <Conclusion>{[hit ? `${hit} 家碰到推翻條件` : '', due.length > hit ? `${due.length - hit} 家有新財報` : ''].filter(Boolean).join('、')}</Conclusion>
      <List tags chev>{due.map((x) => <Row key={x.item.code} label={<>{x.name}<span class="ui-muted"> {x.item.code}</span></>} subWide sub={x.line.line} tag={<Tag tone={x.line.state === 'hit' ? 'risk' : 'neutral'}>{x.line.label}</Tag>} href={`#/company/${x.item.code}?tab=mine&from=desk`} testid={`due-${x.item.code}`} />)}</List>
    </Section>
  );
}
