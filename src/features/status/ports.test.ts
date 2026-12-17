import { describe, expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import { boardPorts, formatLink, parseLink, portNetworks, pseSummary } from './ports';

let idx = 0;
const sec = (type: string, name: string, o: Record<string, string | string[]>): Section => ({
  '.name': name,
  '.type': type,
  '.anonymous': false,
  '.index': idx++,
  ...o,
});

describe('boardPorts', () => {
  test('lists DSA ports per role in natural order', () => {
    expect(
      boardPorts({ network: { lan: { ports: ['lan10', 'lan2', 'lan1'] }, wan: { device: 'wan', ports: undefined } } }),
    ).toEqual([
      { role: 'lan', device: 'lan1' },
      { role: 'lan', device: 'lan2' },
      { role: 'lan', device: 'lan10' },
      { role: 'wan', device: 'wan' },
    ]);
  });

  test('ignores malformed board.json', () => {
    expect(boardPorts(null)).toEqual([]);
    expect(boardPorts({ network: { lan: { ports: [1] } } })).toEqual([]);
  });
});

describe('portNetworks', () => {
  test('resolves plain bridges and direct devices', () => {
    const m = portNetworks([
      sec('device', 'd1', { name: 'br-lan', type: 'bridge', ports: ['lan1', 'lan2'] }),
      sec('interface', 'lan', { device: 'br-lan' }),
      sec('interface', 'wan', { device: 'wan' }),
      sec('interface', 'wan6', { device: 'wan' }),
    ]);
    expect(m.get('lan1')).toEqual(['lan']);
    expect(m.get('wan')).toEqual(['wan', 'wan6']);
  });

  test('follows VLAN-filtering bridges to the member ports of each VLAN', () => {
    const m = portNetworks([
      sec('device', 'd1', { name: 'br-lan', type: 'bridge', ports: ['lan1', 'lan2', 'lan3'] }),
      sec('bridge-vlan', 'v1', { device: 'br-lan', vlan: '1', ports: ['lan1:u*', 'lan2'] }),
      sec('bridge-vlan', 'v3', { device: 'br-lan', vlan: '3', ports: ['lan2:t', 'lan3'] }),
      sec('interface', 'lan', { device: 'br-lan.1' }),
      sec('interface', 'iot', { device: 'br-lan.3' }),
    ]);
    expect(m.get('lan1')).toEqual(['lan']);
    expect(m.get('lan2')).toEqual(['lan', 'iot']);
    expect(m.get('lan3')).toEqual(['iot']);
  });

  test('maps 802.1q devices and implicit VLANs to their parent', () => {
    const m = portNetworks([
      sec('device', 'd1', { name: 'vl7', type: '8021q', ifname: 'wan', vid: '7' }),
      sec('interface', 'wan', { device: 'vl7' }),
      sec('interface', 'mgmt', { device: 'lan4.10' }),
    ]);
    expect(m.get('wan')).toEqual(['wan']);
    expect(m.get('lan4')).toEqual(['mgmt']);
  });
});

describe('link and PoE formatting', () => {
  test('formats netifd speeds', () => {
    expect(parseLink('-1F')).toBeUndefined();
    expect(formatLink(parseLink('100H') ?? { speed: 0, duplex: 'full' })).toBe('100 M (H)');
    expect(formatLink({ speed: 1000, duplex: 'full' })).toBe('1 GbE');
    expect(formatLink({ speed: 2500, duplex: 'full' })).toBe('2.5 GbE');
  });

  test('summarizes PSE state', () => {
    expect(pseSummary({ 'c33-power-status': 'delivering', 'c33-actual-power': 15400 })?.label).toBe('PoE 15.4 W');
    expect(pseSummary({ 'podl-power-status': 'fault' })?.tone).toBe('bad');
    expect(pseSummary(undefined)).toBeUndefined();
  });
});
