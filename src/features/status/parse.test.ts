import { describe, expect, test } from 'bun:test';
import {
  logPrefix,
  parseConntrack,
  parseDf,
  parseDmesg,
  parseLogEntries,
  parseLogText,
  parseMounts,
  parseServices,
  parseTop,
  filterLog,
  protocolCounts,
} from './parse';

describe('parseLogEntries', () => {
  test('splits the syslog priority into facility and severity', () => {
    const [l] = parseLogEntries([{ msg: 'up', priority: 30, time: 1700000000000 }]);
    expect(l).toEqual({ time: 1700000000000, facility: 3, severity: 6, text: 'up' });
    expect(l && logPrefix(l)).toBe('daemon.info');
  });

  test('names authpriv and the second cron facility', () => {
    const [a, b] = parseLogEntries([
      { msg: 'x', priority: 10 * 8 + 4 },
      { msg: 'y', priority: 15 * 8 + 7 },
    ]);
    expect(a && logPrefix(a)).toBe('authpriv.warn');
    expect(b && logPrefix(b)).toBe('cron.debug');
  });
});

describe('parseLogText', () => {
  test('reads facility, severity and time from logd file lines', () => {
    const [l, raw] = parseLogText(
      'Thu Dec 17 10:00:00 2026 daemon.err uhttpd[1612]: cannot open certificate\nsomething else\n',
    );
    expect(l?.facility).toBe(3);
    expect(l?.severity).toBe(3);
    expect(l?.text).toBe('uhttpd[1612]: cannot open certificate');
    expect(l?.stamp).toBe('Thu Dec 17 10:00:00 2026');
    expect(raw).toEqual({ severity: 6, text: 'something else' });
  });
});

describe('parseDmesg', () => {
  test('reads severities, strips facility bits and continues "c" lines', () => {
    const lines = parseDmesg(
      '<6>[    0.000000] Booting\n<3>[    1.500000] eth0: error\n<c> continued\n<14>[ 2.0] user\nnoise\n',
    );
    expect(lines.map((l) => [l.severity, l.time, l.text])).toEqual([
      [6, 0, '[    0.000000] Booting'],
      [3, 1.5, '[    1.500000] eth0: error'],
      [3, 1.5, ' continued'],
      [6, 2, '[ 2.0] user'],
    ]);
    expect(lines[0]?.facility).toBeUndefined();
  });
});

describe('parseMounts', () => {
  test('decodes octal escapes and splits options', () => {
    const [m] = parseMounts('/dev/sda1 /mnt/my\\040disk ext4 rw,relatime 0 0\n');
    expect(m).toEqual({ device: '/dev/sda1', mount: '/mnt/my disk', fstype: 'ext4', options: ['rw', 'relatime'] });
  });
});

describe('parseDf', () => {
  test('reads POSIX output in KiB, keeping spaces in mount points', () => {
    const out =
      'Filesystem           1024-blocks    Used Available Capacity Mounted on\n/dev/root                 3328      3328         0 100% /rom\n/dev/sda1             15385852    123456  14462396   1% /mnt/my disk\n';
    expect(parseDf(out)).toEqual([
      { device: '/dev/root', size: 3328 * 1024, used: 3328 * 1024, avail: 0, mount: '/rom' },
      {
        device: '/dev/sda1',
        size: 15385852 * 1024,
        used: 123456 * 1024,
        avail: 14462396 * 1024,
        mount: '/mnt/my disk',
      },
    ]);
  });
});

