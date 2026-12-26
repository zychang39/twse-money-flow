import { describe, expect, it } from 'vitest';
import { type GConfig, type GEvent, type GOut, G_DEFAULT, G_IDLE, blocksScroll, gesture } from './chartGesture';

const HOLD: GConfig = { ...G_DEFAULT, hold: true, range: true };
const NOW: GConfig = { ...G_DEFAULT, hold: false, range: true };
const ev = (type: GEvent['type'], over: Partial<GEvent> = {}): GEvent => ({ type, id: 1, mouse: false, primary: (over.id ?? 1) === 1, pressed: true, x: 100, y: 50, i: Math.round((over.x ?? 100) / 10), ...over });
/** 依序送事件，回傳每一步的結果 */
const run = (c: GConfig, ...es: GEvent[]): GOut[] => { let s = G_IDLE; return es.map((e) => { const o = gesture(s, e, c); s = o.state; return o; }); };

describe('走勢圖手勢（可以左右滑動換股的頁面）', () => {
  it('按住 0.2 秒 → 查價，之後跟著手指、攔住頁面捲動、外層不處理', () => {
    const [d, t, m, u] = run(HOLD, ev('down'), ev('timer'), ev('move', { x: 180 }), ev('up'));
    expect(d).toMatchObject({ timer: 200, state: { mode: 'wait' } });
    expect(d.own).toBeUndefined();
    expect(t).toMatchObject({ scrub: 10, capture: [1] });
    expect(m).toMatchObject({ scrub: 18, own: true });
    expect(blocksScroll(m.state, HOLD, 1)).toBe(true);
    expect(u).toMatchObject({ scrub: null, own: true, state: { mode: 'idle' } });
  });
  it('0.2 秒內先移動超過 8px → 放手給換股或捲動，計時器取消、之後不查價', () => {
    const [, m, t, m2] = run(HOLD, ev('down'), ev('move', { x: 88 }), ev('timer'), ev('move', { x: 20 }));
    expect(m).toMatchObject({ timer: null, state: { mode: 'pass' } });
    for (const o of [m, t, m2]) { expect(o.own).toBeUndefined(); expect(o.scrub).toBeUndefined(); expect(blocksScroll(o.state, HOLD, 1)).toBe(false); }
    expect(run(HOLD, ev('down'), ev('move', { x: 95 }), ev('timer'))[2].scrub).toBe(10); // 手指晃一下還算按住
  });
  it('第一指已經開始滑、第二指才放下 → 改成選區間', () => {
    const o = run(HOLD, ev('down', { x: 300 }), ev('move', { x: 260 }), ev('down', { id: 2, x: 100 }), ev('move', { id: 2, x: 60 }), ev('up', { id: 2 }), ev('move', { x: 200 }));
    expect(o[2]).toMatchObject({ range: [26, 10], capture: [1, 2], own: true, timer: null, scrub: null });
    expect(o[3]).toMatchObject({ range: [26, 6], own: true });
    expect(o[4]).toMatchObject({ release: true, state: { mode: 'pass' } });
    expect(o[5].range).toBeUndefined();
  });
  it('查價中放下第二指 → 選區間；兩指都放開才算一輪結束', () => {
    const o = run(HOLD, ev('down'), ev('timer'), ev('down', { id: 2, x: 200 }), ev('up'), ev('up', { id: 2 }));
    expect(o[2]).toMatchObject({ range: [10, 20], scrub: null });
    expect(o[3].release).toBe(true);
    expect(o[4]).toMatchObject({ state: { mode: 'idle', touches: [] } });
  });
  it('換股接手後第一指在別處放開：下一次按下不會被當成兩指', () => {
    const o = run(HOLD, ev('down'), ev('move', { x: 60 }), ev('down', { id: 7, primary: true }));
    expect(o[2]).toMatchObject({ timer: 200, state: { mode: 'wait', touches: [{ id: 7, i: 10 }] } });
  });
  it('瀏覽器收回手勢（上下捲動）→ 全部取消', () => {
    expect(run(HOLD, ev('down'), ev('cancel'))[1]).toMatchObject({ timer: null, scrub: null, state: { mode: 'idle' } });
  });
});

describe('走勢圖手勢（不換股的頁面）與滑鼠', () => {
  it('一放下就查價；按住不動 0.45 秒後拖曳＝選區間', () => {
    const o = run(NOW, ev('down'), ev('timer'), ev('move', { x: 200 }), ev('up'));
    expect(o[0]).toMatchObject({ scrub: 10, timer: 450, capture: [1] });
    expect(o[1]).toMatchObject({ range: [10, 10], scrub: null, buzz: true });
    expect(o[2]).toMatchObject({ range: [10, 20], own: true });
    expect(o[3]).toMatchObject({ release: true, own: true });
  });
  it('先移動就只查價；關掉區間時兩指也只查價', () => {
    const o = run(NOW, ev('down'), ev('move', { x: 130 }), ev('timer'));
    expect(o[1]).toMatchObject({ scrub: 13, timer: null });
    const off = run({ ...NOW, range: false }, ev('down'), ev('down', { id: 2, x: 200 }));
    expect(off[0].timer).toBeNull();
    expect(off[1].range).toBeUndefined();
  });
  it('滑鼠：移動查價、按住拖曳選區間、放開保留、離開結束', () => {
    const m = (t: GEvent['type'], x: number, pressed = false) => ev(t, { mouse: true, x, pressed });
    const o = run(HOLD, m('move', 50), m('down', 50, true), m('move', 52, true), m('move', 120, true), m('up', 120), m('leave', 200));
    expect(o[0].scrub).toBe(5);
    expect(o[2]).toMatchObject({ scrub: 5 }); // 還在同一個點：不算拖曳
    expect(o[3]).toMatchObject({ range: [5, 12], scrub: null });
    expect(o[4].release).toBe(true);
    expect(o[5]).toMatchObject({ scrub: null });
    expect(o[5].release).toBeUndefined();
  });
  it('沒有資料：什麼都不做', () => { expect(run(HOLD, ev('down', { i: null }))[0]).toEqual({ state: G_IDLE }); });
});
