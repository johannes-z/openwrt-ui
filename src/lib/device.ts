// Read-only runtime state of the router (netifd, iwinfo, procfs, dnsmasq lease file).
import { call, exec, readFile, RpcError, UBUS_METHOD_NOT_FOUND, UBUS_NOT_FOUND } from './rpc';
import { normMac } from './net';

export interface Addr {
  address: string;
  mask: number;
}

export interface IfaceStatus {
  interface: string;
  up: boolean;
  uptime?: number;
  l3_device?: string;
  device?: string;
  proto: string;
  'ipv4-address'?: Addr[];
  'ipv6-address'?: Addr[];
  'ipv6-prefix'?: (Addr & { class?: string })[];
  'ipv6-prefix-assignment'?: (Addr & { 'local-address'?: Addr })[];
  route?: { target: string; mask: number; nexthop: string }[];
  'dns-server'?: string[];
  dynamic?: boolean;
  pending?: boolean;
  errors?: { subsystem?: string; code?: string }[];
  data?: { zone?: string; leasetime?: number };
}

export interface DevStats {
  rx_bytes: number;
  tx_bytes: number;
  rx_packets: number;
  tx_packets: number;
  rx_errors: number;
  tx_errors: number;
  rx_dropped: number;
  tx_dropped: number;
}

export interface DevStatus {
  type?: string;
  up?: boolean;
  carrier?: boolean;
  macaddr?: string;
  mtu?: number;
  speed?: string;
  'bridge-members'?: string[];
  statistics?: DevStats;
}

export interface SystemInfo {
  localtime: number;
  uptime: number;
  load: [number, number, number];
  memory: { total: number; free: number; shared: number; buffered: number; available?: number; cached?: number };
  root?: { total: number; free: number; used: number };
  tmp?: { total: number; free: number; used: number };
  swap?: { total: number; free: number };
}

export interface Board {
  hostname: string;
  model: string;
  system: string;
  kernel: string;
  board_name: string;
  rootfs_type?: string;
  release: { distribution: string; version: string; revision: string; target: string; description: string };
}

export interface Lease {
  // Epoch seconds; 0 means the lease never expires.
  expires: number;
  mac: string;
  ip: string;
  hostname: string;
  // Lower-case hex without separators, from an RFC 4361 client identifier or odhcpd.
  duid?: string;
  iaid?: string;
  // Set for odhcpd leases: the serving network device and whether the client accepts reconfigure messages.
  device?: string;
  acceptReconf?: boolean;
  // odhcpd has asked the client to renew and waits for it.
  reconfiguring?: boolean;
}

export interface Lease6 {
  hostname: string;
  duid: string;
  // Hex as in a host's "duid" option (DUID%IAID).
  iaid?: string;
  addresses: string[];
  // Delegated prefixes in CIDR notation.
  prefixes: string[];
  // Remaining seconds; 0 means the lease never expires.
  valid: number;
  device: string;
  // odhcpd only; dnsmasq leases come from its lease file.
  odhcpd: boolean;
  acceptReconf?: boolean;
  // odhcpd has asked the client to renew and waits for it.
  reconfiguring?: boolean;
  // odhcpd's lease type, passed back unchanged when removing the lease.
  type?: string;
}

export interface Neighbor {
  ip: string;
  mac: string;
  dev: string;
}

export interface Station {
  ifname: string;
  mac: string;
  signal: number;
  noise: number;
  inactive: number;
  connected_time?: number;
  rx: { rate: number };
  tx: { rate: number };
}

export const systemInfo = () => call<SystemInfo>('system', 'info');
export const board = () => call<Board>('system', 'board');

export async function interfaces(): Promise<IfaceStatus[]> {
  return (await call<{ interface: IfaceStatus[] }>('network.interface', 'dump')).interface;
}

export const devices = () => call<Record<string, DevStatus>>('network.device', 'status', {});

// rpcd's file.read relies on st_size, which procfs reports as 0, so procfs is read through cat.
export async function proc(...paths: string[]): Promise<string> {
  const r = await exec('/bin/cat', paths);
  if (r.code !== 0) throw new Error(r.stderr || `cat ${paths.join(' ')} failed`);
  return r.stdout;
}

const hexId = (v: string) => v.replace(/[:-]/g, '').toLowerCase();

// RFC 4361 client identifiers (type 0xff) carry an IAID (4 bytes) and a DUID.
export function clientIdDuid(clientId: string): { duid: string; iaid: string } | undefined {
  const id = hexId(clientId);
  if (!/^ff[0-9a-f]{8}([0-9a-f]{2}){2,}$/.test(id)) return undefined;
  return { iaid: id.slice(2, 10).replace(/^0+(?=.)/, ''), duid: id.slice(10) };
}

// dnsmasq writes v4 leases first, then after a "duid" line v6 leases with a decimal IAID ("T" prefix for IA_TA).
export function parseLeaseFile(text: string, now: number): { v4: Lease[]; v6: Lease6[] } {
  const v4: Lease[] = [];
  const v6: Lease6[] = [];
  for (const line of text.split('\n')) {
    const [exp = '0', id = '', ip = '', host = '', client = '*'] = line.trim().split(/\s+/);
    if (!ip) continue;
    const hostname = host === '*' ? '' : host;
    if (ip.includes(':')) {
      const iaid = /^T?(\d+)$/.exec(id)?.[1];
      if (iaid === undefined) continue;
      v6.push({
        hostname,
        duid: client === '*' ? '' : hexId(client),
        iaid: Number(iaid).toString(16),
        addresses: [ip],
        prefixes: [],
        valid: Number(exp) === 0 ? 0 : Math.max(0, Number(exp) - now),
        device: '',
        odhcpd: false,
      });
    } else if (/^\d+$/.test(exp)) {
      v4.push({ expires: Number(exp), mac: normMac(id), ip, hostname, ...(client !== '*' && clientIdDuid(client)) });
    }
  }
  return { v4, v6 };
}

