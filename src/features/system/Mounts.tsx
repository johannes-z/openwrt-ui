import { useState } from 'preact/hooks';
import { proc } from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { useFeatures } from '../../lib/features';
import { bytes } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { exec, writeFile } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { bool, opt, options, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Button,
  Card,
  Check,
  ErrorBox,
  Loading,
  Modal,
  Page,
  Pre,
  SaveFooter,
  Select,
  Switch,
  Table,
  Tabs,
  Text,
} from '../../ui/kit';
import { attempt, notify } from '../../ui/toast';
import { catOptional, optionalConfig } from './io';
import {
  type BlockDevice,
  canUnmount,
  filesystems,
  isFlash,
  parseBlockInfo,
  parseDf,
  rankDevices,
  uniqueBy,
} from './block';

async function loadDevices() {
  const [info, partitions, swaps, df, procFs, etcFs] = await Promise.all([
    exec('/sbin/block', ['info']),
    proc('/proc/partitions'),
    // Without swap support the kernel has no /proc/swaps.
    catOptional('/proc/swaps'),
    exec('/bin/df', ['-kP']),
    proc('/proc/filesystems'),
    catOptional('/etc/filesystems'),
  ]);
  if (info.code !== 0) throw new Error(info.stderr || 'Unable to execute the block utility');
  if (df.code !== 0) throw new Error(df.stderr || 'Unable to obtain mount information');
  return {
    devices: parseBlockInfo(info.stdout, partitions, swaps),
    mounts: parseDf(df.stdout),
    filesystems: filesystems(procFs, etcFs),
  };
}

type Devices = Awaited<ReturnType<typeof loadDevices>>;

function describeDevice(s: Section, devices: BlockDevice[]): { text: string; dev?: BlockDevice } {
  const ranked = rankDevices(devices);
  const size = (d?: BlockDevice) => (d?.size ? `, ${bytes(d.size, 2)}` : '');
  const uuid = opt(s, 'uuid')?.toLowerCase();
  if (uuid) {
    const d = ranked.find((x) => x.uuid?.toLowerCase() === uuid);
    return { text: `UUID: ${uuid} (${d ? `${d.dev}${size(d)}` : 'not present'})`, dev: d };
  }
  const label = opt(s, 'label');
  if (label) {
    const d = ranked.find((x) => x.label === label);
    return { text: `Label: ${label} (${d ? `${d.dev}${size(d)}` : 'not present'})`, dev: d };
  }
  const device = opt(s, 'device');
  if (device) {
    const d = ranked.find((x) => x.dev === device);
    return { text: d ? `${device}${d.size ? ` (${bytes(d.size, 2)})` : ''}` : `${device} (not present)`, dev: d };
  }
  return { text: '—' };
}

