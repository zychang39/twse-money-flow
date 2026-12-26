import { describe, expect, it } from 'vitest';
import { damp, lockOf, settleMs, stepOf, velocity } from './swipe';

const both = { prev: true, next: true };
describe('左右滑動換一家', () => {
  it('慢慢上下捲、斜著滑都不算；明顯往左右才算', () => {
    expect(lockOf(4, 3)).toBeNull();
    expect(lockOf(3, 40)).toBe('v');
    expect(lockOf(20, 18)).toBeNull(); // 斜的：還不判斷
    expect(lockOf(20, 25)).toBe('v');
    expect(lockOf(-30, 8)).toBe('h');
  });
  it('拖過 28% 或快滑就換；拖出去又往回甩、停住再放開都彈回', () => {
    expect(stepOf(-120, 0, 390, both)).toBe(1);
    expect(stepOf(120, 0, 390, both)).toBe(-1);
    expect(stepOf(-60, 0, 390, both)).toBe(0);
    expect(stepOf(-60, -0.8, 390, both)).toBe(1);
    expect(stepOf(-15, -2, 390, both)).toBe(0);
    expect(stepOf(-200, 0.8, 390, both)).toBe(0);
    expect(stepOf(-200, 0, 390, { prev: true, next: false })).toBe(0);
    expect([stepOf(-60, 0, 390, both, 40), stepOf(-30, 0, 390, both, 40)]).toEqual([1, 0]); // 頂列那一段
    expect(damp(-100, { prev: true, next: false })).toBe(-30);
    expect(damp(-100, both)).toBe(-100);
  });
  it('速度只看最後 0.1 秒', () => {
    expect(velocity([[0, 0], [50, 100], [100, 200]], 100)).toBe(2);
    expect(velocity([[0, 0], [50, 100], [100, 200]], 400)).toBe(0);
  });
  it('放開到定位不超過 220 毫秒', () => { expect([settleMs(0, 390), settleMs(390, 390), settleMs(900, 390)]).toEqual([130, 220, 220]); });
});
