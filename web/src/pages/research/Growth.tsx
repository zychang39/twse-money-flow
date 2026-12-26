/**
 * Freddy 選股 › ⑥ 成長（第 6 則；2026-12-27，M1）：成長對不對得起價格。打開就算好，不用先填。
 * 一家公司的內容在 components/research/GarpCard（公司研究 › 價格 共用）；這裡多了挑公司與名單並排。計算在 lib/research/garp。
 */
import { gvTag } from '../../components/research/Garp';
import { GarpCard } from '../../components/research/GarpCard';
import { Picks } from '../../components/research/Picks';
import { List, Row, Section } from '../../components/ui';
import { loadGarp, loadResearchStock, loadSummary } from '../../data/api';
import { useAsync } from '../../hooks';
import { diagModel } from '../../lib/research/diag';
import { type GV, GV_TEXT, garpRows, rowPaid } from '../../lib/research/garp';
import { ok } from '../../lib/research/score';
import { DEFAULT_RULES, type ResearchState } from '../../lib/research/state';
import { p1 } from '../../lib/research/text';
import { navigate, useRoute } from '../../router';
import type { PoolData } from './Pool';

export function GrowthPane({ d, code }: { d: PoolData; code: string | null }) {
  const route = useRoute();
  const summary = useAsync(loadSummary, []);
  const file = useAsync(loadGarp, []);
  const rows = garpRows(file.data);
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const picks = d.research.picks.codes;
  const cur = code ?? picks[0] ?? null;
  const go = (c: string) => {
    const qs = new URLSearchParams(route.query);
    qs.set('seg', 'growth'); qs.set('code', c);
    navigate(`${route.path}?${qs.toString()}`, true, 'none');
  };
  const list = d.research.pool.map((p) => p.code);
  return (
    <div class="seg-pane" data-testid="growth-pane">
      <Picks id="growth" codes={picks} cur={cur} nameOf={nameOf} rows={summary.data?.rows ?? []} onPick={go} emptySub="到 ③ 排名圈 2–3 家；也可以直接開任何一檔"
        status={(c) => { const r = rows.get(c); return r && r.v1 ? `價格 ${GV_TEXT[r.v1]}` : '資料不足'; }} />
      {cur ? <GrowthCompany key={cur} code={cur} name={nameOf(cur)} research={d.research} /> : null}
      {list.length ? (
        <Section title="名單並排" testid="growth-list"
          info={<p>優勢池每一家的三個成長率與第一項判定，照價格要求對做到的成長排。只用來決定先研究誰，不是策略訊號。</p>}>
          <List tags chev testid="growth-list-rows">
            {[...list].sort((a, b) => order(rows.get(a)?.v1) - order(rows.get(b)?.v1)).map((c) => {
              const r = rows.get(c);
              const actual = r ? r.organic ?? r.total : null;
              return (
                <Row key={c} label={<>{nameOf(c)}<span class="ui-muted"> {c}</span></>} subWide onClick={() => go(c)} testid={`growth-row-${c}`}
                  sub={!r || r.fin ? (r?.fin ? '金融保險業不適用' : '還沒有這家公司的數字') : `付 ${rowPaid(r) ?? '算不出來'}・做到 ${ok(actual) ? p1(actual) : '資料不足'}・養得起 ${r.noCapital ? '不需外部資金' : ok(r.sustain) ? p1(r.sustain) : '資料不足'}`}
                  tag={gvTag(r?.v1 ?? 'na')} />
              );
            })}
          </List>
        </Section>
      ) : null}
    </div>
  );
}
const order = (v: GV | null | undefined): number => ({ yes: 0, near: 1, no: 2, na: 3 })[v ?? 'na'];

function GrowthCompany({ code, name, research }: { code: string; name: string; research: ResearchState }) {
  const stock = useAsync(() => loadResearchStock(code), [code]);
  if (stock.loading) return null;
  const s = stock.data;
  if (!s || s.status === 'none') return <p class="ds-line" data-testid="growth-none">{name} 資料不足：還沒有完整的年度財報科目，這一步算不出來。財報補抓完成後會自動出現。</p>;
  if (s.status === 'fin') return <p class="ds-line" data-testid="growth-fin">{name} 屬於金融保險：報表沒有可以對應的營業利益與投入資本，這一步不適用，改看股價淨值比配 ROE。</p>;
  return (
    <div data-testid="growth-company">
      <p class="ds-line">{name} {code}・{s.source.period ?? '—'}・依規則產生，只排研究順序。</p>
      <GarpCard stock={s} m={diagModel(s, research.cards[code], research.rules ?? DEFAULT_RULES)} research={research} />
    </div>
  );
}
