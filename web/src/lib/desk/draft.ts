/**
 * 公司研究的規則草稿（2026-12-27，M3；原則第 10 條、METHODOLOGY §4.21）：理由、市場的看法、假設、推翻條件、最沒把握的假設、待查問題。
 * 全部依固定規則用畫面上的數字組成，不用 AI 生成；畫面一律標「規則草稿」，使用者可以改寫。純函式，可測。
 */
import { STYLE_LABEL } from '../attribution';
import { type CompanyModel, cells, sentence, tinyBase } from '../company/model';
import { GARP, GV_TEXT, type GarpKey, layerText, paidPhrase, paidText, yearsText } from '../research/garp';
import { VERDICT_TEXT, latestPoint, roicSeries } from '../research/roic';
import { momentumNet, ok, peDiscount } from '../research/score';
import type { PoolView } from '../research/state';
import { span1, p0, p1, pp } from '../research/text';
import type { ResearchStock } from '../research/types';
import type { VRow } from '../vincent/types';
import { windLabel } from '../tailwind';
import type { Cand, Tier } from './list';
import type { DeskItem, DeskTexts, Rule, RuleMetric, Snapshot, TextKey } from './state';

const n1 = (v: number) => v.toFixed(1);
/** 往下取到 0.5 個百分點（門檻寫成好記的數字，寧可寬一點） */
const floorHalf = (v: number) => Math.floor(v * 200 + 1e-9) / 200;

// ---------------------------------------------------------------- 入選理由

/** 名單裡每一家的一句理由：哪一陣風＋QMV 分數（都是入選用的數字）。oneLeg＝false：整份名單都只有一項估值時，改在上方說一次 */
export function whyListed(c: Pick<Cand, 'tails' | 'q' | 'm' | 'v' | 'total' | 'vLegs'>, tier: Tier, oneLeg = true): string {
  const wind = tier === 'tail' ? `${c.tails.map((k) => (k.startsWith('style:') ? `${STYLE_LABEL[k.slice(6) as keyof typeof STYLE_LABEL] ?? k.slice(6)}風格` : k)).join('、')}順風` : '風向中性';
  const f = (v: number | null) => (ok(v) ? n1(v) : '—');
  return `${wind}；綜合 ${f(c.total)}（品質 ${f(c.q)}・動能 ${f(c.m)}・估值 ${f(c.v)}${oneLeg && c.vLegs < 2 ? '，估值只有一項' : ''}）`;
}

// ---------------------------------------------------------------- 推翻條件

const METRIC_NAME: Record<RuleMetric, string> = { growth: '營收年成長', turnover: '資本週轉率', roic: 'ROIC', gm: '毛利率', roe: 'ROE' };
const fmtRule = (m: RuleMetric, v: number) => (m === 'turnover' ? `${v.toFixed(2)} 次` : p1(v));
const ruleCore = (r: Rule): string => `${METRIC_NAME[r.metric]}${/^RO/.test(METRIC_NAME[r.metric]) ? ' ' : ''}${r.op === '<' ? '低於' : '達到'} ${fmtRule(r.metric, r.value)}`;
export const ruleText = (r: Rule): string => `${r.fromY} 年報（${r.fromY + 1}/3/31 前公布）${ruleCore(r)}`;
/** 草稿的幾條都看同一份年報：年份只寫一次 */
const rulesText = (rs: Rule[]): string => `${[ruleText(rs[0]), ...rs.slice(1).map(ruleCore)].join('，或 ')}。`;

/** 近四季 ROE ＝ 股價淨值比 ÷ 本益比（兩個都是官方每日公布）；虧損沒有本益比 → 0。沒有淨值比 → null。金融業與財報還在補抓的公司用 */
export function roe4(v: Pick<VRow, 'pb' | 'pe'> | undefined): number | null {
  if (!ok(v?.pb)) return null;
  return ok(v!.pe) && v!.pe > 0 ? v!.pb / v!.pe : 0;
}
/** 最新的會計年度（沒有完整財報時用 Vincent 指標的年度） */
const lastYear = (c: CompanyModel): number => c.m?.latest?.y ?? c.stock?.years?.at(-1)?.y ?? c.v?.fy ?? new Date().getFullYear() - 1;

