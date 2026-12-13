import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { bytes, duration } from '../../lib/format';
import { useConfigs, useData } from '../../lib/hooks';
import { sortInterfaces } from '../../lib/order';
import { call } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt, type Section } from '../../lib/uci';
import { assignZone, zoneOf } from '../../lib/zones';
import { AsyncButton, Badge, Button, Card, Dot, ErrorBox, Facts, ListItem, Loading, Page } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { ZoneBadge } from '../../ui/ZoneBadge';
import { InterfaceEditor } from './InterfaceEditor';
import { dhcpOf, PROTOS } from './model';

export function Interfaces() {
  const cfg = useConfigs('network', 'firewall', 'dhcp');
  const live = useData(
    async () => {
      const [ifaces, devices] = await Promise.all([dev.interfaces(), dev.devices()]);
      return { ifaces, devices };
    },
    [],
    5000,
  );
  const [editing, setEditing] = useState<Section | 'new'>();

  const c = cfg.data;
  const ifaces = c
    ? sortInterfaces(
        c.network.filter((s) => s['.type'] === 'interface' && s['.name'] !== 'loopback'),
        (s) => s['.name'],
        c.network,
        c.firewall,
      )
    : [];
  const deviceNames = [
    ...new Set([
      ...Object.keys(live.data?.devices ?? {}).filter((n) => n !== 'lo'),
      ...(c?.network.filter((s) => s['.type'] === 'device').map((s) => opt(s, 'name') ?? '') ?? []),
    ]),
  ]
    .filter(Boolean)
    .sort();

  const remove = (s: Section) => {
    if (!c || !confirm(`Delete interface "${s['.name']}"? Its firewall zone membership and DHCP pool are removed too.`))
      return Promise.resolve();
    return attempt(async () => {
      await assignZone(c.firewall, s['.name'], '');
      const dhcp = dhcpOf(c.dhcp, s['.name']);
      if (dhcp) await uci.remove('dhcp', dhcp['.name']);
      await uci.remove('network', s['.name']);
    }, 'Interface deleted (staged)');
  };

  const ifaceCall = (name: string, ...methods: ('up' | 'down')[]) =>
    attempt(
      async () => {
        for (const m of methods) await call(`network.interface.${name}`, m);
        live.reload();
      },
      `${name}: ${methods.at(-1) === 'up' ? 'restarted' : 'stopped'}`,
    );

  return (
    <Page
      title="Interfaces"
      actions={
        <Button kind="primary" onClick={() => setEditing('new')}>
          Add interface
        </Button>
      }
    >
      <ErrorBox error={cfg.error ?? live.error} />
      {!c ? (
        <Loading lines={6} />
      ) : (
        <Card>
          <div class="list">
            {ifaces.map((s) => {
              const st = live.data?.ifaces.find((i) => i.interface === s['.name']);
              const l3 = st?.l3_device ? live.data?.devices[st.l3_device] : undefined;
              const dhcp = dhcpOf(c.dhcp, s['.name']);
              const v4 = dev.ipv4(st);
              const v6 = dev.ipv6(st);
              return (
                <ListItem
                  key={s['.name']}
                  class={uci.bool(s, 'disabled') ? 'disabled' : ''}
                  head={
                    <>
                      <span class="row">
                        <Dot on={!!st?.up} />
                        <b>{s['.name']}</b>
                        <ZoneBadge name={opt(zoneOf(c.firewall, s['.name']), 'name')} />
                      </span>
                      <span class="muted small">
                        {PROTOS.find(([p]) => p === opt(s, 'proto'))?.[1] ?? opt(s, 'proto')} ·{' '}
                        {st?.l3_device ?? opt(s, 'device') ?? 'no device'}
                      </span>
                    </>
                  }
                  actions={
                    <>
                      <Button small onClick={() => setEditing(s)}>
                        Edit
                      </Button>
                      <AsyncButton small onClick={() => ifaceCall(s['.name'], 'down', 'up')}>
                        Restart
                      </AsyncButton>
                      <AsyncButton small disabled={!st?.up} onClick={() => ifaceCall(s['.name'], 'down')}>
                        Stop
                      </AsyncButton>
                      <AsyncButton small kind="danger" onClick={() => remove(s)}>
                        Delete
                      </AsyncButton>
                    </>
                  }
                >
                  <code>{[...v4, ...v6].join('  ·  ') || 'no address'}</code>
                  <Facts
                    items={[
                      [
                        'Status',
                        st?.up ? (
                          `up ${duration(st.uptime ?? 0)}`
                        ) : uci.bool(s, 'disabled') ? (
                          <Badge>disabled</Badge>
                        ) : (
                          <Badge tone="bad">down</Badge>
                        ),
                      ],
                      !!dev.gateway(st) && ['Gateway', <code>{dev.gateway(st)}</code>],
                      [
                        'Traffic',
                        l3?.statistics ? `↓ ${bytes(l3.statistics.rx_bytes)} ↑ ${bytes(l3.statistics.tx_bytes)}` : '—',
                      ],
                      [
                        'DHCP',
                        dhcp && !uci.bool(dhcp, 'ignore')
                          ? `${opt(dhcp, 'limit') ?? '150'} addresses, ${opt(dhcp, 'leasetime') ?? '12h'}`
                          : 'off',
                      ],
                    ]}
                  />
                </ListItem>
              );
            })}
          </div>
        </Card>
      )}
      {editing && c && (
        <InterfaceEditor
          section={editing === 'new' ? undefined : editing}
          network={c.network}
          firewall={c.firewall}
          dhcp={c.dhcp}
          deviceNames={deviceNames}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}
