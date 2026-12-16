// Read-only runtime state of the router (netifd, iwinfo, procfs, dnsmasq lease file).
import { call, exec, readFile, RpcError, UBUS_NOT_FOUND } from './rpc';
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
  'ipv6-prefix-assignment'?: Addr[];
  route?: { target: string; mask: number; nexthop: string }[];
  'dns-server'?: string[];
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
  expires: number;
  mac: string;
  ip: string;
  hostname: string;
}

export interface Lease6 {
  hostname: string;
  duid: string;
  addresses: string[];
  valid: number;
  device: string;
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

export async function leases(path = '/tmp/dhcp.leases'): Promise<Lease[]> {
  return (await readFile(path))
    .split('\n')
    .map((l) => l.split(' '))
    .filter((p) => p.length >= 4)
    .map(([exp = '0', mac = '', ip = '', host = '']) => ({
      expires: Number(exp),
      mac: normMac(mac),
      ip,
      hostname: host === '*' ? '' : host,
    }));
}

interface RawLease6 {
  hostname?: string;
  duid: string;
  valid: number;
  'ipv6-addr'?: { address: string }[];
}

// odhcpd's ubus object is absent when odhcpd isn't installed; that is a valid "no IPv6 leases" state.
export async function leases6(): Promise<Lease6[]> {
  try {
    const r = await call<{ device?: Record<string, { leases: RawLease6[] }> }>('dhcp', 'ipv6leases');
    return Object.entries(r.device ?? {}).flatMap(([device, d]) =>
      d.leases.map((l) => ({
        device,
        hostname: l.hostname ?? '',
        duid: l.duid,
        valid: l.valid,
        addresses: (l['ipv6-addr'] ?? []).map((a) => a.address),
      })),
    );
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return [];
    throw e;
  }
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
