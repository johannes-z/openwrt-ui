export const SEVERITIES = ['emerg', 'alert', 'crit', 'err', 'warn', 'notice', 'info', 'debug'] as const;
export type Severity = (typeof SEVERITIES)[number];

// syslog facility codes (priority >> 3); 9 and 15 are both cron daemons, as in LuCI's list.
export const FACILITIES = [
  'kern',
  'user',
  'mail',
  'daemon',
  'auth',
  'syslog',
  'lpr',
  'news',
  'uucp',
  'cron',
  'authpriv',
  'ftp',
  'ntp',
  'security',
  'console',
  'cron',
  'local0',
  'local1',
  'local2',
  'local3',
  'local4',
  'local5',
  'local6',
  'local7',
] as const;

export interface LogLine {
  // Milliseconds since the epoch for `log read`, seconds since boot for the kernel log.
  time?: number;
  // The router's own local-time stamp of a plain-text log line.
  stamp?: string;
  // undefined: the line carries no facility (kernel ring buffer).
  facility?: number;
  severity: number;
  text: string;
}

export interface RawLogEntry {
  msg?: string;
  priority?: number;
  time?: number;
}

const fmtFacility = (f: number | undefined) => (f === undefined ? '' : (FACILITIES[f] ?? `facility${f}`));

export function logPrefix(l: LogLine) {
  const sev = SEVERITIES[l.severity] ?? String(l.severity);
  return l.facility === undefined ? sev : `${fmtFacility(l.facility)}.${sev}`;
}

// Entries of `ubus call log read`; priority is facility * 8 + severity as in syslog(3).
export function parseLogEntries(entries: RawLogEntry[]): LogLine[] {
  return entries.map((e) => {
    const p = typeof e.priority === 'number' ? e.priority : 6;
    return { time: e.time, facility: p >> 3, severity: p & 7, text: e.msg ?? '' };
  });
}

const SYSLOG_LINE = /^(\w{3} \w{3} +\d+ [\d:]+ \d{4}) (\w+)\.(\w+) (.*)$/;

// Plain-text syslog as logd writes it to log_file: "Thu Dec 17 10:00:00 2026 daemon.info prog[1]: msg".
export function parseLogText(text: string): LogLine[] {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((line) => {
      const m = SYSLOG_LINE.exec(line);
      if (!m) return { severity: 6, text: line };
      const facility = FACILITIES.findIndex((f) => f === m[2]);
      const severity = SEVERITIES.findIndex((v) => v === m[3]);
      return {
        stamp: m[1],
        facility: facility < 0 ? undefined : facility,
        severity: severity < 0 ? 6 : severity,
        text: m[4] ?? '',
      };
    });
}

// `dmesg -r` lines "<6>[ 1.2] text": the tag may include facility bits (<14>), and "<c>" continues a line.
export function parseDmesg(text: string): LogLine[] {
  const out: LogLine[] = [];
  let lastSeverity = 6;
  let lastTime: number | undefined;
  for (const line of text.split('\n')) {
    const m = /^<(\w+)>(.*)$/.exec(line);
    if (!m) continue;
    const body = m[2] ?? '';
    const t = /^\[\s*(\d+(?:\.\d+)?)\]/.exec(body);
    if (t) lastTime = parseFloat(t[1] ?? '0');
    if (m[1] !== 'c') {
      const tag = parseInt(m[1] ?? '', 10);
      lastSeverity = Number.isNaN(tag) ? 6 : tag & 7;
    }
    out.push({ time: lastTime, severity: lastSeverity, text: body });
  }
  return out;
}

export interface Mount {
  device: string;
  mount: string;
  fstype: string;
  options: string[];
}

const unescapeOctal = (s: string) => s.replace(/\\([0-7]{3})/g, (_, n: string) => String.fromCharCode(parseInt(n, 8)));

export function parseMounts(text: string): Mount[] {
  return text
    .split('\n')
    .map((l) => l.split(' '))
    .filter((p) => p.length >= 4)
    .map(([device = '', mount = '', fstype = '', options = '']) => ({
      device: unescapeOctal(device),
      mount: unescapeOctal(mount),
      fstype,
      options: options.split(','),
    }));
}

export interface DfEntry {
  device: string;
  mount: string;
  size: number;
  used: number;
  avail: number;
}

// `df -kP`: one line per filesystem in 1024-byte blocks; the mount point is the rest of the line.
export function parseDf(text: string): DfEntry[] {
  return text
    .split('\n')
    .slice(1)
    .map((l) => /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(.+)$/.exec(l))
    .filter((m) => m !== null)
    .map((m) => ({
      device: m[1] ?? '',
      size: Number(m[2]) * 1024,
      used: Number(m[3]) * 1024,
      avail: Number(m[4]) * 1024,
      mount: m[5] ?? '',
    }));
}

