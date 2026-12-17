import { useState } from 'preact/hooks';
import { Check } from '../../../ui/kit';
import {
  check,
  cidr6,
  either,
  hexstring,
  host6,
  ip4,
  ip4cidr,
  ip6,
  ip6cidr,
  range,
  type Rule,
  uinteger,
} from './datatypes';
import { FlagOpt, ListOpt, NetworkOpt, register, SelectOpt, TextOpt, useWanAddress } from './fields';
import type { Draft, ProtoDef, ProtoFormProps } from './types';

const TUNNEL_MTU = { placeholder: '1280', min: 0, max: 9200 };
const ttl = range(1, 255);

const ENCAPLIMIT: [string, string][] = [
  ['', 'Default'],
  ['ignore', 'ignore'],
  ...Array.from({ length: 256 }, (_, i): [string, string] => [String(i), String(i)]),
];

function Tunlink({ d, iface, network }: ProtoFormProps) {
  return <NetworkOpt d={d} k="tunlink" label="Tunnel Link" network={network} iface={iface} />;
}

function Ttl({ d, e }: { d: Draft; e: ReturnType<typeof check> }) {
  return <TextOpt d={d} e={e} k="ttl" label="Use TTL on tunnel interface" placeholder="64" />;
}

function LocalIp4({ d, e }: { d: Draft; e: ReturnType<typeof check> }) {
  const wan = useWanAddress();
  return (
    <TextOpt
      d={d}
      e={e}
      k="ipaddr"
      label="Local IPv4 address"
      placeholder={wan}
      hint="Leave empty to use the current WAN address"
    />
  );
}

function LocalIp6({ d, e }: { d: Draft; e: ReturnType<typeof check> }) {
  const wan = useWanAddress(true);
  return (
    <TextOpt
      d={d}
      e={e}
      k="ip6addr"
      label="Local IPv6 address"
      placeholder={wan}
      hint="Leave empty to use the current WAN address"
    />
  );
}

const dhcpv6Validate = (d: Draft) => check(d, { clientid: hexstring });

const dhcpv6: ProtoDef = {
  keys: ['reqaddress', 'reqprefix', 'extendprefix', 'norelease', 'sendclientid', 'clientid'],
  peerdns: true,
  validate: dhcpv6Validate,
  General: ({ d }) => (
    <>
      <SelectOpt
        d={d}
        k="reqaddress"
        label="Request IPv6-address"
        dflt="try"
        options={[
          ['try', 'try'],
          ['force', 'force'],
          ['none', 'disabled'],
        ]}
      />
      <TextOpt
        d={d}
        k="reqprefix"
        label="Request IPv6-prefix"
        placeholder="auto"
        suggestions={['auto', 'no', '48', '52', '56', '60', '64']}
        hint="Either a prefix length hint (e.g. 56) only, whereby the operator selects the prefix, or a prefix too (e.g. 2001:db8::/56). no disables it."
      />
      <FlagOpt
        d={d}
        k="extendprefix"
        label="Extend prefix"
        hint="Extend 3GPP WAN interface /64 prefix via PD to LAN (RFC 7278)"
      />
      <FlagOpt
        d={d}
        k="norelease"
        label="Do not send a Release when restarting"
        hint="Enable to minimise the chance of prefix change after a restart"
      />
    </>
  ),
  Advanced: ({ d }) => (
    <>
      <SelectOpt
        d={d}
        k="sendclientid"
        label="Preferred client ID"
        dflt="auto"
        onChange={(v) => v !== 'auto' && d.set('clientid', '')}
        options={[
          ['auto', 'Automatic'],
          ['global', 'Default DUID'],
          ['hardware', 'Hardware address'],
        ]}
        hint="Automatic uses the client ID below, else the default DUID of this device, else a DUID-LL derived from the MAC address."
      />
      {(d.str('sendclientid') || 'auto') === 'auto' && (
        <TextOpt d={d} e={dhcpv6Validate(d)} k="clientid" label="Client ID to send when requesting DHCP" mono />
      )}
    </>
  ),
};

const he = (v: string) =>
  /^[a-fA-F0-9]{32}$/.test(v)
    ? 'The HE.net endpoint update configuration changed, you must now use the plain username instead of the user ID!'
    : undefined;
const sixin4Validate = (d: Draft) =>
  check(d, { ipaddr: ip4, peeraddr: ip4, ip6addr: cidr6, ip6prefix: cidr6, tunnelid: uinteger, username: he, ttl }, [
    'peeraddr',
  ]);

