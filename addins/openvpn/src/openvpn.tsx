import {
  AsyncButton,
  attempt,
  both,
  check,
  cidr6,
  type Draft,
  either,
  Facts,
  Field,
  fileIn,
  FlagOpt,
  host,
  integer,
  ip6cidr,
  ipaddr,
  ipNomask,
  listDir,
  ListOpt,
  max,
  min,
  port,
  Pre,
  type ProtoDef,
  type ProtoErrors,
  type ProtoFormProps,
  read,
  removeFile,
  RpcError,
  type Rule,
  run,
  Select,
  SelectOpt,
  TextOpt,
  UBUS_NOT_FOUND,
  uinteger,
  useData,
  writeSecret,
  useState,
} from '@openwrt-ui/sdk';
import { OVPN_OPTIONS, type OvpnOption, type OvpnRule, type OvpnTab } from './options';

const tuple =
  (...rules: Rule[]): Rule =>
  (v) => {
    const parts = v.trim().split(/\s+/);
    return parts.length === rules.length && parts.every((p, i) => rules[i]?.(p) === undefined)
      ? undefined
      : `Expecting ${rules.length} space-separated values`;
  };

const RULES: Record<OvpnRule, Rule> = {
  remote: either('Expecting host, "host port" or "host port proto"', host, tuple(host, port), (v) => {
    const [h = '', p = '', proto, ...rest] = v.trim().split(/\s+/);
    return proto && rest.length === 0 && !host(h) && !port(p) ? undefined : 'invalid';
  }),
  ipPair: tuple(ipNomask, ipNomask),
  ip6Pair: either('Expecting an IPv6 address, optionally followed by a second one', ip6cidr, (v) =>
    tuple(ip6cidr, ip6cidr)(v.replace(/[[\]]/g, '')),
  ),
  cidr6,
  ipQuad: tuple(ipNomask, ipNomask, ipNomask, ipNomask),
  vid: both(uinteger, min(1), max(4094)),
  nice: both(integer, min(-20), max(19)),
  verb: both(uinteger, max(11)),
  host,
  port,
  ipaddr,
  uinteger,
  file: (v) => (v.startsWith('/') ? undefined : 'Expecting an absolute file path'),
};

const RULE_BY_OPTION = Object.fromEntries(
  OVPN_OPTIONS.filter((o) => o.rule).map((o): [string, Rule] => [o.name, RULES[o.rule ?? 'file']]),
);

const validate = (d: Draft) => check(d, RULE_BY_OPTION);

const TABS: [OvpnTab, string][] = [
  ['basic', 'Basic Settings'],
  ['cryptography', 'Cryptography'],
  ['devices', 'Devices'],
  ['logging', 'Logging'],
  ['management', 'Management'],
  ['networking', 'Networking'],
  ['push_opt', 'Push'],
  ['scripts', 'Scripting'],
  ['service', 'Service'],
  ['topology', 'Topology'],
];

const OVPN_DIR = '/etc/openvpn';
export const KEYGEN_TMP = '/tmp/owui-openvpn.key';
export const KEYGEN_SERVER_TMP = '/tmp/owui-openvpn-server.key';

// One fixed directory, so the router needs no per-interface mkdir or chmod grants.
const ensureDir = () => run('/bin/mkdir', ['-p', OVPN_DIR]);
const ovpnFile = (iface: string, name: string) => fileIn(OVPN_DIR, iface, name);

const DEFAULT_CHOICE: [string, string] = ['', '— default —'];
function UploadButton({ d, k, iface }: { d: Draft; k: string; iface: string }) {
  return (
    <label class="btn sm">
      Upload…
      <input
        type="file"
        hidden
        onChange={(ev) => {
          const input = ev.currentTarget;
          const file = input.files?.[0];
          if (!file) return;
          void attempt(async () => {
            const path = ovpnFile(iface, file.name);
            await ensureDir();
            await writeSecret(path, await file.text());
            d.set(k, path);
            input.value = '';
          }, `Uploaded ${file.name}`);
        }}
      />
    </label>
  );
}

