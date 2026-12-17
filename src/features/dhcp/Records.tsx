import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { useFeatures } from '../../lib/features';
import { useConfigs, useData } from '../../lib/hooks';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import { ErrorBox, Field, Loading, Modal, Page, SaveFooter, Segmented, Tabs, Text } from '../../ui/kit';
import { FieldInput, fieldErrors, type FieldSpec } from './fields';
import { SectionList } from './SectionList';
import { buildSvcbHex, hexToText, parseSvcbHex, textToHex } from './svcb';
import { dnsName, hexData, ipAddr, port, range, uinteger, wildcardName } from './validate';

type Tab = 'hosts' | 'cname' | 'srv' | 'mx' | 'dnsrr' | 'ipset';

const RECORD_TABS: [Tab, string][] = [
  ['hosts', 'Hostnames'],
  ['cname', 'CNAME'],
  ['srv', 'SRV'],
  ['mx', 'MX'],
  ['dnsrr', 'DNS-RR'],
  ['ipset', 'IP sets'],
];

export function Records() {
  const cfg = useConfigs('dhcp', 'firewall');
  const feat = useFeatures();
  const leases = useData(dev.leases);
  const [tab, setTab] = useState<Tab>('hosts');
  const dhcp = cfg.data?.dhcp ?? [];
  const f = feat.data;
  const hostHints: [string, string][] = [
    ...dhcp
      .filter((s) => s['.type'] === 'host' && opt(s, 'ip') && opt(s, 'ip') !== 'ignore')
      .map((s): [string, string] => [opt(s, 'ip') ?? '', `${opt(s, 'ip')} (${opt(s, 'name') ?? 'static lease'})`]),
    ...(leases.data ?? []).map((l): [string, string] => [l.ip, `${l.ip} (${l.hostname || l.mac})`]),
  ];
  const setNames = (cfg.data?.firewall ?? [])
    .filter((s) => s['.type'] === 'ipset' && opt(s, 'name'))
    .map((s): [string, string] => [opt(s, 'name') ?? '', opt(s, 'comment') ?? opt(s, 'name') ?? '']);
  const sortableHelp = 'Drag rows to change their order.';
  return (
    <Page title="DNS records">
      <Tabs tabs={RECORD_TABS} value={tab} onChange={setTab} />
      <ErrorBox error={cfg.error ?? feat.error ?? leases.error} />
      {!cfg.data || !f ? (
        <Loading lines={6} />
      ) : tab === 'hosts' ? (
        <SectionList
          type="domain"
          all={dhcp}
          title="Hostnames"
          addLabel="Add hostname"
          description={`Bind a name to an IP address. Redundant for names of static leases with DNS registration, but useful to rebind an FQDN. ${sortableHelp}`}
          fields={[
            { key: 'name', label: 'Hostname', required: true, check: dnsName },
            { key: 'ip', label: 'IP address', required: true, check: ipAddr, options: hostHints },
          ]}
        />
      ) : tab === 'cname' ? (
        <SectionList
          type="cname"
          all={dhcp}
          title="CNAME"
          addLabel="Add alias"
          description="Set an alias for a hostname."
          fields={[
            { key: 'cname', label: 'Domain', required: true, check: wildcardName, placeholder: 'www.example.com.' },
            { key: 'target', label: 'Target', required: true, check: dnsName, placeholder: 'example.com.' },
          ]}
        />
      ) : tab === 'srv' ? (
        <SectionList
          type="srvhost"
          all={dhcp}
          title="SRV"
          addLabel="Add SRV record"
          description="Service locations (RFC 2782), e.g. _sip._tcp.example.com. Lower priority comes first; larger weights of the same priority are picked proportionally more often."
          fields={[
            { key: 'srv', label: 'SRV', required: true, check: dnsName, placeholder: '_sip._tcp.example.com.' },
            { key: 'target', label: 'Target', required: true, check: dnsName, placeholder: 'sip.example.com.' },
            { key: 'port', label: 'Port', required: true, check: port, placeholder: '5060' },
            { key: 'class', label: 'Priority', check: range(0, 65535), placeholder: '10' },
            { key: 'weight', label: 'Weight', check: range(0, 65535), placeholder: '50' },
          ]}
        />
      ) : tab === 'mx' ? (
        <SectionList
          type="mxhost"
          all={dhcp}
          title="MX"
          addLabel="Add MX record"
          description="Mail relays of a domain; several records for one domain are allowed."
          fields={[
            { key: 'domain', label: 'Domain', required: true, check: dnsName, placeholder: 'example.com.' },
            { key: 'relay', label: 'Relay', required: true, check: dnsName, placeholder: 'relay.example.com.' },
            { key: 'pref', label: 'Priority', check: range(0, 65535), placeholder: '0' },
          ]}
        />
      ) : tab === 'dnsrr' ? (
        <SectionList
          type="dnsrr"
          all={dhcp}
          title="DNS-RR"
          addLabel="Add record"
          description="Arbitrary resource records. Type 65 (SVCB/HTTPS) has a builder; other data is entered as text or hex."
          fields={DNSRR_FIELDS}
          Editor={DnsRrEditor}
        />
      ) : (
        <SectionList
          type="ipset"
          all={dhcp}
          title="IP sets"
          addLabel="Add IP set"
          description={
            <>
              Add the addresses that names resolve to into firewall sets.
              {!f.dnsmasq?.has('ipset') && !f.dnsmasq?.has('nftset') && (
                <b> This dnsmasq build has neither ipset nor nftset support (install dnsmasq-full).</b>
              )}
            </>
          }
          fields={[
            { key: 'name', label: 'Name of the set', kind: 'list', required: true, options: setNames },
            { key: 'domain', label: 'FQDN', kind: 'list', required: true, check: dnsName },
            ...(f.firewall4
              ? [
                  { key: 'table', label: 'Netfilter table name', placeholder: 'fw4', hint: 'Defaults to fw4.' },
                  {
                    key: 'table_family',
                    label: 'Table IP family',
                    kind: 'select' as const,
                    options: [
                      ['', 'default (inet)'],
                      ['inet', 'IPv4+6'],
                      ['ip', 'IPv4'],
                      ['ip6', 'IPv6'],
                    ] satisfies [string, string][],
                    hint: 'Must match the family of the nft table holding the set; with ip or ip6 only that family is added.',
                  },
                ]
              : []),
          ]}
        />
      )}
    </Page>
  );
}

