/**
 * 探索 › 研究流程・第一階段 › ② 優勢池 › 找公司（2026-11-19；2026-12-10 接上優勢池；#/explore/attribution?seg=pool&view=find&src=&k=）。
 * 方法來源：Freddy《法人級選股實戰》第 2、3 則（只取方法，說明用自己的話寫）：名單優先從「能力圈 × 順風的類型」的交集找——
 * - 從風格：那一檔風格 ETF 的持股，可以加上特徵也屬於這一類的公司；依類股的狀態分堆。
 * - 從類股：同產業的公司；依各自主要風格的狀態分堆。
 * - 從自選：自選（或其中一個群組）裡的公司；依兩個狀態分堆。
 * 點一列打開小面板：兩個狀態、「加入優勢池」、到個股頁。屬於「不碰」類股的公司預設收合；優勢領域的排前面。
 * 清單依規則產生，非推薦；狀態只排研究順序，不是策略訊號。
 */
import { type ComponentChildren, createContext } from 'preact';
import { useContext, useMemo, useState } from 'preact/hooks';
import { Conclusion } from '../components/kit';
import { Sheet } from '../components/Sheet';
import { Button, List, Row, Section, Seg, Signed } from '../components/ui';
import { loadAttrTags, loadSummary } from '../data/api';
import type { Tailwind, WindState } from '../data/types';
import { useUser } from '../data/useUser';
import { updateResearch } from '../db/research';
import { useAsync, useSegParam } from '../hooks';
import { STYLE_LABEL } from '../lib/attribution';
import { fmtNum } from '../lib/format';
import { setListContext } from '../lib/listContext';
import { addToPool } from '../lib/research/pool';
import type { ResearchState } from '../lib/research/state';
import {
  type Candidate, type Circle, WIND_ORDER, WIND_TEXT, WIND_USE, byState, circleOf, countsAsTail, listCandidates, sameWindLabel, sectorCandidates,
  sectorEff, styleCandidates, tagRows, windLabel,
} from '../lib/tailwind';
import { effectiveGroups, inGroup } from '../lib/watchGroups';
import { navigate, useRoute } from '../router';
import { WindTag } from './AttributionWind';

const SRCS = [['style', '從風格'], ['sector', '從類股'], ['list', '從自選']] as const;
type Src = (typeof SRCS)[number][0];
/** 每一堆先列幾檔（直接看得到例子，不用先展開） */
const FOLD = 5;
const ALL = '__all__';

const r12 = (v: number | null) => <Signed v={v === null ? null : v * 100} digits={0} unit="%" />;
/** 點一列：打開這一檔的小面板（加入優勢池、到個股頁） */
const OpenCtx = createContext<(c: Candidate, context: string, codes: string[]) => void>(() => undefined);

