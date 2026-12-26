/** 研究地圖（2026-12-27，M8）：每研究完一家公司（確認過假設），點亮它的類股。純函式，可測。只跟研究有關，和交易、賺賠無關。 */
import type { Tailwind, WindState } from '../data/types';
import type { DeskState } from './desk/state';
import type { ResearchState } from './research/state';
import { type TagRow, sectorEff } from './tailwind';

export interface MapCell { key: string; short: string; state: WindState | null; codes: string[] }
/** 格子裡最多兩個字 */
const SHORT: Record<string, string> = {
  其他電子: '他電', 其他: '其他', 居家生活: '居家', 建材營造: '營造', 數位雲端: '雲端', 油電燃氣: '油電', 玻璃陶瓷: '玻陶', 生技醫療: '生技', 紡織纖維: '紡織', 綠能環保: '綠能', 觀光餐旅: '觀光',
  貿易百貨: '百貨', 資訊服務: '資服', 通信網路: '通信', 運動休閒: '運動', 金融保險: '金融', 電器電纜: '電纜', 電子通路: '通路', 電子零組件: '零件', 電機機械: '機械', 電腦及週邊設備: '電腦',
  半導體: '半導', 汽車: '汽車', 文化創意: '文創', 農業科技: '農科',
};
export const shortName = (key: string): string => SHORT[key] ?? key.slice(0, 2);

/** 研究完的公司：研究桌確認過假設的，加上診斷卡已經確認推翻條件的 */
export const studied = (desk: DeskState, research: ResearchState): string[] => [...new Set([
  ...desk.items.filter((x) => x.confirmed).map((x) => x.code), ...Object.entries(research.cards).filter(([, c]) => c.breaker?.confirmedAt).map(([code]) => code)])];

export function mapCells(tw: Tailwind, tags: TagRow[], codes: string[]): MapCell[] {
  const sector = new Map(tags.map((t) => [t.code, t.sector] as const));
  return tw.sectors.map((s) => ({ key: s.key, short: shortName(s.key), state: sectorEff(s), codes: codes.filter((c) => sector.get(c) === s.key) }));
}
export const litCount = (cells: MapCell[]): number => cells.filter((c) => c.codes.length).length;
