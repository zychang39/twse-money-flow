/** 公司研究 › 生意：ROIC 是不是真的、壞年份、同業位置、方向、現金與再投資、錢去哪了、股利。區塊跟診斷卡、Vincent 公司頁共用。 */
import { BadSection, ChecksSection, DirSection, FlagSection, PeersSection } from '../../components/research/Roic';
import { Conclusion } from '../../components/kit';
import { List, Row, Section } from '../../components/ui';
import type { CompanyModel } from '../../lib/company/model';
import { DEFAULT_RULES } from '../../lib/research/state';
import { checkById, countResults, countText, evalCheck } from '../../lib/vincent/screen';
import type { VStock } from '../../lib/vincent/types';
import { CheckRows } from '../vincent/shared';
import { CapitalSection, PayoutSection } from '../vincent/tabs';

const MONEY = ['cash', 'leverage', 'reinvest', 'incr', 'growth', 'gm', 'trough'];
const OWNER = ['div_fcf', 'dilution', 'payout_fit'];

function Checks({ c, ids, title, info, testid }: { c: CompanyModel; ids: string[]; title: string; info: string; testid: string }) {
  if (!c.v) return null;
  const results = ids.map(checkById).filter((x) => !!x).map((x) => evalCheck(x, c.v!));
  return (
    <Section title={title} testid={testid} info={<p>{info}</p>}>
      <Conclusion>{countText(countResults(results))}</Conclusion>
      <CheckRows results={results} />
    </Section>
  );
}

export function BizTab({ c, vs }: { c: CompanyModel; vs: VStock | null }) {
  const rules = c.research?.rules ?? DEFAULT_RULES;
  return (
    <div data-testid="company-biz">
      {c.m && c.stock ? (
        <>
          <ChecksSection m={c.m} compact />
          <BadSection m={c.m} rules={rules} />
          <PeersSection m={c.m} s={c.stock} rules={rules} compact />
          <DirSection m={c.m} compact />
          <FlagSection m={c.m} />
        </>
      ) : <p class="ds-line" data-testid="company-biz-none">{c.kind === 'fin' ? '金融保險業的報表沒有可以對應的營業利益與投入資本，不看 ROIC。下面看股利與盈餘。' : '還沒有完整的年度財報，算不出 ROIC。財報補抓完成後會自動出現。'}</p>}
      {c.kind === 'fin' ? null : <Checks c={c} ids={MONEY} title="現金、再投資與毛利率" testid="company-money" info="賺到的錢有沒有收回來、有沒有再投入、投入的錢賺多少，以及毛利率穩不穩。門檻跟 Vincent 選股同一份。" />}
      <CapitalSection research={c.stock} />
      {c.kind === 'fin' ? null : <Checks c={c} ids={OWNER} title="股東分得到嗎" testid="company-owner" info="股利是不是由自由現金流支應、股本有沒有膨脹、留下來的錢有沒有好的去處。" />}
      <PayoutSection stock={vs} />
      <List chev testid="company-biz-more">
        <Row label="完整的 ROIC 診斷卡" sub="分子分母、手動輸入附註、推翻條件" href={`#/stock/${c.code}/roic`} />
        <Row label="Vincent 公司頁" sub="四個面向的完整條件與自問清單" href={`#/explore/vincent/${c.code}`} />
      </List>
    </div>
  );
}
