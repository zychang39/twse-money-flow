/** 公司研究 › 我的：以前在優勢池、診斷卡、研究筆記與 Vincent 公司頁寫過的內容，集中在這裡看；要改的話回到原本那一頁改。 */
import type { ComponentChildren } from 'preact';
import { Conclusion } from '../../components/kit';
import { List, Row, Section } from '../../components/ui';
import type { CompanyModel } from '../../lib/company/model';
import { md } from '../../lib/format';
import { VERDICT_TEXT } from '../../lib/research/roic';
import type { ResearchState } from '../../lib/research/state';
import { breakerText, normThesis } from '../../lib/thesis';
import { normCase } from '../../lib/vincent/case';
import type { CaseNote } from '../vincent/shared';

interface Item { k: string; label: string; text: ComponentChildren }
const VNAME = { level: '水準', direction: '方向', expansion: '擴張' } as const;

/** 舊頁寫過的內容（有寫才列） */
export function oldNotes(code: string, research: ResearchState, note: Pick<CaseNote, 't'>): { from: string; href: string; items: Item[] }[] {
  const out: { from: string; href: string; items: Item[] }[] = [];
  const add = (from: string, href: string, items: (Item | null)[]) => { const xs = items.filter((x): x is Item => !!x); if (xs.length) out.push({ from, href, items: xs }); };
  const txt = (k: string, label: string, s: string | null | undefined): Item | null => (s && s.trim() ? { k, label, text: s.trim() } : null);
  const pool = research.pool.find((p) => p.code === code);
  add('優勢池', '#/explore/attribution?seg=pool', [txt('reason', '在能力圈裡的理由', pool?.reason), txt('head', '逆風還放進來的理由', pool?.headReason), txt('same', '是不是同一陣風', pool?.sameWind?.note)]);
  const card = research.cards[code];
  add('ROIC 診斷卡', `#/stock/${code}/roic`, [
    ...(['level', 'direction', 'expansion'] as const).map((k) => txt(k, `我的判定・${VNAME[k]}`, card?.mine?.[k] ? `${VERDICT_TEXT[card.mine[k]!.v]}——${card.mine[k]!.why}` : null)),
    txt('breaker', '推翻條件', card?.breaker?.text), txt('expect', '市場預期', card?.expect), txt('todo', '待查事項', card?.todo),
    txt('u1', '最沒把握的假設', card?.unsure?.[0]), txt('u2', '最沒把握的假設', card?.unsure?.[1]), txt('th', '門檻的理由', card?.threshold?.why),
  ]);
  const t = note.t ? normThesis(note.t) : null;
  add('研究筆記', `#/discipline/thesis/${code}`, [txt('view', '一句話判斷', t?.view), txt('gap', '市場可能看錯什麼', t?.gap),
    ...(t?.breakers ?? []).map((b, i) => txt(`b${i}`, '推翻條件', breakerText(b))), ...(t?.events ?? []).map((e, i) => txt(`e${i}`, '驗證事件', `${md(e.date)} ${e.label}`)),
    ...(t?.evidence ?? []).map((e, i) => txt(`v${i}`, '證據', e.text))]);
  const vc = normCase(t?.vincent);
  add('Vincent 公司頁', `#/explore/vincent/${code}?seg=thesis`, [txt('market', '目前價格隱含的假設', vc.market), txt('pricing', '定價路徑', vc.pricing),
    ...vc.vars.map((x, i) => txt(`k${i}`, `關鍵變數・${x.name || i + 1}`, [x.market && `市場：${x.market}`, x.mine && `我：${x.mine}`, x.trigger && `改變判斷：${x.trigger}`].filter(Boolean).join('；')))]);
  return out;
}

export function MineTab({ c, research, note }: { c: CompanyModel; research: ResearchState; note: CaseNote }) {
  const old = oldNotes(c.code, research, note);
  return (
    <div data-testid="company-mine">
      <Section title="以前寫過的" testid="company-old"
        info={<p>在優勢池、診斷卡、研究筆記與 Vincent 公司頁寫過的內容，原樣列在這裡，沒有搬動也沒有改寫。點標題回到原本那一頁修改。</p>}>
        <Conclusion testid="company-old-concl">{old.length ? `${old.reduce((n, g) => n + g.items.length, 0)} 則` : '還沒有寫過'}</Conclusion>
        {old.map((g) => (
          <List key={g.from} chev testid={`company-old-${old.indexOf(g)}`}>
            <Row label={g.from} strong href={g.href} />
            {g.items.map((x) => <Row key={x.k} label={x.label} subWide sub={x.text} />)}
          </List>
        ))}
        {!old.length ? <p class="ds-line">不用先寫也能看結論。之後在任何一頁寫下的內容都會出現在這裡。</p> : null}
      </Section>
    </div>
  );
}
