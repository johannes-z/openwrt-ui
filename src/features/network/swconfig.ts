// Parsing mirrors LuCI's rpcd backend (getSwconfigFeatures/getSwconfigPortState) so both UIs agree on a switch.
import { list, opt, type Options, type Section } from '../../lib/uci';

export interface SwitchFeatures {
  title?: string;
  numVlans: number;
  minVid: number;
  // The VLAN attribute carrying the 802.1Q ID; without it the section's `vlan` index is the ID.
  vidOption?: string;
  vlan4kOption?: string;
  vlanOption?: string;
  learningOption?: string;
  mirrorOption?: string;
  jumboOption?: string;
}

export function parseSwconfigHelp(out: string): SwitchFeatures | undefined {
  const f: SwitchFeatures = { numVlans: 16, minVid: 0 };
  let found = false;
  let vlanAttrs = false;
  for (const line of out.split('\n')) {
    if (line.trim() === '') continue;
    if (/^\s+--vlan/.test(line)) vlanAttrs = true;
    else if (/^\s+--port/.test(line)) vlanAttrs = false;
    else if (/cpu @/.test(line)) {
      f.title = /^switch\d+: \w+\(([^)]+)\)/.exec(line)?.[1];
      f.numVlans = Number(/vlans: (\d+)/.exec(line)?.[1] ?? 16);
      f.minVid = 1;
    } else if (/: (pvid|tag|vid)/.test(line)) {
      if (vlanAttrs) f.vidOption = /: (\w+)/.exec(line)?.[1];
    } else if (/: enable_vlan4k/.test(line)) f.vlan4kOption = 'enable_vlan4k';
    else if (/: enable_vlan/.test(line)) f.vlanOption = 'enable_vlan';
    else if (/: enable_learning/.test(line)) f.learningOption = 'enable_learning';
    else if (/: enable_mirror_rx/.test(line)) f.mirrorOption = 'enable_mirror_rx';
    else if (/: max_length/.test(line)) f.jumboOption = 'max_length';
    else continue;
    found = true;
  }
  return found ? f : undefined;
}

export interface PortState {
  port: number;
  link: boolean;
  speed: number;
  duplex: boolean;
  auto: boolean;
  rxflow: boolean;
  txflow: boolean;
}

export function parseSwconfigShow(out: string): PortState[] {
  const ports: PortState[] = [];
  let port: PortState | undefined;
  for (const line of out.split('\n')) {
    if (line.trim() === '') continue;
    if (/^VLAN \d+:/.test(line) && ports.length) break;
    const num = /^Port (\d+):/.exec(line)?.[1];
    if (num !== undefined) {
      port = { port: Number(num), link: false, speed: 0, duplex: false, auto: false, rxflow: false, txflow: false };
      ports.push(port);
    }
    if (!port) continue;
    if (/full[ -]duplex/.test(line)) port.duplex = true;
    const speed =
      / speed:(\d+)/.exec(line) ?? (port.speed ? null : (/(\d+) Mbps/.exec(line) ?? /link: (\d+)/.exec(line)));
    if (speed?.[1]) port.speed = Number(speed[1]);
    if (/(link|status): ?up/.test(line)) port.link = true;
    if (/auto-negotiate|link:.*auto/.test(line)) port.auto = true;
    if (/link:.*rxflow/.test(line)) port.rxflow = true;
    if (/link:.*txflow/.test(line)) port.txflow = true;
  }
  return ports;
}

export interface SwitchPort {
  num: number;
  label: string;
  // CPU ports carry the Linux device the switch is attached to, e.g. eth0.
  device?: string;
  needTag: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const cmp = (a: string | number, b: string | number) =>
  String(a).localeCompare(String(b), undefined, { numeric: true });

// Labels follow LuCI: "CPU (eth0)", "LAN 1".."LAN n", or the bare role when it has one port.
export function switchTopologies(boardJson: unknown): Record<string, SwitchPort[]> {
  const out: Record<string, SwitchPort[]> = {};
  const switches = isRecord(boardJson) && isRecord(boardJson.switch) ? boardJson.switch : {};
  for (const [name, layout] of Object.entries(switches)) {
    if (!isRecord(layout) || !Array.isArray(layout.ports)) continue;
    const specs: { num: number; role: string; index: number | string; device?: string; needTag: boolean }[] = [];
    for (const p of layout.ports.values()) {
      if (!isRecord(p) || typeof p.num !== 'number') continue;
      const role = typeof p.role === 'string' ? p.role : undefined;
      const device = typeof p.device === 'string' ? p.device : undefined;
      if (!role && !device) continue;
      specs.push({
        num: p.num,
        role: role ?? 'cpu',
        index: typeof p.index === 'number' || typeof p.index === 'string' ? p.index : p.num,
        device,
        needTag: p.need_tag === true,
      });
    }
    const count = (role: string) => specs.filter((s) => s.role === role).length;
    specs.sort((a, b) => cmp(a.role, b.role) || cmp(a.index, b.index));
    const seen: Record<string, number> = {};
    out[name] = specs.map((s) => {
      const n = (seen[s.role] = (seen[s.role] ?? 0) + 1);
      const label =
        s.role === 'cpu'
          ? `CPU (${s.device ?? '?'})`
          : count(s.role) > 1
            ? `${s.role.toUpperCase()} ${n}`
            : s.role.toUpperCase();
      return { num: s.num, label, device: s.device, needTag: s.needTag };
    });
  }
  return out;
}

// LuCI's stand-in when board.json does not describe a switch.
export const FALLBACK_PORTS: SwitchPort[] = [
  ...[0, 1, 2, 3, 4].map((n) => ({ num: n, label: `Port ${n + 1}`, needTag: false })),
  { num: 5, label: 'CPU (eth0)', device: 'eth0', needTag: false },
];

export type Tagging = '' | 'u' | 't';

export function parsePorts(spec: string | undefined): Record<number, Tagging> {
  const out: Record<number, Tagging> = {};
  for (const p of (spec ?? '').split(/\s+/)) {
    const m = /^(\d+)([tu]?)/.exec(p);
    if (m?.[1] !== undefined) out[Number(m[1])] = m[2] === 't' ? 't' : 'u';
  }
  return out;
}

// Keeps the original string when membership is unchanged, so an untouched VLAN produces no change.
export function formatPorts(ports: Record<number, Tagging>, original: string | undefined): string {
  const same = (a: Record<number, Tagging>, b: Record<number, Tagging>) => {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)].map(Number));
    return [...keys].every((k) => (a[k] ?? '') === (b[k] ?? ''));
  };
  if (original !== undefined && same(parsePorts(original), ports)) return original;
  return Object.entries(ports)
    .filter(([, t]) => t)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([n, t]) => (t === 't' ? `${n}t` : n))
    .join(' ');
}

