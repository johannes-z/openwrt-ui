type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);

export interface Chip {
  text: string;
  // Chain name of a jump/goto target, in the same table.
  jump?: string;
  title?: string;
}

export interface NftRule {
  comment?: string;
  counter?: { packets: number; bytes: number };
  matches: Chip[];
  actions: Chip[];
}

export interface NftChain {
  name: string;
  type?: string;
  hook?: string;
  prio?: number;
  policy?: string;
  rules: NftRule[];
}

export interface NftTable {
  family: string;
  name: string;
  chains: NftChain[];
}

const EXPR: Record<string, string> = {
  'meta.iifname': 'Ingress device name',
  'meta.oifname': 'Egress device name',
  'meta.iif': 'Ingress device id',
  'meta.oif': 'Egress device id',
  'meta.l4proto': 'IP protocol',
  'meta.l4proto.tcp': 'TCP',
  'meta.l4proto.udp': 'UDP',
  'meta.l4proto.icmp': 'ICMP',
  'meta.l4proto.icmpv6': 'ICMPv6',
  'meta.l4proto.ipv6-icmp': 'ICMPv6',
  'meta.nfproto': 'Address family',
  'meta.nfproto.ipv4': 'IPv4',
  'meta.nfproto.ipv6': 'IPv6',
  'meta.mark': 'Packet mark',
  'meta.time': 'Packet receive time',
  'meta.hour': 'Current time',
  'meta.day': 'Current weekday',
  'ct.state': 'Conntrack state',
  'ct.status': 'Conntrack status',
  'ct.status.dnat': 'DNAT',
  'ip.dscp': 'DSCP',
  'ip6.dscp': 'DSCP',
  'ether.saddr': 'Source MAC address',
  'ether.daddr': 'Destination MAC address',
  'ip.protocol': 'IP protocol',
  'ip.protocol.tcp': 'TCP',
  'ip.protocol.udp': 'UDP',
  'ip.protocol.icmp': 'ICMP',
  'ip.saddr': 'Source IP',
  'ip.daddr': 'Destination IP',
  'ip6.saddr': 'Source IPv6',
  'ip6.daddr': 'Destination IPv6',
  'icmp.code': 'ICMP code',
  'icmp.type': 'ICMP type',
  'icmpv6.code': 'ICMPv6 code',
  'icmpv6.type': 'ICMPv6 type',
  'tcp.sport': 'TCP source port',
  'tcp.dport': 'TCP destination port',
  'udp.sport': 'UDP source port',
  'udp.dport': 'UDP destination port',
  'tcp.flags': 'TCP flags',
  'th.sport': 'Transport header source port',
  'th.dport': 'Transport header destination port',
  'rt.mtu': 'Effective route MTU',
  'tcpoption.maxseg.size': 'TCP MSS',
  'payload.ll': 'Link layer header bits',
  'payload.nh': 'Network header bits',
  'payload.th': 'Transport header bits',
};

const NAT_FLAGS: Record<string, string> = {
  random: 'Randomize source port mapping',
  'fully-random': 'Full port randomization',
  persistent: 'Use same source and destination for each connection',
};

const ACTIONS = new Set([
  'accept',
  'notrack',
  'reject',
  'drop',
  'jump',
  'goto',
  'continue',
  'snat',
  'dnat',
  'redirect',
  'mangle',
  'masquerade',
  'return',
  'flow',
  'ct helper',
  'log',
]);

// An expression object has exactly one key, its kind.
function kindOf(expr: Obj): [string, unknown] | undefined {
  const k = Object.keys(expr)[0];
  return k === undefined ? undefined : [k, expr[k]];
}

const isAction = (expr: unknown) => isObj(expr) && ACTIONS.has(kindOf(expr)?.[0] ?? '');

function exprKey(expr: unknown): string | undefined {
  if (!isObj(expr)) return undefined;
  const [kind, spec] = kindOf(expr) ?? ['', undefined];
  if (!isObj(spec)) return undefined;
  if (kind === 'meta' || kind === 'ct' || kind === 'rt') return `${kind}.${str(spec.key)}`;
  if (kind === 'tcp option') return `tcpoption.${str(spec.name)}.${str(spec.field)}`;
  return undefined;
}

