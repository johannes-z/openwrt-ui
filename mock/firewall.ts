import type { MockSection } from './uci-format.ts';

const vals = (v: string | string[] | undefined) => (v === undefined ? [] : [v].flat().flatMap((x) => x.split(/\s+/)));
const one = (s: MockSection, k: string) => vals(s.options[k])[0];

// Stable, slowly growing counters so a refresh shows plausible traffic instead of random jumps.
function counter(key: string, uptime: number) {
  let h = 7;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  const packets = Math.round(((h % 900) + 5) * (uptime / 600));
  return { packets, bytes: packets * (60 + (h % 1400)) };
}

const VERDICT: Record<string, string> = { ACCEPT: 'accept', DROP: 'drop', REJECT: 'reject' };

export function nftRuleset(fw: MockSection[], uptime: number) {
  const defaults = fw.find((s) => s.type === 'defaults');
  const zones = fw.filter((s) => s.type === 'zone');
  const on = (s: MockSection) => one(s, 'enabled') !== '0';
  const out: unknown[] = [
    { metainfo: { version: '1.1.1', release_name: 'Commodore Bullmoose #2', json_schema_version: 1 } },
    { table: { family: 'inet', name: 'fw4', handle: 1 } },
  ];
  let handle = 1;
  const chain = (name: string, hook?: [string, number, string]) =>
    out.push({
      chain: {
        family: 'inet',
        table: 'fw4',
        name,
        handle: handle++,
        ...(hook && { type: hook[0] === 'srcnat' || hook[0] === 'dstnat' ? 'nat' : 'filter' }),
        ...(hook && {
          hook: hook[0] === 'srcnat' ? 'postrouting' : hook[0] === 'dstnat' ? 'prerouting' : hook[0],
          prio: hook[1],
          policy: hook[2],
        }),
      },
    });
  const rule = (ch: string, expr: unknown[], comment?: string) =>
    out.push({
      rule: {
        family: 'inet',
        table: 'fw4',
        chain: ch,
        handle: handle++,
        ...(comment && { comment: `!fw4: ${comment}` }),
        expr: [...expr.slice(0, -1), { counter: counter(`${ch}/${handle}`, uptime) }, ...expr.slice(-1)],
      },
    });
  const match = (left: unknown, right: unknown, op = '==') => ({ match: { op, left, right } });
  const meta = (key: string) => ({ meta: { key } });
  const devs = (z: MockSection) => vals(z.options.network).map((n) => (n === 'lan' ? 'br-lan' : n));
  const proto = (r: MockSection) => {
    const p = vals(r.options.proto);
    const list = p.length ? p : ['tcp', 'udp'];
    return list.includes('all') ? [] : [match(meta('l4proto'), list.length > 1 ? { set: list } : list[0])];
  };
  const port = (r: MockSection, k: string) =>
    one(r, k) ? [match({ payload: { protocol: 'th', field: 'dport' } }, Number(one(r, k)) || one(r, k))] : [];
  const dflt = (k: string) => (defaults ? one(defaults, k) : undefined);
  const policy = (k: string) => (dflt(k) ?? 'DROP').toLowerCase();

  chain('input', ['input', 0, policy('input')]);
  rule('input', [match(meta('iif'), 'lo'), { accept: null }], 'Accept traffic from loopback');
  rule(
    'input',
    [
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
    'Handle inbound flows',
  );
  for (const z of zones)
    rule('input', [match(meta('iifname'), { set: devs(z) }), { jump: { target: `input_${one(z, 'name') ?? ''}` } }]);
  chain('forward', ['forward', 0, policy('forward')]);
  if (dflt('flow_offloading') === '1')
    rule(
      'forward',
      [match(meta('l4proto'), { set: ['tcp', 'udp'] }), 'flow add @ft'],
      'Hardware/software flow offloading',
    );
  for (const z of zones)
    rule('forward', [
      match(meta('iifname'), { set: devs(z) }),
      { jump: { target: `forward_${one(z, 'name') ?? ''}` } },
    ]);
  chain('output', ['output', 0, policy('output')]);
  rule('output', [match(meta('oif'), 'lo'), { accept: null }], 'Accept traffic towards loopback');

  for (const z of zones) {
    const name = one(z, 'name') ?? '';
    chain(`input_${name}`);
    for (const r of fw.filter((s) => s.type === 'rule' && on(s) && one(s, 'src') === name && !one(s, 'dest')))
      rule(
        `input_${name}`,
        [...proto(r), ...port(r, 'dest_port'), { [VERDICT[one(r, 'target') ?? 'DROP'] ?? 'accept']: null }],
        one(r, 'name'),
      );
    rule(`input_${name}`, [{ jump: { target: `${(one(z, 'input') ?? 'DROP').toLowerCase()}_from_${name}` } }]);
    chain(`forward_${name}`);
    for (const f of fw.filter((s) => s.type === 'forwarding' && one(s, 'src') === name))
      rule(
        `forward_${name}`,
        [
          match(meta('oifname'), { set: devs(zones.find((x) => one(x, 'name') === one(f, 'dest')) ?? z) }),
          { accept: null },
        ],
        `Accept ${name} to ${one(f, 'dest') ?? ''} forwarding`,
      );
    rule(`forward_${name}`, [{ jump: { target: `${(one(z, 'forward') ?? 'DROP').toLowerCase()}_to_${name}` } }]);
    for (const v of ['accept', 'drop', 'reject']) {
      chain(`${v}_from_${name}`);
      rule(`${v}_from_${name}`, [
        match(meta('iifname'), { set: devs(z) }),
        v === 'reject' ? { jump: { target: 'handle_reject' } } : { [v]: null },
      ]);
      chain(`${v}_to_${name}`);
      rule(`${v}_to_${name}`, [
        match(meta('oifname'), { set: devs(z) }),
        v === 'reject' ? { jump: { target: 'handle_reject' } } : { [v]: null },
      ]);
    }
  }
  chain('handle_reject');
  rule('handle_reject', [match(meta('l4proto'), 'tcp'), { reject: { type: 'tcp reset' } }], 'Reject TCP traffic');
  rule('handle_reject', [{ reject: { type: 'icmpx', expr: 'port-unreachable' } }], 'Reject any other traffic');

  chain('dstnat', ['dstnat', -100, 'accept']);
  for (const r of fw.filter((s) => s.type === 'redirect' && on(s) && (one(s, 'target') ?? 'DNAT') === 'DNAT')) {
    const ip = one(r, 'dest_ip');
    const p = Number(one(r, 'dest_port') ?? one(r, 'src_dport')) || undefined;
    rule(
      'dstnat',
      [
        ...proto(r),
        ...port(r, 'src_dport'),
        ip ? { dnat: { family: 'ip', addr: ip, ...(p && { port: p }) } } : { redirect: p ? { port: p } : null },
      ],
      one(r, 'name'),
    );
  }
  chain('srcnat', ['srcnat', 100, 'accept']);
  for (const z of zones.filter((x) => one(x, 'masq') === '1'))
    rule(
      'srcnat',
      [match(meta('nfproto'), 'ipv4'), match(meta('oifname'), { set: devs(z) }), { masquerade: null }],
      `Masquerade IPv4 ${one(z, 'name') ?? ''} traffic`,
    );
  for (const n of fw.filter((s) => s.type === 'nat' && on(s))) {
    const t = (one(n, 'target') ?? 'MASQUERADE').toUpperCase();
    rule(
      'srcnat',
      [
        ...(one(n, 'src_ip') ? [match({ payload: { protocol: 'ip', field: 'saddr' } }, one(n, 'src_ip'))] : []),
        t === 'SNAT'
          ? { snat: { family: 'ip', addr: one(n, 'snat_ip') } }
          : t === 'MASQUERADE'
            ? { masquerade: null }
            : { accept: null },
      ],
      one(n, 'name'),
    );
  }
  chain('mangle_forward', ['forward', -150, 'accept']);
  for (const z of zones.filter((x) => one(x, 'mtu_fix') === '1'))
    rule(
      'mangle_forward',
      [
        match(meta('oifname'), { set: devs(z) }),
        match({ '&': [{ payload: { protocol: 'tcp', field: 'flags' } }, ['syn', 'rst']] }, 'syn'),
        { mangle: { key: { 'tcp option': { name: 'maxseg', field: 'size' } }, value: { rt: { key: 'mtu' } } } },
      ],
      `Zone ${one(z, 'name') ?? ''} egress MTU fixing`,
    );
  return { nftables: out };
}

// `iptables --line-numbers -nvxL -t <table>` of a router where an old package left legacy iptables rules behind.
export function iptablesList(v6: boolean, table: string, uptime: number) {
  const head = 'num      pkts      bytes target     prot opt in     out     source               destination';
  const any = v6 ? '::/0' : '0.0.0.0/0';
  const c = (k: string) => counter(`${v6}/${table}/${k}`, uptime);
  const row = (n: number, k: string, target: string, prot: string, inn: string, src: string, opts = '') =>
    `${String(n).padEnd(5)}${String(c(k).packets).padStart(8)} ${String(c(k).bytes).padStart(10)} ${target.padEnd(10)} ${prot.padEnd(4)} --  ${inn.padEnd(6)} *       ${src.padEnd(20)} ${any.padEnd(20)} ${opts}`;
  const policy = (name: string) => `Chain ${name} (policy ACCEPT ${c(name).packets} packets, ${c(name).bytes} bytes)`;
  if (table === 'filter')
    return [
      policy('INPUT'),
      head,
      row(1, 'i1', 'MINIUPNPD', 'all', 'wan', any),
      '',
      policy('FORWARD'),
      head,
      row(1, 'f1', 'MINIUPNPD', 'all', 'wan', any),
      '',
      policy('OUTPUT'),
      head,
      '',
      'Chain MINIUPNPD (2 references)',
      head,
      row(1, 'm1', 'ACCEPT', 'tcp', '*', any, '/* upnp: NAS */ tcp dpt:32400'),
      '',
    ].join('\n');
  return [policy('PREROUTING'), head, '', policy('POSTROUTING'), head, '', policy('OUTPUT'), head, ''].join('\n');
}

export function iptablesSave(v6: boolean) {
  return v6
    ? '# Generated by ip6tables-save v1.8.10\n*filter\n:INPUT ACCEPT [0:0]\n:FORWARD ACCEPT [0:0]\n:OUTPUT ACCEPT [0:0]\nCOMMIT\n'
    : '# Generated by iptables-save v1.8.10\n*filter\n:INPUT ACCEPT [0:0]\n:FORWARD ACCEPT [0:0]\n:OUTPUT ACCEPT [0:0]\n:MINIUPNPD - [0:0]\n-A INPUT -i wan -j MINIUPNPD\n-A FORWARD -i wan -j MINIUPNPD\n-A MINIUPNPD -p tcp -m tcp --dport 32400 -m comment --comment "upnp: NAS" -j ACCEPT\nCOMMIT\n';
}

// firewall4's /usr/share/firewall4/helpers (UCI format), trimmed to the helpers a default install ships.
export const HELPERS = `config helper
	option name 'amanda'
	option description 'Amanda backup and archiving proto'
	option module 'nf_conntrack_amanda'
	option family 'any'
	option proto 'udp'
	option port '10080'

config helper
	option name 'ftp'
	option description 'FTP passive connection tracking'
	option module 'nf_conntrack_ftp'
	option family 'any'
	option proto 'tcp'
	option port '21'

config helper
	option name 'RAS'
	option description 'RAS proto tracking'
	option module 'nf_conntrack_h323'
	option family 'any'
	option proto 'udp'
	option port '1719'

config helper
	option name 'Q.931'
	option description 'Q.931 proto tracking'
	option module 'nf_conntrack_h323'
	option family 'any'
	option proto 'tcp'
	option port '1720'

config helper
	option name 'irc'
	option description 'IRC DCC connection tracking'
	option module 'nf_conntrack_irc'
	option family 'ipv4'
	option proto 'tcp'
	option port '6667'

config helper
	option name 'pptp'
	option description 'PPTP VPN connection tracking'
	option module 'nf_conntrack_pptp'
	option family 'ipv4'
	option proto 'tcp'
	option port '1723'

config helper
	option name 'sip'
	option description 'SIP VoIP connection tracking'
	option module 'nf_conntrack_sip'
	option family 'any'
	option proto 'udp'
	option port '5060'

config helper
	option name 'tftp'
	option description 'TFTP connection tracking'
	option module 'nf_conntrack_tftp'
	option family 'any'
	option proto 'udp'
	option port '69'
`;
