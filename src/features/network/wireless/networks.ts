import * as uci from '../../../lib/uci';
import { opt, type Section } from '../../../lib/uci';

export const isUciName = (v: string) => /^[a-zA-Z0-9_]+$/.test(v);

// A Wi-Fi device can only join a network whose device is a bridge (VLANs resolve to their parent).
function isBridge(network: Section[], dev: string, depth = 0): boolean {
  if (depth > 4) return false;
  const sec = network.find((s) => s['.type'] === 'device' && opt(s, 'name') === dev);
  if (sec) {
    const type = opt(sec, 'type') ?? '';
    if (type === 'bridge') return true;
    if (type === '8021q' || type === '8021ad') return isBridge(network, opt(sec, 'ifname') ?? '', depth + 1);
    return false;
  }
  const parent = /^(.+)\.\d+$/.exec(dev)?.[1];
  if (parent) return isBridge(network, parent, depth + 1);
  // Bridges of legacy "option type bridge" interfaces have no device section.
  return dev.startsWith('br-');
}

export function networkChanges(network: Section[], added: string[]) {
  const create: string[] = [];
  const bridge: string[] = [];
  for (const n of added) {
    const sec = network.find((s) => s['.type'] === 'interface' && s['.name'] === n);
    if (!sec) {
      create.push(n);
      continue;
    }
    const dev = opt(sec, 'device') ?? opt(sec, 'ifname');
    if (dev && opt(sec, 'type') !== 'bridge' && !isBridge(network, dev)) bridge.push(n);
  }
  return { create, bridge };
}

export async function applyNetworkChanges(network: Section[], added: string[]) {
  const { create, bridge } = networkChanges(network, added);
  for (const n of create) await uci.add('network', 'interface', { proto: 'none' }, n);
  for (const n of bridge) await uci.set('network', n, { type: 'bridge' });
}
