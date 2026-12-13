import { expect, test } from 'bun:test';
import type { Section } from '../../lib/uci';
import {
  anyZoneRules,
  describeForward,
  describeRule,
  groupForwards,
  groupRules,
  reach,
  reorderedPrefix,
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

test('moves a rule to the drop target among its siblings and returns only the changed prefix', () => {
  const s = (name: string, type = 'rule'): Section => ({
    '.type': type,
    '.name': name,
    '.anonymous': true,
    '.index': 0,
  });
  const zone = s('z', 'zone');
  const [a, b, c, d, other] = [s('a'), s('b'), s('c'), s('d'), s('x')];
  const all = [zone, a, other, b, c, d];
  const group = [a, b, c, d];
  expect(reorderedPrefix(all, group, d, b)).toEqual(['z', 'a', 'x', 'd', 'b', 'c']);
  expect(reorderedPrefix(all, group, a, c)).toEqual(['z', 'b', 'x', 'c', 'a']);
  expect(reorderedPrefix(all, group, c, c)).toEqual([]);
});
