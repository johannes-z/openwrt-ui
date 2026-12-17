import { expect, test } from 'bun:test';
import { parseIptables } from './iptables';

const out = `Chain INPUT (policy ACCEPT 0 packets, 0 bytes)
num      pkts      bytes target     prot opt in     out     source               destination
1        1290    98123 ACCEPT     all  --  lo     *       0.0.0.0/0            0.0.0.0/0            /* !fw3 */
2       52311 41234567 input_rule  all  --  *      *       0.0.0.0/0            0.0.0.0/0            /* !fw3: Custom input rule chain */
3           0        0 ACCEPT     tcp  --  *      *       !10.0.0.0/8          0.0.0.0/0            tcp dpt:22

Chain input_rule (1 references)
num      pkts      bytes target     prot opt in     out     source               destination

Chain zone_wan_input (1 references)
num      pkts      bytes target     prot opt in     out     source               destination
1          12      860            udp  --  eth0   *       0.0.0.0/0            0.0.0.0/0            udp dpt:68
`;

test('parses chains, policies, references and rules with options and fw3 comments', () => {
  const chains = parseIptables(out);
  expect(chains.map((c) => [c.name, c.policy?.target, c.references, c.rules.length])).toEqual([
    ['INPUT', 'ACCEPT', undefined, 3],
    ['input_rule', undefined, 1, 0],
    ['zone_wan_input', undefined, 1, 1],
  ]);
  const [lo, jump, ssh] = chains[0]?.rules ?? [];
  expect(lo).toMatchObject({
    num: 1,
    packets: 1290,
    bytes: 98123,
    target: 'ACCEPT',
    in: 'lo',
    comment: '',
    options: '',
  });
  expect(jump).toMatchObject({ target: 'input_rule', bytes: 41234567, comment: 'Custom input rule chain' });
  expect(ssh).toMatchObject({ proto: 'tcp', source: '!10.0.0.0/8', options: 'tcp dpt:22' });
  expect(chains[2]?.rules[0]).toMatchObject({ target: '', proto: 'udp', in: 'eth0', options: 'udp dpt:68' });
});
