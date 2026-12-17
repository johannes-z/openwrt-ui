import { describe, expect, test } from 'bun:test';
import type { IfaceStatus } from '../../lib/device';
import { interfaceFor, parseNeighbours, parseRoutes, parseRtTables, parseRules } from './iproute';

describe('parseRtTables', () => {
  test('reads id/name pairs and skips comments and table 0', () => {
    expect(parseRtTables('#\n# reserved values\n#\n128\tprelocal\n255\tlocal\n0\tunspec\n100 vpn\n')).toEqual([
      { id: 128, name: 'prelocal' },
      { id: 255, name: 'local' },
      { id: 100, name: 'vpn' },
    ]);
  });
});

describe('parseRoutes', () => {
  test('keeps unicast routes of all tables with their attributes', () => {
    const out = [
      'default via 203.0.113.1 dev wan proto static src 203.0.113.57',
      '10.8.0.0/24 via 10.0.0.1 dev wg0 table 100 proto static metric 5 onlink',
      'local 192.168.1.1 dev br-lan table local proto kernel scope host src 192.168.1.1',
      'broadcast 192.168.1.255 dev br-lan table local proto kernel scope link src 192.168.1.1',
      'unreachable 10.9.0.0/16 proto static',
    ].join('\n');
    expect(parseRoutes(out, false)).toEqual([
      {
        type: 'unicast',
        target: '0.0.0.0/0',
        dev: 'wan',
        via: '203.0.113.1',
        src: '203.0.113.57',
        metric: '0',
        table: 'main',
        proto: 'static',
      },
      {
        type: 'unicast',
        target: '10.8.0.0/24',
        dev: 'wg0',
        via: '10.0.0.1',
        src: undefined,
        metric: '5',
        table: '100',
        proto: 'static',
      },
    ]);
  });

  test('reads IPv6 source-specific defaults and drops link-local and multicast', () => {
    const r = parseRoutes(
      'default from 2001:db8::/56 via fe80::1 dev wan proto static metric 512 pref medium\nfe80::/64 dev br-lan proto kernel metric 256 pref medium\nmulticast ff00::/8 dev br-lan table local proto kernel metric 256 pref medium\n',
      true,
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ target: '::/0', src: '2001:db8::/56', via: 'fe80::1', metric: '512' });
  });
});

describe('parseNeighbours', () => {
  test('skips entries without MAC and link-local addresses', () => {
    expect(
      parseNeighbours(
        '192.168.1.20 dev br-lan lladdr 3C:7C:3F:1A:22:01 REACHABLE\n192.168.1.250 dev br-lan  FAILED\nfe80::1 dev wan lladdr 00:00:5e:00:01:01 router REACHABLE\n2001:db8::1 dev wan lladdr 00:00:5e:00:01:01 router STALE\n',
      ),
    ).toEqual([
      { ip: '192.168.1.20', mac: '3c:7c:3f:1a:22:01', dev: 'br-lan', state: 'REACHABLE', router: false },
      { ip: '2001:db8::1', mac: '00:00:5e:00:01:01', dev: 'wan', state: 'STALE', router: true },
    ]);
  });
});

describe('parseRules', () => {
  test('splits priority and selector', () => {
    expect(parseRules('0:\tfrom all lookup local\n32766:\tfrom all lookup main\n')).toEqual([
      { priority: '0', rule: 'from all lookup local' },
      { priority: '32766', rule: 'from all lookup main' },
    ]);
  });
});

describe('interfaceFor', () => {
  const ifaces: IfaceStatus[] = [
    {
      interface: 'lan',
      up: true,
      proto: 'static',
      l3_device: 'br-lan',
      'ipv4-address': [{ address: '192.168.1.1', mask: 24 }],
      'ipv6-prefix-assignment': [{ address: '2001:db8:0:10::', mask: 64 }],
    },
    {
      interface: 'wan',
      up: true,
      proto: 'dhcp',
      l3_device: 'wan',
      'ipv4-address': [{ address: '203.0.113.57', mask: 24 }],
      route: [{ target: '0.0.0.0', mask: 0, nexthop: '203.0.113.1' }],
    },
  ];
  test('matches by device and the most specific prefix', () => {
    expect(interfaceFor(ifaces, 'br-lan', '192.168.1.20', 32, false)).toBe('lan');
    expect(interfaceFor(ifaces, 'wan', '8.8.8.8', 32, false)).toBe('wan');
    expect(interfaceFor(ifaces, 'br-lan', '2001:db8:0:10::5', 128, true)).toBe('lan');
    expect(interfaceFor(ifaces, 'br-lan', '10.0.0.1', 32, false)).toBeUndefined();
  });
});
