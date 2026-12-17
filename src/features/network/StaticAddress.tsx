import type { useDraft } from '../../lib/draft';
import { intToIp4, isIp4, isIp6, maskToPrefix, parseCidr4, subnet } from '../../lib/net';
import { list, opt, type Section } from '../../lib/uci';
import { ListInput, Text } from '../../ui/kit';
import { isCidr6, isIp6Addr } from './iface';

type Draft = ReturnType<typeof useDraft>;

// ipaddr + netmask become one CIDR list, so single and multiple addresses edit the same way.
export function initialAddrs(s: Section | undefined): string[] {
  const mask = opt(s, 'netmask');
  return list(s, 'ipaddr').map((a) => (a.includes('/') || !mask ? a : `${a}/${maskToPrefix(mask) ?? 24}`));
}

function broadcastOf(addrs: string[]) {
  const c = parseCidr4(addrs[0] ?? '');
  const net = c && subnet(c.ip, c.prefix);
  return net ? intToIp4(net.broadcast) : undefined;
}

export function staticErrors(d: Draft, addrs: string[]) {
  const gw = d.str('gateway');
  return {
    addrs: addrs.some((a) => !parseCidr4(a)) && 'Use the form 192.168.1.1/24',
    gateway:
      gw !== '' &&
      (!isIp4(gw)
        ? 'Invalid IPv4 address'
        : addrs.some((a) => a.split('/')[0] === gw) && 'The gateway address must not be a local IP address'),
    broadcast: d.str('broadcast') !== '' && !isIp4(d.str('broadcast')) && 'Invalid IPv4 address',
    ip6addr: d.arr('ip6addr').some((a) => !isIp6Addr(a)) && 'Invalid IPv6 address',
    ip6gw: d.str('ip6gw') !== '' && !isIp6(d.str('ip6gw')) && 'Invalid IPv6 address',
    ip6prefix: d.arr('ip6prefix').some((a) => !isCidr6(a)) && 'Use the form 2001:db8::/48',
  };
}

export function StaticAddress(props: {
  d: Draft;
  addrs: string[];
  setAddrs: (v: string[]) => void;
  errors: ReturnType<typeof staticErrors>;
  wanGateway?: string;
}) {
  const { d, errors } = props;
  return (
    <>
      <ListInput
        label="IPv4 addresses"
        values={props.addrs}
        onChange={props.setAddrs}
        placeholder="192.168.1.1/24"
        validate={(v) => !!parseCidr4(v)}
        error={errors.addrs}
      />
      <Text
        label="IPv4 gateway"
        value={d.str('gateway')}
        onInput={(v) => d.set('gateway', v)}
        error={errors.gateway}
        placeholder={props.wanGateway ?? 'optional'}
      />
      <Text
        label="IPv4 broadcast"
        value={d.str('broadcast')}
        onInput={(v) => d.set('broadcast', v)}
        error={errors.broadcast}
        placeholder={broadcastOf(props.addrs) ?? ''}
      />
      <ListInput
        label="IPv6 addresses"
        values={d.arr('ip6addr')}
        onChange={(v) => d.set('ip6addr', v)}
        placeholder="fd00::1/64"
        validate={isIp6Addr}
        error={errors.ip6addr}
      />
      <Text
        label="IPv6 gateway"
        value={d.str('ip6gw')}
        onInput={(v) => d.set('ip6gw', v)}
        error={errors.ip6gw}
        placeholder="optional"
      />
      <ListInput
        label="IPv6 routed prefix"
        values={d.arr('ip6prefix')}
        onChange={(v) => d.set('ip6prefix', v)}
        placeholder="2001:db8:1::/48"
        validate={isCidr6}
        error={errors.ip6prefix}
        hint="Public prefix routed to this device for distribution to clients."
      />
    </>
  );
}
