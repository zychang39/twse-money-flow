/**
 * 生意體質（2026-11；2026-12 改成標準化口徑，DECISIONS #476）：個股頁的三個入口。
 * - QualitySection：基本面分段最上面。標題是事實句「標準化 ROIC x%（區間 a%–b%）・同業 N 家中第 k」，下面是同業籃子的點狀分布
 *   （標出中位數）與三列（賺不賺錢／能賺多久／賺的錢去哪）；前兩列連到 ROIC 診斷卡（#/stock/{code}/roic）。
 * - BizVsMarket：總覽分段。市場熱度（動能、籌碼分）與同業籃子裡的位置；全市場百分位降為次要資訊並加註。
 * - QualityDetail：詳情頁 #/stock/{code}/q，只留「賺的錢去哪」（現金轉換、盈餘配發、董監設質）。
 * 沒有 8% 這類固定門檻，也沒有「報酬高且穩」這類類型標籤：不給總評，只跟同業籃子比。金融保險不適用。
 * 顏色：白與灰（紅綠只代表漲跌），琥珀只留給風險旗標。
 */
import type { StockHistory, StockRow } from '../../data/types';
import { loadResearchStock } from '../../data/api';
import { useResearch } from '../../db/research';
import { useAsync } from '../../hooks';
import { fmtNum, glueNumbers } from '../../lib/format';
import { cashSentence, marketHeat, payoutText, pendingText, qualityOf } from '../../lib/quality';
import { ok } from '../../lib/research/score';
import { diagSummary } from '../../pages/research/Diag';
import { PeerDots } from '../research/Roic';
import { Conclusion, Interp, ProgressBar, Term } from '../kit';
import { EmptyRow, List, Num, Row, Section, Table } from '../ui';
import type { StockSeg } from './Overview';
import '../../styles/quality.css';
import '../../styles/research.css';

type N = number | null | undefined;
const pct = (v: N, d = 1) => <Num v={ok(v) ? v : null} digits={d} unit="%" />;
const p1 = (v: N) => (ok(v) ? `${fmtNum(v * 100, 1)}%` : '資料不足');

/** ⓘ：計算方式（公式、限制都放這裡，畫面上只留事實） */
function QualityInfo() {
  return (
    <>
      <p>標準化 ROIC＝稅後營業利益 ÷ 年初與年底投入資本的平均。稅後營業利益＝營業利益 ×（1 − 有效稅率）；投入資本＝股東權益（含非控制權益）＋有息負債 − 超額現金（現金及約當現金與流動金融資產超過營收 2% 的部分）。全站只用這一種算法。</p>
      <p>同一家公司換口徑可以差一倍，所以標題把幾個同樣合理的調整（不扣超額現金、不含商譽、加回租賃、研發資本化…）各算一次，寫成區間。</p>
      <p>沒有固定的及格線：高低只跟同業籃子比（同一個細族群、至少 5 家、同一口徑）。圓點是同業各家最新年度的 ROIC，實心是這一家，虛線是中位數。跨產業直接比 ROIC 是誤用，全市場的百分位只供參考。</p>
      <p>金融保險的報表沒有對應的營業利益與投入資本，不適用。資料來源：公開資訊觀測站個別公司的合併財務報表；缺科目的公司顯示「資料不足」，不拿別的算法頂替。依規則產生，只排研究順序。</p>
    </>
  );
}

