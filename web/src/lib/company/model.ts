/**
 * 公司研究 › 一家公司（2026-12-27，M2；METHODOLOGY §4.21）：把診斷卡、成長、Vincent 指標與警訊組在一起，寫出結論分頁要的文字。純函式，可測。
 * 數字全部來自既有的計算（lib/research/diag、garp、lib/vincent、company/flags），這裡不另外算；只有「兩套看法不同」的規則寫在這裡。
 */
import { type DiagModel, diagModel } from '../research/diag';
import { type Assume, DEFAULT_ASSUME, type GarpInputs, type GarpResult, garp, garpInputs, paidPhrase, paidText } from '../research/garp';
import { ok } from '../research/score';
import { DEFAULT_RULES, type ResearchState } from '../research/state';
import { NO_DATA, p0, p1, pp } from '../research/text';
import type { MetricRow, ResearchStock } from '../research/types';
import { checkById, evalCheck, fmtKind } from '../vincent/screen';
import type { VRow } from '../vincent/types';
import { type CompanyFlags, warnSummary } from './flags';

export interface CompanyInput {
  code: string; name: string;
  stock: ResearchStock | null;
  v: VRow | undefined;
  flags: CompanyFlags | undefined;
  metric: MetricRow | undefined;
  research: ResearchState | null;
}
export interface CompanyModel extends CompanyInput {
  /** ok＝有診斷卡；fin＝金融保險；none＝還沒有完整財報 */
  kind: 'ok' | 'fin' | 'none';
  m: DiagModel | null;
  x: GarpInputs | null;
  r: GarpResult | null;
  assume: Assume;
}

export function companyModel(i: CompanyInput): CompanyModel {
  const rules = i.research?.rules ?? DEFAULT_RULES;
  const card = i.research?.cards[i.code];
  const assume: Assume = { ...DEFAULT_ASSUME, k: rules.capitalCost };
  const kind = i.stock?.status === 'ok' ? 'ok' : i.stock?.status === 'fin' || i.v?.fin ? 'fin' : 'none';
  if (kind !== 'ok' || !i.stock) return { ...i, kind, m: null, x: null, r: null, assume };
  const m = diagModel(i.stock, card, rules);
  const x = garpInputs(i.stock, m, card?.manual?.organic);
  return { ...i, kind, m, x, r: garp(x, assume), assume };
}

const rank = (m: DiagModel): string | null => (m.pos.rank !== null && m.pos.n >= 5 ? `同業 ${m.pos.n} 家第 ${Math.round(m.pos.rank)}` : null);
const actual = (x: GarpInputs): number | null => x.organic ?? x.total;

/** 投入資本接近 0：ROIC 與它的變動會被放大到幾百、幾千個百分點，數字照列但要說明，不拿來出題 */
export const tinyBase = (m: DiagModel): boolean => Math.abs(m.latest?.roic ?? 0) > 2 || Math.abs(m.dir?.dRoic ?? 0) > 2;

/** 一句話現況：只有數字與事實。警訊的名字在下面的格子，這裡只寫有幾個（結論要一個畫面看完） */
export function sentence(c: CompanyModel): string {
  const warn = warnSummary(c.flags);
  if (c.kind === 'fin') {
    const parts = [ok(c.v?.roe3) ? `近 3 年 ROE ${p1(c.v!.roe3)}` : null, ok(c.v?.pb) ? `股價淨值比 ${fmtKind(c.v!.pb, 'x')}` : null].filter(Boolean);
    return `金融保險業看 ROE 與淨值，不看 ROIC。${parts.length ? `${parts.join('，')}。` : ''}`;
  }
  if (c.kind === 'none' || !c.m || !c.x || !c.r) return '還沒有完整的年度財報，算不出 ROIC 與價格要求的成長。財報補抓完成後會自動出現。';
  const roic = c.m.latest?.roic;
  const a = actual(c.x);
  const parts = [
    ok(roic) ? `ROIC ${p1(roic)}${rank(c.m) ? `，${rank(c.m)}` : ''}` : 'ROIC 資料不足',
    paidText(c.r) ? `${paidPhrase(c.r).replace('價格要求', '價格要求每年成長')}${ok(a) ? `，近三年做到 ${p1(a)}` : ''}` : ok(a) ? `近三年營收每年成長 ${p1(a)}` : null,
    warn.on.length ? `警訊 ${warn.on.length} 個` : null,
  ].filter(Boolean);
  return `${parts.join('；')}。`;
}

