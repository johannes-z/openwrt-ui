import * as dev from '../../lib/device';
import { features } from '../../lib/features';
import { useData } from '../../lib/hooks';
import { useRef } from 'preact/hooks';
import { type Helper, loadHelpers } from './helpers';

export interface FwEnv {
  // firewall4 (nftables) rather than firewall3 (iptables).
  fw4: boolean;
  helpers: Helper[];
  devices: string[];
  // The router's own addresses with their interface, offered for SNAT and external-address fields.
  localIps: { address: string; iface: string; v6: boolean }[];
}

async function loadEnv(): Promise<FwEnv> {
  const f = await features();
  const [helpers, devs, ifaces] = await Promise.all([loadHelpers(f.firewall4), dev.devices(), dev.interfaces()]);
  const localIps = ifaces
    .filter((i) => i.interface !== 'loopback')
    .flatMap((i) => [
      ...dev.ipv4(i).map((a) => ({ address: a.split('/')[0] ?? a, iface: i.interface, v6: false })),
      ...dev.ipv6(i).map((a) => ({ address: a.split('/')[0] ?? a, iface: i.interface, v6: true })),
    ]);
  return { fw4: f.firewall4, helpers, devices: Object.keys(devs).sort(), localIps };
}

// Loaded once per page: none of it depends on staged UCI changes, which make useData run again.
export function useFwEnv() {
  const loaded = useRef<Promise<FwEnv>>(undefined);
  return useData(() => {
    loaded.current ??= loadEnv().catch((e: unknown) => {
      loaded.current = undefined;
      throw e;
    });
    return loaded.current;
  });
}
