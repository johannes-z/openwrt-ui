import { describe, expect, test } from 'bun:test';
import { POINTS, push, seriesStats } from './series';

describe('seriesStats', () => {
  test('reports average and peak', () => {
    expect(seriesStats([1, 5, 3])).toEqual({ average: 3, peak: 5 });
    expect(seriesStats([])).toBeUndefined();
  });

  test('push keeps a bounded window', () => {
    const a: number[] = [];
    for (let i = 0; i < POINTS + 5; i++) push(a, i);
    expect(a.length).toBe(POINTS);
    expect(a[0]).toBe(5);
  });
});
