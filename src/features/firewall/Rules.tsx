import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { plural } from '../../lib/format';
import { setRouteParam, useConfigs, useData, useRoute } from '../../lib/hooks';
import { ifaceCidr, sortedZones, zoneRank } from '../../lib/order';
import { isIp4, isIp6, isMac, isPortRange } from '../../lib/net';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Badge,
  Button,
  Card,
  Check,
  ErrorBox,
  ListInput,
  Loading,
  Modal,
  Page,
  SaveFooter,
  Search,
  Segmented,
  Select,
  Switch,
  Table,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { ZoneBadge } from '../../ui/ZoneBadge';
import { ZonePicker } from '../../ui/ZonePicker';
import {
  describeForward,
  describeRule,
  describeShadow,
  enabled,
  groupForwards,
  groupRules,
  PROTOCOLS,
  reorderedPrefix,
  shadowedRules,
} from './model';

type Kind = 'redirect' | 'rule' | 'nat';

const toggle = (s: Section, on: boolean) =>
  attempt(() => uci.set('firewall', s['.name'], { enabled: on ? null : '0' }));
const remove = (s: Section) =>
  confirm(`Delete "${opt(s, 'name') ?? s['.name']}"?`)
    ? attempt(() => uci.remove('firewall', s['.name']), 'Deleted (staged)')
    : Promise.resolve();

// fw4 evaluates rules in config order, so moving one changes which rule matches first.
const mover = (all: Section[], siblings: Section[]) => (item: Section, target: Section) => {
  const order = reorderedPrefix(all, siblings, item, target);
  if (order.length) void attempt(() => uci.reorder('firewall', order));
};

function useFirewall(kind: Kind) {
  const cfg = useConfigs('firewall', 'network');
  const fw = cfg.data?.firewall ?? [];
  const network = cfg.data?.network ?? [];
  return {
    cfg,
    fw,
    network,
    items: fw.filter((s) => s['.type'] === kind),
    zoneNames: sortedZones(network, fw).map((z) => opt(z, 'name') ?? ''),
  };
}

function Actions(props: { s: Section; onEdit: () => void }) {
  return (
    <>
      <Button small onClick={props.onEdit}>
        Edit
      </Button>{' '}
      <AsyncButton small kind="danger" onClick={() => remove(props.s)}>
        Delete
      </AsyncButton>
    </>
  );
}

export function PortForwards() {
  const { cfg, fw, network, items, zoneNames } = useFirewall('redirect');
  const [editing, setEditing] = useState<Section | 'new'>();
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
          <Button kind="primary" onClick={() => setEditing('new')}>
            Add port forward
          </Button>
        </>
      }
    >
      <ErrorBox error={cfg.error} />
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
                    render: (s) => <span class="sentence">{describeForward(s)}</span>,
                  },
                  { key: 'src', label: 'From', render: (s) => <ZoneBadge name={opt(s, 'src')} /> },
                  {
                    key: 'act',
                    label: '',
                    class: 'actions',
                    render: (s) => <Actions s={s} onEdit={() => setEditing(s)} />,
                  },
                ]}
              />
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <ForwardEditor
          s={editing === 'new' ? undefined : editing}
          zones={zoneNames}
          leases={hosts.data ?? []}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}
const zoneOptions = (zones: string[], extra: [string, string][] = []): [string, string][] => [
  ...extra,
  ...zones.map((z): [string, string] => [z, z]),
];

async function saveSection(kind: Kind, s: Section | undefined, after: uci.Options) {
  const sec = s?.['.name'] ?? (await uci.add('firewall', kind, {}));
  await uci.saveDiff('firewall', sec, s ? options(s) : {}, after);
}

