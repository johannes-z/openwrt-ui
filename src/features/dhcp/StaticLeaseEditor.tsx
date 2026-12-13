import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { intToIp4, isHostname, isIp4, isMac, normMac } from '../../lib/net';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import { AsyncButton, Button, Check, ListInput, Modal, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { type Client, hostMacs, inDynamicRange, type Pool, poolFor, suggestIp } from './model';

export function StaticLeaseEditor(props: {
  host?: Section;
  prefill?: { mac: string; ip: string; hostname: string };
  hosts: Section[];
  pools: Pool[];
  clients: Client[];
  onClose: () => void;
}) {
  const h = props.host;
  const d = useDraft(
    h
      ? options(h)
      : props.prefill
        ? { name: props.prefill.hostname, mac: [props.prefill.mac], ip: props.prefill.ip }
        : { mac: [] },
  );
  const [advanced, setAdvanced] = useState(!!(h && (opt(h, 'duid') || opt(h, 'hostid') || opt(h, 'tag'))));
  const others = props.hosts.filter((x) => x !== h);
  const ip = d.str('ip');
  const macs = d.arr('mac').map(normMac);
  const pool = poolFor(props.pools, ip);
  const used = new Set([
    ...others.map((x) => opt(x, 'ip') ?? ''),
    ...props.clients.filter((c) => !macs.includes(c.mac)).map((c) => c.ip),
  ]);

  const errors = {
    name: d.str('name') !== '' && !isHostname(d.str('name')) && 'Letters, digits and hyphens only',
    mac:
      macs.length === 0 && !d.str('duid') && !d.str('name')
        ? 'Enter a MAC address or a hostname'
        : macs.some((m) => !isMac(m))
          ? 'Invalid MAC address'
          : macs.find((m) => others.some((o) => hostMacs(o).includes(m))) && 'This MAC already has a static lease',
    ip:
      ip !== '' &&
      ip !== 'ignore' &&
      (!isIp4(ip)
        ? 'Invalid IPv4 address'
        : others.some((o) => opt(o, 'ip') === ip)
          ? 'Address already reserved for another device'
          : pool?.routerIp === ip && 'This is the router address'),
  };
  const invalid = Object.values(errors).some(Boolean);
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
  ].filter(Boolean) as string[];

  const suggest = () => {
    const p = pool ?? props.pools.find((x) => x.enabled);
    const free = p && suggestIp(p, used);
    if (free) d.set('ip', free);
  };

  const save = async () => {
    const after = { ...d.draft, mac: macs };
    const sec = h?.['.name'] ?? (await uci.add('dhcp', 'host', {}));
    await uci.saveDiff('dhcp', sec, h ? options(h) : {}, after);
    props.onClose();
  };

  const known = props.clients.filter((c) => !macs.includes(c.mac));
  return (
    <Modal
      title={h ? `Static lease ${opt(h, 'name') ?? ''}` : 'Add static lease'}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton kind="primary" disabled={invalid} onClick={() => attempt(save, 'Static lease staged')}>
            Save
          </AsyncButton>
        </>
      }
    >
      <datalist id="known-macs">
        {known.map((c) => (
          <option key={c.mac} value={c.mac}>{`${c.hostname || 'unknown'} · ${c.ip}`}</option>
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
        validate={(v) => isMac(v)}
        error={errors.mac}
        hint="Several MACs let one host keep its address on wired and Wi-Fi."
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
          ) : (
            pool && (
              <small>
                Network {pool.iface} · dynamic pool {intToIp4(pool.start)} – {intToIp4(pool.end)}
              </small>
            )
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
        hint="e.g. 12h, 7d or infinite"
      />
      <Check label="Register hostname in local DNS" checked={d.flag('dns')} onChange={(v) => d.setFlag('dns', v)} />
      <Check label="Show IPv6 / advanced options" checked={advanced} onChange={setAdvanced} />
      {advanced && (
        <>
          <Text
            label="DUID (DHCPv6)"
            value={d.str('duid')}
            onInput={(v) => d.set('duid', v)}
            mono
            placeholder="0001000128…"
          />
          <Text
            label="IPv6 suffix (hostid)"
            value={d.str('hostid')}
            onInput={(v) => d.set('hostid', v)}
            mono
            placeholder="e.g. 10 → ::10"
          />
          <Text
            label="Tag"
            value={d.str('tag')}
            onInput={(v) => d.set('tag', v)}
            hint="Apply tag-specific DHCP options to this host."
          />
        </>
      )}
    </Modal>
  );
}
