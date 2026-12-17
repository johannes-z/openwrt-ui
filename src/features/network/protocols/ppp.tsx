import type { JSX } from 'preact';
import { useFeatures } from '../../../lib/features';
import { check, either, hexstring, host, host4, ipNomask, macaddr, port, type Rule, uinteger } from './datatypes';
import { FlagOpt, ListOpt, register, SelectOpt, TextOpt } from './fields';
import { keepaliveErrors } from './keepalive';
import { useModemDevices } from './modem-devices';
import { KeepaliveOptions, PapChap } from './pppfields';
import type { Draft, ProtoDef, ProtoErrors, ProtoFormProps } from './types';

const PPP_MTU = { placeholder: '1500', min: 0, max: 9200 };
const PPP_KEYS = ['username', 'password', 'ipv6', 'reqprefix', 'norelease', 'keepalive', 'demand'] as const;

function withKeepalive(e: ProtoErrors, d: Draft): ProtoErrors {
  const k = keepaliveErrors(d.str('keepalive'));
  return { ...e, keepalive: k.failure ?? k.interval };
}

// LuCI's "Obtain IPv6 address" (UCI option "ipv6") with the prefix options that apply only in automatic mode.
function Ipv6Options({ d, prefix = true }: { d: Draft; prefix?: boolean }) {
  const f = useFeatures();
  const ipv6 = d.str('ipv6') || 'auto';
  return (
    <>
      {f.data?.ipv6 && (
        <SelectOpt
          d={d}
          k="ipv6"
          label="Obtain IPv6 address"
          hint="Enable IPv6 negotiation on the PPP link"
          dflt="auto"
          onChange={(v) => {
            if (v !== 'auto') for (const k of ['reqprefix', 'norelease']) d.set(k, '');
          }}
          options={[
            ['auto', 'Automatic'],
            ['0', 'Disabled'],
            ['1', 'Manual'],
          ]}
        />
      )}
      {prefix && ipv6 === 'auto' && (
        <>
          <TextOpt
            d={d}
            k="reqprefix"
            label="Request IPv6-prefix"
            hint="Either a prefix length hint (e.g. 56) only, whereby the operator selects the prefix, or a prefix too (e.g. 2001:db8::/56)"
          />
          <FlagOpt
            d={d}
            k="norelease"
            label="Do not send a Release when restarting"
            hint="Enable to minimise the chance of prefix change after a restart"
          />
        </>
      )}
    </>
  );
}

function Demand({ d, e }: { d: Draft; e: ProtoErrors }) {
  return (
    <TextOpt
      d={d}
      e={e}
      k="demand"
      label="Inactivity timeout"
      placeholder="0"
      hint="Close inactive connection after the given amount of seconds, use 0 to persist connection"
    />
  );
}

function pppDef(
  extraKeys: readonly string[],
  rules: Record<string, Rule>,
  General: (p: ProtoFormProps & { e: ProtoErrors }) => JSX.Element,
  opts: {
    required?: string[];
    AdvancedExtra?: (p: { d: Draft; e: ProtoErrors }) => JSX.Element;
  } = {},
): ProtoDef {
  const validate = (d: Draft) => withKeepalive(check(d, { demand: uinteger, ...rules }, opts.required), d);
  const Extra = opts.AdvancedExtra;
  return {
    keys: [...PPP_KEYS, ...extraKeys],
    peerdns: true,
    mtu: PPP_MTU,
    validate,
    General: (p) => <General {...p} e={validate(p.d)} />,
    Advanced: ({ d }) => {
      const e = validate(d);
      return (
        <>
          <Ipv6Options d={d} />
          <KeepaliveOptions d={d} />
          {Extra && <Extra d={d} e={e} />}
          <Demand d={d} e={e} />
        </>
      );
    },
  };
}

const ppp = pppDef(
  ['device'],
  {},
  ({ d, e }) => {
    const { devices, error } = useModemDevices('ppp');
    return (
      <>
        <TextOpt d={d} e={e} k="device" label="Modem device" mono suggestions={devices} hint={error || undefined} />
        <PapChap d={d} />
      </>
    );
  },
  { required: ['device'] },
);

const pppoe = pppDef(
  ['ac', 'ac_mac', 'service', 'host_uniq'],
  { ac_mac: macaddr, host_uniq: hexstring },
  ({ d, e }) => (
    <>
      <PapChap d={d} />
      <TextOpt d={d} k="ac" label="Access Concentrator" placeholder="auto" hint="Leave empty to autodetect" />
      <TextOpt d={d} e={e} k="ac_mac" label="AC MAC Address" placeholder="auto" hint="Leave empty to autodetect" />
      <TextOpt d={d} k="service" label="Service Name" placeholder="auto" hint="Leave empty to autodetect" />
    </>
  ),
  {
    AdvancedExtra: ({ d, e }) => (
      <TextOpt
        d={d}
        e={e}
        k="host_uniq"
        label="Host-Uniq tag content"
        placeholder="auto"
        mono
        hint="Raw hex-encoded bytes. Leave empty unless your ISP require this"
      />
    ),
  },
);

