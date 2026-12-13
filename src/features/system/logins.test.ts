import { expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import { isLastAdmin, roleOf, usesSystemPassword } from './logins';

const login = (name: string, opts: Record<string, string | string[]>): Section => ({
  '.type': 'login',
  '.name': name,
  '.anonymous': true,
  '.index': 0,
  ...opts,
});

test('derives roles from rpcd login ACL lists', () => {
  const root = login('a', { username: 'root', password: '$p$root', read: ['*'], write: ['*'] });
  const viewer = login('b', { username: 'monitor', password: '$1$x$y', read: ['openwrt-ui-view'] });
  const odd = login('c', { username: 'odd', read: ['luci-mod-status'] });
  expect([roleOf(root), roleOf(viewer), roleOf(odd)]).toEqual(['admin', 'viewer', 'custom']);
  expect(usesSystemPassword(root)).toBe(true);
  expect(usesSystemPassword(viewer)).toBe(false);
  expect(isLastAdmin([root, viewer], root)).toBe(true);
  expect(isLastAdmin([root, viewer], viewer)).toBe(false);
});
