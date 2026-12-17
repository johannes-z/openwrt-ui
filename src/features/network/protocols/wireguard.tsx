import { useState } from 'preact/hooks';
import { interfaces } from '../../../lib/device';
import { useData } from '../../../lib/hooks';
import { errorText, RpcError, UBUS_NOT_FOUND } from '../../../lib/rpc';
import * as uci from '../../../lib/uci';
import { list, opt, type Section } from '../../../lib/uci';
import { Badge, Button, ErrorBox, Field, ListInput, Modal, Pre, Text } from '../../../ui/kit';
import { both, check, cidr6, host, ipaddr, min, port, type Rule, uinteger, urange } from './datatypes';
import { FlagOpt, Group, ifaceExists, ListOpt, NetworkOpt, register, TextOpt } from './fields';
import { addSection, removeSections, type SubEditorProps, SubSections, useNetwork } from './SubSections';
import type { Draft, ProtoDef, ProtoErrors, ProtoFormProps } from './types';
import { buildPeerConfig, hostRoutes, parseWgConfig, type WgConf } from './wgconfig';
import { generateKeyPair, generatePsk, isWgKey, publicKey } from './wgkeys';

const wgKey: Rule = (v) => (isWgKey(v) ? undefined : 'Invalid Base64 key string');
const fwmark: Rule = (v) => (/^0x[a-fA-F0-9]{1,8}$/.test(v) ? undefined : 'Invalid hexadecimal value');

const validate = (d: Draft) =>
  check(
    d,
    {
      private_key: wgKey,
      listen_port: port,
      addresses: ipaddr,
      watchdog_interval: both(uinteger, min(10)),
      fwmark,
      ip6prefix: cidr6,
    },
    ['private_key'],
  );

const peerType = (iface: string) => `wireguard_${iface}`;

function KeyDisplay({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <input id={id} class="mono" readOnly value={value} placeholder="—" />}
    </Field>
  );
}

function General(p: ProtoFormProps) {
  const { d } = p;
  const e = validate(d);
  const [importing, setImporting] = useState<'full' | 'peer'>();
  const pub = publicKey(d.str('private_key')) ?? '';
  return (
    <>
      <TextOpt
        d={d}
        e={e}
        k="private_key"
        label="Private Key"
        password
        mono
        hint="Required. Base64-encoded private key for this interface."
      />
      <KeyDisplay label="Public Key" value={pub} hint="Base64-encoded public key of this interface for sharing." />
      <div class="field">
        <span />
        <div class="row">
          <Button small onClick={() => d.set('private_key', generateKeyPair().priv)}>
            Generate new key pair
          </Button>
          <Button small onClick={() => setImporting('full')}>
            Import configuration…
          </Button>
        </div>
      </div>
      <TextOpt
        d={d}
        e={e}
        k="listen_port"
        label="Listen Port"
        placeholder="random"
        hint="Optional. UDP port used for outgoing and incoming packets."
      />
      <ListOpt
        d={d}
        e={e}
        k="addresses"
        label="IP Addresses"
        rule={ipaddr}
        placeholder="10.0.0.1/24"
        hint="Recommended. IP addresses of the WireGuard interface."
      />
      <FlagOpt d={d} k="nohostroute" label="No Host Routes" hint="Optional. Do not create host routes to peers." />
      <NetworkOpt
        d={d}
        k="tunlink"
        label="Underlying interface"
        network={p.network}
        iface={p.iface}
        hint="Optional. Create the host routes to peers via this interface. If empty, the interface with the most specific route to the peer endpoint is used, usually the WAN."
      />
      <FlagOpt
        d={d}
        k="watchdog"
        label="Watchdog"
        onChange={(v) => !v && d.set('watchdog_interval', '')}
        hint="Optional. Periodically checks peer domain names and updates their endpoints when the resolved IP addresses change."
      />
      {d.flag('watchdog') && (
        <TextOpt
          d={d}
          e={e}
          k="watchdog_interval"
          label="Watchdog Interval"
          placeholder="60"
          hint="Optional. The interval between watchdog checks in seconds. Defaults to 60."
        />
      )}
      <Group title="Peers">
        <SubSections
          iface={p.iface}
          type={peerType(p.iface)}
          noun="peer"
          empty="No peers defined yet."
          initial={{ route_allowed_ips: '' }}
          disabled={(s) => opt(s, 'disabled') === '1'}
          head={(s) => <PeerHead s={s} />}
          body={(s) => <PeerBody s={s} />}
          actions={(s) => <PeerExportButton s={s} ifaceDraft={d} />}
          Editor={PeerEditor}
          validate={peerValidate}
        >
          <Button small onClick={() => setImporting('peer')}>
            Import configuration as peer…
          </Button>
        </SubSections>
      </Group>
      {importing && (
        <ImportDialog
          mode={importing}
          d={d}
          iface={p.iface}
          network={p.network}
          onClose={() => setImporting(undefined)}
        />
      )}
    </>
  );
}

