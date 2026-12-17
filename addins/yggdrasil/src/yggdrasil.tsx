import {
  AsyncButton,
  attempt,
  call,
  check,
  devices,
  type Draft,
  Facts,
  FlagOpt,
  granted,
  Group,
  ListOpt,
  type ProtoDef,
  type ProtoFormProps,
  range,
  removeSections,
  RpcError,
  type Rule,
  run,
  SelectOpt,
  type SubEditorProps,
  SubSections,
  TextAreaOpt,
  TextOpt,
  UBUS_NOT_FOUND,
  uci,
  useData,
} from '@openwrt-ui/sdk';

const { list, opt } = uci;

const privateKey: Rule = (v) =>
  v === 'auto' || /^[0-9a-fA-F]{128}$/.test(v) ? undefined : `Invalid private key string ${v}`;
const publicKey: Rule = (v) => (/^[0-9a-fA-F]{64}$/.test(v) ? undefined : `Invalid public key string ${v}`);
const listenUri: Rule = (v) => (/^(tls|tcp|quic|unix|ws):\/\//.test(v) ? undefined : `Unsupported URI scheme in ${v}`);
const peerUri: Rule = (v) =>
  /^(tls|tcp|quic|socks|sockstls|unix|ws|wss):\/\//.test(v) ? undefined : `URI scheme ${v} not supported`;

const validate = (d: Draft) =>
  check(d, {
    private_key: privateKey,
    public_key: publicKey,
    listen_address: listenUri,
    allowed_public_key: publicKey,
  });

const YGGDRASIL = '/usr/sbin/yggdrasil';

// The ed25519 private key yggdrasil prints holds the public key in its second half (as LuCI's rpcd helper uses it).
export function parseGenconf(stdout: string): { priv: string; pub: string } | undefined {
  const parsed: unknown = JSON.parse(stdout);
  const priv =
    parsed !== null && typeof parsed === 'object' && 'PrivateKey' in parsed && typeof parsed.PrivateKey === 'string'
      ? parsed.PrivateKey
      : '';
  return /^[0-9a-fA-F]{128}$/.test(priv) ? { priv, pub: priv.slice(64) } : undefined;
}

async function generateKeys(d: Draft) {
  const keys = parseGenconf(await run(YGGDRASIL, ['-genconf', '-json']));
  if (!keys) throw new Error('yggdrasil returned no private key');
  d.set('private_key', keys.priv);
  d.set('public_key', keys.pub);
}

const JUMPER = '/usr/sbin/yggdrasil-jumper';

async function jumperInstalled() {
  try {
    await granted(JUMPER, call('file', 'stat', { path: JUMPER }));
    return true;
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return false;
    throw e;
  }
}

const useDeviceNames = () => Object.keys(useData(devices).data ?? {});

function PeerEditor({ d, e }: SubEditorProps) {
  return (
    <>
      <TextOpt d={d} e={e} k="address" label="Peer URI" placeholder="tls://0.0.0.0:0" />
      <TextOpt d={d} k="interface" label="Peer interface" mono suggestions={useDeviceNames()} />
    </>
  );
}

function MulticastEditor({ d, e }: SubEditorProps) {
  return (
    <>
      <ListOpt d={d} k="interface" label="Devices" suggestions={useDeviceNames()} />
      <FlagOpt d={d} k="beacon" label="Send multicast beacon" />
      <FlagOpt d={d} k="listen" label="Listen to multicast beacons" />
      <TextOpt d={d} e={e} k="port" label="Port" />
      <TextOpt d={d} k="password" label="Password" password />
    </>
  );
}

function General({ d, iface }: ProtoFormProps) {
  const e = validate(d);
  const jumper = useData(jumperInstalled);
  return (
    <>
      <TextOpt
        d={d}
        e={e}
        k="private_key"
        label="Private key"
        password
        mono
        hint="The private key for your Yggdrasil node"
      />
      <TextOpt d={d} e={e} k="public_key" label="Public key" mono hint="The public key for your Yggdrasil node" />
      <div class="field">
        <span />
        <div class="row">
          <AsyncButton small onClick={() => attempt(() => generateKeys(d))}>
            Generate new key pair
          </AsyncButton>
        </div>
      </div>
      <TextAreaOpt
        d={d}
        k="node_info"
        label="Node info"
        placeholder="{}"
        rows={4}
        hint='Optional node info. This must be a { "key": "value", ... } map or set as null. If set, it is visible to the whole network on request.'
      />
      <FlagOpt
        d={d}
        k="node_info_privacy"
        label="Node info privacy"
        hint='Only items specified in "Node info" are sent back. Otherwise defaults including the platform, architecture and Yggdrasil version are included.'
      />
      <Group title="Listen for peers">
        <ListOpt
          d={d}
          e={e}
          k="listen_address"
          label="Listen addresses"
          rule={listenUri}
          placeholder="tls://0.0.0.0:0"
          hint="Accept incoming peerings from non-local nodes, e.g. tls://0.0.0.0:0 or tls://[::]:0 to listen on all interfaces. Multicast peer discovery works regardless."
        />
        <ListOpt
          d={d}
          e={e}
          k="allowed_public_key"
          label="Accept from public keys"
          rule={publicKey}
          hint="If empty, all incoming connections will be allowed (default). This does not affect outgoing peerings, nor link-local peers discovered via multicast."
        />
      </Group>
      <Group title="Peer addresses">
        <SubSections
          iface={iface}
          type={`yggdrasil_${iface}_peer`}
          noun="peer address"
          empty="No peer addresses."
          head={(s) => <code>{opt(s, 'address') ?? s['.name']}</code>}
          body={(s) => <Facts items={[!!opt(s, 'interface') && ['Interface', opt(s, 'interface')]]} />}
          Editor={PeerEditor}
          validate={(x) => check(x, { address: peerUri }, ['address'])}
        />
      </Group>
      <Group title="Multicast rules">
        <SubSections
          iface={iface}
          type={`yggdrasil_${iface}_interface`}
          noun="multicast rule"
          empty="No multicast rules."
          head={(s) => <strong>{list(s, 'interface').join(', ') || 'All devices'}</strong>}
          body={(s) => (
            <Facts
              items={[
                ['Beacon', opt(s, 'beacon') === '1' ? 'yes' : 'no'],
                ['Listen', opt(s, 'listen') === '1' ? 'yes' : 'no'],
                !!opt(s, 'port') && ['Port', opt(s, 'port')],
              ]}
            />
          )}
          Editor={MulticastEditor}
          validate={(x) => check(x, { port: range(1, 65535) })}
        />
      </Group>
      <Group title="Yggdrasil Jumper">
        <p class="muted">
          Yggdrasil Jumper reduces latency over the Yggdrasil network by establishing direct peerings with remote nodes
          that also run it, using NAT traversal.
        </p>
        {jumper.data ? (
          <FlagOpt d={d} k="jumper_enable" label="Enable Yggdrasil Jumper" explicit />
        ) : (
          <div class="note">
            {jumper.error
              ? `Cannot check for Yggdrasil Jumper: ${jumper.error}`
              : 'Install the yggdrasil-jumper package to enable Yggdrasil Jumper.'}
          </div>
        )}
        <SelectOpt
          d={d}
          k="jumper_loglevel"
          label="Log level"
          dflt="info"
          options={[
            ['off', 'Off'],
            ['error', 'Error'],
            ['warn', 'Warn'],
            ['info', 'Info'],
            ['debug', 'Debug'],
            ['trace', 'Trace'],
          ]}
        />
        <FlagOpt
          d={d}
          k="allocate_listen_addresses"
          label="Allocate listen addresses"
          dflt
          explicit
          hint="Allow Yggdrasil Jumper to configure Yggdrasil with proper listen address and random port automatically."
        />
        <FlagOpt
          d={d}
          k="jumper_autofill_listen_addresses"
          label="Autofill listen addresses"
          dflt
          explicit
          hint="Retrieve the listener addresses from the Yggdrasil interface configuration."
        />
        <TextAreaOpt
          d={d}
          k="jumper_config"
          label="Extra config"
          rows={4}
          hint="Additional configuration settings (in TOML format)."
        />
      </Group>
    </>
  );
}

export const yggdrasil: ProtoDef = {
  keys: [
    'private_key',
    'public_key',
    'node_info',
    'node_info_privacy',
    'listen_address',
    'allowed_public_key',
    'jumper_enable',
    'jumper_loglevel',
    'allocate_listen_addresses',
    'jumper_autofill_listen_addresses',
    'jumper_config',
  ],
  mtu: { placeholder: '65535', min: 1280, max: 65535 },
  validate,
  onDelete: async (iface) => {
    await removeSections(`yggdrasil_${iface}_interface`);
    await removeSections(`yggdrasil_${iface}_peer`);
  },
  General,
};
