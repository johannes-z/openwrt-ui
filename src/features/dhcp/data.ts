import * as dev from '../../lib/device';
import { type Features, features, useFeatures } from '../../lib/features';
import { useConfigs, useData } from '../../lib/hooks';
import { sortInterfaces } from '../../lib/order';
import { RpcError, UBUS_PERMISSION_DENIED } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt } from '../../lib/uci';
import { ubusMethods } from '../../lib/ubus-list';
import { DEFAULT_LEASEFILE, instances, leaseFiles, roles } from './daemons';
import { mergeClients, pools } from './model';

// Leases of every dnsmasq lease file, plus odhcpd's when it serves DHCPv4; files this login may not read are listed.
async function allLeases(f: Features) {
  const dhcp = await uci.load('dhcp');
  const r = roles(f, dhcp);
  const unreadable: string[] = [];
  const files = r.dnsmasq ? leaseFiles(dhcp) : [];
  const parsed = await Promise.all(
    files.map((path) =>
      dev.leaseFile(path).catch((e: unknown) => {
        // The ACL grants read-only logins only /tmp/dhcp.leases and administrators /tmp/dhcp.leases*.
        if (e instanceof RpcError && e.code === UBUS_PERMISSION_DENIED && path !== DEFAULT_LEASEFILE) {
          unreadable.push(path);
          return { v4: [], v6: [] };
        }
        throw e;
      }),
    ),
  );
  const [odhcpd4, odhcpd6] = await Promise.all([
    r.v4 === 'odhcpd' ? dev.odhcpdLeases4() : [],
    r.odhcpd ? dev.leases6() : [],
  ]);
  return {
    leases: [...parsed.flatMap((p) => p.v4), ...odhcpd4],
    leases6: [...parsed.flatMap((p) => p.v6), ...odhcpd6],
    unreadable,
  };
}

export function useDhcp() {
  const cfg = useConfigs('network', 'dhcp', 'firewall');
  const feat = useFeatures();
  const live = useData(
    async () => {
      const f = await features();
      const [l, arp, stations, methods] = await Promise.all([
        allLeases(f),
        dev.neighbors(),
        dev.stations(),
        ubusMethods('dhcp'),
      ]);
      return { ...l, arp, stations, methods };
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
  const dnsmasq = instances(dhcp)[0];
  const f = feat.data;
  return {
    ready: cfg.status !== 'loading' && live.status !== 'loading' && feat.status !== 'loading',
    error: cfg.error ?? live.error ?? feat.error,
    network,
    firewall,
    dhcp,
    hosts,
    pools: allPools,
    clients,
    dnsmasq,
    features: f,
    roles: f && roles(f, dhcp),
    leases: l?.leases ?? [],
    leases6: l?.leases6 ?? [],
    unreadableLeaseFiles: l?.unreadable ?? [],
    canRemoveLease4: l?.methods.has('remove_active_lease4') === true,
    canRemoveLease6: l?.methods.has('remove_active_lease6') === true,
    domain: opt(dnsmasq, 'domain') ?? 'lan',
  };
}