function PeerHead({ s }: { s: Section }) {
  const key = opt(s, 'public_key') ?? '';
  return (
    <>
      <strong>{opt(s, 'description') || <em>Untitled peer</em>}</strong>
      <span class="row">
        {opt(s, 'disabled') === '1' && <Badge tone="muted">Disabled</Badge>}
        {!isWgKey(key) && <Badge tone="warn">Key missing</Badge>}
        {isWgKey(opt(s, 'private_key') ?? '') && <Badge tone="info">Private</Badge>}
        {isWgKey(opt(s, 'preshared_key') ?? '') && <Badge tone="info">PSK</Badge>}
      </span>
    </>
  );
}

function PeerBody({ s }: { s: Section }) {
  const key = opt(s, 'public_key') ?? '';
  const ips = list(s, 'allowed_ips');
  const h = opt(s, 'endpoint_host');
  const prt = opt(s, 'endpoint_port');
  return (
    <div class="facts">
      {isWgKey(key) && (
        <span title={key}>
          <i>Key</i> <code>{key.replace(/^(.{5}).+(.{6})$/, '$1…$2')}</code>
        </span>
      )}
      <span>
        <i>Allowed IPs</i> {ips.length ? ips.join(', ') : '*'}
      </span>
      <span>
        <i>Endpoint</i> {h && prt ? `${h}:${prt}` : h ? `${h}:*` : prt ? `*:${prt}` : '*'}
      </span>
    </div>
  );
}

const peerValidate = (d: Draft): ProtoErrors =>
  check(d, {
    public_key: wgKey,
    private_key: wgKey,
    preshared_key: wgKey,
    allowed_ips: ipaddr,
    endpoint_host: host,
    endpoint_port: port,
    persistent_keepalive: urange(0, 65535),
  });

