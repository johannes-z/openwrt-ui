import { type Features, useFeatures } from '../../lib/features';
import { useConfigs } from '../../lib/hooks';
import { list, type Section } from '../../lib/uci';
import { Card, ErrorBox, Loading, Page } from '../../ui/kit';
import { type FormTab, InstanceForm } from './InstanceForm';
import { InstancePicker, useInstance } from './InstancePicker';
import { addressList, ipAddr, port, range, serverSpec, uinteger } from './validate';

const RECORD_TYPES = [
  'ANY',
  'A',
  'AAAA',
  'ALIAS',
  'CAA',
  'CERT',
  'CNAME',
  'DS',
  'HINFO',
  'HIP',
  'HTTPS',
  'KEY',
  'LOC',
  'MX',
  'NAPTR',
  'NS',
  'OPENPGPKEY',
  'PTR',
  'RP',
  'SIG',
  'SOA',
  'SRV',
  'SSHFP',
  'SVCB',
  'TLSA',
  'TXT',
  'URI',
].map((t): [string, string] => [t, t]);

const LOG_FACILITIES: [string, string][] = [
  ['', 'default (DAEMON)'],
  ...['KERN', 'USER', 'MAIL', 'DAEMON', 'AUTH', 'LPR', 'NEWS', 'UUCP', 'CRON']
    .concat(Array.from({ length: 8 }, (_, i) => `LOCAL${i}`))
    .map((f): [string, string] => [f, f]),
  ['-', 'stderr'],
];

// Interface names (plus loopback where it makes sense) and their addresses, as LuCI's network pickers offer.
export function networkChoices(network: Section[], loopback = false) {
  const ifaces = network.filter((s) => s['.type'] === 'interface' && (loopback || s['.name'] !== 'loopback'));
  return {
    names: ifaces.map((s): [string, string] => [s['.name'], s['.name']]),
    addrs: ifaces.flatMap((s) =>
      list(s, 'ipaddr').map((a): [string, string] => [a.split('/')[0] ?? a, `${a.split('/')[0]} (${s['.name']})`]),
    ),
  };
}

