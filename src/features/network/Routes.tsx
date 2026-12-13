import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { useConfigs, useData } from '../../lib/hooks';
import { isIp4, isIp6, maskToPrefix } from '../../lib/net';
import { exec } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Badge,
  Button,
  Card,
  ErrorBox,
  Loading,
  Modal,
  Page,
  Select,
  Table,
  Tabs,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';

interface ActiveRoute {
  target: string;
  via?: string;
  dev?: string;
  proto?: string;
  metric?: string;
  src?: string;
}

function parseRoutes(out: string): ActiveRoute[] {
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const words = l.trim().split(/\s+/);
      const get = (k: string) => {
        const i = words.indexOf(k);
        return i >= 0 ? words[i + 1] : undefined;
      };
      return {
        target: words[0] ?? '',
        via: get('via'),
        dev: get('dev'),
        proto: get('proto'),
        metric: get('metric'),
        src: get('src'),
      };
    });
}

const target = (s: Section) => {
  const t = opt(s, 'target') ?? '';
  const mask = opt(s, 'netmask');
  return mask && !t.includes('/') ? `${t}/${maskToPrefix(mask) ?? 32}` : t;
};

export function Routes() {
  const [family, setFamily] = useState<'4' | '6'>('4');
  const cfg = useConfigs('network');
  const active = useData(
    async () => {
      const r = await exec('/sbin/ip', family === '6' ? ['-6', 'route', 'show'] : ['route', 'show']);
      if (r.code !== 0) throw new Error(r.stderr || 'ip route failed');
      return parseRoutes(r.stdout);
    },
    [family],
    10000,
  );
  const [editing, setEditing] = useState<Section | 'new'>();
  const type = family === '6' ? 'route6' : 'route';
  const statics = cfg.data?.network.filter((s) => s['.type'] === type) ?? [];
  const ifaces = cfg.data?.network.filter((s) => s['.type'] === 'interface').map((s) => s['.name']) ?? [];

  return (
    <Page
      title="Routes"
      actions={
        <Button kind="primary" onClick={() => setEditing('new')}>
          Add static route
        </Button>
      }
    >
      <Tabs
        tabs={[
          ['4', 'IPv4'],
          ['6', 'IPv6'],
        ]}
        value={family}
        onChange={setFamily}
      />
      <ErrorBox error={cfg.error ?? active.error} />
      <Card title="Static routes">
        <Table
          rows={statics}
          rowKey={(s) => s['.name']}
          empty="No static routes configured."
          columns={[
            { key: 'if', label: 'Interface', render: (s) => opt(s, 'interface') },
            { key: 't', label: 'Target', render: (s) => <code>{target(s)}</code> },
            { key: 'gw', label: 'Gateway', render: (s) => <code>{opt(s, 'gateway') ?? '—'}</code> },
            { key: 'm', label: 'Metric', render: (s) => opt(s, 'metric') ?? '0' },
            { key: 'type', label: 'Type', render: (s) => <Badge>{opt(s, 'type') ?? 'unicast'}</Badge> },
            {
              key: 'act',
              label: '',
              class: 'actions',
              render: (s) => (
                <>
                  <Button small onClick={() => setEditing(s)}>
                    Edit
                  </Button>{' '}
                  <AsyncButton
                    small
                    kind="danger"
                    onClick={() => attempt(() => uci.remove('network', s['.name']), 'Route removed (staged)')}
                  >
                    Delete
                  </AsyncButton>
                </>
              ),
            },
          ]}
        />
      </Card>
      <Card title="Active routing table">
        {active.status === 'loading' ? (
          <Loading lines={5} />
        ) : (
          <Table
            rows={active.data ?? []}
            rowKey={(r) => `${r.target}-${r.dev ?? ''}-${r.via ?? ''}-${r.metric ?? ''}`}
            columns={[
              { key: 't', label: 'Target', render: (r) => <code>{r.target}</code>, sort: (r) => r.target },
              { key: 'via', label: 'Gateway', render: (r) => <code>{r.via ?? '—'}</code> },
              { key: 'dev', label: 'Device', render: (r) => r.dev, sort: (r) => r.dev ?? '' },
              { key: 'proto', label: 'Source', render: (r) => r.proto ?? '' },
              { key: 'm', label: 'Metric', render: (r) => r.metric ?? '0', sort: (r) => Number(r.metric ?? 0) },
              { key: 'src', label: 'Preferred source', render: (r) => <code>{r.src ?? ''}</code> },
            ]}
          />
        )}
      </Card>
      {editing && (
        <RouteEditor
          s={editing === 'new' ? undefined : editing}
          type={type}
          ifaces={ifaces}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

function RouteEditor(props: { s?: Section; type: 'route' | 'route6'; ifaces: string[]; onClose: () => void }) {
  const d = useDraft(props.s ? { ...options(props.s), target: target(props.s), netmask: '' } : { interface: 'lan' });
  const v6 = props.type === 'route6';
  const ipOk = (v: string) => (v6 ? isIp6(v) : isIp4(v));
  const [addr = '', pfx] = d.str('target').split('/');
  const errors = {
    target:
      !(ipOk(addr) && (pfx === undefined || (Number(pfx) >= 0 && Number(pfx) <= (v6 ? 128 : 32)))) &&
      (v6 ? 'e.g. 2001:db8::/48' : 'e.g. 10.0.0.0/24'),
    gateway: d.str('gateway') !== '' && !ipOk(d.str('gateway')) && 'Invalid address',
  };
  const invalid = Object.values(errors).some(Boolean);
  return (
    <Modal
      title={props.s ? 'Edit static route' : 'Add static route'}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton
            kind="primary"
            disabled={invalid}
            onClick={() =>
              attempt(async () => {
                const sec = props.s?.['.name'] ?? (await uci.add('network', props.type, {}));
                await uci.saveDiff('network', sec, props.s ? options(props.s) : {}, d.draft);
                props.onClose();
              }, 'Changes staged')
            }
          >
            Save
          </AsyncButton>
        </>
      }
    >
      <Select
        label="Interface"
        value={d.str('interface')}
        onChange={(v) => d.set('interface', v)}
        options={props.ifaces.map((i) => [i, i])}
      />
      <Text
        label="Target network"
        value={d.str('target')}
        onInput={(v) => d.set('target', v)}
        error={errors.target}
        mono
      />
      <Text
        label="Gateway"
        value={d.str('gateway')}
        onInput={(v) => d.set('gateway', v)}
        error={errors.gateway}
        placeholder="directly connected"
        mono
      />
      <Text label="Metric" value={d.str('metric')} onInput={(v) => d.set('metric', v)} placeholder="0" />
      <Select
        label="Route type"
        value={d.str('type') || 'unicast'}
        onChange={(v) => d.set('type', v === 'unicast' ? '' : v)}
        options={['unicast', 'local', 'broadcast', 'multicast', 'unreachable', 'prohibit', 'blackhole'].map((t) => [
          t,
          t,
        ])}
      />
    </Modal>
  );
}