function PeerEditor({ d, e }: SubEditorProps) {
  return (
    <>
      <FlagOpt
        d={d}
        k="disabled"
        label="Disabled"
        hint="Enable / Disable peer. Restart wireguard interface to apply changes."
      />
      <TextOpt d={d} k="description" label="Description" placeholder="My Peer" hint="Optional. Description of peer." />
      <TextOpt d={d} e={e} k="public_key" label="Public Key" mono hint="Required. Public key of the WireGuard peer." />
      <TextOpt
        d={d}
        e={e}
        k="private_key"
        label="Private Key"
        mono
        password
        hint="Optional. Private key of the WireGuard peer. Not required for the connection, but allows generating a peer configuration. It can be removed after the configuration has been exported."
      />
      <div class="field">
        <span />
        <div class="row">
          <Button
            small
            onClick={() => {
              const k = generateKeyPair();
              d.set('private_key', k.priv);
              d.set('public_key', k.pub);
            }}
          >
            Generate new key pair
          </Button>
        </div>
      </div>
      <TextOpt
        d={d}
        e={e}
        k="preshared_key"
        label="Preshared Key"
        mono
        password
        hint="Optional. Base64-encoded preshared key. Adds in an additional layer of symmetric-key cryptography for post-quantum resistance."
      />
      <div class="field">
        <span />
        <div class="row">
          <Button small onClick={() => d.set('preshared_key', generatePsk())}>
            Generate preshared key
          </Button>
        </div>
      </div>
      <ListOpt
        d={d}
        e={e}
        k="allowed_ips"
        label="Allowed IPs"
        rule={ipaddr}
        placeholder="10.0.0.2/32"
        hint="Optional. IP addresses and prefixes that this peer is allowed to use inside the tunnel. Usually the peer's tunnel IP addresses and the networks the peer routes through the tunnel."
      />
      <FlagOpt
        d={d}
        k="route_allowed_ips"
        label="Route Allowed IPs"
        hint="Optional. Create routes for Allowed IPs for this peer."
      />
      <TextOpt
        d={d}
        e={e}
        k="endpoint_host"
        label="Endpoint Host"
        placeholder="vpn.example.com"
        hint="Optional. Host of peer. Names are resolved prior to bringing up the interface."
      />
      <TextOpt d={d} e={e} k="endpoint_port" label="Endpoint Port" placeholder="51820" hint="Optional. Port of peer." />
      <TextOpt
        d={d}
        e={e}
        k="persistent_keepalive"
        label="Persistent Keep Alive"
        placeholder="0"
        hint="Optional. Seconds between keep alive messages. Default is 0 (disabled). Recommended value if this device is behind a NAT is 25."
      />
      <FlagOpt
        d={d}
        k="watchdog"
        label="Watchdog"
        dflt
        hint='If unchecked, the watchdog skips checking this peer. When "Endpoint Host" is absent or is an IP, the watchdog will not check this peer regardless of this flag.'
      />
    </>
  );
}

function PeerExportButton({ s, ifaceDraft }: { s: Section; ifaceDraft: Draft }) {
  const [open, setOpen] = useState(false);
  const priv = opt(s, 'private_key') ?? '';
  return (
    <>
      <Button
        small
        disabled={!isWgKey(priv)}
        title={isWgKey(priv) ? undefined : 'Store the peer’s private key to generate its configuration'}
        onClick={() => setOpen(true)}
      >
        Configuration…
      </Button>
      {open && <PeerExport s={s} ifaceDraft={ifaceDraft} onClose={() => setOpen(false)} />}
    </>
  );
}

async function loadOptional(config: string) {
  try {
    return await uci.load(config);
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return [];
    throw e;
  }
}

// LuCI's suggestions: enabled DDNS names, a fully qualified system hostname, then the WAN addresses.
async function exportDefaults() {
  const [ddns, system, status] = await Promise.all([loadOptional('ddns'), uci.load('system'), interfaces()]);
  const hosts = [
    ...ddns.filter((s) => s['.type'] === 'service' && opt(s, 'enabled') === '1').map((s) => opt(s, 'lookup_host')),
    ...system
      .filter((s) => s['.type'] === 'system')
      .map((s) => opt(s, 'hostname'))
      .filter((h) => h?.includes('.')),
  ].filter((h): h is string => !!h);
  const wan = (target: string) => status.filter((i) => i.route?.some((r) => r.mask === 0 && r.target === target));
  for (const w of wan('0.0.0.0')) hosts.push(...(w['ipv4-address'] ?? []).map((a) => a.address));
  for (const w of wan('::')) hosts.push(...(w['ipv6-address'] ?? []).map((a) => a.address));
  const lan = status.find((i) => i.interface === 'lan')?.['ipv4-address']?.[0]?.address;
  return { hosts, dns: lan ? [lan] : [] };
}

