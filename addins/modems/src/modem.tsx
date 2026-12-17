import {
  apn,
  check,
  type Draft,
  FlagOpt,
  KeepaliveOptions,
  keepaliveErrors,
  ListOpt,
  min,
  type ModemKind,
  PapChap,
  pin,
  type ProtoDef,
  type ProtoErrors,
  Select,
  SelectOpt,
  TextOpt,
  uinteger,
  useData,
  useFeatures,
  useModemDevices,
} from '@openwrt-ui/sdk';
import { mmModems } from './mmcli';

const MODEM_MTU = { placeholder: '1500', min: 0, max: 9200 };

function ModemDevice({ d, e, kind }: { d: Draft; e: ProtoErrors; kind: ModemKind }) {
  const { devices, error } = useModemDevices(kind);
  return <TextOpt d={d} e={e} k="device" label="Modem device" mono suggestions={devices} hint={error || undefined} />;
}

function Delay({ d, e, placeholder = '10' }: { d: Draft; e: ProtoErrors; placeholder?: string }) {
  return (
    <TextOpt
      d={d}
      e={e}
      k="delay"
      label="Modem init timeout"
      placeholder={placeholder}
      hint="Maximum amount of seconds to wait for the modem to become ready"
    />
  );
}

function PppIpv6({ d }: { d: Draft }) {
  const f = useFeatures();
  if (!f.data?.ipv6) return null;
  return (
    <SelectOpt
      d={d}
      k="ipv6"
      label="Obtain IPv6 address"
      dflt="auto"
      options={[
        ['auto', 'Automatic'],
        ['0', 'Disabled'],
        ['1', 'Manual'],
      ]}
    />
  );
}

const AUTH_DEPENDENT = ['username', 'password'];

function AuthType({ d }: { d: Draft }) {
  return (
    <>
      <SelectOpt
        d={d}
        k="auth"
        label="Authentication Type"
        dflt="none"
        onChange={(v) => v === 'none' && AUTH_DEPENDENT.forEach((k) => d.set(k, ''))}
        options={[
          ['both', 'PAP/CHAP'],
          ['pap', 'PAP'],
          ['chap', 'CHAP'],
          ['none', 'None'],
        ]}
      />
      {(d.str('auth') || 'none') !== 'none' && <PapChap d={d} />}
    </>
  );
}

const threegValidate = (d: Draft) => {
  const e = check(d, { apn, pincode: pin, delay: min(1), demand: uinteger }, ['device']);
  const k = keepaliveErrors(d.str('keepalive'));
  return { ...e, keepalive: k.failure ?? k.interval };
};

const threeg: ProtoDef = {
  keys: [
    'device',
    'service',
    'apn',
    'pincode',
    'username',
    'password',
    'dialnumber',
    'ipv6',
    'delay',
    'keepalive',
    'demand',
  ],
  peerdns: true,
  validate: threegValidate,
  General: ({ d }) => {
    const e = threegValidate(d);
    return (
      <>
        <ModemDevice d={d} e={e} kind="ppp" />
        <SelectOpt
          d={d}
          k="service"
          label="Service Type"
          options={[
            ['', '-- Please choose --'],
            ['umts', 'UMTS/GPRS'],
            ['umts_only', 'UMTS only'],
            ['gprs_only', 'GPRS only'],
            ['evdo', 'CDMA/EV-DO'],
          ]}
        />
        <TextOpt d={d} e={e} k="apn" label="APN" />
        <TextOpt d={d} e={e} k="pincode" label="PIN" password />
        <PapChap d={d} />
        <TextOpt d={d} k="dialnumber" label="Dial number" placeholder="*99***1#" />
      </>
    );
  },
  Advanced: ({ d }) => {
    const e = threegValidate(d);
    return (
      <>
        <PppIpv6 d={d} />
        <Delay d={d} e={e} />
        <KeepaliveOptions d={d} />
        <TextOpt
          d={d}
          e={e}
          k="demand"
          label="Inactivity timeout"
          placeholder="0"
          hint="Close inactive connection after the given amount of seconds, use 0 to persist connection"
        />
      </>
    );
  },
};

const qmiValidate = (d: Draft) =>
  check(d, { apn, v6apn: apn, pincode: pin, delay: min(1), profile: uinteger, v6profile: uinteger }, ['device']);

