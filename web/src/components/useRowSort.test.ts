import { describe, expect, it } from 'vitest';
import { nearestGap } from './PlaceLine';
import { dropIndex } from './useRowSort';

describe('拖到第幾個位置', () => {
  const b = [60, 60, 90, 60].map((height, i, a) => ({ height, top: a.slice(0, i).reduce((x, y) => x + y, 0) })); // 第三列副標換行，比較高
  it('中線越過別人的中線才換；列高不同也對', () => {
    expect([dropIndex(b, 0, 0), dropIndex(b, 0, 50), dropIndex(b, 0, 70), dropIndex(b, 0, 500)]).toEqual([0, 0, 1, 3]);
    expect([dropIndex(b, 1, -60), dropIndex(b, 2, 75)]).toEqual([0, 3]); // 中線剛好對齊也算
    expect([dropIndex(b, 3, -60), dropIndex(b, 3, -80), dropIndex(b, 3, -500)]).toEqual([3, 2, 0]);
  });
  it('線停在最近的縫', () => { expect([-5, 29, 31, 170, 999].map((y) => nearestGap([0, 60, 120, 210, 270], y))).toEqual([0, 0, 1, 3, 4]); });
});
