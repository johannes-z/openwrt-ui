import { useState } from 'preact/hooks';
import { systemInfo } from '../../lib/device';
import { useDraft } from '../../lib/draft';
import { useFeatures } from '../../lib/features';
import { useConfigs, useData } from '../../lib/hooks';
import { isHostname, isIp4, isIp6 } from '../../lib/net';
import { call, exec } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { options, type Section } from '../../lib/uci';
import { AsyncButton, Card, Check, ErrorBox, Field, ListInput, Loading, Page, Select, Tabs, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { formatRouterTime } from './clock';
import { zones } from './zoneinfo';

const CONSOLE_LEVELS: [string, string][] = [
  ['', 'Kernel default'],
  ['8', 'Debug'],
  ['7', 'Info'],
  ['6', 'Notice'],
  ['5', 'Warning'],
  ['4', 'Error'],
  ['3', 'Critical'],
  ['2', 'Alert'],
  ['1', 'Emergency'],
];

// busybox crond: 7 is the init script's default ("normal"), 9 silences it, 5 adds debug output.
const CRON_LEVELS: [string, string][] = [
  ['7', 'Normal'],
  ['9', 'Disabled'],
  ['5', 'Debug'],
];

const DEFAULT_NTP = [
  '0.openwrt.pool.ntp.org',
  '1.openwrt.pool.ntp.org',
  '2.openwrt.pool.ntp.org',
  '3.openwrt.pool.ntp.org',
];
const FALLBACK_ZRAM_ALGOS = ['lzo-rle', 'lzo', 'lz4', 'zstd'];

const isUint = (v: string) => /^\d+$/.test(v);
const isPort = (v: string) => isUint(v) && Number(v) <= 65535;
const isHost = (v: string) => isHostname(v) || isIp4(v) || isIp6(v);

const TABS = ['general', 'logging', 'timesync', 'zram'] as const;
type Tab = (typeof TABS)[number];

async function loadExtras(zram: boolean) {
  const [rc, algos] = await Promise.all([
    call<Record<string, { enabled: boolean }>>('rc', 'list', { name: 'sysntpd' }),
    zram ? exec('/bin/cat', ['/sys/devices/virtual/block/zram0/comp_algorithm']) : undefined,
  ]);
  const sysntpd = rc.sysntpd;
  return {
    // undefined: sysntpd is not installed, so there is no NTP client to configure.
    ntpd: sysntpd ? sysntpd.enabled : undefined,
    zramAlgos:
      algos && algos.code === 0 && algos.stdout.trim()
        ? algos.stdout.replace(/[[\]]/g, '').split(/\s+/).filter(Boolean)
        : FALLBACK_ZRAM_ALGOS,
  };
}

export function General() {
  const cfg = useConfigs('system', 'network');
  const feats = useFeatures();
  const zram = feats.data?.zram === true;
  const extras = useData(() => loadExtras(zram), [zram]);
  const sys = cfg.data?.system.find((s) => s['.type'] === 'system');
  const ntp = cfg.data?.system.find((s) => s['.type'] === 'timeserver' && s['.name'] === 'ntp');
  const ifaces = cfg.data?.network.filter((s) => s['.type'] === 'interface' && s['.name'] !== 'loopback') ?? [];
  const ex = extras.data;
  const ready = sys && ex && feats.data;
  // Kept here so the tab stays open when the card remounts after saving.
  const [tab, setTab] = useState<Tab>('general');
  return (
    <Page title="System">
      <ErrorBox error={cfg.error ?? extras.error ?? feats.error} />
      {!ready ? (
        <Loading lines={10} />
      ) : (
        <div class="stack">
          <Clock sys={sys} ntpd={ex.ntpd === true} />
          <SystemCard
            // Remounts with fresh drafts once the staged values come back from rpcd.
            key={JSON.stringify([options(sys), ntp && options(ntp)])}
            sys={sys}
            ntp={ntp}
            ntpd={ex.ntpd}
            zramAlgos={zram ? ex.zramAlgos : undefined}
            ifaces={ifaces.map((s) => s['.name'])}
            tab={tab}
            setTab={setTab}
          />
        </div>
      )}
    </Page>
  );
}

function Clock(props: { sys: Section; ntpd: boolean }) {
  const info = useData(systemInfo, [], 5000);
  const sync = () =>
    attempt(async () => {
      const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const r = await exec('/bin/date', ['-u', '-s', now]);
      if (r.code !== 0) throw new Error(r.stderr || 'date failed');
      // LuCI's setLocaltime does the same, so the saved time survives a reboot.
      await call('rc', 'init', { name: 'sysfixtime', action: 'restart' });
      info.reload();
    }, 'Router clock set from browser');
  const syncNtp = () =>
    attempt(async () => {
      await call('rc', 'init', { name: 'sysntpd', action: 'restart' });
      info.reload();
    }, 'NTP client restarted');
  return (
    <Card
      title="Local time"
      actions={
        <>
          <AsyncButton small onClick={sync}>
            Sync with browser
          </AsyncButton>
          {props.ntpd && (
            <AsyncButton small onClick={syncNtp}>
              Sync with NTP server
            </AsyncButton>
          )}
        </>
      }
    >
      <ErrorBox error={info.error} />
      <p class="mono" style={{ margin: 0 }}>
        {info.data
          ? formatRouterTime(
              info.data.localtime,
              uci.opt(props.sys, 'zonename'),
              uci.bool(props.sys, 'clock_timestyle'),
              uci.opt(props.sys, 'clock_hourcycle') ?? '',
            )
          : '…'}
      </p>
    </Card>
  );
}

function SystemCard(props: {
  sys: Section;
  ntp?: Section;
  ntpd?: boolean;
  zramAlgos?: string[];
  ifaces: string[];
  tab: Tab;
  setTab: (t: Tab) => void;
}) {
  const { tab, setTab } = props;
  const d = useDraft(options(props.sys));
  const n = useDraft(props.ntp ? options(props.ntp) : {});
  const initialNtp = props.ntpd === true && !!props.ntp && uci.opt(props.ntp, 'enabled') !== '0';
  const [ntpOn, setNtpOn] = useState(initialNtp);

  const errors: Record<Tab, Record<string, string | false>> = {
    general: { hostname: !isHostname(d.str('hostname')) && 'Letters, digits, hyphens and dots only' },
    logging: {
      log_size: d.str('log_size') !== '' && !isUint(d.str('log_size')) && 'A whole number of KiB',
      log_ip: d.str('log_ip') !== '' && !isHost(d.str('log_ip')) && 'A host name or IP address',
      log_port: d.str('log_port') !== '' && !isPort(d.str('log_port')) && 'A port from 0 to 65535',
    },
    timesync: {},
    zram: { zram_size_mb: d.str('zram_size_mb') !== '' && !isUint(d.str('zram_size_mb')) && 'A whole number of MB' },
  };
  const badServers = ntpOn && n.arr('server').some((s) => !isHost(s));
  if (badServers) errors.timesync.server = 'Host names or IP addresses';
  const badTabs = TABS.filter((t) => Object.values(errors[t]).some(Boolean));

  const sysDirty = JSON.stringify(d.draft) !== JSON.stringify(options(props.sys));
  const ntpDirty =
    ntpOn !== initialNtp || JSON.stringify(n.draft) !== JSON.stringify(props.ntp ? options(props.ntp) : {});

  const save = () =>
    attempt(async () => {
      await uci.saveDiff('system', props.sys['.name'], options(props.sys), d.draft);
      if (!ntpDirty) return;
      if (ntpOn && !props.ntp) await uci.add('system', 'timeserver', { server: DEFAULT_NTP }, 'ntp');
      if (props.ntp || ntpOn) {
        // LuCI's rule: enabled is the default, so only a disabled client is written.
        const before = props.ntp ? options(props.ntp) : { server: DEFAULT_NTP };
        await uci.saveDiff('system', 'ntp', before, { ...before, ...n.draft, enabled: ntpOn ? '' : '0' });
      }
      if (ntpOn && !props.ntpd) await call('rc', 'init', { name: 'sysntpd', action: 'enable' });
    }, 'Changes staged');

  const tabLabel = (t: Tab, label: string): [Tab, string] => [t, badTabs.includes(t) ? `${label} (fix errors)` : label];
  const tabs: [Tab, string][] = [
    tabLabel('general', 'General'),
    tabLabel('logging', 'Logging'),
    ...(props.ntpd !== undefined ? [tabLabel('timesync', 'Time synchronization')] : []),
    ...(props.zramAlgos ? [tabLabel('zram', 'ZRam')] : []),
  ];

  return (
    <Card
      title="System properties"
      actions={
        <AsyncButton kind="primary" small disabled={(!sysDirty && !ntpDirty) || badTabs.length > 0} onClick={save}>
          Save
        </AsyncButton>
      }
    >
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'general' && (
        <>
          <Text
            label="Hostname"
            value={d.str('hostname')}
            onInput={(v) => d.set('hostname', v)}
            error={errors.general.hostname}
          />
          <Text
            label="Description"
            value={d.str('description')}
            onInput={(v) => d.set('description', v)}
            placeholder="optional"
            hint="An optional, short description for this device"
          />
          <Field label="Notes" hint="Optional, free-form notes about this device">
            {(id) => <textarea id={id} value={d.str('notes')} onInput={(e) => d.set('notes', e.currentTarget.value)} />}
          </Field>
          <Select
            label="Timezone"
            value={d.str('zonename') || 'UTC'}
            onChange={(v) => {
              d.set('zonename', v);
              d.set('timezone', zones.find(([z]) => z === v)?.[1] ?? 'UTC');
            }}
            options={[['UTC', 'UTC'], ...zones.map(([z]): [string, string] => [z, z.replace(/_/g, ' ')])]}
          />
          <Check
            label="Show the full time zone name"
            hint="Otherwise the offset (e.g. GMT+1) is shown"
            checked={d.flag('clock_timestyle')}
            onChange={(v) => d.setFlag('clock_timestyle', v)}
          />
          <Select
            label="Time format"
            value={d.str('clock_hourcycle')}
            onChange={(v) => d.set('clock_hourcycle', v)}
            options={[
              ['', 'Browser default'],
              ['h12', '12-hour clock'],
              ['h23', '24-hour clock'],
            ]}
          />
        </>
      )}
      {tab === 'logging' && (
        <>
          <Text
            label="System log buffer size (KiB)"
            value={d.str('log_size')}
            onInput={(v) => d.set('log_size', v)}
            placeholder="128"
            error={errors.logging.log_size}
          />
          <Text
            label="External system log server"
            value={d.str('log_ip')}
            onInput={(v) => d.set('log_ip', v)}
            placeholder="0.0.0.0"
            error={errors.logging.log_ip}
          />
          <Text
            label="External system log server port"
            value={d.str('log_port')}
            onInput={(v) => d.set('log_port', v)}
            placeholder="514"
            error={errors.logging.log_port}
          />
          <Select
            label="External system log server protocol"
            value={d.str('log_proto') || 'udp'}
            onChange={(v) => d.set('log_proto', v)}
            options={[
              ['udp', 'UDP'],
              ['tcp', 'TCP'],
            ]}
          />
          <Text
            label="Write system log to file"
            value={d.str('log_file')}
            onInput={(v) => d.set('log_file', v)}
            placeholder="/tmp/system.log"
          />
          <Select
            label="Log output level"
            hint="Only affects the kernel log (dmesg)"
            value={d.str('conloglevel')}
            onChange={(v) => d.set('conloglevel', v)}
            options={CONSOLE_LEVELS}
          />
          <Select
            label="Cron log level"
            value={d.str('cronloglevel') || '7'}
            onChange={(v) => d.set('cronloglevel', v === '7' && !props.sys.cronloglevel ? '' : v)}
            options={CRON_LEVELS}
          />
        </>
      )}
      {tab === 'timesync' && (
        <>
          <Check label="Enable NTP client" checked={ntpOn} onChange={setNtpOn} />
          {ntpOn && (
            <>
              <Check
                label="Provide NTP server"
                checked={n.flag('enable_server')}
                onChange={(v) => n.setFlag('enable_server', v)}
              />
              {n.flag('enable_server') && (
                <Select
                  label="Bind NTP server"
                  hint="Serve time on this interface only, or on all when unspecified"
                  value={n.str('interface')}
                  onChange={(v) => n.set('interface', v)}
                  options={[['', 'all interfaces'], ...props.ifaces.map((i): [string, string] => [i, i])]}
                />
              )}
              <Check
                label="Use DHCP advertised servers"
                checked={n.flag('use_dhcp', true)}
                onChange={(v) => n.setFlag('use_dhcp', v, true)}
              />
              <ListInput
                label="NTP server candidates"
                values={props.ntp || n.draft.server !== undefined ? n.arr('server') : DEFAULT_NTP}
                onChange={(v) => n.set('server', v)}
                placeholder="pool.ntp.org"
                validate={isHost}
              />
            </>
          )}
          {!props.ntpd && ntpOn && (
            <p class="muted small">The sysntpd service is also enabled at boot when you save.</p>
          )}
        </>
      )}
      {tab === 'zram' && props.zramAlgos && (
        <>
          <Text
            label="ZRam size (MB)"
            value={d.str('zram_size_mb')}
            onInput={(v) => d.set('zram_size_mb', v)}
            placeholder="16"
            error={errors.zram.zram_size_mb}
          />
          <Select
            label="ZRam compression algorithm"
            value={d.str('zram_comp_algo') || 'lzo'}
            onChange={(v) => d.set('zram_comp_algo', v)}
            options={props.zramAlgos.map((a): [string, string] => [a, a])}
          />
        </>
      )}
      {badTabs.length > 0 && (
        <ErrorBox
          error={`Invalid values on: ${tabs
            .filter(([t]) => badTabs.includes(t))
            .map(([, l]) => l.replace(' (fix errors)', ''))
            .join(', ')}`}
        />
      )}
    </Card>
  );
}
