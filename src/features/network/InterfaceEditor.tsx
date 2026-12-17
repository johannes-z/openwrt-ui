import { useState } from 'preact/hooks';
import { protocolProvider } from '../../addins/catalog';
import { installedAddins } from '../../addins/registry';
import * as dev from '../../lib/device';
import { useDraft } from '../../lib/draft';
import type { Features } from '../../lib/features';
import { useData } from '../../lib/hooks';
import { parseCidr4, prefixToMask } from '../../lib/net';
import { exec, RpcError, UBUS_PERMISSION_DENIED } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import { assignZone, zoneOf, zones } from '../../lib/zones';
import { Button, Check, ErrorBox, Facts, Loading, Modal, SaveFooter, Select, Tabs, Text } from '../../ui/kit';
import { AdvancedOptions, advancedErrors, dnsShown } from './AdvancedOptions';
import { type DhcpContext, DhcpServer, dhcpErrors, hasErrors } from './DhcpServer';
import {
  dnsNeedsPeerdnsOff,
  hasPeerdns,
  hasSourcefilter,
  ifaceErrors,
  ip6Prefixes,
  isDeviceName,
  prefixClasses,
  type ProtoHandlers,
} from './iface';
import { roles } from '../dhcp/daemons';
import { dhcpOf, isValidIfaceName } from './model';
import { protoKeys, protoLabel } from './protocol';
import { isVirtual, loadedProtocol, loadProtocol, protocolInfo } from './protocols';
import { initialAddrs, StaticAddress, staticErrors } from './StaticAddress';

export type EditorTab = 'general' | 'advanced' | 'firewall' | 'dhcp';

export interface EditorEnv {
  network: Section[];
  firewall: Section[];
  dhcp: Section[];
  system: Section[];
  dump: dev.IfaceStatus[];
  devices: Record<string, dev.DevStatus>;
  handlers: ProtoHandlers;
  features: Features;
  rtTables: [number, string][];
}

type DhcpMode = 'none' | 'existing' | 'new' | 'remove';

// The L3 device's IPv6 MTU and hop limit, LuCI's placeholders for RA MTU and hop limit; read-only users may not read them.
async function ipv6Conf(device: string | undefined) {
  if (!device) return {};
  const read = async (key: string) => {
    try {
      const r = await exec('/bin/cat', [`/proc/sys/net/ipv6/conf/${device}/${key}`]);
      return r.code === 0 ? r.stdout.trim() : undefined;
    } catch (e) {
      if (e instanceof RpcError && e.code === UBUS_PERMISSION_DENIED) return undefined;
      throw e;
    }
  };
  const [mtu, hoplimit] = await Promise.all([read('mtu'), read('hop_limit')]);
  return { mtu, hoplimit };
}

