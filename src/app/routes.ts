import type { ComponentType } from 'preact';
import { addinRoutes } from '../addins/registry';
import { features } from '../lib/features';
import { load } from '../lib/uci';

type Loader = () => Promise<ComponentType>;

export interface Route {
  path: string;
  title: string;
  load: Loader;
  // Shown in the menu only when this resolves to true, like LuCI's menu dependencies.
  when?: () => Promise<boolean>;
}

export interface NavGroup {
  title: string;
  routes: Route[];
}

export const nav: NavGroup[] = [
  {
    title: 'Status',
    routes: [
      { path: '/', title: 'Overview', load: () => import('../features/status/Overview').then((m) => m.Overview) },
      { path: '/metrics', title: 'Metrics', load: () => import('../features/status/Metrics').then((m) => m.Metrics) },
      { path: '/logs', title: 'Logs', load: () => import('../features/status/Logs').then((m) => m.Logs) },
      {
        path: '/processes',
        title: 'Processes',
        load: () => import('../features/status/Processes').then((m) => m.Processes),
      },
    ],
  },
  {
    title: 'Setup',
    routes: [
      {
        path: '/setup/network',
        title: 'Add a network',
        load: () => import('../features/setup/NetworkWizard').then((m) => m.NetworkWizard),
      },
      {
        path: '/setup/expose',
        title: 'Expose a device',
        load: () => import('../features/setup/ExposeWizard').then((m) => m.ExposeWizard),
      },
    ],
  },
  {
    title: 'Network',
    routes: [
      {
        path: '/network/interfaces',
        title: 'Interfaces',
        load: () => import('../features/network/Interfaces').then((m) => m.Interfaces),
      },
      {
        path: '/network/devices',
        title: 'Devices & VLANs',
        load: () => import('../features/network/Devices').then((m) => m.Devices),
      },
      {
        path: '/network/switch',
        title: 'Switch',
        load: () => import('../features/network/Switch').then((m) => m.Switch),
        when: async () => (await features()).swconfig && (await load('network')).some((s) => s['.type'] === 'switch'),
      },
      {
        path: '/network/wireless',
        title: 'Wireless',
        load: () => import('../features/network/Wireless').then((m) => m.Wireless),
      },
      {
        path: '/network/channels',
        title: 'Channel analysis',
        load: () => import('../features/network/ChannelAnalysis').then((m) => m.ChannelAnalysis),
      },
      {
        path: '/network/routes',
        title: 'Routes',
        load: () => import('../features/network/Routes').then((m) => m.Routes),
      },
      {
        path: '/network/diagnostics',
        title: 'Diagnostics',
        load: () => import('../features/network/Diagnostics').then((m) => m.Diagnostics),
      },
    ],
  },
  {
    title: 'DHCP & DNS',
    routes: [
      {
        path: '/dhcp/leases',
        title: 'Clients & leases',
        load: () => import('../features/dhcp/Leases').then((m) => m.Leases),
      },
      {
        path: '/dhcp/static',
        title: 'Static leases',
        load: () => import('../features/dhcp/StaticLeases').then((m) => m.StaticLeases),
      },
      { path: '/dhcp/pools', title: 'DHCP pools', load: () => import('../features/dhcp/Pools').then((m) => m.Pools) },
      {
        path: '/dhcp/server',
        title: 'DHCP server',
        load: () => import('../features/dhcp/DhcpServer').then((m) => m.DhcpServer),
      },
      { path: '/dhcp/dns', title: 'DNS', load: () => import('../features/dhcp/Dns').then((m) => m.Dns) },
      {
        path: '/dhcp/records',
        title: 'DNS records',
        load: () => import('../features/dhcp/Records').then((m) => m.Records),
      },
    ],
  },
  {
    title: 'Firewall',
    routes: [
      {
        path: '/firewall/zones',
        title: 'Zones',
        load: () => import('../features/firewall/Zones').then((m) => m.Zones),
      },
      {
        path: '/firewall/forwards',
        title: 'Port forwards',
        load: () => import('../features/firewall/Rules').then((m) => m.PortForwards),
      },
      {
        path: '/firewall/rules',
        title: 'Traffic rules',
        load: () => import('../features/firewall/Rules').then((m) => m.TrafficRules),
      },
      {
        path: '/firewall/nat',
        title: 'NAT rules',
        load: () => import('../features/firewall/Rules').then((m) => m.NatRules),
      },
      {
        path: '/firewall/ipsets',
        title: 'IP sets',
        load: () => import('../features/firewall/IpSets').then((m) => m.IpSets),
      },
      {
        path: '/firewall/status',
        title: 'Firewall status',
        load: () => import('../features/firewall/Status').then((m) => m.FirewallStatus),
      },
    ],
  },
  {
    title: 'System',
    routes: [
      { path: '/system', title: 'General', load: () => import('../features/system/General').then((m) => m.General) },
      {
        path: '/system/admin',
        title: 'Administration',
        load: () => import('../features/system/Admin').then((m) => m.Admin),
      },
      {
        path: '/system/software',
        title: 'Software',
        load: () => import('../features/system/Software').then((m) => m.Software),
      },
      {
        path: '/system/repokeys',
        title: 'Repository keys',
        load: () => import('../features/system/RepoKeys').then((m) => m.RepoKeys),
      },
      {
        path: '/system/startup',
        title: 'Startup',
        load: () => import('../features/system/Startup').then((m) => m.Startup),
      },
      {
        path: '/system/cron',
        title: 'Scheduled tasks',
        load: () => import('../features/system/Cron').then((m) => m.Cron),
      },
      {
        path: '/system/mounts',
        title: 'Mount points',
        load: () => import('../features/system/Mounts').then((m) => m.Mounts),
      },
      { path: '/system/leds', title: 'LEDs', load: () => import('../features/system/Leds').then((m) => m.Leds) },
      {
        path: '/system/maintenance',
        title: 'Backup & flash',
        load: () => import('../features/system/Maintenance').then((m) => m.Maintenance),
      },
      {
        path: '/system/upgrade',
        title: 'Firmware upgrade',
        load: () => import('../features/system/Upgrade').then((m) => m.Upgrade),
      },
      { path: '/system/uci', title: 'UCI editor', load: () => import('../features/uci').then((m) => m.UciEditor) },
      {
        path: '/system/addins',
        title: 'Add-ins',
        load: () => import('../features/system/Addins').then((m) => m.Addins),
      },
    ],
  },
];

// The core menu plus the pages of loaded add-ins, appended to their groups.
export function navigation(): NavGroup[] {
  const extra = addinRoutes();
  return nav.map((g) => ({ ...g, routes: [...g.routes, ...extra.filter((r) => r.group === g.title)] }));
}
