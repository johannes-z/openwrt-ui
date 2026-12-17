// Which daemon serves DHCP, as in LuCI's tools/dhcp.js: odhcpd takes DHCPv6 when installed, and DHCPv4 with maindhcp.
import type { Features } from '../../lib/features';
import { bool, opt, type Section } from '../../lib/uci';

export type Daemon = 'dnsmasq' | 'odhcpd';

export interface Roles {
  dnsmasq: boolean;
  odhcpd: boolean;
  v4?: Daemon;
  v6?: Daemon;
  dnsmasqDhcp: boolean;
  // odhcpd serves on at least one dhcp section.
  odhcpdV4: boolean;
  odhcpdV6: boolean;
}

export const odhcpdSection = (dhcp: Section[]) => dhcp.find((s) => s['.type'] === 'odhcpd');

export function odhcpdServesV4(s: Section) {
  return opt(s, 'dhcpv4') === 'server';
}

// A hybrid downstream acts as a server.
export function odhcpdServesV6(s: Section) {
  const mode = opt(s, 'dhcpv6');
  return mode === 'server' || (mode === 'hybrid' && !bool(s, 'master'));
}

export function roles(f: Features, dhcp: Section[]): Roles {
  const dnsmasq = f.dnsmasq !== undefined;
  const odhcpd = f.odhcpd !== undefined || f.odhcpd_bin;
  const maindhcp = odhcpd && bool(odhcpdSection(dhcp), 'maindhcp');
  const v4: Daemon | undefined = maindhcp
    ? f.odhcpd?.has('dhcpv4')
      ? 'odhcpd'
      : undefined
    : dnsmasq
      ? 'dnsmasq'
      : undefined;
  const v6: Daemon | undefined = odhcpd ? 'odhcpd' : f.dnsmasq?.has('dhcpv6') ? 'dnsmasq' : undefined;
  const pools = dhcp.filter((s) => s['.type'] === 'dhcp');
  return {
    dnsmasq,
    odhcpd,
    v4,
    v6,
    dnsmasqDhcp: v4 === 'dnsmasq' || v6 === 'dnsmasq',
    odhcpdV4: v4 === 'odhcpd' && pools.some(odhcpdServesV4),
    odhcpdV6: v6 === 'odhcpd' && pools.some(odhcpdServesV6),
  };
}

export const instances = (dhcp: Section[]) => dhcp.filter((s) => s['.type'] === 'dnsmasq');

export function instanceLabel(s: Section, all: Section[]) {
  if (!s['.anonymous']) return `Instance "${s['.name']}"`;
  const i = all.indexOf(s);
  return i <= 0 ? 'Default instance' : `Unnamed instance #${i + 1}`;
}

// The [value, label] of an instance for a host's or boot section's "instance" option, as LuCI shows it.
export function instanceOption(s: Section, all: Section[]): [string, string] {
  const extra = [opt(s, 'domain') && `domain ${opt(s, 'domain')}`, opt(s, 'local') && `local ${opt(s, 'local')}`];
  return [s['.name'], [instanceLabel(s, all), ...extra.filter(Boolean)].join(', ')];
}

// Default lease file of the dnsmasq init script; every instance may name its own.
export const DEFAULT_LEASEFILE = '/tmp/dhcp.leases';

export function leaseFiles(dhcp: Section[]) {
  return [...new Set(instances(dhcp).map((s) => opt(s, 'leasefile') || DEFAULT_LEASEFILE))];
}
