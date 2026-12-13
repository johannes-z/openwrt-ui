import * as dev from '../../lib/device';
import { useConfigs, useData } from '../../lib/hooks';
import { sortInterfaces } from '../../lib/order';
import { opt } from '../../lib/uci';
import { mergeClients, pools } from './model';

export function useDhcp() {
  const cfg = useConfigs('network', 'dhcp', 'firewall');
  const live = useData(
    async () => {
      const [leases, leases6, arp, stations] = await Promise.all([
        dev.leases(),
        dev.leases6(),
        dev.neighbors(),
        dev.stations(),
      ]);
      return { leases, leases6, arp, stations };
    },
    [],
    10000,
  );
  const network = cfg.data?.network ?? [];
  const dhcp = cfg.data?.dhcp ?? [];
  const hosts = dhcp.filter((s) => s['.type'] === 'host');
  const firewall = cfg.data?.firewall ?? [];
  const allPools = sortInterfaces(pools(network, dhcp), (p) => p.iface, network, firewall);
  const l = live.data;
  const clients = l ? mergeClients(l.leases, hosts, l.arp, l.stations, allPools) : [];
  const dnsmasq = dhcp.find((s) => s['.type'] === 'dnsmasq');
  return {
    ready: cfg.status !== 'loading' && live.status !== 'loading',
    error: cfg.error ?? live.error,
    network,
    firewall,
    dhcp,
    hosts,
    pools: allPools,
    clients,
    dnsmasq,
    leases: l?.leases ?? [],
    leases6: l?.leases6 ?? [],
    domain: opt(dnsmasq, 'domain') ?? 'lan',
  };
}