export function PickPane({ tw, research }: { tw: Tailwind; research: ResearchState }) {
  const route = useRoute();
  const user = useUser();
  const tags = useAsync(loadAttrTags, []);
  const summary = useAsync(loadSummary, []);
  const rows = useMemo(() => tagRows(tags.data), [tags.data]);
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  // 能力圈裡名稱跟類股相同的：優勢領域排前面、不碰的預設收合
  const circle: Circle = { know: research.circle.know.map((x) => x.name), skip: research.circle.skip.map((x) => x.name) };
  const [src, setSrc0] = useSegParam<Src>(SRCS.map(([v]) => v), 'style', 'src', 'attr-pick-src');
  const [sel, setSel] = useState<{ c: Candidate; context: string; codes: string[] } | null>(null);
  const k = route.query.get('k');
  const setQuery = (patch: Record<string, string | null>) => {
    const qs = new URLSearchParams(route.query);
    for (const [key, v] of Object.entries(patch)) { if (v === null) qs.delete(key); else qs.set(key, v); }
    navigate(`${route.path}?${qs.toString()}`, true, 'none');
  };
  // 換來源時把上一個來源的選擇（k）清掉
  const setSrc = (v: Src) => { if (k) setQuery({ src: v, k: null }); else setSrc0(v); };
  const nCircle = circle.know.length + circle.skip.length;
  const inPool = (code: string) => research.pool.some((p) => p.code === code);
  const add = (code: string) => { void updateResearch((s) => addToPool(s, code, new Date().toISOString())); };
  return (
    <OpenCtx.Provider value={(c, context, codes) => setSel({ c, context, codes })}>
      <div data-testid="pick-pane" class="pick-pane">
        <p class="ds-line" data-testid="pick-note">依規則產生，非推薦・狀態只排研究順序</p>
        <List chev>
          <Row label="能力圈" sub={nCircle ? '優勢領域排前面；不碰的預設收合' : '先寫不碰的類股與有優勢的領域'} href="#/explore/attribution?seg=pool&view=circle" testid="pick-circle"
            value={nCircle ? `優勢 ${circle.know.length}・不碰 ${circle.skip.length}` : '未設定'} />
        </List>
        <Seg options={SRCS} value={src} onChange={setSrc} label="從哪裡找" small testid="pick-src" />
        {tags.loading ? null : !rows.length ? <p class="ds-line" data-testid="pick-empty">清單資料累積中（下一次資料更新後出現）</p>
          : src === 'style' ? <FromStyle tw={tw} rows={rows} nameOf={nameOf} circle={circle} k={k} onK={(v) => setQuery({ src: 'style', k: v })} />
            : src === 'sector' ? <FromSector tw={tw} rows={rows} nameOf={nameOf} circle={circle} k={k} onK={(v) => setQuery({ src: 'sector', k: v })} />
              : <FromList tw={tw} rows={rows} nameOf={nameOf} circle={circle} watch={user?.watch ?? null} prefs={user?.watchPrefs ?? null}
                  group={k} onGroup={(v) => setQuery({ src: 'list', k: v })} />}
        <Sheet open={!!sel} onClose={() => setSel(null)} title={sel ? `${nameOf(sel.c.code)} ${sel.c.code}` : ''}>
          {sel ? (
            <div data-testid="pick-sheet">
              <List tags>
                <Row label={sel.c.via ? `風格：${STYLE_LABEL[sel.c.via]}` : '風格：資料不足'} sub={sel.c.via ? undefined : '不是風格 ETF 的成分，特徵也不突出'} tag={<WindTag state={sel.c.wind.styleState} />} />
                <Row label={sel.c.sector ? `類股：${sel.c.sector}` : '類股：沒有類股指數'} sub={sel.c.wind.sector?.led ? '權值股帶動：看排除最大權值股後的其餘公司' : undefined} tag={<WindTag state={sel.c.wind.sectorState} />} />
              </List>
              {sel.c.wind.cell ? <p class="ds-line">{sel.c.wind.cell.text}。依規則產生，只排研究順序。</p> : null}
              {inPool(sel.c.code)
                ? <Button variant="fill" block href="#/explore/attribution?seg=pool&view=list" testid="pick-in-pool">已在優勢池：去寫四欄</Button>
                : <Button variant="fill" block onClick={() => add(sel.c.code)} testid="pick-add">加入優勢池</Button>}
              <List chev>
                <Row label="個股頁" href={`#/stock/${sel.c.code}`} onClick={() => setListContext({ name: sel.context, codes: sel.codes })} testid="pick-to-stock" />
              </List>
            </div>
          ) : null}
        </Sheet>
      </div>
    </OpenCtx.Provider>
  );
}

// ---------------------------------------------------------------- 清單（分堆）

interface Group { key: string; title: string; note?: string; items: Candidate[]; /** 先列幾檔；0＝整堆先收合 */ fold?: number }

/** 能力圈的排序：優勢領域的類股排前面（原本的順序不變）；skip＝不碰的類股另外分出來（預設收合） */
function applyCircle(cs: Candidate[], circle: Circle, split: boolean): { items: Candidate[]; skipped: Candidate[] } {
  const skipped = split ? cs.filter((c) => circleOf(circle, c.sector) === 'skip') : [];
  const kept = split ? cs.filter((c) => circleOf(circle, c.sector) !== 'skip') : cs;
  const know = kept.filter((c) => circleOf(circle, c.sector) === 'know');
  const rest = kept.filter((c) => circleOf(circle, c.sector) !== 'know');
  return { items: [...know, ...rest], skipped };
}

