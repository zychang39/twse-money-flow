/**
 * 探索 › 研究流程・第一階段 › ② 優勢池（2026-12-10；#/explore/attribution?seg=pool&view=list|find|circle；DECISIONS #476）。
 * 方法來源：Freddy《法人級選股實戰》第 2、3 則與作業 1（只取方法，說明自己寫）。定義見 METHODOLOGY §4.12.4。
 * - 名單：5–12 家，每家四欄（所屬風格與狀態、所屬類股與狀態、兩邊都順風時是不是同一陣風、在能力圈裡的理由）；
 *   上方是自動的名單檢查與九宮格（風格狀態 × 類股狀態）。
 * - 找公司：從風格、從類股、從自選（pages/AttributionPick）。
 * - 能力圈：3 個不碰的類股／族群（各一句缺什麼資訊）、2 個有優勢的領域（各一句優勢從哪裡來）。
 * 手填欄位系統只給表單與完整性檢查，不代寫。優勢池只決定研究時間先花在誰身上；依規則產生，只排研究順序。
 */
import { useState } from 'preact/hooks';
import { Conclusion, Term } from '../../components/kit';
import { Sheet } from '../../components/Sheet';
import { StockSearch } from '../../components/StockSearch';
import { Button, List, Row, Section, Seg, Tag } from '../../components/ui';
import { loadSummary } from '../../data/api';
import type { StyleKey, Tailwind, WindState } from '../../data/types';
import { updateResearch } from '../../db/research';
import { useAsync, useSegParam } from '../../hooks';
import { STYLE_LABEL } from '../../lib/attribution';
import { fmtNum } from '../../lib/format';
import { addToPool, patchEntry, removeFromPool, styleOptions } from '../../lib/research/pool';
import {
  CIRCLE_MAX_CHARS, type Circle2, type CircleItem, type PoolView, type ResearchState, bothTail, circleChars, circleIssues, entryMissing, hasHead,
  nineGrid, poolCheck2, reasonIssue, skipWhyIssue,
} from '../../lib/research/state';
import type { MetricRow } from '../../lib/research/types';
import { type TagRow, WIND_ORDER, WIND_TEXT, sameWindLabel, windLabel } from '../../lib/tailwind';
import { navigate, useRoute } from '../../router';
import { PickPane } from '../AttributionPick';

const VIEWS = [['list', '名單'], ['find', '找公司'], ['circle', '能力圈']] as const;
type View = (typeof VIEWS)[number][0];
const RULE_NOTE = '依規則產生，只排研究順序';

export interface PoolData { research: ResearchState; tw: Tailwind; tags: TagRow[]; metrics: Map<string, MetricRow>; views: PoolView[] }

const styleText = (v: PoolView) => (v.styleKey ? `${STYLE_LABEL[v.styleKey]} ${windLabel(v.styleState)}` : '風格：資料不足');
const sectorText = (v: PoolView) => (v.sector ? `${v.sector} ${windLabel(v.sectorState)}${v.led ? '（權值股帶動）' : ''}` : '沒有類股指數');
/** 兩邊都順風時那一題的答案：使用者有填用使用者的，否則沿用系統帶入的 */
const sameOf = (v: PoolView): boolean | null => (v.entry.sameWind && v.entry.sameWind.same !== null ? v.entry.sameWind.same : v.sameAuto);

export function PoolPane({ d }: { d: PoolData }) {
  const route = useRoute();
  const [view, setView] = useSegParam<View>(VIEWS.map(([v]) => v), 'list', 'view', 'research-pool-view');
  return (
    <div class="seg-pane" data-testid="pool-pane">
      <Seg options={VIEWS} value={view} onChange={setView} label="優勢池的分頁" small testid="pool-view" />
      {view === 'find' ? <PickPane tw={d.tw} research={d.research} />
        : view === 'circle' ? <CirclePane circle={d.research.circle} tw={d.tw} />
          : <ListPane d={d} cell={route.query.get('cell')} />}
    </div>
  );
}

