// Option names, defaults and dependencies follow LuCI's tools/network.js addDeviceOptions so configs stay interchangeable.
import { isIp4, isIp6, isMac } from '../../lib/net';
import type { DevStatus } from '../../lib/device';
import type { Options } from '../../lib/uci';

export const isWifi = (n: string) => /^(phy\d|wlan)/.test(n);

export type DevType = '' | 'bridge' | '8021q' | '8021ad' | 'macvlan' | 'veth' | 'bonding' | 'vrf';

export const TYPE_LABELS: Record<DevType, string> = {
  '': 'Network device',
  bonding: 'Bonding/Aggregation device',
  bridge: 'Bridge device',
  '8021q': 'VLAN (802.1q)',
  '8021ad': 'VLAN (802.1ad)',
  macvlan: 'MAC VLAN',
  veth: 'Virtual Ethernet',
  vrf: 'VRF device',
};

// Types offered for new sections; bonding and VRF need their kernel modules.
export function availableTypes(f: { bonding: boolean; vrf: boolean }): DevType[] {
  return [
    '',
    ...(f.bonding ? (['bonding'] as const) : []),
    'bridge',
    '8021q',
    '8021ad',
    'macvlan',
    'veth',
    ...(f.vrf ? (['vrf'] as const) : []),
  ];
}

export function asDevType(t: string | undefined): DevType {
  if (t === 'vlan') return '8021q';
  return t === 'bridge' ||
    t === '8021q' ||
    t === '8021ad' ||
    t === 'macvlan' ||
    t === 'veth' ||
    t === 'bonding' ||
    t === 'vrf'
    ? t
    : '';
}

// netifd's device status, including fields lib/device's summary type leaves out.
export interface DevDetail extends DevStatus {
  'link-supported'?: string[];
  'link-advertising'?: string[];
  'link-partner-advertising'?: string[];
  pse?: Record<string, unknown>;
  txqueuelen?: number;
  [setting: string]: unknown;
}

const LINK_MODE = /^(\d+)base(\w+)-(H|F)$/;
const FALLBACK_LINK_MODES = [
  '10baseT-F',
  '10baseT-H',
  '100baseT-F',
  '100baseT-H',
  '1000baseT-F',
  '2500baseT-F',
  '5000baseT-F',
  '10000baseT-F',
  '14000baseT-F',
  '20000baseT-F',
  '25000baseT-F',
  '40000baseT-F',
  '50000baseT-F',
  '56000baseT-F',
  '80000baseT-F',
  '100000baseT-F',
  '200000baseT-F',
  '400000baseT-F',
  '800000baseT-F',
  '1600000baseT-F',
];

// Distinct speeds (Mbit/s) from the link modes the device reports, or every standard speed when it reports none.
export function linkSpeeds(st: DevDetail | undefined): number[] {
  const modes = [
    ...(st?.['link-advertising'] ?? []),
    ...(st?.['link-partner-advertising'] ?? []),
    ...(st?.['link-supported'] ?? []),
  ];
  const speeds = (modes.length ? modes : FALLBACK_LINK_MODES).flatMap((m) => {
    const s = LINK_MODE.exec(m)?.[1];
    return s ? [Number(s)] : [];
  });
  return [...new Set(speeds)].sort((a, b) => a - b);
}