export function Mounts() {
  const feats = useFeatures();
  const cfg = useData(async () => ({ fstab: await optionalConfig('fstab') }));
  const has = feats.data?.block === true;
  const devs = useData(() => (has ? loadDevices() : Promise.resolve(undefined)), [has]);
  const [editing, setEditing] = useState<{ type: 'mount' | 'swap'; s?: Section }>();

  if (feats.data && !has) {
    return (
      <Page title="Mount points">
        <p class="muted">Install the block-mount package to configure mount points.</p>
      </Page>
    );
  }
  const fstab = cfg.data?.fstab;
  const d = devs.data;
  const global = fstab?.find((s) => s['.type'] === 'global');

  const refresh = () => {
    devs.reload();
    uci.resync().catch(notify.error);
  };

  const detect = () =>
    confirm('Replace the mount configuration with defaults for all attached filesystems and swap?')
      ? attempt(async () => {
          const r = await exec('/sbin/block', ['detect']);
          if (r.code !== 0 || !r.stdout.trim())
            throw new Error(r.stderr || 'Failed to generate the mount configuration');
          await uci.revert(['fstab']);
          await writeFile('/etc/config/fstab', r.stdout);
          refresh();
        }, 'Mount configuration generated')
      : Promise.resolve();

  const mountAll = () =>
    attempt(async () => {
      const r = await exec('/sbin/block', ['mount']);
      if (r.code !== 0)
        throw new Error(`The block mount command failed with code ${r.code}${r.stderr ? `: ${r.stderr}` : ''}`);
      refresh();
    }, 'Attached devices mounted');

  const umount = (path: string) =>
    attempt(async () => {
      const r = await exec('/bin/umount', [path]);
      if (r.code !== 0) throw new Error(r.stderr || `umount failed with code ${r.code}`);
      refresh();
    }, `${path} unmounted`);

  const sections = (type: string) => fstab?.filter((s) => s['.type'] === type) ?? [];
  const move = (row: Section, target: Section) =>
    attempt(async () => {
      if (!fstab) return;
      const names = fstab.map((s) => s['.name']).filter((n) => n !== row['.name']);
      const at = names.indexOf(target['.name']) + (row['.index'] < target['.index'] ? 1 : 0);
      names.splice(at, 0, row['.name']);
      await uci.reorder('fstab', names);
    });

  return (
    <Page
      title="Mount points"
      actions={
        <>
          <AsyncButton small onClick={detect}>
            Generate config
          </AsyncButton>
          <AsyncButton small onClick={mountAll}>
            Mount attached devices
          </AsyncButton>
        </>
      }
    >
      <ErrorBox error={feats.error ?? cfg.error ?? devs.error} />
      {!fstab || !d ? (
        <Loading lines={8} />
      ) : (
        <div class="stack">
          {fstab.length === 0 ? (
            <div class="note">
              There is no mount configuration (/etc/config/fstab) yet. Use “Generate config” to create it.
            </div>
          ) : (
            <GlobalCard key={JSON.stringify(global ? options(global) : {})} s={global} />
          )}
          <Card title="Mounted file systems">
            <Table
              rows={d.mounts}
              rowKey={(m) => m.mount}
              empty="Unable to obtain mount information."
              columns={[
                { key: 'd', label: 'Filesystem', render: (m) => <code>{m.device}</code> },
                { key: 'm', label: 'Mount point', render: (m) => m.mount },
                {
                  key: 'a',
                  label: 'Available',
                  class: 'right',
                  render: (m) => `${bytes(m.avail, 2)} / ${bytes(m.size, 2)}`,
                },
                {
                  key: 'u',
                  label: 'Used',
                  class: 'right',
                  render: (m) => `${((m.used / m.size) * 100).toFixed(2)}% (${bytes(m.used, 2)})`,
                },
                {
                  key: 'x',
                  label: '',
                  class: 'actions',
                  render: (m) =>
                    canUnmount(m.mount) ? (
                      <AsyncButton small kind="danger" onClick={() => umount(m.mount)}>
                        Unmount
                      </AsyncButton>
                    ) : null,
                },
              ]}
            />
          </Card>
          {fstab.length > 0 &&
            (['mount', 'swap'] as const).map((type) => (
              <Card
                key={type}
                title={type === 'mount' ? 'Mount points' : 'Swap'}
                actions={
                  <Button small kind="primary" onClick={() => setEditing({ type })}>
                    Add
                  </Button>
                }
              >
                <p class="muted small" style={{ marginTop: 0 }}>
                  {type === 'mount'
                    ? 'Mount points define where a storage device is attached to the file system.'
                    : 'Swap extends the usable memory with a much slower storage device.'}
                </p>
                <Table
                  rows={sections(type)}
                  rowKey={(s) => s['.name']}
                  onMove={move}
                  columns={[
                    {
                      key: 'e',
                      label: 'Enabled',
                      render: (s) => (
                        <Switch
                          label="Enabled"
                          checked={bool(s, 'enabled', true)}
                          onChange={(v) => void attempt(() => uci.set('fstab', s['.name'], { enabled: v ? '1' : '0' }))}
                        />
                      ),
                    },
                    { key: 'd', label: 'Device', render: (s) => describeDevice(s, d.devices).text },
                    ...(type === 'mount'
                      ? [
                          { key: 't', label: 'Mount point', render: (s: Section) => opt(s, 'target') ?? '—' },
                          {
                            key: 'f',
                            label: 'Filesystem',
                            render: (s: Section) => {
                              const dev = describeDevice(s, d.devices).dev;
                              const fs = opt(s, 'fstype') || 'auto';
                              return dev?.type && dev.type !== fs ? `${fs} (${dev.type})` : fs;
                            },
                          },
                          { key: 'o', label: 'Options', render: (s: Section) => opt(s, 'options') || 'defaults' },
                        ]
                      : []),
                    {
                      key: 'a',
                      label: '',
                      class: 'actions',
                      render: (s) => (
                        <>
                          <Button small onClick={() => setEditing({ type, s })}>
                            Edit
                          </Button>{' '}
                          <AsyncButton
                            small
                            kind="danger"
                            onClick={() => attempt(() => uci.remove('fstab', s['.name']), 'Entry deleted (staged)')}
                          >
                            Delete
                          </AsyncButton>
                        </>
                      ),
                    },
                  ]}
                />
              </Card>
            ))}
        </div>
      )}
      {editing && d && <EntryEditor type={editing.type} s={editing.s} data={d} onClose={() => setEditing(undefined)} />}
    </Page>
  );
}