/**
 * 推翻條件的草稿：成長與 ROIC 各一條，都帶數字與期限，財報公布後自動判斷。兩個都算不出來（金融業、財報還在補抓）→ 改看 ROE，所以一定至少有一條。
 * 門檻要「離現在不遠」：太遠的門檻永遠碰不到，等於沒有推翻條件。
 */
export function draftRules(c: CompanyModel): Rule[] {
  const { m, x, r } = c;
  const fromY = lastYear(c) + 1;
  const out: Rule[] = [];
  const a = x ? x.organic ?? x.total : null;
  if (m?.latest && r && ok(a)) {
    // 價格要求做得到 → 掉到要求以下就錯了；要求比做到的快 → 假設是會加快，加快不到一半就錯了；再快也撐不起 → 至少不能比現在慢
    const need = r.lo === null ? a : r.verdicts.paid === 'no' ? (a + r.lo) / 2 : Math.min(a, r.lo);
    out.push({ metric: 'growth', op: '<', value: a > 0 && need > 0 ? Math.max(floorHalf(need), 0.005) : a > 0 ? 0 : floorHalf(need), fromY });
  }
  const roic = m?.latest?.roic; const med = m && m.pos.n >= 5 ? m.pos.median : null;
  // 掉到同業中位數以下、或掉超過兩成，先碰到的算；已經是負的 → 不能更差
  if (ok(roic)) out.push({ metric: 'roic', op: '<', value: floorHalf(roic <= 0 ? roic : Math.max(roic * 0.8, ok(med) && med < roic ? med : 0)), fromY });
  if (!out.some((k) => k.metric === 'roic')) { const e = roe4(c.v); out.push({ metric: 'roe', op: '<', value: Math.max(floorHalf((e ?? 0) * 0.8), 0.005), fromY }); }
  return out;
}

const SAY: [RegExp, RuleMetric][] = [[/營收(年|的)?(成長|增長)率?/, 'growth'], [/(資本)?週轉率?/, 'turnover'], [/ROIC/i, 'roic'], [/毛利率/, 'gm'], [/ROE/i, 'roe']];
/** 自己改寫的推翻條件：寫了「哪一年年報、哪個數字、低於或達到多少」的，系統照你寫的判斷；看不懂的句子不猜，回傳空陣列 */
export function parseRules(text: string): Rule[] {
  const out: Rule[] = [];
  let y: number | null = null;
  for (const part of text.replace(/[（(][^）)]*[）)]/g, '').split(/[；;，,。\n]|或/)) {
    const yy = part.match(/(20\d{2})\s*年/); if (yy) y = Number(yy[1]);
    const hit = SAY.filter(([re]) => re.test(part));
    const cmp = part.match(/(低於|小於|不到|跌破|<|達到|高於|超過|大於|>=?)\s*([−-]?\d+(?:\.\d+)?)\s*(%|％|次)/);
    if (hit.length !== 1 || !cmp || y === null || /季|月/.test(part)) continue; // 只看年報；寫單季、單月的不當成全年
    if (/[沒未不無非難]/.test(part.replace(/不到/g, ''))) continue; // 「沒有達到」「不低於」「無法超過」：反過來的寫法不猜，改成每季提醒
    const metric = hit[0][1];
    if ((metric === 'turnover') !== (cmp[3] === '次')) continue;
    const n = Number(cmp[2].replace('−', '-'));
    out.push({ metric, op: /低於|小於|不到|跌破|</.test(cmp[1]) ? '<' : '>=', value: metric === 'turnover' ? n : n / 100, fromY: y });
  }
  return out;
}
/** 現在有效的推翻條件：改寫過就照改寫的（看不懂就沒有自動判斷），否則是確認當時的；還沒確認 → 沒有 */
export function activeRules(item: DeskItem | undefined): Rule[] {
  if (!item?.confirmed) return [];
  return item.texts.wrong?.trim() ? parseRules(item.texts.wrong) : item.confirmed.rules;
}

