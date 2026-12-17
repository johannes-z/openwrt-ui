import {
  check,
  devices,
  type Draft,
  Field,
  FlagOpt,
  interfaceNames,
  ip4,
  max,
  min,
  NetworksOpt,
  type ProtoDef,
  range,
  type Rule,
  SelectOpt,
  TextOpt,
  uci,
  useData,
} from '@openwrt-ui/sdk';

const { opt } = uci;
type Section = uci.Section;

const autoip: ProtoDef = { keys: [] };

const externalValidate = (d: Draft) => check(d, { delay: min(1) }, ['device']);

const external: ProtoDef = {
  keys: ['device', 'delay', 'searchdomain'],
  validate: externalValidate,
  General: ({ d }) => {
    const e = externalValidate(d);
    return (
      <>
        <TextOpt d={d} e={e} k="device" label="Device" mono />
        <TextOpt
          d={d}
          e={e}
          k="delay"
          label="Delay"
          placeholder="10"
          hint="After making changes to network using external protocol, network must be manually restarted."
        />
        <TextOpt d={d} k="searchdomain" label="Search domain" />
      </>
    );
  },
};

const isBridge = (network: Section[], s: Section) => {
  const dev = opt(s, 'device') ?? '';
  return (
    opt(s, 'type') === 'bridge' ||
    network.some((x) => x['.type'] === 'device' && opt(x, 'name') === dev && opt(x, 'type') === 'bridge')
  );
};

// LuCI's NetworkSelect with nobridges and novirtual.
export function relayCandidates(network: Section[], iface: string, virtual: (proto: string) => boolean) {
  const names = new Set(interfaceNames(network, iface));
  return network
    .filter((s) => names.has(s['.name']) && !isBridge(network, s) && !virtual(opt(s, 'proto') ?? 'none'))
    .map((s) => s['.name']);
}

const relayValidate = (d: Draft) =>
  check(d, { ipaddr: ip4, gateway: ip4, expiry: min(1), retry: min(1), table: range(0, 65535) });

const relay: ProtoDef = {
  keys: ['ipaddr', 'network', 'forward_bcast', 'forward_dhcp', 'gateway', 'expiry', 'retry', 'table'],
  validate: relayValidate,
  General: ({ d, iface, network, virtual }) => {
    const e = relayValidate(d);
    return (
      <>
        <TextOpt d={d} e={e} k="ipaddr" label="Local IPv4 address" hint="Address to access local relay bridge" />
        <NetworksOpt
          d={d}
          k="network"
          label="Relay between networks"
          candidates={relayCandidates(network, iface, virtual)}
        />
      </>
    );
  },
  Advanced: ({ d }) => {
    const e = relayValidate(d);
    return (
      <>
        <FlagOpt d={d} k="forward_bcast" label="Forward broadcast traffic" dflt />
        <FlagOpt
          d={d}
          k="forward_dhcp"
          label="Forward DHCP traffic"
          dflt
          onChange={(v) => !v && d.set('gateway', '')}
        />
        {d.flag('forward_dhcp', true) && (
          <TextOpt d={d} e={e} k="gateway" label="Use DHCP gateway" hint="Override the gateway in DHCP responses" />
        )}
        <TextOpt
          d={d}
          e={e}
          k="expiry"
          label="Host expiry timeout"
          placeholder="30"
          hint="Specifies the maximum amount of seconds after which hosts are presumed to be dead"
        />
        <TextOpt
          d={d}
          e={e}
          k="retry"
          label="ARP retry threshold"
          placeholder="5"
          hint="Specifies the maximum amount of failed ARP requests until hosts are presumed to be dead"
        />
        <TextOpt
          d={d}
          e={e}
          k="table"
          label="Use routing table"
          placeholder="16800"
          hint="Override the table used for internal routes"
        />
      </>
    );
  },
};

const hexHint: Rule = (v) => (/^(0x)?[0-9a-fA-F]+$/.test(v) ? undefined : 'Expecting a hexadecimal assignment hint');
const hnetValidate = (d: Draft) => check(d, { link_id: hexHint, ip4assign: max(32) });