const GLOBAL_FLAGS: [string, string, string, boolean][] = [
  ['anon_swap', 'Anonymous swap', 'Use swap devices that are not configured below', false],
  ['anon_mount', 'Anonymous mount', 'Mount filesystems that are not configured below', false],
  ['auto_swap', 'Automount swap', 'Enable swap devices on hotplug', true],
  ['auto_mount', 'Automount filesystems', 'Mount filesystems on hotplug', true],
  [
    'check_fs',
    'Check filesystems before mount',
    'Check for errors before mounting (needs the fsck tool of the filesystem)',
    false,
  ],
];

function GlobalCard(props: { s?: Section }) {
  const before = props.s ? options(props.s) : {};
  const d = useDraft(before);
  const dirty = JSON.stringify(d.draft) !== JSON.stringify(before);
  return (
    <Card
      title="Global settings"
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={!dirty}
          onClick={() =>
            attempt(async () => {
              const name = props.s?.['.name'] ?? (await uci.add('fstab', 'global'));
              await uci.saveDiff('fstab', name, before, d.draft);
            }, 'Changes staged')
          }
        >
          Save
        </AsyncButton>
      }
    >
      {GLOBAL_FLAGS.map(([k, label, hint, dflt]) => (
        <Check key={k} label={label} hint={hint} checked={d.flag(k, dflt)} onChange={(v) => d.setFlag(k, v, dflt)} />
      ))}
    </Card>
  );
}

const devLabel = (d: BlockDevice, value: string | undefined) =>
  `${value ?? d.dev} (${value ? d.dev : ''}${value && d.size ? ', ' : ''}${d.size ? bytes(d.size, 2) : ''})`.replace(
    ' ()',
    '',
  );

