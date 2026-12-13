import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { intToIp4 } from '../../lib/net';
import { sortInterfaces } from '../../lib/order';
import * as uci from '../../lib/uci';
import { bool, opt, options, type Section } from '../../lib/uci';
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
  Select,
  Table,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { useDhcp } from './data';
import { ifaceSubnet } from './model';

const V6_MODES: [string, string][] = [
  ['', 'disabled'],
  ['server', 'server'],
  ['relay', 'relay'],
  ['hybrid', 'hybrid'],
];

export function Pools() {
  const x = useDhcp();
  const [editing, setEditing] = useState<{ s?: Section; iface: string }>();
  const sections = sortInterfaces(
    x.dhcp.filter((s) => s['.type'] === 'dhcp'),
    (s) => opt(s, 'interface') ?? s['.name'],
    x.network,
    x.firewall,
  );
  const withoutPool = sortInterfaces(
    x.network.filter(
      (n) =>
        n['.type'] === 'interface' &&
        opt(n, 'proto') === 'static' &&
        n['.name'] !== 'loopback' &&
        !sections.some((s) => (opt(s, 'interface') ?? s['.name']) === n['.name']),
    ),
    (n) => n['.name'],
    x.network,
    x.firewall,
  );

  return (
    <Page
      title="DHCP pools"
      actions={
        withoutPool.length > 0 && (
          <select
            style={{ width: 'auto' }}
            value=""
            onChange={(e) => setEditing({ iface: e.currentTarget.value })}
            aria-label="Add pool for interface"
          >
            <option value="">Add pool for…</option>
            {withoutPool.map((n) => (
              <option key={n['.name']} value={n['.name']}>
                {n['.name']}
              </option>
            ))}
          </select>
        )
      }
    >
      <ErrorBox error={x.error} />
      <Card>
        {!x.ready ? (
          <Loading lines={4} />
        ) : (
          <Table
            rows={sections}
            rowKey={(s) => s['.name']}
            columns={[
              { key: 'if', label: 'Interface', render: (s) => <b>{opt(s, 'interface') ?? s['.name']}</b> },
              {
                key: 'st',
                label: 'DHCPv4',
                render: (s) =>
                  bool(s, 'ignore') ? <Badge>off</Badge> : <Badge tone="ok">{opt(s, 'dhcpv4') ?? 'server'}</Badge>,
              },
              {
                key: 'range',
                label: 'Address range',
                render: (s) => {
                  const p = x.pools.find((pp) => pp.section === s);
                  return p ? (
                    <code>
                      {intToIp4(p.start)} – {intToIp4(p.end)}
                    </code>
                  ) : (
                    <span class="muted">no static IPv4 subnet</span>
                  );
                },
              },
              { key: 'size', label: 'Size', render: (s) => opt(s, 'limit') ?? '150' },
              { key: 'lt', label: 'Lease time', render: (s) => opt(s, 'leasetime') ?? '12h' },
              {
                key: 'v6',
                label: 'DHCPv6 / RA',
                render: (s) => `${opt(s, 'dhcpv6') ?? 'disabled'} / ${opt(s, 'ra') ?? 'disabled'}`,
              },
              {
                key: 'used',
                label: 'Clients',
                render: (s) => x.clients.filter((c) => c.pool?.section === s && c.kind !== 'unknown').length,
              },
              {
                key: 'act',
                label: '',
                class: 'actions',
                render: (s) => (
                  <Button small onClick={() => setEditing({ s, iface: opt(s, 'interface') ?? s['.name'] })}>
                    Edit
                  </Button>
                ),
              },
            ]}
          />
        )}
      </Card>
      {editing && (
        <PoolEditor s={editing.s} iface={editing.iface} network={x.network} onClose={() => setEditing(undefined)} />
      )}
    </Page>
  );
}

function PoolEditor(props: { s?: Section; iface: string; network: Section[]; onClose: () => void }) {
  const d = useDraft(
    props.s ? options(props.s) : { interface: props.iface, start: '100', limit: '150', leasetime: '12h' },
  );
  const sn = ifaceSubnet(props.network.find((n) => n['.name'] === props.iface));
  const start = Number(d.str('start') || 100);
  const limit = Number(d.str('limit') || 150);
  const size = sn ? sn.net.broadcast - sn.net.network - 1 : 0;
  const errors = {
    start: !(start > 0 && start < size) && `Must be between 1 and ${size - 1}`,
    limit: !(limit > 0) && 'Must be positive',
  };
  const overflow = sn && start + limit - 1 > size;
  const invalid = Object.values(errors).some(Boolean);

  return (
    <Modal
      title={`DHCP pool · ${props.iface}`}
      onClose={props.onClose}
      footer={
        <>
          {props.s && (
            <AsyncButton
              kind="danger"
              onClick={() =>
                confirm('Delete this DHCP pool?')
                  ? attempt(async () => {
                      if (props.s) await uci.remove('dhcp', props.s['.name']);
                      props.onClose();
                    })
                  : Promise.resolve()
              }
            >
              Delete pool
            </AsyncButton>
          )}
          <span class="grow" />
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton
            kind="primary"
            disabled={invalid}
            onClick={() =>
              attempt(async () => {
                const sec = props.s?.['.name'] ?? (await uci.add('dhcp', 'dhcp', {}, props.iface));
                await uci.saveDiff('dhcp', sec, props.s ? options(props.s) : {}, d.draft);
                props.onClose();
              }, 'Changes staged')
            }
          >
            Save
          </AsyncButton>
        </>
      }
    >
      <Check
        label="Disable DHCPv4 on this interface"
        checked={d.flag('ignore')}
        onChange={(v) => d.setFlag('ignore', v)}
      />
      <Text label="Start offset" value={d.str('start')} onInput={(v) => d.set('start', v)} error={errors.start} />
      <Text label="Pool size" value={d.str('limit')} onInput={(v) => d.set('limit', v)} error={errors.limit} />
      {sn && (
        <div class={overflow ? 'warnbox' : 'note'}>
          Range {intToIp4(sn.net.network + start)} –{' '}
          {intToIp4(Math.min(sn.net.network + start + limit - 1, sn.net.broadcast - 1))}
          {overflow && ' — exceeds the subnet and will be truncated'}
        </div>
      )}
      <Text
        label="Lease time"
        value={d.str('leasetime')}
        onInput={(v) => d.set('leasetime', v)}
        hint="e.g. 12h, 30m, 7d, infinite"
      />
      <Check
        label="Force (serve even if another DHCP server is detected)"
        checked={d.flag('force')}
        onChange={(v) => d.setFlag('force', v)}
      />
      <Select label="DHCPv6 service" value={d.str('dhcpv6')} onChange={(v) => d.set('dhcpv6', v)} options={V6_MODES} />
      <Select label="Router advertisement" value={d.str('ra')} onChange={(v) => d.set('ra', v)} options={V6_MODES} />
      <ListInput
        label="DHCP options"
        values={d.arr('dhcp_option')}
        onChange={(v) => d.set('dhcp_option', v)}
        placeholder="6,1.1.1.1"
        validate={(v) => /^(option6?:|tag:)?[\w-]+,/.test(v)}
        hint={
          <>
            Code,value pairs, e.g. <code>6,1.1.1.1,9.9.9.9</code> (DNS servers) or <code>3,192.168.1.2</code> (gateway).
          </>
        }
      />
    </Modal>
  );
}
