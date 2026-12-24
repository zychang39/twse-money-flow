/**
 * Vincent 選股的條件判定（純函式，可測）。條件與門檻在 config/vincent.yml；指標由 pipeline 算好。
 * - 每一項的結果：pass 通過、fail 沒過、na 不適用（例：金融業、沒有發股利）、missing 資料不足（寫原因）。
 * - 不做加總分數、不給總評：清單只回答「勾選的條件是不是全部通過」，依規則產生、只排研究順序。
 */
import cfgYml from '../../../../config/vincent.yml';
import { METRIC_KEYS, type MetricKey, type VRow, type VScreenFile } from './types';

export type Op = '>' | '>=' | '<' | '<=';
export type Kind = 'pct' | 'x' | 'pp' | 'dpct';
export interface Cond { metric: MetricKey; op: Op; value?: number; ref?: MetricKey; kind: Kind }
export type CheckDef = { id: string; name: string; note?: string } & (Cond | { any: Cond[] });
export interface Dimension { id: DimensionId; name: string; ask: string; checks: CheckDef[] }
export type DimensionId = 'economics' | 'duration' | 'governance' | 'expectation';
export interface Preset { id: string; label: string; subtitle: string; checks: string[] }
export interface VincentConfig {
  version: number;
  params: {
    r: number; ronic: number; r_band: [number, number]; r_options: number[]; ronic_options: number[];
    margin_years: number; liquidity_days: number; liquidity_min: number; transfer_window_days: number;
  };
  dimensions: Dimension[];
  presets: Preset[];
}
export const vincentConfig = cfgYml as VincentConfig;

export const allChecks = (): CheckDef[] => vincentConfig.dimensions.flatMap((d) => d.checks);
export const checkById = (id: string): CheckDef | undefined => allChecks().find((c) => c.id === id);
export const condsOf = (c: CheckDef): Cond[] => ('any' in c ? c.any : [c]);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** screen.json 的列 → 物件 */
export function decodeRows(f: VScreenFile): VRow[] {
  const at = new Map(f.columns.map((c, i) => [c, i]));
  const get = (r: unknown[], k: string) => r[at.get(k) ?? -1];
  return f.rows.map((r) => {
    const o = {
      code: String(get(r, 'code')),
      fin: !!get(r, 'fin'),
      fy: (get(r, 'fy') as number | null) ?? null,
      period: (get(r, 'period') as string | null) ?? null,
      why: {} as VRow['why'],
      na: (get(r, 'na') as string[] | undefined) ?? [],
    } as VRow;
    for (const k of METRIC_KEYS) {
      const v = get(r, k);
      o[k] = isNum(v) ? v : null;
    }
    const why = (get(r, 'why') as Record<string, number> | undefined) ?? {};
    for (const [k, i] of Object.entries(why)) o.why[k as MetricKey] = f.reasons[i];
    return o;
  });
}

export type Result = 'pass' | 'fail' | 'na' | 'missing';
export const RESULT_TEXT: Record<Result, string> = { pass: '通過', fail: '沒過', na: '不適用', missing: '資料不足' };
export interface CondResult { cond: Cond; result: Result; value: number | null; target: number | null; reason: string | null }
export interface CheckResult { check: CheckDef; result: Result; parts: CondResult[] }

const FIN_REASON = '金融保險業不適用';
const compare = (v: number, op: Op, t: number) => (op === '>' ? v > t : op === '>=' ? v >= t : op === '<' ? v < t : v <= t);

function evalCond(cond: Cond, row: VRow): CondResult {
  const value = row[cond.metric];
  const target = cond.ref ? row[cond.ref] : (cond.value ?? null);
  const base = { cond, value, target };
  const missing = value === null ? cond.metric : target === null && cond.ref ? cond.ref : null;
  if (missing) {
    const reason = row.why[missing] ?? '資料不足';
    const na = row.na.includes(missing) || reason === FIN_REASON;
    return { ...base, result: na ? 'na' : 'missing', reason };
  }
  return { ...base, result: compare(value as number, cond.op, target as number) ? 'pass' : 'fail', reason: null };
}

export function evalCheck(check: CheckDef, row: VRow): CheckResult {
  const parts = condsOf(check).map((c) => evalCond(c, row));
  const result: Result = parts.some((p) => p.result === 'pass') ? 'pass'
    : parts.some((p) => p.result === 'missing') ? 'missing'
      : parts.every((p) => p.result === 'na') ? 'na' : 'fail';
  return { check, result, parts };
}

export type Counts = Record<Result, number>;
export function countResults(results: CheckResult[]): Counts {
  const c: Counts = { pass: 0, fail: 0, na: 0, missing: 0 };
  for (const r of results) c[r.result]++;
  return c;
}
/** 「通過 3・沒過 1・資料不足 1」（0 的不列） */
export function countText(c: Counts): string {
  return (['pass', 'fail', 'missing', 'na'] as Result[]).filter((k) => c[k] > 0).map((k) => `${RESULT_TEXT[k]} ${c[k]}`).join('・') || '沒有條件';
}

