import { useState } from 'preact/hooks';
import type { useDraft } from '../../lib/draft';
import { intToIp4, ip4ToInt, isHostname, isIp4, parseCidr4, prefixToMask, subnet } from '../../lib/net';
import { opt, type Section } from '../../lib/uci';
import { Check, ListInput, Select, Tabs, Text } from '../../ui/kit';
import { instanceOption, instances, type Roles } from '../dhcp/daemons';
import { inRange, isCidr6, isIpAddr, isLeaseTime, isUint, raServerAllowed } from './iface';

type Draft = ReturnType<typeof useDraft>;
export type DhcpTab = 'general' | 'ipv4' | 'ipv6' | 'ra' | 'dhcpv6';
type Errors = Record<string, string | false>;

export interface DhcpContext {
  proto: string;
  iface: string;
  dhcp: Section[];
  daemons: Roles;
  // The interface's IPv4 addresses in CIDR notation, for the pool preview and netmask placeholder.
  addrs: string[];
  ntpSuggestions: string[];
  raMtu?: string;
  raHoplimit?: string;
}

const RA_FLAGS: [string, string][] = [
  ['managed-config', 'Managed config (M): addresses via DHCPv6'],
  ['other-config', 'Other config (O): other information such as DNS via DHCPv6'],
  ['home-agent', 'Mobile home agent (H)'],
];

const LIFETIMES = ['5m', '45m', '90m', '3h', '12h', '7d'];

function otherMaster(ctx: DhcpContext) {
  return ctx.dhcp.find((s) => s['.type'] === 'dhcp' && opt(s, 'interface') !== ctx.iface && opt(s, 'master') === '1');
}

function modes(dh: Draft, ctx: DhcpContext) {
  const master = dh.flag('master');
  const serverOk = raServerAllowed(ctx.proto) && !master;
  const active = (k: 'ra' | 'dhcpv6') => dh.str(k) === 'server' || (dh.str(k) === 'hybrid' && !master);
  const ra = active('ra');
  const v6 = active('dhcpv6');
  return {
    master,
    serverOk,
    ra,
    v6,
    announce: ra || v6,
    ndp: dh.str('ndp') === 'relay' || dh.str('ndp') === 'hybrid',
    dnsmasqDhcp: ctx.daemons.dnsmasqDhcp,
    isStatic: ctx.proto === 'static',
  };
}

function raFlags(dh: Draft): string[] {
  const stored = dh.arr('ra_flags');
  return stored.length === 0 ? ['other-config'] : stored.filter((f) => f !== 'none');
}

// The first address's mask, which dnsmasq sends unless the netmask option overrides it.
const maskOf = (addrs: string[]) => {
  const c = parseCidr4(addrs[0] ?? '');
  return c ? prefixToMask(c.prefix) : undefined;
};

export function dhcpErrors(dh: Draft, ctx: DhcpContext): Record<DhcpTab, Errors> {
  const m = modes(dh, ctx);
  const v = (k: string) => dh.str(k);
  const range = (k: string, min: number, max: number) =>
    v(k) !== '' && !inRange(v(k), min, max) && `Must be ${min}–${max}`;
  const uint = (k: string) => v(k) !== '' && !isUint(v(k)) && 'Must be a non-negative integer';
  const serverMode = (k: string) =>
    v(k) === 'server' && !m.serverOk && 'Server mode is not available here; use hybrid or relay mode';
  return {
    general: {
      leasetime:
        m.isStatic && v('leasetime') !== '' && !isLeaseTime(v('leasetime')) && 'Use e.g. 12h, 30m, 7d or infinite',
    },
    ipv4: m.isStatic
      ? {
          ipv6_only_preferred:
            ctx.daemons.v4 === 'odhcpd' &&
            v('ipv6_only_preferred') !== '' &&
            v('ipv6_only_preferred') !== '0' &&
            !inRange(v('ipv6_only_preferred'), 300, 86400) &&
            'Must be 0 or 300–86400',
          start: v('start') !== '' && !isUint(v('start')) && !isIp4(v('start')) && 'Use an offset or an IPv4 address',
          limit: uint('limit'),
          netmask: ctx.daemons.v4 === 'dnsmasq' && v('netmask') !== '' && !isIp4(v('netmask')) && 'Invalid netmask',
        }
      : {},
    ipv6: {
      ra: serverMode('ra'),
      dhcpv6: serverMode('dhcpv6'),
      dns: m.announce && dh.arr('dns').some((x) => !isIpAddr(x)) && 'Invalid IP address',
      domain: m.announce && dh.arr('domain').some((x) => !isHostname(x)) && 'Invalid domain name',
    },
    ra: m.ra
      ? {
          ra_pref64: v('ra_pref64') !== '' && !isCidr6(v('ra_pref64')) && 'Use an IPv6 prefix, e.g. 64:ff9b::/96',
          ra_maxinterval: uint('ra_maxinterval'),
          ra_mininterval: uint('ra_mininterval'),
          ra_reachabletime: range('ra_reachabletime', 0, 3600000),
          ra_retranstime: range('ra_retranstime', 0, 60000),
          ra_lifetime: range('ra_lifetime', 0, 65535),
          ra_mtu: range('ra_mtu', 1280, 65535),
          ra_hoplimit: range('ra_hoplimit', 0, 255),
        }
      : {},
    dhcpv6: m.v6
      ? {
          dhcpv6_pd_min_len: dh.flag('dhcpv6_pd', true) && range('dhcpv6_pd_min_len', 1, 64),
          ntp: dh.arr('ntp').some((x) => !isIpAddr(x) && !isHostname(x)) && 'Invalid host name or address',
        }
      : {},
  };
}

