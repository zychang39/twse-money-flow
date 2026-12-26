/**
 * 研究節奏（今日流程的提醒；規格 R6）。純函式，可測。方法來源：Freddy《法人級選股實戰》第 1 則的研究節奏（只取方法）。
 * 三層報酬變動的速度不同，檢查的頻率也不同：每月看風向、每季更新排名與診斷卡、每年年報後重看型態與同業、事件發生時看一眼。
 * 提醒只描述「該看什麼」，不描述動作；完成條件都是「看過並確認」，跟交易無關。
 */
import type { ResearchState } from './state';
import { monthOf } from './state';

export interface CalEvent { date: string; type: string; code: string | null; name: string | null; text: string }
export interface Reminder {
  key: string;
  kind: 'month' | 'qmv' | 'card' | 'year' | 'event';
  title: string;
  what: string;
  href: string;
  done: boolean;
  /** 點了就算看過（事件類） */
  ackOnOpen: boolean;
}

export interface CadenceInput {
  today: string;
  /** 本月快照日（沒有風向資料 → null） */
  snapshotDate: string | null;
  /** 各檔最新的財報期別（2026Q3）與最新會計年度 */
  periods: Record<string, string | null>;
  fys: Record<string, number | null>;
  events: CalEvent[];
  /** 推翻條件有沒有被碰到（代號 → true／false／null 資料不足） */
  hits: Record<string, boolean | null>;
  nameOf: (code: string) => string;
  /** 已經在公司研究的研究桌確認過的：由研究桌提醒（components/DeskDue），這裡不重複列 */
  onDesk?: ReadonlySet<string>;
}

/** 會提醒的事件類型（沿用行事曆現有的事件資料；併購、重大資本支出目前沒有資料源） */
export const EVENT_TYPES = ['處置'];
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

export function cadence(s: ResearchState, a: CadenceInput): Reminder[] {
  const out: Reminder[] = [];
  const base = '#/explore/attribution';
  if (a.snapshotDate) {
    const m = monthOf(a.snapshotDate);
    out.push({
      key: `month:${m}`, kind: 'month', title: `${Number(m.slice(5))} 月的順風檢查`, what: '看哪一類換了狀態，再看優勢池裡誰受影響',
      href: `${base}?seg=wind`, done: !!s.acks[`month:${m}`], ackOnOpen: false,
    });
  }
  const poolCodes = s.pool.map((p) => p.code);
  const quarter = poolCodes.map((c) => a.periods[c]).filter((x): x is string => !!x).sort().pop() ?? null;
  if (poolCodes.length && quarter) {
    out.push({
      key: `qmv:${quarter}`, kind: 'qmv', title: `${quarter} 更新 QMV 排名`, what: '存一份季快照，跟上一季比：哪個分數變了、因為哪個原始數字',
      href: `${base}?seg=rank`, done: !!s.acks[`qmv:${quarter}`], ackOnOpen: false,
    });
  }
  const carded = s.picks.codes.filter((c) => !!s.cards[c]?.breaker?.confirmedAt && !a.onDesk?.has(c));
  for (const code of carded) {
    const q = a.periods[code];
    if (!q) continue;
    const hit = a.hits[code];
    out.push({
      key: `card:${code}:${q}`, kind: 'card', title: `${a.nameOf(code)} 的診斷卡`,
      what: hit ? `推翻條件被碰到，該重看判定：${s.cards[code].breaker!.text}` : '看最新數字，確認推翻條件有沒有被碰到',
      href: `${base}?seg=diag&code=${encodeURIComponent(code)}&dv=verdict`, done: !!s.acks[`card:${code}:${q}`], ackOnOpen: false,
    });
  }
  const fy = carded.map((c) => a.fys[c]).filter((x): x is number => typeof x === 'number').sort().pop() ?? null;
  if (fy !== null) {
    out.push({
      key: `year:${fy}`, kind: 'year', title: `${fy} 年報後的年度檢查`, what: '重看每張診斷卡的生意型態與同業籃子還對不對',
      href: `${base}?seg=diag&dv=verdict`, done: !!s.acks[`year:${fy}`], ackOnOpen: false,
    });
  }
  for (const e of a.events) {
    if (!e.code || !poolCodes.includes(e.code) || !EVENT_TYPES.includes(e.type)) continue;
    const d = dayDiff(e.date, a.today);
    if (d < -3 || d > 7) continue;
    const key = `event:${e.code}:${e.date}:${e.type}`;
    out.push({ key, kind: 'event', title: `${e.name ?? a.nameOf(e.code)}：${e.text}`, what: '優勢池內公司的事件：看過即可', href: `#/stock/${e.code}`, done: !!s.acks[key], ackOnOpen: true });
  }
  return out;
}

/** 確認一項（寫入時間） */
export const ack = (s: ResearchState, key: string, now: string): ResearchState => ({ ...s, acks: { ...s.acks, [key]: now } });