// ---------------------------------------------------------------- 名單

function ListPane({ d, cell }: { d: PoolData; cell: string | null }) {
  const route = useRoute();
  const summary = useAsync(loadSummary, []);
  const [edit, setEdit] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const chk = poolCheck2(d.views);
  const grid = nineGrid(d.views);
  const setCell = (v: string | null) => {
    const qs = new URLSearchParams(route.query);
    if (v === null) qs.delete('cell'); else qs.set('cell', v);
    navigate(`${route.path}?${qs.toString()}`, true, 'none');
  };
  const shown = cell ? d.views.filter((v) => (grid.cells[cell] ?? []).includes(v.entry.code)) : d.views;
  const cur = edit ? d.views.find((v) => v.entry.code === edit) ?? null : null;
  const add = (code: string) => { void updateResearch((s) => addToPool(s, code, new Date().toISOString())); setAdding(false); setEdit(code); };
  const names = (codes: string[]) => codes.map(nameOf).join('、');
  return (
    <>
      <Section title="名單檢查" testid="pool-check"
        info={<>
          <p>優勢池優先從兩個圈的交集找：你看得懂的公司，以及目前順風的類型。它只決定接下來把研究時間花在誰身上，後面的排名與診斷都在這份名單裡做（方法來源：第 2、3 則與作業 1）。</p>
          <p>家數抓 5–12 家：少於 5 家，排名分不出高下；多於 12 家，沒有時間每一家都看。</p>
          <p>集中：同一個類股占一半以上，這份名單實質上只押了一陣風——那陣風停了會一起停。</p>
          <p>是否經過規則：每一家的四欄都寫完才算完成。兩邊都順風的公司，要回答是不是同一陣風；有逆風的公司，要多寫一句逆著風放進來的理由。</p>
          <p>金融保險的報表結構不同，另外比，不進 QMV 排名。{RULE_NOTE}。</p>
        </>}>
        <Conclusion testid="pool-concl">{chk.n} 家・四欄寫完 {chk.n - chk.incomplete.length} 家</Conclusion>
        <List tags testid="pool-check-rows">
          <Row label="家數" sub={chk.size === 'few' ? '少於 5 家：排名分不出高下' : chk.size === 'many' ? '多於 12 家：看不完' : '5–12 家'} value={`${chk.n} 家`}
            tag={<Tag tone={chk.size === 'ok' ? 'strong' : 'neutral'}>{chk.size === 'ok' ? '通過' : chk.size === 'few' ? '太少' : '太多'}</Tag>} testid="pool-check-size" />
          <Row label="集中" sub={chk.allSame ? '全部在同一個類股：只押了一陣風' : chk.crowded ? '同一個類股占一半以上：只押了一陣風' : '沒有類股占一半以上'}
            value={chk.top ? `${chk.top[0]} ${chk.top[1]} 家` : '—'} tag={chk.n ? <Tag tone={chk.crowded ? 'neutral' : 'strong'}>{chk.crowded ? '集中' : '通過'}</Tag> : <span />} testid="pool-check-crowd" />
          <Row label="四欄都寫完" subWide sub={chk.incomplete.length ? `還沒寫完：${names(chk.incomplete)}` : chk.n ? '每一家都寫完了' : '名單是空的'}
            tag={chk.n ? <Tag tone={chk.incomplete.length ? 'neutral' : 'strong'}>{chk.incomplete.length ? `缺 ${chk.incomplete.length}` : '通過'}</Tag> : <span />} testid="pool-check-fields" />
          {chk.unanswered.length ? <Row label="兩邊都順風" subWide sub={`還沒回答是不是同一陣風：${names(chk.unanswered)}`} tag={<Tag>待回答</Tag>} testid="pool-check-same" /> : null}
          {chk.fin.length ? <Row label="金融保險" subWide sub={`${names(chk.fin)}：另外比，不進 QMV 排名`} tag={<span />} testid="pool-check-fin" /> : null}
        </List>
      </Section>

      {d.views.length ? (
      <Section title="九宮格" testid="pool-grid"
        info={<>
          <p>直的是風格的狀態、橫的是類股的狀態，數字是落在那一格的家數；點一格只看那一格。</p>
          <p>左上角（兩邊都順風）優先，但要先回答是不是同一陣風：兩邊各做一次檢查，結論不能相加。有逆風的格子用虛線框——不是禁區，只是論述要求更高。</p>
          <p>類股順風但風格逆風的公司要多想一步：這個類股裡被獎勵的可能是另一種特徵。{RULE_NOTE}。</p>
        </>}>
        <Grid cells={grid.cells} cell={cell} onCell={setCell} />
        {grid.one.length ? <p class="ds-line wind-after">{grid.one.length} 家只有一邊有狀態，不在九宮格裡。</p> : null}
      </Section>
      ) : null}

      <Section title={cell ? `風格${WIND_TEXT[cell.split('-')[0] as WindState]} × 類股${WIND_TEXT[cell.split('-')[1] as WindState]}` : '名單'} testid="pool-list" aside={`${shown.length} 家`}>
        {shown.length ? (
          <List chev tags testid="pool-rows">
            {shown.map((v) => {
              const miss = entryMissing(v);
              const same = bothTail(v) ? sameOf(v) : null;
              return (
                <Row key={v.entry.code} label={<>{nameOf(v.entry.code)}<span class="ui-muted"> {v.entry.code}</span></>} subWide onClick={() => setEdit(v.entry.code)} testid={`pool-row-${v.entry.code}`}
                  sub={<>{styleText(v)} × {sectorText(v)}{same !== null ? `・${sameWindLabel(same)}` : ''}{v.fin ? '・金融保險另外比' : ''}</>}
                  tag={<Tag tone={miss.length ? 'neutral' : 'strong'}>{miss.length ? `缺 ${miss.length}` : '寫完'}</Tag>} />
              );
            })}
          </List>
        ) : (
          <List chev>
            <Row label={cell ? '這一格沒有公司' : '名單還是空的'} subWide sub={cell ? '點一下回到全部' : '從順風的類型找公司，或直接加入本來就想研究的公司'}
              onClick={cell ? () => setCell(null) : undefined} href={cell ? undefined : '#/explore/attribution?seg=pool&view=find'} testid="pool-empty" />
          </List>
        )}
        <div class="pool-actions">
          <Button variant="fill" href="#/explore/attribution?seg=pool&view=find" testid="pool-to-find">找公司</Button>
          <Button onClick={() => setAdding(true)} testid="pool-add">從搜尋加入</Button>
        </div>
        <p class="ds-line">優勢池離任何決定都還很遠：它只是接下來要研究的名單。{RULE_NOTE}。</p>
      </Section>

      <Sheet open={adding} onClose={() => setAdding(false)} title="加入優勢池">
        <StockSearch rows={summary.data?.rows ?? []} onPick={(r) => add(r.code)} autoFocus />
      </Sheet>
      <Sheet open={!!cur} onClose={() => setEdit(null)} title={cur ? `${nameOf(cur.entry.code)} ${cur.entry.code}` : ''} detent="full">
        {cur ? <EntryEditor key={cur.entry.code} v={cur} d={d} onClose={() => setEdit(null)} /> : null}
      </Sheet>
    </>
  );
}