function OptionField({ o, d, e, iface }: { o: OvpnOption; d: Draft; e: ProtoErrors; iface: string }) {
  const common = { d, e, k: o.name, label: o.name, hint: o.hint };
  switch (o.kind) {
    case 'flag':
      return <FlagOpt {...common} />;
    case 'list':
      return <ListOpt {...common} placeholder={o.placeholder} suggestions={o.values} rule={o.rule && RULES[o.rule]} />;
    case 'select':
      return (
        <SelectOpt
          {...common}
          dflt={o.dflt}
          options={[
            ...(o.dflt === undefined ? [DEFAULT_CHOICE] : []),
            ...(o.values ?? []).map((v, i): [string, string] => [v, o.labels?.[i] ?? v]),
          ]}
        />
      );
    case 'file':
      return (
        <>
          <TextOpt {...common} placeholder={o.placeholder} mono />
          {o.upload && iface && (
            <div class="field">
              <span />
              <div class="row">
                <UploadButton d={d} k={o.name} iface={iface} />
              </div>
            </div>
          )}
        </>
      );
    default:
      return <TextOpt {...common} placeholder={o.placeholder} suggestions={o.values} />;
  }
}

function visible(o: OvpnOption, d: Draft) {
  if (o.depends === 'server') return d.str('server') !== '';
  if (o.depends === 'scripts') return /[1-3]/.test(d.str('script_security') || '1');
  return true;
}

function Options({ tab, d, iface }: { tab: OvpnTab; d: Draft; iface: string }) {
  const e = validate(d);
  return (
    <>
      {OVPN_OPTIONS.filter((o) => o.tab === tab && visible(o, d)).map((o) => (
        <OptionField key={o.name} o={o} d={d} e={e} iface={iface} />
      ))}
    </>
  );
}

