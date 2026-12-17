import {
  check,
  type Draft,
  Facts,
  FlagOpt,
  host4,
  host6,
  integer,
  ip4,
  ip6,
  ipaddr,
  macaddr,
  min,
  NetworkOpt,
  port,
  type ProtoDef,
  type ProtoErrors,
  type ProtoFormProps,
  range,
  removeSections,
  type Rule,
  SelectOpt,
  type SubEditorProps,
  SubSections,
  TextOpt,
  tos,
  uci,
  uinteger,
  urange,
  useWanAddress,
} from '@openwrt-ui/sdk';

const { opt } = uci;

type E = { d: Draft; e: ProtoErrors };

function Local({ d, e, v6 }: E & { v6: boolean }) {
  const wan = useWanAddress(v6);
  return (
    <TextOpt
      d={d}
      e={e}
      k={v6 ? 'ip6addr' : 'ipaddr'}
      label={v6 ? 'Local IPv6 address' : 'Local IPv4 address'}
      placeholder={wan}
      hint="The local address over which the tunnel is created (optional)."
    />
  );
}

function Remote({ d, e, v6 }: E & { v6: boolean }) {
  return (
    <TextOpt
      d={d}
      e={e}
      k={v6 ? 'peer6addr' : 'peeraddr'}
      label={v6 ? 'Remote IPv6 address or FQDN' : 'Remote IPv4 address or FQDN'}
      hint="The address or the fully-qualified domain name of the remote tunnel end."
    />
  );
}

function Bind({
  d,
  iface,
  network,
  k = 'tunlink',
  label = 'Bind interface',
  hint,
}: ProtoFormProps & {
  k?: string;
  label?: string;
  hint?: string;
}) {
  return (
    <NetworkOpt
      d={d}
      k={k}
      label={label}
      network={network}
      iface={iface}
      hint={hint ?? 'Bind the tunnel to this interface (optional).'}
    />
  );
}

function greDef(name: 'gre' | 'gretap' | 'grev6' | 'grev6tap'): ProtoDef {
  const v6 = name.startsWith('grev6');
  const tap = name.endsWith('tap');
  const validate = (d: Draft) =>
    check(d, {
      peeraddr: host4,
      peer6addr: host6,
      ipaddr: ip4,
      ip6addr: ip6,
      ttl: min(1),
      tos,
      ikey: integer,
      okey: integer,
    });
  const tc = v6 ? 'Traffic Class' : 'Override TOS';
  return {
    keys: [
      ...(v6 ? ['peer6addr', 'ip6addr', 'weakif'] : ['peeraddr', 'ipaddr', 'df']),
      ...(tap ? ['network'] : []),
      'tunlink',
      'ttl',
      'tos',
      'nohostroute',
      'multicast',
      'ikey',
      'okey',
      'icsum',
      'ocsum',
      'iseqno',
      'oseqno',
    ],
    mtu: { placeholder: '1280', min: 68, max: 9200 },
    validate,
    General: (p) => {
      const e = validate(p.d);
      return (
        <>
          <Remote d={p.d} e={e} v6={v6} />
          {!v6 && <Local d={p.d} e={e} v6={false} />}
          {tap && (
            <Bind
              {...p}
              k="network"
              label="Network interface"
              hint="Logical network to which the tunnel will be added (bridged) (optional)."
            />
          )}
          {v6 && (
            <>
              <Local d={p.d} e={e} v6 />
              <Bind
                {...p}
                k="weakif"
                label="Source interface"
                hint="Logical network from which to select the local endpoint if local IPv6 address is empty and no WAN IPv6 is available (optional)."
              />
            </>
          )}
        </>
      );
    },
    Advanced: (p) => {
      const { d } = p;
      const e = validate(d);
      return (
        <>
          <Bind {...p} />
          <TextOpt d={d} e={e} k="ttl" label="Override TTL" placeholder="64" />
          <TextOpt
            d={d}
            e={e}
            k="tos"
            label={tc}
            hint="inherit (the outer header inherits the value of the inner header) or a hexadecimal value 00..FF (optional)."
          />
          {!v6 && (
            <FlagOpt
              d={d}
              k="df"
              label="Don't Fragment"
              dflt
              hint="Enable the DF (Don't Fragment) flag of the encapsulating packets."
            />
          )}
          <FlagOpt d={d} k="nohostroute" label="No host route" hint="Do not create host route to peer (optional)." />
          <FlagOpt d={d} k="multicast" label="Multicast" hint="Enable support for multicast traffic (optional)." />
          <TextOpt d={d} e={e} k="ikey" label="Incoming key" hint="Key for incoming packets (optional)." />
          <TextOpt d={d} e={e} k="okey" label="Outgoing key" hint="Key for outgoing packets (optional)." />
          <FlagOpt d={d} k="icsum" label="Incoming checksum" hint="Require incoming checksum (optional)." />
          <FlagOpt d={d} k="ocsum" label="Outgoing checksum" hint="Compute outgoing checksum (optional)." />
          <FlagOpt
            d={d}
            k="iseqno"
            label="Incoming serialization"
            hint="Require incoming packets serialization (optional)."
          />
          <FlagOpt
            d={d}
            k="oseqno"
            label="Outgoing serialization"
            hint="Perform outgoing packets serialization (optional)."
          />
        </>
      );
    },
  };
}