export type RuleState = 'hit' | 'ok' | 'wait';
export interface RuleCheck { rule: Rule; state: RuleState; now: number | null; y: number | null }
/** 用最新的年度科目判斷每一條；要看的那一年還沒公布 → wait。ROE 沒有完整財報也能看，用官方每日公布的本益比與淨值比 */
export function checkRules(rules: Rule[], stock: ResearchStock | null, v?: VRow): RuleCheck[] {
  const years = stock?.status === 'ok' ? stock.years : [];
  const series = roicSeries(years);
  const last = latestPoint(series);
  return rules.map((rule) => {
    const y = rule.metric === 'roe' ? v?.fy ?? null : years.length ? years[years.length - 1].y : null;
    if (y === null || y < rule.fromY) return { rule, state: 'wait' as const, now: null, y: null };
    const cur = years[years.length - 1]; const prev = years.find((k) => k.y === y - 1);
    const now = rule.metric === 'roe' ? roe4(v)
      : rule.metric === 'growth' ? (ok(cur.rev) && ok(prev?.rev) && prev!.rev! > 0 ? cur.rev / prev!.rev! - 1 : null)
        : rule.metric === 'gm' ? (ok(cur.gp) && ok(cur.rev) && cur.rev > 0 ? cur.gp / cur.rev : null)
          : last && last.y === y ? (rule.metric === 'roic' ? last.roic : last.turnover) : null;
    if (!ok(now)) return { rule, state: 'wait' as const, now: null, y };
    return { rule, state: (rule.op === '<' ? now < rule.value : now >= rule.value) ? 'hit' as const : 'ok' as const, now, y };
  });
}
export const ruleNow = (x: RuleCheck): string => (x.state === 'wait' ? '等財報公布' : `${x.y} 年 ${fmtRule(x.rule.metric, x.now as number)}`);
/** 「看過了」記在哪一條、哪一年、哪個門檻；門檻改了算新的一件事 */
const ackKey = (x: RuleCheck): string => `hit:${x.rule.metric}:${x.rule.value}:${x.y}`;

// ---------------------------------------------------------------- 文字草稿

function market(c: CompanyModel): string {
  const pe = c.metric?.pe ?? c.v?.pe ?? null; const d = peDiscount(pe, c.metric?.peMed5 ?? null);
  const parts = [
    ok(pe) ? `本益比 ${n1(pe)} 倍${d === null ? '' : `，比自己五年中位數${d >= 0 ? '高' : '低'} ${p0(Math.abs(d))}`}` : c.kind === 'ok' ? '近四季虧損，沒有本益比' : null,
    c.r?.layers && c.r.layers.growth > 0 ? `價格有 ${p0(c.r.layers.growth)} 付給成長` : c.r?.layers ? '價格沒有付給成長' : null,
    c.r && paidText(c.r) ? (c.r.lo === null ? paidPhrase(c.r) : `要求未來 ${c.r.assume.years} 年每年成長${/^[\d−]/.test(paidText(c.r)!) ? ' ' : ''}${paidText(c.r)}`) : null,
    c.kind === 'fin' && ok(c.v?.pb) ? `股價淨值比 ${c.v!.pb!.toFixed(2)} 倍` : null,
  ].filter(Boolean);
  return parts.length ? `${parts.join('；')}。` : '價格的數字還不夠，寫不出市場的看法。';
}

function mine(c: CompanyModel): string {
  const { m, x, r } = c;
  const e = roe4(c.v);
  const byRoe = e === null ? '接下來的年報不會虧損。' : e > 0 ? `ROE 能守在近四季的 ${p1(e)} 附近。` : '會由虧損轉為獲利。';
  if (!m || !x || !r) return byRoe;
  const a = x.organic ?? x.total; const med = m.pos.n >= 5 ? m.pos.median : null;
  const need = r.lo;
  if (ok(a) && ok(need)) {
    if (r.verdicts.paid === 'yes') return `近三年每年 ${p1(a)} 的成長，之後能維持在價格要求的 ${p1(r.hi ?? need)} 以上。`;
    if (r.verdicts.paid === 'near') return `近三年每年 ${p1(a)} 的成長不會明顯慢下來，守得住價格要求的 ${p1(need)}。`;
    if (r.verdicts.paid === 'no') return `成長會從每年 ${p1(a)} 加快到 ${p1(need)} 以上；價格已經假設會這樣，要先找到證據。`;
    return `扣掉併購之後，成長仍有價格要求的 ${p1(need)}。`;
  }
  if (r.over && ok(a)) return `成長會比近三年的每年 ${p1(a)} 快很多，或 ROIC 會明顯提高；現在的價格要靠這個才說得通。`;
  if (ok(m.latest?.roic)) return ok(med) && med > 0 && med < m.latest!.roic! ? `ROIC 能維持在同業中位數 ${p1(med)} 以上。` : `ROIC 能從現在的 ${p1(m.latest!.roic)} 往上走。`;
  return byRoe;
}

