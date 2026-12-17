import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { features } from '../../lib/features';
import { bytes, duration, plural } from '../../lib/format';
import { useConfigs, useData, useRoute } from '../../lib/hooks';
import { sortedInterfaces } from '../../lib/order';
import { call, readFile, RpcError, UBUS_NOT_FOUND } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt, type Section } from '../../lib/uci';
import { assignZone, zoneOf } from '../../lib/zones';
import { AsyncButton, Badge, Button, Card, Dot, ErrorBox, Facts, ListItem, Loading, Page } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { ZoneBadge } from '../../ui/ZoneBadge';
import { GlobalsEditor } from './Globals';
import {
  deleteInterfaceSteps,
  dhcpService,
  ifaceDescription,
  ifaceErrors,
  ip6Prefixes,
  legacyMigration,
  parseRtTables,
  pendingChanges,
  protoHandlers,
} from './iface';
import { type EditorTab, InterfaceEditor } from './InterfaceEditor';
import { roles } from '../dhcp/daemons';
import { dhcpOf } from './model';
import { protoLabel } from './protocol';
import { loadProtocol } from './protocols';

const EDITOR_TABS: EditorTab[] = ['general', 'advanced', 'firewall', 'dhcp'];

const close = () => {
  location.hash = '#/network/interfaces';
};

const editInterfaceHref = (name: string, tab?: EditorTab) =>
  `#/network/interfaces?edit=${encodeURIComponent(name)}${tab ? `&tab=${tab}` : ''}`;

