/** 公司研究 › 名單：每月依規則挑出的 10 家；熟悉／不碰的類股；下個月的建議按一下才生效；先放一邊的寫原因。 */
import { useEffect, useState } from 'preact/hooks';
import { Conclusion } from '../../components/kit';
import { Sheet } from '../../components/Sheet';
import { StockSearch } from '../../components/StockSearch';
import { Button, List, Row, Section, Tag } from '../../components/ui';
import { loadCompanyFlags, loadSummary } from '../../data/api';
import type { Tailwind } from '../../data/types';
import { updateDesk, useDesk } from '../../db/desk';
import { useAsync } from '../../hooks';
import { type CompanyFlags, decodeFlags } from '../../lib/company/flags';
import { whyListed } from '../../lib/desk/draft';
import { type Cand, type ShortFile, type Tier, acceptProposal, addToList, freezeList, listCodes, propose, removeFromList, repick } from '../../lib/desk/list';
import { type DeskState, STATUS_TEXT, cycleSector, itemOf } from '../../lib/desk/state';
import { p1 } from '../../lib/research/text';
import { navigate } from '../../router';

const GATE_TEXT: Record<string, string> = { roic: '近 3 年 ROIC 沒有高於資金成本', cash: '近 5 年現金沒有跟上獲利' };
const now = () => new Date().toISOString();

/** 警訊的標籤：亮了幾個；沒亮但有幾種看不出來也要寫，不當成沒事 */
function warnTag(f: CompanyFlags | undefined) {
  const on = f?.warn.filter((x) => x.on).length ?? 0; const na = f?.warn.filter((x) => x.on === null).length ?? 0;
  return on ? <Tag tone="risk">警訊 {on}</Tag> : !f ? <Tag>無資料</Tag> : <Tag>{na ? `缺 ${na} 種` : '沒亮'}</Tag>;
}

