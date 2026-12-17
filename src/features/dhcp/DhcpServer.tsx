import { useState } from 'preact/hooks';
import { type Features, useFeatures } from '../../lib/features';
import { useConfigs } from '../../lib/hooks';
import * as uci from '../../lib/uci';
import { opt, type Section } from '../../lib/uci';
import { AsyncButton, Card, ErrorBox, Loading, Page, Tabs } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { instanceOption, odhcpdSection, type Roles, roles } from './daemons';
import { networkChoices } from './Dns';
import type { FieldSpec } from './fields';
import { type FormTab, InstanceForm } from './InstanceForm';
import { InstancePicker, useInstance } from './InstancePicker';
import { SectionList } from './SectionList';
import { ipAddr, notReservedTag, range, relayError, uciName, uinteger } from './validate';

type Tab = 'dnsmasq' | 'relay' | 'pxe' | 'tags' | 'odhcpd' | 'pxe6';

const BOOT6_ARCH: [string, string][] = [
  ['', 'any (default entry)'],
  ['0', '00: x86 BIOS'],
  ['6', '06: x86 UEFI (IA32)'],
  ['7', '07: x64 UEFI'],
  ['10', '10: ARM 32-bit UEFI'],
  ['11', '11: ARM 64-bit UEFI'],
  ['15', '15: x86 UEFI boot from HTTP'],
  ['16', '16: x64 UEFI boot from HTTP'],
  ['17', '17: EBC boot from HTTP'],
  ['18', '18: ARM UEFI 32 boot from HTTP'],
  ['19', '19: ARM UEFI 64 boot from HTTP'],
  ['20', '20: PC/AT BIOS boot from HTTP'],
  ['21', '21: ARM 32 U-Boot'],
  ['22', '22: ARM 64 U-Boot'],
  ['23', '23: ARM U-Boot 32 boot from HTTP'],
  ['24', '24: ARM U-Boot 64 boot from HTTP'],
  ['25', '25: RISC-V 32-bit UEFI'],
  ['26', '26: RISC-V 32-bit UEFI boot from HTTP'],
  ['27', '27: RISC-V 64-bit UEFI'],
  ['28', '28: RISC-V 64-bit UEFI boot from HTTP'],
  ['29', '29: RISC-V 128-bit UEFI'],
  ['30', '30: RISC-V 128-bit UEFI boot from HTTP'],
  ['31', '31: s390 Basic'],
  ['32', '32: s390 Extended'],
  ['33', '33: MIPS 32-bit UEFI'],
  ['34', '34: MIPS 64-bit UEFI'],
  ['35', '35: Sunway 32-bit UEFI'],
  ['36', '36: Sunway 64-bit UEFI'],
  ['37', '37: LoongArch 32-bit UEFI'],
  ['38', '38: LoongArch 32-bit UEFI boot from HTTP'],
  ['39', '39: LoongArch 64-bit UEFI'],
  ['40', '40: LoongArch 64-bit UEFI boot from HTTP'],
  ['41', '41: ARM rpiboot'],
];

const LOG_LEVELS: [string, string][] = [
  ['', 'default'],
  ...['Emergency', 'Alert', 'Critical', 'Error', 'Warning', 'Notice', 'Info', 'Debug'].map((l, i): [string, string] => [
    String(i),
    `${i}: ${l}`,
  ]),
];

