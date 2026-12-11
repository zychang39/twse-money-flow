/**
 * 研究流程第一階段的資料契約（pipeline → 前端）。pipeline 端的產生程式：pipeline/derive/research.py、pipeline/derive/tailwind.py。
 * 金額單位：百萬元（個股檔自己寫明 unit）；報酬與比率一律小數（0.2＝20%），另有註明者除外。
 * 沒有資料一律是 null（畫面寫「資料不足」並說明缺哪一項）；pipeline 不補估計值。
 */
import type { StyleKey, WindState } from '../../data/types';
import type { FinYear, Peer } from './roic';
import type { QmvRaw } from './score';
import type { WindCheck } from './wind';

/** research/metrics.json：全市場每檔的 QMV 原始數字（八個原始數字＋備註用的幾個）與特徵籃子歸屬 */
export interface ResearchMetrics {
  /** 價格類數字的資料日 */
  date: string;
  /** 各欄位名稱（rows 的順序）；前端用 columns 找位置，不寫死 */
  columns: string[];
  /**
   * 每列：code、sector（類股，與 attribution/tags.json 相同）、fin（金融保險：不進 QMV）、period（財報期別，例 "2026Q3"）、
   * fy（最新會計年度）、QmvRaw 的各欄（roic3、roicLast、gmSd、ndEbitda、rel12、abs12、rel6、pe、peMed5、fcfYield、capexRev、capexRevMed5、sectorRel12）、
   * baskets（落在哪幾個特徵籃子：StyleKey[]）、basket_pct（各特徵在樣本內的百分位 0–100，越高越屬於；不在樣本內為 null）
   */
  rows: unknown[][];
  /** 每個指標有數字的檔數（覆蓋率；資料健康頁與 PR 用） */
  coverage: Record<string, number>;
  /** 普通股總檔數（覆蓋率的分母） */
  total: number;
  /** 各指標的資料來源與期別說明（畫面可以追到來源） */
  sources: Record<string, string>;
}

export interface MetricRow extends QmvRaw {
  code: string; sector: string | null; fin: boolean; period: string | null; fy: number | null;
  baskets: StyleKey[]; basket_pct: Partial<Record<StyleKey, number | null>>;
  /** 本益比的歷史有幾年（不滿 5 年就沒有 5 年中位數） */
  peYears?: number | null;
}

/** research/{code}.json：診斷卡用的年度科目、近四季、價格與同業（同業以同一口徑算好） */
export interface ResearchStock {
  code: string;
  /** ok＝有年度科目；fin＝金融保險（不適用，畫面直接寫原因）；none＝沒有完整財報資料 */
  status: 'ok' | 'fin' | 'none';
  unit: string;
  /** 年度科目，由舊到新，最多 11 年（最早一年只當年初投入資本） */
  years: FinYear[];
  /** 近四季（TTM）與最新一季的資產負債表 */
  ttm: {
    period: string; rev: number | null; oi: number | null; ebitda: number | null; ocf: number | null; capex: number | null; eps: number | null;
    cash: number | null; fin_cur: number | null; debt: number | null; lease: number | null; equity: number | null;
  } | null;
  /** 市值（百萬元）與資料日 */
  mcap: number | null; price_date: string | null;
  /** 近一年每週收盤（還原價；小圖用） */
  price_1y: (number | null)[];
  /** 同業籃子：level＝fine（細族群）或 official（細族群不足 5 家，往上一層補）；rows 含自己 */
  peers: { gid: string | null; name: string | null; level: 'fine' | 'official' | 'none'; note: string | null; rows: Peer[] } | null;
  /** 哪些科目在這一檔抓不到（附註類：ppe_gross、acc_dep、cip；主表沒有單獨列的 goodwill…） */
  missing: string[];
  /** 資料來源與最新期別 */
  source: { name: string; period: string | null; fetched: string | null };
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

/** 月快照（每月第一個交易日）：大盤的 12 個月報酬、每一類的兩個數字與狀態 */
export interface WindSnapshot {
  date: string;
  market: number | null;
  styles: Record<string, { r: number | null; state: WindState | null; basket: number | null }>;
  sectors: Record<string, { r: number | null; ex: number | null; state: WindState | null; led: boolean }>;
}