export function formatSpeed(mbit: number) {
  const units = ['Mbps', 'Gbps', 'Tbps', 'Pbps'];
  let v = mbit;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v}${units[i] ?? ''}`;
}

export function validQosMap(v: string) {
  const m = /^(\d+):(\d+)$/.exec(v);
  return !!m && Number(m[1]) <= 0xffffffff && Number(m[2]) <= 0xffffffff;
}

export interface Ctx {
  type: DevType;
  v: (k: string) => string;
  isNew: boolean;
  status?: DevDetail;
  parentMtu?: number;
  bridgePort: boolean;
  hasPse: boolean;
  speeds: number[];
  tables: [string, string][];
}

export type Tab = 'general' | 'advanced' | 'brport' | 'pse';

type Base = { key: string; label: string; tab: Tab; hint?: string; show?: (c: Ctx) => boolean };
export type Field = Base &
  (
    | {
        kind: 'text';
        placeholder?: (c: Ctx) => string;
        validate?: (v: string, c: Ctx) => string | false;
        mono?: boolean;
        suggest?: (c: Ctx) => [string, string][];
      }
    | { kind: 'list'; placeholder?: string; validate: (v: string) => boolean }
    | { kind: 'flag'; dflt?: (c: Ctx) => boolean }
    // Kernel default shown from netifd's device status when it reports the setting.
    | { kind: 'tristate'; statusKey?: string }
    // Numeric aliases are the kernel's enum values that LuCI displays by name.
    | { kind: 'select'; options: (c: Ctx) => [string, string][]; aliases?: string[]; dflt?: string }
  );

const uint = (v: string) => /^\d+$/.test(v);
const range = (lo: number, hi: number) => (v: string) =>
  v !== '' && !(uint(v) && Number(v) >= lo && Number(v) <= hi) && `Expecting a value between ${lo} and ${hi}`;
const unsigned = (v: string) => v !== '' && !uint(v) && 'Expecting a non-negative number';
const is =
  (...types: DevType[]) =>
  (c: Ctx) =>
    types.includes(c.type);
const bond =
  (...policies: string[]) =>
  (c: Ctx) =>
    c.type === 'bonding' && (policies.length === 0 || policies.includes(policy(c)));
const policy = (c: Ctx) => canonical(c.v('policy'), BOND_POLICIES, 'balance-rr');
const monitor = (c: Ctx) => canonical(c.v('monitor_mode'), ['', 'arp', 'mii'], 'mii');
const opts =
  (...o: [string, string][]) =>
  () =>
    o;
const tri = (key: string, label: string, tab: Tab, extra: Partial<Base> = {}, statusKey = key): Field => ({
  key,
  label,
  tab,
  kind: 'tristate',
  statusKey,
  ...extra,
});
const ipv6On = (c: Ctx) => c.v('ipv6') !== '0';
const multicastOn = (c: Ctx) => c.v('multicast') !== '0';

const BOND_POLICIES = [
  'active-backup',
  'balance-rr',
  'balance-xor',
  'broadcast',
  '802.3ad',
  'balance-tlb',
  'balance-alb',
];

// Maps netifd's numeric enum spellings ("1") to names ("balance-rr"); unknown or empty values give the default.
export function canonical(v: string, names: string[], dflt: string) {
  if (names.includes(v) && v !== '') return v;
  const n = /^\d+$/.test(v) ? names[Number(v)] : undefined;
  return n || dflt;
}

export const FIELDS: Field[] = [
  {
    key: 'policy',
    label: 'Bonding policy',
    tab: 'general',
    kind: 'select',
    show: is('bonding'),
    aliases: BOND_POLICIES,
    dflt: 'balance-rr',
    options: opts(
      ['active-backup', 'Active backup'],
      ['balance-rr', 'Round robin'],
      ['balance-xor', 'Transmit hash - balance-xor'],
      ['broadcast', 'Broadcast'],
      ['802.3ad', 'LACP - 802.3ad'],
      ['balance-tlb', 'Adaptive transmit load balancing'],
      ['balance-alb', 'Adaptive load balancing'],
    ),
  },
  {
    key: 'all_ports_active',
    label: 'All ports active',
    hint: 'Allow receiving on inactive ports',
    tab: 'general',
    kind: 'flag',
    show: is('bonding'),
  },
  {
    key: 'dynamic_lb',
    label: 'Dynamic load balance',
    hint: 'Distribute traffic according to port load',
    tab: 'general',
    kind: 'flag',
    show: bond('balance-tlb'),
  },
  {
    key: 'xmit_hash_policy',
    label: 'Slave selection hash policy',
    tab: 'advanced',
    kind: 'select',
    show: bond('balance-xor', '802.3ad', 'balance-tlb'),
    aliases: ['layer2', 'layer2+3', 'layer3+4', '', 'encap2+3', 'encap3+4'],
    dflt: '',
    options: opts(
      ['', 'default'],
      ['layer2', 'Layer 2'],
      ['layer2+3', 'Layer 2+3'],
      ['layer3+4', 'Layer 3+4'],
      ['encap2+3', 'Encap 2+3'],
      ['encap3+4', 'Encap 3+4'],
    ),
  },
  {
    key: 'ad_actor_system',
    label: 'MAC address for LACPDUs',
    tab: 'advanced',
    kind: 'text',
    mono: true,
    show: bond('802.3ad'),
    validate: (v) => v !== '' && !isMac(v) && 'Invalid MAC address',
  },
  {
    key: 'ad_actor_sys_prio',
    label: 'AD system priority',
    tab: 'advanced',
    kind: 'text',
    show: bond('802.3ad'),
    placeholder: () => '65535',
    validate: range(1, 65535),
  },
  {
    key: 'ad_select',
    label: '802.3ad aggregation logic',
    tab: 'advanced',
    kind: 'select',
    show: bond('802.3ad'),
    aliases: ['stable', 'bandwidth', 'count'],
    dflt: '',
    options: opts(['', 'default'], ['stable', 'Stable'], ['bandwidth', 'Bandwidth'], ['count', 'Count']),
  },
  {
    key: 'lacp_rate',
    label: '802.3ad LACPDU packet rate',
    tab: 'advanced',
    kind: 'select',
    show: bond('802.3ad'),
    aliases: ['slow', 'fast'],
    dflt: '',
    options: opts(['', 'default'], ['slow', 'Slow (every 30 seconds)'], ['fast', 'Fast (every second)']),
  },
  {
    key: 'min_links',
    label: 'Min links',
    hint: 'Minimum number of active links',
    tab: 'advanced',
    kind: 'text',
    show: bond('802.3ad'),
    placeholder: () => '1',
    validate: unsigned,
  },
  {
    key: 'packets_per_port',
    label: 'Packets per slave',
    hint: 'Packets sent through a slave before moving to the next; 0 picks one at random',
    tab: 'advanced',
    kind: 'text',
    show: bond('balance-rr'),
    placeholder: () => '1',
    validate: range(0, 65535),
  },
  {
    key: 'lp_interval',
    label: 'Learning packets interval',
    hint: 'Seconds between sent learning packets',
    tab: 'advanced',
    kind: 'text',
    show: bond('balance-tlb', 'balance-alb'),
    placeholder: () => '1',
    validate: unsigned,
  },
  {
    key: 'resend_igmp',
    label: 'IGMP reports',
    hint: 'Membership reports issued after a failover',
    tab: 'advanced',
    kind: 'text',
    show: bond(),
    placeholder: () => '1',
    validate: range(0, 255),
  },
  {
    key: 'num_peer_notif',
    label: 'Peer notifications',
    hint: 'Notifications issued after a failover',
    tab: 'advanced',
    kind: 'text',
    show: bond(),
    placeholder: () => '1',
    validate: range(0, 255),
  },
  {
    key: 'primary_reselect',
    label: 'Primary port reselection policy',
    tab: 'advanced',
    kind: 'select',
    show: bond(),
    aliases: ['always', 'better', 'failure'],
    dflt: 'always',
    options: opts(['always', 'Always'], ['better', 'Better'], ['failure', 'Failure']),
  },
  {
    key: 'failover_mac',
    label: 'MAC address selection policy',
    tab: 'advanced',
    kind: 'select',
    show: bond(),
    aliases: ['none', 'active', 'follow'],
    dflt: 'none',
    options: opts(['none', 'none'], ['active', 'Active'], ['follow', 'Follow']),
  },
  {
    key: 'monitor_mode',
    label: 'Link monitoring mode',
    tab: 'advanced',
    kind: 'select',
    show: bond(),
    aliases: ['', 'arp', 'mii'],
    dflt: 'mii',
    options: opts(['arp', 'ARP link monitoring'], ['mii', 'MII link monitoring']),
  },
  {
    key: 'monitor_interval',
    label: 'Monitor interval',
    hint: 'Link monitoring frequency in milliseconds',
    tab: 'advanced',
    kind: 'text',
    show: bond(),
    placeholder: () => '100',
    validate: unsigned,
  },
  {
    key: 'arp_target',
    label: 'ARP monitor target IP addresses',
    tab: 'advanced',
    kind: 'list',
    show: (c) => bond()(c) && monitor(c) === 'arp',
    validate: (v) => isIp4(v) || isIp6(v),
  },
  {
    key: 'arp_all_targets',
    label: 'All ARP targets',
    hint: 'All ARP targets must be reachable to consider the link valid',
    tab: 'general',
    kind: 'flag',
    show: (c) => bond()(c) && monitor(c) === 'arp',
  },
  {
    key: 'arp_validate',
    label: 'ARP validation policy',
    tab: 'advanced',
    kind: 'select',
    show: (c) => bond('balance-rr', 'active-backup', 'balance-xor', 'broadcast')(c) && monitor(c) === 'arp',
    aliases: ['none', 'active', 'backup', 'all', 'filter', 'filter_active', 'filter_backup'],
    dflt: 'none',
    options: opts(
      ['none', 'None'],
      ['active', 'Active'],
      ['backup', 'Backup'],
      ['all', 'All'],
      ['filter', 'Filter'],
      ['filter_active', 'Filter active'],
      ['filter_backup', 'Filter backup'],
    ),
  },
  {
    key: 'use_carrier',
    label: 'Use carrier',
    hint: 'Use the carrier status instead of the MII result',
    tab: 'advanced',
    kind: 'flag',
    show: (c) => bond()(c) && monitor(c) === 'mii',
  },
  {
    key: 'updelay',
    label: 'Monitor link-up delay',
    hint: 'Milliseconds before enabling a port after link up',
    tab: 'advanced',
    kind: 'text',
    show: (c) => bond()(c) && monitor(c) === 'mii',
    placeholder: () => '0',
    validate: unsigned,
  },
  {
    key: 'downdelay',
    label: 'Monitor link-down delay',
    hint: 'Milliseconds before disabling a port after link down',
    tab: 'advanced',
    kind: 'text',
    show: (c) => bond()(c) && monitor(c) === 'mii',
    placeholder: () => '0',
    validate: unsigned,
  },

  {
    key: 'mode',
    label: 'Mode',
    tab: 'general',
    kind: 'select',
    show: is('macvlan'),
    dflt: 'vepa',
    options: opts(
      ['vepa', 'VEPA (Virtual Ethernet Port Aggregator)'],
      ['private', 'Private (prevent communication between MAC VLANs)'],
      ['bridge', 'Bridge (direct communication between MAC VLANs)'],
      ['passthru', 'Pass-through (mirror the physical device to a single MAC VLAN)'],
    ),
  },
  {
    key: 'peer_name',
    label: 'Peer device name',
    tab: 'general',
    kind: 'text',
    show: is('veth'),
    validate: (v) => v.length > 15 && 'At most 15 characters',
  },
  {
    key: 'peer_macaddr',
    label: 'Peer MAC address',
    tab: 'general',
    kind: 'text',
    mono: true,
    show: is('veth'),
    validate: (v) => v !== '' && !isMac(v) && 'Invalid MAC address',
  },
  { key: 'table', label: 'Routing table', tab: 'general', kind: 'text', show: is('vrf'), suggest: (c) => c.tables },

  {
    key: 'bridge_empty',
    label: 'Bring up empty bridge',
    hint: 'Bring up the bridge even if no ports are attached',
    tab: 'general',
    kind: 'flag',
    show: is('bridge'),
  },
  {
    key: 'priority',
    label: 'Priority',
    tab: 'advanced',
    kind: 'text',
    show: is('bridge'),
    placeholder: () => '32767',
    validate: range(0, 65535),
  },
  {
    key: 'ageing_time',
    label: 'Ageing time',
    hint: 'Seconds until learned MAC addresses expire',
    tab: 'advanced',
    kind: 'text',
    show: is('bridge'),
    placeholder: () => '30',
    validate: unsigned,
  },
  {
    key: 'stp',
    label: 'Enable STP',
    hint: 'Spanning Tree Protocol',
    tab: 'advanced',
    kind: 'flag',
    show: is('bridge'),
  },
  {
    key: 'hello_time',
    label: 'Hello interval',
    hint: 'Seconds between STP hello packets',
    tab: 'advanced',
    kind: 'text',
    show: (c) => c.type === 'bridge' && c.v('stp') === '1',
    placeholder: () => '1',
    validate: range(1, 10),
  },
  {
    key: 'forward_delay',
    label: 'Forward delay',
    hint: 'Seconds spent in the listening and learning states',
    tab: 'advanced',
    kind: 'text',
    show: (c) => c.type === 'bridge' && c.v('stp') === '1',
    placeholder: () => '8',
    validate: range(2, 30),
  },
  {
    key: 'max_age',
    label: 'Maximum age',
    hint: 'Seconds until topology updates on link loss',
    tab: 'advanced',
    kind: 'text',
    show: (c) => c.type === 'bridge' && c.v('stp') === '1',
    placeholder: () => '10',
    validate: range(6, 40),
  },
  { key: 'igmp_snooping', label: 'Enable IGMP snooping', tab: 'advanced', kind: 'flag', show: is('bridge') },
  {
    key: 'hash_max',
    label: 'Maximum snooping table size',
    tab: 'advanced',
    kind: 'text',
    show: (c) => c.type === 'bridge' && c.v('igmp_snooping') === '1',
    placeholder: () => '512',
    validate: unsigned,
  },
  // netifd enables the querier together with IGMP snooping unless set explicitly.
  {
    key: 'multicast_querier',
    label: 'Enable multicast querier',
    tab: 'advanced',
    kind: 'flag',
    show: is('bridge'),
    dflt: (c) => c.v('igmp_snooping') === '1',
  },
  {
    key: 'robustness',
    label: 'Robustness',
    hint: 'Tolerates (robustness - 1) lost IGMP packets',
    tab: 'advanced',
    kind: 'text',
    show: (c) => c.type === 'bridge' && querier(c),
    placeholder: () => '2',
    validate: (v) => v !== '' && !(uint(v) && Number(v) >= 1) && 'Expecting a value of at least 1',
  },
  {
    key: 'query_interval',
    label: 'Query interval',
    hint: 'Centiseconds between multicast general queries',
    tab: 'advanced',
    kind: 'text',
    show: (c) => c.type === 'bridge' && querier(c),
    placeholder: () => '12500',
    validate: unsigned,
  },
  {
    key: 'query_response_interval',
    label: 'Query response interval',
    hint: 'Maximum response time in centiseconds for general queries',
    tab: 'advanced',
    kind: 'text',
    show: (c) => c.type === 'bridge' && querier(c),
    placeholder: () => '1000',
    validate: (v, c) =>
      unsigned(v) ||
      (v !== '' && Number(v) >= Number(c.v('query_interval') || 12500) && 'Must be lower than the query interval'),
  },
  {
    key: 'last_member_interval',
    label: 'Last member interval',
    hint: 'Maximum response time in centiseconds for group-specific queries',
    tab: 'advanced',
    kind: 'text',
    show: (c) => c.type === 'bridge' && querier(c),
    placeholder: () => '100',
    validate: unsigned,
  },

  {
    key: 'mtu',
    label: 'MTU',
    tab: 'general',
    kind: 'text',
    placeholder: (c) => (c.status?.mtu ? String(c.status.mtu) : '1500'),
    validate: (v, c) =>
      range(576, 9200)(v) ||
      (v !== '' &&
        c.parentMtu !== undefined &&
        Number(v) > c.parentMtu &&
        `Must not exceed the parent device MTU of ${c.parentMtu}`),
  },
  {
    key: 'macaddr',
    label: 'MAC address',
    tab: 'general',
    kind: 'text',
    mono: true,
    placeholder: (c) => c.status?.macaddr ?? '',
    validate: (v) => v !== '' && !isMac(v) && 'Invalid MAC address',
  },
  {
    key: 'autoneg',
    label: 'Auto negotiation',
    hint: 'Disable to set duplex and speed manually',
    tab: 'general',
    kind: 'select',
    options: opts(['', 'automatic (enabled)'], ['1', 'Enable'], ['0', 'Disable']),
  },
  {
    key: 'duplex',
    label: 'Duplex',
    tab: 'general',
    kind: 'select',
    show: (c) => c.v('autoneg') === '0',
    options: opts(['', 'automatic'], ['1', 'Full duplex'], ['0', 'Half duplex']),
  },
  {
    key: 'speed',
    label: 'Speed',
    hint: 'Forcing a speed the device does not support makes it fall back to a lower one',
    tab: 'general',
    kind: 'select',
    show: (c) => c.v('autoneg') === '0',
    options: (c) => [['', 'automatic'], ...c.speeds.map((s): [string, string] => [String(s), formatSpeed(s)])],
  },
  {
    key: 'rxpause',
    label: 'RX flow control',
    tab: 'general',
    kind: 'select',
    options: opts(['', 'Default'], ['1', 'Enable'], ['0', 'Disable']),
  },
  {
    key: 'txpause',
    label: 'TX flow control',
    tab: 'general',
    kind: 'select',
    options: opts(['', 'Default'], ['1', 'Enable'], ['0', 'Disable']),
  },
  {
    key: 'txqueuelen',
    label: 'TX queue length',
    tab: 'general',
    kind: 'text',
    placeholder: (c) => (c.status?.txqueuelen !== undefined ? String(c.status.txqueuelen) : ''),
    validate: unsigned,
  },
  tri('ipv6', 'Enable IPv6', 'general'),
  {
    key: 'mtu6',
    label: 'IPv6 MTU',
    tab: 'general',
    kind: 'text',
    show: ipv6On,
    placeholder: (c) => (c.status?.mtu ? String(c.status.mtu) : ''),
    validate: range(0, 9200),
  },
  {
    key: 'dadtransmits',
    label: 'DAD transmits',
    hint: 'Duplicate address detection probes to send',
    tab: 'general',
    kind: 'text',
    show: ipv6On,
    placeholder: () => '1',
    validate: unsigned,
  },
  {
    key: 'ingress_qos_mapping',
    label: 'Ingress QoS mapping',
    hint: 'VLAN priority to internal priority on incoming frames, e.g. 1:2',
    tab: 'advanced',
    kind: 'list',
    show: is('8021q', '8021ad'),
    placeholder: 'from:to',
    validate: validQosMap,
  },
  {
    key: 'egress_qos_mapping',
    label: 'Egress QoS mapping',
    hint: 'Internal priority to VLAN priority on outgoing frames, e.g. 2:1',
    tab: 'advanced',
    kind: 'list',
    show: is('8021q', '8021ad'),
    placeholder: 'from:to',
    validate: validQosMap,
  },
  tri('promisc', 'Enable promiscuous mode', 'advanced'),
  {
    key: 'rpfilter',
    label: 'Reverse path filter',
    tab: 'advanced',
    kind: 'select',
    aliases: ['', 'loose', 'strict'],
    dflt: '',
    options: opts(['', 'disabled'], ['loose', 'Loose filtering'], ['strict', 'Strict filtering']),
  },
  tri('acceptlocal', 'Accept local', 'advanced', { hint: 'Accept packets with local source addresses' }),
  tri('sendredirects', 'Send ICMP redirects', 'advanced'),
  tri('arp_accept', 'Honor gratuitous ARP', 'advanced', { hint: 'Learn new hosts from gratuitous ARP' }),
  tri('drop_gratuitous_arp', 'Drop gratuitous ARP', 'advanced'),
  {
    key: 'neighreachabletime',
    label: 'Neighbour cache validity',
    hint: 'Milliseconds',
    tab: 'advanced',
    kind: 'text',
    placeholder: () => '30000',
    validate: unsigned,
  },
  {
    key: 'neighgcstaletime',
    label: 'Stale neighbour cache timeout',
    hint: 'Seconds',
    tab: 'advanced',
    kind: 'text',
    placeholder: () => '60',
    validate: unsigned,
  },
  {
    key: 'neighlocktime',
    label: 'Minimum ARP validity time',
    hint: 'Seconds before an ARP entry may be replaced',
    tab: 'advanced',
    kind: 'text',
    placeholder: () => '0',
    validate: unsigned,
  },
  tri('ip6segmentrouting', 'Enable IPv6 segment routing', 'advanced', { show: ipv6On }),
  tri('drop_unsolicited_na', 'Drop unsolicited NA', 'advanced', { show: ipv6On }),
  tri('multicast', 'Enable multicast support', 'advanced'),
  {
    key: 'igmpversion',
    label: 'Force IGMP version',
    tab: 'advanced',
    kind: 'select',
    show: multicastOn,
    options: opts(['', 'No enforcement'], ['1', 'Enforce IGMPv1'], ['2', 'Enforce IGMPv2'], ['3', 'Enforce IGMPv3']),
  },
  {
    key: 'mldversion',
    label: 'Force MLD version',
    tab: 'advanced',
    kind: 'select',
    show: multicastOn,
    options: opts(['', 'No enforcement'], ['1', 'Enforce MLD version 1'], ['2', 'Enforce MLD version 2']),
  },

  tri('learning', 'Enable MAC address learning', 'brport'),
  tri('unicast_flood', 'Enable unicast flooding', 'brport'),
  tri(
    'isolate',
    'Port isolation',
    'brport',
    { hint: 'Only allow communication with non-isolated bridge ports' },
    'isolated',
  ),
  {
    key: 'multicast_router',
    label: 'Multicast routing',
    tab: 'brport',
    kind: 'select',
    show: multicastOn,
    options: opts(['', 'Never'], ['1', 'Learn'], ['2', 'Always']),
  },
  tri('multicast_to_unicast', 'Multicast to unicast', 'brport', { show: multicastOn }),
  tri('multicast_fast_leave', 'Enable multicast fast leave', 'brport', { show: multicastOn }),
  tri('drop_v4_unicast_in_l2_multicast', 'Drop nested IPv4 unicast', 'brport', { show: multicastOn }),
  tri('drop_v6_unicast_in_l2_multicast', 'Drop nested IPv6 unicast', 'brport', { show: multicastOn }),

  {
    key: 'pse',
    label: 'PoE (C33)',
    tab: 'pse',
    kind: 'select',
    options: opts(['', 'Default'], ['1', 'Enabled'], ['0', 'Disabled']),
  },
  {
    key: 'pse_podl',
    label: 'PoDL',
    hint: 'Power over data lines for single-pair Ethernet',
    tab: 'pse',
    kind: 'select',
    options: opts(['', 'Default'], ['1', 'Enabled'], ['0', 'Disabled']),
  },
  {
    key: 'pse_power_limit',
    label: 'Power limit (mW)',
    tab: 'pse',
    kind: 'text',
    placeholder: () => 'auto',
    validate: unsigned,
  },
  {
    key: 'pse_priority',
    label: 'Port priority',
    tab: 'pse',
    kind: 'select',
    options: opts(['', 'Default'], ['1', 'Critical'], ['2', 'High'], ['3', 'Low']),
  },
];

function querier(c: Ctx) {
  const q = c.v('multicast_querier');
  return q === '' ? c.v('igmp_snooping') === '1' : q === '1';
}

export function visible(f: Field, c: Ctx) {
  if (f.tab === 'brport' && !c.bridgePort) return false;
  if (f.tab === 'pse' && !c.hasPse) return false;
  return f.show ? f.show(c) : true;
}

export function fieldErrors(c: Ctx): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of FIELDS) {
    if (!visible(f, c)) continue;
    const v = c.v(f.key);
    const e =
      f.kind === 'text'
        ? f.validate?.(v, c)
        : f.kind === 'list'
          ? v
              .split(/\s+/)
              .filter(Boolean)
              .some((x) => !f.validate(x)) && 'Invalid entries'
          : false;
    if (e) out[f.key] = e;
  }
  return out;
}

// Options of fields hidden by the current type or settings are dropped, as LuCI's form does on save.
export function dropHidden(draft: Options, original: Options, c: Ctx): Options {
  const out: Options = { ...draft };
  for (const f of FIELDS) if (!visible(f, c) && original[f.key] === undefined && f.key in out) delete out[f.key];
  return out;
}

export function deviceNameError(name: string, taken: boolean) {
  if (!/^[^\s/:]{1,15}$/.test(name)) return 'Device names have 1 to 15 characters without spaces, slashes or colons';
  return taken && `The device name "${name}" is already taken`;
}