/** 基本面分段最上面的區塊 */
export function QualitySection({ h }: { h: StockHistory }) {
  const q = qualityOf(h);
  const rs = useAsync(() => loadResearchStock(h.code), [h.code]);
  const research = useResearch();
  const s = rs.data ?? null;
  const sum = diagSummary(s, research);
  const roic = `#/stock/${h.code}/roic`;
  const pay = payoutText(q);
  if (s?.status === 'fin' || q.status === 'fin') {
    return (
      <Section title="生意體質" aside={q.period} testid="sec-quality" info={<QualityInfo />}>
        <Conclusion testid="quality-concl">金融保險：標準化 ROIC 不適用</Conclusion>
        <Interp>銀行、保險、證券的報表沒有對應的營業利益與投入資本，另外比{ok(q.roe) ? `；ROE ${fmtNum(q.roe, 1)}%` : ''}。</Interp>
      </Section>
    );
  }
  if (!sum || !s) {
    return (
      <Section title="生意體質" testid="sec-quality" info={<QualityInfo />}>
        <List><EmptyRow testid="quality-empty">{rs.loading ? '讀取中' : `資料不足：還沒有這一檔完整的年度財報科目${s?.missing.length ? `（缺 ${s.missing.join('、')}）` : ''}，算不出標準化 ROIC；不拿別的算法頂替`}</EmptyRow></List>
      </Section>
    );
  }
  const m = sum.m;
  const lp = m.latest!;
  return (
    <Section title="生意體質" aside={`${lp.y} 年度`} testid="sec-quality" info={<QualityInfo />}>
      <Conclusion testid="quality-concl">{sum.title}</Conclusion>
      <PeerDots own={lp.roic} s={s} year={lp.y} median={m.pos.median} />
      <List chev testid="quality-rows">
        <Row label="賺不賺錢" sub={<>稅後營業利益率 {p1(lp.margin)} × 資本週轉 {ok(lp.turnover) ? `${fmtNum(lp.turnover, 2)} 次` : '資料不足'}</>} subWide href={`${roic}?dv=num`} testid="quality-earn" />
        <Row label="能賺多久" sub={!m.bad.min ? '年度資料不足' : m.bad.n < m.span ? `資料不足：觀察期 ${m.span} 年，只有 ${m.bad.n} 個年度有數字（最低 ${m.bad.min.y} 年 ${p1(m.bad.min.roic)}）` : `近 ${m.bad.n} 年平均 ${p1(m.bad.mean)}・最低 ${m.bad.min.y} 年 ${p1(m.bad.min.roic)}`} subWide href={`${roic}?dv=bad`} testid="quality-last" />
        <Row label="賺的錢去哪" sub={glueNumbers(pay ?? '配息資料累積中')} subWide href={pay ? `#/stock/${h.code}/q` : undefined} testid="quality-pay" />
        <Row label="ROIC 診斷卡" sub="四個問題、三項規則判定與推翻條件" href={roic} testid="quality-card" />
        <Row label="公司研究" sub="一頁看結論、價格、警訊與自己的假設" href={`#/company/${h.code}`} testid="quality-company" />
      </List>
      <p class="ds-line" data-testid="quality-note">依規則產生，只排研究順序。{ok(q.pct) ? `全市場第 ${fmtNum(q.pct, 0)} 百分位（跨產業，只供參考）。` : ''}</p>
    </Section>
  );
}

/** 一條 0–100 的橫條，在 34 與 67 畫細刻線 */
function TierBar({ value, label }: { value: number | null; label: string }) {
  return (
    <span class="qv-tier">
      <ProgressBar value={value} label={label} />
      <i class="qv-cut" style={{ left: '34%' }} aria-hidden="true" />
      <i class="qv-cut" style={{ left: '67%' }} aria-hidden="true" />
    </span>
  );
}

/** 總覽分段：市場熱度 vs 同業籃子裡的位置（有標準化 ROIC 的公司才出現） */
export function BizVsMarket({ h, row, onSeg }: { h: StockHistory; row?: StockRow; onSeg: (s: StockSeg) => void }) {
  const q = qualityOf(h);
  const rs = useAsync(() => loadResearchStock(h.code), [h.code]);
  const research = useResearch();
  const sum = diagSummary(rs.data ?? null, research);
  const score = (id: 'momentum' | 'chip'): N => (row?.[id] as N) ?? h.scores?.categories[id]?.score ?? null;
  const market = marketHeat(score('momentum'), score('chip'));
  if (!sum) return null;
  const pos = sum.m.pos;
  const peer = pos.rank !== null && pos.n >= 5 ? `同業 ${pos.n} 家中第 ${fmtNum(pos.rank, 0)}` : '同業不足 5 家';
  return (
    <Section title="生意與市場" testid="biz-market" info={
      <>
        <p>市場熱度＝動能分與籌碼分的平均（0–100 分）；橫條上的兩條細線是 34 與 67。它只描述目前的位置，不代表之後的走向。</p>
        <p>生意那一邊看標準化 ROIC 在同業籃子（同一個細族群、至少 5 家）裡排第幾。跨產業直接比 ROIC 是誤用，所以全市場的百分位只列在下面當參考。</p>
      </>
    }>
      <Conclusion testid="biz-market-concl">市場熱度 {market ?? '—'} 分・{peer}</Conclusion>
      <div class="qv-meters">
        <span class="ui-foot ui-muted">市場熱度</span>
        <TierBar value={market} label={`市場熱度 ${market ?? '無資料'} 分（0–100；34 與 67 是分界）`} />
        <span class="qv-num">{market ?? '—'}<span class="ui-unit">分</span></span>
      </div>
      <List>
        <Row label={<Term id="peer_basket">同業位置</Term>} sub={`標準化 ROIC ${p1(sum.m.latest?.roic)}・${pos.n >= 5 ? `同業中位數 ${p1(pos.median)}` : `同業籃子有數字的只有 ${pos.n} 家`}`} value={pos.rank !== null && pos.n >= 5 ? `${pos.n} 家中第 ${fmtNum(pos.rank, 0)}` : '資料不足'} testid="biz-peer" />
      </List>
      {ok(q.pct) ? <p class="ds-line" data-testid="biz-pct">全市場第 {fmtNum(q.pct, 0)} 百分位：跨產業的比較，只供參考。</p> : null}
      <button type="button" class="score-link ui-foot qv-link" onClick={() => onSeg('f')} data-testid="to-quality">查看生意體質</button>
    </Section>
  );
}

