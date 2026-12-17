// Simulated hardware per MOCK_PROFILE (flint2 or archer-c7), so pages can be checked against an old and a current router.

export interface Freq {
  band: 2 | 5 | 6;
  channel: number;
  mhz: number;
  restricted: boolean;
  flags: string[];
  no_outdoor?: boolean;
}

export interface RadioHw {
  // UCI wifi-device section name, matched by order of the seed's radios.
  phy: string;
  hardware: string;
  hwmodes: string[];
  htmodes: string[];
  freqs: Freq[];
  maxTxpower: number;
}

export interface Led {
  name: string;
  triggers: string[];
  active: string;
  brightness: number;
  max_brightness: number;
  multi_index?: string;
}

export interface Hardware {
  id: string;
  model: string;
  boardName: string;
  system: string;
  kernel: string;
  release: { version: string; revision: string; target: string };
  radios: RadioHw[];
  features: Record<string, unknown>;
  leds: Led[];
  boardJson: unknown;
  // swconfig `help` output and the port part of `show` per switch (the mock adds globals and VLANs from UCI); empty on DSA targets.
  switches: Record<string, { help: string; show: string }>;
  // netifd protocol handlers (`ubus call network get_proto_handlers`); true marks no_device (tunnel) protocols.
  protoHandlers: Record<string, boolean>;
  // OpenWrt UI add-ins installed in /www/ui/addins when the mock starts; the add-in helper changes the set.
  addins: string[];
  // Init scripts that are disabled and not running when the mock starts.
  stoppedServices: string[];
  mtd: string;
  partitions: string;
  // Mutable: the mock's mount and umount change it.
  mounts: string;
  // `block info` output.
  blockInfo: string;
}

const mhz = (band: 2 | 5 | 6, ch: number) =>
  band === 2 ? (ch === 14 ? 2484 : 2407 + ch * 5) : band === 5 ? 5000 + ch * 5 : 5950 + ch * 5;

const freq = (band: 2 | 5 | 6, ch: number, flags: string[] = []): Freq => ({
  band,
  channel: ch,
  mhz: mhz(band, ch),
  restricted: flags.length > 0,
  flags,
  ...(band === 5 && ch >= 36 && ch <= 64 ? { no_outdoor: true } : {}),
});

// EU (AT) regulatory domain: 2.4 GHz 1-13; 5 GHz 36-140 (52+ with DFS radar detection), 149-165 not allowed.
const FREQ_2G = Array.from({ length: 13 }, (_, i) => freq(2, i + 1));
const FREQ_5G = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140]
  .map((ch) => freq(5, ch, ch >= 52 ? ['radar'] : []))
  .concat([149, 153, 157, 161, 165].map((ch) => freq(5, ch, ['no_ir', 'disabled'])));

// The Flint2 profile simulates the full wpad-mbedtls (EAP, WPS, mesh); the Archer C7 profile the default wpad-basic.
const WIFI_FULL = ['11ac', '11ax', '11r', 'acs', 'eap', 'mesh', 'ocv', 'owe', 'sae', 'suiteb192', 'wps'];

const leds = (names: [string, string][], triggers: string[]): Led[] =>
  names.map(([name, active]) => ({ name, triggers, active, brightness: active === 'none' ? 0 : 1, max_brightness: 1 }));

