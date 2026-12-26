/**
 * 今天 3 件事（2026-12-27，M8）：流程頁與簡報頁最上面同一張卡。每件點開就在卡片上看完；猜一題答對答錯都算完成。
 * 挑選規則在 lib/today3；做完 1 件連續天數就延續，全部做完另外標記。
 */
import { useEffect, useState } from 'preact/hooks';
import { loadAttrFactors, loadAttrStock, loadAttrTailwind, loadSummaryCore } from '../data/api';
import type { FlowState } from '../data/useFlow';
import { type Today3, useToday3 } from '../data/useToday3';
import { useAsync } from '../hooks';
import { readPref, writePref } from '../lib/prefs';
import { QUIZ_LABEL, type Quiz, type QuizKey, type TodayItem, quizOf } from '../lib/today3';
import { mdw } from './Brief';
import { IconChevronDown } from './Icons';
import { List, Row, Section, Signed } from './ui';
import '../styles/flow.css';

const SHAPE_KEY = 'tmf-today3-shape';
const KEYS: QuizKey[] = ['market', 'sector', 'own'];

async function loadQuiz(codes: string[]): Promise<Quiz | null> {
  const [f, tw, summary] = await Promise.all([loadAttrFactors(), loadAttrTailwind(), loadSummaryCore()]);
  if (!f) return null;
  for (const c of codes) {
    const q = quizOf(f, await loadAttrStock(c).catch(() => null), tw, (summary.byCode.get(c)?.name as string | undefined) ?? c);
    if (q) return q;
  }
  return null;
}

function QuizBody({ item, done, onAnswer }: { item: TodayItem; done: boolean; onAnswer: () => void }) {
  const [pick, setPick] = useState<QuizKey | null>(null);
  const q = useAsync(() => loadQuiz(item.codes ?? []), [item.id]);
  if (q.loading) return <p class="t3-p ui-muted">讀取中</p>;
  if (!q.data) return <><p class="t3-p">今天的公司都沒有足夠的月報酬可以拆，這題先跳過。</p>{done ? null : <button type="button" class="t3-btn" onClick={onAnswer}>跳過</button>}</>;
  const { name, code, parts, answer, up, total } = q.data;
  const show = done || pick !== null;
  const top = Math.max(...KEYS.map((k) => Math.abs(parts[k])));
  return (
    <div data-testid="t3-quiz">
      <p class="t3-p">{name} {code} 近 12 個月{up ? '漲' : '跌'}了，{up ? '主要來自哪裡' : '拖累最多的是哪裡'}？</p>
      {!show ? (
        <div class="t3-opts" role="group" aria-label="選一個答案">
          {KEYS.map((k) => <button key={k} type="button" class="t3-btn" onClick={() => { setPick(k); onAnswer(); }} data-testid={`t3-opt-${k}`}>{QUIZ_LABEL[k]}</button>)}
        </div>
      ) : (
        <div data-testid="t3-answer">
          <p class="t3-p ui-strong">{pick ? (pick === answer ? '猜對了，' : `你猜${QUIZ_LABEL[pick]}，`) : ''}最多的是{QUIZ_LABEL[answer]}</p>
          <dl class="t3-bars">
            {KEYS.map((k) => (
              <div key={k} class={k === answer ? 'on' : ''}>
                <dt class="ui-foot">{QUIZ_LABEL[k]}</dt>
                <dd><i aria-hidden="true" style={{ width: `${Math.max(2, (Math.abs(parts[k]) / top) * 100)}%` }} class={parts[k] >= 0 ? 'up' : 'down'} /></dd>
                <dd class="ui-num"><Signed v={parts[k] * 100} unit="%" digits={1} kind="arrow" /></dd>
              </div>
            ))}
          </dl>
          <p class="ui-foot ui-muted">12 個月的月報酬相加，合計 {total >= 0 ? '+' : '−'}{Math.abs(total * 100).toFixed(1)}%。猜對猜錯都算完成。這是用過去的連動估出來的拆法，「公司自己」也包含運氣，不能當成能力。</p>
          <a class="t3-link" href={`#/explore/company?seg=stock&code=${code}`}>看完整拆解</a>
        </div>
      )}
    </div>
  );
}