const qmi: ProtoDef = {
  keys: [
    'device',
    'apn',
    'v6apn',
    'pincode',
    'auth',
    'username',
    'password',
    'pdptype',
    'ipv6',
    'delay',
    'profile',
    'v6profile',
  ],
  peerdns: true,
  mtu: MODEM_MTU,
  validate: qmiValidate,
  General: ({ d }) => {
    const e = qmiValidate(d);
    const f = useFeatures();
    return (
      <>
        <ModemDevice d={d} e={e} kind="cdc-wdm" />
        <TextOpt d={d} e={e} k="apn" label="APN" />
        {f.data?.ipv6 && d.str('pdptype') === 'ipv4v6' && <TextOpt d={d} e={e} k="v6apn" label="IPv6 APN" />}
        <TextOpt d={d} e={e} k="pincode" label="PIN" password />
        <AuthType d={d} />
        <SelectOpt
          d={d}
          k="pdptype"
          label="PDP Type"
          dflt="ipv4"
          onChange={(v) => v !== 'ipv4v6' && ['v6apn', 'v6profile'].forEach((k) => d.set(k, ''))}
          options={[
            ['ipv4v6', 'IPv4/IPv6'],
            ['ipv4', 'IPv4'],
            ['ipv6', 'IPv6'],
          ]}
        />
      </>
    );
  },
  Advanced: ({ d }) => {
    const e = qmiValidate(d);
    const f = useFeatures();
    return (
      <>
        {f.data?.ipv6 && <FlagOpt d={d} k="ipv6" label="Enable IPv6 negotiation" />}
        <Delay d={d} e={e} />
        <TextOpt d={d} e={e} k="profile" label="APN profile index" placeholder="1" />
        {f.data?.ipv6 && d.str('pdptype') === 'ipv4v6' && (
          <TextOpt d={d} e={e} k="v6profile" label="IPv6 APN profile index" placeholder="1" />
        )}
      </>
    );
  },
};

const mbimValidate = (d: Draft) => check(d, { apn, pincode: pin, delay: min(1) }, ['device']);

const mbim: ProtoDef = {
  keys: ['device', 'apn', 'pincode', 'auth', 'username', 'password', 'pdptype', 'ipv6', 'dhcp', 'dhcpv6', 'delay'],
  peerdns: true,
  mtu: MODEM_MTU,
  validate: mbimValidate,
  General: ({ d }) => {
    const e = mbimValidate(d);
    return (
      <>
        <ModemDevice d={d} e={e} kind="cdc-wdm" />
        <TextOpt d={d} e={e} k="apn" label="APN" />
        <TextOpt d={d} e={e} k="pincode" label="PIN" password />
        <AuthType d={d} />
        <SelectOpt
          d={d}
          k="pdptype"
          label="PDP Type"
          dflt="ipv4v6"
          onChange={(v) => {
            if (v === 'ipv6') d.set('dhcp', '');
            if (v === 'ipv4') d.set('dhcpv6', '');
          }}
          options={[
            ['ipv4v6', 'IPv4/IPv6'],
            ['ipv4', 'IPv4'],
            ['ipv6', 'IPv6'],
          ]}
        />
      </>
    );
  },
  Advanced: ({ d }) => {
    const f = useFeatures();
    const pdp = d.str('pdptype') || 'ipv4v6';
    const tri: [string, string][] = [
      ['', 'Automatic'],
      ['0', 'Disabled'],
      ['1', 'Enabled'],
    ];
    return (
      <>
        {f.data?.ipv6 && <FlagOpt d={d} k="ipv6" label="Enable IPv6 negotiation" dflt />}
        {pdp !== 'ipv6' && <SelectOpt d={d} k="dhcp" label="Use DHCP" options={tri} />}
        {f.data?.ipv6 && pdp !== 'ipv4' && <SelectOpt d={d} k="dhcpv6" label="Use DHCPv6" options={tri} />}
        <Delay d={d} e={mbimValidate(d)} />
      </>
    );
  },
};

const ncmValidate = (d: Draft) => check(d, { apn, pincode: pin, delay: min(0) }, ['device']);

const ncm: ProtoDef = {
  keys: ['device', 'mode', 'pdptype', 'apn', 'pincode', 'username', 'password', 'ipv6', 'delay'],
  peerdns: true,
  validate: ncmValidate,
  General: ({ d }) => {
    const e = ncmValidate(d);
    return (
      <>
        <ModemDevice d={d} e={e} kind="ncm" />
        <SelectOpt
          d={d}
          k="mode"
          label="Network Mode"
          options={[
            ['', 'Modem default'],
            ['preferlte', 'Prefer LTE'],
            ['preferumts', 'Prefer UMTS'],
            ['lte', 'LTE'],
            ['umts', 'UMTS/GPRS'],
            ['gsm', 'GPRS only'],
            ['auto', 'auto'],
          ]}
        />
        <SelectOpt
          d={d}
          k="pdptype"
          label="IP Protocol"
          dflt="IP"
          options={[
            ['IP', 'IPv4'],
            ['IPV4V6', 'IPv4+IPv6'],
            ['IPV6', 'IPv6'],
          ]}
        />
        <TextOpt d={d} e={e} k="apn" label="APN" />
        <TextOpt d={d} e={e} k="pincode" label="PIN" password />
        <PapChap d={d} />
      </>
    );
  },
  Advanced: ({ d }) => (
    <>
      <PppIpv6 d={d} />
      <Delay d={d} e={ncmValidate(d)} placeholder="0" />
    </>
  ),
};

const MM_AUTH = ['pap', 'chap', 'mschap', 'mschapv2', 'eap'];
const ALLOWED_MODES = [
  '2g',
  '3g',
  '3g|2g',
  '4g',
  '4g|2g',
  '4g|3g',
  '4g|3g|2g',
  '5g',
  '5g|2g',
  '5g|3g',
  '5g|3g|2g',
  '5g|4g',
  '5g|4g|2g',
  '5g|4g|3g',
  '5g|4g|3g|2g',
];
const IPTYPES: [string, string][] = [
  ['ipv4', 'IPv4 only'],
  ['ipv6', 'IPv6 only'],
  ['ipv4v6', 'IPv4/IPv6 (both)'],
];

