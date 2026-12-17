import { expect, test } from 'bun:test';
import { parseFeatures } from '../../lib/features';
import type { Section } from '../../lib/uci';
import { instanceLabel, leaseFiles, roles } from './daemons';

const sec = (type: string, name: string, opts: Record<string, string> = {}, anonymous = false): Section => ({
  '.type': type,
  '.name': name,
  '.anonymous': anonymous,
  '.index': 0,
  ...opts,
});

const both = parseFeatures({ dnsmasq: 'IPv6 DHCP DHCPv6 no-DNSSEC', odhcpd: 'dhcpv4', odhcpd_bin: true });
const lan = sec('dhcp', 'lan', { interface: 'lan', dhcpv4: 'server', dhcpv6: 'server' });

test('dnsmasq serves DHCPv4 and odhcpd DHCPv6 by default', () => {
  const r = roles(both, [sec('odhcpd', 'odhcpd', { maindhcp: '0' }), lan]);
  expect([r.v4, r.v6, r.dnsmasqDhcp, r.odhcpdV4, r.odhcpdV6]).toEqual(['dnsmasq', 'odhcpd', true, false, true]);
});

test('maindhcp moves DHCPv4 to odhcpd when it supports it', () => {
  const dhcp = [sec('odhcpd', 'odhcpd', { maindhcp: '1' }), lan];
  expect(roles(both, dhcp).v4).toBe('odhcpd');
  expect(roles(both, dhcp).dnsmasqDhcp).toBe(false);
  expect(roles(parseFeatures({ dnsmasq: 'DHCP', odhcpd_bin: true }), dhcp).v4).toBeUndefined();
});

test('dnsmasq serves DHCPv6 only without odhcpd', () => {
  expect(roles(parseFeatures({ dnsmasq: 'DHCP DHCPv6' }), []).v6).toBe('dnsmasq');
  expect(roles(parseFeatures({ dnsmasq: 'DHCP no-DHCPv6' }), []).v6).toBeUndefined();
});

test('labels instances and collects their lease files', () => {
  const all = [
    sec('dnsmasq', 'cfg01411c', {}, true),
    sec('dnsmasq', 'cfg02411c', { leasefile: '/tmp/dhcp.leases.b' }, true),
    sec('dnsmasq', 'guest', { leasefile: '/tmp/dhcp.leases' }),
  ];
  expect(all.map((s) => instanceLabel(s, all))).toEqual([
    'Default instance',
    'Unnamed instance #2',
    'Instance "guest"',
  ]);
  expect(leaseFiles(all)).toEqual(['/tmp/dhcp.leases', '/tmp/dhcp.leases.b']);
});