function unsure(c: CompanyModel): string {
  const { x, r } = c;
  if (!x || !r) return '資料不足，還分不出哪個假設最關鍵。';
  if (x.organicKind === 'acq') return '有機成長：期間內有併購，報表拆不出併購貢獻多少。';
  if (x.organicKind === 'unknown') return '有機成長：還不知道期間內有沒有併購（資料補抓中）。';
  const base = r.paid.find((k) => k.key === 'base'); const alt = r.paid.find((k) => k.key === 'alt_r1'); const fade = r.paid.find((k) => k.key === 'fade');
  const say = (k: typeof base) => (k?.over ? '再高的成長也撐不起現在的價格' : ok(k?.g) ? `價格要求的成長會變成 ${p1(k!.g)}` : null);
  const gap = (k: typeof base) => (k?.over ? 9 : ok(k?.g) && ok(base?.g) ? Math.abs(k!.g! - base!.g!) : -1);
  if (base && alt && fade && Math.max(gap(alt), gap(fade)) > 0.005) {
    return gap(alt) >= gap(fade) ? `新投入的錢還能賺 ${p1(base.r1)}：只賺 ${p1(alt.r1)} 的話，${say(alt)}。` : `${r.assume.years} 年後還有優勢：優勢消失的話，${say(fade)}。`;
  }
  if (x.nopatKind === 'cycle') return `獲利能力：利潤率來回波動大，用的是近 ${GARP.cycle_years} 年平均。`;
  return '現在的成長能維持多久。';
}

/** 待查問題：依序取前三個（價格的賭注 → 亮的警訊 → ROIC 下滑 → 成長來源 → 換掉的代價 → 對手怎麼搶） */
export function draftQuestions(c: CompanyModel): [string, string, string] {
  const { m, x, r } = c;
  const a = x ? x.organic ?? x.total : null;
  const out: string[] = [];
  if (r?.verdicts.paid === 'no' && ok(a)) out.push(ok(r.lo) ? `什麼事會讓成長從每年 ${p1(a)} 加快到 ${p1(r.lo)}？` : `現在的價格要靠什麼撐？光靠成長（近三年每年 ${p1(a)}）說不通。`);
  for (const w of c.flags?.warn.filter((k) => k.on) ?? []) if (out.length < 2) out.push(`${w.def.name}：${w.def.ask}`);
  if (m?.dir && ok(m.dir.dRoic) && m.dir.dRoic < -0.02 && !tinyBase(m)) out.push(`ROIC 三年 ${pp(m.dir.dRoic)}，是暫時的還是結構性的？`);
  if (ok(a) && a > 0) out.push(`每年 ${p1(a)} 的成長，是市場在變大，還是從同業手上拿到份額？`);
  out.push('客戶換掉它，要付出多少代價？', '對手是用降價來搶，還是用量來搶？', '管理層說過的事，後來做到幾成？');
  return [out[0], out[1], out[2]];
}

export interface Draft { texts: Required<DeskTexts>; rules: Rule[] }
export function draft(c: CompanyModel): Draft {
  const rules = draftRules(c);
  const [q1, q2, q3] = draftQuestions(c);
  return { rules, texts: { market: market(c), mine: mine(c), wrong: rulesText(rules), unsure: unsure(c), q1, q2, q3 } };
}

/** 要顯示的文字與是不是草稿：改寫過用使用者的；確認過用確認當時的；否則用目前的草稿 */
export function shown(item: DeskItem | undefined, d: Draft, key: TextKey): { text: string; draft: boolean } {
  const own = item?.texts[key];
  if (own !== undefined && own.trim()) return { text: own, draft: false };
  if (item?.confirmed) return { text: item.confirmed.texts[key], draft: true };
  return { text: d.texts[key], draft: true };
}