const gre = greDef('gre');
const gretap = greDef('gretap');
const grev6 = greDef('grev6');
const grev6tap = greDef('grev6tap');

const ipipValidate = (d: Draft) => check(d, { peeraddr: host4, ipaddr: ip4, ttl: min(1), tos: range(0, 255) });

const ipip: ProtoDef = {
  keys: ['peeraddr', 'ipaddr', 'tunlink', 'ttl', 'tos', 'df', 'nohostroute'],
  mtu: { placeholder: '1280', min: 68, max: 9200 },
  validate: ipipValidate,
  General: (p) => {
    const e = ipipValidate(p.d);
    return (
      <>
        <Remote d={p.d} e={e} v6={false} />
        <TextOpt
          d={p.d}
          e={e}
          k="ipaddr"
          label="Local IPv4 address"
          hint="The local IPv4 address over which the tunnel is created (optional)."
        />
        <Bind {...p} />
      </>
    );
  },
  Advanced: ({ d }) => {
    const e = ipipValidate(d);
    return (
      <>
        <TextOpt d={d} e={e} k="ttl" label="Override TTL" placeholder="64" />
        <TextOpt d={d} e={e} k="tos" label="Override TOS" hint="Specify a TOS (Type of Service)." />
        <FlagOpt
          d={d}
          k="df"
          label="Don't Fragment"
          hint="Enable the DF (Don't Fragment) flag of the encapsulating packets."
        />
        <FlagOpt d={d} k="nohostroute" label="No host route" hint="Do not create host route to peer (optional)." />
      </>
    );
  },
};

const vtiValidate = (d: Draft) => check(d, { peeraddr: host4, ipaddr: ip4, ikey: uinteger, okey: uinteger });

const vti: ProtoDef = {
  keys: ['peeraddr', 'ipaddr', 'tunlink', 'ikey', 'okey'],
  mtu: { placeholder: '1280', min: 0, max: 1500 },
  validate: vtiValidate,
  General: (p) => {
    const e = vtiValidate(p.d);
    return (
      <>
        <Remote d={p.d} e={e} v6={false} />
        <Local d={p.d} e={e} v6={false} />
        <Bind {...p} />
        <TextOpt d={p.d} e={e} k="ikey" label="Incoming key" hint="Key for incoming packets (optional)." />
        <TextOpt d={p.d} e={e} k="okey" label="Outgoing key" hint="Key for outgoing packets (optional)." />
      </>
    );
  },
};

const xfrmValidate = (d: Draft) => check(d, { ifid: urange(1, 4294967295) }, ['ifid']);

const xfrm: ProtoDef = {
  keys: ['ifid', 'tunlink'],
  mtu: { placeholder: '1280', min: 68, max: 65535 },
  validate: xfrmValidate,
  General: (p) => (
    <>
      <TextOpt
        d={p.d}
        e={xfrmValidate(p.d)}
        k="ifid"
        label="Interface ID"
        hint="Required. XFRM interface ID to be used for SA."
      />
      <Bind {...p} label="Underlying interface" hint="Optional. Bind to a specific interface." />
    </>
  ),
};