function dnsmasqFields(r: Roles): FieldSpec[] {
  const dhcp = r.dnsmasqDhcp;
  const v4 = r.v4 === 'dnsmasq';
  const all: (FieldSpec | false)[] = [
    dhcp && {
      key: 'authoritative',
      label: 'Authoritative',
      kind: 'flag',
      hint: 'This is the only DHCP server in the local network.',
    },
    v4 && {
      key: 'sequential_ip',
      label: 'Allocate IPs sequentially',
      kind: 'flag',
      hint: 'Hand out addresses starting from the lowest free one.',
    },
    dhcp && { key: 'dhcpleasemax', label: 'Max. DHCP leases', check: uinteger, placeholder: '150' },
    dhcp && {
      key: 'logdhcp',
      label: 'Extra DHCP logging',
      kind: 'flag',
      hint: 'Log all options sent to clients and the tags used to determine them.',
    },
    dhcp && {
      key: 'quietdhcp',
      label: 'Suppress logging',
      kind: 'flag',
      show: (d) => !d.flag('logdhcp'),
      hint: 'Do not log routine DHCP operation.',
    },
    v4 && { key: 'readethers', label: 'Use /etc/ethers', kind: 'flag', hint: 'Read static leases from /etc/ethers.' },
    dhcp && {
      key: 'leasefile',
      label: 'Lease file',
      placeholder: '/tmp/dhcp.leases',
      hint: 'Where leases are stored.',
    },
    {
      key: 'enable_tftp',
      label: 'Enable TFTP server',
      kind: 'flag',
      hint: 'The built-in TFTP server (one per router).',
    },
    {
      key: 'tftp_root',
      label: 'TFTP server root',
      placeholder: '/',
      show: (d) => d.flag('enable_tftp'),
      hint: 'Directory served via TFTP.',
    },
    v4 && {
      key: 'dhcp_boot',
      label: 'Network boot image',
      placeholder: 'pxelinux.0',
      show: (d) => d.flag('enable_tftp'),
      hint: 'Boot file name advertised to clients.',
    },
  ];
  return all.filter((f): f is FieldSpec => f !== false);
}

function odhcpdTabs(f: Features, s: Section): FormTab[] {
  // odhcpd before the 2025 rework (no "Features" line) keeps leases in one file and runs a trigger script.
  const legacy = f.odhcpd === undefined;
  const fields: (FieldSpec | false)[] = [
    {
      key: 'maindhcp',
      label: 'DHCPv4',
      kind: 'flag',
      hint: 'Use odhcpd for DHCPv4, which disables DHCPv4 in dnsmasq. Each pool must enable it too.',
    },
    (!legacy || !!opt(s, 'leasedir')) && {
      key: 'leasedir',
      label: 'Lease directory',
      placeholder: '/tmp/odhcpd',
      hint: 'One lease file per interface; keep it on volatile storage (e.g. under /tmp) to avoid flash wear.',
    },
    (legacy || !!opt(s, 'leasefile')) && {
      key: 'leasefile',
      label: 'Lease file',
      placeholder: '/tmp/hosts/odhcpd',
      hint: 'Leases in hosts file format.',
    },
    (legacy || !!opt(s, 'leasetrigger')) && {
      key: 'leasetrigger',
      label: 'Lease trigger',
      placeholder: '/usr/sbin/odhcpd-update',
      hint: 'Script run when leases change.',
    },
    (!legacy || !!opt(s, 'hostsdir')) && {
      key: 'hostsdir',
      label: 'Hosts directory',
      hint: 'Hosts files (address to name), one per interface.',
    },
    (!legacy || !!opt(s, 'piodir')) && {
      key: 'piodir',
      label: 'PIO directory',
      hint: 'IPv6 prefix information files, to detect and announce stale prefixes.',
    },
    { key: 'loglevel', label: 'Log level', kind: 'select', options: LOG_LEVELS, check: range(0, 7) },
  ];
  return [
    {
      id: 'general',
      label: 'odhcpd',
      intro: 'Many odhcpd options are set per interface in DHCP pools.',
      fields: fields.filter((x): x is FieldSpec => x !== false),
    },
  ];
}

