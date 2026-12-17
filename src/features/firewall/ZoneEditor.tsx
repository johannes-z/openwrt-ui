import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { isHostname } from '../../lib/net';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import { AsyncButton, Check, ListInput, Modal, SaveFooter, Select, Tabs, Text } from '../../ui/kit';
import type { FwEnv } from './env';
import { isIpmask, isLimit, zoneNameError } from './fields';
import { logTables, logValue, POLICIES, zonePolicy, zoneRenameChanges } from './model';
import { type Errors, hasErrors, MultiCheck, tabTitle } from './widgets';

type Tab = 'general' | 'advanced' | 'conntrack' | 'extra';

const extraTab: [Tab, string] = ['extra', 'Extra iptables arguments'];

const unneg = (v: string) => v.replace(/^!\s*/, '');

// LuCI's neg(cidr("true")): a network with prefix length, optionally negated.
const isSubnet = (v: string) => unneg(v).includes('/') && isIpmask(unneg(v), 0, true);

// list(neg(or(uciname,hostname,ipmask))); fw3 only takes IPv4 networks.
const isMasqMatch = (v: string, fw4: boolean) =>
  /^[a-zA-Z0-9_]+$/.test(unneg(v)) || isHostname(unneg(v)) || isIpmask(unneg(v), fw4 ? 0 : 4, true);

// Adds and removes forwardings so that exactly `want` remain on the given side of the zone.
async function syncForwardings(fw: Section[], side: 'src' | 'dest', oldName: string, name: string, want: string[]) {
  const other = side === 'src' ? 'dest' : 'src';
  const have = fw.filter((s) => s['.type'] === 'forwarding' && opt(s, side) === oldName);
  for (const f of have) if (!want.includes(opt(f, other) ?? '')) await uci.remove('firewall', f['.name']);
  for (const z of want)
    if (!have.some((f) => opt(f, other) === z))
      await uci.add('firewall', 'forwarding', side === 'src' ? { src: name, dest: z } : { src: z, dest: name });
}

