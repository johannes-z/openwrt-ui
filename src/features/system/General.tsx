import { useDraft } from '../../lib/draft';
import { systemInfo } from '../../lib/device';
import { useConfigs, useData } from '../../lib/hooks';
import { isHostname } from '../../lib/net';
import { exec } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { options, type Section } from '../../lib/uci';
import { AsyncButton, Card, Check, ErrorBox, KV, ListInput, Loading, Page, Select, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { zones } from './zoneinfo';

const LOG_LEVELS: [string, string][] = [
  ['8', 'debug'],
  ['7', 'info'],
  ['6', 'notice'],
  ['5', 'warning'],
  ['4', 'error'],
  ['3', 'critical'],
];

export function General() {
  const cfg = useConfigs('system');
  const sys = cfg.data?.system.find((s) => s['.type'] === 'system');
  const ntp = cfg.data?.system.find((s) => s['.type'] === 'timeserver');
  return (
    <Page title="System">
      <ErrorBox error={cfg.error} />
      {cfg.status === 'loading' ? (
        <Loading lines={8} />
      ) : (
        <div class="grid-2">
          {sys && <SystemCard s={sys} />}
          <div class="stack">
            <Clock />
            {ntp && <NtpCard s={ntp} />}
          </div>
        </div>
      )}
    </Page>
  );
}

function SaveButton(props: { s: Section; draft: uci.Options; invalid?: boolean }) {
  const dirty = JSON.stringify(props.draft) !== JSON.stringify(options(props.s));
  return (
    <AsyncButton
      kind="primary"
      small
      disabled={!dirty || props.invalid}
      onClick={() =>
        attempt(() => uci.saveDiff('system', props.s['.name'], options(props.s), props.draft), 'Changes staged')
      }
    >
      Save
    </AsyncButton>
  );
}

function SystemCard(props: { s: Section }) {
  const d = useDraft(options(props.s));
  const hostErr = !isHostname(d.str('hostname')) && 'Letters, digits and hyphens only';
  return (
    <Card title="Device" actions={<SaveButton s={props.s} draft={d.draft} invalid={!!hostErr} />}>
      <Text label="Hostname" value={d.str('hostname')} onInput={(v) => d.set('hostname', v)} error={hostErr} />
      <Text
        label="Description"
        value={d.str('description')}
        onInput={(v) => d.set('description', v)}
        placeholder="optional"
      />
      <Select
        label="Timezone"
        value={d.str('zonename') || 'UTC'}
        onChange={(v) => {
          d.set('zonename', v);
          d.set('timezone', zones.find(([z]) => z === v)?.[1] ?? 'UTC');
        }}
        options={[['UTC', 'UTC'], ...zones.map(([z]): [string, string] => [z, z.replace(/_/g, ' ')])]}
      />
      <Text
        label="Log buffer size (KiB)"
        value={d.str('log_size')}
        onInput={(v) => d.set('log_size', v)}
        placeholder="64"
      />
      <Text
        label="Remote syslog server"
        value={d.str('log_ip')}
        onInput={(v) => d.set('log_ip', v)}
        placeholder="none"
      />
      {d.str('log_ip') && (
        <>
          <Text
            label="Remote syslog port"
            value={d.str('log_port')}
            onInput={(v) => d.set('log_port', v)}
            placeholder="514"
          />
          <Select
            label="Remote syslog protocol"
            value={d.str('log_proto') || 'udp'}
            onChange={(v) => d.set('log_proto', v)}
            options={[
              ['udp', 'UDP'],
              ['tcp', 'TCP'],
            ]}
          />
        </>
      )}
      <Select
        label="Console log level"
        value={d.str('conloglevel') || '7'}
        onChange={(v) => d.set('conloglevel', v)}
        options={LOG_LEVELS}
      />
      <Select
        label="Cron log level"
        value={d.str('cronloglevel') || '5'}
        onChange={(v) => d.set('cronloglevel', v)}
        options={[
          ['5', 'normal'],
          ['9', 'warning'],
          ['8', 'debug'],
        ]}
      />
    </Card>
  );
}

function Clock() {
  const info = useData(systemInfo, [], 5000);
  const sync = () =>
    attempt(async () => {
      const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const r = await exec('/bin/date', ['-u', '-s', now]);
      if (r.code !== 0) throw new Error(r.stderr || 'date failed');
      info.reload();
    }, 'Router clock set from browser');
  return (
    <Card
      title="Time"
      actions={
        <AsyncButton small onClick={sync}>
          Sync with browser
        </AsyncButton>
      }
    >
      <ErrorBox error={info.error} />
      <KV
        rows={[
          [
            'Router local time',
            info.data ? new Date(info.data.localtime * 1000).toISOString().replace('T', ' ').slice(0, 19) : '…',
          ],
          ['Browser time', new Date().toLocaleString()],
        ]}
      />
    </Card>
  );
}

function NtpCard(props: { s: Section }) {
  const d = useDraft(options(props.s));
  return (
    <Card title="Time synchronisation (NTP)" actions={<SaveButton s={props.s} draft={d.draft} />}>
      <Check label="Enable NTP client" checked={d.flag('enabled')} onChange={(v) => d.setFlag('enabled', v)} />
      <Check
        label="Provide NTP server to clients"
        checked={d.flag('enable_server')}
        onChange={(v) => d.setFlag('enable_server', v)}
      />
      <ListInput
        label="NTP servers"
        values={d.arr('server')}
        onChange={(v) => d.set('server', v)}
        placeholder="pool.ntp.org"
        validate={isHostname}
      />
    </Card>
  );
}
