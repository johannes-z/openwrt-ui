import { useState } from 'preact/hooks';
import { useCanWrite } from '../../lib/access';
import * as dev from '../../lib/device';
import { type Features, useFeatures } from '../../lib/features';
import { useData } from '../../lib/hooks';
import { isHostname, isIp4, isIp6 } from '../../lib/net';
import { exec, RpcError, UBUS_NOT_FOUND } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt } from '../../lib/uci';
import { AsyncButton, Card, ErrorBox, Page, Pre, Select, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';

const TOOL_IDS = ['ping', 'ping6', 'traceroute', 'traceroute6', 'nslookup', 'arpscan'] as const;
type ToolId = (typeof TOOL_IDS)[number];

interface Tool {
  label: string;
  cmd: string;
  args: (target: string) => string[];
  // Option of the `luci.diag` section holding the default target, as LuCI uses it.
  diag?: 'ping' | 'route' | 'dns';
  available: (f: Features) => boolean;
}

// The hop limit matches LuCI's default RPC timeout, so a full trace finishes before the call times out.
const TOOLS: Record<ToolId, Tool> = {
  ping: {
    label: 'IPv4 ping',
    cmd: '/bin/ping',
    args: (h) => ['-4', '-c', '5', '-W', '1', h],
    diag: 'ping',
    available: () => true,
  },
  ping6: {
    label: 'IPv6 ping',
    cmd: '/bin/ping6',
    args: (h) => ['-6', '-c', '5', h],
    diag: 'ping',
    available: (f) => f.ping6,
  },
  traceroute: {
    label: 'IPv4 traceroute',
    cmd: '/usr/bin/traceroute',
    args: (h) => ['-4', '-q', '1', '-w', '1', '-n', '-m', '20', h],
    diag: 'route',
    available: () => true,
  },
  traceroute6: {
    label: 'IPv6 traceroute',
    cmd: '/usr/bin/traceroute6',
    args: (h) => ['-q', '1', '-w', '2', '-n', h],
    diag: 'route',
    available: (f) => f.traceroute6,
  },
  nslookup: { label: 'DNS lookup', cmd: '/usr/bin/nslookup', args: (h) => [h], diag: 'dns', available: () => true },
  arpscan: {
    label: 'ARP scan',
    cmd: '/usr/bin/arp-scan',
    args: (d) => ['-l', '-I', d],
    available: (f) => f.arpscan,
  },
};

// /etc/config/luci exists only where LuCI is installed; without it LuCI's defaults apply.
async function diagDefaults() {
  try {
    return (await uci.load('luci')).find((s) => s['.type'] === 'internal' && s['.name'] === 'diag');
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return undefined;
    throw e;
  }
}

export function Diagnostics() {
  const features = useFeatures();
  const canWrite = useCanWrite();
  const diag = useData(diagDefaults);
  const devices = useData(dev.devices);
  const [tool, setTool] = useState<ToolId>('ping');
  const [hosts, setHosts] = useState<Partial<Record<ToolId, string>>>({});
  const [iface, setIface] = useState('');
  const [output, setOutput] = useState('');

  const f = features.data;
  // ARP scans need the admin ACL group, like LuCI's write-only diagnostics.
  const usable = TOOL_IDS.filter((id) => f && TOOLS[id].available(f) && (id !== 'arpscan' || canWrite === true));
  const t = TOOLS[tool];
  const upDevices = Object.entries(devices.data ?? {})
    .filter(([n, s]) => s.up && n !== 'lo')
    .map(([n]) => n)
    .sort();
  const host = hosts[tool] ?? (t.diag ? opt(diag.data, t.diag) : undefined) ?? 'openwrt.org';
  const target = tool === 'arpscan' ? iface || upDevices[0] || '' : host;
  const valid = tool === 'arpscan' ? target !== '' : isHostname(host) || isIp4(host) || isIp6(host);

  const run = () =>
    attempt(async () => {
      setOutput(`$ ${t.cmd.split('/').pop() ?? ''} ${t.args(target).join(' ')}\n…`);
      const r = await exec(t.cmd, t.args(target));
      setOutput(`${r.stdout}${r.stderr}${r.code ? `\n(exit code ${r.code})` : ''}`);
    });

  return (
    <Page title="Diagnostics">
      <ErrorBox error={features.error ?? diag.error} />
      <Card>
        <Select
          label="Tool"
          value={tool}
          onChange={(v) => {
            const id = usable.find((u) => u === v);
            if (id) setTool(id);
          }}
          options={usable.map((id): [string, string] => [id, TOOLS[id].label])}
        />
        {tool === 'arpscan' ? (
          <Select
            label="Device"
            value={target}
            onChange={setIface}
            options={upDevices.map((d): [string, string] => [d, d])}
          />
        ) : (
          <Text
            label="Host"
            value={host}
            onInput={(v) => setHosts((h) => ({ ...h, [tool]: v }))}
            error={host !== '' && !valid && 'Enter a hostname or IP address'}
          />
        )}
        <div class="row" style={{ marginBottom: '12px' }}>
          <AsyncButton kind="primary" disabled={!valid} onClick={run}>
            Run
          </AsyncButton>
        </div>
        {output && <Pre text={output} />}
      </Card>
    </Page>
  );
}