export interface SwitchVlan {
  section?: string;
  vlan: string;
  vid: string;
  description: string;
  ports: Record<number, Tagging>;
}

export function readSwitchVlans(network: Section[], sw: string, f: SwitchFeatures): SwitchVlan[] {
  const vidOf = (s: Section) => (f.vidOption ? opt(s, f.vidOption) : undefined) ?? opt(s, 'vlan') ?? '';
  return network
    .filter((s) => s['.type'] === 'switch_vlan' && opt(s, 'device') === sw)
    .map((s) => ({
      section: s['.name'],
      vlan: opt(s, 'vlan') ?? '',
      vid: vidOf(s),
      description: opt(s, 'description') ?? '',
      ports: parsePorts(opt(s, 'ports')),
    }))
    .sort((a, b) => (Number(a.vid) || 9999) - (Number(b.vid) || 9999));
}

export function newSwitchVlan(vlans: SwitchVlan[]): SwitchVlan {
  const max = (k: 'vlan' | 'vid') => Math.max(0, ...vlans.map((v) => Number(v[k]) || 0));
  return { vlan: String(max('vlan') + 1), vid: String(max('vid') + 1), description: '', ports: {} };
}

export function vlanErrors(vlans: SwitchVlan[], ports: SwitchPort[], f: SwitchFeatures): string[] {
  const maxVid = f.vidOption ? 4094 : f.numVlans - 1;
  const errors: string[] = [];
  for (const v of vlans) {
    const n = Number(v.vid);
    if (!/^\d+$/.test(v.vid) || n < f.minVid || n > maxVid)
      errors.push(`Invalid VLAN ID "${v.vid}": only IDs between ${f.minVid} and ${maxVid} are allowed.`);
  }
  const ids = vlans.map((v) => v.vid);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i)))
    errors.push(`VLAN ID ${id} is used more than once.`);
  for (const p of ports) {
    if (p.needTag && vlans.some((v) => v.ports[p.num] === 'u')) errors.push(`${p.label} only supports tagged VLANs.`);
    if (vlans.filter((v) => v.ports[p.num] === 'u').length > 1)
      errors.push(`${p.label} is untagged in multiple VLANs.`);
  }
  return errors;
}

// The Linux device for a CPU port's VLAN: eth0.<vid> when tagged, eth0 itself when untagged.
const cpuDevice = (device: string, tagging: Tagging, vid: string) => (tagging === 'u' ? device : `${device}.${vid}`);

// Old → new device names for CPU ports whose VLAN ID or tagging changed, as LuCI migrates them.
export function deviceRenames(before: SwitchVlan[], after: SwitchVlan[], ports: SwitchPort[]): Map<string, string> {
  const renames = new Map<string, string>();
  for (const v of after) {
    const old = before.find((b) => b.section !== undefined && b.section === v.section);
    if (!old) continue;
    for (const p of ports) {
      const was = old.ports[p.num] ?? '';
      const now = v.ports[p.num] ?? '';
      // Only a port that stays a member keeps the same users; a removed or added one has no device to migrate.
      if (!p.device || !was || !now) continue;
      const from = cpuDevice(p.device, was, old.vid);
      const to = cpuDevice(p.device, now, v.vid);
      if (from !== to) renames.set(from, to);
    }
  }
  return renames;
}

// Section option changes that apply the renames to interfaces (device, legacy ifname) and bridge ports.
export function renameReferences(network: Section[], renames: Map<string, string>) {
  const out: { section: string; before: Options; after: Options; label: string }[] = [];
  const swap = (v: string) => renames.get(v) ?? v;
  for (const s of network) {
    if (s['.type'] === 'interface') {
      const before: Options = {};
      const after: Options = {};
      for (const k of ['device', 'ifname']) {
        const v = s[k];
        if (typeof v === 'string' && renames.has(v)) {
          before[k] = v;
          after[k] = swap(v);
        } else if (Array.isArray(v) && v.some((x) => renames.has(x))) {
          before[k] = v;
          after[k] = v.map(swap);
        }
      }
      if (Object.keys(after).length) out.push({ section: s['.name'], before, after, label: `interface ${s['.name']}` });
    } else if (s['.type'] === 'device' && list(s, 'ports').some((p) => renames.has(p))) {
      const ports = s.ports;
      const renamed = list(s, 'ports').map(swap);
      out.push({
        section: s['.name'],
        before: { ports: Array.isArray(ports) ? ports : list(s, 'ports').join(' ') },
        after: { ports: Array.isArray(ports) ? renamed : renamed.join(' ') },
        label: `device ${opt(s, 'name') ?? s['.name']}`,
      });
    }
  }
  return out;
}
