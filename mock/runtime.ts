// Simulated device state behind the mock ubus API: counters, clients, logs, services and a small virtual filesystem.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { MockSection } from './uci-format.ts';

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

const statePath = (dir: string) => `${dir}/files.json`;

export class Runtime {
  readonly bootedAt = Date.now() - (3 * 86400 + 4 * 3600 + 17 * 60) * 1000;
  private clockOffset = 0;
  private last = Date.now();
  private counters = new Map<string, { rx: number; tx: number; rxp: number; txp: number }>();
  private cpu = { user: 81234, nice: 12, system: 45120, idle: 9_843_210, iowait: 310, irq: 0, softirq: 9821 };
  private logLines: string[] = [];
  private files: Record<string, string>;
  private ifaceUp = new Map<string, number>();

  constructor(
    private dir: string,
    private config: (name: string) => MockSection[],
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
  }

  logread() {
    return this.logLines.join('\n') + '\n';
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
    return {
      kernel: '6.6.73',
      hostname: String(sys?.options.hostname ?? 'OpenWrt'),
      system: 'ARMv8 Processor rev 4',
      model: 'Mock Router MR-1 (simulated)',
      board_name: 'mock,mr-1',
      rootfs_type: 'squashfs',
      release: {
        distribution: 'OpenWrt',
        version: '24.10.0',
        revision: 'r28427-6df0e3d02a',
        target: 'mediatek/filogic',
        description: 'OpenWrt 24.10.0 r28427-6df0e3d02a',
        builddate: '1738624177',
      },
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
    return [...bridgePorts, ...ifaceDevices].filter((d) => d && d !== 'lo' && !d.includes('.') && !d.startsWith('br-'));
  }

  private deviceNames() {
    const net = this.config('network');
    const bridges = net
      .filter((s) => s.type === 'device' && s.options.type === 'bridge')
      .map((s) => String(s.options.name));
    const vlans = net
      .filter((s) => s.type === 'interface')
      .map((s) => String(s.options.device ?? ''))
      .filter((d) => d.includes('.'));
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
        const up = o.disabled !== '1';
        const proto = String(o.proto ?? 'none');
        const wifiDev = wifi.find((w) => w.section.options.network === s.name)?.ifname;
        const device = String(o.device ?? wifiDev ?? '');
        const ipv4: { address: string; mask: number }[] = [];
        const ipv6: { address: string; mask: number }[] = [];
        const route: Record<string, unknown>[] = [];
        let dns: string[] = [];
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
        }
        if (up && proto === 'dhcpv6') {
          ipv6.push({ address: '2001:db8:1234::57', mask: 128 });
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
          l3_device: up ? (s.name === 'loopback' ? 'lo' : device) : undefined,
          proto,
          device,
          'ipv4-address': ipv4,
          'ipv6-address': ipv6,
          'ipv6-prefix': proto === 'dhcpv6' && up ? [{ address: '2001:db8:5678::', mask: 56 }] : [],
          'ipv6-prefix-assignment':
            s.name === 'lan' && up
              ? [{ address: '2001:db8:5678::', mask: 60, 'local-address': { address: '2001:db8:5678::1', mask: 60 } }]
              : [],
          route,
          'dns-server': dns,
          'dns-search': [],
          data: {},
        };
      });
    return { interface: interfaces };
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

  iwinfoInfo(device: string) {
    const w = this.wifiIfaces().find((x) => x.ifname === device);
    if (!w) return undefined;
    const radio = this.config('wireless').find((s) => s.name === w.radio);
    const band = String(radio?.options.band ?? '2g');
    const channel = Number(
      radio?.options.channel === 'auto' ? (band === '5g' ? 36 : 1) : (radio?.options.channel ?? 1),
    );
    return {
      phy: w.radio.replace('radio', 'phy'),
      ssid: w.section.options.ssid,
      bssid: `94:83:C4:12:3${w.ifname.length}:A${w.ifname.at(-1)}`,
      country: radio?.options.country ?? '00',
      mode: 'Master',
      channel,
      center_chan1: channel,
      frequency: band === '5g' ? 5000 + channel * 5 : 2407 + channel * 5,
      txpower: Number(radio?.options.txpower ?? 20),
      quality: 70,
      quality_max: 70,
      signal: -40,
      noise: -92,
      bitrate: band === '5g' ? 1_200_000 : 286_800,
      encryption: {
        enabled: w.section.options.encryption !== 'none',
        description: String(w.section.options.encryption ?? 'none'),
      },
      htmodes: ['HT20', 'HT40', 'VHT20', 'VHT40', 'VHT80', 'HE20', 'HE40', 'HE80'],
      hwmodes: ['b', 'g', 'n', 'ac', 'ax'],
      hwmodes_text: band === '5g' ? '802.11ac/ax/n' : '802.11b/g/n/ax',
      htmode: String(radio?.options.htmode ?? 'HT20'),
    };
  }

  assoclist(device: string) {
    const w = this.wifiIfaces().find((x) => x.ifname === device);
    if (!w) return { results: [] };
    return {
      results: clients
        .filter((c) => c.online && c.wifi === w.section.name)
        .map((c, i) => ({
          mac: c.mac.toUpperCase(),
          signal: -45 - ((c.mac.charCodeAt(16) + i * 7) % 35) + Math.round(Math.random() * 3),
          noise: -92,
          inactive: 200 + i * 40,
          connected_time: 3600 + i * 1200,
          thr: 400_000,
          rx: { rate: 866_700, mcs: 9, '40mhz': false, short_gi: true, he: true },
          tx: { rate: 1_200_900, mcs: 11, '40mhz': false, short_gi: true, he: true },
        })),
    };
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

  ipv6leases() {
    return {
      device: {
        'br-lan': {
          leases: clients
            .filter((c) => c.online && !c.wifi?.startsWith('guest'))
            .slice(0, 4)
            .map((c, i) => ({
              duid: `0001000128${c.mac.replace(/:/g, '')}`,
              iaid: 1000 + i,
              hostname: c.host,
              'accept-reconf': false,
              assigned: 0x100 + i,
              flags: ['bound'],
              'ipv6-addr': [
                {
                  address: `2001:db8:5678::${(0x100 + i).toString(16)}`,
                  'preferred-lifetime': 3600,
                  'valid-lifetime': 7200,
                },
              ],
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

  dmesg() {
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
      ].join('\n') + '\n'
    );
  }

  routes(v6: boolean) {
    if (v6)
      return 'default from 2001:db8:5678::/56 via fe80::1 dev wan proto static metric 512 pref medium\n2001:db8:5678::/64 dev br-lan proto static metric 1024 pref medium\nfd3c:9a51:7e2b::/64 dev br-lan proto kernel metric 256 pref medium\nfe80::/64 dev br-lan proto kernel metric 256 pref medium\n';
    const lan = this.subnetOf('lan');
    const extra = this.config('network')
      .filter((s) => s.type === 'route' && s.options.target)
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
