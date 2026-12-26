/** 公司研究 › 選定：研究桌。可以同時研究好幾家，每家固定三行；需要處理的排最上面，其他都收在點進去之後。 */
import { Conclusion } from '../../components/kit';
import { List, Row, Section, Seg, Tag } from '../../components/ui';
import { useDesk } from '../../db/desk';
import { useSegParam } from '../../hooks';
import { activeRules, checkRules, deskLine, draft, lineOrder } from '../../lib/desk/draft';
import { DONE_REASONS, STATUS_TEXT, type Status, countOf, overCap } from '../../lib/desk/state';
import { useModels } from './data';

const TABS: Status[] = ['active', 'watch', 'done'];

export function DeskPane() {
  const desk = useDesk();
  const [tab, setTab] = useSegParam<Status>(TABS, 'active', 'st');
  const items = desk?.items.filter((x) => x.status === tab) ?? [];
  const { loading, models } = useModels(items.map((x) => x.code));
  if (!desk) return null;
  const rows = items.flatMap((x) => {
    const c = models.get(x.code);
    if (!c) return [];
    const d = draft(c);
    return [{ x, c, line: deskLine(x, d, checkRules(activeRules(x), c.stock, c.v), c.stock?.source.period ?? null) }];
  }).sort((a, b) => lineOrder(a.line) - lineOrder(b.line) || a.line.next.localeCompare(b.line.next) || a.x.addedAt.localeCompare(b.x.addedAt));
  const hit = rows.filter((r) => r.line.state === 'hit').length; const wait = rows.filter((r) => r.line.state === 'confirm').length;
  return (
    <div class="seg-pane" data-testid="desk-pane">
      <Seg options={TABS.map((s) => [s, `${STATUS_TEXT[s]} ${countOf(desk, s)}`] as const)} value={tab} onChange={setTab} label="研究桌的狀態" small testid="desk-tab" />
      {tab === 'active' && overCap(desk) ? <p class="ds-line" role="status" data-testid="desk-cap">研究中超過 {desk.cap} 家：一家要花不少時間，先把一家移到「觀察」比較看得完。不移也可以。</p> : null}
      <Section title={STATUS_TEXT[tab]} testid="desk-main"
        info={<>
          <p>研究中：每季財報公布後檢查一次。觀察：只在碰到推翻條件時提醒。已結束：選一個原因，內容保留、隨時可以回頭看。</p>
          <p>推翻條件裡寫得出年份與數字的，新的年報進來會自動判斷；其他寫法，系統每季提醒你看一次。</p>
        </>}>
        <Conclusion testid="desk-concl">{!items.length ? (tab === 'active' ? '還沒有選定公司' : '沒有公司') : loading ? '讀取中' : tab === 'done' ? `${items.length} 家` : [hit ? `${hit} 家該重看` : '', wait ? `${wait} 家待確認` : ''].filter(Boolean).join('、') || '都正常'}</Conclusion>
        {rows.map(({ x, c, line }) => (
          <a key={x.code} class="ui-list co-desk" href={`#/company/${x.code}?tab=mine&from=desk`} data-testid={`desk-${x.code}`} data-state={line.state}>
            <span class="co-desk-h"><span class="ui-strong">{c.name}<span class="ui-muted"> {x.code}</span></span>
              {tab === 'done' ? <Tag>{DONE_REASONS.find(([k]) => k === x.done?.reason)?.[1] ?? '已結束'}</Tag> : <Tag tone={line.state === 'hit' ? 'risk' : line.state === 'ok' ? 'strong' : 'neutral'}>{line.label}</Tag>}</span>
            <span class="co-desk-l">{line.line}</span>
            <span class="ui-foot ui-muted">{tab === 'done' ? x.done?.note || '內容保留，點開可以回頭看' : line.next}</span>
          </a>
        ))}
        <List chev><Row label={items.length ? '從名單加入' : '到名單選一家'} href="#/explore/company?seg=list" testid="desk-to-list" /></List>
      </Section>
    </div>
  );
}