function dnsTabs(f: Features, network: Section[]): FormTab[] {
  const nets = networkChoices(network);
  const withLo = networkChoices(network, true);
  const rebind = (d: { flag: (k: string, dflt?: boolean) => boolean }) => d.flag('rebind_protection', true);
  const tabs: (FormTab | false)[] = [
    {
      id: 'general',
      label: 'General',
      fields: [
        {
          key: 'local',
          label: 'Resolve these locally',
          hint: 'Never forward these domains or their subdomains; answer from DHCP and hosts files only.',
          placeholder: '/internal.example.com/private.example.com/',
        },
        { key: 'domain', label: 'Local domain', hint: 'Suffix appended to DHCP names and hosts file entries.' },
        {
          key: 'expandhosts',
          label: 'Expand hosts',
          kind: 'flag',
          hint: 'Add the local domain to names from hosts files.',
        },
        {
          key: 'address',
          label: 'Addresses',
          kind: 'list',
          placeholder: '/router.local/router.lan/192.168.0.1',
          hint: 'Resolve names to a fixed IP: /fqdn[/fqdn…]/[ipaddr]. /example.com/ returns NXDOMAIN, /#/ matches any domain, /example.com/# returns 0.0.0.0 and ::.',
        },
        {
          key: 'address_as_local',
          label: 'Resolve addresses locally',
          kind: 'flag',
          hint: 'Never send queries for names in Addresses upstream.',
        },
        {
          key: 'allservers',
          label: 'All servers',
          kind: 'flag',
          hint: 'Query all upstream resolvers; the first answer wins.',
        },
      ],
    },
    {
      id: 'cache',
      label: 'Cache',
      fields: [
        {
          key: 'cache_rr',
          label: 'Cache arbitrary RR',
          kind: 'list',
          options: RECORD_TYPES,
          placeholder: 'e.g. TXT',
          hint: 'dnsmasq caches A, AAAA, CNAME and SRV by default; these record types are cached too.',
        },
      ],
    },
    {
      id: 'devices',
      label: 'Devices & ports',
      fields: [
        {
          key: 'nonwildcard',
          label: 'Non-wildcard',
          kind: 'flag',
          dflt: true,
          hint: 'Bind only to configured interface addresses instead of the wildcard address.',
        },
        {
          key: 'interface',
          label: 'Listen interfaces',
          kind: 'list',
          options: nets.names,
          hint: 'Listen only on these interfaces (network names or devices), and loopback unless excluded.',
        },
        {
          key: 'listen_address',
          label: 'Listen addresses',
          kind: 'list',
          options: nets.addrs,
          check: ipAddr,
          hint: 'Listen only on these addresses.',
        },
        {
          key: 'notinterface',
          label: 'Exclude interfaces',
          kind: 'list',
          options: withLo.names,
          hint: 'Do not listen on these interfaces.',
        },
        { key: 'port', label: 'DNS server port', check: port, placeholder: '53', hint: 'Port for inbound queries.' },
        {
          key: 'queryport',
          label: 'DNS query port',
          check: port,
          placeholder: 'any',
          hint: 'Fixed source port for outbound queries.',
        },
        {
          key: 'minport',
          label: 'Minimum source port',
          check: port,
          placeholder: '1024',
          show: (d) => !d.str('queryport'),
        },
        {
          key: 'maxport',
          label: 'Maximum source port',
          check: port,
          placeholder: '50000',
          show: (d) => !d.str('queryport'),
        },
      ],
    },
    f.dnsmasq?.has('dnssec') === true && {
      id: 'dnssec',
      label: 'DNSSEC',
      fields: [
        {
          key: 'dnssec',
          label: 'DNSSEC',
          kind: 'flag',
          hint: 'Validate replies and cache DNSSEC data; upstream servers must support DNSSEC.',
        },
        {
          key: 'dnsseccheckunsigned',
          label: 'DNSSEC check unsigned',
          kind: 'flag',
          dflt: true,
          hint: 'Verify that unsigned answers really come from unsigned domains.',
        },
      ],
    },
    {
      id: 'filter',
      label: 'Filter',
      fields: [
        {
          key: 'domainneeded',
          label: 'Domain required',
          kind: 'flag',
          hint: 'Never forward queries for plain names without dots.',
        },
        {
          key: 'rebind_protection',
          label: 'Rebind protection',
          kind: 'flag',
          dflt: true,
          hint: 'Discard upstream answers with RFC 1918, RFC 4193, link-local and private IPv4-mapped addresses.',
        },
        {
          key: 'rebind_localhost',
          label: 'Allow localhost',
          kind: 'flag',
          show: rebind,
          hint: 'Exempt 127.0.0.0/8 and ::1 from rebind checks, e.g. for blocklist services.',
        },
        {
          key: 'rebind_domain',
          label: 'Domain whitelist',
          kind: 'list',
          show: rebind,
          check: addressList,
          placeholder: 'ihost.netflix.com',
          hint: 'Domains allowed to answer with private addresses.',
        },
        {
          key: 'localservice',
          label: 'Local service only',
          kind: 'flag',
          dflt: true,
          hint: 'Answer only hosts whose address is on a local subnet.',
        },
        {
          key: 'boguspriv',
          label: 'Filter private',
          kind: 'flag',
          hint: 'Reject reverse lookups of private ranges (RFC 6303) that are not in /etc/hosts.',
        },
        {
          key: 'filterwin2k',
          label: 'Filter SRV/SOA service discovery',
          kind: 'flag',
          hint: 'Avoids triggering dial-on-demand links; may break VoIP and similar services.',
        },
        {
          key: 'filter_aaaa',
          label: 'Filter IPv6 AAAA records',
          kind: 'flag',
          hint: 'Return only IPv4 addresses.',
        },
        { key: 'filter_a', label: 'Filter IPv4 A records', kind: 'flag', hint: 'Return only IPv6 addresses.' },
        {
          key: 'filter_rr',
          label: 'Filter arbitrary RR',
          kind: 'list',
          options: RECORD_TYPES,
          hint: 'Remove records of these types from answers.',
        },
        {
          key: 'localise_queries',
          label: 'Localise queries',
          kind: 'flag',
          hint: 'Answer names from /etc/hosts with addresses in the subnet of the querying interface (IPv4 only).',
        },
        {
          key: 'nonegcache',
          label: 'No negative cache',
          kind: 'flag',
          hint: 'Do not cache negative replies, e.g. for non-existent domains.',
        },
        {
          key: 'bogusnxdomain',
          label: 'IPs to override with NXDOMAIN',
          kind: 'list',
          placeholder: '64.94.110.11',
          hint: 'Turn replies containing these addresses or subnets into NXDOMAIN.',
        },
      ],
    },
    {
      id: 'forward',
      label: 'Forwards',
      fields: [
        {
          key: 'server',
          label: 'DNS forwards',
          kind: 'list',
          check: serverSpec,
          placeholder: '1.1.1.1 or /*.example.org/10.1.2.3',
          hint: 'Upstream servers, optionally only for some domains: [/domain/]ip[#port][@source[#port]].',
        },
        {
          key: 'serversfile',
          label: 'Additional servers file',
          placeholder: '/etc/dnsmasq.servers',
          hint: 'File with lines like server=1.2.3.4 or server=/domain/1.2.3.4.',
        },
        {
          key: 'addmac',
          label: 'Add requestor MAC',
          kind: 'select',
          options: [
            ['', 'off'],
            ['1', 'enabled (default encoding)'],
            ['base64', 'base64'],
            ['text', 'text (hex and colons)'],
          ],
          hint: 'Add the MAC address of the client to queries forwarded upstream.',
        },
        {
          key: 'stripmac',
          label: 'Remove MAC address before forwarding',
          kind: 'flag',
          hint: 'Remove MAC information already present in client queries.',
        },
        {
          key: 'addsubnet',
          label: 'Add subnet address to forwards',
          placeholder: '24,96',
          hint: 'Prefix lengths (IPv4,IPv6) of the client address to add, e.g. 24,96, or an explicit 1.2.3.4/24. Empty disables it.',
        },
        {
          key: 'stripsubnet',
          label: 'Remove subnet address before forwarding',
          kind: 'flag',
          hint: 'Remove subnet information already present in client queries.',
        },
      ],
    },
    {
      id: 'limits',
      label: 'Limits',
      fields: [
        { key: 'ednspacket_max', label: 'Max. EDNS0 packet size', check: uinteger, placeholder: '1280' },
        { key: 'dnsforwardmax', label: 'Max. concurrent queries', check: uinteger, placeholder: '150' },
        {
          key: 'cachesize',
          label: 'Size of DNS query cache',
          check: range(0, 10000),
          placeholder: '150',
          hint: 'Number of cached entries; 0 disables caching.',
        },
        {
          key: 'min_cache_ttl',
          label: 'Min cache TTL',
          check: range(0, 3600),
          placeholder: '60',
          hint: 'Extend shorter TTLs to this many seconds when caching (at most 3600). Use with caution.',
        },
        {
          key: 'max_cache_ttl',
          label: 'Max cache TTL',
          check: uinteger,
          placeholder: '3600',
          hint: 'Cap cached TTLs to this many seconds.',
        },
      ],
    },
    {
      id: 'log',
      label: 'Log',
      fields: [
        {
          key: 'logqueries',
          label: 'Log queries',
          kind: 'flag',
          hint: 'Write received queries to syslog; dump the cache with the requesting IP on SIGUSR1.',
        },
        { key: 'logfacility', label: 'Log facility', kind: 'select', options: LOG_FACILITIES },
      ],
    },
    {
      id: 'files',
      label: 'Resolv & hosts files',
      fields: [
        { key: 'noresolv', label: 'Ignore resolv file', kind: 'flag' },
        {
          key: 'resolvfile',
          label: 'Resolv file',
          placeholder: '/tmp/resolv.conf.d/resolv.conf.auto',
          show: (d) => !d.flag('noresolv'),
          hint: 'File with upstream resolvers.',
        },
        {
          key: 'strictorder',
          label: 'Strict order',
          kind: 'flag',
          hint: 'Query upstream resolvers in the order of the resolv file.',
        },
        {
          key: 'ignore_hosts_dir',
          label: 'Ignore hosts files directory',
          kind: 'flag',
          hint: 'On: use only the instance-specific hosts file. Off: use all files in the directory.',
        },
        { key: 'nohosts', label: 'Ignore /etc/hosts', kind: 'flag' },
        { key: 'addnhosts', label: 'Additional hosts files', kind: 'list', placeholder: '/etc/dnsmasq.hosts' },
      ],
    },
  ];
  return tabs.filter((t): t is FormTab => t !== false);
}

export function Dns() {
  const cfg = useConfigs('dhcp', 'network');
  const feat = useFeatures();
  const dhcp = cfg.data?.dhcp ?? [];
  const { all, current } = useInstance(dhcp);
  const f = feat.data;
  return (
    <Page title="DNS" actions={f?.dnsmasq && <InstancePicker dhcp={dhcp} all={all} current={current} />}>
      <ErrorBox error={cfg.error ?? feat.error} />
      {!cfg.data || !f ? (
        <Loading lines={8} />
      ) : !f.dnsmasq ? (
        <Card>
          <p class="muted">dnsmasq is not installed, so there is no local DNS server to configure.</p>
        </Card>
      ) : current ? (
        <InstanceForm key={current['.name']} s={current} tabs={dnsTabs(f, cfg.data.network)} />
      ) : (
        <Card>
          <p class="muted">No dnsmasq instance is configured. Add one to set up the DNS server.</p>
        </Card>
      )}
      <p class="muted small">
        Host, alias, SRV, MX and other records are on <a href="#/dhcp/records">DNS records</a>.
      </p>
    </Page>
  );
}
