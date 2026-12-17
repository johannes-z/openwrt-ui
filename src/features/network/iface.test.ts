import { expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import {
  deleteInterfaceSteps,
  dhcpService,
  ifaceDescription,
  ifaceErrors,
  isCidr6,
  isIp6HostId,
  legacyMigration,
  parseProtoHandlers,
  parseRtTables,
  pendingChanges,
  prefixClasses,
} from './iface';

const sec = (type: string, name: string, opts: Record<string, string | string[]> = {}, index = 0): Section => ({
  '.type': type,
  '.name': name,
  '.anonymous': name.startsWith('cfg'),
  '.index': index,
  ...opts,
});

test('proto handlers keep bonding, add none, and emulate relay when relayd is installed', () => {
  const h = parseProtoHandlers(
    { dhcp: { no_device: false }, wireguard: { no_device: true }, bonding: {} },
    {
      relayd: true,
    },
  );
  expect(h).toEqual({
    dhcp: { noDevice: false },
    wireguard: { noDevice: true },
    bonding: { noDevice: false },
    none: { noDevice: false },
    relay: { noDevice: true },
  });
  expect(parseProtoHandlers({ static: 'garbage' }, { relayd: false })).toEqual({
    static: { noDevice: false },
    none: { noDevice: false },
  });
});

test('maps netifd error codes and keeps unknown ones visible', () => {
  expect(
    ifaceErrors({ interface: 'wan', up: false, proto: 'pppoe', errors: [{ code: 'NO_DEVICE' }, { code: 'AUTH_X' }] }),
  ).toEqual(['Network device is not present', 'Unknown error (AUTH_X)']);
});

test('parses rt_tables, skipping comments and the unspec table', () => {
  expect(parseRtTables('#\n# reserved values\n#\n128\tprelocal\n255\tlocal\n254\tmain\n0\tunspec\n10 vpn\n')).toEqual([
    [128, 'prelocal'],
    [255, 'local'],
    [254, 'main'],
    [10, 'vpn'],
  ]);
});

test('counts staged network and dhcp changes of one interface', () => {
  const changes = {
    network: [
      ['set', 'lan', 'mtu', '1400'] as [string, string, string, string],
      ['set', 'wan', 'proto', 'pppoe'] as [string, string, string, string],
    ],
    dhcp: [['set', 'lan', 'leasetime', '1h'] as [string, string, string, string]],
  };
  expect(pendingChanges(changes, 'lan')).toBe(2);
  expect(pendingChanges(changes, 'guest')).toBe(0);
});

test('describes an interface by its option, else by its enabled peers', () => {
  const wg = sec('interface', 'vpn', { proto: 'wireguard' });
  const net = [
    wg,
    sec('wireguard_vpn', 'cfg1', { description: 'phone' }),
    sec('wireguard_vpn', 'cfg2', { description: 'laptop', disabled: '1' }),
  ];
  expect(ifaceDescription(net, wg)).toBe('phone');
  expect(ifaceDescription(net, sec('interface', 'lan', { description: 'Home' }))).toBe('Home');
  expect(ifaceDescription(net, sec('interface', 'lan'))).toBeUndefined();
});

test('lists prefix classes with the interfaces that carry them', () => {
  expect(
    prefixClasses([
      {
        interface: 'wan6',
        up: true,
        proto: 'dhcpv6',
        'ipv6-prefix': [{ address: '2001:db8::', mask: 56, class: 'wan6' }],
      },
      { interface: 'he', up: true, proto: '6in4', 'ipv6-prefix': [{ address: '2001:db8:1::', mask: 48, class: 'tb' }] },
    ]),
  ).toEqual([
    ['local', 'local (Local ULA)'],
    ['tb', 'tb (he)'],
    ['wan6', 'wan6'],
  ]);
});

test('migrates pre-21.02 bridge interfaces and ifname options', () => {
  const steps = legacyMigration([
    sec('interface', 'lan', { type: 'bridge', ifname: 'eth1.1 eth1.3', proto: 'static', mtu: '1500' }),
    sec('interface', 'wan', { ifname: 'eth0.2', proto: 'dhcp' }),
    sec('interface', 'guest', { device: 'br-guest', proto: 'static' }),
    sec('device', 'cfg9', { type: 'bridge', name: 'br-iot', ifname: ['lan3', 'lan4'] }),
  ]);
  expect(steps).toEqual([
    {
      op: 'add',
      type: 'device',
      values: { name: 'br-lan', type: 'bridge', ports: ['eth1.1', 'eth1.3'], mtu: '1500' },
    },
    {
      op: 'set',
      section: 'lan',
      values: { type: null, ifname: null, mtu: null, macaddr: null, igmp_snooping: null, device: 'br-lan' },
    },
    { op: 'set', section: 'cfg9', values: { ifname: null, ports: ['lan3', 'lan4'] } },
    { op: 'set', section: 'wan', values: { ifname: null, device: 'eth0.2' } },
  ]);
  expect(legacyMigration([sec('interface', 'lan', { device: 'br-lan' })])).toEqual([]);
});

test('validates IPv6 prefixes and host IDs', () => {
  expect(isCidr6('fd00::/48')).toBe(true);
  expect(isCidr6('fd00::')).toBe(false);
  expect(isCidr6('fd00::/129')).toBe(false);
  expect(['eui64', 'random', '::1', '::1:2', '0:0:0:0::1', '::1:2:3:4', '::192.168.1.1'].every(isIp6HostId)).toBe(true);
  expect(['fd00::1', '::1:2:3:4:5', '1::', 'random1', '::g', '1:2:3:4:5:6:7:8:9'].some(isIp6HostId)).toBe(false);
});

test('deletes an interface with everything that references it, like LuCI', () => {
  const steps = deleteInterfaceSteps('iot', {
    network: [
      sec('interface', 'iot'),
      sec('route', 'cfg1', { interface: 'iot' }),
      sec('route6', 'cfg2', { interface: 'lan' }),
      sec('alias', 'cfg3', { interface: 'iot' }),
      sec('rule', 'cfg4', { in: 'iot' }),
      sec('rule6', 'cfg5', { out: 'iot' }),
      sec('rule', 'cfg6', { in: 'lan' }),
    ],
    dhcp: [sec('dhcp', 'iot', { interface: 'iot' }), sec('dhcp', 'cfg7', { interface: 'iot' }), sec('dhcp', 'lan')],
    wireless: [
      sec('wifi-iface', 'w1', { network: ['lan', 'iot'] }),
      sec('wifi-iface', 'w2', { network: 'iot' }),
      sec('wifi-iface', 'w3', { network: 'lan iot' }),
      sec('wifi-iface', 'w4', { network: 'lan' }),
    ],
  });
  expect(steps).toEqual([
    { config: 'network', op: 'remove', section: 'iot' },
    { config: 'network', op: 'remove', section: 'cfg1' },
    { config: 'network', op: 'remove', section: 'cfg3' },
    { config: 'network', op: 'remove', section: 'cfg4' },
    { config: 'network', op: 'remove', section: 'cfg5' },
    { config: 'wireless', op: 'set', section: 'w1', values: { network: ['lan'] } },
    { config: 'wireless', op: 'set', section: 'w2', values: { network: null } },
    { config: 'wireless', op: 'set', section: 'w3', values: { network: 'lan' } },
    { config: 'dhcp', op: 'remove', section: 'iot' },
    { config: 'dhcp', op: 'remove', section: 'cfg7' },
  ]);
});

test('reports what a DHCP section serves per daemon', () => {
  const pool = sec('dhcp', 'lan', { interface: 'lan', ra: 'server' });
  const dnsmasq = { v4: 'dnsmasq', v6: 'odhcpd' } as const;
  const odhcpd = { v4: 'odhcpd', v6: 'odhcpd' } as const;
  expect(dhcpService(pool, 'static', dnsmasq)).toBe('v4');
  expect(dhcpService(pool, 'static', odhcpd)).toBe('v6');
  expect(dhcpService(sec('dhcp', 'lan', { dhcpv4: 'server' }), 'static', odhcpd)).toBe('v4');
  expect(dhcpService(pool, 'dhcp', dnsmasq)).toBe('v6');
  expect(dhcpService(sec('dhcp', 'lan', { ignore: '1', ra: 'server' }), 'static', dnsmasq)).toBe('off');
  expect(dhcpService(undefined, 'static', dnsmasq)).toBe('off');
});
