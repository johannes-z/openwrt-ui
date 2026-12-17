import {
  AsyncButton,
  attempt,
  check,
  type Draft,
  Field,
  FlagOpt,
  granted,
  hexstring,
  host,
  ipaddr,
  isIp4,
  isIp6,
  isLuciHostname,
  min,
  NetworkOpt,
  port,
  type ProtoDef,
  type ProtoFormProps,
  readFile,
  type Rule,
  run,
  SelectOpt,
  TextOpt,
  uinteger,
  useData,
  useState,
  writeSecret,
} from '@openwrt-ui/sdk';

// LuCI's sanitizeCert: trimmed, LF line endings, trailing newline.
export function sanitizeCert(s: string): string {
  const t = s.trim().replace(/\r\n?/g, '\n');
  return t === '' ? '' : `${t}\n`;
}

const PEM_KIND = '((|RSA |DSA )PRIVATE KEY|(|TRUSTED |X509 )CERTIFICATE)';
const PEM_BEGIN = new RegExp(`^-{5}BEGIN ${PEM_KIND}-{5}$`);
const PEM_END = new RegExp(`^-{5}END ${PEM_KIND}-{5}$`);
const BASE64_LINE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

// LuCI's validateCert: text before BEGIN is ignored, then base64 lines up to an END line that ends the input.
export function isPem(value: string): boolean {
  if (value.trim() === '') return true;
  const lines = value.trim().split(/[\r\n]/);
  let start = false;
  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (PEM_BEGIN.test(line)) start = true;
    else if (start && !BASE64_LINE.test(line)) break;
  }
  return start && i === lines.length - 1 && PEM_END.test(lines[i] ?? '');
}

