import { useState } from 'preact/hooks';
import type { Lease6 } from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { intToIp4, isIp4, normMac } from '../../lib/net';
import * as uci from '../../lib/uci';
import { opt, options, type Options, type Section } from '../../lib/uci';
import { Button, Check, ListInput, Modal, SaveFooter, Text } from '../../ui/kit';
import { instanceOption, instances, odhcpdServesV4, odhcpdServesV6, type Roles } from './daemons';
import { FieldInput, fieldErrors, type FieldSpec } from './fields';
import { type Client, hostMacs, inDynamicRange, type Pool, poolFor, suggestIp } from './model';
import { duidIaid, hostid, leasetime, macWildcard, notReservedTag, RESERVED_TAGS, wildcardName } from './validate';

export interface LeaseContext {
  dhcp: Section[];
  roles?: Roles;
  leases6: Lease6[];
}

const LEASETIMES: [string, string][] = [
  ['5m', '5m (5 minutes)'],
  ['3h', '3h (3 hours)'],
  ['12h', '12h (12 hours)'],
  ['7d', '7d (7 days)'],
  ['infinite', 'infinite (never expires)'],
];

function advancedFields(ctx: LeaseContext): FieldSpec[] {
  const r = ctx.roles;
  const tags = ctx.dhcp.filter((s) => s['.type'] === 'tag').map((s) => s['.name']);
  const all = instances(ctx.dhcp);
  const odhcpdIfaces = ctx.dhcp
    .filter((s) => s['.type'] === 'dhcp' && ((r?.odhcpdV4 && odhcpdServesV4(s)) || (r?.odhcpdV6 && odhcpdServesV6(s))))
    .map((s): [string, string] => {
      const n = opt(s, 'interface') ?? s['.name'];
      return [n, n];
    });
  const fields: (FieldSpec | false | undefined)[] = [
    {
      key: 'duid',
      label: 'DUIDs (DHCPv6)',
      kind: 'list',
      check: duidIaid,
      placeholder: 'DUID or DUID%IAID',
      options: ctx.leases6.map((l): [string, string] => [
        l.iaid ? `${l.duid}%${l.iaid}` : l.duid,
        `${l.hostname || l.addresses[0] || '?'}${l.iaid ? ` (IAID ${l.iaid})` : ''}`,
      ]),
      hint: 'The same IPv6 addresses go to any client using one of these DUIDs (optionally with IAID).',
    },
    {
      key: 'hostid',
      label: 'IPv6 token',
      check: hostid,
      placeholder: 'e.g. 10 for ::10',
      hint: 'Hex interface identifier (up to 64 bits) of the host’s IPv6 addresses.',
    },
    r?.dnsmasqDhcp && {
      key: 'tag',
      label: 'Set tags',
      kind: 'list',
      check: notReservedTag,
      options: tags.flatMap((t): [string, string][] => [
        [t, t],
        [`!${t}`, `!${t}`],
      ]),
      hint: 'Extra tags for this host, so tag-specific DHCP options apply.',
    },
    r?.dnsmasqDhcp && {
      key: 'match_tag',
      label: 'Match tags',
      kind: 'list',
      options: RESERVED_TAGS,
      hint: 'Matching hosts get the tag "known"; use "!known" to ignore unknown clients, "known-othernet" for hosts whose address is on another subnet.',
    },
    r?.dnsmasq && {
      key: 'instance',
      label: 'Instance',
      kind: 'select',
      options: [['', 'all instances'], ...all.map((s) => instanceOption(s, all))],
      hint: 'dnsmasq instance this lease belongs to.',
    },
    (r?.odhcpdV4 || r?.odhcpdV6) && {
      key: 'interface',
      label: 'Interfaces',
      kind: 'list',
      options: odhcpdIfaces,
      placeholder: 'all',
      hint: 'Interfaces on which odhcpd offers this lease; empty means all.',
    },
    r?.v4 === 'dnsmasq' && {
      key: 'broadcast',
      label: 'Broadcast',
      kind: 'flag',
      hint: 'Force broadcast DHCP responses.',
    },
  ];
  return fields.filter((f): f is FieldSpec => !!f);
}