// Values older luci-proto-modemmanager versions wrote for the same choices.
export const epsBearer = (v: string) => (v === 'none' ? 'modem' : v === 'default' ? 'connection' : v || 'modem');

const mmValidate = (d: Draft) => check(d, { apn, init_apn: apn, pincode: pin, signalrate: uinteger }, ['device']);

function MmDevice({ d, e }: { d: Draft; e: ProtoErrors }) {
  const modems = useData(mmModems);
  return (
    <Select
      label="Modem device"
      value={d.str('device')}
      onChange={(v) => d.set('device', v)}
      error={e.device || (modems.error && `Cannot list modems: ${modems.error}`)}
      options={[['', '-- Please choose --'], ...(modems.data ?? []).map((m): [string, string] => [m.device, m.label])]}
    />
  );
}

const modemmanager: ProtoDef = {
  keys: [
    'device',
    'apn',
    'pincode',
    'allowedauth',
    'allowedmode',
    'preferredmode',
    'username',
    'password',
    'iptype',
    'signalrate',
    'debugmode',
    'loglevel',
    'init_epsbearer',
    'init_apn',
    'init_allowedauth',
    'init_username',
    'init_password',
    'init_iptype',
  ],
  mtu: MODEM_MTU,
  validate: mmValidate,
  General: ({ d }) => {
    const e = mmValidate(d);
    const auth = d.arr('allowedauth');
    const allowed = d.str('allowedmode');
    const eps = epsBearer(d.str('init_epsbearer'));
    return (
      <>
        <MmDevice d={d} e={e} />
        <TextOpt d={d} e={e} k="apn" label="APN" />
        <TextOpt d={d} e={e} k="pincode" label="PIN" password />
        <ListOpt
          d={d}
          k="allowedauth"
          label="Authentication Type"
          suggestions={MM_AUTH}
          hint="pap, chap, mschap, mschapv2 or eap; empty for none"
        />
        <SelectOpt
          d={d}
          k="allowedmode"
          label="Allowed network technology"
          hint="Setting the allowed network technology."
          onChange={(v) => !v.includes('|') && d.set('preferredmode', '')}
          options={[...ALLOWED_MODES.map((m): [string, string] => [m, m]), ['', 'any']]}
        />
        {allowed.includes('|') && (
          <SelectOpt
            d={d}
            k="preferredmode"
            label="Preferred network technology"
            hint="Setting the preferred network technology."
            options={[...['2g', '3g', '4g', '5g'].map((m): [string, string] => [m, m]), ['none', 'None']]}
          />
        )}
        {auth.some((a) => MM_AUTH.includes(a)) && <PapChap d={d} />}
        <SelectOpt d={d} k="iptype" label="IP Type" dflt="ipv4" options={IPTYPES} />
        <TextOpt d={d} e={e} k="signalrate" label="Signal Refresh Rate" hint="In seconds" />
        <Select
          label="Initial EPS Bearer"
          value={eps}
          onChange={(v) => {
            d.set('init_epsbearer', v === 'modem' ? '' : v);
            if (v !== 'custom')
              for (const k of ['init_apn', 'init_allowedauth', 'init_username', 'init_password', 'init_iptype'])
                d.set(k, '');
          }}
          options={[
            ['modem', 'Leave unchanged (stored on modem)'],
            ['network', 'Network-assigned'],
            ['connection', 'Same as connection'],
            ['custom', 'Custom'],
          ]}
          hint="Settings used when attaching to the 4G/5G network, before the data connection is established."
        />
        {eps === 'custom' && (
          <>
            <TextOpt d={d} e={e} k="init_apn" label="Initial EPS Bearer APN" />
            <SelectOpt
              d={d}
              k="init_allowedauth"
              label="Initial EPS Bearer Authentication Type"
              options={[...MM_AUTH.map((m): [string, string] => [m, m.toUpperCase()]), ['', 'None']]}
            />
            {d.str('init_allowedauth') !== '' && (
              <>
                <TextOpt d={d} k="init_username" label="Initial EPS Bearer Username" />
                <TextOpt d={d} k="init_password" label="Initial EPS Bearer Password" password />
              </>
            )}
            <SelectOpt d={d} k="init_iptype" label="Initial EPS Bearer IP Type" dflt="ipv4" options={IPTYPES} />
          </>
        )}
      </>
    );
  },
  Advanced: ({ d }) => (
    <>
      <FlagOpt d={d} k="debugmode" label="Enable Debugmode" />
      <SelectOpt
        d={d}
        k="loglevel"
        label="Log output level"
        dflt="ERR"
        options={[
          ['ERR', 'Error'],
          ['WARN', 'Warning'],
          ['INFO', 'Info'],
          ['DEBUG', 'Debug'],
        ]}
      />
    </>
  ),
};

export const protocols = { '3g': threeg, qmi, mbim, ncm, modemmanager };
