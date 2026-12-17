import type { ComponentChildren } from 'preact';
import type { useDraft } from '../../lib/draft';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import { Check, Field, ListInput, Text } from '../../ui/kit';
import { type Errors, hasErrors } from './editing';
import type { FwEnv } from './env';
import {
  DSCP_CLASSES,
  isDate,
  isDscp,
  isLimit,
  isMark,
  isProto,
  isTime,
  isUinteger,
  LIMIT_PRESETS,
  PROTOCOL_NAMES,
  WEEKDAYS,
} from './fields';

export type Draft = ReturnType<typeof useDraft>;
export type { Errors } from './editing';
export { hasErrors } from './editing';

// A tab title that says when a field on it is invalid, so errors on hidden tabs stay visible.
export const tabTitle = (label: string, e: Errors) => (hasErrors(e) ? `${label} (fix errors)` : label);

export function MultiCheck(props: {
  label: string;
  options: [value: string, label: string][];
  values: string[];
  onChange: (v: string[]) => void;
  hint?: ComponentChildren;
  error?: string | false;
}) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error}>
      {() => (
        <div class="row" role="group" aria-label={props.label}>
          {props.options.map(([v, l]) => (
            <label class="check" key={v}>
              <input
                type="checkbox"
                checked={props.values.includes(v)}
                onChange={(e) =>
                  props.onChange(e.currentTarget.checked ? [...props.values, v] : props.values.filter((x) => x !== v))
                }
              />
              {l}
            </label>
          ))}
        </div>
      )}
    </Field>
  );
}

const COMMON: [string, string][] = [
  ['all', 'Any'],
  ['tcp', 'TCP'],
  ['udp', 'UDP'],
  ['icmp', 'ICMP'],
  ['icmpv6', 'ICMPv6'],
];