export function DhcpServer() {
  const cfg = useConfigs('dhcp', 'network');
  const feat = useFeatures();
  const [tab, setTab] = useState<Tab>('dnsmasq');
  const dhcp = cfg.data?.dhcp ?? [];
  const network = cfg.data?.network ?? [];
  const { all, current } = useInstance(dhcp);
  const f = feat.data;
  const r = f && roles(f, dhcp);
  const nets = networkChoices(network);
  const tags = dhcp.filter((s) => s['.type'] === 'tag').map((s) => s['.name']);
  const tagChoices = tags.flatMap((t): [string, string][] => [
    [t, t],
    [`!${t}`, `!${t} (not ${t})`],
  ]);
  const tabs: [Tab, string][] = r
    ? [
        ...(r.dnsmasq
          ? ([
              ['dnsmasq', 'dnsmasq'],
              ['relay', 'Relay'],
            ] satisfies [Tab, string][])
          : []),
        ...(r.v4 === 'dnsmasq' ? ([['pxe', 'PXE boot']] satisfies [Tab, string][]) : []),
        ...(r.dnsmasqDhcp ? ([['tags', 'Tags']] satisfies [Tab, string][]) : []),
        ...(r.odhcpd
          ? ([
              ['odhcpd', 'odhcpd'],
              ['pxe6', 'PXE over IPv6'],
            ] satisfies [Tab, string][])
          : []),
      ]
    : [];
  const shown = tabs.find(([t]) => t === tab)?.[0] ?? tabs[0]?.[0];
  const odhcpd = odhcpdSection(dhcp);
  const flagForce: FieldSpec = {
    key: 'force',
    label: 'Force',
    kind: 'flag',
    hint: 'Send the options to clients that did not request them.',
  };
  const setTag = (what: string): FieldSpec[] => [
    { key: what, label: `Match this ${what === 'vendorclass' ? 'vendor class' : 'user class'}`, required: true },
    {
      key: 'networkid',
      label: 'In order to set this tag',
      required: true,
      check: notReservedTag,
      options: tagChoices,
    },
    flagForce,
  ];
  return (
    <Page
      title="DHCP server"
      actions={shown === 'dnsmasq' && <InstancePicker dhcp={dhcp} all={all} current={current} />}
    >
      {tabs.length > 1 && <Tabs tabs={tabs} value={shown ?? 'dnsmasq'} onChange={setTab} />}
      <ErrorBox error={cfg.error ?? feat.error} />
      {!cfg.data || !f || !r ? (
        <Loading lines={8} />
      ) : !shown ? (
        <Card>
          <p class="muted">Neither dnsmasq nor odhcpd is installed.</p>
        </Card>
      ) : shown === 'dnsmasq' ? (
        current ? (
          <InstanceForm
            key={current['.name']}
            s={current}
            tabs={[
              {
                id: 'dhcp',
                label: 'dnsmasq',
                intro: r.dnsmasqDhcp
                  ? 'Server-wide DHCP settings of this dnsmasq instance; pools are set per interface in DHCP pools.'
                  : 'odhcpd serves DHCP, so only the TFTP server of dnsmasq is configured here.',
                fields: dnsmasqFields(r),
              },
            ]}
          />
        ) : (
          <Card>
            <p class="muted">No dnsmasq instance is configured.</p>
          </Card>
        )
      ) : shown === 'relay' ? (
        <SectionList
          type="relay"
          all={dhcp}
          title="Relay"
          addLabel="Add relay"
          description="Relay DHCP requests to another server, within one address family (v4 to v4, v6 to v6). A non-standard port (addr#port) may also need a DHCP proxy."
          fields={[
            {
              key: 'local_addr',
              label: 'Relay from',
              required: true,
              check: ipAddr,
              options: nets.addrs,
            },
            { key: 'server_addr', label: 'Relay to address', required: true, placeholder: '192.168.10.1#535' },
            { key: 'interface', label: 'Only accept replies via', placeholder: 'lan', options: nets.names },
          ]}
          check={(d) => relayError(d.str('local_addr'), d.str('server_addr'))}
        />
      ) : shown === 'pxe' ? (
        <SectionList
          type="boot"
          all={dhcp}
          title="PXE/TFTP/BOOTP hosts"
          addLabel="Add boot entry"
          sortable={false}
          description="Boot options for clients with a matching tag; 0.0.0.0 in options means the router itself."
          columns={['filename', 'servername', 'serveraddress', 'networkid', 'instance']}
          fields={[
            { key: 'filename', label: 'Filename', placeholder: 'pxelinux.0', hint: 'File the host requests.' },
            { key: 'servername', label: 'Server name', placeholder: 'myNAS', hint: 'Hostname of the boot server.' },
            {
              key: 'serveraddress',
              label: 'Server address',
              placeholder: '192.168.1.2',
              check: ipAddr,
              hint: 'IP address of the boot server.',
            },
            {
              key: 'dhcp_option',
              label: 'DHCP options',
              kind: 'list',
              placeholder: 'option:root-path,192.168.1.2:/data/netboot/root',
            },
            {
              key: 'networkid',
              label: 'Match this tag',
              options: tagChoices,
              hint: 'Only clients with this tag get the boot option.',
            },
            { ...flagForce, hint: 'Always send the options; sometimes needed, e.g. with PXELinux.' },
            {
              key: 'instance',
              label: 'Instance',
              kind: 'select',
              options: [['', 'all instances'], ...all.map((s) => instanceOption(s, all))],
            },
          ]}
        />
      ) : shown === 'tags' ? (
        <div class="stack">
          <SectionList
            type="tag"
            all={dhcp}
            title="Match tags"
            addLabel="Add tag"
            named={{
              label: 'Tag',
              check: (v) => uciName(v) ?? notReservedTag(v),
            }}
            description="A tag is a label set on clients by the rules below or by static leases; options listed here are sent to clients with this tag. Prefix a tag with ! elsewhere to match clients without it."
            fields={[
              {
                key: 'dhcp_option',
                label: 'Apply these DHCP options',
                kind: 'list',
                placeholder: '3,192.168.10.1,10.10.10.1',
              },
              flagForce,
            ]}
          />
          <SectionList
            type="match"
            all={dhcp}
            title="Set tags by client option"
            addLabel="Add match"
            description="Set a tag when a client sends this DHCP option (number or option:name, optionally with a value; * wildcards allowed), e.g. option:client-arch,6 for efi-ia32."
            fields={[
              {
                key: 'match',
                label: 'Match this client option(+value)',
                required: true,
                placeholder: '61,8c:80:90:01:02:03',
              },
              ...setTag('match').slice(1),
            ]}
          />
          <SectionList
            type="vendorclass"
            all={dhcp}
            title="Set tags by vendor class"
            addLabel="Add vendor class"
            fields={setTag('vendorclass')}
          />
          <SectionList
            type="userclass"
            all={dhcp}
            title="Set tags by user class"
            addLabel="Add user class"
            fields={setTag('userclass')}
          />
        </div>
      ) : shown === 'odhcpd' ? (
        odhcpd ? (
          <InstanceForm key={odhcpd['.name']} s={odhcpd} tabs={odhcpdTabs(f, odhcpd)} />
        ) : (
          <Card>
            <p class="muted">The configuration has no odhcpd section, so odhcpd runs with its defaults.</p>
            <AsyncButton
              kind="primary"
              onClick={() => attempt(() => uci.add('dhcp', 'odhcpd', {}, 'odhcpd'), 'odhcpd section added (staged)')}
            >
              Add odhcpd settings
            </AsyncButton>
          </Card>
        )
      ) : (
        <SectionList
          type="boot6"
          all={dhcp}
          title="PXE over IPv6"
          addLabel="Add boot entry"
          description="Boot file URLs by client architecture; the last entry without an architecture is the default."
          fields={[
            { key: 'url', label: 'URL', required: true, placeholder: 'tftp://[fd11::1]/pxe.efi' },
            { key: 'arch', label: 'Architecture', options: BOOT6_ARCH, check: range(0, 65535) },
          ]}
        />
      )}
    </Page>
  );
}
