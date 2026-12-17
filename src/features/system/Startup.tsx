import { useState } from 'preact/hooks';
import { useData } from '../../lib/hooks';
import { call } from '../../lib/rpc';
import { AsyncButton, Badge, Card, ErrorBox, Loading, Page, Search, Switch, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { FileEditor } from './FileEditor';

interface Service {
  start?: number;
  stop?: number;
  enabled: boolean;
  running: boolean;
}

type Action = 'start' | 'stop' | 'restart' | 'reload' | 'enable' | 'disable';

export function Startup() {
  const list = useData(() => call<Record<string, Service>>('rc', 'list', {}), [], 10000);
  const [q, setQ] = useState('');
  const act = (name: string, action: Action) =>
    attempt(async () => {
      await call('rc', 'init', { name, action });
      list.reload();
    }, `${name}: ${action}`);
  const rows = Object.entries(list.data ?? {}).filter(([n]) => !q || n.includes(q));

  return (
    <Page title="Startup" actions={<Search value={q} onInput={setQ} />}>
      <ErrorBox error={list.error} />
      <div class="grid-2">
        <Card title="Services">
          {list.status === 'loading' ? (
            <Loading lines={10} />
          ) : (
            <Table
              rows={rows}
              rowKey={([n]) => n}
              initialSort="start"
              columns={[
                { key: 'start', label: 'Order', render: ([, s]) => s.start ?? '—', sort: ([, s]) => s.start ?? 999 },
                { key: 'name', label: 'Service', render: ([n]) => <b>{n}</b>, sort: ([n]) => n },
                {
                  key: 'run',
                  label: 'State',
                  render: ([, s]) => (s.running ? <Badge tone="ok">running</Badge> : <Badge>stopped</Badge>),
                  sort: ([, s]) => (s.running ? 0 : 1),
                },
                {
                  key: 'en',
                  label: 'At boot',
                  render: ([n, s]) => (
                    <Switch
                      label={`Start ${n} at boot`}
                      checked={s.enabled}
                      onChange={(v) => void act(n, v ? 'enable' : 'disable')}
                    />
                  ),
                },
                {
                  key: 'a',
                  label: '',
                  class: 'actions',
                  render: ([n, s]) => (
                    <>
                      {s.running ? (
                        <AsyncButton small onClick={() => act(n, 'stop')}>
                          Stop
                        </AsyncButton>
                      ) : (
                        <AsyncButton small onClick={() => act(n, 'start')}>
                          Start
                        </AsyncButton>
                      )}{' '}
                      <AsyncButton small onClick={() => act(n, 'restart')}>
                        Restart
                      </AsyncButton>{' '}
                      <AsyncButton
                        small
                        onClick={() => act(n, 'reload')}
                        title="Reread the configuration without a restart"
                      >
                        Reload
                      </AsyncButton>
                    </>
                  ),
                },
              ]}
            />
          )}
        </Card>
        <FileEditor
          path="/etc/rc.local"
          title="Local startup script"
          hint="Runs once at the end of boot. Keep the final “exit 0”."
        />
      </div>
    </Page>
  );
}
