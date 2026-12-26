/** 公司研究 › 我的：假設與推翻條件（規則草稿，可改寫、按一下確認）、交接單、以前在別頁寫過的內容（要改的話回到原本那一頁改）。 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { Conclusion } from '../../components/kit';
import { Sheet } from '../../components/Sheet';
import { Button, List, Row, Section, Seg, Tag } from '../../components/ui';
import { loadShortlist } from '../../data/api';
import { updateDesk } from '../../db/desk';
import { useAsync } from '../../hooks';
import type { CompanyModel } from '../../lib/company/model';
import { type Draft, ackItem, activeRules, checkRules, confirmItem, deskLine, draft, handoff, handoffText, ruleNow, ruleText, shown, wrongIssue } from '../../lib/desk/draft';
import { DONE_REASONS, type DeskItem, type DeskState, type DoneReason, STATUS_TEXT, type Status, type TextKey, itemOf, patchItem } from '../../lib/desk/state';
import { todayTpe } from '../../lib/dates';
import { md } from '../../lib/format';
import { VERDICT_TEXT } from '../../lib/research/roic';
import type { ResearchState } from '../../lib/research/state';
import { breakerText, normThesis } from '../../lib/thesis';
import { normCase } from '../../lib/vincent/case';
import type { CaseNote } from '../vincent/shared';
import { useWindView } from './data';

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

const FIELDS: [TextKey, string][] = [['market', '市場現在的看法'], ['mine', '我的假設'], ['wrong', '如果我錯了'], ['unsure', '最沒把握的假設'], ['q1', '待查問題 1'], ['q2', '待查問題 2'], ['q3', '待查問題 3']];
const STATUSES: Status[] = ['active', 'watch', 'done'];
const now = () => new Date().toISOString();

export function MineTab({ c, research, note, desk, onAdd }: { c: CompanyModel; research: ResearchState; note: CaseNote; desk: DeskState | null; onAdd: () => void }) {
  const old = oldNotes(c.code, research, note);
  const d = draft(c);
  const item = desk ? itemOf(desk, c.code) : undefined;
  return (
    <div data-testid="company-mine">
      <Hypothesis c={c} d={d} item={item} onAdd={onAdd} />
      <Handoff c={c} d={d} item={item} />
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

/** 假設與推翻條件：打開就有規則草稿；可以直接確認，也可以改寫。還沒加入研究桌時只能看 */
function Hypothesis({ c, d, item, onAdd }: { c: CompanyModel; d: Draft; item: DeskItem | undefined; onAdd: () => void }) {
  const [edit, setEdit] = useState<TextKey | null>(null);
  const [ending, setEnding] = useState(false);
  const [err, setErr] = useState('');
  const period = c.stock?.source.period ?? null;
  const save = (fn: (x: DeskItem) => DeskItem) => updateDesk((s) => patchItem(s, c.code, fn));
  const confirm = () => {
    if (!item) return;
    const next = confirmItem(item, d, c, now());
    if (typeof next === 'string') { setErr(next); return; }
    setErr(''); void save((x) => ({ ...x, confirmed: next.confirmed }));
  };
  const checks = checkRules(activeRules(item), c.stock, c.v);
  const line = item ? deskLine(item, d, checks, period) : null;
  return (
    <Section title="假設與推翻條件" testid="company-hyp" aside={item?.confirmed ? `${md(todayTpe(new Date(item.confirmed.at)))} 確認` : undefined}
      info={<>
        <p>每一句都由畫面上的數字依固定規則組成，標「規則草稿」；不是 AI 寫的，也不是建議。可以直接確認，也可以改寫；改寫後以你的為準，資料更新不會蓋掉。</p>
        <p>確認時會存下當時的文字與數字。新的年報進來會自動判斷推翻條件。自己改寫也一樣：寫成「2027 年報毛利率低於 45%」這種有年份、有數字的句子，系統就照你寫的判斷（看得懂營收年成長、毛利率、ROIC、ROE、週轉率）；其他寫法每一季提醒你看一次。</p>
      </>}>
      {item ? <Seg options={STATUSES.map((s) => [s, STATUS_TEXT[s]] as const)} value={item.status} onChange={(s) => { if (s === 'done') setEnding(true); else void save((x) => ({ ...x, status: s })); }} label="研究狀態" small testid="mine-status" /> : null}
      {line && (line.state === 'hit' || line.state === 'check') ? (
        <div class="ui-list co-desk" data-testid="mine-alert" data-state={line.state}>
          <span class="co-desk-h"><span class="ui-strong">{line.state === 'hit' ? '碰到推翻條件' : '新的財報公布了'}</span><Tag tone={line.state === 'hit' ? 'risk' : 'neutral'}>{line.label}</Tag></span>
          <span class="co-desk-l">{line.line}</span>
          <span class="co-actions"><Button onClick={() => { void save((x) => ackItem(x, checks, period, now())); }} testid="mine-ack">看過了</Button></span>
        </div>
      ) : null}
      <List chev={!!item} testid="mine-fields">
        {FIELDS.map(([k, label]) => {
          const t = shown(item, d, k);
          return <Row key={k} label={label} tag={t.draft ? <Tag>規則草稿</Tag> : <Tag tone="strong">你寫的</Tag>} subWide sub={<span class="co-text">{t.text}</span>} onClick={item ? () => setEdit(k) : undefined} testid={`mine-${k}`} />;
        })}
      </List>
      {checks.length ? <List testid="mine-rules">{checks.map((x) => <Row key={ruleText(x.rule)} label={ruleText(x.rule)} subWide sub={ruleNow(x)} tag={x.state === 'hit' ? <Tag tone="risk">碰到</Tag> : x.state === 'ok' ? <Tag tone="strong">沒碰到</Tag> : <Tag>還沒到</Tag>} />)}</List> : null}
      {item?.confirmed && item.texts.wrong?.trim() && !checks.length ? <p class="ds-line" data-testid="mine-manual">這句推翻條件系統不會自動判斷，每一季財報公布後提醒你看一次。</p> : null}
      {err ? <p class="ds-line risk" role="alert" data-testid="mine-err">{err}</p> : null}
      {!item ? <Button variant="fill" block onClick={onAdd} testid="mine-add">加入研究桌</Button>
        : item.status === 'done' ? <p class="ds-line" data-testid="mine-done">已結束：{DONE_REASONS.find(([k]) => k === item.done?.reason)?.[1] ?? '沒有寫原因'}{item.done?.note ? `。${item.done.note}` : ''}</p>
          : <Button variant={item.confirmed ? 'plain' : 'fill'} block onClick={confirm} testid="mine-confirm">{item.confirmed ? '用現在的內容重新確認' : '確認這些假設'}</Button>}
      <EditSheet key={edit ?? 'none'} k={edit} item={item} d={d} onClose={() => setEdit(null)} onSave={(k, v) => { void save((x) => ({ ...x, texts: v === undefined ? without(x.texts, k) : { ...x.texts, [k]: v } })); setEdit(null); setErr(''); }} />
      <EndSheet open={ending} onClose={() => setEnding(false)} onEnd={(reason, text) => { void save((x) => ({ ...x, status: 'done', done: { reason, note: text, at: now() } })); setEnding(false); }} />
    </Section>
  );
}
const without = <T extends object>(o: T, k: keyof T): T => { const next = { ...o }; delete next[k]; return next; };