export function StaticLeaseEditor(props: {
  host?: Section;
  // Options of a new entry, e.g. from staticLease4/6.
  prefill?: Options;
  hosts: Section[];
  pools: Pool[];
  clients: Client[];
  ctx: LeaseContext;
  onClose: () => void;
}) {
  const h = props.host;
  const d = useDraft(h ? options(h) : (props.prefill ?? { mac: [] }));
  const adv = advancedFields(props.ctx);
  const advErrors = fieldErrors(adv, d);
  const [advanced, setAdvanced] = useState(adv.some((f) => d.str(f.key) !== ''));
  const others = props.hosts.filter((x) => x !== h);
  const ip = d.str('ip');
  const macs = d.arr('mac').map(normMac);
  const pool = poolFor(props.pools, ip);
  const used = new Set([
    ...others.map((x) => opt(x, 'ip') ?? ''),
    ...props.clients.filter((c) => !macs.includes(c.mac)).map((c) => c.ip),
  ]);

  const errors = {
    name: d.str('name') !== '' && wildcardName(d.str('name')),
    mac:
      macs.length === 0 && !d.str('duid') && !d.str('name')
        ? 'Enter a MAC address, DUID or hostname'
        : macs.some((m) => macWildcard(m))
          ? 'Invalid MAC address'
          : macs.find((m) => !m.includes('*') && others.some((o) => hostMacs(o).includes(m))) &&
            'This MAC already has a static lease',
    ip:
      ip !== '' &&
      ip !== 'ignore' &&
      (!isIp4(ip)
        ? 'Invalid IPv4 address'
        : others.some((o) => opt(o, 'ip') === ip)
          ? 'Address already reserved for another device'
          : pool?.routerIp === ip && 'This is the router address'),
    leasetime: d.str('leasetime') !== '' && leasetime(d.str('leasetime')),
  };
  const invalid = Object.values(errors).some(Boolean) || Object.keys(advErrors).length > 0;
  const showAdvanced = advanced || Object.keys(advErrors).length > 0;
  const warnings = [
    ip &&
      isIp4(ip) &&
      !pool &&
      'This address is outside every DHCP subnet, so the reservation will never be handed out.',
    ip &&
      inDynamicRange(pool, ip) &&
      'The address lies inside the dynamic pool. That works, but reserving outside the pool keeps addresses predictable.',
    ip &&
      props.clients.some((c) => c.ip === ip && !macs.includes(c.mac)) &&
      'Another device currently uses this address; it moves after its lease renews.',
  ].filter((w): w is string => typeof w === 'string' && w !== '');

  const suggest = () => {
    const p = pool ?? props.pools.find((x) => x.enabled);
    const free = p && suggestIp(p, used);
    if (free) d.set('ip', free);
  };

  const save = async () => {
    const after = { ...d.draft, mac: macs };
    const sec = h?.['.name'] ?? (await uci.add('dhcp', 'host', {}));
    await uci.saveDiff('dhcp', sec, h ? options(h) : {}, after);
  };

  const known = props.clients.filter((c) => !macs.includes(c.mac));
  return (
    <Modal
      title={h ? `Static lease ${opt(h, 'name') ?? ''}` : 'Add static lease'}
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={save} done="Static lease staged" />}
    >
      <datalist id="known-macs">
        {known.map((c) => (
          <option key={c.mac} value={c.mac}>{`${c.hostname || 'unknown'} · ${c.ip}`}</option>
        ))}
      </datalist>
      <datalist id="leasetimes">
        {LEASETIMES.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </datalist>
      <Text
        label="Hostname"
        value={d.str('name')}
        onInput={(v) => d.set('name', v)}
        error={errors.name}
        placeholder="e.g. nas"
      />
      <ListInput
        label="MAC addresses"
        values={d.arr('mac')}
        onChange={(v) => {
          d.set('mac', v);
          const c = props.clients.find((x) => x.mac === normMac(v.at(-1) ?? ''));
          if (c && !d.str('name') && c.hostname) d.set('name', c.hostname);
          if (c && !d.str('ip')) d.set('ip', c.ip);
        }}
        placeholder="aa:bb:cc:dd:ee:ff — type or pick a known device"
        datalist="known-macs"
        validate={(v) => !macWildcard(v)}
        error={errors.mac}
        hint="Several MACs let one host keep its address on wired and Wi-Fi; * matches any byte, e.g. 00:11:22:*:*:*."
      />
      <div class="field">
        <label>IPv4 address</label>
        <div>
          <div class="input-wrap">
            <input
              class="mono"
              value={ip}
              placeholder={pool ? `in ${pool.iface}` : '192.168.1.10'}
              onInput={(e) => d.set('ip', e.currentTarget.value)}
            />
            <Button onClick={suggest} title="Pick the next free address outside the dynamic pool">
              Suggest free
            </Button>
          </div>
          {errors.ip ? (
            <small class="err">{errors.ip}</small>
          ) : pool ? (
            <small>
              Network {pool.iface} · dynamic pool {intToIp4(pool.start)} – {intToIp4(pool.end)}
            </small>
          ) : (
            <small>"ignore" makes the DHCP server ignore this host.</small>
          )}
        </div>
      </div>
      {warnings.map((w) => (
        <div class="warnbox" key={w}>
          {w}
        </div>
      ))}
      <Text
        label="Lease time"
        value={d.str('leasetime')}
        onInput={(v) => d.set('leasetime', v)}
        placeholder="pool default"
        list="leasetimes"
        error={errors.leasetime}
        hint="e.g. 12h, 7d or infinite"
      />
      {props.ctx.roles?.dnsmasq !== false && (
        <Check
          label="Register hostname in local DNS (forward and reverse)"
          checked={d.flag('dns')}
          onChange={(v) => d.setFlag('dns', v)}
        />
      )}
      <Check label="Show IPv6 / advanced options" checked={showAdvanced} onChange={setAdvanced} />
      {showAdvanced && adv.map((f) => <FieldInput key={f.key} f={f} d={d} error={advErrors[f.key]} />)}
    </Modal>
  );
}