const normHex = (v: string) => v.replace(/[\s:]/g, '').toLowerCase();

const DNSRR_FIELDS: FieldSpec[] = [
  { key: 'rrname', label: 'Name', required: true, check: dnsName, placeholder: 'svcb.example.com.' },
  { key: 'rrnumber', label: 'Type number', required: true, check: uinteger, placeholder: '64' },
  { key: 'hexdata', label: 'Hex data', check: hexData },
];

function DnsRrEditor(props: { s?: Section; onClose: () => void }) {
  const before = props.s ? options(props.s) : {};
  const d = useDraft(before);
  const hex = d.str('hexdata');
  const svcb = d.str('rrnumber') === '65';
  const parsed = svcb && hex ? parseSvcbHex(hex) : undefined;
  const [svc, setSvc] = useState({
    priority: String(parsed?.priority ?? ''),
    target: parsed?.target ?? '',
    params: parsed?.params.join('\n') ?? '',
  });
  const text = hexToText(hex);
  const [mode, setMode] = useState(hex && text === undefined ? 'hex' : 'text');
  const errors = fieldErrors(DNSRR_FIELDS.slice(0, 2), d);
  const built = svcb
    ? buildSvcbHex(svc.priority === '' ? 1 : Number(svc.priority), svc.target || '.', svc.params.split('\n'))
    : undefined;
  const dataError = built && !built.ok ? built.error : !svcb && mode === 'hex' ? hexData(hex) : undefined;
  return (
    <Modal
      title={props.s ? 'Edit DNS record' : 'Add DNS record'}
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={Object.keys(errors).length > 0 || !!dataError}
          save={async () => {
            const stored = typeof before.hexdata === 'string' ? before.hexdata : '';
            const next = normHex(built?.ok ? built.hex : hex);
            // Separators and case are not data, so an unchanged value keeps its stored spelling.
            const after = { ...d.draft, hexdata: next === normHex(stored) ? stored : next };
            const sec = props.s?.['.name'] ?? (await uci.add('dhcp', 'dnsrr', {}));
            await uci.saveDiff('dhcp', sec, before, after);
          }}
        />
      }
    >
      {DNSRR_FIELDS.slice(0, 2).map((f) => (
        <FieldInput key={f.key} f={f} d={d} error={errors[f.key]} />
      ))}
      {svcb ? (
        <>
          {hex && !parsed && <div class="warnbox">The stored data is not valid SVCB data; saving replaces it.</div>}
          <Text
            label="Svc priority"
            value={svc.priority}
            onInput={(v) => setSvc({ ...svc, priority: v })}
            placeholder="1"
            error={svc.priority !== '' && range(0, 65535)(svc.priority)}
            hint="0 is AliasMode (target only)."
          />
          <Text
            label="Svc target"
            value={svc.target}
            onInput={(v) => setSvc({ ...svc, target: v })}
            placeholder="svc.example.com. (empty: the record's own name)"
          />
          <Field
            label="Svc parameters"
            error={dataError}
            hint="One key=value per line: mandatory, alpn, no-default-alpn, port, ipv4hint, ech (base64), ipv6hint or keyNNNNN."
          >
            {(id) => (
              <textarea
                id={id}
                class="mono"
                rows={4}
                value={svc.params}
                placeholder={'alpn=h2,h3\nipv4hint=192.0.2.1,192.0.2.2\nipv6hint=2001:db8::1\nport=8000'}
                onInput={(e) => setSvc({ ...svc, params: e.currentTarget.value })}
              />
            )}
          </Field>
          {built?.ok && <p class="muted small mono wrap-anywhere">Hex: {built.hex}</p>}
        </>
      ) : (
        <>
          <div class="field">
            <span />
            <Segmented
              label="Data format"
              value={mode}
              onChange={setMode}
              options={[
                ['text', 'Text'],
                ['hex', 'Hex'],
              ]}
            />
          </div>
          {mode === 'text' ? (
            <Text
              label="Data"
              value={text ?? ''}
              onInput={(v) => d.set('hexdata', textToHex(v))}
              placeholder="free-form string"
              hint="Stored hex-encoded."
            />
          ) : (
            <Text
              label="Hex data"
              mono
              value={hex}
              onInput={(v) => d.set('hexdata', v)}
              error={dataError}
              hint="Spaces and colons are ignored."
            />
          )}
        </>
      )}
    </Modal>
  );
}
