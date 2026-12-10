/**
 * 研究流程第一階段 › ④ 診斷：把一檔的年度科目、同業與使用者的手填欄位，組成診斷卡要顯示的全部數字。純函式，可測。
 * 四個問題：① 這個數字是真的嗎 ② 壞年份剩多少 ③ 新資本有沒有讓 ROIC 維持或上升 ④ 門檻反推與價格；最後是三項規則判定與推翻條件。
 * 計算都在 lib/research/roic；這裡只負責組裝與挑選（哪一個觀察期、哪些版本、哪些門檻選項）。
 */
import { ok } from './score';
import {
  type BadYear, type BizType, type Breaker, type Direction, type ExpansionFlag, type FinYear, type Incremental, type MisuseItem, type PeerPos, type RoicPoint,
  type TypeHit, type Verdict, type VersionResult, autoTypes, badYear, breakerDrafts, cagr, checkVersions, direction, enterpriseValue, equipAge, expansionFlag,
  impliedGrowth, incremental, industryWide, latestPoint, mergerYears, misuseChecks, peerPosition, reverseThreshold, roicSeries, verdictDirection,
  verdictExpansion, verdictLevel, versionRange, yearlySplit,
} from './roic';
import type { CardState, Rules } from './state';
import type { ResearchStock } from './types';

export interface ThresholdOption { kind: 'peer' | 'own5' | 'pre_merger'; label: string; value: number | null }

export interface DiagModel {
  years: FinYear[];
  series: RoicPoint[];
  latest: RoicPoint | null;
  /** 最新年度的科目（展開分子、分母用） */
  fy: FinYear | null;
  icBegin: number | null;
  excess: number | null;
  types: TypeHit[];
  /** 自動＋手動的型態 */
  allTypes: BizType[];
  intangible: boolean; cyclical: boolean; acquirer: boolean;
  age: number | null; peerAge: number | null;
  versions: VersionResult[];
  range: ReturnType<typeof versionRange>;
  /** ROIC 樹：含商譽（標準化）、不含商譽、研發資本化三個版本的 NOPAT 率 × 週轉率 */
  tree: { key: string; label: string; margin: number | null; turnover: number | null; roic: number | null }[];
  span: number;
  bad: BadYear;
  pos: PeerPos;
  minPos: PeerPos | null;
  industryWide: boolean | null;
  peerMedianByYear: { y: number; v: number | null }[];
  dir: Direction | null;
  split: { y: number; margin: number; turnover: number }[];
  flag: ExpansionFlag;
  incr: Incremental;
  mergers: number[];
  thresholds: ThresholdOption[];
  ev: number | null; evIc: number | null; evNopat: number | null;
  growth: { label: string; ronic: number | null; g: number | null }[];
  revCagr3: number | null;
  opMargin: number | null;
  verdicts: { level: Verdict; direction: Verdict; expansion: Verdict };
  drafts: Breaker[];
  misuse: MisuseItem[];
}

const med = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

/** 附註類資料抓不到時，把使用者手動輸入的數字放進最新一年（只影響設備毛額版與在建工程版） */
export function withManual(years: FinYear[], manual: CardState['manual']): FinYear[] {
  if (!manual || !years.length) return years;
  const i = years.length - 1;
  const y = { ...years[i] };
  if (!ok(y.ppe_gross) && ok(manual.ppe_gross)) y.ppe_gross = manual.ppe_gross;
  if (!ok(y.acc_dep) && ok(manual.acc_dep)) y.acc_dep = manual.acc_dep;
  if (!ok(y.cip) && ok(manual.cip)) y.cip = manual.cip;
  // 毛額版的分母加的是累計折舊：前一年沒有數字就沿用同一個（年初、年底一起加，才不會把一年的折舊當成資本變動）
  const out = [...years.slice(0, i), y];
  if (i > 0 && ok(y.acc_dep) && !ok(out[i - 1].acc_dep) && ok(manual.acc_dep)) out[i - 1] = { ...out[i - 1], acc_dep: y.acc_dep };
  if (i > 0 && ok(y.cip) && !ok(out[i - 1].cip) && ok(manual.cip)) out[i - 1] = { ...out[i - 1], cip: y.cip };
  return out;
}