export function Interfaces() {
  const cfg = useConfigs('network', 'firewall', 'dhcp', 'system');
  const live = useData(
    async () => {
      const [dump, devices, changes] = await Promise.all([dev.interfaces(), dev.devices(), uci.changes()]);
      return { dump, devices, changes };
    },
    [],
    5000,
  );
  const aux = useData(async () => {
    const f = await features();
    const [handlers, rt] = await Promise.all([protoHandlers(f), readFile('/etc/iproute2/rt_tables')]);
    return { features: f, handlers, rtTables: parseRtTables(rt) };
  });
  const { params } = useRoute();
  const [adding, setAdding] = useState(false);
  const [globals, setGlobals] = useState(false);

  const c = cfg.data;
  const l = live.data;
  const a = aux.data;
  const configured = c ? sortedInterfaces(c.network, c.firewall) : [];
  const dynamic = (l?.dump ?? []).filter(
    (st) => st.interface !== 'loopback' && !configured.some((s) => s['.name'] === st.interface),
  );
  const migration = c ? legacyMigration(c.network) : [];
  const editName = params.get('edit');
  const editing = editName ? configured.find((s) => s['.name'] === editName) : undefined;
  const tabParam = params.get('tab');
  const editTab = EDITOR_TABS.find((t) => t === tabParam);

  const remove = (s: Section) => {
    const name = s['.name'];
    if (
      !c ||
      !confirm(
        `Delete interface "${name}"? Its DHCP server, routes, rules, firewall zone membership and Wi-Fi network references are removed too.`,
      )
    )
      return Promise.resolve();
    return attempt(async () => {
      const wireless = await uci.load('wireless').catch((e: unknown) => {
        // Routers without Wi-Fi have no wireless config.
        if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return [];
        throw e;
      });
      await (await loadProtocol(opt(s, 'proto') ?? ''))?.onDelete?.(name);
      await assignZone(c.firewall, name, '');
      for (const step of deleteInterfaceSteps(name, { network: c.network, dhcp: c.dhcp, wireless }))
        if (step.op === 'remove') await uci.remove(step.config, step.section);
        else await uci.set(step.config, step.section, step.values);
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

  const migrate = () =>
    attempt(async () => {
      for (const step of migration)
        if (step.op === 'add') await uci.add('network', step.type, step.values);
        else await uci.set('network', step.section, step.values);
    }, 'Configuration migrated (staged); apply it to restart the network');

  const card = (name: string, s: Section | undefined, st: dev.IfaceStatus | undefined) => {
    const mainDev = st?.l3_device ?? (opt(s, 'proto') === 'pppoe' ? `pppoe-${name}` : (opt(s, 'device') ?? st?.device));
    const ds = mainDev ? l?.devices[mainDev] : undefined;
    const dhcp = c && dhcpOf(c.dhcp, name);
    const pending = l ? pendingChanges(l.changes, name) : 0;
    const proto = (s ? opt(s, 'proto') : st?.proto) ?? 'none';
    const unsupported = !!s && !!a && !a.handlers[proto];
    const desc = s && c ? ifaceDescription(c.network, s) : undefined;
    const isDynamic = !s;
    const zone = (s && c ? opt(zoneOf(c.firewall, name), 'name') : undefined) ?? st?.data?.zone;
    const errors = ifaceErrors(st);
    const pd = ip6Prefixes(st);
    return (
      <ListItem
        key={name}
        class={s && uci.bool(s, 'disabled') ? 'disabled' : ''}
        head={
          <>
            <span class="row">
              <Dot on={!!st?.up && ds?.carrier !== false} />
              <b>{name}</b>
              <ZoneBadge name={zone} />
            </span>
            {desc && <span class="small">{desc}</span>}
            <span class="muted small">
              {isDynamic ? 'Virtual dynamic interface · ' : ''}
              {protoLabel(proto)} · {mainDev ?? 'no device'}
            </span>
          </>
        }
        actions={
          <>
            <Button small disabled={isDynamic || !a} onClick={() => (location.hash = editInterfaceHref(name))}>
              Edit
            </Button>
            <AsyncButton small disabled={isDynamic || !!st?.pending} onClick={() => ifaceCall(name, 'down', 'up')}>
              Restart
            </AsyncButton>
            <AsyncButton small disabled={isDynamic || !st?.up} onClick={() => ifaceCall(name, 'down')}>
              Stop
            </AsyncButton>
            {s && (
              <AsyncButton small kind="danger" onClick={() => remove(s)}>
                Delete
              </AsyncButton>
            )}
          </>
        }
      >
        {unsupported ? (
          <div class="warnbox">
            Unsupported protocol type "{proto}". <a href="#/system/software">Install protocol extensions…</a>
          </div>
        ) : (
          !pending && <code>{[...dev.ipv4(st), ...dev.ipv6(st)].join('  ·  ') || 'no address'}</code>
        )}
        <Facts
          items={[
            [
              'Status',
              st?.up ? (
                `up ${duration(st.uptime ?? 0)}`
              ) : s && uci.bool(s, 'disabled') ? (
                <Badge>disabled</Badge>
              ) : (
                <Badge tone="bad">down</Badge>
              ),
            ],
            !!s && opt(s, 'auto') === '0' && ['Boot', 'not started on boot'],
            !pending && !!ds && ['Carrier', ds.carrier ? 'present' : <Badge tone="warn">absent</Badge>],
            !pending && !!ds?.macaddr && ['MAC', <code>{ds.macaddr}</code>],
            !pending && !!dev.gateway(st) && ['Gateway', <code>{dev.gateway(st)}</code>],
            !pending && pd.length > 0 && ['IPv6-PD', <code>{pd.join(', ')}</code>],
            !pending &&
              !!ds?.statistics && [
                'Traffic',
                `↓ ${bytes(ds.statistics.rx_bytes)} (${ds.statistics.rx_packets} pkts) ↑ ${bytes(ds.statistics.tx_bytes)} (${ds.statistics.tx_packets} pkts)`,
              ],
            !!s && [
              'DHCP',
              {
                v4: `${opt(dhcp, 'limit') ?? '150'} addresses, ${opt(dhcp, 'leasetime') ?? '12h'}`,
                v6: 'IPv6 only',
                off: 'off',
              }[a ? dhcpService(dhcp, proto, roles(a.features, c?.dhcp ?? [])) : 'off'],
            ],
            ...errors.map((e): [string, ComponentChildren] => ['Error', <Badge tone="bad">{e}</Badge>]),
            pending > 0 && ['Pending', <Badge tone="warn">{plural(pending, 'change')}</Badge>],
          ]}
        />
      </ListItem>
    );
  };

  return (
    <Page
      title="Interfaces"
      actions={
        <>
          <Button onClick={() => setGlobals(true)} disabled={!c || !a}>
            Global options
          </Button>
          <Button kind="primary" onClick={() => setAdding(true)} disabled={!a}>
            Add interface
          </Button>
        </>
      }
    >
      <ErrorBox error={cfg.error ?? live.error ?? aux.error} />
      {migration.length > 0 && (
        <div class="warnbox row">
          <span class="grow">
            This configuration uses the pre-21.02 format (bridges declared on interfaces, <code>ifname</code> instead of{' '}
            <code>device</code>/<code>ports</code>). Migrate it so these pages work correctly; the network restarts when
            you apply.
          </span>
          <AsyncButton kind="primary" onClick={migrate}>
            Migrate configuration
          </AsyncButton>
        </div>
      )}
      {!c ? (
        <Loading lines={6} />
      ) : (
        <Card>
          <div class="list">
            {configured.map((s) =>
              card(
                s['.name'],
                s,
                l?.dump.find((st) => st.interface === s['.name']),
              ),
            )}
            {dynamic.map((st) => card(st.interface, undefined, st))}
          </div>
        </Card>
      )}
      {c && l && a && (adding || editing) && (
        <InterfaceEditor
          key={editing?.['.name'] ?? 'new'}
          section={editing}
          tab={editTab}
          env={{ ...c, dump: l.dump, devices: l.devices, ...a }}
          onClose={() => (adding ? setAdding(false) : close())}
        />
      )}
      {globals && c && a && (
        <GlobalsEditor network={c.network} mptcp={a.features.mptcp} onClose={() => setGlobals(false)} />
      )}
    </Page>
  );
}
