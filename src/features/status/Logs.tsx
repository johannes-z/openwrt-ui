import type { ComponentChildren } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import { useData } from '../../lib/hooks';
import { call, errorText, exec, readFile } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { Button, Card, Check, ErrorBox, Loading, Page, Tabs } from '../../ui/kit';
import {
  FACILITIES,
  filterLog,
  type LogLine,
  logPrefix,
  parseDmesg,
  parseLogEntries,
  parseLogText,
  type RawLogEntry,
  SEVERITIES,
} from './parse';

type Source = 'system' | 'kernel';

const SEVERITY_LABEL = ['Emergency', 'Alert', 'Critical', 'Error', 'Warning', 'Notice', 'Info', 'Debug'];

const num = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? undefined : Number(v));

function toneOf(sev: number) {
  return sev <= 3 ? 'log-err' : sev === 4 ? 'log-warn' : sev === 5 ? 'log-notice' : '';
}

// Formats log times like LuCI: in the router's zone and with its clock style settings.
function timeFormatter(system: uci.Section | undefined) {
  const zone = uci.opt(system, 'zonename')?.replaceAll(' ', '_') || undefined;
  const hc = uci.opt(system, 'clock_hourcycle');
  const opts: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: uci.opt(system, 'clock_timestyle') === '1' ? 'full' : 'long',
    ...(hc === 'h11' || hc === 'h12' || hc === 'h23' || hc === 'h24' ? { hourCycle: hc } : {}),
  };
  try {
    return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: zone });
  } catch {
    return new Intl.DateTimeFormat(undefined, opts);
  }
}

async function systemLog(rows: number) {
  const [system] = (await uci.load('system')).filter((s) => s['.type'] === 'system');
  const fmt = timeFormatter(system);
  try {
    const r = await call<{ log?: RawLogEntry[] }>('log', 'read', { lines: rows, stream: false, oneshot: true });
    return parseLogEntries(r.log ?? []).map((l) => ({
      ...l,
      stamp: l.time === undefined ? undefined : fmt.format(new Date(l.time)),
    }));
  } catch (e) {
    // Without logd (e.g. syslog-ng) there is no ubus log; LuCI then reads the configured log file.
    const file = uci.opt(system, 'log_file');
    if (!file) throw e;
    // The ACL grants only the usual /var/log/messages; other paths fail with a permission error.
    const text = await readFile(file).catch((e2: unknown) => {
      throw new Error(`No ubus log service, and log file ${file} is not readable: ${errorText(e2)}`);
    });
    return parseLogText(text).slice(-rows);
  }
}

async function kernelLog() {
  const r = await exec('/bin/dmesg', ['-r']);
  if (r.code !== 0) throw new Error(r.stderr || 'dmesg failed');
  return parseDmesg(r.stdout);
}