export function diagModel(stock: ResearchStock, card: CardState | undefined, rules: Rules): DiagModel {
  const years = withManual(stock.years, card?.manual);
  const peers = stock.peers?.rows ?? [];
  const series = roicSeries(years);
  const latest = latestPoint(series);
  const fy = latest ? years.find((y) => y.y === latest.y) ?? null : null;
  const prevPt = latest ? series.find((p) => p.y === latest.y - 1) ?? null : null;
  const types = autoTypes(years, rules.type);
  const manualTypes = (card?.types ?? []).filter((t) => t === 'rollout' || t === 'balance');
  const autoKeys = types.map((t) => t.type).filter((t) => t !== 'standard');
  const allTypes: BizType[] = [...autoKeys, ...manualTypes].length ? [...autoKeys, ...manualTypes] : ['standard'];
  const intangible = allTypes.includes('intangible');
  const cyclical = allTypes.includes('cyclical');
  const acquirer = allTypes.includes('acquirer');
  const age = fy ? equipAge(fy) : null;
  const peerAge = med(peers.filter((p) => p.code !== stock.code).map((p) => p.age).filter(ok));
  const rdYears = card?.rdYears ?? 5;
  const versions = checkVersions(years, { intangible, peerAge, rdYears, ageGap: rules.ageGap, cipIc: rules.cipIc });
  const range = versionRange(versions);
  const at = (key: 'std' | 'ex_goodwill' | 'rd_cap') => {
    const s = roicSeries(years, { key, rdYears });
    return latest ? s.find((p) => p.y === latest.y) ?? null : null;
  };
  const tree = ([['std', '含商譽（標準化）'], ['ex_goodwill', '不含商譽'], ['rd_cap', '研發資本化']] as const).map(([key, label]) => {
    const p = key === 'rd_cap' && !intangible ? null : at(key);
    return { key, label, margin: p?.margin ?? null, turnover: p?.turnover ?? null, roic: p?.roic ?? null };
  });
  const span = cyclical ? 10 : 5;
  const bad = badYear(series, years, span);
  const pos = peerPosition(latest?.roic, peers, latest?.y ?? 0, stock.code);
  const minPos = bad.min ? peerPosition(bad.min.roic, peers, bad.min.y, stock.code) : null;
  const yearsAll = series.filter((p) => ok(p.roic)).map((p) => p.y);
  const peerMedianByYear = yearsAll.map((y) => ({ y, v: med(peers.filter((p) => p.code !== stock.code).map((p) => p.roic[String(y)]).filter(ok)) }));
  const dir = direction(series);
  const flag = expansionFlag(dir, peers, stock.code, rules.expansionShare);
  const incr = incremental(series);
  const mergers = mergerYears(years, rules.mergerShare);
  const own5 = (() => { const xs = series.slice(-5).map((p) => p.roic).filter(ok); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; })();
  const lastMerger = mergers.length ? mergers[mergers.length - 1] : null;
  const thresholds: ThresholdOption[] = [
    { kind: 'peer', label: '同業籃子中位數', value: pos.median },
    { kind: 'own5', label: '自身近 5 年平均', value: own5 },
    ...(lastMerger !== null ? [{ kind: 'pre_merger' as const, label: `大型併購前一年（${lastMerger - 1}）的含商譽 ROIC`, value: series.find((p) => p.y === lastMerger - 1)?.roic ?? null }] : []),
  ];
  const t = stock.ttm;
  const ev = enterpriseValue(stock.mcap, t?.debt ?? fy?.debt, t?.lease ?? fy?.lease, t?.cash ?? fy?.cash);
  const nopat = latest?.nopat ?? null;
  const ic = latest?.ic ?? null;
  const exG = versions.find((v) => v.key === 'ex_goodwill');
  const ronics: { label: string; ronic: number | null }[] = [
    { label: '不含商譽的 ROIC', ronic: exG?.applies ? exG.roic : null },
    { label: '同業中位數', ronic: pos.median },
    { label: '15%', ronic: 0.15 },
  ];
  const y3 = latest ? years.find((y) => y.y === latest.y - 3) : null;
  const verdicts = { level: verdictLevel(latest?.roic, pos), direction: verdictDirection(dir), expansion: verdictExpansion(flag) };
  return {
    years, series, latest, fy, icBegin: prevPt?.ic ?? null,
    excess: fy && ok(fy.cash) && ok(fy.fin_cur) && ok(fy.rev) ? Math.max(0, fy.cash + fy.fin_cur - fy.rev * 0.02) : null,
    types, allTypes, intangible, cyclical, acquirer, age, peerAge, versions, range, tree, span, bad, pos, minPos,
    industryWide: bad.min ? industryWide(peers.filter((p) => p.code !== stock.code), bad.min.y, yearsAll) : null,
    peerMedianByYear, dir, split: yearlySplit(series), flag, incr, mergers, thresholds,
    ev, evIc: ok(ev) && ok(ic) && ic > 0 ? ev / ic : null, evNopat: ok(ev) && ok(nopat) && nopat > 0 ? ev / nopat : null,
    growth: ronics.map((r) => ({ ...r, g: impliedGrowth(ev, nopat, rules.capitalCost, r.ronic) })),
    revCagr3: cagr(y3?.rev, fy?.rev, 3),
    opMargin: fy && ok(fy.oi) && ok(fy.rev) && fy.rev > 0 ? fy.oi / fy.rev : null,
    verdicts,
    drafts: breakerDrafts(latest, pos, dir, acquirer),
    misuse: misuseChecks({
      nYears: series.filter((p) => ok(p.roic)).length, peerLevel: stock.peers?.level ?? 'none', peerCross: stock.peers?.level === 'official',
      excessDone: !!latest && versions.some((v) => v.key === 'std' && ok(v.roic)), intangible, rdDone: versions.some((v) => v.key === 'rd_cap' && v.applies && ok(v.roic)),
      usedIncremental: false, asOf: stock.source.period,
    }),
  };
}

