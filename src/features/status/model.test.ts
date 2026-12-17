import type { IfaceStatus } from '../../lib/device';
import { describe, expect, test } from 'bun:test';
import { leaseRemaining, upstreamAddrs, upstreamDns, upstreamGateway, upstreams } from './model';

const wan: IfaceStatus = {
  interface: 'wan',
  up: true,
  uptime: 5000,
  proto: 'dhcp',
  l3_device: 'wan',
  'ipv4-address': [{ address: '203.0.113.57', mask: 24 }],
  route: [{ target: '0.0.0.0', mask: 0, nexthop: '203.0.113.1' }],
  'dns-server': ['1.1.1.1', '2606:4700::1111'],
  data: { leasetime: 3600 },
};
const wan6: IfaceStatus = {
  interface: 'wan6',
  up: true,
  proto: 'dhcpv6',
  route: [{ target: '::', mask: 0, nexthop: 'fe80::1' }],
  'ipv6-address': [{ address: '2001:db8::57', mask: 128 }],
};
const lan: IfaceStatus = {
  interface: 'lan',
  up: true,
  proto: 'static',
  route: [],
  'ipv6-prefix-assignment': [
    { address: '2001:db8:5678::', mask: 60, 'local-address': { address: '2001:db8:5678::1', mask: 60 } },
  ],
};

describe('upstreams', () => {
  test('selects interfaces with a default route per family', () => {
    expect(upstreams([wan, wan6, lan], false).map((i) => i.interface)).toEqual(['wan']);
    expect(upstreams([wan, wan6, lan], true).map((i) => i.interface)).toEqual(['wan6']);
    expect(upstreamGateway(wan6, true)).toBe('fe80::1');
  });

  test('splits addresses and DNS servers by family', () => {
    expect(upstreamAddrs(wan, false)).toEqual(['203.0.113.57/24']);
    expect(upstreamAddrs(lan, true)).toEqual(['2001:db8:5678::1/60']);
    expect(upstreamDns(wan, true)).toEqual(['2606:4700::1111']);
  });

  test('derives the remaining lease time from uptime and lease time', () => {
    expect(leaseRemaining(wan)).toBe(3600 - (5000 % 3600));
    expect(leaseRemaining(wan6)).toBeUndefined();
  });
});
