import { expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import { readVlans, vlanPorts } from './model';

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
