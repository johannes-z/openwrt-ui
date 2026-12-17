import { movedOrder } from '../../lib/section-order';
import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { plural } from '../../lib/format';
import { setRouteParam, useConfigs, useData, useRoute } from '../../lib/hooks';
import { ifaceCidr, sortedZones, zoneRank } from '../../lib/order';
import * as uci from '../../lib/uci';
import { opt, type Section } from '../../lib/uci';
import { AsyncButton, Badge, Button, Card, ErrorBox, Loading, Page, Search, Switch, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { ZoneBadge } from '../../ui/ZoneBadge';
import { natActionText } from './editing';
import { useFwEnv } from './env';
import { ForwardEditor } from './ForwardEditor';
import { SnatMigration } from './Migration';
import {
  describeExtras,
  describeForward,
  describeRule,
  describeShadow,
  enabled,
  groupForwards,
  groupRules,
  protoLabel,
  shadowedRules,
} from './model';
import { NatEditor } from './NatEditor';
import { RuleEditor } from './RuleEditor';
import { cloneOptions } from './widgets';

type Kind = 'redirect' | 'rule' | 'nat';

// What an editor dialog works on: an existing section, or a new one, optionally cloned from another.
type Editing = { s: Section } | { initial?: Section };

const toggle = (s: Section, on: boolean) =>
  attempt(() => uci.set('firewall', s['.name'], { enabled: on ? null : '0' }));
const remove = (s: Section) =>
  confirm(`Delete "${opt(s, 'name') ?? s['.name']}"?`)
    ? attempt(() => uci.remove('firewall', s['.name']), 'Deleted (staged)')
    : Promise.resolve();

// fw4 evaluates rules in config order, so moving one changes which rule matches first.
const mover = (all: Section[], siblings: Section[]) => (item: Section, target: Section) => {
  const order = movedOrder(all, siblings, item, target);
  if (order.length) void attempt(() => uci.reorder('firewall', order));
};

function useFirewall(kind: Kind) {
  const cfg = useConfigs('firewall', 'network');
  const env = useFwEnv();
  const fw = cfg.data?.firewall ?? [];
  const network = cfg.data?.network ?? [];
  return {
    cfg,
    env,
    fw,
    network,
    // LuCI hides SNAT redirects from port forwards; they are converted to NAT rules (SnatMigration).
    items: fw.filter(
      (s) => s['.type'] === kind && !(kind === 'redirect' && opt(s, 'target')?.toUpperCase() === 'SNAT'),
    ),
    ipsets: fw.filter((s) => s['.type'] === 'ipset'),
    zoneNames: sortedZones(network, fw).map((z) => opt(z, 'name') ?? ''),
  };
}

// The original as a new section's template; `cloneOptions` renames it.
const asClone = (s: Section): Editing => ({ initial: { ...s, ...cloneOptions(s) } });

function Actions(props: { s: Section; onEdit: (e: Editing) => void }) {
  return (
    <>
      <Button small onClick={() => props.onEdit({ s: props.s })}>
        Edit
      </Button>{' '}
      <Button small onClick={() => props.onEdit(asClone(props.s))}>
        Clone
      </Button>{' '}
      <AsyncButton small kind="danger" onClick={() => remove(props.s)}>
        Delete
      </AsyncButton>
    </>
  );
}

export function PortForwards() {
  const { cfg, env, fw, network, items, ipsets, zoneNames } = useFirewall('redirect');
  const [editing, setEditing] = useState<Editing>();
  const hosts = useData(dev.leases);
  const reservations = useConfigs('dhcp');
  const hostname = (ip: string) =>
    opt(
      reservations.data?.dhcp.find((h) => h['.type'] === 'host' && opt(h, 'ip') === ip),
      'name',
    ) ?? hosts.data?.find((l) => l.ip === ip)?.hostname;
  const groups = groupForwards(items, network, fw);
  return (
    <Page
      title="Port forwards"
      actions={
        <>
          <a class="btn" href="#/setup/expose">
            Expose a device
          </a>
          <Button kind="primary" onClick={() => setEditing({})}>
            Add port forward
          </Button>
        </>
      }
    >
      <ErrorBox error={cfg.error ?? env.error} />
      <SnatMigration fw={fw} />
      {cfg.status === 'loading' ? (
        <Loading lines={4} />
      ) : (
        <div class="stack">
          {groups.length === 0 && (
            <Card>
              <p class="muted">No port forwards. Add one to make a service on your network reachable from outside.</p>
            </Card>
          )}
          {groups.map((g) => (
            <Card
              key={g.key}
              title={
                g.iface ? (
                  <span class="group-head">
                    {g.iface['.name']}
                    <code class="muted small">{ifaceCidr(g.iface)?.text ?? ''}</code>
                  </span>
                ) : g.key === 'router' ? (
                  'Redirects to this router'
                ) : (
                  'Other networks'
                )
              }
              actions={<span class="muted small">{plural(g.forwards.filter(enabled).length, 'active forward')}</span>}
            >
              <Table
                rows={g.forwards}
                rowKey={(s) => s['.name']}
                rowClass={(s) => (enabled(s) ? '' : 'disabled')}
                columns={[
                  {
                    key: 'on',
                    label: '',
                    render: (s) => <Switch label="Enabled" checked={enabled(s)} onChange={(v) => void toggle(s, v)} />,
                  },
                  { key: 'name', label: 'Name', render: (s) => <b>{opt(s, 'name') ?? '—'}</b> },
                  {
                    key: 'host',
                    label: 'Device',
                    render: (s) => {
                      const ip = opt(s, 'dest_ip');
                      return ip ? (
                        <span>
                          {hostname(ip) ?? <span class="muted">unknown</span>} <code class="muted small">{ip}</code>
                        </span>
                      ) : (
                        <span class="muted">this router</span>
                      );
                    },
                  },
                  {
                    key: 'desc',
                    label: 'Forward',
                    render: (s) => (
                      <span class="sentence">
                        {describeForward(s)}
                        {describeExtras(s) && <span class="muted small"> ({describeExtras(s)})</span>}
                      </span>
                    ),
                  },
                  { key: 'src', label: 'From', render: (s) => <ZoneBadge name={opt(s, 'src')} /> },
                  {
                    key: 'act',
                    label: '',
                    class: 'actions',
                    render: (s) => <Actions s={s} onEdit={setEditing} />,
                  },
                ]}
              />
            </Card>
          ))}
        </div>
      )}
      {editing && env.data && (
        <ForwardEditor
          s={'s' in editing ? editing.s : undefined}
          initial={'initial' in editing ? editing.initial : undefined}
          all={fw}
          zones={zoneNames}
          ipsets={ipsets}
          env={env.data}
          leases={hosts.data ?? []}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}
const Endpoint = (props: { zone: string }) =>
  props.zone ? <ZoneBadge name={props.zone} /> : <span class="zone router">this router</span>;

export function TrafficRules() {
  const { cfg, env, fw, network, items, ipsets, zoneNames } = useFirewall('rule');
  const [editing, setEditing] = useState<Editing>();
  const zone = useRoute().params.get('zone') ?? '';
  const [q, setQ] = useState('');
  const groups = groupRules(items, zoneRank(network, fw)).filter((g) => !zone || g.src === zone || g.dest === zone);
  const shadows = shadowedRules(fw);
  const matches = (s: Section) =>
    !q || `${opt(s, 'name') ?? ''} ${describeRule(s)}`.toLowerCase().includes(q.toLowerCase());

  return (
    <Page
      title="Traffic rules"
      actions={
        <>
          <Search value={q} onInput={setQ} />
          <select
            style={{ width: 'auto' }}
            value={zone}
            onChange={(e) => setRouteParam('zone', e.currentTarget.value)}
            aria-label="Filter by zone"
          >
            <option value="">All zones</option>
            {zoneNames.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <Button kind="primary" onClick={() => setEditing({})}>
            Add rule
          </Button>
        </>
      }
    >
      <ErrorBox error={cfg.error ?? env.error} />
      <SnatMigration fw={fw} />
      <p class="muted small">
        Rules are grouped by direction. Within a direction they are evaluated top to bottom; the first match wins.
      </p>
      {cfg.status === 'loading' ? (
        <Loading lines={6} />
      ) : (
        <div class="stack">
          {groups.map((g) => {
            const rows = g.rules.filter(matches);
            if (!rows.length) return null;
            const unreachable = g.rules.filter((r) => enabled(r) && shadows.has(r['.name'])).length;
            return (
              <Card
                key={g.key}
                title={
                  <span class="row">
                    <Endpoint zone={g.src} /> → <Endpoint zone={g.dest} />
                    <span class="muted small">{plural(g.rules.filter(enabled).length, 'active rule')}</span>
                    {unreachable > 0 && <Badge tone="warn">{unreachable} never match</Badge>}
                  </span>
                }
              >
                <Table
                  rows={rows}
                  onMove={q ? undefined : mover(fw, g.rules)}
                  rowKey={(s) => s['.name']}
                  rowClass={(s) => (enabled(s) ? '' : 'disabled')}
                  columns={[
                    {
                      key: 'on',
                      label: '',
                      class: 'fit',
                      render: (s) => (
                        <Switch label="Enabled" checked={enabled(s)} onChange={(v) => void toggle(s, v)} />
                      ),
                    },
                    {
                      key: 'name',
                      label: 'Name',
                      class: 'name-col',
                      render: (s) => (
                        <b>
                          {shadows.has(s['.name']) && (
                            <span class="warn-glyph" aria-hidden="true">
                              ⚠{'\uFE0E'}
                            </span>
                          )}
                          {opt(s, 'name') ?? '—'}
                        </b>
                      ),
                    },
                    {
                      key: 'desc',
                      label: 'Rule',
                      render: (s) => {
                        const by = shadows.get(s['.name']);
                        return (
                          <>
                            <span class="sentence">{describeRule(s, false)}</span>
                            {by && <span class="shadow-note">{describeShadow(s, by)}</span>}
                          </>
                        );
                      },
                    },
                    {
                      key: 'act',
                      label: '',
                      class: 'actions fit',
                      render: (s) => <Actions s={s} onEdit={setEditing} />,
                    },
                  ]}
                />
              </Card>
            );
          })}
          {groups.every((g) => !g.rules.some(matches)) && <p class="muted">No rules match.</p>}
        </div>
      )}
      {editing && env.data && (
        <RuleEditor
          s={'s' in editing ? editing.s : undefined}
          initial={'initial' in editing ? editing.initial : undefined}
          all={fw}
          zones={zoneNames}
          ipsets={ipsets}
          env={env.data}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

export function NatRules() {
  const { cfg, env, fw, items, ipsets, zoneNames } = useFirewall('nat');
  const [editing, setEditing] = useState<Editing>();
  return (
    <Page
      title="NAT rules"
      actions={
        <Button kind="primary" onClick={() => setEditing({})}>
          Add NAT rule
        </Button>
      }
    >
      <ErrorBox error={cfg.error ?? env.error} />
      <SnatMigration fw={fw} />
      <p class="muted small">
        Source NAT rules for special cases. Ordinary internet sharing uses masquerading on the WAN zone.
      </p>
      <Card>
        {cfg.status === 'loading' ? (
          <Loading lines={3} />
        ) : (
          <Table
            rows={items}
            onMove={mover(fw, items)}
            rowKey={(s) => s['.name']}
            rowClass={(s) => (enabled(s) ? '' : 'disabled')}
            empty="No NAT rules."
            columns={[
              {
                key: 'on',
                label: '',
                render: (s) => <Switch label="Enabled" checked={enabled(s)} onChange={(v) => void toggle(s, v)} />,
              },
              { key: 'name', label: 'Name', render: (s) => <b>{opt(s, 'name') ?? '—'}</b> },
              {
                key: 'm',
                label: 'Match',
                render: (s) => {
                  const port = (k: string) => (opt(s, k) ? ` port ${opt(s, k) ?? ''}` : '');
                  const extras = describeExtras(s);
                  return (
                    <span class="sentence">
                      {`${protoLabel(s, ['all'])} from ${opt(s, 'src_ip') ?? 'any'}${port('src_port')} to ${opt(s, 'dest_ip') ?? 'any'}${port('dest_port')}`}
                      {extras && <span class="muted small"> ({extras})</span>}
                    </span>
                  );
                },
              },
              { key: 'z', label: 'Outbound zone', render: (s) => <ZoneBadge name={opt(s, 'src')} /> },
              {
                key: 't',
                label: 'Action',
                render: natActionText,
              },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (s) => <Actions s={s} onEdit={setEditing} />,
              },
            ]}
          />
        )}
      </Card>
      {editing && env.data && (
        <NatEditor
          s={'s' in editing ? editing.s : undefined}
          initial={'initial' in editing ? editing.initial : undefined}
          all={fw}
          zones={zoneNames}
          ipsets={ipsets}
          env={env.data}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}