describe('parseConntrack', () => {
  const text = [
    'ipv4     2 tcp      6 7440 ESTABLISHED src=192.168.1.10 dst=1.1.1.1 sport=51234 dport=443 packets=10 bytes=1500 src=1.1.1.1 dst=203.0.113.57 sport=443 dport=51234 packets=8 bytes=4000 [ASSURED] mark=0 zone=0 use=2',
    'ipv4     2 udp      17 29 src=192.168.1.10 dst=9.9.9.9 sport=40000 dport=53 src=9.9.9.9 dst=203.0.113.57 sport=53 dport=40000 mark=0 zone=0 use=2',
    'ipv6     10 icmpv6   58 29 src=fd00::2 dst=fd00::1 type=128 code=0 id=7 src=fd00::1 dst=fd00::2 type=129 code=0 id=7 mark=0 zone=0 use=2',
    '',
  ].join('\n');

  test('keeps the original direction and sums both directions of counters', () => {
    const [tcp, udp, icmp] = parseConntrack(text);
    expect(tcp).toEqual({
      layer3: 'ipv4',
      layer4: 'tcp',
      src: '192.168.1.10',
      dst: '1.1.1.1',
      sport: '51234',
      dport: '443',
      bytes: 5500,
      packets: 18,
    });
    expect(udp?.bytes).toBe(0);
    expect(icmp?.sport).toBeUndefined();
    expect(icmp?.dst).toBe('fd00::1');
  });

  test('counts by transport protocol', () => {
    expect(protocolCounts(parseConntrack(text))).toEqual({ tcp: 1, udp: 1, other: 1 });
  });
});

describe('parseServices', () => {
  test('maps port/protocol to the first name', () => {
    const m = parseServices('# comment\nhttp\t\t80/tcp\t\twww\nhttp\t\t80/udp\ndomain\t\t53/udp\nwww-alt 80/tcp\n');
    expect(m.get('80/tcp')).toBe('http');
    expect(m.get('53/udp')).toBe('domain');
    expect(m.get('53/tcp')).toBeUndefined();
  });
});

describe('parseTop', () => {
  test('maps columns by header and converts VSZ suffixes', () => {
    const out =
      'Mem: 1K used\nLoad average: 0.1\n  PID  PPID USER     STAT   VSZ %VSZ CPU %CPU COMMAND\n    1     0 root     S     1688   0%   0   0% /sbin/procd\n 2100     1 root     S    1200m  12%   1   3% /usr/bin/big -x\n';
    expect(parseTop(out)).toEqual([
      { pid: 1, ppid: 0, user: 'root', stat: 'S', vsz: 1688 * 1024, vszPct: 0, cpu: 0, command: '/sbin/procd' },
      {
        pid: 2100,
        ppid: 1,
        user: 'root',
        stat: 'S',
        vsz: 1200 * 1024 * 1024,
        vszPct: 12,
        cpu: 3,
        command: '/usr/bin/big -x',
      },
    ]);
  });
});

describe('filterLog', () => {
  const lines = parseLogEntries([
    { msg: 'kernel oops', priority: 0 * 8 + 3 },
    { msg: 'dnsmasq started', priority: 3 * 8 + 6 },
    { msg: 'hostapd warning', priority: 3 * 8 + 4 },
  ]);
  const none = { facilityNot: false, severityNot: false, text: '', textNot: false, rangeNot: false };
  const texts = (f: Parameters<typeof filterLog>[1]) => filterLog(lines, f).map((l) => l.text);

  test('filters by facility, severity and text, each invertible', () => {
    expect(texts({ ...none, facility: 3 })).toEqual(['dnsmasq started', 'hostapd warning']);
    expect(texts({ ...none, facility: 3, facilityNot: true })).toEqual(['kernel oops']);
    expect(texts({ ...none, severity: 4 })).toEqual(['kernel oops', 'hostapd warning']);
    expect(texts({ ...none, severity: 4, severityNot: true })).toEqual(['dnsmasq started']);
    expect(texts({ ...none, text: 'DAEMON.INFO' })).toEqual(['dnsmasq started']);
    expect(texts({ ...none, text: 'started', textNot: true })).toEqual(['kernel oops', 'hostapd warning']);
  });

  test('filters kernel lines by time range', () => {
    const k = parseDmesg('<6>[ 1.0] a\n<6>[ 5.0] b\n<6>[ 9.0] c\n');
    expect(filterLog(k, { ...none, from: 2, to: 8 }).map((l) => l.text)).toEqual(['[ 5.0] b']);
    expect(filterLog(k, { ...none, from: 2, to: 8, rangeNot: true }).map((l) => l.text)).toEqual([
      '[ 1.0] a',
      '[ 9.0] c',
    ]);
  });
});
