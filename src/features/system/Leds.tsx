import { useState } from 'preact/hooks';
import { devices } from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { useFeatures } from '../../lib/features';
import { useConfigs, useData } from '../../lib/hooks';
import { call } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Button,
  Card,
  Check,
  ErrorBox,
  Field,
  KV,
  Loading,
  Modal,
  Page,
  SaveFooter,
  Select,
  Table,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { foreignOptions, KNOWN_TRIGGERS, type Led, NETDEV_MODES, parseLed, type RawLed, staleOptions } from './ledData';

const COLOR_LABELS: Record<string, string> = {
  red: 'Red',
  green: 'Green',
  blue: 'Blue',
  yellow: 'Yellow',
  amber: 'Amber',
  white: 'White',
  purple: 'Purple',
  violet: 'Violet',
  pink: 'Pink',
  ir: 'Infrared',
  uv: 'Ultraviolet',
};

async function loadLeds() {
  const [r, devs] = await Promise.all([call<{ leds?: RawLed[] }>('owui', 'leds'), devices()]);
  return {
    leds: (r.leds ?? []).map(parseLed).sort((a, b) => a.name.localeCompare(b.name)),
    netdevs: Object.keys(devs).sort(),
  };
}

const triggerLabel = (t: string | undefined) => (t ? (KNOWN_TRIGGERS[t]?.label ?? t) : KNOWN_TRIGGERS.none?.label);