const hnet: ProtoDef = {
  keys: ['mode', 'link_id', 'ip4assign', 'dnsname'],
  validate: hnetValidate,
  General: ({ d }) => (
    <SelectOpt
      d={d}
      k="mode"
      label="Category"
      dflt="auto"
      options={[
        ['auto', 'Automatic'],
        ['external', 'External'],
        ['internal', 'Internal'],
        ['leaf', 'Leaf'],
        ['guest', 'Guest'],
        ['adhoc', 'Ad-Hoc'],
        ['hybrid', 'Hybrid'],
      ]}
    />
  ),
  Advanced: ({ d, iface }) => {
    const e = hnetValidate(d);
    return (
      <>
        <TextOpt
          d={d}
          e={e}
          k="link_id"
          label="IPv6 assignment hint"
          hint="Assign prefix parts using this hexadecimal subprefix ID for this interface."
        />
        <TextOpt d={d} e={e} k="ip4assign" label="IPv4 assignment length" placeholder="24" />
        <TextOpt d={d} k="dnsname" label="DNS-Label / FQDN" placeholder={iface} />
      </>
    );
  },
};

function ReadOnly({ label, value }: { label: string; value: string }) {
  return <Field label={label}>{(id) => <input id={id} class="mono" readOnly value={value} placeholder="—" />}</Field>;
}

// unetd manages these; LuCI only displays them.
const unet: ProtoDef = {
  keys: [],
  General: ({ d }) => (
    <>
      <ReadOnly label="Name of the tunnel device" value={d.str('device')} />
      <ReadOnly label="Local wireguard key" value={d.str('key')} />
      <ReadOnly label="Key used to sign network config" value={d.str('auth_key')} />
    </>
  ),
};

const nebulaValidate = (d: Draft) =>
  check(d, { config_file: (v) => (v.startsWith('/') ? undefined : 'Expecting an absolute path') }, ['config_file']);

const nebula: ProtoDef = {
  keys: ['config_file'],
  validate: nebulaValidate,
  General: ({ d }) => (
    <TextOpt
      d={d}
      e={nebulaValidate(d)}
      k="config_file"
      label="Config File"
      placeholder="/etc/nebula/config.yml"
      hint="Required. Path to the .yml config file for this interface."
    />
  ),
};

const batadvValidate = (d: Draft) => check(d, { orig_interval: min(1), hop_penalty: min(1) });

const batadv: ProtoDef = {
  keys: [
    'routing_algo',
    'aggregated_ogms',
    'orig_interval',
    'ap_isolation',
    'bonding',
    'bridge_loop_avoidance',
    'distributed_arp_table',
    'fragmentation',
    'gw_mode',
    'hop_penalty',
    'multicast_mode',
    'network_coding',
  ],
  validate: batadvValidate,
  General: ({ d }) => {
    const e = batadvValidate(d);
    return (
      <>
        <SelectOpt
          d={d}
          k="routing_algo"
          label="Routing Algorithm"
          dflt="BATMAN_IV"
          hint="The algorithm that is used to discover mesh routes"
          options={[
            ['BATMAN_IV', 'BATMAN_IV'],
            ['BATMAN_V', 'BATMAN_V'],
          ]}
        />
        <FlagOpt
          d={d}
          k="aggregated_ogms"
          label="Aggregate Originator Messages"
          explicit
          hint="Reduces overhead by collecting and aggregating originator messages in a single packet rather than many small ones"
        />
        <TextOpt
          d={d}
          e={e}
          k="orig_interval"
          label="Originator Interval"
          placeholder="1000"
          hint="The interval (milliseconds) in which batman-adv floods the network with its protocol information."
        />
        <FlagOpt
          d={d}
          k="ap_isolation"
          label="Access Point Isolation"
          explicit
          hint="Prevents one wireless client to talk to another. This setting only affects packets without any VLAN tag (untagged packets)."
        />
        <FlagOpt
          d={d}
          k="bonding"
          label="Bonding Mode"
          explicit
          hint="When running the mesh over multiple WiFi interfaces per node batman-adv is capable of optimizing the traffic flow to gain maximum performance."
        />
        <FlagOpt
          d={d}
          k="bridge_loop_avoidance"
          label="Avoid Bridge Loops"
          explicit
          hint="In bridged LAN setups it is advisable to enable the bridge loop avoidance in order to avoid broadcast loops that can bring the entire LAN to a standstill."
        />
        <FlagOpt
          d={d}
          k="distributed_arp_table"
          label="Distributed ARP Table"
          dflt
          explicit
          hint="A mesh-wide ARP cache that helps non-mesh clients to get ARP responses much more reliably and without much delay."
        />
        <FlagOpt
          d={d}
          k="fragmentation"
          label="Fragmentation"
          dflt
          explicit
          hint="Fragments over-sized unicast packets so the mesh works over links that cannot raise their MTU beyond 1500 bytes."
        />
        <SelectOpt
          d={d}
          k="gw_mode"
          label="Gateway Mode"
          dflt="off"
          hint="Server mode shares this node's internet connection with the mesh, client mode searches for the most suitable gateway."
          options={[
            ['off', 'Off'],
            ['client', 'Client'],
            ['server', 'Server'],
          ]}
        />
        <TextOpt
          d={d}
          e={e}
          k="hop_penalty"
          label="Hop Penalty"
          placeholder="30"
          hint="Modifies batman-adv's preference for multihop routes vs. short routes; applied to the TQ of each forwarded OGM."
        />
        <FlagOpt
          d={d}
          k="multicast_mode"
          label="Multicast Mode"
          dflt
          explicit
          hint="Enables more efficient, group aware multicast forwarding infrastructure in batman-adv."
        />
        <FlagOpt
          d={d}
          k="network_coding"
          label="Network Coding"
          dflt
          explicit
          hint="Increases the WiFi throughput by combining multiple frames into a single frame, thus reducing the needed air time."
        />
      </>
    );
  },
};

