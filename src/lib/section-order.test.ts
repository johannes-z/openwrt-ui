import { expect, test } from 'bun:test';
import { movedOrder } from './section-order';
import type { Section } from './uci';

const s = (name: string, type: string): Section => ({ '.name': name, '.type': type, '.anonymous': true, '.index': 0 });

test('moves a section among its siblings and returns the changed prefix', () => {
  const [d, a, x, b, c] = [s('d', 'dnsmasq'), s('a', 'host'), s('x', 'dhcp'), s('b', 'host'), s('c', 'host')];
  const all = [d, a, x, b, c];
  const hosts = [a, b, c];
  expect(movedOrder(all, hosts, c, a)).toEqual(['d', 'c', 'x', 'a', 'b']);
  expect(movedOrder(all, hosts, a, b)).toEqual(['d', 'b', 'x', 'a']);
  expect(movedOrder(all, hosts, b, b)).toEqual([]);
});