/** 九宮格：直＝風格的狀態、橫＝類股的狀態；左上格優先、含逆風的格子虛線框 */
function Grid({ cells, cell, onCell }: { cells: Record<string, string[]>; cell: string | null; onCell: (v: string | null) => void }) {
  return (
    <div class="wind-matrix" role="group" aria-label="風格狀態 × 類股狀態的家數" data-testid="pool-matrix">
      <span class="wm-corner ui-foot ui-muted" aria-hidden="true">風格＼類股</span>
      {WIND_ORDER.map((b) => <span key={b} class="wm-col ui-foot ui-muted" aria-hidden="true">{WIND_TEXT[b]}</span>)}
      {WIND_ORDER.map((a) => (
        <>
          <span key={`r-${a}`} class="wm-row ui-foot ui-muted" aria-hidden="true">{WIND_TEXT[a]}</span>
          {WIND_ORDER.map((b) => {
            const key = `${a}-${b}`;
            const n = cells[key]?.length ?? 0;
            const prior = a === 'tail' && b === 'tail';
            return (
              <button key={key} type="button" class={`wm-cell ${prior ? 'prior' : ''} ${a === 'head' || b === 'head' ? 'against' : ''} ${n ? '' : 'zero'}`} aria-pressed={cell === key}
                disabled={!n && cell !== key} aria-label={`風格${WIND_TEXT[a]}、類股${WIND_TEXT[b]}：${n} 家${prior ? '（優先，先回答是否同一陣風）' : ''}`}
                onClick={() => onCell(cell === key ? null : key)} data-testid={`pool-cell-${key}`}>
                {n}{prior ? <span class="wm-note">優先</span> : null}
              </button>
            );
          })}
        </>
      ))}
    </div>
  );
}

