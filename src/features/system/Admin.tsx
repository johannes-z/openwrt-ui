import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { useConfigs, useData } from '../../lib/hooks';
import { call, readFile, writeFile } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import { AsyncButton, Card, Check, ErrorBox, Loading, Page, Select, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { invalidKeyLines } from './sshKeys';
import { Users } from './Users';

const KEYS = '/etc/dropbear/authorized_keys';

export function Admin() {
  const cfg = useConfigs('dropbear', 'uhttpd', 'network');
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
          {cfg.status === 'loading' ? (
            <Loading />
          ) : (
            dropbear.map((s) => <SshCard key={s['.name']} s={s} ifaces={ifaces} />)
          )}
          <Keys />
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

function SshCard(props: { s: Section; ifaces: string[] }) {
  const d = useDraft(options(props.s));
  const dirty = JSON.stringify(d.draft) !== JSON.stringify(options(props.s));
  const onOff = (k: string, dflt: boolean) => ({
    checked: d.draft[k] === undefined ? dflt : ['on', '1'].includes(d.str(k)),
    onChange: (v: boolean) => d.set(k, v === dflt ? '' : v ? 'on' : 'off'),
  });
  return (
    <Card
      title={`SSH server${props.s['.anonymous'] ? '' : ` (${props.s['.name']})`}`}
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={!dirty}
          onClick={() =>
            attempt(() => uci.saveDiff('dropbear', props.s['.name'], options(props.s), d.draft), 'Changes staged')
          }
        >
          Save
        </AsyncButton>
      }
    >
      <Text label="Port" value={d.str('Port')} onInput={(v) => d.set('Port', v)} placeholder="22" />
      <Select
        label="Listen on"
        value={d.str('Interface')}
        onChange={(v) => d.set('Interface', v)}
        options={[['', 'all interfaces'], ...props.ifaces.map((i): [string, string] => [i, i])]}
      />
      <Check label="Allow password login" {...onOff('PasswordAuth', true)} />
      <Check label="Allow root password login" {...onOff('RootPasswordAuth', true)} />
      <Check label="Allow remote hosts to connect to forwarded ports" {...onOff('GatewayPorts', false)} />
      {opt(props.s, 'enable') === '0' && <div class="warnbox">This SSH instance is disabled.</div>}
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

function Keys() {
  const file = useData(() => readFile(KEYS));
  const [text, setText] = useState<string>();
  const value = text ?? file.data ?? '';
  const bad = invalidKeyLines(value);
  return (
    <Card
      title="SSH public keys"
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={text === undefined || bad.length > 0}
          onClick={() =>
            attempt(async () => {
              await writeFile(KEYS, value.trim() ? `${value.trim()}\n` : '');
              setText(undefined);
              file.reload();
            }, 'Keys saved')
          }
        >
          Save
        </AsyncButton>
      }
    >
      <ErrorBox
        error={file.error ?? (bad.length ? `Not a valid public key: ${bad[0]?.slice(0, 40) ?? ''}…` : undefined)}
      />
      <textarea
        value={value}
        onInput={(e) => setText(e.currentTarget.value)}
        placeholder="ssh-ed25519 AAAA… user@host"
        style={{ minHeight: '120px' }}
      />
      <p class="muted small">One key per line. Saved directly to {KEYS}.</p>
    </Card>
  );
}
