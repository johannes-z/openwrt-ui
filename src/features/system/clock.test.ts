import { expect, test } from 'bun:test';
import { formatRouterTime, localToEpoch } from './clock';

const utc = (s: string) => Date.parse(`${s}Z`) / 1000;

test('converts local wall-clock time to the UTC instant, including DST', () => {
  expect(localToEpoch(utc('2026-01-15T13:00:00'), 'Europe/Vienna')).toBe(utc('2026-01-15T12:00:00'));
  expect(localToEpoch(utc('2026-07-15T14:00:00'), 'Europe/Vienna')).toBe(utc('2026-07-15T12:00:00'));
  expect(localToEpoch(utc('2026-07-15T14:00:00'), 'UTC')).toBe(utc('2026-07-15T14:00:00'));
  expect(localToEpoch(utc('2026-07-15T14:00:00'), 'Not/AZone')).toBe(utc('2026-07-15T14:00:00'));
});

test('shows the router wall-clock time with the chosen hour cycle', () => {
  const t = utc('2026-07-15T14:05:00');
  expect(formatRouterTime(t, 'Europe/Vienna', false, 'h23')).toContain('14:05');
  expect(formatRouterTime(t, 'Europe/Vienna', false, 'h12')).toMatch(/2:05/);
  expect(formatRouterTime(t, 'Not/AZone', false, '')).toContain('2026');
});
