import { expect, test } from 'bun:test';
import { hasLegacyRules, parseNft } from './nft';

const ruleset = {
  nftables: [
    { metainfo: { version: '1.1.1', release_name: 'Commodore Bullmoose #2', json_schema_version: 1 } },
    { table: { family: 'inet', name: 'fw4', handle: 1 } },
    {
      chain: {
        family: 'inet',
        table: 'fw4',
        name: 'input',
        handle: 1,
        type: 'filter',
        hook: 'input',
        prio: 0,
        policy: 'drop',
      },
    },
    { chain: { family: 'inet', table: 'fw4', name: 'input_wan', handle: 2 } },
    { counter: { family: 'inet', table: 'fw4', name: 'cnt_ssh', handle: 9, packets: 7, bytes: 420 } },
    {
      rule: {
        family: 'inet',
        table: 'fw4',
        chain: 'input',
        handle: 10,
        comment: '!fw4: Accept traffic from loopback',
        expr: [
          { match: { op: '==', left: { meta: { key: 'iif' } }, right: 'lo' } },
          { counter: { packets: 12, bytes: 3400 } },
          { accept: null },
        ],
      },
    },
    {
      rule: {
        family: 'inet',
        table: 'fw4',
        chain: 'input',
        handle: 11,
        expr: [
          {
            vmap: {
              key: { ct: { key: 'state' } },
              data: {
                set: [
                  ['established', { accept: null }],
                  ['related', { accept: null }],
                ],
              },
            },
          },
        ],
      },
    },
    {
      rule: {
        family: 'inet',
        table: 'fw4',
        chain: 'input',
        handle: 12,
        expr: [
          { match: { op: '==', left: { meta: { key: 'iifname' } }, right: { set: ['wan', 'pppoe-wan'] } } },
          { jump: { target: 'input_wan' } },
        ],
      },
    },
    {
      rule: {
        family: 'inet',
        table: 'fw4',
        chain: 'input_wan',
        handle: 13,
        comment: '!fw4: Allow-SSH',
        expr: [
          { match: { op: '==', left: { meta: { key: 'l4proto' } }, right: 'tcp' } },
          { match: { op: '==', left: { payload: { protocol: 'tcp', field: 'dport' } }, right: 22 } },
          {
            match: {
              op: '==',
              left: { payload: { protocol: 'ip', field: 'saddr' } },
              right: { prefix: { addr: '10.0.0.0', len: 8 } },
            },
          },
          { limit: { rate: 10, per: 'second', burst: 5 } },
          { counter: 'cnt_ssh' },
          { reject: { type: 'tcp reset' } },
        ],
      },
    },
    {
      rule: {
        family: 'inet',
        table: 'fw4',
        chain: 'input_wan',
        handle: 14,
        expr: ['flow add @ft', { snat: { family: 'ip', addr: '203.0.113.5', port: 4000, flags: ['random'] } }],
      },
    },
  ],
};

test('turns nft JSON into tables, chains and readable rules with counters and jumps', () => {
  const [t] = parseNft(ruleset);
  expect(t?.family).toBe('inet');
  expect(t?.chains.map((c) => [c.name, c.hook, c.policy])).toEqual([
    ['input', 'input', 'drop'],
    ['input_wan', undefined, undefined],
  ]);
  const [lo, vmap, jump] = t?.chains[0]?.rules ?? [];
  expect(lo).toEqual({
    comment: 'Accept traffic from loopback',
    counter: { packets: 12, bytes: 3400 },
    matches: [{ text: 'Ingress device id is lo' }],
    actions: [{ text: 'Accept packet' }],
  });
  expect(vmap?.matches[0]?.text).toBe('Verdict map: Conntrack state is established or related');
  expect(vmap?.actions.map((a) => a.text)).toEqual(['established: Accept packet', 'related: Accept packet']);
  expect(jump?.matches[0]?.text).toBe('Ingress device name in set { wan, pppoe-wan }');
  expect(jump?.actions[0]).toEqual({ text: 'Continue in', jump: 'input_wan' });
  const [ssh, flow] = t?.chains[1]?.rules ?? [];
  expect(ssh?.matches.map((m) => m.text)).toEqual([
    'IP protocol is TCP',
    'TCP destination port is 22',
    'Source IP is 10.0.0.0/8',
    'At most 10 packets per second, burst of 5 packets',
  ]);
  expect(ssh?.counter).toEqual({ packets: 7, bytes: 420 });
  expect(ssh?.actions).toEqual([{ text: 'Reject packet with TCP reset' }]);
  expect(flow?.actions.map((a) => a.text)).toEqual([
    'Utilize flow table ft',
    'Rewrite source to 203.0.113.5, port 4000',
  ]);
  expect(flow?.actions[1]?.title).toBe('Randomize source port mapping');
});

test('accepts an empty or malformed ruleset without throwing', () => {
  expect(parseNft({})).toEqual([]);
  expect(parseNft(null)).toEqual([]);
  expect(parseNft({ nftables: [{ rule: { family: 'ip', table: 'x', chain: 'y', expr: [] } }] })).toEqual([]);
});

test('detects legacy iptables rules like LuCI', () => {
  expect(hasLegacyRules('*filter\n:INPUT ACCEPT [0:0]\n:FORWARD ACCEPT [0:0]\nCOMMIT\n')).toBe(false);
  expect(hasLegacyRules('*filter\n:INPUT DROP [0:0]\nCOMMIT\n')).toBe(true);
  expect(hasLegacyRules('*filter\n:INPUT ACCEPT [0:0]\n-A INPUT -j ACCEPT\nCOMMIT\n')).toBe(true);
});
