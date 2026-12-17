import type { IfaceStatus } from '../../lib/device';

const isDefault = (r: { target: string; mask: number }, v6: boolean) =>
  r.mask === 0 && r.target === (v6 ? '::' : '0.0.0.0');

// LuCI's getWANNetworks()/getWAN6Networks(): interfaces that hold a default route of that family.
export function upstreams(ifaces: IfaceStatus[], v6: boolean) {
  return ifaces.filter((i) => (i.route ?? []).some((r) => isDefault(r, v6)));
}

export function upstreamGateway(i: IfaceStatus, v6: boolean) {
  return (i.route ?? []).find((r) => isDefault(r, v6))?.nexthop;
}

// Remaining DHCP lease time as LuCI's getExpiry(): netifd reports the lease time, not when it was obtained.
export function leaseRemaining(i: IfaceStatus): number | undefined {
  const lt = i.data?.leasetime;
  if (typeof lt !== 'number' || typeof i.uptime !== 'number' || lt <= 0) return undefined;
  return Math.max(0, lt - (i.uptime % lt));
}

export function upstreamAddrs(i: IfaceStatus, v6: boolean): string[] {
  if (!v6) return (i['ipv4-address'] ?? []).map((a) => `${a.address}/${a.mask}`);
  return [
    ...(i['ipv6-address'] ?? []).map((a) => `${a.address}/${a.mask}`),
    ...(i['ipv6-prefix-assignment'] ?? []).flatMap((a) =>
      a['local-address'] ? [`${a['local-address'].address}/${a['local-address'].mask}`] : [],
    ),
  ];
}

export function upstreamDns(i: IfaceStatus, v6: boolean) {
  return (i['dns-server'] ?? []).filter((a) => a.includes(':') === v6);
}