export const hasErrors = (e: Errors) => Object.values(e).some(Boolean);

export function DhcpServer(props: { dh: Draft; ctx: DhcpContext; errors: Record<DhcpTab, Errors> }) {
  const { dh, ctx, errors } = props;
  const m = modes(dh, ctx);
  const [tab, setTab] = useState<DhcpTab>(m.isStatic ? 'general' : 'ipv6');
  const label = (t: DhcpTab, l: string): [DhcpTab, string] => [t, hasErrors(errors[t]) ? `${l} (invalid)` : l];
  return (
    <>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          label('general', 'General'),
          ...(m.isStatic ? [label('ipv4', 'IPv4')] : []),
          label('ipv6', 'IPv6'),
          label('ra', 'IPv6 RA'),
          label('dhcpv6', 'DHCPv6'),
        ]}
      />
      {tab === 'general' && <General dh={dh} ctx={ctx} m={m} e={errors.general} />}
      {tab === 'ipv4' && <Ipv4 dh={dh} ctx={ctx} e={errors.ipv4} />}
      {tab === 'ipv6' && <Ipv6 dh={dh} ctx={ctx} m={m} e={errors.ipv6} />}
      {tab === 'ra' && <Ra dh={dh} ctx={ctx} m={m} e={errors.ra} />}
      {tab === 'dhcpv6' && <Dhcpv6 dh={dh} ctx={ctx} m={m} e={errors.dhcpv6} />}
    </>
  );
}

type Sub = { dh: Draft; ctx: DhcpContext; m: ReturnType<typeof modes>; e: Errors };

function General({ dh, ctx, m, e }: Sub) {
  const hostsdir = opt(
    ctx.dhcp.find((s) => s['.type'] === 'odhcpd'),
    'hostsdir',
  );
  return (
    <>
      {m.dnsmasqDhcp && (
        <>
          <Select
            label="Instance"
            value={dh.str('instance')}
            onChange={(v) => dh.set('instance', v)}
            options={[['', 'All instances'], ...instances(ctx.dhcp).map((s) => instanceOption(s, instances(ctx.dhcp)))]}
            hint="dnsmasq instance this DHCP server belongs to."
          />
          <Check
            label="Ignore interface"
            checked={dh.flag('ignore')}
            onChange={(v) => dh.setFlag('ignore', v)}
            hint="Disable DHCP for this interface (dnsmasq only)."
          />
        </>
      )}
      {m.isStatic && (
        <>
          <Check
            label="Dynamic DHCP"
            checked={dh.flag('dynamicdhcp', true)}
            onChange={(v) => dh.setFlag('dynamicdhcp', v, true)}
            hint="If disabled, only clients with static leases are served."
          />
          <Text
            label="Lease time"
            value={dh.str('leasetime')}
            onInput={(v) => dh.set('leasetime', v)}
            placeholder="12h"
            error={e.leasetime}
            hint="e.g. 12h, 30m (minimum 2m), 7d or infinite"
          />
          {ctx.daemons.v4 === 'dnsmasq' && (
            <Check
              label="Force"
              checked={dh.flag('force')}
              onChange={(v) => dh.setFlag('force', v)}
              hint="Serve DHCP even if another server is detected (dnsmasq only)."
            />
          )}
          {m.dnsmasqDhcp && (
            <>
              <ListInput
                label="DHCP options"
                values={dh.arr('dhcp_option')}
                onChange={(v) => dh.set('dhcp_option', v)}
                placeholder="6,192.168.2.1,192.168.2.2"
                hint="e.g. 6,1.1.1.1 announces other DNS servers (dnsmasq only)."
              />
              <ListInput
                label="Forced DHCP options"
                values={dh.arr('dhcp_option_force')}
                onChange={(v) => dh.set('dhcp_option_force', v)}
                placeholder="6,192.168.2.1"
                hint="As DHCP options, but sent even when the client does not ask (dnsmasq only)."
              />
            </>
          )}
        </>
      )}
      {ctx.daemons.odhcpd && (
        <Text
          label="Hosts directory"
          value={dh.str('hostsdir')}
          onInput={(v) => dh.set('hostsdir', v)}
          placeholder={hostsdir ?? ''}
          hint="Where odhcpd writes this interface's hosts file; empty uses the global directory."
        />
      )}
      {!m.isStatic && (
        <div class="note">
          DHCPv4 is served only on interfaces with a static address. IPv6 services (RA, DHCPv6, NDP proxy) work here.
        </div>
      )}
    </>
  );
}