const flint2: Hardware = {
  id: 'flint2',
  model: 'Mock Router MR-1 (simulated)',
  boardName: 'mock,mr-1',
  system: 'ARMv8 Processor rev 4',
  kernel: '6.12.58',
  // 25.12 is the first release with apk instead of opkg.
  release: { version: '25.12.0', revision: 'r32123-0a1b2c3d4e', target: 'mediatek/filogic' },
  radios: [
    {
      phy: 'phy0',
      hardware: 'MediaTek MT7986',
      hwmodes: ['b', 'g', 'n', 'ax'],
      htmodes: ['HT20', 'HT40', 'HE20', 'HE40'],
      freqs: FREQ_2G,
      maxTxpower: 23,
    },
    {
      phy: 'phy1',
      hardware: 'MediaTek MT7986',
      hwmodes: ['a', 'n', 'ac', 'ax'],
      htmodes: ['HT20', 'HT40', 'VHT20', 'VHT40', 'VHT80', 'VHT160', 'HE20', 'HE40', 'HE80', 'HE160'],
      freqs: FREQ_5G,
      maxTxpower: 25,
    },
  ],
  features: {
    firewall4: true,
    apk: true,
    zram: true,
    block: true,
    ipv6: true,
    dropbear: true,
    cabundle: true,
    wifi: true,
    odhcpd_bin: true,
    leds: true,
    sysupgrade: true,
    nft: true,
    offloading: true,
    rrdns: true,
    ping6: true,
    traceroute6: true,
    arpscan: true,
    bonding: true,
    hostapd: WIFI_FULL,
    wpasupplicant: WIFI_FULL,
    dnsmasq:
      'IPv6 GNU-getopt no-DBus UBus no-i18n no-IDN DHCP DHCPv6 no-Lua TFTP no-conntrack no-ipset no-nftset auth no-cryptohash no-DNSSEC no-ID loop-detect inotify dumpfile',
    odhcpd: 'ext-cer-id dhcpv4 no-ubus',
  },
  leds: leds(
    [
      ['white:system', 'default-on'],
      ['green:wan', 'netdev'],
      ['blue:run', 'none'],
    ],
    [
      'none',
      'timer',
      'default-on',
      'heartbeat',
      'netdev',
      'phy0rx',
      'phy0tx',
      'phy0tpt',
      'phy1rx',
      'phy1tx',
      'phy1tpt',
    ],
  ),
  boardJson: {
    model: { id: 'mock,mr-1', name: 'Mock Router MR-1 (simulated)' },
    network: {
      lan: { ports: ['lan1', 'lan2', 'lan3', 'lan4', 'lan5'], protocol: 'static' },
      wan: { device: 'eth1', protocol: 'dhcp' },
    },
  },
  switches: {},
  protoHandlers: {
    static: false,
    dhcp: false,
    dhcpv6: false,
    pppoe: false,
    ppp: false,
    '6in4': true,
    '6rd': true,
    '6to4': true,
    dslite: true,
    map: true,
    '464xlat': true,
    wireguard: true,
    openvpn: true,
    // uqmi for the simulated USB LTE modem (see devNodes in ubus.ts).
    qmi: true,
  },
  addins: ['modems', 'openvpn'],
  stoppedServices: [],
  mtd: 'dev:    size   erasesize  name\n',
  partitions:
    'major minor  #blocks  name\n\n 179        0    7634944 mmcblk0\n 179        1        512 mmcblk0p1\n 179        2        512 mmcblk0p2\n 179        3       4096 mmcblk0p3\n 179        4      32768 mmcblk0p4\n 179        5     524288 mmcblk0p5\n 179        6    7069695 mmcblk0p6\n   8        0   30031872 sda\n   8        1   30030848 sda1\n',
  mounts:
    '/dev/root /rom squashfs ro,relatime,errors=continue 0 0\nproc /proc proc rw,nosuid,nodev,noexec,noatime 0 0\nsysfs /sys sysfs rw,nosuid,nodev,noexec,noatime 0 0\ntmpfs /tmp tmpfs rw,nosuid,nodev,noatime 0 0\n/dev/loop0 /overlay f2fs rw,lazytime,noatime 0 0\noverlayfs:/overlay / overlay rw,noatime,lowerdir=/,upperdir=/overlay/upper,workdir=/overlay/work 0 0\ntmpfs /dev tmpfs rw,nosuid,noexec,noatime,size=512k,mode=755 0 0\n',
  blockInfo:
    '/dev/mmcblk0p5: UUID="1c5d3f4a-squash" VERSION="4.0" MOUNT="/rom" TYPE="squashfs"\n/dev/loop0: UUID="3b2e4c1d-8f6a-4e2b-9c1d-5a7b3e2f1c0d" LABEL="rootfs_data" VERSION="1.15" MOUNT="/overlay" TYPE="f2fs"\n/dev/sda1: UUID="6b2f1c3e-8d4a-4f7b-9e21-0c5a7d3b1f88" LABEL="usbstick" VERSION="1.0" TYPE="ext4"\n',
};

