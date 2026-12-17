import { describe, expect, test } from 'bun:test';
import {
  availableTypes,
  canonical,
  type Ctx,
  dropHidden,
  fieldErrors,
  linkSpeeds,
  validQosMap,
  visible,
  FIELDS,
} from './deviceModel';

const ctx = (type: Ctx['type'], values: Record<string, string>, extra: Partial<Ctx> = {}): Ctx => ({
  type,
  v: (k) => values[k] ?? '',
  isNew: true,
  bridgePort: false,
  hasPse: false,
  speeds: [],
  tables: [],
  ...extra,
});
const field = (key: string) => {
  const f = FIELDS.find((x) => x.key === key);
  if (!f) throw new Error(key);
  return f;
};

describe('device types', () => {
  test('offers bonding and VRF only with their kernel modules', () => {
    expect(availableTypes({ bonding: false, vrf: false })).toEqual([
      '',
      'bridge',
      '8021q',
      '8021ad',
      'macvlan',
      'veth',
    ]);
    expect(availableTypes({ bonding: true, vrf: true })).toContain('vrf');
    expect(availableTypes({ bonding: true, vrf: false })[1]).toBe('bonding');
  });
});

describe('linkSpeeds', () => {
  test('lists distinct speeds the device reports', () => {
    expect(
      linkSpeeds({ 'link-supported': ['10baseT-H', '10baseT-F', '100baseT-F', '1000baseT-F', '2500baseX-F'] }),
    ).toEqual([10, 100, 1000, 2500]);
  });
  test('falls back to all standard speeds', () => {
    expect(linkSpeeds(undefined)[0]).toBe(10);
    expect(linkSpeeds({}).at(-1)).toBe(1600000);
  });
});

describe('validation', () => {
  test('QoS maps need two priorities', () => {
    expect(validQosMap('1:2')).toBe(true);
    expect(validQosMap('1')).toBe(false);
    expect(validQosMap('4294967296:1')).toBe(false);
  });
  test('a VLAN MTU may not exceed its parent', () => {
    expect(fieldErrors(ctx('8021q', { mtu: '1504' }, { parentMtu: 1500 })).mtu).toBe(
      'Must not exceed the parent device MTU of 1500',
    );
    expect(fieldErrors(ctx('8021q', { mtu: '1500' }, { parentMtu: 1500 })).mtu).toBeUndefined();
  });
  test('the query response interval must stay below the query interval', () => {
    const c = ctx('bridge', { igmp_snooping: '1', query_interval: '100', query_response_interval: '100' });
    expect(fieldErrors(c).query_response_interval).toBe('Must be lower than the query interval');
  });
  test('hidden fields are not validated', () => {
    expect(fieldErrors(ctx('bridge', { hello_time: '99' })).hello_time).toBeUndefined();
    expect(fieldErrors(ctx('bridge', { stp: '1', hello_time: '99' })).hello_time).toBeDefined();
  });
});

describe('visibility', () => {
  test('follows the bonding policy and monitoring mode', () => {
    expect(visible(field('packets_per_port'), ctx('bonding', {}))).toBe(true);
    expect(visible(field('packets_per_port'), ctx('bonding', { policy: '802.3ad' }))).toBe(false);
    expect(visible(field('min_links'), ctx('bonding', { policy: '4' }))).toBe(true);
    expect(visible(field('arp_target'), ctx('bonding', {}))).toBe(false);
    expect(visible(field('arp_target'), ctx('bonding', { monitor_mode: 'arp' }))).toBe(true);
  });
  test('bridge port and PoE options need a bridge port or PSE hardware', () => {
    expect(visible(field('learning'), ctx('', {}))).toBe(false);
    expect(visible(field('learning'), ctx('', {}, { bridgePort: true }))).toBe(true);
    expect(visible(field('pse'), ctx('', {}, { hasPse: true }))).toBe(true);
  });
  test('the querier options default to the IGMP snooping state', () => {
    expect(visible(field('robustness'), ctx('bridge', { igmp_snooping: '1' }))).toBe(true);
    expect(visible(field('robustness'), ctx('bridge', { igmp_snooping: '1', multicast_querier: '0' }))).toBe(false);
  });
});

describe('canonical', () => {
  test('maps netifd numeric enums to names', () => {
    expect(canonical('4', ['active-backup', 'balance-rr', 'balance-xor', 'broadcast', '802.3ad'], 'balance-rr')).toBe(
      '802.3ad',
    );
    expect(canonical('', ['', 'loose', 'strict'], '')).toBe('');
    expect(canonical('2', ['', 'loose', 'strict'], '')).toBe('strict');
  });
});

describe('dropHidden', () => {
  test('drops options of another type from a new section but keeps existing ones', () => {
    const c = ctx('8021q', {});
    expect(dropHidden({ name: 'x', stp: '1', vid: '5' }, {}, c)).toEqual({ name: 'x', vid: '5' });
    expect(dropHidden({ stp: '1' }, { stp: '1' }, c)).toEqual({ stp: '1' });
  });
});
