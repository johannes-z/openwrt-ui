// Mock of the ubus objects the UI uses, with rpcd's result conventions: [status] or [status, data].
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADDIN_HELPER } from '../src/addins/catalog.ts';
import { readBackup } from './backup.ts';
import { HELPERS, iptablesList, iptablesSave, nftRuleset } from './firewall.ts';
import { type Runtime, services } from './runtime.ts';
import {
  apkExec,
  blockExec,
  catFile,
  listBackup,
  listDir,
  opkgExec,
  seedFiles,
  systemFile,
  sysupgradeTest,
  tarList,
  umount,
  validateImage,
} from './system.ts';
import type { MockSection } from './uci-format.ts';
import { INVALID_ARGUMENT, NOT_FOUND, UbusError, type UciStore } from './uci-store.ts';

type Args = Record<string, unknown>;
export interface Ctx {
  uci: UciStore;
  rt: Runtime;
  uploads: Map<string, Buffer>;
}
type Handler = (args: Args, ctx: Ctx & { sid: string }) => unknown;

const NULL_SID = '00000000000000000000000000000000';
// rpcd's default when session.login is called without a timeout.
const SESSION_TIMEOUT = 300;
const sessions = new Map<string, { seen: number; timeout: number; canWrite: boolean }>();

// Stand-in for the router's crypt() hash from `uhttpd -m`; only the mock ever checks it.
export const mockHash = (password: string) =>
  `$1$mock$${createHash('sha256').update(password).digest('base64url').slice(0, 22)}`;

const WRITE_METHODS = new Set([
  'uci.set',
  'uci.add',
  'uci.delete',
  'uci.rename',
  'uci.order',
  'uci.revert',
  'uci.commit',
  'uci.apply',
  'uci.confirm',
  'system.reboot',
  'rc.init',
  'file.write',
  'file.remove',
  'system.validate_firmware_image',
  'owui.setPassword',
  'owui.hashPassword',
  'dhcp.remove_active_lease4',
  'dhcp.remove_active_lease6',
  'file.remove',
]);
const WRITE_COMMANDS = [
  '/usr/bin/arp-scan',
  '/bin/kill',
  '/bin/date',
  '/sbin/sysupgrade',
  '/sbin/firstboot',
  '/usr/bin/apk',
  '/bin/opkg',
  '/sbin/wifi',
  ADDIN_HELPER,
];

function isWrite(object: string, method: string, args: Args) {
  if (/^network\.interface\./.test(object)) return true;
  if (/^hostapd\./.test(object)) return ['del_client', 'wps_start', 'wps_cancel'].includes(method);
  if (object === 'file' && method === 'exec' && /^\/usr\/sbin\/ip6?tables$/.test(str(args.command)))
    return strs(args.params).includes('-Z');
  if (object === 'file' && method === 'exec') return isWriteCommand(str(args.command), strs(args.params));
  return WRITE_METHODS.has(`${object}.${method}`);
}

// Package listings accept arbitrary options, so like every apk/opkg command they are admin-only.
function isWriteCommand(cmd: string, params: string[]) {
  if (cmd === '/sbin/block') return params[0] !== 'info';
  if (cmd === '/bin/umount') return true;
  return WRITE_COMMANDS.includes(cmd);
}

// The configs the read-only role may read, as granted by the router's ACL file.
const VIEW_CONFIGS: string[] = (() => {
  const acl = JSON.parse(readFileSync(join(import.meta.dirname, '../openwrt/files/acl.json'), 'utf8')) as {
    'openwrt-ui-view'?: { read?: { uci?: string[] } };
  };
  return acl['openwrt-ui-view']?.read?.uci ?? [];
})();