export function InterfaceEditor(props: { section?: Section; env: EditorEnv; tab?: EditorTab; onClose: () => void }) {
  const { env } = props;
  const s = props.section;
  const isNew = !s;
  const initialProto = s ? (opt(s, 'proto') ?? 'none') : 'static';
  const d = useDraft(s ? options(s) : { proto: 'static' });
  const [name, setName] = useState(s?.['.name'] ?? '');
  const [tab, setTab] = useState<EditorTab>(props.tab ?? 'general');
  const [addrs, setAddrs] = useState(initialAddrs(s));
  const zoneBefore = s ? (opt(zoneOf(env.firewall, s['.name']), 'name') ?? '') : '';
  const [zone, setZone] = useState(zoneBefore);
  const dhcpSec = s ? dhcpOf(env.dhcp, s['.name']) : undefined;
  const dh = useDraft(dhcpSec ? options(dhcpSec) : {});
  const [dhcpMode, setDhcpMode] = useState<DhcpMode>(dhcpSec ? 'existing' : 'none');

  const id = s?.['.name'] ?? name;
  const proto = d.str('proto') || 'none';
  // Re-renders once the protocol's family has loaded.
  const loading = useData(() => loadProtocol(proto), [proto]);
  const def = loadedProtocol(proto);
  const info = protocolInfo(proto);
  const defLoading = info !== undefined && !def;
  const provider = info ? undefined : protocolProvider(proto);
  const handler = env.handlers[proto];
  const virtual = handler?.noDevice ?? info?.virtual ?? false;
  const peerdns = def?.peerdns ?? hasPeerdns(proto);
  const daemons = roles(env.features, env.dhcp);
  const status = env.dump.find((x) => x.interface === id);
  const conf = useData(() => ipv6Conf(status?.l3_device), [status?.l3_device]);

  const devices = [
    ...new Set([
      ...Object.keys(env.devices).filter((n) => n !== 'lo'),
      ...env.network.filter((x) => x['.type'] === 'device').map((x) => opt(x, 'name') ?? ''),
    ]),
  ]
    .filter(Boolean)
    .sort();
  const aliases = env.network
    .filter((x) => x['.type'] === 'interface' && x['.name'] !== id && x['.name'] !== 'loopback')
    .map((x) => `@${x['.name']}`);
  const wans = env.dump.filter((x) => x.interface !== id && dev.gateway(x));
  const [onlyWan] = wans;
  const wanGateway = wans.length === 1 && onlyWan ? `${dev.gateway(onlyWan) ?? ''} (${onlyWan.interface})` : undefined;

  const ntp = env.system.find((x) => x['.type'] === 'timeserver');
  const showDns = dnsShown(d, peerdns && dnsNeedsPeerdnsOff(proto));
  const staticErr = staticErrors(d, addrs);
  const generalErrors = {
    name:
      isNew &&
      (!isValidIfaceName(name)
        ? 'Use 1–15 letters, digits or underscores'
        : env.network.some((x) => x['.name'] === name) && 'Name already in use'),
    device: !virtual && d.str('device') !== '' && !isDeviceName(d.str('device')) && 'Invalid device name',
    ...(proto === 'static' ? staticErr : {}),
  };
  const protoErrors = Object.entries(def?.validate?.(d) ?? {}).filter(
    (e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '',
  );
  const advErrors = advancedErrors(d, showDns);
  const dhcpCtx: DhcpContext = {
    proto,
    iface: id,
    dhcp: env.dhcp,
    daemons,
    addrs,
    ntpSuggestions: [
      ...new Set([
        ...list(ntp, 'server'),
        // Own addresses only help clients when this router runs an NTP server.
        ...(uci.bool(ntp, 'enable_server')
          ? env.dump.flatMap((x) => [...dev.ipv4(x), ...dev.ipv6(x)].map((a) => a.split('/')[0] ?? ''))
          : []),
      ]),
    ].filter(Boolean),
    raMtu: conf.data?.mtu,
    raHoplimit: conf.data?.hoplimit,
  };
  const dhcpActive = dhcpMode === 'existing' || dhcpMode === 'new';
  const dhcpErr = dhcpErrors(dh, dhcpCtx);
  const bad = {
    general: hasErrors(generalErrors),
    advanced: hasErrors(advErrors),
    dhcp: dhcpActive && Object.values(dhcpErr).some(hasErrors),
    proto: protoErrors.length > 0,
  };
  const invalid = defLoading || Object.values(bad).some(Boolean);
  const problems = [
    ...protoErrors.map(([k, m]) => `${k}: ${m}`),
    ...(['general', 'advanced', 'dhcp'] as const)
      .filter((t) => bad[t] && t !== tab)
      .map((t) => `Fix the errors on the ${t === 'dhcp' ? 'DHCP server' : t} tab.`),
  ];

  const setupDhcp = () => {
    dh.set('interface', id);
    if (proto === 'static') {
      dh.set('leasetime', '12h');
      dh.set('dhcpv4', 'server');
    } else dh.set('ignore', '1');
    setDhcpMode('new');
  };

  const save = async () => {
    const after = { ...d.draft };
    if (proto !== initialProto) {
      const [keep, old] = await Promise.all([protoKeys(proto), protoKeys(initialProto)]);
      // The device selector of a non-virtual protocol shows "device", so the user decides it there.
      for (const k of old) if (!keep.includes(k) && (k !== 'device' || virtual)) after[k] = '';
      if (!peerdns) after.peerdns = '';
      if (!hasSourcefilter(proto)) after.sourcefilter = '';
      // Modem, external and batman VLAN protocols keep "device" as their own option.
      if (virtual && !keep.includes('device')) after.device = '';
    }
    // Rewriting unchanged addresses would turn a CIDR ipaddr into ipaddr + netmask.
    if (proto === 'static' && JSON.stringify(addrs) !== JSON.stringify(initialAddrs(s))) {
      const parsed = addrs.map((a) => parseCidr4(a)).filter((c) => c !== undefined);
      const [only] = parsed;
      if (parsed.length === 1 && only) {
        after.ipaddr = only.ip;
        after.netmask = prefixToMask(only.prefix);
      } else {
        after.ipaddr = parsed.map((c) => `${c.ip}/${c.prefix}`);
        after.netmask = '';
      }
    }
    if (isNew) await uci.add('network', 'interface', {}, id);
    await uci.saveDiff('network', id, s ? options(s) : {}, after);
    if (zone !== zoneBefore) await assignZone(env.firewall, id, zone);
    if (dhcpMode === 'remove' && dhcpSec) await uci.remove('dhcp', dhcpSec['.name']);
    else if (dhcpMode === 'existing' && dhcpSec)
      await uci.saveDiff('dhcp', dhcpSec['.name'], options(dhcpSec), dh.draft);
    else if (dhcpMode === 'new') {
      // A section named after the interface would retype an existing section of that name, e.g. a dnsmasq instance.
      const taken = env.dhcp.some((x) => x['.name'] === id);
      await uci.add('dhcp', 'dhcp', { ...dh.draft, interface: id }, taken ? undefined : id);
    }
  };

  const tabLabel = (t: EditorTab, l: string, err: boolean): [EditorTab, string] => [t, err ? `${l} (invalid)` : l];
  const hasFirewall = env.features.firewall || env.features.firewall4;
  // bonding is configured as a device; an existing bonding interface keeps its protocol.
  const handlerNames = Object.keys(env.handlers)
    .filter((p) => p !== 'bonding' || p === initialProto)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const pd = ip6Prefixes(status);
  const errs = ifaceErrors(status);

  return (
    <Modal
      title={isNew ? 'Add interface' : `Interface ${id}`}
      wide
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={save} />}
    >
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          tabLabel('general', 'General', bad.general),
          tabLabel('advanced', 'Advanced', bad.advanced),
          ...(hasFirewall ? [tabLabel('firewall', 'Firewall', false)] : []),
          ...(daemons.dnsmasq || daemons.odhcpd ? [tabLabel('dhcp', 'DHCP server', bad.dhcp)] : []),
        ]}
      />
      {tab === 'general' && (
        <>
          {isNew && (
            <Text
              label="Name"
              value={name}
              onInput={setName}
              error={name !== '' && generalErrors.name}
              placeholder="e.g. iot"
            />
          )}
          <Text
            label="Description"
            value={d.str('description')}
            onInput={(v) => d.set('description', v)}
            placeholder="optional"
          />
          {status && (
            <Facts
              items={[
                ['Device', <code>{status.l3_device ?? status.device ?? 'not present'}</code>],
                ['Status', status.up ? 'up' : 'down'],
                ['Addresses', <code>{[...dev.ipv4(status), ...dev.ipv6(status)].join('  ·  ') || 'none'}</code>],
                pd.length > 0 && ['IPv6-PD', <code>{pd.join(', ')}</code>],
                errs.length > 0 && ['Error', errs.join('; ')],
              ]}
            />
          )}
          <Select
            label="Protocol"
            value={proto}
            onChange={(v) => d.set('proto', v)}
            options={handlerNames.map((p): [string, string] => [p, protoLabel(p)])}
            hint={
              proto !== initialProto && !isNew
                ? `Saving switches from ${protoLabel(initialProto)}; its protocol options are removed.`
                : undefined
            }
          />
          {!handler && (
            <div class="warnbox">
              The router has no handler for protocol "{proto}". Install its package under{' '}
              <a href="#/system/software">System → Software</a>.
            </div>
          )}
          {!virtual && (
            <>
              <datalist id="iface-devices">
                {[...devices, ...aliases].map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              <Text
                label="Device"
                value={d.str('device')}
                onInput={(v) => d.set('device', v)}
                list="iface-devices"
                placeholder="none (e.g. Wi-Fi only)"
                error={generalErrors.device}
                hint="A device name, a custom name, or @interface to stack on another interface. Wi-Fi networks attach themselves from the Wi-Fi settings."
              />
            </>
          )}
          <Check
            label="Disable this interface"
            checked={d.flag('disabled')}
            onChange={(v) => d.setFlag('disabled', v)}
          />
          <Check label="Bring up on boot" checked={d.flag('auto', true)} onChange={(v) => d.setFlag('auto', v, true)} />
          {proto === 'static' && (
            <StaticAddress d={d} addrs={addrs} setAddrs={setAddrs} errors={staticErr} wanGateway={wanGateway} />
          )}
          {defLoading ? (
            <Loading />
          ) : (
            def?.General && <def.General d={d} iface={id} network={env.network} virtual={isVirtual} />
          )}
          {provider && <AddinMissing title={provider.title} id={provider.id} proto={proto} />}
          {!def && !defLoading && !provider && proto !== 'static' && proto !== 'none' && (
            <div class="note">
              There is no form for protocol "{proto}". Edit its options in the <a href="#/system/uci">UCI editor</a>{' '}
              (config network, section {id || 'of this interface'}).
            </div>
          )}
        </>
      )}
      {tab === 'advanced' && (
        <>
          {defLoading ? (
            <Loading />
          ) : (
            def?.Advanced && <def.Advanced d={d} iface={id} network={env.network} virtual={isVirtual} />
          )}
          <AdvancedOptions
            d={d}
            proto={proto}
            peerdns={peerdns}
            dnsNeedsPeerdnsOff={peerdns && dnsNeedsPeerdnsOff(proto)}
            mptcp={env.features.mptcp}
            rtTables={env.rtTables}
            prefixClasses={prefixClasses(env.dump)}
            errors={advErrors}
          />
        </>
      )}
      {tab === 'firewall' && (
        <>
          <Select
            label="Firewall zone"
            value={zone}
            onChange={setZone}
            options={[
              ['', '— unassigned —'],
              ...zones(env.firewall).map((z): [string, string] => [opt(z, 'name') ?? '', opt(z, 'name') ?? '']),
            ]}
            hint="Zones decide which traffic may enter and leave this interface. Manage them under Firewall → Zones."
          />
          {zone === '' && (
            <div class="warnbox">Traffic on unassigned interfaces is handled by the default policies only.</div>
          )}
        </>
      )}
      {tab === 'dhcp' &&
        (dhcpActive ? (
          <>
            <DhcpServer dh={dh} ctx={dhcpCtx} errors={dhcpErr} />
            <div class="row">
              <span class="grow" />
              <Button small kind="danger" onClick={() => setDhcpMode(dhcpMode === 'new' ? 'none' : 'remove')}>
                Remove DHCP server
              </Button>
            </div>
          </>
        ) : dhcpMode === 'remove' ? (
          <div class="warnbox row">
            <span class="grow">The DHCP server configuration of this interface is removed on save.</span>
            <Button small onClick={() => setDhcpMode('existing')}>
              Undo
            </Button>
          </div>
        ) : (
          <div class="row">
            <span class="grow muted">No DHCP server configured for this interface.</span>
            <Button small kind="primary" onClick={setupDhcp}>
              Set up DHCP server
            </Button>
          </div>
        ))}
      <ErrorBox error={problems.length ? problems.join(' ') : undefined} />
      <ErrorBox error={conf.error} />
      <ErrorBox error={loading.error} />
    </Modal>
  );
}

// The router has the protocol, but its form comes with an add-in that is not installed or failed to load.
function AddinMissing(props: { id: string; title: string; proto: string }) {
  const status = installedAddins().addins.find((a) => a.id === props.id);
  return (
    <div class="note">
      The form for protocol "{props.proto}" is provided by the {props.title} add-in, which{' '}
      {status?.state === 'failed' ? `is installed but was not loaded: ${status.error}` : 'is not installed'}. Manage it
      under <a href="#/system/addins">System → Add-ins</a>, or edit the options in the{' '}
      <a href="#/system/uci">UCI editor</a>.
    </div>
  );
}
