// Simulated device state behind the mock ubus API: counters, clients, logs, services and a small virtual filesystem.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Hardware } from './hardware.ts';
import type { MockSection } from './uci-format.ts';
import { centerChannel, clientSecurity, encryptionInfo, scanResults, widthOf } from './wifi.ts';

export interface Client {
  mac: string;
  host: string;
  port?: string;
  wifi?: string;
  online: boolean;
}

export const clients: Client[] = [
  { mac: '3c:7c:3f:1a:22:01', host: 'nas', port: 'lan1', online: true },
  { mac: 'a4:5d:36:8e:10:77', host: 'printer', port: 'lan2', online: true },
  { mac: 'dc:a6:32:5b:7c:10', host: 'raspberrypi', port: 'lan3', online: true },
  { mac: '18:31:bf:6e:20:05', host: 'desktop-gaming', port: 'lan4', online: true },
  { mac: 'f0:18:98:44:2a:b1', host: 'macbook-anna', wifi: 'default_radio1', online: true },
  { mac: '8c:85:90:12:33:9e', host: 'iphone-anna', wifi: 'default_radio1', online: true },
  { mac: 'a0:99:9b:11:4c:52', host: 'pixel-8', wifi: 'default_radio1', online: true },
  { mac: '44:65:0d:7e:88:21', host: 'echo-kitchen', wifi: 'default_radio0', online: true },
  { mac: '5c:cf:7f:3d:19:aa', host: 'esp-thermostat', wifi: 'default_radio0', online: true },
  { mac: 'b8:27:eb:aa:01:02', host: '', wifi: 'default_radio0', online: true },
  { mac: 'e8:6a:64:01:aa:3d', host: 'guest-phone', wifi: 'guest_radio0', online: true },
  { mac: '70:85:c2:5e:41:0b', host: 'old-laptop', port: 'lan4', online: false },
];

export interface Service {
  start: number;
  stop: number;
  enabled: boolean;
  running: boolean;
}

export const services: Record<string, Service> = Object.fromEntries(
  (
    [
      ['boot', 10, 0],
      ['cron', 50, 0],
      ['dnsmasq', 19, 10],
      ['dropbear', 19, 0],
      ['firewall', 19, 0],
      ['gpio_switch', 94, 0],
      ['led', 96, 0],
      ['log', 12, 0],
      ['network', 20, 90],
      ['odhcpd', 35, 85],
      ['packet_steering', 25, 0],
      ['rpcd', 12, 0],
      ['sysfixtime', 0, 0],
      ['sysntpd', 98, 0],
      ['system', 10, 0],
      ['uhttpd', 50, 0],
      ['umount', 0, 90],
      ['urandom_seed', 99, 0],
      ['wpad', 24, 0],
      ['done', 95, 0],
    ] as const
  ).map(([n, start, stop]) => [
    n,
    { start, stop, enabled: true, running: !['boot', 'done', 'umount', 'sysfixtime', 'gpio_switch'].includes(n) },
  ]),
);

export const packages = new Map<string, string>([
  ['base-files', '1625-r28427'],
  ['busybox', '1.37.0-r2'],
  ['ca-bundle', '20240203-r1'],
  ['dnsmasq', '2.90-r4'],
  ['dropbear', '2024.86-r1'],
  ['firewall4', '2024.12.18~18fc0ead-r1'],
  ['fstools', '2024.07.14~408c2cc4-r1'],
  ['hostapd-common', '2024.09.15~5ace39b0-r2'],
  ['iw', '6.9-r1'],
  ['iwinfo', '2024.10.20~b94f066e-r1'],
  ['kernel', '6.6.73~1-r1'],
  ['kmod-nft-core', '6.6.73-r1'],
  ['libc', '1.2.5-r4'],
  ['libubox20240329', '2024.03.29~eb9bcb64-r1'],
  ['logd', '2024.04.26~85f10530-r1'],
  ['mtd', '26'],
  ['netifd', '2024.12.17~ea01ed41-r1'],
  ['nftables-json', '1.1.1-r1'],
  ['odhcp6c', '2024.09.25~b6ae9ffa-r1'],
  ['odhcpd-ipv6only', '2024.05.08~a2988231-r1'],
  ['openwrt-ui', '0.1.0-r1'],
  ['opkg', '2024.10.16~38eccbb1-r1'],
  ['ppp', '2.5.1-r1'],
  ['procd', '2024.12.22~42d39376-r1'],
  ['rpcd', '2024.09.17~d4f1c5f0-r1'],
  ['rpcd-mod-file', '2024.09.17~d4f1c5f0-r1'],
  ['rpcd-mod-iwinfo', '2024.09.17~d4f1c5f0-r1'],
  ['uboot-envtools', '2024.07-r1'],
  ['ubus', '2025.01.02~afa57cce-r1'],
  ['ubusd', '2025.01.02~afa57cce-r1'],
  ['uci', '2023.08.10~5781664d-r1'],
  ['uhttpd', '2023.06.25~34a8a74d-r4'],
  ['uhttpd-mod-ubus', '2023.06.25~34a8a74d-r4'],
  ['cgi-io', '2022.08.10~901b0f04-r21'],
  ['wpad-basic-mbedtls', '2024.09.15~5ace39b0-r2'],
] as const);

export const available = [
  'adblock',
  'curl',
  'htop',
  'luci-app-sqm',
  'nano',
  'sqm-scripts',
  'tcpdump',
  'wireguard-tools',
  'kmod-wireguard',
  'iperf3',
  'tailscale',
  'banip',
  'ddns-scripts',
  'mwan3',
  'collectd',
];

const SYSLOG_FACILITIES = [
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
];
const SYSLOG_SEVERITIES = ['emerg', 'alert', 'crit', 'err', 'warn', 'notice', 'info', 'debug'];

// Excerpt of netbase's /etc/services as shipped by OpenWrt.
const SERVICES = [
  'ssh\t\t22/tcp',
  'domain\t\t53/tcp',
  'domain\t\t53/udp',
  'http\t\t80/tcp\t\twww',
  'ntp\t\t123/udp',
  'https\t\t443/tcp',
  'https\t\t443/udp',
  '',
].join('\n');

const statePath = (dir: string) => `${dir}/files.json`;

export class Runtime {
  readonly bootedAt = Date.now() - (3 * 86400 + 4 * 3600 + 17 * 60) * 1000;
  private clockOffset = 0;
  private last = Date.now();
  private counters = new Map<string, { rx: number; tx: number; rxp: number; txp: number }>();
  private cpu = { user: 81234, nice: 12, system: 45120, idle: 9_843_210, iowait: 310, irq: 0, softirq: 9821 };
  private logLines: string[] = [];
  private logEntries: { time: number; priority: number; msg: string }[] = [];
  private files: Record<string, string>;
  private ifaceUp = new Map<string, number>();
  // Leases removed through odhcpd's remove_active_lease4/6, keyed by MAC or DUID.
  private forgottenLeases = new Set<string>();
  // Installed OpenWrt UI add-ins; kept in memory, so a restarted mock starts again from the profile's set.
  readonly addins: Set<string>;