function Ipv4({ dh, ctx, e }: Omit<Sub, 'm'>) {
  const first = parseCidr4(ctx.addrs[0] ?? '');
  const net = first && subnet(first.ip, first.prefix);
  const startRaw = dh.str('start') || '100';
  const start = net && (isIp4(startRaw) ? (ip4ToInt(startRaw) ?? 0) : net.network + Number(startRaw));
  const end = start !== undefined ? start + Number(dh.str('limit') || '150') - 1 : 0;
  return (
    <>
      {ctx.daemons.v4 && (
        <Select
          label="DHCPv4 service"
          value={dh.str('dhcpv4')}
          onChange={(v) => dh.set('dhcpv4', v)}
          options={[
            ['', 'disabled'],
            ['server', 'enabled'],
          ]}
        />
      )}
      {ctx.daemons.v4 === 'odhcpd' && (
        <Text
          label="IPv6-only preferred"
          value={dh.str('ipv6_only_preferred')}
          onInput={(v) => dh.set('ipv6_only_preferred', v)}
          placeholder="0"
          error={e.ipv6_only_preferred}
          hint="Seconds between client checks whether IPv6-only mode is still preferred (RFC 8925, odhcpd only)."
        />
      )}
      <Text
        label="Start"
        value={dh.str('start')}
        onInput={(v) => dh.set('start', v)}
        placeholder="100"
        error={e.start}
        hint="Lowest leased address, as offset from the network address or as address."
      />
      <Text
        label="Limit"
        value={dh.str('limit')}
        onInput={(v) => dh.set('limit', v)}
        placeholder="150"
        error={e.limit}
        hint="Maximum number of leased addresses."
      />
      {ctx.daemons.v4 === 'dnsmasq' && (
        <Text
          label="IPv4 netmask"
          value={dh.str('netmask')}
          onInput={(v) => dh.set('netmask', v)}
          placeholder={maskOf(ctx.addrs) ?? ''}
          error={e.netmask}
          hint="Override the netmask sent to clients (dnsmasq only)."
        />
      )}
      {net && start !== undefined && !e.start && !e.limit && (
        <div class={end > net.broadcast - 1 || start <= net.network ? 'warnbox' : 'note'}>
          Clients get addresses {intToIp4(Math.max(start, net.network + 1))} –{' '}
          {intToIp4(Math.min(end, net.broadcast - 1))}
          {(end > net.broadcast - 1 || start <= net.network) && ' (the pool exceeds the subnet and is truncated)'}
        </div>
      )}
    </>
  );
}

function modeOptions(m: ReturnType<typeof modes>, ndp = false): [string, string][] {
  const server: [string, string][] = !ndp && m.serverOk ? [['server', 'server mode']] : [];
  return [['', 'disabled'], ...server, ['relay', 'relay mode'], ['hybrid', 'hybrid mode']];
}

