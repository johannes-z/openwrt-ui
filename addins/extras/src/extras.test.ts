import { afterAll, beforeAll, expect, test } from 'bun:test';
import { setInstalled } from '../../../src/addins/registry';
import { isVirtual, protocolInfo } from '../../../src/features/network/protocols';
import { activate } from '../../../src/features/network/protocols/test-draft';
import type { Section } from '../../../src/lib/uci';
import tunnels from '../../tunnels/src/index';
import addin from './index';
import { relayCandidates } from './extras';

beforeAll(() => activate(addin, tunnels));
afterAll(() => setInstalled({ addins: [] }));

let index = 0;
const section = (type: string, name: string, options: Record<string, string> = {}): Section => ({
  '.name': name,
  '.type': type,
  '.anonymous': false,
  '.index': index++,
  ...options,
});

test('batman hard interfaces keep the device selector, batman devices hide it', () => {
  expect(protocolInfo('batadv_hardif')?.virtual).toBeUndefined();
  expect(protocolInfo('batadv')?.virtual).toBe(true);
});

test('relays between non-bridge networks whose protocol uses a device, including add-in protocols', () => {
  const network = [
    section('interface', 'lan', { proto: 'static', device: 'br-lan' }),
    section('device', 'br', { name: 'br-lan', type: 'bridge' }),
    section('interface', 'wan', { proto: 'dhcp', device: 'eth1' }),
    section('interface', 'wwan', { proto: 'dhcp' }),
    section('interface', 'wg0', { proto: 'wireguard' }),
    section('interface', 'gre1', { proto: 'gre' }),
    section('interface', 'stabridge', { proto: 'relay' }),
  ];
  expect(isVirtual('gre')).toBe(true);
  expect(isVirtual('dhcp')).toBe(false);
  expect(relayCandidates(network, 'stabridge', isVirtual)).toEqual(['wan', 'wwan']);
  setInstalled({ addins: [] });
  expect(isVirtual('gre')).toBe(false);
  activate(addin, tunnels);
});
