import { useState } from 'preact/hooks';
import { useDraft } from '../../../lib/draft';
import type { Features } from '../../../lib/features';
import { useData } from '../../../lib/hooks';
import * as uci from '../../../lib/uci';
import { options, type Section } from '../../../lib/uci';
import { iwinfo } from '../../../lib/wifi';
import { Check, ErrorBox, Loading, Modal, SaveFooter, Select, Tabs, Text } from '../../../ui/kit';
import * as api from './api';
import {
  bandOptions,
  channelOptions,
  type FreqValue,
  freqFromOptions,
  freqToOptions,
  modeOptions,
  normalizeFreq,
  type RadioCaps,
  uintError,
  widthOptions,
} from './model';

type Tab = 'general' | 'advanced';

export function RadioEditor(props: { s: Section; features: Features; onClose: () => void }) {
  const name = props.s['.name'];
  const hw = useData(async () => {
    const [info, freqs, powers, countries] = await Promise.all([
      iwinfo(name),
      api.freqlist(name),
      api.txpowerlist(name),
      api.countrylist(name),
    ]);
    return { info, freqs, powers, countries };
  }, [name]);
  const before = options(props.s);
  const d = useDraft(before);
  const [picked, setPicked] = useState<FreqValue>(() => freqFromOptions(before));
  const [tab, setTab] = useState<Tab>('general');
  const caps: RadioCaps = {
    hwmodes: hw.data?.info?.hwmodes ?? [],
    htmodes: hw.data?.info?.htmodes ?? [],
    freqs: hw.data?.freqs ?? [],
    features: props.features,
  };
  const freq = hw.data ? normalizeFreq(caps, picked) : picked;
  const update = (v: Partial<FreqValue>) => setPicked({ ...freq, ...v });
  const mac80211 = (d.str('type') || 'mac80211') === 'mac80211';
  const modes = modeOptions(caps);
  const widths = widthOptions(caps, freq.mode);
  const bands = bandOptions(caps, freq.mode);
  const channels = channelOptions(caps, freq.band);
  const noOutdoor = channels.find((c) => c.value === freq.channel)?.noOutdoor;
  const country = d.str('country');
  const errors = {
    country: country !== '' && !/^[A-Z0-9]{2}$/.test(country) && 'Use ISO/IEC 3166 alpha2 country codes',
    distance:
      d.str('distance') !== 'auto' &&
      uintError(d.str('distance'), 0, 114750) !== undefined &&
      'Use 0 to 114750 meters or "auto"',
    frag: uintError(d.str('frag'), 256),
    rts: uintError(d.str('rts')),
    beacon_int: uintError(d.str('beacon_int'), 15, 65535),
  };
  const advancedInvalid = Object.entries(errors).some(([k, e]) => k !== 'country' && e);
  const invalid = !hw.data || Object.values(errors).some(Boolean);
  const power = hw.data?.info?.txpower;
  const offset = hw.data?.info?.txpower_offset;
  // Options that no longer apply are removed, as LuCI's form removes inactive options.
  const save = () =>
    uci.saveDiff('wireless', name, before, {
      ...d.draft,
      ...freqToOptions(before, freq),
      ...(freq.band === '2g' ? {} : { legacy_rates: '' }),
      ...(freq.band === '5g' && freq.channel === 'auto' ? {} : { acs_exclude_dfs: '' }),
      ...(d.flag('rxldpc', true) ? {} : { ldpc: '' }),
    });
  // LuCI hides a selector that offers no choice, e.g. the band of a single-band radio.
  const pick = (label: string, value: string, opts: [string, string][], on: (v: string) => void) =>
    opts.length > 1 && <Select label={label} value={value} options={opts} onChange={on} />;

  return (
    <Modal
      title={`Radio ${name}`}
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={save} />}
    >
      <ErrorBox error={hw.error} />
      {mac80211 && (
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            ['general', 'General'],
            ['advanced', advancedInvalid ? 'Advanced (!)' : 'Advanced'],
          ]}
        />
      )}
      {tab === 'general' && !hw.data && <Loading lines={4} />}
      {tab === 'general' && hw.data && (
        <>
          {pick('Mode', freq.mode, modes, (v) => {
            const m = modes.find(([x]) => x === v)?.[0];
            if (m !== undefined) update({ mode: m });
          })}
          {pick('Band', freq.band, bands, (v) => update({ band: v }))}
          <Select
            label="Channel"
            value={freq.channel}
            options={channels.map((c) => [c.value, c.label])}
            onChange={(v) => update({ channel: v })}
            hint="Some channels may be restricted to indoor use by your regulatory domain."
          />
          {noOutdoor && <div class="warnbox">Indoor only channel selected.</div>}
          {pick('Width', freq.width, widths, (v) => update({ width: v }))}
          {mac80211 && freq.band === '5g' && freq.channel === 'auto' && (
            <Check
              label="Exclude DFS channels"
              checked={d.flag('acs_exclude_dfs')}
              onChange={(v) => d.setFlag('acs_exclude_dfs', v)}
              hint="DFS channels need a radar check of 1 to 10 minutes before the access point starts."
            />
          )}
          {mac80211 && freq.band === '2g' && (
            <Check
              label="Allow legacy 802.11b rates"
              checked={d.flag('legacy_rates')}
              onChange={(v) => d.setFlag('legacy_rates', v)}
              hint="Only for very old devices; reduces airtime efficiency for everyone."
            />
          )}
          {mac80211 && (
            <>
              <Select
                label="Maximum transmit power"
                value={d.str('txpower')}
                onChange={(v) => d.set('txpower', v)}
                options={[
                  ['', 'driver default'],
                  ...hw.data.powers.map((p): [string, string] => [String(p.dbm), `${p.dbm} dBm (${p.mw} mW)`]),
                ]}
                hint={
                  <>
                    Current power: {power !== undefined ? `${power} dBm` : 'unknown'}
                    {offset ? ` + ${offset} dB offset = ${power !== undefined ? power + offset : '?'} dBm` : ''}
                  </>
                }
              />
              {hw.data.countries.length > 0 ? (
                <Select
                  label="Country code"
                  value={country}
                  onChange={(v) => d.set('country', v)}
                  options={[
                    ['', 'driver default'],
                    ...hw.data.countries.map((c): [string, string] => [c.iso3166, `${c.iso3166} - ${c.country}`]),
                  ]}
                  error={errors.country}
                />
              ) : (
                <Text
                  label="Country code"
                  value={country}
                  onInput={(v) => d.set('country', v.toUpperCase())}
                  placeholder="driver default"
                  error={errors.country}
                />
              )}
            </>
          )}
        </>
      )}
      {tab === 'advanced' && mac80211 && (
        <>
          <Select
            label="Coverage cell density"
            value={d.str('cell_density') || '0'}
            onChange={(v) => d.set('cell_density', v)}
            options={[
              ['0', 'Disabled'],
              ['1', 'Normal'],
              ['2', 'High'],
              ['3', 'Very high'],
            ]}
            hint="Raises the basic rates so distant or slow clients use another access point."
          />
          <Text
            label="Distance optimization (m)"
            value={d.str('distance')}
            onInput={(v) => d.set('distance', v)}
            placeholder="auto"
            error={errors.distance}
            hint="Distance to the farthest network member. Set only above one kilometer; otherwise it is harmful."
          />
          <Text
            label="Fragmentation threshold"
            value={d.str('frag')}
            onInput={(v) => d.set('frag', v)}
            placeholder="off"
            error={errors.frag}
          />
          <Text
            label="RTS/CTS threshold"
            value={d.str('rts')}
            onInput={(v) => d.set('rts', v)}
            placeholder="off"
            error={errors.rts}
          />
          <Check
            label="Force 40 MHz mode"
            checked={d.flag('noscan')}
            onChange={(v) => d.setFlag('noscan', v)}
            hint="Always use 40 MHz channels even if the secondary channel overlaps. Does not comply with IEEE 802.11n-2009."
          />
          <Text
            label="Beacon interval"
            value={d.str('beacon_int')}
            onInput={(v) => d.set('beacon_int', v)}
            placeholder="100"
            error={errors.beacon_int}
          />
          <Check
            label="Rx LDPC"
            checked={d.flag('rxldpc', true)}
            onChange={(v) => d.setFlag('rxldpc', v, true)}
            hint="Low-Density Parity-Check"
          />
          {d.flag('rxldpc', true) && (
            <Check label="Tx LDPC" checked={d.flag('ldpc', true)} onChange={(v) => d.setFlag('ldpc', v, true)} />
          )}
        </>
      )}
    </Modal>
  );
}