  constructor(
    private dir: string,
    private config: (name: string) => MockSection[],
    readonly hw: Hardware,
  ) {
    this.files = existsSync(statePath(dir))
      ? (JSON.parse(readFileSync(statePath(dir), 'utf8')) as Record<string, string>)
      : {
          '/etc/crontabs/root':
            '# m h dom mon dow command\n0 4 * * 1 /usr/sbin/logrotate-like-cleanup.sh\n*/15 * * * * /usr/bin/ddns-check\n',
          '/etc/rc.local':
            '# Put your custom commands here that should be executed once\n# the system init finished. By default this file does nothing.\n\nexit 0\n',
          '/etc/dropbear/authorized_keys': '',
          '/etc/shadow:root': '',
        };
    this.addins = new Set(hw.addins);
    for (const name of hw.stoppedServices) {
      const s = services[name];
      if (!s) throw new Error(`Profile ${hw.id} stops unknown service ${name}`);
      s.enabled = false;
      s.running = false;
    }
    for (const name of ['loopback', 'lan', 'wan', 'wan6', 'guest']) this.ifaceUp.set(name, this.bootedAt + 20_000);
    this.seedLog();
  }

  get now() {
    return Date.now() + this.clockOffset;
  }

  setClock(epochMs: number) {
    this.clockOffset = epochMs - Date.now();
  }

  readFile(path: string): string | undefined {
    if (path === '/tmp/dhcp.leases') return this.leaseFile();
    if (path === '/etc/services') return SERVICES;
    if (path === '/etc/board.json') return JSON.stringify(this.hw.boardJson, null, 2);
    if (path === '/etc/iproute2/rt_tables')
      return '#\n# reserved values\n#\n128\tprelocal\n255\tlocal\n254\tmain\n253\tdefault\n0\tunspec\n#\n# local\n#\n#1\tinr.ruhep\n';
    if (path === '/lib/apk/db/installed')
      return [...packages]
        .map(([n, v]) => `P:${n}\nV:${v}\nA:aarch64_cortex-a53\nS:${10000 + n.length * 3137}\nT:${n} package\n`)
        .join('\n');
    if (path === '/etc/apk/world') return `${[...packages.keys()].filter((n) => !n.startsWith('lib')).join('\n')}\n`;
    return this.files[path];
  }

  writeFile(path: string, data: string) {
    this.files[path] = data;
    writeFileSync(statePath(this.dir), JSON.stringify(this.files, null, 2));
  }

  removeFile(path: string) {
    if (!(path in this.files)) return false;
    delete this.files[path];
    writeFileSync(statePath(this.dir), JSON.stringify(this.files, null, 2));
    return true;
  }

  get paths() {
    return Object.keys(this.files);
  }

  checkPassword(user: string, pass: string) {
    return user === 'root' && (this.files['/etc/shadow:root'] ?? '') === pass;
  }

  setPassword(pass: string) {
    this.writeFile('/etc/shadow:root', pass);
  }

  log(facility: string, prog: string, msg: string) {
    const d = new Date(this.now);
    this.logLines.push(
      `${d.toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) (\S+) GMT$/, '$1 $3 $2 $5 $4')} ${facility} ${prog}: ${msg}`,
    );
    if (this.logLines.length > 2000) this.logLines.splice(0, 500);
    const [fac = 'user', sev = 'info'] = facility.split('.');
    this.logEntries.push({
      time: d.getTime(),
      priority: Math.max(0, SYSLOG_FACILITIES.indexOf(fac)) * 8 + Math.max(0, SYSLOG_SEVERITIES.indexOf(sev)),
      msg: `${prog}: ${msg}`,
    });
    if (this.logEntries.length > 2000) this.logEntries.splice(0, 500);
  }

  logread() {
    return this.logLines.join('\n') + '\n';
  }

  // ubus `log read`: the newest entries, oldest first, with syslog priorities (facility * 8 + severity).
  logRead(lines: number) {
    return { log: this.logEntries.slice(-Math.max(1, lines)).map((e, i) => ({ ...e, id: i, source: 1 })) };
  }

  // busybox `df -kP` over the mounted filesystems; sizes are fixed per filesystem type.
  df() {
    const sizes: Record<string, [number, number]> = {
      squashfs: [5632, 5632],
      tmpfs: [255_000, 1_400],
      f2fs: [98_304, 11_184],
      jffs2: [10_304, 2_412],
      overlay: [98_304, 11_184],
      ext4: [15_385_852, 4_123_456],
    };
    const rows = this.hw.mounts
      .split('\n')
      .map((l) => l.split(' '))
      .filter((p) => p.length >= 4 && sizes[p[2] ?? ''])
      .map(([dev = '', mnt = '', type = '']) => {
        const [size = 0, used = 0] = sizes[type] ?? [];
        const avail = size - used;
        return `${dev.padEnd(20)} ${String(size).padStart(10)} ${String(used).padStart(9)} ${String(avail).padStart(9)} ${String(Math.ceil((used / size) * 100)).padStart(3)}% ${mnt}`;
      });
    return `Filesystem           1024-blocks      Used Available Capacity Mounted on\n${rows.join('\n')}\n`;
  }