/** 推翻條件要有數字與期限（年、季、月或日期） */
export function wrongIssue(text: string): string | null {
  if (!/\d/.test(text)) return '推翻條件要有數字（例：2027 年報營收年成長低於 6%）';
  if (!/(\d{4}|明年|今年|年內|年報|季|月|\/\d)/.test(text)) return '推翻條件要有期限（例：2027 年報、兩季內）';
  return null;
}

/** 確認假設：把當時看到的文字、推翻條件與數字存一份 */
export function confirmItem(item: DeskItem, d: Draft, c: CompanyModel, now: string): DeskItem | string {
  const t = Object.fromEntries((Object.keys(d.texts) as TextKey[]).map((k) => [k, shown({ ...item, confirmed: undefined }, d, k).text])) as Required<DeskTexts>;
  const issue = wrongIssue(t.wrong);
  if (issue) return issue;
  const snap: Snapshot = {
    at: now, period: c.stock?.source.period ?? null, texts: t,
    // 自己改寫的：寫得出年份、數字的照你寫的判斷，其他每季提醒你看一次
    rules: item.texts.wrong?.trim() ? parseRules(item.texts.wrong) : d.rules,
    facts: Object.fromEntries([['結論', sentence(c)], ...cells(c).map((k) => [k.label, `${k.value}（${k.sub}）`])]),
  };
  return { ...item, confirmed: snap };
}

// ---------------------------------------------------------------- 研究桌的三行

export interface DeskLine { state: 'hit' | 'confirm' | 'check' | 'ok'; label: string; line: string; next: string }
/** 每家固定三行：狀態、一句假設（或碰到的條件）、下次檢查 */
export function deskLine(item: DeskItem, d: Draft, checks: RuleCheck[], period: string | null): DeskLine {
  const hit = checks.find((x) => x.state === 'hit' && !item.acks[ackKey(x)]);
  const y = Math.min(...(item.confirmed ? activeRules(item) : d.rules).map((r) => r.fromY), 9999);
  const next = item.status === 'done' ? '' : y < 9999 ? `下次檢查 ${y + 1}/3/31 前（${y} 年報）` : `下次檢查 下一季財報${period ? `（現在是 ${period}）` : ''}`;
  if (hit) return { state: 'hit', label: '該重看', line: `碰到推翻條件：${METRIC_NAME[hit.rule.metric]} ${fmtRule(hit.rule.metric, hit.now as number)}，${hit.rule.op === '<' ? '低於' : '達到'}你定的 ${fmtRule(hit.rule.metric, hit.rule.value)}`, next };
  if (!item.confirmed) return { state: 'confirm', label: '待確認', line: shown(item, d, 'mine').text, next: '看過假設與推翻條件，按一下確認' };
  if (item.status === 'active' && newPeriod(item, period)) return { state: 'check', label: '看一次', line: `${period} 財報公布了，假設還成立嗎：${shown(item, d, 'mine').text}`, next };
  return { state: 'ok', label: '正常', line: shown(item, d, 'mine').text, next };
}
/** 需要處理的排最上面，其餘依下次檢查日、再依加入時間 */
export const lineOrder = (x: DeskLine): number => ({ hit: 0, check: 1, confirm: 2, ok: 3 })[x.state];

/** 確認之後又公布了新的一季、而且還沒看過 */
export const newPeriod = (item: DeskItem, period: string | null): boolean => !!item.confirmed && !!period && period > (item.confirmed.period ?? '') && !item.acks[`check:${period}`];
/** 按下「看過了」：這次碰到的條件與這一季都記下來，同一件事不再提醒 */
export function ackItem(item: DeskItem, checks: RuleCheck[], period: string | null, now: string): DeskItem {
  const acks = { ...item.acks };
  for (const x of checks) if (x.state === 'hit') acks[ackKey(x)] = now;
  if (period) acks[`check:${period}`] = now;
  return { ...item, acks };
}

// ---------------------------------------------------------------- 交接單