/** 詳情頁內容：賺的錢去哪（賺不賺錢、能賺多久在 ROIC 診斷卡） */
export function QualityDetail({ h }: { h: StockHistory }) {
  const q = qualityOf(h);
  const pay = payoutText(q);
  const cash = cashSentence(q);
  const ins = q.insiders ?? null;
  return (
    <>
      <List chev>
        <Row label="賺不賺錢、能賺多久" sub="標準化 ROIC、壞年份、方向與同業位置在 ROIC 診斷卡" href={`#/stock/${h.code}/roic`} testid="q-to-roic" />
      </List>
      <Section title="賺的錢去哪" id="q-pay" testid="q-pay" info={
        <>
          <p>營業現金流 ÷ 淨利＝近四季營業活動的淨現金流 ÷ 歸屬母公司淨利：長期明顯低於 100%，代表帳上的獲利還沒有收到現金。</p>
          <p>盈餘配發率＝當年除息的每股現金股利合計 ÷ 前一年度每股盈餘；今年還沒過完，不列。前一年度虧損時不計算。</p>
          <p>董監持股設質＝董事與監察人設質的股數 ÷ 他們的持股合計（每月公布；經理人與大股東不計）。設質比例高，代表大股東把持股拿去借錢，股價下跌時可能被迫處分。</p>
          <p>買回庫藏股還沒有接入，如實標示「資料源待處理」。</p>
        </>
      }>
        {pay ? <Conclusion testid="q-pay-concl">{glueNumbers(pay)}</Conclusion> : <List><EmptyRow testid="q-pay-empty">配息資料累積中：還沒有完整年度的配息與財報</EmptyRow></List>}
        {cash ? (
          <List>
            <Row label={<Term id="cash_conversion">營業現金流 ÷ 淨利</Term>} sub={cash} subWide value={pct(q.cash_conv, 0)} testid="q-cash" />
          </List>
        ) : null}
        {(q.payout ?? []).length ? (
          <div class="ui-card">
            <Table caption="現金股利與盈餘配發率" testid="q-payout" rowKey={(r) => String(r[0])} rows={(q.payout ?? []).slice().reverse()} cols={[
              { key: 'y', label: '發放年度', render: (r) => String(r[0]) },
              { key: 'd', label: '每股現金股利', align: 'r', render: (r) => <Num v={r[1]} digits={2} unit="元" /> },
              { key: 'p', label: '配發率', align: 'r', width: '5rem', render: (r) => pct(r[2], 0) },
            ]} />
          </div>
        ) : null}
        {ins ? (
          <List>
            <Row label={<Term id="pledge">董監持股設質</Term>} testid="q-pledge" value={pct(ins.pledge_pct)}
              sub={`董事與監察人合計持股 ${ok(ins.hold_pct) ? `${fmtNum(ins.hold_pct, 1)}%` : '未公布'}${ins.ym ? `・${ins.ym.replace('-', '/')}` : ''}`} subWide />
          </List>
        ) : null}
        <p class="ui-foot ui-muted qv-pending" data-testid="q-pending">{pendingText(q)}</p>
      </Section>
    </>
  );
}