  // /proc/net/nf_conntrack with accounting enabled: one flow per online client plus some router-local ones.
  nfConntrack() {
    const wan = '203.0.113.57';
    const remotes: [string, string, number][] = [
      ['tcp', '142.250.185.78', 443],
      ['tcp', '151.101.1.140', 443],
      ['udp', '1.1.1.1', 53],
      ['udp', '162.159.200.1', 123],
      ['tcp', '140.82.121.4', 22],
      ['udp', '172.217.16.142', 443],
    ];
    const lines = clients
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.online)
      .flatMap(({ c, i }) => {
        const ip = this.clientIp(c, i);
        return remotes.slice(0, 1 + (i % remotes.length)).map(([proto, dst, dport], j) => {
          const sport = 40000 + i * 97 + j * 13;
          const bytes = 1000 + ((i * 7919 + j * 104729 + Math.floor(this.now / 3000)) % 9_000_000);
          const pkts = Math.ceil(bytes / 900);
          const num = proto === 'tcp' ? 6 : 17;
          const state = proto === 'tcp' ? ' ESTABLISHED' : '';
          return `ipv4     2 ${proto.padEnd(8)} ${num} ${proto === 'tcp' ? 7440 : 58}${state} src=${ip} dst=${dst} sport=${sport} dport=${dport} packets=${pkts} bytes=${bytes} src=${dst} dst=${wan} sport=${dport} dport=${sport} packets=${Math.ceil(pkts * 1.4)} bytes=${bytes * 3} [ASSURED] mark=0 zone=0 use=2`;
        });
      });
    lines.push(
      `ipv4     2 icmp     1 29 src=${wan} dst=1.1.1.1 type=8 code=0 id=4711 packets=1 bytes=84 src=1.1.1.1 dst=${wan} type=0 code=0 id=4711 packets=1 bytes=84 mark=0 zone=0 use=2`,
      'ipv4     2 udp      17 25 src=127.0.0.1 dst=127.0.0.1 sport=51000 dport=53 packets=1 bytes=60 src=127.0.0.1 dst=127.0.0.1 sport=53 dport=51000 packets=1 bytes=120 mark=0 zone=0 use=2',
      'ipv6     10 udp      17 52 src=2001:db8:5678::101 dst=2606:4700:4700::1111 sport=53124 dport=53 packets=2 bytes=160 src=2606:4700:4700::1111 dst=2001:db8:5678::101 sport=53 dport=53124 packets=2 bytes=320 mark=0 zone=0 use=2',
      'ipv6     10 tcp      6 431999 ESTABLISHED src=2001:db8:5678::102 dst=2a00:1450:4001:82b::200e sport=50122 dport=443 packets=120 bytes=24000 src=2a00:1450:4001:82b::200e dst=2001:db8:5678::102 sport=443 dport=50122 packets=300 bytes=410000 [ASSURED] mark=0 zone=0 use=2',
    );
    return `${lines.join('\n')}\n`;
  }

  // rpcd-mod-rrdns: PTR names for the public addresses the mock's connections use.
  rrdnsLookup(addrs: string[]) {
    const ptr: Record<string, string> = {
      '142.250.185.78': 'fra16s51-in-f14.1e100.net',
      '151.101.1.140': 'reddit.map.fastly.net',
      '1.1.1.1': 'one.one.one.one',
      '2606:4700:4700::1111': 'one.one.one.one',
      '140.82.121.4': 'lb-140-82-121-4-fra.github.com',
    };
    return Object.fromEntries(addrs.flatMap((a) => (ptr[a] ? [[a, ptr[a]]] : [])));
  }

  private seedLog() {
    const add = (f: string, p: string, m: string) => this.log(f, p, m);
    add('kern.info', 'kernel', '[    0.000000] Booting Linux on physical CPU 0x0000000000 [0x410fd034]');
    add('daemon.info', 'procd', '- init -');
    add('daemon.notice', 'netifd', "Interface 'lan' is now up");
    add('daemon.notice', 'netifd', "Interface 'wan' is now up");
    add('daemon.info', 'dnsmasq[1]', 'started, version 2.90 cachesize 1000');
    add('daemon.notice', 'hostapd', 'phy0-ap0: AP-ENABLED');
    add('daemon.notice', 'hostapd', 'phy1-ap0: AP-ENABLED');
    add('authpriv.info', 'dropbear[1520]', 'Not backgrounding');
    add('daemon.warn', 'odhcpd[1830]', 'No default route present, setting ra_lifetime to 0!');
    add('daemon.err', 'uhttpd[1612]', 'cannot open certificate /etc/uhttpd.crt, using self-signed');
    for (const c of clients.filter((x) => x.online))
      add('daemon.info', 'dnsmasq-dhcp[1]', `DHCPACK(br-lan) ${c.mac} ${c.host}`);
  }

  uptime() {
    return Math.floor((this.now - this.bootedAt) / 1000);
  }

  reboot() {
    this.log('user.notice', 'reboot', 'Reboot requested via ubus');
  }

  onApply(configs: string[]) {
    for (const c of configs) {
      if (c === 'network')
        for (const s of this.config('network').filter((x) => x.type === 'interface'))
          this.ifaceUp.set(s.name, Date.now());
      this.log(
        'daemon.notice',
        'procd',
        `/etc/init.d/${c === 'wireless' ? 'network' : c} reload triggered by config change`,
      );
    }
  }

  restartInterface(name: string) {
    this.ifaceUp.set(name, Date.now());
    this.log('daemon.notice', 'netifd', `Interface '${name}' is now up`);
  }

  private tick() {
    const now = Date.now();
    const dt = (now - this.last) / 1000;
    this.last = now;
    const phase = now / 60_000;
    for (const dev of this.deviceNames()) {
      const c = this.counters.get(dev) ?? {
        rx: 1e9 * ((dev.length % 5) + 1),
        tx: 3e8 * ((dev.length % 4) + 1),
        rxp: 1e6,
        txp: 8e5,
      };
      const base =
        dev === this.wanDevice() || dev === 'br-lan'
          ? 2_500_000
          : dev.startsWith('phy')
            ? 900_000
            : dev === 'lo'
              ? 2000
              : 200_000;
      const wave = 0.5 + 0.5 * Math.sin(phase * 2 + dev.length) + Math.random() * 0.6;
      const rx = base * wave * dt;
      const tx = base * 0.18 * (0.5 + Math.random()) * dt;
      c.rx += rx;
      c.tx += tx;
      c.rxp += rx / 900;
      c.txp += tx / 400;
      this.counters.set(dev, c);
    }
    const busy = (8 + 10 * Math.sin(phase) ** 2 + Math.random() * 12) / 100;
    const jiffies = dt * 100 * 2;
    this.cpu.user += Math.round(jiffies * busy * 0.55);
    this.cpu.system += Math.round(jiffies * busy * 0.3);
    this.cpu.softirq += Math.round(jiffies * busy * 0.15);
    this.cpu.idle += Math.round(jiffies * (1 - busy));
  }

  procStat() {
    this.tick();
    const c = this.cpu;
    const line = (n: string, f: number) =>
      `${n} ${[c.user, c.nice, c.system, c.idle, c.iowait, c.irq, c.softirq].map((v) => Math.round(v * f)).join(' ')} 0 0 0`;
    return `${line('cpu ', 1)}\n${line('cpu0', 0.5)}\n${line('cpu1', 0.5)}\nintr 1234567\nctxt 9876543\nbtime ${Math.floor(this.bootedAt / 1000)}\n`;
  }

  conntrack() {
    return `${180 + Math.round(60 * Math.sin(Date.now() / 30000) + Math.random() * 20)}\n15360\n`;
  }

  systemInfo() {
    const total = 512 * 1024 * 1024;
    const used = (180 + 20 * Math.sin(Date.now() / 50000) + Math.random() * 6) * 1024 * 1024;
    const cached = 92 * 1024 * 1024;
    const load = (f: number) => Math.round((0.15 + f * Math.random() * 0.3) * 65536);
    return {
      localtime: Math.floor(this.now / 1000) + 3600,
      uptime: this.uptime(),
      load: [load(1), load(0.7), load(0.5)],
      memory: { total, free: total - used - cached, shared: 1_400_000, buffered: 0, available: total - used, cached },
      root: { total: 98_304, free: 87_120, used: 11_184, avail: 87_120 },
      tmp: { total: 255_000, free: 253_600, used: 1_400, avail: 253_600 },
      swap: { total: 0, free: 0 },
    };
  }

  board() {
    const sys = this.config('system').find((s) => s.type === 'system');
    const r = this.hw.release;
    return {
      kernel: this.hw.kernel,
      hostname: String(sys?.options.hostname ?? 'OpenWrt'),
      system: this.hw.system,
      model: this.hw.model,
      board_name: this.hw.boardName,
      rootfs_type: 'squashfs',
      release: {
        distribution: 'OpenWrt',
        version: r.version,
        revision: r.revision,
        target: r.target,
        description: `OpenWrt ${r.version} ${r.revision}`,
        builddate: '1738624177',
      },
    };
  }

  // Radios pair with the hardware profile by their order in the wireless config.
  radioHw(radio: string) {
    const idx = this.config('wireless')
      .filter((s) => s.type === 'wifi-device')
      .findIndex((s) => s.name === radio);
    return idx < 0 ? undefined : this.hw.radios[idx];
  }

  // iwinfo accepts a radio section name as well as an interface name.
  private radioOf(device: string) {
    return this.radioHw(device) ? device : this.wifiIfaces().find((x) => x.ifname === device)?.radio;
  }

  freqlist(device: string) {
    const radio = this.radioOf(device);
    const hw = radio ? this.radioHw(radio) : undefined;
    const cfg = this.config('wireless').find((s) => s.name === radio);
    const active = Number(cfg?.options.channel) || undefined;
    return { results: (hw?.freqs ?? []).map((f) => ({ ...f, active: f.channel === active })) };
  }

  txpowerlist(device: string) {
    const radio = this.radioOf(device);
    const max = (radio ? this.radioHw(radio)?.maxTxpower : undefined) ?? 20;
    return {
      results: Array.from({ length: max + 1 }, (_, dbm) => ({
        dbm,
        mw: Math.round(10 ** (dbm / 10)),
        active: dbm === max,
      })),
    };
  }

  countrylist(device: string) {
    if (!this.radioOf(device)) return { results: [] };
    return {
      results: [
        ['00', 'World'],
        ['AT', 'Austria'],
        ['CH', 'Switzerland'],
        ['DE', 'Germany'],
        ['FR', 'France'],
        ['GB', 'United Kingdom'],
        ['IT', 'Italy'],
        ['JP', 'Japan'],
        ['NL', 'Netherlands'],
        ['US', 'United States'],
      ].map(([iso3166, country]) => ({ code: iso3166, iso3166, country, active: iso3166 === 'AT' })),
    };
  }

  private wifiIfaces() {
    const radios = this.config('wireless').filter((s) => s.type === 'wifi-device');
    const out: { section: MockSection; ifname: string; radio: string }[] = [];
    radios.forEach((r, ri) => {
      if (r.options.disabled === '1') return;
      this.config('wireless')
        .filter((s) => s.type === 'wifi-iface' && s.options.device === r.name && s.options.disabled !== '1')
        .forEach((s, i) =>
          out.push({ section: s, ifname: `phy${ri}-${s.options.mode === 'sta' ? 'sta' : 'ap'}${i}`, radio: r.name }),
        );
    });
    return out;
  }

  private wanDevice() {
    return String(
      this.config('network').find((s) => s.type === 'interface' && s.name === 'wan')?.options.device ?? 'wan',
    );
  }

  // Simulated hardware follows the configuration, so an imported router backup shows its own ports.
  private physicalPorts() {
    const net = this.config('network');
    const bridgePorts = net.filter((s) => s.type === 'device').flatMap((s) => [s.options.ports ?? []].flat());
    const ifaceDevices = net.filter((s) => s.type === 'interface').map((s) => String(s.options.device ?? ''));
    // A VLAN device such as eth0.1 implies its parent port (swconfig targets have only eth0/eth1).
    return [...new Set([...bridgePorts, ...ifaceDevices].map((d) => d.split('.')[0] ?? ''))].filter(
      (d) => d && d !== 'lo' && !d.startsWith('br-'),
    );
  }

  private deviceNames() {
    const net = this.config('network');
    const bridges = net
      .filter((s) => s.type === 'device' && s.options.type === 'bridge')
      .map((s) => String(s.options.name));
    const vlans = [
      ...net.filter((s) => s.type === 'interface').map((s) => String(s.options.device ?? '')),
      ...net.filter((s) => s.type === 'device').flatMap((s) => [s.options.ports ?? []].flat()),
    ].filter((d) => d.includes('.'));
    return [
      ...new Set(['lo', ...this.physicalPorts(), ...bridges, ...vlans, ...this.wifiIfaces().map((w) => w.ifname)]),
    ];
  }

  deviceStatus() {
    this.tick();
    const out: Record<string, unknown> = {};
    const bridges = this.config('network').filter((s) => s.type === 'device' && s.options.type === 'bridge');
    for (const dev of this.deviceNames()) {
      const c = this.counters.get(dev) ?? { rx: 0, tx: 0, rxp: 0, txp: 0 };
      const br = bridges.find((b) => b.options.name === dev);
      const wired = clients.filter((x) => x.port === dev);
      const portsUp = wired.length === 0 || wired.some((x) => x.online);
      const physical = this.physicalPorts().includes(dev);
      const wifiBridged = this.wifiIfaces()
        .filter((w) => {
          const net = w.section.options.network;
          return (Array.isArray(net) ? net : [net]).includes('lan');
        })
        .map((w) => w.ifname);
      const members = br
        ? [
            ...(Array.isArray(br.options.ports) ? br.options.ports : [String(br.options.ports ?? '')]).filter(Boolean),
            ...(dev === 'br-lan' ? wifiBridged : []),
          ]
        : undefined;
      out[dev] = {
        external: false,
        present: true,
        type: br ? 'bridge' : dev === 'lo' ? 'loopback' : 'Network device',
        up: true,
        carrier: portsUp,
        mtu: 1500,
        macaddr:
          dev === 'lo'
            ? '00:00:00:00:00:00'
            : `94:83:c4:12:${(dev.length * 17).toString(16).padStart(2, '0')}:${(dev.charCodeAt(dev.length - 1) % 255).toString(16).padStart(2, '0')}`,
        speed: physical ? (portsUp ? '1000F' : '-1F') : undefined,
        ...(physical
          ? {
              'link-supported': ['10baseT-H', '10baseT-F', '100baseT-H', '100baseT-F', '1000baseT-F'],
              autoneg: true,
              txqueuelen: 1000,
              ipv6: true,
              promisc: false,
              multicast: true,
            }
          : {}),
        'bridge-members': members,
        statistics: {
          rx_bytes: Math.round(c.rx),
          tx_bytes: Math.round(c.tx),
          rx_packets: Math.round(c.rxp),
          tx_packets: Math.round(c.txp),
          rx_errors: 0,
          tx_errors: 0,
          rx_dropped: dev === this.wanDevice() ? 12 : 0,
          tx_dropped: 0,
          multicast: 0,
          collisions: 0,
        },
      };
    }
    return out;
  }

  interfaceDump() {
    const net = this.config('network');
    const wifi = this.wifiIfaces();
    const interfaces = net
      .filter((s) => s.type === 'interface')
      .map((s) => {
        const o = s.options;
        const proto = String(o.proto ?? 'none');
        const ppp = ['ppp', 'pppoe', 'pppoa'].includes(proto);
        const installed = proto === 'none' || proto in this.hw.protoHandlers;
        // pppd reports a failed login when no credentials are configured.
        const authFailed = ppp && !o.username;
        const up = o.disabled !== '1' && installed && !authFailed;
        const wifiDev = wifi.find((w) => w.section.options.network === s.name)?.ifname;
        const device = String(o.device ?? wifiDev ?? '');
        const ipv4: { address: string; mask: number }[] = [];
        const ipv6: { address: string; mask: number }[] = [];
        const route: Record<string, unknown>[] = [];
        let dns: string[] = [];
        const data: Record<string, unknown> = {};
        if (up && proto === 'static') {
          for (const a of Array.isArray(o.ipaddr) ? o.ipaddr : o.ipaddr ? [o.ipaddr] : []) {
            const [ip, pfx] = a.split('/');
            ipv4.push({ address: ip ?? '', mask: pfx ? Number(pfx) : maskBits(String(o.netmask ?? '255.255.255.0')) });
          }
          if (o.gateway) route.push({ target: '0.0.0.0', mask: 0, nexthop: o.gateway, source: '0.0.0.0/0' });
        }
        if (up && proto === 'dhcp') {
          ipv4.push({ address: '203.0.113.57', mask: 24 });
          route.push({ target: '0.0.0.0', mask: 0, nexthop: '203.0.113.1', source: '203.0.113.57/32' });
          dns = ['1.1.1.1', '9.9.9.9'];
          data.leasetime = 86400;
        }
        if (up && ppp) {
          ipv4.push({ address: '198.51.100.23', mask: 32 });
          route.push({ target: '0.0.0.0', mask: 0, nexthop: '198.51.100.1', source: '198.51.100.23/32' });
          dns = ['198.51.100.53'];
        }
        if (up && proto === 'dhcpv6') {
          ipv6.push({ address: '2001:db8:1234::57', mask: 128 });
          route.push({ target: '::', mask: 0, nexthop: 'fe80::1', source: '2001:db8:5678::/56' });
          dns = ['2606:4700:4700::1111'];
        }
        return {
          interface: s.name,
          up,
          pending: false,
          available: true,
          autostart: o.auto !== '0',
          dynamic: false,
          uptime: up ? Math.floor((Date.now() - (this.ifaceUp.get(s.name) ?? Date.now())) / 1000) : undefined,
          l3_device: up ? (s.name === 'loopback' ? 'lo' : ppp ? `${proto}-${s.name}` : device) : undefined,
          proto,
          device,
          'ipv4-address': ipv4,
          'ipv6-address': ipv6,
          'ipv6-prefix': proto === 'dhcpv6' && up ? [{ address: '2001:db8:5678::', mask: 56, class: s.name }] : [],
          'ipv6-prefix-assignment':
            s.name === 'lan' && up
              ? [{ address: '2001:db8:5678::', mask: 60, 'local-address': { address: '2001:db8:5678::1', mask: 60 } }]
              : [],
          route,
          'dns-server': dns,
          'dns-search': [],
          ...(authFailed && o.disabled !== '1' ? { errors: [{ subsystem: 'pppd', code: 'AUTH_FAILED' }] } : {}),
          data,
        };
      });
    // A PPP uplink with IPv6 enabled ("auto") spawns a dynamic DHCPv6 interface named <iface>_6.
    const dynamic = interfaces
      .filter((i) => i.up && ['ppp', 'pppoe', 'pppoa'].includes(i.proto))
      .filter((i) => net.find((s) => s.name === i.interface)?.options.ipv6 !== '0')
      .map((i) => ({
        ...i,
        interface: `${i.interface}_6`,
        proto: 'dhcpv6',
        dynamic: true,
        'ipv4-address': [],
        'ipv6-address': [{ address: '2001:db8:9abc::23', mask: 128 }],
        'ipv6-prefix': [{ address: '2001:db8:9a00::', mask: 56, class: `${i.interface}_6` }],
        'ipv6-prefix-assignment': [],
        route: [{ target: '::', mask: 0, nexthop: 'fe80::1', source: '2001:db8:9a00::/56' }],
        'dns-server': ['2001:db8:9abc::53'],
        errors: undefined,
      }));
    return { interface: [...interfaces, ...dynamic] };
  }

  private subnetOf(netName: string) {
    const iface = this.config('network').find((s) => s.type === 'interface' && s.name === netName);
    const ip =
      String(
        (Array.isArray(iface?.options.ipaddr) ? iface.options.ipaddr[0] : iface?.options.ipaddr) ?? '192.168.1.1',
      ).split('/')[0] ?? '';
    return ip.split('.').slice(0, 3).join('.');
  }

  clientIp(c: Client, idx: number) {
    const host = this.config('dhcp').find(
      (s) => s.type === 'host' && [s.options.mac].flat().some((m) => String(m).toLowerCase() === c.mac),
    );
    if (host?.options.ip) return String(host.options.ip);
    const isGuest = c.wifi === 'guest_radio0';
    const pool = this.config('dhcp').find(
      (s) => s.type === 'dhcp' && s.options.interface === (isGuest ? 'guest' : 'lan'),
    );
    return `${this.subnetOf(isGuest ? 'guest' : 'lan')}.${Number(pool?.options.start ?? 100) + ((idx * 7) % Number(pool?.options.limit ?? 150))}`;
  }

  leaseFile() {
    const now = Math.floor(this.now / 1000);
    return (
      clients
        .map(
          (c, i) =>
            `${now + 3600 * ((i % 11) + 1) + i * 97} ${c.mac} ${this.clientIp(c, i)} ${c.host || '*'} 01:${c.mac}`,
        )
        .join('\n') + '\n'
    );
  }

  arp() {
    const rows = clients.flatMap((c, i) =>
      c.online
        ? [
            `${this.clientIp(c, i).padEnd(17)}0x1         0x2         ${c.mac}     *        ${c.wifi === 'guest_radio0' ? 'phy0-ap1' : 'br-lan'}`,
          ]
        : [],
    );
    return `IP address       HW type     Flags       HW address            Mask     Device\n${rows.join('\n')}\n203.0.113.1      0x1         0x2         00:00:5e:00:01:01     *        wan\n`;
  }

  iwinfoDevices() {
    return { devices: this.wifiIfaces().map((w) => w.ifname) };
  }

  // A radio without a running interface still reports its hardware data, as iwinfo does through the phy.
  iwinfoInfo(device: string) {
    // Like nl80211 iwinfo, a radio name resolves to the first interface running on that radio.
    const w = this.wifiIfaces().find((x) => x.ifname === device || x.radio === device);
    const radioName = w?.radio ?? (this.radioHw(device) ? device : undefined);
    if (!radioName) return undefined;
    const radio = this.config('wireless').find((s) => s.name === radioName);
    const hw = this.radioHw(radioName);
    const band = String(radio?.options.band ?? (/a/.test(String(radio?.options.hwmode ?? '')) ? '5g' : '2g'));
    const htmode = String(radio?.options.htmode ?? '');
    const mhz = widthOf(htmode);
    const channel = Number(
      radio?.options.channel === 'auto' || radio?.options.channel === undefined
        ? band === '5g'
          ? 36
          : 1
        : radio.options.channel,
    );
    const radioInfo = {
      phy: hw?.phy ?? radioName.replace('radio', 'phy'),
      country: radio?.options.country ?? '00',
      channel,
      center_chan1: centerChannel(channel, band, mhz),
      frequency: band === '5g' ? 5000 + channel * 5 : 2407 + channel * 5,
      txpower: Number(radio?.options.txpower ?? hw?.maxTxpower ?? 20),
      txpower_offset: 0,
      noise: -92,
      htmodes: hw?.htmodes ?? [],
      hwmodes: hw?.hwmodes ?? [],
      hwmodes_text: (hw?.hwmodes ?? []).join('/'),
      hardware: { name: hw?.hardware ?? 'Generic MAC80211', id: [0x168c, 0x003c, 0x168c, 0x3223] },
      htmode,
    };
    if (!w) return { ...radioInfo, mode: 'Unknown', bssid: '00:00:00:00:00:00' };
    const mode = String(w.section.options.mode ?? 'ap');
    const sta = mode === 'sta';
    return {
      ...radioInfo,
      ssid: w.section.options.ssid ?? w.section.options.mesh_id,
      bssid: sta ? '3c:a6:2f:11:22:33' : `94:83:C4:12:3${w.ifname.length}:A${w.ifname.at(-1)}`,
      mode: { ap: 'Master', sta: 'Client', adhoc: 'Ad-Hoc', mesh: 'Mesh Point', monitor: 'Monitor' }[mode] ?? mode,
      quality: sta ? 38 : 70,
      quality_max: 70,
      signal: sta ? -72 + Math.round(Math.random() * 4) : -40,
      bitrate: Math.round((band === '5g' ? 1_200_000 : 286_800) * (mhz / (band === '5g' ? 80 : 40))),
      encryption: encryptionInfo(String(w.section.options.encryption ?? 'none')),
    };
  }

  private wifiBanned = new Map<string, number>();
  private wpsActive = new Set<string>();

  assoclist(device: string) {
    const w = this.wifiIfaces().find((x) => x.ifname === device);
    if (!w) return { results: [] };
    const hw = this.radioHw(w.radio);
    const htmode = String(this.config('wireless').find((s) => s.name === w.radio)?.options.htmode ?? 'HT20');
    const mhz = widthOf(htmode);
    const gen = htmode.startsWith('HE')
      ? { he: true, nss: 2, he_gi: 0, he_dcm: 0 }
      : htmode.startsWith('VHT')
        ? { vht: true, nss: 2, short_gi: true }
        : { ht: true, short_gi: true };
    const rate = (r: number) => Math.round(r * (mhz / 80));
    return {
      results: clients
        .filter((c) => c.online && c.wifi === w.section.name && (this.wifiBanned.get(c.mac) ?? 0) < Date.now())
        .map((c, i) => ({
          mac: c.mac.toUpperCase(),
          signal: -45 - ((c.mac.charCodeAt(16) + i * 7) % 35) + Math.round(Math.random() * 3),
          noise: -92,
          inactive: 200 + i * 40,
          connected_time: 3600 + i * 1200,
          thr: 400_000,
          rx: { rate: rate(866_700), mhz, mcs: 9, ...gen },
          tx: {
            rate: rate(hw?.hwmodes.includes('ax') ? 1_200_900 : 866_700),
            mhz,
            mcs: hw?.hwmodes.includes('ax') ? 11 : 9,
            ...gen,
          },
        })),
    };
  }

  scan(device: string) {
    const radio = this.radioOf(device);
    const band = String(this.config('wireless').find((s) => s.name === radio)?.options.band ?? '2g');
    return { results: radio ? scanResults(band) : [] };
  }

  // hostapd.<ifname> exists only for running access points.
  hostapd(ifname: string, method: string, args: Record<string, unknown>) {
    const w = this.wifiIfaces().find((x) => x.ifname === ifname && (x.section.options.mode ?? 'ap') === 'ap');
    if (!w) return undefined;
    const enc = String(w.section.options.encryption ?? 'none');
    switch (method) {
      case 'get_clients':
        return {
          freq: 0,
          clients: Object.fromEntries(
            this.assoclist(ifname).results.map((a) => [
              a.mac.toLowerCase(),
              { auth: true, assoc: true, authorized: true, security: clientSecurity(enc) },
            ]),
          ),
        };
      case 'del_client': {
        const mac = (typeof args.addr === 'string' ? args.addr : '').toLowerCase();
        this.wifiBanned.set(mac, Date.now() + Number(args.ban_time ?? 0));
        this.log(
          'daemon.info',
          'hostapd',
          `${ifname}: STA ${mac} IEEE 802.11: deauthenticated due to local deauth request`,
        );
        return {};
      }
      case 'wps_status':
        return { pbc_status: this.wpsActive.has(ifname) ? 'Active' : 'Disabled', last_wps_result: 'None' };
      case 'wps_start':
        this.wpsActive.add(ifname);
        setTimeout(() => this.wpsActive.delete(ifname), 120_000);
        return {};
      case 'wps_cancel':
        this.wpsActive.delete(ifname);
        return {};
    }
    return null;
  }

  wirelessStatus() {
    const cfg = this.config('wireless');
    const wifi = this.wifiIfaces();
    return Object.fromEntries(
      cfg
        .filter((s) => s.type === 'wifi-device')
        .map((r) => [
          r.name,
          {
            up: r.options.disabled !== '1',
            pending: false,
            autostart: true,
            disabled: r.options.disabled === '1',
            retry_setup_failed: false,
            config: r.options,
            interfaces: wifi
              .filter((w) => w.radio === r.name)
              .map((w) => ({ section: w.section.name, ifname: w.ifname, config: w.section.options })),
          },
        ]),
    );
  }

  // odhcpd serves DHCPv4 only with maindhcp; older odhcpd reports the MAC as bare hex.
  ipv4leases() {
    const odhcpd = this.config('dhcp').find((s) => s.type === 'odhcpd');
    if (odhcpd?.options.maindhcp !== '1') return { device: {} };
    return {
      device: {
        'br-lan': {
          leases: clients
            .map((c, i) => ({ c, i }))
            .filter(({ c }) => c.online && !c.wifi?.startsWith('guest') && !this.forgottenLeases.has(c.mac))
            .map(({ c, i }) => ({
              mac: c.mac.replace(/:/g, ''),
              hostname: c.host,
              'accept-reconf': i % 2 === 0,
              flags: ['bound'],
              address: this.clientIp(c, i),
              valid: 43200 - i * 600,
            })),
        },
      },
    };
  }

  removeLease(kind: 4 | 6, key: string) {
    this.forgottenLeases.add(key);
    this.log('daemon.info', 'odhcpd[1830]', `Removed DHCPv${kind} lease ${key}`);
  }

  ipv6leases() {
    return {
      device: {
        'br-lan': {
          leases: clients
            .filter((c) => c.online && !c.wifi?.startsWith('guest'))
            .slice(0, 4)
            .filter((c) => !this.forgottenLeases.has(`000100012b3c4d5e${c.mac.replace(/:/g, '')}`))
            .map((c, i) => ({
              duid: `000100012b3c4d5e${c.mac.replace(/:/g, '')}`,
              iaid: 1000 + i,
              hostname: c.host,
              'accept-reconf': i === 0,
              // Newer odhcpd reports a lease type, which its remove_active_lease6 takes back.
              ...(this.hw.id === 'flint2' ? { type: 'dhcpv6' } : {}),
              assigned: 0x100 + i,
              flags: ['bound'],
              'ipv6-addr': [
                {
                  address: `2001:db8:5678::${(0x100 + i).toString(16)}`,
                  'preferred-lifetime': 3600,
                  'valid-lifetime': 7200,
                },
              ],
              ...(i === 1
                ? {
                    'ipv6-prefix': [
                      {
                        address: '2001:db8:5678:ff00::',
                        'prefix-length': 60,
                        'preferred-lifetime': 3600,
                        'valid-lifetime': 7200,
                      },
                    ],
                  }
                : {}),
              valid: 7200 - i * 300,
            })),
        },
      },
    };
  }

  top() {
    const procs: [number, number, string, string, number, string][] = [
      [1, 0, 'root', 'S', 1688, '/sbin/procd'],
      [512, 1, 'root', 'S', 1340, '/sbin/ubusd'],
      [513, 1, 'root', 'S', 892, '/sbin/askfirst /usr/libexec/login.sh'],
      [790, 1, 'root', 'S', 1300, '/sbin/urngd'],
      [1105, 1, 'logd', 'S', 1468, '/sbin/logd -S 128'],
      [1180, 1, 'root', 'S', 2900, '/sbin/rpcd -s /var/run/ubus/ubus.sock -t 30'],
      [1520, 1, 'root', 'S', 1140, '/usr/sbin/dropbear -F -P /var/run/dropbear.1.pid -p 22 -K 300 -T 3'],
      [
        1612,
        1,
        'root',
        'S',
        4200,
        '/usr/sbin/uhttpd -f -h /www -r OpenWrt -x /cgi-bin -u /ubus -t 60 -T 30 -k 20 -A 1 -n 3 -N 100 -R -p 0.0.0.0:80',
      ],
      [1700, 1, 'root', 'S', 6400, '/usr/sbin/hostapd -s -g /var/run/hostapd/global'],
      [1755, 1, 'root', 'S', 5200, '/usr/sbin/wpa_supplicant -n -s -g /var/run/wpa_supplicant/global'],
      [1800, 1, 'root', 'S', 2200, '/sbin/netifd'],
      [1830, 1, 'root', 'S', 1500, '/usr/sbin/odhcpd'],
      [1902, 1, 'root', 'S', 1100, '/usr/sbin/crond -f -c /etc/crontabs -l 5'],
      [
        2100,
        1,
        'dnsmasq',
        'S',
        2600,
        '/usr/sbin/dnsmasq -C /var/etc/dnsmasq.conf.cfg01411c -k -x /var/run/dnsmasq/dnsmasq.cfg01411c.pid',
      ],
      [
        2250,
        1800,
        'root',
        'S',
        1000,
        'udhcpc -p /var/run/udhcpc-wan.pid -s /lib/netifd/dhcp.script -f -t 0 -i wan -x hostname:OpenWrt',
      ],
      [2251, 1800, 'root', 'S', 1100, 'odhcp6c -s /lib/netifd/dhcpv6.script -P0 -t120 wan'],
      [2400, 1, 'root', 'S', 980, '/usr/sbin/ntpd -n -N -S /usr/sbin/ntpd-hotplug -p 0.openwrt.pool.ntp.org'],
      [5120, 1180, 'root', 'R', 1200, '/bin/busybox top -bn1'],
    ];
    const head =
      'Mem: 188420K used, 335868K free, 1400K shrd, 0K buff, 94208K cached\nCPU:   3% usr   2% sys   0% nic  94% idle   0% io   0% irq   1% sirq\nLoad average: 0.18 0.12 0.09 2/96 5120\n';
    const rows = procs.map(
      ([pid, ppid, user, stat, vsz, cmd]) =>
        `${String(pid).padStart(5)} ${String(ppid).padStart(5)} ${user.padEnd(8)} ${stat.padEnd(4)} ${String(vsz).padStart(5)} ${String(Math.round(vsz / 5120)).padStart(3)}%   0 ${String(pid === 5120 ? 2 : pid % 3 === 0 ? 1 : 0).padStart(3)}% ${cmd}`,
    );
    return `${head}  PID  PPID USER     STAT   VSZ %VSZ CPU %CPU COMMAND\n${rows.join('\n')}\n`;
  }

  // `dmesg -r` prefixes each line with its raw <level>; a few lines carry warning/error levels.
  dmesg(raw = false) {
    const levels: Record<number, number> = { 3: 4, 6: 3 };
    return (
      [
        '[    0.000000] Booting Linux on physical CPU 0x0000000000 [0x410fd034]',
        '[    0.000000] Linux version 6.6.73 (builder@buildhost) (aarch64-openwrt-linux-musl-gcc (OpenWrt GCC 13.3.0 r28427-6df0e3d02a) 13.3.0, GNU ld (GNU Binutils) 2.42) #0 SMP Mon Feb  3 23:09:37 2025',
        '[    0.000000] Machine model: Mock Router MR-1',
        '[    0.000000] Memory: 497664K/524288K available',
        '[    1.208311] mtk_soc_eth 15100000.ethernet eth0: mediatek frame engine at 0xffffffc081780000, irq 103',
        '[    2.411923] mt7530-mdio mdio-bus:1f lan1 (uninitialized): PHY [mt7530-mdio-1f:00] driver [MediaTek MT7531 PHY]',
        '[    9.882412] br-lan: port 1(lan1) entered blocking state',
        '[   10.004512] mt7530-mdio mdio-bus:1f lan1: Link is Up - 1Gbps/Full - flow control rx/tx',
        '[   12.581331] br-lan: port 5(phy0-ap0) entered forwarding state',
        '[   12.932110] IPv6: ADDRCONF(NETDEV_CHANGE): phy1-ap0: link becomes ready',
      ]
        .map((l, n) => (raw ? `<${levels[n] ?? 6}>${l}` : l))
        .join('\n') + '\n'
    );
  }

  routes(v6: boolean) {
    if (v6)
      return 'default from 2001:db8:5678::/56 via fe80::1 dev wan proto static metric 512 pref medium\n2001:db8:5678::/64 dev br-lan proto static metric 1024 pref medium\nfd3c:9a51:7e2b::/64 dev br-lan proto kernel metric 256 pref medium\nfe80::/64 dev br-lan proto kernel metric 256 pref medium\n';
    const lan = this.subnetOf('lan');
    const extra = this.config('network')
      .filter((s) => s.type === 'route' && s.options.target && !s.options.table && s.options.disabled !== '1')
      .map(
        (s) =>
          `${String(s.options.target)}${s.options.netmask ? `/${maskBits(String(s.options.netmask))}` : ''} via ${String(s.options.gateway ?? '0.0.0.0')} dev ${s.options.interface === 'lan' ? 'br-lan' : String(s.options.interface)} proto static${s.options.metric ? ` metric ${String(s.options.metric)}` : ''}`,
      );
    return (
      [
        `default via 203.0.113.1 dev wan proto static src 203.0.113.57`,
        `203.0.113.0/24 dev wan proto kernel scope link src 203.0.113.57`,
        `${lan}.0/24 dev br-lan proto kernel scope link src ${lan}.1`,
        `${this.subnetOf('guest')}.0/24 dev phy0-ap1 proto kernel scope link src ${this.subnetOf('guest')}.1`,
        ...extra,
      ].join('\n') + '\n'
    );
  }

  // `ip [-4|-6] route|neigh|rule show [table all]` in busybox/iproute2 text form.
  ip(params: string[]) {
    const v6 = params.includes('-6');
    const what = params.find((p) => !p.startsWith('-'));
    const lan = this.subnetOf('lan');
    const guest = this.subnetOf('guest');
    if (what === 'neigh') {
      if (v6)
        return `fe80::1 dev wan lladdr 00:00:5e:00:01:01 router REACHABLE\n${clients
          .filter((c) => c.online && !c.wifi)
          .map(
            (c, i) =>
              `fd3c:9a51:7e2b::${(i + 2).toString(16)} dev br-lan lladdr ${c.mac} ${i % 2 ? 'STALE' : 'REACHABLE'}`,
          )
          .join('\n')}\nfe80::3e7c:3fff:fe1a:2201 dev br-lan lladdr 3c:7c:3f:1a:22:01 STALE\n`;
      const rows = clients.flatMap((c, i) =>
        c.online
          ? [
              `${this.clientIp(c, i)} dev ${c.wifi === 'guest_radio0' ? 'phy0-ap1' : 'br-lan'} lladdr ${c.mac} REACHABLE`,
            ]
          : [],
      );
      return `${rows.join('\n')}\n203.0.113.1 dev wan lladdr 00:00:5e:00:01:01 REACHABLE\n${lan}.250 dev br-lan  FAILED\n`;
    }
    const rules = this.config('network').filter(
      (s) => s.type === (v6 ? 'rule6' : 'rule') && s.options.disabled !== '1',
    );
    if (what === 'rule') {
      const custom = rules.map(
        (r, i) =>
          `${String(r.options.priority ?? 1000 + i)}:\tfrom ${String(r.options.src ?? 'all')}${r.options.dest ? ` to ${String(r.options.dest)}` : ''}${r.options.in ? ` iif ${String(r.options.in)}` : ''} ${r.options.action ? String(r.options.action) : `lookup ${String(r.options.lookup ?? 'main')}`}`,
      );
      return `0:\tfrom all lookup local\n${custom.join('\n')}${custom.length ? '\n' : ''}32766:\tfrom all lookup main\n32767:\tfrom all lookup default\n`;
    }
    const main = this.routes(v6);
    if (!params.includes('all')) return main;
    const tables = this.config('network')
      .filter((s) => s.type === (v6 ? 'route6' : 'route') && s.options.table && s.options.disabled !== '1')
      .map(
        (s) =>
          `${String(s.options.type ?? '') && `${String(s.options.type)} `}${String(s.options.target)} via ${String(s.options.gateway ?? (v6 ? '::' : '0.0.0.0'))} dev ${s.options.interface === 'lan' ? 'br-lan' : String(s.options.interface ?? 'wan')} table ${String(s.options.table)} proto static`,
      );
    const local = v6
      ? [
          'local ::1 dev lo table local proto kernel metric 0 pref medium',
          'local fd3c:9a51:7e2b::1 dev br-lan table local proto kernel metric 0 pref medium',
          'anycast fe80:: dev br-lan table local proto kernel metric 0 pref medium',
          'multicast ff00::/8 dev br-lan table local proto kernel metric 256 pref medium',
        ]
      : [
          'local 127.0.0.0/8 dev lo table local proto kernel scope host src 127.0.0.1',
          `local ${lan}.1 dev br-lan table local proto kernel scope host src ${lan}.1`,
          `broadcast ${lan}.255 dev br-lan table local proto kernel scope link src ${lan}.1`,
          `local ${guest}.1 dev phy0-ap1 table local proto kernel scope host src ${guest}.1`,
          'local 203.0.113.57 dev wan table local proto kernel scope host src 203.0.113.57',
        ];
    return `${main}${[...tables, ...local].join('\n')}\n`;
  }

  firewallRuleset() {
    const fw = this.config('firewall');
    const zones = fw.filter((s) => s.type === 'zone');
    const lines = [
      'table inet fw4 {',
      '\tchain input {',
      '\t\ttype filter hook input priority filter; policy drop;',
      '\t\tiif "lo" accept comment "!fw4: Accept traffic from loopback"',
      '\t\tct state vmap { established : accept, related : accept } comment "!fw4: Handle inbound flows"',
    ];
    for (const z of zones)
      lines.push(
        `\t\tiifname { ${[z.options.network]
          .flat()
          .map((n) => `"${String(n)}"`)
          .join(', ')} } jump input_${String(z.options.name)}`,
      );
    lines.push('\t}');
    for (const z of zones) {
      lines.push(`\tchain input_${String(z.options.name)} {`);
      for (const r of fw.filter(
        (s) => s.type === 'rule' && s.options.src === z.options.name && !s.options.dest && s.options.enabled !== '0',
      )) {
        lines.push(
          `\t\t${[r.options.proto].flat().join(',') || 'meta l4proto'}${r.options.dest_port ? ` dport ${String(r.options.dest_port)}` : ''} counter packets ${Math.round(Math.random() * 400)} bytes ${Math.round(Math.random() * 90000)} ${String(r.options.target ?? 'accept').toLowerCase()} comment "!fw4: ${String(r.options.name ?? '')}"`,
        );
      }
      lines.push(`\t\tjump ${String(z.options.input ?? 'drop').toLowerCase()}_from_${String(z.options.name)}`, '\t}');
    }
    lines.push('}');
    return lines.join('\n') + '\n';
  }
}

function maskBits(mask: string) {
  return mask.split('.').reduce((n, o) => n + (Number(o) >>> 0).toString(2).replace(/0/g, '').length, 0);
}
