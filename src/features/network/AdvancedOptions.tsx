import type { useDraft } from '../../lib/draft';
import { Check, ListInput, Select, Text } from '../../ui/kit';
import { hasSourcefilter, inRange, isHexHint, isIp6HostId, isIpAddr, isUint } from './iface';

type Draft = ReturnType<typeof useDraft>;

const TABLE_RE = /^[\w.-]+$/;

// netifd only honours ip6hint for assignments of /33 to /64.
const hintApplies = (d: Draft) => inRange(d.str('ip6assign'), 33, 64);

// Hidden custom DNS servers (peer DNS in use) are kept but not validated, as LuCI does.
export const dnsShown = (d: Draft, needsPeerdnsOff: boolean) => !needsPeerdnsOff || !d.flag('peerdns', true);

export function advancedErrors(d: Draft, showDns: boolean) {
  const uint = (k: string) => d.str(k) !== '' && !isUint(d.str(k)) && 'Must be a non-negative integer';
  const table = (k: string) => d.str(k) !== '' && !TABLE_RE.test(d.str(k)) && 'Use a table number or name';
  return {
    dns: showDns && d.arr('dns').some((x) => !isIpAddr(x)) && 'Invalid DNS server address',
    dns_metric: uint('dns_metric'),
    metric: uint('metric'),
    ip4table: table('ip4table'),
    ip6table: table('ip6table'),
    ip6assign: d.str('ip6assign') !== '' && !inRange(d.str('ip6assign'), 0, 128) && 'Must be 0–128',
    ip6hint:
      hintApplies(d) && d.str('ip6hint') !== '' && !isHexHint(d.str('ip6hint')) && 'Expecting a hexadecimal hint',
    ip6ifaceid: d.str('ip6ifaceid') !== '' && !isIp6HostId(d.str('ip6ifaceid')) && 'Use eui64, random or e.g. ::1',
    ip6weight: uint('ip6weight'),
  };
}

const MULTIPATH: [string, string][] = [
  ['', 'Off'],
  ['on', 'On (no special configuration)'],
  ['master', 'Master (default route for all traffic)'],
  ['backup', 'Backup (hot standby)'],
  ['handover', 'Handover (cold standby)'],
];

// Options netifd supports for every protocol, as on LuCI's Advanced Settings tab.
export function AdvancedOptions(props: {
  d: Draft;
  proto: string;
  peerdns: boolean;
  dnsNeedsPeerdnsOff: boolean;
  mptcp: boolean;
  rtTables: [number, string][];
  prefixClasses: [string, string][];
  errors: ReturnType<typeof advancedErrors>;
}) {
  const { d, errors } = props;
  const tables = props.rtTables.map(([id, n]) => <option key={n} value={n} label={`${n} (${id})`} />);
  return (
    <>
      <datalist id="iface-rt-tables">{tables}</datalist>
      <datalist id="iface-ip6class">
        {props.prefixClasses.map(([v, l]) => (
          <option key={v} value={v} label={l} />
        ))}
      </datalist>
      <Check
        label="Use default gateway"
        checked={d.flag('defaultroute', true)}
        onChange={(v) => d.setFlag('defaultroute', v, true)}
        hint="If unchecked, no default route is configured."
      />
      {props.peerdns && (
        <Check
          label="Use DNS servers advertised by peer"
          checked={d.flag('peerdns', true)}
          onChange={(v) => d.setFlag('peerdns', v, true)}
        />
      )}
      {dnsShown(d, props.dnsNeedsPeerdnsOff) && (
        <ListInput
          label="Custom DNS servers"
          values={d.arr('dns')}
          onChange={(v) => d.set('dns', v)}
          placeholder="1.1.1.1"
          validate={isIpAddr}
          error={errors.dns}
        />
      )}
      <Text
        label="DNS weight"
        value={d.str('dns_metric')}
        onInput={(v) => d.set('dns_metric', v)}
        placeholder="0"
        error={errors.dns_metric}
        hint="resolv.conf entries are sorted by this weight."
      />
      <Text
        label="Gateway metric"
        value={d.str('metric')}
        onInput={(v) => d.set('metric', v)}
        placeholder="0"
        error={errors.metric}
        hint="Routes with a lower metric are preferred."
      />
      {props.mptcp && (
        <Select
          label="Multi-Path TCP"
          value={d.str('multipath')}
          onChange={(v) => d.set('multipath', v)}
          options={MULTIPATH}
          hint="For packets originating from this device, e.g. VPN."
        />
      )}
      <Text
        label="Override IPv4 routing table"
        value={d.str('ip4table')}
        onInput={(v) => d.set('ip4table', v)}
        list="iface-rt-tables"
        error={errors.ip4table}
      />
      <Text
        label="Override IPv6 routing table"
        value={d.str('ip6table')}
        onInput={(v) => d.set('ip6table', v)}
        list="iface-rt-tables"
        error={errors.ip6table}
      />
      {hasSourcefilter(props.proto) && (
        <Check
          label="IPv6 source routing"
          checked={d.flag('sourcefilter', true)}
          onChange={(v) => d.setFlag('sourcefilter', v, true)}
          hint="Handle multiple uplinks with source-based policy routing."
        />
      )}
      <Check
        label="Delegate IPv6 prefixes"
        checked={d.flag('delegate', true)}
        onChange={(v) => d.setFlag('delegate', v, true)}
        hint="Allow downstream delegation of IPv6 prefixes available on this interface."
      />
      <Text
        label="IPv6 assignment length"
        value={d.str('ip6assign')}
        onInput={(v) => d.set('ip6assign', v)}
        placeholder="disabled"
        error={errors.ip6assign}
        hint="Assign a part of this length of every public IPv6 prefix to this interface, e.g. 64."
      />
      {hintApplies(d) && (
        <Text
          label="IPv6 assignment hint"
          value={d.str('ip6hint')}
          onInput={(v) => d.set('ip6hint', v)}
          placeholder="0"
          mono
          error={errors.ip6hint}
          hint="Hexadecimal subprefix ID to assign for this interface."
        />
      )}
      <ListInput
        label="IPv6 prefix filter"
        values={d.arr('ip6class')}
        onChange={(v) => d.set('ip6class', v)}
        datalist="iface-ip6class"
        placeholder="local"
        hint="If set, downstream subnets are only allocated from these prefix classes."
      />
      <Text
        label="IPv6 suffix"
        value={d.str('ip6ifaceid')}
        onInput={(v) => d.set('ip6ifaceid', v)}
        placeholder="::1"
        mono
        error={errors.ip6ifaceid}
        hint="eui64, random, or a fixed value like ::1 appended to a received prefix."
      />
      <Text
        label="IPv6 preference"
        value={d.str('ip6weight')}
        onInput={(v) => d.set('ip6weight', v)}
        placeholder="0"
        error={errors.ip6weight}
        hint="Interfaces with a higher value get subnets allocated first."
      />
      <Check
        label="Force link"
        checked={d.flag('force_link', props.proto === 'static')}
        onChange={(v) => d.setFlag('force_link', v, props.proto === 'static')}
        hint="Set addresses and routes even when the link is down."
      />
    </>
  );
}