function EntryEditor(props: { type: 'mount' | 'swap'; s?: Section; data: Devices; onClose: () => void }) {
  const before = props.s ? options(props.s) : {};
  const d = useDraft(before);
  const [tab, setTab] = useState<'general' | 'advanced'>('general');
  const swap = props.type === 'swap';
  const uuid = d.str('uuid');
  const label = d.str('label');
  const target = d.str('target');
  const targetErr = !swap && !target.startsWith('/') && 'An absolute path, e.g. /mnt/usb';
  const deviceErr = !uuid && !label && !d.str('device') && 'Choose a UUID, label or device';

  const save = async () => {
    // Like LuCI's dependent fields: a UUID wins over a label, which wins over a device node.
    const after = {
      ...d.draft,
      label: uuid ? '' : label,
      device: uuid || label ? '' : d.str('device'),
    };
    const name = props.s?.['.name'] ?? (await uci.add('fstab', props.type));
    await uci.saveDiff('fstab', name, props.s ? before : {}, props.s ? after : { enabled: '1', ...after });
  };

  const choices = (key: 'uuid' | 'label') =>
    uniqueBy(props.data.devices, key, swap).map((x): [string, string] => [x[key] ?? '', devLabel(x, x[key])]);
  const deviceChoices = props.data.devices
    .filter((x) => !swap || !isFlash(x))
    .sort((a, b) => a.dev.localeCompare(b.dev))
    .map((x): [string, string] => [x.dev, devLabel(x, undefined)]);

  return (
    <Modal
      title={`${props.s ? 'Edit' : 'Add'} ${swap ? 'swap entry' : 'mount entry'}`}
      wide
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} save={save} invalid={!!targetErr || !!deviceErr} />}
    >
      {!swap && (
        <Tabs
          tabs={[
            ['general', targetErr || deviceErr ? 'General (fix errors)' : 'General'],
            ['advanced', 'Advanced'],
          ]}
          value={tab}
          onChange={setTab}
        />
      )}
      {(swap || tab === 'general') && (
        <>
          <Check label="Enabled" checked={d.flag('enabled', true)} onChange={(v) => d.setFlag('enabled', v, true)} />
          <Select
            label="UUID"
            hint="Mount the device by its UUID instead of a fixed device node"
            value={uuid}
            onChange={(v) => d.set('uuid', v)}
            options={[['', '-- match by label or device --'], ...choices('uuid')]}
          />
          {!uuid && (
            <Select
              label="Label"
              hint="Mount the device by its partition label"
              value={label}
              onChange={(v) => d.set('label', v)}
              options={[['', '-- match by device --'], ...choices('label')]}
            />
          )}
          {!uuid && !label && (
            <>
              <Text
                label="Device"
                hint="The device file of the disk or partition, e.g. /dev/sda1"
                value={d.str('device')}
                onInput={(v) => d.set('device', v)}
                list="fstab-devices"
                mono
                error={deviceErr}
              />
              <datalist id="fstab-devices">
                {deviceChoices.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </datalist>
            </>
          )}
          {!swap && (
            <>
              <Text
                label="Mount point"
                hint="The directory the device is attached to"
                value={target}
                onInput={(v) => d.set('target', v)}
                list="fstab-targets"
                placeholder="/mnt/usb"
                error={target !== '' && targetErr}
              />
              <datalist id="fstab-targets">
                <option value="/">Use as root filesystem (/)</option>
                <option value="/overlay">Use as external overlay (/overlay)</option>
              </datalist>
              {target === '/overlay' && (
                <div class="note">
                  Extroot: the device replaces the internal overlay at the next boot, so installed packages and settings
                  live on it. Install the kmod and fsck packages of its filesystem first.
                </div>
              )}
              {target === '/' && (
                <div class="note">
                  Clone the root filesystem first, for example:
                  <Pre
                    text={
                      'mkdir -p /tmp/introot /tmp/extroot\nmount --bind / /tmp/introot\nmount /dev/sda1 /tmp/extroot\ntar -C /tmp/introot -cvf - . | tar -C /tmp/extroot -xf -\numount /tmp/introot\numount /tmp/extroot'
                    }
                  />
                </div>
              )}
            </>
          )}
        </>
      )}
      {!swap && tab === 'advanced' && (
        <>
          <Select
            label="Filesystem"
            value={d.str('fstype')}
            onChange={(v) => d.set('fstype', v)}
            options={[['', 'auto'], ...props.data.filesystems.map((f): [string, string] => [f, f])]}
          />
          <Text
            label="Mount options"
            hint="See the mount manual page"
            value={d.str('options')}
            onInput={(v) => d.set('options', v)}
            placeholder="defaults"
          />
        </>
      )}
    </Modal>
  );
}
