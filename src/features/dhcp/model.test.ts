import { expect, test } from 'bun:test';
import type { Lease } from '../../lib/device';
import type { Section } from '../../lib/uci';
import { groupByPool, hostIssues, mergeClients, pools, suggestIp } from './model';

const sec = (type: string, name: string, opts: Record<string, string | string[]>, index = 0): Section => ({
  '.type': type,
  '.name': name,
  '.anonymous': false,
  '.index': index,
  ...opts,
});

const network = [sec('interface', 'lan', { proto: 'static', ipaddr: '192.168.1.1', netmask: '255.255.255.0' })];
const dhcp = [sec('dhcp', 'lan', { interface: 'lan', start: '100', limit: '150' })];
const [pool] = pools(network, dhcp);

test('derives the dynamic range from the interface subnet', () => {
  expect(pool?.start).toBe(3232235876); // 192.168.1.100
  expect(pool?.end).toBe(3232236025); // 192.168.1.249
  expect(pool?.routerIp).toBe('192.168.1.1');
});

test('suggests a free address outside the dynamic pool first', () => {
  if (!pool) throw new Error('pool missing');
  expect(suggestIp(pool, new Set(['192.168.1.2', '192.168.1.3']))).toBe('192.168.1.4');
});

test('flags duplicate reservations and router address', () => {
  const a = sec('host', 'a', { name: 'a', mac: 'aa:aa:aa:aa:aa:01', ip: '192.168.1.10' });
  const b = sec('host', 'b', { name: 'b', mac: 'aa:aa:aa:aa:aa:01', ip: '192.168.1.10' });
  const r = sec('host', 'r', { mac: 'aa:aa:aa:aa:aa:02', ip: '192.168.1.1' });
  const all = [a, b, r];
  const issues = hostIssues(a, all, [], pools(network, dhcp)).map((i) => i.text);
  expect(issues).toContain('IP also assigned to b');
  expect(issues).toContain('MAC aa:aa:aa:aa:aa:01 also used by b');
  expect(hostIssues(r, all, [], pools(network, dhcp)).map((i) => i.text)).toContain('IP is the router address');
});

test('groups devices by DHCP network in pool order, others last', () => {
  const net = [
    ...network,
    sec('interface', 'guest', { proto: 'static', ipaddr: '192.168.255.1', netmask: '255.255.255.0' }),
  ];
  const all = pools(net, [...dhcp, sec('dhcp', 'guest', { interface: 'guest' })]);
  const groups = groupByPool(['192.168.255.7', '10.0.0.1', '192.168.1.20', '192.168.1.5'], all, (ip) => ip);
  expect(groups.map((g) => [g.pool?.iface, g.items])).toEqual([
    ['lan', ['192.168.1.20', '192.168.1.5']],
    ['guest', ['192.168.255.7']],
    [undefined, ['10.0.0.1']],
  ]);
});

test('accepts reservations matched by hostname only', () => {
  const byName = sec('host', 'pve', { name: 'pve', ip: '192.168.1.5' });
  const anonymous = sec('host', 'x', { ip: '192.168.1.6' });
  const all = [byName, anonymous];
  expect(hostIssues(byName, all, [], pools(network, dhcp))).toEqual([]);
  expect(hostIssues(anonymous, all, [], pools(network, dhcp)).map((i) => i.level)).toEqual(['bad']);
});

test('merges leases, reservations and neighbours into one row per device', () => {
  const leases: Lease[] = [{ expires: 0, mac: 'aa:aa:aa:aa:aa:03', ip: '192.168.1.120', hostname: 'phone' }];
  const hosts = [sec('host', 'nas', { name: 'nas', mac: 'aa:aa:aa:aa:aa:04', ip: '192.168.1.10' })];
  const arp = [
    { ip: '192.168.1.10', mac: 'aa:aa:aa:aa:aa:04', dev: 'br-lan' },
    { ip: '203.0.113.1', mac: 'aa:aa:aa:aa:aa:05', dev: 'wan' },
  ];
  const rows = mergeClients(leases, hosts, arp, [], pools(network, dhcp));
  expect(rows.map((r) => [r.hostname, r.kind, r.online])).toEqual([
    ['phone', 'dynamic', false],
    ['nas', 'static', true],
  ]);
});
