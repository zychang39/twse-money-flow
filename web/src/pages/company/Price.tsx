/** 公司研究 › 價格：三層、三個成長率、判定與自己的假設（跟 ⑥ 成長同一份），加上本益比跟自己比、長期看的隱含成長。 */
import { GarpCard } from '../../components/research/GarpCard';
import { Conclusion } from '../../components/kit';
import { List, Row, Section } from '../../components/ui';
import type { CompanyModel } from '../../lib/company/model';
import type { ResearchState } from '../../lib/research/state';
import { NO_DATA, p1, x1 } from '../../lib/research/text';
import { peDiscount } from '../../lib/research/score';
import { fmtKind } from '../../lib/vincent/screen';
import { PbView } from '../vincent/Value';

export function PriceTab({ c, research }: { c: CompanyModel; research: ResearchState }) {
  const pe = c.metric?.pe ?? c.v?.pe ?? null; const med = c.metric?.peMed5 ?? null;
  const d = peDiscount(pe, med);
  return (
    <div data-testid="company-price">
      {c.m && c.stock ? <GarpCard stock={c.stock} m={c.m} research={research} />
        : c.kind === 'fin' ? <PbView pb={c.v?.pb ?? null} roe={c.v?.roe3 ?? null} roeWhy={c.v?.why.roe3} />
          : <p class="ds-line">還沒有完整的年度財報，算不出價格的三層與要求的成長。</p>}
      <Section title="跟自己的過去比" testid="company-pe"
        info={<p>本益比跟自己近 5 年每日本益比的中位數比，淨值比是目前的官方數字。只比自己，不跨產業比；低於中位數可能是便宜，也可能是獲利要變了。</p>}>
        <Conclusion testid="company-pe-concl">{d === null ? (pe === null ? '近四季虧損，沒有本益比' : `本益比 ${x1(pe)}`) : `本益比比自己的中位數${d >= 0 ? '高' : '低'} ${p1(Math.abs(d))}`}</Conclusion>
        <List>
          <Row label="本益比" sub={med === null ? `5 年中位數補抓中${c.metric?.peYears ? `（有 ${c.metric.peYears} 年）` : ''}` : `自身 5 年中位數 ${x1(med)}`} value={pe === null ? '虧損' : x1(pe)} />
          <Row label="股價淨值比" value={c.v?.pb == null ? NO_DATA : fmtKind(c.v.pb, 'x')} />
          {c.m ? <Row label="企業價值 ÷ 投入資本" value={x1(c.m.evIc)} /> : null}
          {c.m ? <Row label="企業價值 ÷ 稅後營業利益" value={x1(c.m.evNopat)} /> : null}
          {c.kind === 'ok' ? <Row label="長期看：價格要求的成長" subWide sub={c.v?.implied_g == null ? c.v?.why.implied_g ?? NO_DATA : `假設永遠維持這個成長（近 5 年中位利潤率）；近五年營收每年 ${p1(c.v?.rev_cagr5)}`} value={c.v?.implied_g == null ? '—' : p1(c.v.implied_g)} testid="company-implied-long" /> : null}
        </List>
      </Section>
    </div>
  );
}
