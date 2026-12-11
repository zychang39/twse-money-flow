/**
 * 個股生意體質詳情頁（2026-11；2026-12 只留「賺的錢去哪」）：#/stock/{code}/q。賺不賺錢、能賺多久在 ROIC 診斷卡（#/stock/{code}/roic）。
 * 由基本面分段的「生意體質」三列推入；返回回到基本面分段。
 */
import { useEffect } from 'preact/hooks';
import { TopBar } from '../components/Chrome';
import { ErrorState, Loading } from '../components/DataStatus';
import { QualityDetail } from '../components/stock/Quality';
import { PageTitle } from '../components/ui';
import { useStockData } from '../hooks';
import { navigate } from '../router';
import '../styles/stock.css';

const AT = ['pay'];

export default function StockQuality({ code }: { code: string }) {
  const { data: h, error } = useStockData(code);
  const at = typeof location !== 'undefined' ? /[?&]at=([a-z]+)/.exec(location.hash)?.[1] : undefined;
  // 2026-12：賺不賺錢、能賺多久搬到 ROIC 診斷卡；舊連結 ?at=earn｜last 導過去
  useEffect(() => {
    if (at === 'earn' || at === 'last') navigate(`/stock/${code}/roic?dv=${at === 'earn' ? 'num' : 'bad'}`, true, 'none');
  }, [at, code]);
  useEffect(() => {
    if (!h || !at || !AT.includes(at)) return;
    document.getElementById(`q-${at}`)?.scrollIntoView({ block: 'start' });
  }, [h, at]);
  return (
    <div class="page">
      <TopBar back={`/stock/${code}?seg=f`} avatar={false} caption={h ? `${h.name} ${code}` : code} />
      <PageTitle title="生意體質" sub={h ? `${h.name}・${code}` : code} />
      {error ? <ErrorState error={error} title="這檔股票的資料暫時無法取得" /> : !h ? <Loading /> : <QualityDetail h={h} />}
    </div>
  );
}
