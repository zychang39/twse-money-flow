import { describe, expect, it } from 'vitest';
import { damp, lockOf, settleMs, springCss, stepOf, velocity } from './swipe';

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
  it('放開到定位最長 360 毫秒；彈簧從手指的速度接下去、不衝過頭、停在終點', () => {
    expect([settleMs(0, 390), settleMs(390, 390), settleMs(900, 390)]).toEqual([260, 360, 360]);
    const pts = (v: number) => springCss(300, v, 340).slice(7, -1).split(', ').map(Number);
    for (const v of [-2, 0, 0.5, 1.5, 5]) { const p = pts(v); expect([p[0], p[p.length - 1]]).toEqual([0, 1]); expect(Math.max(...p)).toBeLessThanOrEqual(1.0001); }
    expect(pts(1.5)[1]).toBeGreaterThan(pts(0)[1]); // 滑得快，一開始就走得多
    // 第一小段不比手指慢（1.2 px/ms），也不會突然彈出去
    const first = (pts(1.2)[1] * 300) / (340 / 24);
    expect(first).toBeGreaterThan(1.2); expect(first).toBeLessThan(2);
  });
  it('還在定位途中又快滑：看手指的方向，不看整頁還偏哪一邊', () => {
    const has = { prev: true, next: true };
    expect(stepOf(-80, -1, 390, has, undefined, 20)).toBe(1);
    expect(stepOf(0, 0, 390, has, undefined, 90)).toBe(0);
    expect(stepOf(0, 0, 390, has, undefined, 200)).toBe(-1);
  });
});