const C7_SWITCH_HELP = `switch0: switch0(Atheros AR8327), ports: 7 (cpu @ 0), vlans: 128
     --switch
	Attribute 1 (int): enable_jumbo (Enable Jumbo frames)
	Attribute 2 (int): max_length (Maximum packet length)
	Attribute 3 (int): enable_vlan (Enable VLAN mode)
	Attribute 4 (int): enable_mirror_rx (Enable mirroring of RX packets)
	Attribute 5 (int): enable_mirror_tx (Enable mirroring of TX packets)
	Attribute 6 (int): mirror_monitor_port (Mirror monitor port)
	Attribute 7 (int): mirror_source_port (Mirror source port)
	Attribute 8 (int): arl_age_time (ARL age time (secs))
	Attribute 9 (string): arl_table (Get ARL table)
	Attribute 10 (none): flush_arl_table (Flush ARL table)
	Attribute 11 (int): igmp_snooping (Enable IGMP Snooping)
	Attribute 12 (int): igmp_v3 (Enable IGMPv3 support)
	Attribute 13 (none): reset (Reset the switch)
	Attribute 14 (none): apply (Activate changes in the hardware)
     --vlan
	Attribute 1 (int): vid (VLAN ID (0-4094))
	Attribute 2 (ports): ports (VLAN port mapping)
     --port
	Attribute 1 (none): reset_mib (Reset single port MIB counters)
	Attribute 2 (string): mib (Get port's MIB counters)
	Attribute 3 (int): enable_eee (Enable EEE PHY sleep mode)
	Attribute 4 (none): flush_arl_table (Flush port's ARL table entries)
	Attribute 5 (int): igmp_snooping (Enable port's IGMP Snooping)
	Attribute 6 (int): vlan_prio (Port VLAN default priority (VLAN PCP) (0-7))
	Attribute 7 (int): pvid (Primary VLAN ID)
	Attribute 8 (string): link (Get port link information)
`;

// ar8327 prints the MIB counters as an unindented block ending in a blank line.
const c7Mib = (n: number) =>
  `Port ${n} MIB counters\nRxBroad     : ${40 + n * 7}\nRxPause     : 0\nRxMulti     : ${120 + n * 3}\nRxFcsErr    : 0\nRxGoodByte  : ${n * 104857 + 2048}\nTxBroad     : ${12 + n}\nTxPause     : 0\nTxMulti     : ${30 + n}\nTxByte      : ${n * 52428 + 1024}\nTxLateCol   : 0\n\n`;

const c7Port = (n: number, up: boolean, speed = 1000) =>
  `Port ${n}:\n\tmib: ${c7Mib(n)}\tenable_eee: 0\n\tigmp_snooping: 0\n\tvlan_prio: 0\n\tpvid: ${n === 1 ? 2 : 1}\n\tlink: port:${n} link:${up ? `up speed:${speed}baseT full-duplex auto` : 'down'}\n`;