function SixIn4General({ d }: ProtoFormProps) {
  const e = sixin4Validate(d);
  // LuCI's virtual "_update" flag: the tunnel is dynamic when a numeric tunnel ID is set.
  const [dynamic, setDynamic] = useState(/^\d+$/.test(d.str('tunnelid')));
  return (
    <>
      <LocalIp4 d={d} e={e} />
      <TextOpt
        d={d}
        e={e}
        k="peeraddr"
        label="Remote IPv4 address"
        hint="This is usually the address of the nearest PoP operated by the tunnel broker"
      />
      <TextOpt
        d={d}
        e={e}
        k="ip6addr"
        label="Local IPv6 address"
        hint="The local endpoint address assigned by the tunnel broker, usually ending with ...:2/64"
      />
      <ListOpt
        d={d}
        e={e}
        k="ip6prefix"
        label="IPv6 routed prefix"
        rule={cidr6}
        hint="The prefix routed to you by the tunnel broker for use by clients"
      />
      <Check
        label="Dynamic tunnel"
        hint="Enable HE.net dynamic endpoint update"
        checked={dynamic}
        onChange={(v) => {
          setDynamic(v);
          if (!v) for (const k of ['tunnelid', 'username', 'password']) d.set(k, '');
        }}
      />
      {dynamic && (
        <>
          <TextOpt d={d} e={e} k="tunnelid" label="Tunnel ID" />
          <TextOpt
            d={d}
            e={e}
            k="username"
            label="HE.net username"
            hint="This is the plain username for logging into the account"
          />
          <TextOpt
            d={d}
            k="password"
            label="HE.net password"
            password
            hint='Either the "Update Key" configured for the tunnel or the account password if no update key has been configured'
          />
        </>
      )}
    </>
  );
}

const sixin4: ProtoDef = {
  keys: ['ipaddr', 'peeraddr', 'ip6addr', 'ip6prefix', 'tunnelid', 'username', 'password', 'ttl'],
  mtu: TUNNEL_MTU,
  validate: sixin4Validate,
  General: SixIn4General,
  Advanced: ({ d }) => <Ttl d={d} e={sixin4Validate(d)} />,
};

const sixrdValidate = (d: Draft) =>
  check(
    d,
    { ipaddr: ip4, peeraddr: ip4, ip6prefix: ip6cidr, ip6prefixlen: range(0, 128), ip4prefixlen: range(0, 32), ttl },
    ['peeraddr', 'ip6prefix'],
  );

const sixrd: ProtoDef = {
  keys: ['ipaddr', 'peeraddr', 'ip6prefix', 'ip6prefixlen', 'ip4prefixlen', 'ttl'],
  mtu: TUNNEL_MTU,
  validate: sixrdValidate,
  General: ({ d }) => {
    const e = sixrdValidate(d);
    return (
      <>
        <LocalIp4 d={d} e={e} />
        <TextOpt d={d} e={e} k="peeraddr" label="Remote IPv4 address" hint="This IPv4 address of the relay" />
        <TextOpt
          d={d}
          e={e}
          k="ip6prefix"
          label="IPv6 prefix"
          hint="The IPv6 prefix assigned to the provider, usually ends with ::"
        />
        <TextOpt
          d={d}
          e={e}
          k="ip6prefixlen"
          label="IPv6 prefix length"
          placeholder="16"
          hint="The length of the IPv6 prefix in bits"
        />
        <TextOpt
          d={d}
          e={e}
          k="ip4prefixlen"
          label="IPv4 prefix length"
          placeholder="0"
          hint="The length of the IPv4 prefix in bits, the remainder is used in the IPv6 addresses."
        />
      </>
    );
  },
  Advanced: ({ d }) => <Ttl d={d} e={sixrdValidate(d)} />,
};

const sixto4Validate = (d: Draft) => check(d, { ipaddr: ip4, ttl });

const sixto4: ProtoDef = {
  keys: ['ipaddr', 'ttl'],
  mtu: TUNNEL_MTU,
  validate: sixto4Validate,
  General: ({ d }) => <LocalIp4 d={d} e={sixto4Validate(d)} />,
  Advanced: ({ d }) => <Ttl d={d} e={sixto4Validate(d)} />,
};

const encaplimit: Rule = (v) => (v === 'ignore' ? undefined : range(0, 255)(v));
const dsliteValidate = (d: Draft) => check(d, { peeraddr: host6, ip6addr: ip6, encaplimit }, ['peeraddr']);

const dslite: ProtoDef = {
  keys: ['peeraddr', 'ip6addr', 'tunlink', 'encaplimit'],
  mtu: TUNNEL_MTU,
  validate: dsliteValidate,
  General: ({ d }) => {
    const e = dsliteValidate(d);
    return (
      <>
        <TextOpt
          d={d}
          e={e}
          k="peeraddr"
          label="DS-Lite AFTR address"
          suggestions={['gw.transix.jp', 'dgw.xpass.jp']}
          hint="gw.transix.jp: Transix (Japan only), dgw.xpass.jp: Cross Pass (Japan only)"
        />
        <LocalIp6 d={d} e={e} />
      </>
    );
  },
  Advanced: (p) => (
    <>
      <Tunlink {...p} />
      <SelectOpt d={p.d} k="encaplimit" label="Encapsulation limit" options={ENCAPLIMIT} />
    </>
  ),
};

