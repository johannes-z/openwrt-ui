import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { options, type Section } from '../../lib/uci';
import { ListInput, Modal, SaveFooter, Segmented, Select, Tabs, Text } from '../../ui/kit';
import { ZonePicker } from '../../ui/ZonePicker';
import { ACTIONS, actionChoices, actionOptions, ruleAction } from './editing';
import type { FwEnv } from './env';
import {
  hasIcmp,
  hasPorts,
  ICMP_TYPES,
  isDscp,
  isMark,
  isMatchAddr,
  isMatchMac,
  isPortList,
  lookupProto,
  normFamily,
  protoValues,
} from './fields';
import { describeRule } from './model';
import {
  DscpList,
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

const EXTRA: [string, string][] = [
  ['', 'this router'],
  ['*', 'any zone'],
];

export function RuleEditor(props: {
  s?: Section;
  initial?: Section;
  all: Section[];
  zones: string[];
  ipsets: Section[];
  env: FwEnv;
  onClose: () => void;
}) {
  const orig = props.s ? options(props.s) : undefined;
  const d = useDraft(orig ?? (props.initial ? options(props.initial) : { src: 'wan', proto: 'tcp', target: 'ACCEPT' }));
  const [tab, setTab] = useState<Tab>('general');
  const { fw4 } = props.env;
  const [action, setAction] = useState(() => ruleAction(d.draft));
  const protos = protoValues(d.arr('proto'));
  const ports = hasPorts(protos);
  const icmp = hasIcmp(protos);
  const fam = fw4 ? normFamily(d.str('family')) : 'ipv4';
  const famNum = fam === 'ipv4' ? 4 : fam === 'ipv6' ? 6 : 0;
  const general: Errors = {
    sport:
      ports &&
      d.str('src_port') !== '' &&
      !isPortList(d.str('src_port'), { list: true, neg: true }) &&
      'Ports or ranges, space separated',
    dport:
      ports &&
      d.str('dest_port') !== '' &&
      !isPortList(d.str('dest_port'), { list: true, neg: true }) &&
      'Ports or ranges, space separated',
    srcip: d.arr('src_ip').some((v) => !isMatchAddr(v, fw4, famNum)) && 'Invalid address',
    destip: d.arr('dest_ip').some((v) => !isMatchAddr(v, fw4, famNum)) && 'Invalid address',
    helper: action === 'HELPER' && !props.env.helpers.some((h) => h.name === d.str('set_helper')) && 'Choose a helper',
    mark:
      (action === 'MARK_SET' && !isMark(d.str('set_mark'), false) && 'Valid firewall mark required') ||
      (action === 'MARK_XOR' && !isMark(d.str('set_xmark'), false) && 'Valid firewall mark required'),
    dscp: action === 'DSCP' && !isDscp(d.str('set_dscp'), false) && 'Valid DSCP mark required',
  };
  const advanced: Errors = {
    mac:
      d.arr('src_mac').some((v) => !isMatchMac(v, fw4)) &&
      (fw4 ? 'Invalid MAC address or range' : 'Invalid MAC address'),
    device: d.str('direction') !== '' && d.str('device') === '' && 'Device required for a direction',
    ...matchErrors(d, props.env, { dscp: true }),
  };
  const time = timeErrors(d);
  const after = {
    ...actionOptions(d.draft, action),
    ...(ports ? {} : { src_port: '', dest_port: '' }),
    ...(icmp ? {} : { icmp_type: [] }),
    ...(d.str('direction') ? {} : { device: '' }),
  };
  const kind = ACTIONS.find(([a]) => a === action);
  return (
    <Modal
      title={props.s ? 'Edit traffic rule' : props.initial ? 'Clone traffic rule' : 'Add traffic rule'}
      wide
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={hasErrors(general) || hasErrors(advanced) || hasErrors(time)}
          save={() => saveSection('rule', props.s, after, { cloneOf: props.initial, all: props.all })}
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
      {tab === 'general' && (
        <>
          <div class="form-top">
            <input
              value={d.str('name')}
              onInput={(e) => d.set('name', e.currentTarget.value)}
              placeholder="Rule name, e.g. Allow-SSH-from-WAN"
              aria-label="Rule name"
            />
            <div class="row">
              <span>Action</span>
              <Segmented
                label="Action"
                value={action}
                onChange={(v) => setAction(ACTIONS.find(([x]) => x === v)?.[0] ?? 'ACCEPT')}
                options={actionChoices(ruleAction(orig ?? {}))}
              />
            </div>
            {action === 'HELPER' && (
              <Select
                label="Tracking helper"
                value={d.str('set_helper')}
                onChange={(v) => d.set('set_helper', v)}
                options={props.env.helpers.map((h) => [h.name, `${h.description} (${h.name.toUpperCase()})`])}
                error={general.helper}
              />
            )}
            {action === 'MARK_SET' && (
              <Text
                label="Set mark"
                value={d.str('set_mark')}
                onInput={(v) => d.set('set_mark', v)}
                error={general.mark}
                hint="value[/mask]; with a mask only those bits are changed"
              />
            )}
            {action === 'MARK_XOR' && (
              <Text
                label="XOR mark"
                value={d.str('set_xmark')}
                onInput={(v) => d.set('set_xmark', v)}
                error={general.mark}
                hint="value[/mask]; bits set in the mask are zeroed out"
              />
            )}
            {action === 'DSCP' && (
              <>
                <Text
                  label="DSCP mark"
                  value={d.str('set_dscp')}
                  onInput={(v) => d.set('set_dscp', v)}
                  list="fw-dscp"
                  error={general.dscp}
                />
                <DscpList />
              </>
            )}
            <ProtocolSelect value={protos} onChange={(v) => d.set('proto', sameShape(orig?.proto, v))} />
            <Select
              label="Address family"
              value={normFamily(d.str('family'))}
              onChange={(v) => d.set('family', v)}
              options={[
                ['', 'IPv4 and IPv6'],
                ['ipv4', 'IPv4 only'],
                ['ipv6', 'IPv6 only'],
              ]}
            />
            {icmp && (
              <ListInput
                label="ICMP types"
                values={d.arr('icmp_type')}
                onChange={(v) => d.set('icmp_type', v)}
                placeholder="any"
                datalist="icmp-types"
              />
            )}
            <datalist id="icmp-types">
              {ICMP_TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div class="flow">
            <div class="flow-panel">
              <h3>From</h3>
              <ZonePicker
                label="Source zone"
                value={d.str('src')}
                zones={props.zones}
                extra={EXTRA}
                onChange={(v) => d.set('src', v)}
              />
              <ListInput
                label="Addresses"
                values={d.arr('src_ip')}
                onChange={(v) => d.set('src_ip', v)}
                placeholder="any address"
                error={general.srcip}
                hint="Address, network or range; ! inverts"
              />
              {ports && (
                <Text
                  label="Ports"
                  value={d.str('src_port')}
                  onInput={(v) => d.set('src_port', v)}
                  placeholder="any"
                  error={general.sport}
                />
              )}
            </div>
            <div class={`flow-arrow ${kind?.[2] ?? ''}`}>
              <b>→</b>
              {kind?.[1] ?? action}
              <span class="muted small">{protos.map((p) => lookupProto(p)?.label ?? 'Any').join(', ')}</span>
            </div>
            <div class="flow-panel">
              <h3>To</h3>
              <ZonePicker
                label="Destination zone"
                value={d.str('dest')}
                zones={props.zones}
                extra={EXTRA}
                onChange={(v) => d.set('dest', v)}
              />
              <ListInput
                label="Addresses"
                values={d.arr('dest_ip')}
                onChange={(v) => d.set('dest_ip', v)}
                placeholder="any address"
                error={general.destip}
              />
              {ports && (
                <Text
                  label="Ports"
                  value={d.str('dest_port')}
                  onInput={(v) => d.set('dest_port', v)}
                  placeholder="any"
                  error={general.dport}
                />
              )}
            </div>
          </div>
        </>
      )}
      {tab === 'advanced' && (
        <>
          <Select
            label="Match device"
            value={
              ['in', 'ingress'].includes(d.str('direction'))
                ? 'in'
                : ['out', 'egress'].includes(d.str('direction'))
                  ? 'out'
                  : ''
            }
            onChange={(v) => d.set('direction', v)}
            options={[
              ['', 'unspecified'],
              ['in', 'Inbound device'],
              ['out', 'Outbound device'],
            ]}
          />
          {d.str('direction') !== '' && (
            <>
              <Text
                label="Device name"
                value={d.str('device')}
                onInput={(v) => d.set('device', v)}
                list="fw-devices"
                error={advanced.device}
              />
              <datalist id="fw-devices">
                {props.env.devices.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </>
          )}
          <ListInput
            label={fw4 ? 'Source MAC addresses (or ranges)' : 'Source MAC addresses'}
            values={d.arr('src_mac')}
            onChange={(v) => d.set('src_mac', v)}
            placeholder="any device"
            error={advanced.mac}
          />
          <IpsetField d={d} ipsets={props.ipsets} />
          <MatchFields d={d} env={props.env} errors={advanced} dscp />
        </>
      )}
      {tab === 'time' && <TimeFields d={d} errors={time} />}
      <div class="note sentence">
        {describeRule({ ...after, '.name': '', '.type': 'rule', '.anonymous': true, '.index': 0 })}
      </div>
    </Modal>
  );
}
