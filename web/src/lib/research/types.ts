/**
 * 研究流程第一階段的資料契約（pipeline → 前端）。pipeline 端的產生程式：pipeline/derive/research.py、pipeline/derive/tailwind.py。
 * 金額單位：百萬元（個股檔自己寫明 unit）；報酬與比率一律小數（0.2＝20%），另有註明者除外。
 * 沒有資料一律是 null（畫面寫「資料不足」並說明缺哪一項）；pipeline 不補估計值。
 */
import type { StyleKey, WindState } from '../../data/types';
import type { QmvRaw } from './score';
import type { WindCheck } from './wind';

// 檔案格式由 schema/data.json 產生（data/schema.gen.ts）
export type { ResearchMetrics, ResearchStock, WindSnapshot } from '../../data/schema.gen';

export interface MetricRow extends QmvRaw {
  code: string; sector: string | null; fin: boolean; period: string | null; fy: number | null;
  baskets: StyleKey[]; basket_pct: Partial<Record<StyleKey, number | null>>;
  /** 本益比的歷史有幾年（不滿 5 年就沒有 5 年中位數） */
  peYears?: number | null;
}

/** attribution/tailwind.json 擴充（2026-12；R1）。既有欄位不變，下列是新增的。 */
export interface WindExtra {
  /** 本月快照日（每月第一個交易日）；主要數字與狀態都以這一天為準 */
  snapshot_date: string;
  /** 最新交易日（資料每日算，狀態以月為單位） */
  live_date: string;
}

export interface WindThermoExtra {
  /** 只用規則初判（沒有做穩健性檢查）的狀態 */
  raw_state: WindState | null;
  /** 穩健性檢查的三次重算 */
  checks: WindCheck[];
  /** 最後的狀態為什麼跟初判不同：margin＝差距在誤差內、disagree＝兩把溫度計不一致 */
  why: 'margin' | 'disagree' | null;
  /** 相對強勢但絕對為負 */
  rel_strong: boolean;
}

/** 風格的第二個溫度計：特徵籃子（延伸做法） */
export interface StyleBasket { r: Record<string, number | null>; state: WindState | null; n: number; rule: string }
/** 風格 ETF 的說明（config/ui.yml；摘要自己寫） */
export interface StyleEtfInfo { index: string | null; rule: string | null; listed: string | null; mix: string | null }