function Ipv6({ dh, ctx, m, e }: Sub) {
  const other = otherMaster(ctx);
  const hybrid = m.master
    ? 'Hybrid: relay if an upstream IPv6 prefix is present, otherwise disabled.'
    : 'Hybrid: relay if a designated master interface is configured and active, otherwise server.';
  const setMaster = (on: boolean) => {
    dh.setFlag('master', on);
    if (on) for (const k of ['ra', 'dhcpv6'] as const) if (dh.str(k) === 'server') dh.set(k, 'hybrid');
  };
  return (
    <>
      {other ? (
        <div class="note">
          Interface "{opt(other, 'interface') ?? other['.name']}" is the designated master for RA, DHCPv6 relaying and
          NDP proxying.
        </div>
      ) : (
        <Check
          label="Designated master"
          checked={m.master}
          onChange={setMaster}
          hint="Master (upstream) interface for RA and DHCPv6 relaying and NDP proxying."
        />
      )}
      <Select
        label="RA service"
        value={dh.str('ra')}
        onChange={(v) => dh.set('ra', v)}
        options={modeOptions(m)}
        error={e.ra}
        hint={dh.str('ra') === 'hybrid' ? hybrid : 'Router advertisements on this interface.'}
      />
      <Select
        label="DHCPv6 service"
        value={dh.str('dhcpv6')}
        onChange={(v) => dh.set('dhcpv6', v)}
        options={modeOptions(m)}
        error={e.dhcpv6}
        hint={dh.str('dhcpv6') === 'hybrid' ? hybrid : undefined}
      />
      {m.announce && (
        <>
          <ListInput
            label="Announced DNS servers"
            values={dh.arr('dns')}
            onChange={(v) => dh.set('dns', v)}
            placeholder="2001:db8::53"
            validate={isIpAddr}
            error={e.dns}
            hint="Fixed IPv4/IPv6 DNS servers announced via DHCPv6 and RA; empty announces this device."
          />
          {dh.arr('dns').length === 0 && (
            <Check
              label="Local IPv6 DNS server"
              checked={dh.flag('dns_service', true)}
              onChange={(v) => dh.setFlag('dns_service', v, true)}
              hint="Announce this device as IPv6 DNS server."
            />
          )}
          <ListInput
            label="Announced encrypted DNS servers"
            values={dh.arr('dnr')}
            onChange={(v) => dh.set('dnr', v)}
            placeholder="100 dns.example.com 2001:db8::53 alpn=dot"
            hint="RFC 9463: <priority> <domain> [IP,…] [SVC parameter …]. IPv4 addresses need odhcpd DHCPv4."
          />
          <ListInput
            label="Announced DNS domains"
            values={dh.arr('domain')}
            onChange={(v) => dh.set('domain', v)}
            placeholder="example.lan"
            validate={isHostname}
            error={e.domain}
          />
        </>
      )}
      <Select
        label="NDP proxy"
        value={dh.str('ndp')}
        onChange={(v) => dh.set('ndp', v)}
        options={modeOptions(m, true)}
        hint={
          dh.str('ndp') === 'hybrid'
            ? m.master
              ? hybrid
              : 'Hybrid: relay if a designated master interface is configured and active, otherwise no proxying.'
            : undefined
        }
      />
      {m.ndp && (
        <Check
          label="Learn routes"
          checked={dh.flag('ndproxy_routing', true)}
          onChange={(v) => dh.setFlag('ndproxy_routing', v, true)}
          hint="Set up routes for proxied IPv6 neighbours."
        />
      )}
      {m.ndp && !m.master && (
        <Check
          label="NDP proxy slave"
          checked={dh.flag('ndproxy_slave')}
          onChange={(v) => dh.setFlag('ndproxy_slave', v)}
          hint="Set this interface as external NDP proxy slave."
        />
      )}
    </>
  );
}

