import { list, opt, type Section } from '../../lib/uci';

export function dhcpOf(dhcp: Section[], iface: string) {
  return dhcp.find((s) => s['.type'] === 'dhcp' && opt(s, 'interface') === iface);
}

export function isValidIfaceName(n: string) {
  return /^[a-zA-Z0-9_]{1,15}$/.test(n);
}

export interface Vlan {
  section?: string;
  vlan: string;
  // Port → 'u', 'u*', 't' or 't*'; '' means not a member.
  ports: Record<string, string>;
  // Port entries as written in the config, kept verbatim when a port's membership is unchanged.
  original: Record<string, string>;
  // The bridge itself is a member, so interfaces can use <bridge>.<vid>.
  local: boolean;
}

// netifd treats a port without ':t' as untagged; '*' marks the PVID.
function portFlag(flags: string) {
  return `${flags.includes('t') ? 't' : 'u'}${flags.includes('*') ? '*' : ''}`;
}

export function readVlans(network: Section[], bridge: string): Vlan[] {
  return network
    .filter((s) => s['.type'] === 'bridge-vlan' && opt(s, 'device') === bridge)
    .map((s) => {
      const entries = list(s, 'ports').map((p) => {
        const [port = '', flags = ''] = p.split(':');
        return { port, flags, raw: p };
      });
      return {
        section: s['.name'],
        vlan: opt(s, 'vlan') ?? '',
        ports: Object.fromEntries(entries.map((e) => [e.port, portFlag(e.flags)])),
        original: Object.fromEntries(entries.map((e) => [e.port, e.raw])),
        local: opt(s, 'local') !== '0',
      };
    });
}

// A device joins one bridge only, a bridged port's own interface gets no traffic, own VLANs would loop; selected stay removable.
export function bridgePortCandidates(network: Section[], devices: string[], bridge: string, selected: string[]) {
  const claimed = new Set([
    ...network
      .filter((s) => s['.type'] === 'device' && opt(s, 'type') === 'bridge' && opt(s, 'name') !== bridge)
      .flatMap((s) => list(s, 'ports')),
    ...network.filter((s) => s['.type'] === 'interface').map((s) => opt(s, 'device')),
  ]);
  const usable = devices.filter((d) => d !== bridge && !d.startsWith(`${bridge}.`) && !claimed.has(d));
  return [...new Set([...usable, ...selected])];
}

export function vlanPorts(v: Vlan): string[] {
  return Object.entries(v.ports)
    .filter(([, f]) => f)
    .map(([p, f]) => {
      const orig = v.original[p];
      return orig !== undefined && portFlag(orig.split(':')[1] ?? '') === f ? orig : `${p}:${f}`;
    });
}

export function vidError(v: Vlan, all: Vlan[]): string | undefined {
  if (!/^\d+$/.test(v.vlan) || Number(v.vlan) < 1 || Number(v.vlan) > 4094) return 'Enter an ID from 1 to 4094';
  if (all.filter((x) => Number(x.vlan) === Number(v.vlan)).length > 1) return `VLAN ${Number(v.vlan)} exists twice`;
  return undefined;
}

export interface VlanUser {
  name: string;
  address?: string;
}

// Interfaces whose device is <bridge>.<vid>, keyed by the numeric VID.
export function vlanUsers(network: Section[], bridge: string): Map<number, VlanUser[]> {
  const users = new Map<number, VlanUser[]>();
  for (const s of network) {
    const dev = opt(s, 'device') ?? '';
    if (s['.type'] !== 'interface' || !dev.startsWith(`${bridge}.`)) continue;
    const vid = dev.slice(bridge.length + 1);
    if (!/^\d+$/.test(vid)) continue;
    const address = list(s, 'ipaddr')[0]?.split('/')[0];
    users.set(Number(vid), [...(users.get(Number(vid)) ?? []), { name: s['.name'], address }]);
  }
  return users;
}

const isUntagged = (flag: string | undefined) => !!flag?.startsWith('u');