function PeerExport({ s, ifaceDraft, onClose }: { s: Section; ifaceDraft: Draft; onClose: () => void }) {
  const defaults = useData(exportDefaults);
  const [endpoint, setEndpoint] = useState<string>();
  const [allowed, setAllowed] = useState(['0.0.0.0/0', '::/0']);
  const [dns, setDns] = useState<string[]>();
  const [addresses, setAddresses] = useState(list(s, 'allowed_ips'));
  const ep = endpoint ?? defaults.data?.hosts[0] ?? '';
  const servers = dns ?? defaults.data?.dns ?? [];
  const text = buildPeerConfig({
    privateKey: opt(s, 'private_key') ?? '',
    presharedKey: opt(s, 'preshared_key') ?? '',
    endpointPort: opt(s, 'endpoint_port') ?? '',
    keepalive: opt(s, 'persistent_keepalive') ?? '',
    publicKey: publicKey(ifaceDraft.str('private_key')) ?? '',
    listenPort: ifaceDraft.str('listen_port'),
    endpoint: ep,
    allowedIps: allowed,
    addresses,
    dns: servers,
  });
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wireguard-peer.conf';
    a.click();
    URL.revokeObjectURL(url);
  };
  const valid = (v: string) => ipaddr(v) === undefined;
  return (
    <Modal
      title={`Configuration for ${opt(s, 'description') || 'peer'}`}
      wide
      onClose={onClose}
      footer={
        <>
          <Button onClick={download}>Download peer configuration file</Button>
          <Button kind="primary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <p class="muted">
        The generated configuration can be imported into a WireGuard client application to set up a connection towards
        this device.
      </p>
      <ErrorBox error={defaults.error} />
      <Text
        label="Connection endpoint"
        value={ep}
        onInput={setEndpoint}
        list="wg-export-hosts"
        error={ep !== '' && host(ep)}
        hint="The public hostname or IP address of this system the peer should connect to, usually a static public IP address, a static hostname or a DDNS domain."
      />
      <datalist id="wg-export-hosts">
        {(defaults.data?.hosts ?? []).map((h) => (
          <option key={h} value={h} />
        ))}
      </datalist>
      <ListInput
        label="Allowed IPs"
        values={allowed}
        onChange={setAllowed}
        validate={valid}
        hint="IP addresses that are allowed inside the tunnel."
      />
      <ListInput
        label="DNS Servers"
        values={servers}
        onChange={setDns}
        validate={valid}
        hint="DNS servers for the remote clients using this tunnel. Some WireGuard clients require this to be set."
      />
      <ListInput
        label="Addresses"
        values={addresses}
        onChange={setAddresses}
        validate={valid}
        hint="IP addresses for the peer to use inside the tunnel. Some clients require this setting."
      />
      {!ifaceDraft.str('listen_port') && (
        <div class="warnbox">
          No fixed interface listening port defined, peers might not be able to initiate connections to this WireGuard
          instance!
        </div>
      )}
      <Pre text={text} />
    </Modal>
  );
}

async function replacePeer(iface: string, pub: string | undefined, values: Record<string, string | string[]>) {
  if (pub) await removeSections(peerType(iface), (s) => opt(s, 'public_key') === pub);
  await addSection(peerType(iface), values);
}

async function applyImport(mode: 'full' | 'peer', conf: WgConf, d: Draft, iface: string, comment: string) {
  const description = comment || 'Imported peer configuration';
  if (mode === 'full') {
    const settings = {
      private_key: conf.privateKey,
      listen_port: conf.listenPort ?? '',
      addresses: conf.addresses ?? [],
      ...(conf.dns ? { dns: conf.dns } : {}),
    };
    for (const [k, v] of Object.entries(settings)) d.set(k, v);
    // Staged together with the peers, so cancelling the dialog cannot leave peers without their matching key.
    if (conf.peers.length) await uci.set('network', iface, settings);
    for (const p of conf.peers)
      await replacePeer(iface, p.publicKey, {
        description,
        public_key: p.publicKey ?? '',
        preshared_key: p.presharedKey ?? '',
        allowed_ips: p.allowedIps,
        persistent_keepalive: p.keepalive ?? '',
        endpoint_host: p.endpoint?.host ?? '',
        endpoint_port: p.endpoint?.port ?? '',
      });
    return;
  }
  const pub = publicKey(conf.privateKey) ?? '';
  const own = publicKey(d.str('private_key'));
  const towardsUs = conf.peers.find((p) => p.publicKey === own);
  await replacePeer(iface, pub, {
    description,
    public_key: pub,
    private_key: conf.privateKey,
    preshared_key: towardsUs?.presharedKey ?? '',
    persistent_keepalive: towardsUs?.keepalive ?? '',
    allowed_ips: hostRoutes(conf.addresses ?? []),
  });
}