// A lease file that does not exist yet holds no leases.
export async function leaseFile(path: string) {
  return parseLeaseFile(await readFile(path), Math.floor(Date.now() / 1000));
}

export async function leases(path = '/tmp/dhcp.leases'): Promise<Lease[]> {
  return (await leaseFile(path)).v4;
}

// odhcpd's ubus object is absent when odhcpd isn't installed or built without ubus; then it has no leases.
async function odhcpd<T>(method: string): Promise<T | undefined> {
  try {
    return await call<T>('dhcp', method);
  } catch (e) {
    if (e instanceof RpcError && (e.code === UBUS_NOT_FOUND || e.code === UBUS_METHOD_NOT_FOUND)) return undefined;
    throw e;
  }
}

const INFINITE = 0xffffffff;

interface RawLease4 {
  mac?: string;
  address?: string;
  hostname?: string;
  valid?: number;
  duid?: string;
  iaid?: number | string;
  'accept-reconf'?: boolean;
  reconfiguring?: boolean;
}

// odhcpd reports the MAC as bare hex on older versions.
const colonMac = (m: string) => normMac(/^[0-9a-f]{12}$/i.test(m) ? (m.match(/../g) ?? []).join(':') : m);

export function parseLeases4(
  r: { device?: Record<string, { leases?: RawLease4[] }> } | undefined,
  now: number,
): Lease[] {
  return Object.entries(r?.device ?? {}).flatMap(([device, d]) =>
    (d.leases ?? []).map((l) => ({
      expires: l.valid === undefined || l.valid === INFINITE || l.valid < 0 ? 0 : now + l.valid,
      mac: colonMac(l.mac ?? ''),
      ip: l.address ?? '',
      hostname: l.hostname ?? '',
      device,
      acceptReconf: l['accept-reconf'] === true,
      reconfiguring: l.reconfiguring === true,
      ...(l.duid ? { duid: hexId(l.duid) } : {}),
      ...(l.iaid !== undefined ? { iaid: typeof l.iaid === 'number' ? l.iaid.toString(16) : l.iaid } : {}),
    })),
  );
}

export async function odhcpdLeases4(): Promise<Lease[]> {
  return parseLeases4(await odhcpd('ipv4leases'), Math.floor(Date.now() / 1000));
}

interface RawLease6 {
  hostname?: string;
  duid: string;
  iaid?: number;
  valid: number;
  type?: string;
  'accept-reconf'?: boolean;
  reconfiguring?: boolean;
  'ipv6-addr'?: { address: string }[];
  'ipv6-prefix'?: { address: string; 'prefix-length'?: number }[];
}

export function parseLeases6(r: { device?: Record<string, { leases?: RawLease6[] }> } | undefined): Lease6[] {
  return Object.entries(r?.device ?? {}).flatMap(([device, d]) =>
    (d.leases ?? []).map((l) => ({
      device,
      hostname: l.hostname ?? '',
      duid: hexId(l.duid),
      ...(l.iaid !== undefined ? { iaid: l.iaid.toString(16) } : {}),
      valid: l.valid === INFINITE || l.valid < 0 ? 0 : l.valid,
      addresses: (l['ipv6-addr'] ?? []).map((a) => a.address),
      prefixes: (l['ipv6-prefix'] ?? []).map((p) => `${p.address}/${p['prefix-length'] ?? 64}`),
      odhcpd: true,
      acceptReconf: l['accept-reconf'] === true,
      reconfiguring: l.reconfiguring === true,
      ...(l.type ? { type: l.type } : {}),
    })),
  );
}

export async function leases6(): Promise<Lease6[]> {
  return parseLeases6(await odhcpd('ipv6leases'));
}

export async function neighbors(): Promise<Neighbor[]> {
  return (await proc('/proc/net/arp'))
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length >= 6 && p[2] !== '0x0')
    .map((p) => ({ ip: p[0] ?? '', mac: normMac(p[3] ?? ''), dev: p[5] ?? '' }));
}

// iwinfo is absent on devices without Wi-Fi, which simply means no stations.
export async function stations(): Promise<Station[]> {
  const { devices: ifs = [] } = await call<{ devices?: string[] }>('iwinfo', 'devices').catch((e: unknown) => {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return { devices: [] };
    throw e;
  });
  const lists = await Promise.all(
    ifs.map((d) => call<{ results: Omit<Station, 'ifname'>[] }>('iwinfo', 'assoclist', { device: d })),
  );
  return lists.flatMap((l, i) => l.results.map((s) => ({ ...s, ifname: ifs[i] ?? '', mac: normMac(s.mac) })));
}

export function ipv4(s: IfaceStatus | undefined): string[] {
  return (s?.['ipv4-address'] ?? []).map((a) => `${a.address}/${a.mask}`);
}

export function ipv6(s: IfaceStatus | undefined): string[] {
  return [...(s?.['ipv6-address'] ?? []), ...(s?.['ipv6-prefix-assignment'] ?? [])].map(
    (a) => `${a.address}/${a.mask}`,
  );
}

export function gateway(s: IfaceStatus | undefined): string | undefined {
  return s?.route?.find((r) => r.target === '0.0.0.0' && r.mask === 0)?.nexthop;
}
