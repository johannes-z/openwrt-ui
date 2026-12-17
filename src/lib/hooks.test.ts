import { expect, test } from 'bun:test';
import { routePath } from './hooks';

test('routePath takes the path of a hash route and defaults to the overview', () => {
  expect(routePath('#/network/interfaces?edit=wan&tab=dhcp')).toBe('/network/interfaces');
  expect(routePath('#/system')).toBe('/system');
  expect(routePath('')).toBe('/');
  expect(routePath('#')).toBe('/');
});