function ForwardEditor(props: { s?: Section; zones: string[]; leases: dev.Lease[]; onClose: () => void }) {
  const d = useDraft(props.s ? options(props.s) : { target: 'DNAT', src: 'wan', dest: 'lan', proto: 'tcp' });
  const errors = {
    sport: !isPortRange(d.str('src_dport')) && 'Port or range, e.g. 8443 or 5000-5010',
    ip: !isIp4(d.str('dest_ip')) && 'Internal IPv4 address required',
    dport: d.str('dest_port') !== '' && !isPortRange(d.str('dest_port')) && 'Port or range',
    srcip: d.arr('src_ip').some((v) => !isIp4(v.split('/')[0] ?? '')) && 'Invalid address',
  };
  const invalid = Object.values(errors).some(Boolean);
  return (
    <Modal
      title={props.s ? 'Edit port forward' : 'Add port forward'}
      onClose={props.onClose}
      footer={
        <SaveFooter onClose={props.onClose} invalid={invalid} save={() => saveSection('redirect', props.s, d.draft)} />
      }
    >
      <datalist id="lease-ips">
        {props.leases.map((l) => (
          <option key={l.mac} value={l.ip}>
            {l.hostname || l.mac}
          </option>
        ))}
      </datalist>
      <Text label="Name" value={d.str('name')} onInput={(v) => d.set('name', v)} placeholder="e.g. NAS-HTTPS" />
      <Select
        label="Protocol"
        value={d.str('proto') || 'tcp udp'}
        onChange={(v) => d.set('proto', v)}
        options={PROTOCOLS.filter(([p]) => p !== 'icmp')}
      />
      <Select
        label="External zone"
        value={d.str('src')}
        onChange={(v) => d.set('src', v)}
        options={zoneOptions(props.zones)}
      />
      <Text
        label="External port"
        value={d.str('src_dport')}
        onInput={(v) => d.set('src_dport', v)}
        error={d.str('src_dport') !== '' && errors.sport}
      />
      <Select
        label="Internal zone"
        value={d.str('dest')}
        onChange={(v) => d.set('dest', v)}
        options={zoneOptions(props.zones)}
      />
      <Text
        label="Internal IP"
        value={d.str('dest_ip')}
        onInput={(v) => d.set('dest_ip', v)}
        list="lease-ips"
        error={d.str('dest_ip') !== '' && errors.ip}
        hint="Pick a known device or type an address. Give it a static lease so it doesn't change."
      />
      <Text
        label="Internal port"
        value={d.str('dest_port')}
        onInput={(v) => d.set('dest_port', v)}
        placeholder="same as external"
        error={errors.dport}
      />
      <ListInput
        label="Allowed source IPs"
        values={d.arr('src_ip')}
        onChange={(v) => d.set('src_ip', v)}
        placeholder="anyone"
        error={errors.srcip}
      />
      <Check
        label="NAT loopback (reflection)"
        checked={d.flag('reflection', true)}
        onChange={(v) => d.setFlag('reflection', v, true)}
        hint="Lets LAN clients use the public address too."
      />
    </Modal>
  );
}

const Endpoint = (props: { zone: string }) =>
  props.zone ? <ZoneBadge name={props.zone} /> : <span class="zone router">this router</span>;