// A PEM file next to the interface config; LuCI writes these through its own rpcd plugins.
function CertFile({ dir, path, label }: { dir: string; path: string; label: string }) {
  const current = useData(() => (path ? granted(path, readFile(path)) : Promise.resolve('')), [path]);
  const [text, setText] = useState<string>();
  const value = text ?? current.data ?? '';
  const invalid = !isPem(value);
  if (!path) return null;
  return (
    <Field
      label={label}
      error={(invalid && 'This does not look like a valid PEM file') || current.error}
      hint={<>Stored in {path} when you press Save file; this is independent of the interface's Save.</>}
    >
      {(id) => (
        <div class="proto-cert">
          <textarea
            id={id}
            class="proto-textarea"
            rows={8}
            value={value}
            spellcheck={false}
            onInput={(e) => setText(e.currentTarget.value)}
          />
          <AsyncButton
            small
            disabled={invalid || text === undefined || sanitizeCert(text) === '' || text === current.data}
            onClick={() =>
              attempt(async () => {
                await run('/bin/mkdir', ['-p', dir]);
                await writeSecret(path, sanitizeCert(text ?? ''));
                current.reload();
                setText(undefined);
              }, `Saved ${path}`)
            }
          >
            Save file
          </AsyncButton>
        </div>
      )}
    </Field>
  );
}

// The names netifd's openconnect.sh and openfortivpn.sh read; an invalid interface name yields no path at all.
export const certPath = (dir: string, prefix: string, iface: string) =>
  /^[A-Za-z0-9_]{1,15}$/.test(iface) ? `${dir}/${prefix}${iface}.pem` : '';

function CertNote({ iface }: { iface: string }) {
  return iface ? null : <div class="note">Name the interface to manage its certificate files.</div>;
}

// LuCI's openconnect server URL check: optional https/socks scheme, host or [IPv6], optional port and path.
export const vpnUri: Rule = (v) => {
  const m = /^(?:(\w+):\/\/|)(?:\[([0-9a-f:.]{2,45})\]|([^/:]+))(?::([0-9]{1,5}))?(?:\/.*)?$/i.exec(v);
  if (!m) return 'Invalid server URL';
  if (m[1] !== undefined && !/^(?:https|socks|socks4|socks5)$/i.test(m[1])) return 'Unsupported protocol';
  if (m[2] !== undefined && !isIp6(m[2])) return 'Invalid IPv6 address';
  if (m[3] !== undefined && !isIp4(m[3]) && !isLuciHostname(m[3])) return 'Invalid hostname or IPv4 address';
  if (m[4] !== undefined && Number(m[4]) > 65535) return 'Invalid port';
  return undefined;
};

const ocValidate = (d: Draft) => check(d, { uri: vpnUri, reconnect_timeout: min(10) });

const openconnect: ProtoDef = {
  keys: [
    'vpn_protocol',
    'uri',
    'serverhash',
    'authgroup',
    'username',
    'password',
    'password2',
    'proxy',
    'reconnect_timeout',
  ],
  mtu: { placeholder: '1406', min: 68, max: 9200 },
  validate: ocValidate,
  General: ({ d, iface }) => {
    const e = ocValidate(d);
    const f = (kind: string) => certPath('/etc/openconnect', `${kind}-vpn-`, iface);
    return (
      <>
        <SelectOpt
          d={d}
          k="vpn_protocol"
          label="VPN Protocol"
          dflt="anyconnect"
          options={[
            ['anyconnect', 'OpenConnect or Cisco AnyConnect SSL VPN'],
            ['nc', 'Juniper Network Connect'],
            ['gp', 'Palo Alto Networks GlobalProtect'],
            ['pulse', 'Pulse Connect Secure SSL VPN'],
            ['f5', 'F5 BIG-IP SSL VPN'],
            ['fortinet', 'Fortinet SSL VPN'],
            ['array', 'Array Networks SSL VPN'],
          ]}
        />
        <TextOpt d={d} e={e} k="uri" label="VPN Server" placeholder="https://example.com:443/usergroup" />
        <TextOpt d={d} k="serverhash" label="VPN Server's certificate SHA1 hash" mono />
        <TextOpt d={d} k="authgroup" label="Auth Group" />
        <TextOpt d={d} k="username" label="Username" />
        <TextOpt d={d} k="password" label="Password" password />
        <TextOpt d={d} k="password2" label="Password2" password />
        <TextOpt d={d} k="proxy" label="Proxy Server" />
        <CertNote iface={iface} />
        <CertFile dir="/etc/openconnect" path={f('user-cert')} label="User certificate (PEM encoded)" />
        <CertFile dir="/etc/openconnect" path={f('user-key')} label="User key (PEM encoded)" />
        <CertFile
          dir="/etc/openconnect"
          path={f('ca')}
          label="CA certificate; if empty it will be saved after the first connection."
        />
      </>
    );
  },
  Advanced: ({ d }) => (
    <TextOpt d={d} e={ocValidate(d)} k="reconnect_timeout" label="Reconnect Timeout" placeholder="300" />
  ),
};

const sha256: Rule = (v) => hexstring(v) ?? (v.length === 64 ? undefined : 'Expecting 64 hexadecimal digits');
const fortiValidate = (d: Draft) =>
  check(d, { peeraddr: host, port, persist_int: uinteger, trusted_cert: sha256, local_ip: ipaddr });

const openfortivpn: ProtoDef = {
  keys: ['peeraddr', 'port', 'username', 'password', 'tunlink', 'persist_int', 'trusted_cert', 'local_ip', 'realm'],
  peerdns: true,
  validate: fortiValidate,
  General: ({ d, iface }) => {
    const e = fortiValidate(d);
    const f = (kind: string) => certPath('/etc/openfortivpn', `${kind}-`, iface);
    return (
      <>
        <TextOpt d={d} e={e} k="peeraddr" label="VPN Server" />
        <TextOpt d={d} e={e} k="port" label="VPN Server port" placeholder="443" />
        <TextOpt d={d} k="username" label="Username" />
        <TextOpt d={d} k="password" label="Password" password />
        <CertNote iface={iface} />
        <CertFile dir="/etc/openfortivpn" path={f('user-cert')} label="User certificate (PEM encoded)" />
        <CertFile dir="/etc/openfortivpn" path={f('user-key')} label="User key (PEM encoded)" />
        <CertFile
          dir="/etc/openfortivpn"
          path={f('ca')}
          label="CA certificate (PEM encoded. Use instead of system-wide store to verify the gateway certificate.)"
        />
      </>
    );
  },
  Advanced: (p: ProtoFormProps) => {
    const { d } = p;
    const e = fortiValidate(d);
    return (
      <>
        <NetworkOpt
          d={d}
          k="tunlink"
          label="Bind interface"
          network={p.network}
          iface={p.iface}
          hint="Bind the tunnel to this interface (optional)."
        />
        <TextOpt
          d={d}
          e={e}
          k="persist_int"
          label="Persistent reconnect interval"
          placeholder="0"
          hint="Optional, in seconds. If set to '0', no reconnect is attempted."
        />
        <TextOpt d={d} e={e} k="trusted_cert" label="VPN Server certificate's SHA256 hash" mono />
        <TextOpt d={d} e={e} k="local_ip" label="Local IP address" placeholder="192.168.0.5" />
        <TextOpt
          d={d}
          k="realm"
          label="Realm"
          hint="Optional. Specify the realm if your VPN gateway uses custom login portals."
        />
      </>
    );
  },
};

const vpncNetwork: Rule = (v) =>
  ipaddr(v) === undefined || isLuciHostname(v) ? undefined : 'Expecting a network address or name';
const vpncValidate = (d: Draft) =>
  check(d, { server: host, local_addr: ipaddr, local_port: port, dpd_idle: uinteger, target_network: vpncNetwork });

const vpnc: ProtoDef = {
  keys: [
    'server',
    'local_addr',
    'local_port',
    'interface',
    'username',
    'password',
    'hexpassword',
    'authgroup',
    'passgroup',
    'hexpassgroup',
    'domain',
    'vendor',
    'dh_group',
    'pfs',
    'natt_mode',
    'enable_no_enc',
    'enable_single_des',
    'dpd_idle',
    'target_network',
  ],
  mtu: { placeholder: '', min: 0, max: 65535 },
  validate: vpncValidate,
  General: (p) => {
    const { d } = p;
    const e = vpncValidate(d);
    return (
      <>
        <TextOpt d={d} e={e} k="server" label="VPN Server" />
        <TextOpt d={d} e={e} k="local_addr" label="VPN Local address" placeholder="0.0.0.0" />
        <TextOpt d={d} e={e} k="local_port" label="VPN Local port" placeholder="500" />
        <NetworkOpt d={d} k="interface" label="Output Interface" network={p.network} iface={p.iface} />
        <TextOpt d={d} k="username" label="Username" />
        <TextOpt d={d} k="password" label="Password" password />
        <TextOpt d={d} k="hexpassword" label="Obfuscated Password" password />
        <TextOpt d={d} k="authgroup" label="Auth Group" />
        <TextOpt d={d} k="passgroup" label="Group Password" password />
        <TextOpt d={d} k="hexpassgroup" label="Obfuscated Group Password" password />
        <TextOpt d={d} k="domain" label="NT Domain" />
        <TextOpt d={d} k="vendor" label="Vendor" />
        <SelectOpt
          d={d}
          k="dh_group"
          label="IKE DH Group"
          dflt="dh2"
          options={['dh2', 'dh1', 'dh5'].map((v): [string, string] => [v, v])}
        />
        <SelectOpt
          d={d}
          k="pfs"
          label="Perfect Forward Secrecy"
          dflt="server"
          options={['server', 'nopfs', 'dh1', 'dh2', 'dh5'].map((v): [string, string] => [v, v])}
        />
        <SelectOpt
          d={d}
          k="natt_mode"
          label="NAT-T Mode"
          dflt="natt"
          options={[
            ['natt', 'RFC3947 NAT-T mode'],
            ['none', 'No NAT-T'],
            ['force-natt', 'Force use of NAT-T'],
            ['cisco-udp', 'Cisco UDP encapsulation'],
          ]}
        />
        <FlagOpt d={d} k="enable_no_enc" label="Disable Encryption" hint="If checked, encryption is disabled" />
        <FlagOpt d={d} k="enable_single_des" label="Enable Single DES" hint="If checked, 1DES is enabled" />
        <TextOpt d={d} e={e} k="dpd_idle" label="DPD Idle Timeout" placeholder="600" />
        <TextOpt d={d} e={e} k="target_network" label="Target network" placeholder="0.0.0.0/0" />
      </>
    );
  },
};

export const protocols = { openconnect, openfortivpn, vpnc };
