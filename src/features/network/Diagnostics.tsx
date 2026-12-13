import { useState } from 'preact/hooks';
import { isHostname, isIp4, isIp6 } from '../../lib/net';
import { exec } from '../../lib/rpc';
import { AsyncButton, Card, Page, Pre, Select, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';

const TOOLS: Record<string, { label: string; cmd: string; args: (host: string, v6: boolean) => string[] }> = {
  ping: { label: 'Ping', cmd: '/bin/ping', args: (h, v6) => [v6 ? '-6' : '-4', '-c', '4', '-W', '2', h] },
  traceroute: {
    label: 'Traceroute',
    cmd: '/usr/bin/traceroute',
    args: (h, v6) => [v6 ? '-6' : '-4', '-q', '1', '-w', '2', '-n', h],
  },
  nslookup: { label: 'DNS lookup', cmd: '/usr/bin/nslookup', args: (h) => [h] },
};

export function Diagnostics() {
  const [tool, setTool] = useState('ping');
  const [host, setHost] = useState('openwrt.org');
  const [v6, setV6] = useState(false);
  const [output, setOutput] = useState('');
  const valid = isHostname(host) || isIp4(host) || isIp6(host);
  const t = TOOLS[tool];

  const run = () =>
    attempt(async () => {
      if (!t) return;
      setOutput(`$ ${t.cmd.split('/').pop() ?? ''} ${t.args(host, v6).join(' ')}\n…`);
      const r = await exec(t.cmd, t.args(host, v6));
      setOutput(`${r.stdout}${r.stderr}${r.code ? `\n(exit code ${r.code})` : ''}`);
    });

  return (
    <Page title="Diagnostics">
      <Card>
        <Select
          label="Tool"
          value={tool}
          onChange={setTool}
          options={Object.entries(TOOLS).map(([k, v]) => [k, v.label])}
        />
        <Text
          label="Host"
          value={host}
          onInput={setHost}
          error={host !== '' && !valid && 'Enter a hostname or IP address'}
        />
        {tool !== 'nslookup' && (
          <Select
            label="Protocol"
            value={v6 ? '6' : '4'}
            onChange={(v) => setV6(v === '6')}
            options={[
              ['4', 'IPv4'],
              ['6', 'IPv6'],
            ]}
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
