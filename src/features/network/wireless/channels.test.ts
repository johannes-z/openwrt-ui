import { describe, expect, test } from 'bun:test';
import { channelAxis } from './channels';

describe('channelAxis', () => {
  test('2.4 GHz: one column per channel with room for 20 MHz blocks at the edges', () => {
    const a = channelAxis([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], 2);
    expect(a.pos.get(1)).toBe(2);
    expect(a.pos.get(13)).toBe(14);
    expect(a.columns).toBe(16);
  });

  test('5 GHz: fills channel numbers between 20 MHz channels and squeezes sub-band gaps', () => {
    const a = channelAxis([36, 40, 44, 48, 52, 56, 60, 64, 100], 5);
    expect([36, 37, 38, 39, 40].map((c) => a.pos.get(c))).toEqual([2, 3, 4, 5, 6]);
    expect(a.pos.get(42)).toBe(8);
    expect(a.pos.get(50)).toBe(16);
    const p64 = a.pos.get(64) ?? 0;
    expect(a.pos.get(65)).toBe(p64 + 1);
    expect(a.pos.get(98)).toBe(p64 + 2);
    expect(a.pos.get(100)).toBe(p64 + 4);
    expect(a.gaps).toEqual([p64 + 2]);
  });
});