const pppoa = pppDef(
  ['encaps', 'atmdev', 'vci', 'vpi'],
  { atmdev: uinteger, vci: uinteger, vpi: uinteger },
  ({ d, e }) => (
    <>
      <SelectOpt
        d={d}
        k="encaps"
        label="PPPoA Encapsulation"
        dflt="llc"
        options={[
          ['vc', 'VC-Mux'],
          ['llc', 'LLC'],
        ]}
      />
      <TextOpt d={d} e={e} k="atmdev" label="ATM device number" placeholder="0" />
      <TextOpt d={d} e={e} k="vci" label="ATM Virtual Channel Identifier (VCI)" placeholder="35" />
      <TextOpt d={d} e={e} k="vpi" label="ATM Virtual Path Identifier (VPI)" placeholder="8" />
      <PapChap d={d} />
    </>
  ),
);

const pptp = pppDef(['server'], { server: host }, ({ d, e }) => (
  <>
    <TextOpt d={d} e={e} k="server" label="VPN Server" />
    <PapChap d={d} />
  </>
));

const l2tpServer = either('Expecting a hostname or IPv4 address, optionally with :port', host4, (v) => {
  const m = /^(.+):(\d+)$/.exec(v);
  return m?.[1] && host4(m[1]) === undefined && port(m[2] ?? '') === undefined ? undefined : 'invalid';
});
const l2tpValidate = (d: Draft) => check(d, { server: l2tpServer });

const l2tp: ProtoDef = {
  keys: ['server', 'username', 'password', 'ipv6', 'hostname'],
  peerdns: false,
  mtu: PPP_MTU,
  validate: l2tpValidate,
  General: ({ d }) => (
    <>
      <TextOpt d={d} e={l2tpValidate(d)} k="server" label="L2TP Server" />
      <PapChap d={d} />
    </>
  ),
  Advanced: ({ d }) => (
    <>
      <Ipv6Options d={d} prefix={false} />
      <TextOpt d={d} k="hostname" label="L2TP Hostname" />
    </>
  ),
};

const sshValidate = (d: Draft) =>
  withKeepalive(
    check(
      d,
      {
        server: host,
        port,
        identity: (v) => (v.startsWith('/') ? undefined : 'Expecting an absolute file path'),
        ipaddr: ipNomask,
        peeraddr: ipNomask,
        demand: uinteger,
      },
      ['sshuser', 'server'],
    ),
    d,
  );

const pppossh: ProtoDef = {
  keys: ['sshuser', 'server', 'port', 'ssh_options', 'identity', 'ipaddr', 'peeraddr', 'ipv6', 'keepalive', 'demand'],
  validate: sshValidate,
  General: ({ d }) => {
    const e = sshValidate(d);
    const user = d.str('sshuser');
    return (
      <>
        <TextOpt d={d} e={e} k="sshuser" label="SSH username" />
        <TextOpt d={d} e={e} k="server" label="SSH server address" />
        <TextOpt d={d} e={e} k="port" label="SSH server port" placeholder="22" />
        <TextOpt d={d} k="ssh_options" label="Extra SSH command options" />
        <ListOpt
          d={d}
          e={e}
          k="identity"
          label="List of SSH key files for auth"
          placeholder={user ? `${user === 'root' ? '/root' : `/home/${user}`}/.ssh/id_rsa` : undefined}
        />
        <TextOpt d={d} e={e} k="ipaddr" label="Local IP address to assign" />
        <TextOpt d={d} e={e} k="peeraddr" label="Peer IP address to assign" />
      </>
    );
  },
  Advanced: ({ d }) => {
    const f = useFeatures();
    return (
      <>
        {f.data?.ipv6 && (
          <FlagOpt d={d} k="ipv6" label="Obtain IPv6 address" hint="Enable IPv6 negotiation on the PPP link" />
        )}
        <KeepaliveOptions d={d} />
        <Demand d={d} e={sshValidate(d)} />
      </>
    );
  },
};

const sstpValidate = (d: Draft) => check(d, { server: host, port });

const sstp: ProtoDef = {
  keys: ['server', 'port', 'username', 'password', 'ipv6', 'log_level', 'sstp_options', 'pppd_options'],
  peerdns: true,
  mtu: PPP_MTU,
  validate: sstpValidate,
  General: ({ d }) => {
    const e = sstpValidate(d);
    return (
      <>
        <TextOpt d={d} e={e} k="server" label="SSTP Server" />
        <TextOpt d={d} e={e} k="port" label="SSTP Port" placeholder="443" />
        <PapChap d={d} />
      </>
    );
  },
  Advanced: ({ d }) => (
    <>
      <FlagOpt d={d} k="ipv6" label="IPv6 support" hint='If checked, adds "+ipv6" to the pppd options' />
      <SelectOpt
        d={d}
        k="log_level"
        label="sstpc Log-level"
        dflt="0"
        options={['0', '1', '2', '3', '4'].map((v): [string, string] => [v, v])}
      />
      <TextOpt d={d} k="sstp_options" label="Extra sstpc options" hint="e.g: --proxy 10.10.10.10" />
      <TextOpt d={d} k="pppd_options" label="Extra pppd options" hint="e.g: dump" />
    </>
  ),
};

export const protocols = register({ ppp, pppoe, pppoa, pptp, l2tp, pppossh, sstp });
