/**
 * 生意體質（2026-11；2026-12 改成標準化口徑，DECISIONS #476）：個股檔 quality 區塊的型別與幾句只描述事實的話（純函式）。
 * ROIC 的水準、區間、同業位置、壞年份與方向都在 ROIC 診斷卡（lib/research/roic、lib/research/diag）；這裡只留「賺的錢去哪」
 *（現金轉換、盈餘配發、董監設質）與市場熱度。固定的資金成本門檻與「報酬高且穩」這類類型標籤已拿掉：不給總評，只跟同業籃子比。
 */
import { qualityConfig } from './config';

type N = number | null | undefined;
const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export interface Quality {
  /** ok＝可以計算；fin＝金融業；none＝還沒有資料（缺完整的年度財報科目、ETF） */
  status: 'ok' | 'fin' | 'none';
  period?: string;
  /** 標準化 ROIC（%）、ROE（%） */
  roic?: number | null;
  roe?: number | null;
  /** 標準化 ROIC 在全市場可計算者的百分位（0–100）：跨產業，只供參考 */
  pct?: number;
  pct_note?: string;
  /** 缺哪些科目（status 為 none 時） */
  missing?: string[];
  /** 盈餘配發：[發放年度, 當年除息的每股現金股利合計, 配發率 %] */
  payout?: [number, number | null, number | null][];
  /** 現金流量表有資料（近四季營業現金流算得出來） */
  has_cash?: boolean;
  /** 近四季營業現金流 ÷ 歸屬母公司淨利（%）；淨利 ≤ 0 時為空值 */
  cash_conv?: number | null;
  /** 董監持股（每月）：資料年月、董監持股 ÷ 發行股數（%）、設質股數 ÷ 董監持股（%） */
  insiders?: { ym: string | null; hold_pct: number | null; pledge_pct: number | null } | null;
}

export function qualityOf(h: Record<string, unknown> | null | undefined): Quality {
  const q = h?.quality as Quality | undefined;
  return q && typeof q === 'object' && typeof q.status === 'string' ? q : { status: 'none' };
}

/** 現金跟得上獲利嗎：營業現金流和淨利比（數字在列的右邊，這裡只說結論）；沒有現金流量表時回傳 null */
export function cashSentence(q: Quality): string | null {
  if (!q.has_cash) return null;
  if (!ok(q.cash_conv)) return '近四季淨利不是正的，不計算';
  const { ok: good, low } = qualityConfig.cash;
  if (q.cash_conv < 0) return '營業現金流是負的：本業在流出現金';
  if (q.cash_conv >= good) return '營業現金流不少於淨利，獲利有變成現金';
  return q.cash_conv >= low ? '營業現金流略少於淨利' : '營業現金流明顯少於淨利：獲利還沒有變成現金';
}

/** 配發率一句話；沒有資料回傳 null（由呼叫端決定怎麼說明） */
export function payoutText(q: Quality): string | null {
  const all = q.payout ?? [];
  if (!all.length) return null;
  const rows = all.filter((r) => ok(r[2]));
  if (!all.some((r) => ok(r[1]) && r[1] > 0)) return `近 ${all.length} 年沒有配發現金股利`;
  if (!rows.length) return '有配息，但前一年度虧損，算不出配發率';
  const avg = rows.reduce((a, r) => a + (r[2] as number), 0) / rows.length;
  return `近 ${rows.length} 年平均把 ${Math.round(avg)}% 的獲利配給股東`;
}

/** 還沒有接入（或這一檔還沒有）的資料：收成一行說明（原則 5：說明原因，不留白） */
export function pendingText(q: Quality): string {
  const items = [q.has_cash ? null : '現金流量', q.insiders ? null : '董監持股設質', '買回庫藏股'].filter(Boolean);
  return `尚未接入：${items.join('、')}（資料源待處理）`;
}

/** 市場熱度＝動能分與籌碼分的平均（0–100）；都沒有 → null */
export function marketHeat(momentum: N, chip: N): number | null {
  const parts = [momentum, chip].filter(ok);
  return parts.length ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length) : null;
}
