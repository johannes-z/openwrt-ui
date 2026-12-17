import { IP_PROTOCOLS as PROTOCOLS } from '../../lib/ipproto';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { useConfigs, useData } from '../../lib/hooks';
import { isIp4, isIp6, isPortRange, maskToPrefix } from '../../lib/net';
import { exec, readFile } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { bool, opt, options, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Badge,
  Button,
  Card,
  Check,
  ErrorBox,
  Loading,
  Modal,
  Page,
  SaveFooter,
  Select,
  Switch,
  Table,
  Tabs,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { interfaceFor, parseNeighbours, parseRoutes, parseRtTables, parseRules, type RtTable } from './iproute';

type Family = '4' | '6';

const ROUTE_TYPES = ['local', 'broadcast', 'multicast', 'unreachable', 'prohibit', 'blackhole', 'anycast', 'throw'];
const RULE_ACTIONS = ['unreachable', 'prohibit', 'blackhole', 'throw'];
// One label per protocol number, the choices LuCI's rule editor offers.
const IP_PROTOCOLS = [...new Map(PROTOCOLS.map(([, num, label]) => [num, label]))];

const uint = (v: string) => /^\d+$/.test(v);
const ipOk = (v: string, v6: boolean) => (v6 ? isIp6(v) : isIp4(v));
const cidrOk = (v: string, v6: boolean) => {
  const [a = '', p, extra] = v.split('/');
  return extra === undefined && ipOk(a, v6) && (p === undefined || (uint(p) && Number(p) <= (v6 ? 128 : 32)));
};

// Older configs split the target into target + netmask; LuCI shows and writes it as one CIDR value.
const routeTarget = (s: Section, v6: boolean) => {
  const t = opt(s, 'target');
  if (!t) return '';
  if (t.includes('/')) return t;
  const mask = opt(s, 'netmask');
  return `${t}/${mask ? (v6 ? Number(mask) : (maskToPrefix(mask) ?? 32)) : v6 ? 128 : 32}`;
};

async function ip(args: string[]) {
  const r = await exec('/sbin/ip', args);
  if (r.code !== 0) throw new Error(r.stderr || `ip ${args.join(' ')} failed`);
  return r.stdout;
}

export function Routes() {
  const [family, setFamily] = useState<Family>('4');
  const v6 = family === '6';
  const cfg = useConfigs('network');
  const tables = useData(async () => parseRtTables(await readFile('/etc/iproute2/rt_tables')));
  const ifaces = useData(dev.interfaces, [], 10000);
  // Each table polls on its own, so one failing command only blanks its own table.
  const f = `-${family}`;
  const activeRoutes = useData(
    async () => parseRoutes(await ip([f, 'route', 'show', 'table', 'all']), v6),
    [family],
    10000,
  );
  const activeRules = useData(async () => parseRules(await ip([f, 'rule', 'show'])), [family], 10000);
  const neighbours = useData(async () => parseNeighbours(await ip([f, 'neigh', 'show'])), [family], 10000);
  const [editing, setEditing] = useState<{ kind: 'route' | 'rule'; s?: Section; clone?: boolean }>();
  const net = cfg.data?.network ?? [];
  const routeType = v6 ? 'route6' : 'route';
  const ruleType = v6 ? 'rule6' : 'rule';
  const statics = net.filter((s) => s['.type'] === routeType);
  const rules = net.filter((s) => s['.type'] === ruleType);
  const ifaceNames = net.filter((s) => s['.type'] === 'interface').map((s) => s['.name']);
  const dump = ifaces.data ?? [];
  const addrs = dump.flatMap((i) => (v6 ? (i['ipv6-address'] ?? []) : (i['ipv4-address'] ?? [])).map((a) => a.address));
  const iface = (devName: string | undefined, target: string) => {
    const [a = '', bits] = target.split('/');
    return interfaceFor(dump, devName, a, bits === undefined ? (v6 ? 128 : 32) : Number(bits), v6);
  };

  const toggle = (s: Section, on: boolean) =>
    attempt(
      () => uci.set('network', s['.name'], { disabled: on ? null : '1' }),
      on ? 'Enabled (staged)' : 'Disabled (staged)',
    );
  const actions = (kind: 'route' | 'rule') => (s: Section) => (
    <>
      <Button small onClick={() => setEditing({ kind, s })}>
        Edit
      </Button>{' '}
      <Button small onClick={() => setEditing({ kind, s, clone: true })}>
        Clone
      </Button>{' '}
      <AsyncButton
        small
        kind="danger"
        onClick={() => attempt(() => uci.remove('network', s['.name']), 'Removed (staged)')}
      >
        Delete
      </AsyncButton>
    </>
  );
  const enabledCol = {
    key: 'on',
    label: 'Enabled',
    render: (s: Section) => (
      <Switch label="Enabled" checked={!bool(s, 'disabled')} onChange={(v) => void toggle(s, v)} />
    ),
  };
  const em = (v: string | undefined, dflt: string) => v ?? <em class="muted">{dflt}</em>;

  return (
    <Page
      title="Routing"
      actions={
        <>
          <Button onClick={() => setEditing({ kind: 'rule' })}>Add rule</Button>
          <Button kind="primary" onClick={() => setEditing({ kind: 'route' })}>
            Add static route
          </Button>
        </>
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
      <ErrorBox error={cfg.error ?? ifaces.error ?? tables.error} />
      <Card title={`Static IPv${family} routes`}>
        <Table
          rows={statics}
          rowKey={(s) => s['.name']}
          rowClass={(s) => (bool(s, 'disabled') ? 'muted' : '')}
          empty="No static routes configured."
          columns={[
            { key: 'if', label: 'Interface', render: (s) => em(opt(s, 'interface'), 'any') },
            { key: 't', label: 'Target', render: (s) => <code>{routeTarget(s, v6)}</code> },
            { key: 'gw', label: 'Gateway', render: (s) => <code>{opt(s, 'gateway') ?? '—'}</code> },
            { key: 'm', label: 'Metric', render: (s) => em(opt(s, 'metric'), 'auto') },
            { key: 'tbl', label: 'Table', render: (s) => em(opt(s, 'table'), 'auto') },
            { key: 'type', label: 'Type', render: (s) => <Badge>{opt(s, 'type') ?? 'unicast'}</Badge> },
            enabledCol,
            { key: 'act', label: '', class: 'actions', render: actions('route') },
          ]}
        />
      </Card>
      <Card title={`IPv${family} rules`}>
        <Table
          rows={rules}
          rowKey={(s) => s['.name']}
          rowClass={(s) => (bool(s, 'disabled') ? 'muted' : '')}
          empty="No policy routing rules configured."
          columns={[
            { key: 'prio', label: 'Priority', render: (s) => em(opt(s, 'priority'), 'auto') },
            { key: 'in', label: 'Incoming', render: (s) => em(opt(s, 'in'), 'any') },
            { key: 'src', label: 'Source', render: (s) => <code>{opt(s, 'src') ?? 'any'}</code> },
            { key: 'out', label: 'Outgoing', render: (s) => em(opt(s, 'out'), 'any') },
            { key: 'dest', label: 'Destination', render: (s) => <code>{opt(s, 'dest') ?? 'any'}</code> },
            {
              key: 'act',
              label: 'Action',
              render: (s) =>
                opt(s, 'action') ? <Badge tone="warn">{opt(s, 'action')}</Badge> : `lookup ${opt(s, 'lookup') ?? '—'}`,
            },
            enabledCol,
            { key: 'a', label: '', class: 'actions', render: actions('rule') },
          ]}
        />
      </Card>
      <Card title={`Active IPv${family} routes`}>
        <ErrorBox error={activeRoutes.error} />
        {activeRoutes.status === 'loading' ? (
          <Loading lines={5} />
        ) : (
          <Table
            rows={activeRoutes.data ?? []}
            rowKey={(r) => `${r.table}-${r.target}-${r.dev ?? ''}-${r.via ?? ''}-${r.src ?? ''}-${r.metric}`}
            empty="No entries available."
            columns={[
              {
                key: 'dev',
                label: 'Interface',
                render: (r) => iface(r.dev, r.target) ?? <span class="muted">({r.dev})</span>,
                sort: (r) => r.dev ?? '',
              },
              { key: 't', label: 'Target', render: (r) => <code>{r.target}</code>, sort: (r) => r.target },
              { key: 'via', label: 'Gateway', render: (r) => <code>{r.via ?? '—'}</code> },
              { key: 'src', label: 'Source', render: (r) => <code>{r.src ?? '—'}</code> },
              { key: 'm', label: 'Metric', render: (r) => r.metric, sort: (r) => Number(r.metric) },
              { key: 'tbl', label: 'Table', render: (r) => r.table, sort: (r) => r.table },
              { key: 'proto', label: 'Protocol', render: (r) => r.proto ?? '' },
            ]}
          />
        )}
      </Card>
      <div class="grid-2">
        <Card title={`Active IPv${family} rules`}>
          <ErrorBox error={activeRules.error} />
          <Table
            rows={activeRules.data ?? []}
            rowKey={(r) => `${r.priority}-${r.rule}`}
            empty="No entries available."
            columns={[
              { key: 'p', label: 'Priority', render: (r) => r.priority },
              { key: 'r', label: 'Rule', render: (r) => <code>{r.rule}</code> },
            ]}
          />
        </Card>
        <Card title={`IPv${family} neighbours`}>
          <ErrorBox error={neighbours.error} />
          <Table
            rows={neighbours.data ?? []}
            rowKey={(n) => `${n.ip}-${n.dev}`}
            empty="No entries available."
            columns={[
              { key: 'ip', label: 'IP address', render: (n) => <code>{n.ip}</code>, sort: (n) => n.ip },
              { key: 'mac', label: 'MAC address', render: (n) => <code>{n.mac}</code> },
              {
                key: 'if',
                label: 'Interface',
                render: (n) => iface(n.dev, n.ip) ?? <span class="muted">({n.dev})</span>,
              },
              {
                key: 'st',
                label: 'State',
                render: (n) => (
                  <Badge tone={n.state === 'REACHABLE' ? 'ok' : 'muted'}>
                    {n.state.toLowerCase()}
                    {n.router ? ', router' : ''}
                  </Badge>
                ),
              },
            ]}
          />
        </Card>
      </div>
      {editing?.kind === 'route' && (
        <RouteEditor
          s={editing.s}
          clone={editing.clone}
          v6={v6}
          ifaces={ifaceNames}
          tables={tables.data ?? []}
          addrs={addrs}
          onClose={() => setEditing(undefined)}
        />
      )}
      {editing?.kind === 'rule' && (
        <RuleEditor
          s={editing.s}
          clone={editing.clone}
          v6={v6}
          ifaces={ifaceNames}
          tables={tables.data ?? []}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

type Errors = Record<string, string | false>;
type Tab = 'general' | 'advanced';

// Tabbed editor body; a tab whose fields are invalid is marked so errors are never hidden.
function TabbedFields(props: {
  errors: Errors;
  advancedKeys: string[];
  general: ComponentChildren;
  advanced: ComponentChildren;
}) {
  const [tab, setTab] = useState<Tab>('general');
  const bad = (adv: boolean) =>
    Object.entries(props.errors).some(([k, e]) => e && props.advancedKeys.includes(k) === adv);
  return (
    <>
      <Tabs
        tabs={[
          ['general', `General${bad(false) ? ' (!)' : ''}`],
          ['advanced', `Advanced${bad(true) ? ' (!)' : ''}`],
        ]}
        value={tab}
        onChange={setTab}
      />
      <div class="tab-body">{tab === 'general' ? props.general : props.advanced}</div>
    </>
  );
}

function TableField(props: {
  label: string;
  placeholder?: string;
  value: string;
  onInput: (v: string) => void;
  tables: RtTable[];
  hint: string;
}) {
  const id = `rt-tables-${props.label.replace(/\W/g, '')}`;
  return (
    <>
      <Text
        label={props.label}
        value={props.value}
        onInput={props.onInput}
        list={id}
        placeholder={props.placeholder}
        hint={props.hint}
      />
      <datalist id={id}>
        {props.tables.map((t) => (
          <option key={t.id} value={t.name}>{`${t.name} (${t.id})`}</option>
        ))}
      </datalist>
    </>
  );
}

const TABLE_HINT =
  'A numeric table index or a name from /etc/iproute2/rt_tables; local (255), main (254) and default (253) are also valid.';

function editorTitle(what: string, s: Section | undefined, clone: boolean | undefined) {
  return s && !clone ? `Edit ${what}` : `Add ${what}`;
}

async function stage(type: string, s: Section | undefined, clone: boolean | undefined, after: uci.Options) {
  if (s && !clone) return uci.saveDiff('network', s['.name'], options(s), after);
  const sec = await uci.add('network', type, {});
  return uci.saveDiff('network', sec, {}, after);
}

function RouteEditor(props: {
  s?: Section;
  clone?: boolean;
  v6: boolean;
  ifaces: string[];
  tables: RtTable[];
  addrs: string[];
  onClose: () => void;
}) {
  const v6 = props.v6;
  const shownTarget = props.s ? routeTarget(props.s, v6) : '';
  const d = useDraft(props.s ? { ...options(props.s), target: shownTarget } : {});
  const errors: Errors = {
    target:
      !cidrOk(d.str('target'), v6) &&
      (v6 ? 'Expecting an IPv6 network, e.g. 2001:db8::/48' : 'Expecting an IPv4 network, e.g. 10.0.0.0/24'),
    gateway: d.str('gateway') !== '' && !ipOk(d.str('gateway'), v6) && 'Invalid address',
    metric: d.str('metric') !== '' && !uint(d.str('metric')) && 'Expecting a non-negative number',
    mtu:
      d.str('mtu') !== '' &&
      !(uint(d.str('mtu')) && Number(d.str('mtu')) >= 64 && Number(d.str('mtu')) <= 9000) &&
      'Expecting a value between 64 and 9000',
    table: d.str('table') !== '' && !/^\S+$/.test(d.str('table')) && 'Expecting a table number or name',
    source: d.str('source') !== '' && !ipOk(d.str('source'), v6) && 'Invalid address',
  };
  const invalid = Object.values(errors).some(Boolean);
  const save = () => {
    const after = { ...d.draft };
    // An untouched target keeps its original target/netmask form, so opening and saving changes nothing.
    if (props.s && d.str('target') === shownTarget) {
      after.target = opt(props.s, 'target') ?? '';
      after.netmask = opt(props.s, 'netmask') ?? '';
    } else after.netmask = '';
    return stage(v6 ? 'route6' : 'route', props.s, props.clone, after);
  };
  const addrList = `route-src-${v6 ? 6 : 4}`;
  return (
    <Modal
      title={editorTitle(`static IPv${v6 ? 6 : 4} route`, props.s, props.clone)}
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={save} />}
    >
      <TabbedFields
        errors={errors}
        advancedKeys={['metric', 'mtu', 'table', 'source']}
        general={
          <>
            <Select
              label="Interface"
              value={d.str('interface')}
              onChange={(v) => d.set('interface', v)}
              options={[['', 'unspecified'], ...props.ifaces.map((i): [string, string] => [i, i])]}
              hint="The logical interface this route belongs to"
            />
            <Select
              label="Route type"
              value={d.str('type')}
              onChange={(v) => d.set('type', v)}
              options={[['', 'unicast'], ...ROUTE_TYPES.map((t): [string, string] => [t, t])]}
            />
            <Text
              label="Target"
              value={d.str('target')}
              onInput={(v) => d.set('target', v)}
              error={errors.target}
              placeholder={v6 ? '::/0' : '0.0.0.0/0'}
              mono
            />
            <Text
              label="Gateway"
              value={d.str('gateway')}
              onInput={(v) => d.set('gateway', v)}
              error={errors.gateway}
              placeholder={v6 ? 'fe80::1' : '192.168.0.1'}
              hint={`If omitted, the gateway of the interface is used; ${v6 ? '::' : '0.0.0.0'} means no gateway.`}
              mono
            />
          </>
        }
        advanced={
          <>
            <Text
              label="Metric"
              value={d.str('metric')}
              onInput={(v) => d.set('metric', v)}
              error={errors.metric}
              placeholder="0"
              hint="Routes with the lowest metric match first"
            />
            <Text
              label="MTU"
              value={d.str('mtu')}
              onInput={(v) => d.set('mtu', v)}
              error={errors.mtu}
              placeholder="1500"
            />
            <TableField
              label="Table"
              placeholder="auto"
              value={d.str('table')}
              onInput={(v) => d.set('table', v)}
              tables={props.tables}
              hint={`${TABLE_HINT} Only interfaces using this table will use the route.`}
            />
            <Text
              label="Source"
              value={d.str('source')}
              onInput={(v) => d.set('source', v)}
              error={errors.source}
              list={addrList}
              hint="Preferred source address for destinations covered by the target"
              mono
            />
            <datalist id={addrList}>
              {[...new Set(props.addrs)].map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
            <Check
              label="On-link"
              hint="The gateway is on-link even if it matches no interface prefix"
              checked={d.flag('onlink')}
              onChange={(v) => d.setFlag('onlink', v)}
            />
            <Check label="Disable" checked={d.flag('disabled')} onChange={(v) => d.setFlag('disabled', v)} />
          </>
        }
      />
    </Modal>
  );
}

function RuleEditor(props: {
  s?: Section;
  clone?: boolean;
  v6: boolean;
  ifaces: string[];
  tables: RtTable[];
  onClose: () => void;
}) {
  const v6 = props.v6;
  const d = useDraft(props.s ? options(props.s) : {});
  const v = d.str;
  const maxPrefix = v6 ? 128 : 32;
  const ifaceOpts: [string, string][] = [['', 'any'], ...props.ifaces.map((i): [string, string] => [i, i])];
  const errors: Errors = {
    priority: v('priority') !== '' && !uint(v('priority')) && 'Expecting a non-negative number',
    src: v('src') !== '' && !cidrOk(v('src'), v6) && 'Expecting a network in CIDR notation',
    dest: v('dest') !== '' && !cidrOk(v('dest'), v6) && 'Expecting a network in CIDR notation',
    ipproto:
      v('ipproto') !== '' &&
      !(uint(v('ipproto')) && Number(v('ipproto')) <= 255) &&
      'Expecting a value between 0 and 255',
    lookup: v('lookup') !== '' && !/^\S+$/.test(v('lookup')) && 'Expecting a table number or name',
    goto: v('goto') !== '' && !uint(v('goto')) && 'Expecting a non-negative number',
    sport: v('sport') !== '' && !isPortRange(v('sport')) && 'Expecting a port or range',
    dport: v('dport') !== '' && !isPortRange(v('dport')) && 'Expecting a port or range',
    tos: v('tos') !== '' && !uint(v('tos')) && 'Expecting a non-negative number',
    suppress_prefixlength:
      v('suppress_prefixlength') !== '' &&
      !(uint(v('suppress_prefixlength')) && Number(v('suppress_prefixlength')) <= maxPrefix) &&
      `Expecting a prefix length between 0 and ${maxPrefix}`,
  };
  const invalid = Object.values(errors).some(Boolean);
  return (
    <Modal
      title={editorTitle(`IPv${v6 ? 6 : 4} rule`, props.s, props.clone)}
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={invalid}
          save={() => stage(v6 ? 'rule6' : 'rule', props.s, props.clone, d.draft)}
        />
      }
    >
      <TabbedFields
        errors={errors}
        advancedKeys={['lookup', 'goto', 'mark', 'sport', 'dport', 'tos', 'uidrange', 'suppress_prefixlength']}
        general={
          <>
            <Text
              label="Priority"
              value={v('priority')}
              onInput={(x) => d.set('priority', x)}
              error={errors.priority}
              placeholder="30000"
              hint="Lower numbers go first"
            />
            <Select
              label="Rule type"
              value={v('action')}
              onChange={(x) => d.set('action', x)}
              options={[['', 'unicast'], ...RULE_ACTIONS.map((a): [string, string] => [a, a])]}
            />
            <Select label="Incoming interface" value={v('in')} onChange={(x) => d.set('in', x)} options={ifaceOpts} />
            <Text
              label="Source"
              value={v('src')}
              onInput={(x) => d.set('src', x)}
              error={errors.src}
              placeholder={v6 ? '::/0' : '0.0.0.0/0'}
              mono
            />
            <Text
              label="IP protocol"
              value={v('ipproto')}
              onInput={(x) => d.set('ipproto', x)}
              error={errors.ipproto}
              list="rule-ipproto"
              hint={IP_PROTOCOLS.find(([n]) => String(n) === v('ipproto'))?.[1]}
            />
            <datalist id="rule-ipproto">
              {IP_PROTOCOLS.map(([n, name]) => (
                <option key={n} value={String(n)}>
                  {name}
                </option>
              ))}
            </datalist>
            <Select label="Outgoing interface" value={v('out')} onChange={(x) => d.set('out', x)} options={ifaceOpts} />
            <Text
              label="Destination"
              value={v('dest')}
              onInput={(x) => d.set('dest', x)}
              error={errors.dest}
              placeholder={v6 ? '::/0' : '0.0.0.0/0'}
              mono
            />
          </>
        }
        advanced={
          <>
            <TableField
              label="Table"
              value={v('lookup')}
              onInput={(x) => d.set('lookup', x)}
              tables={props.tables}
              hint={TABLE_HINT}
            />
            <Text
              label="Jump to rule"
              value={v('goto')}
              onInput={(x) => d.set('goto', x)}
              error={errors.goto}
              placeholder="80000"
              hint="Priority of the rule to continue with"
            />
            <Text
              label="Firewall mark"
              value={v('mark')}
              onInput={(x) => d.set('mark', x)}
              placeholder="0x1/0xf"
              hint="Mark and optional mask, e.g. 0xFF or 0x0/0x1"
              mono
            />
            <Text
              label="Source port"
              value={v('sport')}
              onInput={(x) => d.set('sport', x)}
              error={errors.sport}
              placeholder="0-65535"
            />
            <Text
              label="Destination port"
              value={v('dport')}
              onInput={(x) => d.set('dport', x)}
              error={errors.dport}
              placeholder="0-65535"
            />
            <Text
              label="Type of service"
              value={v('tos')}
              onInput={(x) => d.set('tos', x)}
              error={errors.tos}
              placeholder="10"
            />
            <Text
              label="User identifier"
              value={v('uidrange')}
              onInput={(x) => d.set('uidrange', x)}
              placeholder="1000-1005"
              hint="A UID or an inclusive range"
            />
            <Text
              label="Prefix suppressor"
              value={v('suppress_prefixlength')}
              onInput={(x) => d.set('suppress_prefixlength', x)}
              error={errors.suppress_prefixlength}
              placeholder={v6 ? '64' : '24'}
              hint="Ignore routing decisions with a prefix this short or shorter, e.g. the default route"
            />
            <Check label="Invert match" checked={d.flag('invert')} onChange={(x) => d.setFlag('invert', x)} />
            <Check label="Disable" checked={d.flag('disabled')} onChange={(x) => d.setFlag('disabled', x)} />
          </>
        }
      />
    </Modal>
  );
}
