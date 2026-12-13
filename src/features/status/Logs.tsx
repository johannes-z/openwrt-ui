import { useMemo, useState } from 'preact/hooks';
import { useData } from '../../lib/hooks';
import { exec } from '../../lib/rpc';
import { Card, Check, ErrorBox, Loading, Page, Search, Tabs } from '../../ui/kit';

const LEVELS = ['emerg', 'alert', 'crit', 'err', 'warn', 'notice', 'info', 'debug'] as const;
type Level = (typeof LEVELS)[number];

interface Line {
  text: string;
  level: Level;
}

const LINE = /^\w{3} \w{3} +\d+ [\d:]+ \d{4} \w+\.(\w+) /;

const toLevel = (v: string | undefined): Level => LEVELS.find((l) => l === v) ?? 'info';

function parse(text: string, kernel: boolean): Line[] {
  return text
    .split('\n')
    .filter(Boolean)
    .map((t) => {
      if (kernel) return { text: t, level: /error|fail/i.test(t) ? 'err' : 'info' };
      return { text: t, level: toLevel(LINE.exec(t)?.[1]) };
    });
}

export function Logs() {
  const [tab, setTab] = useState<'system' | 'kernel'>('system');
  const [q, setQ] = useState('');
  const [minLevel, setMinLevel] = useState<Level>('debug');
  const [follow, setFollow] = useState(true);
  const [newest, setNewest] = useState(true);
  const log = useData(
    async () => {
      const r = tab === 'system' ? await exec('/sbin/logread') : await exec('/bin/dmesg');
      if (r.code !== 0) throw new Error(r.stderr || 'log read failed');
      return parse(r.stdout, tab === 'kernel');
    },
    [tab],
    follow ? 5000 : 0,
  );

  const lines = useMemo(() => {
    const max = LEVELS.indexOf(minLevel);
    const needle = q.toLowerCase();
    const out = (log.data ?? []).filter(
      (l) => LEVELS.indexOf(l.level) <= max && (!needle || l.text.toLowerCase().includes(needle)),
    );
    return newest ? out.reverse() : out;
  }, [log.data, q, minLevel, newest]);

  return (
    <Page
      title="Logs"
      actions={
        <>
          <Search value={q} onInput={setQ} placeholder="Search log…" />
          <select
            style={{ width: 'auto' }}
            value={minLevel}
            onChange={(e) => setMinLevel(toLevel(e.currentTarget.value))}
            aria-label="Minimum level"
          >
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {l} and above
              </option>
            ))}
          </select>
        </>
      }
    >
      <Tabs
        tabs={[
          ['system', 'System log'],
          ['kernel', 'Kernel log'],
        ]}
        value={tab}
        onChange={setTab}
      />
      <ErrorBox error={log.error} />
      <Card
        title={`${lines.length} lines`}
        actions={
          <>
            <Check label="Newest first" checked={newest} onChange={setNewest} />
            <Check label="Auto-refresh" checked={follow} onChange={setFollow} />
          </>
        }
      >
        {log.status === 'loading' ? (
          <Loading lines={10} />
        ) : (
          <pre class="output" style={{ maxHeight: '70vh' }}>
            {lines.map((l, i) => (
              <div
                key={i}
                class={
                  l.level === 'err' || l.level === 'crit' || l.level === 'alert' || l.level === 'emerg'
                    ? 'log-err'
                    : l.level === 'warn'
                      ? 'log-warn'
                      : l.level === 'notice'
                        ? 'log-notice'
                        : ''
                }
              >
                {l.text}
              </div>
            ))}
          </pre>
        )}
      </Card>
    </Page>
  );
}