const archerC7: Hardware = {
  id: 'archer-c7',
  model: 'TP-Link Archer C7 v2 (simulated)',
  boardName: 'tplink,archer-c7-v2',
  system: 'Qualcomm Atheros QCA9558 ver 1 rev 0',
  kernel: '6.6.73',
  release: { version: '24.10.0', revision: 'r28427-6df0e3d02a', target: 'ath79/generic' },
  radios: [
    {
      phy: 'phy0',
      hardware: 'Qualcomm Atheros QCA988X',
      hwmodes: ['a', 'n', 'ac'],
      htmodes: ['HT20', 'HT40', 'VHT20', 'VHT40', 'VHT80'],
      freqs: FREQ_5G,
      maxTxpower: 23,
    },
    {
      phy: 'phy1',
      hardware: 'Qualcomm Atheros QCA9558',
      hwmodes: ['b', 'g', 'n'],
      htmodes: ['HT20', 'HT40'],
      freqs: FREQ_2G,
      maxTxpower: 20,
    },
  ],
  features: {
    firewall4: true,
    opkg: true,
    swconfig: true,
    block: true,
    ipv6: true,
    dropbear: true,
    cabundle: true,
    wifi: true,
    odhcpd_bin: true,
    leds: true,
    sysupgrade: true,
    nft: true,
    // iptables-zz-legacy left over from an old package, so the firewall status warns about legacy rules.
    iptables: true,
    offloading: true,
    rrdns: true,
    ping6: true,
    hostapd: ['11ac', '11r', 'acs', 'ocv', 'owe', 'sae'],
    wpasupplicant: ['11ac', '11r', 'acs', 'ocv', 'owe', 'sae'],
    dnsmasq:
      'IPv6 GNU-getopt no-DBus UBus no-i18n no-IDN DHCP DHCPv6 no-Lua TFTP no-conntrack no-ipset no-nftset auth no-cryptohash no-DNSSEC no-ID loop-detect inotify dumpfile',
    odhcpd: 'ext-cer-id dhcpv4 no-ubus',
  },
  leds: leds(
    [
      ['tp-link:green:system', 'default-on'],
      ['tp-link:green:qss', 'none'],
      ['tp-link:green:usb1', 'usbport'],
      ['tp-link:green:usb2', 'usbport'],
      ['tp-link:green:wlan2g', 'phy1tpt'],
      ['tp-link:green:wlan5g', 'phy0tpt'],
      ['tp-link:green:wan', 'switch0'],
    ],
    [
      'none',
      'switch0',
      'timer',
      'default-on',
      'heartbeat',
      'netdev',
      'usbport',
      'phy0rx',
      'phy0tx',
      'phy0tpt',
      'phy1rx',
      'phy1tx',
      'phy1tpt',
    ],
  ),
  boardJson: {
    model: { id: 'tplink,archer-c7-v2', name: 'TP-Link Archer C7 v2' },
    network: { lan: { device: 'eth0.1', protocol: 'static' }, wan: { device: 'eth1.2', protocol: 'dhcp' } },
    switch: {
      switch0: {
        enable: true,
        reset: true,
        ports: [
          { num: 0, device: 'eth0', need_tag: false, want_untag: false },
          { num: 2, role: 'lan', index: 1 },
          { num: 3, role: 'lan', index: 2 },
          { num: 4, role: 'lan', index: 3 },
          { num: 5, role: 'lan', index: 4 },
          { num: 6, device: 'eth1', need_tag: false, want_untag: false },
          { num: 1, role: 'wan' },
        ],
        roles: [
          { role: 'lan', ports: '2 3 4 5 0t', device: 'eth0.1' },
          { role: 'wan', ports: '1 6t', device: 'eth1.2' },
        ],
      },
    },
  },
  switches: {
    switch0: {
      help: C7_SWITCH_HELP,
      show: [0, 1, 2, 3, 4, 5, 6].map((n) => c7Port(n, n !== 4, n === 5 ? 100 : 1000)).join(''),
    },
  },
  // openvpn-openssl and gre are installed without their add-ins, so the interface editor points to the Add-ins page.
  protoHandlers: { static: false, dhcp: false, dhcpv6: false, pppoe: false, ppp: false, openvpn: true, gre: true },
  addins: [],
  // odhcpd is installed but stopped, so its dhcp ubus object is absent, which LuCI treats as no odhcpd leases.
  stoppedServices: ['odhcpd'],
  mtd: 'dev:    size   erasesize  name\nmtd0: 00020000 00010000 "u-boot"\nmtd1: 00fd0000 00010000 "firmware"\nmtd2: 00285000 00010000 "kernel"\nmtd3: 00d4b000 00010000 "rootfs"\nmtd4: 00a10000 00010000 "rootfs_data"\nmtd5: 00010000 00010000 "art"\n',
  partitions:
    'major minor  #blocks  name\n\n  31        0        128 mtdblock0\n  31        1      16192 mtdblock1\n  31        2       2580 mtdblock2\n  31        3      13612 mtdblock3\n  31        4      10304 mtdblock4\n  31        5         64 mtdblock5\n   8        0   15633408 sda\n   8        1   15108096 sda1\n   8        2     524288 sda2\n',
  mounts:
    '/dev/root /rom squashfs ro,relatime,errors=continue 0 0\nproc /proc proc rw,nosuid,nodev,noexec,noatime 0 0\nsysfs /sys sysfs rw,nosuid,nodev,noexec,noatime 0 0\ntmpfs /tmp tmpfs rw,nosuid,nodev,noatime 0 0\n/dev/mtdblock4 /overlay jffs2 rw,noatime 0 0\noverlayfs:/overlay / overlay rw,noatime,lowerdir=/,upperdir=/overlay/upper,workdir=/overlay/work 0 0\ntmpfs /dev tmpfs rw,nosuid,noexec,noatime,size=512k,mode=755 0 0\n/dev/sda1 /mnt/sda1 ext4 rw,relatime 0 0\n',
  blockInfo:
    '/dev/mtdblock3: UUID="9e1c-squash" VERSION="4.0" MOUNT="/rom" TYPE="squashfs"\n/dev/mtdblock4: MOUNT="/overlay" TYPE="jffs2"\n/dev/sda1: UUID="6b2f1c3e-8d4a-4f7b-9e21-0c5a7d3b1f88" LABEL="usbdisk" VERSION="1.0" MOUNT="/mnt/sda1" TYPE="ext4"\n/dev/sda2: UUID="a1b2c3d4-swap-4e5f-8a9b-0c1d2e3f4a5b" VERSION="1" TYPE="swap"\n',
};

export const PROFILES: Record<string, Hardware> = { flint2, 'archer-c7': archerC7 };

export function hardware(id = process.env.MOCK_PROFILE ?? 'flint2'): Hardware {
  const hw = PROFILES[id];
  if (!hw) throw new Error(`Unknown MOCK_PROFILE "${id}"; use one of: ${Object.keys(PROFILES).join(', ')}`);
  return hw;
}
