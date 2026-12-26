/**
 * 公司研究的警訊（2026-12-27，M2；METHODOLOGY §4.21）：讀 company/flags.json（判定在 pipeline/derive/company.py，這裡不重算），
 * 配上 config/company.yml 的名稱與門檻寫成文字。亮了代表「先查這件事」，不代表公司有問題。
 */
import cfg from '../../../../config/company.yml';
import { fmtNum } from '../format';

type SigKind = 'pct' | 'x' | 'pp' | 'yi' | 'yi_m' | 'flag';
export interface SignalDef { id: string; name: string; op: '<' | '<=' | '>' | '>=' | 'abs>=' | 'is'; value: number; kind: SigKind; weight: number }
export interface CaseDef { id: string; name: string; ask: string; signals: SignalDef[] }
export const COMPANY = cfg as unknown as { warn: CaseDef[]; lean: CaseDef[]; unknown: string[] };

export interface FlagsFile {
  date: string; columns: string[]; signals: string[]; rows: unknown[][]; reasons: string[]; asof: string[];
  count: { warn: Record<string, number>; lean: Record<string, number> }; total: number;
}
export interface Signal { def: SignalDef; value: number | null; hit: boolean; why: string | null; asof: string | null }
export interface Case { def: CaseDef; /** true 亮、false 沒亮、null 資料不足 */ on: boolean | null; signals: Signal[] }
export interface CompanyFlags { code: string; warn: Case[]; lean: Case[] }

export function isHit(def: SignalDef, v: number | null): boolean {
  if (v === null) return false;
  switch (def.op) {
    case '<': return v < def.value;
    case '<=': return v <= def.value;
    case '>': return v > def.value;
    case '>=': return v >= def.value;
    case 'abs>=': return Math.abs(v) >= def.value;
    default: return v === def.value;
  }
}

export function decodeFlags(f: FlagsFile | null | undefined): Map<string, CompanyFlags> {
  const out = new Map<string, CompanyFlags>();
  if (!f) return out;
  const at = Object.fromEntries(f.columns.map((c, i) => [c, i]));
  const sig = new Map(f.signals.map((s, i) => [s, i]));
  for (const r of f.rows) {
    const code = String(r[at.code]);
    const v = r[at.v] as (number | null)[]; const why = r[at.why] as Record<string, number>; const asof = r[at.asof] as (number | null)[];
    const build = (defs: CaseDef[], on: string[], na: string[]): Case[] => defs.map((def) => ({
      def, on: on.includes(def.id) ? true : na.includes(def.id) ? null : false,
      signals: def.signals.map((s) => {
        const i = sig.get(s.id) ?? -1;
        const value = v[i] ?? null;
        const w = why[String(i)]; const d = asof[i];
        return { def: s, value, hit: isHit(s, value), why: value === null ? (w === undefined ? '資料不足' : f.reasons[w]) : null, asof: d === null || d === undefined ? null : f.asof[d] };
      }),
    }));
    out.set(code, { code, warn: build(COMPANY.warn, r[at.warn] as string[], r[at.warnNa] as string[]), lean: build(COMPANY.lean, r[at.lean] as string[], r[at.leanNa] as string[]) });
  }
  return out;
}

const sign = (v: number, d: number) => `${v < 0 ? '−' : ''}${fmtNum(Math.abs(v), d)}`;
export function fmtSignal(v: number, kind: SigKind): string {
  if (kind === 'pct') return `${sign(v * 100, Math.abs(v) < 0.1 ? 1 : 0)}%`;
  if (kind === 'pp') return `${v >= 0 ? '+' : '−'}${fmtNum(Math.abs(v * 100), 1)} 個百分點`;
  if (kind === 'x') return `${sign(v, 1)} 倍`;
  if (kind === 'yi') return `${sign(v / 1e8, v < 1e9 ? 2 : 0)} 億`;
  if (kind === 'yi_m') return `${sign(v / 100, 0)} 億`;
  return v === 1 ? '是' : '否';
}
const OP: Record<SignalDef['op'], string> = { '<': '低於', '<=': '不超過', '>': '高於', '>=': '達到', 'abs>=': '差距達到', is: '' };
/** 「−5.0 個百分點（門檻 不超過 −3.0）」；沒有數字寫原因 */
export function signalText(s: Signal): string {
  if (s.value === null) return s.why ?? '資料不足';
  const now = fmtSignal(s.value, s.def.kind);
  if (s.def.op === 'is') return now;
  return `${now}（門檻：${OP[s.def.op]} ${fmtSignal(s.def.value, s.def.kind)}）`;
}

export interface FlagSummary { on: Case[]; na: Case[]; text: string }
/** 警訊的摘要：亮幾個、哪幾個資料不足 */
export function warnSummary(c: CompanyFlags | undefined): FlagSummary {
  if (!c) return { on: [], na: [], text: '沒有這家公司的警訊資料' };
  const on = c.warn.filter((x) => x.on); const na = c.warn.filter((x) => x.on === null);
  const head = on.length ? `亮了 ${on.length} 個` : na.length ? '目前沒有亮' : '六種都沒有亮';
  return { on, na, text: na.length ? `${head}・${na.length} 種資料不足` : head };
}
