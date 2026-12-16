import { expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import { bridgePortCandidates, readVlans, vlanPorts } from './model';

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
