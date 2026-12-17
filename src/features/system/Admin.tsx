import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { useFeatures } from '../../lib/features';
import { useConfigs } from '../../lib/hooks';
import { call } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import { AsyncButton, Card, Check, ErrorBox, Loading, Page, Select, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { SshKeys } from './AuthorizedKeys';
import { Users } from './Users';

export function Admin() {
  const cfg = useConfigs('dropbear', 'uhttpd', 'network');
  const feats = useFeatures();
  const dropbear = cfg.data?.dropbear.filter((s) => s['.type'] === 'dropbear') ?? [];
  const uhttpd = cfg.data?.uhttpd.find((s) => s['.type'] === 'uhttpd');
  const ifaces = cfg.data?.network.filter((s) => s['.type'] === 'interface').map((s) => s['.name']) ?? [];
  return (
    <Page title="Administration">
      <ErrorBox error={cfg.error} />
      <div class="grid-2">
        <div class="stack">
          <Password />
          <Users />
          {uhttpd && <WebCard s={uhttpd} />}
        </div>
        <div class="stack">
          {!feats.data?.dropbear ? (
            feats.data && <p class="muted">Dropbear is not installed, so there is no SSH server to configure.</p>
          ) : cfg.status === 'loading' ? (
            <Loading />
          ) : (
            dropbear.map((s, i) => (
              <SshCard key={`${s['.name']}:${JSON.stringify(options(s))}`} s={s} ifaces={ifaces} index={i} />
            ))
          )}
          {cfg.data && feats.data?.dropbear && (
            <div class="row">
              <AsyncButton
                small
                onClick={() => attempt(() => uci.add('dropbear', 'dropbear'), 'SSH instance added (staged)')}
              >
                Add SSH instance
              </AsyncButton>
            </div>
          )}
          {feats.data?.dropbear && <SshKeys />}
        </div>
      </div>
    </Page>
  );
}

function Password() {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const error = b !== '' && a !== b ? 'Passwords do not match' : false;
  return (
    <Card
      title="Router password"
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={!a || a !== b}
          onClick={() =>
            attempt(async () => {
              const r = await call<{ code: number }>('owui', 'setPassword', { username: 'root', password: a });
              if (r.code !== 0) throw new Error(`passwd failed with exit code ${r.code}`);
              setA('');
              setB('');
            }, 'Password changed')
          }
        >
          Change
        </AsyncButton>
      }
    >
      <p class="muted small" style={{ marginTop: 0 }}>
        Used for this web interface and SSH. Takes effect immediately.
      </p>
      <Text label="New password" password value={a} onInput={setA} />
      <Text label="Confirm" password value={b} onInput={setB} error={error} />
    </Card>
  );
}

const isPort = (v: string) => /^\d+$/.test(v) && Number(v) <= 65535;

function SshCard(props: { s: Section; ifaces: string[]; index: number }) {
  const d = useDraft(options(props.s));
  const [direct, setDirect] = useState(!!opt(props.s, 'DirectInterface'));
  const after = { ...d.draft, [direct ? 'Interface' : 'DirectInterface']: '' };
  const dirty =
    JSON.stringify(after) !== JSON.stringify({ ...options(props.s), [direct ? 'Interface' : 'DirectInterface']: '' });
  const portErr = d.str('Port') !== '' && !isPort(d.str('Port')) && 'A port from 0 to 65535';
  const onOff = (k: string, dflt: boolean) => ({
    checked: d.draft[k] === undefined || d.draft[k] === '' ? dflt : ['on', '1', 'yes', 'true'].includes(d.str(k)),
    onChange: (v: boolean) => d.set(k, v === dflt ? '' : v ? 'on' : 'off'),
  });
  const ifaceKey = direct ? 'DirectInterface' : 'Interface';
  return (
    <Card
      title={`SSH instance ${props.s['.anonymous'] ? props.index + 1 : props.s['.name']}`}
      actions={
        <>
          <AsyncButton
            small
            kind="danger"
            onClick={() =>
              confirm('Delete this SSH server instance?')
                ? attempt(() => uci.remove('dropbear', props.s['.name']), 'Instance deleted (staged)')
                : Promise.resolve()
            }
          >
            Delete
          </AsyncButton>
          <AsyncButton
            kind="primary"
            small
            disabled={!dirty || !!portErr}
            onClick={() =>
              attempt(() => uci.saveDiff('dropbear', props.s['.name'], options(props.s), after), 'Changes staged')
            }
          >
            Save
          </AsyncButton>
        </>
      }
    >
      <Check label="Enable instance" checked={d.flag('enable', true)} onChange={(v) => d.setFlag('enable', v, true)} />
      <Check
        label="Bind to interface"
        hint="Listen only on the interface's device instead of up to 10 of its addresses"
        checked={direct}
        onChange={setDirect}
      />
      <Select
        label="Interface"
        hint={
          direct
            ? 'Listen only on the given interface or, if unspecified, on all'
            : 'Listen on up to 10 IPs of the given interface or, if unspecified, on all interfaces'
        }
        value={d.str(ifaceKey)}
        onChange={(v) => d.set(ifaceKey, v)}
        options={[['', 'all interfaces'], ...props.ifaces.map((i): [string, string] => [i, i])]}
      />
      <Text label="Port" value={d.str('Port')} onInput={(v) => d.set('Port', v)} placeholder="22" error={portErr} />
      <Check label="Password authentication" {...onOff('PasswordAuth', true)} />
      <Check label="Allow root logins with password" {...onOff('RootPasswordAuth', true)} />
      <Check
        label="Gateway ports"
        hint="Allow remote hosts to connect to local SSH forwarded ports"
        {...onOff('GatewayPorts', false)}
      />
    </Card>
  );
}

function WebCard(props: { s: Section }) {
  const d = useDraft(options(props.s));
  const dirty = JSON.stringify(d.draft) !== JSON.stringify(options(props.s));
  return (
    <Card
      title="Web interface"
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={!dirty}
          onClick={() =>
            attempt(() => uci.saveDiff('uhttpd', props.s['.name'], options(props.s), d.draft), 'Changes staged')
          }
        >
          Save
        </AsyncButton>
      }
    >
      <Check
        label="Redirect HTTP to HTTPS"
        checked={d.flag('redirect_https')}
        onChange={(v) => d.setFlag('redirect_https', v)}
      />
      <Check
        label="Reject requests from public IPs to private addresses"
        checked={d.flag('rfc1918_filter')}
        onChange={(v) => d.setFlag('rfc1918_filter', v)}
      />
    </Card>
  );
}
