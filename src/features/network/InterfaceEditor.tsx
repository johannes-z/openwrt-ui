import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { intToIp4, isIp4, isIp6, maskToPrefix, parseCidr4, prefixToMask, subnet } from '../../lib/net';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import { assignZone, zoneOf, zones } from '../../lib/zones';
import { AsyncButton, Button, Check, ErrorBox, ListInput, Modal, Select, Tabs, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { dhcpOf, isValidIfaceName, PROTOS } from './model';

const PROTO_KEYS: Record<string, string[]> = {
  static: ['ipaddr', 'netmask', 'gateway', 'broadcast', 'ip6addr', 'ip6gw'],
  dhcp: ['hostname', 'clientid', 'vendorid', 'broadcast'],
  dhcpv6: ['reqaddress', 'reqprefix'],
  pppoe: ['username', 'password', 'service', 'ac'],
};

function initialAddrs(s: Section | undefined): string[] {
  const mask = opt(s, 'netmask');
  return list(s, 'ipaddr').map((a) => (a.includes('/') || !mask ? a : `${a}/${maskToPrefix(mask) ?? 24}`));
}

export function InterfaceEditor(props: {
  section?: Section;
  network: Section[];
  firewall: Section[];
  dhcp: Section[];
  deviceNames: string[];
  onClose: () => void;
}) {
  const s = props.section;
  const isNew = !s;
  const d = useDraft(s ? options(s) : { proto: 'static' });
  const [name, setName] = useState(s?.['.name'] ?? '');
  const [tab, setTab] = useState<'general' | 'advanced' | 'firewall' | 'dhcp'>('general');
  const [addrs, setAddrs] = useState(initialAddrs(s));
  const zoneBefore = s ? (opt(zoneOf(props.firewall, s['.name']), 'name') ?? '') : '';
  const [zone, setZone] = useState(zoneBefore);
  const dhcpSec = s ? dhcpOf(props.dhcp, s['.name']) : undefined;
  const dh = useDraft(dhcpSec ? options(dhcpSec) : { start: '100', limit: '150', leasetime: '12h' });
  const [dhcpOn, setDhcpOn] = useState(dhcpSec ? !uci.bool(dhcpSec, 'ignore') : false);
  const proto = d.str('proto');

  const errors = {
    name:
      isNew &&
      (!isValidIfaceName(name)
        ? 'Use 1–15 letters, digits or underscores'
        : props.network.some((x) => x['.name'] === name)
          ? 'Name already in use'
          : false),
    addrs:
      proto === 'static' &&
      (addrs.length === 0
        ? 'At least one IPv4 address is required'
        : addrs.some((a) => !parseCidr4(a)) && 'Use the form 192.168.1.1/24'),
    gateway: d.str('gateway') !== '' && !isIp4(d.str('gateway')) && 'Invalid IPv4 address',
    dns: d.arr('dns').some((x) => !isIp4(x) && !isIp6(x)) && 'Invalid DNS server address',
    mtu:
      d.str('mtu') !== '' && !(Number(d.str('mtu')) >= 576 && Number(d.str('mtu')) <= 9200) && 'MTU must be 576–9200',
    start: dhcpOn && !(Number(dh.str('start')) > 0) && 'Must be a positive number',
    limit: dhcpOn && !(Number(dh.str('limit')) > 0) && 'Must be a positive number',
  };
  const invalid = Object.values(errors).some(Boolean);

  const first = parseCidr4(addrs[0] ?? '');
  const net = first ? subnet(first.ip, first.prefix) : undefined;
  const poolStart = net ? net.network + Number(dh.str('start')) : 0;
  const poolEnd = poolStart + Number(dh.str('limit')) - 1;

  const save = async () => {
    const id = s?.['.name'] ?? name;
    const after = { ...d.draft };
    for (const [p, keys] of Object.entries(PROTO_KEYS))
      if (p !== proto) for (const k of keys) if (!PROTO_KEYS[proto]?.includes(k)) after[k] = '';
    if (proto === 'static') {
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
    if (zone !== zoneBefore) await assignZone(props.firewall, id, zone);
    if (proto === 'static' && (dhcpOn || dhcpSec)) {
      const dhcpAfter = { ...dh.draft, interface: id, ignore: dhcpOn ? '' : '1' };
      if (dhcpSec) await uci.saveDiff('dhcp', dhcpSec['.name'], options(dhcpSec), dhcpAfter);
      else await uci.add('dhcp', 'dhcp', dhcpAfter, id);
    }
    props.onClose();
  };

  return (
    <Modal
      title={isNew ? 'Add interface' : `Interface ${s?.['.name'] ?? ''}`}
      wide
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton kind="primary" disabled={invalid} onClick={() => attempt(save, 'Changes staged')}>
            Save
          </AsyncButton>
        </>
      }
    >
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ['general', 'General'],
          ['advanced', 'Advanced'],
          ['firewall', 'Firewall'],
          ...(proto === 'static' ? [['dhcp', 'DHCP server'] as ['dhcp', string]] : []),
        ]}
      />
      {tab === 'general' && (
        <>
          {isNew && (
            <Text
              label="Name"
              value={name}
              onInput={setName}
              error={name !== '' && errors.name}
              placeholder="e.g. iot"
            />
          )}
          <Select label="Protocol" value={proto} onChange={(v) => d.set('proto', v)} options={PROTOS} />
          <Select
            label="Device"
            value={d.str('device')}
            onChange={(v) => d.set('device', v)}
            options={[['', '— none (e.g. Wi-Fi only) —'], ...props.deviceNames.map((n): [string, string] => [n, n])]}
            hint="Wireless networks attach themselves to the interface from the Wi-Fi settings."
          />
          <Check label="Bring up on boot" checked={d.flag('auto', true)} onChange={(v) => d.setFlag('auto', v, true)} />
          <Check label="Disabled" checked={d.flag('disabled')} onChange={(v) => d.setFlag('disabled', v)} />
          {proto === 'static' && (
            <>
              <ListInput
                label="IPv4 addresses"
                values={addrs}
                onChange={setAddrs}
                placeholder="192.168.1.1/24"
                validate={(v) => !!parseCidr4(v)}
                error={errors.addrs}
              />
              <Text
                label="IPv4 gateway"
                value={d.str('gateway')}
                onInput={(v) => d.set('gateway', v)}
                error={errors.gateway}
                placeholder="optional"
              />
              <ListInput
                label="IPv6 addresses"
                values={d.arr('ip6addr')}
                onChange={(v) => d.set('ip6addr', v)}
                placeholder="fd00::1/64"
                validate={(v) => isIp6(v.split('/')[0] ?? '')}
              />
            </>
          )}
          {proto === 'dhcp' && (
            <Text
              label="Hostname to send"
              value={d.str('hostname')}
              onInput={(v) => d.set('hostname', v)}
              placeholder="device hostname"
            />
          )}
          {proto === 'dhcpv6' && (
            <>
              <Select
                label="Request address"
                value={d.str('reqaddress') || 'try'}
                onChange={(v) => d.set('reqaddress', v === 'try' ? '' : v)}
                options={[
                  ['try', 'try'],
                  ['force', 'force'],
                  ['none', 'disabled'],
                ]}
              />
              <Select
                label="Request prefix"
                value={d.str('reqprefix') || 'auto'}
                onChange={(v) => d.set('reqprefix', v === 'auto' ? '' : v)}
                options={[
                  ['auto', 'automatic'],
                  ['no', 'disabled'],
                  ...['48', '52', '56', '60', '64'].map((p): [string, string] => [p, `/${p}`]),
                ]}
              />
            </>
          )}
          {proto === 'pppoe' && (
            <>
              <Text label="Username" value={d.str('username')} onInput={(v) => d.set('username', v)} />
              <Text label="Password" password value={d.str('password')} onInput={(v) => d.set('password', v)} />
              <Text
                label="Service name"
                value={d.str('service')}
                onInput={(v) => d.set('service', v)}
                placeholder="auto"
              />
            </>
          )}
        </>
      )}
      {tab === 'advanced' && (
        <>
          <Text
            label="MTU"
            value={d.str('mtu')}
            onInput={(v) => d.set('mtu', v)}
            placeholder="1500"
            error={errors.mtu}
          />
          <Text label="Route metric" value={d.str('metric')} onInput={(v) => d.set('metric', v)} placeholder="0" />
          {proto !== 'static' && proto !== 'none' && (
            <Check
              label="Use DNS servers advertised by peer"
              checked={d.flag('peerdns', true)}
              onChange={(v) => d.setFlag('peerdns', v, true)}
            />
          )}
          <ListInput
            label="Custom DNS servers"
            values={d.arr('dns')}
            onChange={(v) => d.set('dns', v)}
            placeholder="1.1.1.1"
            validate={(v) => isIp4(v) || isIp6(v)}
            error={errors.dns}
          />
          {proto !== 'dhcpv6' && (
            <Text
              label="IPv6 assignment length"
              value={d.str('ip6assign')}
              onInput={(v) => d.set('ip6assign', v)}
              placeholder="disabled"
              hint="Delegates a prefix of this size from the upstream IPv6 prefix, e.g. 60 or 64."
            />
          )}
          <Check
            label="Force link"
            checked={d.flag('force_link', proto === 'static')}
            onChange={(v) => d.setFlag('force_link', v, proto === 'static')}
            hint="Keep addresses and routes even when the link is down."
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
              ...zones(props.firewall).map((z): [string, string] => [opt(z, 'name') ?? '', opt(z, 'name') ?? '']),
            ]}
            hint="Zones decide which traffic may enter and leave this interface. Manage them under Firewall → Zones."
          />
          {zone === '' && (
            <div class="warnbox">Traffic on unassigned interfaces is handled by the default policies only.</div>
          )}
        </>
      )}
      {tab === 'dhcp' && (
        <>
          <Check label="Run DHCP server on this interface" checked={dhcpOn} onChange={setDhcpOn} />
          {dhcpOn && (
            <>
              <Text
                label="Start offset"
                value={dh.str('start')}
                onInput={(v) => dh.set('start', v)}
                error={errors.start}
                hint="Offset from the network address."
              />
              <Text
                label="Pool size"
                value={dh.str('limit')}
                onInput={(v) => dh.set('limit', v)}
                error={errors.limit}
              />
              <Text
                label="Lease time"
                value={dh.str('leasetime')}
                onInput={(v) => dh.set('leasetime', v)}
                hint="e.g. 12h, 30m, 7d or infinite"
              />
              {net && (
                <div class={poolEnd > net.broadcast - 1 ? 'warnbox' : 'note'}>
                  Clients get addresses {intToIp4(poolStart)} – {intToIp4(Math.min(poolEnd, net.broadcast - 1))}
                  {poolEnd > net.broadcast - 1 && ' (the pool exceeds the subnet and is truncated)'}
                </div>
              )}
            </>
          )}
        </>
      )}
      <ErrorBox
        error={
          invalid && tab !== 'general' && (errors.addrs || errors.name)
            ? 'Fix the errors on the General tab.'
            : undefined
        }
      />
    </Modal>
  );
}