export function ListPane({ file, loading, tw }: { file: ShortFile | null; loading: boolean; tw: Tailwind | null }) {
  const desk = useDesk();
  const summary = useAsync(loadSummary, []);
  const flags = useAsync(loadCompanyFlags, []);
  const [sheet, setSheet] = useState<'sector' | 'add' | 'edit' | null>(null);
  // 第一次看到就存下這一份：下個月只提建議，按一下才換
  const fresh = !!desk && !loading && !!file && !desk.list.length && desk.month === null;
  useEffect(() => { if (fresh) void updateDesk((d) => freezeList(file, d, now())); }, [fresh]);
  if (!desk || loading) return null;
  const nameOf = (c: string) => (summary.data?.byCode.get(c)?.name as string | undefined) ?? c;
  const by = new Map<string, { c: Cand; tier: Tier }>((['tail', 'neutral'] as Tier[]).flatMap((tier) => (file?.[tier] ?? []).map((c) => [c.code, { c, tier }] as const)));
  const asideBy = new Map((file?.aside ?? []).map((c) => [c.code, c] as const));
  const fl = decodeFlags(flags.data);
  const codes = listCodes(file, desk);
  // 整份都是這個月依規則挑的 → 「12 月的名單」；加過、移過或留著之前月份的 → 「我的名單」
  const auto = !!file && desk.picked === file.month && !desk.gone?.length && desk.list.every((x) => x.from === 'month');
  const inFile = codes.flatMap((c) => by.get(c) ?? []);
  const thin = inFile.length > 1 && inFile.every((x) => x.c.vLegs < 2);
  const nTail = inFile.filter((x) => x.tier === 'tail').length;
  const p = file ? propose(file, desk) : null;
  const month = file ? `${Number(file.month.slice(5))} 月` : '';
  const change = (fn: (d: DeskState) => DeskState) => { void updateDesk((d) => fn(freezeList(file, d, now()))); };
  const reason = (code: string) => {
    const hit = by.get(code);
    if (hit) {
      const miss = [hit.c.roic3 === null ? 'ROIC' : '', hit.c.cash === null ? '現金' : ''].filter(Boolean);
      return `${whyListed(hit.c, hit.tier, !thin)}${miss.length ? `；${miss.join('、')} 資料不足，底線未檢查` : ''}`;
    }
    const a = asideBy.get(code);
    if (a) return `先放一邊：${(a.fails ?? []).map((k) => GATE_TEXT[k] ?? k).join('、')}`;
    return desk.list.find((x) => x.code === code)?.from === 'mine' ? '你自己加的；不在這個月的候選裡' : '這個月的候選已經沒有它';
  };
  const row = (code: string, i: number) => {
    const it = itemOf(desk, code); 
    return (
      <Row key={code} label={<><span class="ui-muted co-rank">{i + 1}</span>{nameOf(code)}<span class="ui-muted"> {code}</span></>} subWide sub={<>{reason(code)}{it ? <span class="co-mark">{STATUS_TEXT[it.status]}</span> : null}</>}
        tag={warnTag(fl.get(code))} href={`#/company/${code}?from=list`} testid={`short-${code}`} />
    );
  };
  return (
    <div class="seg-pane" data-testid="list-pane">
      <List chev>
        <Row label="熟悉與不碰的類股" sub="熟悉的先看，不碰的不列" value={desk.know.length || desk.skip.length ? [desk.know.length ? `熟悉 ${desk.know.length}` : '', desk.skip.length ? `不碰 ${desk.skip.length}` : ''].filter(Boolean).join('・') : '點選'} onClick={() => setSheet('sector')} testid="list-sectors" />
      </List>
      {p ? (
        <Section title={`${month}的建議`} testid="list-proposal">
          <Conclusion>{[p.add.length ? `加入 ${p.add.length} 家` : '', p.drop.length ? `移出 ${p.drop.length} 家` : ''].filter(Boolean).join('、')}</Conclusion>
          <List>
            {p.add.map((c) => <Row key={c.code} label={<>加入 {nameOf(c.code)}<span class="ui-muted"> {c.code}</span></>} subWide sub={whyListed(c, c.tier)} />)}
            {p.drop.map((c) => <Row key={c.code} label={<>移出 {nameOf(c.code)}<span class="ui-muted"> {c.code}</span></>} subWide sub="這個月排不進候選；研究桌的內容不受影響" />)}
          </List>
          <div class="co-actions">
            <Button variant="fill" onClick={() => { void updateDesk((d) => acceptProposal(file!, d, now())); }} testid="list-accept">照建議更新</Button>
            <Button onClick={() => { void updateDesk((d) => ({ ...d, month: file!.month, gone: [] })); }} testid="list-skip">這個月不動</Button>
          </div>
        </Section>
      ) : null}
      <Section title={auto ? `${month}的名單` : '我的名單'} testid="list-main" aside={file ? `${file.eligible} 家裡挑出` : undefined}
        info={<>
          <p>每月第一個交易日的風向快照之後產生一次，整個月不變。先取風格或類股順風的公司，照 QMV（品質、動能、估值）排序；不夠 10 家用風向中性的補。同一類股最多 3 家、近 60 日平均成交值 3,000 萬以上。</p>
          <p>近 3 年 ROIC 沒有高於資金成本、或近 5 年現金沒有跟上獲利的，放在「先放一邊」並寫原因。金融保險的報表不同，另外列。</p>
          <p>右邊的標籤是六種警訊：亮了幾個；「缺 3 種」是沒有亮，但有 3 種資料不足、還看不出來。</p>
          <p>分數是在符合資格的公司裡的相對排名，只決定先研究誰，不是策略訊號。</p>
        </>}>
        {inFile.length ? <Conclusion testid="list-concl">{nTail ? `${nTail} 家順風${inFile.length > nTail ? `，${inFile.length - nTail} 家中性補足` : ''}` : '沒有順風又過底線的公司，先列中性的'}</Conclusion> : null}
        {thin ? <p class="ds-line" data-testid="list-thin">估值先只用現金流殖利率：近 5 年本益比還在補抓，補齊後自動換成兩項。</p> : null}
        {codes.length ? <List tags chev testid="list-rows">{codes.map(row)}</List> : <p class="ds-line">{file ? '不碰的類股太多，挑不出公司。' : '這個月的名單還沒產生（下一次資料更新後出現）。可以先自己加。'}</p>}
        <div class="co-actions">
          <Button onClick={() => setSheet('add')} testid="list-add">加一家</Button>
          <Button onClick={() => setSheet('edit')} testid="list-edit" disabled={!codes.length}>移除</Button>
        </div>
      </Section>
      {file?.aside.length ? (
        <details class="tech" data-testid="list-aside">
          <summary>先放一邊的 {file.aside.length} 家（順風，但底線沒過）</summary>
          <List chev>{file.aside.map((c: Cand) => <Row key={c.code} label={<>{nameOf(c.code)}<span class="ui-muted"> {c.code}</span></>} subWide sub={(c.fails ?? []).map((k) => GATE_TEXT[k] ?? k).join('、')} href={`#/company/${c.code}`} />)}</List>
        </details>
      ) : null}
      {file?.fin.length ? (
        <details class="tech" data-testid="list-fin">
          <summary>金融保險另外看：{file.fin.length} 家</summary>
          <List chev>{file.fin.map((c) => <Row key={c.code} label={<>{nameOf(c.code)}<span class="ui-muted"> {c.code}</span></>} sub={c.roe3 === null ? 'ROE 資料補抓中' : `近 3 年 ROE ${p1(c.roe3)}`} value={c.pb === null ? '—' : `淨值比 ${c.pb.toFixed(2)}`} href={`#/company/${c.code}`} />)}</List>
        </details>
      ) : null}
      <Sheet open={sheet === 'sector'} onClose={() => setSheet(null)} title="熟悉與不碰的類股">
        <p class="ds-line">點一下＝熟悉（先看），再點一下＝不碰（不列），再點一下取消。名單會跟著變。</p>
        <div class="chips wrap co-sectors" data-testid="sector-grid">
          {(tw?.sectors ?? []).filter((s) => s.key !== '金融保險').map((s) => {
            const side = desk.know.includes(s.key) ? 'know' : desk.skip.includes(s.key) ? 'skip' : null;
            return (
              <button key={s.key} type="button" class={`chip co-sector ${side ?? ''}`} aria-pressed={!!side} aria-label={`${s.key}：${side === 'know' ? '熟悉' : side === 'skip' ? '不碰' : '沒選'}`}
                onClick={() => { void updateDesk((d) => repick(file, cycleSector(d, s.key), now())); }} data-testid={`sector-${s.key}`}>{s.key}{side ? <span class="chip-sub">{side === 'know' ? '熟悉' : '不碰'}</span> : null}</button>
            );
          })}
        </div>
        <Button variant="fill" block onClick={() => setSheet(null)} testid="sector-done">完成</Button>
      </Sheet>
      <Sheet open={sheet === 'add'} onClose={() => setSheet(null)} title="加一家到名單">
        <StockSearch rows={summary.data?.rows ?? []} onPick={(r) => { change((d) => addToList(d, r.code, now())); setSheet(null); navigate(`/company/${r.code}?from=list`); }} autoFocus />
      </Sheet>
      <Sheet open={sheet === 'edit'} onClose={() => setSheet(null)} title="從名單移除">
        <p class="ds-line">只從名單拿掉；研究桌裡的內容不受影響。</p>
        <List>{codes.map((c) => <Row key={c} label={<>{nameOf(c)}<span class="ui-muted"> {c}</span></>} value={<button type="button" class="text-btn" onClick={() => change((d) => removeFromList(d, c))} data-testid={`list-remove-${c}`}>移除</button>} />)}</List>
      </Sheet>
    </div>
  );
}