/** 門檻反推的結果與現況並列 */
export function reverseView(m: DiagModel, threshold: number | null) {
  const out = reverseThreshold(m.latest?.ic, threshold, m.latest?.taxRate, m.opMargin, m.fy?.rev);
  if (!out) return null;
  const rev = m.fy?.rev ?? null;
  return {
    ...out,
    revGap: ok(out.rev) && ok(rev) && rev > 0 ? out.rev / rev - 1 : null,
    marginGap: ok(out.opMargin) && ok(m.opMargin) ? out.opMargin - m.opMargin : null,
    nopatNow: m.latest?.nopat ?? null,
  };
}

/** 自動產生的市場預期一句（只說數字與方向，不說便宜或貴） */
export function expectSentence(m: DiagModel): string | null {
  const gs = m.growth.map((x) => x.g).filter(ok);
  if (!gs.length) return null;
  const lo = Math.min(...gs); const hi = Math.max(...gs);
  const p = (v: number) => `${(v * 100).toFixed(1)}%`;
  const range = Math.abs(hi - lo) < 0.0005 ? p(lo) : `${p(lo)}–${p(hi)}`;
  return `現在的價格大約對應 ${range} 的長期成長${ok(m.revCagr3) ? `；近三年營收成長是 ${p(m.revCagr3)}` : ''}。`;
}

/**
 * 成長的讀數（預留給第 ⑥ 段「成長」，第 6 則 GARP，直接取用；研究流程目前只在 ④ 的價格分頁顯示）：
 * - implied：現在的價格對應的長期成長率區間（各個 RONIC 假設解出來的最小與最大）。
 * - reported：近三年營收年複合成長率（報表數字，未扣除併購與匯率）。
 * - organic：使用者手填的有機（內生）成長率；沒填＝null，不估。
 * - organicGap＝organic − reported（併購與匯率占了多少）；impliedGap＝實際成長（有手填用手填，否則用報表）− implied（區間）。
 * 任何一邊沒有數字，對應的落差就是 null。只是讀數，不進任何判定。
 */
export interface GrowthReadings {
  implied: { lo: number; hi: number } | null;
  reported: number | null;
  organic: number | null;
  actualKind: 'organic' | 'reported' | null;
  organicGap: number | null;
  impliedGap: { lo: number; hi: number } | null;
  ronics: { label: string; ronic: number | null; g: number | null }[];
}

export function growthReadings(m: DiagModel, card?: CardState): GrowthReadings {
  const gs = m.growth.map((x) => x.g).filter(ok);
  const implied = gs.length ? { lo: Math.min(...gs), hi: Math.max(...gs) } : null;
  const organic = ok(card?.manual?.organic) ? card!.manual!.organic as number : null;
  const reported = m.revCagr3;
  const actual = organic ?? reported;
  return {
    implied, reported, organic,
    actualKind: organic !== null ? 'organic' : ok(reported) ? 'reported' : null,
    organicGap: organic !== null && ok(reported) ? organic - reported : null,
    // 區間相減：實際 − 隱含的上緣是最小的落差，實際 − 隱含的下緣是最大的落差
    impliedGap: implied && ok(actual) ? { lo: actual - implied.hi, hi: actual - implied.lo } : null,
    ronics: m.growth,
  };
}

/** 這一張卡完成了沒：推翻條件要確認過 */
export const cardDone = (card: CardState | undefined): boolean => !!card?.breaker?.confirmedAt && card.breaker.text.trim().length > 0 && /\d/.test(card.breaker.text);