export function Logs() {
  const [tab, setTab] = useState<Source>('system');
  const [facility, setFacility] = useState('');
  const [facilityNot, setFacilityNot] = useState(false);
  const [severity, setSeverity] = useState('');
  const [severityNot, setSeverityNot] = useState(false);
  const [text, setText] = useState('');
  const [textNot, setTextNot] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rangeNot, setRangeNot] = useState(false);
  const [rows, setRows] = useState(1000);
  const [follow, setFollow] = useState(true);
  const [newest, setNewest] = useState(false);
  const pre = useRef<HTMLPreElement>(null);

  const log = useData<LogLine[]>(
    () => (tab === 'system' ? systemLog(rows) : kernelLog()),
    [tab, rows],
    follow ? 5000 : 0,
  );

  const lines = useMemo(() => {
    const out = filterLog(log.data ?? [], {
      facility: tab === 'system' ? num(facility) : undefined,
      facilityNot,
      severity: num(severity),
      severityNot,
      text,
      textNot,
      from: tab === 'kernel' ? num(from) : undefined,
      to: tab === 'kernel' ? num(to) : undefined,
      rangeNot,
    });
    return newest ? out.reverse() : out;
  }, [log.data, tab, facility, facilityNot, severity, severityNot, text, textNot, from, to, rangeNot, newest]);

  const scroll = (top: boolean) => pre.current?.scrollTo({ top: top ? 0 : pre.current.scrollHeight });

  return (
    <Page title="System log">
      <Tabs
        tabs={[
          ['system', 'System log'],
          ['kernel', 'Kernel log'],
        ]}
        value={tab}
        onChange={setTab}
      />
      <ErrorBox error={log.error} />
      <Card>
        <div class="log-filters">
          {tab === 'system' && (
            <Filter label="Facility" not={facilityNot} onNot={setFacilityNot}>
              <select value={facility} onChange={(e) => setFacility(e.currentTarget.value)} aria-label="Facility">
                <option value="">Any</option>
                {FACILITIES.map((f, i) => (
                  <option key={i} value={i}>
                    {f}
                  </option>
                ))}
              </select>
            </Filter>
          )}
          <Filter label="Severity" not={severityNot} onNot={setSeverityNot}>
            <select value={severity} onChange={(e) => setSeverity(e.currentTarget.value)} aria-label="Severity">
              <option value="">Any</option>
              {SEVERITIES.map((s, i) => (
                <option key={s} value={i}>
                  {SEVERITY_LABEL[i]} or more severe
                </option>
              ))}
            </select>
          </Filter>
          <Filter label="Including" not={textNot} onNot={setTextNot}>
            <input
              type="search"
              value={text}
              placeholder="Text"
              aria-label="Text filter"
              onInput={(e) => setText(e.currentTarget.value)}
            />
          </Filter>
          {tab === 'kernel' ? (
            <Filter label="Time since boot (s)" not={rangeNot} onNot={setRangeNot}>
              <span class="row" style={{ flexWrap: 'nowrap' }}>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={from}
                  placeholder="from"
                  aria-label="From time"
                  onInput={(e) => setFrom(e.currentTarget.value)}
                />
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={to}
                  placeholder="to"
                  aria-label="To time"
                  onInput={(e) => setTo(e.currentTarget.value)}
                />
              </span>
            </Filter>
          ) : (
            <label class="log-filter">
              <span>Max rows</span>
              <input
                type="number"
                min="1"
                value={rows}
                onChange={(e) => {
                  const n = Math.floor(Number(e.currentTarget.value));
                  if (n > 0) setRows(n);
                }}
              />
            </label>
          )}
        </div>
      </Card>
      <Card
        title={`${lines.length} lines`}
        actions={
          <>
            <Check label="Newest first" checked={newest} onChange={setNewest} />
            <Check label="Auto-refresh" checked={follow} onChange={setFollow} />
            <Button small onClick={() => scroll(true)}>
              Scroll to head
            </Button>
            <Button small onClick={() => scroll(false)}>
              Scroll to tail
            </Button>
          </>
        }
      >
        {log.status === 'loading' ? (
          <Loading lines={10} />
        ) : (
          <pre ref={pre} class="output" style={{ maxHeight: '70vh' }}>
            {lines.map((l, i) => (
              <div key={i} class={toneOf(l.severity)}>
                {l.stamp && <span class="muted">[{l.stamp}] </span>}
                {tab === 'system' && <b>{logPrefix(l)}: </b>}
                {l.text}
              </div>
            ))}
          </pre>
        )}
      </Card>
    </Page>
  );
}

function Filter(props: { label: string; not: boolean; onNot: (v: boolean) => void; children: ComponentChildren }) {
  return (
    <div class="log-filter">
      <span>{props.label}</span>
      <div class="row" style={{ flexWrap: 'nowrap' }}>
        <label class="check" title={`Invert the ${props.label.toLowerCase()} filter`}>
          <input type="checkbox" checked={props.not} onChange={(e) => props.onNot(e.currentTarget.checked)} />
          Not
        </label>
        {props.children}
      </div>
    </div>
  );
}
