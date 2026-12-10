/**
 * 個股頁 › 總覽 › 四環分數下方的一列（2026-12）：這檔若在優勢池內，顯示「優勢池第 N 名・Q x.x／M x.x／V x.x」，點進去到研究流程 › ③ 排名。
 * QMV 是自己名單內的 0–10 排名分數（沒有籌碼這一項），跟上面的四環（全市場口徑的絕對分數）是兩回事。不在優勢池就不顯示。
 */
import { loadAttrTags, loadAttrTailwind, loadResearchMetrics } from '../../data/api';
import { useResearch } from '../../db/research';
import { useAsync } from '../../hooks';
import { fmtNum } from '../../lib/format';
import { metricRows, poolViews, rawOf } from '../../lib/research/pool';
import { qmvTable } from '../../lib/research/score';
import { tagRows } from '../../lib/tailwind';

const sc = (v: number | null) => (v === null ? '—' : fmtNum(v, 1));

export function PoolRow({ code }: { code: string }) {
  const research = useResearch();
  const inPool = !!research?.pool.some((p) => p.code === code);
  const data = useAsync(() => (inPool ? Promise.all([loadAttrTailwind(), loadAttrTags(), loadResearchMetrics()]) : Promise.resolve(null)), [inPool]);
  if (!inPool || !research) return null;
  const d = data.data;
  let text = '優勢池內';
  if (d && d[0]) {
    const metrics = metricRows(d[2]);
    const views = poolViews(research, d[0], tagRows(d[1]), metrics);
    const me = views.find((v) => v.entry.code === code);
    if (me?.fin) text = '優勢池內・金融保險另外比，不進 QMV 排名';
    else {
      const table = qmvTable(views.filter((v) => !v.fin).map((v) => ({ code: v.entry.code, sector: v.sector, raw: rawOf(metrics.get(v.entry.code)) })), research.weights);
      const row = table.rows.find((r) => r.code === code);
      text = row && row.rank !== null ? `優勢池第 ${row.rank} 名・Q ${sc(row.q)}／M ${sc(row.m)}／V ${sc(row.v)}` : '優勢池內・QMV 資料不足';
    }
  }
  return <a class="score-link ui-foot" href="#/explore/attribution?seg=rank" data-testid="pool-row">{text}・名單內的排名，依規則產生</a>;
}