export interface Conn {
  layer3: string;
  layer4: string;
  src: string;
  dst: string;
  sport?: string;
  dport?: string;
  bytes: number;
  packets: number;
}

// First src/dst/ports are the original direction; nf_conntrack_acct counters are summed over both, as in LuCI.
export function parseConntrack(text: string): Conn[] {
  const out: Conn[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t.length < 5) continue;
    const c: Conn = { layer3: t[0] ?? '', layer4: t[2] ?? '', src: '', dst: '', bytes: 0, packets: 0 };
    for (const tok of t.slice(3)) {
      const eq = tok.indexOf('=');
      if (eq < 0) continue;
      const k = tok.slice(0, eq);
      const v = tok.slice(eq + 1);
      if (k === 'bytes') c.bytes += Number(v) || 0;
      else if (k === 'packets') c.packets += Number(v) || 0;
      else if ((k === 'src' || k === 'dst' || k === 'sport' || k === 'dport') && !c[k]) c[k] = v;
    }
    if (c.src) out.push(c);
  }
  return out;
}

export function protocolCounts(conns: Conn[]) {
  const n = { tcp: 0, udp: 0, other: 0 };
  for (const c of conns) {
    if (c.layer4 === 'tcp') n.tcp++;
    else if (c.layer4 === 'udp') n.udp++;
    else n.other++;
  }
  return n;
}

// /etc/services: "name port/proto [aliases] [# comment]" -> "port/proto" -> name.
export function parseServices(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^([\w-]+)\s+(\d+)\/(\w+)/.exec(line);
    if (m && !map.has(`${m[2]}/${m[3]}`)) map.set(`${m[2]}/${m[3]}`, m[1] ?? '');
  }
  return map;
}

export interface Proc {
  pid: number;
  ppid: number;
  user: string;
  stat: string;
  vsz: number;
  vszPct: number;
  cpu: number;
  command: string;
}

// busybox `top -bn1`; columns vary with build options (e.g. the SMP "CPU" column), so map them by header name.
export function parseTop(out: string): Proc[] {
  const lines = out.split('\n');
  const hi = lines.findIndex((l) => /^\s*PID\s/.test(l));
  if (hi < 0) return [];
  const header = (lines[hi] ?? '').trim().split(/\s+/);
  const cmdIdx = header.indexOf('COMMAND');
  return lines
    .slice(hi + 1)
    .filter((l) => l.trim())
    .map((l) => {
      const parts = l.trim().split(/\s+/);
      const col = (name: string) => parts[header.indexOf(name)] ?? '';
      return {
        pid: Number(col('PID')),
        ppid: Number(col('PPID')),
        user: col('USER'),
        stat: col('STAT'),
        vsz: vszBytes(col('VSZ')),
        vszPct: parseFloat(col('%VSZ')) || 0,
        cpu: parseFloat(col('%CPU')) || 0,
        command: parts.slice(cmdIdx).join(' '),
      };
    });
}

// top prints VSZ in KiB, switching to an "m" (MiB) or "g" (GiB) suffix for large values.
function vszBytes(v: string) {
  const m = /^(\d+(?:\.\d+)?)([mg]?)$/.exec(v);
  if (!m) return 0;
  const mult = m[2] === 'g' ? 1024 * 1024 : m[2] === 'm' ? 1024 : 1;
  return Number(m[1]) * mult * 1024;
}

export interface LogFilter {
  // Facility code, or undefined for any.
  facility?: number;
  facilityNot: boolean;
  // Lines at least this severe (lower number); undefined for any.
  severity?: number;
  severityNot: boolean;
  text: string;
  textNot: boolean;
  // Kernel log time range in seconds since boot.
  from?: number;
  to?: number;
  rangeNot: boolean;
}

// LuCI's log filters: each criterion can be inverted ("Not"); the text match covers the shown prefix too.
export function filterLog(lines: LogLine[], f: LogFilter): LogLine[] {
  const needle = f.text.toLowerCase();
  return lines.filter((l) => {
    if (f.facility !== undefined && (l.facility === f.facility) === f.facilityNot) return false;
    if (f.severity !== undefined && l.severity <= f.severity === f.severityNot) return false;
    if (f.from !== undefined || f.to !== undefined) {
      if (l.time === undefined) return false;
      const inRange = (f.from === undefined || l.time >= f.from) && (f.to === undefined || l.time <= f.to);
      if (inRange === f.rangeNot) return false;
    }
    if (needle && `${logPrefix(l)} ${l.text}`.toLowerCase().includes(needle) === f.textNot) return false;
    return true;
  });
}