export function exprText(expr: unknown, hint?: string): string {
  if (!isObj(expr) && !Array.isArray(expr)) {
    const v = str(expr) || String(expr);
    return (hint && EXPR[`${hint}.${v}`]) || v;
  }
  if (Array.isArray(expr)) return expr.map((e) => exprText(e, hint)).join(', ');
  const [kind, spec] = kindOf(expr) ?? ['', undefined];
  switch (kind) {
    case 'prefix':
      return isObj(spec) ? `${exprText(spec.addr)}/${str(spec.len)}` : '';
    case 'set':
      return `{ ${(Array.isArray(spec) ? spec : [spec]).map((e) => exprText(e, hint)).join(', ')} }`;
    case 'concat':
      return Array.isArray(spec) ? spec.map((e) => exprText(e)).join(' . ') : '';
    case 'range':
      return Array.isArray(spec) ? `${exprText(spec[0], hint)}-${exprText(spec[1], hint)}` : '';
    case 'elem':
      return isObj(spec) ? exprText(spec.val, hint) : '';
    case 'payload': {
      if (!isObj(spec)) return '';
      if (spec.protocol !== undefined && spec.field !== undefined) {
        const k = `${str(spec.protocol)}.${str(spec.field)}`;
        return EXPR[k] ?? `${str(spec.protocol)} ${str(spec.field)}`;
      }
      const off = num(spec.offset);
      const label = EXPR[`payload.${str(spec.base)}`] ?? `@${str(spec.base)}`;
      return `${label} ${off + 1}-${off + num(spec.len) + 1}`;
    }
    case '&':
    case '|':
    case '^':
      return Array.isArray(spec) ? `${exprText(spec[0], hint)} ${kind} ${exprText(spec[1], hint)}` : '';
    default: {
      const k = exprKey(expr);
      if (k) return EXPR[k] ?? k.replace('.', ' ');
      return `${kind}: ${JSON.stringify(spec)}`;
    }
  }
}

function matchChip(spec: Obj): Chip {
  const left = exprText(spec.left);
  const right = exprText(spec.right, exprKey(spec.left));
  let op = str(spec.op);
  const setRef = isObj(spec.right) && 'set' in spec.right;
  const named = typeof spec.right === 'string' && spec.right.startsWith('@');
  if ((op === '==' || op === '!=') && (setRef || named)) op = op === '==' ? 'in_set' : 'not_in_set';
  if (op === 'in' && !isObj(spec.right) && !Array.isArray(spec.right)) op = '==';
  const verb: Record<string, string> = {
    '==': 'is',
    '!=': 'not',
    '>=': 'greater than or equal to',
    '<=': 'lower than or equal to',
    '>': 'greater than',
    '<': 'lower than',
    in: 'is one of',
    in_set: 'in set',
    not_in_set: 'not in set',
  };
  return { text: `${left} ${verb[op] ?? op} ${right}` };
}

const UNITS: Record<string, string> = {
  packets: 'packets',
  bytes: 'bytes',
  kbytes: 'KiB',
  mbytes: 'MiB',
  second: 'second',
  minute: 'minute',
  hour: 'hour',
  day: 'day',
  week: 'week',
};
const unit = (u: unknown, dflt = 'packets') => UNITS[str(u) || dflt] ?? str(u);

function natChip(kind: string, spec: unknown): Chip {
  const s = isObj(spec) ? spec : {};
  const flags = Array.isArray(s.flags) ? s.flags.map((f) => NAT_FLAGS[str(f)] ?? str(f)) : [];
  const title = flags.length ? flags.join(', ') : undefined;
  if (kind === 'masquerade') return { text: 'Rewrite to egress device address', title };
  if (kind === 'redirect')
    return {
      text: s.port !== undefined ? `Redirect to local port ${exprText(s.port)}` : 'Redirect to local system',
      title,
    };
  const what = kind === 'snat' ? 'source' : 'destination';
  const addr = s.addr !== undefined ? exprText(s.addr) : '';
  const port = s.port !== undefined ? `, port ${exprText(s.port)}` : '';
  return { text: `Rewrite ${what} to ${addr}${port}`, title };
}

function exprChip(expr: Obj): Chip {
  const [kind, spec] = kindOf(expr) ?? ['', undefined];
  const s = isObj(spec) ? spec : {};
  switch (kind) {
    case 'match':
      return matchChip(s);
    case 'accept':
      return { text: 'Accept packet' };
    case 'drop':
      return { text: 'Drop packet' };
    case 'notrack':
      return { text: 'Do not track' };
    case 'continue':
      return { text: 'Continue to next rule' };
    case 'return':
      return { text: 'Continue in calling chain' };
    case 'jump':
      return { text: 'Continue in', jump: str(s.target) };
    case 'goto':
      return { text: 'Goto chain', jump: str(s.target) };
    case 'reject': {
      const type = str(s.type);
      if (type === 'tcp reset') return { text: 'Reject packet with TCP reset' };
      const label =
        type === 'icmp'
          ? 'Reject IPv4 packet with ICMP type'
          : type === 'icmpv6'
            ? 'Reject packet with ICMPv6 type'
            : 'Reject packet with ICMP type';
      return { text: type ? `${label} ${exprText(s.expr)}` : 'Reject packet' };
    }
    case 'snat':
    case 'dnat':
    case 'redirect':
    case 'masquerade':
      return natChip(kind, spec);
    case 'mangle':
      return { text: `Set header field ${exprText(s.key)} to ${exprText(s.value)}` };
    case 'limit': {
      const burst = s.burst ? `, burst of ${num(s.burst)} ${unit(s.burst_unit)}` : '';
      return {
        text: `${s.inv ? 'At least' : 'At most'} ${num(s.rate)} ${unit(s.rate_unit)} per ${unit(s.per)}${burst}`,
      };
    }
    case 'flow':
      return { text: `Utilize flow table ${str(s.flowtable).replace(/^@/, '')}` };
    case 'ct helper':
      return { text: `Utilise ${str(spec)} conntrack helper` };
    case 'log':
      return { text: s.prefix !== undefined ? `Log event "${str(s.prefix)}…"` : 'Log event' };
    default:
      return { text: `{ ${kind} }`, title: JSON.stringify(spec) };
  }
}