function Item({ x, open, onToggle, finish }: { x: Today3['items'][number]; open: boolean; onToggle: () => void; finish: (i: TodayItem) => void }) {
  const id = `t3-${x.kind}`;
  return (
    <li class={`t3-item ${x.done ? 'done' : ''}`} data-testid={id} data-id={x.id}>
      <button type="button" class="t3-head" aria-expanded={open} onClick={onToggle}>
        <svg class="t3-ck" viewBox="0 0 24 24" aria-hidden="true"><circle cx={12} cy={12} r={10.5} />{x.done ? <path d="M7 12.5l3.2 3.2L17 9" /> : null}</svg>
        <span class={`t3-title ${x.risk && !x.done ? 'risk' : ''}`}>{x.title}<span class="sr-only">{x.done ? '，已完成' : '，還沒看'}</span></span>
        <span class={`t3-chev ${open ? 'on' : ''}`} aria-hidden="true"><IconChevronDown /></span>
      </button>
      {open ? (
        <div class="t3-body">
          {x.kind === 'quiz' ? <QuizBody item={x} done={x.done} onAnswer={() => finish(x)} /> : (
            <>
              {x.body.map((b, i) => <p key={i} class="t3-p">{b}</p>)}
              <div class="t3-opts">
                {x.done || x.kind === 'review' || x.kind === 'weekly' ? null : <button type="button" class="t3-btn" onClick={() => finish(x)} data-testid="t3-done">看過了</button>}
                {x.href ? <a class="t3-link" href={x.href}>{x.go}</a> : null}
              </div>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** brief＝簡報頁：全部做完就收成一列 */
export function Today3Card({ flow, brief = false }: { flow: FlowState | null; brief?: boolean }) {
  const got = useToday3(flow);
  const failed = got === 'failed';
  const t = failed ? null : got;
  const [open, setOpen] = useState<string | null>(null);
  const n = t?.items.length ?? 0; const all = n > 0 && t?.done === n;
  // 記住上次是攤開還是收成一列：讀取中先佔好一樣的高度，下面的內容不會被推開
  const shape = !t ? null : brief && (all || !n) ? 'row' : 'list';
  useEffect(() => { if (brief && shape) writePref(SHAPE_KEY, shape); }, [brief, shape]);
  if (failed) return brief ? null : <Section title="今天 3 件事" testid="today3"><p class="ds-line">股票清單暫時讀不到，挑不出今天要看的事。</p></Section>;
  if (!t || !flow) {
    if (brief && readPref(SHAPE_KEY, ['row', 'list'] as const, 'list') === 'row') return <div class="ui-sec" aria-hidden="true"><List chev><Row label="今天 3 件事" sub="讀取中" href="#/discipline" /></List></div>;
    return <Section title="今天 3 件事"><ul class="ui-list t3-list" aria-busy="true">{[0, 1, 2].map((i) => <li key={i} class="t3-item"><div class="t3-head"><span class="t3-ck" /><span class="t3-title ui-muted">{i ? '\u00a0' : '讀取中'}</span></div></li>)}</ul></Section>;
  }
  const streak = flow.gamification && flow.streak.current ? `連續 ${flow.streak.current} 天` : null;
  if (brief && (all || !n)) {
    return <div class="ui-sec" data-testid="today3-done"><List chev><Row label={n ? '今天 3 件事看完了' : '今天沒有要看的事'} sub={[streak, '下一批等下一個交易日收盤'].filter(Boolean).join('・')} href="#/discipline" /></List></div>;
  }
  // 一開始都收著（一個畫面看得完）；看完一件自動打開下一件還沒看的
  const after = (id: string) => t.items.find((x) => !x.done && x.id !== id)?.id ?? null;
  return (
    <Section title={n < 3 && n > 0 ? `今天 ${n} 件事` : '今天 3 件事'} testid="today3" aside={n ? `${t.done}/${n}` : undefined}
      info={<>
        <p>用 {mdw(t.batch)} 的資料挑：先看持股與研究中的公司有沒有碰到條件，再看營收、財報、處置、法說會這些新事件，然後是每月風向、還沒寫的檢討、自選的明顯變化；不夠 3 件用猜一題補。同一類最多 2 件，看過的不再出現。</p>
        <p>做完 1 件，連續天數就延續；全部做完另外標記。不看交易次數、獲利，猜對猜錯都一樣。</p>
      </>}>
      {n ? <ul class="ui-list t3-list">{t.items.map((x) => <Item key={x.id} x={x} open={open === x.id} onToggle={() => setOpen(open === x.id ? null : x.id)} finish={(i) => { t.finish(i); if (i.kind !== 'quiz') setOpen(after(i.id)); }} />)}</ul>
        : <p class="ds-line">今天沒有新的事要看。加幾檔自選或開始研究一家公司，這裡就會有內容。</p>}
      {all ? <p class="ds-line" role="status" data-testid="t3-all">今天看完了{streak ? `，${streak}` : ''}。下一批等下一個交易日收盤。</p> : null}
    </Section>
  );
}
