import { useState } from 'preact/hooks';
import type * as dev from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { options, type Section } from '../../lib/uci';
import { Check, ListInput, Modal, SaveFooter, Select, Tabs, Text } from '../../ui/kit';
import { forwardFamilyError } from './editing';
import type { FwEnv } from './env';
import {
  hasPorts,
  isIpmask,
  isMatchAddr,
  isMatchMac,
  isPortList,
  isPortrange,
  normFamily,
  protoValues,
} from './fields';
import {
  type Errors,
  hasErrors,
  IpsetField,
  MatchFields,
  matchErrors,
  MultiCheck,
  ProtocolSelect,
  sameShape,
  saveSection,
  tabTitle,
} from './widgets';

const FAMILIES: [string, string][] = [
  ['', 'Automatic'],
  ['any', 'IPv4 and IPv6'],
  ['ipv4', 'IPv4 only'],
  ['ipv6', 'IPv6 only'],
];

type Tab = 'general' | 'advanced';

export function ForwardEditor(props: {
  s?: Section;
  initial?: Section;
  all: Section[];
  zones: string[];
  ipsets: Section[];
  env: FwEnv;
  leases: dev.Lease[];
  onClose: () => void;
}) {
  const orig = props.s ? options(props.s) : undefined;
  const d = useDraft(
    orig ?? (props.initial ? options(props.initial) : { target: 'DNAT', src: 'wan', dest: 'lan', proto: 'tcp udp' }),
  );
  const [tab, setTab] = useState<Tab>('general');
  const { fw4 } = props.env;
  const protos = protoValues(d.arr('proto'));
  const ports = hasPorts(protos);
  const family = normFamily(d.str('family'));
  const fam = fw4 ? 0 : 4;
  const general: Errors = {
    sport:
      ports &&
      d.str('src_dport') !== '' &&
      !isPortList(d.str('src_dport'), { neg: true }) &&
      'Port or range, e.g. 8443 or 5000-5010',
    ip:
      d.str('dest_ip') !== '' &&
      !isIpmask(d.str('dest_ip'), fam) &&
      (fw4 ? 'Invalid IP address' : 'Invalid IPv4 address'),
    dport: ports && d.str('dest_port') !== '' && !isPortrange(d.str('dest_port')) && 'Port or range',
    family: fw4 && forwardFamilyError(family, d.str('dest_ip')),
  };
  const advanced: Errors = {
    srcip: d.arr('src_ip').some((v) => !isMatchAddr(v, fw4)) && 'Invalid address',
    srcport: ports && d.str('src_port') !== '' && !isPortList(d.str('src_port'), { neg: true }) && 'Port or range',
    srcdip: d.str('src_dip') !== '' && !isIpmask(d.str('src_dip').replace(/^!\s*/, ''), fam, true) && 'Invalid address',
    mac:
      d.arr('src_mac').some((v) => !isMatchMac(v, fw4)) &&
      (fw4 ? 'Invalid MAC address or range' : 'Invalid MAC address'),
    ...matchErrors(d, props.env),
  };
  const after = {
    ...d.draft,
    ...(ports ? {} : { src_dport: '', dest_port: '', src_port: '' }),
    ...(d.flag('reflection', true) ? {} : { reflection_src: '', reflection_zone: [] }),
  };
  return (
    <Modal
      title={props.s ? 'Edit port forward' : props.initial ? 'Clone port forward' : 'Add port forward'}
      wide
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={hasErrors(general) || hasErrors(advanced)}
          save={() => saveSection('redirect', props.s, after, { cloneOf: props.initial, all: props.all })}
        />
      }
    >
      <Tabs
        tabs={[
          ['general', tabTitle('General', general)],
          ['advanced', tabTitle('Advanced', advanced)],
        ]}
        value={tab}
        onChange={setTab}
      />
      <datalist id="lease-ips">
        {props.leases.map((l) => (
          <option key={l.mac} value={l.ip}>
            {l.hostname || l.mac}
          </option>
        ))}
      </datalist>
      <datalist id="local-ips">
        {props.env.localIps
          .filter((a) => fw4 || !a.v6)
          .map((a) => (
            <option key={a.address} value={a.address}>
              {a.iface}
            </option>
          ))}
      </datalist>
      <datalist id="lease-macs">
        {props.leases.map((l) => (
          <option key={l.mac} value={l.mac}>
            {l.hostname || l.ip}
          </option>
        ))}
      </datalist>
      {tab === 'general' ? (
        <>
          <Text label="Name" value={d.str('name')} onInput={(v) => d.set('name', v)} placeholder="Unnamed forward" />
          {fw4 && (
            <Select
              label="Address family"
              value={family}
              onChange={(v) => d.set('family', v)}
              options={FAMILIES}
              error={general.family}
            />
          )}
          <ProtocolSelect value={protos} onChange={(v) => d.set('proto', sameShape(orig?.proto, v))} />
          <Select
            label="External zone"
            value={d.str('src')}
            onChange={(v) => d.set('src', v)}
            options={props.zones.map((z) => [z, z])}
          />
          {ports && (
            <Text
              label="External port"
              value={d.str('src_dport')}
              onInput={(v) => d.set('src_dport', v)}
              error={general.sport}
              hint="Port or range on this router; prefix with ! to invert"
            />
          )}
          <Select
            label="Internal zone"
            value={d.str('dest')}
            onChange={(v) => d.set('dest', v)}
            options={[['', 'none'], ...props.zones.map((z): [string, string] => [z, z])]}
          />
          <Text
            label="Internal IP"
            value={d.str('dest_ip')}
            onInput={(v) => d.set('dest_ip', v)}
            list="lease-ips"
            placeholder="this router"
            error={general.ip}
            hint="Leave empty to redirect to the router itself. Give the device a static lease so it doesn't change."
          />
          {ports && (
            <Text
              label="Internal port"
              value={d.str('dest_port')}
              onInput={(v) => d.set('dest_port', v)}
              placeholder="same as external"
              error={general.dport}
            />
          )}
        </>
      ) : (
        <>
          <ListInput
            label="Source MAC addresses"
            values={d.arr('src_mac')}
            onChange={(v) => d.set('src_mac', v)}
            placeholder="any"
            datalist="lease-macs"
            error={advanced.mac}
          />
          <ListInput
            label="Source IP addresses"
            values={d.arr('src_ip')}
            onChange={(v) => d.set('src_ip', v)}
            placeholder="anyone"
            error={advanced.srcip}
            hint={
              fw4
                ? 'Address, network or range; prefix with ! to invert'
                : 'IPv4 address or network; prefix with ! to invert'
            }
          />
          {ports && (
            <Text
              label="Source port"
              value={d.str('src_port')}
              onInput={(v) => d.set('src_port', v)}
              placeholder="any"
              error={advanced.srcport}
            />
          )}
          <Text
            label="External IP address"
            value={d.str('src_dip')}
            onInput={(v) => d.set('src_dip', v)}
            list="local-ips"
            placeholder="any"
            error={advanced.srcdip}
            hint="Only match traffic directed at this address of the router."
          />
          <IpsetField d={d} ipsets={props.ipsets} />
          <Check
            label="NAT loopback (reflection)"
            checked={d.flag('reflection', true)}
            onChange={(v) => d.setFlag('reflection', v, true)}
            hint="Lets internal clients use the external address too."
          />
          {d.flag('reflection', true) && (
            <>
              <Select
                label="Loopback source IP"
                value={d.str('reflection_src') || 'internal'}
                onChange={(v) => d.set('reflection_src', v === 'internal' ? '' : v)}
                options={[
                  ['internal', 'Use internal IP address'],
                  ['external', 'Use external IP address'],
                ]}
              />
              <MultiCheck
                label="Reflection zones"
                options={props.zones.map((z) => [z, z])}
                values={d.arr('reflection_zone')}
                onChange={(v) => d.set('reflection_zone', v)}
                hint="Zones to create reflection rules for. None selected: only the internal zone."
              />
            </>
          )}
          <MatchFields d={d} env={props.env} errors={advanced} />
        </>
      )}
    </Modal>
  );
}