export function ZoneEditor(props: {
  s?: Section;
  fw: Section[];
  network: Section[];
  zones: Section[];
  ifaces: string[];
  env: FwEnv;
  onDelete?: () => Promise<boolean>;
  onClose: () => void;
}) {
  const { fw4 } = props.env;
  const oldName = opt(props.s, 'name') ?? '';
  const before = props.s ? options(props.s) : {};
  // New zones start with the global default policies, as LuCI's addZone does.
  const d = useDraft(
    props.s
      ? before
      : {
          name: '',
          input: zonePolicy(props.fw, undefined, 'input'),
          output: zonePolicy(props.fw, undefined, 'output'),
          forward: zonePolicy(props.fw, undefined, 'forward'),
        },
  );
  const fwds = (side: 'src' | 'dest') =>
    props.fw
      .filter((s) => s['.type'] === 'forwarding' && opt(s, side) === oldName && oldName !== '')
      .map((s) => opt(s, side === 'src' ? 'dest' : 'src') ?? '');
  const [out, setOut] = useState(() => fwds('src'));
  const [inc, setInc] = useState(() => fwds('dest'));
  const [tab, setTab] = useState<Tab>('general');
  const name = d.str('name');
  const others = props.zones.filter((z) => z !== props.s).map((z) => opt(z, 'name') ?? '');
  const networks = d.arr('network');
  const missing = networks.filter((n) => !props.network.some((s) => s['.type'] === 'interface' && s['.name'] === n));
  const general: Errors = {
    name: zoneNameError(name, fw4) ?? (others.includes(name) && 'The zone name is already used by another zone'),
    network: networks.some((n) => !/^[a-zA-Z0-9_]+$/.test(n)) && 'Network names use letters, digits and underscores',
  };
  const masqLimited = !fw4 && !['', 'ipv4'].includes(d.str('family'));
  const advanced: Errors = {
    subnet: d.arr('subnet').some((v) => !isSubnet(v)) && 'Expecting networks like 192.168.5.0/24, ! inverts',
    masq_src: d.arr('masq_src').some((v) => !isMasqMatch(v, fw4)) && 'Invalid network, host or interface name',
    masq_dest: d.arr('masq_dest').some((v) => !isMasqMatch(v, fw4)) && 'Invalid network, host or interface name',
    log_limit: d.str('log_limit') !== '' && !isLimit(d.str('log_limit')) && 'Invalid limit value, e.g. 10/minute',
  };
  const log = logTables(d.str('log'));
  const autoHelper = d.flag('auto_helper', true);
  const after: uci.Options = {
    ...d.draft,
    name: props.s ? oldName : name,
    ...(log.length ? {} : { log_limit: '' }),
    ...(autoHelper ? { helper: [] } : {}),
    ...(masqLimited ? { masq_src: [], masq_dest: [] } : {}),
  };
  const save = async () => {
    const sec = props.s?.['.name'] ?? (await uci.add('firewall', 'zone', {}));
    await uci.saveDiff('firewall', sec, before, after);
    if (props.s && name !== oldName)
      for (const [section, values] of zoneRenameChanges(props.fw, oldName, name))
        await uci.set('firewall', section, values);
    for (const n of missing) await uci.add('network', 'interface', { proto: 'none' }, n);
    await syncForwardings(props.fw, 'src', oldName, name, out);
    await syncForwardings(props.fw, 'dest', oldName, name, inc);
  };
  const zoneChoices = others.map((z): [string, string] => [z, z]);
  const extraSrc = d.str('extra_src') || d.str('extra');
  return (
    <Modal
      title={props.s ? `Zone ${oldName}` : 'Add zone'}
      wide
      onClose={props.onClose}
      footer={
        <SaveFooter onClose={props.onClose} invalid={hasErrors(general) || hasErrors(advanced)} save={save}>
          {props.onDelete && (
            <AsyncButton
              kind="danger"
              onClick={async () => {
                if (await props.onDelete?.()) props.onClose();
              }}
            >
              Delete zone
            </AsyncButton>
          )}
          <span class="grow" />
        </SaveFooter>
      }
    >
      <Tabs
        tabs={[
          ['general', tabTitle('General', general)],
          ['advanced', tabTitle('Advanced', advanced)],
          ['conntrack', 'Conntrack'],
          ...(fw4 ? [] : [extraTab]),
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'general' && (
        <>
          <Text
            label="Name"
            value={name}
            onInput={(v) => d.set('name', v)}
            placeholder="Unnamed zone"
            error={name !== '' && general.name}
            hint={props.s ? 'Renaming also updates the rules, forwards and NAT rules that use this zone.' : undefined}
          />
          <Select
            label="Input (to this router)"
            value={d.str('input') || zonePolicy(props.fw, undefined, 'input')}
            onChange={(v) => d.set('input', v)}
            options={POLICIES}
          />
          <Select
            label="Output (from this router)"
            value={d.str('output') || zonePolicy(props.fw, undefined, 'output')}
            onChange={(v) => d.set('output', v)}
            options={POLICIES}
          />
          <Select
            label="Forward (within zone)"
            value={d.str('forward') || zonePolicy(props.fw, undefined, 'forward')}
            onChange={(v) => d.set('forward', v)}
            options={POLICIES}
          />
          <Check
            label="IPv4 masquerading (NAT)"
            checked={d.flag('masq')}
            onChange={(v) => d.setFlag('masq', v)}
            hint="Usually enabled on the WAN zone only."
          />
          <Check label="MSS clamping" checked={d.flag('mtu_fix')} onChange={(v) => d.setFlag('mtu_fix', v)} />
          <ListInput
            label="Covered networks"
            values={networks}
            onChange={(v) => d.set('network', v)}
            datalist="zone-ifaces"
            placeholder="add network"
            error={general.network}
            hint={
              missing.length
                ? `Will be created as unmanaged interfaces: ${missing.join(', ')}`
                : 'Interfaces whose traffic belongs to this zone.'
            }
          />
          <datalist id="zone-ifaces">
            {props.ifaces.map((i) => (
              <option key={i} value={i} />
            ))}
          </datalist>
          <MultiCheck
            label="Allow forward to"
            options={zoneChoices}
            values={out}
            onChange={setOut}
            hint="Destination zones that devices in this zone may start connections to."
          />
          <MultiCheck
            label="Allow forward from"
            options={zoneChoices}
            values={inc}
            onChange={setInc}
            hint="Source zones whose devices may start connections into this zone."
          />
        </>
      )}
      {tab === 'advanced' && (
        <>
          <ListInput
            label="Covered devices"
            values={d.arr('device')}
            onChange={(v) => d.set('device', v)}
            datalist="zone-devices"
            placeholder="none"
            hint="Raw network devices not managed as interfaces."
          />
          <datalist id="zone-devices">
            {props.env.devices.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <ListInput
            label="Covered subnets"
            values={d.arr('subnet')}
            onChange={(v) => d.set('subnet', v)}
            placeholder="none"
            error={advanced.subnet}
            hint="Classify traffic by source or destination subnet instead of networks or devices."
          />
          {fw4 && (
            <Check label="IPv6 masquerading (NAT6)" checked={d.flag('masq6')} onChange={(v) => d.setFlag('masq6', v)} />
          )}
          <Select
            label="Address family"
            value={d.str('family')}
            onChange={(v) => d.set('family', v)}
            options={[
              ['', 'IPv4 and IPv6'],
              ['ipv4', 'IPv4 only'],
              ['ipv6', 'IPv6 only'],
            ]}
          />
          {!masqLimited && (
            <>
              <ListInput
                label="Masquerade only from"
                values={d.arr('masq_src')}
                onChange={(v) => d.set('masq_src', v)}
                placeholder="0.0.0.0/0"
                error={advanced.masq_src}
                hint="Restrict masquerading to these source subnets."
              />
              <ListInput
                label="Masquerade only to"
                values={d.arr('masq_dest')}
                onChange={(v) => d.set('masq_dest', v)}
                placeholder="0.0.0.0/0"
                error={advanced.masq_dest}
                hint="Restrict masquerading to these destination subnets."
              />
            </>
          )}
          <MultiCheck
            label="Log matched packets"
            options={[
              ['filter', 'filter table'],
              ['mangle', 'mangle table'],
            ]}
            values={log}
            onChange={(v) => d.set('log', logValue(v))}
            hint="Log packets matched in the selected tables to syslog."
          />
          {log.length > 0 && (
            <Text
              label="Limit log messages"
              value={d.str('log_limit')}
              onInput={(v) => d.set('log_limit', v)}
              placeholder="10/minute"
              error={advanced.log_limit}
            />
          )}
        </>
      )}
      {tab === 'conntrack' && (
        <>
          <Check
            label='Allow "invalid" traffic'
            checked={d.flag('masq_allow_invalid')}
            onChange={(v) => d.setFlag('masq_allow_invalid', v)}
            hint="Don't reject forwarded traffic with conntrack state invalid; may be needed for asymmetric routing."
          />
          <Check
            label="Automatic helper assignment"
            checked={autoHelper}
            onChange={(v) => d.setFlag('auto_helper', v, true)}
            hint="Assign conntrack helpers based on protocol and port."
          />
          {!autoHelper && (
            <MultiCheck
              label="Conntrack helpers"
              options={props.env.helpers.map((h) => [h.name, `${h.description} (${h.name.toUpperCase()})`])}
              values={d.arr('helper')}
              onChange={(v) => d.set('helper', v)}
              hint={
                props.env.helpers.length
                  ? 'Helpers allowed for traffic of this zone.'
                  : 'No conntrack helpers installed.'
              }
            />
          )}
        </>
      )}
      {tab === 'extra' && (
        <>
          <p class="warnbox">
            Raw iptables arguments let zone rules match on more than interfaces or subnets. Invalid values can break the
            firewall and expose all services.
          </p>
          <Text
            label="Extra source arguments"
            value={extraSrc}
            onInput={(v) => {
              d.set('extra', '');
              d.set('extra_src', v);
            }}
            mono
            hint="e.g. -p tcp --sport 443 to only match inbound HTTPS traffic"
          />
          <Text
            label="Extra destination arguments"
            value={d.str('extra_dest') || extraSrc}
            onInput={(v) => {
              d.set('extra', '');
              d.set('extra_src', extraSrc);
              d.set('extra_dest', v);
            }}
            mono
            hint="e.g. -p tcp --dport 443 to only match outbound HTTPS traffic"
          />
        </>
      )}
    </Modal>
  );
}
