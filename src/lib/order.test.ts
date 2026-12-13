import { expect, test } from 'bun:test';
import { sortedInterfaces, sortedZones, sortInterfaces } from './order';
import type { Section } from './uci';

const sec = (type: string, name: string, opts: Record<string, string | string[]>): Section => ({
  '.type': type,
  '.name': name,
  '.anonymous': false,
  '.index': 0,
  ...opts,
});

const network = [
  sec('interface', 'wan', { proto: 'dhcp', device: 'eth1' }),
  sec('interface', 'guest', { proto: 'static', ipaddr: '192.168.255.1', netmask: '255.255.255.0' }),
  sec('interface', 'wan6', { proto: 'dhcpv6', device: 'eth1' }),
  sec('interface', 'lan', { proto: 'static', ipaddr: '192.168.1.1', netmask: '255.255.255.0' }),
  sec('interface', 'iot', { proto: 'static', ipaddr: ['192.168.2.1/24'] }),
  sec('interface', 'infra', { proto: 'static', ipaddr: '192.168.0.1', netmask: '255.255.255.0' }),
  sec('interface', 'vpn', { proto: 'none' }),
];
const firewall = [
  sec('zone', 'z_wan', { name: 'wan', network: ['wan', 'wan6'], masq: '1' }),
  sec('zone', 'z_guest', { name: 'guest', network: ['guest'] }),
  sec('zone', 'z_lan', { name: 'lan', network: ['lan', 'infra', 'iot'] }),
];

test('sorts internal interfaces by subnet, then unaddressed ones, then uplinks', () => {
  const names = sortInterfaces(network, (s) => s['.name'], network, firewall).map((s) => s['.name']);
  expect(names).toEqual(['infra', 'lan', 'iot', 'guest', 'vpn', 'wan', 'wan6']);
});

test('lists configured interfaces in display order without loopback or other section types', () => {
  const withExtras = [
    ...network,
    sec('interface', 'loopback', { proto: 'static', ipaddr: '127.0.0.1' }),
    sec('device', 'br_lan', { name: 'br-lan' }),
  ];
  expect(sortedInterfaces(withExtras, firewall).map((s) => s['.name'])).toEqual([
    'infra',
    'lan',
    'iot',
    'guest',
    'vpn',
    'wan',
    'wan6',
  ]);
});

test('compares addresses numerically, not as text', () => {
  const net = [
    sec('interface', 'b', { proto: 'static', ipaddr: '192.168.10.1/24' }),
    sec('interface', 'a', { proto: 'static', ipaddr: '192.168.9.1/24' }),
  ];
  expect(sortInterfaces(net, (s) => s['.name'], net, []).map((s) => s['.name'])).toEqual(['a', 'b']);
});

test('orders zones by their lowest subnet, masquerading zones last', () => {
  expect(sortedZones(network, firewall).map((z) => z.name)).toEqual(['lan', 'guest', 'wan']);
});