// Mirrors rpcd: a session may write when its login's write list grants the openwrt-ui group (or everything).
export function sessionCanWrite(sid: string) {
  return sessions.get(sid)?.canWrite === true;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const out = (stdout: string, code = 0, stderr = '') => ({ code, stdout, stderr });

// Files the UI edits directly; everything else in a backup (host keys, shadow, …) has no mock counterpart.
const RESTORED_FILES = ['etc/rc.local', 'etc/crontabs/root', 'etc/dropbear/authorized_keys'];

function restore(archive: Buffer, uci: UciStore, rt: Runtime) {
  let files: Map<string, Buffer>;
  try {
    files = readBackup(archive);
  } catch (e) {
    return out('', 1, `Invalid backup archive: ${e instanceof Error ? e.message : String(e)}`);
  }
  const configs = new Map(
    [...files]
      .filter(([n]) => /^etc\/config\/[^/]+$/.test(n))
      .map(([n, d]) => [n.slice('etc/config/'.length), d.toString('utf8')]),
  );
  if (!configs.size) return out('', 1, 'Backup contains no /etc/config files');
  uci.restore(configs);
  for (const f of RESTORED_FILES) {
    const d = files.get(f);
    if (d) rt.writeFile(`/${f}`, d.toString('utf8'));
  }
  rt.log('user.notice', 'sysupgrade', `Restored ${configs.size} config files from backup`);
  return out(`${[...configs.keys()].map((c) => `etc/config/${c}`).join('\n')}\n`);
}

// `swconfig dev <sw> show` as the switch would report it after the applied network config was loaded.
function swconfigShow(name: string, ports: string, network: MockSection[]) {
  const sw = network.find((s) => s.type === 'switch' && (s.options.name ?? s.name) === name);
  const flag = (k: string, d = '0') => String(sw?.options[k] ?? d);
  const vlans = network
    .filter((s) => s.type === 'switch_vlan' && s.options.device === name)
    .map((s) => ({ vid: String(s.options.vid ?? s.options.vlan ?? ''), ports: String(s.options.ports ?? '') }))
    .sort((a, b) => Number(a.vid) - Number(b.vid));
  const globals = `Global attributes:\n\tenable_jumbo: 0\n\tmax_length: ${flag('max_length', '1522')}\n\tenable_vlan: ${flag('enable_vlan')}\n`;
  return `${globals}${ports}${vlans.map((v, i) => `VLAN ${i + 1}:\n\tvid: ${v.vid}\n\tports: ${v.ports} \n`).join('')}`;
}

function exec(cmd: string, params: string[], { rt, uci, uploads }: Ctx): unknown {
  const host = params.find((p) => !p.startsWith('-') && !/^\d+$/.test(p)) ?? '';
  switch (cmd) {
    case '/bin/cat': {
      const p = params[0];
      if (p === '/proc/stat') return out(rt.procStat());
      if (p === '/proc/net/arp') return out(rt.arp());
      if (p?.startsWith('/proc/sys/net/netfilter')) return out(rt.conntrack());
      if (/^\/proc\/sys\/net\/ipv6\/conf\/[^/]+\/mtu$/.test(p ?? '')) return out('1500\n');
      if (/^\/proc\/sys\/net\/ipv6\/conf\/[^/]+\/hop_limit$/.test(p ?? '')) return out('64\n');
      if (p === '/proc/mtd') return out(rt.hw.mtd);
      if (p === '/proc/partitions') return out(rt.hw.partitions);
      if (p === '/proc/mounts') return out(rt.hw.mounts);
      if (p === '/proc/net/nf_conntrack') return out(rt.nfConntrack());
      return catFile(p ?? '', rt) ?? out('', 1, `cat: can't open '${p ?? ''}': No such file or directory`);
    }
    case '/sbin/swconfig': {
      const sw = rt.hw.switches[params[1] ?? ''];
      if (!sw)
        return out(
          '',
          1,
          `Failed to connect to the switch. Use the "list" command to see which switches are available.`,
        );
      return out(params[2] === 'help' ? sw.help : swconfigShow(params[1] ?? '', sw.show, uci.live('network')));
    }
    case '/sbin/logread':
      return out(rt.logread());
    case '/bin/dmesg':
      return out(rt.dmesg(params.includes('-r')));
    case '/bin/df':
      return out(rt.df());
    case '/bin/busybox':
      return out(rt.top());
    case '/bin/kill':
      return out('');
    case '/sbin/ip':
      return out(rt.ip(params));
    case '/sbin/fw4':
      return out(rt.firewallRuleset());
    case '/usr/sbin/nft':
      return out(JSON.stringify(nftRuleset(uci.live('firewall'), (Date.now() - rt.bootedAt) / 1000)));
    case '/usr/sbin/iptables':
    case '/usr/sbin/ip6tables': {
      if (rt.hw.features.iptables !== true) break;
      if (params.includes('-Z')) return out('');
      const table = params[params.indexOf('-t') + 1] ?? 'filter';
      return out(iptablesList(cmd.includes('ip6'), table, (Date.now() - rt.bootedAt) / 1000));
    }
    case '/usr/sbin/iptables-save':
    case '/usr/sbin/ip6tables-save':
      if (rt.hw.features.iptables !== true) break;
      return out(iptablesSave(cmd.includes('ip6')));
    case '/bin/date': {
      const v = params[params.indexOf('-s') + 1];
      if (v) rt.setClock(Date.parse(`${v.replace(' ', 'T')}Z`));
      return out(new Date(rt.now).toUTCString() + '\n');
    }
    case '/bin/ping': {
      if (!host) return out('', 1, 'ping: missing host');
      const lines = [`PING ${host} (93.184.215.14): 56 data bytes`];
      for (let i = 0; i < 4; i++)
        lines.push(`64 bytes from 93.184.215.14: seq=${i} ttl=56 time=${(11 + Math.random() * 4).toFixed(3)} ms`);
      lines.push(
        '',
        `--- ${host} ping statistics ---`,
        '4 packets transmitted, 4 packets received, 0% packet loss',
        'round-trip min/avg/max = 11.204/12.880/14.672 ms',
      );
      return out(lines.join('\n') + '\n');
    }
    case '/bin/ping6':
      return out(
        `PING ${host} (2001:db8:5678::1): 56 data bytes\n${[0, 1, 2, 3, 4].map((i) => `64 bytes from 2001:db8:5678::1: seq=${i} ttl=58 time=${(14 + Math.random() * 3).toFixed(3)} ms`).join('\n')}\n\n--- ${host} ping statistics ---\n5 packets transmitted, 5 packets received, 0% packet loss\n`,
      );
    case '/usr/bin/traceroute6':
      return out(
        `traceroute to ${host} (2001:db8:5678::1), 30 hops max, 72 byte packets\n 1  2001:db8:1::1  3.112 ms\n 2  2001:db8:5678::1  14.870 ms\n`,
      );
    case '/usr/bin/arp-scan': {
      const lines = rt
        .ip(['-4', 'neigh', 'show'])
        .split('\n')
        .map((l) => /^(\S+) dev (\S+) lladdr (\S+)/.exec(l))
        .filter((m) => m?.[2] === params.at(-1))
        .map((m) => `${m?.[1] ?? ''}\t${m?.[3] ?? ''}\t(Unknown)`);
      return out(
        `Interface: ${params.at(-1) ?? ''}, type: EN10MB\nStarting arp-scan 1.10.0 with 256 hosts\n${lines.join('\n')}\n\nEnding arp-scan 1.10.0: 256 hosts scanned. ${lines.length} responded\n`,
      );
    }
    case '/usr/bin/traceroute':
    case '/bin/traceroute': {
      const hops = ['203.0.113.1', '198.51.100.17', '198.51.100.250', '93.184.215.14'];
      return out(
        `traceroute to ${host} (93.184.215.14), 30 hops max, 46 byte packets\n${hops.map((h, i) => ` ${i + 1}  ${h}  ${(2 + i * 3.7).toFixed(3)} ms`).join('\n')}\n`,
      );
    }
    case '/usr/bin/nslookup':
      return out(
        `Server:\t\t127.0.0.1\nAddress:\t127.0.0.1:53\n\nNon-authoritative answer:\nName:\t${host}\nAddress: 93.184.215.14\n`,
      );
    case '/usr/bin/apk':
      return apkExec(params, uploads);
    case '/bin/opkg':
      return opkgExec(params, uploads);
    case '/sbin/block':
      return blockExec(params, rt, uci);
    case '/bin/umount':
      return umount(params[0] ?? '', rt);
    case '/bin/tar':
      return tarList(uploads.get(params.at(-1) ?? ''));
    case '/sbin/sysupgrade': {
      if (params.includes('--list-backup')) return listBackup(uci);
      const file = params.at(-1) ?? '';
      const data = uploads.get(file);
      if (!data) return out('', 1, `Image file '${file}' not found`);
      if (params.includes('-T') || params.includes('--test')) return sysupgradeTest(data);
      if (params.includes('-r') || params.includes('--restore-backup')) return restore(data, uci, rt);
      rt.log('user.notice', 'sysupgrade', `Flashing ${params.at(-1) ?? ''} (simulated, nothing written)`);
      return out('Commencing upgrade. Closing all shell sessions.\n');
    }
    case '/sbin/wifi':
      rt.log('daemon.notice', 'netifd', `Wireless ${params.join(' ')} (simulated)`);
      return out('');
    case '/sbin/firstboot':
      rt.log('user.notice', 'firstboot', 'Factory reset requested (simulated)');
      return out('This will erase all settings and remove any installed packages.\n');
    case ADDIN_HELPER:
      return addinHelper(params, rt);
  }
  return out('', 127, `${cmd}: command not found (not simulated by the mock)`);
}

// The router's add-in helper without the download: every add-in of this repository counts as published.
function addinHelper([action = '', id = '', ...rest]: string[], rt: Runtime) {
  if (rest.length || !/^[a-z0-9-]+$/.test(id)) return out('', 1, 'error: usage: addin install <id> | remove <id>\n');
  if (action === 'install') {
    if (!existsSync(join(import.meta.dirname, '..', 'addins', id, 'src', 'index.ts')))
      return out('', 1, `error: release has no openwrt-ui-addin-${id}.tar.gz\n`);
    rt.addins.add(id);
    rt.log('user.notice', 'openwrt-ui', `Installed add-in ${id} (simulated)`);
    return out(`Add-in ${id} installed; log in to OpenWrt UI again to use it\n`);
  }
  if (action === 'remove') {
    if (!rt.addins.delete(id)) return out('', 1, `error: add-in ${id} is not installed\n`);
    rt.log('user.notice', 'openwrt-ui', `Removed add-in ${id} (simulated)`);
    return out(`Add-in ${id} removed\n`);
  }
  return out('', 1, `error: unknown action "${action}"\n`);
}

// Character devices in /dev for the modem protocol forms; the Flint2 profile has a USB LTE modem (QMI + serial ports).
function devNodes(profile: string) {
  const names = [
    'console',
    'null',
    'ttyS0',
    'zero',
    ...(profile === 'flint2' ? ['cdc-wdm0', 'ttyUSB0', 'ttyUSB1', 'ttyUSB2'] : []),
  ];
  return names.map((name) => ({ name, type: 'char', size: 0, mode: 0o660, mtime: 0 }));
}

const handlers: Record<string, Handler> = {
  'session.login': (a, { rt, uci }) => {
    const login = uci.live('rpcd').find((s) => s.type === 'login' && s.options.username === str(a.username));
    const stored = String(login?.options.password ?? '');
    const system = /^\$p\$(.+)$/.exec(stored)?.[1];
    const ok = system
      ? rt.checkPassword(system, str(a.password))
      : stored !== '' && stored === mockHash(str(a.password));
    if (!login || !ok) throw new UbusError(6);
    const write = [login.options.write ?? []].flat();
    const sid = randomBytes(16).toString('hex');
    const timeout = typeof a.timeout === 'number' && a.timeout > 0 ? a.timeout : SESSION_TIMEOUT;
    sessions.set(sid, { seen: Date.now(), timeout, canWrite: write.includes('*') || write.includes('openwrt-ui') });
    rt.log('authpriv.info', 'rpcd', `login for ${str(a.username)} succeeded`);
    return {
      ubus_rpc_session: sid,
      timeout,
      expires: timeout,
      acls: {},
      data: { username: str(a.username) },
    };
  },
  'session.destroy': (_, { sid }) => {
    sessions.delete(sid);
  },

  'uci.configs': (_, { uci }) => ({ configs: uci.configs() }),
  'uci.get': (a, { uci }) =>
    uci.get(str(a.config), a.section ? str(a.section) : undefined, a.option ? str(a.option) : undefined),
  'uci.set': (a, { uci }) => uci.set(str(a.config), str(a.section), (a.values ?? {}) as Args),
  'uci.add': (a, { uci }) =>
    uci.add(str(a.config), str(a.type), a.name ? str(a.name) : undefined, (a.values ?? {}) as Args),
  'uci.delete': (a, { uci }) =>
    uci.delete(str(a.config), str(a.section), a.options ? strs(a.options) : a.option ? [str(a.option)] : undefined),
  'uci.rename': (a, { uci }) => uci.rename(str(a.config), str(a.section), str(a.name)),
  'uci.order': (a, { uci }) => uci.order(str(a.config), strs(a.sections)),
  'uci.changes': (a, { uci }) => uci.changes(a.config ? str(a.config) : undefined),
  'uci.revert': (a, { uci }) => uci.revert(str(a.config)),
  'uci.commit': (a, { uci }) => uci.commit(str(a.config)),
  'uci.apply': (a, { uci }) => uci.apply(a.rollback === true, typeof a.timeout === 'number' ? a.timeout : 30),
  'uci.confirm': (_, { uci }) => uci.confirm(),

  'log.read': (a, { rt }) => rt.logRead(typeof a.lines === 'number' ? a.lines : 1000),
  'network.rrdns.lookup': (a, { rt }) => rt.rrdnsLookup(strs(a.addrs)),
  'system.board': (_, { rt }) => rt.board(),
  'system.info': (_, { rt }) => rt.systemInfo(),
  'system.reboot': (_, { rt }) => rt.reboot(),

  'network.interface.dump': (_, { rt }) => rt.interfaceDump(),
  'network.device.status': (_, { rt }) => rt.deviceStatus(),
  'network.get_proto_handlers': (_, { rt }) =>
    Object.fromEntries(
      Object.entries(rt.hw.protoHandlers).map(([name, noDevice]) => [
        name,
        {
          immediate: name === 'static' || noDevice,
          no_device: noDevice,
          no_device_config: noDevice,
          init_available: false,
          renew_available: name === 'dhcp' || name === 'dhcpv6',
          force_link_default: name === 'static',
        },
      ]),
    ),

  'iwinfo.devices': (_, { rt }) => rt.iwinfoDevices(),
  'iwinfo.info': (a, { rt }) =>
    rt.iwinfoInfo(str(a.device)) ??
    (() => {
      throw new UbusError(NOT_FOUND);
    })(),
  'iwinfo.assoclist': (a, { rt }) => rt.assoclist(str(a.device)),
  'iwinfo.freqlist': (a, { rt }) => rt.freqlist(str(a.device)),
  'iwinfo.txpowerlist': (a, { rt }) => rt.txpowerlist(str(a.device)),
  'iwinfo.countrylist': (a, { rt }) => rt.countrylist(str(a.device)),
  'iwinfo.scan': async (a, { rt }) => {
    await sleep(1500);
    return rt.scan(str(a.device));
  },

  'dhcp.ipv6leases': (_, { rt }) => rt.ipv6leases(),
  'dhcp.ipv4leases': (_, { rt }) => rt.ipv4leases(),
  'dhcp.remove_active_lease4': (a, { rt }) => {
    if (!str(a.interface) || !str(a.mac)) throw new UbusError(INVALID_ARGUMENT);
    rt.removeLease(4, str(a.mac).toLowerCase());
  },
  'dhcp.remove_active_lease6': (a, { rt }) => {
    if (!str(a.interface) || !str(a.duid)) throw new UbusError(INVALID_ARGUMENT);
    rt.removeLease(6, str(a.duid).toLowerCase());
  },

  'rc.list': () => services,
  'rc.init': (a, { rt }) => {
    const s = services[str(a.name)];
    if (!s) throw new UbusError(NOT_FOUND);
    const action = str(a.action);
    if (action === 'enable') s.enabled = true;
    else if (action === 'disable') s.enabled = false;
    else if (action === 'start' || action === 'restart' || action === 'reload') s.running = true;
    else if (action === 'stop') s.running = false;
    else throw new UbusError(INVALID_ARGUMENT);
    rt.log('daemon.info', 'procd', `/etc/init.d/${str(a.name)} ${action}`);
  },

  'file.read': (a, { rt }) => {
    seedFiles(rt);
    const data =
      str(a.path) === '/usr/share/firewall4/helpers' ? HELPERS : (rt.readFile(str(a.path)) ?? systemFile(str(a.path)));
    if (data === undefined) throw new UbusError(NOT_FOUND);
    return { data };
  },
  'file.write': (a, { rt, uci }) => {
    const config = /^\/etc\/config\/([^/]+)$/.exec(str(a.path))?.[1];
    if (config) uci.writeConfig(config, str(a.data));
    else rt.writeFile(str(a.path), str(a.data));
  },
  // Uploaded IP set include files (cgi-upload into /etc/luci-uploads), installed add-ins and the seeded files.
  'file.list': (a, { uploads, rt }) => {
    seedFiles(rt);
    const dir = `${str(a.path).replace(/\/$/, '')}/`;
    const entries = [
      ...[...uploads.keys()]
        .filter((k) => dir === '/etc/luci-uploads/' && k.startsWith(dir) && !k.slice(dir.length).includes('/'))
        .map((k) => ({ name: k.slice(dir.length), type: 'file', size: uploads.get(k)?.length ?? 0, mode: 0o644 })),
      ...listDir(dir, rt.paths),
      ...(dir === '/dev/' ? devNodes(rt.hw.id) : []),
      ...(dir === '/www/ui/addins/'
        ? [...rt.addins].map((name) => ({ name, type: 'directory', size: 0, mode: 0o755, mtime: 0 }))
        : []),
    ];
    if (!entries.length) throw new UbusError(NOT_FOUND);
    return { entries };
  },
  'file.remove': (a, { uploads, rt }) => {
    if (!uploads.delete(str(a.path)) && !rt.removeFile(str(a.path))) throw new UbusError(NOT_FOUND);
  },
  'system.validate_firmware_image': (a, { uploads }) => validateImage(uploads.get(str(a.path))),
  'file.stat': (a, { rt }) => {
    const iptables = rt.hw.features.iptables === true;
    const known = [
      '/usr/bin/apk',
      '/etc/crontabs/root',
      '/etc/rc.local',
      ...(iptables ? ['/usr/sbin/ip6tables', '/usr/sbin/iptables-save', '/usr/sbin/ip6tables-save'] : []),
    ];
    if (!known.includes(str(a.path))) throw new UbusError(NOT_FOUND);
    return { path: str(a.path), type: 'file', size: 1024, mode: 0o755, mtime: 0 };
  },
  'file.exec': async (a, ctx) => {
    const cmd = str(a.command);
    if (
      [
        '/bin/ping',
        '/bin/ping6',
        '/usr/bin/traceroute',
        '/usr/bin/traceroute6',
        '/bin/traceroute',
        '/usr/bin/apk',
        '/usr/bin/arp-scan',
        ADDIN_HELPER,
      ].includes(cmd)
    )
      await sleep(800);
    return exec(cmd, strs(a.params), ctx);
  },

  'session.access': (a, ctx) => ({
    access: !(str(a.scope) === 'ubus' && isWrite(str(a.object), str(a.function), {})) || sessionCanWrite(ctx.sid),
  }),
  'owui.wirelessStatus': (_, { rt }) => rt.wirelessStatus(),
  'owui.features': (_, { rt }) => rt.hw.features,
  'owui.leds': (_, { rt }) => ({
    leds: rt.hw.leds.map((l) => ({
      name: l.name,
      trigger: l.triggers.map((t) => (t === l.active ? `[${t}]` : t)).join(' '),
      brightness: l.brightness,
      max_brightness: l.max_brightness,
      ...(l.multi_index ? { multi_index: l.multi_index } : {}),
    })),
  }),
  'owui.hashPassword': (a) => ({ code: 0, hash: mockHash(str(a.password)) }),
  'owui.setPassword': (a, { rt }) => {
    if (str(a.username) !== 'root') throw new UbusError(NOT_FOUND);
    rt.setPassword(str(a.password));
    return { code: 0 };
  },
};

// Only newer odhcpd (on the Flint2 profile's firmware) can remove leases.
const NEWER_ODHCPD = new Set(['dhcp.remove_active_lease4', 'dhcp.remove_active_lease6']);
const offered = (rt: Runtime, key: string) => rt.hw.id === 'flint2' || !NEWER_ODHCPD.has(key);

// Objects a daemon registers on ubus, which exist only while its service runs.
const DAEMON_OBJECTS: Record<string, string> = { dhcp: 'odhcpd' };
const registered = (object: string) => {
  const daemon = DAEMON_OBJECTS[object];
  return daemon === undefined || services[daemon]?.running === true;
};

// uhttpd-mod-ubus's answer for an object that is not on ubus.
const OBJECT_NOT_FOUND = { error: { code: -32000, message: 'Object not found' } };

// uhttpd-mod-ubus "list": method signatures of the named objects (all objects without names), no session needed.
export function list(params: unknown, rt: Runtime) {
  const names = Array.isArray(params) ? params.map(String) : [];
  const out: Record<string, Record<string, Record<string, string>>> = {};
  for (const key of Object.keys(handlers)) {
    const dot = key.lastIndexOf('.');
    const object = key.slice(0, dot);
    if ((names.length && !names.includes(object)) || !offered(rt, key) || !registered(object)) continue;
    (out[object] ??= {})[key.slice(dot + 1)] = {};
  }
  return out;
}

export async function dispatch(sid: string, object: string, method: string, args: Args, ctx: Ctx) {
  const ifaceAction = /^network\.interface\.(.+)$/.exec(object);
  const isLogin = object === 'session' && method === 'login';
  if (!isLogin) {
    const s = sessions.get(sid);
    if (sid === NULL_SID || s === undefined || Date.now() - s.seen > s.timeout * 1000) {
      sessions.delete(sid);
      return { error: { code: -32002, message: 'Access denied' } };
    }
    s.seen = Date.now();
    if (!s.canWrite && isWrite(object, method, args)) return [6];
    if (!s.canWrite && object === 'uci' && method === 'get' && !VIEW_CONFIGS.includes(str(args.config))) return [6];
  }
  const hostapd = /^hostapd\.(.+)$/.exec(object);
  if (hostapd?.[1]) {
    const r = ctx.rt.hostapd(hostapd[1], method, args);
    return r === undefined ? OBJECT_NOT_FOUND : r === null ? [3] : [0, r];
  }
  if (ifaceAction?.[1]) {
    if (method === 'up' || method === 'renew') ctx.rt.restartInterface(ifaceAction[1]);
    return [0];
  }
  const known = Object.keys(handlers).some((k) => k.slice(0, k.lastIndexOf('.')) === object);
  if (!known || !registered(object)) return OBJECT_NOT_FOUND;
  const fn = offered(ctx.rt, `${object}.${method}`) ? handlers[`${object}.${method}`] : undefined;
  if (!fn) return [3];
  try {
    const data = await fn(args, { ...ctx, sid });
    return data === undefined ? [0] : [0, data];
  } catch (e) {
    if (e instanceof UbusError) return [e.code];
    throw e;
  }
}

// cgi-io's exec: a command line with backslash-escaped spaces, allowed like file.exec for the session.
export async function cgiExec(
  sid: string,
  commandLine: string,
  withStderr: boolean,
  ctx: Ctx,
): Promise<string | undefined> {
  const argv = (commandLine.match(/(?:\\.|\S)+/g) ?? []).map((a) => a.replace(/\\(.)/g, '$1'));
  const [command = '', ...params] = argv;
  const r = await dispatch(sid, 'file', 'exec', { command, params }, ctx);
  if (!Array.isArray(r) || r[0] !== 0) return undefined;
  const data: unknown = r[1];
  const text = (k: 'stdout' | 'stderr') =>
    typeof data === 'object' && data !== null && k in data && typeof Reflect.get(data, k) === 'string'
      ? String(Reflect.get(data, k))
      : '';
  return text('stdout') + (withStderr ? text('stderr') : '');
}