// netifd: the last VLAN with an explicit '*' wins, otherwise the first untagged one.
export function effectivePvid(vlans: Vlan[], port: string): number | undefined {
  const sorted = [...vlans].sort((a, b) => Number(a.vlan) - Number(b.vlan));
  return (
    Number(
      sorted.findLast((v) => v.ports[port]?.endsWith('*'))?.vlan ?? sorted.find((v) => isUntagged(v.ports[port]))?.vlan,
    ) || undefined
  );
}

// Names the port column or VLAN row a warning is about, so the table can mark it.
export interface VlanWarning {
  message: string;
  port?: string;
  vid?: number;
}

// shortcut: matches the browser's host against static addresses only, extend when DHCP-client bridges need it.
export function vlanWarnings(p: {
  bridge: string;
  vlans: Vlan[];
  ports: string[];
  users: Map<number, VlanUser[]>;
  host: string;
}): VlanWarning[] {
  const warnings: VlanWarning[] = [];
  const valid = p.vlans.filter((v) => !vidError(v, p.vlans));
  for (const [vid, users] of p.users) {
    const names = users.map((u) => u.name).join(', ');
    const session = users.find((u) => u.address === p.host);
    const lockout = session
      ? ` You are connected through ${session.name} and will lose access to this page until the change is rolled back.`
      : '';
    const v = valid.find((x) => Number(x.vlan) === vid);
    if (!v)
      warnings.push({
        message: `There is no VLAN ${vid}, but ${names} uses ${p.bridge}.${vid}: that network stops working.${lockout}`,
      });
    else if (!v.local)
      warnings.push({
        vid,
        message: `${names} uses VLAN ${vid}, but "Router" is off for it: that network stops working.${lockout}`,
      });
  }
  for (const port of p.ports) {
    const untagged = valid.filter((v) => isUntagged(v.ports[port])).map((v) => v.vlan);
    if (!valid.some((v) => v.ports[port]))
      warnings.push({ port, message: `${port} is in no VLAN, so it carries no traffic.` });
    else if (untagged.length > 1)
      warnings.push({
        port,
        message: `${port} is untagged in VLANs ${untagged.join(' and ')}. A port normally has one untagged VLAN; set the others to Tagged.`,
      });
  }
  for (const v of valid)
    if (!Object.values(v.ports).some(Boolean) && !p.users.has(Number(v.vlan)))
      warnings.push({ vid: Number(v.vlan), message: `VLAN ${v.vlan} has no ports and no interface yet.` });
  return warnings;
}

export function portSummary(port: string, vlans: Vlan[], users: Map<number, VlanUser[]>): string {
  const sorted = [...vlans].sort((a, b) => Number(a.vlan) - Number(b.vlan));
  const pvid = effectivePvid(vlans, port);
  const label = (v: Vlan, extra?: string) => {
    const notes = [...(users.get(Number(v.vlan)) ?? []).map((u) => u.name), ...(extra ? [extra] : [])];
    return `${v.vlan}${notes.length ? ` (${notes.join(', ')})` : ''}`;
  };
  const untagged = sorted.filter((v) => isUntagged(v.ports[port]));
  const tagged = sorted.filter((v) => v.ports[port]?.startsWith('t'));
  if (!untagged.length && !tagged.length) return 'no traffic';
  const parts = [
    untagged.length &&
      `untagged VLAN ${untagged.map((v) => label(v, untagged.length > 1 && Number(v.vlan) === pvid ? 'default' : undefined)).join(', ')}`,
    tagged.length && `${untagged.length ? '' : 'only '}tagged VLAN ${tagged.map((v) => label(v)).join(', ')}`,
  ].filter(Boolean);
  return `${parts.join('; ')}${untagged.length ? '' : ' (needs a VLAN-aware device)'}`;
}

export const nextVid = (vlans: Vlan[]) => String(Math.max(0, ...vlans.map((v) => Number(v.vlan) || 0)) + 1);

export const newVlan = (vlan: string, ports: Record<string, string> = {}): Vlan => ({
  vlan,
  ports,
  original: {},
  local: true,
});

// Keeps the port's untagged VLAN and tags it in every other one, for a cable to a VLAN-aware switch or access point.
export const makeTrunk = (vlans: Vlan[], port: string): Vlan[] =>
  vlans.map((v) => (isUntagged(v.ports[port]) ? v : { ...v, ports: { ...v.ports, [port]: 't' } }));
