import type { ComponentType } from 'preact';

type Loader = () => Promise<ComponentType>;

export interface Route {
  path: string;
  title: string;
  load: Loader;
}

export interface NavGroup {
  title: string;
  routes: Route[];
}

const status = () => import('../features/status');
const network = () => import('../features/network');
const dhcp = () => import('../features/dhcp');
const firewall = () => import('../features/firewall');
const system = () => import('../features/system');
const setup = () => import('../features/setup');

export const nav: NavGroup[] = [
  {
    title: 'Status',
    routes: [
      { path: '/', title: 'Overview', load: () => status().then((m) => m.Overview) },
      { path: '/metrics', title: 'Metrics', load: () => status().then((m) => m.Metrics) },
      { path: '/logs', title: 'Logs', load: () => status().then((m) => m.Logs) },
      { path: '/processes', title: 'Processes', load: () => status().then((m) => m.Processes) },
    ],
  },
  {
    title: 'Setup',
    routes: [
      { path: '/setup/network', title: 'Add a network', load: () => setup().then((m) => m.NetworkWizard) },
      { path: '/setup/expose', title: 'Expose a device', load: () => setup().then((m) => m.ExposeWizard) },
    ],
  },
  {
    title: 'Network',
    routes: [
      { path: '/network/interfaces', title: 'Interfaces', load: () => network().then((m) => m.Interfaces) },
      { path: '/network/devices', title: 'Devices & VLANs', load: () => network().then((m) => m.Devices) },
      { path: '/network/wireless', title: 'Wireless', load: () => network().then((m) => m.Wireless) },
      { path: '/network/routes', title: 'Routes', load: () => network().then((m) => m.Routes) },
      { path: '/network/diagnostics', title: 'Diagnostics', load: () => network().then((m) => m.Diagnostics) },
    ],
  },
  {
    title: 'DHCP & DNS',
    routes: [
      { path: '/dhcp/leases', title: 'Clients & leases', load: () => dhcp().then((m) => m.Leases) },
      { path: '/dhcp/static', title: 'Static leases', load: () => dhcp().then((m) => m.StaticLeases) },
      { path: '/dhcp/pools', title: 'DHCP pools', load: () => dhcp().then((m) => m.Pools) },
      { path: '/dhcp/dns', title: 'DNS', load: () => dhcp().then((m) => m.Dns) },
    ],
  },
  {
    title: 'Firewall',
    routes: [
      { path: '/firewall/zones', title: 'Zones', load: () => firewall().then((m) => m.Zones) },
      { path: '/firewall/forwards', title: 'Port forwards', load: () => firewall().then((m) => m.PortForwards) },
      { path: '/firewall/rules', title: 'Traffic rules', load: () => firewall().then((m) => m.TrafficRules) },
      { path: '/firewall/nat', title: 'NAT rules', load: () => firewall().then((m) => m.NatRules) },
    ],
  },
  {
    title: 'System',
    routes: [
      { path: '/system', title: 'General', load: () => system().then((m) => m.General) },
      { path: '/system/admin', title: 'Administration', load: () => system().then((m) => m.Admin) },
      { path: '/system/software', title: 'Software', load: () => system().then((m) => m.Software) },
      { path: '/system/startup', title: 'Startup', load: () => system().then((m) => m.Startup) },
      { path: '/system/cron', title: 'Scheduled tasks', load: () => system().then((m) => m.Cron) },
      { path: '/system/maintenance', title: 'Backup & flash', load: () => system().then((m) => m.Maintenance) },
      { path: '/system/upgrade', title: 'Firmware upgrade', load: () => system().then((m) => m.Upgrade) },
      { path: '/system/uci', title: 'UCI editor', load: () => import('../features/uci').then((m) => m.UciEditor) },
    ],
  },
];

export const routes = nav.flatMap((g) => g.routes);
