/**
 * 兩頁合成一頁的分頁（2026-12-27，M9）：標題與分頁列共用，各自的網址不變（書籤、外部連結照樣到得了）。
 * 選股：選股｜策略庫；融資與處置：融資（增減排行）｜處置（處置與注意）。
 */
import type { ComponentChildren } from 'preact';
import { navigate } from '../router';
import { PageTitle, Seg } from './ui';
import '../styles/explore.css';

const PAIRS = {
  screen: { title: '選股', tabs: [['/explore/screener', '選股'], ['/explore/strategies', '策略庫']] },
  risk: { title: '融資與處置', tabs: [['/explore/margin', '融資'], ['/explore/disposition', '處置']] },
} as const;

export function PairHead({ pair, path, sub }: { pair: keyof typeof PAIRS; path: string; sub?: ComponentChildren }) {
  const p = PAIRS[pair];
  // 分頁放在標題右邊，不多佔一列（選股第一個畫面要看得到至少 4 檔）
  return (
    <PageTitle title={p.title} sub={sub} aside={
      <div class="pair-tabs"><Seg options={p.tabs as readonly (readonly [string, string])[]} value={path} onChange={(v) => navigate(v, true, 'none')} label={`${p.title}的分頁`} small testid={`pair-${pair}`} /></div>} />
  );
}