function CandRow({ c, nameOf, circle, sub, value, onOpen }: {
  c: Candidate; nameOf: (c: string) => string; circle: Circle; sub: ComponentChildren; value: ComponentChildren; onOpen: () => void;
}) {
  const mark = circleOf(circle, c.sector);
  return (
    <Row label={<>{nameOf(c.code)}<span class="ui-muted"> {c.code}</span></>} subWide onClick={onOpen} testid={`pick-row-${c.code}`}
      sub={<>{sub}{mark === 'know' ? '・優勢領域' : mark === 'skip' ? '・不碰' : ''}</>} value={value} />
  );
}

/** 一堆一張卡：先列前幾檔，可展開；點一列開小面板 */
function Groups({ groups, render, context, empty }: { groups: Group[]; render: (c: Candidate, onOpen: () => void) => ComponentChildren; context: string; empty: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const openCand = useContext(OpenCtx);
  const shown = groups.filter((g) => g.items.length);
  if (!shown.length) return <p class="ds-line" data-testid="pick-none">{empty}</p>;
  const codes = shown.flatMap((g) => g.items.map((c) => c.code));
  return (
    <>
      {shown.map((g) => {
        const fold = g.fold ?? FOLD;
        const items = open[g.key] || (fold > 0 && g.items.length <= fold + 1) ? g.items : g.items.slice(0, fold);
        const canFold = fold === 0 || g.items.length > fold + 1;
        return (
          <div key={g.key} class="wind-pile" data-testid={`pick-group-${g.key}`}>
            <p class="wind-pile-h ui-foot"><strong>{g.title} {g.items.length}</strong>{g.note ? <span class="ui-muted">・{g.note}</span> : null}</p>
            {items.length ? <List chev>{items.map((c) => render(c, () => openCand(c, context, codes)))}</List> : null}
            {canFold ? (
              <button type="button" class="text-btn" onClick={() => setOpen({ ...open, [g.key]: !open[g.key] })} data-testid={`pick-more-${g.key}`}>
                {open[g.key] ? (fold ? `只看前 ${fold} 檔` : '收合') : `顯示全部 ${g.items.length} 檔`}
              </button>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

const sameMark = (c: Candidate) => (c.wind.sameWind ? `・${sameWindLabel(c.wind.sameWind.same)}` : '');
const styleText = (c: Candidate) => (c.via ? `${STYLE_LABEL[c.via]} ${windLabel(c.wind.styleState)}` : '風格不突出');
const sectorText = (c: Candidate) => (c.sector ? `${c.sector} ${windLabel(c.wind.sectorState)}${c.wind.sector?.led ? '（權值股帶動）' : ''}` : '沒有類股指數');
const stateRank = (s: WindState | null) => (s ? WIND_ORDER.indexOf(s) : 9);

// ---------------------------------------------------------------- 從風格

function FromStyle({ tw, rows, nameOf, circle, k, onK }: {
  tw: Tailwind; rows: ReturnType<typeof tagRows>; nameOf: (c: string) => string; circle: Circle; k: string | null; onK: (v: string) => void;
}) {
  // 順風的排前面；預設第一種順風的風格
  const order = [...tw.styles].sort((a, b) => stateRank(a.state) - stateRank(b.state));
  const st = order.find((s) => s.key === k) ?? order[0];
  // 預設只列 ETF 的持股（課程的做法）；wide＝加上特徵也屬於這一類的公司
  const [wide, setWide] = useState(false);
  const { items, skipped } = useMemo(() => (st ? applyCircle(styleCandidates(tw, rows, st.key, wide), circle, true) : { items: [], skipped: [] }), [tw, rows, st?.key, wide, circle.know.join(), circle.skip.join()]);
  const extra = useMemo(() => (st ? styleCandidates(tw, rows, st.key, true).length - styleCandidates(tw, rows, st.key).length : 0), [tw, rows, st?.key]);
  if (!st) return null;
  const by = (s: WindState | null) => items.filter((c) => c.wind.sectorState === s);
  const groups: Group[] = [
    { key: 'tail', title: '類股順風', note: st.state === 'tail' ? '兩邊都順風，先問是不是同一陣風' : WIND_USE.tail, items: by('tail') },
    { key: 'neutral', title: '類股中性', note: '類股沒有加分', items: by('neutral') },
    { key: 'head', title: '類股逆風', note: WIND_USE.head, items: by('head') },
    { key: 'none', title: '沒有類股指數', items: by(null) },
    { key: 'skip', title: '不碰的類股', note: '能力圈裡寫了不碰，預設收合', items: skipped, fold: 0 },
  ];
  return (
    <Section title="從風格找" testid="pick-style"
      info={<>
        <p>打開順風類型的清單，圈出看得懂的公司（方法來源：第 2 則）。清單＝那一檔風格 ETF 的持股（依權重）。想看更多，可以加上特徵也屬於這一類、但不在 ETF 裡的公司（依市值）。</p>
        <p>每一檔再看它的類股是什麼狀態，分堆。風格和類股都順風的排最前面，但兩邊都順風不等於兩份優勢：風格 ETF 如果超配這個類股，是同一陣風；沒有超配，是不同陣風。</p>
        <p>右邊的數字：在這檔 ETF 的權重；不在 ETF 裡的顯示近 12 個月報酬。點一列可以加入優勢池。清單依規則產生，不是推薦。</p>
      </>}>
      <div class="chips wrap" role="group" aria-label="風格" data-testid="pick-style-chips">
        {order.map((s) => (
          <button key={s.key} type="button" class="chip" aria-pressed={s.key === st.key} onClick={() => onK(s.key)} data-testid={`pick-style-${s.key}`}>
            {s.label}<span class="chip-sub">{windLabel(s.state)}</span>
          </button>
        ))}
      </div>
      <Conclusion testid="pick-concl">{items.length} 檔・{groups[0].items.length} 檔的類股也順風</Conclusion>
      <p class="ds-line">{st.label}・{windLabel(st.state)}：{st.etf} {st.name ?? ''} 的持股{wide ? `，加上特徵也屬於這一類的 ${extra} 檔` : ''}。右邊是在 ETF 的權重{wide ? '（不在 ETF 裡的是近 12 個月報酬）' : ''}。</p>
      {extra ? (
        <button type="button" class="text-btn pick-wide" aria-pressed={wide} onClick={() => setWide(!wide)} data-testid="pick-wide">
          {wide ? '只看 ETF 的持股' : `加上特徵也屬於這一類的 ${extra} 檔`}
        </button>
      ) : null}
      <Groups groups={groups} context={`${st.label}風格`} empty="這一類目前沒有清單（持股資料累積中）"
        render={(c, onOpen) => (
          <CandRow key={c.code} c={c} nameOf={nameOf} circle={circle} onOpen={onOpen}
            sub={<>{sectorText(c)}{sameMark(c)}</>}
            value={c.weight !== null ? `${fmtNum(c.weight, 1)}%` : r12(c.r12)} />
        )} />
    </Section>
  );
}

// ---------------------------------------------------------------- 從類股

function FromSector({ tw, rows, nameOf, circle, k, onK }: {
  tw: Tailwind; rows: ReturnType<typeof tagRows>; nameOf: (c: string) => string; circle: Circle; k: string | null; onK: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const piles = byState(tw.sectors);
  const tails = tw.sectors.filter(countsAsTail).sort((a, b) => (b.r['12'] ?? -9) - (a.r['12'] ?? -9));
  // 預設：順風裡第一個優勢領域的類股，否則報酬最高的順風類股
  const def = tails.find((s) => circle.know.includes(s.key)) ?? tails[0] ?? tw.sectors[0];
  const sec = tw.sectors.find((s) => s.key === k) ?? def;
  const items = useMemo(() => (sec ? applyCircle(sectorCandidates(tw, rows, sec.key), circle, false).items : []), [tw, rows, sec?.key]);
  if (!sec) return <p class="ds-line">沒有類股資料</p>;
  const eff = sectorEff(sec);
  const by = (s: WindState | null) => items.filter((c) => c.wind.styleState === s);
  const groups: Group[] = [
    { key: 'tail', title: '風格順風', note: eff === 'tail' ? '兩邊都順風，先問是不是同一陣風' : WIND_USE.tail, items: by('tail') },
    { key: 'neutral', title: '風格中性', note: '風格沒有加分', items: by('neutral') },
    { key: 'head', title: '風格逆風', note: WIND_USE.head, items: by('head') },
    { key: 'none', title: '風格不突出', note: '不是風格 ETF 的成分，特徵也不突出', items: by(null) },
  ];
  const mark = circleOf(circle, sec.key);
  return (
    <Section title="從類股找" testid="pick-sector"
      info={<>
        <p>風在吹的類股，公司數字好的機率比較高，研究時間比較不會白花（方法來源：第 3 則）；它不保證挑中的那一家會漲。清單＝同一個官方產業的公司（含上櫃），依市值排列。</p>
        <p>每一檔再看它的主要風格是什麼狀態，分堆。類股順風、風格卻逆風的公司，類股的風可能幫不到它：這個類股裡被獎勵的可能是另一種特徵。</p>
        <p>右邊的數字是這一檔近 12 個月的報酬。點一列可以加入優勢池。清單依規則產生，不是推薦。</p>
      </>}>
      <List chev tags>
        <Row label={sec.key} sub={sec.led ? '權值股帶動・換一個類股' : '換一個類股'} onClick={() => setOpen(true)} tag={<WindTag state={eff} />} testid="pick-sector-pick" />
      </List>
      <Sheet open={open} onClose={() => setOpen(false)} title="選一個類股" detent="full">
        <div data-testid="pick-sector-sheet">
          {WIND_ORDER.map((st) => (piles[st].length ? (
            <div key={st} class="wind-pile">
              <p class="wind-pile-h ui-foot"><strong>{WIND_TEXT[st]} {piles[st].length}</strong></p>
              <List>
                {piles[st].map((s) => {
                  const m = circleOf(circle, s.key);
                  return (
                    <Row key={s.key} label={s.key} sub={[s.led ? '權值股帶動' : null, m === 'know' ? '優勢領域' : m === 'skip' ? '不碰' : null].filter(Boolean).join('・') || undefined} noChev strong={s.key === sec.key}
                      value={<Signed v={s.r['12'] === null ? null : s.r['12'] * 100} digits={1} unit="%" />}
                      onClick={() => { onK(s.key); setOpen(false); }} testid={`pick-sector-${s.key}`} />
                  );
                })}
              </List>
            </div>
          ) : null))}
        </div>
      </Sheet>
      <Conclusion testid="pick-concl">{items.length} 檔・{groups[0].items.length} 檔的風格也順風</Conclusion>
      <p class="ds-line">類股指數近 12 個月 {sec.r['12'] === null ? '無資料' : `${sec.r['12'] >= 0 ? '+' : '−'}${fmtNum(Math.abs(sec.r['12'] * 100), 1)}%`}{sec.top ? `・最大權值股 ${sec.top.name} 占 ${fmtNum(sec.top.w, 0)}%` : ''}。右邊是各檔近 12 個月的報酬。{mark === 'skip' ? '你把這個類股列在不碰。' : ''}</p>
      <Groups groups={groups} context={`${sec.key}類股`} empty="這個類股目前沒有清單"
        render={(c, onOpen) => (
          <CandRow key={c.code} c={c} nameOf={nameOf} circle={{ know: [], skip: [] }} onOpen={onOpen} sub={<>{styleText(c)}{sameMark(c)}</>} value={r12(c.r12)} />
        )} />
    </Section>
  );
}

// ---------------------------------------------------------------- 從自選

type WatchLike = { code: string; group: string; groups?: string[] };

function FromList({ tw, rows, nameOf, circle, watch, prefs, group, onGroup }: {
  tw: Tailwind; rows: ReturnType<typeof tagRows>; nameOf: (c: string) => string; circle: Circle;
  watch: WatchLike[] | null; prefs: Parameters<typeof effectiveGroups>[1] | null; group: string | null; onGroup: (v: string | null) => void;
}) {
  const groupsAll = watch ? effectiveGroups(watch, prefs) : [];
  const g = group && groupsAll.includes(group) ? group : null;
  const codes = [...new Set((watch ?? []).filter((w) => !g || inGroup(w, g)).map((w) => w.code))];
  const items = useMemo(() => listCandidates(tw, rows, codes), [tw, rows, codes.join()]);
  const missing = codes.length - items.length;
  const tone = (c: Candidate) => c.wind.cell?.tone;
  const tailOne = (c: Candidate) => tone(c) === 'ok' && (c.wind.styleState === 'tail' || c.wind.sectorState === 'tail');
  const groups: Group[] = [
    { key: 'both', title: '兩邊都順風', note: '優先，先問是不是同一陣風', items: items.filter((c) => tone(c) === 'prior') },
    { key: 'one', title: '一邊順風', note: '另一邊沒有加分', items: items.filter(tailOne) },
    { key: 'neutral', title: '沒有順風', note: '目前沒有加分', items: items.filter((c) => tone(c) === 'ok' && !tailOne(c)) },
    { key: 'head', title: '有逆風', note: WIND_USE.head, items: items.filter((c) => tone(c) === 'mixed' || tone(c) === 'against') },
    { key: 'none', title: '沒有狀態', note: '風格不突出，也沒有類股指數', items: items.filter((c) => !c.wind.cell) },
  ];
  if (watch && !watch.length) {
    return (
      <Section title="從自選找" testid="pick-list">
        <Conclusion>還沒有自選</Conclusion>
        <List chev><Row label="把想研究的公司加進自選" subWide sub="這裡會替每一檔標上風格與類股的狀態" href="#/mine" /></List>
      </Section>
    );
  }
  return (
    <Section title="從自選找" testid="pick-list"
      info={<>
        <p>本來就想研究的公司，查它屬於哪一類：看它是不是各風格 ETF 的成分，或直接看它的特徵（方法來源：第 2 則）。這裡替自選的每一檔標上風格與類股的狀態。</p>
        <p>兩邊都順風的排最前面；有逆風的不是禁區，只是加進優勢池時要多寫一句逆著風放進來的理由。點一列可以加入優勢池。</p>
      </>}>
      {groupsAll.length > 1 ? (
        <div class="chips wrap" role="group" aria-label="群組" data-testid="pick-list-groups">
          <button type="button" class="chip" aria-pressed={!g} onClick={() => onGroup(null)} data-testid={`pick-group-chip-${ALL}`}>全部自選</button>
          {groupsAll.map((x) => <button key={x} type="button" class="chip" aria-pressed={g === x} onClick={() => onGroup(x)}>{x}</button>)}
        </div>
      ) : null}
      <Conclusion testid="pick-concl">{items.length} 檔・兩邊都順風 {groups[0].items.length} 檔</Conclusion>
      {missing ? <p class="ds-line">{missing} 檔沒有資料（ETF、上市未滿 24 個月）。右邊是各檔近 12 個月的報酬。</p> : <p class="ds-line">右邊是各檔近 12 個月的報酬。</p>}
      <Groups groups={groups} context={g ?? '自選'} empty="自選裡沒有可以標狀態的股票"
        render={(c, onOpen) => (
          <CandRow key={c.code} c={c} nameOf={nameOf} circle={circle} onOpen={onOpen} sub={<>{styleText(c)} × {sectorText(c)}{sameMark(c)}</>} value={r12(c.r12)} />
        )} />
    </Section>
  );
}
