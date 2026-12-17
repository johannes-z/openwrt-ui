import { expect, test } from 'bun:test';
import { zones } from './zoneinfo';

test('expands to every zone with its rule, sorted by name', () => {
  expect(zones).toHaveLength(445);
  expect(zones.find(([z]) => z === 'Europe/Vienna')?.[1]).toBe('CET-1CEST,M3.5.0,M10.5.0/3');
  expect(zones.find(([z]) => z === 'Africa/Abidjan')?.[1]).toBe('GMT0');
  expect(zones.every(([z], i) => i === 0 || (zones[i - 1]?.[0] ?? '') < z)).toBe(true);
});
