import { expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import {
  anyZoneRules,
  describeForward,
  describeRule,
  describeShadow,
  groupForwards,
  groupRules,
  logTables,
  logValue,
  offloadType,
  reach,
  shadowedRules,
  snatToNat,
  synflood,
  withOffload,
  withSynflood,
  zonePolicy,
  zoneRefs,
  zoneRenameChanges,
} from './model';

test('describes port forwards, including redirects to the router itself', () => {
  const base = { '.type': 'redirect', '.name': 'x', '.anonymous': true, '.index': 0 };
  expect(
    describeForward({
      ...base,
      src: 'wan',
      proto: 'tcp',
      src_dport: '8443',
      dest_ip: '192.168.1.10',
      dest_port: '443',
    }),
  ).toBe('TCP on wan port 8443 → 192.168.1.10:443');
  expect(describeForward({ ...base, src: 'lan', proto: ['tcp', 'udp'], src_dport: '53' })).toBe(
    'TCP, UDP on lan port 53 → this router port 53',
  );
});

test('groups port forwards by the interface holding the target, in interface order', () => {
  const sec = (type: string, name: string, opts: Record<string, string | string[]>): Section => ({
    '.type': type,
    '.name': name,
    '.anonymous': false,
    '.index': 0,
    ...opts,
  });
  const fwd = (name: string, src_dport: string, dest_ip?: string) =>
    sec('redirect', name, { src_dport, ...(dest_ip ? { dest_ip } : {}) });
  const network = [
    sec('interface', 'lan', { proto: 'static', ipaddr: '192.168.1.1', netmask: '255.255.255.0' }),
    sec('interface', 'infra', { proto: 'static', ipaddr: '192.168.0.1/24' }),
  ];
  const groups = groupForwards(
    [
      fwd('a', '8443', '192.168.1.10'),
      fwd('b', '22', '192.168.1.9'),
      fwd('c', '80', '192.168.1.10'),
      fwd('dns', '53'),
      fwd('nas', '443', '192.168.0.5'),
      fwd('vpn', '51820', '10.8.0.2'),
    ],
    network,
    [],
  );
  expect(groups.map((g) => [g.key, g.forwards.map((f) => f['.name'])])).toEqual([
    ['infra', ['nas']],
    ['lan', ['b', 'c', 'a']],
    ['other', ['vpn']],
    ['router', ['dns']],
  ]);
});

const rule = (name: string, src?: string, dest?: string): Section => ({
  '.type': 'rule',
  '.name': name,
  '.anonymous': true,
  '.index': 0,
  ...(src === undefined ? {} : { src }),
  ...(dest === undefined ? {} : { dest }),
});

test('describes rules as sentences, optionally without the zones', () => {
  const r = {
    ...rule('dns', 'lan'),
    target: 'ACCEPT',
    proto: ['tcp', 'udp'],
    src_ip: '192.168.1.5',
    dest_port: '53',
  };
  expect(describeRule(r)).toBe('Allow TCP, UDP from zone lan (192.168.1.5) to this device port 53');
  expect(describeRule(r, false)).toBe('Allow TCP, UDP from 192.168.1.5 to port 53');
});

test('groups rules by direction in zone order, keeping rule order within a group', () => {
  const rank = (z: string) => ['lan', 'guest', 'wan'].indexOf(z);
  const groups = groupRules(
    [
      rule('a', 'wan'),
      rule('b', 'guest'),
      rule('c', 'wan', 'lan'),
      rule('d', 'wan'),
      rule('e', undefined, 'wan'),
      rule('f', 'lan', 'wan'),
    ],
    rank,
  );
  expect(groups.map((g) => [g.src, g.dest, g.rules.map((r) => r['.name'])])).toEqual([
    ['lan', 'wan', ['f']],
    ['guest', '', ['b']],
    ['wan', '', ['a', 'd']],
    ['wan', 'lan', ['c']],
    ['', 'wan', ['e']],
  ]);
});

test('computes who may reach whom from forwardings, rules and port forwards', () => {
  const s = (type: string, name: string, opts: Record<string, string | string[]>): Section => ({
    '.type': type,
    '.name': name,
    '.anonymous': false,
    '.index': 0,
    ...opts,
  });
  const network = [
    s('interface', 'lan', { proto: 'static', ipaddr: '192.168.1.1/24' }),
    s('interface', 'infra', { proto: 'static', ipaddr: '192.168.0.1/24' }),
  ];
  const fw = [
    s('zone', 'z1', { name: 'lan', network: ['lan'], input: 'REJECT', forward: 'REJECT' }),
    s('zone', 'z2', { name: 'infra', network: ['infra'], input: 'ACCEPT' }),
    s('zone', 'z3', { name: 'wan', network: ['wan'], input: 'REJECT', masq: '1' }),
    s('forwarding', 'f1', { src: 'lan', dest: 'wan' }),
    s('rule', 'r1', { name: 'DNS', src: 'lan', proto: ['tcp', 'udp'], dest_port: '53', target: 'ACCEPT' }),
    s('rule', 'r2', { name: 'Web', src: 'lan', proto: 'tcp', dest_port: '22 80 443', target: 'ACCEPT' }),
    s('rule', 'r3', { name: 'Off', src: 'lan', proto: 'tcp', dest_port: '8080', target: 'ACCEPT', enabled: '0' }),
    s('rule', 'r4', { name: 'Block-Printer', src: 'lan', dest: 'wan', target: 'REJECT' }),
    s('rule', 'r5', { name: 'Ping', src: '*', dest: '*', proto: 'icmp', target: 'ACCEPT' }),
    s('redirect', 'p1', { name: 'nas', src: 'wan', src_dport: '443', dest_ip: '192.168.0.5', dest_port: '443' }),
  ];
  expect(reach(fw, network, 'lan', '')).toEqual({ kind: 'some', allows: ['DNS', 'SSH', 'web'] });
  expect(reach(fw, network, 'infra', '')).toEqual({ kind: 'yes', except: [] });
  expect(reach(fw, network, 'lan', 'wan')).toEqual({ kind: 'yes', except: ['Block-Printer'] });
  expect(reach(fw, network, 'lan', 'infra')).toEqual({ kind: 'no' });
  expect(reach(fw, network, 'wan', 'infra')).toEqual({ kind: 'some', allows: ['port forward nas'] });
  expect(reach(fw, network, 'lan', 'lan')).toEqual({ kind: 'self', forward: 'REJECT' });
  expect(anyZoneRules(fw).map((r) => r.name)).toEqual(['Ping']);
});

test('finds rules that an earlier rule already decides completely', () => {
  const r = (name: string, src: string, dest: string | undefined, opts: Record<string, string | string[]>) => ({
    ...rule(name, src, dest),
    ...opts,
  });
  const fw = [
    r('drop-ssh', 'lan', undefined, { target: 'DROP', proto: 'tcp', dest_port: '22' }),
    r('allow-ssh-admin', 'lan', undefined, { target: 'ACCEPT', proto: 'tcp', dest_port: '22', src_ip: '10.0.0.5' }),
    r('allow-web', 'lan', undefined, { target: 'ACCEPT', dest_port: '80 443' }),
    r('allow-https', 'lan', undefined, { target: 'ACCEPT', proto: 'tcp', dest_port: '443' }),
    r('allow-https-udp', 'lan', undefined, { target: 'ACCEPT', proto: 'tcp udp icmp', dest_port: '443' }),
    r('timed', 'lan', undefined, { target: 'DROP', proto: 'all', start_time: '22:00' }),
    r('after-timed', 'lan', undefined, { target: 'ACCEPT', proto: 'tcp', dest_port: '8080' }),
    r('off', 'lan', undefined, { target: 'DROP', proto: 'all', enabled: '0' }),
    r('after-off', 'lan', undefined, { target: 'ACCEPT', proto: 'udp', dest_port: '53' }),
    r('mark', 'lan', undefined, { target: 'MARK', proto: 'all' }),
    r('lan-dns', 'lan', undefined, { target: 'ACCEPT', proto: 'udp', dest_port: '53', src_ip: '192.168.1.0/24' }),
    r('guest-icmp', 'guest', undefined, { target: 'ACCEPT', proto: 'icmp' }),
    r('any-icmp', '*', undefined, { target: 'DROP', proto: 'icmp' }),
    r('guest-fwd', 'guest', 'wan', { target: 'ACCEPT', proto: 'all' }),
    r('guest-any', 'guest', '*', { target: 'REJECT', proto: 'all', src_ip: '192.168.2.0/24' }),
    r('guest-fwd-host', 'guest', 'wan', { target: 'ACCEPT', proto: 'tcp', src_ip: '192.168.2.10' }),
  ];
  const by = (name: string) => shadowedRules(fw).get(name)?.['.name'];
  // Same group, earlier and broader: proto all/tcp+udp default, port lists and CIDRs cover the later rule.
  expect(by('allow-ssh-admin')).toBe('drop-ssh');
  expect(by('allow-https')).toBe('allow-web');
  // ICMP is outside the earlier rule's TCP + UDP default, and unknown options or disabled rules never cover.
  expect(by('allow-https-udp')).toBeUndefined();
  expect(by('after-timed')).toBeUndefined();
  expect(by('after-off')).toBeUndefined();
  // A MARK rule only tags packets, so it neither covers nor interrupts.
  expect(by('lan-dns')).toBe('after-off');
  // An any-zone rule runs before every zone's own rules, regardless of its position.
  expect(by('guest-icmp')).toBe('any-icmp');
  // Within forward_guest the uci order counts across destinations: guest → * comes after guest → wan here.
  expect(by('guest-fwd')).toBeUndefined();
  expect(by('guest-fwd-host')).toBe('guest-fwd');
  expect(by('guest-any')).toBeUndefined();
  expect(by('drop-ssh')).toBeUndefined();
});

test('explains why a rule never matches', () => {
  const sec = (name: string, src: string, target: string) => ({ ...rule(name, src), name, target });
  expect(describeShadow(sec('b', 'lan', 'ACCEPT'), sec('a', 'lan', 'DROP'))).toBe(
    'Never matches: "a" above (Drop) catches all of this traffic first. Move this rule above it, narrow "a", or delete this rule.',
  );
  expect(describeShadow(sec('b', 'lan', 'ACCEPT'), sec('a', 'lan', 'ACCEPT'))).toBe(
    'Redundant: "a" above (Allow) already does the same for all of this traffic. Delete this rule, or narrow "a".',
  );
  expect(describeShadow(sec('b', 'lan', 'ACCEPT'), sec('a', '*', 'DROP'))).toBe(
    'Never matches: "a" (Drop, any zone → this router) is checked first and catches all of this traffic. Narrow "a", or delete this rule.',
  );
});

const sec = (type: string, name: string, opts: Record<string, string | string[]>): Section => ({
  '.type': type,
  '.name': name,
  '.anonymous': true,
  '.index': 0,
  ...opts,
});

test('renames a zone everywhere it is referenced and finds what deleting it removes', () => {
  const fw = [
    sec('zone', 'z', { name: 'iot' }),
    sec('zone', 'l', { name: 'lan' }),
    sec('forwarding', 'f', { src: 'iot', dest: 'wan' }),
    sec('rule', 'r', { src: 'lan', dest: 'iot' }),
    sec('redirect', 'p', { src: 'wan', dest: 'iot', reflection_zone: ['lan', 'iot'] }),
    sec('nat', 'n', { src: 'iot' }),
    sec('ipset', 'i', { name: 'iot' }),
  ];
  expect(zoneRenameChanges(fw, 'iot', 'things')).toEqual([
    ['z', { name: 'things' }],
    ['f', { src: 'things' }],
    ['r', { dest: 'things' }],
    ['p', { dest: 'things', reflection_zone: ['lan', 'things'] }],
    ['n', { src: 'things' }],
  ]);
  expect(zoneRefs(fw, 'iot').map((s) => s['.name'])).toEqual(['f', 'r', 'p', 'n']);
});

test('converts a legacy SNAT redirect into a NAT rule', () => {
  expect(
    snatToNat(
      sec('redirect', 'x', {
        name: 'old',
        target: 'SNAT',
        src: 'lan',
        dest: 'wan',
        src_dip: '203.0.113.9',
        src_dport: '1000',
        reflection: '0',
        proto: 'tcp',
      }),
    ),
  ).toEqual({ name: 'old', target: 'SNAT', src: 'wan', snat_ip: '203.0.113.9', snat_port: '1000', proto: 'tcp' });
});

test('maps zone log tables, offloading type and SYN-flood protection to their options', () => {
  expect(logTables('3')).toEqual(['filter', 'mangle']);
  expect(logTables('1')).toEqual(['filter']);
  expect(logTables(undefined)).toEqual([]);
  expect(logValue(['mangle'])).toBe('2');
  expect(logValue([])).toBe('');
  expect(offloadType({ flow_offloading: '1', flow_offloading_hw: '1' })).toBe('2');
  expect(offloadType({ flow_offloading_hw: '1' })).toBe('0');
  expect(withOffload({ input: 'REJECT', flow_offloading: '1', flow_offloading_hw: '1' }, '1')).toEqual({
    input: 'REJECT',
    flow_offloading: '1',
    flow_offloading_hw: '',
  });
  expect(synflood({ syn_flood: '1' })).toBe(true);
  expect(synflood({ syn_flood: '1', synflood_protect: '0' })).toBe(false);
  expect(withSynflood({ syn_flood: '1' }, true)).toEqual({ syn_flood: '', synflood_protect: '1' });
});

test('describes targets, extra matches and time restrictions', () => {
  expect(describeRule(sec('rule', 'm', { src: 'lan', target: 'MARK', set_xmark: '0x10', proto: 'all' }), false)).toBe(
    'Mark any traffic (XOR mark 0x10)',
  );
  expect(
    describeRule(
      sec('rule', 't', {
        src: 'lan',
        dest: 'wan',
        target: 'REJECT',
        proto: ['tcp', '47'],
        limit: '10/minute',
        weekdays: 'Mon Tue',
        start_time: '08:00:00',
        ipset: 'kids',
      }),
      false,
    ),
  ).toBe('Reject TCP, GRE; ipset kids, limit 10/minute, only Mon Tue 08:00:00-23:59:59');
});

test('shadow detection treats negations, ranges and protocol numbers conservatively', () => {
  const fw = [
    sec('rule', 'tcp-num', { src: 'lan', target: 'DROP', proto: '6' }),
    sec('rule', 'tcp-name', { src: 'lan', target: 'ACCEPT', proto: 'tcp', dest_port: '22' }),
    sec('rule', 'not-ssh', { src: 'wan', target: 'DROP', proto: 'tcp', dest_port: '!22' }),
    sec('rule', 'ssh', { src: 'wan', target: 'ACCEPT', proto: 'tcp', dest_port: '22' }),
    sec('rule', 'range', { src: 'guest', target: 'DROP', src_ip: '192.168.3.10-192.168.3.20', limit_burst: '5' }),
    sec('rule', 'in-range', { src: 'guest', target: 'ACCEPT', src_ip: '192.168.3.10-192.168.3.20' }),
    sec('rule', 'dev', { src: 'iot', target: 'DROP', proto: 'all', device: 'eth1', direction: 'in' }),
    sec('rule', 'after-dev', { src: 'iot', target: 'ACCEPT', proto: 'udp' }),
  ];
  const by = (name: string) => shadowedRules(fw).get(name)?.['.name'];
  expect(by('tcp-name')).toBe('tcp-num');
  expect(by('ssh')).toBeUndefined();
  expect(by('in-range')).toBe('range');
  expect(by('after-dev')).toBeUndefined();
});

test('zones without their own policy use the global defaults', () => {
  const fw = [
    sec('defaults', 'd', { input: 'ACCEPT', forward: 'reject' }),
    sec('zone', 'z', { name: 'lab', network: ['lab'] }),
  ];
  expect(zonePolicy(fw, fw[1], 'input')).toBe('ACCEPT');
  expect(zonePolicy(fw, fw[1], 'output')).toBe('DROP');
  expect(reach(fw, [], 'lab', '')).toEqual({ kind: 'yes', except: [] });
  expect(reach(fw, [], 'lab', 'lab')).toEqual({ kind: 'self', forward: 'REJECT' });
});

test('negated MACs never cover and the family option is normalised', () => {
  const fw = [
    sec('rule', 'not-two', {
      src: 'lan',
      target: 'DROP',
      proto: 'all',
      src_mac: ['!aa:bb:cc:00:00:01', '!aa:bb:cc:00:00:02'],
    }),
    sec('rule', 'one', { src: 'lan', target: 'ACCEPT', proto: 'all', src_mac: ['!aa:bb:cc:00:00:01'] }),
    sec('rule', 'v6-only', { src: 'wan', target: 'DROP', proto: 'all', family: '6' }),
    sec('rule', 'v4-host', { src: 'wan', target: 'ACCEPT', proto: 'all', src_ip: '198.51.100.7' }),
  ];
  const by = (name: string) => shadowedRules(fw).get(name)?.['.name'];
  expect(by('one')).toBeUndefined();
  expect(by('v4-host')).toBeUndefined();
});

test('labels an unset protocol with the firewall default', () => {
  expect(describeRule(sec('rule', 'u', { src: 'lan', target: 'ACCEPT', dest_port: '8080' }), false)).toBe(
    'Allow TCP, UDP to port 8080',
  );
});