function ImportDialog(p: { mode: 'full' | 'peer'; d: Draft; iface: string; network: Section[]; onClose: () => void }) {
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const net = useNetwork();
  const exists = ifaceExists(net.data ?? p.network, p.iface);
  const run = async () => {
    const conf = parseWgConfig(text);
    if (typeof conf === 'string') return setError(`Cannot parse configuration: ${conf}`);
    if (!exists && (p.mode === 'peer' || conf.peers.length > 0))
      return setError('Save the interface first: peers are stored in separate sections that need the interface.');
    const prv = p.d.str('private_key');
    if (
      p.mode === 'full' &&
      prv &&
      prv !== conf.privateKey &&
      !confirm('Overwrite the current settings with the imported configuration?')
    )
      return;
    await applyImport(p.mode, conf, p.d, p.iface, name);
    p.onClose();
  };
  return (
    <Modal
      title={p.mode === 'full' ? 'Import configuration' : 'Import as peer'}
      wide
      onClose={p.onClose}
      footer={
        <>
          <Button onClick={p.onClose}>Cancel</Button>
          <Button
            kind="primary"
            disabled={!text.trim()}
            onClick={() => void run().catch((e: unknown) => setError(errorText(e)))}
          >
            Import settings
          </Button>
        </>
      }
    >
      <p class="muted">
        {p.mode === 'full'
          ? 'Paste or load a valid *.conf file below to configure the local WireGuard interface. When it contains peers, the peers and the interface settings are staged right away, even if you then cancel the interface dialog.'
          : 'Paste or load a WireGuard configuration (commonly wg0.conf) from another system to create a matching peer entry allowing that system to connect to this interface. The peer is staged right away.'}
      </p>
      <input
        type="file"
        accept=".conf,text/plain"
        onChange={async (ev) => {
          const file = ev.currentTarget.files?.[0];
          if (!file) return;
          setName(file.name);
          setText((await file.text()).trim());
        }}
      />
      <textarea
        value={text}
        onInput={(ev) => setText(ev.currentTarget.value)}
        placeholder={
          p.mode === 'full'
            ? 'Paste supplied WireGuard configuration file…'
            : 'Paste WireGuard peer configuration (wg0.conf) file…'
        }
        spellcheck={false}
        style={{ minHeight: '160px' }}
      />
      <ErrorBox error={error} />
    </Modal>
  );
}

const wireguard: ProtoDef = {
  keys: [
    'private_key',
    'listen_port',
    'addresses',
    'nohostroute',
    'tunlink',
    'watchdog',
    'watchdog_interval',
    'fwmark',
    'ip6prefix',
  ],
  mtu: { placeholder: '1420', min: 0, max: 8940 },
  validate,
  onDelete: (iface) => removeSections(peerType(iface)),
  General,
  Advanced: ({ d }) => {
    const e = validate(d);
    return (
      <>
        <TextOpt
          d={d}
          e={e}
          k="fwmark"
          label="Firewall Mark"
          mono
          hint="Optional. 32-bit mark for packets during firewall processing. Enter value in hex, starting with 0x."
        />
        <ListOpt
          d={d}
          e={e}
          k="ip6prefix"
          label="IPv6 routed prefix"
          rule={cidr6}
          hint="This is the prefix routed to you by your provider for use by clients"
        />
      </>
    );
  },
};

export const protocols = register({ wireguard });
