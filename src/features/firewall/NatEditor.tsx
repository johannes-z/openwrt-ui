import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { options, type Section } from '../../lib/uci';
import { Modal, SaveFooter, Select, Tabs, Text } from '../../ui/kit';
import { natFamilyError, natTarget, natTargetOptions } from './editing';
import type { FwEnv } from './env';
import { hasPorts, isAddr, isIpmask, isPortList, isPortrange, normFamily, protoValues } from './fields';
import {
  type Errors,
  hasErrors,
  IpsetField,
  MatchFields,
  matchErrors,
  ProtocolSelect,
  sameShape,
  saveSection,
  TimeFields,
  tabTitle,
  timeErrors,
} from './widgets';

type Tab = 'general' | 'advanced' | 'time';

export function NatEditor(props: {
  s?: Section;
  initial?: Section;
  all: Section[];
  zones: string[];
  ipsets: Section[];
  env: FwEnv;
  onClose: () => void;
}) {
  const orig = props.s ? options(props.s) : undefined;
  const d = useDraft(orig ?? (props.initial ? options(props.initial) : { src: 'lan', target: 'SNAT', proto: 'all' }));
  const [tab, setTab] = useState<Tab>('general');
  const { fw4 } = props.env;
  const target = natTarget(d.str('target'));
  const protos = protoValues(d.arr('proto'), ['all']);
  const ports = hasPorts(protos);
  const fam = fw4 ? 0 : 4;
  const addr = (k: string) =>
    d.str(k) !== '' && !isIpmask(d.str(k).replace(/^!\s*/, ''), fam, true) && 'Invalid address';
  const snatIp = d.str('snat_ip');
  const general: Errors = {
    srcip: addr('src_ip'),
    destip: addr('dest_ip'),
    sport: ports && d.str('src_port') !== '' && !isPortList(d.str('src_port'), { neg: true }) && 'Port or range',
    dport: ports && d.str('dest_port') !== '' && !isPortList(d.str('dest_port'), { neg: true }) && 'Port or range',
    snat:
      target === 'SNAT' &&
      ((snatIp === '' && (!ports || d.str('snat_port') === '') && 'A rewrite IP must be specified') ||
        (snatIp !== '' && !isAddr(snatIp, 4) && !(fw4 && isAddr(snatIp, 6)) && 'Invalid address')),
    snatport: ports && d.str('snat_port') !== '' && !isPortrange(d.str('snat_port')) && 'Port or range',
    family:
      fw4 &&
      natFamilyError(
        normFamily(d.str('family')),
        d.str('src_ip'),
        d.str('dest_ip'),
        target === 'SNAT' ? snatIp : '',
        target,
      ),
  };
  const advanced = matchErrors(d, props.env, { helper: false });
  const time = timeErrors(d);
  const after = {
    ...natTargetOptions(d.draft),
    ...(ports ? {} : { src_port: '', dest_port: '', snat_port: '' }),
  };
  return (
    <Modal
      title={props.s ? 'Edit NAT rule' : props.initial ? 'Clone NAT rule' : 'Add NAT rule'}
      wide
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={hasErrors(general) || hasErrors(advanced) || hasErrors(time)}
          save={() => saveSection('nat', props.s, after, { cloneOf: props.initial, all: props.all })}
        />
      }
    >
      <Tabs
        tabs={[
          ['general', tabTitle('General', general)],
          ['advanced', tabTitle('Advanced', advanced)],
          ['time', tabTitle('Time restrictions', time)],
        ]}
        value={tab}
        onChange={setTab}
      />
      <datalist id="nat-local-ips">
        {props.env.localIps
          .filter((a) => fw4 || !a.v6)
          .map((a) => (
            <option key={a.address} value={a.address}>
              {a.iface}
            </option>
          ))}
      </datalist>
      {tab === 'general' && (
        <>
          <Text label="Name" value={d.str('name')} onInput={(v) => d.set('name', v)} placeholder="Unnamed NAT" />
          {fw4 && (
            <Select
              label="Address family"
              value={normFamily(d.str('family'))}
              onChange={(v) => d.set('family', v)}
              options={[
                ['', 'Automatic'],
                ['any', 'IPv4 and IPv6'],
                ['ipv4', 'IPv4 only'],
                ['ipv6', 'IPv6 only'],
              ]}
              error={general.family}
            />
          )}
          <ProtocolSelect value={protos} onChange={(v) => d.set('proto', sameShape(orig?.proto, v))} />
          <Select
            label="Outbound zone"
            value={d.str('src')}
            onChange={(v) => d.set('src', v)}
            options={[['*', 'Any zone'], ...props.zones.map((z): [string, string] => [z, z])]}
          />
          <Text
            label="Source address"
            value={d.str('src_ip')}
            onInput={(v) => d.set('src_ip', v)}
            placeholder="any"
            error={general.srcip}
          />
          {ports && (
            <Text
              label="Source port"
              value={d.str('src_port')}
              onInput={(v) => d.set('src_port', v)}
              placeholder="any"
              error={general.sport}
            />
          )}
          <Text
            label="Destination address"
            value={d.str('dest_ip')}
            onInput={(v) => d.set('dest_ip', v)}
            placeholder="any"
            error={general.destip}
          />
          {ports && (
            <Text
              label="Destination port"
              value={d.str('dest_port')}
              onInput={(v) => d.set('dest_port', v)}
              placeholder="any"
              error={general.dport}
            />
          )}
          <Select
            label="Action"
            value={d.str('target') || 'MASQUERADE'}
            onChange={(v) => d.set('target', v)}
            options={[
              ['SNAT', 'SNAT: rewrite to a specific source IP or port'],
              ['MASQUERADE', 'MASQUERADE: rewrite to the outbound interface IP'],
              ['ACCEPT', 'ACCEPT: disable address rewriting'],
            ]}
          />
          {target === 'SNAT' && (
            <>
              <Text
                label="Rewrite IP address"
                value={snatIp}
                onInput={(v) => d.set('snat_ip', v)}
                list="nat-local-ips"
                error={general.snat}
              />
              {ports && (
                <Text
                  label="Rewrite port"
                  value={d.str('snat_port')}
                  onInput={(v) => d.set('snat_port', v)}
                  placeholder="do not rewrite"
                  error={general.snatport}
                />
              )}
            </>
          )}
        </>
      )}
      {tab === 'advanced' && (
        <>
          {!fw4 && <IpsetField d={d} ipsets={props.ipsets} />}
          <Text
            label="Outbound device"
            value={d.str('device')}
            onInput={(v) => d.set('device', v)}
            list="nat-devices"
            placeholder="any"
          />
          <datalist id="nat-devices">
            {props.env.devices.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <MatchFields d={d} env={props.env} errors={advanced} helper={false} logLimit={false} />
        </>
      )}
      {tab === 'time' && <TimeFields d={d} errors={time} />}
    </Modal>
  );
}