// LuCI shows the TOS in decimal (multiples of 4 up to 152) but stores it as two hex digits.
const VXLAN_TOS: [string, string][] = [
  ['', 'Default'],
  ...[2, 4, ...Array.from({ length: 16 }, (_, i) => 32 + i * 8)].map((n): [string, string] => [
    n.toString(16).padStart(2, '0'),
    `${n}: 0x${n.toString(16).padStart(2, '0')}`,
  ]),
  ['inherit', 'inherit'],
];

const vxlanTos: Rule = (v) => {
  if (v === 'inherit') return undefined;
  const n = /^[0-9a-f]{1,2}$/i.test(v) ? Number.parseInt(v, 16) : Number.NaN;
  return n > 0 && n <= 152 && n % 4 === 0 ? undefined : 'Expecting inherit or a multiple of 4 up to 152';
};

const isMulticast = (ip: string) => /^(22[4-9]|23\d)(\.\d{1,3}){3}$/.test(ip) || /^ff[0-9a-f]{0,2}:/i.test(ip);

const peerValidate = (d: Draft): ProtoErrors => ({
  ...check(d, { lladdr: macaddr, dst: ipaddr, port, vni: urange(1, 16777215), src_vni: urange(1, 16777215) }, ['dst']),
  via:
    isMulticast(d.str('dst').toLowerCase()) &&
    !d.str('via') &&
    'Via shall be specified when Peer IP is a multicast address',
});

function vxlanDef(v6: boolean): ProtoDef {
  const validate = (d: Draft) =>
    check(d, {
      peeraddr: host4,
      peer6addr: host6,
      ipaddr: ip4,
      ip6addr: ip6,
      port,
      srcportmin: port,
      srcportmax: port,
      vid: urange(1, 16777215),
      ageing: uinteger,
      maxaddress: min(1),
      ttl: min(1),
      tos: vxlanTos,
    });
  return {
    keys: [
      v6 ? 'peer6addr' : 'peeraddr',
      v6 ? 'ip6addr' : 'ipaddr',
      'port',
      'srcportmin',
      'srcportmax',
      'learning',
      'vid',
      'tunlink',
      'ageing',
      'maxaddress',
      'rsc',
      'proxy',
      'l2miss',
      'l3miss',
      'gbp',
      'ttl',
      'tos',
      'rxcsum',
      'txcsum',
    ],
    mtu: { placeholder: '1280', min: 128, max: 65535 },
    validate,
    onDelete: (iface) => removeSections('vxlan_peer', (s) => opt(s, 'vxlan') === iface),
    General: (p) => {
      const { d } = p;
      const e = validate(d);
      return (
        <>
          <TextOpt
            d={d}
            e={e}
            k={v6 ? 'peer6addr' : 'peeraddr'}
            label={v6 ? 'Remote IPv6 address' : 'Remote IPv4 address'}
            hint="Remote VTEP: the address or fully-qualified domain name of the remote end, or a multicast address to reach a group of peers."
          />
          <TextOpt
            d={d}
            e={e}
            k={v6 ? 'ip6addr' : 'ipaddr'}
            label={v6 ? 'Local IPv6 address' : 'Local IPv4 address'}
            hint="Local VTEP: the local address over which the tunnel is created (optional)."
          />
          <TextOpt d={d} e={e} k="port" label="Destination port" placeholder="4789" />
          <TextOpt d={d} e={e} k="srcportmin" label="Source port range start" placeholder="5000" />
          <TextOpt d={d} e={e} k="srcportmax" label="Source port range end" placeholder="6000" />
          <FlagOpt
            d={d}
            k="learning"
            label="Learning"
            dflt
            hint="Automatic MAC learning using multicast; inserts unknown source link layer addresses and IP addresses into the VXLAN device FDB"
          />
          <TextOpt
            d={d}
            e={e}
            k="vid"
            label="VXLAN network identifier"
            hint="VNI: ID used to identify the VXLAN uniquely"
          />
          <Bind {...p} />
          <h3 class="proto-subhead">Additional peers</h3>
          <SubSections
            iface={p.iface}
            type="vxlan_peer"
            belongs={(s) => opt(s, 'vxlan') === p.iface}
            link={{ vxlan: p.iface }}
            noun="peer"
            empty="No additional peers."
            head={(s) => <strong>{opt(s, 'description') || opt(s, 'dst') || s['.name']}</strong>}
            body={(s) => (
              <Facts
                items={[
                  ['Peer IP', opt(s, 'dst') ?? '—'],
                  !!opt(s, 'lladdr') && ['L2 address', opt(s, 'lladdr')],
                  !!opt(s, 'port') && ['Port', opt(s, 'port')],
                  !!opt(s, 'via') && ['Via', opt(s, 'via')],
                  !!opt(s, 'vni') && ['VNI', opt(s, 'vni')],
                ]}
              />
            )}
            Editor={PeerEditor}
            validate={peerValidate}
          />
        </>
      );
    },
    Advanced: ({ d }) => {
      const e = validate(d);
      return (
        <>
          <TextOpt d={d} e={e} k="ageing" label="Ageing" placeholder="300" hint="FDB entry lifetime in seconds" />
          <TextOpt
            d={d}
            e={e}
            k="maxaddress"
            label="Max FDB size"
            placeholder="1000"
            hint="Maximum number of FDB entries"
          />
          <FlagOpt
            d={d}
            k="rsc"
            label="Route short-circuit (RSC)"
            hint="If destination MAC refers to router, replace it with destination MAC address"
          />
          <FlagOpt
            d={d}
            k="proxy"
            label="ARP proxy"
            hint="Reply on Neighbour request when mapping found in VXLAN FDB"
          />
          <FlagOpt
            d={d}
            k="l2miss"
            label="l2miss: Layer 2 miss"
            hint="On a l2miss, send ARP: emits netlink LLADDR miss notifications and expects a netlink reply to add the MAC address into the VXLAN FDB"
          />
          <FlagOpt
            d={d}
            k="l3miss"
            label="l3miss: Layer 3 miss"
            hint="On a l3miss, send ARP for IP → MAC resolution: emits netlink IP ADDR miss notifications and expects a netlink reply to add the destination into the neighbour table"
          />
          <FlagOpt d={d} k="gbp" label="GBP" hint="Group Based Policy (VXLAN-GBP) extension" />
          <TextOpt d={d} e={e} k="ttl" label="Override TTL" placeholder="64" />
          <SelectOpt d={d} e={e} k="tos" label="Override TOS" options={VXLAN_TOS} />
          <FlagOpt d={d} k="rxcsum" label="Enable rx checksum" dflt />
          <FlagOpt d={d} k="txcsum" label="Enable tx checksum" dflt />
        </>
      );
    },
  };
}

