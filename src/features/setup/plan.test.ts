import { expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import { exposeErrors, freeName, networkErrors, planExpose, planNetwork, PRESETS, suggestSubnet } from './plan';

const sec = (type: string, name: string, opts: Record<string, string | string[]>): Section => ({
  '.type': type,
  '.name': name,
  '.anonymous': false,
  '.index': 0,
  ...opts,
});

const network = [
  sec('interface', 'lan', { proto: 'static', ipaddr: '192.168.1.1', netmask: '255.255.255.0' }),
  sec('interface', 'iot', { proto: 'static', ipaddr: '192.168.2.1/24' }),
  sec('interface', 'wan', { proto: 'dhcp' }),
];
const firewall = [sec('zone', 'z1', { name: 'lan' }), sec('zone', 'z2', { name: 'wan', masq: '1' })];

test('suggests the first free /24 and a free name', () => {
  expect(suggestSubnet(network)).toBe('192.168.3.1/24');
  expect(freeName('iot', network, firewall, [])).toBe('iot2');
  expect(freeName('guest', network, firewall, [])).toBe('guest');
});

test('plans a guest network with bridge, DHCP, zone, exceptions, internet and Wi-Fi', () => {
  const ops = planNetwork(
    {
      ...PRESETS.guest,
      cidr: '192.168.3.1/24',
      radios: ['radio0', 'radio1'],
      ssid: 'Visitors',
      key: 'welcome-123',
      reachableFrom: [],
    },
    'wan',
  );
  expect(ops.map((o) => `${o.config}.${o.type}`)).toEqual([
    'network.device',
    'network.interface',
    'dhcp.dhcp',
    'firewall.zone',
    'firewall.rule',
    'firewall.rule',
    'firewall.forwarding',
    'wireless.wifi-iface',
    'wireless.wifi-iface',
  ]);
  expect(ops[1]?.values).toEqual({
    proto: 'static',
    device: 'br-guest',
    ipaddr: '192.168.3.1',
    netmask: '255.255.255.0',
  });
  expect(ops[6]?.values).toEqual({ src: 'guest', dest: 'wan' });
  expect(ops[7]?.values.isolate).toBe('1');
});

test('an IoT network reachable from lan without internet gets the reverse forwarding only', () => {
  const ops = planNetwork(
    {
      ...PRESETS.iot,
      name: 'cams',
      cidr: '192.168.4.1/24',
      radios: [],
      ssid: '',
      key: '',
      internet: false,
      reachableFrom: ['lan'],
    },
    'wan',
  );
  expect(ops.filter((o) => o.type === 'forwarding').map((o) => o.values)).toEqual([{ src: 'lan', dest: 'cams' }]);
  expect(ops.some((o) => o.config === 'wireless')).toBe(false);
});

test('rejects taken names and overlapping subnets', () => {
  const e = networkErrors(
    { ...PRESETS.iot, cidr: '192.168.2.1/24', radios: ['radio0'], ssid: 'x', key: 'short', reachableFrom: [] },
    network,
    firewall,
    [],
  );
  expect(e.name).toBe('An interface, zone or pool with this name exists');
  expect(e.cidr).toBe('Overlaps iot');
  expect(e.key).toBe('Password must be 8–63 characters');
});

test('plans a port forward with an IP reservation and catches port clashes', () => {
  const input = {
    name: 'nas-https',
    ip: '192.168.1.10',
    mac: 'aa:bb:cc:dd:ee:ff',
    hostname: 'nas',
    proto: 'tcp',
    externalPort: '8443',
    internalPort: '443',
    reserve: true,
  };
  const ops = planExpose(input, 'wan', 'lan');
  expect(ops.map((o) => o.type)).toEqual(['host', 'redirect']);
  expect(ops[1]?.values).toEqual({
    name: 'nas-https',
    target: 'DNAT',
    src: 'wan',
    src_dport: '8443',
    dest_ip: '192.168.1.10',
    dest_port: '443',
    proto: 'tcp',
    dest: 'lan',
  });
  const taken = [sec('redirect', 'r', { name: 'old', src_dport: '8443', proto: 'tcp udp' })];
  expect(exposeErrors(input, taken).externalPort).toBe('Already forwarded by old');
});
