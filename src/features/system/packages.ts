export type ManagerName = 'apk' | 'opkg';

export interface Pkg {
  name: string;
  version: string;
  description: string;
  size?: number;
  installedSize?: number;
  depends: string[];
  provides: string[];
  installed: boolean;
  priority: number;
}

export function parseControl(text: string): Pkg[] {
  const out: Pkg[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const fields = new Map<string, string>();
    let key = '';
    for (const line of block.split('\n')) {
      const cont = /^\s+(.*)$/.exec(line);
      if (cont && key) {
        fields.set(key, `${fields.get(key) ?? ''}\n${cont[1]?.trim() ?? ''}`);
        continue;
      }
      const m = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
      if (!m?.[1]) continue;
      key = m[1].toLowerCase();
      fields.set(key, m[2]?.trim() ?? '');
    }
    const name = fields.get('package');
    if (!name) continue;
    const num = (k: string) => {
      const n = Number(fields.get(k));
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const commaList = (k: string) =>
      (fields.get(k) ?? '')
        .split(/\s*,\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
    out.push({
      name,
      version: fields.get('version') ?? '',
      description: fields.get('description') ?? '',
      size: num('size'),
      installedSize: num('installed-size'),
      depends: commaList('depends'),
      provides: commaList('provides'),
      installed: /\binstalled$/.test(fields.get('status') ?? '') && !/not-installed$/.test(fields.get('status') ?? ''),
      priority: 0,
    });
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const numOrUndef = (v: unknown) => (typeof v === 'number' && v > 0 ? v : undefined);

export function parseApkJson(text: string, installed: boolean): Pkg[] {
  const raw: unknown = JSON.parse(text.trim() || '[]');
  if (!Array.isArray(raw)) throw new Error('Unexpected apk query output');
  return raw.filter(isRecord).flatMap((p) => {
    if (typeof p.name !== 'string') return [];
    return [
      {
        name: p.name,
        version: typeof p.version === 'string' ? p.version : '',
        description: typeof p.description === 'string' ? p.description : '',
        size: numOrUndef(p['file-size']),
        installedSize: numOrUndef(p['installed-size']),
        depends: strList(p.depends),
        provides: strList(p.provides),
        installed,
        priority: Number(p['provider-priority']) || 0,
      },
    ];
  });
}

// apk's installed database keys: P name, V version, T description, S/I sizes, D/p space-separated depends/provides.
export function parseApkDb(text: string): Pkg[] {
  return text.split(/\n\s*\n/).flatMap((block) => {
    const f = new Map<string, string>();
    for (const line of block.split('\n')) {
      const m = /^([A-Za-z]):(.*)$/.exec(line);
      if (m?.[1] && !f.has(m[1])) f.set(m[1], m[2] ?? '');
    }
    const name = f.get('P');
    if (!name) return [];
    const num = (k: string) => {
      const n = Number(f.get(k));
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const words = (k: string) => (f.get(k) ?? '').split(/\s+/).filter(Boolean);
    return [
      {
        name,
        version: f.get('V') ?? '',
        description: f.get('T') ?? '',
        size: num('S'),
        installedSize: num('I'),
        depends: words('D'),
        provides: words('p'),
        installed: true,
        priority: Number(f.get('k')) || 0,
      },
    ];
  });
}

// LuCI's comparison: numeric runs only, so "1.10-r2" > "1.9-r5".
export function compareVersion(a: string, b: string): number {
  const x = a.split(/[^0-9]+/).filter(Boolean);
  const y = b.split(/[^0-9]+/).filter(Boolean);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = parseInt(x[i] ?? '0', 10) - parseInt(y[i] ?? '0', 10);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function satisfied(ver: string, ref: string, op: string) {
  const r = compareVersion(ver, ref);
  switch (op) {
    case '<':
    case '<=':
      return r <= 0;
    case '>':
    case '>=':
      return r >= 0;
    case '<<':
      return r < 0;
    case '>>':
      return r > 0;
    case '=':
      return r === 0;
  }
  return false;
}

export interface PkgIndex {
  pkgs: Map<string, Pkg>;
  providers: Map<string, Pkg[]>;
}

// Keeps the newest version per name; every package provides itself.
export function index(list: Pkg[]): PkgIndex {
  const pkgs = new Map<string, Pkg>();
  for (const p of list) {
    const prev = pkgs.get(p.name);
    if (!prev || compareVersion(p.version, prev.version) > 0) pkgs.set(p.name, p);
  }
  const providers = new Map<string, Pkg[]>();
  for (const p of pkgs.values()) {
    for (const name of [p.name, ...p.provides.map((x) => x.split('=')[0] ?? x)]) {
      const l = providers.get(name) ?? [];
      if (!l.includes(p)) l.push(p);
      providers.set(name, l);
    }
  }
  return { pkgs, providers };
}

type DepStatus = 'installed' | 'install' | 'upgrade' | 'incompatible' | 'missing';

export interface DepNode {
  name: string;
  constraint?: string;
  pkg?: Pkg;
  alternatives: string[];
  status: DepStatus;
  children: DepNode[];
}

interface Resolution {
  tree: DepNode[];
  install: Pkg[];
  errors: string[];
}

// "name", "name>=1.0" and "name (>= 1.0)"; apk conflicts ("!name") are no dependencies.
export function parseDep(dep: string): { name: string; op?: string; ver?: string } | undefined {
  if (dep.startsWith('!')) return undefined;
  const m = /^([^><=~\s(]+)\s*\(?\s*([><=~]+)?\s*([^)\s]+)?\s*\)?$/.exec(dep.trim());
  if (!m?.[1]) return undefined;
  return { name: m[1], op: m[2], ver: m[3] };
}

// Mirrors LuCI's install dialog: the provider an installed one, else the highest priority available one, counts.
export function resolve(depends: string[], installed: PkgIndex, available: PkgIndex): Resolution {
  const res: Resolution = { tree: [], install: [], errors: [] };
  const seen = new Set<string>();
  const walk = (deps: string[]): DepNode[] =>
    deps.flatMap((raw) => {
      const d = parseDep(raw);
      if (!d || d.name === 'libc' || seen.has(d.name)) return [];
      seen.add(d.name);
      const names = [
        ...new Set(
          [...(installed.providers.get(d.name) ?? []), ...(available.providers.get(d.name) ?? [])].map((p) => p.name),
        ),
      ];
      let chosen = names.find((n) => installed.pkgs.get(n)?.installed);
      if (!chosen) {
        const best = names
          .map((n) => available.pkgs.get(n))
          .filter((p): p is Pkg => p !== undefined)
          .reduce<Pkg | undefined>((a, p) => (!a || p.priority > a.priority ? p : a), undefined);
        chosen = best?.name ?? names[0];
      }
      const constraint = d.op && d.ver ? `${d.op} ${d.ver}` : undefined;
      const node: DepNode = {
        name: d.name,
        constraint,
        alternatives: names.filter((n) => n !== chosen),
        status: 'missing',
        children: [],
      };
      const inst = chosen ? installed.pkgs.get(chosen) : undefined;
      const avail = chosen ? available.pkgs.get(chosen) : undefined;
      if (inst?.installed) {
        node.pkg = inst;
        node.status = 'installed';
        if (d.op && d.ver && !satisfied(inst.version, d.ver, d.op)) {
          const repl = (available.providers.get(inst.name) ?? []).find((p) =>
            satisfied(p.version, d.ver ?? '', d.op ?? ''),
          );
          if (repl) {
            node.status = 'upgrade';
            res.install.push(repl);
          } else {
            node.status = 'incompatible';
            res.errors.push(`Installed ${inst.name} ${inst.version} does not satisfy ${d.name} ${constraint ?? ''}`);
          }
        }
      } else if (avail) {
        node.pkg = avail;
        if (!d.op || !d.ver || satisfied(avail.version, d.ver, d.op)) {
          node.status = 'install';
          res.install.push(avail);
        } else {
          node.status = 'incompatible';
          res.errors.push(`Repository version ${avail.version} of ${avail.name} does not satisfy ${constraint ?? ''}`);
        }
      } else {
        res.errors.push(`Required dependency ${d.name} is not available in any repository`);
      }
      if (node.pkg && node.status !== 'installed') node.children = walk(node.pkg.depends);
      return [node];
    });
  res.tree = walk(depends);
  return res;
}

export const pkgSize = (p: Pkg) => p.installedSize ?? p.size ?? 0;

interface PkgOptions {
  overwrite?: boolean;
  autoremove?: boolean;
}

// Same command lines as LuCI's package-manager-call: options before the action, apk's own command names.
export function command(
  pm: ManagerName,
  action: 'update' | 'install' | 'upgrade' | 'remove',
  names: string[] = [],
  o: PkgOptions = {},
): string[] {
  const flags: string[] = [];
  if (action === 'remove') {
    if (pm === 'opkg' && o.autoremove) flags.push('--autoremove');
    flags.push(pm === 'apk' ? '-r' : '--force-removal-of-dependent-packages');
  }
  if (o.overwrite && (action === 'install' || action === 'upgrade')) flags.push('--force-overwrite');
  const verb = pm === 'apk' && action === 'install' ? 'add' : pm === 'apk' && action === 'remove' ? 'del' : action;
  return [...flags, verb, ...names];
}

export interface Upgrade {
  name: string;
  from: string;
  to: string;
}

export function upgradable(installed: PkgIndex, available: PkgIndex): Upgrade[] {
  return [...installed.pkgs.values()].flatMap((p) => {
    const a = available.pkgs.get(p.name);
    return p.installed && a && compareVersion(a.version, p.version) > 0
      ? [{ name: p.name, from: p.version, to: a.version }]
      : [];
  });
}