export interface Cell { key: string; label: string; value: string; sub: string; /** 點了去哪個分頁 */ tab: 'biz' | 'price' | 'warn' }
/** 六格：每一格都有數字，或寫出缺什麼 */
export function cells(c: CompanyModel): Cell[] {
  const w = warnSummary(c.flags);
  const warnCell: Cell = { key: 'warn', label: '警訊', value: c.flags ? `${w.on.length} 個` : NO_DATA, sub: w.on.length ? w.on.map((x) => x.def.name).join('、') : w.text, tab: 'warn' };
  const why = (k: keyof VRow['why']) => c.v?.why[k] ?? NO_DATA;
  const cash: Cell = { key: 'cash', label: '現金跟得上嗎', value: ok(c.v?.cash_conv5) ? p0(c.v!.cash_conv5) : c.kind === 'fin' ? '不適用' : NO_DATA, sub: ok(c.v?.cash_conv5) ? '近 5 年營業現金流 ÷ 淨利' : why('cash_conv5'), tab: 'biz' };
  if (c.kind !== 'ok' || !c.m || !c.x || !c.r) {
    const none = c.kind === 'none' ? '還沒有完整的年度財報' : '';
    return [
      { key: 'roe', label: 'ROE（近 3 年）', value: ok(c.v?.roe3) ? p1(c.v!.roe3) : NO_DATA, sub: ok(c.v?.roe3) ? '淨利 ÷ 股東權益' : why('roe3'), tab: 'biz' },
      { key: 'pb', label: '股價淨值比', value: ok(c.v?.pb) ? fmtKind(c.v!.pb, 'x') : NO_DATA, sub: ok(c.v?.pb) ? '官方每日公布' : why('pb'), tab: 'price' },
      { key: 'pe', label: '本益比', value: ok(c.v?.pe) ? fmtKind(c.v!.pe, 'x', 1) : NO_DATA, sub: ok(c.v?.pe) ? '官方每日公布' : why('pe'), tab: 'price' },
      { key: 'payout', label: '配發率', value: ok(c.v?.payout5) ? p0(c.v!.payout5) : NO_DATA, sub: ok(c.v?.payout5) ? '近 5 年股利 ÷ 盈餘' : why('payout5'), tab: 'biz' },
      c.kind === 'fin' ? { key: 'pledge', label: '董監質押', value: ok(c.v?.pledge_pct) ? p0(c.v!.pledge_pct) : NO_DATA, sub: ok(c.v?.pledge_pct) ? '設質 ÷ 持股' : why('pledge_pct'), tab: 'warn' } : { ...cash, sub: cash.value === NO_DATA ? none || cash.sub : cash.sub },
      warnCell,
    ];
  }
  const { m, x, r } = c;
  const std = m.latest?.roic; const a = actual(x); const d = m.dir;
  return [
    { key: 'roic', label: 'ROIC', value: p1(std), sub: tinyBase(m) && ok(std) ? '投入資本很小，會放大' : rank(m) ?? (ok(std) ? '同業不足 5 家' : '缺年度科目'), tab: 'biz' },
    { key: 'worst', label: '最差的一年', value: m.bad.min ? p1(m.bad.min.roic) : NO_DATA, sub: m.bad.min ? `${m.bad.min.y} 年・近 ${m.span} 年` : '年度不足', tab: 'biz' },
    { key: 'dir', label: '三年方向', value: d && ok(d.dRoic) ? pp(d.dRoic).replace(' 個百分點', '') : NO_DATA, sub: d && ok(d.dRoic) ? (tinyBase(m) ? '百分點・投入資本很小' : 'ROIC 變動（百分點）') : '沒有三年前的數字', tab: 'biz' },
    { key: 'growth', label: '價格要求的成長', value: paidText(r) ?? NO_DATA, sub: paidText(r) ? (ok(a) ? `近三年做到 ${p1(a)}` : '近三年成長資料不足') : x.why.all ?? x.why.ev ?? x.why.paid ?? NO_DATA, tab: 'price' },
    cash, warnCell,
  ];
}

export interface Clash { key: string; topic: string; peer: string; cost: string; read: string }
/**
 * 兩套看法不同的地方。Freddy 跟同業比、跟價格比；Vincent 跟資金成本比、看現金。結論相反才列，不選邊、不加總。
 */
export function clashes(c: CompanyModel): Clash[] {
  const { m, x, r, v } = c;
  if (!m || !x || !r || !v) return [];
  const of = (id: string) => { const def = checkById(id); return def ? evalCheck(def, v).result : 'missing'; };
  const out: Clash[] = [];
  const level = m.verdicts.level; const cost = of('roic_cost');
  if (level === 'yes' && cost === 'fail') out.push({ key: 'level', topic: 'ROIC 高低', peer: `跟同業比：${p1(m.latest?.roic)}，高於中位數 ${p1(m.pos.median)}`, cost: `跟資金成本比：近 3 年 ${p1(v.roic3)}，沒有超過 10%`, read: '同業普遍賺得不多，它只是相對好。' });
  if (level === 'no' && cost === 'pass') out.push({ key: 'level', topic: 'ROIC 高低', peer: `跟同業比：${p1(m.latest?.roic)}，低於中位數 ${p1(m.pos.median)}`, cost: `跟資金成本比：近 3 年 ${p1(v.roic3)}，高於 10%`, read: '這一行本來就賺，它不是前段。' });
  const paid = r.verdicts.paid; const expect = of('expect');
  if ((paid === 'no' && expect === 'pass') || (paid === 'yes' && expect === 'fail')) {
    out.push({
      key: 'growth', topic: '價格要求的成長', peer: `十年看：${paidPhrase(r)}，近三年做到 ${p1(actual(x))}`, cost: `長期看：每年 ${p1(v.implied_g)}，近五年做到 ${p1(v.rev_cagr5)}`,
      read: paid === 'no' ? '攤到很久以後要求不高，但近十年要衝得比現在快。' : '十年的要求不高，但長期要一直維持。',
    });
  }
  if (level === 'yes' && of('cash') === 'fail') out.push({ key: 'cash', topic: '獲利與現金', peer: `ROIC ${p1(m.latest?.roic)}，高於同業中位數`, cost: `近 5 年營業現金流只有淨利的 ${p0(v.cash_conv5)}`, read: '帳上賺得多，收回來的現金沒跟上。' });
  if (m.verdicts.expansion === 'no' && of('reinvest') === 'pass') out.push({ key: 'reinvest', topic: '擴張', peer: `低效擴張：資本三年長 ${p0(m.dir?.icGrowth)}，ROIC 卻下滑`, cost: `再投資率 ${p0(v.reinvest5)}，有在投資未來`, read: '投下去的錢還沒看到報酬，要分是還沒開出來，還是投錯地方。' });
  return out;
}