function EditSheet({ k, item, d, onClose, onSave }: { k: TextKey | null; item: DeskItem | undefined; d: Draft; onClose: () => void; onSave: (k: TextKey, v: string | undefined) => void }) {
  const [v, setV] = useState(k ? shown(item, d, k).text : '');
  if (!k) return null;
  const bad = k === 'wrong' && v.trim() ? wrongIssue(v) : null;
  const same = v.trim() === d.texts[k] || !v.trim();
  return (
    <Sheet open onClose={onClose} title={FIELDS.find(([x]) => x === k)![1]}>
      <label class="field"><span>改寫後以你的為準</span><textarea class="input" rows={4} value={v} data-autofocus onInput={(e) => setV((e.target as HTMLTextAreaElement).value)} data-testid="mine-edit" /></label>
      {bad ? <p class="ds-line risk" role="alert">{bad}</p> : null}
      <p class="ui-foot ui-muted">現在的規則草稿：{d.texts[k]}</p>
      <div class="co-actions">
        <Button variant="fill" onClick={() => onSave(k, same ? undefined : v.trim())} disabled={!!bad} testid="mine-save">儲存</Button>
        <Button onClick={() => onSave(k, undefined)} testid="mine-reset">用規則草稿</Button>
      </div>
    </Sheet>
  );
}

function EndSheet({ open, onClose, onEnd }: { open: boolean; onClose: () => void; onEnd: (r: DoneReason, note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Sheet open={open} onClose={onClose} title="結束研究的原因">
      <p class="ds-line">內容會保留，之後可以在「已結束」回頭看，也可以重新研究。</p>
      <label class="field"><span>補一句（可以不寫）</span><input class="input" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} data-testid="end-note" /></label>
      <List>{DONE_REASONS.map(([k, label]) => <Row key={k} label={label} onClick={() => onEnd(k, note.trim())} testid={`end-${k}`} />)}</List>
    </Sheet>
  );
}

/** 第一階段交接單：前面的結果收成一張，可以整張複製 */
function Handoff({ c, d, item }: { c: CompanyModel; d: Draft; item: DeskItem | undefined }) {
  const view = useWindView(c.code);
  const short = useAsync(loadShortlist, []);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const cand = [...(short.data?.tail ?? []), ...(short.data?.neutral ?? []), ...(short.data?.aside ?? [])].find((x) => x.code === c.code) ?? null;
  const rows = handoff(c, item, d, { view, cand });
  const copy = () => { navigator.clipboard?.writeText(handoffText(c.name, c.code, c.stock?.source.period ?? null, rows)).then(() => setCopied(true)).catch(() => undefined); };
  return (
    <Section title="交接單" testid="company-handoff" info={<p>前面每一步的結果收成一張，欄位照第一階段的研究順序。數字跟其他分頁用同一份計算；文字用上面的內容（改寫過就用你寫的）。</p>}>
      <Conclusion>{item?.confirmed ? '已確認' : '草稿，還沒確認'}</Conclusion>
      <List chev><Row label="看整張" sub={`${rows.length} 格，可以整張複製`} onClick={() => setOpen(true)} testid="handoff-open" /></List>
      <Sheet open={open} onClose={() => setOpen(false)} title={`交接單：${c.name} ${c.code}`} detent="full">
        <List testid="handoff-rows">{rows.map((r) => <Row key={r.k} label={r.k} subWide sub={<span class="co-text">{r.v}</span>} />)}</List>
        <p class="ui-foot ui-muted">依規則產生，只排研究順序。僅供研究參考，非投資建議。</p>
        <Button variant="fill" block onClick={copy} testid="handoff-copy">{copied ? '已複製' : '複製整張'}</Button>
      </Sheet>
    </Section>
  );
}