/** 一家公司的四欄。自動的兩欄直接顯示；手填的欄位邊打邊存（離開欄位時寫入） */
function EntryEditor({ v, d, onClose }: { v: PoolView; d: PoolData; onClose: () => void }) {
  const code = v.entry.code;
  const [reason, setReason] = useState(v.entry.reason);
  const [head, setHead] = useState(v.entry.headReason ?? '');
  const [note, setNote] = useState(v.entry.sameWind?.note ?? '');
  const opts = styleOptions(d.tw, d.tags.find((t) => t.code === code), d.metrics.get(code));
  const save = (patch: Parameters<typeof patchEntry>[2]) => { void updateResearch((s) => patchEntry(s, code, patch)); };
  const both = bothTail(v);
  const same = sameOf(v);
  const setSame = (val: boolean | null) => save({ sameWind: { same: val, note } });
  const rIssue = reasonIssue(reason);
  return (
    <div data-testid="pool-editor">
      <p class="wind-pile-h ui-foot"><strong>一、所屬風格與狀態</strong><span class="ui-muted">・自動；可以改主風格</span></p>
      {opts.length ? (
        <div class="chips wrap" role="group" aria-label="主風格" data-testid="pool-style-chips">
          {opts.map((o) => {
            const st = d.tw.styles.find((s) => s.key === o.key);
            return (
              <button key={o.key} type="button" class="chip" aria-pressed={v.styleKey === o.key} onClick={() => save({ main: o.key as StyleKey })}>
                {STYLE_LABEL[o.key]}<span class="chip-sub">{windLabel(st?.state ?? null)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      <p class="ds-line">{opts.length
        ? opts.map((o) => `${STYLE_LABEL[o.key]}：${[o.held !== null ? `ETF 成分（權重 ${fmtNum(o.held, 1)}%）` : null, o.basket ? '落在特徵籃子' : null].filter(Boolean).join('、') || '主要特徵'}`).join('；')
        : '不是任何一檔風格 ETF 的成分，也沒有落在特徵籃子：風格這一欄資料不足，只看類股。'}</p>

      <p class="wind-pile-h ui-foot"><strong>二、所屬類股與狀態</strong><span class="ui-muted">・自動</span></p>
      <List tags>
        <Row label={v.sector ?? '沒有類股指數'} sub={v.led ? '權值股帶動：狀態看排除最大權值股後的其餘公司' : v.sector ? '證交所類股報酬指數' : '這個產業沒有對應的類股報酬指數'}
          tag={<Tag tone={v.sectorState === 'tail' ? 'strong' : 'neutral'}>{windLabel(v.sectorState)}</Tag>} />
      </List>
      {v.sectorState === 'tail' && v.styleState === 'head' ? <p class="ds-line" data-testid="pool-hint-mixed">類股順風、風格逆風：這個類股裡被獎勵的可能是另一種特徵，類股的風不一定幫得到這一家。</p> : null}

      <p class="wind-pile-h ui-foot"><strong>三、兩邊都順風時，是不是<Term id="same_wind">同一陣風</Term></strong></p>
      {both ? (
        <>
          <p class="ds-line">系統帶入：{v.sameAuto === null ? '資料不足（還沒有這檔風格 ETF 的持股）' : `${sameWindLabel(v.sameAuto)}（風格 ETF ${v.sameAuto ? '超配' : '沒有超配'}這個類股）`}。可以改，並寫一句。</p>
          <div class="chips wrap" role="group" aria-label="是不是同一陣風" data-testid="pool-same-chips">
            <button type="button" class="chip" aria-pressed={same === true} onClick={() => setSame(true)}>同一陣風</button>
            <button type="button" class="chip" aria-pressed={same === false} onClick={() => setSame(false)}>不同陣風</button>
          </div>
          <label class="field"><span>寫一句（為什麼是同一陣或不同陣）</span>
            <textarea class="input" rows={2} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} onBlur={() => save({ sameWind: { same: v.entry.sameWind?.same ?? null, note } })} data-testid="pool-same-note" />
          </label>
        </>
      ) : <p class="ds-line">不是兩邊都順風，這一欄不用填。</p>}

      <p class="wind-pile-h ui-foot"><strong>四、在<Term id="circle">能力圈</Term>裡的理由</strong><span class="ui-muted">・自己寫</span></p>
      <label class="field"><span>你比一般投資人多知道什麼</span>
        <textarea class="input" rows={3} value={reason} onInput={(e) => setReason((e.target as HTMLTextAreaElement).value)} onBlur={() => save({ reason })} data-testid="pool-reason" />
      </label>
      {rIssue ? <p class="ds-line" data-testid="pool-reason-issue">{rIssue}</p> : null}

      {hasHead(v) ? (
        <>
          <p class="wind-pile-h ui-foot"><strong>逆著風放進來的理由</strong><span class="ui-muted">・有逆風時必填</span></p>
          <label class="field"><span>市場冷落這一類可能有原因：你的理由是什麼</span>
            <textarea class="input" rows={2} value={head} onInput={(e) => setHead((e.target as HTMLTextAreaElement).value)} onBlur={() => save({ headReason: head })} data-testid="pool-head-reason" />
          </label>
        </>
      ) : null}

      <List chev>
        <Row label="個股頁" href={`#/stock/${code}`} />
        <Row label="移出優勢池" onClick={() => { void updateResearch((s) => removeFromPool(s, code)); onClose(); }} noChev testid="pool-remove" />
      </List>
      <Button variant="fill" block onClick={() => { save({ reason, headReason: head || undefined, sameWind: both ? { same: v.entry.sameWind?.same ?? null, note } : v.entry.sameWind }); onClose(); }} testid="pool-editor-done">完成</Button>
    </div>
  );
}

// ---------------------------------------------------------------- 能力圈

const SKIP_N = 3;
const KNOW_N = 2;
const pad = (xs: CircleItem[], n: number): CircleItem[] => [...xs, ...Array.from({ length: Math.max(0, n - xs.length) }, () => ({ name: '', why: '' }))];

function CirclePane({ circle, tw }: { circle: Circle2; tw: Tailwind }) {
  const [draft, setDraft] = useState<Circle2>({ skip: pad(circle.skip, SKIP_N), know: pad(circle.know, KNOW_N) });
  // 草稿只在進入這一頁時從已存的資料帶入：存檔後不重設，否則正在打的另一格會被洗掉
  const clean = (c: Circle2): Circle2 => ({ skip: c.skip.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), why: x.why })), know: c.know.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), why: x.why })) });
  const commit = (next: Circle2) => { void updateResearch((s) => ({ ...s, circle: clean(next) })); };
  const set = (side: keyof Circle2, i: number, patch: Partial<CircleItem>) => {
    const next = { ...draft, [side]: draft[side].map((x, k) => (k === i ? { ...x, ...patch } : x)) };
    setDraft(next);
    return next;
  };
  const saved = clean(draft);
  const issues = circleIssues(saved);
  const chars = circleChars(saved);
  const sectors = [...tw.sectors].sort((a, b) => (b.w ?? 0) - (a.w ?? 0)).map((s) => s.key);
  const rows = (side: keyof Circle2, label: string, whyLabel: string) => draft[side].map((x, i) => (
    <div key={`${side}-${i}`} class="circle-row" data-testid={`circle-${side}-${i}`}>
      <label class="field"><span>{label} {i + 1}</span>
        <input class="input" type="text" list="circle-sectors" value={x.name} placeholder="類股、族群或領域" onInput={(e) => commit(set(side, i, { name: (e.target as HTMLInputElement).value }))} data-testid={`circle-${side}-${i}-name`} />
      </label>
      <label class="field"><span>{whyLabel}</span>
        <input class="input" type="text" value={x.why} onInput={(e) => commit(set(side, i, { why: (e.target as HTMLInputElement).value }))} data-testid={`circle-${side}-${i}-why`} />
      </label>
      {side === 'skip' && x.name.trim() && skipWhyIssue(x.why) ? <p class="ds-line">{skipWhyIssue(x.why)}</p> : null}
    </div>
  ));
  return (
    <Section title="能力圈" testid="circle-pane" aside={`${chars}／${CIRCLE_MAX_CHARS} 字`}
      info={<>
        <p>優勢池從兩個圈的交集找：看得懂的公司，以及目前順風的類型。這一頁畫的是第一個圈（方法來源：第 2 則與作業 1）。</p>
        <p>寫 3 個決定不碰的類股或族群，各用一句話說缺什麼資訊；再寫 2 個有優勢的領域，各用一句話說優勢從哪裡來（工作、生活，或長期的觀察）。合計 {CIRCLE_MAX_CHARS} 字以內。</p>
        <p>「不熟」「沒興趣」不算理由，要寫具體缺少的資訊；「常用它的產品」「看了很多新聞」也不算優勢。不碰清單是空的，代表還沒開始做選擇。</p>
        <p>名稱跟類股相同時（清單可以選），找公司的清單會把優勢領域排前面、不碰的類股預設收合。這些欄位只有你能寫，系統不會代填；只存在這台裝置，會跟著備份匯出。</p>
      </>}>
      <Conclusion testid="circle-concl">不碰 {saved.skip.length}／{SKIP_N}・優勢 {saved.know.length}／{KNOW_N}</Conclusion>
      <datalist id="circle-sectors">{sectors.map((s) => <option key={s} value={s} />)}</datalist>
      <p class="wind-pile-h ui-foot"><strong>不碰的類股或族群</strong><span class="ui-muted">・各一句：缺什麼資訊</span></p>
      {rows('skip', '不碰', '缺什麼資訊')}
      <p class="wind-pile-h ui-foot"><strong>有優勢的領域</strong><span class="ui-muted">・各一句：優勢從哪裡來</span></p>
      {rows('know', '優勢', '優勢從哪裡來')}
      {issues.length ? (
        <List testid="circle-issues">
          {issues.map((t) => <Row key={t} label={t} />)}
        </List>
      ) : <p class="ds-line" data-testid="circle-ok">五格都寫了。</p>}
      <Button variant="fill" block onClick={() => commit(draft)} testid="circle-save">儲存</Button>
    </Section>
  );
}