function Ra({ dh, ctx, m, e }: Sub) {
  if (!m.ra)
    return (
      <div class="note">
        These settings apply when the RA service runs in server mode (or hybrid mode on a downstream interface).
      </div>
    );
  const flags = raFlags(dh);
  const toggle = (f: string, on: boolean) => {
    const next = RA_FLAGS.map(([k]) => k).filter((k) => (k === f ? on : flags.includes(k)));
    dh.set('ra_flags', next.length ? next : ['none']);
  };
  const num = (k: string, label: string, placeholder: string, hint?: string) => (
    <Text
      label={label}
      value={dh.str(k)}
      onInput={(v) => dh.set(k, v)}
      placeholder={placeholder}
      error={e[k]}
      hint={hint}
    />
  );
  return (
    <>
      <datalist id="dhcp-lifetimes">
        {LIFETIMES.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <Select
        label="Default router"
        value={dh.str('ra_default')}
        onChange={(v) => dh.set('ra_default', v)}
        options={[
          ['', 'automatic (if a local default route exists)'],
          ['1', 'on available prefix'],
          ['2', 'forced'],
        ]}
      />
      <Check
        label="Enable SLAAC"
        checked={dh.flag('ra_slaac', true)}
        onChange={(v) => dh.setFlag('ra_slaac', v, true)}
        hint="Clients configure addresses themselves from the announced prefix."
      />
      {dh.str('ra') === 'server' && (
        <Select
          label="Router priority"
          value={dh.str('ra_preference') || 'medium'}
          onChange={(v) => dh.set('ra_preference', v === 'medium' ? '' : v)}
          options={[
            ['low', 'Low'],
            ['medium', 'Medium'],
            ['high', 'High'],
          ]}
        />
      )}
      {RA_FLAGS.map(([f, l]) => (
        <Check key={f} label={`RA flag: ${l}`} checked={flags.includes(f)} onChange={(v) => toggle(f, v)} />
      ))}
      <Check
        label="RA PIO flag: prefix delegation preferred (P)"
        checked={dh.flag('dhcpv6_pd_preferred')}
        onChange={(v) => dh.setFlag('dhcpv6_pd_preferred', v)}
        hint="Clients should prefer prefix delegation over single addresses. Requires DHCPv6 and DHCPv6-PD."
      />
      {num('ra_pref64', 'NAT64 prefix', '64:ff9b::/96', 'Announce a NAT64 prefix (RFC 8781).')}
      {num('ra_maxinterval', 'Max RA interval', '600', 'Seconds.')}
      {num('ra_mininterval', 'Min RA interval', '200', 'Seconds.')}
      {num('ra_reachabletime', 'RA reachability timer', '0', 'Milliseconds; 0 means unspecified.')}
      {num('ra_retranstime', 'RA retransmission timer', '0', 'Milliseconds; 0 means unspecified.')}
      {num('ra_lifetime', 'RA lifetime', '2700', 'Seconds; 0 means this router is no default router.')}
      {num('ra_mtu', 'RA MTU', ctx.raMtu ?? '', 'Minimum 1280.')}
      {num('ra_hoplimit', 'RA hop limit', ctx.raHoplimit ?? '', 'Maximum 255.')}
      <Text
        label="IPv6 preferred prefix lifetime"
        value={dh.str('max_preferred_lifetime')}
        onInput={(v) => dh.set('max_preferred_lifetime', v)}
        placeholder="45m"
        list="dhcp-lifetimes"
      />
      <Text
        label="IPv6 valid prefix lifetime"
        value={dh.str('max_valid_lifetime')}
        onInput={(v) => dh.set('max_valid_lifetime', v)}
        placeholder="90m"
        list="dhcp-lifetimes"
      />
    </>
  );
}

function Dhcpv6({ dh, ctx, m, e }: Sub) {
  if (!m.v6)
    return (
      <div class="note">
        These settings apply when the DHCPv6 service runs in server mode (or hybrid mode on a downstream interface).
      </div>
    );
  return (
    <>
      <datalist id="dhcp-ntp">
        {ctx.ntpSuggestions.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <Check
        label="DHCPv6 prefix delegation"
        checked={dh.flag('dhcpv6_pd', true)}
        onChange={(v) => dh.setFlag('dhcpv6_pd', v, true)}
      />
      {dh.flag('dhcpv6_pd', true) && (
        <Text
          label="PD minimum length"
          value={dh.str('dhcpv6_pd_min_len')}
          onInput={(v) => dh.set('dhcpv6_pd_min_len', v)}
          placeholder="62"
          error={e.dhcpv6_pd_min_len}
          hint="Minimum prefix length delegated to downstream routers (1–64)."
        />
      )}
      <ListInput
        label="NTP servers"
        values={dh.arr('ntp')}
        onChange={(v) => dh.set('ntp', v)}
        datalist="dhcp-ntp"
        error={e.ntp}
        hint="DHCPv6 option 56 (RFC 5908)."
      />
    </>
  );
}