// LuCI keeps a pasted .ovpn file next to the interface and points the "config" option at it.
function ConfigFile({ d, iface }: { d: Draft; iface: string }) {
  const own = ovpnFile(iface || 'x', 'config.cfg');
  const path = d.str('config') || own;
  const current = useData(() => (iface ? read(path).catch(notFoundEmpty) : Promise.resolve('')), [path, iface]);
  const [text, setText] = useState<string>();
  const value = text ?? current.data ?? '';
  if (!iface) return <div class="note">Name the interface to store a raw OpenVPN configuration file.</div>;
  return (
    <Field
      label="Raw OVPN config"
      error={current.error}
      hint={<>Stored in {own} when you press Save file; the interface's "config" option then points to it.</>}
    >
      {(id) => (
        <div class="proto-cert">
          <textarea
            id={id}
            class="proto-textarea"
            rows={12}
            value={value}
            spellcheck={false}
            placeholder="Paste or load an .ovpn configuration file"
            onInput={(ev) => setText(ev.currentTarget.value)}
          />
          <div class="row">
            <label class="btn sm">
              Load file…
              <input
                type="file"
                hidden
                accept=".ovpn,.conf,text/plain"
                onChange={async (ev) => {
                  const file = ev.currentTarget.files?.[0];
                  if (file) setText(await file.text());
                }}
              />
            </label>
            <AsyncButton
              small
              disabled={!text || text === current.data}
              onClick={() =>
                attempt(async () => {
                  await ensureDir();
                  await writeSecret(own, text ?? '');
                  d.set('config', own);
                  current.reload();
                  setText(undefined);
                }, `Saved ${own}`)
              }
            >
              Save file
            </AsyncButton>
            <AsyncButton
              small
              kind="danger"
              disabled={!current.data && !d.str('config')}
              onClick={() =>
                attempt(async () => {
                  if (path === own) await removeFile(own);
                  d.set('config', '');
                  current.reload();
                  setText(undefined);
                }, 'Configuration file removed')
              }
            >
              Clear
            </AsyncButton>
          </div>
        </div>
      )}
    </Field>
  );
}

function notFoundEmpty(e: unknown): string {
  if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return '';
  throw e;
}

const KEY_TYPES = ['secret', 'tls-crypt', 'tls-auth', 'auth-token', 'tls-crypt-v2-server', 'tls-crypt-v2-client'];

// openvpn writes keys to fixed temporary files, so each keygen command line can be granted exactly.
export function keygenArgs(type: string) {
  return type === 'tls-crypt-v2-client'
    ? ['--tls-crypt-v2', KEYGEN_SERVER_TMP, '--genkey', type, KEYGEN_TMP]
    : ['--genkey', type, KEYGEN_TMP];
}

const serverKeyPrefix = (iface: string) => `${iface}_tls-crypt-v2-server_`;

async function generateKey(iface: string, type: string, serverKey: string) {
  await ensureDir();
  const dest = ovpnFile(iface, `${type}_${Math.floor(Date.now() / 1000)}.key`);
  try {
    if (type === 'tls-crypt-v2-client') await writeSecret(KEYGEN_SERVER_TMP, await read(`${OVPN_DIR}/${serverKey}`));
    await removeFile(KEYGEN_TMP);
    await run('/usr/sbin/openvpn', keygenArgs(type));
    const content = await read(KEYGEN_TMP);
    await writeSecret(dest, content);
    return { path: dest, content };
  } finally {
    await removeFile(KEYGEN_TMP);
    if (type === 'tls-crypt-v2-client') await removeFile(KEYGEN_SERVER_TMP);
  }
}

function Keygen({ iface }: { iface: string }) {
  const [type, setType] = useState('secret');
  const [server, setServer] = useState('');
  const [result, setResult] = useState<{ path: string; content: string }>();
  const keys = useData(
    async () => (await listDir(OVPN_DIR)).filter((n) => n.startsWith(serverKeyPrefix(iface))).sort(),
    [iface],
  );
  const generate = async () => {
    const serverKey = server || keys.data?.[keys.data.length - 1] || '';
    if (type === 'tls-crypt-v2-client' && !serverKey) throw new Error('Generate a tls-crypt-v2-server key first');
    setResult(await generateKey(iface, type, serverKey));
    keys.reload();
  };
  return (
    <>
      <Select label="Type" value={type} onChange={setType} options={KEY_TYPES.map((t): [string, string] => [t, t])} />
      {type === 'tls-crypt-v2-client' && (
        <Select
          label="Server key"
          value={server}
          onChange={setServer}
          error={keys.error}
          options={[['', 'Latest'], ...(keys.data ?? []).map((k): [string, string] => [k, k])]}
          hint="Client metadata is not supported: it would need a router permission for arbitrary openvpn arguments."
        />
      )}
      <div class="field">
        <span />
        <div class="row">
          <AsyncButton small onClick={() => attempt(generate, 'Key generated')}>
            Generate
          </AsyncButton>
        </div>
      </div>
      {result && (
        <>
          <Facts items={[['Path', <code key="p">{result.path}</code>]]} />
          <Pre text={result.content} />
        </>
      )}
    </>
  );
}

function General({ d, iface }: ProtoFormProps) {
  return (
    <>
      <div class="note">
        Almost nothing here prevents you from selecting invalid configuration options which prevent openvpn from
        starting. Read the manual. Options marked with ¹ are deprecated, options marked with ² are OpenSSL only.
      </div>
      <Options tab="general" d={d} iface={iface} />
      <h3 class="proto-subhead">Config File</h3>
      <ConfigFile d={d} iface={iface} />
    </>
  );
}

function Advanced({ d, iface }: ProtoFormProps) {
  return (
    <>
      {TABS.map(([tab, title]) => (
        <details key={tab} class="proto-details">
          <summary>{title}</summary>
          <Options tab={tab} d={d} iface={iface} />
        </details>
      ))}
      <details class="proto-details">
        <summary>Keygen</summary>
        {iface ? <Keygen iface={iface} /> : <div class="note">Name the interface to generate keys for it.</div>}
      </details>
    </>
  );
}

export const openvpn: ProtoDef = {
  keys: [...OVPN_OPTIONS.map((o) => o.name), 'config'],
  peerdns: true,
  validate,
  General,
  Advanced,
};