function PeerEditor({ d, e, network, iface }: SubEditorProps) {
  return (
    <>
      <TextOpt d={d} k="description" label="Description" placeholder="My Peer" />
      <TextOpt
        d={d}
        e={e}
        k="lladdr"
        label="Layer 2 Address"
        mono
        suggestions={['00:00:00:00:00:00']}
        hint="L2 (MAC) address of peer. Uses source-address learning when 00:00:00:00:00:00 is specified"
      />
      <TextOpt
        d={d}
        e={e}
        k="dst"
        label="Peer IP"
        placeholder="239.1.1.1"
        hint="IP address of the remote VXLAN tunnel endpoint where the MAC address resides, or a multicast address for a group of peers (then Via is required)."
      />
      <TextOpt d={d} e={e} k="port" label="Port" placeholder="4789" />
      <NetworkOpt
        d={d}
        e={e}
        k="via"
        label="Via"
        network={network}
        iface={iface}
        hint="Name of the outgoing interface to reach the remote VXLAN tunnel endpoint"
      />
      <TextOpt
        d={d}
        e={e}
        k="vni"
        label="VNI"
        hint="The VXLAN Network Identifier to use to connect to the remote VXLAN tunnel endpoint"
      />
      <TextOpt
        d={d}
        e={e}
        k="src_vni"
        label="Source VNI"
        hint="The source VNI this entry belongs to. Used only when the VXLAN device is in external or collect metadata mode"
      />
    </>
  );
}

const vxlan = vxlanDef(false);
const vxlan6 = vxlanDef(true);

export const protocols = { gre, gretap, grev6, grev6tap, ipip, vti, xfrm, vxlan, vxlan6 };