// LuCI's CBIProtocolSelect: several protocols, or 'all'; names from the protocol table or numbers 0-255.
export function ProtocolSelect(props: { value: string[]; onChange: (v: string[]) => void; common?: string[] }) {
  const common = COMMON.filter(([v]) => !props.common || props.common.includes(v));
  const others = props.value.filter((v) => !common.some(([c]) => c === v));
  const toggle = (v: string, on: boolean) => {
    if (v === 'all') return props.onChange(on ? ['all'] : []);
    const rest = props.value.filter((x) => x !== 'all' && x !== v);
    props.onChange(on ? [...rest, v] : rest);
  };
  const bad = others.filter((v) => !isProto(v));
  return (
    <>
      <MultiCheck
        label="Protocol"
        options={common}
        values={props.value}
        onChange={(next) => {
          const added = next.find((v) => !props.value.includes(v));
          const removed = props.value.find((v) => !next.includes(v));
          if (added) toggle(added, true);
          else if (removed) toggle(removed, false);
        }}
      />
      <ListInput
        label="Other protocols"
        values={others}
        onChange={(v) =>
          props.onChange([...props.value.filter((x) => common.some(([c]) => c === x) && x !== 'all'), ...v])
        }
        placeholder="e.g. gre, esp, 47"
        datalist="fw-protocols"
        error={bad.length > 0 && `Unrecognized protocol: ${bad.join(', ')}`}
      />
      <datalist id="fw-protocols">
        {PROTOCOL_NAMES.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
    </>
  );
}

// Writes a multi-value option back in the shape it was read (list or space-separated option).
export const sameShape = (orig: uci.UciValue | undefined, v: string[]): uci.UciValue =>
  Array.isArray(orig) ? v : v.join(' ');

export function helperError(v: string, env: FwEnv) {
  const name = v.replace(/^!\s*/, '');
  return v !== '' && !env.helpers.some((h) => h.name === name) && `Unknown or not installed conntrack helper "${name}"`;
}

export function matchErrors(d: Draft, env: FwEnv, opts: { dscp?: boolean; helper?: boolean } = {}): Errors {
  return {
    helper: opts.helper !== false && helperError(d.str('helper'), env),
    mark: d.str('mark') !== '' && !isMark(d.str('mark'), true) && 'Expecting a valid firewall mark',
    dscp: opts.dscp === true && d.str('dscp') !== '' && !isDscp(d.str('dscp'), true) && 'Invalid DSCP mark',
    limit: d.str('limit') !== '' && !isLimit(d.str('limit')) && 'Invalid limit value',
    limit_burst: d.str('limit_burst') !== '' && !isUinteger(d.str('limit_burst')) && 'Whole number expected',
    log_limit: d.str('log_limit') !== '' && !isLimit(d.str('log_limit')) && 'Invalid limit value',
  };
}

// The "Advanced" match conditions LuCI offers on forwards, rules and NAT rules.
export function MatchFields(props: {
  d: Draft;
  env: FwEnv;
  errors: Errors;
  dscp?: boolean;
  helper?: boolean;
  logLimit?: boolean;
}) {
  const { d, env, errors } = props;
  return (
    <>
      {props.helper !== false && (
        <>
          <Text
            label="Match helper"
            value={d.str('helper')}
            onInput={(v) => d.set('helper', v)}
            list="fw-helpers"
            placeholder="any"
            error={errors.helper}
            hint="Match traffic using this connection tracking helper; prefix with ! to invert."
          />
          <datalist id="fw-helpers">
            {env.helpers.map((h) => (
              <option key={h.name} value={h.name}>
                {h.description} ({h.name.toUpperCase()})
              </option>
            ))}
          </datalist>
        </>
      )}
      <Text
        label="Match mark"
        value={d.str('mark')}
        onInput={(v) => d.set('mark', v)}
        placeholder="any"
        error={errors.mark}
        hint="value[/mask], prefix with ! to invert"
      />
      {props.dscp && (
        <>
          <Text
            label="Match DSCP"
            value={d.str('dscp')}
            onInput={(v) => d.set('dscp', v)}
            list="fw-dscp"
            placeholder="any"
            error={errors.dscp}
          />
          <DscpList />
        </>
      )}
      <Text
        label="Limit matching"
        value={d.str('limit')}
        onInput={(v) => d.set('limit', v)}
        list="fw-limits"
        placeholder="unlimited"
        error={errors.limit}
        hint="e.g. 10/second; prefix with ! to match packets exceeding the rate"
      />
      <datalist id="fw-limits">
        {LIMIT_PRESETS.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      {d.str('limit') !== '' && (
        <Text
          label="Limit burst"
          value={d.str('limit_burst')}
          onInput={(v) => d.set('limit_burst', v)}
          placeholder="5"
          error={errors.limit_burst}
        />
      )}
      <Check label="Log matched packets" checked={d.flag('log')} onChange={(v) => d.setFlag('log', v)} />
      {props.logLimit !== false && d.flag('log') && (
        <Text
          label="Limit log messages"
          value={d.str('log_limit')}
          onInput={(v) => d.set('log_limit', v)}
          placeholder="10/minute"
          error={errors.log_limit}
        />
      )}
      {!env.fw4 && (
        <Text
          label="Extra arguments"
          value={d.str('extra')}
          onInput={(v) => d.set('extra', v)}
          mono
          hint="Passed to iptables as is. Use with care."
        />
      )}
    </>
  );
}

export const DscpList = () => (
  <datalist id="fw-dscp">
    {DSCP_CLASSES.map((c) => (
      <option key={c} value={c} />
    ))}
  </datalist>
);

export function IpsetField(props: { d: Draft; ipsets: Section[] }) {
  return (
    <>
      <Text
        label="Use ipset"
        value={props.d.str('ipset')}
        onInput={(v) => props.d.set('ipset', v)}
        list="fw-ipsets"
        placeholder="none"
        hint="Match against an IP set; prefix with ! to invert, append src/dest to pick the direction."
      />
      <datalist id="fw-ipsets">
        {props.ipsets.flatMap((s) => {
          const name = opt(s, 'name');
          return name
            ? [
                <option key={name} value={name}>
                  {opt(s, 'comment') ?? name}
                </option>,
              ]
            : [];
        })}
      </datalist>
    </>
  );
}

export function timeErrors(d: Draft): Errors {
  return {
    start_time: d.str('start_time') !== '' && !isTime(d.str('start_time')) && 'Expecting HH:MM:SS',
    stop_time: d.str('stop_time') !== '' && !isTime(d.str('stop_time')) && 'Expecting HH:MM:SS',
    start_date: d.str('start_date') !== '' && !isDate(d.str('start_date')) && 'Expecting YYYY-MM-DD (2015 or later)',
    stop_date: d.str('stop_date') !== '' && !isDate(d.str('stop_date')) && 'Expecting YYYY-MM-DD (2015 or later)',
  };
}

const MONTHDAYS = Array.from({ length: 31 }, (_, i): [string, string] => [String(i + 1), String(i + 1)]);

// LuCI's "Time Restrictions" tab; week and month days are stored space-separated in one option.
export function TimeFields(props: { d: Draft; errors: Errors }) {
  const { d, errors } = props;
  return (
    <>
      <MultiCheck
        label="Week days"
        options={WEEKDAYS}
        values={d.arr('weekdays')}
        onChange={(v) =>
          d.set(
            'weekdays',
            WEEKDAYS.map(([k]) => k)
              .filter((k) => v.includes(k))
              .join(' '),
          )
        }
        hint="None selected: any day"
      />
      <MultiCheck
        label="Month days"
        options={MONTHDAYS}
        values={d.arr('monthdays')}
        onChange={(v) =>
          d.set(
            'monthdays',
            MONTHDAYS.map(([k]) => k)
              .filter((k) => v.includes(k))
              .join(' '),
          )
        }
        hint="None selected: any day"
      />
      <Text
        label="Start time"
        value={d.str('start_time')}
        onInput={(v) => d.set('start_time', v)}
        placeholder="hh:mm:ss"
        error={errors.start_time}
      />
      <Text
        label="Stop time"
        value={d.str('stop_time')}
        onInput={(v) => d.set('stop_time', v)}
        placeholder="hh:mm:ss"
        error={errors.stop_time}
      />
      <Text
        label="Start date"
        value={d.str('start_date')}
        onInput={(v) => d.set('start_date', v)}
        placeholder="yyyy-mm-dd"
        error={errors.start_date}
      />
      <Text
        label="Stop date"
        value={d.str('stop_date')}
        onInput={(v) => d.set('stop_date', v)}
        placeholder="yyyy-mm-dd"
        error={errors.stop_date}
      />
      <Check label="Time in UTC" checked={d.flag('utc_time')} onChange={(v) => d.setFlag('utc_time', v)} />
    </>
  );
}

// Stages a new or edited section; a clone is placed right after its original, as LuCI does.
export async function saveSection(
  kind: string,
  s: Section | undefined,
  after: uci.Options,
  opts: { cloneOf?: Section; all?: Section[] } = {},
) {
  const sec = s?.['.name'] ?? (await uci.add('firewall', kind, {}));
  await uci.saveDiff('firewall', sec, s ? options(s) : {}, after);
  const { cloneOf, all } = opts;
  if (!s && cloneOf && all) {
    const order = all.map((x) => x['.name']).filter((n) => n !== sec);
    order.splice(order.indexOf(cloneOf['.name']) + 1, 0, sec);
    await uci.reorder('firewall', order);
  }
}

// Initial options of a copy: everything except the name, which gets a marker so the copy is recognisable.
export const cloneOptions = (s: Section): uci.Options => {
  const o = options(s);
  return { ...o, ...(typeof o.name === 'string' && o.name ? { name: `${o.name} (copy)` } : {}) };
};