export interface HandoffRow { k: string; v: string }
/** 第一階段交接單：前六步的結果收成一張。每一格不是數字就是原因 */
export function handoff(c: CompanyModel, item: DeskItem | undefined, d: Draft, a: { view: PoolView | null; cand: Cand | null }): HandoffRow[] {
  const { m, x, r } = c; const v = a.view;
  const st = (k: GarpKey) => (r ? GV_TEXT[r.verdicts[k]] : '資料不足');
  const net = momentumNet(c.metric?.rel12, c.metric?.sectorRel12);
  const t = (k: TextKey) => shown(item, d, k).text;
  const warn = c.flags?.warn.filter((k) => k.on).map((k) => k.def.name) ?? [];
  return [
    { k: '三把尺', v: `大盤、${c.stock?.peers?.name ? `${c.stock.peers.name}的同業籃子` : '同業籃子不足'}、${v?.styleKey ? `${STYLE_LABEL[v.styleKey]}風格` : '沒有明顯的風格'}` },
    { k: '風格與類股狀態', v: `${v?.styleKey ? `${STYLE_LABEL[v.styleKey]} ${windLabel(v.styleState)}` : '風格資料不足'}、${v?.sector ? `${v.sector} ${windLabel(v.sectorState)}${v.led ? '（權值股帶動）' : ''}` : '沒有類股指數'}` },
    { k: 'QMV', v: a.cand && ok(a.cand.total) ? `綜合 ${n1(a.cand.total)}（品質 ${n1(a.cand.q ?? 0)}・動能 ${n1(a.cand.m ?? 0)}・估值 ${n1(a.cand.v ?? 0)}）` : '不在這個月的候選裡，沒有分數' },
    { k: '動能扣掉類股', v: net === null ? '價格或類股資料不足' : `${pp(c.metric!.rel12)} 減 ${pp(c.metric!.sectorRel12)}，等於 ${pp(net)}` },
    { k: 'ROIC 診斷', v: m?.latest ? `${m.range ? `區間 ${span1(m.range.lo, m.range.hi)}` : p1(m.latest.roic)}\n水準過底線：${VERDICT_TEXT[m.verdicts.level]}\n方向向上：${VERDICT_TEXT[m.verdicts.direction]}\n沒有低效擴張：${VERDICT_TEXT[m.verdicts.expansion]}` : c.kind === 'fin' ? `金融業不看 ROIC；近 3 年 ROE ${ok(c.v?.roe3) ? p1(c.v!.roe3) : '資料不足'}` : '完整財報補抓中' },
    { k: '價格的三層', v: r?.layers ? `${layerText(r.layers)}${r.rdLayers ? `；研發資本化 ${layerText(r.rdLayers)}` : ''}` : x?.why.all ?? x?.why.ev ?? x?.why.paid ?? '不適用或資料不足' },
    { k: '三個成長率', v: r && x ? `${r.lo === null && r.over ? '再高也撐不起現在的價格' : `付了 ${paidText(r) ?? '算不出來'}`}、做到 ${ok(x.organic ?? x.total) ? p1(x.organic ?? x.total) : '資料不足'}${x.organicKind === 'acq' ? '（含併購）' : ''}、養得起 ${x.noCapital ? '不需外部資金' : ok(x.sustain) ? p1(x.sustain) : '資料不足'}${yearsText(r) ? `；要維持 ${yearsText(r)}` : ''}` : '不適用或資料不足' },
    { k: '成長判定', v: `成長做得到：${st('paid')}\n成長養得起：${st('afford')}\n成長有價值：${st('quality')}` },
    { k: '警訊', v: !c.flags ? '資料不足' : warn.length ? warn.join('、') : '沒有亮' },
    { k: '市場現在的看法', v: t('market') },
    { k: '我的假設', v: t('mine') },
    { k: '如果我錯了', v: t('wrong') },
    { k: '最沒把握的假設', v: t('unsure') },
    { k: '待驗證的三個問題', v: [t('q1'), t('q2'), t('q3')].map((q, i) => `${i + 1}. ${q}`).join('\n') },
  ];
}
export const handoffText = (name: string, code: string, period: string | null, rows: HandoffRow[]): string =>
  [`第一階段交接單｜${name} ${code}${period ? `｜財報 ${period}` : ''}`, ...rows.map((r) => `${r.k}：${r.v.includes('\n') ? '\n' : ''}${r.v}`), '依規則產生，只排研究順序；僅供研究參考，非投資建議。'].join('\n');
