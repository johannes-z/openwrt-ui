import { expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import {
  bridgePortCandidates,
  effectivePvid,
  makeTrunk,
  newVlan,
  portSummary,
  readVlans,
  vidError,
  vlanPorts,
  vlanUsers,
  vlanWarnings,
} from './model';

const vlan = (name: string, id: string, ports: string[]): Section => ({
  '.type': 'bridge-vlan',
  '.name': name,
  '.anonymous': true,
  '.index': 0,
  device: 'br-lan',
  vlan: id,
  ports,
});

test('reads ports without a suffix as untagged', () => {
  const [v] = readVlans([vlan('v10', '10', ['lan1:t', 'lan4', 'lan5:u*'])], 'br-lan');
  expect(v?.ports).toEqual({ lan1: 't', lan4: 'u', lan5: 'u*' });
});

test('keeps unchanged port entries verbatim and rewrites only edited ones', () => {
  const [v] = readVlans([vlan('v11', '11', ['lan1', 'lan2', 'lan3:t'])], 'br-lan');
  if (!v) throw new Error('vlan missing');
  expect(vlanPorts(v)).toEqual(['lan1', 'lan2', 'lan3:t']);
  expect(vlanPorts({ ...v, ports: { ...v.ports, lan2: 't', lan3: '', lan4: 'u*' } })).toEqual([
    'lan1',
    'lan2:t',
    'lan4:u*',
  ]);
});

const section = (type: string, name: string, options: Record<string, string | string[]>): Section => ({
  '.type': type,
  '.name': name,
  '.anonymous': false,
  '.index': 0,
  ...options,
});

test('offers only devices that can join the bridge, plus ports already selected', () => {
  const network = [
    section('device', 'lan_br', { type: 'bridge', name: 'br-lan', ports: ['lan1', 'lan2'] }),
    section('device', 'guest_br', { type: 'bridge', name: 'br-guest', ports: ['lan3'] }),
    section('interface', 'wan', { device: 'eth1' }),
    section('interface', 'iot', { device: 'br-lan.12' }),
  ];
  const devices = ['br-lan.10', 'br-lan.12', 'eth0', 'eth1', 'lan1', 'lan2', 'lan3', 'lan4', 'lan5'];
  expect(bridgePortCandidates(network, devices, 'br-lan', ['lan1', 'lan2'])).toEqual([
    'eth0',
    'lan1',
    'lan2',
    'lan4',
    'lan5',
  ]);
  expect(bridgePortCandidates(network, devices, 'br-guest', ['lan3', 'eth1'])).toEqual([
    'br-lan.10',
    'eth0',
    'lan3',
    'lan4',
    'lan5',
    'eth1',
  ]);
});

const iface = (name: string, device: string, ipaddr?: string): Section => ({
  '.type': 'interface',
  '.name': name,
  '.anonymous': false,
  '.index': 0,
  device,
  ...(ipaddr ? { ipaddr } : {}),
});

test('reads whether the bridge itself is a VLAN member', () => {
  const [v] = readVlans([{ ...vlan('v10', '10', []), local: '0' }], 'br-lan');
  expect(v?.local).toBe(false);
});

test('finds interfaces on bridge VLAN devices', () => {
  const users = vlanUsers(
    [
      iface('lan', 'br-lan.11', '192.168.1.1/24'),
      iface('iot', 'br-lan.12'),
      iface('wan', 'eth1'),
      iface('x', 'br-lan'),
    ],
    'br-lan',
  );
  expect([...users]).toEqual([
    [11, [{ name: 'lan', address: '192.168.1.1' }]],
    [12, [{ name: 'iot', address: undefined }]],
  ]);
});

test('rejects out-of-range and duplicate VLAN IDs', () => {
  const a = newVlan('10');
  const b = newVlan('010');
  expect(vidError(newVlan('4095'), [])).toBe('Enter an ID from 1 to 4094');
  expect(vidError(a, [a, b])).toBe('VLAN 10 exists twice');
  expect(vidError(a, [a])).toBeUndefined();
});

test('picks the PVID like netifd: an explicit star, otherwise the first untagged VLAN', () => {
  const vlans = [newVlan('20', { lan1: 'u', lan2: 'u' }), newVlan('10', { lan1: 'u', lan2: 'u*' })];
  expect(effectivePvid(vlans, 'lan1')).toBe(10);
  expect(effectivePvid(vlans, 'lan2')).toBe(10);
  expect(effectivePvid(vlans, 'lan3')).toBeUndefined();
});

test('warns about orphaned interfaces, lockout, dead ports and doubly untagged ports', () => {
  const users = vlanUsers([iface('lan', 'br-lan.11', '192.168.1.1'), iface('iot', 'br-lan.12')], 'br-lan');
  const warnings = vlanWarnings({
    bridge: 'br-lan',
    vlans: [
      { ...newVlan('12', { lan1: 'u*', lan2: 'u' }), local: false },
      newVlan('13', { lan2: 'u*' }),
      newVlan('14'),
    ],
    ports: ['lan1', 'lan2', 'lan3'],
    users,
    host: '192.168.1.1',
  });
  expect(warnings).toEqual([
    {
      message:
        'There is no VLAN 11, but lan uses br-lan.11: that network stops working. You are connected through lan and will lose access to this page until the change is rolled back.',
    },
    { vid: 12, message: 'iot uses VLAN 12, but "Router" is off for it: that network stops working.' },
    {
      port: 'lan2',
      message: 'lan2 is untagged in VLANs 12 and 13. A port normally has one untagged VLAN; set the others to Tagged.',
    },
    { port: 'lan3', message: 'lan3 is in no VLAN, so it carries no traffic.' },
    { vid: 14, message: 'VLAN 14 has no ports and no interface yet.' },
  ]);
});

test('summarises each port in plain language', () => {
  const users = vlanUsers([iface('lan', 'br-lan.11')], 'br-lan');
  const vlans = [
    newVlan('11', { lan1: 'u*', lan2: 't', lan4: 'u' }),
    newVlan('12', { lan1: 't', lan2: 't', lan4: 'u*' }),
  ];
  expect(portSummary('lan1', vlans, users)).toBe('untagged VLAN 11 (lan); tagged VLAN 12');
  expect(portSummary('lan2', vlans, users)).toBe('only tagged VLAN 11 (lan), 12 (needs a VLAN-aware device)');
  expect(portSummary('lan3', vlans, users)).toBe('no traffic');
  expect(portSummary('lan4', vlans, users)).toBe('untagged VLAN 11 (lan), 12 (default)');
});

test('a trunk keeps its untagged VLAN and is tagged in all others', () => {
  const vlans = makeTrunk([newVlan('1', { lan1: 'u*' }), newVlan('10'), newVlan('20', { lan1: 'u' })], 'lan1');
  expect(vlans.map((v) => v.ports.lan1)).toEqual(['u*', 't', 'u']);
});