export function TrafficRules() {
  const { cfg, fw, network, items, zoneNames } = useFirewall('rule');
  const [editing, setEditing] = useState<Section | 'new'>();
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
          <Button kind="primary" onClick={() => setEditing('new')}>
            Add rule
          </Button>
        </>
      }
    >
      <ErrorBox error={cfg.error} />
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
                      render: (s) => <Actions s={s} onEdit={() => setEditing(s)} />,
                    },
                  ]}
                />
              </Card>
            );
          })}
          {groups.every((g) => !g.rules.some(matches)) && <p class="muted">No rules match.</p>}
        </div>
      )}
      {editing && (
        <RuleEditor
          s={editing === 'new' ? undefined : editing}
          zones={zoneNames}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

const ICMP_TYPES = [
  'echo-request',
  'echo-reply',
  'destination-unreachable',
  'time-exceeded',
  'packet-too-big',
  'router-solicitation',
  'router-advertisement',
  'neighbour-solicitation',
  'neighbour-advertisement',
];

const ACTIONS: [string, string, 'ok' | 'warn' | 'bad' | 'info'][] = [
  ['ACCEPT', 'Accept', 'ok'],
  ['REJECT', 'Reject', 'warn'],
  ['DROP', 'Drop', 'bad'],
  ['NOTRACK', "Don't track", 'info'],
];

function RuleEditor(props: { s?: Section; zones: string[]; onClose: () => void }) {
  const d = useDraft(props.s ? options(props.s) : { src: 'wan', proto: 'tcp', target: 'ACCEPT' });
  const proto = d.str('proto') || 'tcp udp';
  const target = d.str('target') || 'DROP';
  const ports = !['icmp', 'all'].includes(proto);
  const addrOk = (v: string) => isIp4(v.split('/')[0] ?? '') || isIp6(v.split('/')[0] ?? '');
  const errors = {
    sport: d.str('src_port') !== '' && !isPortRange(d.str('src_port')) && 'Port or range',
    dport: d.str('dest_port') !== '' && !isPortRange(d.str('dest_port')) && 'Port or range',
    srcip: d.arr('src_ip').some((v) => !addrOk(v)) && 'Invalid address',
    destip: d.arr('dest_ip').some((v) => !addrOk(v)) && 'Invalid address',
    mac: d.arr('src_mac').some((v) => !isMac(v)) && 'Invalid MAC',
  };
  const invalid = Object.values(errors).some(Boolean);
  const after = {
    ...d.draft,
    ...(ports ? {} : { src_port: '', dest_port: '' }),
    ...(proto === 'icmp' ? {} : { icmp_type: [] }),
  };
  const action = ACTIONS.find(([v]) => v === target);
  return (
    <Modal
      title={props.s ? 'Edit traffic rule' : 'Add traffic rule'}
      wide
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={() => saveSection('rule', props.s, after)} />}
    >
      <div class="form-top">
        <input
          value={d.str('name')}
          onInput={(e) => d.set('name', e.currentTarget.value)}
          placeholder="Rule name, e.g. Allow-SSH-from-WAN"
          aria-label="Rule name"
        />
        <div class="row">
          <span>Action</span>
          <Segmented label="Action" value={target} onChange={(v) => d.set('target', v)} options={ACTIONS} />
        </div>
        <div class="row">
          <span>Protocol</span>
          <Segmented label="Protocol" value={proto} onChange={(v) => d.set('proto', v)} options={PROTOCOLS} />
          <Segmented
            label="IP version"
            value={d.str('family') || 'any'}
            onChange={(v) => d.set('family', v === 'any' ? '' : v)}
            options={[
              ['any', 'IPv4 + IPv6'],
              ['ipv4', 'IPv4'],
              ['ipv6', 'IPv6'],
            ]}
          />
        </div>
        {proto === 'icmp' && (
          <ListInput
            label="ICMP types"
            values={d.arr('icmp_type')}
            onChange={(v) => d.set('icmp_type', v)}
            placeholder="any"
            datalist="icmp-types"
          />
        )}
        <datalist id="icmp-types">
          {ICMP_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      <div class="flow">
        <div class="flow-panel">
          <h3>From</h3>
          <ZonePicker
            label="Source zone"
            value={d.str('src')}
            zones={props.zones}
            extra={[
              ['', 'this router'],
              ['*', 'any zone'],
            ]}
            onChange={(v) => d.set('src', v)}
          />
          <ListInput
            label="Addresses"
            values={d.arr('src_ip')}
            onChange={(v) => d.set('src_ip', v)}
            placeholder="any address"
            error={errors.srcip}
          />
          <ListInput
            label="MAC addresses"
            values={d.arr('src_mac')}
            onChange={(v) => d.set('src_mac', v)}
            placeholder="any device"
            error={errors.mac}
          />
          {ports && (
            <Text
              label="Port"
              value={d.str('src_port')}
              onInput={(v) => d.set('src_port', v)}
              placeholder="any"
              error={errors.sport}
            />
          )}
        </div>
        <div class={`flow-arrow ${action?.[2] ?? ''}`}>
          <b>→</b>
          {action?.[1] ?? target}
          <span class="muted small">{PROTOCOLS.find(([p]) => p === proto)?.[1] ?? proto}</span>
        </div>
        <div class="flow-panel">
          <h3>To</h3>
          <ZonePicker
            label="Destination zone"
            value={d.str('dest')}
            zones={props.zones}
            extra={[
              ['', 'this router'],
              ['*', 'any zone'],
            ]}
            onChange={(v) => d.set('dest', v)}
          />
          <ListInput
            label="Addresses"
            values={d.arr('dest_ip')}
            onChange={(v) => d.set('dest_ip', v)}
            placeholder="any address"
            error={errors.destip}
          />
          {ports && (
            <Text
              label="Port"
              value={d.str('dest_port')}
              onInput={(v) => d.set('dest_port', v)}
              placeholder="any"
              error={errors.dport}
            />
          )}
        </div>
      </div>
      <div class="note sentence">
        {describeRule({ ...after, '.name': '', '.type': 'rule', '.anonymous': true, '.index': 0 })}
      </div>
    </Modal>
  );
}

export function NatRules() {
  const { cfg, fw, items, zoneNames } = useFirewall('nat');
  const [editing, setEditing] = useState<Section | 'new'>();
  return (
    <Page
      title="NAT rules"
      actions={
        <Button kind="primary" onClick={() => setEditing('new')}>
          Add NAT rule
        </Button>
      }
    >
      <ErrorBox error={cfg.error} />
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
                render: (s) =>
                  `${list(s, 'proto').join(', ') || 'any'} from ${opt(s, 'src_ip') ?? 'any'} to ${opt(s, 'dest_ip') ?? 'any'}${opt(s, 'dest_port') ? `:${opt(s, 'dest_port') ?? ''}` : ''}`,
              },
              { key: 'z', label: 'Outbound zone', render: (s) => <ZoneBadge name={opt(s, 'src')} /> },
              {
                key: 't',
                label: 'Action',
                render: (s) =>
                  opt(s, 'target') === 'SNAT'
                    ? `SNAT to ${opt(s, 'snat_ip') ?? ''}${opt(s, 'snat_port') ? `:${opt(s, 'snat_port') ?? ''}` : ''}`
                    : opt(s, 'target'),
              },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (s) => <Actions s={s} onEdit={() => setEditing(s)} />,
              },
            ]}
          />
        )}
      </Card>
      {editing && (
        <NatEditor
          s={editing === 'new' ? undefined : editing}
          zones={zoneNames}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

function NatEditor(props: { s?: Section; zones: string[]; onClose: () => void }) {
  const d = useDraft(props.s ? options(props.s) : { src: 'wan', target: 'MASQUERADE', proto: 'all' });
  const target = d.str('target') || 'MASQUERADE';
  const errors = {
    snat: target === 'SNAT' && !isIp4(d.str('snat_ip')) && 'SNAT needs a rewrite IP',
    dport: d.str('dest_port') !== '' && !isPortRange(d.str('dest_port')) && 'Port or range',
  };
  const invalid = Object.values(errors).some(Boolean);
  return (
    <Modal
      title={props.s ? 'Edit NAT rule' : 'Add NAT rule'}
      onClose={props.onClose}
      footer={
        <SaveFooter onClose={props.onClose} invalid={invalid} save={() => saveSection('nat', props.s, d.draft)} />
      }
    >
      <Text label="Name" value={d.str('name')} onInput={(v) => d.set('name', v)} />
      <Select
        label="Outbound zone"
        value={d.str('src')}
        onChange={(v) => d.set('src', v)}
        options={zoneOptions(props.zones, [['*', 'Any zone']])}
      />
      <Select
        label="Protocol"
        value={d.str('proto') || 'all'}
        onChange={(v) => d.set('proto', v)}
        options={PROTOCOLS}
      />
      <Text label="Source address" value={d.str('src_ip')} onInput={(v) => d.set('src_ip', v)} placeholder="any" />
      <Text
        label="Destination address"
        value={d.str('dest_ip')}
        onInput={(v) => d.set('dest_ip', v)}
        placeholder="any"
      />
      <Text
        label="Destination port"
        value={d.str('dest_port')}
        onInput={(v) => d.set('dest_port', v)}
        placeholder="any"
        error={errors.dport}
      />
      <Select
        label="Action"
        value={target}
        onChange={(v) => d.set('target', v)}
        options={[
          ['MASQUERADE', 'Masquerade (use outgoing interface address)'],
          ['SNAT', 'SNAT (rewrite to specific address)'],
          ['ACCEPT', 'Exclude from NAT'],
        ]}
      />
      {target === 'SNAT' && (
        <>
          <Text
            label="Rewrite to IP"
            value={d.str('snat_ip')}
            onInput={(v) => d.set('snat_ip', v)}
            error={errors.snat}
          />
          <Text
            label="Rewrite to port"
            value={d.str('snat_port')}
            onInput={(v) => d.set('snat_port', v)}
            placeholder="unchanged"
          />
        </>
      )}
    </Modal>
  );
}
