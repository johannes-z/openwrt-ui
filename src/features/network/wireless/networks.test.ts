import { describe, expect, test } from 'bun:test';
import type { Section } from '../../../lib/uci';
import { networkChanges } from './networks';

const sec = (type: string, name: string, o: Record<string, string> = {}, index = 0): Section => ({
  '.type': type,
  '.name': name,
  '.anonymous': false,
  '.index': index,
  ...o,
});

describe('networkChanges', () => {
  const network = [
    sec('device', 'cfg1', { name: 'br-lan', type: 'bridge' }),
    sec('device', 'cfg2', { name: 'br-lan.10', type: '8021q', ifname: 'br-lan' }),
    sec('interface', 'lan', { device: 'br-lan' }),
    sec('interface', 'iot', { device: 'br-lan.10' }),
    sec('interface', 'wan', { device: 'eth1' }),
    sec('interface', 'guest', { proto: 'static' }),
  ];

  test('creates missing networks and turns non-bridge ones into bridges', () => {
    expect(networkChanges(network, ['lan', 'iot', 'wan', 'guest', 'new1'])).toEqual({
      create: ['new1'],
      bridge: ['wan'],
    });
  });
});
