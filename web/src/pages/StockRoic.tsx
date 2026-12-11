/**
 * 個股的 ROIC 診斷卡（2026-12）：#/stock/{code}/roic（?dv=num｜bad｜dir｜price｜verdict）。
 * 由基本面分段的「生意體質」卡推入；跟探索 › 研究流程 › ④ 診斷是同一張卡（pages/research/Diag）。不在優勢池的股票也能開。
 */
import { TopBar } from '../components/Chrome';
import { PageTitle } from '../components/ui';
import { loadSummary } from '../data/api';
import { useAsync } from '../hooks';
import { StockDiag } from './research/Diag';
import '../styles/explore.css';
import '../styles/etf.css';
import '../styles/research.css';

export default function StockRoic({ code }: { code: string }) {
  const summary = useAsync(loadSummary, []);
  const name = (summary.data?.byCode.get(code)?.name as string | undefined) ?? code;
  return (
    <div class="page" data-testid="roic-page">
      <TopBar back={`/stock/${code}?seg=f`} avatar={false} caption={`${name} ${code}`} />
      <PageTitle title="ROIC 診斷卡" sub={`${name}・${code}・只呈現計算與證據`} />
      <StockDiag code={code} />
      <p class="ds-line">分數、狀態、判定都是依規則產生，只排研究順序；歷史數字不代表未來。</p>
    </div>
  );
}