const ipip6Validate = (d: Draft) =>
  check(d, { peeraddr: host6, ip4ifaddr: ip4, ip6addr: ip6, encaplimit }, ['peeraddr', 'ip4ifaddr']);

const ipip6: ProtoDef = {
  keys: ['peeraddr', 'ip4ifaddr', 'ip6addr', 'tunlink', 'encaplimit'],
  mtu: TUNNEL_MTU,
  validate: ipip6Validate,
  General: ({ d }) => {
    const e = ipip6Validate(d);
    return (
      <>
        <TextOpt d={d} e={e} k="peeraddr" label="Remote IPv6 address or FQDN" />
        <TextOpt d={d} e={e} k="ip4ifaddr" label="Local IPv4 address" />
        <LocalIp6 d={d} e={e} />
      </>
    );
  },
  Advanced: (p) => (
    <>
      <Tunlink {...p} />
      <SelectOpt d={p.d} k="encaplimit" label="Encapsulation limit" options={ENCAPLIMIT} />
    </>
  ),
};

const mapValidate = (d: Draft) =>
  check(
    d,
    {
      peeraddr: ip6cidr,
      ipaddr: ip4cidr,
      ip4prefixlen: range(0, 32),
      ip6prefix: ip6cidr,
      ip6prefixlen: either('Expecting a value between 0 and 64, or 128', range(0, 64), range(128, 128)),
      ealen: range(0, 48),
      psidlen: range(0, 16),
      offset: range(0, 16),
      ttl,
    },
    ['peeraddr', 'ip6prefix'],
  );

const map: ProtoDef = {
  keys: [
    'maptype',
    'peeraddr',
    'ipaddr',
    'ip4prefixlen',
    'ip6prefix',
    'ip6prefixlen',
    'ealen',
    'psidlen',
    'offset',
    'tunlink',
    'ttl',
    'legacymap',
  ],
  mtu: TUNNEL_MTU,
  validate: mapValidate,
  General: ({ d }) => {
    const e = mapValidate(d);
    return (
      <>
        <SelectOpt
          d={d}
          k="maptype"
          label="Type"
          dflt="map-e"
          options={[
            ['map-e', 'MAP-E'],
            ['map-t', 'MAP-T'],
            ['lw4o6', 'LW4over6'],
          ]}
        />
        <TextOpt d={d} e={e} k="peeraddr" label="BR / DMR / AFTR" />
        <TextOpt d={d} e={e} k="ipaddr" label="IPv4 prefix" />
        <TextOpt
          d={d}
          e={e}
          k="ip4prefixlen"
          label="IPv4 prefix length"
          placeholder="32"
          hint="The length of the IPv4 prefix in bits, the remainder is used in the IPv6 addresses."
        />
        <TextOpt
          d={d}
          e={e}
          k="ip6prefix"
          label="IPv6 prefix"
          hint="The IPv6 prefix assigned to the provider, usually ends with ::"
        />
        <TextOpt
          d={d}
          e={e}
          k="ip6prefixlen"
          label="IPv6 prefix length"
          placeholder="16"
          hint="The length of the IPv6 prefix in bits"
        />
        <TextOpt d={d} e={e} k="ealen" label="EA-bits length" />
        <TextOpt d={d} e={e} k="psidlen" label="PSID-bits length" />
        <TextOpt d={d} e={e} k="offset" label="PSID offset" />
      </>
    );
  },
  Advanced: (p) => (
    <>
      <Tunlink {...p} />
      <Ttl d={p.d} e={mapValidate(p.d)} />
      <FlagOpt
        d={p.d}
        k="legacymap"
        label="Use legacy MAP"
        hint="Use legacy MAP interface identifier format (draft-ietf-softwire-map-00) instead of RFC7597"
      />
    </>
  ),
};

const xlatValidate = (d: Draft) => check(d, { ip6prefix: cidr6 });

const xlat464: ProtoDef = {
  keys: ['ip6prefix', 'tunlink'],
  mtu: TUNNEL_MTU,
  validate: xlatValidate,
  General: ({ d }) => (
    <TextOpt d={d} e={xlatValidate(d)} k="ip6prefix" label="NAT64 Prefix" hint="Leave empty to autodetect" />
  ),
  Advanced: Tunlink,
};

export const protocols = register({
  dhcpv6,
  '6in4': sixin4,
  '6rd': sixrd,
  '6to4': sixto4,
  dslite,
  ipip6,
  map,
  '464xlat': xlat464,
});
