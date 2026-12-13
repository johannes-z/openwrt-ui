// Mock of the ubus objects the UI uses, with rpcd's result conventions: [status] or [status, data].
import { createHash, randomBytes } from 'node:crypto';
import { readBackup } from './backup.ts';
import { available, packages, type Runtime, services } from './runtime.ts';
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
  'owui.setPassword',
  'owui.hashPassword',
]);
const WRITE_COMMANDS = ['/bin/kill', '/bin/date', '/sbin/sysupgrade', '/sbin/firstboot', '/usr/bin/apk', '/bin/opkg'];

function isWrite(object: string, method: string, args: Args) {
  if (/^network\.interface\./.test(object)) return true;
  if (object === 'file' && method === 'exec') return WRITE_COMMANDS.includes(str(args.command));
  return WRITE_METHODS.has(`${object}.${method}`);
}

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

function exec(cmd: string, params: string[], { rt, uci, uploads }: Ctx): unknown {
  const host = params.find((p) => !p.startsWith('-') && !/^\d+$/.test(p)) ?? '';
  switch (cmd) {
    case '/bin/cat': {
      const p = params[0];
      if (p === '/proc/stat') return out(rt.procStat());
      if (p === '/proc/net/arp') return out(rt.arp());
      if (p?.startsWith('/proc/sys/net/netfilter')) return out(rt.conntrack());
      return out('', 1, `cat: can't open '${p ?? ''}': No such file or directory`);
    }
    case '/sbin/logread':
      return out(rt.logread());
    case '/bin/dmesg':
      return out(rt.dmesg());
    case '/bin/busybox':
      return out(rt.top());
    case '/bin/kill':
      return out('');
    case '/sbin/ip':
      return out(rt.routes(params.includes('-6')));
    case '/usr/sbin/fw4':
      return out(rt.firewallRuleset());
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
    case '/usr/bin/apk': {
      const [sub, ...rest] = params.filter((p) => !p.startsWith('-'));
      if (sub === 'update')
        return out(
          'fetch https://downloads.openwrt.org/releases/24.10.0/packages/aarch64_cortex-a53/base/packages.adb\nOK: 6382 distinct packages available\n',
        );
      if (sub === 'search')
        return out(
          available
            .filter((p) => p.includes(rest[0] ?? ''))
            .map((p) => `${p}-1.0.0-r1`)
            .join('\n') + '\n',
        );
      if (sub === 'add') {
        const missing = rest.filter((p) => !available.includes(p) && !packages.has(p));
        if (missing.length)
          return out('', 1, `ERROR: unable to select packages:\n  ${missing.join('\n  ')} (no such package)`);
        rest.forEach((p) => packages.set(p, '1.0.0-r1'));
        return out(
          rest.map((p, i) => `(${i + 1}/${rest.length}) Installing ${p} (1.0.0-r1)`).join('\n') +
            '\nOK: 18 MiB in 42 packages\n',
        );
      }
      if (sub === 'del') {
        rest.forEach((p) => packages.delete(p));
        return out(rest.map((p, i) => `(${i + 1}/${rest.length}) Purging ${p}`).join('\n') + '\nOK\n');
      }
      return out('', 1, 'apk: unknown command');
    }
    case '/sbin/sysupgrade': {
      const file = params.at(-1) ?? '';
      const data = uploads.get(file);
      if (!data) return out('', 1, `Image file '${file}' not found`);
      if (params.includes('-T')) return out('', 0, 'Image metadata not present\nImage check passed\n');
      if (params.includes('-r')) return restore(data, uci, rt);
      rt.log('user.notice', 'sysupgrade', `Flashing ${params.at(-1) ?? ''} (simulated, nothing written)`);
      return out('Commencing upgrade. Closing all shell sessions.\n');
    }
    case '/sbin/firstboot':
      rt.log('user.notice', 'firstboot', 'Factory reset requested (simulated)');
      return out('This will erase all settings and remove any installed packages.\n');
  }
  return out('', 127, `${cmd}: command not found (not simulated by the mock)`);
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

  'system.board': (_, { rt }) => rt.board(),
  'system.info': (_, { rt }) => rt.systemInfo(),
  'system.reboot': (_, { rt }) => rt.reboot(),

  'network.interface.dump': (_, { rt }) => rt.interfaceDump(),
  'network.device.status': (_, { rt }) => rt.deviceStatus(),
  'network.wireless.status': (_, { rt }) => rt.wirelessStatus(),

  'iwinfo.devices': (_, { rt }) => rt.iwinfoDevices(),
  'iwinfo.info': (a, { rt }) =>
    rt.iwinfoInfo(str(a.device)) ??
    (() => {
      throw new UbusError(NOT_FOUND);
    })(),
  'iwinfo.assoclist': (a, { rt }) => rt.assoclist(str(a.device)),
  'iwinfo.scan': async () => {
    await sleep(1500);
    return {
      results: [
        {
          ssid: 'Neighbor-5G',
          bssid: '00:11:22:33:44:55',
          channel: 44,
          signal: -71,
          quality: 39,
          quality_max: 70,
          encryption: { enabled: true, description: 'WPA2 PSK (CCMP)' },
        },
        {
          ssid: 'FRITZ!Box 7590 XY',
          bssid: '3c:a6:2f:11:22:33',
          channel: 1,
          signal: -78,
          quality: 32,
          quality_max: 70,
          encryption: { enabled: true, description: 'WPA2/WPA3 PSK/SAE (CCMP)' },
        },
        {
          ssid: '',
          bssid: '9e:a6:2f:11:22:34',
          channel: 1,
          signal: -80,
          quality: 30,
          quality_max: 70,
          encryption: { enabled: true, description: 'WPA2 PSK (CCMP)' },
        },
        {
          ssid: 'CoffeeShop',
          bssid: 'f4:f2:6d:aa:bb:cc',
          channel: 11,
          signal: -85,
          quality: 25,
          quality_max: 70,
          encryption: { enabled: false, description: 'None' },
        },
      ],
    };
  },

  'dhcp.ipv6leases': (_, { rt }) => rt.ipv6leases(),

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
    const data = rt.readFile(str(a.path));
    if (data === undefined) throw new UbusError(NOT_FOUND);
    return { data };
  },
  'file.write': (a, { rt }) => rt.writeFile(str(a.path), str(a.data)),
  'file.stat': (a) => {
    const known = ['/usr/bin/apk', '/etc/crontabs/root', '/etc/rc.local'];
    if (!known.includes(str(a.path))) throw new UbusError(NOT_FOUND);
    return { path: str(a.path), type: 'file', size: 1024, mode: 0o755, mtime: 0 };
  },
  'file.exec': async (a, ctx) => {
    const cmd = str(a.command);
    if (['/bin/ping', '/usr/bin/traceroute', '/bin/traceroute', '/usr/bin/apk'].includes(cmd)) await sleep(800);
    return exec(cmd, strs(a.params), ctx);
  },

  'session.access': (a, ctx) => ({
    access: !(str(a.scope) === 'ubus' && isWrite(str(a.object), str(a.function), {})) || sessionCanWrite(ctx.sid),
  }),
  'owui.hashPassword': (a) => ({ code: 0, hash: mockHash(str(a.password)) }),
  'owui.setPassword': (a, { rt }) => {
    if (str(a.username) !== 'root') throw new UbusError(NOT_FOUND);
    rt.setPassword(str(a.password));
    return { code: 0 };
  },
};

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
  }
  if (ifaceAction?.[1]) {
    if (method === 'up' || method === 'renew') ctx.rt.restartInterface(ifaceAction[1]);
    return [0];
  }
  const fn = handlers[`${object}.${method}`];
  if (!fn)
    return [
      object in Object.fromEntries(Object.keys(handlers).map((k) => [k.slice(0, k.lastIndexOf('.')), 1]))
        ? 3
        : NOT_FOUND,
    ];
  try {
    const data = await fn(args, { ...ctx, sid });
    return data === undefined ? [0] : [0, data];
  } catch (e) {
    if (e instanceof UbusError) return [e.code];
    throw e;
  }
}