const batmanDevices = (network: Section[]) =>
  network.filter((s) => s['.type'] === 'interface' && opt(s, 'proto') === 'batadv').map((s) => s['.name']);

const batadv_hardif: ProtoDef = {
  keys: ['master'],
  mtu: { placeholder: '1536', min: 0, max: 9200 },
  General: ({ d, network }) => (
    <SelectOpt
      d={d}
      k="master"
      label="Batman Device"
      hint="The batman-adv device to link the device above to. To use a Wi-Fi mesh, select no device here and attach the Wi-Fi network to this interface in the wireless settings."
      options={[['', '-- Please choose --'], ...batmanDevices(network).map((n): [string, string] => [n, n])]}
    />
  ),
};

function batadvVlanValidate(d: Draft, network: Section[]) {
  const masters = batmanDevices(network);
  return check(
    d,
    {
      device: (v) =>
        masters.some((m) => v.startsWith(`${m}.`))
          ? undefined
          : 'Select or type in the name of the Batman VLAN device, e.g. bat0.10',
    },
    ['device'],
  );
}

function BatadvVlanGeneral({ d, network }: { d: Draft; network: Section[] }) {
  const devs = useData(devices);
  const masters = batmanDevices(network);
  const suggestions = Object.keys(devs.data ?? {}).filter((n) => masters.some((m) => n.startsWith(`${m}.`)));
  return (
    <>
      <TextOpt
        d={d}
        e={batadvVlanValidate(d, network)}
        k="device"
        label="Device"
        mono
        suggestions={suggestions}
        placeholder="Select Batman VLAN device…"
      />
      <FlagOpt
        d={d}
        k="ap_isolation"
        label="AP Isolation"
        explicit
        hint="Isolate wireless clients connected to this Batman VLAN on this AP from wireless clients connected to it on different APs."
      />
    </>
  );
}

const batadv_vlan: ProtoDef = {
  keys: ['device', 'ap_isolation'],
  // The form checks the batman device prefix; without the interface list only the VLAN form can be checked here.
  validate: (d) =>
    check(d, { device: (v) => (/^[^.]+\.\d+$/.test(v) ? undefined : 'Expecting <batman device>.<vlan id>') }, [
      'device',
    ]),
  General: BatadvVlanGeneral,
};

export const protocols = {
  relay,
  external,
  autoip,
  hnet,
  unet,
  nebula,
  batadv,
  batadv_hardif,
  batadv_vlan,
};
