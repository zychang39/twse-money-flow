/** 從圈出的 2–3 家裡挑一家，也可以開其他股票（④ 診斷、⑥ 成長共用）。 */
import { useState } from 'preact/hooks';
import type { StockRow } from '../../data/types';
import { Sheet } from '../Sheet';
import { StockSearch } from '../StockSearch';
import { List, Row } from '../ui';

export function Picks({ id, codes, cur, nameOf, status, rows, onPick, emptySub }: {
  /** testid 的開頭（diag／growth） */
  id: string;
  codes: string[]; cur: string | null; nameOf: (c: string) => string; status: (c: string) => string; rows: StockRow[]; onPick: (c: string) => void; emptySub: string;
}) {
  const [picking, setPicking] = useState(false);
  const pick = (c: string) => { onPick(c); setPicking(false); };
  return (
    <>
      {codes.length ? (
        <div class="chips wrap diag-picks" role="group" aria-label="圈出的公司" data-testid={`${id}-picks`}>
          {codes.map((c) => (
            <button key={c} type="button" class="chip" aria-pressed={cur === c} onClick={() => pick(c)} data-testid={`${id}-pick-${c}`}>
              {nameOf(c)}<span class="chip-sub">{status(c)}</span>
            </button>
          ))}
          <button type="button" class="chip" onClick={() => setPicking(true)} data-testid={`${id}-other`}>其他股票</button>
        </div>
      ) : (
        <List chev>
          <Row label="還沒有圈出公司" subWide sub={emptySub} href="#/explore/attribution?seg=rank" testid={`${id}-empty`} />
          <Row label="開其他股票" onClick={() => setPicking(true)} testid={`${id}-other`} />
        </List>
      )}
      <Sheet open={picking} onClose={() => setPicking(false)} title="選一檔股票">
        <StockSearch rows={rows} onPick={(r) => pick(r.code)} autoFocus />
      </Sheet>
    </>
  );
}