// Named counters of the rule's table, referenced by name from `counter` expressions.
function parseRule(rule: Obj, counters: Map<string, { packets: number; bytes: number }>): NftRule {
  const out: NftRule = { matches: [], actions: [] };
  const comment = str(rule.comment);
  if (comment) out.comment = comment.replace(/^!fw4: /, '');
  const exprs = Array.isArray(rule.expr) ? rule.expr : [];
  for (const raw of exprs) {
    // nft's JSON output prints `flow add @ft` as a plain string.
    const flow = typeof raw === 'string' ? /^flow add (@\S+)$/.exec(raw) : null;
    const e: unknown = flow ? { flow: { op: 'add', flowtable: flow[1] } } : raw;
    if (!isObj(e)) continue;
    if ('counter' in e) {
      const c = e.counter;
      out.counter = isObj(c) ? { packets: num(c.packets), bytes: num(c.bytes) } : counters.get(str(c));
      continue;
    }
    if ('vmap' in e && isObj(e.vmap)) {
      const entries = isObj(e.vmap.data) && Array.isArray(e.vmap.data.set) ? e.vmap.data.set : [];
      const keys: string[] = [];
      for (const entry of entries) {
        if (!Array.isArray(entry)) continue;
        const key = exprText(entry[0]);
        keys.push(key);
        const act: unknown = entry[1];
        const chip = isObj(act) && isAction(act) ? exprChip(act) : { text: exprText(act) };
        out.actions.push({ ...chip, text: `${key}: ${chip.text}` });
      }
      out.matches.push({ text: `Verdict map: ${exprText(e.vmap.key)} is ${keys.join(' or ')}` });
      continue;
    }
    if (isAction(e)) out.actions.push(exprChip(e));
    else out.matches.push(exprChip(e));
  }
  return out;
}

export function parseNft(json: unknown): NftTable[] {
  const items = isObj(json) && Array.isArray(json.nftables) ? json.nftables.filter(isObj) : [];
  const counters = new Map<string, { packets: number; bytes: number }>();
  for (const it of items)
    if (isObj(it.counter))
      counters.set(`${str(it.counter.family)}/${str(it.counter.table)}/${str(it.counter.name)}`, {
        packets: num(it.counter.packets),
        bytes: num(it.counter.bytes),
      });
  const tables: NftTable[] = items
    .flatMap((it) => (isObj(it.table) ? [it.table] : []))
    .map((t) => ({ family: str(t.family), name: str(t.name), chains: [] }));
  for (const it of items) {
    const c = it.chain;
    if (!isObj(c)) continue;
    const t = tables.find((x) => x.family === str(c.family) && x.name === str(c.table));
    t?.chains.push({
      name: str(c.name),
      ...(c.type !== undefined && { type: str(c.type) }),
      ...(c.hook !== undefined && { hook: str(c.hook), prio: num(c.prio), policy: str(c.policy) || 'accept' }),
      rules: [],
    });
  }
  for (const it of items) {
    const r = it.rule;
    if (!isObj(r)) continue;
    const family = str(r.family);
    const table = str(r.table);
    const chain = tables
      .find((x) => x.family === family && x.name === table)
      ?.chains.find((x) => x.name === str(r.chain));
    const scoped = new Map(
      [...counters].flatMap(([k, v]) => (k.startsWith(`${family}/${table}/`) ? [[k.split('/')[2] ?? '', v]] : [])),
    );
    chain?.rules.push(parseRule(r, scoped));
  }
  return tables;
}

export const FAMILY_TITLES: Record<string, string> = {
  ip: 'IPv4 traffic table',
  ip6: 'IPv6 traffic table',
  inet: 'IPv4/IPv6 traffic table',
  arp: 'ARP traffic table',
  bridge: 'Bridge traffic table',
  netdev: 'Network device table',
};

export const HOOK_TEXT: Record<string, string> = {
  ingress: 'Capture packets directly after the NIC received them',
  prerouting: 'Capture incoming packets before any routing decision',
  input: 'Capture incoming packets routed to the local system',
  forward: 'Capture incoming packets addressed to other hosts',
  output: 'Capture outgoing packets originating from the local system',
  postrouting: 'Capture outgoing packets after any routing decision',
};

export const CHAIN_TITLES: Record<string, string> = {
  filter: 'Traffic filter chain',
  route: 'Route action chain',
  nat: 'NAT action chain',
};

// LuCI's check for rules loaded through legacy iptables alongside nftables.
export function hasLegacyRules(save: string) {
  return /\n-A |\n:(INPUT|FORWARD|OUTPUT|PREROUTING|POSTROUTING) (?!ACCEPT)[A-Z]+ /.test(save);
}