export const dimensionResults = (d: Dimension, row: VRow): CheckResult[] => d.checks.map((c) => evalCheck(c, row));

// ------------------------------------------------------------------ 數字的寫法

const signed = (v: number, d: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`;
const plain = (v: number, d: number) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`;

/** 百分比整數、帶正負號；四捨五入後是 0 就寫 0%（不出現 −0%） */
export const signedPct = (v: number): string => {
  const n = Math.round(v * 100) || 0;
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`;
};

export function fmtKind(v: number | null | undefined, kind: Kind, digits?: number): string {
  if (!isNum(v)) return '—';
  if (kind === 'pct') return `${plain(v * 100, digits ?? 1)}%`;
  if (kind === 'x') return `${plain(v, digits ?? 2)} 倍`;
  if (kind === 'pp') return `${plain(v, digits ?? 1)} 個百分點`;
  return `${signed(v * 100, digits ?? 1)} 個百分點`;
}

const OP_WORD: Record<Op, string> = { '>': '高於', '>=': '至少', '<': '低於', '<=': '不超過' };
/** 參照欄位的名稱（畫面上寫「同業中位數 9.4%」） */
const REF_NAME: Partial<Record<MetricKey, string>> = { peer_roic3: '同業中位數', rev_cagr5: '營收年化成長' };
const METRIC_NAME: Partial<Record<MetricKey, string>> = { incr_roic3: '增量 ROIC', payout5: '配發率' };

/** 「39.9%｜門檻：高於 10%」這類一行；any 的條件用「或」接起來 */
export function checkDetail(r: CheckResult): string {
  return r.parts.map((p) => {
    const name = r.parts.length > 1 ? `${METRIC_NAME[p.cond.metric] ?? ''} ` : '';
    const now = p.value === null ? '—' : fmtKind(p.value, p.cond.kind);
    const word = OP_WORD[p.cond.op];
    const target = p.cond.ref
      ? `${word}${REF_NAME[p.cond.ref] ?? ''}${p.target === null ? '' : ` ${fmtKind(p.target, p.cond.kind)}`}`
      : `${word} ${fmtKind(p.cond.value as number, p.cond.kind, p.cond.kind === 'x' ? 1 : 0)}`;
    return `${name}${now}（${target}）`;
  }).join('　或　');
}

/** 沒有數字時的原因（去重複） */
export const reasonsOf = (r: CheckResult): string[] => [...new Set(r.parts.filter((p) => p.reason).map((p) => p.reason as string))];

// ------------------------------------------------------------------ 清單

export interface ScreenOptions {
  checks: string[];
  /** 只看日均成交值達門檻的 */
  liquidOnly: boolean;
  /** 資料不足或不適用的條件是否算通過（預設否：全部通過才列） */
  allowMissing: boolean;
}
export interface Matched { row: VRow; results: CheckResult[] }
export interface ScreenResult {
  matched: Matched[];
  /** 沒有任何一項沒過、只是有資料不足／不適用的家數（allowMissing＝false 時不列入清單） */
  undecided: number;
  /** 有看的家數（非金融、流動性條件內） */
  universe: number;
}

export function runScreen(rows: VRow[], o: ScreenOptions): ScreenResult {
  const checks = o.checks.map(checkById).filter((c): c is CheckDef => !!c);
  const liquidMin = vincentConfig.params.liquidity_min;
  const pool = rows.filter((r) => !r.fin && (!o.liquidOnly || (r.liq !== null && r.liq >= liquidMin)));
  const matched: Matched[] = [];
  let undecided = 0;
  for (const row of pool) {
    if (!checks.length) break;
    const results = checks.map((c) => evalCheck(c, row));
    if (results.some((r) => r.result === 'fail')) continue;
    const open = results.some((r) => r.result !== 'pass');
    if (open) undecided++;
    if (!open || o.allowMissing) matched.push({ row, results });
  }
  return { matched, undecided, universe: pool.length };
}

export const SORTS = [['roic', 'ROIC'], ['gap', '要求和過去的差'], ['growth', '營收成長'], ['liq', '成交值']] as const;
export type SortKey = (typeof SORTS)[number][0];
/** 隱含成長 − 過去營收年化成長（越小＝價格要求的比它做過的少） */
export const expectationGap = (r: VRow): number | null => (r.implied_g === null || r.rev_cagr5 === null ? null : r.implied_g - r.rev_cagr5);

export function sortMatched(list: Matched[], key: SortKey): Matched[] {
  const val = (r: VRow): number | null => (key === 'roic' ? r.roic3 : key === 'gap' ? expectationGap(r) : key === 'growth' ? r.rev_cagr5 : r.liq);
  const dir = key === 'gap' ? 1 : -1;
  return [...list].sort((a, b) => {
    const x = val(a.row), y = val(b.row);
    if (x === null && y === null) return a.row.code.localeCompare(b.row.code);
    if (x === null) return 1;
    if (y === null) return -1;
    return (x - y) * dir || a.row.code.localeCompare(b.row.code);
  });
}