export function Leds() {
  const feats = useFeatures();
  const has = feats.data?.leds === true;
  const cfg = useConfigs('system');
  const hw = useData(() => (has ? loadLeds() : Promise.resolve(undefined)), [has]);
  const [editing, setEditing] = useState<Section | 'new'>();

  if (feats.data && !has) {
    return (
      <Page title="LED configuration">
        <p class="muted">This device has no configurable LEDs.</p>
      </Page>
    );
  }
  const sections = cfg.data?.system.filter((s) => s['.type'] === 'led') ?? [];
  const all = cfg.data?.system ?? [];
  const move = (row: Section, target: Section) =>
    attempt(async () => {
      const names = all.map((s) => s['.name']).filter((n) => n !== row['.name']);
      names.splice(names.indexOf(target['.name']) + (row['.index'] < target['.index'] ? 1 : 0), 0, row['.name']);
      await uci.reorder('system', names);
    });

  return (
    <Page
      title="LED configuration"
      actions={
        <AsyncButton
          small
          title="LED settings take effect when the led service restarts after Apply"
          onClick={() => attempt(() => call('rc', 'init', { name: 'led', action: 'restart' }), 'LEDs restarted')}
        >
          Restart LEDs
        </AsyncButton>
      }
    >
      <ErrorBox error={feats.error ?? cfg.error ?? hw.error} />
      {!cfg.data || !hw.data ? (
        <Loading lines={6} />
      ) : (
        <Card
          title="LED actions"
          actions={
            <Button small kind="primary" onClick={() => setEditing('new')}>
              Add LED action
            </Button>
          }
        >
          <p class="muted small" style={{ marginTop: 0 }}>
            Customize what the device LEDs show. Changes take effect after Apply and a restart of the LEDs.
          </p>
          <Table
            rows={sections}
            rowKey={(s) => s['.name']}
            onMove={move}
            empty="No LED actions configured; the LEDs keep their defaults."
            columns={[
              { key: 'n', label: 'Name', render: (s) => <b>{opt(s, 'name') ?? s['.name']}</b> },
              { key: 'l', label: 'LED', render: (s) => <code>{opt(s, 'sysfs') ?? '—'}</code> },
              { key: 't', label: 'Trigger', render: (s) => triggerLabel(opt(s, 'trigger')) },
              {
                key: 'a',
                label: '',
                class: 'actions',
                render: (s) => (
                  <>
                    <Button small onClick={() => setEditing(s)}>
                      Edit
                    </Button>{' '}
                    <AsyncButton
                      small
                      kind="danger"
                      onClick={() => attempt(() => uci.remove('system', s['.name']), 'LED action deleted (staged)')}
                    >
                      Delete
                    </AsyncButton>
                  </>
                ),
              },
            ]}
          />
          <h3 class="small">LEDs of this device</h3>
          <KV
            rows={hw.data.leds.map((l): [string, string] => [
              l.name,
              `${l.active ?? '—'}, brightness ${l.brightness}/${l.maxBrightness}`,
            ])}
          />
        </Card>
      )}
      {editing && hw.data && (
        <LedEditor
          s={editing === 'new' ? undefined : editing}
          leds={hw.data.leds}
          netdevs={hw.data.netdevs}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

function LedEditor(props: { s?: Section; leds: Led[]; netdevs: string[]; onClose: () => void }) {
  const before = props.s ? options(props.s) : {};
  const d = useDraft(before);
  const sysfs = d.str('sysfs');
  const trigger = d.str('trigger') || 'none';
  const led = props.leds.find((l) => l.name === sysfs);
  const available = new Set(props.leds.flatMap((l) => l.triggers));
  const triggerOptions: [string, string][] = Object.entries(KNOWN_TRIGGERS)
    .filter(([t]) => available.has(t))
    .map(([t, v]) => [t, v.label]);
  if (!KNOWN_TRIGGERS[trigger]) triggerOptions.push([trigger, `${trigger} (options kept as configured)`]);
  const colorKeys = Object.keys(d.draft).filter((k) => k.startsWith('color_'));
  const color = led?.colors.find((c) => Number(d.str(`color_${c}`)) > 0) ?? '';
  const max = led?.maxBrightness ?? 0;
  const showBrightness = max > 1 && trigger === 'none' && d.str('default') === '1';
  const brightness = d.str('brightness');
  const nb = Number(brightness);
  const errors = {
    name: !d.str('name').trim() && 'Required',
    sysfs: !sysfs && 'Choose an LED',
    brightness: showBrightness && brightness !== '' && !(Number.isInteger(nb) && nb >= 1 && nb <= max) && `1 to ${max}`,
    delayon: trigger === 'timer' && d.str('delayon') !== '' && !/^\d+$/.test(d.str('delayon')) && 'Milliseconds',
    delayoff: trigger === 'timer' && d.str('delayoff') !== '' && !/^\d+$/.test(d.str('delayoff')) && 'Milliseconds',
    interval: trigger === 'netdev' && d.str('interval') !== '' && !/^\d+$/.test(d.str('interval')) && 'Milliseconds',
  };
  const invalid = Object.values(errors).some(Boolean);
  const foreign = foreignOptions(d.draft, trigger);

  const save = async () => {
    const after = { ...d.draft };
    for (const k of staleOptions(before.trigger === undefined ? 'none' : String(before.trigger), trigger))
      after[k] = '';
    if (!showBrightness) after.brightness = '';
    // A multicolor LED's color is the one channel set to full brightness, as LuCI writes it.
    for (const k of colorKeys) if (!led?.colors.includes(k.slice(6))) after[k] = '';
    const name = props.s?.['.name'] ?? (await uci.add('system', 'led'));
    await uci.saveDiff('system', name, before, after);
  };

  const setColor = (c: string) => {
    for (const x of led?.colors ?? []) d.set(`color_${x}`, x === c ? String(max || 1) : '');
  };

  const modes = d.arr('mode');
  return (
    <Modal
      title={props.s ? `Edit ${opt(props.s, 'name') ?? props.s['.name']}` : 'Add LED action'}
      wide
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} save={save} invalid={invalid} />}
    >
      <Text label="Name" value={d.str('name')} onInput={(v) => d.set('name', v)} error={errors.name} />
      <Select
        label="LED"
        value={sysfs}
        onChange={(v) => d.set('sysfs', v)}
        options={props.leds.map((l): [string, string] => [l.name, l.name])}
        error={errors.sysfs}
      />
      <Select
        label="Trigger"
        value={trigger}
        onChange={(v) => d.set('trigger', v === 'none' && !before.trigger ? '' : v)}
        options={triggerOptions}
        hint={KNOWN_TRIGGERS[trigger]?.hint ?? 'Set by the device defaults; its options below are kept unchanged.'}
      />
      {led && led.colors.length > 0 && (
        <Select
          label="Color"
          value={color}
          onChange={setColor}
          options={[['', '-- default --'], ...led.colors.map((c): [string, string] => [c, COLOR_LABELS[c] ?? c])]}
        />
      )}
      {trigger === 'none' && (
        <Check
          label="Default state on"
          checked={d.str('default') === '1'}
          onChange={(v) => d.set('default', v ? '1' : '0')}
        />
      )}
      {showBrightness && (
        <Text
          label="Brightness"
          hint="Leave empty to use the maximum brightness of the LED"
          value={brightness}
          onInput={(v) => d.set('brightness', v)}
          placeholder={String(max)}
          error={errors.brightness}
        />
      )}
      {trigger === 'heartbeat' && (
        <Check
          label="Invert blinking"
          hint="Lit continuously and flickers off instead of blinking on"
          checked={d.flag('inverted')}
          onChange={(v) => d.setFlag('inverted', v)}
        />
      )}
      {trigger === 'timer' && (
        <>
          <Text
            label="On-state delay (ms)"
            value={d.str('delayon')}
            onInput={(v) => d.set('delayon', v)}
            error={errors.delayon}
          />
          <Text
            label="Off-state delay (ms)"
            value={d.str('delayoff')}
            onInput={(v) => d.set('delayoff', v)}
            error={errors.delayoff}
          />
        </>
      )}
      {trigger === 'netdev' && (
        <>
          <Select
            label="Device"
            value={d.str('dev')}
            onChange={(v) => d.set('dev', v)}
            options={[['', '-- choose --'], ...props.netdevs.map((n): [string, string] => [n, n])]}
          />
          <Field label="Trigger mode">
            {() => (
              <div class="row" style={{ flexWrap: 'wrap' }}>
                {NETDEV_MODES.map(([m, label]) => (
                  <label key={m} class="check">
                    <input
                      type="checkbox"
                      checked={modes.includes(m)}
                      onChange={(e) =>
                        d.set('mode', e.currentTarget.checked ? [...modes, m] : modes.filter((x) => x !== m))
                      }
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            )}
          </Field>
          <Text
            label="Interval (ms)"
            value={d.str('interval')}
            onInput={(v) => d.set('interval', v)}
            placeholder="50"
            error={errors.interval}
          />
        </>
      )}
      {foreign.length > 0 && (
        <Field label="Other options" hint="Not editable here; kept as configured.">
          {() => <KV rows={foreign.map(([k, v]): [string, string] => [k, v])} />}
        </Field>
      )}
    </Modal>
  );
}
